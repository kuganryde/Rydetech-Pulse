import { getEvent, newQuestion, saveEvent } from '../app/library';
import { randomId, formatCode } from '../core/ids';
import { LIMITS } from '../core/sanitize';
import { sanitizeQuestion, validateForPublish, type EventDoc, type Question } from '../core/model';
import { brandLockup, footer, joinUrl } from './brand';
import { announce, copyText, h, svgIcon, toast } from './dom';
import { kindIcon, kindLabel, kindMeta } from './kinds';
import { qrSvg } from './qr';

const LETTERS = 'ABCDEFGH';

export function renderStudio(root: HTMLElement, id: string) {
  const loaded = getEvent(id);
  if (!loaded) {
    root.replaceChildren(h('div', { class: 'wrap' }, h('div', { class: 'card empty' }, h('p', {}, 'This session was not found on this device.'), h('a', { class: 'btn btn-primary', href: '#home' }, 'Back to sessions'))));
    return;
  }
  const ev: EventDoc = loaded;
  let selected = 0;
  let saveTimer: number | undefined;
  const save = () => {
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => saveEvent(ev), 250);
  };

  const listEl = h('nav', { class: 'card qlist', 'aria-label': 'Questions' });
  const editorEl = h('section', { class: 'card editor', 'aria-live': 'off' });
  const problemsEl = h('div', { class: 'problems', role: 'alert', hidden: true });
  const statusPill = h('span', { class: 'pill' });

  const titleInput = h('input', { class: 'input title-input', id: 'session-title', value: ev.title, maxlength: String(LIMITS.eventTitle), 'aria-label': 'Session title' });
  titleInput.addEventListener('input', () => {
    ev.title = titleInput.value.slice(0, LIMITS.eventTitle);
    save();
  });

  const updateStatus = () => {
    statusPill.className = `pill ${ev.status === 'live' ? 'pill-live' : 'pill-draft'}`;
    statusPill.textContent = ev.status === 'live' ? `LIVE · ${formatCode(ev.code)}` : ev.status === 'ended' ? 'ENDED' : 'DRAFT';
    publishBtn.replaceChildren(svgIcon(ev.status === 'live' ? 'qr' : 'play'), ev.status === 'live' ? 'Share' : 'Publish & share');
  };

  const publishBtn = h('button', { class: 'btn btn-primary', type: 'button', onclick: () => publish() });

  function renderList() {
    listEl.replaceChildren(
      ...ev.questions.map((q, i) =>
        h('button', {
          class: 'qitem', type: 'button', 'aria-current': i === selected ? 'true' : 'false',
          onclick: () => { selected = i; renderList(); renderEditor(); },
        },
          h('span', { class: 'qn' }, String(i + 1).padStart(2, '0')),
          h('span', { class: `qt${q.title ? '' : ' placeholder'}` }, q.title || `Untitled ${kindLabel(q.kind).toLowerCase()}`),
          h('span', { class: 'kind-ic', title: kindLabel(q.kind) }, svgIcon(kindIcon(q.kind), 16)),
        ),
      ),
      h('div', { class: 'add-menu', role: 'group', 'aria-label': 'Add a question' },
        h('span', { class: 'eyebrow' }, 'Add a question'),
        ...kindMeta.map((k) =>
          h('button', {
            class: 'add-btn', type: 'button', disabled: ev.questions.length >= LIMITS.maxQuestions,
            onclick: () => {
              ev.questions.push(newQuestion(k.kind));
              selected = ev.questions.length - 1;
              save();
              renderList();
              renderEditor();
              (editorEl.querySelector('#q-title') as HTMLElement | null)?.focus();
              announce(`${k.label} added as question ${selected + 1}`);
            },
          }, svgIcon(k.icon, 18), h('span', {}, k.label, h('small', {}, k.blurb))),
        ),
      ),
    );
  }

  function renderEditor() {
    const q = ev.questions[selected];
    if (!q) {
      editorEl.replaceChildren(h('div', { class: 'empty' }, h('p', {}, 'Add your first question from the list.')));
      return;
    }
    const touch = () => { save(); renderList(); };
    const move = (d: number) => {
      const j = selected + d;
      if (j < 0 || j >= ev.questions.length) return;
      [ev.questions[selected], ev.questions[j]] = [ev.questions[j]!, ev.questions[selected]!];
      selected = j;
      touch();
      renderEditor();
      announce(`Moved to position ${j + 1}`);
    };
    const confirmDel = h('div', { class: 'row', hidden: true },
      h('span', { class: 'hint' }, 'Delete this question?'),
      h('button', { class: 'btn btn-sm btn-danger', type: 'button', onclick: () => {
        ev.questions.splice(selected, 1);
        selected = Math.max(0, selected - 1);
        if (ev.activeIndex >= ev.questions.length) ev.activeIndex = Math.max(0, ev.questions.length - 1);
        touch();
        renderEditor();
        toast('Question deleted');
      } }, 'Delete'),
      h('button', { class: 'btn btn-sm btn-ghost', type: 'button', onclick: () => { confirmDel.hidden = true; } }, 'Cancel'),
    );

    const title = h('textarea', { class: 'textarea', id: 'q-title', rows: '2', maxlength: String(LIMITS.questionTitle), placeholder: placeholderFor(q.kind) }, q.title);
    title.addEventListener('input', () => { q.title = title.value; touch(); });

    const body: HTMLElement[] = [];
    if (q.kind === 'poll' || q.kind === 'quiz') body.push(optionsEditor(q, touch, () => renderEditor()));
    if (q.kind === 'quiz') {
      const timer = h('select', { class: 'select', id: 'q-timer' }, ...[0, 10, 15, 20, 30, 45, 60].map((s) => h('option', { value: String(s), selected: q.timeLimitSec === s }, s ? `${s} seconds` : 'No timer')));
      timer.addEventListener('change', () => { q.timeLimitSec = Number(timer.value); touch(); });
      body.push(h('div', { class: 'row' }, h('label', { class: 'field', for: 'q-timer' }, h('span', {}, 'Answer time'), timer)),
        h('p', { class: 'hint' }, 'Points: 500 for a correct answer plus up to 500 for speed. The answer stays hidden from phones until you reveal it.'));
    }
    if (q.kind === 'rating') {
      const scale = h('select', { class: 'select', id: 'q-scale' }, h('option', { value: '5', selected: q.scaleMax === 5 }, '1 to 5'), h('option', { value: '10', selected: q.scaleMax === 10 }, '1 to 10'));
      scale.addEventListener('change', () => { q.scaleMax = scale.value === '10' ? 10 : 5; touch(); });
      const lo = h('input', { class: 'input', id: 'q-lo', maxlength: '30', value: q.scaleLabels[0] });
      const hi = h('input', { class: 'input', id: 'q-hi', maxlength: '30', value: q.scaleLabels[1] });
      lo.addEventListener('input', () => { q.scaleLabels = [lo.value, q.scaleLabels[1]]; touch(); });
      hi.addEventListener('input', () => { q.scaleLabels = [q.scaleLabels[0], hi.value]; touch(); });
      body.push(h('div', { class: 'row' },
        h('label', { class: 'field', for: 'q-scale' }, h('span', {}, 'Scale'), scale),
        h('label', { class: 'field', for: 'q-lo' }, h('span', {}, 'Lowest means'), lo),
        h('label', { class: 'field', for: 'q-hi' }, h('span', {}, 'Highest means'), hi),
      ));
    }
    if (q.kind === 'wordcloud') body.push(h('p', { class: 'hint' }, `Each person can send up to 3 short answers (${LIMITS.word} characters). Popular answers grow bigger. Links and symbols are removed automatically.`));
    if (q.kind === 'qa') body.push(h('p', { class: 'hint' }, 'Participants ask questions and upvote each other’s. You can hide or mark questions answered from the presenter screen.'));

    editorEl.replaceChildren(
      h('div', { class: 'editor-top' },
        h('span', { class: 'kind-chip' }, svgIcon(kindIcon(q.kind), 16), `${kindLabel(q.kind)} · Question ${selected + 1} of ${ev.questions.length}`),
        h('div', { class: 'row' },
          h('button', { class: 'btn btn-sm btn-icon', type: 'button', 'aria-label': 'Move question up', disabled: selected === 0, onclick: () => move(-1) }, svgIcon('up', 16)),
          h('button', { class: 'btn btn-sm btn-icon', type: 'button', 'aria-label': 'Move question down', disabled: selected === ev.questions.length - 1, onclick: () => move(1) }, svgIcon('down', 16)),
          h('button', { class: 'btn btn-sm btn-icon btn-danger', type: 'button', 'aria-label': 'Delete question', onclick: () => { confirmDel.hidden = false; } }, svgIcon('trash', 16)),
        ),
      ),
      confirmDel,
      h('label', { class: 'field', for: 'q-title' }, h('span', {}, 'Question'), title),
      ...body,
    );
  }

  function publish() {
    // Sanitise everything before it leaves the editor.
    ev.title = ev.title.trim() || 'Untitled session';
    const problems = validateForPublish(ev);
    if (problems.length) {
      problemsEl.replaceChildren(h('strong', {}, 'Fix these before publishing:'), h('ul', {}, ...problems.map((p) => h('li', {}, p))));
      problemsEl.hidden = false;
      problemsEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      return;
    }
    problemsEl.hidden = true;
    ev.questions = ev.questions.map(sanitizeQuestion);
    if (ev.status !== 'live') {
      ev.status = 'live';
      ev.openedAt = Date.now();
    }
    saveEvent(ev);
    updateStatus();
    renderList();
    renderEditor();
    openShareDialog(ev);
  }

  root.replaceChildren(
    h('div', { class: 'wrap' },
      h('header', { class: 'topbar' }, brandLockup(), h('a', { class: 'btn btn-sm btn-ghost', href: '#home' }, 'All sessions')),
      h('main', { id: 'main' },
        h('div', { class: 'studio-head' },
          titleInput,
          statusPill,
          h('a', { class: 'btn', href: `#present-${ev.id}` }, svgIcon('expand', 18), 'Present'),
          publishBtn,
        ),
        problemsEl,
        h('div', { class: 'studio' }, listEl, editorEl),
      ),
    ),
    footer(),
  );
  updateStatus();
  renderList();
  renderEditor();
  document.title = `Edit · ${ev.title} · Rydetech Pulse`;
}

function placeholderFor(kind: Question['kind']) {
  return {
    poll: 'e.g. Which Gen AI use case excites you most?',
    quiz: 'e.g. What does a temperature of 0 do to an LLM’s output?',
    wordcloud: 'e.g. One word to describe large language models',
    rating: 'e.g. How clear was today’s lesson on embeddings?',
    qa: 'e.g. Ask our guest anything about AI careers',
  }[kind];
}

function optionsEditor(q: Question, touch: () => void, rerender: () => void): HTMLElement {
  const wrap = h('div', { class: 'opts', role: 'group', 'aria-label': 'Answer options' });
  q.options.forEach((o, i) => {
    const input = h('input', { class: 'input', id: `opt-${o.id}`, value: o.label, maxlength: String(LIMITS.optionLabel), placeholder: `Option ${LETTERS[i]}`, 'aria-label': `Option ${LETTERS[i]}` });
    input.addEventListener('input', () => { o.label = input.value; touch(); });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && i === q.options.length - 1 && q.options.length < LIMITS.maxOptions) {
        e.preventDefault();
        q.options.push({ id: randomId(8), label: '' });
        touch();
        rerender();
        (document.querySelector(`#opt-${q.options.at(-1)!.id}`) as HTMLElement | null)?.focus();
      }
    });
    const isCorrect = q.correctOptionId === o.id;
    wrap.append(h('div', { class: 'opt-row' },
      h('span', { class: 'opt-swatch', style: `background: var(--c${(i % 6) + 1})`, 'aria-hidden': 'true' }),
      input,
      h('div', { class: 'row', style: 'gap:6px; flex-wrap:nowrap' },
        q.kind === 'quiz'
          ? h('button', { class: 'correct-toggle', type: 'button', 'aria-pressed': isCorrect ? 'true' : 'false', 'aria-label': `Mark option ${LETTERS[i]} as correct`, onclick: () => { q.correctOptionId = o.id; touch(); rerender(); } }, svgIcon('check', 14), isCorrect ? 'Correct' : 'Mark correct')
          : null,
        h('button', { class: 'btn btn-sm btn-icon btn-ghost', type: 'button', 'aria-label': `Remove option ${LETTERS[i]}`, disabled: q.options.length <= LIMITS.minOptions, onclick: () => {
          q.options.splice(i, 1);
          if (q.correctOptionId === o.id) q.correctOptionId = null;
          touch();
          rerender();
        } }, svgIcon('trash', 16)),
      ),
    ));
  });
  wrap.append(h('div', { class: 'row' },
    h('button', { class: 'btn btn-sm', type: 'button', disabled: q.options.length >= LIMITS.maxOptions, onclick: () => { q.options.push({ id: randomId(8), label: '' }); touch(); rerender(); } }, svgIcon('plus', 16), 'Add option'),
    h('span', { class: 'hint' }, `${q.options.length} of ${LIMITS.maxOptions}. Press Enter in the last option to add another.`),
  ));
  return wrap;
}

export function openShareDialog(ev: EventDoc) {
  const url = joinUrl(ev.code);
  const linkInput = h('input', { class: 'input', id: 'share-link', readonly: true, value: url, 'aria-label': 'Join link' });
  const dlg = h('dialog', { class: 'share', 'aria-labelledby': 'share-title' },
    h('div', { class: 'share-body' },
      h('div', { class: 'share-qr' }, qrSvg(url, { label: `QR code to join ${ev.title}` })),
      h('div', { class: 'share-steps' },
        h('span', { class: 'pill pill-live' }, 'LIVE'),
        h('h2', { id: 'share-title' }, 'Your session is live'),
        h('div', {}, h('div', { class: 'eyebrow' }, 'Join code'), h('div', { class: 'share-code' }, formatCode(ev.code))),
        h('p', { class: 'hint' }, 'Participants scan the QR code or open the link. No account or app needed.'),
        h('div', { class: 'copy-row' }, linkInput,
          h('button', { class: 'btn', type: 'button', onclick: async () => toast((await copyText(url, linkInput)) ? 'Link copied' : 'Press Ctrl+C to copy the selected link') }, svgIcon('copy', 16), 'Copy'),
        ),
      ),
    ),
    h('div', { class: 'share-foot' },
      h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => dlg.close() }, 'Keep editing'),
      h('a', { class: 'btn btn-primary', href: `#present-${ev.id}`, onclick: () => dlg.close() }, svgIcon('play', 16), 'Start presenting'),
    ),
  );
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}
