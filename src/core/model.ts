import { z } from 'zod';
import { LIMITS, cleanText, cleanWord, maskProfanity } from './sanitize';

/* ------------------------------------------------------------------ */
/* Domain model                                                        */
/* ------------------------------------------------------------------ */

export const QUESTION_KINDS = ['poll', 'quiz', 'wordcloud', 'rating', 'qa'] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];

const id = z.string().regex(/^[A-Za-z0-9_-]{4,40}$/);

export const OptionSchema = z.object({
  id,
  label: z.string().min(1).max(LIMITS.optionLabel),
});
export type Option = z.infer<typeof OptionSchema>;

export const QuestionSchema = z.object({
  id,
  kind: z.enum(QUESTION_KINDS),
  title: z.string().min(1).max(LIMITS.questionTitle),
  options: z.array(OptionSchema).max(LIMITS.maxOptions).default([]),
  /** Quiz only. Never sent to participants before the presenter reveals it. */
  correctOptionId: id.nullable().default(null),
  /** Rating only: 5 or 10 point scale. */
  scaleMax: z.union([z.literal(5), z.literal(10)]).default(5),
  scaleLabels: z.tuple([z.string().max(30), z.string().max(30)]).default(['Not at all', 'Completely']),
  /** Quiz only: seconds to answer; 0 means no timer. */
  timeLimitSec: z.number().int().min(0).max(300).default(20),
});
export type Question = z.infer<typeof QuestionSchema>;

export const EventSchema = z.object({
  v: z.literal(1),
  id,
  code: z.string().regex(/^\d{6}$/),
  title: z.string().min(1).max(LIMITS.eventTitle),
  status: z.enum(['draft', 'live', 'ended']),
  questions: z.array(QuestionSchema).max(LIMITS.maxQuestions),
  activeIndex: z.number().int().min(0),
  /** open: accepting answers; locked: closed but results hidden/visible per showResults. */
  phase: z.enum(['open', 'locked']),
  showResults: z.boolean(),
  reveal: z.boolean(),
  openedAt: z.number().int().nonnegative(),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});
export type EventDoc = z.infer<typeof EventSchema>;

export interface QaItem {
  id: string;
  qid: string;
  pid: string;
  nick: string;
  text: string;
  at: number;
  voters: string[];
  hidden: boolean;
  answered: boolean;
}

export interface Participant {
  nick: string;
  joinedAt: number;
  lastSeen: number;
  simulated?: boolean;
}

export type ResponseValue = string | number | string[];
export interface ResponseEntry {
  value: ResponseValue;
  at: number;
}

/** Everything the audience produced. Held by the authority only. */
export interface LiveState {
  participants: Record<string, Participant>;
  responses: Record<string, Record<string, ResponseEntry>>; // qid -> pid -> entry
  qa: QaItem[];
}

export const emptyLive = (): LiveState => ({ participants: {}, responses: {}, qa: [] });

/* ------------------------------------------------------------------ */
/* Participant actions (untrusted input: validated with zod)           */
/* ------------------------------------------------------------------ */

const pid = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/);

export const ActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('join'), pid, nick: z.string().max(200) }),
  z.object({ type: z.literal('answer'), pid, qid: id, value: z.union([z.string().max(200), z.number().finite()]) }),
  z.object({ type: z.literal('ask'), pid, qid: id, text: z.string().max(2000) }),
  z.object({ type: z.literal('upvote'), pid, qid: id, itemId: id }),
]);
export type ParticipantAction = z.infer<typeof ActionSchema>;

export type ActionResult = { ok: true } | { ok: false; reason: string };

export const MAX_WORDS_PER_PERSON = 3;
export const MAX_QA_PER_PERSON = 5;
export const MAX_PARTICIPANTS = 2000;
const MAX_QA_ITEMS = 500;

export function activeQuestion(ev: EventDoc): Question | undefined {
  return ev.questions[ev.activeIndex];
}

/**
 * Applies one participant action. The authority (presenter tab in demo
 * mode, a Postgres function in production) is the only place this runs,
 * so a tampered client can never write directly to shared state.
 * Mutates `live` in place for efficiency; returns why an action was refused.
 */
export function applyAction(ev: EventDoc, live: LiveState, raw: unknown, now: number, rid: () => string): ActionResult {
  const parsed = ActionSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, reason: 'invalid' };
  const a = parsed.data;
  if (ev.status !== 'live') return { ok: false, reason: 'not_live' };

  if (a.type === 'join') {
    const existing = live.participants[a.pid];
    if (!existing && Object.keys(live.participants).length >= MAX_PARTICIPANTS) return { ok: false, reason: 'full' };
    const nick = maskProfanity(cleanText(a.nick, LIMITS.nickname));
    live.participants[a.pid] = { nick, joinedAt: existing?.joinedAt ?? now, lastSeen: now };
    return { ok: true };
  }

  const p = live.participants[a.pid];
  if (!p) return { ok: false, reason: 'not_joined' };
  p.lastSeen = now;

  const q = ev.questions.find((x) => x.id === a.qid);
  if (!q) return { ok: false, reason: 'no_question' };

  if (a.type === 'upvote') {
    const item = live.qa.find((i) => i.id === a.itemId && i.qid === q.id);
    if (!item || item.hidden) return { ok: false, reason: 'no_item' };
    // Toggle: one vote per participant, enforced here rather than trusted from the client.
    const idx = item.voters.indexOf(a.pid);
    if (idx >= 0) item.voters.splice(idx, 1);
    else item.voters.push(a.pid);
    return { ok: true };
  }

  if (a.type === 'ask') {
    if (q.kind !== 'qa') return { ok: false, reason: 'wrong_kind' };
    const text = maskProfanity(cleanText(a.text, LIMITS.qaText, { multiline: true }));
    if (text.length < 3) return { ok: false, reason: 'too_short' };
    if (live.qa.length >= MAX_QA_ITEMS) return { ok: false, reason: 'full' };
    const mine = live.qa.filter((i) => i.pid === a.pid && i.qid === q.id).length;
    if (mine >= MAX_QA_PER_PERSON) return { ok: false, reason: 'limit' };
    // Reject exact duplicates so spam doesn't drown real questions.
    if (live.qa.some((i) => i.qid === q.id && i.text.toLowerCase() === text.toLowerCase())) return { ok: false, reason: 'duplicate' };
    live.qa.push({ id: rid(), qid: q.id, pid: a.pid, nick: p.nick, text, at: now, voters: [], hidden: false, answered: false });
    return { ok: true };
  }

  // answer
  if (q.id !== activeQuestion(ev)?.id) return { ok: false, reason: 'not_active' };
  if (ev.phase !== 'open') return { ok: false, reason: 'locked' };
  const byQ = (live.responses[q.id] ??= {});

  switch (q.kind) {
    case 'poll':
    case 'quiz': {
      if (typeof a.value !== 'string' || !q.options.some((o) => o.id === a.value)) return { ok: false, reason: 'bad_option' };
      if (q.kind === 'quiz') {
        if (byQ[a.pid]) return { ok: false, reason: 'already_answered' }; // quiz answers are final
        if (q.timeLimitSec > 0 && now - ev.openedAt > q.timeLimitSec * 1000 + 1500) return { ok: false, reason: 'time_up' };
      }
      byQ[a.pid] = { value: a.value, at: now };
      return { ok: true };
    }
    case 'rating': {
      const n = typeof a.value === 'number' ? a.value : Number.NaN;
      if (!Number.isInteger(n) || n < 1 || n > q.scaleMax) return { ok: false, reason: 'bad_value' };
      byQ[a.pid] = { value: n, at: now };
      return { ok: true };
    }
    case 'wordcloud': {
      const w = maskProfanity(cleanWord(a.value));
      if (w.length < 2) return { ok: false, reason: 'too_short' };
      const prev = byQ[a.pid]?.value;
      const list = Array.isArray(prev) ? [...prev] : [];
      if (list.includes(w)) return { ok: false, reason: 'duplicate' };
      if (list.length >= MAX_WORDS_PER_PERSON) return { ok: false, reason: 'limit' };
      list.push(w);
      byQ[a.pid] = { value: list, at: now };
      return { ok: true };
    }
    default:
      return { ok: false, reason: 'wrong_kind' };
  }
}

/* ------------------------------------------------------------------ */
/* Public snapshot: what participants are allowed to see               */
/* ------------------------------------------------------------------ */

export interface PublicQuestion {
  id: string;
  kind: QuestionKind;
  title: string;
  options: Option[];
  scaleMax: 5 | 10;
  scaleLabels: [string, string];
  timeLimitSec: number;
  correctOptionId: string | null; // null unless revealed
}

export interface PublicSnapshot {
  code: string;
  title: string;
  status: EventDoc['status'];
  index: number;
  total: number;
  phase: EventDoc['phase'];
  showResults: boolean;
  reveal: boolean;
  openedAt: number;
  question: PublicQuestion | null;
  /** Aggregates only (never raw per-person data), and only when results are shown. */
  results: unknown;
  qa: { id: string; nick: string; text: string; votes: number; answered: boolean }[];
  participantCount: number;
  at: number;
}

export function toPublicQuestion(q: Question, reveal: boolean): PublicQuestion {
  return {
    id: q.id,
    kind: q.kind,
    title: q.title,
    options: q.options,
    scaleMax: q.scaleMax,
    scaleLabels: q.scaleLabels,
    timeLimitSec: q.kind === 'quiz' ? q.timeLimitSec : 0,
    // Security: the quiz answer must not be discoverable in devtools before reveal.
    correctOptionId: q.kind === 'quiz' && reveal ? q.correctOptionId : null,
  };
}

/* ------------------------------------------------------------------ */
/* Editor helpers                                                      */
/* ------------------------------------------------------------------ */

export function sanitizeQuestion(q: Question): Question {
  const options = q.kind === 'poll' || q.kind === 'quiz'
    ? q.options.map((o) => ({ ...o, label: cleanText(o.label, LIMITS.optionLabel) })).filter((o) => o.label)
    : [];
  return {
    ...q,
    title: cleanText(q.title, LIMITS.questionTitle),
    options,
    correctOptionId: q.kind === 'quiz' && options.some((o) => o.id === q.correctOptionId) ? q.correctOptionId : null,
    scaleLabels: [cleanText(q.scaleLabels[0], 30), cleanText(q.scaleLabels[1], 30)],
  };
}

/** Returns a list of human-readable problems that block publishing. */
export function validateForPublish(ev: EventDoc): string[] {
  const problems: string[] = [];
  if (!cleanText(ev.title, LIMITS.eventTitle)) problems.push('Give your session a title.');
  if (ev.questions.length === 0) problems.push('Add at least one question.');
  ev.questions.forEach((q, i) => {
    const n = `Question ${i + 1}`;
    if (!cleanText(q.title, LIMITS.questionTitle)) problems.push(`${n} needs a question text.`);
    if (q.kind === 'poll' || q.kind === 'quiz') {
      const filled = q.options.filter((o) => cleanText(o.label, LIMITS.optionLabel));
      if (filled.length < LIMITS.minOptions) problems.push(`${n} needs at least ${LIMITS.minOptions} answer options.`);
    }
    if (q.kind === 'quiz' && !q.options.some((o) => o.id === q.correctOptionId && cleanText(o.label, 80)))
      problems.push(`${n} is a quiz: mark the correct answer.`);
  });
  return problems;
}
