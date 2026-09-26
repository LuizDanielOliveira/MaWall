# Entregas V2 — registro de execução

Base revalidada: `main@6dfcae9271d515e532e73ec30d98add7d90fc4b2` (26/09/2026), branch de
trabalho `permis/gracious-albattani-ej9gob`. Este registro é atualizado por incremento; os
níveis de cada requisito estão em [`checklist-mestre.md`](checklist-mestre.md) e a
cadeia entrada→escrita→evento→consumo→prova em [`matriz-rastreabilidade.md`](matriz-rastreabilidade.md).

Vocabulário dos níveis (nunca cumulativos): `não iniciado` · `implementado` · `integrado` ·
`testado automaticamente` · `validado visualmente` · `medido em laboratório` ·
`validado em aparelho` · `validado com parceiro` · `validado em produção`.

## Ambiente desta execução

| Item | Valor |
| --- | --- |
| Node / pnpm | v22.22.2 / 11.26.0 (o manifesto pede 22.23.2; `pnpm install --frozen-lockfile` avisa e segue) |
| Postgres | 16.13 local, cluster descartável em `/var/lib/postgresql/mawall`, usuário `restaurant` |
| Redis | 7 local, sem persistência |
| Navegador | Chromium 1194 (Playwright) em `/opt/pw-browsers`; sem GPU dedicada; sem acesso a tiles/SDK externos |
| Aparelho físico / sandbox iFood / produção | não disponíveis nesta sessão — provas marcadas como pendentes |

## Incremento 1 — inventário, reprodução e baseline (26/09)

- **Inventário** da cadeia (produtores/consumidores) registrado na matriz. Pontos de entrada
  confirmados: `courier-link.service.ts#reportDelivered` já grava `DELIVERED` + `deliveredAt`
  sem `settledAt` (19/09); `confirmReturn` ainda exige `settledAt`; `geo-sim.ts#movementStart`
  ancorava a perna k>1 em `saída + soma das pernas planejadas`; `readOverview` envia
  `routeDurationSec` nulo para parada não-`DISPATCHED`; não existe identidade persistente de
  corrida (`runKeyOf = courierId@dispatchedAt`).
- **Reprodução do defeito A→B** em teste executável:
  `apps/web/src/lib/a-perna-seguinte-nasce-do-fato.test.mjs`. Na base, 5 de 8 cenários falham:
  B parte às 20:10 (plano) com A entregue às 20:07 ou 20:18 (fato); com `simSpeed` 10 a moto
  fica parada em A porque o offset planejado não era escalado.
- **Baseline** (build de produção do painel, mesma máquina, sem GPU):
  `RoutesDeliveries` 101,63 kB (29,50 kB gzip); `LeafletDeliveryMap` 165,56 kB (49,16 kB gzip);
  CSS da rota 111,4 kB bruto; `pnpm check:web:bundle` PASS em todas as rotas. Suíte web:
  3.283 testes em 78 s. Smoke da suíte de integração contra o Postgres local: OK (schema
  descartável criado, migrations aplicadas).
- **Limitações registradas**: sem acesso de rede aos provedores de mapa (Mapbox/tiles), o
  benchmark de fluidez com o renderizador real depende de fixtures locais; sem aparelho físico,
  toda meta "em aparelho" fica pendente.

## Incremento 2 — A→B→retorno pelo fato (26/09)

- `geo-sim.ts`: novo `RunStop.startsAt` e `completionStamp()`; `movementStart` ancora a perna k>1
  no fato aceito da anterior e mantém `startedAt − offsetSec = saída da loja` para a promessa; a
  volta nasce da conclusão da última parada, nunca de `settledAt`; o fato entra na assinatura
  da corrida (reconcile dos dois motores).
- `RoutesDeliveries.tsx` (ActiveRow): cronômetro da volta conta da conclusão, sem exigir
  `settledAt`; "voltou" por ETA vencido foi removido — o rótulo passou a ser
  `timerReturnSpent` ("volta prevista passou").
- `uma-moto-por-corrida.contract.test.mjs`: o cenário que fixava o plano foi substituído pelo
  contrato novo, com explicação.
- Comentários contraditórios atualizados (`courier-run.ts`, `api.ts`).
- Prova: 8/8 no teste novo; suíte web completa 3.283/3.283.
