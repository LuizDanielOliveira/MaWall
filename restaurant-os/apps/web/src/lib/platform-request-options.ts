export type PlatformReadOptions = Readonly<{ signal?: AbortSignal }>;
export type PlatformAdministrativeRequest = Readonly<{
  idempotencyKey: string;
  signal: AbortSignal;
}>;

// Small transport boundary; importing this module must not evaluate response schemas.
export function platformAdministrativeOptions(
  request: PlatformAdministrativeRequest,
): PlatformAdministrativeRequest {
  if (
    !request ||
    !/^[A-Za-z0-9._:-]{8,200}$/.test(request.idempotencyKey) ||
    !request.signal ||
    typeof request.signal.aborted !== "boolean"
  ) {
    throw new Error(
      "Platform command requires an explicit attempt key and signal",
    );
  }
  return { idempotencyKey: request.idempotencyKey, signal: request.signal };
}
