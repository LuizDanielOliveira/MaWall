# Registro das verificações locais

Este índice distingue execuções e seus escopos. **Não existe uma invocação
integral aprovada do gate obrigatório nesta entrega até este registro.** Uma
repetição corrigida não transforma a chamada anterior em aprovada. Os tetos,
asserts, seleções originais e o limite de 900 segundos foram preservados.

As etapas obrigatórias 1–53 têm resultados aprovados nos escopos
discriminados abaixo, com recomposição após correções: menu `73bcc5fb` e
web `3935f6a9`, com os fingerprints backend próprios das etapas 52–53.
Isso não equivale a
uma única chamada integral no mesmo SHA nem aprova os critérios externos
ou de desempenho que têm verificações próprias.

Ambiente das etapas 1–53 abaixo: checkout principal, branch `codex/portal-v4-20260929`, Node 22.23.2,
pnpm 11.26.0. A base remota continua `ccd7f6d1`. As integrações usam bancos
descartáveis locais e, quando necessário, prefixos Redis exclusivos.

O fechamento posterior de segurança usa **Node 22.23.3/Undici 6.28.1**, com
Multer 2.4.0 e Undici npm 7.29.1. Passaram as sete verificações locais de
segurança (audit sem advisories), instalação congelada, build API, 66 testes
dos consumidores e 25 de preflight, 183 testes unitários e quatro de runtime
do Watchdog, 129 contratos de runtime/deploy e lint local dos workflows.
Os resultados e a análise estática têm manifestos próprios em
[security-final](security-final/README.md). Não se reatribuem os gates ou
benchmarks anteriores ao novo runtime. O usuário informou que não dispõe de
GitHub Actions; a integração usa estas provas locais, sem dispatch remoto.

| Escopo | Resultado confirmado | Evidência |
| --- | --- | --- |
| Etapas 1–33, incluindo build, contratos e API | Passaram; 681 suítes/9.479 testes unitários da API. A mesma chamada falhou depois no frontend. | `../gate-inicial-resumo.json` |
| Specs de API após o novo cenário concorrente | Lint direcionado, emissão de 836 specs e registro de 823 specs/7 suítes passaram. | `api-new-command-checks-final/manifest.json` |
| Etapas 34–45, frontend corrigido em `85c33a0d` | Passaram; 3.763/3.763 contratos, sem skips, mais build, lint, typecheck, WebGL real, i18n, tokens, design, acessibilidade e segurança. | `gate-frontend-corrected-34-51/manifest.json` |
| Etapas 34–45, correção de retenção incluída no checkpoint `758ba492` | Passaram: typecheck, lint, build, 3.765/3.765 contratos sem skips e todas as verificações 3D, i18n, tokens, design, acessibilidade e segurança. Fingerprint estável. A tentativa anterior terminou no preflight, antes de executar qualquer etapa, por um parser antigo da saída de versão; seu registro foi preservado. | `gate-web-retention-confirmation/manifest.json` e `gate-web-retention-final/manifest.json` |
| Etapas 34–45, foco e reflow no checkpoint `73bcc5fb` | Passaram novamente: typecheck, lint, build, 3.767/3.767 contratos sem skips e todas as verificações seguintes. Fingerprint dos 4.195 arquivos estável. Finalizada às 14:35:23 UTC. | `gate-web-focus-reflow-final/manifest.json` |
| Etapas 34–45, carregamento cancelável e foco no checkpoint `371f6272` | Passaram: 3.770/3.770 contratos sem skips, tipos, lint, build, WebGL e verificações restantes. Fingerprint dos 4.197 arquivos idêntico antes/depois. Finalizada às 15:07:12 UTC. | `gate-web-cold-panels-final/manifest.json` |
| Orçamento do painel após `371f6272` | Reprovou: rota de entregas em 400,20/400 KiB, 111 respostas. Entrada e CSS passaram. A aprovação das etapas 34–45 não aprova este teto. A correção posterior tem prova própria em `29120eac` e `3d8f30f6`, abaixo. | `web-cold-panels-budget.json` e `web-cold-panels-budget.log` |
| Compactação do catálogo posteriormente salva em `29120eac` | O candidato passou em 26/26 testes focados, build e orçamento: 399,86/400 KiB, ainda 111 respostas. Os valores das 499 folhas de cada idioma foram preservados. A repetição completa e a correção de um contrato antigo estão discriminadas abaixo. | `delivery-cold-locale-compaction-final.tap`, `web-cold-locale-compaction-budget.log` e `courier-catalog-move.json` |
| Etapas 34–37 no checkpoint `29120eac` | Tipos, lint e build passaram. Contratos: 3.770/3.771; uma falha procura `savedNoPay` no antigo arquivo do catálogo. A chamada permanece reprovada. A correção seguinte alterou somente esse teste; o guard exigiu novo build antes da confirmação de 36–45. | `gate-web-courier-locale-final/manifest.json` |
| Etapas 50–51 sobre o build fresco `29120eac` | Passaram: entregas 399,85/400 KiB com 111 respostas; entrada 163,23/165 KiB e CSS 64,11/70 KiB. Scanner dos dois frontends sem exposição conforme os padrões verificados. Menu continua no artefato `73bcc5fb`, cujas fontes não mudaram. | `web-courier-locale-final-budget.log` e `web-courier-locale-final-secrets.log` |
| Tentativa de 37–45 após a correção exclusiva de teste `3d8f30f6` | Recusada antes de executar testes por `FRONTEND_ARTIFACT_WRONG_COMMIT`: o build ainda pertencia a `29120eac`. O guard foi preservado; a confirmação seguinte inclui o rebuild original da etapa 36. | `gate-web-courier-locale-tests-final/manifest.json` |
| Confirmação das etapas 36–45 no checkpoint `3d8f30f6` | Passou: build fresco, 3.771/3.771 contratos sem skips, WebGL e verificações restantes. Fingerprint dos 4.197 arquivos idêntico antes/depois. Terminou às 15:31:14 UTC; processos próprios encerrados. Tipos/lint de `29120eac` continuam válidos: a única mudança posterior foi o teste de catálogo. | `gate-web-courier-catalog-confirmation/manifest.json` e `cleanup-verification.json` no mesmo diretório |
| Etapas 50–51 no artefato `3d8f30f6` | Passaram: entregas 399,79/400 KiB, 111 respostas; entrada 163,24/165 KiB e CSS 64,11/70 KiB. Scanner dos dois frontends passou. Não houve alteração de tetos nem do guard de identidade. | `web-final-3d8-checks.json` |
| Acesso textual do mapa e fade nativo em `7419b301` | Tipos, lint e build passaram. Contratos: 3.771/3.772; um contrato antigo do Mapbox esperava os 18 botões antes de abrir a lista. A correção de teste passou 6/6, conservando contagem, seleção e promoção de marcador. O orçamento separado reprovou em 400,11/400 KiB. | `gate-web-map-destinations-final/manifest.json`, `map-engine-lifecycle-disclosure.tap` e `web-map-destinations-budget.log` |
| Confirmação de 34–45 em `e938f141` | Passou: 3.772/3.772, sem skips, e todas as verificações web. Fingerprint dos 4.200 arquivos estável. Orçamento separado passou em 399,98/400 KiB, com apenas cerca de 20 B de folga; a etapa seguinte ampliou essa folga sem alterar o teto. | `gate-web-map-destinations-confirmation/manifest.json` e `web-map-destinations-confirmed-budget.log` |
| Catálogo do cadastro e livro por pedido | As 499 folhas de cada idioma continuam presentes. Apenas o rótulo da lista foi encurtado para texto ampliado; as demais mensagens e plurais são idênticos. Os textos exclusivos do modal usam sua fronteira de carregamento existente. Os contratos focados passaram 39/39. | `map-destinations-locales.json` e `map-disclosure-locale-contracts.tap` |
| Etapas 34–45 no checkpoint `3935f6a9` | Passaram: tipos, lint, build, 3.772/3.772 contratos sem skips, WebGL real, i18n, tokens, design, acessibilidade e segurança. Execução 17:36:18–17:40:43 UTC; fingerprint dos 4.200 arquivos idêntico antes/depois (`213d2ad0…`). | `gate-web-map-locale-margin/manifest.json` |
| Etapas 50–51 no artefato `3935f6a9` | Passaram: entregas 399,71/400 KiB com 111 respostas, sem novo limite; scanner dos dois frontends aprovado conforme seus padrões. Menu continua no artefato `73bcc5fb`. Nenhum helper ou perfil próprio de QA permaneceu em execução na checagem posterior. | `web-map-locale-margin-budget.log`, `web-map-locale-margin-secrets.log` e `map-final-cleanup.json` |
| Etapas 46–47, compilador Windows em `adc30455` | Build passou e contratos ficaram em 1.037/1.038; somente JS total reprovou por 627 B. | `gate-menu-windows-compaction/manifest.json` |
| Etapas 46–47, Terser nativo da vitrine em `1ddb1fcb` | Build passou e contratos ficaram em 1.037/1.038; somente JS total reprovou por 210 B. | `gate-menu-store-terser/manifest.json` |
| Retenção dos listeners Leaflet em `1b0f1c53` | Seis testes direcionados e typecheck passaram. O controle positivo reproduz a retenção antiga; a correção libera gerações obsoletas com marcadores ainda montados. A permanência separada de 60 minutos terminou com 250 modelos/250 IDs, sem gerações obsoletas nos seis snapshots analisados; detalhes de recursos no relatório próprio. | `leaflet-selection-retention.tap` e `../../performance-central.md` |
| Etapas 46–51, compactação final em `758ba492` | Passaram: build, 1.038/1.038 contratos sem skips, isolamento público, console administrativo, budget web e exposição de segredos. Fingerprint de 4.194 arquivos idêntico antes/depois. | `gate-menu-native-final/manifest.json` |
| Etapas 46–51, correção 3DS em `033b90db` | Passaram novamente: build, 1.039/1.039 contratos sem skips e verificações restantes. Fingerprint estável. O novo teste cobre a resolução do documento 3DS a partir da rota de acompanhamento, mantendo origem, fragmento opaco e registro temporário. | `gate-menu-3ds-final/manifest.json` e `3ds-root-path-focused.tap` |
| Etapas 46–51, carregamento e geração de recibo em `25f41527` | Passaram novamente: build, 1.040/1.040 contratos sem skips e verificações restantes. Fingerprint dos 4.194 arquivos estável. A leitura atrasada de um recibo fechado/reaberto não substitui a leitura atual; loading, fechamento, falha e retry têm 67 contratos focados aprovados. | `gate-menu-receipt-final/manifest.json` e `receipt-loading-generation.tap` |
| Identidade do retorno incerto em `73bcc5fb` | Duas regressões falharam contra a lógica antiga; após a correção, 71/71 testes de estado/conclusão e typecheck passaram. Fato de outra corrida não confirma a intenção anterior; nenhum reenvio adicional. | `return-identity-before.tap`, `return-identity-after.tap` e `../revisao-comandos-final.md` |
| Etapas 46–51, identidade do retorno em `73bcc5fb` | Passaram novamente: build, 1.042/1.042 contratos sem skips, isolamento público, console, budget e exposição de segredos. Fonte estável; finalizada às 14:37:11 UTC. O budget do painel preservou 399,93/400 KiB na rota de entregas. | `gate-menu-return-final/manifest.json` |
| 3DS compilado antes/depois | Antes: clique real resolveu a rota incorreta e retornou 404. Depois: documento 200, um POST sintético exato, registro consumido, fragmento removido e replay/destino sem registro recusados. Cleanup aprovado. Não é prova de emissor real. | `menu-native-3ds-before.json`, `menu-native-3ds-after.json` e `menu-native-3ds-after-cleanup.json` |
| Comandos concorrentes de entrega | 7/7 passaram com dois pools PostgreSQL, duas intenções e replay. | `gate-database-cmd-v4-focused/manifest.json` |
| Regressões de fuso e caminhos de teste | 2 suítes/24 testes passaram; fingerprint backend estável; banco removido. | `gate-database-corrected-specs-utc/manifest.json` |
| Etapa 52 integral, primeira tentativa | 139 suítes concluídas: 137 passaram, 2 falharam; 1.069/1.073 testes passaram. As quatro falhas motivaram as correções de teste acima. | `gate-database-diagnostico.md` |
| Etapa 52 integral, duas tentativas após correção | Atingiram 900 s sem resumo Jest completo. Resultados inconclusivos, cleanup verificado. | `gate-database-diagnostico.md` |
| Etapa 52 integral, diagnóstico passivo | Terminou em 789,453 s, sem timeout. 138 suítes e os 1.073 testes executados passaram. Um erro EPERM do reporter impediu a suíte `postgres-pool-saturation` de iniciar; falta um dos 1.074 testes configurados. Não aprovada como etapa integral. | `gate-database-passive-52/manifest.json` e `gate-database-diagnostico.md` |
| Etapa 52 integral, confirmação pelo comando original | Passou: 139/139 suítes e 1.074/1.074 testes. Jest 725,159 s; etapa 756,016 s, abaixo do teto de 900 s. Sem reporter customizado e com fingerprint dos 2.215 arquivos backend idêntico antes/depois. Banco descartável ausente e zero processos próprios restantes na verificação posterior. | `gate-database-original-final-52/manifest.json`, `cleanup-verification.json` e `remaining-processes.json` |
| Etapa 53, conta nova | Passou: 40 invariantes em 40 chamadas HTTP, fingerprint estável, banco ausente, zero chaves Redis remanescentes e porta da API encerrada. | `gate-database-fresh-account-53-run/manifest.json` e `cleanup-verification.json` no mesmo diretório |

## Fronteiras de fonte e artefato

Os manifests de frontend registram HEAD, fingerprint antes/depois e log por
etapa. Durante seus builds/testes, fontes, scripts e HEAD ficam congelados.
As mudanças posteriores do analisador são restritas à vitrine; o artefato web
`85c33a0d` foi copiado e conferido por inventário/hash para as cinco rodadas
de estresse já concluídas. A correção de retenção em `1b0f1c53` exige novo
build, inventário e permanência próprios, já concluídos; não altera a
identidade dos ensaios antigos. Ciclos e ocultação do checkpoint `73bcc5fb`
também têm artefato próprio. A alteração dos painéis frios em `371f6272`
não recebe retroativamente os hashes nem a duração dessas execuções.

O fingerprint backend inclui API, pacotes compartilhados, manifests, lockfile,
configuração base e scripts que determinam a compilação/seleção integrada.
Edição documental ou do frontend durante a janela de banco não altera essa
identidade. Não há alteração de API de produção ou schema neste redesign;
os incrementos backend são de runner e testes. As correções UTC são restritas
ao processo de teste, e a normalização de barras mantém a mesma allowlist.

O reporter passivo era um instrumento temporário de diagnóstico, sem alterar
asserts ou forçar GC. Uma falha Windows ao renomear seu snapshot propagou-se
ao callback Jest e impediu uma suíte de executar. Esse resultado é preservado
com a falha explícita. A confirmação posterior usou o comando original,
sem o reporter, e passou as 139 suítes e os 1.074 testes configurados.

Os resultados de desempenho, recursos, acessibilidade física e parceiro têm
critérios próprios. Mesmo um gate de build/testes aprovado não os aprova por
consequência. Consulte `../../criterios.json`, `../../performance.md` e
`../../performance-central.md` para as condições e limitações de cada um.
