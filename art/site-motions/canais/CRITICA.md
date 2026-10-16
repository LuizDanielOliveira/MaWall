# Crítica independente — "Todos os canais, um padrão" (#canais)

16/10/2026. Crítico de fora: não fiz o filme e não alterei nenhum arquivo dele. A régua é o filme do login
aprovado pelo dono e o padrão de estúdio (Mioe, Buck, Oddfellows).

Material visto: `BRIEF.md`, `00-secoes.md`, `login-motion-flat/01-estilo.md`, `01-storyboard.md`,
`NOTAS.md`, `film.js`, `art/cenas.mjs`, `art/comanda.mjs` e `art/fichas.mjs`. Também olhei a `render/folha.png`,
os compostos de `render/secao/` (q0 e q394, nos 5 tamanhos), o still 2x do pôster e quadros extraídos do
`render/preview.mp4`: 1 a cada 10 quadros no filme inteiro; 1 a cada 2 em q64–130, a primeira chegada ao
KDS; a marca em tamanho real nas traduções q62–86 e q306–330; o clímax q376–432 a cada 8; delivery e
telefone em q222–288 a cada 6. Para comparar: `login-motion-flat/review/keyframes.png` e
`sinapse/render/folha.png`.

---

## Nota: **6,0 / 10**

## Veredito: **NÃO mostrar ao dono ainda.**

É um filme competente e tecnicamente limpo: o contrato do ao vivo passa e o custo fica abaixo do login. Mas
ele **não encanta**. Mostrar agora seria pedir aprovação de um diagrama animado, e o dono aprovou um
filme. As 6 correções essenciais abaixo põem o filme no nível do login sem mudar a ideia, que é boa.

---

## O que já funciona (e tem de ficar)

- **A leitura parada é forte.** À esquerda ficam 4 cenas coloridas e 4 fichas de forma e cor diferentes; à
  direita, 4 comandas brancas idênticas numa tela escura. Mesmo sem movimento, o quadro diz "muitos formatos
  entram e sai um padrão". É o melhor ativo do filme.
- **Os rastros coloridos:** 4 cores entram no funil e só terracota sai da marca. É a melhor ideia de
  movimento do filme e a que mais diz "traduz".
- **O chip da origem dentro da comanda** cumpre o "com origem" do texto da seção sem uma palavra.
- **A cena do Salão** é a mais bem resolvida: garçom só com a maquininha (regra do dono), cliente que pede e
  luminária.
- Laço, emenda, zonas calmas e nada de texto legível: tudo certo.

---

## Julgamento pelos 7 critérios

### 1. A mensagem se entende sozinha em 16 s? A tradução é memorável?

**Metade.** "Muitos → um padrão" se entende pela **comparação estática** entre a esquerda e a direita. A
**tradução como ato** passa despercebida, por três razões medidas:

- **É pequena.** O cartão nasce com 30 × 38 (`TOKEN`, `fichas.mjs`) dentro do ponto da marca, que tem
  r 27,5. Na tela isso dá ~26 × 33 px CSS no desktop e **~10 × 12 px no celular**.
- **É rápida e amorfa.** Dura 12 quadros (`MORPH = 12`, 0,4 s) e é feita por interpolação polar: os quadros
  do meio são uma bolha. Em q72 é uma "pílula rosa"; em q316, um octógono serrilhado. Não é uma
  transformação desenhada; é um *tween* de contorno.
- **Concorre com o momento mais agitado do KDS** (critério 5). Na hora exata em que a ficha vira cartão, o
  olho é puxado para a direita: o cozinheiro ergue o braço, o selo aparece, o sino toca e a comanda sobe.

Compare com a Sinapse: lá a marca **abre num cartão grande** no centro e a transformação é o acontecimento
do filme. Aqui a transformação é o detalhe.

Há também um problema de leitura: a diferença entre os canais é só **forma geométrica + cor**. O espectador
lê "ícone do canal", não "formato diferente". Um pedido do telefone, do app e da loja não é um círculo, um
hexágono e um quadrado: é um bilhete rabiscado, uma notificação e um carrinho.

### 2. Encanto e abertura

**É o maior déficit em relação ao login.** O login encanta porque a marca **gera o sistema**: os cantos
viram janelas, que abrem pela dobradiça. Aqui o cacho já começa montado, e os primeiros 1,1 s são o pôster
parado mais o garçom erguendo a maquininha uns 16 px (a batida mais fraca do filme vem logo depois do
pôster). A autocrítica do `NOTAS.md` admite isso, mas o motivo dado não se sustenta: "o pôster precisa
explicar sozinho" **não obriga q0 a ser o quadro montado**. O próprio login resolveu isso: o modo leve usa
um pôster alternativo do clímax (q380), por decisão de 09/10 em `01-estilo.md` §3.10. Ver a correção E3.

### 3. Composição e escala no 16:9 da seção

- **Forma de haltere.** São dois blocos pesados (a coluna de canais e o KDS com a cozinha), com a marca
  flutuando entre eles. Lê como **fluxograma**, não como o *cacho* em mosaico do login, em que as janelas
  dividem bordas em volta do centro.
- **Buraco morto embaixo da marca.** Na faixa sempre visível, x ≈ 460–948 por y ≈ 520–734 (~490 × 210 px do
  master), só existe a barrinha 96 × 22. Em cima da marca há outro vazio, menor, que só tem o pino mostarda.
- **Coluna esquerda estreita.** São 264 px de largura por 624 de altura, e as 4 janelas dividem essa altura
  (120–192 px cada). No desktop a escala é 0,87, então as cenas saem até maiores que as do login na tela. O
  problema não é o tamanho absoluto: é que as cenas estão **espremidas na horizontal** e as pessoas foram
  cortadas para caber (critério 4).
- **A cozinha tem parede vazia.** Numa janela de 300 × 216, o cozinheiro fica no terço direito; a metade
  esquerda tem só a luminária e dois pratos; a frente do passe (pedra) ocupa **um terço da janela** com duas
  linhas fracas. O sino ocupa uma janela inteira de 144 × 120 sozinho e não tem ligação física com o
  cozinheiro.
- **Legibilidade.** No desktop, fichas e comandas leem bem. No celular (0,324) a comanda vira textura, o que
  é aceitável porque lê a repetição. Mas os chips das comandas e a tradução **somem**.

### 4. Acabamento dos bonequinhos e das cenas

- **Delivery:** a atendente de boné aparece só com cabeça e ombros acima do balcão (H 22, base 226, corte
  em y 116). Lê como criança ou alguém agachado, menor que o próprio aparelho. O gesto de "aceitar" é um
  tubo reto do ombro até a tela, com ~3 cabeças de comprimento.
- **Telefone:** a atendente está deitada sobre o balcão, com o braço esticado até o bloco, e fica **parada
  no trecho inteiro** (q222–288): só a caneta treme e o microfone acende. O telefone de mesa toca, mas ela
  já usa fone de cabeça e não reage. É redundante e sem atuação.
- **Maquininha:** tem 2,1 cabeças de altura (1,38H × 2,1H); uma Smart real tem ~0,7 cabeça. Lê como um
  eletrodoméstico.
- **Cozinheiro:** o gesto se resume a um braço-palito que sobe. O "pronto" (braço numa janela, sino em
  outra) não tem causa e efeito.
- **Faixa de chão:** Site e KDS não têm (`01-estilo.md` §1.2), o que destoa das outras janelas.

O garçom do login tem peso, bandeja e gesto; aqui só o Salão chega perto disso.

### 5. Ritmo

- **O pico das chegadas é frenético.** Pelos `kdsCues`, entre t+2 e t+30 (0,93 s) acontecem **8 coisas**:
  o braço do cozinheiro (t+2), o selo pronto (t+4), a comanda pronta subindo (t+8–20), o sino (t+8–22), as
  3 comandas andando (t+14–30), o cartão saindo da marca (t+12–30), o rastro e, na marca, mordida,
  varredura e pulsação do ponto. Isso fere a regra "uma ação principal por vez" e enterra a tradução.
- **A causalidade está invertida.** O KDS reage **antes** de o cartão chegar: a comanda velha fica pronta
  porque um pedido novo está a caminho.
- **Repetição monótona.** São 4 batidas quase idênticas (energia 31,0 / 38,6 / 34,4 / 39,4), separadas por
  vales de 5–14. Não há "primeira vez devagar, depois reconhecida e rápida".
- **O clímax é mais fraco que as batidas** (energia 13,6–14,4). A faixa mostarda desce campo por campo em
  56 quadros, num tom pálido (`DESTAQUE` = 45 % de mostarda). Lê como uma "varredura", não como "um só
  padrão!". A respiração da marca (4 px, escala 1,05) não se vê.
- **Pausas mortas:** q131–136 e q350–358 são curtas e não incomodam. Incomodam a abertura (q0–32) e o
  fim (q450–479, 1 s parado mais 0,5 s de pôster), porque juntas dão ~1,5 s quase sem nada.

### 6. Fidelidade à gramática visual

**Boa no geral:** paleta sem azul, traço carvão, janelas retas, pessoas sem rosto, nada de texto, ficha
com miolo branco (eco do login) e cantos da marca a 1 / 0,72. Os desvios são estes:

- **Fios com cantos arredondados** (r 12, em `ROTA`/`FIOS`). A gramática pede quebra ortogonal em 90° com
  **nó creme na junção** (§1.7). O arredondado dá cara de fio de Figma/Miro.
- **A tradução é uma bolha.** A referência transforma por dobradiça, por rima de silhueta ou por limpeza
  dentro da silhueta (§2.4, itens 1 e 4), nunca por *morph* livre de contorno.
- **Falta o colchete terracota (canto-memória)**, que no login amarra "a marca virou estas janelas".
- **A cozinha e o sino estão em janelas separadas** sem lógica de cena: o ladrilho do sino é ícone solto.

### 7. Lógica de restaurante

- **Errado:** "chega pedido novo → o mais antigo fica pronto". Quem é do ramo vê na hora que é truque de
  esteira.
- **Arriscado:** a ficha do telefone **espera na junção** com o fio aceso atrás (`espera: [288, 296]`). O
  que se lê é "a MaWall faz o pedido esperar", ou seja, gargalo. É a mensagem oposta à do produto.
- **Discutível:** no delivery, a atendente "aceita" num **aparelho separado do app**, e esse tablet é
  justamente o que a integração aposenta. Também falta a "porta" do delivery: a sacola já está no balcão
  antes de o pedido existir.
- **Convenção de KDS:** nos KDS do mercado, o mais antigo fica à esquerda e o novo entra no fim (à
  direita). Aqui é espelhado, porque o nó fica à esquerda. É menor, mas quem usa KDS estranha.
- **Os canais e o texto da seção não batem.** O site lista Salão · Balcão / Site próprio / iFood ·
  Delivery, e o parágrafo diz "caixa". O filme mostra "Telefone" como canal próprio, com um telefone de mesa
  que lê como datado em 2026, num mercado que pede pelo WhatsApp.
- **Certo:** o sino do passe, o garçom com a maquininha e os 5 campos da comanda (origem, cliente, itens,
  pagamento, prazo) iguais ao texto.

---

## Correções priorizadas

### ESSENCIAIS (sem elas não vai ao dono)

**E1. Separar as batidas: a tradução tem de acontecer SOZINHA, e a causalidade tem de ir no sentido
certo.**
- *Onde:* `film.js`: `kdsCues` (l. 136–144), `comandaEstado` (l. 261–284), `janela.cozinha` (`bate`,
  l. 665) e `janela.sino` (`a = p.chega + 8`, l. 672).
- *Como:*
  - Tirar o "pronto" do relógio da chegada e pô-lo **antes**, durante a viagem da ficha no funil. Criar
    `libera` por pedido (ex.: `p.parte − 4`): selo em L, comanda pronta sobe em L+4…L+18, as 3 andam em
    L+12…L+34 (22 q, hoje são 16).
  - A vaga 1 fica **vazia e tracejada** enquanto a ficha viaja e é traduzida. A vaga esperando é a
    antecipação que falta.
  - O cartão chega numa vaga livre: entra, fica vivo e esfria.
  - Durante a tradução, o KDS fica **parado**.
  - Um gesto só para o pronto: o cozinheiro bate no sino. Ver E5.
- *Meta medível:* rodar `review/energy.mjs` e ver o pico de cada chegada cair de 31–39 para ≤ 22, com duas
  batidas legíveis por pedido (libera e recebe) no lugar de uma confusa.

**E2. Uma tradução grande, desenhada e que acelera.**
- *Onde:* `film.js`: `MORPH` (l. 135), `fichaEstado` (l. 365–382), `pontoLayer` (l. 518), `cantoLayer` e
  `mordida` (l. 482–495), `varreduraLayer` (l. 505). `fichas.mjs`: `morphSvg` (l. 137) e `TOKEN` (l. 32).
- *Como:*
  1. **Duração por pedido:** 24 / 16 / 12 / 10 q. O espectador aprende na primeira e reconhece nas outras.
  2. **A marca vira prensa.**
     - Na chegada, o ponto abre num **palco branco** de r ≈ 46 dentro do anel.
     - Os 4 cantos **fecham 18–20 px**, hoje são 7 (curva `sair` para fechar, `entrar` para soltar).
     - A varredura do anel corre primeiro **na cor do canal** (lendo) e depois em terracota (escrevendo).
       Assim, "4 cores entram, 1 sai" acontece dentro da marca.
  3. **Trocar a bolha polar por vocabulário da referência.**
     - A ficha **achata** (escala Y → 0,15 em 40 % do tempo).
     - Dessa linha o cartão **abre pela dobradiça** (§2.4.1).
     - O chip cai no cabeçalho e as duas barras se desenham.
  4. **Cartão maior:** nasce com ~1,5× (45 × 57) e encolhe até 30 × 38 na viagem ao KDS (o `s` da fase
     `cartao`).
- *Desejável, se houver fôlego:* as fichas viram **mini-documentos de formatos diferentes**: bilhete
  rabiscado (telefone), notificação larga com faixa mostarda (delivery), carrinho com miniaturas (site),
  tíquete da maquininha (salão). Cada um teria campos em ordem própria, e na prensa as barras **voariam
  para as mesmas linhas** do cartão-padrão. Essa é a "tradução" literal, e seria o momento memorável do
  filme.

**E3. Devolver a montagem (o "uau").**
- *Onde:* `film.js`: `POSTER` (l. 44), `T.poster` e `T.still` (l. 147–155), `PEDIDOS`. `01-storyboard.md`:
  Q01–Q02 e Q12–Q13. Na ferramenta, o pôster vetorial sai de `POSTER`.
- *Como:*
  - Fazer como o login: **q0 = a marca, a constelação e as 4 fichas** (ou só a marca).
  - Em q14–90 as janelas abrem **a partir das frestas da marca**: os canais pela fresta esquerda, em
    cascata de cima para baixo; KDS e cozinha pela direita. Usar a dobradiça do motor (`windowSvg` e
    `entrar`, como no `film.js` do login).
  - As 4 comandas **caem** na tela em cascata.
  - No fim, a desmontagem inversa em ~1,2 s.
  - O **pôster parado (modo leve, movimento reduzido) passa a ser o clímax (q≈394)**, como o pôster
    alternativo do login.
  - A montagem se paga com a aceleração de E2 e com E4.
- *Plano B, se o dono quiser q0 montado:* uma batida "a marca liga a rede" em q14–40. Os cantos se
  afastam, um pulso terracota corre **da marca para fora** pelo funil até cada nó, cada janela acende a
  moldura quando o pulso chega e a ficha dá o "pop". É menos encantador, mas é melhor que nada.

**E4. Acabar com a fila na junção (a mensagem de gargalo).**
- *Onde:* `film.js`: `PEDIDOS.balcao.espera` (l. 133), `distancia` (l. 323–334) e `PASSA_JUNCAO`.
  `01-storyboard.md`: Q08–Q09.
- *Como:*
  - Remover `espera`.
  - Delivery e telefone chegam com 8–10 q de diferença e a marca **morde duas vezes seguidas** (prensa
    dupla curta).
  - Os dois cartões viajam ao KDS em fila indiana e entram nas 2 vagas que E1 deixou livres.
  - "Ao mesmo tempo" passa a significar "a MaWall dá conta dos dois", não "um espera o outro".

**E5. Refazer os bustos e a cozinha no nível do garçom do login.**
- *Onde:* `art/cenas.mjs`.
- *Como:*
  - **Delivery (l. 231–290):**
    - Subir a atendente: base 226 → ~206, H 22 → 25, para o balcão cortar na cintura e não no peito.
    - Aparelho menor e mais à direita (50 × 82 → ~40 × 66), para o braço **dobrar** no cotovelo
      (`dobra`) e o gesto não virar um tubo reto.
  - **Telefone (l. 302–351):**
    - Pôr a atendente ereta e trazer o bloco para perto (nx 98 → ~78), com o braço em dois segmentos.
    - Escolher **um** ícone de telefone. O melhor é o fone de mão preso no ombro enquanto ela anota, o
      gesto universal de "anotando pedido".
    - Dar a ela um gesto real: atende quando toca, depois escreve.
  - **Maquininha (l. 51–56):** 1,38H × 2,1H → ~1,0H × 1,5H.
  - **Cozinha (l. 394–426):**
    - Trazer o cozinheiro para o centro do passe (x 214 → ~150).
    - **Pôr o sino em cima do passe, na frente dele**, e fazê-lo bater com a mão: um gesto, causa e efeito.
    - Subir o passe (`piso` 136 → ~150) para cortar a faixa pedra morta.
    - Ocupar a parede da esquerda com prateleira de panelas ou um segundo cozinheiro na chapa. Ver D1.
  - Conferir no still 2x e nos quadros de ação: nenhum braço com mais de 3,2 cabeças (`FIGURE`) e
    nenhuma pessoa menor que o objeto que segura.

**E6. Um clímax que seja o pico, não uma varredura.**
- *Onde:* `film.js`: `climaLinha` (l. 286–289), `regua` (l. 292–297), `comandaLayer`, `cantoLayer`,
  `anelLayer`, `pontoLayer`. `comanda.mjs`: `DESTAQUE` (l. 30).
- *Como:*
  - **Uma** passada forte de ~24 q no lugar de 5 linhas em 56 q, com destaque de 45 % → 75 % de mostarda.
  - O trilho mostarda **acende de uma vez**, ligando as 4 comandas na mesma altura.
  - As 4 comandas **sobem 6 px juntas** (`entrar`) e descem: o "padrão" é o movimento sincronizado.
  - Ao mesmo tempo, **cada chip de comanda pisca junto com a ficha da mesma cor no nó da esquerda**:
    "a origem foi preservada".
  - A respiração da marca sobe para 10 px e escala 1,08, ou sai.
- *Meta medível:* a energia do clímax ≥ a maior batida de chegada depois de E1.

### DESEJÁVEIS (sobem a nota de 8 para 9)

**D1. Fechar o buraco embaixo da marca e transformar o haltere em cacho.** Criar `janela.chapa` em
x ≈ 620–804, y ≈ 540–720, colada à esquerda da cozinha (as janelas dividem a borda), com um segundo
cozinheiro no fogão: panela, vapor e chama alternando. Ela conversa com o "a cozinha recebe". O
`JANELA.sino` some, porque o sino vai para o passe (E5). Mover a barrinha 96 × 22 para a periferia.
Aproximar os blocos da marca: coluna esquerda até ~470 e KDS a partir de ~790. No 4:3 do celular, conferir
x 180–1260.

**D2. Fios na gramática.** Em `ROTA` e `FIOS` (l. 94–112), trocar o raio 12 por 0 e pôr **nós creme** nas
quebras (504, y de cada ramo), mais o ponto mostarda na ponta livre (§1.7).

**D3. Colchete terracota (canto-memória)** nos dois cantos externos do cacho (Salão em cima à esquerda,
KDS em cima à direita), na opacidade do canto de origem: é o elo marca → janelas que o login tem. Se E3
entrar, os colchetes são de onde as janelas abrem.

**D4. Delivery sem "aceitar" no aparelho do app.** O pedido do app deve aparecer **já dentro do fluxo**:
aviso que desliza, sacola lacrando, ficha saindo, sem gesto de aceite num tablet separado. Ou então
mostrar o lado do cliente com um app de faixa mostarda. A sacola pode lacrar *depois*, no fim do ciclo,
para dar a "porta" do delivery.

**D5. Canal D coerente com o site.** Ou vira **Balcão** (cliente no balcão pedindo no PDV), alinhado a
"Salão · Balcão", ou fica Telefone com uma conversa no celular, sem marca de terceiro, em vez do telefone
de mesa. Combinar com o texto da seção na fase 2 (o parágrafo fala em "caixa").

**D6. Faixa de chão no Site e no KDS** (§1.2): balcão ou mesa sob o celular da cliente, bancada sob o
monitor.

**D7. Celular.** Chip da comanda 0,46 → 0,6 e ficha r 14 → 16. Com E2, o palco branco da prensa precisa
ler a 0,324: conferir o composto `390x844` num quadro de tradução, não só em q0 e q394.

**D8. Convenção do KDS.** Avaliar o mais antigo à esquerda e o novo entrando à direita. Exige o cartão
cruzar a tela ou o nó do KDS mudar de lado. Só fazer se não piorar a leitura esquerda → direita do funil.

---

## Ordem sugerida e prova depois

1. E1 + E4. Mexem só na folha de tempo, são baratas e destravam o ritmo.
2. E2. A tradução vira o centro do filme.
3. E5 + D1. Cenas e composição.
4. E6. Clímax.
5. E3. A montagem entra por último, sobre a estrutura já certa, e com ela o pôster passa a q≈394.

Depois de cada passo, refazer `capture` + `validate` + `energy` + `secao` (incluindo um quadro de
tradução nos 5 tamanhos). Antes de mostrar ao dono, uma nova revisão independente com folha lado a lado
contra `login-motion-flat/review/keyframes.png`.
