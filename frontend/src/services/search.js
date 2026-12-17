export function normalizeSearchWords(value) {
  return String(value ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function withinEditDistanceOne(a, b) {
  if (Math.abs(a.length - b.length) > 1 || Math.min(a.length, b.length) < 4) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else { i++; j++; }
  }
  return edits + (i < a.length || j < b.length ? 1 : 0) <= 1;
}

export function createSearchMatcher(query) {
  const terms = normalizeSearchWords(query);
  if (!terms.length) return () => true;

  const queryCompact = terms.join("");

  return candidateWords => {
    const words = Array.isArray(candidateWords) ? candidateWords : normalizeSearchWords(candidateWords);
    const candidateCompact = words.join("");
    if (queryCompact.length >= 3 && candidateCompact.includes(queryCompact)) {
      return true;
    }

    return terms.every(term =>
      words.some(word =>
        word === term
        || (term.length >= 3 && word.startsWith(term))
        || (word.length >= 3 && term.startsWith(word))
        || withinEditDistanceOne(term, word)
      )
    );
  };
}
