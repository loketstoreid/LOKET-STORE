'use client';

import Link from 'next/link';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { createClient } from '@/lib/supabase-browser';
import { safeExternalUrl } from '@/lib/safe-image-url';

type OrderSummary = {
  order_number: string;
  status: string;
  total_amount: number;
  currency: string;
  expires_at: string;
};

// Three-minute user-facing countdown. It is not authoritative order expiry:
// the backend owns expiry and must confirm `expired` before the UI redirects.
const COUNTDOWN_SECONDS = 180;
const WARNING_THRESHOLD = 10;

function safeOrderStatus(value: string | null | undefined): string {
  return (typeof value === 'string' && value) ? value.toUpperCase() : '—';
}

function PendingContent() {
  const params = useSearchParams();
  const orderNumber = params.get('order') || '';
  const [access, setAccess] = useState('');
  const [payUrl, setPayUrl] = useState('');
  const [order, setOrder] = useState<OrderSummary | null>(null);
  const [remaining, setRemaining] = useState(COUNTDOWN_SECONDS);
  const [expired, setExpired] = useState(false);
  const [countdownElapsed, setCountdownElapsed] = useState(false);
  const [loadingOrder, setLoadingOrder] = useState(true);
  const redirectedRef = useRef(false);

  // Read the guest access token + Midtrans redirect URL from the URL fragment.
  // They were placed there by the checkout so they never reach server logs or
  // the Referer header. The redirect URL is validated to be an absolute
  // https/http URL before it is ever rendered as an href — a `javascript:` or
  // `data:` value placed in the fragment by an attacker cannot execute here.
  useEffect(() => {
    const fragment = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const token = fragment.get('access') || window.sessionStorage.getItem(`etx-guest-access:${orderNumber}`) || '';
    const rawPay = fragment.get('pay') || '';
    const safePay = safeExternalUrl(rawPay);
    if (token) {
      setAccess(token);
      window.sessionStorage.setItem(`etx-guest-access:${orderNumber}`, token);
    }
    if (safePay) setPayUrl(safePay);
    // Strip the fragment so the credentials are not retained in the address bar
    // or shared accidentally.
    if (window.location.hash) {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
    }
  }, [orderNumber]);

  // Fetch the order summary for display. The countdown starts independently,
  // but the backend remains authoritative for the order's actual status.
  useEffect(() => {
    if (!orderNumber || !access) { setLoadingOrder(false); return; }
    let active = true;
    const supabase = createClient();
    supabase.functions.invoke('etx-guest-order-status', { body: { order_number: orderNumber, access_token: access } })
      .then(({ data, error }) => {
        if (!active) return;
        if (!error && data?.success && data.order) setOrder(data.order as OrderSummary);
      })
      .catch(() => { /* status fetch is best-effort; countdown still runs */ })
      .finally(() => { if (active) setLoadingOrder(false); });
    return () => { active = false; };
  }, [orderNumber, access]);

  // The 3-minute countdown: ticks every second. The updater is kept pure —
  // reaching zero is handled by a separate effect that watches `remaining`,
  // which is correct under StrictMode (no side effects inside setState).
  useEffect(() => {
    if (expired || countdownElapsed) return;
    const id = window.setInterval(() => {
      setRemaining(prev => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(id);
  }, [expired, countdownElapsed]);

  // The three-minute UI timer is not authoritative: the database order has its
  // own expiry timestamp (currently 15 minutes). Reaching 00:00 must never
  // falsely expire an order or redirect a buyer while Midtrans can still accept
  // payment. Start server-side status verification instead.
  useEffect(() => {
    if (remaining === 0) setCountdownElapsed(true);
  }, [remaining]);

  // Poll the trusted guest-status endpoint after the display timer ends. Only
  // the backend's explicit `expired` order status authorizes the home redirect.
  useEffect(() => {
    if (!countdownElapsed || !orderNumber || !access || expired) return;
    let active = true;
    // `window.setTimeout` returns a numeric timer id in the browser. Under
    // @types/node + lib "dom", `ReturnType<typeof setTimeout>` resolves to the
    // Node `Timeout` overload and fails tsc/next-build, so the browser id type
    // is spelled out explicitly.
    let timer: number | undefined;
    const supabase = createClient();
    const checkStatus = async () => {
      try {
        const { data, error } = await supabase.functions.invoke('etx-guest-order-status', {
          body: { order_number: orderNumber, access_token: access },
        });
        if (!active) return;
        if (!error && data?.success && data.order) {
          setOrder(data.order as OrderSummary);
          if (data.order.status === 'expired') {
            setExpired(true);
            return;
          }
          if (data.order.status === 'paid') {
            window.location.assign(`/payment/result?order=${encodeURIComponent(orderNumber)}`);
            return;
          }
        }
      } catch {
        // Retry transient failures; never infer expiry from a network error.
      }
      if (active) timer = window.setTimeout(checkStatus, 3000);
    };
    void checkStatus();
    return () => {
      active = false;
      if (timer) window.clearTimeout(timer);
    };
  }, [countdownElapsed, orderNumber, access, expired]);

  // An initially expired order is also authoritative and can redirect.
  useEffect(() => {
    if (order?.status === 'expired') setExpired(true);
  }, [order]);

  // Redirect only after the backend confirms the order is expired.
  useEffect(() => {
    if (!expired || redirectedRef.current) return;
    redirectedRef.current = true;
    const id = window.setTimeout(() => { window.location.assign('/'); }, 4000);
    return () => window.clearTimeout(id);
  }, [expired]);

  const minutes = Math.floor(remaining / 60);
  const seconds = remaining % 60;
  const timeText = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  const isWarning = !expired && remaining <= WARNING_THRESHOLD && remaining > 0;

  // Screen-reader announcement only at meaningful milestones so the live region
  // is not chatty (announcing every second is noisy). role="timer" with
  // aria-live="off" keeps the visual timer accessible without spam.
  const srAnnouncement = useMemo(() => {
    if (expired) return 'Waktu pembayaran habis.';
    if (remaining === 60) return 'Sisa waktu pembayaran satu menit.';
    if (remaining === 10) return 'Sisa waktu pembayaran sepuluh detik.';
    return '';
  }, [remaining, expired]);

  const totalLabel = order
    ? new Intl.NumberFormat('id-ID', { style: 'currency', currency: order.currency || 'IDR', maximumFractionDigits: 0 }).format(Number(order.total_amount))
    : null;

  return (
    <main className="payment-pending-page">
      <div className="payment-pending-wrap">
        <section className="payment-pending-card">
          <span className="payment-pending-eyebrow">PEMBAYARAN MIDTRANS</span>
          <h1>{expired ? 'Waktu pembayaran habis' : 'Selesaikan pembayaran Anda'}</h1>
          <p>
            {expired
              ? 'Status kedaluwarsa telah dikonfirmasi oleh server. Anda akan diarahkan kembali ke beranda. Silakan lakukan pemesanan ulang jika masih ingin membeli tiket.'
              : countdownElapsed
                ? 'Batas waktu tampilan 3 menit telah berakhir. Kami sedang memverifikasi status pesanan langsung ke server. Jangan menganggap pesanan kedaluwarsa sebelum status dikonfirmasi.'
                : 'Tekan tombol di bawah untuk membuka halaman pembayaran aman Midtrans. Selesaikan pembayaran sebelum waktu habis.'}
          </p>

          {!expired && (
            <div className="payment-countdown" role="timer" aria-live="off" aria-label={`Sisa waktu pembayaran ${timeText}`}>
              <span className="payment-countdown-label">Sisa waktu pembayaran</span>
              <span className={`payment-countdown-time${isWarning ? ' is-warning' : ''}`} aria-hidden="true">{timeText}</span>
              <span className="payment-countdown-hint">
                {isWarning
                  ? 'Waktu pembayaran hampir habis. Segera selesaikan pembayaran.'
                  : 'Pembayaran diproses langsung oleh Midtrans. E-ticket diterbitkan otomatis setelah pembayaran terverifikasi.'}
              </span>
              <span className="ls-sr-only" role="status" aria-live="polite">{srAnnouncement}</span>
            </div>
          )}

          {countdownElapsed && !expired && (
            <div className="payment-pending-alert" role="status" aria-live="polite">
              {loadingOrder ? 'Memuat status pesanan…' : 'Memverifikasi status pembayaran dengan server…'}
            </div>
          )}
          {expired && <div className="payment-pending-alert" role="alert">Status pesanan kedaluwarsa telah dikonfirmasi. Mengalihkan ke beranda…</div>}

          {!loadingOrder && order && (
            <div className="payment-pending-summary">
              <div className="payment-pending-summary-row"><span>Nomor pesanan</span><strong>{order.order_number}</strong></div>
              {totalLabel && <div className="payment-pending-summary-row"><span>Total</span><strong>{totalLabel}</strong></div>}
              <div className="payment-pending-summary-row">
                <span>Status</span>
                <strong>{expired ? 'KEDALUWARSA' : safeOrderStatus(order.status)}</strong>
              </div>
            </div>
          )}

          <div className="payment-pending-actions" style={{ marginTop: 24 }}>
            {!expired && !countdownElapsed && payUrl && (
              <a className="btn" href={payUrl} rel="noopener noreferrer" target="_blank" referrerPolicy="no-referrer">Bayar sekarang di Midtrans →</a>
            )}
            {!expired && (!payUrl || countdownElapsed) && (
              <Link className="btn" href={`/payment/result?order=${encodeURIComponent(orderNumber)}`}>Cek status pembayaran</Link>
            )}
            <Link className="btn secondary" href="/">Kembali ke beranda</Link>
          </div>

          <div className="payment-pending-trust" style={{ marginTop: 22 }}>
            <span>🔒 Pembayaran terenkripsi</span>
            <span>✓ Verifikasi otomatis Midtrans</span>
            <span>🎫 E-ticket QR otomatis</span>
          </div>
        </section>
      </div>
    </main>
  );
}

export default function PaymentPendingPage() {
  return (
    <Suspense fallback={<main className="payment-pending-page"><div className="payment-pending-wrap"><section className="payment-pending-card"><h1>Memuat pembayaran…</h1></section></div></main>}>
      <PendingContent />
    </Suspense>
  );
}
