# Backend, transporte e prova integrada — entrega para release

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

30/09/2026. Checkout `C:/Users/Luiz/Documents/GitHub/MaWall`, branch
`feat/loja-app-v5`, HEAD remoto
**6ed5a6f84db184ff1bff6c9c0775bbbb0b89a7cd**. API e App foram devolvidos à
coordenação. A última intervenção deste agente no produto foi a correção de
apresentação do NotificationBanner, sem mudar ação/timer/pagamento. Nenhum
commit/push, env instalado ou banco de produção alterado por este agente.

**Local:** as duas provas App abaixo passaram por replay direto6ed. Linux6ed
default/conditional PASS/EXIT0, janelaquiet19:39:57.594–19:43:18.764UTC,
receipt antes/depois igual/baselineMutationfalse/distRebuildfalse.
Passes6cf são históricos. **Gate53 completo:**
rodada5 PASS53/53 em32,2min, HEAD antes/depois6ed. Orçamento3/3 e manifesto25/25
locais verdes.
**Publicação:** merge, migration aplicada e sete deployments novos ainda não
comprovados. Não converter fixture ou diretórios de migrations em prova SQL.

## Checkpoints de produto

- Readiness backend, `082d3d17`: OTP serializado, teto global HMAC/Redis
  fail-closed, cinco endereços atômicos e `tenant.manage` para networkName.
  Handoff registra69 unidades,15 PG e5 Redis, barreiras reais e controle sem locks.
- Transporte aditivo, `67ed3686`: recibo separado da nova execução, journal e
  trava únicos, Bill→Table→Order, Account→Session SHARE, QR original/rotacionado
  com autoridade e sessão durável. PG final38/38 e CORS/protocolo em
  `wave2-transport-handoff.md`. Leitura já admitida pode concluir após logout;
  nova execução revalida sessão no commit, sem fallback anônimo.
- GET eligibility review, `39df43a3`: mesma autoridade, flag e janela do POST;
  não depende D30 para avaliar ou recuperar registro já concluído.
- Preflight TABLE, `a1c5142f`: migration, coluna, FK e CHECK exigidos antes do
  runtime dos cinco processos, mesmo com flag OFF;29 unidades específicas.
- Tracking opt-in, `fff56aff`: `GET ?view=v5` somente leitura, mesma projeção
  autorizada; legado mantém D30. Treze testes controller/enrichment/projection,
  combinados42/42, typecheck/lint dirigidos verdes. Nenhum provider, quantia,
  arredondamento, liquidação ou segurança PAN/CVV alterado.
- Notification 200%:12/12 cenários fonte, incluindo 390/320, viewport baixo,
  texto 100/200 e fallback CSS forçado sem container queries. Palavras inteiras,
  fechar alcançável, cleanup e interação de dispensa preservados. Fallback
  forçado não é homologação de um navegador Firefox104 real. A prova App 6ed
  abaixo confirma a integração final, distinta do fingerprint fonte histórico.

## App compilado, revisão visual e identidade

Snapshot imutável `work/wave5-candidate-6ed5a6f8-final/{dist,menu.json}`:

| Campo | Valor |
| --- | --- |
| commit da prova | `6ed5a6f84db184ff1bff6c9c0775bbbb0b89a7cd` |
| sourceHash | `1bd05a8de0a8c987196daa01fd7e7460e392268afaa06e44148807ad94eb720f` |
| artifactHash | `a5f2c11100ed5e49f62b911d9c30f54b78f4097ef506eaf79ea353f68cd2e98a` |
| HTML SHA256 | `cd4decbc604dd86593906e1aa35736a759501ff380ecfa77b047c5b20e0d9267` |

`wave2-table-tracking-browser-probe.json`: **25/25**, quatro placements reais
do cliente nas intenções CASH/CARD/PIX/VOUCHER presenciais, UUID original e
protocolo v5; quatro F5 sem novo POST. Tracking recebe TABLE/Mesa12 do servidor,
sem retirada, mapa, courier ou código de entrega. Checkout1k tem par claro/escuro.
TABLE sem agenda segue D26. Processo EXIT0; cleanup vazio.

`wave3-final-order-app-probe.json`: **14/14**,16 capturas, EXIT0, zero runtime e
cleanup. Notification nasce da próxima leitura HTTP EM_PREPARO→SAIU_PARA_ENTREGA,
sem evento sintético, montagem inicial ou F5. Review é admitida por GET; único
POST usa UUID/corpo imutáveis, perde a resposta após commit da fixture, e retry
recupera Obrigado por GET sem repetir POST ou prometer pontos. Pedidos usa dois
tokens deste aparelho, sem bearer/lookup de conta por telefone. Reorder passa
pelo catálogo atual; cupom pelo callback real do App/quote HTTP antes de navegar.
Todas as leituras tracking usam `?view=v5`.

`ORDER_PROBE_NO_ITEMS=1` confirma total autoritativo R$32 acessível mesmo sem
lista de itens. Notification 200% mede aviso 326px, mensagem 270px, nove palavras
inteiras e fechar88×88 visível. As22 imagens das duas provas foram vistas e não
mostraram novo defeito. Store.theme auto e cores reais distintas: claro
rgb(247,243,237), escuro rgb(23,22,26). Tracking inclui desktop, texto200,
forced-colors e sem-itens. Fixture de Mapbox é explícita; não certifica API real
do mapa, PSP, ledger, redenção de cupom ou produção.

Mapa oficial: **1k Mesa,1p Acompanhamento,1q Avaliar,1r Pedidos,1s Cupons**.
Obrigado é extra; Conta1t/Login1u são S5. Manifesto25 estados e cópia para o path
release são da coordenação/storefront. Staging exato preparado em
`work/backend-final-stage.json`, sem executar git add neste agente.

Reports78ff/eaf/7d anteriores são históricos. Eaf teve fatos funcionais verdes,
mas Notification 200% ilegível e gate interrompido pela coordenação; essa falha
foi preservada e não relabelada. Os dois ajustes encontrados após7d foram
corrigidos em6cf: CSS de botões auxiliares e feedback de upload no ModifierForm.
O único delta6ed após6cf é a baseline token-adoption. Build incorporaSHA/muda
chunks; houve replay direto6ed, sem equivalência binária ou relabeling.
Reports6cf e22 PNG preservados com hashes em work/wave5-order-evidence-6cf3c0c4.

## Gates e revisão independente

API permaneceu inalterada nas últimas correções UI. Integração canônica
antecipada, etapa52 em localhost: **143 suítes/1.110 testes PASS**,745,99s,
286 migrations no banco local descartável, teardown confirmado. Etapa53
sequencial: **40 invariantes/40 HTTP PASS**,17 chaves Redis do namespace limpas,
banco removido; SELECT local posterior confirmou inexistência. Logs
`work/wave5-integration-canonical.log` e `work/wave5-fresh-account-canonical.log`.
Nenhuma API, URL de DB ou Redis de produção usada. Não somar com outras rodadas
para declarar53/53 do candidato.

Histórico do gate: rodada1 falhou37 (contratos admin corrigidos); rodada2
passou1–46 e falhou47 em expectativa antiga ProductCard, reparada; rodada3eaf
foi interrompida na31 após30PASS por Notification 200%. Rodada4 em6cf falhou22:
baselineLF404563 estava desatualizada frente404746,183bytes styles.css.
Root atualizou só `scripts/baselines/token-adoption.json` pelo comando padrão,
sem allow-regression ou tolerância adicional; EOL4/4 PASS e revisão independente.
**Rodada5 em6ed PASS53/53**,32,2min, HEAD antes/depois igual.
`work/wave5-gate-final-5.json`, registrado19:39:28UTC: API713suítes/9.961testes,
web3.831, menu1.218, integração143 suítes/1.110 testes e conta nova40/40,
17 chaves Redis do namespace limpas. Log SHA256
`0554ddef7b6e8ad3b99fa3a3345afe7b1caba4179ce30794aa3ee8a8519e8712`.
Linux6ed quiet final PASS nos dois perfis; nenhum browser/build adicional deste
agente durante essa medição. Orçamento3/3 do artefato6ed passou e galeria25/25
estados/pares está uniforme; não prova produção/PSP.

Revisão independente do CheckoutScreen: observação da altura intrínseca do
main captura expansão de pagamento no mesmo passo; reserve desconta inset
offline e escuta o evento de layout; listeners/observer têm cleanup e há um
footerRef. Nenhuma leitura de campos SDK ou mudança de submit/provider/foco.
Writer registrou **8/8,292checks** em
`wave5-checkout-reflow-source-final.json`, fonte4efb2f1c estável, zero runtime,
loop de ResizeObserver ou cleanup. O report intermediário4/8 permanece histórico.
Esta leitura não substitui a prova de navegador da writer.

Revisão do ModifierForm final: efeito busyfalse limpa só MEDIA_WAIT, preserva
NAME_REQUIRED/PRICE_INVALID; authguard e mediaBusy continuam antes de onSave,
botão saving||mediaBusy continua disabled. Teste React/moneyparser real3/3 foi
executado pela writer e lido por este agente, sem novo gate próprio. Não foi
encontrado bypass de salvar durante upload ou transição de autenticação.

## Produção e decisões

Inventários `wave5-railway-readonly.json`/`wave5-storefront-domains-readonly.json`:
últimos sete SUCCESS observados na fundação1ed8, não no candidato. GET Design
store/menu/status/coupons e storefront version5/5HTTP200, sem chaves privadas
da lista negativa e sem POST (`wave5-public-design-readonly.json`). Produção
antiga não certifica o código atual. Control plane503 recuperou15:14:35UTC;
preflight env5/5 PASS15:15, variáveis só em RAM; isso não comprova schema aplicado.
Renovação19:13:11UTC: cinco PASS, candidato6ed proposto emRAM, zero mutações e
nenhuma conexãoDB/migration/ativação (`work/production-preflight-readonly.json`).

R2 existente usa MEDIA, bucket mawall-media-production. Não duplicar bucket.
Mapbox presente não prova restrição de URL/cota/consentimento. SMS adiado pelo
dono; telefone é perfil local do aparelho, sem autenticar número arbitrário.
CAPTCHA OFF é decisão técnica para compatibilidade abas/descriptor/403/429;
pedido humano foi configurar quando pronto. Widget preparado não instala env
nem certifica siteverify externo. LOGIN/TABLE continuam false nos cinco.

**Piloto Design selecionado; ativação pendente.** Consulta agregada de filiais
confirmou identidade e recusou TLS SELF_SIGNED_CERT_IN_CHAIN antes de SELECT;
queries vazio. Canal autenticado de CA não retornou PEM público e leitura SSH
do caminho público oficial foi recusada sem certificado. Não houve downgrade
TLS, leitura de chave privada ou persistência de URL/credencial. Evidências
table-production/pg-ca/pg-ssh-ca readonly permanecem INCONCLUSIVE. Não retentar
ampliando escopo. AllowlistUUID foi analisada em work, não implementada nem
bloqueadora do rollout atual TABLE OFF. Escolher Design não autoriza pedido ou
cobrança real para preencher DoD28.

São286 diretórios de migrations versionados, sem afirmar contagem SQL em produção.
API deve aplicar `20260930100000_contexto_duravel_do_pedido_na_mesa` antes de
qualquer runtime novo. Wait/strict dos quatro consumidores exige coluna/FK/CHECK,
mesmo com flags OFF. Rollback conserva DB aditivo, recibos e unknownUUID. Não inferir
gating de todas as filiais a partir do defaultfalse do schema.

## Próximos passos e preparo operacional

1. Gate53/53, orçamento3/3, manifesto25/25 e Linux2/2 passaram localmente,
   fechando a fase storefront-browser-quality do plano§8, sem
   transformar programaREL00 histórico em escopo automático nem relaxar gate.
2. Coordenação pausa autodeploy dos dois frontends com baseline/readback;
   merge autorizado pelo dono. API migration/strict primeiro, quatro processos
   SUCCESS/frota/alinhamento comprovados antes da promoção menu/painel no SHA40
   efetivamente publicado. Helpers nunca consideram deploy REQUESTED como SUCCESS.
3. `work/wave5-schema-postdeploy-readonly.cjs`: default dry, sem rede,21/21 ensaios.
   Token só em RAM; identidade/SHA/manifests/deployment, frota fresca e whitelist de
   logs dos cinco stricts. Sem strictlogs: INCOMPLETE. Fleethead/fingerprint vêm
   do build-info, não COUNT SQL; databaseTotalMigrationCount:null. Nenhuma leitura
   remota executada na preparação. Helpers frontend (12 testes) + wrapper metrics (7) e KV8 também
   ensaiados, sem mutation deste agente.
   Cópias versionadas byte a byte em `release-tools/README.md`, com caminhos
   Windows fixos e48 ensaios históricos. Defaults read/dry; cópia não executa
   rollout nem substitui recibos externos.
   Readonly19:44:16UTC confirmou ambos frontends enabled/canEnable true e
   API/menu/admin1ed8; nenhuma pausa, merge ou promoção neste registro.
4. Comprovar sete SUCCESS/health/version e GETs novos/privacidade. Smoke real
   até inbox ainda depende de rotina explicitamente autorizada; fixture não fecha
   produção. Retag vigia só após convergência, depois ler estados KV whitelisted.
5. Design ainda exige revisão administrativa, QR e OPEN, aceite/F5/recovery,
   gating das demais filiais e estratégia explícita para abas antigas antes de
   eventual ativação. CAPTCHA/contaSMS exigem revisão própria futura. Não criar
   pedido, cobrança ou SMS implicitamente.

Ordem detalhada e rollback: `wave5-release-readiness-plan.md` e
`wave5-deploy-compatibility.md`. Cada prova/limite do plano§8 está em
`wave5-dod-matrix.md`. A coordenação atualizará publicação depois da evidência;
nenhuma dessas pendências vira DONE por navegador com fixture ou env presente.
