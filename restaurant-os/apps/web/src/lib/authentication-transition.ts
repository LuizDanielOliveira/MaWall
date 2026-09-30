// Identity comparison belongs to the lazy storefront editor. Media uploaders
// import the synchronous event/pending check directly from authorization-session.
export {
  advanceAuthenticationTransition,
  onAuthenticationTransition,
  authenticationTransitionPending,
  readAuthenticationTransition,
} from "./authorization-session";
import type { AuthUser } from "./api";
import {
  advanceAuthenticationTransition,
  authorizationFingerprint,
  readAuthenticationTransition,
} from "./authorization-session";
export function beginAuthenticationTransition() {
  return advanceAuthenticationTransition();
}
export function confirmAuthenticationIdentity(
  user: AuthUser | null,
  expectedGeneration?: number,
) {
  advanceAuthenticationTransition(user, expectedGeneration);
}
export function allowAuthenticationRevalidation(expectedGeneration: number) {
  advanceAuthenticationTransition(undefined, expectedGeneration);
}
export function authenticationContextReady(user: AuthUser | null) {
  const [phase, fingerprint] = readAuthenticationTransition();
  return (
    phase === 0 &&
    (fingerprint === undefined ||
      fingerprint === (user && authorizationFingerprint(user)))
  );
}
