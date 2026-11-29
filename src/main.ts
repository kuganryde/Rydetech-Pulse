import './styles/app.css';
import { isJoinCode } from './core/ids';
import { renderHome } from './ui/home';
import { renderStudio } from './ui/studio';
import { renderPresent } from './ui/present';
import { renderJoin } from './ui/audience';

/**
 * Hash router. Routes are plain `#name` fragments (letters, digits, hyphens)
 * so links work everywhere, including embedded viewers:
 *   #home                 sessions + create + join
 *   #studio-<eventId>     editor
 *   #present-<eventId>    presenter stage
 *   #join                 participant code entry
 *   #join-<6 digits>      one-click join (what the QR code encodes)
 */
const root = document.getElementById('app')!;
let cleanup: (() => void) | null = null;

function route() {
  cleanup?.();
  cleanup = null;
  document.querySelectorAll('dialog[open]').forEach((d) => (d as HTMLDialogElement).close());
  const hash = decodeURIComponent(location.hash.slice(1));
  const [view, ...rest] = hash.split('-');
  const arg = rest.join('-');
  const safeId = /^[A-Za-z0-9]{4,40}$/.test(arg) ? arg : '';
  document.body.dataset.view = view || 'home';

  if (view === 'studio' && safeId) renderStudio(root, safeId);
  else if (view === 'present' && safeId) cleanup = renderPresent(root, safeId);
  else if (view === 'join') cleanup = renderJoin(root, isJoinCode(arg) ? arg : null);
  else renderHome(root);
  root.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

window.addEventListener('hashchange', route);
route();
