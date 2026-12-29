// Fold individual characters consistently for case-insensitive substring candidates.
function characters(text) {
  return Array.from(text, letter => letter.toUpperCase());
}

// Index short fragments for one-, two- and longer character queries.
function fragments(values) {
  const keys = new Set();
  for (const value of values) {
    const letters = characters(value);
    for (let start = 0; start < letters.length; start++) {
      for (let size = 1; size <= 3 && start + size <= letters.length; size++) {
        keys.add(letters.slice(start, start + size).join(''));
      }
    }
  }
  return [...keys];
}

// Use the first indexed fragment and retain the literal regex as an exact check.
function candidate(text) {
  return characters(text).slice(0, 3).join('');
}

// Keep partial edits independent so changing tags cannot overwrite title search data.
function populate(values) {
  if (values.title) values.titleKeys = fragments([values.title]);
  if (values.tags) values.tagKeys = fragments(values.tags);
}

module.exports = { candidate, fragments, populate };
