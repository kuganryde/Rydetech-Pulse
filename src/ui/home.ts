import { createEvent, deleteEvent, genAiStarter, listEvents, newQuestion } from '../app/library';
import { formatCode, parseCode } from '../core/ids';
import { brandLockup, footer } from './brand';
import { h, svgIcon, toast } from './dom';
import { kindMeta } from './kinds';

export function renderHome(root: HTMLElement) {
  const codeInput = h('input', {
    class: 'input input-xl', id: 'join-code', inputmode: 'numeric', autocomplete: 'off', maxlength: '9',
    placeholder: '000 000', 'aria-describedby': 'join-help', pattern: '[0-9 ]*',
  });
  const joinForm = h('form', { class: 'card join-card', 'aria-labelledby': 'join-title' },
    h('h2', { id: 'join-title' }, 'Join a session'),
    h('label', { class: 'field', for: 'join-code' }, h('span', {}, 'Enter the 6-digit code on screen'), codeInput),
    h('p', { class: 'hint', id: 'join-help' }, 'No sign-up. Or scan the QR code on the presenter’s screen with your phone camera.'),
    h('button', { class: 'btn btn-primary', type: 'submit' }, 'Join'),
  );
  joinForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const code = parseCode(codeInput.value);
    if (!code) {
      toast('Codes are 6 digits, like 482 913.', 'warn');
      codeInput.focus();
      return;
    }
    location.hash = `join-${code}`;
  });

  const create = () => {
    const ev = createEvent('Untitled session', [newQuestion('poll')]);
    location.hash = `studio-${ev.id}`;
  };
  const starter = () => {
    const ev = genAiStarter();
    location.hash = `studio-${ev.id}`;
  };

  const hero = h('section', { class: 'hero' },
    h('div', { class: 'card hero-main' },
      h('span', { class: 'eyebrow' }, 'For presenters and educators'),
      h('h1', {}, 'Turn every Gen AI class into a live conversation.'),
      h('p', {}, 'Build polls, quizzes, word clouds, rating meters and Q&A in minutes. Publish once, show the QR code, and watch results animate in 3D as your audience answers from their phones.'),
      h('div', { class: 'kinds' }, ...kindMeta.map((k) => h('span', { class: 'kind-chip' }, svgIcon(k.icon, 16), k.label))),
      h('div', { class: 'hero-actions' },
        h('button', { class: 'btn btn-primary', type: 'button', onclick: create }, svgIcon('plus'), 'Create a session'),
        h('button', { class: 'btn', type: 'button', onclick: starter }, svgIcon('spark'), 'Start from the Gen AI template'),
      ),
    ),
    joinForm,
  );

  const sessions = listEvents();
  const list = h('div', { class: 'sessions' });
  if (!sessions.length) {
    list.append(h('div', { class: 'card empty', style: 'grid-column: 1 / -1' },
      h('p', {}, 'Your sessions appear here. Start with the Gen AI template to see every question type in action.'),
      h('button', { class: 'btn btn-primary', type: 'button', onclick: starter }, svgIcon('spark'), 'Load the Gen AI template'),
    ));
  }
  for (const ev of sessions) {
    const confirmBox = h('div', { class: 'session-actions', hidden: true },
      h('span', { class: 'hint' }, 'Delete this session and its results?'),
      h('button', { class: 'btn btn-sm btn-danger', type: 'button', onclick: () => { deleteEvent(ev.id); toast('Session deleted'); renderHome(root); } }, 'Delete'),
      h('button', { class: 'btn btn-sm btn-ghost', type: 'button', onclick: () => { confirmBox.hidden = true; actions.hidden = false; } }, 'Keep'),
    );
    const actions = h('div', { class: 'session-actions' },
      h('a', { class: 'btn btn-sm', href: `#studio-${ev.id}` }, svgIcon('edit', 16), 'Edit'),
      h('a', { class: 'btn btn-sm btn-primary', href: `#present-${ev.id}` }, svgIcon('play', 16), 'Present'),
      h('button', { class: 'btn btn-sm btn-ghost btn-icon', type: 'button', 'aria-label': `Delete ${ev.title}`, onclick: () => { actions.hidden = true; confirmBox.hidden = false; } }, svgIcon('trash', 16)),
    );
    list.append(h('article', { class: 'card session' },
      h('div', { class: 'session-meta' },
        h('span', { class: `pill ${ev.status === 'live' ? 'pill-live' : ev.status === 'draft' ? 'pill-draft' : ''}` }, ev.status === 'live' ? 'LIVE' : ev.status === 'draft' ? 'DRAFT' : 'ENDED'),
        h('span', { class: 'mono' }, `Code ${formatCode(ev.code)}`),
        h('span', {}, `${ev.questions.length} question${ev.questions.length === 1 ? '' : 's'}`),
      ),
      h('h3', {}, ev.title),
      actions,
      confirmBox,
    ));
  }

  root.replaceChildren(
    h('div', { class: 'wrap' },
      h('header', { class: 'topbar' }, brandLockup(), h('a', { class: 'btn btn-sm btn-ghost', href: '#join' }, 'I have a code')),
      h('main', { id: 'main' },
        hero,
        h('div', { class: 'section-head' }, h('h2', {}, 'Your sessions'), sessions.length ? h('button', { class: 'btn btn-sm', type: 'button', onclick: create }, svgIcon('plus', 16), 'New session') : null),
        list,
      ),
    ),
    footer(),
  );
  document.title = 'Rydetech Pulse';
}
