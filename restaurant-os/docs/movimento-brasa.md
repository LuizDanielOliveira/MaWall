# Movimento Brasa

Linguagem de movimento do painel (`apps/web`), introduzida em 07/09/2026. Uma
mola só, cinco regras e uma sexta que manda em todas. Em 15/10/2026 a Brasa v2
(maquininha, `docs/design/maquininha/especificacao.md` §7.1) somou mais duas:
**Trânsito** e **Fôlego**. O contrato que fixa a gramática é
`apps/web/src/lib/motion-language-contract.test.mjs`.

## As regras

| Regra | O que significa | Onde vive |
| --- | --- | --- |
| **Origem** | Tudo que abre nasce onde a mão estava. O diálogo escala a partir do último toque; sem toque recente (teclado, evento do servidor), do centro. | `ui/press-origin.ts`, `Modal.tsx`, `.ds-modal` |
| **Peso** | Apertar comprime (`scale 0,965`) em 90 ms; soltar devolve numa mola com sobressalto leve. Nada desliza sem massa. | `.ds-btn`, `.sell-product` |
| **Brasa** | O toque acende um círculo quente no ponto exato e ele se apaga sozinho. É a assinatura visual, discreta e só na ação. | `ui/press-ember.ts`, `.ds-btn::after` |
| **Pavio** | Tempo correndo é tempo visível: o aviso mostra quanto falta para sumir e para de queimar quando a mão chega ou o foco entra. | `Toast.tsx`, `.ros-toast-fuse` |
| **Fila** | Conteúdo chega em ordem de leitura, 36 ms entre vizinhos, com teto no oitavo filho. O primeiro só pousa, nunca esmaece. | `.ros-cascade` |
| **Trânsito** | O dinheiro anda pelo caminho que percorre de verdade, e o sentido do voo diz quem manda: conta → maquininha quando o MaWall envia (Smart); maquininha, Mini ou celular do cliente → conta quando o dinheiro entra. Um voo por evento visto ao vivo, nunca na retomada. | `ui/fly-to.ts` (`className`), `--ros-duration-fly` |
| **Fôlego** | Espera humana respira três vezes e para; o estado continua na tela como texto. Só espera de rede gira, e só no `ds-spin` do botão. | `--ros-duration-breath`, `--ros-breath-count` |
| **Silêncio** | Com `prefers-reduced-motion: reduce` tudo para e o estado final fica. Toda folha com `@keyframes` precisa da guarda. | contrato |

## Tokens (`design-system/v2/tokens.css` e `motion-config.ts`)

| Token | Valor | Uso |
| --- | --- | --- |
| `--ros-duration-press` | 90 ms | compressão ao apertar |
| `--ros-duration-spring` | 480 ms | retorno da mola, entrada de diálogo e toast, cascata |
| `--ros-duration-drawer` | 520 ms | gaveta lateral e folha inferior |
| `--ros-stagger` | 36 ms | passo entre vizinhos na fila |
| `--ros-ease-spring` | mola k 380, c 22, m 0,8 (ζ 0,63, sobressalto de 7,6 %) | tudo que abre ou confirma |
| `--ros-ease-drawer` | mola k 300, c 26, m 1 (ζ 0,75, sobressalto de 2,7 %) | gaveta e folha |
| `--ros-duration-hold` | 1400 ms | tempo de leitura de um veredito antes de a tela seguir (o "Registrado" da Venda rápida, o aprovado da maquininha) |
| `--ros-duration-breath` | 2400 ms | uma respiração do Fôlego |
| `--ros-breath-count` | 3 | quantas vezes a espera respira antes de parar acesa |
| `--ros-duration-fly` | 520 ms | o voo do Trânsito |
| `--ros-duration-arm` | 300 ms | guarda do polegar: o botão que acabou de trocar no lugar só aceita toque depois disto |

As curvas são `linear()` amostradas de uma simulação física em 24 passos. O
bloco base declara só o `cubic-bezier`; o `linear()` mora num
`@supports (transition-timing-function: linear(0, 1))` logo depois, com o
mesmo seletor. Declarar os dois em sequência não serve de fallback: variável
CSS guarda o valor sem validar, a última declaração sempre vence, e no Safari
16.4 a 17.1 (alvo do browserslist) o `linear()` invalidava a transição
inteira. Em JS, `rosMotion.spring.brasa`
e `rosMotion.spring.drawer` têm os mesmos parâmetros, para o `motion` e o CSS
descreverem uma mola só.

Os cinco tokens da Brasa v2 têm espelho em `rosMotion`: `duration.hold` 1,4,
`duration.breath` 2,4, `duration.fly` 0,52, `duration.arm` 0,3 (em segundos,
como os demais) e `breathCount` 3. Movimento não muda com o tema: os tokens
moram no bloco base de `tokens.css` e valem para o claro e para o escuro (o
bloco escuro não os redefine). O mockup aprovado da maquininha
(`docs/design/maquininha/mockup.html`) declara os mesmos valores, e o contrato
cobra a paridade das quatro fontes (CSS, JS, mockup e esta página).

Os números 1400, 2400 e 520 que já viviam soltos em folhas antigas
(`commerce-v2.css`, `billing-v2.css`, `SellCenter.tsx`) **não** migram junto:
cada folha troca o literal pelo token no próprio PR, depois.

## Trânsito: o sentido do voo diz quem manda

O dinheiro é um ponto que viaja. Ele sai de onde está e pousa onde vai ficar,
e quem olha a tela entende pelo sentido quem fez a coisa acontecer:

| Quando | De onde | Para onde | Quem manda |
| --- | --- | --- | --- |
| O MaWall envia a cobrança para a Smart (bloco ou fila) | o botão ou a linha da conta | o glifo da maquininha, ou o lugar da linha na raia | o MaWall |
| A maquininha aprovou | o valor no cartão | o "Pago" da conta | o aparelho |
| A Mini é vinculada à conta | a linha da caixa de entrada | o restante da conta | o aparelho |
| O Pix do QR da Conta na Mesa caiu | o glifo do QR | o "Pago" da conta | o cliente |
| Venda rápida (o voo original) | o ladrilho do produto | o total | o operador |

Regras:

- **Um voo por evento visto ao vivo.** Reidratar, F5, refetch, aba oculta ou
  trocar de mesa mostram o estado final sem caminho. Evento automático sem
  origem na tela (o pedido de conta que entra sozinho na fila) não voa.
- **Um nó só.** O voo é um `<span>` no `<body>`, animado por WAAPI e removido
  no fim; nunca estado React. Se nenhuma curva serve ao motor, o ponto sai na
  hora e nada fica preso na tela.
- **Sem número próprio.** `flyTo(from, to, { className?, durationMs? })`: a
  classe padrão é `ros-fly` (Venda rápida); a maquininha passa `maq-fly`, que
  pinta o ponto no tom do cartão. A duração vem de `rosMotion.duration.fly`
  (o espelho de `--ros-duration-fly`) e a curva é `--ros-ease-standard` lida
  no ponto de partida. Como no FLIP (`ui/flip.ts`), se o motor recusa a curva
  do token (um `linear()` num Safari antigo), o voo tenta de novo, uma vez, com
  a curva do espelho em JS: o Trânsito voa, não some. Quem chama sem opções
  voa exatamente como antes (520 ms, `cubic-bezier(0.2, 0, 0, 1)`).
- **Silêncio vence.** Com movimento reduzido, aba oculta ou um dos dois lados
  fora da tela, não há voo; o número de destino continua rolando. O Trânsito
  vale também no modo leve (`html[data-ros-power="lite"]`): é um nó só.

## Fôlego: espera humana respira três vezes e para

Esperar alguém (o cliente aproximar o cartão, o garçom chegar à mesa, o banco
do cliente pagar o Pix) é tempo humano: a tela respira para dizer "estou
vivo", três vezes, e para acesa. O estado continua escrito ("na maquininha há
0:42"), e o único relógio que corre é o `<time>` a 1 Hz.

- A respiração usa `var(--ros-duration-breath)` e roda
  `var(--ros-breath-count)` vezes, nunca `infinite`. As respirações antigas
  com número solto (`cash-open-breathe`, `bil-breathe`, `rd-wait-breath`)
  já respiram três vezes; o contrato cobra que nenhuma respiração nova passe
  disso.
- **O contrato mede camada a camada.** Um atalho com várias animações é
  partido nas vírgulas de topo, e os longhands do mesmo bloco
  (`animation-name`, `-iteration-count`, `-direction`, `-duration`) contam
  na posição da camada: esconder a respiração atrás de outra animação não
  passa. Ida e volta (`alternate`) é meia respiração, então `6 alternate`
  são as três do `cm-breathe` da Conta na Mesa. Contagem que o contrato não
  sabe ler reprova: uma `var(--qualquer)` ou um `calc(...)` que não é tempo
  nem curva, no atalho ou no longhand (`calc(var(--ros-breath-count) * 2)`
  são seis respirações). Quem respira escreve o número ou o token. Bloco que
  troca só o nome e herda a contagem pela cascata reprova; quem respira
  escreve a contagem no próprio bloco (a única herança antiga, o lead da
  fila do Caixa com `bil-breathe`, está nomeada no contrato pelo seletor
  dela, e vale só ali).
- **Dívida antiga, com nome e lugar.** Seis respirações anteriores à regra
  ainda giram para sempre: `bchat-breathe`, `bchat-char-breathe`,
  `bchat-char-ground-breathe`, `bchat-char-petal-breathe` (Brain,
  `brain-chat.css`), `rd-route-breathe` (Entregas, `styles.css`) e
  `ember-breathe` (temas, `theme-command.css` e `theme-ember.css`). A
  isenção vale só para o giro sem fim, e só na folha onde ele mora: o mesmo
  nome numa folha nova, ou com uma contagem finita acima de três, reprova. O
  contrato reprova também se uma delas parar de girar sem sair da lista.
- **Só a rede gira.** Esperar o servidor responder é o único caso de giro sem
  fim, e ele vive no anel `ds-spin` do `Button` em `loading`. Nenhuma folha
  nova ganha `infinite`: o contrato põe um teto na contagem de `infinite`
  por folha do painel, uma por camada (duas animações sem fim na mesma
  declaração contam duas) e uma por propriedade personalizada que guarde
  `infinite` (o giro escondido atrás de `var()` na contagem), e reprova
  qualquer folha que passe do teto. A catraca só reprova quando sobe: o
  pacote que apaga um giro antigo (o PK-15 apaga o
  `card-machine-link-picker.css`; quem troca um giro antigo pelo `ds-spin`)
  não precisa tocar o contrato. A folga aparece no diagnóstico do teste, e o
  integrador baixa o teto quando junta o ramo.
- **Onde o contrato mede.** A respiração é medida nas folhas do painel
  (`apps/web/src`) e nas da página pública (`apps/menu/src`), onde a Conta
  na Mesa respira com `cm-breathe`. Os giros da página pública, com os
  tokens `--store-*` e os giros próprios da loja, são medidos pela prova do
  PK-47, não pelo teto do painel.
- Com movimento reduzido, a respiração não roda: o ponto fica aceso e parado,
  e o pavio vira texto ("vence em 0:28").

## Como usar

**Botão com estado de ação.** `Button` aceita `loading` (ou `state="loading"`)
e `state="success"`. Enquanto carrega, o rótulo fica no fluxo (a largura não
muda), o anel gira por cima, `aria-busy` avisa o leitor de tela e o clique é
engolido no componente; não use `disabled` para isso. `success` pinta o botão
de `--ros-success` e desenha o risco; quem decide quando voltar a `idle` é o
chamador (tipicamente 1,4 s ou até a tela trocar).

**Toast.** `toast.success(mensagem, { title, action: { label, onClick }, duration })`.
Os 54 chamadores que passam só a frase ganharam ícone e pavio sem mudar. Título
e ação são opcionais; a ação fecha o aviso ao clicar.

**Chegada em fila.** Ponha `ros-cascade` na raiz da tela; os filhos diretos
chegam em ordem. Aplicado na Visão geral, Venda rápida e Caixa. Não aplique em
containers com centenas de filhos: do oitavo em diante todos chegam juntos, de
propósito.

**Números vivos.** `<RollingNumber value="R$ 12.480,50" />` recebe o texto já
formatado e rola só os dígitos que mudaram, alinhados pela direita. Importe de
`ui/components/RollingNumber` (não do barril: a folha dele não pode entrar no
CSS do entry). Aplicado nos fatos e na ocupação da Visão geral, no total da
Venda rápida e nas métricas do Caixa.

## As cinco telas (aprovadas pelo dono em 07/09/2026)

| Tela | O que a linguagem faz lá |
| --- | --- |
| **Venda rápida** | Ladrilhos com peso e brasa; selo de quantidade que salta; o item voa do ladrilho até o total (`ui/fly-to.ts`), que rola dígito a dígito; "Registrar venda" é o `Button` canônico com espera e confirmação; o recibo chega em fila. |
| **Caixa** | "Em caixa agora" vira a métrica líder (tinta invertida, número maior, coluna mais larga); as três outras apoiam; a equação alinha em mono tabular; o ponto "aberto" respira no compositor; valores rolam a cada venda. |
| **Pedidos** | Cartões chegam em fila; quando o status muda de verdade, o chip ganha um anel de brasa na cor do status, publicado pela mesma WAAPI que já animava a mudança (`data-operational-change`). Ao escolher um pedido, a comanda imprime (seção abaixo). |
| **Mapa do salão** | O popover da mesa nasce na ponta da seta (escala a partir da mesa, na mola) e a gaveta lateral nasce na mesa tocada (`applyPressOrigin`); no celular ela sobe do polegar na mola de gaveta. |
| **Cozinha** | O ticket novo chega com massa; a ação principal tem peso e brasa; ao confirmar "Pronto", a faixa de desfazer chega na mola e o risco salta. |

Nenhuma dessas telas ganhou texto novo (a catraca de i18n não se move) e
nenhuma depende de animação para a geometria final: o gate de browser as mede
com movimento reduzido.

## A comanda imprime (Pedidos, Onda 3, 12/11/2026)

A comanda é o pedido desenhado como o papel que sai da impressora. Ao
**escolher** um pedido, o papel sai da fenda, o carimbo do pagamento bate e a
coluna da ação entra, como no protótipo aprovado
(`pedidos-design/project/Main.dc.html`, `print`, `stamp` e `swap`). Mora em
`apps/web/src/components/orders/comanda-print-motion.ts`, viaja com a rota de
Pedidos e é WAAPI, no molde de `ui/operational-motion.ts`: nenhuma
`@keyframes` nova e nenhum `animation:` em `orders-v3.css`.

| Peça | O que anima | Tempo e curva | Protótipo |
| --- | --- | --- | --- |
| Papel | `transform` (desce 22 px) e o `clip-path` serrilhado crescendo de cima para baixo | `--ros-duration-story` (720 ms), `--ros-ease-enter` | 660 ms, a mesma curva |
| Sombra | `filter` da comanda: fora a alimentação inteira, acende só depois, com o papel parado | fora por `--ros-duration-story`, acende em `--ros-duration-context`, linear | sempre acesa |
| Carimbo | `opacity` e `scale` de 1,8 a 1 (a mola passa por 0,94) | `--ros-duration-context` (360 ms) depois de `--ros-duration-spring` (480 ms), `--ros-ease-spring` | 320 ms depois de 500 ms, 1,8 → 0,95 → 1 |
| Ação | `opacity` e `transform` (sobe 8 px); o último filho da coluna só acende | `--ros-duration-context`, dois `--ros-stagger` (72 ms) de atraso, `--ros-ease-enter` | 420 ms depois de 80 ms |

Regras:

- **Só na escolha.** Imprime quando o id do pedido escolhido muda e a folha
  está montada. O mesmo pedido de novo do servidor (tempo real, refetch, troca
  de estado) e o relógio da fila nunca reimprimem. Fechar e reabrir é escolher
  de novo. Escolher outro no meio cancela a impressão anterior inteira.
- **O recorte é o próprio serrilhado.** O começo é o polígono da `.order-paper`
  lido do estilo computado, com todo `y` na linha da subida (22 px): os mesmos
  vértices, que o motor interpola ponto a ponto, e o fim é o desenho do CSS.
  Recorte e subida andam na mesma curva, então a borda de cima do recorte fica
  parada na altura de repouso do papel, por baixo da fenda: o papel nunca
  aparece acima dela.
- **Nada muda de tamanho nem rola.** Só `transform`, `scale`, `opacity`,
  `clip-path` e `filter`. O papel sobe (sobra negativa não rola); o carimbo
  cresce dentro do papel, que tem `overflow: clip`; e o último filho da ação,
  que encosta no fundo da coluna, só acende.
- **Sem trava de interação.** Nenhum `aria` muda, o foco não anda e nada
  ganha `inert`, `disabled` ou `pointer-events`. Na coluna da ação o clique
  vale no meio do movimento; no papel, só na parte que já saiu: o
  `clip-path` que revela o papel também recorta o clique. Nenhum estilo fica
  preso: toda animação termina com `fill` sem `forwards`.
- **Silêncio vence.** Movimento reduzido, aba oculta, papel fora da tela ou
  motor sem WAAPI não imprimem e não deixam nada na fila; esconder a aba ou
  pedir menos movimento no meio cancela tudo.
- **Sem número próprio de tempo ou curva.** Os tokens são lidos na partida,
  com o espelho `rosMotion` de reserva; se o motor recusa o `linear()` da
  mola, o carimbo bate com o `cubic-bezier` que `tokens.css` declara no
  bloco base (o `linear()` fica no `@supports`).

O contrato é `apps/web/src/lib/comanda-print-contract.test.mjs`; o
comportamento, `comanda-print-motion.behavior.test.mjs` e
`orders-detail-impressao.behavior.test.mjs`.

## O que este movimento respeita

- **Orçamentos**: CSS global ≤ 70 KiB gzip, CSS do entry ≤ 68 KiB
  (`panel-entry-css-contract`), rota lazy ≤ 70 KiB. As folhas novas de
  componente lazy (`rolling-number.css`) viajam com a rota.
- **Gate de browser**: todos os 370 casos rodam com movimento reduzido, então
  nenhuma geometria depende de animação e o LCP do primeiro filho da cascata
  não é adiado (ele nunca nasce com opacidade zero).
- **Superfícies planas**: `ui/components.css` continua sem gradiente
  (`check-web-design-contract.mjs`); a brasa é um círculo cheio desfocado,
  recortado pelo `overflow: hidden` do botão.
- **Contratos existentes**: a saída do toast (`opacity 0`, `translateY(6px)`,
  `pointer-events: none`, 160 ms) é a mesma que
  `toast-lifecycle.behavior.test.mjs` afirma pelo estilo computado.
