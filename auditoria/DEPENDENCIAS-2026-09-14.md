# Matriz final do lote compatível de dependências

Instalação inicial observada em 2026-09-14T18:26:33.199Z e revisada às 19:40 UTC após a falha de inicialização do PostgreSQL no CI de `87006ad4`, checkout C:/Users/Luiz/Documents/GitHub/MaWall, branch codex/estabilidade-atualizacao-20260914. Node 22.23.2 permanece exato; pnpm 11.9.0 → 11.26.0 teve SHA512 do tarball oficial verificado antes da execução.

As versões abaixo são as dependências diretas realmente instaladas, confrontadas com o inventário anterior: **41 resoluções alteradas entre 49 nomes controlados**. O lote inicial alterava 42, mas `pg` voltou a 8.21.0 por incompatibilidade de instâncias com o adaptador Prisma. As 46 etapas locais descritas no [relatório geral](ESTABILIDADE-ATUALIZACAO-2026-09-14.md) pertencem à execução consolidada anterior a essa correção; não detectaram a falha do startup com banco/processos. O CI integral do novo SHA e a publicação ainda precisam de prova própria.

| Dependência | Resolvida antes | Resolvida final | Decisão |
|---|---|---|---|
| @aws-sdk/client-s3 | 3.1111.0 | 3.1131.0 | atualizada/alinhada |
| @aws-sdk/s3-request-presigner | 3.1111.0 | 3.1131.0 | atualizada/alinhada |
| @base-ui/react | 1.6.0 | 1.8.0 | atualizada/alinhada |
| @fontsource-variable/bricolage-grotesque | 5.2.10 | 5.3.0 | atualizada/alinhada |
| @fontsource-variable/hanken-grotesk | 5.2.8 | 5.3.0 | atualizada/alinhada |
| @fontsource-variable/jetbrains-mono | 5.2.8 | 5.3.0 | atualizada/alinhada |
| @fontsource-variable/manrope | 5.2.8 | 5.3.0 | atualizada/alinhada |
| @fontsource-variable/space-grotesk | 5.2.10 | 5.3.0 | atualizada/alinhada |
| @otplib/uri | 13.4.1 | 13.5.0 | atualizada/alinhada |
| @prisma/adapter-pg | 7.8.0 | 7.10.0 | atualizada/alinhada |
| @prisma/client | 7.8.0 | 7.10.0 | atualizada/alinhada |
| @react-three/drei | 10.7.7 | 10.7.8 | atualizada/alinhada |
| @react-three/fiber | 9.6.1 | 9.7.0 | atualizada/alinhada |
| @tanstack/react-query | 5.101.0 | 5.102.8 | atualizada/alinhada |
| @types/leaflet | 1.9.21 | 1.9.22 | atualizada/alinhada |
| @types/node | 24.13.0 | 22.20.2 | atualizada/alinhada |
| @types/pg | 8.20.0 | 8.20.0 | mantida após prova de incompatibilidade |
| @types/react | 19.2.16 | 19.2.18 | atualizada/alinhada |
| @types/react-dom | 19.2.3 | 19.2.7 | atualizada/alinhada |
| @types/supertest | 7.2.0 | 7.2.1 | atualizada/alinhada |
| @zxcvbn-ts/core | 4.1.2 | 4.2.0 | atualizada/alinhada |
| bullmq | 5.78.0 | 5.81.5 | atualizada/alinhada |
| compression | 1.8.1 | 1.8.2 | atualizada/alinhada |
| eslint-plugin-react-refresh | 0.5.2 | 0.5.6 | atualizada/alinhada |
| globals | 17.6.0 | 17.12.0 | atualizada/alinhada |
| helmet | 8.2.0 | 8.3.0 | atualizada/alinhada |
| i18next | 26.3.1 | 26.4.2 | atualizada/alinhada |
| ioredis | 5.11.1 | 5.11.1 | pin compatível preservado |
| jest | 30.4.2 | 30.5.1 | atualizada/alinhada |
| lucide-react | 1.41.0 | 1.45.0 | atualizada/alinhada |
| motion | 12.40.0 | 12.40.0 | pin compatível preservado |
| openai | 7.4.0 | 7.15.0 | atualizada/alinhada |
| otplib | 13.4.1 | 13.5.0 | atualizada/alinhada |
| pg | 8.21.0 | 8.21.0 | mantida: mesma instância do driver usada pelo adaptador Prisma; 8.23.0 rejeitada após falha de startup |
| prisma | 7.8.0 | 7.10.0 | atualizada/alinhada |
| react | 19.2.7 | 19.2.7 | pin compatível preservado |
| react-dom | 19.2.7 | 19.2.7 | pin compatível preservado |
| react-i18next | 17.0.8 | 17.0.14 | atualizada/alinhada |
| react-router-dom | 7.18.2 | 7.18.3 | atualizada/alinhada |
| three | 0.184.0 | 0.184.0 | pin compatível preservado |
| ts-jest | 29.4.11 | 29.4.12 | atualizada/alinhada |
| ts-loader | 9.6.0 | 9.6.2 | atualizada/alinhada |
| tsx | 4.22.4 | 4.23.13 | atualizada/alinhada |
| turbo | 2.10.0 | 2.10.12 | atualizada/alinhada |
| typescript | 5.9.3 | 5.9.3 | pin compatível preservado |
| typescript-eslint | 8.60.1, 8.66.0 | 8.70.0 | atualizada/alinhada |
| vite | 8.2.2 | 8.3.0 | atualizada/alinhada |
| wrangler | 4.124.0 | 4.131.1 | atualizada/alinhada |
| zod | 4.4.3 | 4.6.4 | atualizada/alinhada |

## Maturidade e compatibilidade

A janela de 24 horas foi explicitada com `minimumReleaseAge: 1440` e `minimumReleaseAgeStrict: true`. Permanecem apenas as três exceções preexistentes `nanoid@3.3.18`, `fast-uri@3.1.7` e `mysql2@3.24.3`. As novas exceções automáticas inseridas pela primeira instalação foram removidas; a instalação final passou com a política estrita.

| Pacote | Adotada / publicação UTC | Retida / publicação UTC |
|---|---|---|
| turbo | 2.10.12 / 2026-08-25T18:38:19.112Z | 2.10.13 / 2026-09-14T16:36:00.550Z |
| wrangler | 4.131.1 / 2026-09-11T14:01:47.833Z | 4.131.2 / 2026-09-14T08:50:17.016Z |
| zod | 4.6.4 / 2026-09-13T00:12:11.332Z | 4.6.5 / 2026-09-13T23:25:14.644Z |

React/DOM 19.2.7 permanecem dentro do peer <19.3 de Fiber 9.7.0. TypeScript 5.9.3 permanece compatível com ts-jest 29.4.12 (<7) e typescript-eslint 8.70 (<6.1). Vitest 4.1.11 permanece compatível com Cloudflare pool 0.22.0. Não houve migração para Nest 12, BullMQ 6, ioredis 6, Motion 13, jsdom 30 ou pnpm 12. Pre1 SDKs/OTel/Argon2 e Three ficam para migração específica.

@types/pg 8.23.1 falhou no typecheck: a resolução 8.20.0 preservada no grafo do Prisma adapter-pg 7.10.0 declara Pool com eventos incompatíveis. Na tentativa inicial, o tipo direto voltou para 8.20.0, ainda com pg 8.23.0 e o trio Prisma 7.10.0. API e web passaram naquele retrato, mas isso não provou identidade das instâncias do driver durante o startup. Após a falha real no CI, o driver direto também voltou a 8.21.0; o trio Prisma 7.10.0 foi preservado. Nenhum cast, skipLibCheck ou override do adaptador foi adicionado para encobrir os erros.

Jest 30.5.1 introduziu @parcel/watcher 2.6.0 via jest-haste-map. O script oficial scripts/build-from-source.js foi inspecionado: só chama node-gyp rebuild com npm_config_build_from_source=true; no fluxo normal usa pacotes nativos da plataforma com integridade. A permissão de build foi concedida somente a esse pacote e o postinstall executou com sucesso. Não foi usado ignore-builds.

Wrangler 4.124.0 já dependia de Miniflare 5 alpha. A atualização estável 4.131.1 troca para 5.20260911.0-alpha, com workerd 1.20260911.1; o teste no runtime Cloudflare passou. O patch local de KafkaJS 2.2.4 foi preservado e confirmado no arquivo instalado, evitando o timer quente quando a fila está vazia. Overrides de advisories e strict peers permanecem ativos.

## Histórico das validações anteriores à correção do driver

As verificações abaixo usaram Node **22.23.2** e pnpm **11.26.0**. Este registro histórico foi fechado às 18:26:33 UTC de 14/09 no checkout em edição, com HEAD então observado `cbfae6649c958b1816659e5ba0479b760d79d9f7` e pg 8.23.0; não atribui esses resultados ao SHA final consolidado nem substitui a correção de runtime documentada abaixo. Os 22 caminhos do lote e seus hashes locais estão em `.tmp/mapa-publico/dependency-upgrade-implementation-evidence.json`. Os logs da tabela ficam nessa mesma pasta local, fora dos arquivos versionados.

| Verificação executada | Resultado e escopo | Log local |
|---|---|---|
| Instalação final com peers estritos | PASS após alinhar `@types/pg`; sem nova exceção de maturidade | `dependency-upgrade-pg-align-install.log` |
| Instalação imutável com peers estritos | PASS, lockfile consistente, nenhuma alteração necessária | `dependency-upgrade-frozen-final.log` |
| Auditoria de dependências | PASS, zero advisories reportados em 1.570 dependências; não equivale a auditoria de segurança completa | `dependency-upgrade-audit-final.json` |
| Geração Prisma | PASS, cliente 7.10.0 gerado; sem migration ou escrita no banco | `dependency-upgrade-prisma-generate.log` |
| Typecheck API/web | PASS, seis tarefas; quatro builds compartilhados em cache e dois typechecks executados | `dependency-upgrade-typecheck-final.log` |
| Build API | PASS no retrato local anterior ao fechamento das edições adicionais de `delivery-quote`; será repetido no gate consolidado | `dependency-upgrade-api-build.log` |
| Build web | PASS com Vite 8.3.0 e geração PWA | `dependency-upgrade-web-build.log` |
| Orçamento do bundle web | PASS sem alterar tetos; dashboard inicial 255,27/300 KiB e todas as rotas abaixo de 400 KiB | `dependency-upgrade-web-bundle.log` |
| Contratos de release | 93/93 PASS, incluindo recusa ao pnpm antigo | `dependency-upgrade-release-tests.log` |
| Lint de workflows | Quatro workflows PASS; actionlint 1.7.12 e shellcheck 0.11.0 executado via bridge WSL | `dependency-upgrade-workflow-lint.log` |
| Watchdog | Configuração, 159 testes unitários e quatro de runtime Cloudflare PASS | `dependency-upgrade-watchdog-final.log` |
| Contrato de deploy | PASS após sincronização dos pins | `dependency-upgrade-deploy-contract-final.log` |

O gate posterior de `03b0a1c8` detectou hashes confiáveis de CI/security ainda anteriores aos pins de runtime. A correção foi incorporada em `0a041098`: compararam-se os blobs Git LF com os workflows antes confiáveis, comprovando que mudaram somente seis pins Node/três pnpm no CI e cinco Node/dois pnpm em segurança. Os hashes foram atualizados no verificador e runbook; **18/18 testes direcionados passaram**, mantendo a rejeição de conteúdo adulterado, `continue-on-error` e alvo ZAP arbitrário. Evidências locais: `ci-workflow-digest-review.json`, `security-workflow-digest-review.json` e `dependency-workflow-trust-focused.log`. Nenhum teste ou critério de aprovação foi reduzido.

O teste de exposição do React Router ainda exigia o patch anterior 7.18.2. A atualização consciente para o pin exato 7.18.3 foi conferida no [patch oficial](https://github.com/remix-run/react-router/releases/tag/react-router@7.18.3) e no [advisory corrigido](https://github.com/remix-run/react-router/security/advisories/GHSA-qwww-vcr4-c8h2), mantendo as guardas de SPA sem RSC/SSR e sem exceção de auditoria. Quatro testes direcionados e a suíte web completa (2.410 testes) passaram depois do ajuste.

## Correção do startup PostgreSQL após o CI integral

O CI de `87006ad4` falhou na prova de processos do outbox, durante `PrismaService.onModuleInit`: `Buffer.byteLength` recebeu um objeto, acompanhado de aviso de custom Promise. O lock resolvia **pg 8.23.0 para a API e pg 8.21.0 para @prisma/adapter-pg 7.10.0**. O [adaptador oficial](https://github.com/prisma/prisma/blob/7.10.0/packages/adapter-pg/src/pg.ts#L268) reconhece um pool externo por `instanceof pg.Pool`; as duas cópias têm construtores distintos. Assim, reinterpretava o pool da API como configuração e enviava seu objeto `options` para a serialização do startup. A falha não demonstra defeito de todo uso isolado de pg 8.23.0: demonstra incompatibilidade dessa composição de instâncias.

O pin direto foi alinhado a **pg 8.21.0**, já usado pelo adaptador. O lock agora resolve uma única instância desse driver e remove as entradas exclusivas de 8.23.0. Permanecem Prisma 7.10.0, os tipos 8.20.0 e as políticas de peers/maturidade; não houve override transitivo nem alteração da configuração de pools de produção.

| Prova após o alinhamento | Resultado | Evidência local em `.tmp/mapa-publico/` |
|---|---|---|
| Reprodução antes/depois, sem conexão ao banco | Antes: instâncias diferentes, startup `ERR_INVALID_ARG_TYPE`. Depois: mesmo caminho/construtor, pool reconhecido, `options` string e serialização OK | `pg-pool-identity-before.log`, `pg-pool-identity-after.log`, `pg-pool-identity-probe.cjs` |
| Contrato com adaptador real e pool lazy | RED com 8.23.0/8.21.0; GREEN (1/1) após alinhar. Confere reutilização do pool, opções e descarte sem encerrá-lo | `pg-pool-compatibility-before-fix.log`, `pg-pool-compatibility-after-fix.log` |
| Lockfile e instalação imutável, peers estritos | PASS com Node 22.23.2/pnpm 11.26.0; 1.567 entradas aprovadas pela política de supply chain | `pg-pool-align-lockfile.log`, `pg-pool-align-frozen.log` |
| Auditoria de dependências revisada | PASS, zero advisories reportados em 1.567 dependências | `pg-pool-align-audit.json` |

Essas provas locais iniciais não abriram conexão PostgreSQL. Posteriormente, o [CI 34888616255](https://github.com/LuizDanielOliveira/MaWall/actions/runs/34888616255), em `9b6fc02417ac34369702fddade50d0d146a362a1`, confirmou startup e recuperação real do outbox com Kafka/Redpanda, API/worker separados com Redis, DLQ terminal com Redis/PostgreSQL (9/9) e quota distribuída de cotação (2/2). A integração PostgreSQL ficou em 736/737; o único teste reprovado foi a tradução do conflito entre tenants no Inbox, descrita abaixo. Portanto o CI completo permaneceu reprovado: E2E, Kafka Inbox e 356 casos Chromium não executaram nesse run. Evidências locais: `pr253-9b6fc024-ci-final-failure.json`, `pr253-9b6fc024-ci-counts.log` e `pr253-9b6fc024-integration-error.log`.

## Compatibilidade do formato de erro Prisma 7.10 no Inbox

`constraint.index` passou a identificar a violação única pelo índice físico, em vez de `constraint.fields`. O classificador anterior não reconhecia essa variante e propagava `PrismaClientKnownRequestError`, em vez do conflito terminal esperado ao reutilizar um eventId em outro tenant. A correção reconhece apenas `InboxMessage_consumer_eventId_key`, preserva os formatos legados e recusa identificação contraditória ou não correspondente. Prisma 7.10.0 e pg 8.21.0 foram mantidos; não foi necessário reduzir a atualização nem flexibilizar a classificação de outros erros.

| Prova da correção do Inbox | Resultado | Log local em `.tmp/mapa-publico/` |
|---|---|---|
| Regressão unitária e comportamento de consumidor | RED observado; depois 59/59 PASS, dois arquivos com lint aprovado e revisão independente sem achados concretos | `inbox-prisma710-local-validation.json` |
| Integração específica, adaptador e PostgreSQL reais | 6/6 PASS; cenário original de conflito entre tenants preservado | `inbox-prisma710-pg-local.log` |
| Integração PostgreSQL completa | 737/737 PASS em 95 suítes; exit 0 e banco descartável removido | `inbox-prisma710-full-integration.log` |
| E2E com banco real | 13/13 PASS em três suítes; exit 0 e banco descartável removido | `inbox-prisma710-full-e2e.log` |
| Kafka Inbox com PostgreSQL real | 6/6 PASS em uma suíte; exit 0 e banco descartável removido; não requer broker vivo | `inbox-prisma710-full-kafka-inbox.log` |
| Typecheck API pelo script do pacote | PASS, `tsc --noEmit -p tsconfig.build.json` | `inbox-prisma710-api-typecheck-build.log` |

As suítes locais amplas foram executadas serialmente entre 20:13:22 e 20:18:29 UTC; `inbox-prisma710-full-db-results.json` registra os três exits zero. Usaram o checkout com a correção do Inbox ainda em edição sobre `9b6fc024`, Node 22.23.2 e PostgreSQL 16.15 portátil Windows, UTF8, locale C/libc e UTC. Todos os bancos de teste foram removidos pelos runners. A primeira tentativa de typecheck apontou diretamente para `tsconfig.json`, incluindo infraestrutura fora de rootDir e retornando TS6059; o log `inbox-prisma710-api-typecheck.log` preserva o comando inadequado. O script oficial com `tsconfig.build.json` passou sem alteração de fonte/configuração para contornar essa tentativa.

Essa prova local não certifica equivalência de collation/plataforma com o CI Linux, funcionamento de broker no teste Kafka Inbox local ou publicação do candidato. A prova de Kafka/Redpanda real pertence ao CI `9b6fc024` anterior à correção do Inbox. A aprovação integral do novo SHA, a matriz Chromium de 356 casos e a validação publicada continuam necessárias.

Limites: o primeiro typecheck falhou no conflito de tipos resolvido acima. A tentativa opcional de `check-brace-expansion-safety.mjs` retornou `MODULE_NOT_FOUND`: a referência num comentário é antiga e o arquivo não existe no checkout; isso não foi declarado como aprovação. Nenhum build do menu foi executado no lote isolado de dependências enquanto a correção de endereço/mapa era editada em paralelo; a validação posterior consolidada passou o build e os 595 testes do menu. O CI do candidato final e a validação publicada permanecem separados dessas provas locais. Os runs aprovados da main `d2a80498`, registrados no [relatório geral](ESTABILIDADE-ATUALIZACAO-2026-09-14.md), precedem estas atualizações de dependências.

## Fontes primárias

- [Node 22.23.2 e correções de segurança](https://nodejs.org/en/blog/release/v22.23.2).
- [pnpm 11.26.0](https://github.com/pnpm/pnpm/releases/tag/v11.26.0) e [metadata oficial](https://registry.npmjs.org/pnpm/11.26.0).
- [BullMQ 5.81.5, recuperação do cliente bloqueante](https://github.com/taskforcesh/bullmq/releases/tag/v5.81.5).
- [Prisma 7.10.0](https://github.com/prisma/orm/releases/tag/7.10.0).
- [Vite 8.3.0](https://github.com/vitejs/vite/releases/tag/v8.3.0).
- [Parcel watcher 2.6.0, script de build oficial](https://github.com/parcel-bundler/watcher/blob/v2.6.0/scripts/build-from-source.js).
- Versões, engines, peers, integridades e datas consultadas no registry.npmjs.org; snapshots dependency-upgrade-targets.json, dependency-mature-targets.json e dependency-*-times.json.
