import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: { default: 'Tiket Saya', template: '%s · LOKET STORE' },
  robots: { index: false, follow: false },
};

export default function MyTicketsLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}
