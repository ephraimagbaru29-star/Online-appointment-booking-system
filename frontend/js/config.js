// ============================================================================
// Frontend runtime config.
//
// API_BASE — where the backend API lives.
//   • Same-origin (local npm start):  window.API_BASE = '';
//   • Vercel + Render split hosting:  window.API_BASE = 'https://your-app.onrender.com';
//
// SUPABASE_URL / SUPABASE_ANON_KEY — only needed for Google OAuth.
//   The anon key is safe to expose here (it is public by design and
//   protected by RLS). The service-role key NEVER goes in frontend code.
// ============================================================================
window.API_BASE          = 'https://online-appointment-booking-system-in5s.onrender.com';
window.SUPABASE_URL      = 'https://ebmlvkaoowooqkjikhud.supabase.co';
window.SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVibWx2a2Fvb3dvb3FramlraHVkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTQ0NzIxMzUsImV4cCI6MjExMDA0ODEzNX0.L4y1v8He_Af7QlluUjO7Im7g0TTwsY7s_ivuZVUGaaI';
