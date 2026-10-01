# CONTINUAR — Campanha Loja App v5

## Correções após uso real — 30/09/2026 (em andamento)

**Decisões e escopo mais recentes:** o dono escolheu **telefone + senha, com
e-mail para recuperação**, mantendo SMS desligado. A conta deve ser persistente
no tenant, com endereços próprios selecionáveis no checkout, pedidos, avaliações
e Clube. O novo acesso não pode adotar dados antigos apenas pelo telefone.
Também exigiu montagem travessa/pizza conforme o cardápio, stories com gestos,
carteira real e fidelidade extrema aos estados do Claude Design. Essas ampliações
ainda estão locais; o estado abaixo de publicação é histórico.

Checkpoint técnico: branch `feat/loja-app-v5`, HEAD `736d2c87`, mudanças locais
ativas de três agentes e coordenação. Migrações aditivas novas: auth por senha,
papéis/multiplicador do montador, produto vinculado ao cupom de recompensa e
perfil de pagamento no PSP. O candidato possui 291 diretórios de migração;
esse número não é uma consulta ao ledger de produção. Carteira permanece OFF
até prova externa e reconciliação da criação de customer com resposta perdida.
`PUBLIC_CUSTOMER_PASSWORD_LOGIN=false` preparada nos cinco serviços Railway
com `--skip-deploys`; não ativou conta, SMS nem reiniciou os processos.
Consulta visual ao projeto autenticado confirmou checkout com cards de endereço,
escolha Agora/Agendar em cartões, cartão 3D/campos, Pix e recompensas. Medidas e
capturas em `work/repair-public-proof/`; divergências não são aceitas por ter
passado teste de código. Ver [revisão vigente](ondas/repair-20260930-review.md).

Este checkpoint prevalece sobre a avaliação anterior: o uso real pelo dono
revelou bloqueio 503 de cotação/pedido, desvios visuais e configuração difícil.
Os gates históricos abaixo não certificaram uma compra real.

- Correção urgente mesclada na [PR #401](https://github.com/LuizDanielOliveira/MaWall/pull/401),
  runtime `0afce5fb0b301ddf0a731dc534109e071f308241`: o DTO transformado criava
  `orderProtocol: undefined` e o guard o tratava como protocolo incompatível.
  Campo ausente/undefined agora permanece visitante; null/contexto incompatível
  continua recusado. Prova dirigida: 115 testes em cinco suítes.
- API SUCCESS e ready/version 200 no SHA alvo, observado em 22:18:46 UTC.
  No navegador real, a cotação de entrega da loja Design calculou R$ 5,00
  para o endereço público da própria loja; nenhum pedido ou pagamento foi enviado.
  Os sete deployments chegaram a SUCCESS nesse SHA. Loja e painel foram
  reconstruídos explicitamente para o mesmo alvo; autodeploy restaurado em
  22:19:40 UTC. O vigia foi remarcado em 22:27:03 UTC, versão
  `4eddb2a4-9890-4a6d-a4ad-353e5786a245`; first-seen e quatro sondas saudáveis
  pós-retag foram observados às 22:30:00 UTC, coletados em 22:33:36 UTC.
- Configuração real da loja Design: três banners, seis stories ligados a produtos,
  quatro sugestões na sacola, tema claro, pratos da casa em destaque, horários
  diários 11:00–23:00, avaliações habilitadas e nota somente após dez avaliações.
  BEMVINDO10 preserva 30% e mínimo R$ 20; agora público/boas-vindas/primeiro pedido,
  uma utilização por telefone, teto 200 e validade até 31/10/2026 23:59 local.
  O pop-up foi observado no link público. Regras de pagamento foram preservadas.
- **Última decisão explícita do dono: SMS DESATIVADO por enquanto.** Preparação
  de conta verificada e integração Twilio pode ser concluída/testada localmente;
  não configurar credenciais nem enviar SMS. Não autenticar pelo número digitado.
  Compra visitante permanece disponível, sem acesso a histórico privado alheio.
- Ajustes do menu, painel em cinco etapas e integração de conta ainda são
  alterações locais em revisão. Não chamar de publicados antes do novo merge,
  rollout e provas. Checkout autoritativo continua `C:\Users\Luiz\Documents\GitHub\MaWall`,
  branch `feat/loja-app-v5`; preservar os muitos artefatos históricos não rastreados.

Recibos desta correção estão, por enquanto, no workspace da conversa:
`work/repair-p0-release/`, `work/repair-public-proof/` e
`work/repair-admin-preview-20260930/`. A fonte visual continua sendo os HTMLs
originais e o projeto Claude Design autenticado; não houve importação via MCP
Claude Design nesta retomada.

## Histórico da publicação anterior — 30/09/2026

**Publicação anterior verificada no perímetro dos recibos abaixo.** Não descreve as alterações locais de conta por senha, montador, Clube e carteira registradas no início deste documento. As decisões e flags desse retrato histórico não substituem o checkpoint mais recente.

| Identidade | SHA/horário |
| --- | --- |
| Runtime publicado pela PR #399 | `0d60a20c9147c9fb24380073a712cc6f950fbd70` |
| Merge da PR [#399](https://github.com/LuizDanielOliveira/MaWall/pull/399) | 2026-09-30T19:53:33Z |
| Candidato do gate e navegador locais | `6ed5a6f84db184ff1bff6c9c0775bbbb0b89a7cd` |
| Commit das evidências antes do merge | `71779e3aa8c8fbbc54a23deb130d749d9bef7bbb` |

A prova de origem distingue código validado, evidências e publicação: a árvore do head de evidências e a do merge coincidiram; o delta após o candidato foi de auditoria/evidências. Não se afirma equivalência binária entre builds: o SHA publicado muda nomes de chunks. A normalização CRLF→LF de nove textos e os atributos EOL ficaram restritos às duas pastas de evidência; hashes/bytes do índice foram revistos, sem mudar produto.

- Sete deployments **SUCCESS** no runtime exato, observado em 2026-09-30T20:22:45.951Z: [deployments.json](ondas/release-publication/0d60a20c/deployments.json).
- Cinco processos com configuração/strict e frota alinhados, coleta concluída em 2026-09-30T20:17:15.095Z: [schema-fleet.json](ondas/release-publication/0d60a20c/schema-fleet.json). Migration `20260930100000_contexto_duravel_do_pedido_na_mesa`, checksum e coluna/FK/CHECK foram verificados pelos stricts da fonte publicada. **286 é a contagem de diretórios versionados, não um COUNT SQL**; a frota isolada não substituiu os logs.
- Autodeploy original dos dois frontends restaurado em 2026-09-30T20:18:12.563Z. O recibo registrou **BUILDING naquele momento**; SUCCESS veio da consulta posterior, com o mesmo serviceId/deploymentId/SHA. Não foi repetida a restauração para fabricar sucesso: [frontend-autodeploy.json](ondas/release-publication/0d60a20c/frontend-autodeploy.json).
- Health público e versões da API/loja/painel, mais GETs e negativas de Design: [public-health.json](ondas/release-publication/0d60a20c/public-health.json) e [public-design.json](ondas/release-publication/0d60a20c/public-design.json).
- Vigia retag pela coordenação em 20:23:35 UTC, versão 2aa42530; as quatro sondas e first-seen pós-retag foram confirmados em 2026-09-30T20:31:04.745Z: [watchdog.json](ondas/release-publication/0d60a20c/watchdog.json). Raiz404 ou somente API/fleet não foram usados como conclusão da vitrine.
- Smoke **da loja pública**, produção, sessão anônima, sem fixtures e sem mutações de pedido/configuração, em 2026-09-30T20:38:23.118Z: [public-storefront-smoke.json](ondas/release-publication/0d60a20c/public-storefront-smoke.json). Telemetria automática de terceiros é distinta de operações de negócio. Painel real tem prova de version GET; seu funcional administrativo continua local com fixtures, sem alegar administração autenticada em produção.
- Fechamento do perímetro: [publication.json](ondas/release-publication/0d60a20c/publication.json), [source-identity.json](ondas/release-publication/0d60a20c/source-identity.json) e manifest. Nenhum recibo certifica pedido/cobrança/OTP real.
- Limite do navegador de prova: 4 avisos de segurança foram preservados nos dois viewports. O filtro HTTP local do Kaspersky alterou a CSP antes dos scripts; HTTP direto do servidor tem política válida. Não se alterou a aplicação nem o antivírus e não se declarou console global sem avisos. A presença/formato do perfil antifraude foi projetada apenas como booleanos, sem registrar seu valor.

## Validação local preservada

Gate final **53/53** no candidato6ed,32,2min; API713suítes/9.961testes, web3.831, menu1.218, integração143/1.110 e fresh-account40/40,17Redis limpas. Linux default/conditional **2/2**, orçamento **3/3** e galeria **25/25** têm identidades uniformes. Provas TABLE25/order14 e22 PNG revisadas são App real contra HTTPfixtures explícitas; não viraram PSP, review de produção ou pedido real por terem sido publicadas.

## Limites externos e decisões que continuam vigentes

- Telefone continua **perfil local do aparelho**, sem autenticar conta por número ou expor dados privados/saldo. SMS Twilio pago futuro foi adiado pelo dono; LOGIN permanece OFF e WhatsApp fica fora desta etapa.
- CAPTCHA fica OFF por decisão técnica de compatibilidade de abas/descriptor/403/429. Widget preparado não é siteverify homologado. A ativação exige revisão e rollout próprios.
- **Piloto Design selecionado; ativação TABLE pendente.** TABLE permanece OFF; não houve QR/mesa OPEN/aceite/F5 reais nem pedido/cobrança de piloto. COUNT de filiais permaneceu inconclusivo com TLS verificado; não inferir gating de outras filiais pelo default do schema.
- **GET review com tracking token real e pedido até inbox não foram executados.** Publicar a rota e passar contratos/fixtures não fecha essa parte do DoD28. Não criar pedido, cobrança ou OTP para completar a tabela sem rotina explicitamente autorizada.
- R2 existente não deve ser duplicado. O inventário/GET/CORS tem escopo próprio; upload/ACL real e restrições/quota/consentimento Mapbox não são inferidos da presença das chaves.
- Helpers versionados em `release-tools/README.md`: schema **29/29** e conjunto **56** (12+7+29+8). O parser Railway reconhece campos promovidos, message vazio e nanossegundos, com filtros @code/@event mais textos antigos. Preserva whitelist, identidade, perfil, timestamps e falha posterior; pre-migration não substitui strict. Os números21/48 preservados no histórico abaixo descrevem a versão antiga, não o helper atual.

## Escopo deste registro e continuidade

Esta atualização na mesma `feat/loja-app-v5` contém **somente documentação/evidências**, em cinco documentos, recibos sanitizados e auxiliares de coleta. A coordenação preserva históricos, normalização LF, hashes e a separação entre runtime0d60, candidato6ed e evidências71779. O SHA documental posterior não representa uma versão nova dos serviços. Não repetir merge, deploy ou retag do produto ao retomar este registro; observar o contrato de entradas dos manifests antes de qualquer publicação futura.
Ativação Design/TABLE, SMS, CAPTCHA e evidência de review/inbox ficam como trabalhos explícitos posteriores. Pagamento/provedor/quantias/PAN/CVV permanecem protegidos; nenhuma dessas pendências autoriza mudar o trilho financeiro.

## Estado vigente das ondas

| Onda | Situação |
| --- | --- |
| 0/1 | Base previamente publicada; histórico abaixo |
| 2/3 | Implementadas, validadas localmente e código publicado0d60; funcionalidades com flagsOFF seguem seus limites |
| 4 | Painel publicado0d60/versionGET; funcional administrativo validado localmente com fixtures, não sessão real de produção |
| 5 | Gate53, Linux2, budget3 e galeria25 verdes; publicação e monitoração aprovadas no perímetro dos recibos |

Retomar das seções vigentes acima. O próximo passo antigo da seção4 abaixo é histórico e não deve repetir merge, deploy, restauração ou retag já executados.

---

## Histórico pré-publicação preservado — não usar como estado ou roteiro atual

O conteúdo abaixo é o retrato anterior à publicação da PR399. Termos como “pendente”, “não executado”, HEAD6ed, produção1ed8 e próximo merge referem-se àquela data. As reprovações e limites locais foram preservados sem relabelar recibos. O helper atual tem29 casos (conjunto56), enquanto21/48 abaixo eram os números anteriores à correção do envelope Railway.

## Checkpoint atual — 30/09/2026, antes da publicação da PR #399

**Retomar deste checkpoint e da seção 4.** O histórico das ondas 0/1 e do
primeiro deploy foi preservado abaixo; seus próximos passos e limitações não
descrevem automaticamente o produto atual.

**HEAD atual: 6ed5a6f8; snapshot de navegador: 6ed5a6f8.** Os dois ajustes encontrados após7d
(estilo de botões auxiliares do checkout e aviso de upload persistente)
foram corrigidos e tiveram provas dirigidas. As evidências7d permanecem
históricas. Validação local concluída: gate53/53, Linux2/2, orçamento3/3 e
manifesto25/25 no6ed. **Publicação ainda não comprovada.**

- Checkout autoritativo: `C:\Users\Luiz\Documents\GitHub\MaWall`, branch
  `feat/loja-app-v5`; checkpoint remoto observado nesta atualização
  `6ed5a6f84db184ff1bff6c9c0775bbbb0b89a7cd` (HEAD e origin/feat iguais).
  O único delta após o snapshot 6cf é `scripts/baselines/token-adoption.json`,
  uma atualização padrão de baseline LF, sem mudança de produto.
  PR [#399](https://github.com/LuizDanielOliveira/MaWall/pull/399), ainda draft no
  último retrato. Código das ondas 2–4 implementado; onda 5 em validação e
  preparação do rollout. **Merge e novo deploy ainda NÃO comprovados aqui.**
- O dono esclareceu que congelar pagamento significa **preservar seu
  funcionamento real**. Costuras auxiliares necessárias foram revisadas,
  testadas e registradas em `ondas/wave2-payment-continuity-adjustment.md` e
  `ondas/wave2-payment-table-captcha-adjustment.md`. Não alterar política de
  quantias, provedor, liquidação, arredondamento ou segurança PAN/CVV. Pins não
  são atualizados silenciosamente: cada mudança tem diff, motivo e regressões.
- Entrada atual por telefone é **perfil local do aparelho**, com consentimento,
  endereço e histórico locais. Não autentica uma conta existente pelo número,
  nem libera dados privados ou saldo. O dono adiou SMS até o plano Twilio
  adequado; adapter real preparado permanece desligado. WhatsApp fica fora
  desta etapa. `PUBLIC_CUSTOMER_LOGIN=false` nos cinco processos.
- O dono autorizou as variáveis Railway necessárias quando prontas e o **merge
  após validação**. Isso não substitui gates, observação da publicação ou escolha
  da filial. Só a coordenação executa writes, commit/push e merge.
- CAPTCHA permanece OFF por **decisão técnica de compatibilidade**, e não por
  ordem explícita do dono para desligá-lo. Ele pediu configurar quando pronto.
  Widget Turnstile managed/no_clearance preparado nos dois hosts públicos;
  nenhuma variável CAPTCHA Railway instalada. Abas antigas/descriptor e
  recusas upstream 403/429 exigem rollout compatível antes da ativação global.
- Há **286 diretórios de migrations locais**, incluindo
  `20260930100000_contexto_duravel_do_pedido_na_mesa`. Migration, coluna, FK e
  CHECK TABLE devem existir antes de qualquer consumidor novo, mesmo com a
  flag OFF. API migra primeiro; quatro consumidores aguardam/validam strict.
- `PUBLIC_TABLE=false` permanece nos cinco. A contagem agregada das filiais de
  produção não pôde ser obtida: TLS verificado recusou
  `SELF_SIGNED_CERT_IN_CHAIN`; zero SELECTs executados. O canal autenticado de
  variáveis não expôs CA pública PEM; leitura SSH noninteractive do caminho
  público oficial também foi recusada sem retornar certificado. Não reduzir
  TLS nem inferir dados pelo
  default false. O dono selecionou a filial pública **`design` como piloto**;
  ela ainda não foi ativada nem comprovada. A seleção não autoriza criar
  pedido/cobrança real para completar a evidência. Uma allowlist de filiais
  foi analisada em `work/wave5-table-allowlist-analysis.md`, sem implementação
  ou mudança de flag neste retrato; não bloqueia o rollout atual com TABLE OFF.
- R2 já existe: driver `r2`, bucket `mawall-media-production`, base
  `https://mawall-media-public.tisoudrop.workers.dev`; chaves reais usam `MEDIA_*`.
  Não criar bucket duplicado. Mapbox público está presente; presença não prova
  restrições de URL, quota ou consentimento. Evidência CORS/ACL/upload separada.
- Control plane Railway HTTP503 recuperou em 15:14:35 UTC; preflight de ambiente
  dos **cinco processos PASS às 15:15**, com variáveis reais só em RAM e papel do
  manifesto. Isso não prova migration aplicada ou deployment novo. Últimos
  sete SUCCESS observados ainda eram a fundação `1ed8e8ad`.
  Leitura renovada **19:13:11 UTC**: cinco PASS, candidato6ed proposto em RAM,
  zero mutações; sem DB/migration/ativação. Report separado
  `work/production-preflight-readonly.json`.
- Primeira rodada passou API **9.961 unidades** e orçamento de lint **880/880**,
  mas falhou etapa37 em cinco contratos admin, corrigidos em `ed7b59fa`.
  **Rodada2 passou etapas1–46**, API9.961/painel3.828; etapa47 ficou
  1.213/1.214 por expectativa antiga de ProductCard, depois corrigida (28 testes
  focados PASS); rerun menu **1.214/1.214**, navegação320/390 e S1 final passaram.
  Rodada3 em eaf foi interrompida pela coordenação na31, depois de30/53 PASS,
  após identificar Notification texto200 ilegível. Foi corrigida sem mudar
  ação/timer; fonte dirigida12/12 e prova App final confirmam palavras inteiras
  e fechar alcançável. Rodada4 em6cf falhou22 por baselineLF404563 desatualizada
  frente404746 (183bytes de styles.css). Reparo padrão, sem allow-regression,
  EOL4/4 PASS e revisão independente. **Gate53 final6ed PASS53/53**,32,2min,
  HEAD antes/depois igual6ed. Summary `work/wave5-gate-final-5.json`, registrado
  19:39:28UTC; API713suítes/9.961testes, painel3.831, menu1.218,
  integração143 suítes/1.110 testes e conta nova40/40,17 chaves Redis limpas.
  Log SHA256 `0554ddef7b6e8ad3b99fa3a3345afe7b1caba4179ce30794aa3ee8a8519e8712`.
  Não somar rodadas nem
  confundir as fases da seção8 com todo o programa histórico REL00.
- Build/receipt atual **6ed5a6f8**: source
  `1bd05a8de0a8c987196daa01fd7e7460e392268afaa06e44148807ad94eb720f`,
  artifact `a5f2c11100ed5e49f62b911d9c30f54b78f4097ef506eaf79ea353f68cd2e98a`,
  HTML `cd4decbc604dd86593906e1aa35736a759501ff380ecfa77b047c5b20e0d9267`.
  Linux default/conditional6ed **PASS/EXIT0**, janela exclusiva
  19:39:57.594–19:43:18.764UTC, baselineMutationfalse/distRebuildfalse e receipt
  antes/depois idêntico. Orçamento final6ed
  **3/3 PASS** pelo runner requerido: entry93.265/startup112.636/JS215.646/CSS47.450
  bytes Brotli, fontes111.552bytes. Os passesLinux anteriores6cf são históricos.
  Snapshot imutável da conversa:
  `work/wave5-candidate-6ed5a6f8-final/{dist,menu.json}`.
  TABLE **25/25** (quatro intenções presenciais +F5 sem segundoPOST) e order
  **14/14**,16 capturas, zero runtime/cleanup, no mesmo receipt. Foram revisadas
  as22 imagens dessas duas provas; Notice200 App tem mensagem 270px/326px,
  nove palavras inteiras e fechar 88×88 visível. Pares claro/escuro realmente
  diferem; tracking inclui desktop, texto200, forced-colors e total sem itens.
  Manifesto **25/25 estados e pares**, com oito reports no receipt6ed,
  gerado em `ondas/wave5-gallery-manifest.json`; fixture não é homologação externa.
  Foram replays diretos6ed, sem equivalência binária ou relabeling: o build
  incorpora SHA e muda chunks. Reports e22 PNG6cf preservados com hashes em
  work/wave5-order-evidence-6cf3c0c4. Provas78ff/eaf/7d/6cf são históricas.
  Integração canônica PG (etapa52), iniciada em c408/mesma API, aplicou286
  migrations no banco **local descartável**: **143 suítes/1.110 testes PASS**,
  745,99s, teardown confirmado. Etapa53 sequencial: **40 invariantes em40
  chamadas HTTP PASS**, banco descartável removido e17 chaves Redis do namespace
  limpas. São provas locais antecipadas; não somar rodadas parciais para
  declarar o gate53 final PASS. Mapa oficial:
  **1p Acompanhamento, 1q Avaliar, 1r Pedidos, 1s Cupons, 1t Conta, 1u Login**;
  Obrigado é estado extra real. HTTP fixtures não certificam PSP/ledger ou
  ativação de produção.

Fontes de continuação: `ondas/wave5-release-readiness-plan.md`,
`ondas/wave5-dod-matrix.md`, `ondas/wave5-backend-final-handoff.md` e os handoffs
S1–S5/A1–A3. Campos a preencher pela coordenação após prova: **merge;
migração TABLE/strict comprovados; sete deployments;
health/versões/smoke; vigia reetiquetado; desvios aprovados**.
Não transformar os286 diretórios versionados em contagem SQL aplicada. Helper
read-only preparado `work/wave5-schema-postdeploy-readonly.cjs`,21/21 ensaios:
frota/build alinhados isoladamente não bastam; sem logs estritos permanece
INCOMPLETE. Não executado remotamente neste checkpoint.
As cópias versionadas dos helpers e testes estão em
`ondas/release-tools/README.md`; os caminhos Windows são fixos e os48 ensaios
registrados são históricos, sem comprovar execução do rollout.
Último retrato de controle19:44:16UTC: autodeploy dos dois frontends
enabled/canEnable true; API/menu/admin continuam1ed8. Nenhuma pausa, merge ou
promoção executada neste registro. A coordenação fará a rotina autorizada.

---

> Arquivo de passagem de bastão. Uma sessão nova do Claude Code que ler SÓ este
> arquivo consegue continuar a campanha sem a conversa que a originou.
> Escrito em 30/09/2026. Tudo que está aqui foi medido, não suposto — onde algo
> não foi verificado, está escrito "NÃO VERIFICADO".

---

## 0. Como começar a sessão nova (cole isto)

```
Leia C:\Users\Luiz\Documents\GitHub\MaWall\auditoria\loja-app-v5\CONTINUAR-LOJA-APP-V5.md
inteiro e continue pelo checkpoint atual e seção 4. Não recrie branch nem repita
as ondas já implementadas. Preserve o funcionamento do pagamento e revise as
evidências locais, de navegador e de produção separadamente. Há PR #399 aberta;
merge autorizado após validação, sem declarar deploy antes da prova externa.
```

---

## 1. O que o dono pediu (29/09/2026, palavras dele resumidas)

- A loja pública (`restaurant-os/apps/menu`, link `/pedir/:slug`) tem de ficar
  **exatamente como o design** do projeto Claude Design "Aplicativo mobile loja
  pública" (https://claude.ai/design/p/dbe2f226-3016-4c5c-8199-01bfb29220c2).
  Daqui a alguns meses vira app (iOS/Android).
- Tudo que o design mostra e o sistema ainda não tem deve ser **criado de verdade**
  no sistema (backend, dados, configuração), com cada entrada e saída analisada
  para nada quebrar.
- A aba **Configurações → Loja pública** do painel (`restaurant-os/apps/web`) é
  onde o dono configura TUDO da loja; vai crescer muito e pode ser **redesenhada
  por completo** para ficar MUITO fácil, com imagens.
- **Pagamento não pode mudar de modo algum.**
- Qualidade acima de velocidade ("tudo extremamente bem feito", "veja cada detalhe").

## 2. Onde está tudo

| O quê | Onde |
| --- | --- |
| Design aprovado (LEI) | `restaurant-os/docs/mockups/loja-app-v5/Loja App.dc.html` (template linhas 16-1036, script 1037-1408) |
| Índice das 25 telas (1a-1y) | `restaurant-os/docs/mockups/loja-app-v5/Loja App - Telas.dc.html` |
| README dos mockups | `restaurant-os/docs/mockups/loja-app-v5/README.md` |
| Plano revisado (A FONTE) | `auditoria/loja-app-v5/09-plan-v1.md` — §1 inventário design→sistema (127 linhas), §2 superfície de configuração, §3 modelo/rotas, §4 congelamento do pagamento, §5 decisões D1-D31, §6 ondas e posse de arquivos, §7 paredes externas, §8 definição de pronto |
| Relatórios de leitura | `auditoria/loja-app-v5/01..06-*.md` (loja, backend público, admin, domínio, gates/CI, trilho de pagamento) |
| Síntese e críticas | `auditoria/loja-app-v5/07-gap-analysis.md`, `08-critic-*.md` |
| Handoffs/verificações/revisões das ondas feitas | `auditoria/loja-app-v5/ondas/*.md` |
| Roteiros PRONTOS das próximas ondas | `auditoria/loja-app-v5/ondas/wave2-3.workflow.js`, `auditoria/loja-app-v5/ondas/wave4.workflow.js` |
| Memória da campanha | `C:\Users\Luiz\.claude\projects\C--Users-Luiz-Documents-GitHub-MaWall\memory\loja-app-v5-campanha.md` |

**Para reler o design no Claude Design** (se precisar de algo além do que está
versionado): o MCP `DesignSync` exige `/design-login` e não roda headless. A
receita que funcionou: abrir o projeto no navegador interno logado em claude.ai
e, com `javascript_tool` na aba do projeto, chamar
`POST /design/anthropic.omelette.api.v1alpha.OmeletteService/GetFile` com
`content-type: application/json` + `connect-protocol-version: 1` e corpo
`{"projectId":"dbe2f226-3016-4c5c-8199-01bfb29220c2","path":"Loja App.dc.html"}`
(`content` vem em base64). Arquivos do projeto: `Loja App.dc.html`,
`Loja App - Telas.dc.html`, `support.js` (runtime do editor, não é produto),
`Loja Atual.dc.html` (o "antes"), `AppLoja.dc.html` (protótipo superado).

## 3. Estado das ondas

| Onda | Conteúdo | Estado |
| --- | --- | --- |
| 0 | Contratos do cliente (chaves opcionais v5 em `api.ts`/`public-response-schemas.ts`), `publicRequest`, `api-catalog.ts`, 3 folhas CSS vazias (`shop-app/catalog/account.css`), 3 dicionários (`ta`/`tp`/`tu`), `BagBar.tsx` extraído, `customer.ts` v3 (endereços), relógio de boot (S-10), teto de bytes D1 (128/256/96 KiB), allowlist `TENANT_WIDE_ALLOWLIST` no gate de isolamento, **prova de congelamento do pagamento** nos dois lados | FEITA · MESCLADA |
| 1a | 11 modelos novos + 9 estendidos, 7 migrations `20260929100000..160000`, contrato de isolamento v15, retenção LGPD com executores nomeados, capacidades `PUBLIC_CUSTOMER_LOGIN` e `PUBLIC_TABLE` | FEITA · MESCLADA |
| 1a-menores | offboarding revoga sessões; FK de `preferredBranchId`; `RESET` na migration CONCURRENTLY; índice renomeado; sandbox full com login `false` | FEITA · MESCLADA |
| 1b | B1 vitrine/catálogo/config/cupons/agendamento/banners/stories; B2 contas + OTP (WhatsApp/SMS por porta de mensageria), sessões, endereços, `me/orders`, LGPD admin; B3 avaliações, Clube (ganho só em sucesso terminal, resgate com CAS), enriquecimento do `/t/:token` (atrás de D30), mapa estático, consentimento do entregador | FEITA · MESCLADA |
| 1c | Mesa por QR: emissão/rotação do token (admin), admissão só com mesa ABERTA (409), aceite ligando à sessão da mesa, fora do aceite automático | FEITA · MESCLADA (ver §6 para o veredito da verificação) |
| 2 | Loja: S1 casca/navegação/home/overlays; S2 produto/travessa meio a meio/sacola; S3a checkout/cartão; S3b Pix/acompanhamento/avaliar/endereço; integrador I1 | **IMPLEMENTADA/VALIDADA LOCALMENTE** — gate/menu/Linux/galeria6ed verdes; publicação pendente |
| 3 | Loja: S4 pedidos/cupons; S5 conta/perfil local; transporte TABLE, integrador e revisão | **IMPLEMENTADA/VALIDADA LOCALMENTE** — telefone local; loginSMS futuro desligado; galeria6ed completa |
| 4 | Aba "Loja pública" redesenhada, preview/checklist, uploads, banners/stories, Clube, avaliações, cupons, QR, LGPD, campos do cardápio | **IMPLEMENTADA/VALIDADA LOCALMENTE** — handoffs A1–A3, web3.831/gate53PASS; publicação pendente |
| 5 | Gate obrigatório, fases de qualidade/orçamento, evidências, PR #399/desvios, deploy vigiado | **VALIDAÇÃO LOCAL CONCLUÍDA** — merge autorizado; publicação/7 serviços/vigia pendentes |

## 4. Próximo passo (exatamente isto)

1. Conferir checkout, branch, HEAD, worktrees e alterações. Permanecer no checkout
   autoritativo e na `feat/loja-app-v5`; preservar mudanças alheias e evidências.
   Não commitar o `pnpm-lock.yaml` vazio da raiz do Git.
2. Gate obrigatório6ed53/53, Linux2/2 e orçamento3/3 passaram, com PG/Redis
   descartáveis/cleanup e receipts conferidos. Não rerodar apenas pela escrita
   de evidência; produto permanece congelado.
3. TABLE/order6ed estão verdes por replay direto; manifesto25/25 foi gerado.
   Conferir a cópia final em `docs/releases/evidence/loja-app-v5-screens`.
   Preservar pares claro/escuro e variantes. Registrar
   fixture versus PG, PSP e produção. Fechar matriz `wave5-dod-matrix.md` com
   prova ou limite explícito em cada linha.
4. Coordenação revê desvios/pins/bundle, commita por caminho, atualiza PR #399 e
   torna reviewable. Merge já autorizado pelo dono após essa validação; observar
   o control plane antes de publicar. LOGIN/TABLE/CAPTCHA permanecem OFF neste
   corte, sem inferir autorização de uma filial pela flag global.
5. Antes do merge, pausar autodeploy dos dois frontends com baseline/readback
   pelo helper revisado; não presumir ordem automática. API aplica migration
   TABLE e strict antes de promover runtime; consumidores
   usam wait/strict. Acompanhar API + quatro consumidores + menu + painel até
   terminal/identidade esperada. Usar a prova schema/fleet sanitizada antes de
   promover frontends pelo SHA publicado. Registrar IDs, SHAs e timestamps.
6. Conferir health/versões dos dois frontends e API/frota, GETs públicos/negativos
   e pedido de retirada até inbox na rotina autorizada. Fixture não fecha smoke
   externo. Design está selecionada, sem autorização de pedido/cobrança real
   para fechar a evidência; registrar esse limite até rotina explícita.
   Não criar cobrança PSP ou envio SMS implicitamente.
7. Reetiquetar vigia manualmente depois da frota convergir, com roster provado
   pelo helper e tag SHA40 final. Receita PowerShell em
   `ondas/wave5-release-readiness-plan.md`; raiz 404 confirma configuração válida,
   sem substituir métricas/sondas. Fechar prova externa e preencher checkpoint.
8. Se falhar, interromper promoção, preservar logs/DB aditivo/UUIDs e usar rollback
   compatível. Mesa só será ativada após escolha e QR/OPEN/inbox/aceite/F5 reais;
   login SMS e CAPTCHA exigem revisão própria de pré-ativação.

### 4.1 Roteiro original preservado — histórico, não executar novamente

As instruções abaixo eram para o início das ondas 2–5, antes da implementação
atual. São registro da passagem inicial, não o plano de execução vigente.

1. Conferir a árvore: `git -C C:\Users\Luiz\Documents\GitHub\MaWall status`
   (deve estar limpa, só o `pnpm-lock.yaml` vazio de 114 bytes na raiz do git —
   **nunca commitar esse arquivo**). Criar a branch da onda a partir da main:
   `git checkout -b feat/loja-app-v5-ondas-2-3 origin/main`.
2. Conferir o Docker (Postgres/Redis/Kafka): `docker compose ps` em `restaurant-os`.
   Se caiu, pedir ao dono para reiniciar o Docker Desktop (exige elevação).
3. Rodar a onda 2+3 com a ferramenta Workflow:
   `Workflow({ scriptPath: "C:\\Users\\Luiz\\Documents\\GitHub\\MaWall\\auditoria\\loja-app-v5\\ondas\\wave2-3.workflow.js" })`.
   Estrutura: S1 sozinho → S2 ∥ S3a ∥ S3b → I1 → S4 ∥ S5 → I2 (gate + baseline +
   capturas) → revisão de fidelidade ∥ engenharia → fixer. Nunca mais de 3
   agentes pesados ao mesmo tempo.
4. Ao terminar: ler os relatórios (`ondas/wave2-*.md`, `wave3-*.md`), olhar as
   capturas em `restaurant-os/docs/releases/evidence/loja-app-v5-screens/`
   COMPARANDO com o design, commitar por caminho (nunca `git add -A`), abrir PR.
5. Depois, onda 4: `Workflow({ scriptPath: "...\\ondas\\wave4.workflow.js" })`.
6. Depois, onda 5 (ainda sem roteiro — escrever a partir do plano §6 "Wave 5" e §8).
7. **Cada merge na main termina com** (sem Actions, nada disso é automático):
   prova local (§5) → `gh pr merge <n> --squash` → vigiar os 7 serviços na
   Railway até SUCCESS no SHA novo (CLI oficial
   `/c/Users/Luiz/AppData/Roaming/npm/railway deployment list -p e479532f-934b-48c4-a03b-e4fb52b685e2 -e production -s <svc> --json`)
   → re-tag do vigia externo no mesmo SHA (receita na §9) → sondas de
   `version.json` da loja e do painel e `GET /api/health`.

Se a sessão for retomada no MEIO de um workflow, use `resumeFromRunId` (os
agentes concluídos voltam do cache).

## 5. Regras que não se negociam (valem para todo agente)

- **Funcionamento do pagamento protegido e PROVADO.** A interpretação atual do
  dono e os ajustes auxiliares estão no checkpoint acima. `apps/menu/payment-rail-freeze.test.mjs` e
  `services/api/src/public-store/payment-rail-freeze.spec.ts` hasheiam os blocos
  marcados `[freeze:*]`, os arquivos inteiros do trilho e um manifesto de
  `services/api/src/payments/**`. Hash mudou = diff explícito, revisão e provas
  antes de atualizar o pin, sem repin silencioso; não mudar semântica financeira.
  O cartão pode ser RE-VESTIDO (plano §4.2), nunca ter comportamento mudado:
  `seal()` só em `CheckoutScreen.submit`; campos seguros do Mercado Pago nunca
  `display:none`; nenhum input novo com `cc-number/cc-exp/cc-csc`.
- **Isolamento:** toda query Prisma em `services/api/src/public-store/**` leva
  `tenantId` E `branchId` literais; leitura de tenant inteiro só pela
  `TENANT_WIDE_ALLOWLIST` (`scripts/check-public-store-isolation.mjs`).
- **Rotas anônimas novas** entram nos DOIS inventários
  (`route-authentication-contract.spec.ts`, `route-authority-inventory.spec.ts`)
  com `@PublicRoute` de ≥40 caracteres.
- **Loja:** toda folha dentro de UMA `@layer`; zero `!important` nas folhas
  novas; `font-size` só por token; gradiente NUNCA em ancestral de texto (o gate
  de navegador conta contraste não medível); nada de trocar classe por timer;
  toda tela menos a Home é chunk lazy nomeado em `performance-budget.test.mjs`;
  textos pelos dicionários (`t`, `ta`, `tp`, `tu`, `tc`) acessados como
  `dict.secao.chave`.
- **Painel:** zero texto cru em TSX (i18n pt-BR + en-US), só `var(--ros-*)`,
  zero hex em `.ts/.tsx`, rota de configurações < 400 KiB (o `StorefrontPanel`
  vira fronteira lazy).
- **Máquina:** Node portátil na frente do PATH —
  Bash: `export PATH="/c/Users/Luiz/.mawall-toolchain/node-v22.23.3-win-x64:$PATH"`;
  PowerShell: `$env:Path = "C:\Users\Luiz\.mawall-toolchain\node-v22.23.3-win-x64;" + $env:Path`.
  O gate recusa Node 24 (o do sistema). Banco/Redis locais:
  `DATABASE_URL=TEST_DATABASE_URL=postgresql://restaurant:restaurant@127.0.0.1:5432/restaurant_os`,
  `REDIS_URL=redis://127.0.0.1:6379`. Gate de navegador SÓ por PowerShell
  (Git Bash converte LF→CRLF). Nunca `pnpm install`.
- **Git:** agentes nunca fazem `git add`/`commit`; o orquestrador commita por
  caminho ao fim de cada onda. Nada de `git add -A` com agente vivo.
- **NÃO HÁ GITHUB ACTIONS** (dono, 30/09) e o repo não permite auto-merge: o PR
  não recebe check nenhum. Antes de mesclar QUALQUER onda, rodar pelo
  PowerShell `pnpm gate:local -- --required` (53 etapas, ~50 min, inclui os
  ORÇAMENTOS DE LINT da API e do painel — os verificadores da onda 1 não
  rodaram e o gate pegou +200 violações novas) e, se `apps/menu` mudou, os dois
  perfis do gate de navegador da loja (`node ./scripts/check-menu-browser-quality.mjs`
  e `... --include-conditional-online-payment --include-conditional-public-link`).
  Etapa que termina INDETERMINADA por timeout roda de novo sozinha, com a
  máquina livre. Depois: `gh pr merge <n> --squash`, e vigiar a Railway.
- **Railway:** toda mutação termina vigiada até estado terminal, e o dono é
  avisado antes de ver vermelho (memória `ficar-de-olho-no-railway`).

## 6. O que foi mesclado e em que estado a produção ficou

**Registro histórico da primeira publicação, ondas 0/1.** A branch foi retomada
para as ondas 2–5; não apagá-la nem recriar trabalho por uma recomendação antiga
abaixo. Consultar o checkpoint atual para a PR #399 e os estados posteriores.

- PR [LuizDanielOliveira/MaWall#397](https://github.com/LuizDanielOliveira/MaWall/pull/397)
  (branch `feat/loja-app-v5`, commits `350cb905` ondas 0+1a, `85036da2` ondas
  1a-menores+1b+1c e `b829f80f` dívida de lint paga), squash na main em
  **`1ed8e8ad`**; produção inteira nesse SHA desde 30/09 09:09 UTC (§9). A
  branch `feat/loja-app-v5` pode ser apagada; a próxima onda nasce da main.
- **Nada muda para o cliente com este merge.** Login, mesa, avaliações e Clube
  nascem desligados (capacidade de release + configuração da filial com default
  `false`); o payload público só ganhou chaves OPCIONAIS que a loja atual
  ignora; as chaves novas do acompanhamento só saem depois de
  `TRACKING_V5_KEYS_EMIT_AFTER`; as 7 migrations são aditivas.
- Provas do merge: API typecheck, 9.797 unit, 1.094 integração (banco limpo,
  285 migrations), isolamento 0 violações, congelamento 23/23; loja typecheck +
  1.071 testes + contratos de front-end com build hermético.

## 7. Paredes externas (só o dono resolve) e o que o produto faz enquanto isso

**Retrato histórico da fundação.** R2, capacidades, perfil local, SMS futuro e
CAPTCHA tiveram informações/decisões posteriores no checkpoint atual. Não
interpretar "NÃO VERIFICADO" abaixo como ausência atual de uma variável.

| # | Parede | Enquanto não resolve |
| --- | --- | --- |
| W1 | Hospedagem de imagens (R2 + `MEDIA_PUBLIC_BASE_URL` ativos em produção — NÃO VERIFICADO) | uploader desligado com aviso; campos de imagem recusam escrita (regra de origem); loja usa gradiente + iniciais |
| W2 | Provedor de WhatsApp Business (Meta Cloud API, `BLK-META-001`) ou SMS para o código de login | `PUBLIC_CUSTOMER_LOGIN` resolve `false`: sem login, sem Clube, aba "Conta" mostra a conta do aparelho |
| W3 | Captcha de produção (`PUBLIC_CHECKOUT_CAPTCHA_*`) — NÃO VERIFICADO | login continua desligado mesmo com W2 |
| W4 | `MAPBOX_PUBLIC_TOKEN` (pk.*) restrito por URL | sem mapa no acompanhamento; entregador aparece sem mapa |
| W5 | `PUBLIC_COUPON=true` | sem lista de cupons nem pop-up de boas-vindas |
| W6 | `PUBLIC_CUSTOMER_LOGIN` e `PUBLIC_TABLE` nos 5 serviços | FEITO em 30/09 com valor `false` (ver §9) — virar `true` só quando W2+W3 (login) / fluxo de mesa na loja (onda 2) + W8 existirem |
| W10 | (ver acima) | FEITO em 30/09: `PUBLIC_STORE_IP_HASH_SALT` aleatório de 64 hex na API |
| W7 | Consentimento de cada entregador (portal) | nome/veículo do entregador nunca aparecem |
| W8 | `PUBLIC_TABLE=true` + mesa aberta pelo garçom + QR impresso | pedido na mesa recusado (409) |
| W9 | Texto novo do aviso de privacidade (nomeia provedor de mensagens e Mapbox) | login não pode ser ligado |
| W10 | `PUBLIC_STORE_IP_HASH_SALT` | cai no segredo do keyring com aviso no boot |
| W11 | Aprovação escrita do dono: D1 (teto de bytes), D24 (allowlist), lista de desvios | onda 5 não fecha sem isso |
| W12 | Push (VAPID + service worker) | fora da campanha; banner dentro do app |
| D30 | `TRACKING_V5_KEYS_EMIT_AFTER` (data ISO ≥ 24 h após o deploy da loja que aceita as chaves novas) | acompanhamento sem as chaves novas (fail-closed) |

## 8. Decisões assumidas em nome do dono (a confirmar na PR final)

D1 teto de bytes da loja 128/256/96 KiB durante a campanha (reaperta no fim);
OTP de 6 dígitos (o design mostra 4); cartão salvo, "Prefiro pagar com Pix",
toggles de notificação e PWA/manifest FORA (trilho congelado / sem provedor);
Clube só existe com login; mapa só com token Mapbox e só durante "saiu para
entrega", sem o ponto do cliente; token da mesa no fragmento `#mesa=`; chaves
novas do acompanhamento só após `TRACKING_V5_KEYS_EMIT_AFTER`; nomes de arquivo
da loja preservados (os testes de contrato leem por nome); a lista completa de
desvios visuais está no plano §5 "Open questions (4)".

## 9. Registro desta sessão (30/09)

**Sessão original, anterior à continuação atual.** A receita vigente do vigia
está em `ondas/wave5-release-readiness-plan.md`: o emitter imprime tabela,
enquanto a linha compacta é extraída pelo helper ou GITHUB_OUTPUT. Não usar a
tabela como valor de WATCHDOG_RELEASE_ROSTER.

**Variáveis criadas na Railway** (projeto `zoological-energy`
`e479532f-934b-48c4-a03b-e4fb52b685e2`, ambiente `production`), todas com
`--skip-deploys` (nenhum serviço reiniciou; o deploy do merge as carrega):

| Serviço | Variáveis |
| --- | --- |
| `intelligent-charm` (API) | `PUBLIC_CUSTOMER_LOGIN=false`, `PUBLIC_TABLE=false`, `TRACKING_V5_KEYS_EMIT_AFTER=2026-10-02T00:00:00Z`, `PUBLIC_STORE_IP_HASH_SALT` (64 hex aleatório, nunca exibido) |
| `restaurant-os-worker`, `restaurant-os-worker-outbound`, `restaurant-os-worker-analytics`, `restaurant-os-kafka-consumer` | `PUBLIC_CUSTOMER_LOGIN=false`, `PUBLIC_TABLE=false` |

`TRACKING_V5_KEYS_EMIT_AFTER` foi fixada ≥24 h depois do deploy da loja de
30/09 (regra D30). **Se algum deploy futuro da loja alargar de novo os
`allowedKeys` do `/t/:token`, empurre essa data para ≥24 h depois dele.**

**Prova do pré-deploy com as variáveis REAIS contra o código novo** (feita
antes do merge; nenhum valor impresso): `PRODUCTION_DEPLOY_PREFLIGHT_OK` em
api/worker×3/consumer; o controle SEM as duas variáveis reprova com
`RELEASE_CAPABILITY_REQUIRED`. Receita (Git Bash, na pasta `restaurant-os`):
leia as variáveis com o CLI OFICIAL
(`/c/Users/Luiz/AppData/Roaming/npm/railway variables -p <proj> -e production -s <svc> --kv`),
passe por stdin a um script Node que monta o `env` + as variáveis de papel do
`railway.json` + `RAILWAY_GIT_COMMIT_SHA=<sha>` e roda
`services/api/src/config/production-deploy-preflight.ts <perfil>` com o CLI real
do tsx (`node_modules/.pnpm/tsx@4.23.13/node_modules/tsx/dist/cli.mjs`).
**Armadilha medida:** com o Node portátil na frente do PATH, `npx railway`
resolve OUTRO pacote npm chamado `railway` (uma ferramenta de IaC) — o
`railway run` "vira" `plan` e o `railway variables` trava. Use sempre o
caminho do CLI oficial.

**Produção antes do merge:** os 7 serviços (API, 4 workers, `storefront`,
`MaWall`) em `df8bfda7`, todos SUCCESS.

**Prova local antes do merge** (sem Actions; árvore `b829f80f`): `gate:local --required`
50/53 de primeira; o orçamento de lint da API estava estourado pela dívida nova
das ondas 1b/1c (+~200) — pago sem `eslint-disable` e tetos apertados
(240→238, 294→285, 161→155); o teste irmão do gate de isolamento cobrava a
allowlist vazia da onda 0 — reescrito para o contrato de cada entrada; o lint
de workflows TRAVA nesta máquina com o shellcheck do WinGet (sem ele passa
em 0 s; nenhum workflow mudou). Depois: API 9.797/9.797, recovery 790/790,
gate de navegador da loja `passed` nos dois perfis do CI.

**Merge:** PR #397 mesclado por squash em **`1ed8e8ad`** (30/09 ~08:55 UTC).

**Deploy vigiado até o estado terminal (30/09):** os 7 serviços em SUCCESS no
`1ed8e8ad` às 09:09 UTC — `storefront` 08:58, `intelligent-charm` (API, com o
pré-deploy que roda `db:migrate:deploy` das 7 migrations novas),
`restaurant-os-worker`, `-worker-outbound`, `-worker-analytics`,
`-kafka-consumer` e `MaWall` (painel). Sondas: `GET /api/health` → `ok`;
`https://pedir.mawall.com.br/version.json` e
`https://restaurant-os.up.railway.app/version.json` → `commit 1ed8e8ad…`.
**Vigia re-marcado** em `1ed8e8ad` às 09:09:48 UTC (versão `26d4fee5`), raiz
responde `404` (sondando). O deploy da loja que alargou os `allowedKeys` saiu
às 08:58 UTC de 30/09; `TRACKING_V5_KEYS_EMIT_AFTER=2026-10-02T00:00:00Z` fica
~39 h depois (D30 cumprida).

**Vigia externo (worker Cloudflare `mawall-external-watchdog`) estava
DESALINHADO desde 23/09** (tag `5d627692`): o re-tag automático é o workflow
`watchdog-release-tag.yml`, que é do GitHub Actions — e o repo não roda
Actions. Todo merge agora exige o re-tag MANUAL (README do vigia,
"Re-sincronizacao manual"), depois que a frota convergir:
`cd restaurant-os/services/external-watchdog && RELEASE_SHA=<sha> node ./scripts/emit-release-roster.mjs`
e `pnpm exec wrangler deploy --tag <sha> --var "WATCHDOG_RELEASE_ROSTER:<linha impressa>"`
(o `wrangler.jsonc` tem `keep_vars: true`, as vars do R2 ficam); prova =
`curl https://mawall-external-watchdog.tisoudrop.workers.dev/` devolver `404`
(503 = etiqueta inválida). O `wrangler` já está logado (tisoudrop@gmail.com).

## 10. Pendências técnicas conhecidas (não bloqueiam a onda 2)

**Atualização:** a lista abaixo preserva achados históricos. Reemissão/CAS de OTP,
teto global HMAC/Redis, teto atômico de endereços e autoridade `tenant.manage`
foram corrigidos em `082d3d17` com testes reais PG/Redis, descritos em
`ondas/wave2-backend-readiness-handoff.md`. Demais itens só se encerram com a
respectiva prova; não tratar essa lista antiga como estado atual de todas as
costuras.

1. `TRACKING_V5_KEYS_EMIT_AFTER`, `MESSAGING_WHATSAPP_*`, `STORE_CUSTOMER_ANONYMIZE_*`
   são lidas com default, fora do `env.schema.ts` — declarar quando ligar cada uma.
2. Menores da revisão da 1b não tratados: teto global de OTP por telefone entre
   redes; trava do teto de 5 endereços sob PUT paralelo; índice
   `(tenantId, branchId, sourceIpHash, createdAt)` em `PublicOrderTicket` (exige
   migration nova CONCURRENTLY); `Tenant.publicNetworkName` gravável com
   `branch.manage` (deveria ser `tenant.manage`); `thanksPoints` revela vínculo
   com o Clube a quem tem o link encaminhado.
3. Alerta `PUBLIC_TRACKING_MAP_CAP_REACHED` sem cópia no painel (onda 4).
4. Tela do portal do entregador para o consentimento (onda 3 · S4 já prevê).
5. `scripts/report-storefront-image-origins.mjs` não rodado em produção (exige
   autorização do dono).
6. Aviso do `prisma generate` sobre `onDelete: SetNull` com `tenantId` obrigatório
   na relação composta de `preferredBranchId` — inofensivo (o SQL usa
   `ON DELETE SET NULL ("preferredBranchId")`), aceito.
