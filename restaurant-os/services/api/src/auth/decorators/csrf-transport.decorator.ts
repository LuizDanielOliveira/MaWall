import { SetMetadata } from '@nestjs/common';

export const CSRF_TRANSPORT_KEY = 'security.csrf.transport';

export type NonCookieMutationTransport = 'signed-webhook' | 'provider-callback';

/**
 * Documents a mutation channel that must not consume ambient cookie authority.
 * The CSRF guard still refuses to let this metadata bypass cookies: if a
 * session cookie is present, strict Origin + double-submit rules win.
 */
export const NonCookieMutation = (transport: NonCookieMutationTransport) =>
  SetMetadata(CSRF_TRANSPORT_KEY, transport);
