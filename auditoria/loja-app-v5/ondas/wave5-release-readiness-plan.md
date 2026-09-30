# Loja App v5 — ordem de publicação e limites verificáveis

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

30/09/2026. Checkout autoritativo `C:/Users/Luiz/Documents/GitHub/MaWall`, branch
`feat/loja-app-v5`, HEAD **6ed5a6f84db184ff1bff6c9c0775bbbb0b89a7cd**.
Snapshot de navegador **6ed5a6f84db184ff1bff6c9c0775bbbb0b89a7cd** preservado.
Único delta6ed: baseline token-adoption LF, sem produto. Build incorpora SHA
e muda chunks; as provasApp foram repetidas diretamente, sem equivalência
binária ou relabeling. Reports6cf preservados como histórico.
As últimas correções UI de botões auxiliares do checkout e feedback de upload
foram verificadas; as evidências7d anteriores são históricas.
É plano/inventário, não certificação de produção. O build 6ed tem source
`1bd05a8de0a8c987196daa01fd7e7460e392268afaa06e44148807ad94eb720f` e artifact
`a5f2c11100ed5e49f62b911d9c30f54b78f4097ef506eaf79ea353f68cd2e98a`, HTML
`cd4decbc604dd86593906e1aa35736a759501ff380ecfa77b047c5b20e0d9267`.
Dois perfis Linux6cf anteriores PASS são históricos; perfisLinux6ed PASS/EXIT0,
janelaquiet19:39:57.594–19:43:18.764UTC, receipt antes/depois igual e nenhuma
mutação de baseline/rebuild. Orçamento6ed3/3 PASS; bytesBrotli entry93.265/startup112.636,
JS215.646/CSS47.450; fontes111.552bytes. Snapshot
`work/wave5-candidate-6ed5a6f8-final`. App TABLE
25/25 e order 14/14 PASS no mesmo receipt,22 imagens revisadas, zero runtime/cleanup;
Notice200 preserva palavras inteiras e fechar alcançável. Manifesto25/25 estados
e pares gerado no receipt6ed. **Gate53 final PASS53/53, Linux2/2 PASS**;
merge/deploy novo não comprovados aqui.
Inventários de variáveis14:34 UTC/domínios14:41 UTC e PG/CA são retratos separados.
Este agente não mudou Railway, enviou SMS ou criou pedido/cobrança de produção.

Histórico preservado: rodada1 em68730962 passou API9.961/lint880, falhou37 em
cinco contratos admin corrigidos ed7b59fa. Rodada2 passou1–46, API9.961/web3.828,
falhou47 em expectativa antiga ProductCard (28focados corrigidos); rerunmenu
1.214/1.214/navegação PASS. Checkpoints1e8/be8/c66/eaf e probes78ff são históricos.
Rodada3 eaf parou31 por decisão da root após30/53 verdes: Notification 200%
visualmente ilegível, corrigida sem mudar ação/timer. Fonte dirigida12/12 e
App 6ed fecharam a correção; eaf24arquivos preservados em work. Checkout layout
final da writer8/8/292, revisão independente sem novo achado financeiro/cleanup.
API permanece idêntica à prova52/53 antecipada.
Etapa52 antecipada pelo runner canônico em localhost aplicou286 migrations:
143 suítes/1.110 testes PASS em745,99s e banco descartável removido. Etapa53
sequencial PASS:40 invariantes/40 HTTP reais,17 chaves Redis do namespace limpas
e banco próprio removido (SELECT posterior confirmou inexistência).
Logs work/wave5-integration-canonical.log e work/wave5-fresh-account-canonical.log.
Rodada4 em6cf falhou22 por baselineLF404563!=404746 (183bytes styles.css).
Root fez atualização padrão da baseline, sem allow-regression/teto adicional;
EOL4/4 PASS e revisão independente. Nenhuma URL de produção foi usada.
Gate53 final6ed **PASS53/53 em32,2min**, HEAD antes/depois6ed; summary
`work/wave5-gate-final-5.json` registrado19:39:28UTC. API713suítes/9.961testes,
web3.831/menu1.218, integração143/1.110, conta nova40/40 e17Redis limpas.
SHA256 do log `0554ddef7b6e8ad3b99fa3a3345afe7b1caba4179ce30794aa3ee8a8519e8712`.
Resultados antecipados permanecem separados; o passfinal veio desta rodada.

## Decisões vigentes

Ordem API→frontends agora tem mecanismo concreto em
`wave5-deploy-compatibility.md` e `work/wave5-frontend-rollout.cjs`:
toggle de autodeploy sem desconectar repo, baseline/readback e promoção
DeployV2 peloSHA. Leitura real16:17UTC confirmou os dois enabled/canEnable true,
repo/main/checkSuitesfalse. Default readonly e12 testes locais passaram; nenhuma
mutation executada pelo agente. Guest funciona contraAPI1ed8, mas GETreview e
transporteTABLE novos não são equivalentes; não atribuir falta opcional v5 a
falha financeira. Root fará a pausa apenas depois do gate, antes do merge.
Helpers/testes têm cópias versionadas byte a byte em
`release-tools/README.md`:48 ensaios históricos, defaults read/dry e caminhos
Windows fixos; não são novas execuções remotas nem ferramentas portáveis.
Readonly renovado19:44:16UTC: ambos autodeploy enabled/canEnable true,
API/menu/admin ainda1ed8; pausa/merge/promoção não executados neste retrato.

- Telefone informado identifica **perfil local do aparelho**. Não emite sessão verificada, não busca conta por telefone e não abre saldo/endereço/histórico privado. SMS real permanece adiado por decisão humana; `PUBLIC_CUSTOMER_LOGIN=false` nos cinco processos API.
- CAPTCHA global permanece **OFF** neste corte. A root preparou o widget `MaWall Loja Publica - Checkout v5`, managed/no_clearance, nos hosts `pedir.mawall.com.br` e `storefront-production-aa20.up.railway.app`; evidência `work/turnstile-widget-prepared.json`. Nenhuma variável Railway foi instalada. Widget preparado não é prova externa de siteverify.
- Pagamento existente continua disponível com o antifraude atual. Ajustes auxiliares revisados estão em `wave2-payment-continuity-adjustment.md` e `wave2-payment-table-captcha-adjustment.md`; não há nova política financeira, provedor, cobrança, arredondamento ou CVV/PAN no journal.
- `PUBLIC_TABLE=true` pode liberar a configuração administrativa; não basta para admitir pedido. Também são necessários `BranchSettings.publicOrderAcceptsTable=true`, QR válido, sessão da mesa OPEN e política presencial válida. A escolha de cada filial permanece explícita.

## Evidências que podem ser reproduzidas

| Artefato | O que mede | O que não mede |
| --- | --- | --- |
| `wave5-gate-plan.json` | AST do runner: 51 etapas básicas + 2 obrigatórias de PG/Redis, 53 no total; comandos/cwd/linhas preservados | Nenhuma etapa executada por esse inventário |
| `wave5-railway-readonly.json` | Sete serviços, flags e presença das chaves exatas lidas pelo código; valores secretos só em RAM | Valores/igualdade de segredos, sucesso de upload, restrição Mapbox ou novo deployment |
| `wave5-storefront-domains-readonly.json` | Dois hosts publicados pelo `railway domain list`, leitura pura | DNS/TLS/clientes reais |
| `wave5-preflight-typecheck.json` | TypeScript dirigido dos seis arquivos e dependências importadas, errors vazio | Full build/lint/API/prod |
| `wave2-transport-handoff.md` | Unidades e PG descartável real, inclusive 38 testes finais de presença/QR/Account→Session/CORS | PSP real, ativação Railway |
| `wave2-table-tracking-browser-probe.json` | App compilado, quatro POSTs presenciais reais do cliente, UUID, quatro F5 somente leitura, rótulo TABLE e opt-in v5 | Backend HTTP é fixture; não é PG/PSP/produção |
| `wave3-final-order-app-probe.json` | App compilado, estado de tracking/avaliação/Obrigado/pedidos/cupons com transporte HTTP real do navegador | Fixture declarada, sem liquidação/redemption real nem autenticação por telefone |
| `work/wave5-schema-postdeploy-readonly.cjs` | Helper preparado: target origin/main, cinco deployments/fleet e whitelist de logs estritos;21 ensaios, default sem rede | Não executado remotamente; head/fingerprint vêm do build-info,286não é contagem SQL; sem logs => INCOMPLETE |
| `work/wave5-watchdog-state-readonly.cjs` | Helper preparado: chaves KV exatas e projeção fase/SHA/horário;8 ensaios, default dry-plan | Não retag/alerta/cron real; somente leitura autorizada após publicação |

O último inventário de deployments observou os sete serviços em SUCCESS no SHA `1ed8e8ad70f7c13091f41eefaf48fb2361e0a96a`; o commit de documentação seguinte foi SKIPPED. Isso não publica nem certifica o candidato novo. A root deve substituir esse retrato por sete deployments terminais no SHA final depois do merge.

## Banco e concorrência: pré-requisito antes de qualquer consumidor novo

Há **286 diretórios de migrations** no checkout observado, incluindo `20260930100000_contexto_duravel_do_pedido_na_mesa`, e não 287. Essa é a contagem de arquivos locais; não afirma quantas migrations já estão aplicadas em produção.

Essa migration adiciona `PublicOrderTicket.tableSessionId` nullable, CHECK `tableSessionId IS NULL OR (tableId IS NOT NULL AND channel = 'DINE_IN')` e FK composta `(tenantId, branchId, tableSessionId)` para a sessão, RESTRICT ao apagar e CASCADE ao atualizar. Não altera quantia ou pagamento. Coluna precisa existir mesmo com TABLE desligado: Prisma pode selecioná-la no retorno padrão de tickets criados em outros modos.

`services/api/src/database/onda3-schema-preflight.ts:178,321,915,923` passa a exigir checksum LF `f2a62c1e734911910b231b58b7bea2bbbfc8406537fd3b019c4c0c6cb2c22373`, coluna, FK escopada e CHECK validados. As 29 unidades do preflight demonstram ausência/shape errado/constraint não validada recusados. Os 13 testes do opt-in tracking demonstram D30 legado e projeção v5 atual. Total dirigido **42/42**, typecheck e lint dos seis arquivos verdes. A prova de catálogo PG real completo pertence ao gate de integração, não a esses mocks de catalog rows.

Os manifests atuais já têm a ordem necessária:

1. `deploy/railway/api/railway.json:20`: preflight de ambiente → onda2c pre → `db:migrate:deploy` → onda2c strict → onda3 strict; start também exige os stricts.
2. `deploy/railway/{worker,worker-outbound,worker-analytics,kafka-consumer}/railway.json:20`: papel/lane correto → preflight de ambiente → onda2c wait → onda3 wait. O wait agora inclui a migration TABLE. Start exige strict, logo não aceita “esperou e ignorou”.
3. Se API migration falhar, recusar a troca de runtime; os consumidores novos aguardam/fracassam dentro do limite. Não remover o requisito para obter health verde.

Rollback conserva coluna/FK/CHECK e ledger de migrations. Código anterior tolera a coluna extra. Dropar a sessão durável perde o vínculo dos pedidos aceitos e torna a reconstrução temporal ambígua. Desligar nova admissão preserva recibos/read-only, histórico e UUID unknown.

## Ponto exato do gate obrigatório

Em PowerShell, na toolchain Node **22.23.3** / pnpm **11.26.0**, cwd `C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os`:

```powershell
pnpm gate:local -- --required --fail-fast
```

`TEST_DATABASE_URL` e `REDIS_URL` devem estar previamente definidos sem ecoar seus valores. Root confirmou conectividade local. O runner recusa antes da primeira etapa se faltarem. Não confundir os 51 passos sem banco com os 53 obrigatórios. API unit usa cwd `services/api` (`scripts/gate-local.mjs:1312`), evitando a execução incorreta anterior fora desse diretório.

`services/api/test/run-db-suite.mjs:67,98,273` nunca usa `DATABASE_URL` como fallback: cria banco `mawall_test_<timestamp>_<uuid>`, aplica migrations em ordem e strict global setup, roda fixtures, encerra e remove apenas seu banco. A role local precisa CREATEDB. Não apaga banco dev. Suites Redis específicas exigem `TEST_REDIS_URL` local; a conta nova da etapa53 usa `REDIS_URL` local e prefixo `mawall-fresh-account-<uuid>`, removendo somente seu namespace (`fresh-account-process-proof.mjs:76,94,631,1453`). Não apontar essas provas para PostgreSQL/Redis de produção.

Etapas52/53 são integração e conta nova PG+Redis (`gate-local.mjs:1453,1459`). Build API anterior no mesmo gate fornece o artefato real à conta nova. O comando não substitui a evidência externa de PSP, SMS, backup/restore de produção, consentimento Mapbox ou publicação dos sete serviços. Plano§8 pede as fases `storefront-browser-quality` e orçamento do menu de `release:verify`: executar os mesmos runners diretamente e registrar a prova, sem afrouxar contratos. O programa global REL00/Program Truth tem pré-requisitos próprios; sua obsolescência histórica não é automaticamente requisito desta campanha nem autoriza dispensar as duas fases pedidas.

Nomes/execução exatos em `scripts/release-verify.mjs:467–473,490`: fase
`storefront-artifact-budget` usa `node --test apps/menu/performance-budget.test.mjs`
com `MENU_ARTIFACT_REQUIRED=1`; `storefront-browser-quality` usa
`pnpm check:menu:browser`. Rodar sobre artifact/receipt do candidato final,
preservando a identidade e ambiente de build. O segundo perfil condicional do
gate de navegador também é exigido pelas regras da campanha.

```powershell
$env:MENU_ARTIFACT_REQUIRED = '1'
node --test apps/menu/performance-budget.test.mjs
pnpm check:menu:browser
node ./scripts/check-menu-browser-quality.mjs --include-conditional-online-payment --include-conditional-public-link
```

## Variáveis e dependências externas — nomes exatos

Na consulta de 30/09: API tem `PUBLIC_STOREFRONT`, PICKUP, DELIVERY, COUPON, PIX_ONLINE, CARD_ONLINE e ADDRESS_MAP true; LOGIN/TABLE false. Os quatro consumidores possuem seus próprios perfis: delivery/onlinePix/onlineCard/addressMap false, LOGIN/TABLE false. Não copiar indiscriminadamente secrets/flags financeiros da API para workers.

R2 usa **MEDIA**, e não `IMAGE_STORAGE_*`: `MEDIA_STORAGE_DRIVER`, `MEDIA_PUBLIC_BASE_URL`, `MEDIA_R2_ACCOUNT_ID`, `MEDIA_R2_ACCESS_KEY_ID`, `MEDIA_R2_SECRET_ACCESS_KEY`, `MEDIA_R2_BUCKET` presentes na API. A root confirmou driver `r2`, bucket existente `mawall-media-production`, base pública `https://mawall-media-public.tisoudrop.workers.dev`. Não criar bucket duplicado. CORS/ACL/upload remoto real são evidências separadas da root; presença não certifica acesso.

Mapbox usa `MAPBOX_TOKEN` servidor e `VITE_MAPBOX_PUBLIC_TOKEN` no menu/web, presentes nos respectivos processos. Nenhum `sk.*` vai para VITE. Restrições de URL, escopo/conta, cota e consentimento legal não são provados por presença. A consulta complementar `wave5-ip-salt-readonly.json` registra sucesso ou falha de leitura do `PUBLIC_STORE_IP_HASH_SALT`; erro de CLI não significa variável ausente. Não afirmar igualdade entre réplicas sem comparação segura em RAM.

O global D30 atual é `2026-10-02T00:00:00Z`. `GET /s/:slug/t/:token?view=v5` fornece explicitamente a mesma projeção já autorizada pelo capability, sem esperar D30. Query ausente é legado; desconhecida/repetida é 400 antes de consulta; não muda autoridade/token, consentimento, current stop, freshness ou campos privados. Não há nova emissão global para bundle antigo. O widening antigo foi publicado 30/09 08:58 UTC, portanto seu cutoff original tem mais de24h. Mudança somente de URL do cliente não reinicia esse relógio.

CAPTCHA permanece sem provider/secret/sitekey/hostnames Railway. A ativação futura exige rollout próprio: uma aba velha já carregada não conhece o descriptor `store.captcha` nem obtém token; ligar CAPTCHA global pode recusar checkout antigo. D30 tracking não resolve abas checkout abertas por dias. Guard/middleware/proxy upstream 403/429 e bundle antigo podem terminalizar um comando v5 compartilhado; não existe aqui prova universal de interoperabilidade. A root decidiu **não adicionar outro protocolo nem ativar CAPTCHA** nesta publicação. Canário/upgrade compatível e prova externa de token/action/hostname deverão vir em outra revisão.

SMS futuro usa adapter Programmable Messaging já preparado; trial não comprova OTP público personalizado. Credenciais de sender/API key/cofre e aviso de privacidade são pré-ativação. Não instalar creds, enviar SMS ou ligar LOGIN para fazer a tela local funcionar.

## Liberação global de Mesa sem ativação de filial

É possível instalar `PUBLIC_TABLE=true` nos cinco processos com `--skip-deploys` antes do merge, **se uma leitura autoritativa confirmar quais filiais já marcaram `publicOrderAcceptsTable=true`**. Default false no schema não prova todos os registros reais. Havendo uma filial já marcada, o flip altera a admissão nela imediatamente no código publicado; tratar como ativação deliberada dessa filial. **Neste corte TABLE permanece false:** identidade projeto/ambiente/serviço e DB da API conferidas, mas TLS verificado recusou `SELF_SIGNED_CERT_IN_CHAIN`; queries vazio. Não há CA pública PEM nas variáveis autenticadas do serviço (somente metadado SSL_CERT_DAYS). CLI ssh suporta comando noninteractive, mas a única leitura do caminho público oficial `/var/lib/postgresql/data/certs/root.crt` foi recusada sem PEM. Não houve cadastro de chave, UI ou leitura de chave privada/env/dados. Verificação TLS preservada. Evidências `wave5-table-production-readonly.json`, `wave5-pg-ca-readonly.json` e `wave5-pg-ssh-ca-readonly.json`. **Piloto Design selecionado; ativação pendente.** Nenhuma mesa ou DB alterado. Origem do caminho: [template oficial Postgres SSL](https://github.com/railwayapp-templates/postgres-ssl/blob/main/init-ssl.sh).

Para disponibilizar configuração depois desta publicação: revisar administrativamente
Design e o gating das demais filiais, preservar política financeira/inventário,
confirmar schema/strict nos cinco e cliente compatível antes de decidir o flip.
Design já foi escolhida; ainda faltam QR/OPEN/configuração e prova operacional.
Allowlist opcional UUID foi analisada em work, não implementada neste checkpoint;
não substitui evidência e não amplia implicitamente esta entrega. Emissão do QR
não abre mesa. “Mesa fechada” continua409 e não concede pagamento online.
Selecionar Design não autorizou criar pedido/cobrança real; smoke inbox precisa
de rotina explícita, sem fabricar evidência para preencher a linha28 do DoD.

O cliente novo tem journal/trava únicos, preflight fresco, refs duráveis sem segredo, QR efêmero4h (D28), receipt read-only e retry explícito sameUUID. Os quatro meios presenciais receberam prova App/F5. Restam limites de outra aba já carregada de versão antiga: ela pode ignorar activeTABLE do journal e gerar guestUUIDnovo. Isso não impede exibir uma opção administrativa desativada; exige estratégia/prova explícita ao admitir a primeira Mesa de produção. Não afirmar “todas as abas antigas seguras”.

Rollback: globalfalse corta novas admissões; se necessário também false na filial; nenhuma revogação indiscriminada de QR/recibo e nenhum apagamento de unknown. Não reverter migration. Sessão já aceita continua ligada por `tableSessionId`; fechamento/rotação altera só admissão/recovery autorizados, nunca replica intent ou refaz pagamento.

## Ordem final e critérios para encerrar a release

Atualização operacional: HTTP503 autenticado do control plane Railway recuperou às 15:14:35 UTC. A root comprovou preflight de ambiente **5/5 PASS às 15:15**, variáveis reais só em RAM, papel do manifesto e SHA candidato simulado (`work/production-preflight-readonly.json`). Isso resolve a indisponibilidade do controle, mas não prova migrations aplicadas, filiais TABLE ou rollout novo. Health público e env preflight são evidências distintas. A consulta anterior do sal permanece como retrato inconclusivo, sem afirmar variável ausente.
Renovação19:13:11UTC: cinco PASS, candidato6ed proposto somente em RAM, zero
mutações; nenhuma conexão DB, migration ou ativação. Esse é o retrato atual do
preflight, distinto dos eventos15:15 e dos deployments da fundação.

1. Candidato final sem writers; testes afetados depois do gate antigo refeitos e gate obrigatório verde com log/SHA exatos. Comparar hashes financeiros revisados, bundle/baseline, contratos e matriz visual; preservar a árvore do próprio gate.
2. Inventário/backup/recovery antes do deploy. Escolhas de flags documentadas: LOGIN e TABLE off; CAPTCHA off por decisão técnica de compatibilidade. Não virar TABLE sem contagem verificada/escolha explícita. Migration API é pré-requisito absoluto mesmo com flag off.
3. Depois do gate, pausar autodeploy dos dois frontends com baseline/readback;
   merge autorizado pelo dono; API primeiro com migrations/strict, depois quatro
   consumidores. Helper schema/fleet abaixo exige os cinco noSHA alvo antes da
   promoção explícita dos frontends. SKIPPED/BUILDING não são sucesso.
4. Menu e web no mesmo SHA final depois da API compatível. `/version.json` e `/healthz` menu/web no-store; API `/api/health/ready`; workers health autenticado sem expor token. Confirmar sete versões no mesmo SHA, registrar IDs/horários/resultado.
5. Smoke público dos dois domínios, novos GETreview/coupons, status exact-keys e projeção token privada negativa. Pedido real de retirada na filial Design até inbox ainda depende de rotina explicitamente autorizada; não foi criado aqui. PSP real só na rotina autorizada existente, sem criar nova cobrança de teste implicitamente.
6. Se uma filial ativar TABLE, prova de QR OPEN,4presenciais conforme escolhas, inbox/aceite/F5/read-only/sessionclose; plano de abas antigas explícito. Não chamar fixture de conclusão operacional.
7. Re-marcar vigia externo no SHA final somente após sete SUCCESS/versão/health; conferir sem alerta de versão mista. A root executa essa rotina autorizada, não este inventário.
8. Se smoke/health falhar, parar promoção, conservar logs/recibos/DB forward migration e retornar runtime anterior compatível. Desligar emissão global de tracking antes de retornar frontend antigo que não aceita as chaves; opt-in novo não modifica DTO legado. Registrar rollback e revalidar saúde antes de retomar.

O checklist linha a linha da seção8 está em `wave5-dod-matrix.md`. Os estados ali são evidência local, pendência de release ou decisão humana; “implementado/testado” não é automaticamente DONE de produção.

## Receita manual do vigia e prova dos sete serviços

Fonte local: `services/external-watchdog/README.md` e `scripts/release-roster.mjs`;
flags conferidas nas [instruções oficiais Wrangler deploy](https://developers.cloudflare.com/workers/wrangler/commands/workers/#deploy).
O deploy é write autorizado da coordenação, após convergência, não uma ação
executada por este inventário. Não usar o SHA da branch pré-merge: usar SHA40 do
commit efetivamente publicado em main. O helper usa os manifests e
`git log --first-parent`, recusando clone raso/manifesto ilegível.

**Armadilha verificada:** `emit-release-roster.mjs` imprime tabela humana em
stdout e só escreve a linha compacta se `GITHUB_OUTPUT` existir. Não copiar a
tabela como `--var`. A receita abaixo extrai diretamente pelo mesmo helper.

```powershell
Set-Location 'C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os\services\external-watchdog'
$env:PATH = 'C:\Users\Luiz\.mawall-toolchain\node-v22.23.3-win-x64;' + $env:PATH
$releaseSha = '<SHA40 publicado e verificado em main>'
if ($releaseSha -notmatch '^[a-f0-9]{40}$') { throw 'SHA final inválido' }
$env:RELEASE_SHA = $releaseSha
node ./scripts/emit-release-roster.mjs
if ($LASTEXITCODE -ne 0) { throw 'Roster não pode ser provado' }
$releaseRoster = node --input-type=module -e "import {buildReleaseRoster,releaseRosterLine} from './scripts/release-roster.mjs'; const sha=process.env.RELEASE_SHA; console.log(releaseRosterLine(sha,buildReleaseRoster(sha)));"
if ($LASTEXITCODE -ne 0 -or $releaseRoster -notmatch '^release=[a-f0-9]{40},') { throw 'Roster inválido' }
pnpm exec wrangler deploy --tag $releaseSha --var "WATCHDOG_RELEASE_ROSTER:$releaseRoster"
if ($LASTEXITCODE -ne 0) { throw 'Deploy do vigia falhou' }
$watchdogStatus = curl.exe -s -o NUL -w '%{http_code}' 'https://mawall-external-watchdog.tisoudrop.workers.dev/'
if ($LASTEXITCODE -ne 0 -or $watchdogStatus -ne '404') { throw 'Vigia não confirmou configuração válida' }
```

`keep_vars:true` preserva configuração, mas roster e tag devem ser deste mesmo
release. Raiz **404** confirma configuração válida; **503** é etiqueta inválida
e vigia não sonda. 404 sozinho não comprova aplicação, entrega de alertas ou
cron. Conferir probes/metrics autenticados com segredo só em RAM, sem ecoar
Bearer; observar janela 5min API/15min vitrines. Preservar evidência anterior
para rollback e calcular novo roster para o commit de rollback deliberado.

| Serviço Railway | Evidência pós-merge obrigatória |
| --- | --- |
| intelligent-charm (API) | Deployment SUCCESS/sha/horário; log migration TABLE + strict; live/ready, fleet/version autorizados sem imprimir segredo |
| restaurant-os-worker | SUCCESS/sha/horário, lane critical, strict e health do papel |
| restaurant-os-worker-outbound | SUCCESS/sha/horário, lane outbound, strict e health do papel |
| restaurant-os-worker-analytics | SUCCESS/sha/horário, lane analytics, strict e health do papel |
| restaurant-os-kafka-consumer | SUCCESS/sha/horário, consumer profile, strict e health do papel |
| storefront (menu) | SUCCESS/sha/horário; version.json/healthz nos hosts público e Railway, artifact/configFingerprint e GETs compatíveis |
| MaWall (painel) | SUCCESS/sha/horário; version.json/healthz e configuração/storefront/admin reais |

Para este release todos os sete têm entradas alteradas e devem convergir ao SHA
final. Em outro release, o roster aceita SHA anterior só quando os manifests
provarem entradas inalteradas; SKIPPED não substitui essa prova. Registrar
deployment IDs, commit de origem, resultado de cada sonda e timestamps antes
de reetiquetar. Os jobs db-backup/synthetic-monitor são excluídos do rollout
pelo contrato e não entram nessa contagem. A migração e novos GETs exigem smoke
externo adicional: nem SUCCESS, nem env preflight, nem a tabela acima executam
um pedido de teste.

Helper read-only da coordenação preparado e ensaiado:
`work/wave5-deployments-readonly.cjs` na workspace da conversa. Aceita SHA40
final como primeiro argumento; até duas chamadas simultâneas e duas tentativas
por serviço, timeout20s/uma pausa1s. Persiste snapshot compacto permitido em
`work/wave5-deployments-readonly.json`; não lê env/logs nem imprime secrets.
Ensaio15:35UTC confirmou os sete SUCCESS na fundação1ed8, não neste candidato.
Depois do merge repetir com o SHA efetivamente publicado e cruzar com sondas;
`TARGET_NOT_IN_RECENT_SIX`, timeout, BUILDING ou SKIPPED não viram verde.

Prova complementar preparada `work/wave5-schema-postdeploy-readonly.cjs`:
default **dry-plan sem rede**; `read-status <SHA40-exata-origin/main>` só depois
de convergência. Valida projeto/ambiente/repo/serviço/manifest/deployment/SHA,
captura METRICS_TOKEN só em RAM, lê version/fleet e logs dos cinco deployments
com limite1000linhas/20s/4MiB, duas chamadas simultâneas. Persistência é uma
projeção fechada; logincompleto, findings, detalhes, token e PII não são emitidos.
21 ensaios provaram esses limites e rejeição de ID/SHA/role/schema/falha posterior.
Head/fingerprint da frota descrevem build-info; somente logs strict da fonte
alvo demonstram verificação de conclusão/checksum/coluna/FK/CHECK da migração
TABLE nos cinco processos. Sem essa prova, **INCOMPLETE**, mesmo com frota verde.
286 são diretórios versionados; `databaseTotalMigrationCount:null`. Não executado
em produção nesta preparação.

Após retag, `work/wave5-watchdog-state-readonly.cjs` fornece whitelist das chaves
KV das sondas de release, sem ingestar métricas nem confundir ingestToken do
vigia com METRICS_TOKEN da API. Default dry-plan,8 ensaios locais; resultado real
e horários pós-retag ainda pendentes. Raiz404 sozinha não declara sondas PASS.
