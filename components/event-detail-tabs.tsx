'use client';

import { useEffect, useState, type MouseEvent } from 'react';

type TabId = 'deskripsi' | 'syarat' | 'fasilitas';

const TABS: { id: TabId; label: string; anchor: string }[] = [
  { id: 'deskripsi', label: 'DESKRIPSI', anchor: 'deskripsi-event' },
  { id: 'syarat', label: 'SYARAT & KETENTUAN', anchor: 'syarat-ketentuan' },
  { id: 'fasilitas', label: 'FASILITAS', anchor: 'fasilitas-event' },
];

/**
 * Tab navigation for the event detail page. Clicking a tab smooth-scrolls to
 * the matching section anchor; the active tab follows the section in view via
 * IntersectionObserver so the user always sees where they are on the page.
 */
export function EventDetailTabs() {
  const [active, setActive] = useState<TabId>('deskripsi');

  function goTo(tab: (typeof TABS)[number], event?: MouseEvent) {
    if (event) event.preventDefault();
    setActive(tab.id);
    const el = document.getElementById(tab.anchor);
    if (el) {
      const top = el.getBoundingClientRect().top + window.scrollY - 88;
      window.scrollTo({ top, behavior: 'smooth' });
    }
  }

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
        if (visible) {
          const match = TABS.find((t) => t.anchor === visible.target.id);
          if (match) setActive(match.id);
        }
      },
      { rootMargin: '-100px 0px -55% 0px', threshold: [0, 0.25, 0.5, 1] },
    );
    TABS.forEach((tab) => {
      const el = document.getElementById(tab.anchor);
      if (el) observer.observe(el);
    });
    return () => observer.disconnect();
  }, []);

  return (
    <nav className="event-detail-tabs" aria-label="Bagian detail event">
      {TABS.map((tab) => (
        <a
          key={tab.id}
          href={`#${tab.anchor}`}
          className={`event-detail-tab${active === tab.id ? ' is-active' : ''}`}
          onClick={(e) => goTo(tab, e)}
          aria-current={active === tab.id ? 'true' : undefined}
        >
          {tab.label}
        </a>
      ))}
    </nav>
  );
}
