-- Payment hardening: idempotent guest checkout, retryable webhook events and rate limits.

alter type public.etx_payment_status add value if not exists 'partial_refund';
alter type public.etx_payment_status add value if not exists 'chargeback';
alter table public.etx_payments add column if not exists reconciliation_required boolean not null default false;
-- Additive migration; existing orders and payment rows remain valid.

create table if not exists public.etx_checkout_requests (
  request_id uuid primary key,
  payload_hash text not null check (payload_hash ~ '^[a-f0-9]{64}$'),
  order_id uuid not null unique references public.etx_orders(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.etx_checkout_requests enable row level security;
revoke all on public.etx_checkout_requests from public, anon, authenticated;
grant all on public.etx_checkout_requests to service_role;

create or replace function public.etx_create_guest_order_idempotent(
  p_request_id uuid,
  p_payload_hash text,
  p_items jsonb,
  p_buyer_name text,
  p_buyer_email text,
  p_buyer_identity_type text,
  p_buyer_identity_number text,
  p_buyer_whatsapp text,
  p_buyer_address text,
  p_guest_access_token_hash text
) returns table(order_id uuid, order_number text, amount numeric, expires_at timestamptz, replayed boolean)
language plpgsql security definer set search_path = '' as $$
declare
  v_existing public.etx_checkout_requests%rowtype;
  v_order record;
begin
  if p_request_id is null or coalesce(p_payload_hash,'') !~ '^[a-f0-9]{64}$' then
    raise exception 'INVALID_CHECKOUT_IDEMPOTENCY_KEY';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_request_id::text, 0));
  select * into v_existing from public.etx_checkout_requests where request_id = p_request_id;
  if found then
    if v_existing.payload_hash <> p_payload_hash then raise exception 'IDEMPOTENCY_PAYLOAD_MISMATCH'; end if;
    return query select o.id,o.order_number,o.total_amount,o.expires_at,true
      from public.etx_orders o where o.id=v_existing.order_id;
    return;
  end if;
  select * into v_order from public.etx_create_guest_order_multi(
    p_items,p_buyer_name,p_buyer_email,p_buyer_identity_type,p_buyer_identity_number,
    p_buyer_whatsapp,p_buyer_address,p_guest_access_token_hash
  );
  insert into public.etx_checkout_requests(request_id,payload_hash,order_id)
    values(p_request_id,p_payload_hash,v_order.order_id);
  return query select v_order.order_id,v_order.order_number,v_order.amount,v_order.expires_at,false;
end;
$$;
revoke all on function public.etx_create_guest_order_idempotent(uuid,text,jsonb,text,text,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.etx_create_guest_order_idempotent(uuid,text,jsonb,text,text,text,text,text,text,text) to service_role;

create table if not exists public.etx_checkout_rate_limits (
  ip_hash text primary key check (ip_hash ~ '^[a-f0-9]{64}$'),
  window_started_at timestamptz not null,
  request_count integer not null default 0 check (request_count >= 0),
  updated_at timestamptz not null default now()
);
alter table public.etx_checkout_rate_limits enable row level security;
revoke all on public.etx_checkout_rate_limits from public, anon, authenticated;
grant all on public.etx_checkout_rate_limits to service_role;

create index if not exists etx_checkout_requests_created_idx on public.etx_checkout_requests(created_at);
create index if not exists etx_checkout_rate_limits_updated_idx on public.etx_checkout_rate_limits(updated_at);
create index if not exists etx_payments_reconciliation_idx on public.etx_payments(reconciliation_required,created_at) where reconciliation_required=true;

comment on table public.etx_checkout_requests is 'Idempotency ledger for guest checkout requests; payload hashes only, no buyer secrets.';
comment on table public.etx_checkout_rate_limits is 'Short-window hashed-IP checkout throttling; raw client IP is never persisted.';


-- Service-role-only queue for payment operations that need human/reconciliation attention.
create or replace function public.etx_payment_reconciliation_queue()
returns table(order_id uuid, order_number text, order_status text, payment_status text,
  amount numeric, redirect_url text, payment_created_at timestamptz, order_expires_at timestamptz,
  reconciliation_required boolean, reason text)
language sql security definer set search_path = '' as $$
  select o.id, o.order_number, o.status::text, p.status::text, p.amount, p.redirect_url,
    p.created_at, o.expires_at, p.reconciliation_required,
    case
      when p.id is null then 'guest_order_without_payment_record'
      when p.redirect_url is null and p.status = 'pending' then 'payment_link_missing_or_unknown'
      when o.status = 'paid' and p.status <> 'settlement' then 'paid_order_payment_not_settled'
      when p.status = 'settlement' and o.status <> 'paid' then 'settlement_without_paid_order'
      when o.status = 'expired' and p.status = 'settlement' then 'late_payment_requires_inventory_review'
      when p.reconciliation_required then 'manual_payment_reconciliation_required'
      else 'review'
    end
  from public.etx_orders o left join public.etx_payments p on p.order_id=o.id and p.provider='midtrans'
  where (p.id is null and o.guest_access_token_hash is not null and o.status in ('pending','expired'))
     or (p.redirect_url is null and p.status='pending')
     or (o.status='paid' and p.status<>'settlement')
     or (p.status='settlement' and o.status<>'paid')
     or (o.status='expired' and p.status='settlement')
     or p.reconciliation_required
  order by p.created_at asc;
$$;
revoke all on function public.etx_payment_reconciliation_queue() from public, anon, authenticated;
grant execute on function public.etx_payment_reconciliation_queue() to service_role;

-- Opportunistic cleanup keeps the hashed-IP throttle table bounded.
create or replace function public.etx_consume_checkout_rate_limit(p_ip_hash text, p_limit integer default 8)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_count integer;
begin
  if coalesce(p_ip_hash,'') !~ '^[a-f0-9]{64}$' then raise exception 'INVALID_RATE_LIMIT_KEY'; end if;
  delete from public.etx_checkout_rate_limits where updated_at < now()-interval '2 days';
  insert into public.etx_checkout_rate_limits(ip_hash,window_started_at,request_count)
    values(p_ip_hash,now(),1)
  on conflict(ip_hash) do update set
    window_started_at = case when public.etx_checkout_rate_limits.window_started_at < now()-interval '1 minute' then now() else public.etx_checkout_rate_limits.window_started_at end,
    request_count = case when public.etx_checkout_rate_limits.window_started_at < now()-interval '1 minute' then 1 else public.etx_checkout_rate_limits.request_count+1 end,
    updated_at=now()
  returning request_count into v_count;
  return v_count <= greatest(1,least(coalesce(p_limit,8),30));
end;
$$;
revoke all on function public.etx_consume_checkout_rate_limit(text,integer) from public, anon, authenticated;
grant execute on function public.etx_consume_checkout_rate_limit(text,integer) to service_role;
