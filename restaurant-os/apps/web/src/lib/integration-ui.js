export function buildIntegrationConnectionPayload(draft, scopedSecretRef) {
  const config = {};
  if (draft.provider === "csv-br-pos") config.sourceRef = draft.sourceRef.trim();
  if (draft.provider === "nuvem-fiscal") {
    config.environment = "sandbox";
    config.clientId = draft.clientId.trim();
    config.documentIds = draft.documentIds
      .split(/\r?\n|,/)
      .map((value) => value.trim())
      .filter(Boolean);
  }
  return {
    provider: draft.provider,
    displayName: draft.displayName.trim(),
    mode: "SHADOW_READ_ONLY",
    ...(draft.externalAccountRef.trim() ? { externalAccountRef: draft.externalAccountRef.trim() } : {}),
    ...(scopedSecretRef ? { secretRef: scopedSecretRef } : {}),
    ...(Object.keys(config).length > 0 ? { config } : {}),
  };
}

export function isIntegrationDataStale(value, now = Date.now()) {
  if (!value) return true;
  const timestamp = new Date(value).getTime();
  return !Number.isFinite(timestamp) || now - timestamp > 24 * 60 * 60 * 1000;
}

export function canRunIntegrationOperations(status) {
  return status === "ACTIVE" || status === "DEGRADED";
}
