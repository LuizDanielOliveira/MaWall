# Matriz final do lote compatível de dependências

Instalação observada em 2026-09-14T18:26:33.199Z, checkout C:/Users/Luiz/Documents/GitHub/MaWall, branch codex/estabilidade-atualizacao-20260914. Node 22.23.2 permanece exato; pnpm 11.9.0 → 11.26.0 teve SHA512 do tarball oficial verificado antes da execução.

As versões abaixo são as dependências diretas realmente instaladas, confrontadas com o inventário anterior. As versões iniciais rejeitadas não estão apresentadas como instaladas.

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
| pg | 8.21.0 | 8.23.0 | atualizada/alinhada |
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

A janela de 24h foi explicitada com minimumReleaseAge: 1440 e minimumReleaseAgeStrict=true. Permanecem apenas as três exceções preexistentes nanoid3.3.18, fast-uri3.1.7 e mysql2 3.24.3. As novas exceções automáticas inseridas pelo primeiro install foram removidas; o install final passou com a política estrita.

| Pacote | Adotada / publicação UTC | Retida / publicação UTC |
|---|---|---|
| turbo | 2.10.12 / 2026-08-25T18:38:19.112Z | 2.10.13 / 2026-09-14T16:36:00.550Z |
| wrangler | 4.131.1 / 2026-09-11T14:01:47.833Z | 4.131.2 / 2026-09-14T08:50:17.016Z |
| zod | 4.6.4 / 2026-09-13T00:12:11.332Z | 4.6.5 / 2026-09-13T23:25:14.644Z |

React/DOM 19.2.7 permanecem dentro do peer <19.3 de Fiber 9.7.0. TypeScript 5.9.3 permanece compatível com ts-jest 29.4.12 (<7) e typescript-eslint 8.70 (<6.1). Vitest 4.1.11 permanece compatível com Cloudflare pool 0.22.0. Não houve migração para Nest 12, BullMQ 6, ioredis 6, Motion 13, jsdom 30 ou pnpm 12. Pre1 SDKs/OTel/Argon2 e Three ficam para migração específica.

@types/pg 8.23.1 falhou no typecheck: a resolução 8.20.0 preservada no grafo do Prisma adapter-pg 7.10.0 declara Pool com eventos incompatíveis. O tipo direto voltou para 8.20.0, mantendo pg 8.23.0 e o trio Prisma 7.10.0; nenhum cast/skipLibCheck/override foi adicionado para encobrir o erro. API e web passaram depois do alinhamento.

Jest 30.5.1 introduziu @parcel/watcher 2.6.0 via jest-haste-map. O script oficial scripts/build-from-source.js foi inspecionado: só chama node-gyp rebuild com npm_config_build_from_source=true; no fluxo normal usa pacotes nativos da plataforma com integridade. A permissão de build foi concedida somente a esse pacote e o postinstall executou com sucesso. Não foi usado ignore-builds.

Wrangler 4.124.0 já dependia de Miniflare 5 alpha. A atualização estável 4.131.1 troca para 5.20260911.0-alpha, com workerd 1.20260911.1; o teste no runtime Cloudflare passou. O patch local de KafkaJS 2.2.4 foi preservado e confirmado no arquivo instalado, evitando o timer quente quando a fila está vazia. Overrides de advisories e strict peers permanecem ativos.

## Evidência local

- Instalação final strict peers e frozen: PASS; dependency-upgrade-pg-align-install.log / dependency-upgrade-frozen-final.log.
- Auditoria npm via pnpm: 0 vulnerabilidades em 1570 dependências; dependency-upgrade-audit-final.json.
- Prisma 7.10.0 generate: PASS, sem migração nem escrita no banco; dependency-upgrade-prisma-generate.log.
- API/web typecheck: PASS, 6 tarefas, 4 builds compartilhados em cache; dependency-upgrade-typecheck-final.log.
- Release contracts: 93/93 PASS, incluindo recusa ao pnpm antigo; dependency-upgrade-release-tests.log.
- Workflow lint: 4/4 PASS com actionlint 1.7.12 e shellcheck 0.11.0 real via bridge WSL; dependency-upgrade-workflow-lint.log.
- Watchdog: config, 159 unit e 4 runtime PASS; dependency-upgrade-watchdog-final.log.
- Contrato de deploy: PASS; dependency-upgrade-deploy-contract.log.
- Builds API e web: PASS; dependency-upgrade-api-build.log / dependency-upgrade-web-build.log. API: observação local antes do fechamento das edições posteriores do root em delivery-quote; repetir no gate consolidado.
- Orçamento do bundle web: PASS sem alterar tetos; dependency-upgrade-web-bundle.log. Caminho inicial do dashboard 255,27 KiB / teto 300 KiB; todas as rotas abaixo de 400 KiB.

Limites: o primeiro typecheck falhou no conflito de tipos resolvido acima. A tentativa opcional de check-brace-expansion-safety.mjs retornou MODULE_NOT_FOUND: a referência num comentário é antiga e o arquivo não existe no checkout. Isso não foi declarado como aprovação. A validação final do menu pertence ao root, que altera endereço/mapa em paralelo; nenhum build de menu foi executado neste lote. Evidência local não certifica publicação nem saúde de produção.

## Fontes primárias

- [Node 22.23.2 e correções de segurança](https://nodejs.org/en/blog/release/v22.23.2).
- [pnpm 11.26.0](https://github.com/pnpm/pnpm/releases/tag/v11.26.0) e [metadata oficial](https://registry.npmjs.org/pnpm/11.26.0).
- [BullMQ5.81.5, recuperação do cliente bloqueante](https://github.com/taskforcesh/bullmq/releases/tag/v5.81.5).
- [Prisma 7.10.0](https://github.com/prisma/orm/releases/tag/7.10.0).
- [Vite8.3.0](https://github.com/vitejs/vite/releases/tag/v8.3.0).
- [Parcel watcher 2.6.0, script de build oficial](https://github.com/parcel-bundler/watcher/blob/v2.6.0/scripts/build-from-source.js).
- Versões, engines, peers, integridades e datas consultadas no registry.npmjs.org; snapshots dependency-upgrade-targets.json, dependency-mature-targets.json e dependency-*-times.json.
