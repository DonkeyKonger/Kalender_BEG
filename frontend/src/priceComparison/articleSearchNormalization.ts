const PYTHON_STRIP_CODE_POINTS = new Set([
  ...Array.from({ length: 5 }, (_, index) => 0x0009 + index),
  ...Array.from({ length: 5 }, (_, index) => 0x001c + index),
  0x0085, 0x00a0, 0x1680,
  ...Array.from({ length: 11 }, (_, index) => 0x2000 + index),
  0x2028, 0x2029, 0x202f, 0x205f, 0x3000,
]);

export function normalizeArticleSearchQuery(query: string, casefold: Record<string, string>): string {
  const characters = Array.from(query);
  let start = 0;
  let end = characters.length;
  while (start < end && PYTHON_STRIP_CODE_POINTS.has(characters[start].codePointAt(0)!)) start += 1;
  while (end > start && PYTHON_STRIP_CODE_POINTS.has(characters[end - 1].codePointAt(0)!)) end -= 1;
  return characters.slice(start, end).map((character) => casefold[character] ?? character).join("");
}
