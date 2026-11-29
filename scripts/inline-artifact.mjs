// Inlines the artifact build (dist-artifact/) into a single self-contained HTML
// file for hosting as a claude.ai Artifact demo. The production build (dist/)
// is unaffected and keeps its strict, external-script-only CSP.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = 'dist-artifact';
const assets = join(dir, 'assets');
const files = readdirSync(assets);
const js = files.filter((f) => f.endsWith('.js')).map((f) => readFileSync(join(assets, f), 'utf8'));
const css = files.filter((f) => f.endsWith('.css')).map((f) => readFileSync(join(assets, f), 'utf8'));
if (js.length !== 1) throw new Error(`Expected exactly one JS chunk, found ${js.length}`);

// Prevent the inlined code from terminating its own <script> element.
const safeJs = js[0].replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
const safeCss = css.join('\n').replace(/<\/style/gi, '<\\/style');

const out = `<title>Rydetech Pulse</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@500;700&family=Unbounded:wght@500;600;700&display=swap">
<style>${safeCss}</style>
<a class="sr-only" href="#main">Skip to content</a>
<div id="app" tabindex="-1"></div>
<script type="module">${safeJs}</script>
`;
writeFileSync(join(dir, 'rydetech-pulse.html'), out);
console.log(`Wrote ${join(dir, 'rydetech-pulse.html')} (${(out.length / 1024).toFixed(0)} KB)`);
