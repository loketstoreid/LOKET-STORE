import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});
const toHex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (value: string) => toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))));
const hmac256 = async (secret: string, value: string) => {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return toHex(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value))));
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply({ error: 'METHOD_NOT_ALLOWED' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const serverKey = Deno.env.get('MIDTRANS_SERVER_KEY');
  const isProduction = Deno.env.get('MIDTRANS_IS_PRODUCTION') === 'true';
  const siteUrl = Deno.env.get('LOKET_STORE_SITE_URL') || Deno.env.get('ETATIX_SITE_URL');
  const checkoutSecret = Deno.env.get('CHECKOUT_TOKEN_SECRET');
  // Production checkout is deliberately fail-closed: never fall back to Sandbox.
  if (!isProduction) return reply({ error: 'PAYMENT_PRODUCTION_NOT_ENABLED' }, 503);
  if (serverKey?.startsWith('SB-Mid-server-')) return reply({ error: 'SANDBOX_SERVER_KEY_REJECTED' }, 503);
  if (!supabaseUrl || !serviceRoleKey || !serverKey || !siteUrl || !checkoutSecret) return reply({ error: 'PAYMENT_CONFIGURATION_MISSING' }, 503);

  try {
    const body: unknown = await req.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) return reply({ error: 'INVALID_ORDER_INPUT' }, 400);
    const input = body as Record<string, unknown>;
    const requestId = input.checkout_request_id;
    if (typeof requestId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) return reply({ error: 'INVALID_CHECKOUT_REQUEST_ID' }, 400);
    const rawItems = input.items;
    if (!Array.isArray(rawItems) || rawItems.length < 1 || rawItems.length > 20) return reply({ error: 'INVALID_ORDER_ITEMS' }, 400);
    const items: Array<{ ticket_type_id: string; quantity: number }> = [];
    const seen = new Set<string>();
    let totalQuantity = 0;
    for (const raw of rawItems) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return reply({ error: 'INVALID_ORDER_ITEMS' }, 400);
      const row = raw as Record<string, unknown>;
      const id = row.ticket_type_id;
      const quantity = Number(row.quantity);
      if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id) || !Number.isInteger(quantity) || quantity < 1 || quantity > 20 || seen.has(id)) {
        return reply({ error: 'INVALID_ORDER_ITEMS' }, 400);
      }
      seen.add(id); totalQuantity += quantity; items.push({ ticket_type_id: id, quantity });
    }
    if (totalQuantity > 20) return reply({ error: 'INVALID_ORDER_ITEMS' }, 400);

    const validIdentity = ['KTP', 'SIM', 'PASPOR', 'KARTU_PELAJAR', 'LAINNYA'];
    if (typeof input.buyer_name !== 'string' || input.buyer_name.trim().length < 2 || input.buyer_name.trim().length > 100 ||
      typeof input.buyer_email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.buyer_email.trim()) || input.buyer_email.length > 254 ||
      typeof input.buyer_identity_type !== 'string' || !validIdentity.includes(input.buyer_identity_type) ||
      typeof input.buyer_identity_number !== 'string' || input.buyer_identity_number.trim().length < 4 || input.buyer_identity_number.length > 64 ||
      typeof input.buyer_whatsapp !== 'string' || input.buyer_whatsapp.replace(/\D/g, '').length < 9 || input.buyer_whatsapp.length > 24 ||
      typeof input.buyer_address !== 'string' || input.buyer_address.trim().length < 8 || input.buyer_address.length > 500) {
      return reply({ error: 'INVALID_BUYER_DETAILS' }, 400);
    }

    // Per-ticket-holder (attendee) details. The schema has no dedicated holders
    // table and we do not alter it here; validated holders are persisted inside
    // etx_payments.raw_response.ticket_holders (see IMPLEMENTATION-NOTES). When
    // the field is omitted we accept the request for backward compatibility, but
    // when present it MUST exactly cover every ticket in the order.
    const rawHolders = input.ticket_holders;
    const holders: Array<{ name: string; whatsapp: string; email: string; ticket_type_id: string }> = [];
    if (rawHolders !== undefined && rawHolders !== null) {
      if (!Array.isArray(rawHolders) || rawHolders.length !== totalQuantity) {
        return reply({ error: 'INVALID_TICKET_HOLDERS' }, 400);
      }
      const knownTypeIds = new Set(items.map((it) => it.ticket_type_id));
      for (const raw of rawHolders) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return reply({ error: 'INVALID_TICKET_HOLDERS' }, 400);
        const row = raw as Record<string, unknown>;
        const name = typeof row.name === 'string' ? row.name.trim() : '';
        const whatsapp = typeof row.whatsapp === 'string' ? row.whatsapp.trim() : '';
        const email = typeof row.email === 'string' ? row.email.trim().toLowerCase() : '';
        const ticketTypeId = typeof row.ticket_type_id === 'string' ? row.ticket_type_id : '';
        if (name.length < 2 || name.length > 100 ||
          whatsapp.replace(/\D/g, '').length < 9 || whatsapp.length > 24 ||
          !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 ||
          !knownTypeIds.has(ticketTypeId)) {
          return reply({ error: 'INVALID_TICKET_HOLDERS' }, 400);
        }
        holders.push({ name, whatsapp, email, ticket_type_id: ticketTypeId });
      }
      // The distribution of holders across categories must match the requested
      // quantities, so attendee data cannot be silently mismatched to a category.
      const needByType = new Map<string, number>();
      for (const it of items) needByType.set(it.ticket_type_id, it.quantity);
      for (const h of holders) needByType.set(h.ticket_type_id, (needByType.get(h.ticket_type_id) || 0) - 1);
      for (const diff of needByType.values()) {
        if (diff !== 0) return reply({ error: 'INVALID_TICKET_HOLDERS' }, 400);
      }
    }

    const holderSummary = holders.length
      ? holders.map((h) => ({ name: h.name, whatsapp: h.whatsapp, email: h.email, ticket_type_id: h.ticket_type_id }))
      : null;
    const canonicalPayload = JSON.stringify({
      items, buyer_name: input.buyer_name.trim(),
      buyer_email: input.buyer_email.trim().toLowerCase(),
      buyer_identity_type: input.buyer_identity_type,
      buyer_identity_number: input.buyer_identity_number.trim(),
      buyer_whatsapp: input.buyer_whatsapp.trim(),
      buyer_address: input.buyer_address.trim(),
      ticket_holders: holderSummary,
    });
    const payloadHash = await sha256(canonicalPayload);
    // Stable HMAC token lets a retry with the same idempotency key recover access without storing a bearer token.
    const guestAccessToken = await hmac256(checkoutSecret, `guest-order:${requestId}`);
    const guestAccessTokenHash = await sha256(guestAccessToken);
    const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const forwardedFor = req.headers.get('cf-connecting-ip') || req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
    const ipHash = await hmac256(checkoutSecret, `checkout-ip:${forwardedFor}`);
    const { data: allowed, error: rateError } = await admin.rpc('etx_consume_checkout_rate_limit', { p_ip_hash: ipHash, p_limit: 8 });
    if (rateError) { console.error('Checkout rate limit unavailable', rateError.message); return reply({ error: 'CHECKOUT_TEMPORARILY_UNAVAILABLE' }, 503); }
    if (allowed !== true) return reply({ error: 'CHECKOUT_RATE_LIMITED' }, 429);
    const { data: created, error: orderError } = await admin.rpc('etx_create_guest_order_idempotent', {
      p_request_id: requestId,
      p_payload_hash: payloadHash,
      p_items: items,
      p_buyer_name: input.buyer_name.trim(),
      p_buyer_email: input.buyer_email.trim().toLowerCase(),
      p_buyer_identity_type: input.buyer_identity_type,
      p_buyer_identity_number: input.buyer_identity_number.trim(),
      p_buyer_whatsapp: input.buyer_whatsapp.trim(),
      p_buyer_address: input.buyer_address.trim(),
      p_guest_access_token_hash: guestAccessTokenHash,
    });
    if (orderError) {
      console.error('Guest order RPC failed', orderError.message);
      return reply({ error: orderError.message }, 400);
    }
    const order = created?.[0];
    if (!order?.order_id || !order?.order_number) return reply({ error: 'ORDER_CREATION_FAILED' }, 500);
    if (order.replayed === true) {
      const { data: priorPayment } = await admin.from('etx_payments').select('redirect_url,status').eq('order_id', order.order_id).eq('provider', 'midtrans').maybeSingle();
      if (priorPayment?.redirect_url && ['pending','settlement'].includes(String(priorPayment.status))) return reply({ success: true, order: { id: order.order_id, number: order.order_number, amount: Math.round(Number(order.amount)), expires_at: order.expires_at }, payment: { provider: 'midtrans-payment-link', redirect_url: priorPayment.redirect_url }, guest_access: { token: guestAccessToken }, replayed: true });
    }
    const rawAmount = Number(order.amount);
    const grossAmount = Math.round(rawAmount);
    if (!Number.isSafeInteger(grossAmount) || grossAmount < 1 || rawAmount !== grossAmount) {
      await admin.rpc('etx_update_order_payment_status', { p_order_id: order.order_id, p_status: 'failed', p_payload: {} });
      return reply({ error: 'INVALID_ORDER_AMOUNT' }, 400);
    }

    // Re-read item details from the database; never trust client-submitted prices or names.
    const { data: orderItems, error: itemsError } = await admin.from('etx_order_items')
      .select('ticket_name,quantity,unit_price')
      .eq('order_id', order.order_id);
    if (itemsError || !orderItems?.length) {
      await admin.rpc('etx_update_order_payment_status', { p_order_id: order.order_id, p_status: 'failed', p_payload: {} });
      return reply({ error: 'ORDER_ITEMS_NOT_FOUND' }, 500);
    }
    const itemDetails = orderItems.map((item, index) => ({
      id: `ticket-${order.order_id}-${index + 1}`.slice(0, 50),
      name: String(item.ticket_name).slice(0, 50),
      price: Math.round(Number(item.unit_price)),
      quantity: Number(item.quantity),
      category: 'Event Ticket',
      merchant_name: 'LOKET STORE ID',
    }));
    const itemTotal = itemDetails.reduce((sum, item) => sum + item.price * item.quantity, 0);
    if (itemTotal !== grossAmount) {
      console.error('Payment Link amount mismatch', { itemTotal, grossAmount, order: order.order_number });
      await admin.rpc('etx_update_order_payment_status', { p_order_id: order.order_id, p_status: 'failed', p_payload: {} });
      return reply({ error: 'ORDER_AMOUNT_MISMATCH' }, 400);
    }

    // Create the local payment row before calling Midtrans so a fast webhook can always resolve its order.
    const { data: existingPayment } = await admin.from('etx_payments').select('id,redirect_url,status,raw_response').eq('order_id', order.order_id).eq('provider', 'midtrans').maybeSingle();
    if (!existingPayment) {
      // Persist the validated per-ticket-holder data inside raw_response so it is
      // retained alongside the payment record without a schema change. The
      // webhook later merges its own payload on top of this (see
      // etx-midtrans-webhook), preserving ticket_holders across status updates.
      const initialRaw: Record<string, unknown> = { link_status: 'creating' };
      if (holderSummary) initialRaw.ticket_holders = holderSummary;
      const { error: paymentInitError } = await admin.from('etx_payments').insert({ order_id: order.order_id, provider: 'midtrans', provider_reference: order.order_number, amount: grossAmount, status: 'pending', raw_response: initialRaw });
      if (paymentInitError) { console.error('Payment initialization failed', paymentInitError.message); await admin.rpc('etx_update_order_payment_status', { p_order_id: order.order_id, p_status: 'failed', p_payload: {} }); return reply({ error: 'PAYMENT_RECORD_FAILED' }, 500); }
    } else if (existingPayment.redirect_url && ['pending','settlement'].includes(String(existingPayment.status))) {
      return reply({ success: true, order: { id: order.order_id, number: order.order_number, amount: grossAmount, expires_at: order.expires_at }, payment: { provider: 'midtrans-payment-link', redirect_url: existingPayment.redirect_url }, guest_access: { token: guestAccessToken }, replayed: true });
    } else if (existingPayment) {
      // A prior invocation may have timed out after submitting to Midtrans. Never
      // create a second Payment Link for the same order; reconcile this record first.
      return reply({ error: 'PAYMENT_LINK_CREATION_IN_PROGRESS', order_number: order.order_number }, 409);
    }
    const resultUrl = new URL('/payment/result', siteUrl);
    resultUrl.searchParams.set('order', order.order_number);
    resultUrl.hash = `access=${guestAccessToken}`;
    const endpoint = 'https://api.midtrans.com/v1/payment-links';
    const midtransResponse = await fetch(endpoint, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Basic ${btoa(`${serverKey}:`)}` },
      body: JSON.stringify({
        transaction_details: { order_id: order.order_number, gross_amount: grossAmount },
        title: `Tiket ${order.order_number}`.slice(0, 40),
        customer_required: true,
        customer_details: {
          first_name: input.buyer_name.trim().slice(0, 50),
          // Midtrans accepts the full email length; the 50-char slice that was
          // here previously truncated valid long addresses (e.g. long local
          // parts or multi-level domains common in Indonesia), causing Midtrans
          // to reject the Payment Link. Input validation already caps this at
          // 254 characters above, so no further truncation is needed.
          email: input.buyer_email.trim().toLowerCase(),
          phone: input.buyer_whatsapp.trim().slice(0, 20),
          customer_details_required_fields: ['first_name', 'email', 'phone'],
        },
        item_details: itemDetails,
        usage_limit: 1,
        expiry: { duration: 15, unit: 'minute' },
        callbacks: { finish: resultUrl.toString() },
      }),
    });
    const paymentLink = await midtransResponse.json();
    if (!midtransResponse.ok || typeof paymentLink?.payment_url !== 'string' || !paymentLink.payment_url.startsWith('https://')) {
      console.error('Midtrans Payment Link creation failed', midtransResponse.status, JSON.stringify(paymentLink));
      await admin.rpc('etx_update_order_payment_status', { p_order_id: order.order_id, p_status: 'failed', p_payload: {} });
      return reply({ error: 'MIDTRANS_PAYMENT_LINK_FAILED' }, 502);
    }
    // Re-read the payment row so we can merge the Midtrans response on top of
    // any pre-existing fields (notably ticket_holders) instead of overwriting
    // raw_response and losing the holder data captured at insert time.
    const { data: freshPayment } = await admin.from('etx_payments').select('raw_response').eq('order_id', order.order_id).eq('provider', 'midtrans').maybeSingle();
    const priorRaw = (freshPayment?.raw_response && typeof freshPayment.raw_response === 'object' && !Array.isArray(freshPayment.raw_response))
      ? freshPayment.raw_response as Record<string, unknown>
      : {};
    const mergedRaw: Record<string, unknown> = { ...priorRaw, ...paymentLink, link_status: 'ready' };
    const { error: paymentUpdateError } = await admin.from('etx_payments').update({
      redirect_url: paymentLink.payment_url,
      raw_response: mergedRaw,
      updated_at: new Date().toISOString(),
    }).eq('order_id', order.order_id).eq('provider', 'midtrans');
    if (paymentUpdateError) {
      console.error('Payment Link created but local update failed', paymentUpdateError.message, { order: order.order_number });
      return reply({ error: 'PAYMENT_LINK_RECONCILIATION_REQUIRED', order_number: order.order_number }, 503);
    }
    return reply({
      success: true,
      order: { id: order.order_id, number: order.order_number, amount: grossAmount, expires_at: order.expires_at },
      payment: { provider: 'midtrans-payment-link', redirect_url: paymentLink.payment_url },
      guest_access: { token: guestAccessToken },
      replayed: order.replayed === true,
    }, 201);
  } catch (error) {
    console.error('etx-create-order failed', error);
    return reply({ error: 'INTERNAL_SERVER_ERROR' }, 500);
  }
});
