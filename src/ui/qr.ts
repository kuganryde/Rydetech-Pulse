import qrcode from 'qrcode-generator';

/**
 * Renders a QR code as an SVG built with DOM APIs (no innerHTML of library
 * output). Error-correction level M survives projector glare and partial
 * occlusion while keeping modules large enough to scan from the back row.
 */
export function qrSvg(text: string, opts: { size?: number; label?: string } = {}): SVGSVGElement {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const quiet = 2;
  const dim = n + quiet * 2;
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${dim} ${dim}`);
  svg.setAttribute('shape-rendering', 'crispEdges');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', opts.label ?? `QR code linking to ${text}`);
  if (opts.size) {
    svg.setAttribute('width', String(opts.size));
    svg.setAttribute('height', String(opts.size));
  }
  svg.classList.add('qr');
  const bg = document.createElementNS(NS, 'rect');
  bg.setAttribute('width', String(dim));
  bg.setAttribute('height', String(dim));
  bg.setAttribute('fill', '#ffffff'); // QR must stay dark-on-light in both themes to scan reliably
  svg.appendChild(bg);
  // Merge horizontal runs into single rects: far fewer nodes than one per module.
  let d = '';
  for (let r = 0; r < n; r++) {
    let c = 0;
    while (c < n) {
      if (qr.isDark(r, c)) {
        const start = c;
        while (c < n && qr.isDark(r, c)) c++;
        d += `M${start + quiet} ${r + quiet}h${c - start}v1h-${c - start}z`;
      } else c++;
    }
  }
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', d);
  path.setAttribute('fill', '#0A1418');
  svg.appendChild(path);
  return svg;
}
