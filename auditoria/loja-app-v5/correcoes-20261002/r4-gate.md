# R4: integração e prova final (03/10/2026)

Ramo `fix/loja-v5-r4`, base `93533cfd` (= `origin/main` com R0 #410, R1+R2 #411 e R3 #412). Tudo no mesmo checkout, **sem commit, push, stash ou checkout**, sem `pnpm install`, sem Railway. Toda corrida de navegador e os dois `gate:local` passaram pelo semáforo (`r3-browser.lock`, rótulo `r4-integrator`, renovado a cada 3 min; tomado às 09:58 depois de o revisor de UX liberá-lo, devolvido às 11:55 sem Chrome vivo).

Entradas: os relatórios dos três agentes da R4 (loja, API, painel) e as sobras da R3 (`r3-final.md` §2/§6, `r3-gate.md` §6, notas N1–N4 de `r3-review-payment-final.md`, pendências de `r3-polish.md` e `admin-sinapse-off.md`).

## Veredito

**Verde depois das correções** (`green-after-fixes`).

- `pnpm gate:local -- --required` (com `WORKFLOW_LINT_DOCKER=1`) na árvore final: **53/53 em 35,3 min, `exit=0`** (`r4-gate-gate-local.txt`). API 741 suítes e **10.688/10.688**; lint da API `require-await` 285/285 e dívida 880 (igual); front **3.944/3.944**; loja **1.473/1.473** com **JS total 246.246 B ≤ 246.246** (normalizado) e entrada 92.240 ≤ 93.715; integração com Postgres real 145 suítes e **1.187/1.187** (833 s, inclui a migration `20261003120000_loja_r4_agendamento_desligado` num banco descartável); conta nova OK.
  - A rodada 1 (`r4-gate-gate-local-run1.txt`) deu 52/53: a integração passou 1.187/1.187, mas levou 967 s e estourou o teto de 900 s da etapa (`INDETERMINADO (timeout)`). A máquina **não estava quieta**: o cliente do League of Legends do dono abriu às 10:21 e uma partida às 10:24, no meio da etapa. Não mexi no teto; repeti a prova inteira às 11:19 e ela passou em 833 s.
- Loja nos três perfis (beta, online e link público): **PASS, 0 falha**. CLS 0 nos 42 cenários do PUB-03. **48 estados de mensagem por perfil, 0 violação** de duas linhas (incluindo o estado novo `acompanhamento-cartao-recusado` a 360/390, claro e escuro). Percursos: 11, 29 e 25 superfícies medidas, 0 violação.
- **Recusa do cartão (k1)**: `card-online-refused` (AMOUNT, sem "Usar outro cartão") e `card-online-declined` (ISSUER_DECLINED, com "Usar outro cartão"), celular e desktop, 1 token cada.
- **k2 de ponta a ponta (novo)**: o dublê do provedor responde 400 com a causa 4037, o 402 se perde, o cliente recarrega, o replay sai com a mesma chave e sem token, e o **acompanhamento** diz "Cartão recusado / Nada foi cobrado. Peça de novo com Pix ou outro cartão.". Não diz o prazo, não culpa a loja e não repete o motivo do ticket. Teve 1 pedido, 1 cobrança, 1 criação no provedor, a leitura com `paymentView=v2` e 0 violação a 390 e 360 (§3.1).
- Recuperação de pagamento **PASS, 4 casos** (Pix sem e com recarga, cartão com recarga, o k2): 1 pedido, 1 cobrança, mesma chave. Jornada de cupom **11/11**. Recuperação de deploy **4/4**. Operações no celular **4/4** (estava morto desde #402/#405; consertado, §3.2). Portal do motoboy **PASS**. Painel `--route=/app/settings` **PASS** (7 casos de tamanho, 225 estados da aba, 0 falha). Painel inteiro, claro e escuro: 0 falha de qualidade e as **mesmas 25 regressões estruturais** da R3, idênticas texto a texto (§4). Monitor sintético **24/24**.
- Pagamento: três pinos foram repinados pelos agentes, com o diff e o motivo ao lado de cada um (§5). **A revisão de pagamento continua obrigatória antes do merge.**

---

## 1. O que entrou na árvore

| Frente | O que mudou |
|---|---|
| Loja (agente R4-loja) | **k1**: lê o motivo fechado do 402, mostra a frase curta do servidor (ou a reserva, se passar de 50 caracteres), some "Usar outro cartão" no AMOUNT e mostra "Corrigir dados" nos dados. **k2**: `api.trackOrder` com `?view=v5&paymentView=v2`, fora dos blocos congelados; o acompanhamento do cartão recusado ganha título, corpo e "Pedir de novo com Pix". Repino de `schemas:paymentStatus`. Medida do JS normalizada (commit e hashes) e cortes de −1.632 B (React direto, grupos de pedaços, m20). A mesa diz "Confirme a conta ou siga como visitante." fora do bloco `submit`. Catraca regravada só com melhoras |
| API (agente R4-api) | **k1**: `cardRefusalReason` no `declined` e no corpo do 402 (repinos de `payments/**` e de `cobrarCartaoSeNecessario`). **k2**: `CARD_REFUSED` em `PublicPaymentStatus`, só com `paymentView=v2`. Títulos de erro da loja ≤ 50 caracteres. Agendamento desligado: migration, padrão do schema e fallbacks `false`. N1 (`malformed`/`truncated`) e N2 (texto do pino) |
| Painel (agente R4-admin) | E12: contador "No celular: N linhas", medido com as fontes da loja (17 superfícies, 1.423 frases, 0 divergência). Chaves i18n mortas de agendamento e SMS removidas. Pacote das 25 regressões para o dono (`r4-admin-regressoes/index.html`). Regra das duas linhas nos avisos da aba, a 390 px |
| Integração (este relatório) | k2 de ponta a ponta no gate de recuperação (§3.1). Gate de operações no celular ressuscitado (§3.2). Nota N2 esclarecida em `r3-final.md:15` (§3.3) |

## 2. Reconciliação k1/k2, migrations e i18n

| Ponto | API | Loja | Prova |
|---|---|---|---|
| **k1**: corpo do 402 | `{ code: 'PUBLIC_ORDER_CARD_DECLINED', message, cardRefusalReason }`. Enum fechado `CARD_REFUSAL_REASONS` (`payment-charges.service.ts`): AMOUNT, PAYER_DOCUMENT, PAYER_EMAIL, CARD_TOKEN, CARD_DATA, INSTALLMENTS, GENERIC, ISSUER_DECLINED | `ShopError.cardRefusalReason` aceita só o espelho `CARD_REFUSAL_REASONS` (`api.ts`); um valor desconhecido ou ausente vira `null`, e a tela faz o de antes | `pub03-contract.test.mjs` lê a lista da API e exige igualdade; `cartao-online-no-link.spec.ts` confere o corpo inteiro do 402; os dois percursos de recusa no navegador |
| **k1**: frase | criação ≤ 50, emissor ≤ 46, reenvio sobre FAILED 41 ("Nada foi cobrado: este cartão não passou.") | acima de 50 caracteres cai em `tx.checkout.cardRefusedFallback` | specs da API e `checkout-experience.behavior.test.ts` |
| **k2**: vocabulário | `CARD_REFUSED` só com `paymentView=v2` (`readPublicTrackingPaymentView`); sai para CARD + FAILED + marcador `CARD_DECLINED:` + sem `paidAt` + sem intenção de estorno; o marcador vira booleano no controller e não atravessa | o enum congelado `schemas:paymentStatus` aceita `CARD_REFUSED` (repino de uma palavra); só `trackOrder` manda `paymentView=v2`, e `track` congelado segue byte a byte | `payment-status-contract.test.ts` (união da API = enum da loja); `public-order-tracking.spec.ts`; `public-tracking-view.spec.ts`; k2 no navegador (§3.1) |
| **k2**: desvio do contrato | O contrato dizia "os clientes antigos ignoram o campo", e isso é **falso**: o enum da loja é fechado e um valor novo derruba a resposta inteira. Por isso o servidor exige o opt-in (`paymentView=v2`). **Aceito pela integração.** Matriz de deploy: loja velha + API nova recebe `EXPIRED`; loja nova + API velha também recebe `EXPIRED` (a API velha ignora o parâmetro); um `paymentView` desconhecido é ignorado, nunca dá 400 | — | lido nos dois lados; a leitura dupla do k2 (`?view=v5` do `track` congelado, depois `?view=v5&paymentView=v2`) está no recibo |
| **Migration** | `20261003120000_loja_r4_agendamento_desligado`: muda o padrão para `false` e desliga toda filial ligada. É idempotente e diz no comentário como reverter. O schema e os fallbacks acompanham, e um spec prende os três | a loja só valida `schedule.enabled` | integração 1.187/1.187 em banco descartável com as 296 migrations; o `migrate diff` do agente API não mostra diferença em `BranchSettings` |
| **i18n** | os títulos de erro mudaram de texto; os códigos e campos não | as frases do m20 mudaram de lugar sem mudar uma letra; os testes do painel que leem a loja (`welcome-rules`, `storefront-phone-lines.contract`, `storefront-shell-contract` e outros 3) dão **50/50** na árvore integrada | etapas 37, 41 e 47 do `gate:local` |

Nada foi renomeado entre as pontas: a loja consumiu os nomes que a API escreveu.

## 3. O que a integração mudou

### 3.1 k2 de ponta a ponta: o 402 que se perde termina no acompanhamento certo

**O que faltava.** O estado `acompanhamento-cartao-recusado` da loja é semeado: prova o desenho e o parâmetro, mas não o caminho que gera o defeito N4. Um pedido cujo 402 se perdeu chegava ao acompanhamento e lia "O prazo de pagamento terminou".

**O que entrou**, em `scripts/check-menu-payment-recovery.mjs`, o caso `card-online-refused` (com recarga):

1. **Recusa.** O dublê do provedor responde **400 com a causa 4037**. O dublê do servidor decide como `recusaComprovadaNaCriacao` decide e devolve o 402 com `cardRefusalReason: AMOUNT`.
2. **Perda.** `loseRefusedResponse` anota o 402 no diário de servidor e entrega à loja só a rede caindo. O desfecho fica desconhecido.
3. **Replay.** O cliente recarrega. O comando congelado sai de novo, com a **mesma chave** e **sem o token**. O servidor responde como o real responde: a fase 1 é idempotente e devolve o recibo, e a fase 2 sem cartão passa por `assertTicketPaymentNotRefused`, que não lança para o marcador `CARD_DECLINED:`.
4. **Acompanhamento.** O dublê diz `RECUSADO` e mostra `CARD_REFUSED` **só** para quem manda `paymentView=v2`.

**O que o caso exige.** O título é "Cartão recusado". O corpo é uma frase só, começando por "Nada foi cobrado.". Não aparecem o prazo, "A loja não pôde aceitar" nem o motivo do ticket. "Fazer outro pedido" está no rodapé. O corpo do desfecho foi medido pela sonda das duas linhas a 390 e a 360. O diário mostra 2 tentativas, 1 pedido, 1 cobrança, mesma chave e mesmo comando. O provedor teve 1 criação, recusada antes da recarga, e 0 no documento recuperado. Pelo menos uma leitura do acompanhamento levou `paymentView=v2`.

**Resultado** (`r4-gate-k2-acompanhamento.txt`):
- PASS;
- leituras `?view=v5` (a confirmação congelada) e `?view=v5&paymentView=v2` (a tela);
- o corpo ocupa 2 linhas a 390 e a 360, com 0 violação.

Dois ajustes de harness no caminho:
- **Mensagem da CSP.** A conferência de CSP do documento recuperado passou a dizer **qual** violação aconteceu; antes, só "1 !== 0".
- **Recarga.** O caso roda com recarga, como o `card-online`. O documento do formulário do cartão carrega a mesma violação `inline` (`script-src-elem`) que **todo** percurso de cartão do gate principal registra e não conta: 6 no online da R4 e 6 no da R3. Ela é anterior à R4.

**Observação de UX, medida.** "Pedir de novo com Pix" **não** apareceu neste caminho. O pedido só entra no histórico do aparelho quando o cliente ligou a memória do aparelho, e o padrão é desligado (`state/customer.ts:125`, por leitura do código). Quem cai no N4 sem memória vê só "Fazer outro pedido". O estado semeado prova o botão quando há histórico.

### 3.2 `check-menu-mobile-operations.mjs`: estava morto desde #402/#405 (anterior à R4)

O agente da loja atualizou o corpo do 402 do dublê, mas não rodou o gate. Rodei: **0/4**. Os três primeiros casos morriam em "elemento inexistente" no botão de enviar. A página do cartão de #402/#405 só devolve o fechamento depois do "Confirmar", e o roteiro nunca tocava nele. A revisão de engenharia da R3 já dizia que o roteiro "não passa daí". Recibo do antes: `r4-gate-menu-mobile-operations-antes-do-conserto.{txt,json}`.

O conserto tem duas partes:
- **O toque que faltava.** `.shop-cardpay__confirm` e a espera pelo fechamento, como nos roteiros irmãos.
- **O CTA medido com o teclado aberto** (caso de 430×800 reduzido a 340 px). No fechamento continua o enviar da **barra fixa**, visível e livre sem rolar, como antes. Na página do cartão, o CTA é o "Confirmar", que fica **no fim do formulário, sem barra fixa, por desenho**. Com o campo centrado, ele mora abaixo da dobra (y = 522 px numa tela de 340). O gate rola até ele e exige que o centro do botão receba o toque, sem nada fixo por cima. O relatório guarda `ctaNeededScroll: true`.

**Resultado: 4/4 PASS** (`r4-gate-menu-mobile-operations.{txt,json}`, rodado depois do 2º `gate:local`):
- recusa com saída por Pix a 320;
- resposta perdida com replay a 390, escuro;
- recarga a 360;
- cartão lento com viewport reduzido a 430, escuro.

Todos com 1 pedido criado; no replay, mesma chave e sem cartão.

**Isto é decisão de produto e fica escrito** (§7, item 6): se o dono quiser o "Confirmar" visível com o teclado aberto, o desenho da página do cartão precisa mudar. A medida já está no gate.

### 3.3 N2 da revisão final de pagamento

`r3-final.md:15` agora diz "repinado uma vez **nesta etapa do corretor** (em toda a R3 foram três: `95eee35b → 08d9ab49 → bc11e70f → fd4c53cf`)". O agente da API corrigiu o mesmo no comentário do pino.

## 4. Provas (comando → resultado)

Tudo pelo PowerShell, com Node 22.23.3 portátil e Postgres e Redis locais, nesta ordem:
- `gate:local` (rodada 1) às 10:01;
- os navegadores, no `apps/menu/dist` que a etapa 46 dele construiu;
- `gate:local` (rodada 2) às 11:19, com as operações no celular depois dele.

Entre o início da rodada 1 e o fim, o único arquivo de fonte que mudou foi `scripts/check-menu-mobile-operations.mjs` (§3.2), conferido com `find -newer`; os outros só são artefatos de build. Os navegadores da rodada 1 valem para a árvore final. Recibos `r4-gate-*` nesta pasta, todos em LF e sem BOM.

| Comando | Resultado | Recibo |
|---|---|---|
| `pnpm gate:local -- --required`, rodada 2 (árvore final) | **53/53** em 35,3 min, `exit=0`. API 10.688/10.688; lint 285/285, dívida 880; front 3.944/3.944; loja 1.473/1.473, JS total 246.246 B, entrada 92.240 B, entrada + pré-carregados 118.625 B; integração 1.187/1.187 em 833 s | `r4-gate-gate-local.txt` |
| `pnpm gate:local -- --required`, rodada 1 | 52/53: a etapa 52 deu `INDETERMINADO (timeout)` após 900 s, com 1.187/1.187 passando em 967 s, sob a carga do jogo; o resto igual | `r4-gate-gate-local-run1.txt` |
| `check-menu-browser-quality.mjs` (beta) | **PASS**: 10 percursos, 14 cenários do PUB-03, 48 estados, 11 superfícies, 0 violação | `r4-gate-menu-browser-beta.{txt,json}` |
| `… --include-conditional-online-payment` | **PASS**: 18 percursos; `card-online`, `card-online-refused` (AMOUNT, sem "Usar outro cartão") e `card-online-declined` (com ele) com `tokenRequests = 1`; 29 superfícies, 0 violação | `r4-gate-menu-browser-online.{txt,json}` |
| `… --include-conditional-public-link` | **PASS**: 16 percursos; 25 superfícies, 0 violação | `r4-gate-menu-browser-public-link.{txt,json}` |
| `… --only-message-states --message-shots` | **PASS**: 48 medições, 0 violação, 48 capturas (incluindo `acompanhamento-cartao-recusado`) | `r4-gate-menu-message-states.{txt,json}`, `r4-gate-shots/mensagens/` |
| `check-menu-payment-recovery.mjs` | **PASS, 4 casos**, incluindo o k2 (§3.1) | `r4-gate-menu-payment-recovery.{txt,json}`, `r4-gate-k2-acompanhamento.txt` |
| `check-menu-coupon-journey.mjs` | **PASS, 11/11** | `r4-gate-menu-coupon-journey.{txt,json}` |
| `check-menu-deploy-recovery.mjs` | **PASS, 4/4** | `r4-gate-menu-deploy-recovery.{txt,json}` |
| `check-menu-mobile-operations.mjs` | antes 0/4; depois do conserto **4/4** | `r4-gate-menu-mobile-operations*.{txt,json}` |
| `check-courier-browser-quality.mjs` | **PASS** | `r4-gate-courier-browser.{txt,json}` |
| `check-web-browser-quality.mjs --route=/app/settings` | **PASS** (`exit=0`): 7 casos de tamanho (o `desktop` mede também o laptop), 225 estados da aba, 0 falha | `r4-gate-web-browser-settings.txt` |
| `check-web-browser-quality.mjs`, claro e `--theme=dark` | **0 falha de qualidade** nos dois. `exit=1` só pelas 25 regressões estruturais: as mesmas chaves e os mesmos textos da R3 nos dois temas (`/app/settings`, `/app/settings/subscription`, `/app/delivery`, `visualAnchors` do `short`). Nenhuma nova, nenhuma sumida, nenhuma baseline regravada | `r4-gate-web-browser-{light,dark}.txt`, `r4-gate-web-browser-regressoes-vs-r3.txt` |
| `node --test services/synthetic-monitor/test/synthetic-monitor.test.mjs` | 24/24 | `r4-gate-synthetic-monitor.txt` |
| Catraca da loja: HEAD × árvore (guarda do agente da loja, rodada de novo por mim) | 0 número pior, 25 melhores, 0 entrada nova ou sumida; vitais do PUB-03 iguais aos gravados | `r4-gate-menu-baseline-guard.json` |
| Antes da prova, focados: loja `pub03-contract`, `payment-rail-freeze`, `payment-status-contract`, `checkout-experience`, `order-experience`, `public-api-transport` | 68/68 | — |
| Antes da prova, focados: API `payment-rail-freeze`, `public-order-tracking`, `public-tracking-view`, `card-creation-refusal` (os dois), `public-store-error-copy`, `public-store.controller.contract`, `cartao-online-no-link` | 8 suítes, 340/340 | — |
| Antes da prova, focados: os 6 testes do painel que leem a loja | 50/50 | — |

### 4.1 INP do PUB-03 (ms; CLS 0 nos 42 cenários)

| Cenário | beta | online | link público | Mediana |
|---|---|---|---|---|
| `mobile-360-light` (X16) | 48 | 48 | 48 | **48** |
| `mobile-390-light` (X16) | 48 | 48 | 40 | **48** |
| `mobile-360-android-slow-cpu` | 96 | 72 | 120 | 96 |
| `mobile-320-extreme-100-items-cart-8` | 104 | 120 | 128 | 120 |

Ficaram 8–16 ms acima da R3 (40/32), medidos com o cliente do jogo consumindo ~1,4 núcleo. Todos dentro do `PUB03_BUDGET`, que não mudou.

## 5. Pinos de pagamento (revisão obrigatória antes do merge)

| Pino | De → para | O que mudou | Onde está o motivo |
|---|---|---|---|
| Manifesto `payments/**` (47 arquivos, 2 alterados) | `fd4c53cf…` → `900ef9cf…` | `cardRefusalReason` no `declined` de `chargeReservedCard` (dado a mais no retorno); N1 em `mercadoPagoErrorCauses` (só pode **deixar** de gravar FAILED) | `services/api/src/public-store/payment-rail-freeze.spec.ts`; diff em `scratchpad/r4-api/repin-payments.diff` |
| Bloco `[freeze:cobrarCartaoSeNecessario]` | `fa68b1c3…` → `c51a7101…` | uma linha no corpo do 402 e duas de comentário | idem; `scratchpad/r4-api/repin-public-order-service.diff` |
| Bloco `[freeze:schemas:paymentStatus]` da loja | `5f99b6c9…` → `efbbbb4d…` | uma palavra na lista fechada (`CARD_REFUSED`) | `apps/menu/payment-rail-freeze.test.mjs`; `scratchpad/r4s/repin-schemas-paymentStatus.diff` |

Nenhum dos três cria cobrança nem muda valor, payload, chave de idempotência, tokenização, journal ou recuperação. Pix e cartão foram provados de novo no navegador: os perfis online, a recuperação (4/4) e as operações no celular (4/4). O que a integração mudou em scripts de gate (§3.1, §3.2) não toca nenhum pino.

## 6. Regras do dono, conferidas

- **Nenhum teto subiu.**
  - O JS da loja desceu de 247.983 para 246.246 B (normalizado), e a entrada seguiu na catraca de 93.715 B.
  - O teto da etapa de integração (900 s) não foi mexido: refiz a prova.
- **Nenhuma asserção ficou mais fraca.**
  - O gate de operações no celular passou de morto a 4/4.
  - Na página do cartão, a regra do CTA mede o botão que existe lá e diz que precisou rolar (§3.2).
  - O caso k2 é afirmação nova.
- **Duas linhas.** Os 48 estados × 3 perfis, as 65 superfícies de percurso e o corpo do k2 a 390/360 deram 0 violação.
  - "Pedir de novo com Pix" foi medido pela sonda no estado semeado (rótulo em 1 linha, altura e respiro), nos dois temas e nas duas larguras.
  - "Corrigir dados" não aparece em nenhum percurso do gate: os dois percursos de recusa são AMOUNT e emissor. Ele fica provado só pelo teste de comportamento. Ocupa o mesmo lugar de "Usar outro cartão", que é medido, e tem rótulo mais curto.
- **Sem toast.** O cartão recusado fala no próprio desfecho, e o contador do painel é uma linha embaixo do campo.
- **Sem GitHub Actions.** A prova é local.
- **LF.** Os dois scripts tocados estão sem `\r` e `git diff --check` está limpo. Os recibos foram normalizados (sem BOM).

## 7. O que fica (dono, revisores)

1. **Revisão de pagamento** dos três pinos do §5, antes do merge.
2. **Efeito da migration em produção.** No deploy, toda filial fica com `publicScheduleEnabled = false`, por decisão do dono. Uma aba anterior à R3 que ainda mande `scheduledFor` recebe 400 `PUBLIC_ORDER_SCHEDULE_REFUSED` ("Esta loja não aceita agendamento. Peça para agora.") e nada é criado. A R3 recomendava esperar 48 h depois do deploy dela.
3. **As 25 regressões estruturais do painel.** O pacote `r4-admin-regressoes/index.html` recomenda aceitar todas, e elas continuam idênticas (§4). Aceitar é rodar `pnpm check:web:browser:rebaseline` no container Linux; gravar no Windows é proibido.
4. **Texto padrão do Clube** ("Peça o que você gosta e troque seus pontos por recompensas."). Dá 3 linhas a 360 px na loja real, e o painel agora avisa sobre o próprio padrão. O texto mora em três lugares que precisam ficar iguais (API `storefront-loyalty-teaser.ts`, loja `loyalty-teaser.ts`, painel `storefrontV5.club.defaults.description`) e veio do desenho aprovado. Por isso **não** mudei. Decisão do dono; proposta do agente do painel: "Peça e troque seus pontos por recompensas.".
5. **Regra das duas linhas no banner.** `messageLinesProbe` conta `.shop-banner__copy` inteiro como uma mensagem, e o painel conta por texto. Hoje não dispara porque os fixtures do gate não têm banner. Decidir se a regra vale por banner ou por texto.
6. **"Confirmar" da página do cartão com o teclado aberto.** Fica abaixo da dobra e pede rolagem (§3.2). Fica sem barra fixa por desenho; mudar é decisão de produto.
7. **"Pedir de novo com Pix"** só aparece com a memória do aparelho ligada (§3.1). Quem perdeu o 402 sem memória refaz o pedido do zero. Ainda no acompanhamento recusado, o cabeçalho segue "Pedido enviado" e há "Copiar link"/"Compartilhar", como em todo desfecho ruim de antes. É para o revisor de UX olhar; o "R$ 0,00" da captura é do fixture do estado semeado.
8. **`delivery-pin-adjust`.** As duas entradas da catraca ainda têm o toque de consentimento aposentado. Só se re-medem com um build que tenha `VITE_MAPBOX_PUBLIC_TOKEN`, o que é uma parede de ambiente. Estão em `pendingRemeasure`, e o contrato só deixa a lista diminuir.
9. **O teto do JS é igual ao medido** (246.246). Como a medida agora é determinística, qualquer crescimento da loja reprova até sair o mesmo tanto em outro lugar.
10. **Cerca de 200 chaves `storefrontV5` com cara de mortas** não foram removidas: há modelos de chave dinâmicos, e sem prova estática não é seguro.
11. **"Não salvo"** quando o rascunho volta ao valor salvo: defeito cosmético anterior a esta onda, sem escrita.
12. **Banco local** com migrations de outros ramos (`20260805…`), que `migrate status` acusa como drift. Anterior a esta onda; não toquei.

## 8. Notas

- **Concorrência.** Durante a integração rodaram também o revisor de UX da R4 (com a trava até 09:58) e o revisor de pagamento da R4 (só leitura; ele copiou o diff do meu caso k2). Nenhum mudou código: só meus dois scripts mudaram depois das 10:01. O dono jogou durante a rodada 1 e boa parte dos navegadores; os números de INP do §4.1 carregam isso.
- **Arquivos da integração.**
  - No repositório: `scripts/check-menu-payment-recovery.mjs` (caso k2 e mensagem da CSP) e `scripts/check-menu-mobile-operations.mjs` (Confirmar e CTA por tela), comentados em pt-BR.
  - Na auditoria: `r3-final.md:15` (N2) e os recibos `r4-gate-*`.
  - Fora do produto (`scratchpad/r4-int/`): `proof.ps1`, `lock-refresher.sh`, `cmp-regressions.mjs`, `normalize-receipts.mjs`, as pré-checagens `pre-recovery*.{txt,json}` e `mobops-*.{txt,json}`, e as impressões digitais da árvore antes de cada rodada.
- **Trava** devolvida às 11:55, sem Chrome vivo.
