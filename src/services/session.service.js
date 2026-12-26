// Reject a signed token immediately after its device signs out.
function isRevoked(account, sessionId) {
  return account.revokedSessions?.some(entry => entry.sessionId === sessionId);
}

// Prune expired entries and append atomically so simultaneous sign-outs cannot overwrite each other.
async function revokeSession(Model, accountId, sessionId, expiresAt) {
  const now = new Date();
  await Model.updateOne({ _id: accountId }, [{ $set: {
    revokedSessions: { $concatArrays: [
      { $filter: { input: { $ifNull: ['$revokedSessions', []] }, as: 'entry',
        cond: { $gt: ['$$entry.expiresAt', now] } } },
      { $literal: [{ sessionId, expiresAt }] },
    ] },
  } }], { updatePipeline: true });
}

module.exports = { isRevoked, revokeSession };
