# Checklist 38.3 — depois do deploy

Fonte: auditoria exaustiva 2026-08-11, §38.3. Este checklist é executado logo
após **cada** deploy (staging ou production), antes de declarar a janela
encerrada. Caixa sem verificador ao lado não existe: cada item aponta o
comando, a evidência ou a parede externa que o prova. Qualquer caixa não
marcada significa rollback ou NO_GO registrado — nunca "depois eu olho".

Janela: `________________` Responsável: `________________`
SHA candidato: `________________________________________`

## Identidade e saúde

- [ ] **`/version` com o SHA correto em todos os serviços** — `pnpm release:smoke
--env <ambiente> --base-url <vitrine> --api-url <api> --admin-url <admin>`
      (superfícies `api`, `admin`, `menu`); workers via `/health/fleet` (superfície
      `fleet`, conferência autenticada com `METRICS_TOKEN`).
- [ ] **Schema/migration head correto** — campo `migrationHead` do
      `/health/version` da API igual a `schema.migrationHead` de
      `docs/releases/rel-00-beta-candidate.json`.
- [ ] **Fingerprints/origens corretos** — `configFingerprint` do `/healthz` de
      admin e vitrine igual ao esperado no manifesto do release
      (`pnpm release:manifest`); origem/headers via `pnpm check:prod:headers`.
- [ ] **`/health/live`, `/health/ready` e `/health/fleet` verdes** — sondas
      diretas na API; fleet exige todos os processos no mesmo commit.
- [ ] **Frontend `/healthz`** — coberto pelo mesmo `pnpm release:smoke` acima;
      503 em qualquer frontend é rollback, não retry silencioso.

## Operação real

- [ ] **Loja/horário/status** — abrir a vitrine pública real e conferir loja
      publicada, horário e status de aberto/fechado corretos.
- [ ] **Pedido sintético** — última execução do serviço `synthetic-monitor`
      posterior ao deploy e VERDE (o smoke não fabrica pedido; ver
      `docs/runbooks/synthetic-monitor.md`).
- [ ] **Caixa/KDS/conta smoke** — um ciclo manual curto no ambiente: abrir
      comanda, enviar item ao KDS, fechar conta. Operador humano, aparelho real.
- [ ] **Tracking noindex/referrer/log verificado** — na rota de acompanhamento
      (`/pedir/<slug>/p/<token>`): resposta contém `X-Robots-Tag: noindex, nofollow,
noarchive` e `Referrer-Policy: no-referrer`; a borda **não** loga o path com
      bearer (`log_skip` no `Caddyfile`; conferir amostra de logs do serviço web).
- [ ] **Worker heartbeat/queue/outbox** — `/health/operations/outbox` e filas
      BullMQ sem acúmulo anômalo; heartbeat de todos os workers presente no fleet.
- [ ] **5xx/latência/erros JS** — painéis de observabilidade sem degrau novo
      após o deploy (`docs/observabilidade-baseline.md`).

## Fechamento da janela

- [ ] **Manifest enviado ao R2** — o manifesto do release (com `decision`)
      gravado no bucket após o smoke aprovado; chave anotada aqui:
      `________________________________________`.
- [ ] **30 minutos de observação** — janela cronometrada após o último serviço
      publicado, com logs/métricas abertos; início `______` fim `______`.
- [ ] **Decisão GO ou rollback registrada** — `decision` preenchida no
      manifesto (GO / NO_GO / ROLLED_BACK) com responsável e horário UTC. Em
      rollback, `pnpm release:rollback-check` deve ter confirmado
      `ROLLBACK_STRUCTURE_VALID` **antes** da janela, mas isso não é PASS nem prova
      Railway. Um receipt autenticado/fresco e a execução cronometrada continuam
      obrigatórios; os gatilhos imediatos estão em §25.5 da auditoria.
