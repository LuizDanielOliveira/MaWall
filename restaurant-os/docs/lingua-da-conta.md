# A língua da Conta

Como uma tela desta casa se compõe. A referência é a **tela de Conta**
(`apps/web/src/components/billing/`, folha `billing-v2.css`), aprovada pelo
dono em 17/09/2026 — *"a tela de contas, eu acertei em cheio o design, e as
animações dela, de entrada de saída tudo"* (20/09/2026).

Este documento **não inventa um sistema**: ele lê o que a Conta faz e escreve
a regra, para que a próxima tela não precise ser a interpretação de quem a
escrever. Cada regra abaixo cita o lugar onde ela já vive e, quando existe, o
contrato que a guarda.

**O movimento tem documento próprio:** [`movimento-brasa.md`](movimento-brasa.md).
Aqui está a COMPOSIÇÃO — superfície, cor, hierarquia, o objeto. Onde os dois
se tocam (origem, fila, brasa), este aponta para lá.

---

## 1. Duas superfícies, e o resto é espaço

A Conta tem **canvas** e **o objeto** (tíquete na fila, recibo no detalhe).
Mais nada. Cinco caixas iguais empilhadas foi exatamente o que a tela deixou
de ser.

| | valor | onde |
| --- | --- | --- |
| canvas | `--ros-canvas` | a página |
| objeto em repouso | `--ros-surface` | `.bil-row` |
| objeto sob o dedo / elevado | `--ros-surface-raised` + `--ros-shadow-md` | `.bil-row:hover`, `.bil-rc` |

Raio: `0.625rem` no item de lista, `0.875rem` no objeto aberto.

> **Um terceiro nível é dívida.** Se a tela parece pedir um, quase sempre o que
> falta é espaço, não superfície.

---

## 2. A borda de início é o ESTADO

Um tom por item, escolhido por um `data-*` que o TSX emite, guardado numa
variável e **propagado** para tudo que aquele item pinta.

```css
.bil-row               { border-inline-start: 0.25rem solid var(--bil-tone); }
.bil-row[data-reason="partial"] { --bil-tone: var(--ros-warning); }
```

**O vermelho da marca NÃO é estado.** Ele é só o anel de seleção e a aba
ativa. Em `billing-v2.css`: *"ANEL = MARCA (seleção), COLUNA = ESTADO. Os dois
nunca se confundem."*

### Três números por tom, não um

O tom que pinta a **borda** nem sempre pode pintar **texto** sobre a tinta de
14 %. Cada estado carrega três variáveis:

| variável | pinta | como escolher |
| --- | --- | --- |
| `--bil-tone` | coluna, ponto do selo, barra | o token do estado |
| `--bil-ink` | texto sobre a tinta de 14 % | a variante `-strong`, **medida** ≥ 4,5:1 nos dois temas |
| `--bil-fill` | fundo do botão cheio, sob texto invertido | token **sólido** (`color-mix()` no fundo cai para o ancestral no portão de navegador) |

Medir, nunca estimar. O cabeçalho de `billing-v2.css` traz a medição de cada
tom nos dois temas — é o formato a copiar quando um estado novo nascer.

---

## 3. Um salto de hierarquia, não cinco pesos

O objeto tem **um** título em `--ros-font-display`, e todo o resto um degrau
abaixo dele.

| papel | Conta | regra |
| --- | --- | --- |
| número âncora da tela | `.bil-due`, 3.5rem display 700, `letter-spacing: -0.03em`, `tabular-nums` | um por tela |
| título do objeto | `.bil-rc-name`, 2rem display 700, `line-height: 1` | um por objeto |
| fatos | `.bil-rc-meta`, 0.8125rem, `--ros-text-muted` | todos no mesmo degrau |

**A escala não viaja; o degrau sim.** Numa doca de 348px, 2rem faria um nome
de cliente ocupar três renques — Entregas usa 1.375rem no mesmo papel. O que
não pode mudar é haver **um** salto.

### Os fatos numa linha de pontos médios

```css
.bil-rc-meta > span + span::before { content: "\00b7"; margin-inline-end: 0.375rem; }
```

O separador nasce do `::before` do **vizinho**, nunca de uma string
concatenada: um fato que o servidor não mandou não deixa um `·` solto na
frente. É a mesma razão pela qual não existe rótulo com traço no lugar de um
dado ausente — **o que não veio não aparece**.

### Números em mono

Dinheiro, código, contagem: `--ros-font-mono` + `font-variant-numeric:
tabular-nums`. Um número que muda no lugar não pode mudar de largura.

---

## 3b. Numa lista de comparação, uma régua só

Quando a lista existe para **comparar** (pessoas, opções, faixas), todas as
linhas têm a mesma altura. Se uma linha cresce porque tem mais o que dizer, o
olho lê **espaçamento desigual** — e vai continuar lendo isso mesmo que o vão
entre elas seja rigorosamente o mesmo.

> Medido em Entregas (20/09/2026): o vão entre as linhas da equipe era 4px em
> **todas**. O que variava era a altura — 56px no caso comum, **77px** em quem
> não tinha regra de pagamento (a etiqueta abria uma terceira linha) e **68px**
> em quem tinha nome comprido (ele quebrava em duas). O dono viu "espaçamento
> diferente"; o defeito era altura.

Como se faz:

1. **Eleja a régua.** Um elemento manda na altura — em Entregas é o retrato de
   40px. Declare o piso (`min-block-size`) mesmo assim, para que um filho novo
   que passe dela apareça como linha mais alta em vez de empurrar em silêncio.
2. **O texto cabe dentro da régua**, nunca o contrário. Título numa linha com
   reticência; **uma** segunda linha, não duas.
3. **A segunda linha diz a coisa mais importante que há para dizer agora** —
   uma, por prioridade declarada. Em Entregas: pendência de pagamento > idade
   do último sinal > placa.
4. **O que não coube vai para o `title`** e para o leitor de tela. Sai da
   tela, não do sistema.
5. **Presença mora no retrato**, não numa palavra: um ponto no canto do rosto
   libera a linha de texto inteira.
6. **Prenda a entrelinha do que é pequeno.** Uma etiqueta de 9px com
   entrelinha herdada fechou a coluna em 40,73px contra os 40 da régua —
   0,73px invisíveis que faziam aquela linha ser a única diferente.

Três ritmos, e cada um significa uma coisa:

| vão | entre | lê como |
| --- | --- | --- |
| 4px | linhas do mesmo grupo | "é a mesma coisa" |
| 8px | o fio e a primeira linha dele | "o fio é deste grupo" |
| 24px | o último de um grupo e o fio do próximo | "outro bloco" |

---

## 4. O selo: ponto e texto sobre a tinta

```css
.bil-pill {
  block-size: 1.25rem; padding: 0 0.5rem;
  border-radius: var(--ros-radius-pill);
  background: color-mix(in srgb, var(--bil-tone) 14%, transparent);
  color: var(--bil-ink);
}
.bil-pill i { inline-size: 0.3125rem; block-size: 0.3125rem; border-radius: 50%; background: var(--bil-tone); }
```

O selo diz o **estado**; o detalhe real vem depois, separado por ponto médio.
Nunca um selo com frase inventada: se o servidor não mandou o fato, o selo
carrega só o estado.

---

## 5. Uma barra de dado real, e ela anda

A Conta desenha "já entrou / falta" sobre o total da própria conta. A largura
vem do TSX, calculada do dado; a folha só pinta — e a barra **transita**,
porque o objeto não remonta quando o dado muda.

```css
.bil-progress-track   { block-size: 0.25rem; background: color-mix(in srgb, var(--bil-tone) 18%, transparent); }
.bil-progress-track i { background: var(--bil-fill); transition: inline-size var(--ros-duration-context) var(--ros-ease-standard); }
```

Legenda nos dois extremos, número em mono.

> **A barra é de dado, nunca de promessa.** Se não há fração real para
> desenhar, não há barra. Em Entregas ela virou a espera contra o limite em que
> a própria tela passa a alertar (`PENDING_LONG_WAIT_MINUTES`) — a regra da
> casa desenhada, e não um prazo de entrega prometido.

> **E a régua tem fronteira.** Uma barra que está sempre cheia não informa
> nada, e um vermelho que aparece sempre deixa de querer dizer perigo. A régua
> da espera mede quem está **na fila**; assim que o pedido sai dela, a barra
> some junto com o tom que ela justificava. Antes de desenhar a barra, pergunte
> *para quais estados esta régua é verdade* — e desenhe só neles.

---

## 6. O fio da faixa, e ele gruda

Agrupar é um **eyebrow + linha de 1px**, `position: sticky` no topo da calha,
com fundo opaco (sem ele o conteúdo atravessa o rótulo).

```css
.bil-band-head { position: sticky; inset-block-start: 0; background: <superfície>; }
```

**Contar ou não contar depende da verdade do número.** Na Conta o fio **não**
traz contagem, porque a fila mostra a PÁGINA que o servidor mandou e o número
seria lido como "é isso que existe". Em Entregas o mesmo fio **traz**, porque
ali o conjunto é a equipe inteira, sem página — e com filtro ele vira `N de M`,
nunca só `N`.

**Dois grudados no mesmo topo não se empilham.** Se a tela precisa de cabeça
fixa E faixas grudadas, quem rola tem de ser a lista de dentro, não a calha de
fora — descontar a altura da cabeça é um número mágico que quebra no primeiro
título de duas linhas.

---

## 7. O objeto nasce de onde a mão estava

```tsx
const raiz = useRef<HTMLElement>(null);
useLayoutEffect(() => { if (raiz.current) applyPressOrigin(raiz.current); }, []);
```

```css
.objeto {
  transform-origin: var(--ros-origin-x, 50%) var(--ros-origin-y, 50%);
  animation: <nome> var(--ros-duration-spring) var(--ros-ease-spring) both;
}
@keyframes <nome> { from { opacity: 0; transform: scale(0.94); } }
```

`useLayoutEffect`, não `useEffect`: a origem precisa estar escrita antes do
primeiro quadro, senão a mola começa do centro e salta. Abertura sem toque
(teclado, evento do servidor) não escreve nada e cai no centro — que é o
certo, porque não houve ponto nenhum.

**Uma mola por gesto.** Dois elementos animando os mesmos pixels no mesmo
quadro leem como tremor: quem tem mola é o objeto que nasce e a lista que
chega; o contêiner entre eles, no máximo, esmaece.

---

## 8. Alvo de toque, foco e brasa

| regra | valor | nota |
| --- | --- | --- |
| piso de toque | `2.75rem` (44px) | declarado num bloco no topo da folha, ANTES das regras de botão — entre seletores iguais a ordem decide |
| foco | **um** anel só | numa folha que usa `outline`, é `outline` + `outline-offset`; nunca borda + sombra |
| caixa que acende no foco de dentro | apaga o anel do filho | `box-shadow: none` explícito — o anel do campo vem do `box-shadow` de `foundations.css`, não do `outline` |
| brasa | `emberPointerDown` + `.classe.is-pressed::after` | handler sem regra é brasa que nunca acende; regra sem handler é o inverso |

O par cruzado (anel na caixa + anel no campo) já foi fotografado pelo dono
duas vezes: *"duas bordas! uma fora e outra dentro. muito ruim!!!"*. Ele mora
em **duas folhas**, então nenhuma parece errada sozinha — é por isso que existe
contrato para ele.

---

## 9. O que não pode

- **Inventar dado.** Sem `photoUrl`, iniciais — e as iniciais ficam no DOM
  **por baixo** da foto, nunca num ternário, senão o link quebrado vira buraco
  cinza. Sem fração real, sem barra. Sem fato, sem selo.
- **Duas fontes para a mesma cor.** A cor nasce uma vez (um `palette()`, um
  bloco de `data-*`) e viaja por variável. Duas tabelas divergem na primeira
  troca de tema.
- **Estilo em linha que abafa um aviso.** `style` ganha de qualquer regra da
  folha: se a folha precisa pintar um estado de perigo, o TSX não pode cravar
  a cor de identidade naquele caso.
- **Guardar lugar para quem não vem.** Recuo reservado a um botão que aquela
  tela não desenha é tela torta de propósito.
- **Um sexto padrão.** Antes de inventar um cabeçalho, um selo ou um vazio,
  procure o que a casa já tem. Um padrão novo só se paga quando o antigo
  mente.

---

## 9b. O ato que não escolhe muda a postura da superfície

Nem toda pergunta oferece opções. "Desistir desta entrega?" e "Liberar sem o
código?" não têm lista: têm uma **consequência** e um **motivo a escrever**.

Três regras saíram daí, e as três valem para qualquer superfície da casa:

1. **A consequência ocupa o lugar da lista.** A frase que explica o que vai
   acontecer costuma estar escrita — e escondida no `title` do botão, um balão
   que **nenhum tablet mostra**. Ela é o corpo do ato, não uma dica.

2. **O pé grudado só existe quando algo rola por trás dele.** Com lista, o
   botão de confirmar precisa ficar preso embaixo para não cair abaixo da
   dobra. Sem lista, o pé preso deixa a superfície com um buraco no meio — e
   buraco lê como *lista que não carregou*, não como pausa. Sem nada rolando,
   os blocos descem do topo numa coluna só: pergunta, consequência, resposta.

3. **O tom passa a ser o do ATO, não o do estado do objeto.** Nos atos que
   escolhem, a cor responde "em que pé isto está?". Com o dedo sobre um botão
   que tira o pedido da fila, a pergunta que importa é outra — *o que você está
   prestes a fazer* —, e é ela que a superfície inteira deve vestir.

4. **E nem todo ato que cobra é vermelho.** Separe o que **destrói** do que é
   **exceção autorizada**:

   | | o que acontece | tom |
   | --- | --- | --- |
   | **destrói** | o objeto sai, o cliente não recebe, o dinheiro pode ter que voltar — não há desfazer | `--ros-danger` |
   | **exceção** | o objeto **continua**; o que muda é que ele passou sem uma verificação, e o nome de quem autorizou fica no registro | `--ros-warning` |

   Em Entregas: *desistir* destrói, *liberar sem código* é exceção. Pintar os
   dois de vermelho ensina o operador que as duas decisões pesam igual — e um
   vermelho que aparece sempre deixa de querer dizer "isto não tem volta".
   Guardado para o caso em que não tem, ele volta a dizer.

   O botão de confirmar lê `var(--rd-tone)`, **nunca uma cor cravada no nome da
   classe**: com `.btn-danger` no markup, separar os dois atos exigiria uma
   segunda classe, e as duas divergiriam na primeira troca de tema. Medido nos
   dois temas — aviso 6,99/7,44 (destrói) e 7,01/7,08 (exceção); botão
   5,84/6,54 e 5,27/8,67.

   E o tom tem que ser **o mesmo nos dois lugares**: o botão do cartão que abre
   o palco e o palco em si. Liberar não pode ser vermelho em um e âmbar no
   outro.

E o campo do motivo é **o mesmo** em todos eles. Pedir a mesma coisa de três
maneiras obriga o operador a aprender as três.

---

## 10. Roteiro para uma tela nova

1. **Nomeie o objeto.** O que o operador toca? Ele é o tíquete e o recibo.
2. **Um número âncora**, se a tela tem um. Display grande, mono, rolando.
3. **Escolha os estados** e escreva os três números de cada um — medindo.
4. **Hierarquia:** um título em display, todo o resto um degrau abaixo.
5. **Os fatos** numa linha de pontos médios, cada um existindo só quando
   existe.
6. **Uma barra** só se houver fração real — e só nos estados em que a régua
   dela é verdade.
7. **Agrupe com fio grudado**, e decida se o número daquele fio é verdade.
8. **Ligue o movimento:** origem no objeto que abre, `ros-cascade` na lista,
   brasa nos alvos, e a guarda de `prefers-reduced-motion` no fim da folha.
9. **Separe os atos que escolhem dos que cobram** (seção 9b): os primeiros
   mostram lista e prendem o pé; os segundos mostram a consequência, fluem do
   topo e vestem o tom do ato.
10. **Escreva o contrato** do que você decidiu. Nesta casa, a decisão que não
    vira contrato volta atrás sozinha em três meses.

---

## Onde isto já foi aplicado

| tela | objeto | observação |
| --- | --- | --- |
| **Conta** | tíquete → recibo | a referência |
| **Entregas** (doca) | cartão da fila → **recibo do pedido** no palco | 20/09/2026. Escala do título reduzida (348px de doca); a barra virou a espera contra o limite de alerta; o fio da faixa ganhou contagem porque ali o conjunto é a equipe inteira |
| **Entregas** (atos que cobram) | palco de desistir / liberar sem código | 20–21/09/2026. Sem lista: a consequência no lugar dela, o pé solto, e o palco inteiro no tom do ato — vermelho para desistir (destrói), âmbar para liberar (exceção). A seção 9b nasceu aqui |
| **Entregas** (garagem) | linha de entregador | a lista de comparação que deu origem à seção 3b; régua de 56px, anel na cor da pessoa no mapa, carga em traços |

## Contratos que guardam estas regras

| regra | contrato |
| --- | --- |
| um anel de foco, e o par cruzado | `o-foco-e-um-anel-so.contract.test.mjs` |
| brasa: handler ⇄ regra | `entregas-nao-falham-em-silencio.contract.test.mjs` |
| piso de 2.75rem vence o que vem depois | `entregas-nao-falham-em-silencio.contract.test.mjs` |
| a foto não apaga a pessoa | `a-foto-nao-apaga-a-pessoa.contract.test.mjs` |
| a língua da Conta em Entregas | `a-doca-troca-de-apresentacao.contract.test.mjs` |
| a gramática do movimento | `motion-language-contract.test.mjs` |
