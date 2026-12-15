# ADDENDUM AUDIT FORENSIK — 16 DESEMBER 2026

## Ringkasan pemeriksaan paket yang diunggah

- Arsip sumber berisi 102 entri ZIP (76 file non-direktori), dengan aplikasi Next.js App Router, React, TypeScript, Supabase Edge Functions, 17 SQL migration, aset, dan dokumentasi.
- Tidak ditemukan `index.html` atau folder `legacy-reference/` pada arsip yang diterima. Paket ini adalah source project Next.js, bukan situs HTML statis.
- Seluruh 17 SQL migration dibaca sebagai bahan pemeriksaan; tidak ada migration, skema database, tabel, kolom, relasi, trigger, RPC, atau RLS yang diubah.
- Tidak ada kredensial rahasia yang ditambahkan ke source code.
- Folder `legacy-reference/` memang tidak ada dalam ZIP yang diterima; tidak ada file di folder tersebut yang dihapus.

## Perbaikan tambahan pada rilis ini

### Timer pembayaran tidak lagi menganggap pesanan kedaluwarsa secara lokal

Ditemukan ketidaksesuaian yang berisiko: halaman `/payment/pending` sebelumnya mengubah status UI menjadi kedaluwarsa dan mengarahkan pengguna ke homepage hanya karena timer tampilan 3 menit mencapai nol. Namun skema database menetapkan `etx_orders.expires_at` default 15 menit. Dengan demikian timer UI 3 menit bukan bukti bahwa pesanan sudah expired di backend; pengguna berpotensi meninggalkan pembayaran yang masih aktif.

Perbaikan pada `app/payment/pending/page.tsx`:
- Timer 03:00 tetap berjalan dan berhenti pada 00:00.
- Ketika 00:00 tercapai, UI menyatakan bahwa batas waktu tampilan berakhir dan memulai pemeriksaan status ke Edge Function `etx-guest-order-status`.
- Status lokal tidak lagi dipakai untuk menyimpulkan pesanan expired.
- Redirect otomatis ke homepage hanya terjadi setelah server mengembalikan status order `expired`.
- Jika server mengembalikan status `paid`, pengguna diarahkan ke halaman hasil pembayaran.
- Kegagalan jaringan tidak dianggap sebagai expired; pemeriksaan status dicoba ulang.
- Tombol membuka Payment Link disembunyikan setelah timer tampilan berakhir agar pengguna tidak memulai pembayaran dari sesi UI yang telah habis.

Tidak ada perubahan pada durasi expiry database, Payment Link Midtrans, atau SQL.

## Validasi yang benar-benar dijalankan pada lingkungan ini

| Pemeriksaan | Hasil |
|---|---|
| Inventaris ZIP dan struktur proyek | Selesai |
| Pemeriksaan file route, komponen, konfigurasi, Supabase Functions, dan migrations | Dilakukan secara statis |
| Transpile/syntax check TypeScript & TSX | 40 file, 0 diagnostic |
| `tsc --noEmit` | Tidak dapat diselesaikan: dependency/type packages belum tersedia lengkap (`@types/node`, `@types/react`, dan lainnya) |
| `npm ci` | Mencapai batas waktu environment; dependency tidak berhasil dipasang |
| ESLint | Tidak dapat dijalankan tanpa dependency terpasang |
| Next.js production build | Tidak dapat dijalankan tanpa dependency terpasang |
| Deno typecheck | Deno CLI tidak tersedia |
| Uji transaksi Midtrans nyata, webhook, Supabase live, dan deployment | Tidak dapat dilakukan tanpa akses akun, project, dan secret Production |

**Penting:** Syntax check bukan pengganti typecheck penuh atau production build. Tidak ada klaim bahwa build final atau transaksi nyata telah berhasil diuji di lingkungan ini.

## Batasan go-live yang harus diselesaikan pemilik proyek

1. Isi `.env.local` dengan URL dan anon/publishable key Supabase yang benar.
2. Pasang `MIDTRANS_SERVER_KEY`, `MIDTRANS_SIGNATURE_SECRET_KEY`, `MIDTRANS_IS_PRODUCTION=true`, `CHECKOUT_TOKEN_SECRET`, dan `LOKET_STORE_SITE_URL` sebagai Supabase Edge Function Secrets. Jangan masukkan secret Midtrans ke Vercel atau variabel `NEXT_PUBLIC_*`.
3. Deploy ulang Edge Functions sesuai `DEPLOYMENT-GUIDE.md` / `CHECKOUT-PRODUCTION-PATCH.md`.
4. Pastikan scheduler/cron yang menjalankan `etx_expire_pending_orders()` telah dikonfigurasi pada project Supabase. Fungsi SQL tersedia, tetapi migration menyatakan fungsi ini perlu dipanggil oleh cron/server terjadwal.
5. Audit otorisasi server-side halaman admin dan policy RLS pada project live sebelum menyimpan atau membuka data pembeli.
6. Lakukan transaksi Production terkontrol dan verifikasi notifikasi webhook, penerbitan tiket, dan QR check-in sebelum membuka penjualan umum.

## Format distribusi

ZIP final tetap berupa source project Next.js lengkap. Tidak disederhanakan menjadi `index.html`, karena itu akan menghilangkan alur server-side Supabase, webhook, dan integrasi Midtrans. Folder dependency lokal (`node_modules`) dan hasil build/cache tidak disertakan.
