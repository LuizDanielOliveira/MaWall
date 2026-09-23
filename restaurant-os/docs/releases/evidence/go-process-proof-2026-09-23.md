# Local process gates — 2026-09-23

The listener defect that blocked the local process gate is corrected. The API and worker health server now accept `LISTEN_HOST`, validated as an IPv4/IPv6 literal. Omission preserves `0.0.0.0`; the three process proof runners explicitly use `127.0.0.1`. Empty values, hostnames, URLs and addresses containing ports fail closed. No production environment variable was changed.

This is focused validation of the working tree based on `276921dadf73e1622a8b99a6f162f77fc5bbc6f4`, **not a final candidate release receipt**. [The JSON receipt](go-process-proof-2026-09-23.json) records source hashes, compiled JavaScript hash, log hashes, measured results and the failed first attempt. The formal verifier must run against the final committed candidate.

| Check | Result |
| --- | --- |
| Listener/environment/worker-health contracts | 4 suites, 97 tests PASS |
| API typecheck and build | PASS |
| Full API lint | PASS; budgets unchanged, total existing debt 909 |
| Background jobs process | PASS, exit 0 |
| Fresh account process | PASS, exit 0; 40 invariants over 40 HTTP requests |
| Outbox/Kafka process | PASS, exit 0 |

The background proof booted the compiled API and three independent worker lanes, checked readiness and Redis realtime, executed `deadline.scan`, expired a persisted public-order canary, and recovered an abandoned lease. Disabled outbound integration and Sinapse jobs remained disabled without creating completion watermarks. Cleanup removed 44 keys restricted to this execution's namespace.

The fresh-account proof applied the production migrations to an empty disposable database, used the actual super-admin login/MFA/provisioning routes, activated the owner invitation, logged in as the owner, and completed the empty account's principal HTTP reads and mutations through order/payment operations with synthetic data. No HTTP 5xx was accepted. Cleanup removed 13 keys restricted to its namespace.

The Kafka proof used the compiled `dist/worker.js --profile=kafka-consumer`, a real dedicated Redpanda broker and PostgreSQL/Redis. One failed publication recovered on its second attempt. Three inbox receipts and three realtime invalidations were persisted/observed. The proof crashed the worker after a database commit but before offset commit, restarted it, and confirmed deduplication/republication. It quarantined a poison message without leaking its payload. It also made the inbox table temporarily unavailable: the consumer parked/retried without advancing the offset or sending the transient failure to DLQ, then recovered without restarting. The committed source offset reached 4; trace propagation and sanitized failure output passed.

## Isolation, infrastructure and cleanup

PostgreSQL 18.6 is a new native cluster with SCRAM authentication, a private ACL and a listener bound to `127.0.0.1`. Redis 7.4.10 and Redpanda 26.1.12 use dedicated Docker container names, ownership labels and ephemeral loopback ports. [The service receipt](go-process-services-2026-09-23.json) records image identities and actual port bindings. Redpanda uses the digest already pinned by the repository's CI. Existing local containers and their data were not used for these tests.

Docker Desktop initially failed on stale runtime sockets. Only `%LOCALAPPDATA%/Docker/run` was moved aside to `run.go-proof-20260923160557`, preserving the old directory. There was no reset, reinstall, upgrade, volume deletion or image deletion. An attempted rename of a separate stale `engine.sock` failed and changed nothing; a later normal Docker startup succeeded. The installed engine reported 29.5.2.

The first background attempt is **FAILED infrastructure evidence**, not PASS: Docker restarted at 19:13:02 UTC and both dedicated Redis/Kafka containers received SIGTERM (exit 0, no OOM). The origin of this restart was not established. BullMQ startup/cleanup then timed out; the stuck proof process was stopped only after checking its parent and exact script path. At that stage no API/worker child had started. Its one empty-scope disposable database was removed after verifying its exact generated name and zero active connections. The complete second attempt passed. No process-proof databases remain.

The private PostgreSQL/Redis/Kafka services remain running at the coordinating agent's request for the final formal verifier. Credentials remain in the ACL-protected temporary directory referenced by `.tmp/release-verify-pg-context.json`; they are not included in these receipts. Cleanup helpers verify container labels and PostgreSQL directory ownership before removing only this task's resources.

No production job was redriven, no merchant event was submitted and no money moved. These proofs do not certify production DLQ disposition, provider behavior, cloud failover or a final GO decision.
