'use strict';

const STAGES = Object.freeze({
  build: ['source-commit-and-toolchain', 'artifact-platform-and-version'],
  hash: ['local-sha256-and-bytes', 'downloaded-sha256-and-bytes'],
  manifestSignature: ['trusted-key-channel-expiry-sequence', 'tamper-or-replay-keeps-installed-version'],
  osSignature: ['publisher-identity-on-target', 'mac-notarization-if-applicable'],
  installation: ['clean-install-and-launch', 'login-mfa-and-session', 'reinstall-preserves-routes-and-history'],
  update: ['busy-or-uncertain-blocks-install', 'idle-update-preserves-routes-and-history', 'failed-network-or-signature-keeps-version'],
  rollback: ['fresh-signed-rollback-and-retained-artifact', 'compatible-store-preserves-history-and-no-replay'],
  printing: ['driver-model-connection-and-paper-width', 'long-receipt-accents-width-cut', 'paper-out-and-disconnect',
    'restart-and-crash-after-spooler-no-automatic-retry', 'manual-drawer-confirmation-no-financial-event'],
  offline: ['network-loss-and-recovery', 'no-false-sale-or-print-success', 'restart-offline-and-duplicate-protection'],
});
const MOBILE_STAGES = Object.freeze({
  build: ['web-source-commit-and-version', 'service-worker-and-manifest'],
  hash: ['build-asset-manifest'],
  manifestSignature: ['https-origin-and-service-worker-scope'],
  osSignature: ['pwa-has-no-native-installer'],
  installation: ['install-to-home-screen', 'standalone-launch-and-safe-area', 'login-mfa-and-session'],
  update: ['waiting-worker-prompt', 'pending-operations-preserved', 'resume-after-background'],
  rollback: ['previous-web-release-cache-and-api-compatibility'],
  printing: ['no-native-desktop-bridge-exposed'],
  offline: ['network-loss-and-recovery', 'restart-offline', 'supported-queue-idempotency-and-server-reconciliation'],
});
const PLATFORMS = ['windows-x64', 'macos-x64', 'macos-arm64', 'ios-pwa', 'android-pwa'];
function receiptTemplate(platform, version) {
  if (!PLATFORMS.includes(platform)) throw new Error('unknown-platform');
  const mobile = platform.endsWith('-pwa');
  return { schema: 1, platform, version, sourceCommit: null, operator: null, recordedAt: null,
    hardware: { model: null, osVersion: null, browserVersion: null, printerModel: null, driver: null, connection: null },
    stages: Object.fromEntries(Object.entries(mobile ? MOBILE_STAGES : STAGES).map(([name, checks]) => [name, {
      status: 'pending', checks: checks.map((id) => ({ id, status: 'pending', evidence: null, note: null })),
    }])),
    limits: mobile ? ['PWA: no native desktop printing or full offline guarantee inferred from browser tests.'] :
      ['Online web-backed client; local tests and spooler acceptance do not prove physical printing.'],
  };
}

// Validates completeness of an operator's receipt, not the truth of a physical observation.
function summarizeReceipt(receipt) {
  const template = receiptTemplate(receipt.platform, receipt.version);
  if (receipt.schema !== 1 || !receipt.stages || !/^[a-f0-9]{40}$/.test(receipt.sourceCommit ?? '') ||
      typeof receipt.operator !== 'string' || !receipt.operator.trim() || !Number.isFinite(Date.parse(receipt.recordedAt))) {
    throw new Error('receipt-identity-required');
  }
  if (Object.keys(receipt.stages).sort().join() !== Object.keys(template.stages).sort().join()) throw new Error('receipt-stages-mismatch');
  const result = {};
  for (const [stage, definition] of Object.entries(template.stages)) {
    const observed = receipt.stages[stage];
    if (!observed || !Array.isArray(observed.checks) || observed.checks.map((item) => item.id).sort().join() !==
        definition.checks.map((item) => item.id).sort().join()) throw new Error(`receipt-checks-mismatch:${stage}`);
    for (const check of observed.checks) {
      if (!['pass', 'fail', 'pending', 'not-applicable'].includes(check.status)) throw new Error('invalid-check-status');
      if (check.status !== 'pending' && (typeof check.note !== 'string' || !check.note.trim())) throw new Error('check-note-required');
      if (['pass', 'fail'].includes(check.status) && (!check.evidence ||
          typeof check.evidence.path !== 'string' || !check.evidence.path || !/^[a-f0-9]{64}$/.test(check.evidence.sha256))) throw new Error('check-evidence-required');
      // A skipped physical/certificate check cannot make a surface green.
      if (check.status === 'not-applicable' && !(
        (receipt.platform === 'windows-x64' && check.id === 'mac-notarization-if-applicable') ||
        (receipt.platform.endsWith('-pwa') && check.id === 'pwa-has-no-native-installer')
      )) throw new Error('unsupported-not-applicable');
    }
    result[stage] = observed.checks.some((c) => c.status === 'fail') ? 'fail' :
      observed.checks.some((c) => c.status === 'pending') ? 'pending' : 'recorded';
    if (result[stage] === 'recorded' && ['installation', 'update', 'rollback', 'printing', 'offline'].includes(stage) &&
        (!receipt.hardware?.model || !receipt.hardware.osVersion ||
          (receipt.platform.endsWith('-pwa') && !receipt.hardware.browserVersion))) throw new Error('hardware-details-required');
    if (stage === 'printing' && result[stage] === 'recorded' && !receipt.platform.endsWith('-pwa') &&
        (!receipt.hardware.printerModel || !receipt.hardware.driver || !receipt.hardware.connection)) throw new Error('printer-details-required');
  }
  return { platform: receipt.platform, version: receipt.version, stages: result,
    complete: Object.values(result).every((v) => v === 'recorded'),
    proof: 'operator-recorded-evidence; not independent device certification', installAuthorized: false };
}

module.exports = { PLATFORMS, STAGES, MOBILE_STAGES, receiptTemplate, summarizeReceipt };
