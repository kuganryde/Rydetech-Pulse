import { describe, expect, it } from 'vitest';
import { h } from '../../src/ui/dom';
import { qrSvg } from '../../src/ui/qr';

describe('h() DOM builder', () => {
  it('renders strings as text, never as markup', () => {
    const el = h('div', {}, '<img src=x onerror=alert(1)>');
    expect(el.querySelector('img')).toBeNull();
    expect(el.textContent).toBe('<img src=x onerror=alert(1)>');
  });
  it('refuses inline handler attributes and javascript: URLs', () => {
    const a = h('a', { href: 'javascript:alert(1)', onmouseover: 'alert(1)' as unknown as string }, 'x');
    expect(a.getAttribute('href')).toBeNull();
    expect(a.getAttribute('onmouseover')).toBeNull();
  });
  it('wires real listeners', () => {
    let clicked = 0;
    const b = h('button', { onclick: () => clicked++ });
    b.click();
    expect(clicked).toBe(1);
  });
});

describe('QR code', () => {
  it('builds an accessible SVG with a quiet zone', () => {
    const svg = qrSvg('https://example.com/#join-123456');
    expect(svg.getAttribute('role')).toBe('img');
    expect(svg.getAttribute('aria-label')).toContain('#join-123456');
    expect(svg.querySelector('path')!.getAttribute('d')!.length).toBeGreaterThan(100);
  });
});
