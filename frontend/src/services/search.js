const STOPWORDS = new Set([
  "el", "la", "los", "las", "un", "una", "unos", "unas",
  "de", "del", "al", "a", "y", "o", "en", "con", "por", "para",
  "the", "of", "and", "or", "in", "on", "at", "to", "for", "with",
  "a", "an",
]);

const QUALITY_WORDS = new Set([
  "cam", "cast", "ts", "hd", "hdrip", "brrip", "bdrip", "webrip", "web",
  "1080p", "720p", "480p", "2160p", "4k", "uhd", "latino", "castellano",
  "subtitulado", "subtitulada", "sub", "dual", "audio", "open", "matte",
  "remastered", "extended", "bonus", "trailer", "sample",
]);

// Equivalentes frecuentes entre español e inglés. Las claves ya están
// normalizadas sin artículos ("de", "la", "the"...), igual que la consulta.
const PHRASE_ALIASES = [
  ["spider man", "hombre arana", "spiderman"],
  ["hombre arana", "spider man", "spiderman"],
  ["spiderman", "spider man", "hombre arana"],
  ["hombrearana", "hombre arana", "spider man"],
  ["avengers", "vengadores"],
  ["vengadores", "avengers"],
  ["losvengadores", "vengadores", "avengers"],
  ["star wars", "guerra galaxias"],
  ["guerra galaxias", "star wars"],
  ["starwars", "star wars", "guerra galaxias"],
  ["batman", "caballero noche"],
  ["caballero noche", "batman"],
  ["iron man", "hombre hierro"],
  ["hombre hierro", "iron man"],
  ["x men", "patrulla x", "xmen"],
  ["patrulla x", "x men", "xmen"],
  ["xmen", "x men", "patrulla x"],
  ["guardians galaxy", "guardianes galaxia"],
  ["guardianes galaxia", "guardians galaxy"],
  ["fast furious", "rapidos furiosos"],
  ["rapidos furiosos", "fast furious"],
  ["dark knight", "caballero noche"],
  ["capitan america", "captain america"],
  ["captain america", "capitan america"],
  ["black panther", "pantera negra"],
  ["pantera negra", "black panther"],
  ["scarlet witch", "bruja escarlata"],
  ["bruja escarlata", "scarlet witch"],
  ["doctor strange", "doctor extrano"],
  ["doctor extrano", "doctor strange"],
  ["wolverine", "lobezno"],
  ["lobezno", "wolverine"],
  ["punisher", "castigador"],
  ["castigador", "punisher"],
  ["fantastic four", "cuatro fantasticos"],
  ["cuatro fantasticos", "fantastic four"],
  ["jurassic park", "parque jurasico"],
  ["parque jurasico", "jurassic park"],
  ["pirates caribbean", "piratas caribe"],
  ["piratas caribe", "pirates caribbean"],
  ["lord rings", "senor anillos"],
  ["senor anillos", "lord rings"],
  ["back future", "regreso futuro"],
  ["regreso futuro", "back future"],
  ["terminator", "exterminador"],
  ["exterminador", "terminator"],
  ["godfather", "padrino"],
  ["padrino", "godfather"],
  ["mission impossible", "mision imposible"],
  ["mision imposible", "mission impossible"],
];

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

function significantWords(words) {
  const kept = words.filter(word => !STOPWORDS.has(word));
  return kept.length ? kept : words;
}

function withinEditDistanceOne(a, b) {
  if (Math.abs(a.length - b.length) > 1 || Math.min(a.length, b.length) < 4) return false;
  if (a[0] !== b[0]) return false;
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

/**
 * Precalcula una vez por canal lo necesario para buscar sin volver a
 * normalizar 70.000 títulos en cada pulsación.
 */
export function buildSearchIndex(channel) {
  const allWords = normalizeSearchWords([
    channel.name, channel.series, channel.episode_title, channel.group,
  ].join(" "));
  const titleWords = normalizeSearchWords(channel.name);
  const canonWords = significantWords(allWords);
  const titleCanon = significantWords(titleWords);
  return [
    ` ${canonWords.join(" ")} `,
    ` ${titleCanon.join(" ")} `,
    canonWords.join(""),
  ];
}

function containsPhrase(text, phrase) {
  const needle = ` ${phrase}`;
  let from = 0;
  while ((from = text.indexOf(needle, from)) !== -1) {
    const end = from + needle.length;
    if (text[end] === " " || end === text.length) return true;
    from = end;
  }
  return false;
}

function queryVariants(query, expandedTerms) {
  const words = significantWords(normalizeSearchWords(query));
  const canon = words.join(" ");
  const variants = new Set();
  if (canon) variants.add(canon);

  for (const [key, ...equivalents] of PHRASE_ALIASES) {
    if (canon === key) {
      for (const equivalent of equivalents) variants.add(equivalent);
    } else if (canon.includes(key)) {
      for (const equivalent of equivalents) variants.add(canon.replace(key, equivalent));
    }
  }

  const minimumWords = Math.max(1, words.length);
  const numbers = words.filter(word => /^\d+$/.test(word));
  for (const term of expandedTerms.slice(0, 16)) {
    const expanded = significantWords(normalizeSearchWords(term));
    // Evita que un título genérico ("Spider-Man") amplíe una búsqueda
    // concreta ("spider man no way home") y devuelva toda la saga.
    if (expanded.length < minimumWords) continue;
    if (numbers.length && !numbers.every(number => expanded.includes(number))) continue;
    variants.add(expanded.join(" "));
  }

  return {
    terms: words,
    phrases: [...variants]
      .filter(variant => variant.length >= 2)
      .map(variant => ({
        text: variant,
        compact: variant.replace(/\s+/g, ""),
      }))
      .filter(phrase => phrase.compact.length >= 3),
  };
}

function phraseScore(canon, titleCanon, compact, phrase) {
  if (titleCanon === ` ${phrase.text} `) return 1000;
  if (titleCanon.startsWith(` ${phrase.text} `)) return 850;
  if (containsPhrase(titleCanon, phrase.text)) return 750;
  if (!phrase.text.includes(" ")) {
    if (compact === phrase.compact) return 1000;
    if (compact.startsWith(phrase.compact)) return 850;
    if (compact.includes(phrase.compact)) return 650;
  } else if (containsPhrase(canon, phrase.text)) {
    return 650;
  }
  return 0;
}

function matchInText(text, term, fuzzyText = "") {
  if (text.includes(` ${term} `)) return 3;
  // Un número debe coincidir completo: "2" no debe casar con "2002" o "2021".
  if (/^\d+$/.test(term)) return 0;
  if (text.includes(` ${term}`)) return 2;
  if (term.length >= 5 && fuzzyText) {
    // Filtro barato antes de dividir en palabras: solo merece la pena
    // probar distancia de edición si comparten los primeros caracteres.
    if (!text.includes(term.slice(0, 3))) return 0;
    for (const word of fuzzyText.split(" ")) {
      if (word && withinEditDistanceOne(term, word)) return 1;
    }
  }
  return 0;
}

/**
 * Devuelve una función que puntúa un índice creado con buildSearchIndex.
 * 0 significa que no coincide; cuanto mayor es el número, más relevante.
 */
export function createSearchMatcher(query, expandedTerms = []) {
  const { terms, phrases } = queryVariants(query, expandedTerms);
  if (!terms.length && !phrases.length) return () => 0;

  return index => {
    const canon = Array.isArray(index) ? index[0] : index.canon;
    const titleCanon = Array.isArray(index) ? index[1] : index.titleCanon;
    const compact = Array.isArray(index) ? index[2] : index.compact;
    let best = 0;
    for (const phrase of phrases) {
      best = Math.max(best, phraseScore(canon, titleCanon, compact, phrase));
    }

    if (!terms.length) return best;

    let titleScore = 0;
    for (const term of terms) {
      const score = matchInText(titleCanon, term, titleCanon);
      if (!score) { titleScore = 0; break; }
      titleScore += score;
    }
    if (titleScore) best = Math.max(best, 520 + titleScore * 10);

    let textScore = 0;
    for (const term of terms) {
      const score = matchInText(canon, term, titleCanon);
      if (!score) { textScore = 0; break; }
      textScore += score;
    }
    if (textScore) best = Math.max(best, 320 + textScore * 10);

    return best;
  };
}

/**
 * Clave para no repetir la misma película/canal varias veces en los
 * resultados. En series se puede agrupar por título de serie.
 */
export function searchDedupeKey(channel, collapseSeries = true) {
  const type = channel.type || "live";
  if (type === "series") {
    const series = significantWords(normalizeSearchWords(channel.series || channel.name)).join(" ");
    if (collapseSeries) return `series:${series}`;
    return `series:${series}:${channel.season ?? ""}:${channel.episode ?? ""}`;
  }
  const words = normalizeSearchWords(channel.name);
  const cleaned = words.filter(word => !QUALITY_WORDS.has(word));
  return `${type}:${(cleaned.length ? cleaned : words).join(" ")}`;
}

export function isLowQuality(channel) {
  return /\b(cam|cast|ts|hdrip|webrip)\b/i.test(channel.name || "");
}
