import { initPage } from './auth.js';
import { api } from './api.js';
import {
  toast, formatDate, formatTime, escapeHtml, statusBadge,
  loadingRow, emptyRow, formatDateTime,
} from './ui.js';

const profile = await initPage({ activePath: '/customer/dashboard.html' });
if (profile) run();

async function run() {
  const upcomingBody = document.getElementById('upcomingBody');
  const pastBody     = document.getElementById('pastBody');
  const rescheduleNotices = document.getElementById('rescheduleNotices');
  upcomingBody.innerHTML = loadingRow(6);
  pastBody.innerHTML     = loadingRow(6);

  try {
    const { appointments } = await api.get('/appointments');
    const now = Date.now();

    // Appointments waiting for the customer to accept/decline a reschedule.
    const pendingReschedule = appointments.filter((a) => a.status === 'reschedule_pending');

    const upcoming = appointments
      .filter((a) => a.status !== 'cancelled'
                  && a.status !== 'reschedule_pending'
                  && new Date(a.start_time).getTime() >= now - 60 * 60 * 1000)
      .sort((a, b) => new Date(a.start_time) - new Date(b.start_time));

    const past = appointments
      .filter((a) => a.status === 'cancelled'
                  || a.status === 'completed'
                  || (a.status !== 'reschedule_pending'
                      && new Date(a.start_time).getTime() < now - 60 * 60 * 1000))
      .sort((a, b) => new Date(b.start_time) - new Date(a.start_time));

    renderRescheduleNotices(pendingReschedule);
    renderUpcoming(upcoming);
    renderPast(past);
  } catch (err) {
    upcomingBody.innerHTML = emptyRow(err.message || 'Failed to load.', 6);
    pastBody.innerHTML     = emptyRow('', 6);
  }

  // ── Reschedule notice banners ─────────────────────────────────────────────
  function renderRescheduleNotices(list) {
    if (!rescheduleNotices) return;
    if (!list.length) { rescheduleNotices.innerHTML = ''; return; }

    rescheduleNotices.innerHTML = list.map((a) => {
      const service  = escapeHtml(a.services?.name || 'Appointment');
      const provider = escapeHtml(a.provider?.full_name || 'Your provider');
      const oldTime  = formatDateTime(a.start_time);
      const newTime  = a.proposed_start ? formatDateTime(a.proposed_start) : '—';
      return `
        <div class="alert reschedule-notice" data-id="${a.id}" style="background:#fdf4ff;border:1px solid #d8b4fe;color:#6b21a8;border-radius:10px;padding:16px;margin-bottom:12px">
          <strong>📅 Reschedule request — ${service}</strong>
          <p style="margin:6px 0 2px">
            <strong>${provider}</strong> has proposed a new time for your appointment.
          </p>
          <p style="margin:2px 0 10px;font-size:0.88rem">
            <span style="text-decoration:line-through;opacity:0.7">Was: ${oldTime}</span><br/>
            <strong>New time: ${newTime}</strong>
          </p>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn sm" style="background:#9333ea" data-action="accept" data-id="${a.id}">✓ Accept new time</button>
            <button class="btn sm danger" data-action="decline" data-id="${a.id}">✗ Decline &amp; cancel</button>
          </div>
        </div>`;
    }).join('');

    rescheduleNotices.querySelectorAll('button[data-action]').forEach((btn) => {
      btn.addEventListener('click', () => respondToReschedule(btn.dataset.id, btn.dataset.action, btn));
    });
  }

  async function respondToReschedule(id, action, btn) {
    const label = action === 'accept' ? 'Accept' : 'Decline';
    if (!confirm(`${label} this reschedule?${action === 'decline' ? ' The appointment will be cancelled.' : ''}`)) return;
    btn.disabled = true;
    try {
      await api.post(`/appointments/${id}/${action}-reschedule`, {});
      toast(action === 'accept' ? 'Reschedule accepted.' : 'Appointment declined and cancelled.', 'success');
      run();
    } catch (err) {
      toast(err.message || 'Could not process response.', 'error');
      btn.disabled = false;
    }
  }

  // ── Table rows ────────────────────────────────────────────────────────────
  function row(a) {
    const service  = a.services?.name || '—';
    const provider = a.provider?.full_name || '—';
    return `
      <tr>
        <td><code>${escapeHtml(a.reference_number || '')}</code></td>
        <td>${escapeHtml(service)}</td>
        <td>${escapeHtml(provider)}</td>
        <td>${formatDateTime(a.start_time)}</td>
        <td>${statusBadge(a.status)}</td>
        <td class="actions"></td>
      </tr>`;
  }

  function renderUpcoming(list) {
    if (!list.length) {
      upcomingBody.innerHTML = emptyRow('No upcoming appointments. Click "Book new" to schedule one.', 6);
      return;
    }
    upcomingBody.innerHTML = list.map(row).join('');
    list.forEach((a, i) => {
      const cell = upcomingBody.children[i].lastElementChild;
      if (a.status === 'pending' || a.status === 'confirmed') {
        const btn = document.createElement('button');
        btn.className = 'btn danger sm';
        btn.textContent = 'Cancel';
        btn.addEventListener('click', () => cancel(a, btn));
        cell.appendChild(btn);
      }
    });
  }

  function renderPast(list) {
    if (!list.length) {
      pastBody.innerHTML = emptyRow('No history yet.', 6);
      return;
    }
    pastBody.innerHTML = list.map(row).join('');
  }

  async function cancel(a, btn) {
    if (!confirm(`Cancel appointment ${a.reference_number}?`)) return;
    btn.disabled = true;
    try {
      await api.post(`/appointments/${a.id}/cancel`, {});
      toast('Appointment cancelled', 'success');
      run();
    } catch (err) {
      toast(err.message || 'Could not cancel.', 'error');
      btn.disabled = false;
    }
  }
}
