# Drill da corrente de aviso — 21/08/2026

O plano de W1 pedia "drills deliberados de alerta por sinal". Em 21/08 os
sinais foram exercitados por **incidentes reais medidos**, ponta a ponta até o
Discord do dono, com causa diagnosticada e fechamento verificado — evidência
mais forte que um drill sintético, registrada aqui com horários UTC.

## Sinais exercitados (todos com entrega confirmada no canal do dono)

| Sinal | Evento real | Horário | Fechamento |
| --- | --- | --- | --- |
| SEV1 imediato (synthetic) | `SYNTHETIC_HTTP_403` a cada tick (guarda CSRF sem `Origin`) | 07:03–08:17 | causa morta no PR #70; primeiro ciclo verde 13:20 |
| SEV1 imediato (synthetic) | `SYNTHETIC_HEARTBEAT_REJECTED` (recibo 502 pós-aceite) | ~12:45 | causa morta no PR #71 |
| SEV2 identidade | `backup-r2 RELEASE_IDENTITY_DIVERGED` (backup em `d495e0ec`, frota em SHA novo) | 09:25 e 13:30 | esperado; fecha no corte de 06:15 de 22/08 |
| SEV2/SEV1 sonda | `api-version` / `api-fleet` vermelhos na janela de convergência | 12:20, 13:15–13:20 | auto-resolvidos |
| SEV3 recuperação | `RECOVERED` api-version (12:35) e api-fleet (13:25, "9 min") | 12:35 / 13:25 | entregue e visto pelo dono (screenshot) |
| Reset de placar por definição | re-tag do vigia zera contagem do backup-r2 ("Começou agora") | 13:30 | comportamento desenhado (`definitionChanged`) |
| Erro do próprio cron | `EXPECTED_RELEASE_SHA_INVALID` (KV `cron:production:last-error`) | 02:15 | doutrina do re-tag pós-secret |
| Deadman do sintético | DO SQLite com `lastSuccessAt`; métrica `mawall_synthetic_last_success_age_seconds` | 12:45→13:20 | `healthy`, idade 139s no fechamento |

## Defeito sistêmico encontrado pelo exercício

A repetição SEM deduplicação dos SEV1 (um por tick) levou à medição que fechou
o diagnóstico: **a cota free de 1.000 escritas KV/dia esgotava toda manhã**
("your account has reached the free usage limit for this operation for today
[code: 10048]", medido às 18:40 UTC), impedindo o estado de dedup de
persistir. Correção: dieta de escrita (PR #72 — agenda por grade sem estado,
estado idêntico não regrava, batimento horário). Canário permanente:
`mawall_kv_request_write_ok` no `/metrics` do Worker.

## Verificação do backup do dia (raso, sem chave privada)

`verify --latest daily` de dentro da imagem do serviço:
[rel-00-backup-verify-2026-08-21.json](rel-00-backup-verify-2026-08-21.json) —
`VERIFIED` em 4,46s: schema do manifesto, digests financeiros, metadata e HEAD
do ciphertext (85,6 MB), frescor 12,65h. O relatório declara `notProven` o que
só o restore completo prova (decriptação, estrutura, reconciliação) — esse
degrau exige a identidade age do gerenciador de senhas do dono e está
preparado como comando único na estação dele.
