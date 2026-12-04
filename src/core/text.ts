/**
 * "a" or "an" before a word, by its sound: "an Epic", "an Archer", but
 * "a Unique" and "a Legendary". Returns the article and the phrase together.
 */
export function withArticle(phrase: string): string {
  return `${articleFor(phrase)} ${phrase}`;
}

export function articleFor(phrase: string): 'a' | 'an' {
  const word = phrase.trim().toLowerCase();
  if (word.length === 0) return 'a';
  // A "u" that sounds like "you" (Unique, Uncommon is "an") and "eu"/"one" take "a".
  if (/^(uni|use|usu|uti|eu|one)/.test(word)) return 'a';
  return /^[aeiou]/.test(word) ? 'an' : 'a';
}
