/**
 * Text hygiene for everything an audience member or presenter types.
 *
 * Security notes:
 * - We never render user text as HTML anywhere in the app (textContent only,
 *   or canvas fillText for 3D labels). Sanitising here is defence in depth:
 *   it removes characters that enable visual spoofing (bidi overrides,
 *   zero-width joiners) and control characters that break layouts or logs.
 * - Lengths are capped BEFORE storage so a single participant cannot inflate
 *   payloads or the realtime fan-out.
 */

// C0/C1 control chars except tab/newline, bidi overrides/isolates, zero-width chars, BOM.
const UNSAFE_CHARS =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;

export const LIMITS = {
  eventTitle: 80,
  questionTitle: 200,
  optionLabel: 80,
  word: 24,
  qaText: 280,
  nickname: 24,
  maxOptions: 8,
  minOptions: 2,
  maxQuestions: 50,
} as const;

/** Normalise, strip unsafe characters, collapse whitespace and cap length. */
export function cleanText(input: unknown, max: number, opts: { multiline?: boolean } = {}): string {
  if (typeof input !== 'string') return '';
  let s = input.normalize('NFKC').replace(UNSAFE_CHARS, '');
  s = opts.multiline
    ? s.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n')
    : s.replace(/\s+/g, ' ');
  s = s.trim();
  // Slice by code points, not UTF-16 units, so emoji are never split in half.
  const cps = Array.from(s);
  return cps.length > max ? cps.slice(0, max).join('').trim() : s;
}

/**
 * Word-cloud entries are normalised harder: lower case, letters/digits/
 * hyphen/space only, max 3 words. Keeps the cloud readable and stops
 * people from submitting paragraphs or URLs.
 */
export function cleanWord(input: unknown): string {
  const s = cleanText(input, 64)
    .toLocaleLowerCase()
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[^\p{L}\p{N}\s+#.-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(s.split(' ').slice(0, 3).join(' ')).slice(0, LIMITS.word).join('').trim();
}

// A deliberately small, mild list. Presenters can still hide anything via moderation.
const BLOCKED = ['fuck', 'shit', 'bitch', 'cunt', 'nigger', 'faggot', 'retard', 'whore', 'slut', 'dick'];
const BLOCKED_RE = new RegExp(`(${BLOCKED.join('|')})`, 'gi');

/** Masks blocked words with asterisks, keeping the first letter. */
export function maskProfanity(s: string): string {
  return s.replace(BLOCKED_RE, (m) => m[0] + '*'.repeat(m.length - 1));
}

export function containsProfanity(s: string): boolean {
  BLOCKED_RE.lastIndex = 0;
  const hit = BLOCKED_RE.test(s);
  BLOCKED_RE.lastIndex = 0;
  return hit;
}
