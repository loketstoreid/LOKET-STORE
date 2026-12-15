import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: { default: 'Masuk', template: '%s · LOKET STORE' },
  robots: { index: false, follow: false },
};

export default function LoginLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}
