# Arquivo de documentos — planos, pareceres, auditorias e ondas anteriores

> **Por que este diretório existe.** Até 02/09/2026 o repositório tinha 126
> arquivos markdown, e dezenas deles disputavam "estado atual": planos datados,
> pareceres, auditorias e fotografias de onda, cada um com um baseline de commit
> diferente. A partir do **Plano Único de 02/09/2026** valem apenas
> [`docs/program/`](../program/README.md) (estado) e
> [`docs/releases/`](../releases/) (manifestos, decisões do dono e evidências),
> mais os runbooks operacionais e os READMEs de código. Tudo o que decidia
> estado ou plano e não é lido por código, script, teste ou workflow foi movido
> para cá com `git mv`, por mês de origem, com o histórico preservado.
>
> **Nada aqui decide nada.** Cada documento vale como contexto e evidência do
> que foi pensado e medido na data. Quem decide é
> [`docs/program/current-state.md`](../program/current-state.md).

**Substituído por, em todos os casos:** Plano Único de 02/09/2026 +
[`docs/program/current-state.md`](../program/current-state.md).

## Regra de classificação (aplicada em 02/09/2026)

| Fica no lugar                                                                                                           | Vem para o arquivo                                                                                                              |
| ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `docs/program/*`, `docs/releases/**`, `docs/runbooks/**`, `deploy/**`, READMEs de pacotes/serviços/apps, `.github/**`   | Planos (`plano-*`), pareceres, auditorias, roteiros e fotografias de onda que **nenhum** código, script, teste ou workflow cita |
| Runbooks e contratos técnicos na raiz de `docs/` (deploy, backup, incidentes, LGPD, observabilidade, regras de produto) | O diretório `programa-mestre/` inteiro (control plane v3, externo e indisponível)                                               |
| Qualquer markdown citado por código, script, teste, workflow ou por um markdown mantido (grep pelo caminho e pelo nome) | A auditoria técnica de 07/2026 que vivia na raiz do repositório (`auditoria/`)                                                  |

Mês de origem = mês do primeiro commit do arquivo (`git log --diff-filter=A`).

## 2026-07

| Arquivo                                                                                        | Mês     | O que era                                                                                | Substituído por                                     |
| ---------------------------------------------------------------------------------------------- | ------- | ---------------------------------------------------------------------------------------- | --------------------------------------------------- |
| [`auditoria/00-mapa.md`](2026-07/auditoria/00-mapa.md)                                         | 2026-07 | Auditoria técnica, Fase 0 — mapa do sistema                                              | Plano Único 02/09 + `docs/program/current-state.md` |
| [`auditoria/01-authz.md`](2026-07/auditoria/01-authz.md)                                       | 2026-07 | Fase 1 — segurança: autenticação, autorização e sessão                                   | Plano Único 02/09 + `docs/program/current-state.md` |
| [`auditoria/02-injecao-config.md`](2026-07/auditoria/02-injecao-config.md)                     | 2026-07 | Fase 2 — segurança: injeção, dados e configuração                                        | Plano Único 02/09 + `docs/program/current-state.md` |
| [`auditoria/03-performance.md`](2026-07/auditoria/03-performance.md)                           | 2026-07 | Fase 3 — performance e agilidade                                                         | Plano Único 02/09 + `docs/program/current-state.md` |
| [`auditoria/04-escalabilidade.md`](2026-07/auditoria/04-escalabilidade.md)                     | 2026-07 | Fase 4 — escalabilidade e resiliência                                                    | Plano Único 02/09 + `docs/program/current-state.md` |
| [`auditoria/05-design.md`](2026-07/auditoria/05-design.md)                                     | 2026-07 | Fase 5 — design e UX em todas as telas                                                   | Plano Único 02/09 + `docs/program/current-state.md` |
| [`auditoria/06-codigo.md`](2026-07/auditoria/06-codigo.md)                                     | 2026-07 | Fase 6 — qualidade de código e entrega                                                   | Plano Único 02/09 + `docs/program/current-state.md` |
| [`auditoria/ADENDO-producao-e-correcoes.md`](2026-07/auditoria/ADENDO-producao-e-correcoes.md) | 2026-07 | Adendo: variáveis reais de produção, correções da auditoria e verificação de viewport    | Plano Único 02/09 + `docs/program/current-state.md` |
| [`auditoria/RELATORIO.md`](2026-07/auditoria/RELATORIO.md)                                     | 2026-07 | Relatório executivo da auditoria técnica completa                                        | Plano Único 02/09 + `docs/program/current-state.md` |
| [`auditoria/onda2-alerta.md`](2026-07/auditoria/onda2-alerta.md)                               | 2026-07 | Onda 2 — desenho do "alerta impossível de ignorar"                                       | Plano Único 02/09 + `docs/program/current-state.md` |
| [`auditoria/onda2-auditoria.md`](2026-07/auditoria/onda2-auditoria.md)                         | 2026-07 | Onda 2 — auditoria somente-leitura de Mapbox, geocoding, coordenadas e rota              | Plano Único 02/09 + `docs/program/current-state.md` |
| [`auditoria/onda2-entrega.md`](2026-07/auditoria/onda2-entrega.md)                             | 2026-07 | Onda 2 — parecer sobre captura de endereço e ciclo da entrega                            | Plano Único 02/09 + `docs/program/current-state.md` |
| [`auditoria/onda2-mapbox.md`](2026-07/auditoria/onda2-mapbox.md)                               | 2026-07 | Onda 2 — pesquisa de estado da arte Mapbox para endereço e entrega (27/07)               | Plano Único 02/09 + `docs/program/current-state.md` |
| [`auditoria/onda2-pagamento.md`](2026-07/auditoria/onda2-pagamento.md)                         | 2026-07 | Onda 2 — investigação de métodos de pagamento e troco no link                            | Plano Único 02/09 + `docs/program/current-state.md` |
| [`auditoria/onda2-spec.md`](2026-07/auditoria/onda2-spec.md)                                   | 2026-07 | Onda 2 — "plano único" de localização exata, pagamento/troco no link e alerta            | Plano Único 02/09 + `docs/program/current-state.md` |
| [`auditoria/onda2-veredictos.md`](2026-07/auditoria/onda2-veredictos.md)                       | 2026-07 | Onda 2 — vereditos (JSON) das hipóteses de desenho                                       | Plano Único 02/09 + `docs/program/current-state.md` |
| [`2026-07-24-system-readiness.md`](2026-07/2026-07-24-system-readiness.md)                     | 2026-07 | Avaliação de produto, segurança e prontidão comercial (24/07); vivia em `docs/audits/`   | Plano Único 02/09 + `docs/program/current-state.md` |
| [`onda-1-fundacao-status.md`](2026-07/onda-1-fundacao-status.md)                               | 2026-07 | Fotografia da Onda 1 (fundação executável), corte de 13/07                               | Plano Único 02/09 + `docs/program/current-state.md` |
| [`onda-2-status.md`](2026-07/onda-2-status.md)                                                 | 2026-07 | Fotografia da Onda 2 (segurança, observabilidade, recuperabilidade), corte de 14/07      | Plano Único 02/09 + `docs/program/current-state.md` |
| [`onda3-completion-audit-2026-07-15.md`](2026-07/onda3-completion-audit-2026-07-15.md)         | 2026-07 | Auditoria de conclusão da Onda 3 (15/07)                                                 | Plano Único 02/09 + `docs/program/current-state.md` |
| [`plano-delivery-apex.md`](2026-07/plano-delivery-apex.md)                                     | 2026-07 | Plano Delivery Ápice — Central de Rotas & Entregas 2.0 (18/07)                           | Plano Único 02/09 + `docs/program/current-state.md` |
| [`plano-gerente-invisivel.md`](2026-07/plano-gerente-invisivel.md)                             | 2026-07 | Plano Gerente Invisível — fechar o ciclo do cérebro operacional (Fase 8 do CoreAI)       | Plano Único 02/09 + `docs/program/current-state.md` |
| [`plano-mestre-execucao-2026.md`](2026-07/plano-mestre-execucao-2026.md)                       | 2026-07 | Plano Mestre de Execução 2026 (13/07), o primeiro plano executivo, com taxonomia própria | Plano Único 02/09 + `docs/program/current-state.md` |
| [`plano-sinapse-evolucao.md`](2026-07/plano-sinapse-evolucao.md)                               | 2026-07 | Plano de evolução significativa da Sinapse (07/2026)                                     | Plano Único 02/09 + `docs/program/current-state.md` |
| [`plano-sinapse-viva.md`](2026-07/plano-sinapse-viva.md)                                       | 2026-07 | Plano Sinapse Viva (Fase 9): memória que recorda, metabolismo, iniciativa e metacognição | Plano Único 02/09 + `docs/program/current-state.md` |
| [`progresso-plano.md`](2026-07/progresso-plano.md)                                             | 2026-07 | Progresso executivo do plano, corte de 15/07                                             | Plano Único 02/09 + `docs/program/current-state.md` |

## 2026-08

| Arquivo                                                                                                      | Mês     | O que era                                                                                                 | Substituído por                                     |
| ------------------------------------------------------------------------------------------------------------ | ------- | --------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| [`auditoria-total-liberacao-9-ondas-2026-08-04.md`](2026-08/auditoria-total-liberacao-9-ondas-2026-08-04.md) | 2026-08 | Auditoria total, fechamento e liberação do plano de 9 ondas (04/08)                                       | Plano Único 02/09 + `docs/program/current-state.md` |
| [`plano-correcao-riscos-auditoria.md`](2026-08/plano-correcao-riscos-auditoria.md)                           | 2026-08 | Plano de correção dos 11 riscos da auditoria adversarial de 02/08                                         | Plano Único 02/09 + `docs/program/current-state.md` |
| [`plano-entregas-e-link-publico.md`](2026-08/plano-entregas-e-link-publico.md)                               | 2026-08 | Plano de Entregas — frota própria, link público e canal (10/08, baseline `b077fa55`)                      | Plano Único 02/09 + `docs/program/current-state.md` |
| [`plano-fechar-tudo.md`](2026-08/plano-fechar-tudo.md)                                                       | 2026-08 | Plano para fechar 100% — verificação de 03/08 (nota 6,0 na abertura)                                      | Plano Único 02/09 + `docs/program/current-state.md` |
| [`plano-ifood-integracao-completa.md`](2026-08/plano-ifood-integracao-completa.md)                           | 2026-08 | Plano de execução da integração iFood completa (travado em `BLK-IFOOD-001`)                               | Plano Único 02/09 + `docs/program/current-state.md` |
| [`plano-loja-online-v2.md`](2026-08/plano-loja-online-v2.md)                                                 | 2026-08 | Plano de execução por blocos da Loja Online / Storefront V2 (17/08)                                       | Plano Único 02/09 + `docs/program/current-state.md` |
| [`plano-paridade-competitiva.md`](2026-08/plano-paridade-competitiva.md)                                     | 2026-08 | Plano de paridade competitiva × BeeFood — as 206 capacidades linha a linha (28/07)                        | Plano Único 02/09 + `docs/program/current-state.md` |
| [`plano-paridade-consolidado.md`](2026-08/plano-paridade-consolidado.md)                                     | 2026-08 | Plano mestre consolidado de paridade competitiva (28/07, `HEAD 4fdbbbf5`)                                 | Plano Único 02/09 + `docs/program/current-state.md` |
| [`plano-pix-online.md`](2026-08/plano-pix-online.md)                                                         | 2026-08 | Plano Pix online ponta a ponta com PagSeguro — investigação de 17/08                                      | Plano Único 02/09 + `docs/program/current-state.md` |
| [`roteiro-auditoria-total.md`](2026-08/roteiro-auditoria-total.md)                                           | 2026-08 | Roteiro de auditoria total do sistema (a auditoria já rodou)                                              | Plano Único 02/09 + `docs/program/current-state.md` |
| [`script-mestre-liberacao-plano.md`](2026-08/script-mestre-liberacao-plano.md)                               | 2026-08 | Script mestre de auditoria total, fechamento e liberação do plano de 9 ondas (já executado)               | Plano Único 02/09 + `docs/program/current-state.md` |
| [`programa-mestre/README.md`](2026-08/programa-mestre/README.md)                                             | 2026-08 | Como retomar o Programa Mestre v3 (control plane externo, hoje indisponível e não versionado)             | Plano Único 02/09 + `docs/program/current-state.md` |
| [`programa-mestre/entrada-externa.md`](2026-08/programa-mestre/entrada-externa.md)                           | 2026-08 | Entrada externa — o que só o dono pode fornecer (baseline `d303acce`); superado por `program/blockers.md` | Plano Único 02/09 + `docs/program/current-state.md` |
| [`programa-mestre/pedidos-jit.md`](2026-08/programa-mestre/pedidos-jit.md)                                   | 2026-08 | Pedidos JIT pré-montados para aprovação no control plane v3                                               | Plano Único 02/09 + `docs/program/current-state.md` |
| [`programa-mestre/protecao-de-branch.md`](2026-08/programa-mestre/protecao-de-branch.md)                     | 2026-08 | Proteção da branch `main` — estado observado em 20/08 (o ruleset vigente está em `program/README.md`)     | Plano Único 02/09 + `docs/program/current-state.md` |

## Históricos que ficaram no lugar — e por quê

Estes cinco também são **HISTÓRICO** (não decidem nada), mas código, script ou
teste os cita pelo caminho, e mover um arquivo citado quebraria a referência.
Continuam onde estão até a citação ser atualizada.

| Arquivo                                             | Quem cita                                                                                                                                                                  |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/plano-apex-total.md`                          | `scripts/check-i18n-adoption.mjs`, `scripts/check-tenant-query-scoping.mjs`, `scripts/check-token-adoption.mjs`, `services/api/src/integrations/adapters/ifood.adapter.ts` |
| `docs/plano-link-publico.md`                        | `apps/menu/src/state/journey.ts`, `apps/menu/storefront-meta.test.mjs`, `services/api/src/public-store/public-order-tracking.ts`                                           |
| `docs/plano-loja-publica-confiavel.md`              | `scripts/check-menu-browser-quality.mjs`                                                                                                                                   |
| `docs/onda3-production-acceptance-2026-07-15.md`    | `deploy/railway/ONDA3_CONTROL_PLANE.md` (registro de aceite: preservar intacto)                                                                                            |
| `auditoria/EXECUCAO-metas.md` (raiz do repositório) | `apps/web/src/lib/dead-stylesheet-contract.test.mjs`                                                                                                                       |

## Como manter isto verdadeiro

1. **Estado nasce em `docs/program/`** e é guardado por `pnpm check:program-truth`.
   Fora dali, um documento que declara estado vira plano concorrente em uma semana.
2. **Plano datado nasce com a data no cabeçalho** e vem para cá no dia em que o
   trabalho dele acaba — `git mv` para `docs/archive/<AAAA-MM>/` e uma linha
   nesta tabela.
3. **Nunca apague um histórico.** Ele é a evidência de que a decisão anterior
   existiu; arquivar custa uma linha, apagar custa a rastreabilidade.
4. Antes de mover, faça `git grep` pelo nome do arquivo: se código, script,
   teste ou workflow o cita, corrija a citação primeiro (ou deixe-o na tabela
   acima).
