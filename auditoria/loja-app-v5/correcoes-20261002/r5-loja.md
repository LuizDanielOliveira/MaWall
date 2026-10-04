# R5, loja: os achados da galeria final, com antes e depois (03/10/2026)

Agente da loja (`apps/menu/**`, `scripts/check-menu-*.mjs` e a baseline deles). Ramo `fix/loja-v5-r5-fechamento`, sobre `c5dbbc63` (= produção `215a0044` na loja). Nada commitado. Não fiz commit, push, stash, checkout nem `pnpm install`, e não escrevi na produção. Da Railway eu só li o token público do Mapbox (sem imprimir o valor). Todo navegador rodou sob o semáforo `r3-browser.lock` (rótulo `r5-loja`, renovado a cada 2 min) e por PowerShell.

**Veredito: verde.** A1 a A5, o cartão salvo e os dois defeitos antigos de tela (1j e 1y) estão fechados, com medida antes e depois. O gate das duas linhas agora visita as telas por onde nunca tinha passado, e cada achado ficou com uma guarda que reprova se ele voltar. O `delivery-pin-adjust` foi medido de novo, com o token. O JS total caiu de 246.246 para **246.203 B** (−43), e o teto continua o mesmo.

## 1. O que mudou, com antes e depois

As medidas vêm do próprio gate (`messageLinesProbe`). O "antes" é o artefato de `c5dbbc63` (a cópia da galeria, `--dist=`), e o "depois" é a árvore da R5. O antes está em `r5-loja-antes-c5dbbc63-menu-message-states.json` e o depois em `r5-loja-menu-message-states.json`.

### A1. O aviso do topo do acompanhamento (todas as etapas)

O aviso (`NotificationBanner`) é título + corpo, e tem uns 192 px de largura a 360. Agora o título e o corpo cabem numa linha cada:

- Corpos que só existem nesse aviso: ficaram curtos (`strings.ts`, `t.track.*Body`).
- Desfechos ruins (recusado, cancelado, expirado e cartão recusado): o aviso traz o título e "Veja abaixo o que fazer.". O corpo inteiro, com o que diz sobre dinheiro, continua no cartão do desfecho, logo abaixo (`TrackingScreen.tsx`, `to.tracking.endedNotice`).
- O título "O pedido expirou sem resposta" ocupava 2 linhas sozinho. Virou "Sem resposta da loja".
- "Pedido entregue" ganhou o "Bom apetite!" do desenho aprovado. "Algo errado? Fale com a loja." ainda dava 3 linhas a 360.

| Etapa (aviso) | Antes, linhas a 360 / 390 | Depois | Texto novo |
|---|---|---|---|
| Pedido aceito | 3 / 3 | 2 / 2 | "A loja confirmou." |
| Em preparo | 3 / 3 | 2 / 2 | "A cozinha já começou." |
| Pedido pronto | 3 / 3 | 2 / 2 | "Já saiu da cozinha." |
| Pronto para retirar | 2 / 2 | 2 / 2 | (igual) |
| **Saiu para entrega** (foto 1p) | **4 / 3** | **2 / 2** (claro e escuro) | "A caminho do seu endereço." |
| Pedido entregue | 4 / 3 | 2 / 2 | "Bom apetite!" |
| A loja não pôde aceitar | 4 / 3 | 2 / 2 | "Veja abaixo o que fazer." |
| O pedido foi cancelado | 3 / 3 | 2 / 2 | idem |
| Expirado | 5 / 3 | 2 / 2 | título "Sem resposta da loja" |
| Cartão recusado | 4 / 3 | 2 / 2 | "Veja abaixo o que fazer." |
| Mesa: Pronto para servir | 3 / 3 | 2 / 2 | "Já saiu da cozinha." (antes dizia "vai para a entrega" numa mesa) |

Os avisos de atualização do acompanhamento já cabiam e continuam iguais: sem conexão (2), "não conseguimos atualizar" (2) e link indisponível (1). Agora o gate também os mede.

### A2. Checkout de página única a 200% com cartão online

| | Antes | Depois |
|---|---|---|
| Rolagem lateral a 360 (largura útil 345) | **409 px** | 345 px (sem rolagem) |
| Rolagem lateral a 390 (largura útil 375) | **409 px** | 375 px (sem rolagem) |

- **Causa:** a linha do item no resumo (`.shop-checkout-receipt__line`). O preço não quebrava, e o nome tinha base zero. O mínimo da linha, 341 px, passava da coluna.
- **Conserto:** a linha agora quebra (`flex-wrap`). O nome tem base de 6rem e pode quebrar em qualquer ponto, e o preço desce alinhado à direita quando não cabe. Com o texto em 100%, a linha continua numa linha só.
- **O "bloco do topo" do diagnóstico da galeria** é o campo-isca (`.shop-honeypot`, input de texto). O pai o corta, então ele aparece na lista de quem passa da borda, mas nunca causou a rolagem. A guarda nova lista esses elementos só como diagnóstico.

Os dois defeitos antigos (sonda `r5-loja-antes-depois/`):

| Defeito | Antes | Depois |
|---|---|---|
| **1j**, desktop: chip "2 · Pagamento" | 59 px de altura, com o "2" em cima do "·" (o `display:grid` fazia do `::after` um segundo item) | 37 px, numa linha (`display: inline`, `shop-paridade.css`) |
| **1y**: selo "Pagamento aprovado" a 390 | Ícone sozinho em cima e texto embaixo (53 px). O nome da loja quebrava junto | Selo numa linha, ao lado do ícone (33 px), embaixo do título, como já era a 360. O cabeçalho quebra até 400 px (`shop-order.css`). A 360, igual |

### A3. "Tentar novamente" e "Já conferi meus cupons" do Clube

- **Antes:** `<button>` sem classe, com a caixa clara padrão do navegador e o texto quase invisível no escuro (foto da galeria `extra-account-club-failed-390-dark.png`). O estado novo nem achava o botão no artefato velho: não havia o que medir.
- **Depois:** `.shop-club__retry` é o contorno da loja, com tokens nos dois temas e `forced-colors`. Medido nos 4 cenários (360/390, claro e escuro): **texto a 17 px da borda e alvo de 45 px**.

### A4. Código do cupom na tela Cupons

O espaço do código à borda do botão foi de **4 px para 8 px** (`padding-inline: .5rem`), nos 4 cenários. O alvo continua com 44 px.

### A5. Linhas da Conta

A regra ficou esclarecida e escrita na sonda (regra 3, `listRowCard`):

- A regra de espaço interno protege botão e chip.
- A linha de lista de largura inteira, cuja única caixa é o divisor, é medida contra o cartão que a veste. Nesse caso, o texto tem de ficar a pelo menos 8 px da borda do cartão.
- O alvo de 44 px continua medido na própria linha.

| | Antes | Depois |
|---|---|---|
| Medida das linhas | 0 px (contra a própria linha) | **16 px contra o cartão** (`.shop-account__rows`, `padding: 0 1rem`), nos 4 cenários; altura de 78 a 101 px |

O texto não encosta na borda do cartão, então o CSS das linhas não precisou mudar.

### Cartão salvo com recusa por dado (borda do r4-final §5.7)

O que medi:

- O caminho do `CardFormHandle.reopen()` da R4 já destravava o "Confirmar". O `SavedCardPaymentForm.reopen` já fazia `setConfirmed(false)`, e o `AccountCardPaymentForm` repassava a chamada.
- Faltava a prova do caminho inteiro: o checkout de verdade com a conta e o formulário do cartão salvo montados juntos. Agora ela existe.
- Ela achou a mentira que sobrava: depois de "Corrigir dados" e de voltar sem conferir, o rodapé dizia "Adicionar cartão", mas a linha do cartão salvo seguia com "Trocar", como se o cartão estivesse pronto.

Conserto (`SavedCardPaymentForm.tsx`, só apresentação): sem o "Confirmar" da página, o botão da linha diz **"Confirmar"** e abre a mesma página do CVV. Não mudei selo, tokenização, SDK nem bloco congelado (`payment-rail-freeze`: 6/6).

Prova (`saved-card-refusal.behavior.test.ts`, motivos CARD_DATA e INSTALLMENTS) com `CheckoutScreen`, `AccountCardPaymentForm` e `SavedCardPaymentForm` reais, em que só o SDK e a API são dublês. Passo a passo:

1. A pessoa paga com o cartão salvo e o checkout recebe um 402 por dado.
2. O rodapé não oferece "Pagar com cartão".
3. "Corrigir dados" abre a página com o "Confirmar" destravado.
4. Ao voltar sem conferir, o rodapé diz "Adicionar cartão", a linha diz "Confirmar" e não há como enviar. Nenhum token novo foi selado.
5. Ao confirmar de novo, volta "Pagar com cartão" e a linha diz "Trocar".
6. Ao pagar, sai **um** token CVV novo (`{cardId}` duas vezes no total, e os tokens são diferentes).

Mutações conferidas:
- Tirar o `setConfirmed(false)` do `reopen`: reprova.
- Voltar o rótulo fixo "Trocar": reprova.

Diff para a revisão de pagamento: `r5-loja-diff-cartao-salvo.diff`.

## 2. A guarda (para A1–A5 não voltarem)

Mudanças em `scripts/check-menu-browser-quality.mjs`:

- **17 estados novos em `MESSAGE_STATES`.** Agora são 37 estados e 100 medições, contra 20 e 60 na R4:
  - `aviso-*`, 11 estados: cada etapa que acende o aviso, incluindo a mesa e o cartão recusado. "Saiu para entrega" roda nos dois temas e nas duas larguras.
  - `acompanhamento-*`, 3 estados: sem conexão, leitura que falha 3 vezes e link indisponível.
  - `conta-clube-fora`: a Conta com o Clube fora do ar. Mede o alerta, o `.shop-club__retry` e as linhas da conta.
  - `cupons-codigo`: o código do cupom.
  - `checkout-200-cartao`: página única, texto a 200%, cartão online preenchido e confirmado, e `noHorizontalScroll` (a página não pode rolar para o lado; os culpados saem com tipo, pai e opacidade).
- **O dublê do acompanhamento anda:**
  - `sequence` define o quadro de antes e o de depois.
  - `advanceTracking` faz a aba "voltar", pelo `visibilitychange`, e a tela ler de novo sem o ciclo de 25 s.
  - Um quadro com `status` responde 404 ou 503.
  - Contar leituras não servia: a tela lê duas vezes antes de o pedaço do acompanhamento terminar de carregar.
- **`messageAccountDouble`:** uma conta dublada (`/me`, `/me/orders`, `/me/loyalty` fora do ar e a lista de cupons), no mesmo desenho do servidor de contas de `check-menu-coupon-journey.mjs`.
- **`expectButtons`:** o estado reprova se a regra dos botões não mediu o botão que ele existe para medir. Um botão que perdesse a caixa sairia da medição calado.
- **Os estados passam a aceitar `textScale`.** A regra das 2 linhas não se aplica a 200% (`messageRuleApplies`).
- **Linha de lista na sonda:** `listRowCard`, com a regra escrita no comentário.
- **Mapa estático do Mapbox dublado:** com o token, o "Ajustar ponto" só aparece depois que a imagem carrega, e de 127.0.0.1 a imagem real não carrega (o token é restrito ao domínio). O recibo guarda só origem e caminho; a query, que leva o token, não entra em arquivo nenhum.

`apps/menu/pub03-contract.test.mjs` prende a fiação nova: os estados, o `sequence`, o `advanceTracking`, o `noHorizontalScroll`, o `listRowCard` e "a regra dos botões não mediu".

## 3. `delivery-pin-adjust`, medido de novo com o token

- **Leitura do token:** a variável existe (`VITE_MAPBOX_PUBLIC_TOKEN`, serviço `storefront`, produção). Foi lida por `railway variables --kv` direto para o ambiente do build, sem imprimir o valor: tem prefixo `pk.` e 94 caracteres.
- **Build:** `scratchpad/r5/build-pin.mjs` fez o build hermético com o perfil da loja mais o token, numa pasta temporária fora do repositório, apagada depois da medida. Procurei `pk.` nos recibos e na baseline: 0 ocorrências.
- **Primeira tentativa:** reprovou com `MENU_PIN_UNAVAILABLE`. O mapa aparecia, mas a imagem não carregava. Por isso entrou o dublê do Mapbox (§2).
- **Gravação:**
  - Pelo procedimento do script: `--update-baseline` escopado (`--include-conditional-delivery --journey=delivery-pin-adjust --pub03-scenario=mobile-390-light`).
  - Ele também reescreve os vitais do cenário do PUB-03. Por isso levei **só as duas entradas do pino** para a baseline original (`scratchpad/r5/merge-pin.mjs`), e os vitais ficaram os gravados.
  - Depois, uma rodada **sem** update passou contra a baseline nova (`r5-loja-menu-browser-delivery-pin-adjust.*`, exit 0).

| Entrada | Passos | quoteCalls | deadControls | Interações |
|---|---|---|---|---|
| desktop | 13 → 13 | 3 → 2 | 2 → 0 | sai "Aceitar o aviso de privacidade", entra "Conferi a rua e o número (posição aproximada)" |
| mobile | 14 → 14 | 3 → 2 | 3 → 0 | idem |

Decisões da baseline atualizadas:
- `privacy-notice-consent-2026-09-03`: `pendingRemeasure` e `pendingReason` saíram, e entraram `remeasuredAt` e `remeasureNote`.
- `approximate-address-acknowledgement-2026-09-24`: passa a listar as duas entradas do pino.

O contrato agora exige que nenhuma entrada carregue o toque de aceite.

## 4. Bytes

| | Base (`c5dbbc63`) | R5 |
|---|---|---|
| JS total (Brotli Q11, normalizado) | 246.246 | **246.203** (teto 246.246, sem mudança) |
| Entrada | 92.310 | 92.310 |

Por pedaço (normalizado; o DoneScreen e o OrderHeader só variam o hash do import):
- **Classe do Clube e rótulo do cartão salvo:** +16 no AccountScreen e +7 no AccountCardPaymentForm.
- **Linha dos desfechos:** +4 em store-secondary-text.
- **Os textos curtos do aviso, mais "Bom apetite!":** −52 no store-core.
- **O ramo `!step` do `TrackingScreen` (−15):** era código morto. O `DoneScreen` só chama `renderView` depois da primeira leitura (com a etapa nula ele desenha a própria tela de "Carregando" e volta antes). A frase "Buscando seu pedido…" só existia nele.

## 5. Provas (recibos `r5-loja-*`)

| Comando | Resultado |
|---|---|
| Testes da loja (dentro de `check-frontend-contracts --app=menu`) | 1.478/1.478, incluindo os 2 novos do cartão salvo e o contrato das guardas |
| `check-frontend-contracts --app=menu` | exit 0; JS total 246.203 B |
| `payment-rail-freeze.test.mjs` | 6/6 |
| `tsc --noEmit` (loja) | exit 0 |
| Loja beta / online / link público (rodada final, 21:43–21:53) | **PASS** nos três. As catracas foram comparadas com 10, 14 e 16 entradas. PUB-03 com 14 cenários, e os vitais comparados (nenhum regravado). 100 medições de duas linhas em cada perfil, com 0 violação |
| `--only-message-states` | **PASS**: 37 estados, 100 medições, 0 violação e 100 capturas (`r5-loja-shots/mensagens/`) |
| Recuperação de pagamento / percurso do cupom (extra: o cartão salvo e o CSS de Cupons mudaram) | **PASS**: 4/4 e 11/11 |
| `delivery-pin-adjust` com o token (verificação, sem update) | exit 0 |

## 6. Para o orquestrador e para o dono

- **Revisão de pagamento:** `r5-loja-diff-cartao-salvo.diff`. É só o rótulo do botão da linha do cartão salvo, mais o teste. Não muda selo, token, SDK nem bloco congelado.
- **Textos novos para o dono ver:**
  - os corpos curtos do aviso (tabela do §1);
  - "Veja abaixo o que fazer." nos desfechos;
  - "Sem resposta da loja" como título do expirado;
  - "Bom apetite!" no entregue.
- **Regra da linha de lista (A5):** está escrita na sonda. Se o dono quiser outra leitura, a mudança é só ali.
- **Fora do meu escopo e não mexido:** os corpos `awaiting*Body` de `t.track` hoje não aparecem em tela nenhuma (o aviso só nasce quando a etapa avança, e eles são da primeira etapa). Ficaram como estavam.
