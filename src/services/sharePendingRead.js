// Combine overlapping public reads only. Never reuse a settled response.
function sharePendingRead(read) {
  const pending = new Map();

  // Include every validated argument, including filters, pagination and episode offsets.
  return function readPublicPage(...args) {
    const key = JSON.stringify(args);
    if (pending.has(key)) return pending.get(key);
    const result = read(...args).finally(() => pending.delete(key));
    pending.set(key, result);
    return result;
  };
}

module.exports = { sharePendingRead };
