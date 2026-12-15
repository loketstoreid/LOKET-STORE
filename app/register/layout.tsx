import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: { default: 'Daftar Akun', template: '%s · LOKET STORE' },
  robots: { index: false, follow: false },
};

export default function RegisterLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}
