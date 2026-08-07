# Railway coordinated release

Release: `2026-07-23-wave-0-3-cutover`

This marker is watched by the Web, API, critical, outbound and analytics
workers, and the Kafka consumer. Updating the release identifier requests a
coordinated build of the same Git commit across those services. Redpanda is
intentionally excluded.

The marker is a deployment trigger only. It does not bypass CI, production
preflights, database migrations, readiness checks, or Railway's rollback
behavior.

- 2026-08-07: release trigger — reavaliar gates apos SKIPPED por flake do browser:dark no run 31200230510 (rerun verde nao reavalia o gate; este commit forca novo ciclo com suites limpas). Conteudo alvo: guard endurecido + DLQ + jornadas G2 + fix semgrep NUL.

- 2026-08-07: release trigger pos-fix do browser gate (vies de primeira amostra morto: brotli memoizado + mediana-em-estouro, tetos intocados). Ciclo para entregar guard+DLQ+G2+version stamp em producao.
