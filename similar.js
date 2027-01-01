'use strict';

/**
 * The words that say what a question is about. Plurals count as the same word.
 * Every number becomes '#', so calculations match other calculations.
 */
function topicWords({ question, options, explanation = '' }) {
  return new Set([question, ...options, explanation].join(' ').toLowerCase()
    .replace(/\d[\d,.]*/g, ' # ')
    .match(/#|\p{L}{3,}/gu)
    ?.map((word) => (word.length > 4 ? word.replace(/(?<!s)s$/, '') : word)));
}

/** Put questions in order, closest to the given one first. Shared words count for more when few questions use them. */
function bySimilarity(target, others) {
  const items = others.map((item) => ({ item, words: topicWords(item) }));
  const wanted = topicWords(target);
  const uses = new Map();
  for (const words of [wanted, ...items.map(({ words }) => words)]) {
    for (const word of words) uses.set(word, (uses.get(word) ?? 0) + 1);
  }
  const weight = (word) => Math.log((items.length + 2) / uses.get(word)) ** 2;
  const size = (words) => Math.sqrt([...words].reduce((sum, word) => sum + weight(word), 0)) || 1;
  for (const entry of items) {
    const shared = [...entry.words].filter((word) => wanted.has(word)).reduce((sum, word) => sum + weight(word), 0);
    entry.closeness = shared / (size(entry.words) * size(wanted));
  }
  return items.sort((a, b) => b.closeness - a.closeness).map(({ item }) => item);
}
