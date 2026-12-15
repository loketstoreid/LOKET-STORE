# Setup Midtrans Payment Link — LOKET STORE ID

Integrasi checkout pada `supabase/functions/etx-create-order/index.ts` menggunakan Midtrans Payment Link API, bukan Snap. Setiap pesanan membuat satu Payment Link fixed amount, usage limit 1, dan masa berlaku 15 menit. Harga dan nama kategori diambil ulang dari database, bukan dari input harga browser.

## Mode pembayaran ZIP ini

Checkout pada paket ini dikunci ke **Midtrans Production**. Fungsi checkout tidak lagi memiliki fallback ke Sandbox. Jika flag Production belum aktif atau kredensial tidak lengkap, pembuatan pembayaran akan dihentikan (fail-closed), bukan membuat transaksi demo. Webhook juga menolak konfigurasi Sandbox agar notifikasi pengujian tidak dapat menandai pesanan produksi sebagai lunas.

Sebelum go-live, pastikan akun merchant sudah aktif di Midtrans Production dan fitur **Payment Link API** tersedia/diaktifkan. Dokumentasi Midtrans saat ini menandai Payment Link via API sebagai **BETA**.

## Supabase Edge Function secrets

Atur secrets berikut pada project Supabase:

- `MIDTRANS_SERVER_KEY`: Server Key **Production** (bukan `SB-Mid-server-...`).
- `MIDTRANS_SIGNATURE_SECRET_KEY`: Signature Secret Key **Production** dari akun yang sama.
- `MIDTRANS_IS_PRODUCTION`: wajib `true`.
- `LOKET_STORE_SITE_URL`: URL publik website, misalnya `https://domain-anda.com` (tanpa slash terakhir).

`SUPABASE_URL` dan `SUPABASE_SERVICE_ROLE_KEY` disediakan oleh Supabase untuk Edge Functions. Jangan pernah menaruh Server Key, Signature Secret Key, atau Service Role Key di frontend / `.env.local`.

## Deploy Edge Functions

Jalankan dari folder project setelah `supabase link` ke project yang benar:

```bash
supabase functions deploy --no-verify-jwt etx-create-order
supabase functions deploy --no-verify-jwt etx-midtrans-webhook
supabase functions deploy --no-verify-jwt etx-guest-order-status
```

## URL notifikasi Midtrans

Di Midtrans Dashboard / MAP → Settings → Configuration, isi **Payment Notification URL** dengan:

```text
https://YOUR_PROJECT_REF.supabase.co/functions/v1/etx-midtrans-webhook
```

Gunakan URL HTTPS publik. Pastikan fungsi webhook sudah dideploy dan `MIDTRANS_SIGNATURE_SECRET_KEY` sudah diatur. Fungsi webhook memverifikasi signature, mencocokkan nominal, lalu memperbarui pesanan dan menerbitkan e-ticket melalui RPC database.

## Alur pembeli

1. Pembeli memilih tiket dan mengisi data di LOKET STORE ID.
2. Backend membuat order dan reservasi stok di Supabase.
3. Backend membuat Payment Link di Midtrans dan menyimpan URL-nya.
4. Browser diarahkan ke halaman pembayaran Midtrans.
5. Midtrans mengirim HTTP notification ke webhook Supabase.
6. Halaman `/payment/result` memeriksa status pesanan. Tiket tampil setelah status database berubah menjadi `paid`.

## Catatan penting

- API Payment Link via API berstatus BETA menurut dokumentasi Midtrans; ketersediaan/aktivasi pada akun merchant perlu dipastikan.
- Fungsi pembayaran hanya akan berjalan setelah secrets Production diatur di Supabase dan Edge Functions dideploy ulang. Mengubah file ZIP saja tidak mengubah secrets pada project yang sudah online.
- Link dibuat dengan `usage_limit: 1` dan expiry 15 menit. Ubah di fungsi jika kebijakan bisnis berbeda.
- Redirect kembali ke website bukan bukti pembayaran. Status `paid` hanya ditetapkan setelah webhook tervalidasi.
- ZIP ini belum dapat diuji end-to-end tanpa kredensial Production Midtrans dan project Supabase milik Anda. Lakukan verifikasi konfigurasi dengan dashboard Midtrans sebelum membuka checkout untuk publik.
- Jika akun Anda belum mendapat akses Payment Link API, jangan mengubah status pembayaran secara manual; minta aktivasi dari Midtrans atau gunakan integrasi pembayaran lain yang sudah diaktifkan untuk akun tersebut.

Dokumentasi resmi:
- https://docs.midtrans.com/docs/payment-link-via-api
- https://docs.midtrans.com/reference/create-payment-link
- https://docs.midtrans.com/docs/https-notification-webhooks
- https://docs.midtrans.com/docs/access-keys
