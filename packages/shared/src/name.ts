/**
 * The start of each part of a name, for its owner to recognize: `สม*** ใจ***`. Counted in whole
 * characters, so a Thai vowel or tone mark stays with its consonant. A short part shows less.
 */
export function maskName(name: string): string {
  const characters = new Intl.Segmenter('th', { granularity: 'grapheme' });
  return name
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => {
      const all = Array.from(characters.segment(part), ({ segment }) => segment);
      return `${all.slice(0, Math.min(2, Math.floor(all.length / 2))).join('')}***`;
    })
    .join(' ');
}
