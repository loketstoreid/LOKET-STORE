# Perubahan Checkout Production — 16 Desember 2026

## Yang diperbaiki

1. `etx-create-order` tidak lagi memilih Sandbox sebagai default. Fungsi berhenti dengan HTTP 503 jika `MIDTRANS_IS_PRODUCTION` bukan `true`.
2. Server Key Sandbox berawalan `SB-Mid-server-` ditolak.
3. Endpoint Payment Link dikunci ke `https://api.midtrans.com/v1/payment-links`.
4. Webhook menolak konfigurasi Sandbox agar notifikasi Sandbox tidak bisa mengubah status pesanan di database Production.
5. Folder HTML statis demo dihapus dari paket distribusi. Checkout resmi tetap menggunakan Next.js → Supabase Edge Function → Midtrans.

## Langkah wajib setelah mengunduh ZIP

Jalankan dari root project setelah `supabase link --project-ref PROJECT_REF`: 

```bash
supabase secrets set MIDTRANS_SERVER_KEY=Mid-server-PRODUCTION-KEY
supabase secrets set MIDTRANS_SIGNATURE_SECRET_KEY=PRODUCTION-SIGNATURE-SECRET
supabase secrets set MIDTRANS_IS_PRODUCTION=true
supabase secrets set LOKET_STORE_SITE_URL=https://domain-produksi-anda.com
supabase functions deploy etx-create-order --no-verify-jwt
supabase functions deploy etx-midtrans-webhook --no-verify-jwt
```

Pastikan `MIDTRANS_SERVER_KEY` dan `MIDTRANS_SIGNATURE_SECRET_KEY` berasal dari environment Production merchant yang sama. Jangan letakkan keduanya di Vercel, `.env.local`, browser, atau variabel `NEXT_PUBLIC_*`.

## Batasan yang masih memerlukan akses akun

ZIP ini tidak memiliki akses ke project Supabase, akun Midtrans, atau deployment Vercel milik pemilik. Karena itu secrets belum dapat dipasang dari sini, dan transaksi nyata belum dapat diuji. Sampai secrets Production dipasang dan kedua Edge Function dideploy ulang, checkout sengaja menolak transaksi—tidak membuat pembayaran demo atau Sandbox.
