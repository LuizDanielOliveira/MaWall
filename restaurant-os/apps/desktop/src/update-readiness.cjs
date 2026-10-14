'use strict';

// Shared by the local release preflight and the running application's installer handoff.
// No write, recovery, acknowledgement or printer operation happens here.
function updateReadiness({ journal, inflight = 0 }) {
  if (!Number.isSafeInteger(inflight) || inflight < 0 || !Array.isArray(journal) ||
      journal.some((entry) => !entry || !['submitting', 'submitted', 'uncertain', 'acknowledged'].includes(entry.status))) {
    return { ready: false, reason: 'device-state-unavailable' };
  }
  if (inflight > 0 || journal.some((entry) => entry.status === 'submitting')) {
    return { ready: false, reason: 'print-in-flight' };
  }
  if (journal.some((entry) => entry.status === 'uncertain')) return { ready: false, reason: 'print-uncertain' };
  return { ready: true, reason: null };
}

module.exports = { updateReadiness };
