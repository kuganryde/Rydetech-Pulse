import type { Bar, RatingStats, WordStat } from '../core/aggregate';
import { formatCode, parseCode, randomId } from '../core/ids';
import type { ActionResult, PublicQuestion, PublicSnapshot } from '../core/model';
import { LIMITS } from '../core/sanitize';
import { TokenBucket } from '../core/ratelimit';
import { getTransport } from '../transport';
import type { ParticipantLink } from '../transport/types';
import { brandLockup, footer } from './brand';
import { announce, h, svgIcon, toast } from './dom';

const LETTERS = 'ABCDEFGH';

/** Stable anonymous participant id for this browser. Not personal data; no sign-up. */
function participantId(): string {
  try {
    let id = localStorage.getItem('rgp:pid');
    if (!id || !/^[A-Za-z0-9_-]{8,64}$/.test(id)) {
      id = randomId(20);
      localStorage.setItem('rgp:pid', id);
    }
    return id;
  } catch {
    return (window as unknown as { __rgpPid?: string }).__rgpPid ??= randomId(20);
  }
}
const nickKey = (code: string) => `rgp:nick:${code}`;
const getNick = (code: string) => { try { return localStorage.getItem(nickKey(code)); } catch { return null; } };
const setNick = (code: string, n: string) => { try { localStorage.setItem(nickKey(code), n); } catch { /* ignore */ } };

const REASONS: Record<string, string> = {
  locked: 'Voting is closed for this question.',
  time_up: 'Time is up for this question.',
  already_answered: 'You already answered this quiz question.',
  rate_limited: 'Slow down a little and try again.',
  busy: 'Lots of answers arriving. Try again in a second.',
  duplicate: 'That one is already in.',
  limit: 'You have reached the limit for this question.',
  too_short: 'That is too short.',
  not_live: 'This session is not live right now.',
  not_active: 'The presenter moved on to another question.',
  no_host: 'Cannot reach the presenter. Check your connection.',
  full: 'This session is full.',
  invalid: 'That answer could not be sent.',
};
const reasonText = (r: ActionResult) => (r.ok ? '' : REASONS[r.reason] ?? 'That did not go through. Try again.');

/* ------------------------------------------------------------------ */
/* Join screen (#join or #join-CODE)                                   */
/* ------------------------------------------------------------------ */

export function renderJoin(root: HTMLElement, code: string | null): () => void {
  if (code && getNick(code) !== null) return renderPlay(root, code);

  const codeInput = h('input', { class: 'input input-xl', id: 'aud-code', inputmode: 'numeric', autocomplete: 'off', maxlength: '9', placeholder: '000 000', value: code ? formatCode(code) : '' });
  const nickInput = h('input', { class: 'input', id: 'aud-nick', maxlength: String(LIMITS.nickname), autocomplete: 'nickname', placeholder: 'e.g. Ada' });
  const form = h('form', { class: 'card aud-q' },
    h('h2', {}, code ? 'You’re joining' : 'Join a session'),
    h('label', { class: 'field', for: 'aud-code' }, h('span', {}, 'Session code'), codeInput),
    h('label', { class: 'field', for: 'aud-nick' }, h('span', {}, 'Your name (optional)'), nickInput),
    h('p', { class: 'hint' }, 'Leave it blank to take part anonymously. Your name only appears on Q&A and the quiz leaderboard.'),
    h('button', { class: 'btn btn-primary', type: 'submit', style: 'min-height:54px' }, 'Join now'),
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const c = parseCode(codeInput.value);
    if (!c) { toast('Enter the 6-digit code from the screen.', 'warn'); codeInput.focus(); return; }
    setNick(c, nickInput.value.trim().slice(0, LIMITS.nickname));
    if (location.hash === `#join-${c}`) window.dispatchEvent(new HashChangeEvent('hashchange'));
    else location.hash = `join-${c}`;
  });
  root.replaceChildren(h('div', { class: 'aud' },
    h('header', { class: 'topbar', style: 'padding-inline: max(16px, env(safe-area-inset-left, 0px)) max(16px, env(safe-area-inset-right, 0px))' }, brandLockup()),
    h('main', { class: 'aud-main', id: 'main' }, form),
    footer(),
  ));
  (code ? nickInput : codeInput).focus();
  document.title = 'Join · Rydetech Pulse';
  return () => undefined;
}

/* ------------------------------------------------------------------ */
/* Participant play view                                               */
/* ------------------------------------------------------------------ */

interface Mine { choice?: string; rating?: number; words: string[]; votes: Set<string>; asked: number }

export function renderPlay(root: HTMLElement, code: string): () => void {
  const pid = participantId();
  const nick = getNick(code) ?? '';
  const bucket = new TokenBucket(6, 1.5); // instant client feedback; the host enforces the real limit
  const mine = new Map<string, Mine>();
  const mineFor = (qid: string) => { let m = mine.get(qid); if (!m) { m = { words: [], votes: new Set(), asked: 0 }; mine.set(qid, m); } return m; };

  let link: ParticipantLink | null = null;
  let snap: PublicSnapshot | null = null;
  let joined = false;
  let clockOffset = 0;
  let renderedKey = '';
  let closed = false;

  const card = h('section', { class: 'card aud-q', 'aria-live': 'polite' });
  const status = h('div', { class: 'status-line', role: 'status' });
  const extra = h('div', { class: 'mini-results' });
  const header = h('header', { class: 'topbar', style: 'padding-inline: max(16px, env(safe-area-inset-left, 0px)) max(16px, env(safe-area-inset-right, 0px))' },
    brandLockup(),
    h('span', { class: 'pill mono' }, formatCode(code)),
  );
  root.replaceChildren(h('div', { class: 'aud' }, header, h('main', { class: 'aud-main', id: 'main' }, card, status, extra), footer()));
  document.title = `Live · ${formatCode(code)} · Rydetech Pulse`;

  showWaiting('Connecting…', 'Hang tight while we reach the presenter.');
  const noHostTimer = window.setTimeout(() => {
    if (!snap) showWaiting('Waiting for the presenter', 'The session opens as soon as the presenter starts it. Keep this page open.');
  }, 4000);

  async function send(action: Record<string, unknown>): Promise<ActionResult> {
    if (!link) return { ok: false, reason: 'no_host' };
    if (!bucket.take()) return { ok: false, reason: 'rate_limited' };
    let r = await link.send({ ...action, pid });
    if (!r.ok && r.reason === 'not_joined') {
      await link.send({ type: 'join', pid, nick });
      r = await link.send({ ...action, pid });
    }
    return r;
  }

  function showStatus(text: string, warn = false) {
    status.className = `status-line${warn ? ' warn' : ''}`;
    status.replaceChildren(text ? svgIcon(warn ? 'stop' : 'check', 18) : '', text);
    if (text) announce(text);
  }

  function showWaiting(title: string, text: string) {
    renderedKey = '';
    card.replaceChildren(h('div', { class: 'waiting' }, h('div', { class: 'pulse-dot', 'aria-hidden': 'true' }), h('h2', {}, title), h('p', { class: 'muted' }, text)));
    extra.replaceChildren();
  }

  function onSnapshot(s: PublicSnapshot) {
    if (closed || !s || typeof s !== 'object' || s.code !== code) return;
    snap = s;
    clockOffset = (typeof s.at === 'number' ? s.at : Date.now()) - Date.now();
    if (!joined && s.status === 'live') {
      joined = true;
      void send({ type: 'join', nick });
    }
    render();
  }

  function render() {
    const s = snap;
    if (!s) return;
    if (s.status !== 'live') return showWaiting(s.status === 'ended' ? 'This session has ended' : 'Not live yet', s.status === 'ended' ? 'Thanks for taking part!' : 'The presenter has not opened this session yet.');
    const q = s.question;
    if (!q) return showWaiting('Get ready', 'The first question is on its way.');
    const key = `${q.id}|${s.phase}|${s.reveal}|${s.showResults}|${q.correctOptionId}`;
    if (key !== renderedKey) {
      renderedKey = key;
      buildQuestion(s, q);
    }
    updateDynamic(s, q);
  }

  function buildQuestion(s: PublicSnapshot, q: PublicQuestion) {
    const m = mineFor(q.id);
    const open = s.phase === 'open';
    const head = h('div', { class: 'row', style: 'justify-content: space-between; align-items:center' },
      h('span', { class: 'eyebrow' }, `Question ${s.index + 1} of ${s.total}`),
      open ? h('span', { class: 'pill pill-live' }, 'OPEN') : h('span', { class: 'pill' }, 'CLOSED'),
    );
    const parts: (HTMLElement | null)[] = [head, h('h2', {}, q.title)];
    showStatus('');

    if (q.kind === 'poll' || q.kind === 'quiz') {
      const locked = !open || (q.kind === 'quiz' && !!m.choice);
      const timer = q.kind === 'quiz' && q.timeLimitSec > 0 && open ? h('div', { class: 'timer', 'aria-hidden': 'true' }, h('i')) : null;
      if (timer) parts.push(timer);
      const list = h('div', { class: 'choice-list', role: 'radiogroup', 'aria-label': 'Answer options' });
      q.options.forEach((o, i) => {
        const chosen = m.choice === o.id;
        const correct = q.correctOptionId === o.id;
        const b = h('button', {
          class: `choice${correct ? ' is-correct' : ''}`, type: 'button', role: 'radio', 'aria-checked': chosen ? 'true' : 'false',
          disabled: locked && !chosen ? true : locked,
          onclick: async () => {
            const prev = m.choice;
            m.choice = o.id;
            renderedKey = '';
            render();
            const r = await send({ type: 'answer', qid: q.id, value: o.id });
            if (!r.ok) { m.choice = prev; renderedKey = ''; render(); showStatus(reasonText(r), true); }
            else showStatus(q.kind === 'quiz' ? 'Answer locked in. Watch the screen!' : 'Vote received. Tap another option to change it.');
          },
        },
          h('span', { class: 'letter', style: `background: var(--c${(i % 6) + 1})` }, LETTERS[i]!),
          h('span', {}, o.label),
          correct ? svgIcon('check', 20) : chosen ? svgIcon('heart', 18) : '',
        );
        list.append(b);
      });
      parts.push(list);
      if (q.kind === 'quiz' && q.correctOptionId && m.choice) {
        const right = m.choice === q.correctOptionId;
        window.setTimeout(() => showStatus(right ? 'Correct! Nice work.' : 'Not this time. The right answer is highlighted.', !right), 0);
      } else if (m.choice && q.kind === 'quiz') window.setTimeout(() => showStatus('Answer locked in. Watch the screen!'), 0);
      if (timer) {
        const bar = timer.firstElementChild as HTMLElement;
        const now = Date.now() + clockOffset;
        const remaining = Math.max(0, s.openedAt + q.timeLimitSec * 1000 - now);
        bar.style.transform = `scaleX(${Math.min(1, remaining / (q.timeLimitSec * 1000))})`;
        requestAnimationFrame(() => { bar.style.transition = `transform ${remaining}ms linear`; bar.style.transform = 'scaleX(0)'; });
      }
    }

    if (q.kind === 'rating') {
      const grid = h('div', { class: 'scale', role: 'radiogroup', 'aria-label': `Rate from 1 to ${q.scaleMax}`, style: `--n:${q.scaleMax}` });
      for (let v = 1; v <= q.scaleMax; v++) {
        grid.append(h('button', {
          type: 'button', role: 'radio', 'aria-checked': m.rating === v ? 'true' : 'false', disabled: !open, 'aria-label': `${v} out of ${q.scaleMax}`,
          onclick: async () => {
            const prev = m.rating;
            m.rating = v;
            renderedKey = '';
            render();
            const r = await send({ type: 'answer', qid: q.id, value: v });
            if (!r.ok) { m.rating = prev; renderedKey = ''; render(); showStatus(reasonText(r), true); }
            else showStatus(`You rated ${v}. Tap another number to change it.`);
          },
        }, String(v)));
      }
      parts.push(grid, h('div', { class: 'scale-ends' }, h('span', {}, `1 · ${q.scaleLabels[0]}`), h('span', {}, `${q.scaleMax} · ${q.scaleLabels[1]}`)));
    }

    if (q.kind === 'wordcloud') {
      const input = h('input', { class: 'input', id: `w-${q.id}`, maxlength: String(LIMITS.word), autocomplete: 'off', placeholder: 'Type a word or short phrase', disabled: !open || m.words.length >= 3 });
      const form = h('form', { class: 'copy-row' }, input, h('button', { class: 'btn btn-primary', type: 'submit', disabled: !open || m.words.length >= 3 }, 'Send'));
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const w = input.value.trim();
        if (!w) return;
        const r = await send({ type: 'answer', qid: q.id, value: w });
        if (r.ok) {
          m.words.push(w.toLowerCase().slice(0, LIMITS.word));
          input.value = '';
          renderedKey = '';
          render();
          showStatus(m.words.length >= 3 ? 'All 3 answers sent. Look at the cloud!' : `Sent! You can add ${3 - m.words.length} more.`);
          (document.getElementById(`w-${q.id}`) as HTMLInputElement | null)?.focus();
        } else showStatus(reasonText(r), true);
      });
      parts.push(h('label', { class: 'field', for: `w-${q.id}` }, h('span', {}, `Up to 3 answers · ${m.words.length} sent`), form));
      if (m.words.length) parts.push(h('div', { class: 'chips', 'aria-label': 'Your answers' }, ...m.words.map((w) => h('span', { class: 'chip' }, w))));
    }

    if (q.kind === 'qa') {
      const ta = h('textarea', { class: 'textarea', id: `qa-${q.id}`, maxlength: String(LIMITS.qaText), placeholder: 'Type your question', rows: '3' });
      const counter = h('span', { class: 'hint mono' }, `0 / ${LIMITS.qaText}`);
      ta.addEventListener('input', () => { counter.textContent = `${ta.value.length} / ${LIMITS.qaText}`; });
      const form = h('form', { class: 'field' },
        h('label', { for: `qa-${q.id}`, class: 'sr-only' }, 'Your question'), ta,
        h('div', { class: 'row', style: 'justify-content: space-between; align-items:center' }, counter, h('button', { class: 'btn btn-primary', type: 'submit' }, 'Ask')),
      );
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (ta.value.trim().length < 3) { showStatus('Write a little more first.', true); return; }
        const r = await send({ type: 'ask', qid: q.id, text: ta.value });
        if (r.ok) { ta.value = ''; counter.textContent = `0 / ${LIMITS.qaText}`; m.asked++; showStatus('Question sent. Others can now upvote it.'); }
        else showStatus(reasonText(r), true);
      });
      parts.push(form);
    }

    card.replaceChildren(...parts.filter(Boolean) as HTMLElement[]);
  }

  function updateDynamic(s: PublicSnapshot, q: PublicQuestion) {
    const m = mineFor(q.id);
    if (q.kind === 'qa') {
      const list = h('div', { class: 'aud-qa-list', 'aria-label': 'Audience questions' },
        h('h3', {}, s.qa.length ? 'Upvote the questions you want answered' : 'No questions yet. Be the first!'),
        ...s.qa.map((i) => {
          const voted = m.votes.has(i.id);
          return h('div', { class: 'card aud-qa' },
            h('div', {}, h('p', { style: 'font-weight:600; overflow-wrap:anywhere' }, i.text), h('p', { class: 'qa-by' }, i.nick || 'Anonymous', i.answered ? ' · answered' : '')),
            h('button', {
              class: 'vote-btn', type: 'button', 'aria-pressed': voted ? 'true' : 'false', 'aria-label': `${voted ? 'Remove upvote' : 'Upvote'} (${i.votes} votes)`,
              onclick: async () => {
                const r = await send({ type: 'upvote', qid: q.id, itemId: i.id });
                if (r.ok) { if (voted) m.votes.delete(i.id); else m.votes.add(i.id); }
                else showStatus(reasonText(r), true);
              },
            }, svgIcon('arrowUp', 18), String(i.votes)),
          );
        }),
      );
      extra.replaceChildren(list);
      return;
    }
    if (!s.showResults || !s.results) {
      extra.replaceChildren(h('p', { class: 'hint', style: 'text-align:center' }, 'Results will appear on the big screen.'));
      return;
    }
    extra.replaceChildren(miniResults(s.results));
  }

  getTransport()
    .then((t) => t.join(code, { onSnapshot }))
    .then((l) => {
      if (closed) l.close();
      else link = l;
    })
    .catch(() => showWaiting('Connection problem', 'We could not connect to the live session. Check your internet and reload.'));

  return () => {
    closed = true;
    window.clearTimeout(noHostTimer);
    link?.close();
  };
}

/** Compact, text-first results for phones (no WebGL needed). */
function miniResults(raw: unknown): HTMLElement {
  const r = raw as { kind?: string };
  const box = h('div', { class: 'card', style: 'padding:16px; display:grid; gap:10px' }, h('h3', {}, 'Live results'));
  if (r.kind === 'bars') {
    const bars = (raw as { bars: Bar[] }).bars;
    bars.forEach((b, i) => box.append(h('div', { class: 'fb-row', style: 'grid-template-columns: minmax(70px,40%) 1fr 48px' },
      h('span', { style: `overflow-wrap:anywhere;${b.correct ? 'color:var(--ice);font-weight:700' : ''}` }, b.label),
      h('div', { class: 'fb-track' }, h('div', { class: 'fb-fill', style: `width:${b.pct}%; background: var(--c${(i % 6) + 1})` })),
      h('span', { class: 'mono' }, `${b.pct}%`),
    )));
    const lb = (raw as { leaderboard?: { nick: string; points: number }[] }).leaderboard;
    if (lb?.length) box.append(h('h3', {}, 'Top 5'), h('ol', { style: 'margin:0; padding-left: 20px' }, ...lb.map((x) => h('li', {}, `${x.nick || 'Anonymous'} · ${x.points}`))));
  } else if (r.kind === 'rating') {
    const s = raw as RatingStats;
    box.append(h('p', { style: 'font: 700 2rem/1 var(--font-display)' }, s.count ? `${s.avg.toFixed(1)} / ${s.max}` : '–'), h('p', { class: 'hint' }, `${s.count} ratings`));
  } else if (r.kind === 'words') {
    const words = (raw as { words: WordStat[] }).words;
    box.append(h('div', { class: 'chips' }, ...words.slice(0, 15).map((w) => h('span', { class: 'chip' }, `${w.word} · ${w.count}`))));
  }
  return box;
}
