# LAPORAN AUDIT FINAL — LOKET STORE

**Tanggal audit:** 16 Desember 2026
**Sumber:** `LOKET-STORE-FINAL.zip` (78 file)
**Hasil:** 77 file (1 artefak build dihapus), 6 file diperbaiki, 1 error kritis pemblokir build ditemukan dan diperbaiki, build production kini lulus.

> **Penting:** Proyek ini adalah aplikasi **Next.js 15 (App Router) + React 19 + TypeScript + Supabase (Auth, Postgres, Edge Functions/Deno) + Midtrans**, BUKAN website PHP statis. Tidak ada satu pun file PHP di dalam ZIP. Seluruh logika "server" berada di Server Components Next.js dan 4 Edge Functions Deno. Karena itu audit dilakukan terhadap TypeScript/TSX, CSS, SQL, dan konfigurasi.

---

## 1. Ringkasan eksekutif

Ditemukan **1 error sintaks/tipe yang membuat `next build` GAGAL total** (situsalah satu temuan paling kritis — ZIP asli tidak dapat di-build), **3 rute server yang crash 500** ketika variabel lingkungan Supabase belum diisi, **1 risiko crash hydration React di browser** pada header, **1 konfigurasi basi** yang merujuk Edge Function yang sudah dihapus, dan **1 artefak build** yang seharusnya tidak ikut didistribusikan. Seluruhnya sudah diperbaiki tanpa mengubah desain, struktur, tujuan, atau fitur utama website.

**Verifikasi akhir (dijalankan nyata di lingkungan audit):**

| Pemeriksaan | Sebelum | Sesudah |
|---|---|---|
| `npx tsc --noEmit` | GAGAL (1 error type) | **PASS — 0 error** |
| `npx eslint .` | PASS (0 error, 9 warning) | **PASS — 0 error, 9 warning** |
| `npx next build` | GAGAL (exit 1) | **PASS — 17 route terbangun** |
| Smoke test 16 rute (server produksi) | 3 rute 500 | **Semua 200/307/404 sesuai harapan** |
| Render browser (headless Chrome) | Header crash tanpa env | **Semua halaman ter-render, 0 error console** |
| Parser CSS (tinycss2) | 0 error | 0 error |
| Parser SQL (sqlglot, 17 migration) | Valid | Valid |
| Tautan internal vs rute yang ada | Semua resolve | Semua resolve |
| Nama RPC frontend vs definisi di SQL | Semua cocok | Semua cocok |
| Pemindaian secret/kredensial | Bersih | Bersih |

---

## 2. Cakupan pemeriksaan

Seluruh 78 file diperiksa, termasuk semua folder dan subfolder — bukan hanya halaman beranda:

- **26 file TSX** — seluruh halaman `app/` (beranda, events, detail event, tickets/checkout, login, register, dashboard, my-tickets, organizer + apply + scanner, admin, payment/pending, payment/result, not-found) beserta seluruh `layout.tsx`, plus 2 komponen (`site-header`, `event-detail-tabs`).
- **14 file TS + 1 d.ts** — `middleware.ts`, `robots.ts`, `sitemap.ts`, seluruh `lib/` (supabase-browser, supabase-server, utils, use-dialog, function-error, safe-image-url), 4 Edge Functions Deno, konfigurasi (`next.config.ts`, `eslint.config.mjs`).
- **1 CSS** — `app/globals.css` (1.595 baris) + blok `<style>` inline pada `checkout.tsx`.
- **17 SQL migration** — dibaca dan diparse seluruhnya.
- **3 JSON** (package.json, package-lock.json, tsconfig.json), 1 TOML (`supabase/config.toml`), 8 dokumen Markdown, 1 aset SVG (`public/logo.svg`), `.env.example`, `.gitignore`.

---

## 3. Temuan dan perbaikan yang dilakukan

### FIX-1 — Error TypeScript pemblokir build (KRITIS)
- **File:** `app/payment/pending/page.tsx`
- **Temuan:** Variabel timer poll status dianotasi `ReturnType<typeof setTimeout>`. Dengan `@types/node` + lib DOM yang terpasang (sesuai `package-lock.json` asli), tipe tersebut me-resolve ke overload Node (`Timeout`), sedangkan pemanggilan `window.setTimeout(...)` mengembalikan `number`. Hasil: `error TS2322: Type 'number' is not assignable to type 'Timeout'` → `tsc --noEmit` GAGAL dan `next build` GAGAL (exit 1). **ZIP asli tidak dapat dibangun menjadi aplikasi produksi.**
- **Perbaikan:** Anotasi diubah eksplisit menjadi `let timer: number | undefined;` (id timer numerik standar browser), dengan komentar penjelasan. Tidak ada perubahan perilaku sama sekali.

### FIX-2 — Tiga rute server crash 500 tanpa `.env.local`
- **File:** `app/dashboard/page.tsx`, `app/events/[slug]/page.tsx`, `app/events/[slug]/tickets/page.tsx`
- **Temuan:** Tiga Server Component memanggil `createClient()` tanpa penjaga. Saat `NEXT_PUBLIC_SUPABASE_URL`/`ANON_KEY` belum diisi, `lib/supabase-server.ts` melempar `Error('Supabase public environment variables are missing.')` → halaman 500 "Application error". Padahal README baris 38 menjanjikan halaman tetap terbuka sebelum env diisi, dan halaman beranda/`/events` sudah menerapkan pola try/catch yang baik.
- **Perbaikan:** `createClient()` dibungkus try/catch. `/dashboard` kini redirect ke `/login?next=/dashboard` (terverifikasi: 307). Detail event dan halaman tickets menampilkan panel "Katalog belum terhubung" (menggunakan class design system yang sudah ada: `wrap`, `event-panel`, `back-link`, `eyebrow`, `muted`) — terverifikasi 200. Dengan env terisi, perilaku tidak berubah sama sekali.

### FIX-3 — Header dapat meruntuhkan seluruh halaman di browser
- **File:** `components/site-header.tsx`
- **Temuan:** `useEffect` header memanggil `createClient()` (browser) secara tanpa penjaga. Tanpa env, exception di dalam efek akan meruntuhkan hydration React — seluruh halaman menjadi blank di browser meski SSR tetap 200. Ini bertentangan dengan janji "halaman statis tetap tampil" pada README.
- **Perbaikan:** `createClient()` dibungkus try/catch; bila gagal, efek berhenti dengan header tetap dirender dalam mode logged-out. **Terverifikasi di Chrome headless:** beranda ter-render penuh (hero, navigasi, bottom nav mobile), **0 page error, 0 error console**.

### FIX-4 — Konfigurasi basi untuk fungsi yang sudah tidak ada
- **File:** `supabase/config.toml`
- **Temuan:** Masih ada blok `[functions.etx-my-tickets]` padahal Edge Function `etx-my-tickets` sudah dihapus dari proyek (tercatat di CHANGELOG DC-001; folder `supabase/functions/etx-my-tickets/` tidak ada di ZIP). Konfigurasi seperti ini berpotensi membuat perintah deploy `supabase functions deploy` / `supabase start` menolak berjalan karena merujuk folder fungsi yang tidak ada. Halaman `/my-tickets` memang tidak pernah memanggil fungsi tersebut (query langsung ke database).
- **Perbaikan:** Blok basi dihapus. Empat fungsi yang benar-benar ada (`etx-create-order`, `etx-checkin`, `etx-midtrans-webhook`, `etx-guest-order-status`) tetap terdaftar dengan pengaturan `verify_jwt` yang sama — tidak ada yang diubah.

### FIX-5 — Artefak build ikut terdistribusi
- **File:** `tsconfig.tsbuildinfo`
- **Temuan:** Cache incremental TypeScript hasil build di mesin lain ikut dimasukkan ke ZIP, padahal `.gitignore` proyek sendiri mengecualikan `*.tsbuildinfo`. File ini beregenerasi otomatis dan berisiko membawa state cache yang tidak konsisten antar mesin.
- **Perbaikan:** Dihapus dari paket final. Tidak berdampak apa pun terhadap build (terbukti build lulus tanpa file ini).

### Dihapus pada rilis sebelumnya (sudah benar, dibiarkan)
Folder `supabase/functions/etx-my-tickets/` memang sudah tidak ada — penghapusan tersebut benar karena fungsi itu tidak pernah direferensikan. Tidak ada file, aset, gambar, font, atau ikon lain yang hilang: seluruh aset asli tetap utuh termasuk `public/logo.svg` (SVG dengan gambar WebP ter-embed).

---

## 4. Audit event (Bagian B)

Inventaris lengkap seluruh event handler di website (dihasilkan dari pemindaian seluruh TSX):

| Jenis | Jumlah | Lokasi & fungsi |
|---|---|---|
| `onChange` | 79 | Semua input form: login, register, pengajuan organizer, checkout (data pemesan & pemegang tiket), CRUD event/tiket/banner admin, pencarian header |
| `onClick` | 54 | Navigasi, toggle menu/pencarian, tombol +/− tiket, tab kategori, terbitkan/tolak/hapus event, aktif/nonaktif tiket & banner, tombol kamera scanner, refresh admin |
| `onSubmit` | 14 | Form login, register, pengajuan organizer, pencarian, checkout, buat event (organizer & admin), tambah/edit kategori tiket, banner, input kode scanner |
| `onMouseDown` | 4 | Tutup modal via klik backdrop (modal edit event & edit tiket di organizer dan admin) |
| `addEventListener('keydown')` | 1 hook | `lib/use-dialog.ts` — Escape untuk tutup modal + jebakan fokus Tab (aksesibilitas 4 modal) |
| `onAuthStateChange` | 1 | Header — sinkronisasi status login/logout |
| `setInterval`/`clearInterval` | 1 pasang | Countdown 3 menit halaman pembayaran |
| `setTimeout`/`clearTimeout` | beberapa | Polling status pesanan, jeda redirect, retry |
| `requestAnimationFrame` | 1 loop | Loop pemindaian QR kamera scanner |
| `IntersectionObserver` | 1 | Tab aktif mengikuti posisi scroll di detail event |

**Kesimpulan event (penting):**

1. **Tidak ditemukan satu pun event yang tidak diperlukan, duplikat, atau rusak.** Seluruh handler terhubung 1:1 ke fitur inti: navigasi, login/logout, formulir, checkout, pembayaran, pemindaian tiket, dan pengelolaan konten. Menghapus event mana pun akan merusak fitur yang Anda minta untuk dipertahankan (login, formulir, navigasi, pembayaran) — karena itu **tidak ada event aplikasi yang dihapus**.
2. Tidak ada atribut event HTML inline (`onclick=`, `onload=`, `onsubmit=` pada string HTML) dan tidak ada URL `javascript:` di mana pun — semua event adalah handler React yang aman dari XSS injeksi atribut.
3. Satu-satunya artefak "event" mati adalah konfigurasi `etx-my-tickets` di FIX-4 (fungsi backend yang sudah dihapus) — sisa konfigurasinya sudah dibersihkan, sesuai ketentuan Anda.
4. Event yang sempat tidak jelas kegunaannya dan telah diverifikasi tetap dipertahankan: `onMouseDown` backdrop (menutup modal saat klik di luar kartu — pelengkap tombol ×), dan `IntersectionObserver` (penanda tab aktif saat scroll — pelengkap klik tab). Keduanya bagian dari pengalaman utama halaman detail event.

---

## 5. Verifikasi yang benar-benar dijalankan

1. `npm ci` — sukses; `package.json` sinkron dengan `package-lock.json`.
2. `npx tsc --noEmit` — PASS (0 error) setelah perbaikan.
3. `npx eslint .` — PASS (0 error; 9 warning `no-img-element` yang memang disengaja karena gambar dinamis dari Supabase Storage — didokumentasikan di AUDIT-REPORT.md bawaan).
4. `npx next build` — PASS; 17 route: `/`, `/events`, `/events/[slug]`, `/events/[slug]/tickets`, `/login`, `/register`, `/dashboard`, `/my-tickets`, `/organizer`, `/organizer/apply`, `/organizer/scanner`, `/admin`, `/payment/pending`, `/payment/result`, `/robots.txt`, `/sitemap.xml`, `/_not-found`. First Load JS shared 102 kB.
5. **Smoke test server produksi** (`next start`) — 16 URL diuji: 14 rute 200, `/dashboard` 307 → `/login?next=/dashboard` (benar, karena belum login), halaman tak dikenal 404 (halaman 404 kustom ter-render).
6. **Uji browser Chrome headless** — beranda, katalog, login, 404, halaman pembayaran: semua ter-render; header, navigasi mobile, countdown "03:00" terbukti hidup; **0 error halaman/console**.
7. **Uji interaksi nyata:** tombol pencarian header dibuka → diisi "konser" → Enter → navigasi ke `/events?search=konser` (berhasil). Menu mobile & bottom nav tampil di viewport 390×844.
8. Parser CSS `tinycss2` — `globals.css` dan blok `<style>` checkout: 0 error sintaks.
9. Parser SQL `sqlglot` (dialek postgres) — 17 migration valid. (Satu "error" parser pada migration 017 adalah keterbatasan parser terhadap `RETURNS TABLE ... LANGUAGE SQL`; sintaks diverifikasi manual dan benar.)
10. Cross-check tautan internal — semua `href`/`push`/`assign` resolve ke rute yang ada.
11. Cross-check RPC — 13 nama RPC yang dipanggil frontend/Edge Function (`etx_create_guest_order_idempotent`, `etx_consume_checkout_rate_limit`, `etx_remove_ticket_type`, `etx_admin_review_event`, dll.) semuanya terdefinisi di migration SQL.
12. Pemindaian kredensial — tidak ada Server Key Midtrans, service-role key, JWT, atau password di source (contoh `Mid-server-PRODUCTION-xxxxx` hanya ilustrasi perintah di DEPLOYMENT-GUIDE.md, bukan kredensial).

---

## 6. Perbandingan struktur sebelum vs sesudah

```
Sebelum : 78 file   Sesudah: 77 file
Dihapus : tsconfig.tsbuildinfo (artefak build, otomatis tergenerasi)
Ditambah: LAPORAN-AUDIT-FINAL.md (lapaporan ini)
Diubah  : app/payment/pending/page.tsx        (FIX-1, tipe timer)
          app/dashboard/page.tsx              (FIX-2, penanganan env)
          app/events/[slug]/page.tsx         (FIX-2, penanganan env)
          app/events/[slug]/tickets/page.tsx  (FIX-2, penanganan env)
          components/site-header.tsx          (FIX-3, penanganan env)
          supabase/config.toml                (FIX-4, hapus blok fungsi basi)
```

Struktur folder, routing, komponen, design system, migrasi database, Edge Functions, dan seluruh aset tidak berubah.

---

## 7. Masalah yang BELUM dapat diverifikasi (butuh akses eksternal)

Sesuai permintaan, berikut daftar yang tidak bisa diuji di lingkungan audit karena membutuhkan server, database, API, atau akses eksternal:

1. **Alur pembayaran Midtrans nyata** (buat Payment Link, bayar, settlement) — butuh kredensial Midtrans Production aktif dan project Supabase.
2. **Webhook Midtrans** (`etx-midtrans-webhook`) — butuh notification URL terpasang di dashboard Midtrans dan Supabase aktif.
3. **Deploy 4 Edge Functions ke Supabase** — butuh Supabase CLI login + project ref. Perintah deploy tercantum di README/DEPLOYMENT-GUIDE.
4. **Eksekusi 17 migration di database live** — butuh project Supabase; parser statis lolos tetapi eksekusi nyata belum diuji. Migration harus dijalankan berurutan 001→017.
5. **Autentikasi Supabase nyata** (login, register, verifikasi email) dan kebijakan RLS aktif di project live — butuh project Supabase terpasang.
6. **Otorisasi server-side halaman `/admin`** — gerbang saat ini ada di sisi klien (`platform_role === 'admin'`) + RLS tabel; rekomendasi pemeriksaan server-side tetap berlaku seperti tercantum di AUDIT-REPORT.md bawaan.
7. **Upload gambar ke bucket `etx-site-media`** — butuh bucket & policy storage yang dibuat migration 007/009 di project live.
8. **Scheduler `etx_expire_pending_orders()`** — fungsi SQL tersedia; migration 006 mencoba memasang pg_cron otomatis, tetapi verifikasi cron berjalan butuh akses dashboard Supabase.
9. **Typecheck Deno untuk 4 Edge Functions** — Deno CLI tidak tersedia di lingkungan audit; keempatnya tidak diubah pada rilis ini sehingga risiko rendah.

**Karena batasan di atas, website TIDAK dinyatakan "100% berfungsi"** — yang dijamin adalah: kode bersih dari error sintaks/tipe, build produksi lulus, seluruh rute ter-render, dan seluruh perbaikan tidak mengubah fitur.

---

## 8. Catatan yang sengaja TIDAK diubah (beserta alasan)

1. **`next/image` vs `<img>` (9 warning ESLint)** — mengganti ke `next/image` memerlukan loader khusus untuk Supabase Storage dan berisiko mengubah tampilan; warning ini memang disengaja dan didokumentasikan proyek.
2. **Fungsi `money()` lokal di `events/page.tsx` dan `checkout.tsx`** — bukan duplikat murni: varian halaman katalog menampilkan "Harga belum tersedia"/"Gratis"/"Mulai Rp…" sehingga menyatukannya dengan `lib/utils.ts` berisiko mengubah teks yang tampil ke pengguna. Dibiarkan.
3. **Class tanpa aturan CSS** (`home-nearby`, `section-head`, `site-menu-button`, `checkout-step-name`, `tile-1..4`, `region-1..8`) — hook semantik; tampilan sudah ditangani class induk/inline style. Menambah CSS baru berisiko mengubah desain.
4. **`console.warn/error` pada Edge Functions** — logging sisi server yang memang diperlukan untuk operasional (tidak tampil di browser).
5. **Skema database, RLS, trigger, RPC, dan 17 migration** — tidak diubah sedikit pun (sesuai ketentuan audit).
6. **Dokumentasi Markdown bawaan (README, AUDIT-REPORT, CHANGELOG, dll.)** — dibiarkan utuh sebagai riwayat; laporan audit terbaru ini adalah dokumen terpisah.

---

## 9. Cara memakai paket ini

```bash
npm install                 # pasang dependency (Node.js 20+)
cp .env.example .env.local  # isi URL & anon key Supabase
npm run dev                 # http://localhost:3000

npm run typecheck           # PASS
npm run lint                # PASS
npm run build               # PASS
```

Lanjutkan provisioning Supabase (migration 001→017 berurutan), deploy 4 Edge Functions, pasang secrets Midtrans Production, dan set webhook sesuai `DEPLOYMENT-GUIDE.md` sebelum go-live.
