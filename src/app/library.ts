import { EventSchema, emptyLive, type EventDoc, type LiveState, type Question } from '../core/model';
import { joinCode, randomId } from '../core/ids';

/**
 * Presenter-side persistence. In the demo build this is the browser's
 * localStorage; production swaps in the `events` table (owner-only RLS).
 * Every read is schema-validated: storage is treated as untrusted input
 * (another script on the origin, an old app version, or manual tampering).
 */

const KEY_INDEX = 'rgp:index:v1';
const keyEvent = (id: string) => `rgp:event:v1:${id}`;
const keyLive = (id: string) => `rgp:live:v1:${id}`;

function read(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
function write(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false; // private mode / quota: the app keeps working in memory
  }
}
function remove(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

const memory = new Map<string, EventDoc>();

export function listEvents(): EventDoc[] {
  const ids = read(KEY_INDEX);
  const list = Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string') : [...memory.keys()];
  return list
    .map((id) => getEvent(id))
    .filter((e): e is EventDoc => !!e)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export function getEvent(id: string): EventDoc | null {
  const parsed = EventSchema.safeParse(read(keyEvent(id)));
  if (parsed.success) return parsed.data;
  return memory.get(id) ?? null;
}

export function saveEvent(ev: EventDoc): void {
  ev.updatedAt = Date.now();
  memory.set(ev.id, ev);
  write(keyEvent(ev.id), ev);
  const ids = read(KEY_INDEX);
  const set = new Set(Array.isArray(ids) ? ids : []);
  set.add(ev.id);
  write(KEY_INDEX, [...set]);
}

export function deleteEvent(id: string): void {
  memory.delete(id);
  remove(keyEvent(id));
  remove(keyLive(id));
  const ids = read(KEY_INDEX);
  if (Array.isArray(ids)) write(KEY_INDEX, ids.filter((x) => x !== id));
}

export function loadLive(id: string): LiveState {
  const raw = read(keyLive(id)) as LiveState | null;
  // Shallow shape check; values are re-validated as they are rendered/aggregated.
  if (raw && typeof raw === 'object' && raw.participants && raw.responses && Array.isArray(raw.qa)) return raw;
  return emptyLive();
}

export function saveLive(id: string, live: LiveState): void {
  write(keyLive(id), live);
}

export function findByCode(code: string): EventDoc | null {
  return listEvents().find((e) => e.code === code) ?? null;
}

export function newQuestion(kind: Question['kind']): Question {
  const opt = (label: string) => ({ id: randomId(8), label });
  const base = {
    id: randomId(10),
    kind,
    title: '',
    options: [] as Question['options'],
    correctOptionId: null,
    scaleMax: 5 as const,
    scaleLabels: ['Not at all', 'Completely'] as [string, string],
    timeLimitSec: 20,
  };
  if (kind === 'poll' || kind === 'quiz') base.options = [opt(''), opt(''), opt('')];
  return base;
}

export function createEvent(title = 'Untitled session', questions: Question[] = []): EventDoc {
  const now = Date.now();
  const ev: EventDoc = {
    v: 1,
    id: randomId(12),
    code: uniqueCode(),
    title,
    status: 'draft',
    questions,
    activeIndex: 0,
    phase: 'open',
    showResults: true,
    reveal: false,
    openedAt: now,
    createdAt: now,
    updatedAt: now,
  };
  saveEvent(ev);
  return ev;
}

function uniqueCode(): string {
  const used = new Set(listEvents().map((e) => e.code));
  for (let i = 0; i < 20; i++) {
    const c = joinCode();
    if (!used.has(c)) return c;
  }
  return joinCode();
}

/** Starter deck for Gen AI classes; clearly labelled as an example the presenter edits. */
export function genAiStarter(): EventDoc {
  const q = (kind: Question['kind'], title: string, options: string[] = [], correct = -1, extra: Partial<Question> = {}): Question => {
    const base = newQuestion(kind);
    base.title = title;
    if (options.length) base.options = options.map((label) => ({ id: randomId(8), label }));
    if (correct >= 0) base.correctOptionId = base.options[correct]!.id;
    return { ...base, ...extra };
  };
  return createEvent('Gen AI Bootcamp: Live check-in', [
    q('wordcloud', 'In one word, what does generative AI mean to you?'),
    q('poll', 'Which Gen AI tool do you use most for study?', ['Chat assistants', 'Code copilots', 'Image generators', 'Voice and audio tools', 'I do not use any yet']),
    q('quiz', 'Which neural network architecture powers most modern large language models?', ['Recurrent neural network', 'Transformer', 'Convolutional network', 'Decision tree'], 1, { timeLimitSec: 20 }),
    q('quiz', 'What does "RAG" stand for in Gen AI applications?', ['Random Answer Generation', 'Retrieval-Augmented Generation', 'Recursive Attention Graph', 'Reinforced Agent Gateway'], 1, { timeLimitSec: 20 }),
    q('rating', 'How confident are you writing a prompt that gets a reliable answer?', [], -1, { scaleMax: 5, scaleLabels: ['Just starting', 'Very confident'] }),
    q('qa', 'Ask anything about Gen AI, careers or today’s lab'),
  ]);
}
