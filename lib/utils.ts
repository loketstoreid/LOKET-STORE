// Shared formatting & URL helpers used across the LOKET STORE app.
// Centralising these removes several per-page reimplementations that had
// drifted (different locale options, missing timezones, etc.) and keeps the
// public surface small and consistent.

const IDR = new Intl.NumberFormat('id-ID', {
  style: 'currency',
  currency: 'IDR',
  maximumFractionDigits: 0,
});

/** Format a number (rupiah amount) as "Rp 1.234". */
export function money(value: number): string {
  return IDR.format(Number.isFinite(value) ? Math.round(value) : 0);
}

const DATE_FMT = new Intl.DateTimeFormat('id-ID', {
  dateStyle: 'medium',
  timeZone: 'Asia/Jakarta',
});

const DATETIME_FMT = new Intl.DateTimeFormat('id-ID', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Jakarta',
});

/** Format an ISO timestamp as "12 Des 2026" in Asia/Jakarta. */
export function formatDate(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return DATE_FMT.format(date);
}

/** Format an ISO timestamp as "12 Des 2026, 19.30" in Asia/Jakarta. */
export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return DATETIME_FMT.format(date);
}

/** Lowercase ASCII slug for event URLs (a–z, 0–9, hyphen). */
export function slugify(input: string): string {
  return (input || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

/**
 * Validate a `?next=` redirect target so an open redirect cannot send a user
 * to an attacker-controlled origin. Only same-origin absolute paths (or
 * scheme-relative URLs that resolve to the current origin) are accepted.
 * Falls back to `fallback` (default "/") when the value is unsafe.
 */
export function safeNext(next: string | null | undefined, fallback = '/'): string {
  if (!next || typeof next !== 'string') return fallback;
  const trimmed = next.trim();
  if (!trimmed) return fallback;
  // Reject anything that is not a same-origin path. We require a leading "/"
  // and forbid protocol-relative ("//"), backslashes, control chars, and any
  // encoded slash that could smuggle a scheme (e.g. "/%2Fevil.com" -> "//").
  if (!trimmed.startsWith('/')) return fallback;
  if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) return fallback;
  if (trimmed.includes('\n') || trimmed.includes('\r') || trimmed.includes('\t')) return fallback;
  // Decode and re-check: a decoded "//" means an encoded scheme-relative URL.
  try {
    const decoded = decodeURIComponent(trimmed);
    if (decoded.startsWith('//') || decoded.startsWith('/\\')) return fallback;
    if (/[a-z][a-z0-9+.-]*:/i.test(decoded.slice(1))) return fallback;
  } catch { /* malformed percent-encoding — treat as unsafe */ return fallback; }
  return trimmed;
}
