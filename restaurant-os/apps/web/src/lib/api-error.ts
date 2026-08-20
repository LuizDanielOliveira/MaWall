import {
  kindForHttpStatus,
  type ApiErrorKind,
  type HttpRequestFailure,
} from "./http-contract.ts";

export class ApiError extends Error {
  status: number;
  payload: unknown;
  kind: ApiErrorKind;
  code: string;
  retryAfterSeconds: number | null;
  schemaId: string | null;
  requestId: string | null;

  constructor(
    message: string,
    status: number,
    payload: unknown,
    kind: ApiErrorKind = status === 0 ? "network" : kindForHttpStatus(status),
    code = status === 0 ? "network_failure" : `http_${status}`,
    retryAfterSeconds: number | null = null,
    schemaId: string | null = null,
    requestId: string | null = null,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.payload = payload;
    this.kind = kind;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
    this.schemaId = schemaId;
    this.requestId = requestId;
  }
}

export function apiErrorFromHttpFailure(
  message: string,
  error: HttpRequestFailure,
): ApiError {
  return new ApiError(
    message,
    error.status,
    error.payload,
    error.kind,
    error.code,
    error.retryAfterSeconds,
    error.schemaId,
    error.requestId,
  );
}
