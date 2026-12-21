/** Suggests the name that was probably meant. */
export class Hint {
  static for(name: string, candidates: string[], otherwise = ''): string {
    if (candidates.some((candidate) => candidate.startsWith(`${name}-`) || candidate.endsWith(`-${name}`))) {
      return '; a key with a dash cannot be read by a formula: name it with an underscore';
    }
    const close = candidates.find((candidate) => candidate !== name && Hint.distance(name, candidate) <= Math.max(1, Math.floor(name.length / 3)));
    return close ? `; did you mean "${close}"?` : otherwise;
  }

  /** The number of letters to change, add or drop to turn one word into the other. */
  private static distance(a: string, b: string): number {
    let row = Array.from({ length: b.length + 1 }, (_, index) => index);
    for (let i = 1; i <= a.length; i++) {
      const next = [i];
      for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      row = next;
    }
    return row[b.length]!;
  }
}
