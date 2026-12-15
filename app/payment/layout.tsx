import type { Metadata } from 'next';

// Payment, auth and account pages hold no public SEO value and may expose
// transient order/credential fragments in the URL. Keep them out of the index.
export const metadata: Metadata = {
  title: { default: 'Pembayaran', template: '%s · LOKET STORE' },
  robots: { index: false, follow: false, nocache: true },
};

export default function PaymentLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}
