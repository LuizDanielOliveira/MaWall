# SPEC — Configurações › Loja pública (desenho final, lei visual)

Data: 02/10/2026 · Base de código lida: working tree `fix/loja-v5-r0` sobre `main@6a7196bd` · Siglas: `W/` = `restaurant-os/apps/web/src/` · `M/` = `restaurant-os/apps/menu/src/` · `API/` = `restaurant-os/services/api/src/`.

Este protótipo (`final/index.html`) é a **lei visual** da implementação. Quando o código divergir dele, o código está errado, salvo onde este SPEC diz o contrário.

---

## 0. Como abrir, como medir

- **Abrir**: `final/index.html` com duplo clique (sem servidor, sem internet). As fontes do admin estão em `fonts/` e as fotos reais da loja Fishop · Design em `img/`.
- **Estados**: o botão tracejado **"Protótipo · estados"** na barra superior não faz parte do produto. A URL também leva a qualquer estado, por exemplo `#panel=boasvindas&tab=regra`, `#demo=first`, `#demo=noaccount&panel=boasvindas&tab=regra`, `#index=1&q=troco`, `#sim=closed`, `#theme=dark`, `#mpv=1&scr=cart`, `#panel=horarios&day=6`.
  - Parâmetros aceitos: `demo` (ready · first · off · paused · closed · noaccount · couponsoff · accountdown · nostorage · notenant · longdata · saveerror · session · loadfail), `area`, `panel`, `tab`, `sub`/`subtab`, `wstep`, `profile`, `sim`, `accent`, `pvtheme`, `scr`, `confirm`, `st`, `edit`, `index`/`ixarea`/`q`, `day`, `mpv`, `notes`.
- **Fonte editável**: `tools/src/*` (11 arquivos JS e CSS). O comando `node tools/build.mjs` gera de novo o `index.html`, um arquivo único com CSS, JS e a biblioteca de QR `qrcode-generator@2.0.4`, a mesma que o `apps/web` já usa.
- **Capturas**: `node tools/capture.mjs` usa Playwright (`playwright-core` com o Chrome do sistema) e gera **74 PNG** em `shots/`, mais `shots/capture.json`.
- **Bancada** (`node tools/bench.mjs`): mede 116 estados × 3 tamanhos (1440×900, 1280×800, 390×844) × 2 temas, ou seja, **696 estados**. Resultado em `shots/bench.json`:
  - 0 rolagem de página;
  - 0 corpo de painel transbordando;
  - 0 conteúdo cortado: nem texto com reticência, nem caixa (cartão, tile, linha) com conteúdo maior que ela;
  - 0 campo com fonte menor que 16 px;
  - 0 alvo menor que 44×44;
  - 0 controle dentro dos 96×96 da Sinapse;
  - 0 selo ou pílula abaixo de 4,5:1 de contraste;
  - 0 erro de JS.
- **Bancada complementar** (`node tools/gatevp.mjs`): roda os viewports que o gate de navegador também usa, 768×1024, 1024×768, 1280×640, 1366×768 e 1920×920, com 22 estados em cada e os dois temas. Resultado: **0 falhas**.
  - Abaixo de 700 px de altura (o "short" 1280×640 do gate), a página **pode rolar** (reflow). O piso do layout é o desenho de 1280×800, e nada é cortado.
- **Reflow WCAG 1.4.10** (`shots/90-reflow-400-inicio.png`, 320×256, o equivalente a 400 % de zoom): a página rola 530 px e nada é cortado nem escondido.

## 1. O que é este desenho (vencedor + enxertos + correções)

Os dois juízes divergiram: o juiz-dono escolheu o P3, o juiz-craft escolheu o P2. Na média ponderada das duas notas, o P2 fica com 85,3, o P3 com 83,8 e o P1 com 83,0. As listas de enxertos dos dois convergem para o mesmo produto, e é ele que este desenho constrói:

> **Esqueleto do P2** (trilho com rótulos, Início em 0 clique, quadro de ≤ 6 cartões com imagem, painel com abas nomeadas sobre o quadro, prévia fixa nunca coberta)
> \+ **linguagem e caminhos do P3** (o título do painel é a pergunta do dono, jornada de 8 passos só enquanto a loja não está no ar, "Todas as configurações" com busca `/`, linha do tempo 0–24 h, cartões de escolha, Clube em frase com lacunas)
> \+ **prévia do P1** (renderizador fiel com o payload real, clique no celular para editar, Simular horário, cabeçalho compacto, realce do trecho afetado, teste em passos do cliente novo, testar cor na prévia).

### 1.1 Enxertos aplicados

| Origem | Enxerto | Onde está |
|---|---|---|
| P3 | Título do painel = pergunta do dono ("Quando você atende?") com a linha "O cliente vê em:" (P2) | todo painel (`panel.q` + `panel.where`) |
| P3 | Primeira vez = jornada de 8 passos com tempo estimado, **só enquanto a loja não está no ar** | Início › `JourneyBoard` (`05`, `07`, `72`) |
| P3 | Índice "Todas as configurações": 88 ajustes com o valor atual, busca, tecla `/` e clique que abre o painel e a aba certos | trilho › último item (`52`, `53`, `80`) |
| P3 | Horários › Semana como linha do tempo 0–24 h com marca de "agora"; **tocar no dia edita no lugar** | `35`, `36` |
| P3 | Como recebe: 3 cartões grandes (Retirada · Entrega · Na mesa) com o estado S3 dentro | quadro Pedidos + painel (`14`, `37`) |
| P3 | Clube › Programa como frase com lacunas | `45` |
| P3+P1 | Presente de boas-vindas: conferência ao vivo "O visitante novo vê o presente?", incluindo "Exigir conta" | `20` |
| P1 | Prévia fiel: logo FISHSHOP, nome "Design", capa de salmão, pratos com foto, banners e stories reais, cor da filial, tema salvo | coluna da prévia |
| P1 | Clicar no celular abre o painel e a aba certos (contorno + etiqueta "✎ Capa") | `54` |
| P1 | A prévia rola até o trecho afetado e o realça ao abrir o painel ou a aba | todos os painéis |
| P1 | "Simular: Agora · Fechada · Pausada" (alvos de 44 px; só a prévia muda) | `55`, `56` |
| P1 | "Testar como cliente novo" em passos: pop-up → sacola → trocar retirada/entrega → criar conta → pagar → enviado | `24`–`26`, `75` |
| P1 | Cabeçalho compacto da loja ao rolar a prévia | renderizador |
| P1 | "Experimentar outra cor na prévia (não muda a loja)" | `34` |
| P1 | Início no celular com os pagamentos que o cliente vê e "24 h: 182 abriram · 23 pediram" | `70` |
| P1 | Resumo de gravação, link, copiar e QR **sempre à vista** (no cartão da loja do trilho, inclusive com painel aberto) | trilho |
| P2 | Prévia do link no WhatsApp (Marca) | `30` |
| P2 | Setas ‹ › nas 15 telas da prévia + "voltar a seguir o painel" | rodapé da prévia |
| P2 | "Por que um visitante novo pode não ganhar", com os motivos que valem agora acesos e a recusa genérica citada literalmente | `21`, `23` |
| P2 | Contadores vivos por área no trilho, só de problema (nunca fração de opcional) | trilho |
| P2 | Bancada de estados como base do caso `settings-storefront` do gate | `tools/bench.mjs` (§11) |

### 1.2 Itens obrigatórios dos juízes — como cada um foi resolvido

| # | Item | Resolução |
|---|---|---|
| 1 | Regra do 1º pedido exata e útil para o caso do dono | §4. A aba "Quem ganha" abre com **"O aparelho não conta."**. Com conta: conta (rede) + telefone digitado (**nesta filial**), sem internet. Sem conta: telefone (filial) + mesma internet que **levou** presente em 24 h. "Exigir conta" ligado acende o cartão "Cliente com conta" e marca o outro como "não vale hoje". O telefone vem em 1º lugar em "Por que não ganhou". A dica do 4G/Wi-Fi saiu: a dica agora é o **telefone**. O texto fica preso à versão da regra em produção (§4.6) |
| 2 | Prévia fiel ao real | payload público + rascunho (§7). A regra "capa, senão cor da filial" vale. Nome "Design", rede "Fishop Peixaria" **só** na finalização e na tela de entrar (`M/screens/CheckoutScreen.tsx:1408`, `PasswordLogin.tsx:121`) |
| 3 | Área segura do celular | barra de status e ilha sobre superfície opaca assim que o conteúdo rola por baixo; telas internas já nascem com a barra sólida |
| 4 | Switch único Aurora | trilho 38×22 do `ui/components/Toggle.tsx`, `--ros-brand-action` quando ligado, dentro de uma linha ≥ 44 px. Nada de verde |
| 5 | Campos ≥ 16 px; alvos ≥ 44 px | medido: 0 exceções em 696 estados (inclusive as horas da semana, que ficam em 16 px num campo de 44 px) |
| 6 | Frações que assustam | x/y **só** no Início (8 essenciais). Nas áreas aparece só o contador de **problemas** ("1", "2"). Agendamento e SMS aparecem como "Desligado", sem contar como pendência |
| 7 | Sábado em 2 interações | tocar na barra do sábado na linha do tempo abre a edição ali mesmo. Conta: 1 toque no cartão Horários + 1 toque na barra = 2, + Salvar semana |
| 8 | Texto cortado | 0 reticência e 0 caixa estourada, medido. Container queries só **somem** com texto secundário (subtítulo, legenda), nunca com valor ou estado |
| 9 | Rodapé do editor de cupom | todo objeto composto mostra **"Salvar ‹objeto›"** (apagado + "Nada mudou ainda") e **"Descartar"** quando há rascunho. Vale para banner, story, cupom, semana, data, frete grátis, programa, níveis, recompensa, banner do Clube e endereço |
| 10 | Sinapse | **mantida visível**. O canto de 96×96 fica reservado em todos os estados (0 controles nele). Ver §12, decisão 7, sobre o `sinapseLauncherYieldRef` da working tree |
| 11 | Palco a 1280 com dados longos e texto 200 % | estado `longdata` (6 banners, 8 stories, 23 cupons, 5 níveis, 6 recompensas, nomes de 60+ caracteres) medido a 1280. Reflow a 400 % medido (`90`) |
| 12 | "Capas prontas" sem biblioteca | não existem neste desenho |
| 13 | "Pedido mínimo acima do ticket médio" | aparece na conferência do presente com o selo **"exige servidor"** |
| 14 | Regras da casa | zero hex e zero texto cru no TSX (§9), um só Switch, confirmação no próprio cartão nas 4 chaves, nenhum toast, motor intacto (§6), editor do banner do Clube mantido com contraste e "Usar visual padrão" (`46`, `47`) |
| 15 | Cartões a 1280 sem vazio | cada cartão mostra um pedaço do que o cliente vê: mini folha ⓘ em Sobre, seletor + aviso em Aviso do dia, linha de pagamento em Pix e Cartão, chip "20–40 min" em Tempos, QR + mesas, estado desligado ilustrado. Miniaturas de banner em 2,5:1. Avatares do Clube dentro do cartão |
| 16 | Logo: "Trocar" e "Remover" | botões **abaixo** da imagem, nunca por cima. Guia circular tracejada mostra o recorte da loja |
| 17 | Primeira vez sem 404 | a prévia mostra o **rascunho** com a faixa "Rascunho · ainda sem endereço / a loja está fora do ar". O 404 vira uma tela explícita: "Quem abre o link agora" |
| 18 | Dado inventado | ponto focal **só** em banner (a API tem `focalX/Y` só em `StorefrontBanner`/`MediaAsset`). A capa usa o recorte 16:9 que já existe. "Recusas" e "ticket médio" ficam marcados como "exige servidor" |
| 19 | Contraste AA e foco | bancada mede o texto de pílulas, selos, contadores e resumos sobre o fundo real (0 < 4,5:1). Foco = um anel `--ros-focus-ring` nos botões. Nos campos, a **mesma borda** engrossa, sem segunda borda (pedido do dono de 01/10) |
| 20 | Admin sem gradiente | as folhas do admin têm **0 gradientes** (`check-web-design-contract`). Arte de loja (9 artes, banner do Clube, celular) mora na folha da prévia (§9.2) |

## 2. Layout (sem rolagem pelo desenho)

```
≥ 1360 px : [trilho do app 80][nav da aba 236][palco (quadro | painel | índice)][prévia 372]   gap 16, padding 16/20
1280–1359 : [80][212][palco][340]                                                         gap 14
768–1279  : [80][76 só ícones][palco] — prévia num botão "Ver como o cliente vê" (folha); quadro 2×3 em retrato (≥ 900 de altura)
< 768     : 3 camadas — Início (herói + pausar + pronta + grade 2×3 de áreas) → área (≤ 6 cartões de 64–76 px) → painel em folha cheia
```

- **Altura**:
  - O quadro é uma grade 3×2 de `minmax(0, 1fr)`: divide a altura que existe e não cresce além dela.
  - Os cartões têm `container-type: size`. Abaixo de certas alturas e larguras, somem **só** subtítulo, legenda e funil.
- **Faixas de densidade** (`mobile.css`):
  - ≤ 860 px de altura: controles da prévia compactos, painel mais apertado;
  - 700–799 px: some "O cliente vê em:" e o kicker do painel; listas mais justas;
  - < 700 px: piso de 726 px e a **página** rola (reflow);
  - ≤ 560 px + celular: modo reflow WCAG.
- **Painel (gaveta)**:
  - `position: absolute` dentro do palco, `width: min(600px, 100%)`, encostado na prévia, que **nunca é coberta**.
  - Corpo com `overflow: auto` **apenas** para reflow (100 % de zoom: medido 0 transbordo em todas as abas).
- **Celular**:
  - painel = folha cheia (`position: fixed; inset: 0`) com abas curtas roláveis na horizontal (rótulos curtos: "Por que não", "Testar", "Prêmios");
  - rodapé fixo de gravação;
  - prévia = folha cheia com os mesmos controles.

## 3. Arquitetura de informação (7 destinos + índice)

Trilho, de cima para baixo:
1. Migalha "Configurações › **Loja pública** ⌄", que abre as 19 seções de Configurações (decisão §12.4).
2. Cartão da loja: logo · nome · S1/S2 ao vivo; link `/pedir/design` (abre a prévia na loja) + Copiar + QR; resumo de gravação S14.
3. **Início**.
4. "Ajustes da loja": Aparência · Cardápio na loja · Pedidos e entrega · Pagamentos · Clientes e promoções.
5. Divisor + **Avançado**.
6. **Todas as configurações** `/`.

| Área (pergunta) | Cartões → painel (abas) |
|---|---|
| **Início** ("Sua loja está vendendo agora?") | Herói Situação: chave "Loja no ar" com confirmação no lugar; pílulas Retirada/Entrega/Na mesa; Copiar · Abrir · Baixar QR; QR grande; alertas S6/S8/S11/S1-falha com ação · Pausar pedidos (15/30/1h/2h; pausada: "Volta às 20:12", motivo interno, Reabrir, +15) · Pronta para vender (anel 8/8; faltando: 2 próximos itens clicáveis; ›: painel com os 8) · Vendas do link 24 h (abriram · pediram · conversão) · Como o cliente paga (6 chips S4) · faixa Aviso do dia (campo no lugar) + Modo defensivo. **Loja fora do ar ou sem endereço → JourneyBoard** (8 passos com tempo, "Continuar →", "Próximo: …" no rodapé de cada painel) |
| **Aparência** | Marca (Fotos · Nomes) · Sobre e contato (Sobre a loja · Contato) · Cor e tema (Tema · Cor da loja) · Entrada da loja · Aviso do dia |
| **Cardápio na loja** | Banners (lista paginada por registro → Conteúdo · Imagem e arte · Ao tocar · Quando) · Stories (→ Conteúdo · Imagem e arte · Leva para · Quando) · Destaques (Categoria em destaque · Peça também · Selo Novo) · Jeito de mostrar (Produto · Finalização · Na capa) · Meio a meio (guia + atalho) |
| **Pedidos e entrega** | Como o cliente recebe (3 cartões + Aceitar sozinho + "O que o cliente vê em cada um") · Horários (Semana · Datas especiais · Pausa) · Tempos e valores (Tempo de preparo · Pedido mínimo · Frete grátis) · Mesas e QR · Acompanhamento (O que mostrar · Mapa) |
| **Pagamentos** | Pix pelo site · Cartão pelo site (Cartão · Parcelas) · Conta que recebe · Pagamento na entrega |
| **Clientes e promoções** | Cupons (Cupons · Uso; editor Desconto · Quem pode usar · Na vitrine · Quando) · **Presente de boas-vindas** (O presente · Quem ganha · Por que não ganhou · Testar como cliente novo) · Clube de pontos (Programa · Níveis · Recompensas · Banner no cardápio) · Avaliações (Configurar · Recebidas) · Conta do cliente · Privacidade (LGPD) |
| **Avançado** | Endereço do link (Endereço · Anteriores) · Proteção do link (Modo defensivo · Pedidos por hora · Dinheiro · Um pedido · Mapa) · Diagnóstico · Pedidos agendados (desligado, guardado) · Códigos por SMS |

**Três caminhos para qualquer ajuste**: (a) área → cartão → aba (≤ 3 interações); (b) índice `/` → item (2); (c) clique no celular → painel e aba (1, só com mouse ou toque, caminho secundário).

### 3.1 Inventário §9 do brief → casa nova (nada some)

| IDs | Casa |
|---|---|
| P1 | Início › herói (chave) + Situação |
| P2, P3 | Avançado › Endereço do link › Endereço / Anteriores (confirmação irreversível no lugar) |
| P4 | trilho (sempre) + herói do Início + Situação (QR grande, PNG, cartaz A4) |
| P5 | Início › Vendas do link |
| P6 | Início › Pronta para vender + painel "Pronta para vender" + JourneyBoard |
| P7, X10 | Avançado › Diagnóstico |
| A1, A2 | Aparência › Marca › Fotos (A2 com "Recortar", sem ponto focal) |
| A3–A6 | Marca › Nomes. A3 só leitura + "Abrir cadastro". A4 bloqueado sem `tenant.manage` (estado `notenant`) |
| A7 | Sobre e contato › Sobre a loja |
| A8, A9 | Sobre e contato › Contato |
| A10 | Cor e tema › Tema (3 cartões com miniatura) |
| A11 | Cor e tema › Cor da loja (amostra, contraste, **testar na prévia**, atalho Personalização) |
| A12 | Entrada da loja (cartões Capa / Promoções) |
| A13 | Início › faixa Aviso do dia **e** Aparência › Aviso do dia (o mesmo campo) |
| V1, V1a–V1g | Banners (V1a-c Conteúdo · V1d-e Imagem e arte com alvo arrastável · V1f Ao tocar · V1g Quando; ordem por setas; remover com confirmação; ≤ 6) |
| V2, V2a–V2d | Stories (≤ 8) |
| V3, V4, V5 | Destaques › Categoria em destaque / Peça também ("a loja mostra até 4") / Selo Novo |
| V6, V7, V8–V10 | Jeito de mostrar › Produto / Finalização (aviso "Exigir conta força etapas") / Na capa |
| V11 | Meio a meio |
| D1–D4 | Como o cliente recebe (D1–D3 confirmam no cartão ao desligar) |
| D5 | Tempos e valores › Pedido mínimo |
| D6, D7 | Tempos e valores › Tempo de preparo (faixa dupla, mín. e máx. gravados juntos) |
| D8 | Tempos e valores › Frete grátis (botão; "Desligar frete grátis") |
| D9 | Horários › Semana (linha do tempo, edição no lugar, "Usar em todos os dias", **Salvar semana**) |
| D10 | Horários › Datas especiais (Adicionar data) |
| D11 | Início › Pausar **e** Horários › Pausa (o mesmo estado) |
| D12 | Mesas e QR (paginado por registro "Mesas 1–4 de 10"; substituir com confirmação; imprimir) |
| D13–D16 | Acompanhamento › O que mostrar / Mapa |
| $1, $2, $6 | Pix pelo site (segmentado; "Exigir acima de R$ 0,00" confirma "só online"; cadeado) |
| $3–$5 | Cartão pelo site › Cartão / Parcelas (exemplo "Num pedido de R$ 120,00 o cliente vê…") |
| $7–$11, $12 | Pagamento na entrega (selo S4 em cada; o servidor recusa desligar tudo → erro no switch) |
| $13 | Conta que recebe (só leitura + Abrir Recebimento) |
| K1, K1a–K1k | Cupons (filtros em pílulas, "Cupons 1–4 de 23 ‹ ›", Pausar/Reativar/Encerrar agora no próprio cupom, aba Uso; editor 4 abas) |
| K2 | **Presente de boas-vindas** (§4) |
| K3, K3a–K3e | Clube › Programa (frase com lacunas; "Clube ativo") |
| K3f | Clube › Níveis (escada + lista; ≤ 5) |
| K4 | Clube › Recompensas (cartões com foto; editor) |
| K5 | Clube › Banner no cardápio (**editor atual preservado**) |
| K6–K8 | Avaliações › Configurar (nota mínima mora **só** aqui) |
| K9 | Avaliações › Recebidas (paginado por registro) |
| K10–K12 | Conta do cliente |
| K13 | Privacidade (LGPD) |
| X1 | Avançado › Proteção › Modo defensivo + atalho no Início + linha no cartão Proteção |
| X2–X9 | Proteção › Pedidos por hora / Dinheiro / Um pedido / Mapa (X6 com mínimo R$ 0,01) |
| X11, X11a–d | Pedidos agendados (desligado de propósito, campos travados até ligar) |
| X12 | Códigos por SMS |
| S1–S15 | §8 |

## 4. Presente de boas-vindas — o visitante sem conta (pedido de 02/10)

> "o problema do cupom estava em aparelhos que não tinham conta… que não tinham feito ainda seu primeiro pedido! isso precisa ser mt bem feito"

### 4.1 O que o código faz (fonte da verdade do texto)
- **Quem vê o pop-up**. São seis condições, todas obrigatórias:
  - `capabilities.coupon` ligado;
  - `welcomeCoupon` presente no payload. Ele exige `isWelcome`, ativo, público, dentro da janela e com uso restante (`API/public-store/public-store-vitrine.service.ts:382`);
  - a loja está no passo `menu`;
  - não há outro modal na fila;
  - este aparelho ainda não viu **esta** campanha. O registro é `localStorage` `shop:welcome-seen:v2:<slug>` e expira em 30 dias ou quando a campanha muda (`M/state/welcome-visit.ts`, `M/App.tsx:2361`).
- **Quem ganha** (`API/coupons/coupons.service.ts` `isFirstOrder` / `ipAlreadyTookFirstOrder`, working tree):
  - com conta (Bearer): a **conta** sem ticket em nenhuma filial do tenant **e** o **telefone digitado** sem ticket **nesta filial**. Sem IP;
  - sem conta: o **telefone digitado** sem ticket nesta filial **e** o mesmo `sourceIpHash` sem ticket **com cupom `firstOrderOnly` desta filial** nas últimas 24 h;
  - não contam: tickets recusados, vencidos e cancelados pelo cliente (`TICKETS_THAT_NEVER_HAPPENED`).
- **O aparelho não entra em nada.** Com "Exigir conta" ligado (o caso da loja Design), todo visitante novo vira "com conta" na finalização.
- **O que o visitante vê ao ser recusado**:
  - sem conta (ou em cupom fora da vitrine), a frase genérica `ta.coupon.generic`: "Confira o código com a loja: ele pode ter vencido, ter acabado ou não valer para este pedido.";
  - com conta, em cupom da vitrine: `ta.coupon.first`, "Só no 1º pedido — sua conta já tem pedido aqui" (`API/coupons/coupon-rules.ts` `COUPON_CUSTOMER_REASON`).
- **Os três defeitos que explicam o teste do dono** (todos já corrigidos na working tree, ainda não em produção):
  1. A API via o IP do proxy da Railway (X11). A regra antiga contava **qualquer** ticket do mesmo IP. Por isso visitantes novos, sem conta, eram recusados como "não é o 1º pedido". Correção: `TRUST_PROXY="100.64.0.0/10"` + `STOREFRONT_CLIENT_IP_SECRET` (`API/api.bootstrap.ts`, `security/client-ip.ts`) + a regra nova "só IP que **levou** cupom de 1º pedido".
  2. Trocar Retirada ↔ Entrega na finalização apagava o código escolhido (`setCouponCode("")`), e o pedido saía pelo preço cheio, calado (`M/state/coupon.ts` `couponSelectionState`, `rememberAskedCoupon`).
  3. Criar a conta na finalização refazia a cotação **sem** o código. A correção é `confirmedCouponCode` + recusa `QUOTE_STALE` (`coupon-rules.ts` `COUPON_SUBMIT_REASON`).

### 4.2 Cartão no quadro Clientes (`16`)
- Ticket na cor da filial: "30% OFF · BEMVINDO10", "a partir de R$ 20 · até 31/10" e o medidor de uso.
- Selo S8: Visitante vê · Ninguém vê · Sem presente.
- Frase fixa de rodapé: **"O aparelho não conta: decide o telefone (e a conta)."**
- Atalho **"Testar como cliente novo ›"**.

### 4.3 Painel — título "Quem ganha o presente da primeira visita?", 4 abas
1. **O presente** (`20`):
   - ticket grande: código, chamada, mínimo, até quando, usos restantes, medidor;
   - **"O visitante novo vê o presente?"**, lista ao vivo:
     - cupons liberados na plataforma;
     - ativo, na vitrine e no prazo;
     - ainda tem usos;
     - vale na retirada e na entrega ("Na mesa, cupom não vale");
     - "Exigir conta" ligado ou desligado e a regra que vale;
     - **Pedido mínimo × ticket médio · exige servidor**;
   - escolha do cupom presente (um por filial; precisa estar na vitrine e valer "só no 1º pedido"); "Criar outro presente".
2. **Quem ganha** (`21`, `22`):
   - faixa **"O aparelho não conta. Quem decide é o telefone digitado — e a conta, se o cliente tiver uma."**;
   - dois cartões de regra. O que vale **hoje** fica realçado com "vale na sua loja hoje". O outro fica tracejado com "não vale hoje: sua loja pede conta", ou o inverso quando a loja aceita pedido sem conta (estado `noaccount`);
   - nota "Pedidos recusados, vencidos ou cancelados pelo cliente não contam";
   - **"O que o cliente vê quando não ganha"**: as duas frases reais, citadas.
3. **Por que não ganhou** (`23`, `27`):
   - 7 motivos em ordem de frequência:
     1. telefone que já pediu nesta filial ("o seu número e o da equipe já pediram aqui");
     2. conta com pedido na rede;
     3. mesma internet em 24 h ("não vale hoje" com Exigir conta);
     4. sacola abaixo do mínimo ("taxa de entrega não conta");
     5. pausado, vencido ou esgotado;
     6. cupons desligados na plataforma;
     7. jeito de receber;
   - os itens que valem **agora** acendem em vermelho ("agora"). Os que não se aplicam à loja ficam "não vale hoje";
   - dica fixa: **"Testando em outros aparelhos? O aparelho não importa. Use um telefone que nunca pediu nesta filial (ao criar a conta)."**;
   - selo "recusas reais: exige servidor".
4. **Testar como cliente novo** (`24`–`26`, `75`): a prévia trava em "Visitante novo, sem conta" e segue cada passo. Cada passo diz o que o dono **deve ver** e, no passo aberto, o que fazer se não vir:
   1. abrir o link num aparelho que nunca abriu a loja → pop-up (senão: janela anônima, porque o aparelho já viu; ou algo vermelho em "O presente");
   2. "Usar este cupom" + mínimo na sacola → "BEMVINDO10 aplicado" (senão: aba "Por que não ganhou");
   3. trocar Retirada ↔ Entrega → **o desconto continua** (se sumir: "é defeito, não regra — avise o suporte");
   4. *(só com Exigir conta)* criar a conta **com um telefone que nunca pediu nesta filial** → o desconto continua e o total não muda;
   5. pagar → a linha do cupom aparece no total;
   6. enviar → o pedido chega em Pedidos com o desconto ("recusado ou cancelado não gasta o 1º pedido").
   - Mais um QR do link com "abra numa janela anônima".

### 4.4 Na prévia
- Pop-up real.
- Sacola com BEMVINDO10 aplicado: Traíra R$ 42 + Cerveja R$ 8 = R$ 50, −R$ 15, total R$ 35.
- Com o perfil "Cliente com conta": "Cupom BEMVINDO10 não aplicado · Só no 1º pedido — sua conta já tem pedido aqui".
- Abaixo do mínimo: a recusa genérica.
- A aba Cupons com "Presente de boas-vindas".
- A tela real "Crie sua conta" (`PasswordLogin` modo `register`, "Mínimo de 5 caracteres") e "Pedido enviado".

### 4.5 Texto `storefrontV5.admin.firstOrderWarning` (reescrever; usado em `CouponsBlock.tsx:371`)
- pt-BR: "O aparelho não conta: “só no primeiro pedido” é conferido pelo telefone digitado nesta filial — e, se o cliente tiver conta, também pela conta em toda a rede. Sem conta, a mesma internet só leva um presente de primeiro pedido a cada 24 horas. Pedidos recusados ou cancelados não contam."
- en-US: "The device doesn't count: “first order only” is checked by the phone typed at this branch — and, when the customer has an account, by that account across the whole network. Without an account, the same internet connection can take only one first-order gift every 24 hours. Refused or cancelled orders don't count."

### 4.6 Trava de publicação do texto (obrigatória)
As abas "Quem ganha", "Por que não ganhou" e "Testar" **só vão ao ar** junto com, ou depois de, três coisas:
- (a) a regra `ipAlreadyTookFirstOrder` da working tree mesclada e em produção;
- (b) `TRUST_PROXY` + `STOREFRONT_CLIENT_IP_SECRET` configurados na API e no `menu`, com a prova do log `http.request.completed` de `/api/public`: `peerIpRange=cgnat`, `clientIpKind=public`;
- (c) a persistência do cupom no `menu` (`couponSelectionState` / `QUOTE_STALE`) em produção.

Sem (a)+(b), a linha "mesma internet" é falsa e a aba não sai. Sem (c), os passos 3 e 4 do teste falhariam.

Recomendado (exige servidor): `GET /v1/storefront/config` devolver `couponFirstOrderRule: "ACCOUNT_PHONE_IPTAKEN_24H"` (versão da regra). O painel escolheria o texto pela versão, e o verificador teria como checar.

## 5. Árvore de componentes (apps/web)

```
SettingsCenter.tsx                     (mantém: retryableLazyComponent(withLocalePart("storefrontV5", () => import("./StorefrontPanel"))))
└─ StorefrontPanel.tsx                 MESMO NOME/EXPORT (authorization-ui-contract). Mantém o MOTOR (§6). O JSX do paginador sai; renderiza:
   └─ <StorefrontEngineProvider value={engine}>      storefront/engine-context.ts  (useStorefrontEngine())
      └─ <StorefrontShell>                           storefront/StorefrontShell.tsx  (grid nav · stage · preview; mobile → StorefrontMobile)
         ├─ <StorefrontNav>                          storefront/StorefrontNav.tsx    (migalha → SettingsSectionsPopover, StoreStatusCard, AreaNavItem×7, IndexNavItem)
         │    └─ <SaveSummary> · <StoreLinkActions>  storefront/SaveSummary.tsx, StoreLinkActions.tsx (copiar/abrir/QR — reaproveita qrcode-generator)
         ├─ <StorefrontStage>                        storefront/StorefrontStage.tsx  (AreaHeader + board | panel | index; estados de aba inteira)
         │    ├─ <HomeBoard> | <JourneyBoard>        storefront/home/*.tsx  (HeroStatus, PauseTile, ReadinessTile, FunnelTile, PaymentsTile, NoticeStrip)
         │    ├─ <AreaBoard area>                    storefront/cards/{Aparencia,Vitrine,Pedidos,Pagamentos,Clientes,Avancado}Cards.tsx + SummaryCard.tsx + RecebeChoices.tsx
         │    ├─ <StorefrontDrawer panelId tab>      storefront/StorefrontDrawer.tsx (dialog, foco no título, Esc, Tabs com setas) + PanelFooter.tsx (simple|draft|discard)
         │    │    └─ panels/<Id>Panel.tsx           um por painel (32); embrulham os blocos existentes (§6.2)
         │    └─ <SettingsIndex>                     storefront/index/SettingsIndex.tsx + settings-index.ts (88 entradas: rótulo, painel, aba, valor, nível)
         └─ <StorefrontPreview> (LAZY chunk)        storefront/preview/StorefrontPreview.tsx → PhoneFrame, PreviewControls, HotspotLayer, screens/*.tsx (15)
```
- **Registro único** `storefront/areas.ts`: `AREAS` (id, rótulo, pergunta, ícone, cor de categoria) e `PANELS` (id → área, i18n de título, pergunta e "onde", abas, `pv(tab)` = tela da prévia, `scroll(tab)` = âncora, modelo de gravação `simple|draft`). O quadro, o índice, a jornada, os atalhos e os pontos clicáveis do celular leem **o mesmo** registro.
- **Sinais derivados** `storefront/signals.ts`:
  - S1/S2 `storeOpenState()` com o MESMO cálculo de `M/` (`availability`: janelas, exceções, pausa, madrugada, fuso). Portar para `W/lib/storefront-availability.ts` com teste de paridade contra os mesmos casos do `menu`;
  - S3 `fulfillmentState`;
  - S4 reaproveita `lib/storefront-payment-status.ts`;
  - S6–S10 a partir de `published.capabilities`;
  - S13 `defenseOn()` (`StorefrontDefenseBlock.tsx:233-237`);
  - `welcomeChecks()` e `welcomeRule()` puros, em `storefront/welcome/welcome-rules.ts`, com teste unitário.
- **Os 8 essenciais**: reescrever `lib/storefront-v5-state.ts`. Logo e capa vazios **não** contam. "Um pagamento que o cliente vê" usa S4 `ok` com a loja no ar, e `≠ off/wait` antes de ir ao ar.

## 6. O que se reaproveita, o que nasce, o que sai

### 6.1 Motor de gravação — INTOCADO
Em `StorefrontPanel.tsx`, as linhas 129–463 de `main@6a7196bd`, já com o trecho de `paymentSavedAt`/`storefrontPaymentStates` da working tree, ficam como estão:
- `useStorefrontCommand`, `pendingSaves` + `onAuthenticationTransition`;
- queries `storefront-config`, `branches/current`, `storefront-v5-published`, `storefront-v5-products`, `storefront-opening-hours`, `storefront-admin…loyalty`, `storefront-coupons`;
- `claimMutation`;
- `saveMutation` com `scope: storefront-config:<branchId>`;
- `captureSave`, `onDraft`, `onCommit` (sem rede quando nada mudou), `writableStorefrontPatch`;
- `view = {...data, ...draft}`, `paymentStates`, `mediaPreview`, `campaignPreview`, `failure`/`refetch`.

A mudança permitida é **só de saída**:
- o motor vira o `value` do `StorefrontEngineProvider`;
- `toast.success(t("settings.storefront.saved"))` (hoje na linha 370) **sai**: o estado `saved` por campo já existe em `states`;
- o resumo "Tudo salvo · 19:41 / Salvando… / Não foi salvo · confira / Alteração não salva / Atualizando seu acesso…" é derivado de `states` + `failure` + `transition.blocked` + rascunhos compostos.

### 6.2 Reaproveitar e estender
| Peça existente | Uso na casa nova |
|---|---|
| `ui/components/Toggle.tsx` | **o** switch (substitui `StorefrontToggleField` e o `Toggle` local). A linha de switch (`sw` do protótipo) é um wrapper `StorefrontSwitchRow` com ícone, título, subtítulo e o `StorefrontFieldStatus` |
| `ui/components/Tabs.tsx` | abas do painel (setas, `aria-selected`) |
| `ui/components/CurrencyInput.tsx`, `Input.tsx` | moeda com "R$" colado, número com unidade colada |
| `ui/components/StoreMediaField.tsx` | **estender**: botões Trocar · Recortar · Remover **abaixo** da imagem; guia circular no logo; alvo arrastável só para banner; hospedagem desligada = imagem + Remover + frase; "Usar um link de imagem" recolhido |
| `ui/components/EmptyState.tsx` | estados vazios ilustrados (banners, stories, presente) |
| `storefront-v5-fields.tsx` (`StorefrontFieldStatus`, `StorefrontNumberField`) | status ao lado do rótulo: Não salvo → Salvando… → Salvo ✓ → "Salvo às 19:41"; erro no campo com "Tentar de novo" |
| `StorefrontIdentityBlock` | corpo de Marca › Nomes e Sobre e contato |
| `StorefrontVitrineBlock` | Destaques + Jeito de mostrar |
| `StorefrontHoursBlock` (+ `StorefrontPauseBlock`) | Horários. **Trocar os `toast.success/danger` (linhas 228-238, 526-557, 812-830) por estado no elemento**. A Semana vira `WeekTimeline` (novo, §6.3) sobre o MESMO rascunho e o MESMO `PUT …/opening-hours` |
| `StorefrontTrackingBlock`, `StorefrontTablesQrBlock`, `StorefrontDefenseBlock`, `StorefrontScheduleBlock` | Acompanhamento, Mesas e QR, Proteção (abas), Pedidos agendados. **Corrigir `maxOrderCents`** para mínimo R$ 0,01 |
| `StorefrontCampaignsBlock` | Banners e Stories: lista paginada por registro + editor em 4 abas |
| `CouponsBlock` | Cupons: lista (filtros em pílulas, paginação por registro) + editor em 4 abas + Uso. Rodapé "Salvar cupom" / "Descartar" |
| `StorefrontLoyaltyBlock` | Clube › Programa (frase), Níveis (escada), Recompensas (cartões com foto) |
| `StorefrontClubTeaserEditor` | Clube › Banner no cardápio, **mantido**: prévia viva, grupos Mensagem / Arte e cores / O que o cliente pode fazer, contraste, "Usar visual padrão". Checkbox → Toggle; hex → `storefront-gradient-presets.ts` (já é exceção do gate); salvar no rodapé do painel |
| `StorefrontReviewsBlock`, `StorefrontAccountsBlock` | Avaliações, Conta do cliente, Privacidade (LGPD) |
| `StorefrontPaymentStatus` + `lib/storefront-payment-status.ts` | selos S4 nos cartões, nos chips do Início e nos switches |
| `storefront-admin-api.ts`, `storefront-admin-command.ts`, `storefront-admin-editor.tsx` | sem mudança de contrato |
| `components/layout/sinapse-launcher-yield.ts` | ver §12.7 |

### 6.3 Novo
`storefront/` (pasta nova em `W/components/settings/`):
- `engine-context.ts`, `areas.ts`, `signals.ts`;
- `StorefrontShell.tsx`, `StorefrontNav.tsx`, `StorefrontStage.tsx`, `StorefrontDrawer.tsx`, `PanelFooter.tsx`, `SaveSummary.tsx`, `StoreLinkActions.tsx`;
- `home/` (6 tiles + `JourneyBoard`), `cards/` (6 quadros + `SummaryCard`, `RecebeChoices`), `panels/` (32 painéis);
- `welcome/` (`WelcomePanel.tsx`, `welcome-rules.ts`, `welcome-rules.test.mjs`);
- `hours/WeekTimeline.tsx` (linha do tempo 0–24 h, marca de agora, edição no lugar);
- `index/` (`SettingsIndex.tsx`, `settings-index.ts`);
- `mobile/StorefrontMobile.tsx`;
- `preview/` (lazy: `StorefrontPreview.tsx`, `PhoneFrame.tsx`, `PreviewControls.tsx`, `HotspotLayer.tsx`, `follow.ts`, `screens/*.tsx`).

`W/lib/storefront-availability.ts` (+ teste de paridade com `M/`).

### 6.4 Sai (apagar no mesmo PR que a casa nova entra)
- `W/components/settings/StorefrontWorkspace.tsx`, `storefront-workspace-layout.ts`, `storefront-workspace.css` (o paginador);
- `W/lib/storefront-workspace.behavior.test.mjs`;
- `W/components/settings/StorefrontPreview.tsx` + `storefront-preview.css`, substituídos pela prévia nova;
- `W/components/settings/StorefrontChecklist.tsx` + `StorefrontReadinessBlock.tsx`, substituídos por `ReadinessTile`/`JourneyBoard`/painel "Pronta";
- `W/lib/storefront-setup.ts` (`STOREFRONT_SETUP_STEPS`), substituído por `areas.ts`;
- `StorefrontToggleField` dentro de `storefront-v5-fields.tsx`;
- chaves i18n `storefrontV5.setup.*`, `storefrontV5.workspace.*`, `settings.storefront.nav.*`.
- No **último** PR, depois de migrar o conteúdo: `storefront-panel.css` e `storefront-v5-blocks.css`.

## 7. Prévia: fonte de dados, telas, interação

**Técnica (decisão §13.6 do brief)**: renderizador fiel **no admin**, num chunk lazy. Não há iframe: a CSP dos dois lados bloqueia (`apps/menu/serve.mjs` `frame-ancestors 'none'`).
- Os tokens da loja ficam em `storefront-store.css`, sob `.sfx-phone`, copiados de `M/shop-tokens.css`. Um teste de paridade compara os valores com `M/shop-tokens.css` e reprova se divergirem.
- Prazo médio: rota de prévia na própria loja + `postMessage` de rascunho, que exige mudar a CSP dos dois apps. Não é escopo agora.

**Dados**:
- **payload público** `published` (`GET /api/public/v1/s/:slug`, já consultado) quando a loja está no ar e é legível. Antes disso, ou se a leitura falhar, o mesmo formato é montado a partir de `data`. Por cima dele vai o rascunho `view = {...data, ...draft}` + `mediaPreview` + `campaignPreview` + rascunhos compostos abertos (semana, banner, story, cupom, banner do Clube).
- Nome = filial (`branches/current`). Rede = `networkName`, que aparece **só** na finalização e na tela de entrar. Cor = `useBranchSettingsContext().accentColor`, ou a cor de teste local (não grava). Tema = `theme` salvo, ou o "Ver escuro/claro" da prévia (não grava).
- Produtos e fotos = query `storefront-v5-products` (`api.products({isActive:true})`). Sem permissão de cardápio, mostra os cartões com a inicial, sem inventar foto.
- Banners, stories, cupons, Clube e recompensas vêm das queries do admin.
- Topo = capa, senão a cor da filial (nunca "ember" fixo).

**15 telas** (setas ‹ ›; "segue o painel aberto" por padrão; "voltar a seguir o painel"):

Início · Pop-up de boas-vindas · Sobre (ⓘ) · Produto (página/painel) · Sacola (Peça também, cupom aplicado ou recusado) · Finalização › Receber · Criar conta · Finalização › Pagar (só as formas com S4 `ok`) · Pedido enviado · Aba Cupons · Conta e Clube · Acompanhar pedido · Avaliar · Pedido na mesa · **Quem abre o link agora (404)**.

- **Segue o painel**: `PANELS[id].pv(tab)` escolhe a tela e `scroll(tab)` rola até a âncora com realce de 1,6 s (`prefers-reduced-motion` = contorno fixo).
- **Clique para editar**: todo elemento editável tem `data-hot=<painel>` + `data-hot-tab`. Ao passar o mouse aparecem o contorno tracejado e a etiqueta "✎ Logo". O clique abre o painel e a aba. Não entra na ordem de Tab (o caminho por teclado é o quadro ou o índice).
- **Perfis**: "Visitante novo, sem conta" / "Cliente com conta". **Simular**: Agora · Fechada · Pausada (só a prévia).
- **Selos**: "Rascunho" quando há algo não salvo; "Cor de teste".
- **Segurança visual**: área segura opaca sob a ilha; cabeçalho compacto real ao rolar; faixa "Rascunho · a loja está fora do ar" na primeira vez.

## 8. Estados (cada um desenhado)

| Sinal / estado | Onde aparece | Captura |
|---|---|---|
| S1 No ar · Fora do ar · Sem endereço · "não conferido" (+ Tentar de novo) | herói, trilho, cabeçalho de área | `01`, `07`, `05` |
| S2 Aberta até · Fechada · abre … · Pausada até … · Sem horário (abre com o caixa) | herói, trilho, Horários, prévia | `04`, `08` |
| S3 Oferecida · Desligada · Ligada mas indisponível (sem localização / sem QR / liberação) | cartões de Como recebe | `14` |
| S4 Ativo na loja · Desligado · Aguardando liberação (+ motivo) · Ligado · loja fora do ar · não conferido · Débito só informativo | chips do Início, cartões e switches de Pagamentos | `15`, `40`, `41` |
| S5 Conta MP vinculada · cartão pronto · renovar em N dias | Conta que recebe | `15` |
| S6 Conta disponível · indisponível · **Exigida mas indisponível: pedidos bloqueados** | herói (vermelho), Conta do cliente | `11`, `48` |
| S7 Clube ativo · pausado · não pode ativar (falta conta) | Clube | `45` |
| S8 Cupons liberados · **desligados na plataforma** · presente vê/ninguém vê | herói, Cupons, Presente | `10`, `28` |
| S9, S10 | Avaliações; Mesas e QR | `39` |
| S11 Hospedagem de imagens desligada | Marca (faixa + só Remover) | `33` |
| S12 Consultas de mapa N de M | Proteção | `49` |
| S13 Modo defensivo aplicado / normal (+ voltar aos freios) | Início, Proteção | `49` |
| S14 Tudo salvo · Salvando… · Não salvo · Não foi salvo (motivo) · Confirmando sessão | campo + trilho | `31`, `32`, `60` |
| S15 Vendas do link (some se ausente) | Início | `01` |
| Falha de carga | aba inteira com "Tentar novamente" | `61` |
| Confirmações no lugar | Loja no ar, Retirada, Entrega, Na mesa, endereço, Pix R$ 0, QR, apagar dados, encerrar cupom, remover banner/story/recompensa | `09`, `18`, `50`, `51`, `78` |
| Sair com rascunho | rodapé: "Descartar as alterações que não foram salvas?" | — |

## 9. i18n e CSS

### 9.1 i18n (namespace lazy `storefrontV5`, `pt-BR.storefrontV5.ts` / `en-US.storefrontV5.ts`)
- Ramos novos:
  - `storefrontV5.shell.*` (migalha, cartão da loja, resumo de gravação, trilho, índice);
  - `.areas.<id>.{label,question}`;
  - `.home.*` (herói, pausa, pronta, vendas, pagamentos, aviso, defensivo);
  - `.journey.*`;
  - `.cards.<panel>.*`;
  - `.panels.<id>.{title,question,where,tabs.<tab>}` + campos;
  - `.welcome.*` (§4: `rule.*`, `why.*`, `test.steps.*`, `checks.*`, `quotes` remetem a `M/strings-app.ts` — **copiar o texto**, não importar);
  - `.preview.*` (15 telas, perfis, simular, selos);
  - `.index.*`;
  - `.needsServer`.
- `storefrontV5.admin.firstOrderWarning` reescrito (§4.5).
- **Posse disjunta**: o arquivo é composto por sub-objetos em `parts/storefront-v5/{shell,areas,welcome,preview}.{pt-BR,en-US}.ts`, importados e espalhados em `pt-BR.storefrontV5.ts`.
  - Antes de partir, confirmar que `check-i18n-adoption` e o contrato de paridade pt/en leem o objeto montado.
  - Se não lerem, cada agente edita **só o seu ramo** no arquivo único, cirurgicamente.

### 9.2 Folhas CSS
| Folha | Conteúdo | Gradiente? | Lista do `check-web-design-contract` |
|---|---|---|---|
| `storefront/storefront-shell.css` | trilho, palco, quadro, cartões, Início, jornada, índice | **não** | **entra** |
| `storefront/storefront-cards.css` | visuais dos cartões | **não** | **entra** |
| `storefront/storefront-panels.css` | gaveta, campo, switch, confirmação, listas, linha do tempo, presente, Clube | **não** (o fundo do banner do Clube vem de `storefront-club-teaser.css`) | **entra** |
| `storefront/storefront-store.css` | celular, tokens da loja, 9 artes, banner do Clube na loja | sim (arte da loja) | **não entra** (mesma família de `storefront-preview.css`, que sai) |
| `storefront-club-teaser.css` | mantida | sim | não |

- Sai da lista: `storefront-v5-blocks.css` (no PR que a apaga).
- Medidas da casa que valem: campo `font-size: 1rem` + `min-height: 44px` (contrato `settings-center-contract`); foco `--ros-focus-ring`; nenhum hex em TSX.
- Cores fixas de marca de terceiros só em CSS: WhatsApp `#1b7f45`, bolha `#dcf8c6`, MP `#e6f3fd`/`#0a5d99`, bandeiras.

### 9.3 Contratos e gates que mudam DE PROPÓSITO
| Arquivo | Mudança |
|---|---|
| `W/lib/authorization-ui-contract.test.mjs:374` | regex `<StorefrontPanel` continua passando (mesmo nome). Sem mudança |
| `W/lib/storefront-hours-contract.test.mjs:31,75` | troca a âncora `data-sfp-section="atendimento"` pelo painel `horarios`. O contrato passa a exigir: `PUT …/opening-hours` com a semana inteira, Salvar semana, ≤ 3 faixas por dia, **nenhum `toast.`** no bloco |
| `W/lib/settings-center-contract.test.mjs` | acrescentar as folhas novas: campo 16 px + 44 px, Switch único |
| `W/lib/storefront-v5.behavior.test.mjs` (`Workspace` em 73, `workspace` em 553) | remover o paginador e cobrir o registro `areas.ts` (todo `PANELS` tem casa, todo id do índice abre painel existente) |
| `W/lib/storefront-workspace.behavior.test.mjs` | **apagar** |
| `W/lib/image-weight.test.mjs:52,273` | `.sfp__weight*` muda para `storefront-panels.css` (ou o teste passa a ler a folha nova) |
| `W/lib/coupon-admin-ui.test.mjs`, `storefront-club-teaser.behavior.test.mjs` | ajustar seletores (Toggle no lugar de checkbox; rodapé Salvar/Descartar) |
| `scripts/check-web-design-contract.mjs` | lista `visualCssFiles`: + 3 folhas do admin; − `storefront-v5-blocks.css` |
| `scripts/check-web-bundle-budget.mjs` | `LAZY_ONLY_BY_SECTION.settings`: + `StorefrontPreview-` (e `SettingsIndex-` se virar chunk). A rota de Configurações continua ≤ 400 KiB |
| `scripts/check-token-adoption.mjs` | sem exceção nova. Se a paleta da loja for para TS, acrescentar o arquivo a `HEX_LITERAL_EXCLUDE` como `storefront-gradient-presets.ts` |
| `scripts/check-i18n-adoption.mjs`, `i18n-jsx-text-contract`, `i18n-raw-text-contract` | 0 texto cru, inclusive o que hoje está cru no banner do Clube |

## 10. Acessibilidade (WCAG 2.2 AA)

- **Painel**:
  - `role="dialog"` `aria-modal` `aria-labelledby` = título (a pergunta);
  - ao abrir, o foco vai para o título (`tabindex=-1`), com o foco preso dentro;
  - Esc fecha. Com rascunho composto, Esc pergunta no rodapé, nunca em modal;
  - ao fechar, o foco volta ao cartão.
- **Abas**: `role="tablist"` com ←/→/↑/↓; `aria-selected`; `aria-controls`.
- **Switch**: `role="switch"` + `aria-checked`. Desligar uma das 4 chaves → confirmação com foco em "Manter".
- **Leitores de tela**:
  - status de gravação em `role="status"` (resumo do trilho), sem duplicar a leitura do campo;
  - erros em `role="alert"`;
  - chips de pagamento com o estado em texto oculto;
  - os 3 toggles de conta no cartão têm o estado em `sr-only`.
- **Visual**:
  - estado nunca só por cor (selo com texto, ✓/✗);
  - contraste medido;
  - `forced-colors` com bordas `CanvasText`;
  - `prefers-reduced-motion` desliga animações e o realce pulsante.
- **Alvos e campos**: alvos ≥ 44 px; campos ≥ 16 px (medidos).
- **Teclado e reflow**:
  - todo conteúdo dos painéis no DOM (Ctrl+F acha);
  - atalhos de teclado: `/` abre o índice; Esc fecha;
  - reflow: com zoom ou texto grande o corpo do painel e a página podem rolar, e nada é cortado (`90`).

## 11. Caso `settings-storefront` no gate de navegador

Em `scripts/check-web-browser-quality.mjs`:
- **Rota**: `{ path: "/app/settings", readySelector: ".sfx-shell", consultation: true, settingsTab: "storefront" }`, ou o caminho que o `SettingsCenter` aceitar para abrir a aba direto. Hoje é estado interno `active`: expor `?section=storefront`.
- **Fixtures** (no mapa de respostas, ao lado de `/api/v1/storefront/config`):
  - config completo da Design (as 65 chaves de `design-public.json` + `imageStorageActive`, `quoteQuota`, `funnel`, `retiredSlugs`);
  - `/api/public/v1/s/design` (o JSON salvo em `analise-20261001/design-public.json`);
  - `opening-hours`, `coupons` (6), `loyalty` + `rewards`, `branches/current`, `products` (8 com foto local).
- **Estados**: Início · 1 painel por área (Marca, Banners, Horários, Pix, Presente › Quem ganha, Proteção) · índice · primeira vez (config vazia) · cupons desligados.
- **Viewports**:
  - `desktop` 1440×900 e um novo **1280×800** (`laptop`): **0 rolagem de página**;
  - `mobile` 390×844: 0 rolagem;
  - `short` 1280×640: rolagem permitida, **0 corte**;
  - claro e escuro.
- **Asserções** (as mesmas de `tools/bench.mjs`):
  - página sem rolagem onde exigido;
  - `.panel__body` sem transbordo;
  - nenhuma caixa com `scrollHeight > clientHeight`;
  - nenhum texto com reticência;
  - campos ≥ 16 px;
  - alvos ≥ 44×44 fora da barra do app;
  - **nenhum controle no canto 96×96 da Sinapse**;
  - contraste ≥ 4,5:1 nos selos;
  - **prévia visível ao lado do painel** em ≥ 1280 (`.pv` com largura > 300 e interseção vazia com `.panel`);
  - 0 erro de console.
- **Baseline**: chave `viewport:path#storefront`.

## 12. Decisões que continuam com o dono (o desenho propõe)

1. Nome da aba: **"Loja pública"** (usado).
2. Agendamento: **desligado e guardado em Avançado** (usado).
3. Celular: nenhuma área passa de 6 cartões; dividir não foi preciso.
4. Navegação de Configurações nesta aba: **migalha que abre as 19 seções** (usado). A alternativa é um trilho de ícones, mas 19 alvos de 44 px não cabem em 800 px.
5. "Exigir conta" vale também para dinheiro e mesa (é o comportamento de hoje; o texto diz isso).
6. Prévia: **renderizador no admin** (§7).
7. **Sinapse**: o desenho a **mantém visível** e reserva o canto. A working tree tem `sinapseLauncherYieldRef` escondendo o botão na aba inteira (`SettingsCenter.tsx:363`, achado X23, feito para o paginador).
   - Proposta: tirar o ref da aba e mantê-lo **só** enquanto uma folha cheia do celular estiver aberta (ou depender do `data-overlay-open` do dialog).
   - Esconder o botão sempre exige o "sim" do dono.

## 13. Plano de implementação — 3 agentes, posse disjunta de arquivo

Regras da casa:
- nada de `git add -A` com agente vivo;
- worktree por agente (gotchas de junction e CRLF da memória);
- gate local + bancada antes de cada PR;
- verificador independente antes do merge.

### Onda 0 — Agente A sozinho (fundação; a aba funciona de ponta a ponta no fim dela)
1. `StorefrontPanel.tsx`: separar o motor (sem tocar a lógica) → `StorefrontEngineProvider`. Tirar o `toast.success` do `onSuccess`.
2. `storefront/areas.ts` (registro completo dos 7 destinos e dos 32 painéis com abas, `pv`, `scroll`, modelo de gravação). `signals.ts`. `W/lib/storefront-availability.ts` + paridade.
3. `StorefrontShell`, `StorefrontNav` (migalha + cartão da loja + resumo), `StorefrontStage`, `StorefrontDrawer` + `PanelFooter` (simple / draft / discard), `SaveSummary`, `StoreLinkActions`.
4. `panels/*` provisórios que **embrulham os blocos atuais** dentro da gaveta, já nas abas certas.
5. Apagar o paginador (§6.4, primeira lista) e os testes dele. Atualizar `storefront-v5.behavior`, `storefront-hours-contract`, `settings-center-contract`, `check-web-design-contract`.
6. i18n `shell/areas` e folha `storefront-shell.css` + base de `storefront-panels.css` (gaveta, campo, switch row, confirmação).

**Posse de A**: `StorefrontPanel.tsx`, `SettingsCenter.tsx`, `storefront/{engine-context,areas,signals}.ts`, `storefront/{StorefrontShell,StorefrontNav,StorefrontStage,StorefrontDrawer,PanelFooter,SaveSummary,StoreLinkActions}.tsx`, `storefront/home/**`, `storefront/index/**`, `storefront/mobile/**`, `storefront/storefront-shell.css`, `lib/storefront-v5-state.ts`, `lib/storefront-availability.ts`, `scripts/check-web-*.mjs`, contratos citados, i18n `shell/areas`.

### Onda 1 — B e C em paralelo; A faz Início, índice, celular e gate
- **Agente B (operação da loja)**: quadros e painéis de **Aparência, Cardápio na loja, Pedidos e entrega, Pagamentos, Avançado**.
  - `cards/{Aparencia,Vitrine,Pedidos,Pagamentos,Avancado}Cards.tsx`, `cards/SummaryCard.tsx`, `cards/RecebeChoices.tsx`;
  - `panels/` correspondentes;
  - `hours/WeekTimeline.tsx` (e tirar os toasts de `StorefrontHoursBlock.tsx`);
  - extensão de `StoreMediaField.tsx`;
  - `StorefrontDefenseBlock.tsx` (correção `maxOrderCents`), `StorefrontIdentityBlock.tsx`, `StorefrontVitrineBlock.tsx`, `StorefrontTrackingBlock.tsx`, `StorefrontTablesQrBlock.tsx`, `StorefrontScheduleBlock.tsx`, `StorefrontCampaignsBlock.tsx`, `storefront-v5-fields.tsx`;
  - folha `storefront-cards.css` e a parte de painéis dessas áreas em `storefront-panels.css` (B escreve abaixo do marcador `/* B */`);
  - i18n `cards/panels` dessas áreas;
  - **Não toca** pagamento além de UI: mesmas chaves e rotas.
- **Agente C (clientes + prévia)**:
  - quadro e painéis de **Clientes e promoções**: `CouponsBlock.tsx` (+ `firstOrderWarning`), `welcome/**` (§4, com `welcome-rules.test.mjs`), `StorefrontLoyaltyBlock.tsx`, `StorefrontClubTeaserEditor.tsx` (+ `storefront-club-teaser.css`), `StorefrontReviewsBlock.tsx`, `StorefrontAccountsBlock.tsx`, `cards/ClientesCards.tsx`;
  - a **prévia** inteira: `preview/**`, `storefront-store.css` + paridade de tokens com `M/shop-tokens.css`, mapa de pontos clicáveis, simular, perfis, 15 telas;
  - `check-web-bundle-budget.mjs` (chunk lazy);
  - i18n `welcome/preview`;
  - apaga `StorefrontPreview.tsx`/`storefront-preview.css`.
- **Agente A**:
  - `home/**` (os 6 tiles + `JourneyBoard`), `index/**` (88 entradas a partir de `areas.ts`), `mobile/**`;
  - caso `settings-storefront` (§11) com as fixtures;
  - porta `tools/bench.mjs` como verificação do gate.

### Onda 2 — integração e prova
1. A apaga `storefront-panel.css` e `storefront-v5-blocks.css` depois de B e C migrarem, e atualiza `image-weight.test.mjs` e a lista do design contract.
2. Bancada antes e depois:
   - antes: `admin-captures/` + `final/shots/`;
   - depois: as mesmas URLs no app real, comparadas com as 74 capturas desta pasta.
3. Rodar o gate local inteiro + browser gate com o caso novo.
4. Verificador independente, item a item:
   - inventário §3.1;
   - estados §8;
   - texto §4 contra `coupons.service.ts`;
   - 0 toast;
   - 0 hex;
   - 0 texto cru.
5. **Trava §4.6** antes de publicar as abas do presente.

### O que exige servidor (não desenhar como se existisse)
1. Recusas do presente por motivo. Hoje só há `logRefusal` em `debug`. Sugestão: um contador por `CouponRefusal` com janela de 7 dias, exposto em `GET /v1/storefront/coupons/:id/refusals`.
2. Ticket médio, para a conferência "pedido mínimo".
3. `couponFirstOrderRule` (versão da regra) e a prova de "IP real do cliente" (`clientIpTrusted`).
4. Ponto focal da capa.
5. Editar a cor da filial dentro desta aba.
6. "O que mudou desde a última publicação".
