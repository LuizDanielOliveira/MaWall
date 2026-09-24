# Cupom e vale na entrega no link público — decisão do dono (aceite PENDENTE)

**24/09/2026 · tarefa 22.** O dono decidiu: *"preparar tudo; eu ligo depois"*.

`PUBLIC_COUPON` e `PUBLIC_VOUCHER_ON_DELIVERY` passam a ser declaradas `"true"`
no perfil beta e entram em `BETA_PROFILE_CANARY_REVERSIBLE`, o mesmo
tratamento do Pix (25/08/2026) e do cartão (26/08/2026). **Nenhuma variável foi
ligada em ambiente nenhum.** Este preparo não tocou a Railway, segredo nenhum
nem dado de produção.

**Isto não é um certificado.** `BLK-PUBLIC-LINK-001` continua
`AWAITING_PUBLICATION_VALIDATION`: a prova de navegador no SHA final e a
publicação ainda não existem. O que este documento registra é a preparação, as
provas que já rodaram, as que faltam e o que o dono precisa fazer — e o
**aceite do dono está PENDENTE** (último campo deste arquivo).

---

## Por que era preciso preparar

A trava de código já tinha caído: `PUBLIC_LINK_NOT_REVALIDATED` saiu de
`BETA_BLOCKED_CONDITIONAL_CAPABILITIES` em `2996baed` (14/09/2026), e desde
então as duas capacidades admitem opt-in por env em produção. Mas o perfil beta
(`scripts/lib/release-candidate.mjs`) ainda exigia `"false"` para as duas, e o
ensaio de release compara o ambiente REAL com o perfil por igualdade
(`validateFeatureFlags`, `scripts/lib/release-rehearsal.mjs:1422-1451`). Ou
seja: o único passo que falta ao dono — ligar as duas variáveis — daria
`RELEASE_FEATURE_FLAG_MISMATCH` no ensaio, sem nada de errado no sistema.

---

## O que "canary reversible" faz de fato

`BETA_PROFILE_CANARY_REVERSIBLE` (`scripts/lib/release-candidate.mjs:127-132`)
diz qual OUTRO valor o ambiente real pode ter sem reprovar o ensaio. A regra
inteira é `flagAcceptedAgainst` (`:149-155`): aceita o valor declarado, ou, se a
chave estiver no mapa, o valor do mapa. Ela é usada em exatamente dois lugares:

1. `validateFeatureFlags` (`scripts/lib/release-rehearsal.mjs:1422-1451`,
   via `environmentFlagAccepted`, `release-candidate.mjs:138-140`): ambiente
   real contra `BETA_PROFILE`.
2. O cruzamento do ambiente observado com o `betaProfile` do manifesto do
   candidato (`release-rehearsal.mjs:923-929`, via `flagsAcceptedAgainst`,
   `release-candidate.mjs:158-164`), que produz
   `RELEASE_CANDIDATE_MANIFEST_FLAGS_MISMATCH`.

**O que NÃO relaxa** — conferido no código antes de mexer:

- chave ausente ou sobrando continua reprovando (`exactKeys`,
  `release-rehearsal.mjs:1427`);
- qualquer terceiro valor (`"on"`, `"TRUE"`, vazio) continua reprovando — há
  teste novo para isso;
- o **manifesto** continua exato: `candidateManifestProblems` compara
  `betaProfile` com `BETA_PROFILE` por igualdade
  (`release-candidate.mjs:976-981`), sem o mapa; há teste novo provando que um
  manifesto com `"false"` para cupom ou vale reprova;
- o **preflight de boot da API** (`releaseCapabilityIssues`,
  `services/api/src/config/release-capabilities.ts:549-558`) não lê o mapa e
  continua emitindo `PUBLIC_STOREFRONT_REQUIRED` para as duas sem vitrine;
- a **resolução em runtime** não lê o mapa e continua
  `&& PUBLIC_STOREFRONT` (`release-capabilities.ts:397-398`, `:414`,
  `:458-460`), com `safeDefault: false`;
- `scripts/lib/go-promotion-*` não lê o mapa (não foi tocado);
- o valor no mapa é sempre o **desligado**: a folga só cede na direção do
  freio. Um teste novo prende isso — uma entrada invertida (perfil `"false"`,
  mapa `"true"`), que aceitaria LIGAR sem declarar, deixa 14 casos vermelhos.

Nada além de aceitar os dois valores no ambiente foi afrouxado.

---

## O que muda

| Arquivo | Mudança |
| --- | --- |
| `scripts/lib/release-candidate.mjs` | `BETA_PROFILE.PUBLIC_VOUCHER_ON_DELIVERY` e `PUBLIC_COUPON` → `"true"`; as duas entram em `BETA_PROFILE_CANARY_REVERSIBLE` com `"false"`; nota do "watchdog lê" corrigida (ele não lê); justificativa da migration do vale passa a ser convergência (não há mais hard-off) |
| `docs/releases/rel-00-beta-candidate.json` | as duas → `"true"` |
| `docs/releases/rel-01-rehearsal.template.json` | as duas → `"true"` |
| `scripts/tests/release-candidate.test.mjs` | a asserção que prendia `"false"` agora prende `"true"` (verdade trocada, não removida); manifesto com `"false"` reprova; invariante do mapa |
| `scripts/tests/release-rehearsal.test.mjs` | as quatro combinações liga/desliga passam; terceiro valor reprova |
| `docs/runbooks/rel-01-field-01.md` | o operador sabe que os dois valores são aceitos |
| comentários (API e admin) | param de afirmar a trava que caiu; o vale deixa de ser "temporário para N-1" |

Nenhum comportamento de runtime mudou.

---

## O que NÃO é certificado

- **A prova de navegador não rodou aqui** (percursos `coupon-applied`,
  `coupon-refused`, `voucher-on-delivery`). Ela é a parte central de
  `BLK-PUBLIC-LINK-001`.
- **Vale na entrega não prova liquidação externa.** É registro de recebimento
  presencial: não cria provedor, credenciamento de operadora nem bandeira.
- **HTTP controlado não é dinheiro real.** O gate de navegador dubla a API; ele
  prova o comportamento do cliente, não a transação.
- **Nada foi medido em produção.** O estado das filiais citado abaixo vem do
  inventário somente leitura de 14/09/2026 e pode ter mudado. Não sei o valor
  atual das duas variáveis na Railway; o último registro (14/09) diz desligadas.
- **Os testes de ensaio provam a tolerância do perfil e do manifesto**, sobre
  um relatório de ensaio simulado. Não existe modo local do ensaio que leia o
  ambiente real: `scripts/field-rehearsal.mjs verify` exige artefatos reais
  (restore, inventários, evidência REL-00).

---

## Provas exigidas por `BLK-PUBLIC-LINK-001`, e o estado de cada uma

Árvore de código: `f13f0014` (o commit deste documento só acrescenta este
arquivo).

| Prova | Estado | Resultado |
| --- | --- | --- |
| Gate de navegador same-SHA com `--include-conditional-public-link`: `coupon-applied`, `coupon-refused` e `voucher-on-delivery` verdes nos dois viewports, em `capabilityProfiles.publicLink` | **A RODAR pela sessão principal no SHA final** | comando: `node scripts/check-menu-browser-quality.mjs --include-conditional-online-payment --include-conditional-public-link --report=artifacts/menu-browser-quality/online-payment-<sha>.json` (o mesmo do CI, `.github/workflows/ci.yml:598-602`; os três percursos estão em `PUBLIC_LINK_JOURNEY_IDS`, `scripts/check-menu-browser-quality.mjs:563-567`) |
| CI executa esse perfil junto de `--include-conditional-online-payment`, com `sourceSha` e artifact vinculados ao candidato | **PENDENTE** | sem push nem PR neste preparo |
| Integrações PostgreSQL de cupom e vale | **RODADAS** | `coupons/coupon-redemption`, `public-store/cupom-fecha-no-aceite`, `public-store/public-voucher-financial-flow`: 3 suítes, 20 testes, 20 aprovados, em banco descartável com as 256 migrations |
| Contratos de produção global/filial | **RODADOS** | `release-capabilities.spec.ts` 22/22; `production-deploy-preflight.spec.ts` 93/93; com `public-store.controller.contract.spec.ts`, `coupons-admin.service.spec.ts`, `release-capability-catalog`, `release-capability-boundaries` e `rel-sha-001-release-identity`: 7 suítes, 185/185 |
| Publicação | **PENDENTE** | ação do dono (passo a passo abaixo) |

Provas de apoio, também rodadas nesta árvore: `node --test scripts/tests/*.test.mjs`
719 testes, 718 aprovados, 0 falhas, 1 pulado já existente e alheio a esta
tarefa (launcher do studio); `tsc -p tsconfig.build.json --noEmit` da API sem
erro; `node --test apps/web/src/lib/*.test.mjs` 3047 testes, 3046 aprovados, 1
pulado já existente (exige `dist` construído).

**Prova de mutação:** tirar as duas chaves de `BETA_PROFILE_CANARY_REVERSIBLE`
deixa vermelhos o caso "cupom e vale ligados ou desligados no ambiente não
custam evidência" — com as duas desligadas no ambiente, o ensaio acusa
`RELEASE_FEATURE_FLAG_MISMATCH:PUBLIC_COUPON`,
`RELEASE_FEATURE_FLAG_MISMATCH:PUBLIC_VOUCHER_ON_DELIVERY` e
`RELEASE_CANDIDATE_MANIFEST_FLAGS_MISMATCH` — e o invariante do mapa. Restaurado,
tudo verde.

---

## Aviso: ligar é imediato onde a filial já disse sim

**Vale.** O cliente vê "Vale-refeição" quando as DUAS chaves estão ligadas: a
global e a da filial (`onDeliveryPayment.voucher`,
`services/api/src/public-store/public-store.controller.ts:651-653`). O
inventário de 14/09/2026 encontrou o vale **já habilitado em três filiais**,
entre elas a loja pública **Design** (`/pedir/design`), com a global desligada
(`auditoria/LINK-PUBLICO-AUDITORIA-2026-09-14.md`). Ligar
`PUBLIC_VOUCHER_ON_DELIVERY` mostra o vale nessas três **na mesma hora**, sem
ninguém tocar nelas. Não sei quais são as outras duas (o inventário não as
nomeia). A exceção é a política de pré-pagamento da própria filial: com
"Exigir Pix acima de R$ 0,00", as formas na porta — vale incluído — não
aparecem.

A tela da filial (Configurações → Loja online → "Vale-refeição na entrega")
**não avisa** que a global está desligada: hoje ela diz "o cliente escolhe
vale-refeição no site" mesmo quando o cliente não vê. Isso fica para outra
mudança.

**Cupom.** `capabilities.coupon` é só a global
(`public-store.controller.ts:506`). Ligar `PUBLIC_COUPON` mostra "Tem cupom?"
no checkout de **todos** os links públicos (seis em 14/09/2026), com ou sem
campanha — código desconhecido recebe a frase única de recusa. E toda promoção
**ativa** cadastrada enquanto a chave estava desligada passa a valer na hora,
inclusive o **frete grátis automático**, que não pede código. Em 14/09/2026 não
havia campanha ativa nesses links; o cadastro continuou liberado desde então, e
eu não sei o estado de hoje.

---

## Passo a passo para o dono ligar

**0. Antes de tudo.** Este preparo precisa estar no main, com o CI verde no SHA
candidato — incluindo o gate de navegador com o perfil `publicLink` — e esse
resultado registrado em `BLK-PUBLIC-LINK-001`.

**1. Publicar com as duas AINDA desligadas.** Publique o candidato com
`PUBLIC_COUPON=false` e `PUBLIC_VOUCHER_ON_DELIVERY=false` nos **cinco**
serviços que rodam o pre-deploy (`deploy/railway/capability-inventory.json`):

| Serviço (inventário) | Nome na Railway |
| --- | --- |
| api | `MaWall` |
| worker | `restaurant-os-worker` |
| worker-analytics | `restaurant-os-worker-analytics` |
| worker-outbound | `restaurant-os-worker-outbound` |
| kafka-consumer | `restaurant-os-kafka-consumer` |

Confira `GET /api/health/fleet` (com `METRICS_TOKEN`): `ok: true`,
`problems: []`, os cinco membros no **mesmo commit** — o publicado. Anote o
`configFingerprint` de cada membro: é a linha de base "desligado". Motivo da
ordem: se a produção estiver num SHA anterior a 14/09/2026, a trava antiga ainda
existe e ligar a variável faria o preflight recusar o boot
(`PUBLIC_LINK_NOT_REVALIDATED`). Publicar primeiro, desligado, elimina essa
dúvida e separa "código novo" de "chave virada".

**2. Olhar as filiais antes de virar.** Em cada uma das três filiais com vale
habilitado (Design e as outras duas), decida se o vale deve aparecer já; se
não, desligue "Vale-refeição na entrega" nelas antes. Em cada filial com link
público, abra Loja online → Promoções e confira o que está **ativo** —
principalmente frete grátis automático.

**3. Virar.** Defina `PUBLIC_COUPON=true` e `PUBLIC_VOUCHER_ON_DELIVERY=true`
nos **cinco** serviços, com o mesmo valor em todos, e faça o deploy das
mudanças (variável trocada sem deploy não chega ao container que está rodando).
Se preferir isolar causa, vire uma, confira o passo 4, e depois a outra.

**4. Conferir a frota.**

- `GET /api/health/fleet`: `ok: true`, `problems: []`, os cinco no **mesmo
  commit do passo 1**, e cada um com `configFingerprint` **diferente** da linha
  de base — as duas chaves entram no hash (`CONFIG_FINGERPRINT_KEYS`,
  `services/api/src/config/build-identity.ts:192` e `:196`). Membro com o
  fingerprint antigo: não recebeu a variável ou não foi reimplantado.
- `GET /api/health/version` (API): `featureFlags.PUBLIC_COUPON: true` e
  `featureFlags.PUBLIC_VOUCHER_ON_DELIVERY: true`. É o valor **resolvido**: se
  vier `false` com a env `true`, falta `PUBLIC_STOREFRONT=true` ou
  `PUBLIC_STORE_ENABLED=true`.
- No admin, a tela de Promoções deixa de mostrar "O cliente ainda não vê estes
  cupons."

Ninguém confere isso sozinho: o vigia externo não lê `featureFlags` (só varre
nomes de chave). A conferência é esta, à mão.

**5. Piloto do dono.** Num link público, um pedido pequeno com cupom (criado
pelo próprio dono) e um pedido com vale na entrega, acompanhados até a conta
fechar: total da cotação = ticket = pedido = conta, e o vale registrado como
recebimento na porta.

**6. Registrar aqui.** Data e hora, SHA, fingerprints antes e depois, desfecho do
piloto, e o aceite no último campo.

---

## Critério de reversão, escrito antes

**Freio rápido** — não é a reversão definitiva, e é **só virar as variáveis**:
`PUBLIC_COUPON=false` e/ou `PUBLIC_VOUCHER_ON_DELIVERY=false` nos cinco
serviços, deixando a Railway reimplantar para a variável chegar ao container.
Nenhum commit, nenhum PR, nenhuma mudança de código. Por desenho isso **não
invalida a evidência de release** (`BETA_PROFILE_CANARY_REVERSIBLE`). Puxe se
qualquer uma destas acontecer:

1. **Desconto divergente**: o total com cupom difere, em qualquer centavo, entre
   a cotação mostrada, o ticket, o pedido e a conta; ou o cupom vale fora da
   modalidade, da validade ou do teto.
2. **Resgate errado**: cupom aceito depois de recusado, expirado ou esgotado, ou
   resgate contado duas vezes.
3. **Pedido com vale perdido** (aceito e não chegou à operação), conta fechada
   com valor diferente do pedido, ou vale oferecido numa filial com a chave
   dela desligada.
4. **Promoção que ninguém esperava** passou a valer (a "decisão adiada que
   vence sozinha").
5. **Prova de navegador vermelha** no SHA publicado.

**Reversão definitiva**, sem pressa e depois do freio: é uma **troca de
verdades**, num commit novo. **Não é `git revert` dos commits da tarefa 22.**
Reverter `1a0080fc` apagaria testes que protegem mais do que cupom e vale: o
invariante do mapa reversível (que também segura Pix e cartão), o caso do
terceiro valor e o caso do manifesto exato. Reverter `d37b1617` ou `f13f0014`
traria de volta afirmações falsas (o vigia "lê" os flags, "hard-off durante
N-1", a trava "de pé") e apagaria a asserção de produção do admin de cupons.
Regra da casa: asserção não se remove, troca-se pela verdade nova.

Antes: as duas variáveis já em `false` (o freio). Depois da reversão, `true` no
ambiente passa a reprovar o ensaio. A troca, arquivo por arquivo:

| Arquivo | Verdade atual | Verdade depois da reversão |
| --- | --- | --- |
| `scripts/lib/release-candidate.mjs` | `BETA_PROFILE` declara `"true"` para `PUBLIC_VOUCHER_ON_DELIVERY` e `PUBLIC_COUPON`; as duas estão em `BETA_PROFILE_CANARY_REVERSIBLE` | as duas voltam a `"false"` no perfil e **saem do mapa**. Os comentários registram a data e o critério que disparou |
| `docs/releases/rel-00-beta-candidate.json`, `docs/releases/rel-01-rehearsal.template.json` | `"true"` | `"false"` |
| `scripts/tests/release-candidate.test.mjs`, "manifesto v2..." | `assert.equal(..., "true")` para as duas; manifesto com `"false"` reprova | `assert.equal(..., "false")` para as duas; o laço passa a provar que manifesto com `"true"` reprova (`deve ser "false"`) |
| `scripts/tests/release-candidate.test.mjs`, "mapa reversivel so aceita o desligado..." | lista `[PUBLIC_CARD_ONLINE, PUBLIC_COUPON, PUBLIC_PIX_ONLINE, PUBLIC_VOUCHER_ON_DELIVERY]` | **o caso continua**, com a lista `[PUBLIC_CARD_ONLINE, PUBLIC_PIX_ONLINE]`. O laço (reversão sempre `"false"`, perfil sempre `"true"`) não muda |
| `scripts/tests/release-rehearsal.test.mjs`, "cupom e vale ligados ou desligados no ambiente não custam evidência" | as quatro combinações liga/desliga passam | vira o caso oposto: com o perfil prendendo `"false"`, o ambiente em `"false"` passa, e `"true"` em cada uma **reprova** com `RELEASE_FEATURE_FLAG_MISMATCH:<chave>` e `RELEASE_CANDIDATE_MANIFEST_FLAGS_MISMATCH` |
| `scripts/tests/release-rehearsal.test.mjs`, "cupom e vale com um terceiro valor continuam reprovando" | `"on"`, `"TRUE"` e vazio reprovam | **fica como está** |
| `scripts/tests/release-rehearsal.test.mjs`, "divergência em capacidade NÃO reversível..." (`TERMINAL_PAYMENTS`) | reprova | fica como está |
| `docs/runbooks/rel-01-field-01.md` | os dois valores são aceitos | só `false` é aceito a partir da data da reversão, com o motivo |
| este arquivo | aceite PENDENTE | registra a reversão, a data e o critério que disparou |

Continua valendo depois da reversão, e por isso não é tocado: a correção sobre
o vigia e a justificativa de convergência da migration (`d37b1617`), os
comentários sobre a trava que caiu e a asserção de produção de
`coupons-admin.service.spec.ts` (`f13f0014`). Sem a trava de código, o resolver
continua deixando a env decidir, e essas afirmações seguem verdadeiras.

**Se a decisão for devolver também a trava de código**, a troca de verdades
cresce: a entrada volta para `BETA_BLOCKED_CONDITIONAL_CAPABILITIES`
(`release-capabilities.ts`) e o par código → `BLK-PUBLIC-LINK-001` volta ao
`REGISTRO` de `scripts/check-wall-blocker-registry.mjs`. As asserções que hoje
afirmam o opt-in em produção passam a afirmar o bloqueio, sem ser apagadas:
`release-capabilities.spec.ts` ("cupom e vale habilitaveis no link publico em
producao"), `production-deploy-preflight.spec.ts` ("cupom e vale na porta nao
acrescentam exigencia..."), `coupons-admin.service.spec.ts` ("em producao as
mesmas tres chaves bastam...": a lista passa a dizer `coupon: false` mesmo com
as três chaves) e `public-store.controller.contract.spec.ts`.

---

## O Program Truth não foi editado, e isso é deliberado

`docs/program/program-truth.source.json` e `docs/program/blockers.md` **não**
foram tocados: a reprojeção do Program Truth é feita num PR separado, por
último. Depois do aceite e das provas, o que deveria mudar em
`BLK-PUBLIC-LINK-001`:

- **Estado/dono:** continua `AWAITING_PUBLICATION_VALIDATION` até a prova de
  navegador no SHA final e a publicação existirem; só então pode ir a resolvido,
  com as referências.
- **Ação humana:** acrescentar a decisão de 24/09/2026 ("preparar tudo; eu ligo
  depois") e apontar para este arquivo.
- **Estado medido:** registrar que o perfil beta declara `"true"` para as duas,
  com freio em `BETA_PROFILE_CANARY_REVERSIBLE`; que as três integrações
  PostgreSQL (20/20) e os contratos de produção (release-capabilities 22/22,
  preflight 93/93) passaram em `f13f0014`; e, quando existirem, o relatório do
  gate de navegador (`sourceSha`, artifact), a publicação e o piloto.

---

## Aceite do dono: PENDENTE
