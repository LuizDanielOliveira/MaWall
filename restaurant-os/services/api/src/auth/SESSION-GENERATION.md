# Session generation and revocation

Refresh tokens persist the `User.authVersion` of the password or MFA challenge
that was verified. Rotation requires the persisted generation to match the
current active user. A token is never upgraded to a newer generation.

Issuance and rotation acquire `User FOR UPDATE`, validate that generation and
write the successor in the same transaction. Rotation's compare-and-set and
successor either both commit or both roll back. Revocation updates User first,
then deletes refresh tokens on the same transaction. MFA writers also lock User
before challenge/credential rows. JWT signing and password/factor verification
stay outside this short critical section; their captured generation is checked
afterward. If revocation commits first, issuance fails with 401. If issuance
commits first, revocation removes its successor and invalidates its access JWT.

Concurrent requests that both observed an unused refresh retain the existing
CAS behavior: one succeeds and the other receives 401. Presenting a token that
was already rotated at the initial read revokes all sessions and records the
existing reuse audit. Refresh still does not carry a step-up proof forward.

## Migration and rollout

`20261013183000_refresh_token_session_generation` adds an integer with default
zero. Zero is a deliberately unusable legacy marker; current User generations
start at one. Existing refresh tokens require **one reauthentication on their
next refresh**. Access JWTs retain their existing validity rules and expiry.
There is no deletion of credentials, users or MFA enrollment, and no generation
backfill: old tokens cannot prove which generation authorized them.

Drain old API processes and in-flight authentication requests, apply the
migration, generate the Prisma client and start only the updated application.
The additive column allows old binaries to start, but **a mixed-version rollout
does not provide the security guarantee**: old processes do not enforce the
generation fence. Their newly issued tokens default to zero and are rejected by
the updated application. Expect users of legacy sessions to see the login page.

Rollback to old binaries restores the vulnerability; do not treat it as a safe
security rollback. Keep the additive column and correct/roll forward the new
application. Neither these instructions nor local tests constitute a deployed
migration or production concurrency proof.
