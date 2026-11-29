import { beforeEach, describe, expect, it } from 'vitest';
import { applyAction, emptyLive, toPublicQuestion, validateForPublish, type EventDoc, type LiveState, type Question } from '../../src/core/model';
import { leaderboard, ratingStats, resultsFor, tallyOptions, wordFrequencies } from '../../src/core/aggregate';
import { formatCode, joinCode, parseCode } from '../../src/core/ids';

const q = (over: Partial<Question>): Question => ({
  id: 'q_poll1', kind: 'poll', title: 'Pick one', options: [{ id: 'opt_a1', label: 'A' }, { id: 'opt_b1', label: 'B' }],
  correctOptionId: null, scaleMax: 5, scaleLabels: ['lo', 'hi'], timeLimitSec: 20, ...over,
});

let ev: EventDoc;
let live: LiveState;
let n = 0;
const rid = () => `item_${++n}`;
const P1 = 'participant_1';
const P2 = 'participant_2';

beforeEach(() => {
  ev = {
    v: 1, id: 'event_1', code: '123456', title: 'T', status: 'live',
    questions: [
      q({}),
      q({ id: 'q_quiz1', kind: 'quiz', correctOptionId: 'opt_b1', timeLimitSec: 10 }),
      q({ id: 'q_rate1', kind: 'rating', options: [] }),
      q({ id: 'q_word1', kind: 'wordcloud', options: [] }),
      q({ id: 'q_qa001', kind: 'qa', options: [] }),
    ],
    activeIndex: 0, phase: 'open', showResults: true, reveal: false, openedAt: 1000, createdAt: 0, updatedAt: 0,
  };
  live = emptyLive();
  applyAction(ev, live, { type: 'join', pid: P1, nick: 'Ada' }, 1000, rid);
  applyAction(ev, live, { type: 'join', pid: P2, nick: '' }, 1000, rid);
});

describe('applyAction validation', () => {
  it('rejects malformed payloads', () => {
    expect(applyAction(ev, live, { type: 'answer', pid: 'x', qid: 'q_poll1', value: 'opt_a1' }, 1, rid)).toEqual({ ok: false, reason: 'invalid' });
    expect(applyAction(ev, live, { type: 'nope' }, 1, rid).ok).toBe(false);
    expect(applyAction(ev, live, null, 1, rid).ok).toBe(false);
    expect(applyAction(ev, live, { type: 'answer', pid: P1, qid: '__proto__', value: 1 }, 1, rid).ok).toBe(false);
  });
  it('requires joining first and a live session', () => {
    expect(applyAction(ev, live, { type: 'answer', pid: 'stranger_99', qid: 'q_poll1', value: 'opt_a1' }, 1, rid)).toEqual({ ok: false, reason: 'not_joined' });
    ev.status = 'draft';
    expect(applyAction(ev, live, { type: 'answer', pid: P1, qid: 'q_poll1', value: 'opt_a1' }, 1, rid)).toEqual({ ok: false, reason: 'not_live' });
  });
  it('only accepts answers for the active, open question', () => {
    expect(applyAction(ev, live, { type: 'answer', pid: P1, qid: 'q_quiz1', value: 'opt_a1' }, 1, rid)).toEqual({ ok: false, reason: 'not_active' });
    ev.phase = 'locked';
    expect(applyAction(ev, live, { type: 'answer', pid: P1, qid: 'q_poll1', value: 'opt_a1' }, 1, rid)).toEqual({ ok: false, reason: 'locked' });
  });
  it('poll: one vote per person, changeable, unknown option rejected', () => {
    applyAction(ev, live, { type: 'answer', pid: P1, qid: 'q_poll1', value: 'opt_a1' }, 2000, rid);
    applyAction(ev, live, { type: 'answer', pid: P1, qid: 'q_poll1', value: 'opt_b1' }, 2100, rid);
    expect(applyAction(ev, live, { type: 'answer', pid: P2, qid: 'q_poll1', value: 'opt_zz' }, 2100, rid)).toEqual({ ok: false, reason: 'bad_option' });
    const r = tallyOptions(ev.questions[0]!, live, false);
    expect(r).toMatchObject({ total: 1, bars: [{ count: 0 }, { count: 1, pct: 100 }] });
  });
  it('quiz: answers are final and time-limited', () => {
    ev.activeIndex = 1;
    expect(applyAction(ev, live, { type: 'answer', pid: P1, qid: 'q_quiz1', value: 'opt_b1' }, 2000, rid).ok).toBe(true);
    expect(applyAction(ev, live, { type: 'answer', pid: P1, qid: 'q_quiz1', value: 'opt_a1' }, 2100, rid)).toEqual({ ok: false, reason: 'already_answered' });
    expect(applyAction(ev, live, { type: 'answer', pid: P2, qid: 'q_quiz1', value: 'opt_b1' }, 1000 + 12_000, rid)).toEqual({ ok: false, reason: 'time_up' });
  });
  it('rating: integer within scale only', () => {
    ev.activeIndex = 2;
    expect(applyAction(ev, live, { type: 'answer', pid: P1, qid: 'q_rate1', value: 6 }, 2000, rid).ok).toBe(false);
    expect(applyAction(ev, live, { type: 'answer', pid: P1, qid: 'q_rate1', value: 2.5 }, 2000, rid).ok).toBe(false);
    applyAction(ev, live, { type: 'answer', pid: P1, qid: 'q_rate1', value: 4 }, 2000, rid);
    applyAction(ev, live, { type: 'answer', pid: P2, qid: 'q_rate1', value: 5 }, 2000, rid);
    expect(ratingStats(ev.questions[2]!, live)).toEqual({ kind: 'rating', avg: 4.5, count: 2, max: 5, dist: [0, 0, 0, 1, 1] });
  });
  it('word cloud: normalised, max 3 per person, no duplicates', () => {
    ev.activeIndex = 3;
    const send = (v: string) => applyAction(ev, live, { type: 'answer', pid: P1, qid: 'q_word1', value: v }, 2000, rid);
    expect(send('  Agents ').ok).toBe(true);
    expect(send('agents')).toEqual({ ok: false, reason: 'duplicate' });
    expect(send('RAG').ok).toBe(true);
    expect(send('tokens').ok).toBe(true);
    expect(send('more')).toEqual({ ok: false, reason: 'limit' });
    applyAction(ev, live, { type: 'answer', pid: P2, qid: 'q_word1', value: 'Agents' }, 2000, rid);
    expect(wordFrequencies(ev.questions[3]!, live).words[0]).toEqual({ word: 'agents', count: 2 });
  });
  it('Q&A: asks are cleaned, capped, de-duplicated; upvotes toggle per person', () => {
    ev.activeIndex = 4;
    const ask = (pid: string, text: string) => applyAction(ev, live, { type: 'ask', pid, qid: 'q_qa001', text }, 2000, rid);
    expect(ask(P1, 'hi').ok).toBe(false);
    expect(ask(P1, 'How do embeddings work?').ok).toBe(true);
    expect(ask(P2, 'how do embeddings work?')).toEqual({ ok: false, reason: 'duplicate' });
    for (let i = 0; i < 4; i++) ask(P1, `Question number ${i}`);
    expect(ask(P1, 'One too many')).toEqual({ ok: false, reason: 'limit' });
    const id = live.qa[0]!.id;
    applyAction(ev, live, { type: 'upvote', pid: P2, qid: 'q_qa001', itemId: id }, 2000, rid);
    applyAction(ev, live, { type: 'upvote', pid: P2, qid: 'q_qa001', itemId: id }, 2000, rid);
    applyAction(ev, live, { type: 'upvote', pid: P1, qid: 'q_qa001', itemId: id }, 2000, rid);
    expect(live.qa[0]!.voters).toEqual([P1]);
  });
  it('caps nickname length and masks profanity', () => {
    applyAction(ev, live, { type: 'join', pid: P1, nick: 'shit' + 'x'.repeat(100) }, 1, rid);
    expect(live.participants[P1]!.nick.startsWith('s***')).toBe(true);
    expect(live.participants[P1]!.nick.length).toBeLessThanOrEqual(24);
  });
});

describe('privacy of quiz answers', () => {
  it('never exposes the correct option before reveal', () => {
    const quiz = ev.questions[1]!;
    expect(toPublicQuestion(quiz, false).correctOptionId).toBeNull();
    expect(toPublicQuestion(quiz, true).correctOptionId).toBe('opt_b1');
    expect(resultsFor(quiz, live, false)).not.toHaveProperty('bars.0.correct');
  });
});

describe('leaderboard', () => {
  it('scores correct answers with a speed bonus', () => {
    ev.activeIndex = 1;
    applyAction(ev, live, { type: 'answer', pid: P1, qid: 'q_quiz1', value: 'opt_b1' }, 2000, rid);
    applyAction(ev, live, { type: 'answer', pid: P2, qid: 'q_quiz1', value: 'opt_b1' }, 7000, rid);
    const rows = leaderboard(ev, live);
    expect(rows.map((r) => r.points)).toEqual([1000, 750]);
    expect(rows[1]!.nick).toBe('Anonymous');
  });
});

describe('publish validation', () => {
  it('lists human-readable problems', () => {
    ev.questions[1]!.correctOptionId = null;
    ev.questions[0]!.options = [{ id: 'opt_a1', label: ' ' }, { id: 'opt_b1', label: 'B' }];
    expect(validateForPublish(ev)).toEqual(['Question 1 needs at least 2 answer options.', 'Question 2 is a quiz: mark the correct answer.']);
  });
});

describe('join codes', () => {
  it('are 6 digits and parse from human input', () => {
    for (let i = 0; i < 200; i++) expect(joinCode()).toMatch(/^\d{6}$/);
    expect(parseCode('#482-913')).toBe('482913');
    expect(parseCode('12345')).toBeNull();
    expect(formatCode('482913')).toBe('482 913');
  });
});
