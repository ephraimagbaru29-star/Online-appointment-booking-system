import { signin, signup, routeByRole } from './auth.js';
import { getToken, getProfile, loadConfig } from './api.js';
import { redirect, toast, escapeHtml } from './ui.js';

// Already signed in? Go straight to the right dashboard.
await loadConfig();
if (getToken() && getProfile()) {
  routeByRole(getProfile());
}

const tabSignin  = document.getElementById('tabSignin');
const tabSignup  = document.getElementById('tabSignup');
const signinForm = document.getElementById('signinForm');
const signupForm = document.getElementById('signupForm');
const alertEl    = document.getElementById('authAlert');
const googleBtn  = document.getElementById('googleBtn');

// ── Tab switching ─────────────────────────────────────────────────────────
function setTab(which) {
  const isSignin = which === 'signin';
  tabSignin.classList.toggle('active', isSignin);
  tabSignup.classList.toggle('active', !isSignin);
  signinForm.classList.toggle('hidden', !isSignin);
  signupForm.classList.toggle('hidden', isSignin);
  alertEl.innerHTML = '';
}
tabSignin.addEventListener('click', () => setTab('signin'));
tabSignup.addEventListener('click', () => setTab('signup'));

// ── Role selector ─────────────────────────────────────────────────────────
let selectedRole = 'customer';

document.getElementById('roleCustomer').addEventListener('click', () => selectRole('customer'));
document.getElementById('roleStaff').addEventListener('click',    () => selectRole('staff'));

function selectRole(role) {
  selectedRole = role;
  document.getElementById('roleCustomer').classList.toggle('selected', role === 'customer');
  document.getElementById('roleStaff').classList.toggle('selected',    role === 'staff');
}

// ── Helpers ───────────────────────────────────────────────────────────────
function showAlert(message, type = 'error') {
  alertEl.innerHTML = `<div class="alert ${type}">${escapeHtml(message)}</div>`;
}

function lockButtons(enabled) {
  document.getElementById('signinBtn').disabled  = !enabled;
  document.getElementById('signupBtn').disabled  = !enabled;
  googleBtn.disabled = !enabled;
}

// ── Google OAuth ──────────────────────────────────────────────────────────
googleBtn.addEventListener('click', async () => {
  const SUPABASE_URL      = window.SUPABASE_URL      || '';
  const SUPABASE_ANON_KEY = window.SUPABASE_ANON_KEY || '';

  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    showAlert('Supabase is not configured. Please check config.js.');
    return;
  }

  if (!window.supabase) {
    showAlert('Supabase SDK failed to load. Please refresh the page.');
    return;
  }

  googleBtn.disabled = true;
  googleBtn.textContent = 'Redirecting to Google…';

  const { createClient } = window.supabase;
  const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false },
  });

  // The OAuth redirect will land at /auth/callback.html where the session is
  // exchanged for an app JWT and the user is routed to their dashboard.
  const redirectTo = `${window.location.origin}/auth/callback.html`;

  const { error } = await sb.auth.signInWithOAuth({
    provider: 'google',
    options:  { redirectTo },
  });

  if (error) {
    showAlert(error.message || 'Google sign-in failed.');
    googleBtn.disabled = false;
    googleBtn.innerHTML = `
      <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true">
        <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>
        <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>
        <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>
        <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>
        <path fill="none" d="M0 0h48v48H0z"/>
      </svg>
      Continue with Google`;
  }
  // If no error, the browser is already navigating to Google — no more JS runs.
});

// ── Email / password sign-in ──────────────────────────────────────────────
signinForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  alertEl.innerHTML = '';
  const email    = document.getElementById('siEmail').value.trim();
  const password = document.getElementById('siPassword').value;
  lockButtons(false);
  try {
    const data = await signin({ email, password });
    toast('Signed in', 'success');
    routeByRole(data.profile);
  } catch (err) {
    showAlert(err.message || 'Sign in failed.');
    lockButtons(true);
  }
});

// ── Create account ────────────────────────────────────────────────────────
signupForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  alertEl.innerHTML = '';
  const full_name = document.getElementById('suName').value.trim();
  const email     = document.getElementById('suEmail').value.trim();
  const password  = document.getElementById('suPassword').value;
  const role      = selectedRole;
  lockButtons(false);
  try {
    const data = await signup({ full_name, email, password, role });
    if (data.access_token) {
      toast(`Account created as ${role}`, 'success');
      routeByRole(data.profile);
    } else {
      showAlert('Account created. Please sign in.', 'success');
      setTab('signin');
      document.getElementById('siEmail').value = email;
      lockButtons(true);
    }
  } catch (err) {
    showAlert(err.message || 'Sign up failed.');
    lockButtons(true);
  }
});
