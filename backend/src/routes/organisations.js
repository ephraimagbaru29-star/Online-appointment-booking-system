import { Router } from 'express';
import { supabaseAdmin } from '../config/supabase.js';
import { requireAuth, requireStaff } from '../middleware/auth.js';
import { asyncHandler, ok, httpError } from '../utils/http.js';

const router = Router();

const ORG_COLS   = 'id, owner_id, name, description, address, phone, logo_url, created_at, updated_at';
const ORG_FULL   = `${ORG_COLS}, org_members(id, user_id, designation, profiles:user_id(id, full_name, email))`;

// GET /api/organisations — list all organisations (for booking UI).
router.get('/', requireAuth, asyncHandler(async (req, res) => {
  const { data, error } = await supabaseAdmin
    .from('organisations')
    .select(ORG_FULL)
    .order('name', { ascending: true });
  if (error) throw httpError(500, 'Failed to load organisations.', error.message);
  ok(res, { organisations: data || [] });
}));

// GET /api/organisations/:id — single org with members.
router.get('/:id', requireAuth, asyncHandler(async (req, res) => {
  const { data, error } = await supabaseAdmin
    .from('organisations')
    .select(ORG_FULL)
    .eq('id', req.params.id)
    .maybeSingle();
  if (error) throw httpError(500, 'Failed to load organisation.', error.message);
  if (!data) throw httpError(404, 'Organisation not found.');
  ok(res, { organisation: data });
}));

// POST /api/organisations — create a new org. Caller must be staff.
// Also sets the owner's org_id on their profile.
router.post('/', requireAuth, requireStaff, asyncHandler(async (req, res) => {
  const name        = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const description = typeof req.body?.description === 'string' ? req.body.description.trim() : null;
  const address     = typeof req.body?.address === 'string' ? req.body.address.trim() : null;
  const phone       = typeof req.body?.phone === 'string' ? req.body.phone.trim() : null;

  if (!name || name.length < 2) throw httpError(400, 'Organisation name must be at least 2 characters.');

  // Prevent one user from owning multiple orgs.
  const { data: existing } = await supabaseAdmin
    .from('organisations')
    .select('id')
    .eq('owner_id', req.user.id)
    .maybeSingle();
  if (existing) throw httpError(409, 'You already have an organisation. Update it instead.');

  const { data, error } = await supabaseAdmin
    .from('organisations')
    .insert({ owner_id: req.user.id, name, description, address, phone })
    .select(ORG_FULL)
    .single();
  if (error) throw httpError(500, 'Failed to create organisation.', error.message);

  // Link the owner's profile to this org.
  await supabaseAdmin
    .from('profiles')
    .update({ org_id: data.id })
    .eq('id', req.user.id);

  ok(res, { organisation: data }, 201);
}));

// PATCH /api/organisations/:id — update org details (owner only).
router.patch('/:id', requireAuth, requireStaff, asyncHandler(async (req, res) => {
  const { data: org, error: loadErr } = await supabaseAdmin
    .from('organisations')
    .select('id, owner_id')
    .eq('id', req.params.id)
    .maybeSingle();
  if (loadErr) throw httpError(500, 'Failed to load organisation.', loadErr.message);
  if (!org) throw httpError(404, 'Organisation not found.');
  if (org.owner_id !== req.user.id) throw httpError(403, 'Only the organisation owner can update it.');

  const fields = {};
  if (typeof req.body?.name === 'string') fields.name = req.body.name.trim();
  if (typeof req.body?.description === 'string') fields.description = req.body.description.trim();
  if (typeof req.body?.address === 'string') fields.address = req.body.address.trim();
  if (typeof req.body?.phone === 'string') fields.phone = req.body.phone.trim();
  if (typeof req.body?.logo_url === 'string') fields.logo_url = req.body.logo_url.trim();

  if (!Object.keys(fields).length) throw httpError(400, 'No fields to update.');
  if (fields.name !== undefined && fields.name.length < 2) {
    throw httpError(400, 'Organisation name must be at least 2 characters.');
  }

  const { data, error } = await supabaseAdmin
    .from('organisations')
    .update(fields)
    .eq('id', req.params.id)
    .select(ORG_FULL)
    .single();
  if (error) throw httpError(500, 'Failed to update organisation.', error.message);
  ok(res, { organisation: data });
}));

// GET /api/organisations/:id/members — list members of an org.
router.get('/:id/members', requireAuth, asyncHandler(async (req, res) => {
  const { data, error } = await supabaseAdmin
    .from('org_members')
    .select('id, user_id, designation, created_at, profiles:user_id(id, full_name, email)')
    .eq('org_id', req.params.id)
    .order('created_at', { ascending: true });
  if (error) throw httpError(500, 'Failed to load members.', error.message);
  ok(res, { members: data || [] });
}));

// POST /api/organisations/:id/members — add a staff member to the org.
// Accepts { email, designation } — looks up by email, ensures they are staff.
router.post('/:id/members', requireAuth, requireStaff, asyncHandler(async (req, res) => {
  // Verify caller is the owner.
  const { data: org, error: orgErr } = await supabaseAdmin
    .from('organisations')
    .select('id, owner_id')
    .eq('id', req.params.id)
    .maybeSingle();
  if (orgErr) throw httpError(500, 'Failed to load organisation.', orgErr.message);
  if (!org) throw httpError(404, 'Organisation not found.');
  if (org.owner_id !== req.user.id) throw httpError(403, 'Only the organisation owner can add members.');

  const email       = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const designation = typeof req.body?.designation === 'string' ? req.body.designation.trim() : '';

  if (!email) throw httpError(400, 'Staff email is required.');
  if (!designation) throw httpError(400, 'Designation is required.');

  // Look up the profile by email.
  const { data: profile, error: pErr } = await supabaseAdmin
    .from('profiles')
    .select('id, email, full_name, role')
    .ilike('email', email)
    .maybeSingle();
  if (pErr) throw httpError(500, 'Failed to look up user.', pErr.message);
  if (!profile) throw httpError(404, 'No account found with that email. Ask them to sign up first.');
  if (profile.role !== 'staff') {
    // Auto-promote them to staff so they can manage availability.
    await supabaseAdmin.from('profiles').update({ role: 'staff', org_id: org.id }).eq('id', profile.id);
  } else {
    await supabaseAdmin.from('profiles').update({ org_id: org.id }).eq('id', profile.id);
  }

  const { data, error } = await supabaseAdmin
    .from('org_members')
    .insert({ org_id: org.id, user_id: profile.id, designation })
    .select('id, user_id, designation, profiles:user_id(id, full_name, email)')
    .single();
  if (error) {
    if (/unique|duplicate/i.test(error.message)) throw httpError(409, 'That person is already a member of this organisation.');
    throw httpError(500, 'Failed to add member.', error.message);
  }
  ok(res, { member: data }, 201);
}));

// DELETE /api/organisations/:id/members/:memberId — remove a member (owner only).
router.delete('/:id/members/:memberId', requireAuth, requireStaff, asyncHandler(async (req, res) => {
  const { data: org } = await supabaseAdmin
    .from('organisations')
    .select('id, owner_id')
    .eq('id', req.params.id)
    .maybeSingle();
  if (!org) throw httpError(404, 'Organisation not found.');
  if (org.owner_id !== req.user.id) throw httpError(403, 'Only the organisation owner can remove members.');

  // Clear org_id on the removed member's profile.
  const { data: member } = await supabaseAdmin
    .from('org_members')
    .select('user_id')
    .eq('id', req.params.memberId)
    .maybeSingle();
  if (member) {
    await supabaseAdmin.from('profiles').update({ org_id: null }).eq('id', member.user_id);
  }

  const { error } = await supabaseAdmin
    .from('org_members')
    .delete()
    .eq('id', req.params.memberId)
    .eq('org_id', req.params.id);
  if (error) throw httpError(500, 'Failed to remove member.', error.message);
  ok(res, { removed: true });
}));

export default router;
