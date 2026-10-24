import { useLayoutEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../../auth/use-auth";
import { api, newIdempotencyKey, onAuthExpired } from "../../lib/api";
import { ApiError } from "../../lib/api-error";
import { authenticationContextReady } from "../../lib/authentication-transition";
import { authorizationFingerprint, onAuthenticationTransition, onAuthorizationInvalidated, readAuthenticationTransition } from "../../lib/authorization-session";
import { serverErrorCode } from "../../lib/operator-error";
import { invalidatePlatformTenantQueries } from "../../lib/platform-query-keys";
import { createPlatformCommandController, type PlatformCommandAttempt, type PlatformCommandContext, type PlatformCommandController } from "./platform-command-attempt";

export type { PlatformCommandAttempt, PlatformCommandAttemptFor, PlatformCommandController, PlatformCommandKind } from "./platform-command-attempt";

/** Adapters only receive immutable input and the current, verified auth token. */
export async function executePlatformCommand(
  attempt: PlatformCommandAttempt,
  token: string,
  request: { idempotencyKey: string; signal: AbortSignal },
): Promise<unknown> {
  const tenantId = attempt.target.tenantId;
  switch (attempt.kind) {
    case "subscription.assign": return api.platformAssignTenantSubscription(token, tenantId, attempt.body, request);
    case "subscription.update": return api.platformUpdateTenantSubscription(token, tenantId, attempt.body, request);
    case "subscription.reactivate": return api.platformReactivateTenantSubscription(token, tenantId, attempt.body, request);
    case "override.grant": return api.platformGrantTenantOverride(token, tenantId, attempt.body, request);
    case "override.revoke": return api.platformRevokeTenantOverride(token, tenantId, attempt.target.overrideId, request);
    case "ifood-grant.issue": return api.platformIssueIfoodProductionGrant(token, tenantId, attempt.target.branchId, attempt.target.connectionPublicId, attempt.body, request);
    case "ifood-grant.revoke": return api.platformRevokeIfoodProductionGrant(token, tenantId, attempt.target.branchId, attempt.target.grantId, attempt.body, request);
    case "lifecycle.suspend": return api.platformSuspendTenant(token, tenantId, attempt.body, request);
    case "lifecycle.resume": return api.platformResumeTenant(token, tenantId, attempt.body, request);
    case "lifecycle.deactivate": return api.platformDeactivateTenant(token, tenantId, attempt.body, request);
    case "lifecycle.anonymize": return api.platformAnonymizeTenant(token, tenantId, attempt.body, request);
  }
}

export function usePlatformCommandAttempts({ selectedTenantId }: { selectedTenantId: string | null }): PlatformCommandController {
  const auth = useAuth();
  const queryClient = useQueryClient();
  const [, render] = useState(0);
  const current = useRef({ auth, selectedTenantId });
  // Hide old-owner results in this render, before layout effects abort work.
  current.current = { auth, selectedTenantId };
  const blockedAtRevision = useRef<number | null>(null);
  const ownerKey = `${auth.sessionVersion}:${auth.authorizationIdentity}:${auth.user ? authorizationFingerprint(auth.user) : ""}:${readAuthenticationTransition()[2]}`;
  const priorOwner = useRef(ownerKey);
  const transitionGeneration = useRef(readAuthenticationTransition()[2]);
  const [controller] = useState(() => createPlatformCommandController({
    context(): PlatformCommandContext {
      const { auth: now, selectedTenantId: tenantId } = current.current;
      const user = now.user;
      return {
        selectedTenantId: tenantId, token: now.token,
        owner: { sessionVersion: now.sessionVersion, authorizationIdentity: now.authorizationIdentity,
          fingerprint: user ? authorizationFingerprint(user) : "", authenticationGeneration: readAuthenticationTransition()[2] },
        allowed: Boolean(now.token && user?.isSuperAdmin && !user.supportSession && !now.loading &&
          blockedAtRevision.current === null && authenticationContextReady(user)),
      };
    },
    key: newIdempotencyKey,
    execute: executePlatformCommand,
    failure(error) {
      return error instanceof ApiError ? {
        status: error.status, code: serverErrorCode(error) ?? error.code,
        requestId: error.requestId, retryAfterSeconds: error.retryAfterSeconds,
      } : { status: 0, code: null, requestId: null, retryAfterSeconds: null };
    },
    confirmed: (attempt) => invalidatePlatformTenantQueries(queryClient, {
      tenantId: attempt.target.tenantId,
      effect: attempt.kind.startsWith("lifecycle.") ? "lifecycle" : attempt.kind.startsWith("ifood-") ? "ifood" : "commercial",
      throwOnError: true,
    }),
    changed: () => render((version) => version + 1),
  }));
  useLayoutEffect(() => {
    current.current = { auth, selectedTenantId };
    if (priorOwner.current !== ownerKey) {
      priorOwner.current = ownerKey;
      controller.invalidateContext();
    }
    controller.select(selectedTenantId);
    const user = auth.user;
    if (!auth.token || !user?.isSuperAdmin || user.supportSession || auth.loading || !authenticationContextReady(user)) {
      if (blockedAtRevision.current === null) {
        blockedAtRevision.current = auth.authorizationRevision;
        controller.invalidateContext();
      }
    } else if (blockedAtRevision.current !== null && auth.authorizationRevision !== blockedAtRevision.current) {
      blockedAtRevision.current = null;
      render((version) => version + 1);
    }
  }, [auth, selectedTenantId, ownerKey, controller]);
  useLayoutEffect(() => {
    controller.activate();
    const block = () => {
      blockedAtRevision.current = current.current.auth.authorizationRevision;
      controller.invalidateContext();
    };
    const cleanups = [
      onAuthenticationTransition(() => {
        const next = readAuthenticationTransition()[2];
        const replaced = transitionGeneration.current !== next;
        transitionGeneration.current = next;
        if (replaced || !authenticationContextReady(current.current.auth.user)) block();
      }),
      onAuthorizationInvalidated(block), onAuthExpired(block),
    ];
    return () => { cleanups.forEach((cleanup) => cleanup()); controller.dispose(); };
  }, [controller]);
  return controller;
}
