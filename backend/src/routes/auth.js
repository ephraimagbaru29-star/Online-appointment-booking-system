import { Router } from 'express';
import { supabaseAuth, supabaseAdmin, ensureSupabase } from '../config/supabase.js';
import { requireAuth } from '../middleware/auth.js';
import { asyncHandler, ok, httpError, isValidEmail } from '../utils/http.js';

const router = Router();

const MIN_PASSWORD = 6;

function cleanCredentials(body) {
  const email     = typeof body?.email     === 'string' ? body.email.trim().toLowerCase() : '';
  const password  = typeof body?.password  === 'string' ? body.password : '';
  const full_name = typeof body?.full_name === 'string' ? body.full_name.trim() : '';
  // role is optional; defaults to 'customer'. Only 'customer' and 'staff' are valid.
  const rawRole = typeof body?.role === 'string' ? body.role.trim().toLowerCase() : 'customer';
  const role = rawRole === 'staff' ? 'staff' : 'customer';
  if (!isValidEmail(email)) throw httpError(400, 'A valid email is required.');
  if (!password || password.length < MIN_PASSWORD) {
    throw httpError(400, `Password must be at least ${MIN_PASSWORD} characters.`);
  }
  return { email, password, full_name, role };
}

// POST /api/auth/signup — creates a confirmed user (server-side, via the
// service role) and returns a session token. The handle_new_user trigger
// creates the customer profile automatically; we then update the role if
// 'staff' was requested.
router.post('/signup', asyncHandler(async (req, res) => {
  ensureSupabase();
  const { email, password, full_name, role } = cleanCredentials(req.body);

  // Create the user (email confirmed) server-side.
  const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name },
  });
  if (createErr) {
    if (/already|exists/i.test(createErr.message)) {
      throw httpError(409, 'An account with that email already exists.');
    }
    throw httpError(400, createErr.message);
  }

  // The handle_new_user trigger creates the profile as 'customer' by default.
  // If a different role was requested, update it now.
  if (role !== 'customer') {
    await supabaseAdmin
      .from('profiles')
      .update({ role, full_name })
      .eq('id', created.user.id);
  } else {
    // Still ensure full_name is saved (trigger may have used empty string).
    if (full_name) {
      await supabaseAdmin
        .from('profiles')
        .update({ full_name })
        .eq('id', created.user.id);
    }
  }

  // Sign them in to obtain a JWT to return to the client.
  const { data: session, error: signInErr } = await supabaseAuth.auth.signInWithPassword({
    email,
    password,
  });
  if (signInErr || !session?.session) {
    return ok(res, { created: true, message: 'Account created. Please sign in.' }, 201);
  }

  const profile = await loadProfile(created.user.id);
  ok(res, {
    access_token: session.session.access_token,
    user: { id: created.user.id, email },
    profile,
  }, 201);
}));

// POST /api/auth/signin
router.post('/signin', asyncHandler(async (req, res) => {
  ensureSupabase();
  const { email, password } = cleanCredentials(req.body);
  const { data, error } = await supabaseAuth.auth.signInWithPassword({ email, password });
  if (error || !data?.session) {
    throw httpError(401, 'Invalid email or password.');
  }
  const profile = await loadProfile(data.user.id);
  ok(res, {
    access_token: data.session.access_token,
    user: { id: data.user.id, email: data.user.email },
    profile,
  });
}));

// POST /api/auth/signout — stateless: the client discards its token. We return
// ok; JWTs are short-lived and the client clears its stored copy.
router.post('/signout', asyncHandler(async (_req, res) => {
  ok(res, { signedOut: true });
}));

// POST /api/auth/google — exchange a Supabase OAuth access_token (from the
// client-side Google OAuth flow) for our app's JWT + profile.
// The frontend calls this after Supabase redirects back with a session in the
// URL hash. We verify the token with Supabase Auth, ensure the profile row
// exists (the trigger may not have fired for OAuth users), and return our
// standard { access_token, user, profile } envelope so the rest of the app
// (guards, nav, API calls) works identically to email/password sign-in.
router.post('/google', asyncHandler(async (req, res) => {
  ensureSupabase();
  const token = typeof req.body?.access_token === 'string' ? req.body.access_token.trim() : '';
  if (!token) throw httpError(400, 'access_token is required.');

  // Verify the token with Supabase Auth.
  const { data, error } = await supabaseAuth.auth.getUser(token);
  if (error || !data?.user) {
    throw httpError(401, 'Invalid or expired Google session.');
  }

  const user = data.user;
  const email = user.email || '';
  const full_name =
    user.user_metadata?.full_name ||
    user.user_metadata?.name ||
    email.split('@')[0];

  // Ensure the profile row exists. The handle_new_user trigger fires on
  // INSERT into auth.users — but OAuth users are created by Supabase
  // internally and the trigger may already have run. upsert is idempotent.
  const { error: upsertErr } = await supabaseAdmin
    .from('profiles')
    .upsert(
      { id: user.id, email, full_name, role: 'customer' },
      { onConflict: 'id', ignoreDuplicates: true }  // keep existing role
    );
  if (upsertErr) {
    // Non-fatal: profile may already exist with a different role. Load it.
    console.warn('[auth/google] profile upsert skipped:', upsertErr.message);
  }

  const profile = await loadProfile(user.id);
  ok(res, {
    access_token: token,          // Supabase JWT is already valid for our requireAuth
    user: { id: user.id, email },
    profile,
  });
}));

// GET /api/auth/me — current user's profile (requires auth).
router.get('/me', requireAuth, asyncHandler(async (req, res) => {
  ok(res, { user: req.user, profile: req.profile });
}));

// Helper: fetch a profile row; tolerates the (unlikely) race where the trigger
// has not yet created it by inserting a fallback.
async function loadProfile(userId) {
  const { data, error } = await supabaseAdmin
    .from('profiles')
    .select('id, email, full_name, role, created_at')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw httpError(500, 'Failed to load profile.', error.message);
  if (!data) {
    // Fallback insert in case the trigger lagged (idempotent).
    const { data: inserted, error: insErr } = await supabaseAdmin
      .from('profiles')
      .insert({ id: userId, email: '', full_name: '', role: 'customer' })
      .select('id, email, full_name, role, created_at')
      .maybeSingle();
    if (insErr) throw httpError(500, 'Failed to create profile.', insErr.message);
    return inserted;
  }
  return data;
}

export default router;
