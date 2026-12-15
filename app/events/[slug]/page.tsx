import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { createClient } from '@/lib/supabase-server';
import { safeExternalUrl, safeImageUrl } from '@/lib/safe-image-url';
import { EventDetailTabs } from '@/components/event-detail-tabs';

type EventRow = {
  id: string; title: string; slug: string; description: string | null;
  category: string | null; venue_name: string | null; address: string | null;
  city: string | null; start_at: string; end_at: string | null; cover_image_url: string | null;
  organizer_id: string;
  purchase_mode?: 'internal' | 'external'; purchase_url?: string | null;
  purchase_button_label?: string | null; purchase_button_enabled?: boolean;
};
type OrganizerRow = { name: string; logo_url: string | null };
type TicketRow = {
  id: string; name: string; description: string | null; price: number;
  currency: string; quantity_total: number; quantity_reserved: number;
  quantity_sold: number; sales_start_at: string | null; sales_end_at: string | null;
};

// Default facilities surfaced on every event. The schema does not store a
// per-event facility list (see IMPLEMENTATION-NOTES), so a consistent baseline
// is shown; organizers can expand the description field for event-specific perks.
const DEFAULT_FACILITIES = [
  'Check-in digital via QR Code',
  'E-ticket dikirim otomatis setelah pembayaran terverifikasi',
  'Pembayaran aman melalui Midtrans',
  'Dukungan pembeli via WhatsApp/email pemesan',
];

const dateFormat = (value: string) => new Intl.DateTimeFormat('id-ID', {
  dateStyle: 'full', timeStyle: 'short', timeZone: 'Asia/Jakarta',
}).format(new Date(value));

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  try {
    const supabase = await createClient();
    const { data } = await supabase
      .from('etx_events')
      .select('title,description,category,city,start_at,cover_image_url')
      .eq('slug', slug).eq('status', 'published').maybeSingle();
    if (!data) return { title: 'Event tidak ditemukan' };
    const event = data as EventRow;
    const description = (event.description || `Beli tiket untuk ${event.title} di LOKET STORE. Pembayaran aman via Midtrans, e-ticket QR otomatis.`).slice(0, 160);
    const cover = safeImageUrl(event.cover_image_url);
    return {
      title: event.title,
      description,
      alternates: { canonical: `/events/${slug}` },
      openGraph: {
        type: 'website',
        title: `${event.title} · LOKET STORE`,
        description,
        url: `/events/${slug}`,
        images: cover ? [{ url: cover, width: 1200, height: 630, alt: event.title }] : undefined,
      },
      twitter: {
        card: 'summary_large_image',
        title: event.title,
        description,
        images: cover ? [cover] : undefined,
      },
    };
  } catch {
    return { title: 'Event' };
  }
}

export default async function EventDetailPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  // Same graceful degradation as the catalog list: without Supabase env vars
  // show a friendly panel instead of an unhandled 500.
  let supabase: Awaited<ReturnType<typeof createClient>>;
  try {
    supabase = await createClient();
  } catch {
    return (
      <main className="wrap section" style={{ maxWidth: 760 }}>
        <Link href="/events" className="back-link">← Kembali ke daftar event</Link>
        <section className="event-panel" style={{ marginTop: 20 }}>
          <span className="eyebrow">EVENT LOKET STORE</span>
          <h1 style={{ marginTop: 8 }}>Katalog belum terhubung</h1>
          <p className="muted">Periksa konfigurasi Supabase untuk menampilkan detail event.</p>
        </section>
      </main>
    );
  }
  const { data: eventData, error } = await supabase.from('etx_events')
    .select('id,title,slug,description,category,venue_name,address,city,start_at,end_at,cover_image_url,purchase_mode,purchase_url,purchase_button_label,purchase_button_enabled,organizer_id')
    .eq('slug', slug).eq('status', 'published').maybeSingle();
  if (error || !eventData) notFound();
  const event = eventData as EventRow;

  // Promoter = the verified organizer of the event. The schema stores organizer
  // branding (name + logo_url) on etx_organizers; anon RLS exposes verified
  // organizers, so this needs no schema change.
  let organizer: OrganizerRow | null = null;
  try {
    const { data: orgData } = await supabase
      .from('etx_organizers')
      .select('name,logo_url')
      .eq('id', event.organizer_id)
      .eq('verification_status', 'verified')
      .maybeSingle();
    if (orgData) organizer = orgData as OrganizerRow;
  } catch {
    // RLS may hide unverified organizers; promoter block simply stays hidden.
  }

  const { data: ticketData } = await supabase.from('etx_ticket_types')
    .select('id,name,description,price,currency,quantity_total,quantity_reserved,quantity_sold,sales_start_at,sales_end_at')
    .eq('event_id', event.id).eq('is_active', true).order('price', { ascending: true });
  const tickets = (ticketData || []) as TicketRow[];
  const coverImageUrl = safeImageUrl(event.cover_image_url);
  const promoterLogoUrl = safeImageUrl(organizer?.logo_url);
  const externalPurchaseUrl = event.purchase_mode === 'external' ? safeExternalUrl(event.purchase_url) : null;
  const date = dateFormat(event.start_at);
  const availableCount = tickets.reduce((n, t) => n + Math.max(0, t.quantity_total - t.quantity_reserved - t.quantity_sold), 0);

  return (
    <main className="wrap section" style={{ maxWidth: 1080 }}>
      <Link href="/events" className="back-link">← Kembali ke daftar event</Link>

      <section className="event-detail-hero" style={{ marginTop: 20 }}>
        {coverImageUrl ? (
          <img src={coverImageUrl} alt={`Poster ${event.title}`} className="event-detail-cover" width={1200} height={440} />
        ) : (
          <div className="event-detail-cover-placeholder">
            <strong>{event.title}</strong>
          </div>
        )}
        <div className="event-detail-body">
          <span className="eyebrow">{event.category || 'EVENT LOKET STORE'}</span>
          <h1 className="event-detail-title">{event.title}</h1>
          <div className="event-detail-meta">
            <div className="event-detail-meta-item">
              <small>Tanggal &amp; Waktu</small>
              <strong>{date} WIB</strong>
            </div>
            {event.end_at && (
              <div className="event-detail-meta-item">
                <small>Waktu Selesai</small>
                <strong>{dateFormat(event.end_at)} WIB</strong>
              </div>
            )}
            <div className="event-detail-meta-item">
              <small>Tempat</small>
              <strong>{event.venue_name || 'Lokasi akan diumumkan'}</strong>
            </div>
            <div className="event-detail-meta-item">
              <small>Kota</small>
              <strong>{event.city || 'Indonesia'}</strong>
            </div>
            {tickets.length > 0 && (
              <div className="event-detail-meta-item">
                <small>Tiket Tersedia</small>
                <strong>{availableCount} tiket</strong>
              </div>
            )}
          </div>
          {event.address && <p className="event-detail-address">{event.address}</p>}
          {organizer && (
            <div className="event-promoter" itemScope itemType="https://schema.org/Organization">
              {promoterLogoUrl ? (
                <img src={promoterLogoUrl} alt={`Logo ${organizer.name}`} className="event-promoter-logo" width={44} height={44} itemProp="logo" />
              ) : (
                <span className="event-promoter-logo" aria-hidden="true" style={{ display: 'grid', placeItems: 'center', color: 'var(--navy)', fontWeight: 800 }}>
                  {organizer.name.charAt(0).toUpperCase()}
                </span>
              )}
              <div className="event-promoter-meta">
                <small>Promotor</small>
                <strong itemProp="name">{organizer.name}</strong>
              </div>
            </div>
          )}
        </div>
      </section>

      <EventDetailTabs />

      <div className="event-detail-grid" style={{ marginTop: 24 }}>
        <div style={{ display: 'grid', gap: 16, alignContent: 'start' }}>
          <section id="deskripsi-event" className="event-panel event-detail-anchor" aria-labelledby="deskripsi-heading">
            <h2 id="deskripsi-heading">Deskripsi event</h2>
            {event.description ? (
              <p style={{ color: 'var(--text-muted)', lineHeight: 1.85, whiteSpace: 'pre-wrap', margin: 0 }}>{event.description}</p>
            ) : (
              <p className="muted">Deskripsi event akan diperbarui oleh penyelenggara.</p>
            )}
          </section>
          <section id="syarat-ketentuan" className="event-panel event-detail-anchor" aria-labelledby="syarat-heading">
            <h2 id="syarat-heading">Syarat dan ketentuan</h2>
            <ul style={{ paddingLeft: 20, margin: 0, color: 'var(--text-muted)', lineHeight: 1.85, fontSize: 14 }}>
              <li>Pastikan data pemesan yang dimasukkan benar dan dapat dihubungi.</li>
              <li>Tiket berlaku sesuai tanggal, waktu, dan lokasi event yang tertera.</li>
              <li>QR Code e-ticket hanya dapat digunakan satu kali untuk proses check-in.</li>
              <li>Setiap pemegang tiket wajib menunjukkan e-ticket (QR Code) saat check-in.</li>
              <li>Ketentuan khusus dari penyelenggara event mengikuti informasi resmi yang diumumkan untuk event ini.</li>
            </ul>
          </section>
          <section id="fasilitas-event" className="event-panel event-detail-anchor" aria-labelledby="fasilitas-heading">
            <h2 id="fasilitas-heading">Fasilitas</h2>
            <ul className="event-facilities">
              {DEFAULT_FACILITIES.map((facility) => (
                <li key={facility} className="event-facility-chip">{facility}</li>
              ))}
            </ul>
            <p className="muted" style={{ fontSize: 12, marginTop: 12 }}>Fasilitas tambahan dari penyelenggara mengikuti pengumuman resmi event.</p>
          </section>
        </div>
        <section className="event-panel" style={{ alignSelf: 'start' }}>
          <h2>Tertarik mengikuti event ini?</h2>
          <p style={{ color: 'var(--text-muted)', lineHeight: 1.7, fontSize: 14 }}>
            Lihat kategori, harga, dan ketersediaan tiket. Pembelian dapat dilakukan tanpa membuat akun atau login.
          </p>
          {event.purchase_button_enabled !== false && event.purchase_mode === 'external' && externalPurchaseUrl ? (
            <a href={externalPurchaseUrl} className="btn block" rel="noopener noreferrer" target="_blank">{event.purchase_button_label || 'Beli Tiket Sekarang'} →</a>
          ) : event.purchase_button_enabled !== false && (event.purchase_mode || 'internal') === 'internal' && tickets.length ? (
            <Link href={`/events/${event.slug}/tickets`} className="btn block">{event.purchase_button_label || 'Beli Tiket Sekarang'} →</Link>
          ) : (
            <p className="muted">{event.purchase_button_enabled === false ? 'Pembelian tiket untuk event ini sedang ditutup.' : event.purchase_mode === 'external' ? 'URL pembelian eksternal belum diatur oleh Super Admin.' : 'Tiket belum tersedia untuk event ini.'}</p>
          )}
          <p className="muted" style={{ fontSize: 12, marginTop: 14 }}>
            {(event.purchase_mode || 'internal') === 'internal' ? 'Pembayaran diproses melalui Midtrans. E-ticket diterbitkan setelah pembayaran berhasil dikonfirmasi.' : 'Proses pembelian dan pembayaran mengikuti situs tujuan resmi event ini.'}
          </p>
        </section>
      </div>
    </main>
  );
}
