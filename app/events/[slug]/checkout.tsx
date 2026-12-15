'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase-browser';
import { readFunctionError, translateCode } from '@/lib/function-error';

type Ticket = {
  id: string; name: string; description: string | null; price: number; currency: string;
  available: number; salesStartAt: string | null; salesEndAt: string | null;
};

type Holder = {
  name: string;
  whatsapp: string;
  email: string;
  ticketTypeId: string;
};

const money = (value: number) => new Intl.NumberFormat('id-ID', {
  style: 'currency', currency: 'IDR', maximumFractionDigits: 0,
}).format(value);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const WA_RE = /^[\d+\-\s()]{8,20}$/;

function emptyHolder(ticketTypeId: string): Holder {
  return { name: '', whatsapp: '', email: '', ticketTypeId };
}

export function EventCheckout({ tickets }: { tickets: Ticket[] }) {
  const [step, setStep] = useState(0);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  // Tracks which ticket rows have their quantity controls expanded (PILIH TIKET toggle).
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [buyerName, setBuyerName] = useState('');
  const [buyerEmail, setBuyerEmail] = useState('');
  const [identityType, setIdentityType] = useState('KTP');
  const [identityNumber, setIdentityNumber] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [address, setAddress] = useState('');
  // One holder form per ticket, keyed by slot index (0..totalQuantity-1). Using a
  // keyed array keeps each attendee's data tied to its slot so reducing the
  // quantity never shuffles or loses the data the user already entered.
  const [holders, setHolders] = useState<Holder[]>([]);
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const checkoutRequestId = useRef<string | null>(null);
  const checkoutStorageKey = () => `etx-checkout-request-id:${window.location.pathname}`;
  const resetCheckoutRequest = () => { checkoutRequestId.current = null; if (typeof window !== 'undefined') window.sessionStorage.removeItem(checkoutStorageKey()); };

  const now = Date.now();
  const selected = useMemo(() => tickets.filter(t => (quantities[t.id] || 0) > 0)
    .map(t => ({ ...t, quantity: quantities[t.id] || 0 })), [tickets, quantities]);
  const totalQuantity = selected.reduce((sum, t) => sum + t.quantity, 0);
  const total = selected.reduce((sum, t) => sum + t.price * t.quantity, 0);

  // Expand the holder array to match the new total quantity. New slots inherit
  // the first selected category so the "Kategori Tiket" dropdown is pre-filled;
  // existing slots are preserved untouched (no data loss, no swap). Runs as an
  // effect so we never mutate state during render.
  const firstSelectedTypeId = selected[0]?.id || '';
  useEffect(() => {
    setHolders(prev => {
      if (prev.length === totalQuantity) return prev;
      if (prev.length > totalQuantity) return prev.slice(0, totalQuantity);
      const next = [...prev];
      while (next.length < totalQuantity) next.push(emptyHolder(firstSelectedTypeId));
      return next;
    });
  }, [totalQuantity, firstSelectedTypeId]);

  const setQuantity = (ticket: Ticket, quantity: number) => {
    setError('');
    resetCheckoutRequest();
    setQuantities(old => {
      const next = { ...old };
      if (quantity <= 0) delete next[ticket.id];
      else next[ticket.id] = quantity;
      return next;
    });
  };

  const toggleExpand = (ticketId: string) => {
    setExpanded(old => ({ ...old, [ticketId]: !old[ticketId] }));
    setError('');
  };

  const updateHolder = (index: number, patch: Partial<Holder>) => {
    setHolders(prev => prev.map((h, i) => (i === index ? { ...h, ...patch } : h)));
  };

  function copyBuyerToHolder(index: number) {
    setHolders(prev => prev.map((h, i) => (i === index ? {
      ...h,
      name: buyerName,
      whatsapp: whatsapp,
      email: buyerEmail,
    } : h)));
  }

  function validateHolders(): string | null {
    for (let i = 0; i < holders.length; i++) {
      const h = holders[i];
      if (!h || h.name.trim().length < 2) return `Nama pemegang tiket #${i + 1} minimal 2 karakter.`;
      if (!WA_RE.test(h.whatsapp.trim()) || h.whatsapp.replace(/\D/g, '').length < 9) return `Nomor WhatsApp pemegang tiket #${i + 1} tidak valid.`;
      if (!EMAIL_RE.test(h.email.trim())) return `Email pemegang tiket #${i + 1} tidak valid.`;
      if (!tickets.some(t => t.id === h.ticketTypeId)) return `Kategori tiket pemegang tiket #${i + 1} tidak valid.`;
    }
    // The number of holders must exactly match the number of tickets, and the
    // distribution of categories among holders must match the selected quantities.
    const neededByType: Record<string, number> = {};
    for (const t of selected) neededByType[t.id] = t.quantity;
    for (const h of holders) {
      neededByType[h.ticketTypeId] = (neededByType[h.ticketTypeId] || 0) - 1;
    }
    for (const id of Object.keys(neededByType)) {
      if (neededByType[id] !== 0) return 'Jumlah pemegang tiket per kategori tidak sesuai dengan tiket yang dipilih.';
    }
    return null;
  }

  function chooseStep(next: number) {
    setError('');
    if (next === 1) {
      if (!selected.length) { setError('Pilih minimal satu kategori tiket.'); return; }
      if (totalQuantity > 20) { setError('Maksimal 20 tiket dalam satu transaksi.'); return; }
      const unavailable = selected.find(t => t.quantity > t.available ||
        (t.salesStartAt && new Date(t.salesStartAt).getTime() > now) ||
        (t.salesEndAt && new Date(t.salesEndAt).getTime() < now));
      if (unavailable) { setError(`Kategori ${unavailable.name} sudah tidak tersedia atau penjualannya ditutup.`); return; }
    }
    if (next === 2 && (buyerName.trim().length < 2 ||
      !EMAIL_RE.test(buyerEmail) || identityNumber.trim().length < 4 ||
      whatsapp.replace(/\D/g, '').length < 9 || address.trim().length < 8)) {
      setError('Lengkapi seluruh data pemesan dengan benar sebelum melanjutkan.'); return;
    }
    if (next === 3) {
      const holderError = validateHolders();
      if (holderError) { setError(holderError); return; }
    }
    setStep(next);
  }

  async function createOrder() {
    setError('');
    if (!selected.length || totalQuantity < 1 || totalQuantity > 20 ||
      selected.some(t => t.quantity > t.available ||
        (t.salesStartAt && new Date(t.salesStartAt).getTime() > Date.now()) ||
        (t.salesEndAt && new Date(t.salesEndAt).getTime() < Date.now()))) {
      setError('Periksa kembali kategori dan jumlah tiket. Kuota mungkin berubah.'); return;
    }
    const holderError = validateHolders();
    if (holderError) { setError(holderError); return; }
    if (!agreed) { setError('Mohon setujui syarat pemesanan terlebih dahulu.'); return; }
    setBusy(true);
    try {
      const supabase = createClient();
      if (!checkoutRequestId.current) {
        checkoutRequestId.current = window.sessionStorage.getItem(checkoutStorageKey()) || crypto.randomUUID();
        window.sessionStorage.setItem(checkoutStorageKey(), checkoutRequestId.current);
      }
      const { data, error: invokeError } = await supabase.functions.invoke('etx-create-order', {
        body: {
          checkout_request_id: checkoutRequestId.current,
          items: selected.map(t => ({ ticket_type_id: t.id, quantity: t.quantity })),
          buyer_name: buyerName.trim(), buyer_email: buyerEmail.trim(),
          buyer_identity_type: identityType, buyer_identity_number: identityNumber.trim(),
          buyer_whatsapp: whatsapp.trim(), buyer_address: address.trim(),
          ticket_holders: holders.map(h => ({
            name: h.name.trim(),
            whatsapp: h.whatsapp.trim(),
            email: h.email.trim().toLowerCase(),
            ticket_type_id: h.ticketTypeId,
          })),
        },
      });
      if (invokeError) throw new Error(await readFunctionError(invokeError, 'Tidak dapat menghubungi layanan pembayaran.'));
      if (!data?.success || !data?.payment?.redirect_url || !data?.guest_access?.token || !data?.order?.number) {
        throw new Error(translateCode(String(data?.message || data?.error || 'Transaksi belum berhasil dibuat.')));
      }
      // Hand off to the in-app dark payment page (3-min countdown) instead of
      // jumping straight to Midtrans. The redirect_url + guest token travel in
      // the URL fragment so they never reach server logs or referrers.
      const pending = new URL('/payment/pending', window.location.origin);
      pending.searchParams.set('order', data.order.number);
      pending.hash = `access=${data.guest_access.token}&pay=${encodeURIComponent(data.payment.redirect_url)}`;
      window.sessionStorage.setItem(`etx-guest-access:${data.order.number}`, data.guest_access.token);
      window.location.assign(pending.toString());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Checkout gagal. Silakan coba kembali.');
      setBusy(false);
    }
  }

  const steps = ['Pilih tiket', 'Data pemesan', 'Data pemegang tiket', 'Pembayaran'];

  return (
    <section className="checkout-section">
      <div className="checkout-steps" aria-label="Tahapan pemesanan">
        {steps.map((name, index) => (
          <div key={name} className={`checkout-step ${step === index ? 'is-active' : ''} ${step >= index ? 'is-done' : ''}`}>
            <span className="checkout-step-num">{index + 1}</span>
            <span className="checkout-step-name">{name}</span>
          </div>
        ))}
      </div>

      {step === 0 && (
        <div className="checkout-step-content">
          <div>
            <h3>Pilih kategori tiket</h3>
            <p className="muted checkout-help">Pilih satu atau beberapa kategori. Semua kategori akan dibayar dalam satu transaksi. Tekan <strong>Pilih Tiket</strong> pada kategori untuk mengatur jumlah.</p>
          </div>
          {tickets.map(ticket => {
            const quantity = quantities[ticket.id] || 0;
            const soldOut = ticket.available < 1;
            const closed = (ticket.salesStartAt && new Date(ticket.salesStartAt).getTime() > now) ||
              (ticket.salesEndAt && new Date(ticket.salesEndAt).getTime() < now);
            const isExpanded = !!expanded[ticket.id];
            return (
              <div key={ticket.id} className={`checkout-ticket-row ${quantity ? 'is-selected' : ''} ${soldOut || closed ? 'is-disabled' : ''}`}>
                <div className="checkout-ticket-info">
                  <strong className="checkout-ticket-name">{ticket.name}</strong>
                  {ticket.description && <small className="checkout-ticket-desc">{ticket.description}</small>}
                  <small className="checkout-ticket-meta">
                    {soldOut ? 'Kuota habis' : closed ? 'Penjualan belum dibuka / sudah ditutup' : `${ticket.available} tiket tersedia`}
                  </small>
                </div>
                <strong className="checkout-ticket-price">{money(ticket.price)}</strong>
                {!soldOut && !closed && (
                  <div className="checkout-qty-control">
                    {isExpanded ? (
                      <>
                        <span className="checkout-qty-label">{quantity ? `Jumlah dipilih: ${quantity}` : 'Tentukan jumlah tiket'}</span>
                        <div className="checkout-qty-buttons">
                          <button type="button" aria-label={`Kurangi ${ticket.name}`} onClick={() => setQuantity(ticket, quantity - 1)} disabled={quantity <= 0} className="btn secondary checkout-qty-btn">−</button>
                          <strong className="checkout-qty-value">{quantity}</strong>
                          <button type="button" aria-label={`Tambah ${ticket.name}`} onClick={() => setQuantity(ticket, quantity + 1)} disabled={quantity >= ticket.available || totalQuantity >= 20} className="btn secondary checkout-qty-btn">+</button>
                        </div>
                      </>
                    ) : (
                      <button type="button" className="btn block" onClick={() => toggleExpand(ticket.id)}>
                        {quantity ? `Ubah jumlah (${quantity})` : 'Pilih Tiket'}
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          <div className="checkout-summary-bar">
            <span>Total {totalQuantity} tiket</span>
            <strong>{money(total)}</strong>
          </div>
          <button type="button" className="btn block" onClick={() => chooseStep(1)} disabled={totalQuantity < 1}>Lanjutkan ke data pemesan →</button>
        </div>
      )}

      {step === 1 && (
        <div className="checkout-step-content">
          <div>
            <h3>Data pemesan</h3>
            <p className="muted checkout-help">Isi data pemesan utama yang bertanggung jawab atas transaksi. Anda tidak perlu membuat akun atau login.</p>
          </div>
          <label className="checkout-field">Nama lengkap
            <input required minLength={2} maxLength={100} autoComplete="name" value={buyerName} onChange={e => { resetCheckoutRequest(); setBuyerName(e.target.value); }} placeholder="Nama sesuai identitas" />
          </label>
          <label className="checkout-field">Email aktif
            <input required type="email" maxLength={254} autoComplete="email" value={buyerEmail} onChange={e => { resetCheckoutRequest(); setBuyerEmail(e.target.value); }} placeholder="nama@email.com" />
          </label>
          <label className="checkout-field">Nomor WhatsApp
            <input required type="tel" minLength={9} maxLength={20} autoComplete="tel" value={whatsapp} onChange={e => { resetCheckoutRequest(); setWhatsapp(e.target.value); }} placeholder="08xxxxxxxxxx" />
          </label>
          <div className="checkout-field-row">
            <label className="checkout-field">Jenis identitas
              <select value={identityType} onChange={e => { resetCheckoutRequest(); setIdentityType(e.target.value); }}>
                <option value="KTP">KTP</option>
                <option value="SIM">SIM</option>
                <option value="PASPOR">Paspor</option>
                <option value="KARTU_PELAJAR">Kartu Pelajar</option>
                <option value="LAINNYA">Lainnya</option>
              </select>
            </label>
            <label className="checkout-field">Nomor identitas
              <input required minLength={4} maxLength={50} value={identityNumber} onChange={e => { resetCheckoutRequest(); setIdentityNumber(e.target.value); }} placeholder="Nomor identitas" />
            </label>
          </div>
          <label className="checkout-field">Alamat lengkap
            <textarea required minLength={8} maxLength={500} autoComplete="street-address" value={address} onChange={e => { resetCheckoutRequest(); setAddress(e.target.value); }} placeholder="Alamat lengkap" style={{ minHeight: 88, resize: 'vertical' }} />
          </label>
          <div className="checkout-button-row">
            <button type="button" className="btn secondary" onClick={() => setStep(0)}>← Kembali</button>
            <button type="button" className="btn" onClick={() => chooseStep(2)}>Isi data pemegang tiket →</button>
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="checkout-step-content">
          <div>
            <h3>Data pemegang tiket</h3>
            <p className="muted checkout-help">Setiap tiket memerlukan data pemegang tiket (nama, WhatsApp, email, kategori). Isi sesuai jumlah tiket yang dibeli. Data tiap pemegang tiket disimpan terpisah dan tidak akan tertukar.</p>
          </div>
          {totalQuantity === 0 ? (
            <p className="muted">Belum ada tiket yang dipilih.</p>
          ) : (
            <div className="holders-block">
              {holders.map((holder, index) => (
                <div key={index} className="holder-card">
                  <div className="holder-card-head">
                    <span className="holder-card-title">Pemegang Tiket {index + 1}</span>
                    <span className="holder-card-badge">{tickets.find(t => t.id === holder.ticketTypeId)?.name || '—'}</span>
                  </div>
                  <div className="holder-card-fields">
                    <label className="checkout-field">Nama lengkap
                      <input required minLength={2} maxLength={100} value={holder.name} onChange={e => updateHolder(index, { name: e.target.value })} placeholder="Nama pemegang tiket" autoComplete="off" />
                    </label>
                    <div className="checkout-field-row">
                      <label className="checkout-field">Nomor WhatsApp
                        <input required type="tel" maxLength={20} value={holder.whatsapp} onChange={e => updateHolder(index, { whatsapp: e.target.value })} placeholder="08xxxxxxxxxx" autoComplete="off" />
                      </label>
                      <label className="checkout-field">Email
                        <input required type="email" maxLength={254} value={holder.email} onChange={e => updateHolder(index, { email: e.target.value })} placeholder="nama@email.com" autoComplete="off" />
                      </label>
                    </div>
                    <label className="checkout-field">Kategori Tiket
                      <select value={holder.ticketTypeId} onChange={e => updateHolder(index, { ticketTypeId: e.target.value })}>
                        {selected.map(t => <option key={t.id} value={t.id}>{t.name} — {money(t.price)}</option>)}
                      </select>
                    </label>
                    {index === 0 && buyerName && (
                      <label className="holder-same-as-buyer">
                        <input type="checkbox" onChange={e => { if (e.target.checked) copyBuyerToHolder(index); }} />
                        <span>Samakan dengan data pemesan</span>
                      </label>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className="checkout-button-row">
            <button type="button" className="btn secondary" onClick={() => setStep(1)} disabled={busy}>← Kembali</button>
            <button type="button" className="btn" onClick={() => chooseStep(3)}>Periksa pesanan →</button>
          </div>
        </div>
      )}

      {step === 3 && (
        <div className="checkout-step-content">
          <div>
            <h3>Konfirmasi &amp; pembayaran</h3>
            <p className="muted checkout-help">Semua kategori di bawah ini dibayar sekaligus dalam satu transaksi.</p>
          </div>
          <div className="checkout-review-card">
            {selected.map(t => (
              <div key={t.id} className="checkout-review-row">
                <span>{t.name} × {t.quantity}</span>
                <strong>{money(t.price * t.quantity)}</strong>
              </div>
            ))}
            <div className="checkout-review-total">
              <strong>Total {totalQuantity} tiket</strong>
              <strong>{money(total)}</strong>
            </div>
          </div>
          <div className="checkout-buyer-card">
            <strong>Data pemesan</strong>
            <p>
              {buyerName}<br />{buyerEmail}<br />{whatsapp}<br />{identityType}: {identityNumber}<br />{address}
            </p>
          </div>
          {holders.length > 0 && (
            <div className="checkout-buyer-card">
              <strong>Data pemegang tiket ({holders.length})</strong>
              {holders.map((h, i) => (
                <p key={i} style={{ margin: '8px 0 0', fontSize: 12.5, color: 'var(--text-muted)', lineHeight: 1.6 }}>
                  #{i + 1} · {tickets.find(t => t.id === h.ticketTypeId)?.name || '—'}<br />
                  {h.name || '—'} · {h.whatsapp || '—'} · {h.email || '—'}
                </p>
              ))}
            </div>
          )}
          <div className="checkout-notice">
            Setelah menekan tombol pembayaran, Anda akan diarahkan ke halaman pembayaran aman LOKET STORE. Satu invoice mencakup seluruh kategori tiket yang dipilih. E-ticket diterbitkan setelah pembayaran berhasil dikonfirmasi oleh Midtrans.
          </div>
          <label className="checkout-agree">
            <input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)} />
            <span>Saya telah memeriksa data pemesanan dan data pemegang tiket, serta menyetujui ketentuan transaksi dan kebijakan penyelenggara event.</span>
          </label>
          <div className="checkout-button-row">
            <button type="button" className="btn secondary" onClick={() => setStep(2)} disabled={busy}>← Ubah data</button>
            <button type="button" className="btn" onClick={createOrder} disabled={busy || !agreed}>{busy ? 'Menyiapkan pembayaran…' : 'Bayar semua tiket'}</button>
          </div>
        </div>
      )}

      {error && <p role="alert" className="checkout-error">{error}</p>}
      <p className="muted checkout-footnote">Pembelian dapat dilakukan tanpa membuat akun atau login. Simpan tautan status pesanan setelah pembayaran untuk mengakses e-ticket.</p>

      <style>{`
        .checkout-section { display: grid; gap: 20px; margin-top: 22px; color: #17213b; }
        .checkout-steps { display: grid; grid-template-columns: repeat(4, minmax(0,1fr)); gap: 8px; padding: 0 0 4px; }
        .checkout-step {
          display: flex; flex-direction: column; align-items: center; gap: 6px;
          padding: 12px 4px 14px;
          border-bottom: 3px solid #e4e8f1;
          color: #929bb0;
          font-size: 11.5px; font-weight: 800; text-align: center;
        }
        .checkout-step.is-active { border-bottom-color: #2b3192; color: #2b3192; }
        .checkout-step-num {
          display: inline-grid; place-items: center; width: 24px; height: 24px;
          border-radius: 50%; background: #edf0f8; color: #77819a; font-size: 12px; font-weight: 800;
        }
        .checkout-step.is-active .checkout-step-num { background: #2b3192; color: #fff; }
        .checkout-step.is-done .checkout-step-num { background: #e9ebfa; color: #2b3192; }
        .checkout-step-content { display: grid; gap: 14px; }
        .checkout-step-content h3 { margin: 0; font-size: 17px; }
        .checkout-help { margin: 4px 0 0; font-size: 13px; }
        .checkout-ticket-row {
          padding: 19px; border-radius: 16px; border: 1px solid #e2e6f0;
          background: #fff; box-shadow: 0 5px 18px rgba(31,45,96,.045); display: grid; grid-template-columns: 1fr auto; gap: 12px; align-items: start;
        }
        .checkout-ticket-row.is-selected { border-color: #2b3192; background: #f5f6ff; box-shadow: 0 0 0 2px rgba(43,49,146,.07); }
        .checkout-ticket-row.is-disabled { opacity: 0.55; }
        .checkout-ticket-info { display: grid; gap: 4px; }
        .checkout-ticket-name { font-size: 15px; }
        .checkout-ticket-desc { color: var(--text-muted); font-size: 13px; line-height: 1.5; }
        .checkout-ticket-meta { color: var(--text-muted); font-size: 12px; }
        .checkout-ticket-price { color: #2b3192; font-weight: 800; white-space: nowrap; }
        .checkout-qty-control { grid-column: 1 / -1; display: flex; justify-content: space-between; align-items: center; margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--line); gap: 10px; flex-wrap: wrap; }
        .checkout-qty-label { font-size: 12px; color: var(--text-muted); }
        .checkout-qty-buttons { display: flex; align-items: center; gap: 10px; }
        .checkout-qty-btn { min-width: 36px; height: 36px; padding: 0; display: grid; place-items: center; }
        .checkout-qty-value { min-width: 24px; text-align: center; }
        .checkout-summary-bar {
          display: flex; justify-content: space-between; align-items: center;
          padding: 17px 0; border-top: 1px solid #e6e9f1; color: #28334f;
        }
        .checkout-summary-bar strong { font-size: 20px; color: #2b3192; }
        .checkout-field { display: grid; gap: 7px; color: var(--text); font-size: 13px; font-weight: 700; }
        .checkout-field input, .checkout-field select, .checkout-field textarea {
          padding: 13px 14px; border: 1px solid #dfe4ef; border-radius: 11px;
          background: #fff; color: #17213b; font: inherit; font-size: 14px;
        }
        .checkout-field input:focus, .checkout-field select:focus, .checkout-field textarea:focus {
          outline: none; border-color: #2b3192; box-shadow: 0 0 0 3px rgba(43,49,146,.12);
        }
        .checkout-field-row { display: grid; grid-template-columns: minmax(0,.8fr) minmax(0,1.2fr); gap: 10px; }
        .checkout-button-row { display: flex; gap: 10px; }
        .checkout-button-row .btn { flex: 1; }
        .checkout-section .btn:not(.secondary) { background: #2b3192; border-color: #2b3192; border-radius: 11px; font-weight: 800; }
        .checkout-section .btn:not(.secondary):hover { background: #202674; border-color: #202674; }
        .checkout-section .btn.secondary { border-radius: 11px; }
        .checkout-review-card { border: 1px solid #e2e6f0; border-radius: 14px; padding: 17px; background: #f8f9fd; }
        .checkout-review-row { display: flex; justify-content: space-between; gap: 12px; margin-bottom: 10px; font-size: 13px; color: var(--text); }
        .checkout-review-total { display: flex; justify-content: space-between; gap: 12px; margin-top: 14px; padding-top: 13px; border-top: 1px solid var(--line); color: var(--navy); }
        .checkout-review-total strong:last-child { font-size: 20px; }
        .checkout-buyer-card { border: 1px solid var(--line); border-radius: var(--radius); padding: 15px; }
        .checkout-buyer-card p { margin: 8px 0 0; color: var(--text-muted); line-height: 1.7; font-size: 13px; }
        .checkout-notice { padding: 14px; background: var(--warning-bg); border: 1px solid #f1dfb4; border-radius: var(--radius); color: #74551b; font-size: 12px; line-height: 1.65; }
        .checkout-agree { display: flex; gap: 10px; align-items: start; font-size: 12px; line-height: 1.6; color: var(--text-muted); }
        .checkout-agree input { margin-top: 3px; width: 17px; height: 17px; flex: 0 0 17px; }
        .checkout-error { color: var(--danger); background: var(--danger-bg); border: 1px solid #f3c9c7; border-radius: var(--radius); padding: 12px; margin: 0; font-size: 13px; }
        .checkout-footnote { font-size: 11px; margin: 0; }
        @media (max-width: 520px) {
          .checkout-field-row { grid-template-columns: 1fr; }
          .checkout-ticket-row { grid-template-columns: 1fr; }
          .checkout-qty-control { justify-content: stretch; }
          .checkout-qty-buttons { justify-content: center; width: 100%; }
        }
      `}</style>
    </section>
  );
}
