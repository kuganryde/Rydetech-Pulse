import type { EventDoc, LiveState, Question, ResponseEntry } from './model';

export interface Bar { id: string; label: string; count: number; pct: number; correct?: boolean }
export interface RatingStats { kind: 'rating'; avg: number; count: number; max: number; dist: number[] }
export interface WordStat { word: string; count: number }
export interface LeaderRow { pid: string; nick: string; points: number; correct: number }

export type Results =
  | { kind: 'bars'; bars: Bar[]; total: number }
  | RatingStats
  | { kind: 'words'; words: WordStat[]; total: number }
  | { kind: 'qa' }
  | { kind: 'none' };

const entries = (live: LiveState, qid: string): ResponseEntry[] => Object.values(live.responses[qid] ?? {});

export function tallyOptions(q: Question, live: LiveState, reveal: boolean): Results {
  const counts = new Map(q.options.map((o) => [o.id, 0]));
  for (const e of entries(live, q.id)) {
    if (typeof e.value === 'string' && counts.has(e.value)) counts.set(e.value, (counts.get(e.value) ?? 0) + 1);
  }
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  return {
    kind: 'bars',
    total,
    bars: q.options.map((o) => {
      const count = counts.get(o.id) ?? 0;
      return {
        id: o.id,
        label: o.label,
        count,
        pct: total ? Math.round((count / total) * 100) : 0,
        ...(q.kind === 'quiz' && reveal ? { correct: o.id === q.correctOptionId } : {}),
      };
    }),
  };
}

export function ratingStats(q: Question, live: LiveState): RatingStats {
  const dist = Array.from({ length: q.scaleMax }, () => 0);
  let sum = 0;
  let count = 0;
  for (const e of entries(live, q.id)) {
    if (typeof e.value === 'number' && e.value >= 1 && e.value <= q.scaleMax) {
      dist[e.value - 1] = (dist[e.value - 1] ?? 0) + 1;
      sum += e.value;
      count++;
    }
  }
  return { kind: 'rating', avg: count ? Math.round((sum / count) * 10) / 10 : 0, count, max: q.scaleMax, dist };
}

export function wordFrequencies(q: Question, live: LiveState, top = 50): { words: WordStat[]; total: number } {
  const counts = new Map<string, number>();
  let total = 0;
  for (const e of entries(live, q.id)) {
    if (!Array.isArray(e.value)) continue;
    for (const w of e.value) {
      counts.set(w, (counts.get(w) ?? 0) + 1);
      total++;
    }
  }
  const words = [...counts.entries()]
    .map(([word, count]) => ({ word, count }))
    .sort((a, b) => b.count - a.count || a.word.localeCompare(b.word))
    .slice(0, top);
  return { words, total };
}

export function resultsFor(q: Question | undefined, live: LiveState, reveal: boolean): Results {
  if (!q) return { kind: 'none' };
  switch (q.kind) {
    case 'poll':
    case 'quiz':
      return tallyOptions(q, live, reveal);
    case 'rating':
      return ratingStats(q, live);
    case 'wordcloud':
      return { kind: 'words', ...wordFrequencies(q, live) };
    case 'qa':
      return { kind: 'qa' };
  }
}

export function responseCount(q: Question | undefined, live: LiveState): number {
  if (!q) return 0;
  if (q.kind === 'qa') return live.qa.filter((i) => i.qid === q.id && !i.hidden).length;
  return Object.keys(live.responses[q.id] ?? {}).length;
}

/**
 * Quiz scoring: 500 points for a correct answer plus up to 500 for speed.
 * `openedAt` per question is not stored historically, so speed is measured
 * relative to the earliest correct answer to that question. Deterministic and
 * simple to explain to students.
 */
export function leaderboard(ev: EventDoc, live: LiveState, limit = 10): LeaderRow[] {
  const score = new Map<string, LeaderRow>();
  for (const q of ev.questions) {
    if (q.kind !== 'quiz' || !q.correctOptionId) continue;
    const answers = Object.entries(live.responses[q.id] ?? {});
    const correct = answers.filter(([, e]) => e.value === q.correctOptionId);
    if (!correct.length) continue;
    const first = Math.min(...correct.map(([, e]) => e.at));
    const window = Math.max(1000, (q.timeLimitSec || 30) * 1000);
    for (const [pid, e] of correct) {
      const speed = Math.max(0, 1 - (e.at - first) / window);
      const row = score.get(pid) ?? { pid, nick: live.participants[pid]?.nick || 'Anonymous', points: 0, correct: 0 };
      row.points += 500 + Math.round(500 * speed);
      row.correct += 1;
      score.set(pid, row);
    }
  }
  return [...score.values()].sort((a, b) => b.points - a.points || a.nick.localeCompare(b.nick)).slice(0, limit);
}

export function qaSorted(live: LiveState, qid: string, includeHidden = false) {
  return live.qa
    .filter((i) => i.qid === qid && (includeHidden || !i.hidden))
    .sort((a, b) => Number(a.answered) - Number(b.answered) || b.voters.length - a.voters.length || a.at - b.at);
}
