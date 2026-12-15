# Catatan Implementasi — LOKET STORE Audit 16 Desember 2026

Dokumen ini menjelaskan keputusan teknis penting hasil audit forensik, pembersihan
kode mati, perbaikan bug, dan penyempurnaan alur checkout. Fokus pada perubahan
yang memengaruhi basis data, pembayaran, autentikasi, atau data transaksi.

## 1. Tidak ada perubahan skema database

Sesuai aturan utama, **tidak ada tabel, kolom, relasi, trigger, RPC, RLS, atau SQL
migration yang diubah, ditambah, atau dihapus**. Seluruh 17 migration
(202611250001–202612130017) diperiksa sebagai bahan pemeriksaan saja dan
dibiarkan utuh.

## 2. Data pemegang tiket (per-attendee) tanpa tabel baru

Spesifikasi Bagian D mensyaratkan form pemegang tiket per tiket (nama, WhatsApp,
email, kategori tiket). Skema yang ada **tidak memiliki tabel `etx_ticket_holders`**
dan info pembeli hanya tersimpan satu kali per pesanan di `etx_orders`.

Untuk memenuhi spesifikasi **tanpa mengubah skema**, data pemegang tiket:
1. Dikumpulkan di UI checkout (langkah "Data pemegang tiket") dan divalidasi
   penuh (nama ≥ 2 karakter, WhatsApp valid, email valid, kategori valid).
2. Dikirim ke Edge Function `etx-create-order` sebagai `ticket_holders`.
3. Divalidasi lagi di Edge Function: jumlah harus sama dengan total tiket, dan
   distribusi kategori harus cocok dengan kuantitas yang dipilih.
4. Dipersist di kolom `etx_payments.raw_response.ticket_holders` (jsonb yang
   sudah ada) saat baris payment dibuat.
5. Webhook `etx-midtrans-webhook` melakukan **merge-preserving** pada
   `raw_response` di setiap update status, sehingga `ticket_holders` tidak
   hilang ketika Midtrans mengirim notifikasi sukses/refund/dll.

**Konsekuensi:** data pemegang tiket tersimpan dan dapat ditinjau admin via panel
Super Admin (tab Pembeli/E-ticket) dengan membaca `raw_response`. Untuk pelacakan
relasional per pemegang tiket (query terpisah, faset, pelaporan), diperlukan tabel
`etx_ticket_holders` baru — ini **perlu persetujuan eksplisit** sebelum dibuat
karena melibatkan perubahan skema.

## 3. Promotor & fasilitas pada halaman detail event

Spesifikasi Bagian B mensyaratkan "Nama promotor", "Logo promotor", dan tab
FASILITAS. Skema `etx_events` **tidak memiliki kolom** `promoter_name`,
`promoter_logo_url`, atau `facilities`. Namun `etx_organizers` memiliki
`name` dan `logo_url` (https-only), dan RLS anon mengizinkan baca organizer
terverifikasi.

Pemecahan tanpa skema change:
- **Promotor** = organizer event (join `etx_organizers` pada `organizer_id`,
  filter `verification_status='verified'`). Nama + logo ditampilkan sebagai
  blok promotor dengan logo proporsional 44×44. Jika organizer belum
  terverifikasi, blok promotor disembunyikan.
- **Fasilitas** = daftar baseline fasilitas platform (check-in QR, e-ticket
  otomatis, pembayaran Midtrans, dukungan pembeli). Daftar ini konsisten untuk
  semua event; penyelenggara dapat memperluas via field `description`.

Untuk fasilitas per-event yang berbeda-beda, diperlukan kolom `facilities`
(jsonb/text[]) atau tabel junction — perlu persetujuan eksplisit.

## 4. Halaman pembayaran dark mode + timer 3 menit

Spesifikasi Bagian E mensyaratkan halaman pembayaran DARK MODE dengan timer
hitung mundur 3 menit. Sebelumnya, checkout langsung redirect ke Midtrans tanpa
halaman perantara.

Ditambahkan route baru `/payment/pending` (`app/payment/pending/page.tsx`):
- Background gelap (dark gradient), teks terbaca, kartu pembayaran gelap.
- Timer mulai dari `03:00`, berkurang setiap detik.
- Pada sisa ≤ 10 detik, indikator waktu berubah warna peringatan (kuning).
- Pada `00:00`, tampilkan notifikasi pembayaran kedaluwarsa (merah), lalu
  otomatis mengarahkan pengguna kembali ke homepage setelah 4 detik.
- Tombol "Bayar sekarang di Midtrans" membuka `redirect_url` Midtrans.
- Token akses tamu + URL Midtrans dibawa via URL fragment (tidak terkirim ke
  server log atau Referer), lalu fragment dihapus dari address bar.

Checkout (`app/events/[slug]/checkout.tsx`) kini mengarah ke `/payment/pending`
alih-alih langsung ke Midtrans. Token tamu juga disalin ke sessionStorage agar
halaman `/payment/result` dapat memakainya setelah pembayaran selesai.

## 5. Pemilihan tiket — tombol "Pilih Tiket"

Spesifikasi Bagian C mensyaratkan kontrol jumlah tiket muncul ketika tombol
PILIH TIKET diklik. Diimplementasikan sebagai toggle per baris kategori: baris
menampilkan tombol "Pilih Tiket"; setelah diklik, kontrol +/− dan jumlah muncul.
Tombol berubah menjadi "Ubah jumlah (N)" bila sudah ada kuantitas. Validasi
tetap: jumlah tidak negatif, tidak melebihi stok, maksimal 20 tiket/transaksi.

## 6. Tab navigasi detail event (DESKRIPSI / SYARAT & KETENTUAN / FASILITAS)

Komponen baru `components/event-detail-tabs.tsx`: tab sticky di atas, klik tab
melakukan smooth-scroll ke anchor section; IntersectionObserver menjaga tab
aktif mengikuti posisi scroll pengguna. Ketiga section diberi
`scroll-margin-top` agar tidak tertutup tab sticky.

## 7. Kode mati yang dihapus

- `supabase/functions/etx-my-tickets/index.ts` — Edge Function tidak pernah
  direferensikan manapun (halaman `/my-tickets` melakukan query langsung ke
  database via client Supabase, bukan memanggil fungsi ini). Folder dan file
  dihapus; script `typecheck:functions` di `package.json` diperbarui.
- Tidak ditemukan import/export/variabel/fungsi/komponen yang tidak terpakai
  lainnya; `tsc --noEmit` dan `next build` lolos tanpa error.

## 8. Yang TIDAK diubah (sesuai aturan)

- Tidak mengganti sistem pembayaran Midtrans dengan simulasi.
- Tidak membuat pembayaran palsu, status palsu, tiket palsu, atau QR Code palsu.
- Tidak mengubah konfigurasi keamanan demi build berhasil.
- Tidak memasukkan kredensial rahasia ke source code.
- Konfigurasi Production fail-closed (Midtrans Production wajib `true`,
  Server Key Sandbox ditolak) dipertahankan.

## 9. Validasi yang dijalankan

- `tsc --noEmit` → lolos (exit 0).
- `next build` → lolos (exit 0), 17 route terbangun termasuk `/payment/pending`.
- `next lint` → hanya warning `<img>` yang disengaja (URL gambar dinamis dari
  Supabase Storage; menggunakan `safeImageUrl` untuk validasi https).
- Pemeriksaan Deno `typecheck:functions` tidak dijalankan di lingkungan ini
  (Deno belum terpasang); deploy Edge Function wajib dijalankan ulang setelah
  mengunduh ZIP.
