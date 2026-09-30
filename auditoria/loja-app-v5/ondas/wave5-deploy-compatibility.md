# Ordem de deploy: API antes das duas interfaces

## Checkpoint pós-publicação — 30/09/2026

**Publicação verificada no perímetro dos recibos abaixo.** O histórico pré-publicação permanece em seção separada; seus próximos passos antigos não são a rotina vigente.

| Identidade | SHA/horário |
| --- | --- |
| Runtime publicado pela PR #399 | `0d60a20c9147c9fb24380073a712cc6f950fbd70` |
| Merge da PR [#399](https://github.com/LuizDanielOliveira/MaWall/pull/399) | 2026-09-30T19:53:33Z |
| Candidato do gate e navegador locais | `6ed5a6f84db184ff1bff6c9c0775bbbb0b89a7cd` |
| Commit das evidências antes do merge | `71779e3aa8c8fbbc54a23deb130d749d9bef7bbb` |

A prova de origem distingue código validado, evidências e publicação: a árvore do head de evidências e a do merge coincidiram; o delta após o candidato foi de auditoria/evidências. Não se afirma equivalência binária entre builds: o SHA publicado muda nomes de chunks. A normalização CRLF→LF de nove textos e os atributos EOL ficaram restritos às duas pastas de evidência; hashes/bytes do índice foram revistos, sem mudar produto.

- Sete deployments **SUCCESS** no runtime exato, observado em 2026-09-30T20:22:45.951Z: [deployments.json](release-publication/0d60a20c/deployments.json).
- Cinco processos com configuração/strict e frota alinhados, coleta concluída em 2026-09-30T20:17:15.095Z: [schema-fleet.json](release-publication/0d60a20c/schema-fleet.json). Migration `20260930100000_contexto_duravel_do_pedido_na_mesa`, checksum e coluna/FK/CHECK foram verificados pelos stricts da fonte publicada. **286 é a contagem de diretórios versionados, não um COUNT SQL**; a frota isolada não substituiu os logs.
- Autodeploy original dos dois frontends restaurado em 2026-09-30T20:18:12.563Z. O recibo registrou **BUILDING naquele momento**; SUCCESS veio da consulta posterior, com o mesmo serviceId/deploymentId/SHA. Não foi repetida a restauração para fabricar sucesso: [frontend-autodeploy.json](release-publication/0d60a20c/frontend-autodeploy.json).
- Health público e versões da API/loja/painel, mais GETs e negativas de Design: [public-health.json](release-publication/0d60a20c/public-health.json) e [public-design.json](release-publication/0d60a20c/public-design.json).
- Vigia retag pela coordenação em 20:23:35 UTC, versão 2aa42530; as quatro sondas e first-seen pós-retag foram confirmados em 2026-09-30T20:31:04.745Z: [watchdog.json](release-publication/0d60a20c/watchdog.json). Raiz404 ou somente API/fleet não foram usados como conclusão da vitrine.
- Smoke **da loja pública**, produção, sessão anônima, sem fixtures e sem mutações de pedido/configuração, em 2026-09-30T20:38:23.118Z: [public-storefront-smoke.json](release-publication/0d60a20c/public-storefront-smoke.json). Telemetria automática de terceiros é distinta de operações de negócio. Painel real tem prova de version GET; seu funcional administrativo continua local com fixtures, sem alegar administração autenticada em produção.
- Fechamento do perímetro: [publication.json](release-publication/0d60a20c/publication.json), [source-identity.json](release-publication/0d60a20c/source-identity.json) e manifest. Nenhum recibo certifica pedido/cobrança/OTP real.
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

---

## Histórico pré-publicação preservado — não usar como estado ou roteiro atual

O conteúdo abaixo é o retrato anterior à publicação da PR399. Termos como “pendente”, “não executado”, HEAD6ed, produção1ed8 e próximo merge referem-se àquela data. As reprovações e limites locais foram preservados sem relabelar recibos. O helper atual tem29 casos (conjunto56), enquanto21/48 abaixo eram os números anteriores à correção do envelope Railway.

30/09/2026. Leitura de compatibilidade iniciou após1e8 e permanece aplicável ao
HEAD e snapshot6ed5a6f8 (mudanças seguintes de apresentação e baseline
não mudaram o contrato)
e ao blob publicado
`1ed8e8ad70f7c13091f41eefaf48fb2361e0a96a`. Nenhum POST de pedido, cobrança,
mutação Railway ou consulta de dado privado foi usado nesta revisão.
As últimas correções UI foram verificadas. Receipt6ed:
source `1bd05a8de0a8c987196daa01fd7e7460e392268afaa06e44148807ad94eb720f`,
artifact `a5f2c11100ed5e49f62b911d9c30f54b78f4097ef506eaf79ea353f68cd2e98a`.
Único delta6ed é a baseline LF token-adoption, atualizada pelo comando padrão
após rodada4 falhar22; revisão independente/EOL4PASS. Build incorporaSHA e muda
chunks: App TABLE25/order14 foram repetidos diretamente6ed, sem equivalência
binária/relabeling. Gate5 obrigatório6ed PASS53/53 em32,2min, orçamento3/3
e galeria25/25 locais verdes. Linux6ed default/conditional PASS/EXIT0,
19:39:57.594–19:43:18.764UTC, receipt antes/depois igual, sem rebuild ou baseline
mutation; publicação
pendente. Esta matriz conserva o contrato de transporte; Linux6cf é histórico.

## Compatibilidade durante a janela

| Caminho do menu novo contra API1ed8 | Resultado concreto e limite |
|---|---|
| Store/menu/status/session e cotação guest | Contratos existentes. Novos campos opcionais ausentes não impedem carregar nem constituem falha de pagamento. `store.captcha` ausente é aceito pelo parser; CAPTCHA continua sem env. |
| POST guest PICKUP/DELIVERY | App continua criando snapshot legado, sem `orderProtocol`, `accountRef` ou `tableContextRef`. Usa o mesmo endpoint, Idempotency-Key, seal do cartão e envelope. Não há header de protocolo novo nesse caminho. Política e provider financeiros permanecem os existentes. Leitura de código, não nova cobrança real. |
| GET tracking com `?view=v5` | Controller1ed8 não declara/valida query e a ignora. Antes D30 retorna as13chaves históricas, aceitas pelo parser novo. Jornada/pagamento/QR antigos continuam; itens/courier/mapa/tableLabel v5 podem faltar temporariamente. Ausência opcional não é pagamento quebrado. |
| Avaliação | POST já existe no1ed8, mas GET `/s/:slug/t/:token/review` ainda NÃO existe. Tracking/Rate novos dependem GET para janela e recuperação. Em filial com reviews ligada, a API velha404 deixa CTA/formulário indisponível com mensagem; não inventa eligibility nem repete POST. Não há equivalência funcional plena. |
| TABLE v5 | Resolve opt-in/contextRef, marcador de protocolo, recibo readonly e binding durável são novos. API velha não implementa esse contrato. PUBLIC_TABLE=false impede novas execuções atuais; não torna API velha compatível com journal v5 de piloto já aberto. |
| Conta sincronizada | Contexto autenticado/accountRef v5 e regras novas exigem API atualizada. PUBLIC_CUSTOMER_LOGIN=false e telefone local não emitem esse comando; nenhum telefone vira autenticação. |
| CORS | `api.bootstrap.ts`/`security/browser-origin-policy.ts` não mudaram desde1ed8. CORS reflete headers pedidos pela lib, sem allowlist fixa. Header novo só participa transporte explícito TABLE/v5. Prova HTTP dirigida do novo backend inclui Authorization, Content-Type, Idempotency-Key e X-Public-Order-Protocol; não confundir com equivalência de controllers antigos. |
| API nova com interface antiga | Campos Store opcionais são ignorados. GETtracking sem opt-in conserva D30 global. CAPTCHA/LOGIN/TABLE permanecem off nesta publicação. O limite já reproduzido de aba antiga+403/429 sobre comando v5 permanece pré-requisito de ativação futura; não foi declarado resolvido. |

Fontes: `apps/menu/src/App.tsx` criação do snapshot guest e dispatcher TABLE;
`api.ts:1499–1523`; `public-response-schemas.ts:334`; `api-review.ts:19`;
`screens/TrackingScreen.tsx` e `RateScreen.tsx`; blob1ed8 de
`public-store.controller.ts` e `reviews/public-review.controller.ts` (sóPOST).
Reviews é flag **da filial**, não uma nova variável global PUBLIC_REVIEWS:
`public-store-vitrine.service.ts` publica `settings.publicReviewsEnabled`.
Não inferir todas as filiais pelo GET do slugDesign.

Portanto, guest permanece operacional no intervalo, mas promover a interface
antes da API não entrega todas as funções novas. A ordem recomendada é
controlável: segurar os dois frontends, deixar API migrar e ficar saudável no
SHA do merge, depois promover as interfaces pelo mesmo SHA.

## Controle suportado e configuração real

Documentação oficial confirma [toggle sem desconectar repo](https://railway.com/changelog/2026-05-01-undoable-deletes)
e [autodeploy/manual deploy](https://docs.railway.com/deployments/github-autodeploys).
O [CLI api](https://docs.railway.com/cli/api) consulta introspecção viva.
O [DeployV2 com commitSha](https://docs.railway.com/integrations/api/manage-services)
valida o SHA no repositório conectado; redeploy simples usa commit anterior.

Introspecção autenticada confirmou:

```graphql
query($environmentId:String!,$projectId:String!,$serviceId:String!){
  serviceInstanceAutoDeployStatus(environmentId:$environmentId,
    projectId:$projectId,serviceId:$serviceId){enabled canEnable reason}
}
mutation($input:ServiceInstanceAutoDeployUpdateInput!){
  serviceInstanceAutoDeployUpdate(input:$input){enabled}
}
mutation($serviceId:String!,$environmentId:String!,$commitSha:String!){
  serviceInstanceDeployV2(serviceId:$serviceId,environmentId:$environmentId,
    commitSha:$commitSha)
}
```

Input do toggle contém **somente** enabled, environmentId, projectId e serviceId.
Leituras16:15–16:17UTC em `work/wave5-autodeploy-readonly.json` e report do helper:

| Serviço | Identidade | Estado de autodeploy | Repo/branch/checkSuites |
|---|---|---|---|
| storefront |4e203a13-c1c7-4b64-b9b1-a6a7c51ae156|enabled=true,canEnable=true|LuizDanielOliveira/MaWall,main,false|
| MaWall |8d45bc0e-6c3e-4b72-94f0-333180698999|enabled=true,canEnable=true|LuizDanielOliveira/MaWall,main,false|

Projeto `e479532f-934b-48c4-a03b-e4fb52b685e2`, production
`462e1f50-6a07-4673-8e63-d3251d91eb78`, ambos rootDirectory `/restaurant-os`.
Configs atuais menu `/restaurant-os/deploy/railway/menu/railway.json` e admin
`/restaurant-os/railway.json`. Os dois continuam SUCCESS1ed8, não candidato.
Nenhuma variável, token ou log de produção foi persistido nessa captura.
Readonly renovado19:44:16UTC: ambos enabled/canEnable true;
API/storefront/painel continuam1ed8. Pausa, merge e promoção ainda não
executados neste registro; a coordenação executará a sequência autorizada.

## Helper preparado; nenhuma mutação executada por este agente

`work/wave5-frontend-rollout.cjs` tem default **read-status**. Operações explícitas:
Há cópias versionadas dos helpers e testes em `release-tools/README.md`,
byte a byte, com caminhos Windows fixos/defaults e48 ensaios históricos.
Esta cópia não executa pause/deploy/restore nem renova a evidência externa.

1. `read-status`: valida projeto, ambiente, IDs/nome/repo e qualquer trigger
   retornado. Enabled exige um trigger main; disabled pode legitimamente
   retornar zero sem exigir baseline para leitura. Publica whitelist; não
   grava baseline nem muda config.
2. `pause-frontends`: salva baseline com `flag:'wx'` antes da primeira escrita;
   não sobrescreve uma baseline existente. Desliga apenas os dois enabled
   atuais, confirma readback false. Se erro, interrompe; não tenta compensação
   automática. Uma primeira pausa pode ter sido concluída quando a segunda
   falhar; report after mostra o estado observado.
   Não há prova sem escrita de que o toggle preserve a linha deploymentTriggers:
   readback/restore aceitam zero quando disabled **e** baseline anterior provou
   trigger main/repo/IDs exatos. Não ignoram trigger estrangeiro retornado.
   Pause inicial com zero trigger e sem baseline comprovada recusa mutação;
   read-status desse estado continua legítimo e readonly.
3. `deploy-frontends <SHA40>`: exige ambos paused, baseline válida, SHA igual
   ao **origin/main local atualizado**, API deploymentSUCCESS noSHA e
   `/api/health/ready`200+statusok e `/api/health/version`200+commitSHA. METRICS_TOKEN
   chega só em RAM por env do processo; nunca entra no report. Solicita
   DeployV2 de cada serviço, guarda IDs/timestamps. Resultado significa
   **REQUESTED, não SUCCESS**. Timeout não prova ausência do deploy; não há
   retry automático de mutation.
4. `restore-frontends`: restaura o enabled **original de cada serviço**,
   incluindo originalmente false, e confere readback. Não muda branch,
   checkSuites, rootDirectory, configFile, variáveis ou repositório.

Coordenação exclusiva é necessária: GraphQLtoggle não fornece CAS de versão.
Readback/version prova o processo consultado; os sete deployments/fleet e smoke
final continuam obrigatórios para afirmar convergência, sem assumir ordem
automática pelo merge.

Ordem da root após gate: read-status → pause-frontends/readback → merge autorizado
→ `git fetch origin main` → API migration TABLE+strict+health/versionSHA →
cinco backend SUCCESS+fleet/logs estritos pelo helper fechado →
deploy-frontendsSHA → sete SUCCESS/health/version/smoke → restore-frontends/readback
→ retag vigia. Se API falhar, não promover frontends; conservar runtime antigo
e DB aditivo. Se uma mutação ficar incerta, consultar status/deployments antes
de nova decisão. Não reexecutar deploy às cegas.

Preparação verificada: syntaxPASS; **12/12 testes locais** do helper com CLI/HTTP
simulados provaram default readonly, restauração de false, timeout parcial sem
retry, identidade errada, baseline immutable, SHA/API antigos, token ausente,
health/version divergente, disabled/zero-trigger sem baseline em leitura,
pausa→zero-trigger→promoção/restauração com baseline válida e rejeição de trigger
estrangeiro mesmo paused, além de IDs solicitados sem falsa declaração SUCCESS.
`read-status` real PASS16:17UTC, **zero mutations**. Os testes não executaram
mutação Railway nem provaram a pausa/restauração externa, reservadas à root.

Complementos preparados em work: `wave5-frontend-deploy-with-metrics.cjs`
(7 ensaios) captura METRICS_TOKEN da API somente em RAM/childenv e não persiste
logs brutos; resultado remoto incerto registra `mutations:null`, não zero.
`wave5-schema-postdeploy-readonly.cjs` (21 ensaios) requer cinco deployments
noSHA alvo, manifests dedicados, fleet fresca e logs dos preflights estritos.
Default sem rede; nenhumread-status desse helper executado remotamente aqui.
Head/fingerprint da frota vêm do build-info e não são contagem SQL;286 são
diretórios versionados, `databaseTotalMigrationCount:null`. Logs insuficientes
mantêm INCOMPLETE. Gate53/53 do HEAD6ed passou; publicação/convergência ainda
pendentes e não são demonstradas pelo gate local.
Preflight env renovado19:13:11UTC: cinco processos PASS para candidato6ed
proposto em RAM, zero mutações e nenhuma consulta DB; não equivale a API nova
com migration/health/frota publicada.
