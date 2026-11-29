import { Host } from '../app/host';
import { getEvent } from '../app/library';
import { leaderboard, qaSorted, resultsFor, type Results } from '../core/aggregate';
import { activeQuestion } from '../core/model';
import { formatCode } from '../core/ids';
import type { ResultStage } from '../viz/stage3d';
import { brandLockup, joinHost, joinUrl } from './brand';
import { announce, h, svgIcon, toast } from './dom';
import { kindLabel } from './kinds';
import { qrSvg } from './qr';

/** Presenter stage. Returns a cleanup function for the router. */
export function renderPresent(root: HTMLElement, id: string): () => void {
  const ev = getEvent(id);
  if (!ev) {
    root.replaceChildren(h('div', { class: 'wrap' }, h('div', { class: 'card empty' }, h('p', {}, 'This session was not found on this device.'), h('a', { class: 'btn btn-primary', href: '#home' }, 'Back to sessions'))));
    return () => undefined;
  }
  const host = new Host(ev);
  const url = joinUrl(ev.code);

  /* ---------- static chrome ---------- */
  const qTitle = h('h1', { id: 'stage-title', 'aria-live': 'polite' });
  const kindTag = h('span', { class: 'pill' });
  const progress = h('span', { class: 'mono' });
  const respCount = h('span', { class: 'counter', title: 'Responses to this question' });
  const peopleCount = h('span', { class: 'counter', title: 'People joined' });
  const timerBar = h('div', { class: 'timer', hidden: true, 'aria-hidden': 'true' }, h('i'));
  const vizBox = h('div', { class: 'stage-viz' });
  const srResults = h('div', { class: 'sr-only', 'aria-live': 'polite' });
  const qaBoard = h('div', { class: 'qa-board', hidden: true });
  const fallback = h('div', { class: 'fallback-bars', hidden: true });
  const leader = h('aside', { class: 'card leader', hidden: true, 'aria-label': 'Leaderboard' });
  vizBox.append(fallback, qaBoard, leader, srResults);

  // Three.js is loaded only on the presenter screen (lazy chunk), so audience
  // phones never download it: keeps the join page fast on mobile data.
  let stage: ResultStage | null = null;
  let disposed = false;
  import('../viz/stage3d')
    .then(({ ResultStage, webglAvailable }) => {
      if (disposed || !webglAvailable()) return;
      try {
        stage = new ResultStage(vizBox);
        fallback.hidden = true;
        render();
      } catch {
        stage = null; // fall back to DOM bars
      }
    })
    .catch(() => undefined);

  const btn = (icon: Parameters<typeof svgIcon>[0], label: string, onclick: () => void, extra: Record<string, string> = {}) =>
    h('button', { class: 'btn btn-sm', type: 'button', onclick, 'aria-label': label, title: label, ...extra }, svgIcon(icon, 16), h('span', { class: 'btn-label' }, label));

  const prevBtn = btn('left', 'Previous', () => host.goTo(host.ev.activeIndex - 1));
  const nextBtn = btn('right', 'Next', () => host.goTo(host.ev.activeIndex + 1));
  const lockBtn = btn('lock', 'Close voting', () => host.setPhase(host.ev.phase === 'open' ? 'locked' : 'open'));
  const resultsBtn = btn('eye', 'Hide results', () => host.toggleResults());
  const revealBtn = btn('check', 'Reveal answer', () => { host.reveal(); announce('Answer revealed'); });
  const boardBtn = btn('trophy', 'Leaderboard', () => { leader.hidden = !leader.hidden; render(); });
  const simBtn = btn('bot', 'Add demo answers', () => { host.simulate(10); toast('Added 10 demo participants'); });
  const goLiveBtn = h('button', { class: 'btn btn-sm btn-primary', type: 'button', onclick: () => { host.setStatus('live'); toast('Session is live'); } }, svgIcon('play', 16), 'Go live');
  const moreBtn = btn('reset', 'Clear demo answers', () => { host.clearSimulated(); toast('Demo answers removed'); });

  const qrButton = h('button', { class: 'jb-qr', type: 'button', 'aria-label': 'Show large QR code', onclick: () => showQr() }, qrSvg(url, { label: 'QR code to join' }));
  const banner = h('div', { class: 'join-banner' },
    h('div', { class: 'jb-text' }, h('span', { class: 'jb-url' }, `Join at ${joinHost()}`), h('span', { class: 'jb-code' }, formatCode(ev.code))),
    qrButton,
  );

  const page = h('div', { class: 'stage' },
    h('header', { class: 'stage-top' }, brandLockup(`#studio-${ev.id}`), banner),
    h('main', { class: 'stage-main', id: 'main' },
      h('div', { class: 'stage-q' }, h('div', { class: 'stage-sub' }, kindTag, progress, timerBar), qTitle),
      vizBox,
    ),
    h('nav', { class: 'stage-controls', 'aria-label': 'Presenter controls' },
      goLiveBtn, prevBtn, nextBtn, h('span', { class: 'sep' }), lockBtn, resultsBtn, revealBtn, boardBtn,
      h('span', { class: 'sep' }), respCount, peopleCount, h('span', { class: 'sep' }), simBtn, moreBtn,
      btn('qr', 'Show QR', () => showQr()),
      btn('expand', 'Full screen', () => { document.documentElement.requestFullscreen?.().catch(() => toast('Full screen is not available here', 'warn')); }),
      h('a', { class: 'btn btn-sm btn-ghost', href: `#studio-${ev.id}` }, svgIcon('edit', 16), h('span', { class: 'btn-label' }, 'Edit')),
    ),
  );
  root.replaceChildren(page);
  document.title = `Presenting · ${ev.title}`;

  function showQr() {
    const close = () => { overlay.remove(); qrButton.focus(); };
    const overlay = h('div', { class: 'qr-overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Join QR code', onclick: (e: Event) => { if (e.target === overlay) close(); } },
      h('div', { class: 'qr-overlay-inner' },
        h('div', { class: 'big-qr' }, qrSvg(url, { label: `QR code linking to ${url}` })),
        h('div', { class: 'jb-url muted' }, `or go to ${joinHost()} and enter`),
        h('div', { class: 'share-code' }, formatCode(ev!.code)),
        h('button', { class: 'btn btn-primary', type: 'button', onclick: close }, 'Back to the question'),
      ),
    );
    overlay.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
    document.body.append(overlay);
    (overlay.querySelector('button') as HTMLButtonElement).focus();
  }

  /* ---------- render on every change ---------- */
  let lastQid = '';
  let raf = 0;
  const render = () => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(draw);
  };

  function draw() {
    const e = host.ev;
    const q = activeQuestion(e);
    goLiveBtn.hidden = e.status === 'live';
    prevBtn.toggleAttribute('disabled', e.activeIndex <= 0);
    nextBtn.toggleAttribute('disabled', e.activeIndex >= e.questions.length - 1);
    progress.textContent = e.questions.length ? `${e.activeIndex + 1} / ${e.questions.length}` : '';
    kindTag.textContent = q ? kindLabel(q.kind) : 'No questions';
    qTitle.textContent = q?.title || 'Add questions in the editor to get started';
    const isQuiz = q?.kind === 'quiz';
    const isQa = q?.kind === 'qa';
    revealBtn.hidden = !isQuiz;
    revealBtn.toggleAttribute('disabled', e.reveal);
    boardBtn.hidden = !isQuiz;
    lockBtn.hidden = isQa;
    resultsBtn.hidden = isQa;
    lockBtn.replaceChildren(svgIcon(e.phase === 'open' ? 'lock' : 'unlock', 16), h('span', { class: 'btn-label' }, e.phase === 'open' ? 'Close voting' : 'Reopen voting'));
    resultsBtn.replaceChildren(svgIcon(e.showResults ? 'eyeOff' : 'eye', 16), h('span', { class: 'btn-label' }, e.showResults ? 'Hide results' : 'Show results'));
    simBtn.toggleAttribute('disabled', e.status !== 'live');
    moreBtn.hidden = !Object.values(host.live.participants).some((p) => p.simulated);

    const n = host.responses();
    respCount.replaceChildren(svgIcon(isQa ? 'qa' : 'check', 16), `${n}`);
    respCount.setAttribute('aria-label', `${n} responses`);
    const people = Object.keys(host.live.participants).length;
    peopleCount.replaceChildren(svgIcon('users', 16), `${people}`);
    peopleCount.setAttribute('aria-label', `${people} people joined`);

    if (q?.id !== lastQid) {
      lastQid = q?.id ?? '';
      leader.hidden = true;
    }

    // Quiz timer
    if (isQuiz && q.timeLimitSec > 0 && e.phase === 'open' && !e.reveal) {
      timerBar.hidden = false;
      const bar = timerBar.firstElementChild as HTMLElement;
      const remaining = Math.max(0, e.openedAt + q.timeLimitSec * 1000 - Date.now());
      bar.style.transition = 'none';
      bar.style.transform = `scaleX(${remaining / (q.timeLimitSec * 1000)})`;
      void bar.offsetWidth;
      bar.style.transition = `transform ${remaining}ms linear`;
      bar.style.transform = 'scaleX(0)';
      window.clearTimeout(timerAutoLock);
      timerAutoLock = window.setTimeout(() => {
        if (host.ev.phase === 'open' && activeQuestion(host.ev)?.id === q.id) {
          host.setPhase('locked');
          announce('Time is up');
        }
      }, remaining + 300);
    } else {
      timerBar.hidden = true;
      window.clearTimeout(timerAutoLock);
    }

    // Q&A board (DOM, moderated)
    qaBoard.hidden = !isQa;
    if (isQa && q) {
      const items = qaSorted(host.live, q.id);
      qaBoard.replaceChildren(
        ...(items.length
          ? items.slice(0, 30).map((i) =>
              h('article', { class: `card qa-item${i.answered ? ' answered' : ''}` },
                h('div', { class: 'qa-votes' }, String(i.voters.length), h('small', {}, 'votes')),
                h('div', {}, h('p', { class: 'qa-text' }, i.text), h('p', { class: 'qa-by' }, i.nick || 'Anonymous', i.answered ? ' · answered' : '')),
                h('div', { class: 'qa-mod' },
                  h('button', { class: 'btn btn-sm', type: 'button', onclick: () => host.moderate(i.id, { answered: !i.answered }) }, svgIcon('check', 14), i.answered ? 'Reopen' : 'Answered'),
                  h('button', { class: 'btn btn-sm btn-ghost btn-danger', type: 'button', 'aria-label': 'Hide this question', onclick: () => { host.moderate(i.id, { hidden: true }); toast('Question hidden'); } }, svgIcon('eyeOff', 14)),
                ),
              ),
            )
          : [h('div', { class: 'card empty' }, h('p', {}, 'Questions from the audience appear here, sorted by votes.'))]),
      );
    }

    // Results
    const res: Results | null = q && !isQa && (e.showResults || e.reveal) ? resultsFor(q, host.live, e.reveal) : null;
    if (stage) stage.update(isQa ? null : res);
    else drawFallback(res);
    vizBox.toggleAttribute('data-hidden-results', !res && !isQa);
    srResults.textContent = describe(res);

    if (!leader.hidden && isQuiz) {
      const rows = leaderboard(e, host.live, 10);
      leader.replaceChildren(
        h('h2', {}, 'Leaderboard'),
        rows.length
          ? h('ol', {}, ...rows.map((r, i) => h('li', {}, h('span', { class: 'rank' }, `#${i + 1}`), h('span', {}, r.nick || 'Anonymous'), h('span', { class: 'mono' }, String(r.points)))))
          : h('p', { class: 'hint' }, 'Reveal a quiz answer to score it.'),
      );
    }
  }

  function drawFallback(res: Results | null) {
    fallback.hidden = !res || res.kind === 'qa' || res.kind === 'none';
    if (!res) return;
    const rows: { label: string; pct: number; text: string; correct?: boolean }[] = [];
    if (res.kind === 'bars') res.bars.forEach((b) => rows.push({ label: b.label, pct: b.pct, text: `${b.pct}%`, correct: b.correct }));
    if (res.kind === 'rating') res.dist.forEach((d, i) => rows.push({ label: String(i + 1), pct: res.count ? Math.round((d / res.count) * 100) : 0, text: String(d) }));
    if (res.kind === 'words') {
      const max = Math.max(1, ...res.words.map((w) => w.count));
      res.words.slice(0, 10).forEach((w) => rows.push({ label: w.word, pct: Math.round((w.count / max) * 100), text: String(w.count) }));
    }
    fallback.replaceChildren(...rows.map((r, i) => h('div', { class: 'fb-row' },
      h('span', { style: r.correct ? 'color: var(--ice)' : '' }, r.label),
      h('div', { class: 'fb-track' }, h('div', { class: 'fb-fill', style: `width:${r.pct}%; background: var(--c${(i % 6) + 1})` })),
      h('span', { class: 'mono' }, r.text),
    )));
  }

  let timerAutoLock = 0;
  const unsub = host.subscribe(render);
  host.connect().catch(() => toast('Could not open the live channel. Answers will not arrive until you reload.', 'warn'));
  render();

  const onKey = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (t.closest('input, textarea, select, dialog')) return;
    if (e.key === 'ArrowRight' || e.key === 'PageDown') host.goTo(host.ev.activeIndex + 1);
    else if (e.key === 'ArrowLeft' || e.key === 'PageUp') host.goTo(host.ev.activeIndex - 1);
    else if (e.key.toLowerCase() === 'r' && activeQuestion(host.ev)?.kind === 'quiz') host.reveal();
    else if (e.key.toLowerCase() === 'q') showQr();
    else return;
    e.preventDefault();
  };
  document.addEventListener('keydown', onKey);
  // Keep the quiz timer honest across tabs/sleep.
  const tick = window.setInterval(() => { if (activeQuestion(host.ev)?.kind === 'quiz') render(); }, 5000);

  return () => {
    disposed = true;
    unsub();
    document.removeEventListener('keydown', onKey);
    window.clearInterval(tick);
    window.clearTimeout(timerAutoLock);
    cancelAnimationFrame(raf);
    host.disconnect();
    stage?.dispose();
    document.querySelector('.qr-overlay')?.remove();
  };
}

function describe(res: Results | null): string {
  if (!res) return 'Results are hidden.';
  if (res.kind === 'bars') return `Results from ${res.total} responses: ` + res.bars.map((b) => `${b.label} ${b.pct} percent${b.correct ? ', correct answer' : ''}`).join('; ');
  if (res.kind === 'rating') return res.count ? `Average rating ${res.avg} out of ${res.max} from ${res.count} responses.` : 'No ratings yet.';
  if (res.kind === 'words') return res.words.length ? `Top answers: ${res.words.slice(0, 8).map((w) => `${w.word} (${w.count})`).join(', ')}` : 'No answers yet.';
  return '';
}
