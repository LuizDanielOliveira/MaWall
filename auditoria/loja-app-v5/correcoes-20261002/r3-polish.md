# R3 — polimento: no máximo duas linhas, botão sem aperto (03/10/2026)

Pedido do dono, com 4 capturas da loja no ar a ~390 px: o aviso da mesa ("Não foi possível identificar esta mesa…") em três linhas com o "Tentar novamente" espremido; a sacola do topo apertada na borda; o aviso de loja fechada em três/quatro linhas; e as condições do cupom de boas-vindas espremidas numa coluna. Regra dele: **mensagem com no máximo 2 linhas, e botão nunca apertado.**

Árvore: `fix/loja-v5-r3` (8a4c7355 + A/B/C da R3, não commitada). Nada foi commitado, empurrado ou guardado em stash, e a Railway não foi tocada. Os blocos congelados continuam idênticos byte a byte (`payment-rail-freeze` verde, sem re-pino).

## 1. Os quatro estados do dono

As capturas estão em `r3-polish/`: `antes-*` foram feitas do `dist` das 01:53 (árvore A+B+C) e `depois-*` do build final. Cada estado tem captura a 390 e 360 px, claro e escuro.

| Estado | Antes (medido) | Depois (medido) | O que mudou |
|---|---|---|---|
| Mesa não achada | 3 linhas a 390 e 4 a 360. "Tentar novamente" quebrava em 2 linhas e o texto vazava 12–18 px da pílula | 2 linhas. Botão inteiro, com rótulo em 1 linha e 44 px | Texto: "**Não achamos esta mesa.** Leia o QR de novo ou chame a equipe." O botão ganhou linha própria (`.shop-home-aviso.is-action`, grid). |
| Sacola do topo (15 itens) | Pílula de 46 px. O "15" ficava a 1 px da borda, fora da curva | Pílula de 74 px. O "15" fica a 15 px da borda, dentro dela, e a pílula a 16 px da tela (mais a barra de rolagem) | `padding-inline: 12px 14px`, `gap: 6px`, `nowrap`. A barra respeita a área segura (`env(safe-area-inset-*)`). |
| Loja fechada (abre hoje) | 4 linhas: manchete, "Abre hoje às 18:00" e uma frase de 2 linhas | 2 linhas | "**Fechada · abre hoje às 18:00**" com "Veja o cardápio e peça quando abrir." |
| Pop-up de boas-vindas | Condições em 2 linhas numa coluna à direita (tortas a 320 px). Painel com 448 px a 360 e 451 a 390 | Código em linha própria, a 21 px como na lei. Condições em **1 linha**. Painel com 446 px a 360 e 449 a 390 | "Mínimo R$ 20,00 · vale até 31/10". O "só no 1º pedido" entra quando o título escrito pela loja não diz isso (`firstOrderOnly`). Encolhi o vão do herói e o rodapé, para a linha nova do cupom não crescer o painel. |

**Variantes do aviso de fechada.** Todas cabem em 2 linhas a 360 e 390 px, medidas pelo gate:

| Estado | Manchete | Frase |
|---|---|---|
| Abre amanhã | "Fechada · abre amanhã às 06:00" | "Veja o cardápio e peça quando abrir." |
| Abre outro dia | "Fechada · abre domingo às 18:00" ("domingo", não "domingo-feira"; "sexta", não "sexta-feira") | "Veja o cardápio e peça quando abrir." |
| Pausada | "Pedidos pausados agora" | "Veja o cardápio e tente mais tarde." |
| Sem horário | "Loja fechada agora" | "Veja o cardápio e peça quando abrir." |
| Status velho | "Conferindo o horário da loja" | "Veja o cardápio enquanto isso." |
| Retirada e entrega desligadas | "Sem pedidos pelo site agora" | "Veja o cardápio ou fale com a loja." |

O último caso tinha defeito: a loja **aberta** com retirada e entrega desligadas mostrava a frase do status velho ("…até o status voltar").

**Cartão de produto com a loja fechada.** Agora diz "**Loja fechada agora.** Os pedidos voltam quando ela abrir." (2 linhas). A frase antiga, "Dá para escolher agora e enviar quando ela reabrir", prometia o que a tela não deixa: o cartão não abre com a loja fechada, e o agendamento saiu na D-R3-2.

**Defeito real achado pelo gate.** Numa filial **sem** mesa, o QR lido ficava em "Identificando a mesa…" para sempre. O efeito de `App.tsx` dependia de `store?.capabilities.table`, que vai de `undefined` a `undefined` quando a loja chega. A correção: `store === null` nas dependências, fora dos blocos congelados. Agora a home diz "Esta filial não aceita pedido na mesa."

## 2. A guarda: `messageLinesProbe` em `scripts/check-menu-browser-quality.mjs`

Três regras, medidas no DOM e nunca no olho.

1. **Mensagem tem no máximo 2 linhas.**
   - Conta como mensagem: `[role=alert]`, `[role=status]` e as classes de aviso da loja (`.shop-home-aviso`, `.shop-notice`, `.shop-note`, `.shop-error`, `.shop-field__error`, `.shop-card__blocked`, `.shop-coupons__notice`, `.shop-orders__notice`, `.shop-coupon-refusal__why`, `.shop-welcome__terms`, `.shop-orderbar__hint`, `.shop-offline`, `.shop-notification`, `.shop-banner__copy`).
   - A contagem usa as caixas de linha do texto (`Range.getClientRects`, agrupadas por linha).
   - Fica fora da contagem: o texto dos controles internos, os títulos `h1`–`h3` de tela de estado, o texto cortado por `overflow: hidden` (os dígitos escondidos do `PriceTicker`) e as regiões `.shop-sr`.
2. **Rótulo de botão em 1 linha.**
   - Num controle composto, como o interruptor "Avisos do pedido" (título com explicação embaixo), o título tem 1 linha e a explicação até 2.
   - O cartão do produto (`.shop-card__hit`) fica de fora, porque tem várias linhas por desenho.
3. **Botão com caixa** (borda, fundo próprio ou sombra):
   - texto a ≥ 8 px das bordas;
   - ≥ 44 px de altura;
   - dentro de um aviso, a ≥ 12 px das bordas do aviso.

**Onde a guarda roda.**
- Em toda tela que os percursos visitam no celular (390 px). O portal do motoboy fica fora: tem público e gate próprios.
- Em cada captura do PUB-03 com largura de 360 ou 390 e texto em 100% (claro, escuro, forced-colors, Android lento, com animação).
- Em `MESSAGE_STATES`, 11 estados que nenhum percurso visita:
  - as 7 variantes do aviso de fechada;
  - mesa não achada e mesa desligada;
  - o pop-up de boas-vindas (painel ≤ 460 px);
  - a sacola do topo (pílula a ≥ 12 px da tela e número a ≥ 8 px da borda);
  - o cartão do produto com a loja fechada.

  Os 4 estados do dono rodam a 360 e 390, em claro e escuro; as outras variantes rodam a 360 claro e 390 escuro.

**O que reprova.** A violação reprova a rodada: entra em `failures`, como "duas linhas: …". A catraca (baseline) não conta isso, porque mensagem de três linhas não é dívida que se congela. Nenhuma baseline foi regravada.

**Prova de que a guarda pega o defeito.** Contra o `dist` de antes ela acusa **61 violações**: os 4 defeitos das capturas, todas as variantes de fechada e o "Identificando a mesa…" preso. Contra o build final acusa 0.

**Flags novos.**
- `--only-message-states`: laço curto, só os estados.
- `--message-shots=<pasta>`: grava as capturas.
- O dublê de `/status` aceita `config.status` (motivo e próxima abertura).

**Contrato.** `pub03-contract.test.mjs` ganhou o teste "gate mede a regra das duas linhas…": prende a sonda, os limites, as larguras e os estados, para a guarda não sumir calada.

**Exceção, uma só e com motivo.** `.shop-co__cardrefusal`, a recusa do cartão do P0. A frase vem da **tabela de causas da API** (`services/api/src/payments/payment-charges.service.ts:528-540`), com 100–140 caracteres: com o título dá 3–4 linhas a 360 px. O conserto é encurtar essa tabela (pendência abaixo). Quando ela cair para ~45 caracteres, a linha `SERVER_COPY` sai. Os botões do bloco continuam medidos.

## 3. Varredura de textos (o resto da loja)

Encurtei as mensagens que passavam de ~78 caracteres, sem perder o fato que cada uma precisa dizer: "Nada foi cobrado", a saída, e "cancele antes de tentar outra forma".

- **`strings.ts` (56 frases).**
  - Teto da sacola, sem conexão, cupom recusado, mapa e ponto.
  - Formas de pagamento, Pix, valor exato.
  - Acompanhamento (aguardando pagamento ou banco, Pix sem código, estorno e devolução pendente, cancelamento recusado, link que não responde).
  - Todos os erros do envio. Título e dica viram uma frase só no aviso de erro, e os dois juntos ficam em ≤ ~78 caracteres.
- **`strings-app.ts`.** Mesa, sessão da conta, endereço, filial e cupom (genérico, conferindo, reconferido).
- **Os outros dicionários.** `strings-captcha`, `strings-checkout` (fallback da recusa), `strings-coupons`, `strings-catalog`, `strings-order` (incluindo "Avisos do pedido" em 1 linha), `strings-table` e `strings-account`.
- **Componentes.**
  - Entrada por senha: 9 mensagens de erro e aviso.
  - Clube: 6 erros.
  - Carteira e cartão salvo.
  - Confirmação do banco.
  - Exclusão da conta e e-mail.
  - Tela de falha (`PublicErrorBoundary`). Mantive "Seu pedido e os dados já preenchidos continuam guardados", que dois contratos exigem.
- **Testes atualizados** para as frases novas, mantendo o que cada um prova:
  - `checkout-failure`: limite de tentativas. Sem pedido em andamento "Nada foi cobrado"; com pedido, "não foi cobrada: pague pelo pedido em andamento";
  - `coupon-selection`, `coupon`, `order-experience`, `public-error-boundary`, `home-presentation` (2 testes novos: variantes de fechada e mesa) e `welcome-account` (m30 reescrito).

**Ficou de fora, de propósito.** Parágrafos descritivos de tela e de folha não são aviso nem erro:
- introduções da Conta e da entrada;
- corpo das folhas de confirmação do Clube e de remover perfil;
- rótulos de consentimento.

Estão listados nas pendências.

## 4. Provas

| Prova | Resultado |
|---|---|
| `tsc --noEmit -p apps/menu/tsconfig.json` | limpo |
| Suíte inteira da vitrine (`node --test src/*.test.ts src/state/*.test.ts src/courier/*.test.ts *.test.mjs`) | **1455/1455** |
| `node ./scripts/check-frontend-contracts.mjs --app=menu` (typecheck, build da loja e do portal, 1455 testes) | verde. O `dist` compartilhado foi reconstruído às ~02:50 |
| `scripts/tests/menu-browser-quality-*.test.mjs` | 28/28 |
| Gate beta completo (build final), com a guarda | **PASS**: 10 percursos, 14 cenários PUB-03 e 32 estados de mensagem. 0 violações, CLS 0. INP a 360: 40 ms; a 390: 40 ms. A catraca só registrou melhoras, sem gravar nenhuma |
| Gate `--include-conditional-online-payment` (build 3: mesmo código, 4 dicionários de diferença) | **PASS**. Pix, cartão e cartão recusado com 0 violações |
| Gate `--include-conditional-public-link` (build 3) | **PASS**. Cupom aplicado, cupom recusado e vale com 0 violações |
| `check-menu-coupon-journey.mjs` | 11/11 |
| `check-menu-deploy-recovery.mjs` | PASS |
| `check-menu-payment-recovery.mjs` (`dist` compartilhado reconstruído) | PASS |
| `--only-message-states` antes / depois | 61 violações / 0 |

Recibos: `r3-polish/r3-polish-*.json`. Toda corrida de navegador passou pelo semáforo (`r3-browser.lock`), que foi liberado no fim.

## 5. Bytes (Brotli q11, mesma soma do `performance-budget`)

| | Antes (dist 01:53) | Depois (build final) | Δ |
|---|---|---|---|
| JS total | 248.605 | **247.975** | **−630** |
| Entrada | 92.709 | 92.638 | −71 |
| CSS | 54.905 | 54.913 | +8 |

Por pedaço:
- `store-core` −465 (as frases mais curtas);
- `LoginScreen` −84 e `AccountScreen` −28;
- `WelcomeCouponPopup` +44 (a regra do 1º pedido e a frase única);
- `CardPaymentForm` +28 (renomeio das chaves do dicionário; o código dele não mudou).

O teto `totalJs: 248_612` continua folgado. Quem fecha a linha no número medido do SHA final é o integrador.

## 6. Pendências (fora da minha posse ou do escopo)

1. **API: encurtar a tabela de recusas do cartão**, em `services/api/src/payments/payment-charges.service.ts:528-540`, para ≤ ~45 caracteres cada. Os botões já oferecem Pix e outro cartão. Proposta:
   - 4037: "Nada foi cobrado: valor não aceito no cartão."
   - CPF: "Nada foi cobrado: o CPF não foi aceito."
   - e-mail: "Nada foi cobrado: o e-mail não foi aceito."
   - token: "Nada foi cobrado: os dados do cartão expiraram."
   - dados: "Nada foi cobrado: confira os dados do cartão."
   - parcelas: "Nada foi cobrado: parcelas indisponíveis."
   - genérico: "Nada foi cobrado: este cartão não passou."

   Feito isso, retirar `SERVER_COPY` de `messageLinesProbe` e acertar `check-menu-browser-quality.mjs:666`.
2. **API: títulos de erro do servidor** (`public-store-error-copy.ts`, por `serverTitle`). Alguns têm ~70 caracteres; com a dica da loja passam de 2 linhas, por exemplo "A loja não está recebendo pedidos agora. Nada foi enviado nem cobrado." Nenhum percurso do gate passa por eles hoje.
3. **Integrador:** reconstruir e medir o SHA final; o total de JS deve sair perto de 247.975. Rodar de novo o perfil online e o link público no SHA final. Aqui eles rodaram no build 3, que difere do final só em frases de `strings-catalog`, `strings-coupons`, `strings-order`, `strings-table` e `strings-account` que esses percursos não mostram.
4. **Parágrafos descritivos acima de 2 linhas, que a guarda não mede por não serem mensagem:**
   - introduções da Conta (`AccountScreen.tsx:40-41`, `strings-account`: `intro`, `subtitle`, `paymentBody`, `removeBody`, `changedBody`);
   - introdução de cada modo da entrada (`PasswordLogin.tsx:235`);
   - folhas do Clube (`AccountLoyalty.tsx:82-83,102`);
   - texto da carteira (`AccountWallet.tsx:33`);
   - exclusão da conta (`VerifiedAccountScreen.tsx:124,153`).

   Se o dono quiser a regra também neles, é uma passada de texto. A guarda já sabe medir; bastaria pôr as classes na lista `MESSAGE`.
5. **`App.tsx:1894`**: "Confirme sua conta ou escolha continuar como visitante antes de enviar o pedido." (80 caracteres). Está dentro do bloco congelado `submit` e não foi tocado. Cabe em 2 linhas na maior parte dos contêineres.
