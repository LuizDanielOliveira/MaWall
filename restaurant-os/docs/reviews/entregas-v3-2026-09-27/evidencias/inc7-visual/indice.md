# Incremento 7 — refinamento visual e de acessibilidade: capturas antes e depois

Todas as capturas vêm de um Chromium headless real (Chrome/141.0.7390.37), com o
build de produção e dublês sintéticos, sem dados de clientes. Cada pasta tem o
próprio `indice.md`, com o ambiente e os fatos medidos na página. Este arquivo
junta os pares antes/depois e diz o que cada imagem mostra.

- **Antes**: as fontes de `172dd0d8`, a base, sobre a árvore do incremento 7.
  O script de captura é o do incremento 7, então as medidas são as mesmas do
  depois. A exceção são as imagens 14 a 17 da Central, capturadas com o build
  e o script da base.
- **Depois**: as fontes do `8257ab60`, com o build do menu e o do web
  refeitos antes das capturas. A imagem 70 da Central é do build com a
  reavaliação da trava na navegação (`33a10795`). Nas outras cenas da
  Central, esse commit não muda nada visível.
- Comandos: `node scripts/capture-delivery-evidence.mjs --only=… --out=…` e
  `node scripts/capture-courier-portal.mjs --only=… --widths=320,360,390
  --themes=light,dark [--text=1.3 | --forced-colors] --out=…`, com
  `CHROME_BIN=/opt/pw-browsers/chromium-1194/chrome-linux/chrome`.

| Pasta | O quê | Imagens |
| --- | --- | --- |
| [`central-antes/`](central-antes/indice.md) | Central: notebook, tablet, zoom de 200%, celular em pé, Pedidos com zoom, celular deitado | 6 |
| [`central-depois/`](central-depois/indice.md) | as mesmas, mais o zoom de 200% com a folha aberta, Na rua, inspetor, tema escuro, janela de 1280, celular deitado estreito e a navegação da Central para Pedidos | 13 |
| [`portal-antes/`](portal-antes/indice.md), [`portal-depois/`](portal-depois/indice.md) | portal em 320, 360 e 390, claro e escuro: primeira dobra, na porta, textos longos, endereço corrigido, concluir A com movimento | 30 + 30 |
| [`portal-antes-texto130/`](portal-antes-texto130/indice.md), [`portal-depois-texto130/`](portal-depois-texto130/indice.md) | texto do sistema a 130% (raiz de 16 para 21 px), 320, claro e escuro | 4 + 4 |
| [`portal-antes-alto-contraste/`](portal-antes-alto-contraste/indice.md), [`portal-depois-alto-contraste/`](portal-depois-alto-contraste/indice.md) | `forced-colors: active`, 390, claro e escuro | 4 + 4 |

## Central de Entregas (V3-UX10, V2-U17, V2-F02)

| Cena | Antes | Depois | Leitura |
| --- | --- | --- | --- |
| 1440×900 com zoom de 200% (720×450) | [16](central-antes/16-zoom-200.jpg): o aviso global de largura mínima (768). O título sobe por cima da marca, e "Largura atual 720px" cai sobre o último cartão | [16](central-depois/16-zoom-200.jpg): a Central abre. A folha fechada (144 px) mostra o título, "Entregues 37" e as três etapas contadas. O launcher da Sinapse fica no canto guardado para ele | Sem bloqueio global. O piso de 600 px vale só para a seção `delivery`. |
| Folha aberta a 720×450 | — (bloqueada) | [62](central-depois/62-zoom-200-folha-aberta.jpg): a folha ocupa a página (302 px), com a fila rolável de 192 px, o dinheiro, a ordem e a Sinapse. O launcher e o zoom do mapa saem enquanto ela está aberta | 0 controles textuais encobertos, 0 px de rolagem horizontal. |
| Na rua, inspetor e tema escuro a 720×450 | — | [63](central-depois/63-zoom-200-na-rua.jpg), [64](central-depois/64-zoom-200-inspetor.jpg), [65](central-depois/65-zoom-200-escuro.jpg) | O cartão da corrida com a linha das paradas, o inspetor com o fechar à vista e o tema escuro com o mesmo contraste. 0 encobertos. |
| 1280×800 com zoom de 200% (640×400) | — | [66](central-depois/66-zoom-200-1280.jpg): a folha aberta (252 px). O título, as etapas, o dinheiro e a ordem cabem, e a fila começa no pé da folha | A fila está a uma rolagem da folha. É a janela mais estreita que o piso cobre. |
| Pedidos com zoom de 200% | [67](central-antes/67-zoom-200-pedidos.jpg): a marca e o título sobrepostos (medido), e 29 px de rolagem horizontal | [67](central-depois/67-zoom-200-pedidos.jpg): o aviso continua (Pedidos exige 768), sem sobreposição e sem rolagem horizontal | **As outras rotas não pioraram.** Continuam no aviso, que agora fica legível. |
| Da Central para Pedidos pela barra de baixo, com zoom de 200% | — (a Central não abria) | [70](central-depois/70-zoom-200-navegar-pedidos.jpg): o aviso de Pedidos, sem sobreposição e sem nada encoberto | **Achado das capturas, já consertado.** Com o piso de 600 px, o toque em "Pedidos" trocava de seção por `pushState`, sem passar pela trava. Pedidos abria a 720 px, com 3 controles encobertos pela barra de baixo e pelo launcher. A captura vermelha está em `scratchpad/inc7-ux/red-nav/`. Agora o painel avisa a troca de seção, e a trava é reavaliada. |
| Celular deitado 844×390 | [68](central-antes/68-celular-deitado.jpg): a fila da doca lateral com **16 px**, e o botão "Menu da conta" encoberto pelos links do rail | [68](central-depois/68-celular-deitado.jpg): a fila com 192 px, a Sinapse e o primeiro cartão à vista, e o avatar livre | A doca lateral baixa guarda 12rem para a fila, e o grupo do rail rola dentro da própria faixa. |
| Celular deitado estreito 740×360 | aviso (abaixo de 768; não capturado) | [69](central-depois/69-celular-deitado-estreito.jpg): a folha aberta ocupa a página (212 px) | Efeito do piso de 600 px: esse aparelho passa a abrir a Central. A fila fica a uma rolagem da folha, e nada fica encoberto. |
| Notebook 1366, tablet 820, celular em pé | [14](central-antes/14-notebook-1366.jpg), [15](central-antes/15-tablet-820.jpg), [17](central-antes/17-celular-390.jpg) | [14](central-depois/14-notebook-1366.jpg), [15](central-depois/15-tablet-820.jpg), [17](central-depois/17-celular-390.jpg) | Iguais. O celular em pé continua no aviso, e o depois mede 0 sobreposições. |

## Portal do entregador

### Primeira dobra (V3-UX01) e textos longos (V3-UX02)

Cada célula dá o pé de cada elemento, em px, a partir do topo do documento.
A janela é a altura do viewport (800 em 360×800). A "ação" é o "Cheguei" na
parada a caminho, e o "Concluir" na parada em que ele já chegou.

| Cena (360×800) | Antes: endereço / navegar / ação / Concluir | Depois | Imagens |
| --- | --- | --- | --- |
| Parada a caminho | 547 / 636 / **890** / **958** | 440 / 529 / **718** / **786** | [antes](portal-antes/03-primeira-dobra-v3-claro-360.jpg), [depois](portal-depois/03-primeira-dobra-v3-claro-360.jpg) |
| Na porta, depois do "Cheguei" | 547 / 636 / **952** (Concluir) | 440 / 529 / **780** | [antes](portal-antes/09-na-porta-v3-claro-360.jpg), [depois](portal-depois/09-na-porta-v3-claro-360.jpg) |
| Endereço corrigido pela loja | 547 / 715 / 969 / 1037 | 440 / 563 / **752** / 820 | [antes](portal-antes/21-endereco-corrigido-claro-360.jpg), [depois](portal-depois/21-endereco-corrigido-claro-360.jpg) |
| B depois de concluir A | 543 / 632 / 875 | 513 / 602 / **780** | [antes](portal-antes/27-concluir-a-com-movimento-claro-360.jpg), [depois](portal-depois/27-concluir-a-com-movimento-claro-360.jpg) |
| Textos longos | 618 / 707 / 1116 / 1184 | 553 / 642 / 986 / 1054 | [antes](portal-antes/15-textos-longos-claro-360.jpg), [depois](portal-depois/15-textos-longos-claro-360.jpg) |

- **O que a imagem de antes mostra:**
  - "Tive um problema na corrida" fica entre o progresso e a parada da vez;
  - o nome do cliente (23 px, display) é maior que o endereço (18 px);
  - "Itens para conferir" vem antes do pagamento e da ação, e o "Cheguei"
    fica fora da dobra.
- **O que a de depois mostra:**
  - o endereço manda (18 px, display, 700), e o nome desce a texto de apoio
    (15 px);
  - a ordem é navegação → pagamento → ação → itens → "Ao chegar" → viagem;
  - o problema da corrida desce para depois das paradas;
  - "Cheguei" e "Concluir" cabem na primeira dobra de 360×800 e de 390×844
    (719 e 787).
- **Endereço corrigido (V3-INC02):**
  - antes, a ocorrência resolvida aparecia como a caixa de um problema
    ("Endereço errado · Endereço corrigido pela loja");
  - depois, aparece como o selo de sucesso "✓ Endereço corrigido pela loja",
    junto do endereço novo, uma vez só.
- **Textos longos:**
  - nome de dois andares, endereço de cinco linhas e bairro longo aparecem
    inteiros em 320, 360 e 390;
  - 0 textos cortados, fonte mínima de 14 px, 0 px de rolagem horizontal, nos
    dois temas.
- **Em 320×640**, o endereço (439) e a navegação (533) cabem, e o "Cheguei"
  (731) fica a uma rolagem. Antes ficava a 903. A exigência da primeira dobra
  é em 360×800. Em 320, a exigência é operar sem corte, e as imagens 01, 02,
  07, 08, 13, 14, 19, 20, 25 e 26 mostram isso.

### Anúncio e relógio (V3-UX07, V2-U14) e movimento (V3-UX05)

- **Regiões vivas, pela árvore de acessibilidade do Chromium**
  (`Accessibility.getFullAXTree`, lida pelo script de captura em cada imagem
  de `portal-antes/` e `portal-depois/`):
  - **antes**, 3 raízes, e 4 com o aviso de desfecho:
    - `paragraph/polite`, o "Atualizado agora" da conexão;
    - `status/polite`, o anunciador;
    - `generic/polite`, a lista inteira das paradas;
    - no desfecho, mais um `status/polite`, a faixa do aviso com a mesma
      frase do anunciador;
  - **depois**, 1 raiz em todas as 30 imagens: `status/polite`, o
    anunciador;
  - controles sem nome: 0, antes e depois.
- **Ordem de leitura da parada da vez, na mesma árvore:**
  - **antes:** cabeçalho → nome → endereço → navegar → ligar/copiar →
    "Itens para conferir" → pagamento → ação;
  - **depois:** cabeçalho → nome → endereço → ("Endereço corrigido pela loja")
    → navegar → ligar/copiar → pagamento → "Cheguei"/"Concluir entrega" →
    itens;
  - o leitor de tela chega à ação antes da lista de itens, na mesma ordem da
    tela.
- **Pelo DOM**, as regiões vivas eram 3 (4) antes e são 2 depois. A segunda
  é a faixa de conexão, que durante o polling fica com `aria-live="off"` e
  por isso não é raiz na árvore. A lista das paradas saiu de dentro da região
  viva.
- **"Concluir A com movimento ligado"** ([antes](portal-antes/27-concluir-a-com-movimento-claro-360.jpg),
  [depois](portal-depois/27-concluir-a-com-movimento-claro-360.jpg)):
  - o anunciador diz "Entrega #D-1042 relatada. Próxima: #D-1045 · Pinheiros"
    nos dois;
  - depois, a faixa do topo com o mesmo texto não é mais região viva, e a
    frase é dita uma vez só;
  - B já é a parada da vez, com o foco nela e o "Cheguei" habilitado.
- **A imagem não prova tempo.** O que prova que a ênfase (180 ms, só cor e
  sombra, só com movimento ligado) não segura o toque nem o relógio são os
  testes de `refinamento.test.ts`.

### Texto a 130% (V3-UX09)

[antes](portal-antes-texto130/01-primeira-dobra-v3-claro-320-texto130.jpg) /
[depois](portal-depois-texto130/01-primeira-dobra-v3-claro-320-texto130.jpg), em 320:

| | Antes | Depois |
| --- | --- | --- |
| Nome | 28,9 px | 19,7 px |
| Endereço | 23,6 px | 23,6 px |
| Pé do endereço | 868 px | 668 px |
| Pé do "Cheguei" | 1.382 px | 1.079 px |

- A fonte mínima é de 18,4 px nos dois, com 0 textos cortados e 0 px de
  rolagem horizontal.
- O estado da corrida quebra em duas linhas dentro da pílula, e o texto fica
  inteiro.
- Os textos longos a 130% ([antes](portal-antes-texto130/03-textos-longos-claro-320-texto130.jpg),
  [depois](portal-depois-texto130/03-textos-longos-claro-320-texto130.jpg))
  também saem inteiros.

### Alto contraste do sistema (V3-UX09)

| Imagem | Antes | Depois |
| --- | --- | --- |
| [Agora](portal-antes-alto-contraste/03-primeira-dobra-v3-claro-390-alto-contraste.jpg) → [depois](portal-depois-alto-contraste/03-primeira-dobra-v3-claro-390-alto-contraste.jpg) | a aba "Agora" igual às vizinhas; os 3 cartões sem borda; a barra de progresso some | a aba atual com contorno de 3 px (`Highlight`), cartões com borda (`CanvasText`), a borda de estado e o progresso pintados |
| [Hoje](portal-antes-alto-contraste/01-hoje-ganhos-claro-390-alto-contraste.jpg) → [depois](portal-depois-alto-contraste/01-hoje-ganhos-claro-390-alto-contraste.jpg) | "Hoje" (aba) e "Hoje" (período) iguais aos vizinhos; 2 cartões sem borda | a escolha feita contornada nos dois; 0 cartões sem borda |

Medido na página: "escolhas iguais ao vizinho" caiu de 2 e 1 para 0, e
"cartões sem borda" de 2 e 3 para 0. As imagens do tema escuro (02 e 04)
mostram o mesmo.

## O que as imagens acharam durante o trabalho, e já foi consertado

- **Central:**
  - no zoom de 200%, a folha fechada escondia "Entregues" e as etapas;
  - o launcher da Sinapse caía sobre o canto da folha;
  - a folha aberta, com 74% da página, deixava a fila com 16 px;
  - o zoom do mapa ficava debaixo da folha aberta e continuava no Tab;
  - na janela baixa, os links do rail cobriam o avatar da conta;
  - o aviso de largura mínima tinha sobreposição e rolagem horizontal;
  - com o piso novo, a barra de baixo da Central levava a Pedidos sem passar
    pela trava (imagem 70).
- **Portal:**
  - o relato da corrida ficava no topo, e os itens antes da ação;
  - o nome era maior que o endereço, e o resumo da rota era alto demais;
  - no alto contraste, a escolha feita e os cartões não se distinguiam;
  - a correção do endereço aparecia como um problema aberto.

## O que as imagens não provam

- Leitor de tela real (TalkBack/VoiceOver) e aparelho físico: bloqueados neste
  ambiente.
  - O que é dito, e quantas vezes, foi provado em jsdom, observando as
    mutações das regiões vivas (`refinamento.test.ts`,
    `delivery-run-dock.behavior.test.mjs`).
  - A estrutura foi provada pela árvore de acessibilidade do Chromium nas
    capturas do portal: as raízes vivas, os nomes e a ordem de leitura.
  - Não estão provados a fala efetiva, a entonação e a fila de anúncios de
    um leitor real.
- Mapbox e tiles: o mapa roda em Leaflet sem rede, com o fundo vazio.
- Tempo real de animação: as capturas usam movimento reduzido, exceto o caso
  "concluir A com movimento".
