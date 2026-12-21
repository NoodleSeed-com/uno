/**
 * Normalize search terms only; evidence always retains its original bytes.
 * Arabic vowel marks (including superscript alef) and tatweel are optional orthography,
 * so ignore them for lexical matching. Preserve letters/hamza and Latin accents.
 * This is not translation, stemming or semantic cross-language retrieval.
 */
export function tokenize(text: string): string[] {
  return (
    text
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[\u0640\u064b-\u0652\u0670]/gu, '')
      .match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu) ?? []
  );
}
