# Movimento Brasa

Linguagem de movimento do painel (`apps/web`), introduzida em 07/09/2026. Uma
mola só, cinco regras e uma sexta que manda em todas. O contrato que fixa a
gramática é `apps/web/src/lib/motion-language-contract.test.mjs`.

## As regras

| Regra | O que significa | Onde vive |
| --- | --- | --- |
| **Origem** | Tudo que abre nasce onde a mão estava. O diálogo escala a partir do último toque; sem toque recente (teclado, evento do servidor), do centro. | `ui/press-origin.ts`, `Modal.tsx`, `.ds-modal` |
| **Peso** | Apertar comprime (`scale 0,965`) em 90 ms; soltar devolve numa mola com sobressalto leve. Nada desliza sem massa. | `.ds-btn`, `.sell-product` |
| **Brasa** | O toque acende um círculo quente no ponto exato e ele se apaga sozinho. É a assinatura visual, discreta e só na ação. | `ui/press-ember.ts`, `.ds-btn::after` |
| **Pavio** | Tempo correndo é tempo visível: o aviso mostra quanto falta para sumir e para de queimar quando a mão chega ou o foco entra. | `Toast.tsx`, `.ros-toast-fuse` |
| **Fila** | Conteúdo chega em ordem de leitura, 36 ms entre vizinhos, com teto no oitavo filho. O primeiro só pousa, nunca esmaece. | `.ros-cascade` |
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

As curvas são `linear()` amostradas de uma simulação física em 24 passos; o
`cubic-bezier` declarado antes é o fallback para navegadores sem `linear()`
(Safari 16.4 a 17.1 no alvo do browserslist). Em JS, `rosMotion.spring.brasa`
e `rosMotion.spring.drawer` têm os mesmos parâmetros, para o `motion` e o CSS
descreverem uma mola só.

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
| **Pedidos** | Cartões chegam em fila; quando o status muda de verdade, o chip ganha um anel de brasa na cor do status, publicado pela mesma WAAPI que já animava a mudança (`data-operational-change`). |
| **Mapa do salão** | O popover da mesa nasce na ponta da seta (escala a partir da mesa, na mola) e a gaveta lateral nasce na mesa tocada (`applyPressOrigin`); no celular ela sobe do polegar na mola de gaveta. |
| **Cozinha** | O ticket novo chega com massa; a ação principal tem peso e brasa; ao confirmar "Pronto", a faixa de desfazer chega na mola e o risco salta. |

Nenhuma dessas telas ganhou texto novo (a catraca de i18n não se move) e
nenhuma depende de animação para a geometria final: o gate de browser as mede
com movimento reduzido.

## O que este movimento respeita

- **Orçamentos**: CSS global ≤ 70 KiB gzip, CSS do entry ≤ 68 KiB
  (`panel-entry-css-contract`), rota lazy ≤ 70 KiB. As folhas novas de
  componente lazy (`rolling-number.css`) viajam com a rota.
- **Gate de browser**: todos os 356 casos rodam com movimento reduzido, então
  nenhuma geometria depende de animação e o LCP do primeiro filho da cascata
  não é adiado (ele nunca nasce com opacidade zero).
- **Superfícies planas**: `ui/components.css` continua sem gradiente
  (`check-web-design-contract.mjs`); a brasa é um círculo cheio desfocado,
  recortado pelo `overflow: hidden` do botão.
- **Contratos existentes**: a saída do toast (`opacity 0`, `translateY(6px)`,
  `pointer-events: none`, 160 ms) é a mesma que
  `toast-lifecycle.behavior.test.mjs` afirma pelo estilo computado.
