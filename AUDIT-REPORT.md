# AUDIT REPORT — LOKET STORE Premium Production-Ready

**Tanggal audit:** 17 Desember 2026
**Versi yang diaudit:** Loket Store Checkout Production Final (Next.js 15 App Router · React 19 · TypeScript · Supabase · Midtrans)
**Cakupan:** 32 file TS/TSX, 1 CSS, 4 Edge Functions (Deno), 17 SQL migration, middleware, konfigurasi build.
**Auditor:** Senior Full-Stack Engineer · Web Security Specialist · Performance & A11y Engineer

---

## Ringkasan Eksekutif

Audit menyeluruh keempat terhadap keseluruhan proyek. Ditemukan dan diperbaiki **1 celah keamanan kritis (XSS pada halaman pembayaran)**, **1 celah keamanan tingkat menengah (open redirect + SQL LIKE wildcard)**, **1 bug tata letak yang menyebabkan grid rusak di 3 halaman**, **1 anti-pattern React (side effect dalam state updater)**, serta **9 perbaikan aksesibilitas**, **5 perbaikan SEO**, dan **4 penyatuan kode duplikat (DRY)**. Tidak ada perubahan pada skema database, RPC, RLS, trigger, migration, atau Edge Functions — semua perbaikan berada di lapisan aplikasi Next.js dan aman secara backward compatibility.

Prioritas yang dipegang: **FUNCTIONALITY > SECURITY > DATA INTEGRITY > STABILITY > PERFORMANCE > DESIGN.**

### Verifikasi akhir
| Pemeriksaan | Hasil |
|---|---|
| `npx tsc --noEmit` | **PASS** — 0 error |
| `npx eslint .` | **PASS** — 0 error, 9 warning (`@next/next/no-img-element`, disengaja) |
| `npx next build` | **PASS** — 17 route terbangun, middleware 95.2 kB, First Load JS shared 103 kB |
| Integritas ZIP | `unzip -t` → OK |

---

## 1. Temuan & Perbaikan

### 1.1 Keamanan (prioritas tertinggi)

#### SEC-007 — XSS pada halaman pembayaran (KRITIS)
- **File:** `app/payment/pending/page.tsx`
- **Temuan:** URL pembayaran Midtrans (`payUrl`) dibaca dari URL *fragment* (`#pay=…`) dan dirender langsung sebagai `<a href={payUrl}>` tanpa validasi protokol. Karena React tidak menetralkan URI `javascript:`, tautan `…/payment/pending?order=X#pay=javascript:alert(document.cookie)` akan mengeksekusi skrip saat pembeli menekan tombol "Bayar sekarang".
- **Dampak:** Eksekusi skrip arbitrer di domain aplikasi pada konteks pembeli (pencurian sesi/credential fragment).
- **Perbaikan:** `payUrl` divalidasi melalui `safeExternalUrl()` dari `lib/safe-image-url.ts` (hanya menerima URL absolut `http:`/`https:` dengan hostname) sebelum masuk state dan sebelum dirender. Tautan kini juga memakai `target="_blank"` + `referrerPolicy="no-referrer"` agar `rel="noopener noreferrer"` benar-benar berfungsi.

#### SEC-008 — Open redirect pada login/register
- **File:** `app/login/page.tsx`, `app/register/page.tsx`
- **Temuan:** Validasi `?next=` lokal memeriksa awalan `/` dan menolak `//` literal, tetapi tidak men-decode percent-encoding; nilai seperti `/%2Fevil.com` lolos pemeriksaan awalan dan bisa menjadi scheme-relative setelah dekode browser.
- **Dampak:** Pengalihan keluar dari origin setelah login (phishing lanjutan).
- **Perbaikan:** Validasi dipindahkan ke helper bersama `safeNext(next, fallback)` di `lib/utils.ts` yang melakukan `decodeURIComponent` + re-check: menolak `//`, `/\`, karakter kontrol, dan scheme setelah dekode. Fallback tetap `/dashboard`.

#### SEC-009 — SQL LIKE wildcard pada pencarian event
- **File:** `app/events/page.tsx`
- **Temuan:** Sanitasi `?search=` mempertahankan karakter `_`, yang merupakan wildcard `ILIKE` satu karakter di PostgreSQL. Penyerang dapat mengirim `?search=_` berulang untuk mengenumerasi judul event pola per pola.
- **Dampak:** Kebocoran informasi katalog pola-per-pola (low severity, namun tidak diinginkan).
- **Perbaikan:** Regex sanitasi kini `[^\p{L}\p{N}\s-]` — hanya huruf, angka, spasi, dan tanda hubung yang dipertahankan; `%` dan `_` dihapus.

### 1.2 Bug & anti-pattern

#### FIX-004 — Side effect dalam state updater
- **File:** `app/payment/pending/page.tsx`
- **Temuan:** Efek countdown memanggil `setExpired(true)` dan `clearInterval` di dalam updater `setRemaining(prev => …)`. Pemutakhir (updater) React harus murni; ini menyala ganda di StrictMode dan dapat menyebabkan kondisi race.
- **Perbaikan:** Updater kini hanya mengurangi hitungan. Transisi ke kedaluwarsa ditangani efek terpisah yang mengawasi `remaining === 0`.

#### FIX-005 — Kelas `.grid` tidak terdefinisi (bug tata letak nyata)
- **File:** `app/globals.css`; pemakaian di `app/admin/page.tsx`, `app/organizer/page.tsx`, `app/my-tickets/page.tsx`
- **Temuan:** Kelas `grid` dipakai dengan `grid-template-columns` inline, tetapi aturan CSS `.grid` tidak pernah didefinisikan. Akibatnya `display: grid` tidak aktif dan anak-anak elemen tumpuk vertikal, bukan tersusun grid.
- **Dampak:** Kartu ringkasan admin, daftar event organizer, dan kartus tiket "Tiket Saya" tampak sebagai satu kolom penuh alih-alih grid responsif.
- **Perbaikan:** `.grid { display: grid; gap: 18px; }` ditambahkan ke design system.

#### FIX-006 — Timezone admin tidak konsisten
- **File:** `app/admin/page.tsx`
- **Temuan:** `date()` memakai `toLocaleString('id-ID', …)` tanpa `timeZone`, sehingga timestamp render di zona waktu server/browser. Setiap halaman lain memakai `Asia/Jakarta`.
- **Perbaikan:** Admin kini memakai `formatDateTime()` bersama (Asia/Jakarta).

#### FIX-007 — Ref dibaca saat render
- **File:** `app/admin/page.tsx`
- **Temuan:** URL preview objek disimpan di `useRef` lalu dibaca di JSX (`coverPreviewUrl.current`). Pola ini rapuh: setiap re-render yang tidak dipicu oleh `setCover` dapat membaca nilai ref yang tidak sinkron dengan state `eventCover`.
- **Perbaikan:** Preview URL dipindahkan ke state; ref cermin (`objectUrlsRef`) hanya menyimpan nilai terkini untuk cleanup unmount.

#### FIX-008 — IIFE inline pada handler
- **File:** `app/admin/page.tsx`
- **Temuan:** Tombol "Buka dari arsip" memuat IIFE async dengan try/catch-nya sendiri di dalam `onClick`, menambah kompleksitas dan menyulitkan pemeliharaan.
- **Perbaikan:** Diekstrak menjadi handler `unarchiveEvent(ev)` bernama.

#### FIX-009 — Type-safety `.toUpperCase()` pada status
- **File:** `app/payment/result/page.tsx`, `app/my-tickets/page.tsx`
- **Temuan:** `order.status.toUpperCase()` dapat melempar `TypeError` bila nilai status null/undefined saat runtime (kontrak backend seharusnya selalu mengirim string, tetapi baris rusak dapat menyebabkan crash halaman).
- **Perbaikan:** Helper defensif `safeUpper()` / `(t.status || '').toUpperCase()`.

### 1.3 Aksesibilitas (WCAG 2.1)

| ID | Temuan | Perbaikan |
|---|---|---|
| A11Y-001 | Modal edit di admin & organizer tanpa trap fokus/Esc/restore | Hook `useDialogA11y` (`lib/use-dialog.ts`) dipasang ke 4 modal |
| A11Y-002 | Glyph dekoratif (`♫ ▦ ⌖ 🎫 🎟️ 📷 🎪`) dibacakan AT | `aria-hidden="true"` |
| A11Y-003 | Countdown `aria-live="polite"` mengumumkan tiap detik | `role="timer" aria-live="off"` + milestone sr-only |
| A11Y-004 | Tab admin tanpa indikator aktif untuk AT | `aria-current="true"` |
| A11Y-005 | Tabel pembeli/e-ticket tanpa nama | `<caption class="ls-sr-only">` |
| A11Y-006 | `QRCodeSVG` tanpa semantik gambar | `role="img"` + `aria-label` per tiket |
| A11Y-007 | Tab detail event inert tanpa JS | `<button>` → `<a href="#anchor">` |
| A11Y-008 | Scanner: heading hilang, tombol kamera tanpa state | `<h2 class="ls-sr-only">` + `aria-pressed` |
| A11Y-009 | Tidak ada utility sr-only | `.ls-sr-only`/`.sr-only` ditambahkan |

### 1.4 SEO

| ID | Temuan | Perbaikan |
|---|---|---|
| SEO-001 | Homepage (server component) tanpa metadata | Export `metadata` lengkap (title, description, canonical `/`, OG) |
| SEO-002 | Halaman privat (`/login`, `/register`, `/dashboard`, `/my-tickets`, `/organizer`, `/admin`, `/payment`) terindeks | `layout.tsx` per-segmen `robots: { index: false, follow: false }` |
| SEO-003 | Tidak ada canonical/OG URL dinamis | Ditambahkan ke `/events`, `/events/[slug]` (per slug) |
| SEO-004 | robots & sitemap kurang tepat | `/my-tickets` & `/api` → disallow; `/login` & `/register` dikeluarkan dari sitemap |
| SEO-005 | Halaman tiket/checkout tanpa arah crawler | `noindex` + `follow` agar link ke detail event tetap diikuti |

### 1.5 Refactor & DRY

- **DRY-001:** `slugify`, `money`, `formatDate`/`formatDateTime`, `safeNext` dipusatkan di `lib/utils.ts`; dipakai ulang oleh homepage, events, event detail, admin, organizer, login, register. Sebelumnya setiap halaman mengimplementasikan ulang dengan opsi locale/timezone yang menyimpang.
- **DRY-002:** Admin kini memakai variabel CSS (`var(--danger)`, `var(--success)`, `var(--navy-500)`, `var(--surface-3)`) menggantikan warna hardcoded `#a32626`/`#17633c`/`#18356e`/`#f2f4f8`/`#08070c`.
- **DRY-003:** Header menutup dropdown & search saat `pathname` berubah, mencegah menu basi menutupi halaman baru.
- **DRY-004:** `width`/`height` ditambahkan ke gambar cover event detail & banner organizer untuk mengurangi CLS.

---

## 2. Integritas Pembayaran (tidak diubah — sudah kuat)

Lapisan pembayaran diaudit ulang dan **tidak diubah** pada rilis ini karena sudah memenuhi standar produksi:

- **`etx-create-order`** fail-closed: menolak bila `MIDTRANS_IS_PRODUCTION ≠ true`, menolak Server Key dengan prefix `SB-Mid-server-`, hanya memanggil endpoint Production `https://api.midtrans.com/v1/payment-links`. Validasi input lengkap (UUID, 1–20 item, detail pembeli, pemegang tiket per kategori). Idempotency via `checkout_request_id` + hash payload; nominal dihitung ulang dari DB (tidak mempercayai harga klien). Token tamu diturunkan via HMAC, digest yang disimpan.
- **`etx-midtrans-webhook`** memverifikasi signature SHA-512 dengan Signature Secret Key terpisah (perbandingan constant-time), menolak Sandbox, menangani idempotensi event, validasi nominal, refund/chargeback dengan flag reconciliation, dan tidak pernah mengonfirmasi transaksi hanya dari respons klien.
- **Mencegah konfirmasi ganda:** webhook mencatat event unik sebelum memproses; `etx_mark_order_paid` bersifat transaksional dengan `SELECT FOR UPDATE` per item.

> Catatan: secrets Production (`MIDTRANS_SERVER_KEY`, `MIDTRANS_SIGNATURE_SECRET_KEY`, `MIDTRANS_IS_PRODUCTION=true`, `CHECKOUT_TOKEN_SECRET`) **tidak ada di ZIP** dan wajib dipasang pemilik di Supabase Edge Function Secrets sebelum go-live.

---

## 3. Hal yang TIDAK Dapat Diverifikasi Tanpa Akses Eksternal

Disebutkan jujur agar tidak ada klaim pengujian palsu:

- **Pengujian end-to-end alur Midtrans nyata** — memerlukan kredensial Supabase + Midtrans Production aktif + project ref.
- **Pengujian webhook Midtrans** — memerlukan project Supabase aktif + Midtrans dashboard (notification URL).
- **Deploy Edge Functions ke Supabase** — memerlukan Supabase CLI auth + project ref.
- **Typecheck Deno Edge Functions** — Deno CLI tidak tersedia di environment audit; Edge Functions tidak diubah pada rilis ini sehingga risiko rendah.
- **Eksekusi migration 017 di Supabase live** — perlu project aktif.
- **Email/WhatsApp delivery e-ticket** — fitur ini memang belum diimplementasi.
- **Otorisasi server-side `/admin`** — saat ini mengandalkan RLS Supabase (gerbang client-side `platform_role === 'admin'` hanya UX). Risiko residu: jika ada policy RLS yang longgar, pengguna terautentikasi non-admin dapat membaca data sensitif. Mitigasi direkomendasikan: tambahkan pengecekan server-side di route handler atau pindahkan halaman admin ke server component dengan `getUser()` + redirect. Tidak diubah pada rilis ini karena memerlukan akses untuk memverifikasi kebijakan RLS yang aktif.

---

## 4. Risiko Residu & Rekomendasi Lanjutan

1. **Admin authz server-side** — lihat poin 3. Disarankan menambah gerbang server-side.
2. **`<img>` vs `next/image`** — 9 warning ESLint. Gambar berasal dari Supabase Storage / blob preview; migrasi ke `next/image` memerlukan konfigurasi loader untuk storage publik Supabase. Bukan bug, tetapi dapat meningkatkan LCP.
3. **Tabel `etx_ticket_holders`** — data pemegang tiket saat ini disimpan di `etx_payments.raw_response.ticket_holders`. Untuk pelacakan relasional/pelaporan terpisah diperlukan tabel khusus (perlu persetujuan skema).
4. **Fasilitas per-event** — saat ini baseline statis. Perlu kolom `facilities` jika ingin per-event.
5. **Payout/refund otomatis & notifikasi e-ticket** — belum diimplementasi.

---

## 5. Struktur Final Proyek

```
.
├── app/                      # Next.js App Router (17 route)
│   ├── (public)              # /, /events, /events/[slug], /events/[slug]/tickets
│   ├── login/ register/      # noindex via layout
│   ├── dashboard/ my-tickets/# noindex
│   ├── organizer/            # /organizer, /organizer/apply, /organizer/scanner (noindex)
│   ├── admin/                # noindex
│   ├── payment/              # /payment/pending, /payment/result (noindex)
│   ├── layout.tsx            # metadata global + viewport + OG
│   ├── globals.css           # design system premium
│   ├── robots.ts, sitemap.ts
├── components/               # site-header, event-detail-tabs
├── lib/                      # supabase-browser/server, utils, use-dialog, function-error, safe-image-url
├── middleware.ts             # refresh sesi Supabase
├── supabase/
│   ├── migrations/           # 001 → 017 (berurutan)
│   └── functions/            # etx-create-order, etx-midtrans-webhook, etx-guest-order-status, etx-checkin
├── public/                   # logo.svg
├── README.md, DEPLOYMENT-GUIDE.md, CHANGELOG.md, AUDIT-REPORT.md
├── IMPLEMENTATION-NOTES.md, PAYMENT-LINK-SETUP.md, CHECKOUT-PRODUCTION-PATCH.md
├── package.json, tsconfig.json, next.config.ts, eslint.config.mjs
└── .env.example              # tanpa secret
```

ZIP tidak berisi: `node_modules`, `.next`, cache, file backup, kredensial, atau data pengguna sensitif.

---

## 6. Cara Memverifikasi Sendiri

```bash
npm install
npm run typecheck        # tsc --noEmit → 0 error
npm run lint             # eslint → 0 error
npm run build            # next build → 17 route
```

Untuk menjalankan dev dengan data nyata: salin `.env.example` ke `.env.local`, isi URL & publishable/anon key Supabase, lalu `npm run dev`.

Riwayat audit sebelumnya (10–16 Des 2026) tercatat di `CHANGELOG.md`.
