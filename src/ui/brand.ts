import { h } from './dom';

export const BRAND = {
  company: 'RYDETECH GLOBAL ENTERPRISE',
  short: 'RYDETECH GLOBAL',
  product: 'Pulse',
  website: 'https://rydetechglobal.com',
} as const;

/** Brand mark: concentric "signal" arcs around a core: reads as live audience pulse. Pure DOM SVG. */
export function brandMark(size = 34): SVGSVGElement {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 40 40');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('brand-mark');
  const add = (tag: string, attrs: Record<string, string>) => {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    svg.appendChild(el);
  };
  add('rect', { x: '1', y: '1', width: '38', height: '38', rx: '11', fill: 'var(--surface)', stroke: 'var(--line)' });
  add('path', { d: 'M11 26a11 11 0 0 1 0-12', stroke: 'var(--ice)', 'stroke-width': '3', fill: 'none', 'stroke-linecap': 'round' });
  add('path', { d: 'M29 14a11 11 0 0 1 0 12', stroke: 'var(--ice)', 'stroke-width': '3', fill: 'none', 'stroke-linecap': 'round' });
  add('path', { d: 'M15.5 23a6 6 0 0 1 0-6', stroke: 'var(--accent)', 'stroke-width': '3', fill: 'none', 'stroke-linecap': 'round' });
  add('path', { d: 'M24.5 17a6 6 0 0 1 0 6', stroke: 'var(--accent)', 'stroke-width': '3', fill: 'none', 'stroke-linecap': 'round' });
  add('circle', { cx: '20', cy: '20', r: '2.6', fill: 'var(--text)' });
  return svg;
}

export function brandLockup(href = '#home'): HTMLAnchorElement {
  return h('a', { class: 'brand', href, 'aria-label': `${BRAND.short} ${BRAND.product}, home` },
    brandMark(),
    h('span', { class: 'brand-name' }, h('b', {}, `${BRAND.short} · ${BRAND.product}`), h('span', {}, 'Live audience interaction')),
  );
}

/** Public join base URL. Production: the deployed origin. Demo: configurable at build time. */
export function joinBase(): string {
  const env = import.meta.env.VITE_PUBLIC_URL as string | undefined;
  if (env && /^https:\/\//.test(env)) return env.replace(/#.*$/, '');
  return location.origin + location.pathname;
}

export const joinUrl = (code: string) => `${joinBase()}#join-${code}`;

/** Short form for the big screen, e.g. "pulse.rydetechglobal.com". */
export function joinHost(): string {
  try {
    const u = new URL(joinBase());
    const path = u.pathname.length > 1 && u.pathname.length < 24 ? u.pathname.replace(/\/$/, '') : '';
    return u.host + path;
  } catch {
    return 'this page';
  }
}

export function footer(): HTMLElement {
  return h('footer', { class: 'foot' },
    `${BRAND.product} by ${BRAND.company} · `,
    h('a', { href: BRAND.website, target: '_blank', rel: 'noopener noreferrer' }, 'rydetechglobal.com'),
  );
}
