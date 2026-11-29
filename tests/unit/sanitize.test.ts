import { describe, expect, it } from 'vitest';
import { cleanText, cleanWord, containsProfanity, maskProfanity } from '../../src/core/sanitize';

describe('cleanText', () => {
  it('strips control, zero-width and bidi override characters', () => {
    expect(cleanText('he\u202Ell\u200Bo\u0007', 50)).toBe('hello');
  });
  it('collapses whitespace and trims', () => {
    expect(cleanText('  a \n\t b  ', 50)).toBe('a b');
  });
  it('keeps limited newlines in multiline mode', () => {
    expect(cleanText('a\n\n\n\nb', 50, { multiline: true })).toBe('a\n\nb');
  });
  it('caps length by code points without splitting emoji', () => {
    expect(cleanText('🤖🤖🤖', 2)).toBe('🤖🤖');
  });
  it('rejects non-strings', () => {
    expect(cleanText({ toString: () => 'x' }, 10)).toBe('');
    expect(cleanText(42, 10)).toBe('');
  });
  it('leaves HTML as inert text (rendering uses textContent)', () => {
    expect(cleanText('<img src=x onerror=alert(1)>', 100)).toBe('<img src=x onerror=alert(1)>');
  });
});

describe('cleanWord', () => {
  it('lowercases, removes URLs and symbols, caps to 3 words', () => {
    expect(cleanWord('Hello <b>World</b> https://evil.example foo bar')).toBe('hello bworldb foo');
  });
  it('keeps tech words like c++ and gpt-5', () => {
    expect(cleanWord('C++')).toBe('c++');
    expect(cleanWord('GPT-5')).toBe('gpt-5');
  });
});

describe('profanity', () => {
  it('masks blocked words', () => {
    expect(maskProfanity('what the shit')).toBe('what the s***');
    expect(containsProfanity('fine words')).toBe(false);
    expect(containsProfanity('SHIT')).toBe(true);
  });
});
