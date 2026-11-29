import { activeQuestion, applyAction, toPublicQuestion, type EventDoc, type LiveState, type PublicSnapshot } from '../core/model';
import { leaderboard, qaSorted, responseCount, resultsFor } from '../core/aggregate';
import { RateLimiter } from '../core/ratelimit';
import { randomId } from '../core/ids';
import { getTransport } from '../transport';
import type { HostLink } from '../transport/types';
import { loadLive, saveEvent, saveLive } from './library';

type Listener = () => void;

/**
 * The presenter's controller and the session's single source of truth.
 * Applies validated participant actions, enforces rate limits, persists,
 * and fans out a privacy-filtered public snapshot.
 */
export class Host {
  readonly live: LiveState;
  private link: HostLink | null = null;
  private listeners = new Set<Listener>();
  private publishTimer: number | null = null;
  private saveTimer: number | null = null;
  // 10 actions burst, 3/sec sustained per participant: plenty for humans, stops scripts.
  private limiter = new RateLimiter(10, 3);
  private globalLimiter = new RateLimiter(400, 200); // whole-room ceiling protects the presenter's tab

  constructor(public ev: EventDoc) {
    this.live = loadLive(ev.id);
  }

  async connect(): Promise<void> {
    const t = await getTransport();
    this.link = await t.host(this.ev.code, {
      onAction: (raw) => {
        const pid = (raw as { pid?: unknown })?.pid;
        if (!this.globalLimiter.allow('room')) return { ok: false, reason: 'busy' };
        if (typeof pid !== 'string' || !this.limiter.allow(pid)) return { ok: false, reason: 'rate_limited' };
        const r = applyAction(this.ev, this.live, raw, Date.now(), () => randomId(10));
        if (r.ok) this.changed(false);
        return r;
      },
    });
    this.publishNow();
  }

  disconnect() {
    this.link?.close();
    this.link = null;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Call after any change. Snapshot fan-out is throttled to keep big rooms smooth. */
  changed(eventDocChanged = true) {
    if (eventDocChanged) saveEvent(this.ev);
    this.listeners.forEach((l) => l());
    this.publishTimer ??= window.setTimeout(() => {
      this.publishTimer = null;
      this.publishNow();
    }, 120);
    this.saveTimer ??= window.setTimeout(() => {
      this.saveTimer = null;
      saveLive(this.ev.id, this.live);
    }, 600);
  }

  publishNow() {
    this.link?.publish(this.snapshot());
  }

  snapshot(): PublicSnapshot {
    const q = activeQuestion(this.ev);
    const showRes = this.ev.showResults || this.ev.reveal;
    const results = q && showRes ? resultsFor(q, this.live, this.ev.reveal) : null;
    const board = q?.kind === 'quiz' && this.ev.reveal ? leaderboard(this.ev, this.live, 5).map(({ nick, points }) => ({ nick, points })) : null;
    return {
      code: this.ev.code,
      title: this.ev.title,
      status: this.ev.status,
      index: this.ev.activeIndex,
      total: this.ev.questions.length,
      phase: this.ev.phase,
      showResults: showRes,
      reveal: this.ev.reveal,
      openedAt: this.ev.openedAt,
      question: q ? toPublicQuestion(q, this.ev.reveal) : null,
      results: board ? { ...(results as object), leaderboard: board } : results,
      qa:
        q?.kind === 'qa'
          ? qaSorted(this.live, q.id).slice(0, 100).map((i) => ({ id: i.id, nick: i.nick, text: i.text, votes: i.voters.length, answered: i.answered }))
          : [],
      participantCount: Object.keys(this.live.participants).length,
      at: Date.now(),
    };
  }

  /* ---------------- presenter controls ---------------- */

  goTo(index: number) {
    const max = this.ev.questions.length - 1;
    const i = Math.max(0, Math.min(max, index));
    if (i === this.ev.activeIndex) return;
    this.ev.activeIndex = i;
    this.ev.phase = 'open';
    const q = activeQuestion(this.ev);
    this.ev.showResults = q?.kind !== 'quiz'; // quizzes hide results until reveal
    this.ev.reveal = false;
    this.ev.openedAt = Date.now();
    this.changed();
  }

  setPhase(phase: EventDoc['phase']) {
    this.ev.phase = phase;
    if (phase === 'open') this.ev.openedAt = Date.now();
    this.changed();
  }

  toggleResults() {
    this.ev.showResults = !this.ev.showResults;
    this.changed();
  }

  reveal() {
    this.ev.reveal = true;
    this.ev.phase = 'locked';
    this.ev.showResults = true;
    this.changed();
  }

  setStatus(status: EventDoc['status']) {
    this.ev.status = status;
    if (status === 'live') this.ev.openedAt = Date.now();
    this.changed();
  }

  moderate(itemId: string, patch: { hidden?: boolean; answered?: boolean }) {
    const item = this.live.qa.find((i) => i.id === itemId);
    if (!item) return;
    Object.assign(item, patch);
    this.changed(false);
  }

  resetActive() {
    const q = activeQuestion(this.ev);
    if (!q) return;
    delete this.live.responses[q.id];
    if (q.kind === 'qa') this.live.qa = this.live.qa.filter((i) => i.qid !== q.id);
    this.ev.reveal = false;
    this.ev.phase = 'open';
    this.ev.openedAt = Date.now();
    this.changed();
  }

  responses(): number {
    return responseCount(activeQuestion(this.ev), this.live);
  }

  /**
   * Demo helper: adds simulated participants through the SAME validated path
   * as real ones (so it also exercises validation). Marked as simulated so
   * they can be cleared before a real session.
   */
  simulate(n = 12) {
    const q = activeQuestion(this.ev);
    if (!q || this.ev.status !== 'live') return;
    const names = ['Ada', 'Kofi', 'Mei', 'Ravi', 'Lena', 'Tomas', 'Aisha', 'Jun', 'Nora', 'Femi', 'Priya', 'Leo', 'Zara', 'Ikenna', 'Sofia', 'Arjun'];
    const words = ['creativity', 'automation', 'future', 'transformers', 'prompting', 'agents', 'productivity', 'hallucination', 'copilot', 'learning', 'embeddings', 'ethics', 'magic', 'tokens', 'rag'];
    const asks = [
      'How do I stop a model from hallucinating facts?',
      'Which skills matter most for a Gen AI engineer job?',
      'When should I fine-tune instead of using RAG?',
      'How are embeddings different from tokens?',
      'Is prompt engineering still a real job in two years?',
      'How do you evaluate an LLM app before shipping it?',
    ];
    const pick = <T>(arr: readonly T[]) => arr[Math.floor(Math.random() * arr.length)]!;
    const now = Date.now();
    for (let i = 0; i < n; i++) {
      const pid = `sim_${randomId(10)}`;
      applyAction(this.ev, this.live, { type: 'join', pid, nick: `${pick(names)} (demo)` }, now, () => randomId(10));
      this.live.participants[pid]!.simulated = true;
      const t = now + Math.floor(Math.random() * 6000);
      const rid = () => randomId(10);
      if (q.kind === 'poll' || q.kind === 'quiz') {
        // Skew towards the correct answer for quizzes so the demo looks realistic.
        const correctIdx = q.options.findIndex((o) => o.id === q.correctOptionId);
        const idx = q.kind === 'quiz' && correctIdx >= 0 && Math.random() < 0.6 ? correctIdx : Math.floor(Math.random() * q.options.length);
        applyAction(this.ev, this.live, { type: 'answer', pid, qid: q.id, value: q.options[idx]!.id }, Math.min(t, this.ev.openedAt + q.timeLimitSec * 1000), rid);
      } else if (q.kind === 'rating') {
        const v = Math.max(1, Math.min(q.scaleMax, Math.round(q.scaleMax * (0.45 + Math.random() * 0.5))));
        applyAction(this.ev, this.live, { type: 'answer', pid, qid: q.id, value: v }, t, rid);
      } else if (q.kind === 'wordcloud') {
        applyAction(this.ev, this.live, { type: 'answer', pid, qid: q.id, value: pick(words.slice(0, 6 + (i % words.length))) }, t, rid);
      } else if (q.kind === 'qa') {
        if (Math.random() < 0.35) applyAction(this.ev, this.live, { type: 'ask', pid, qid: q.id, text: pick(asks) }, t, rid);
        const items = this.live.qa.filter((x) => x.qid === q.id);
        if (items.length) applyAction(this.ev, this.live, { type: 'upvote', pid, qid: q.id, itemId: pick(items).id }, t, rid);
      }
    }
    this.changed(false);
  }

  clearSimulated() {
    const sim = new Set(Object.entries(this.live.participants).filter(([, p]) => p.simulated).map(([id]) => id));
    sim.forEach((id) => delete this.live.participants[id]);
    for (const byQ of Object.values(this.live.responses)) for (const id of sim) delete byQ[id];
    this.live.qa = this.live.qa.filter((i) => !sim.has(i.pid));
    this.live.qa.forEach((i) => (i.voters = i.voters.filter((v) => !sim.has(v))));
    this.changed(false);
  }
}
