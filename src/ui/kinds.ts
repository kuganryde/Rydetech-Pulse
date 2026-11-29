import type { QuestionKind } from '../core/model';
import type { ICONS } from './dom';

export const kindMeta: { kind: QuestionKind; label: string; icon: keyof typeof ICONS; blurb: string }[] = [
  { kind: 'poll', label: 'Poll', icon: 'poll', blurb: 'Multiple choice, live 3D bars' },
  { kind: 'quiz', label: 'Quiz', icon: 'quiz', blurb: 'Timed, scored, with leaderboard' },
  { kind: 'wordcloud', label: 'Word cloud', icon: 'wordcloud', blurb: 'One-word answers float in 3D' },
  { kind: 'rating', label: 'Rating meter', icon: 'rating', blurb: '1–5 or 1–10 animated gauge' },
  { kind: 'qa', label: 'Q&A', icon: 'qa', blurb: 'Audience asks and upvotes' },
];

export const kindLabel = (k: QuestionKind) => kindMeta.find((m) => m.kind === k)?.label ?? k;
export const kindIcon = (k: QuestionKind) => kindMeta.find((m) => m.kind === k)?.icon ?? 'poll';
