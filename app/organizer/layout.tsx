import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: { default: 'Dashboard Organizer', template: '%s · LOKET STORE' },
  robots: { index: false, follow: false },
};

export default function OrganizerLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}
