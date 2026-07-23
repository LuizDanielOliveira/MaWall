# Railway coordinated release

Release: `2026-07-23-wave-0-3-cutover`

This marker is watched by the Web, API, critical, outbound and analytics
workers, and the Kafka consumer. Updating the release identifier requests a
coordinated build of the same Git commit across those services. Redpanda is
intentionally excluded.

The marker is a deployment trigger only. It does not bypass CI, production
preflights, database migrations, readiness checks, or Railway's rollback
behavior.
