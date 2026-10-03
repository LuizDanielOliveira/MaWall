# R3: integração e prova final (03/10/2026)

Ramo `fix/loja-v5-r3`, base `8a4c7355` (= `origin/main`, R0 #410 e R1+R2 #411 mescladas). Tudo no mesmo checkout, **sem commit, push, stash ou checkout**, sem `pnpm install`, sem Railway. Toda corrida de navegador e o `gate:local` passaram pelo semáforo (`r3-browser.lock`, rótulo `r3-integrator`, renovado a cada 4 min).

Entradas: os relatórios dos agentes A, B e C, o polimento das "duas linhas" (`r3-polish.md`, pedido do dono de 03/10) e o plano (`r3-plan.md` com o adendo de 02/10).

## Veredito

**Verde depois das correções** (`green-after-fixes`).

- `pnpm gate:local -- --required`: rodada 1 com **51/53**. As duas etapas vermelhas eram defeitos reais da árvore integrada (§2.3 e §2.4); depois de consertadas, as etapas afetadas passaram de novo, e a rodada 2, na árvore final, deu **53/53** (`[gate:local] OK - 53 etapas verdes em 32.1 min (required)`, `exit=0`).
- Loja, nos três perfis (beta, online e link público): **0 falha**. X16 fechado: INP de 32–56 ms a 360 e 390 px, contra 248–272 ms na R1+R2. CLS 0 em todos os 42 cenários. A regra das duas linhas mediu 32 estados e 60 superfícies de percurso, com **0 violação e sem exceção** (a única, a recusa do cartão, saiu, §2.1).
- Pagamento: Pix e cartão com 1 pedido e `tokenRequests = 1`; recusa do cartão com a frase curta e a saída pelo Pix; recuperação **PASS** (1 pedido, 1 cobrança, mesma chave). Nenhum bloco `[freeze:…]` mudou: `payment-rail-freeze.test.mjs` sem repino. O manifesto `payments/**` foi repinado **uma vez a mais**, pelo próprio P0 (§2.1).
- JS total da loja: **247.975 B** no SHA atual (base da R3: 252.333; −4.358). O teto **desce** de 248.612 para **248.097** (§2.2). Ainda faltam ~1,5 KB para 246.525: isso fica para a R3b.
- Painel (`--route=/app/settings`): **PASS** em 7 tamanhos, 177 estados, clique real em 29 de 29 cartões (o cartão do SMS saiu).
- Painel inteiro, claro e escuro: 0 falha de qualidade. Ficam as mesmas 25 regressões estruturais que já existiam na R1+R2.
- Monitor sintético: 24/24.

O que segue com o dono ou com os revisores está no §6.

---

## 1. O que entrou na árvore (quem fez o quê)

| Frente | Dono | O que mudou |
|---|---|---|
| Bytes, App, acompanhamento, boas-vindas | Agente A | C4 a C9 e a varredura A1. O agendamento saiu da loja (C9; o servidor ainda aceita `scheduledFor`). m28 "Na mesa" só com QR. UX m6: sem pop-up para conta que já pediu. UX m12: foco no h1. m20 no App |
| Checkout, X16, gate | Agente B | F1, que traz a observação para a vista e lhe dá foco (X16). m36: página única com conta exigida. Recusa do cartão no checkout (P0, lado da loja). UX m10/m7, numeração por contador, m22, m25 no gate, cobertura `--js-coverage-out`, CSS morto |
| Desenho, entrada, CSS morto, IPv6, P0 da API | Agente C | m26–m35. C3: o SMS saiu da loja e da aba. IPv6 por /64. P0: `recusaComprovadaNaCriacao`, que transforma o 4xx do Mercado Pago em recusa tipada. 98 classes mortas removidas |
| "No máximo duas linhas, botão sem aperto" | Polimento (pedido do dono, 03/10) | Mesa não achada, sacola do topo, loja fechada (7 variantes), pop-up de boas-vindas e cartão fechado. A guarda `messageLinesProbe` com 11 estados. 56+ frases encurtadas. Defeito "Identificando a mesa…" eterno |
| Botão flutuante "Pergunte à Sinapse" desligado | Outra frente no mesmo checkout (`admin-sinapse-off`, decisão do dono de 03/10) | `SINAPSE_FLOATING_LAUNCHER = false` (`AppShell.tsx`). Saem as reservas de canto das telas e `sinapse-launcher-yield`. **Regravou as baselines estruturais do painel** (`scripts/baselines/web-browser-quality{,.dark}.json`, +688/−3.714 linhas, às 03:13, com rebase "cirúrgico" próprio) — ver §6 |

Os pedidos cruzados entre agentes já estavam aplicados quando a integração começou (conferi cada um, §3), exceto os quatro do §2.

## 2. O que a integração mudou

### 2.1 P0: a frase da recusa do cartão cabe em duas linhas (e a exceção da guarda saiu)

Com a tabela do agente C, a recusa do teste real do dono (cartão de R$ 0,10, causa `4037`) aparecia assim: "**Não foi possível pagar com cartão.** Nada foi cobrado: este valor não pode ser pago com cartão. Escolha Pix ou outra forma de pagamento." São ~135 caracteres, 4 linhas a 360 px. Era a única exceção (`SERVER_COPY`) da regra do dono, "mensagem com no máximo 2 linhas".

- `services/api/src/payments/payment-charges.service.ts`: `MENSAGEM_DE_RECUSA_NA_CRIACAO` passou a ter no máximo 50 caracteres por família. A saída já está nos botões do bloco ("Pagar com Pix" / "Usar outro cartão"):
  - AMOUNT: "Nada foi cobrado: valor não aceito no cartão."
  - PAYER_DOCUMENT: "Nada foi cobrado: o CPF não foi aceito."
  - PAYER_EMAIL: "Nada foi cobrado: o e-mail não foi aceito."
  - CARD_TOKEN: "Nada foi cobrado: digite o cartão de novo."
  - CARD_DATA: "Nada foi cobrado: confira os dados do cartão."
  - INSTALLMENTS: "Nada foi cobrado: escolha outras parcelas."
  - GENERIC: "Nada foi cobrado: este cartão não passou."
- Tabela de causas, famílias, marcador, CAS e busca pela referência: **byte a byte iguais**.
- `payment-rail-freeze.spec.ts`: manifesto `payments/**` repinado de `08d9ab49…` para **`bc11e70f…`**, com o motivo ao lado do pino. Mesmo P0, mesmo arquivo, só as frases. Nenhum outro pino mudou.
- `card-creation-refusal.spec.ts`: a frase por família, mais um teto novo, `^Nada foi cobrado: ` e ≤ 50 caracteres. A AMOUNT é conferida inteira. Antes ele exigia "Pix" na frase; agora o Pix é botão, provado no percurso `card-online-refused`.
- Loja: `checkout-experience.behavior.test.ts` usa a frase nova. O gate (`CARD_CREATION_REFUSAL_4037`) confere a frase inteira. A exceção `SERVER_COPY` saiu de `messageLinesProbe`, e `pub03-contract.test.mjs` passou a exigir que ela **não** volte.
- Prova:
  - API focada 80/80 (`card-creation-refusal`, `payment-rail-freeze`, `cartao-online-no-link`);
  - percurso `card-online-refused` no celular e no desktop, PASS: 1 tentativa, 1 token, saída pelo Pix e **0 violação de duas linhas no bloco da recusa**, agora medido.

O que **não** mudou: as frases da recusa do **emissor** (`mercadopago-card.client.ts` `CARD_DECLINE_MESSAGES`, PagBank) continuam com 90–110 caracteres e caem no mesmo bloco. Elas são congeladas fora do P0, e nenhum percurso do gate passa por elas. A decisão é do dono, com revisão de pagamento (§6).

### 2.2 O teto do JS total: o pior medido, não o de um SHA

O build hermético grava o commit no bundle (`VITE_APP_COMMIT`), e os nomes dos pedaços carregam hash. Construí a **mesma árvore 12 vezes**, cada uma com um SHA diferente (`r3-gate-js-budget.txt`). O total variou de **247.902 a 248.097 B**, com amplitude de 195 B. No SHA atual, `8a4c7355`, deu 247.975, igual à etapa 47.

Um teto no número de um SHA só (o "+0" ao pé da letra) reprovaria por sorteio o SHA do merge (~60% das amostras ficaram acima de 247.975), e "teto não sobe" deixaria o merge preso por ruído. Por isso gravei **`totalJs: 248_097`**, o pior medido dos 12 SHAs, com a conta no comentário:

- é o medido desta árvore, sem margem inventada;
- fica 515 B abaixo do teto da R3 (248.612) e 4.328 B abaixo do da R1+R2 (252.425).

Risco residual: com média 247.985 e desvio de ~61 B, um SHA novo passa de 248.097 em ~3% das vezes. A cura definitiva é normalizar o commit e os hashes antes do Brotli, dentro do teste. Essa mudança é de método da catraca: fica para a R3b, junto da volta a 246.525.

Entrada: 92.552–92.717 B, contra a catraca de 93.715. CSS: 54.913 B.

### 2.3 Vermelho da rodada 1, etapa 37: frase da loja copiada no painel

O `welcome-rules.test.mjs` exige que a aba Loja pública cite a frase que o cliente lê **palavra por palavra**. O polimento encurtou `ta.coupon.generic` na loja ("Confira o código com a loja: pode ter vencido ou não valer aqui."), mas a citação do painel ficou com a frase velha.

- Correção: `clients.pt-BR.ts` e `clients.en-US.ts` (`welcome.quotes.generic`) com a frase nova.
- Reprova: etapa 37, 3.939/3.939; etapa 36, build do painel; etapa 41, i18n.

### 2.4 Vermelho da rodada 1, etapa 33: `require-await` 287 > 285

O spec novo `store-customer-password.ip-bucket.spec.ts` (o `ipBucketOf` no teto de "esqueci a senha", pedido do agente C) tinha dois dublês `async` sem `await`.

- Correção: os dublês devolvem `Promise.resolve(...)`.
- Reprova: orçamento de lint da API 285/285 e dívida total 880, igual à R1+R2. O spec dá 3/3.

### 2.5 Outros

- Varredura de CSS morto depois do corte do `DoneScreen` antigo (pedido do C): nenhuma classe morta nas 32 folhas da loja. Só aparecem `is-now`, `is-next`, `is-ok`, `is-bad` e `is-previous`, que são montadas por template (`is-${…}`) e estão vivas.
- LF: todos os arquivos tocados e novos estão em LF. `git diff --check` limpo.

## 3. Pedidos cruzados: estado final

| Pedido | De → para | Estado |
|---|---|---|
| Tirar `nextOpenAt`/`canScheduleWhenClosed` das props do `CheckoutScreen` | A → B | feito |
| Caso `welcome-account-returning-no-popup` + sonda de foco | A → B | feito (jornada de cupom, 11 casos) |
| `.shop-pix__clock` morto | A → C | feito |
| Contrato de classes do m30 | A → C | substituído pelo polimento: código em linha própria e condições em 1 linha; painel com 449 px (390) e 446 px (360) |
| `rejectedTransaction` no `<CheckoutScreen>` | B → A | feito (`App.tsx:3038`) |
| Regras mortas `.shop-done2__*`, `.shop-track*`, `.shop-eta*` | B → C | feito; a varredura dá 0 |
| `check-menu-payment-recovery` no `dist` final | B → integrador | **PASS** |
| Espelho da exigência de conta sem OTP | C → A | feito (`public-response-schemas.ts:711`) e espelhado no servidor (`store-account-requirement.ts`: só a senha conta como porta) |
| `ipBucketOf` no "esqueci a senha" | C → fora da posse | feito, mais o spec novo (com a correção de lint do §2.4) |
| Encurtar a tabela de recusas da API | polimento → API | **feito pela integração** (§2.1) |
| Medir de novo o online e o link público no SHA final | polimento → integrador | feito (§4) |
| CLS 0,0206 no `mobile-320-light` do link público | A → integrador | **não reproduziu**: CLS 0 nos 14 cenários dos três perfis |

## 4. Provas (comando → resultado). Recibos `r3-gate-*` nesta pasta

Tudo pelo PowerShell, com Node 22.23.3 portátil, Postgres e Redis locais. O `gate:local` também com `WORKFLOW_LINT_DOCKER=1`.

| Comando | Resultado | Recibo |
|---|---|---|
| `pnpm gate:local -- --required`, rodada 1 | 51/53. Vermelhas: 33 (lint da API) e 37 (contratos do front), consertadas no §2.3–2.4. API unitários 740 suítes e 10.591/10.591; integração com Postgres real 145 suítes e 1.187/1.187; loja 1.455/1.455; `JS total 247975 B`, entrada 92.638 | `r3-gate-local-run1.txt` |
| Etapas 33, 32 (spec), 36, 37 e 41, de novo depois do conserto | todas `exit=0`; lint da API 285/285 (dívida 880); front 3.939/3.939 | `r3-gate-local-rerun-*.txt` |
| `pnpm gate:local -- --required`, rodada 2 (árvore final) | **53/53** em 32,1 min, `exit=0`. API 10.591/10.591; lint da API 285/285 (dívida 880); front 3.939/3.939; loja 1.455/1.455 com `JS total 247975 B` ≤ 248.097 e entrada 92.638 ≤ 93.715; integração 1.187/1.187; conta nova OK | `r3-gate-local.txt` |
| `check-menu-browser-quality.mjs` (beta) | **PASS**: 10 percursos, 14 cenários PUB-03, 32 estados de mensagem; 0 falha | `r3-gate-menu-browser-beta.{txt,json}` |
| `… --include-conditional-online-payment` | **PASS**: 16 percursos (Pix, cartão e cartão recusado, celular e desktop); `card-online` e `card-online-refused` com `tokenRequests = 1` | `r3-gate-menu-browser-online.{txt,json}` |
| `… --include-conditional-public-link` | **PASS**: 16 percursos (cupom aplicado, recusado e vale na entrega) | `r3-gate-menu-browser-public-link.{txt,json}` |
| X16, rodadas 2 e 3 (`--journey=pickup-simple --viewport=mobile --pub03-scenario=mobile-390-light --pub03-scenario=mobile-360-light`) | 360: 32 e 40 ms; 390: 56 e 40 ms | `r3-gate-x16-run{2,3}.{txt,json}` |
| `check-menu-payment-recovery.mjs` | **PASS**: Pix sem e com recarga e cartão com recarga; 1 pedido, 1 cobrança, `sameKey: true`, `tokenRequests: 1` | `r3-gate-menu-payment-recovery.{txt,json}` |
| `check-menu-coupon-journey.mjs` | **PASS, 11 casos**, incluindo `welcome-account-returning-no-popup` e `checkout-account-single-{desktop,mobile}` | `r3-gate-menu-coupon-journey.{txt,json}` |
| `check-menu-deploy-recovery.mjs` | **PASS, 4 casos** | `r3-gate-menu-deploy-recovery.{txt,json}` |
| `check-courier-browser-quality.mjs` | **PASS** | `r3-gate-courier-browser.{txt,json}` |
| `check-menu-browser-quality.mjs --only-message-states --message-shots=r3-bench/mensagens` | **PASS**: 32 estados, 0 violação, 32 capturas | `r3-gate-menu-message-states.{txt,json}` |
| `check-web-browser-quality.mjs --route=/app/settings` | **PASS** (`exit=0`): 7 tamanhos, `settings-storefront` com 177 estados e 0 falha, clique real em 29 de 29 cartões | `r3-gate-web-browser-settings.txt` |
| `check-web-browser-quality.mjs` (painel inteiro, claro) e `--theme=dark` | **0 falha de qualidade** nos dois temas. `exit=1` só por **25 regressões estruturais**, as mesmas 25 da R1+R2 e da base `1e567491`: mesmas telas, tamanhos e propriedades (`/app/settings`, `/app/settings/subscription`, `/app/delivery`, `visualAnchors` do `short`). Os números vieram deslocados porque o botão da Sinapse saiu (por exemplo, texto −32 e interativos −1) | `r3-gate-web-browser-{light,dark}.txt` |
| `pnpm test:synthetic-monitor` | 24/24 | `r3-gate-synthetic-monitor.txt` |
| JS total em 12 SHAs | 247.902–248.097 B | `r3-gate-js-budget.txt`, `r3-gate-menu-chunks-depois.txt`, `r3-gate-menu-chunks-base-vs-final.txt` |
| API focada depois do §2.1 (jest) | 80/80 | — |
| Loja focada depois do §2.1 (`checkout-experience`, `pub03-contract`, `payment-rail-freeze`) | 46/46; `scripts/tests/menu-browser-quality-*` 28/28 | — |

### 4.1 X16 e PUB-03 (INP em ms; CLS em todos os cenários: 0)

| Cenário | beta | online | link público | X16 rodada 2 | X16 rodada 3 | Mediana |
|---|---|---|---|---|---|---|
| `mobile-360-light` | 40 | 40 | 40 | 32 | 40 | **40** |
| `mobile-390-light` | 40 | 32 | 40 | 56 | 40 | **40** |

O pior toque deixou de ser o `summary` da observação (264 ms na R1+R2) e passou a ser o "Continuar" da sacola (`.shop-order__cta`). Nenhum `PUB03_BUDGET` mudou, e nenhuma baseline da loja foi regravada. A catraca só registrou melhoras, que **não** foram gravadas: passos de `pickup-simple` 8→7, `modifier-item` 10→9 e outros, e `deadControls` 1→0 (o m25 do B).

O `cart-eight-items/desktop` tem `ctaBelowFold: 1`, que já é a baseline (`scripts/baselines/menu-browser-quality.json`). Não é regressão.

## 5. Bancada contra a lei (`r3-bench/`, `r3-bench.json`, 390×844 e 360×800, claro e escuro)

Sonda: `r3-bench/r3-bench-probe.mjs`, a bancada do agente C mais a sacola e o fechamento, rodada no `dist` final. Capturas dos estados do dono: `r3-bench/mensagens/` (gate `--message-shots`).

| Item | Critério do plano | Medido no build final |
|---|---|---|
| m26 cartão de lista | ≤ 142 px sem etiqueta; ≤ 160 px com etiqueta | 134–140 px sem e 159 px com, a 360 e 390 (a 320: 221–289 px, sem critério) |
| m27 etiqueta | sem corte | 0 de 5 cortadas a 320, 360 e 390 |
| m32 chips | 1º chip em x=16, sem rolagem lateral | 1º chip em 16; o último a 16 px da borda do trilho; rolagem da página 0 |
| m35 banner | contraste ≥ 4,5 | 8,22 (claro) e 16,24 (escuro) |
| m29 entrada | `img.shop-mark` e "Rede · Filial" | `IMG` de 60 px; "Fishop Peixaria · Fishop"; degradê da lei |
| m30 / pop-up do dono | painel ≤ 460 px; condições em ≤ 2 linhas | 449 px (390), 446 px (360) e 456 px (320); condições em **1 linha** de 14 px; código em linha própria |
| m31 montador | título = nome, 21 px | "Travessa de peixe meio a meio" a 21 px, em 2 linhas. O nome tem 29 caracteres, acima do critério de 28; ver a nota do C |
| m34 foco | h1 sem anel; botão com anel | h1 `outline: none`; botão "Cupons" com 3 px |
| m33 filial | `branchLabel` | subtítulo da página única "Fishop"; "Balcão Fishop" |
| 1j página única (UX m12) | blocos numerados por contador | 1 "Como receber", 2 "Pagamento" (o bloco do cupom não conta); "Entrar para fazer o pedido" à vista (m36) |
| 1l etapas | sem número | `content: ""`; "Etapa 1 de 3" |
| Mesa não achada | ≤ 2 linhas; botão inteiro | "**Não achamos esta mesa.** Leia o QR de novo ou chame a equipe." em 2 linhas; "Tentar novamente" com largura total e 44 px |
| Loja fechada (7 variantes) | ≤ 2 linhas | todas em 2 linhas a 360 e 390 (por exemplo "Fechada · abre hoje às 18:00" / "Veja o cardápio e peça quando abrir.") |
| Sacola do topo | pílula a ≥ 12 px da tela; número a ≥ 8 px da borda | regra do gate cumprida nos 4 estados (360 e 390, claro e escuro); na captura, o "15" fica dentro da pílula e a pílula longe da borda |

Não foi capturado: o bloco da recusa do cartão (exige o dublê do provedor do gate). Ele foi **medido** pela guarda no percurso `card-online-refused`: 2 linhas, botões com inset e altura, 0 violação.

## 6. O que fica (dono, revisores, R3b)

1. **Revisão de pagamento obrigatória antes do merge.** Cobre o P0 inteiro (tabela fechada de causas, FAILED por CAS, busca pela referência), as frases curtas do §2.1 e o repino `bc11e70f…`. O repino cita a regra do dono e o adendo, não uma aprovação escrita deste diff.
2. **Frases da recusa do emissor** (`mercadopago-card.client.ts`, PagBank), com 90–110 caracteres no mesmo bloco da loja. Encurtar exige mexer no adaptador congelado fora do P0. A decisão é do dono, com revisão de pagamento.
3. **A frente "Sinapse desligada" está no mesmo checkout.**
   - Ela regravou as baselines estruturais do painel (+688/−3.714). A R3 proíbe regravar baseline para passar, e quem decide se as baselines entram neste PR ou num PR próprio é o revisor e o dono.
   - O que **eu** provei do painel foi o escopo `--route=/app/settings`, sem baseline visual (por desenho do gate), e o `gate:local` (front 3.939/3.939, bundle e i18n).
   - Também rodei o gate do painel inteiro (claro e escuro) contra as baselines regravadas: 0 falha de qualidade. Sobram as mesmas 25 regressões estruturais da R1+R2, nas mesmas telas e propriedades, e nenhuma nova. Ou seja, o rebase da frente não escondeu regressão e não criou nenhuma. As 25 antigas continuam esperando o dono olhar as capturas (pendência 5 da R0).
4. **R3b:**
   - faltam ~1,45–1,57 KB para 246.525. O 1º alvo é o portal do motoboy (34,7 KB, fora da varredura A1);
   - tirar o ruído do SHA da própria medida (§2.2);
   - m20 nas telas grandes de conta;
   - C7 (textos duplicados);
   - as chaves i18n sem uso no painel (`storefrontV5.slotPreview`, `unlimited`, `options.15/30/60`).
5. **Títulos de erro do servidor** (`public-store-error-copy.ts`), que com a dica passam de 2 linhas. Nenhum percurso passa por eles. Também `App.tsx:1894` (frase de 80 caracteres dentro do bloco congelado `submit`).
6. **Parágrafos descritivos** (introduções da Conta, da entrada, do Clube e da exclusão) ficaram fora da regra das duas linhas por não serem mensagem. Se o dono quiser, a guarda já sabe medi-los.
7. **Melhoras de catraca não gravadas** (§4.1): gravar depois de olhar, com `pnpm check:menu:browser:update`.

## 7. Notas desta passada

- **Concorrência na máquina.** Durante a integração rodavam também o agente da Sinapse (até 03:12, com a trava) e o revisor de UX da R3 (com a trava das 03:12 às 03:17). Nenhum deles mudou código da loja ou da API durante as minhas rodadas: conferi pelos horários dos arquivos antes e depois do `gate:local`.
- **`pnpm` antes do `gate:local`.** O `pnpm` 11 rodou a própria verificação de dependências ("Lockfile is up to date… Already up to date", 1,7 s) e não mudou nada no `node_modules`.
- **Recibos.** Os `.txt` saíram do PowerShell 5.1; normalizei para LF e sem BOM no fim. Os `.json` são do próprio gate.
- **Arquivos da integração fora do produto.** A sonda da bancada é `r3-bench/r3-bench-probe.mjs`, cópia da do agente C mais a sacola e o fechamento. Os scripts de medida (`jitter.mjs`, `payments-manifest.mjs` e `summarize.mjs`) ficaram no scratchpad da sessão, em `r3-int/`. O `r3-gate-menu-build.txt` (do polimento) também foi normalizado para LF.
- **Trava devolvida** às 05:15, sem Chrome vivo.
