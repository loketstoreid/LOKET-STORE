import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase-server';

export default async function Dashboard() {
  // Without Supabase env vars the session cannot be verified. Degrade to the
  // login page instead of an unhandled 500, matching the README's promise that
  // pages stay reachable before `.env.local` is configured.
  let sb: Awaited<ReturnType<typeof createClient>>;
  try {
    sb = await createClient();
  } catch {
    redirect('/login?next=/dashboard');
  }
  const { data: { user } } = await sb.auth.getUser();
  if (!user) redirect('/login?next=/dashboard');
  const { data: profile } = await sb.from('etx_profiles').select('display_name,platform_role').eq('id', user.id).maybeSingle();

  return (
    <main className="wrap section">
      <p className="eyebrow" style={{ marginTop: 32 }}>ACCOUNT CENTER</p>
      <h1>Dashboard</h1>
      <p className="muted">Halo, {profile?.display_name || user.email}. Role: {profile?.platform_role || 'customer'}.</p>

      <div className="dashboard-grid">
        <section className="dashboard-card">
          <h2>Organizer</h2>
          <p className="muted">Ajukan akun penyelenggara atau kelola event jika sudah disetujui.</p>
          <Link className="btn" href="/organizer">Buka dashboard EO</Link>
          <Link href="/organizer/apply" style={{ color: 'var(--navy-500)', fontWeight: 700 }}>Daftar sebagai organizer →</Link>
        </section>
        <section className="dashboard-card">
          <h2>Tiket saya</h2>
          <p className="muted">Lihat tiket dan pesanan event yang sudah dibeli.</p>
          <Link className="btn secondary" href="/my-tickets">Lihat tiket</Link>
        </section>
        {profile?.platform_role === 'admin' && (
          <section className="dashboard-card">
            <h2>Super Admin</h2>
            <p className="muted">Review organizer dan kelola platform.</p>
            <Link className="btn secondary" href="/admin">Buka admin</Link>
          </section>
        )}
      </div>
      <p style={{ marginTop: 28 }}>
        <Link className="btn secondary" href="/events">Jelajahi event</Link>
      </p>
    </main>
  );
}
