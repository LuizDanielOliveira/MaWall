# Login motion — a marca · 01 · Direção de arte

Data: 08/10/2026 · Para: Luiz (dono) · Status: proposta para aprovação. Ainda não há cena, script ou render.

Base lida: `BRIEF.md` desta pasta, `restaurant-os/apps/web/src/design-system/v2/BrandMark.tsx`,
`restaurant-os/apps/web/src/login.css` (`.login-visual`, `.login-brand`, `.login-visual-copy`,
`.login-motion-*`), `restaurant-os/apps/web/src/auth/LoginMotion.tsx` e
`restaurant-os/scripts/design/encode-login-motion.mjs` (recorte mobile e limites de duração e peso).

---

## 0. O que a marca já diz (leitura antes de desenhar)

Antes de propor qualquer coisa, medi o SVG. Quatro fatos orientam todo o resto.

1. **A marca é simétrica por meia-volta (180°), não por quarto de volta (90°).** Os cantos não
   são cópias giradas uns dos outros. Sup-esq e inf-dir medem 13×12 unidades, com entalhe de 5×4.
   Sup-dir e inf-esq medem 13×13, com entalhe de 5×5. Os vãos entre cantos também diferem:
   8 unidades na horizontal e 9 na vertical. Girar a marca 90° muda o desenho e inverte as
   opacidades. Girar 180° devolve exatamente a mesma marca. Os pares gêmeos de geometria são
   os mesmos pares de opacidade: 1 para sup-esq e inf-dir, .72 para sup-dir e inf-esq.
   **Consequência:** o loop pode terminar com a marca girada meia-volta e mesmo assim o último
   quadro ser idêntico ao primeiro, sem rebobinar e sem fade.
2. **O anel passa pelos entalhes.** O anel tem raio 11,5 e traço 1,5. Ele cruza cada canto
   em dois trechos e atravessa o entalhe voltado para o centro. Nos vãos ele passa livre, às
   12, 3, 6 e 9 horas. O entalhe não é decoração: é por onde o ritmo passa. Em 3D, o anel pode
   correr por dentro das estações e só aparecer onde o SVG o mostra, nos vãos e nos entalhes.
   Os vãos são as passagens entre uma estação e outra.
3. **As opacidades viram três níveis de valor, e dá para calculá-los.** Sobre o fundo do
   painel (`#181610`), a terracota `#C33C18` a 100% continua `#C33C18`. A 72% vira `#933116`.
   A 25% vira `#432012`. A tradução 3D precisa produzir esses três degraus por meios físicos
   (acabamento, transparência, distância), não por opacidade de composição.
4. **A marca foi desenhada numa grade de 1 unidade.** Todas as retas caem em coordenadas
   inteiras (7, 13, 15, 19/20, 28/29, 33, 35, 41). Só os raios 6 e 0,5 e os dois círculos fogem
   da grade. O ponto é o único elemento sem cantos, portanto o único que não muda quando
   alguma coisa gira.

Regra de construção que vale para qualquer conceito: **extrudar os paths exatos**. O `d=` só
tem retas e arcos de 90°, então as curvas podem ser geradas direto dele, sem importador.
**Não corrigir as assimetrias de 1 unidade**: é por causa delas que a meia-volta é exata.

### Mapa do quadro (vale para os três conceitos)

O master é quadrado, 2048². As coordenadas abaixo são normalizadas de 0 a 1, com origem no
canto superior esquerdo do quadrado. Cada linha mostra que parte do master aparece na tela.

| Tela | Parte visível do master |
| --- | --- |
| 1440×900 (painel 950×900) | x 0–1 · y 0,03–0,98 |
| 1920×1080 (painel 1268×1080) | x 0–1 · y 0,08–0,93 |
| 2560×1080 (ultrawide) | x 0–1 · y 0,20–0,84 |
| 1000×800 (faixa 821–1100, `object-position` 40%) | x 0,11–0,84 |
| 821×800 (o caso mais estreito) | x 0,20–0,70 |
| Mobile 390×240 (recorte do encoder y 0,17–0,83, depois o cover do CSS) | x 0–1 · y 0,20–0,81 |
| Mobile 375×200 (≤640 px) | y 0,24–0,78 |
| Faixa de 140 px (altura ≤700) | y 0,34–0,70 |

**Zonas calmas.** Nelas não pode haver nada brilhante nem nada se mexendo.
- Sup-esq, onde ficam a marca do HTML e "Restaurant OS": x < 0,40 e y < 0,34. Inclui o
  mobile, em que a marca do HTML ocupa x 0,06–0,38 e y 0,24–0,32 do master.
- Inf-esq, onde ficam o título e o texto (no máximo 440 px de largura): x < 0,52 e y > 0,77.
- Sup-dir, onde fica o botão de pausa de 44 px: x > 0,86 e y < 0,16.

**Zona do sujeito:** x 0,30–0,85 e y 0,29–0,78. O centro de interesse fica em
**(0,58; 0,53)**, no centro-direita.

**Véu do CSS** (o atual, feito para a cozinha, e que pode ser afinado). O topo escurece de
48% para 6% até mais ou menos y 0,34. A base escurece de 8% para 70% a partir de mais ou
menos y 0,56. A esquerda escurece de 24% para 0 até mais ou menos x 0,55. A faixa entre
y 0,34 e 0,56 é a única que chega intacta, e é ali que deve ficar o que mais brilha.

**O quadro 1 é o pôster.** É o que aparece antes do vídeo e o que fica na tela com movimento
reduzido, com economia de dados e no modo leve. O Mac do dono cai no modo leve, então o
quadro 1 precisa ser o melhor quadro do filme, não um quadro aceitável.

---

## 1. Três conceitos

Os três conceitos respondem de formas diferentes à pergunta "o que se move?".
- No **Giro**, as peças se movem.
- No **Mutirão**, a matéria se move.
- No **Ponto de vista**, o olhar se move.

Os três têm 18,0 s. São três respirações de 6 s, ou 36 batidas de 0,5 s.

### A — Giro · *a meia-volta da operação*

**Ideia.** As quatro estações se afastam um passo do centro, cada uma no seu tempo. Depois
dão juntas meia-volta em torno da mesa, que não se move, e voltam a se encaixar. Como a marca
é simétrica por meia-volta, o último quadro é o primeiro.

**Por que conta a história do sistema.**
- "Giro" é palavra do ofício: o giro de mesa é o pulso de um restaurante. O filme diz isso
  sem mostrar mesa nenhuma.
- Cada estação se prepara no seu tempo (a cascata), mas o giro é feito por todas juntas, num
  único gesto rígido. É a "equipe só" do texto do login. A cascata vai no sentido horário a
  partir do sup-esq e segue a vida de um pedido: salão recebe → cozinha prepara → entrega
  leva → caixa fecha. Ninguém precisa saber disso; a ordem só precisa parecer certa.
- O anel não é uma peça separada. Cada estação carrega um quarto dele, e ele corre por
  dentro delas. Por isso **o anel só existe quando as quatro estão no lugar**, e **o ritmo só
  aparece nas passagens** (os vãos) e na face voltada para o centro (os entalhes).
- O ponto é a mesa compartilhada e **não se move: tudo gira em volta das pessoas**. É também
  a luz que ilumina o lado de dentro das estações quando elas se abrem.
- Os pares de opacidade viram frente e fundo da casa, com a mesma argila e dois acabamentos.
  Salão e entrega, que tocam o cliente, são esmaltados (opacidade 1). Cozinha e caixa, que
  sustentam a operação, são de terracota crua brunida (.72).

**Escala.** 1 unidade do SVG = 1 cm. A marca tem 34 cm de lado: é uma escultura de mesa, não
um ícone flutuando. As estações têm 3,5 cm de espessura. O ponto tem 4,5 cm de altura e é o
ponto mais alto da peça, porque a mesa é o centro. O anel corre a meia altura das estações.

**Linguagem de material.**
- **Estações esmaltadas: sup-esq (salão) e inf-dir (entrega).**
  - Corpo de barro vermelho (`#8E3216`) sob esmalte transparente cor de mel. A camada de
    esmalte (coat) tem peso 1, rugosidade 0,06–0,10 e IOR 1,52.
  - Casca de laranja só na normal do esmalte, com ruído de 4–6 mm e amplitude mínima:
    esmalte nunca é espelho plano.
  - Chanfro de 2,5 mm em 3 segmentos, com perfil macio. As faces laterais têm 0,3 mm de
    barriga, para que nada seja perfeitamente plano.
  - **Quebra do esmalte:** nas arestas convexas o esmalte afina e aparece o corpo mais claro
    e fosco (`#D9774E`, rugosidade 0,6), numa faixa de 1–1,5 mm.
  - **Poça:** no canto interno do entalhe (raio 0,5), o esmalte empoça mais escuro e mais
    vítreo (`#7A2410`).
  - Craquelê finíssimo (bordas de Voronoi, células de 3–7 mm) que só aparece no reflexo.
    Furinhos de esmalte raríssimos.
  - O "pé" fica sem esmalte, cru, e só se vê no contato com a pedra.
- **Estações cruas: sup-dir (cozinha) e inf-esq (caixa).**
  - Terracota biscoito brunida, com meio-tom `#933116` e rugosidade 0,55.
  - Riscos de brunidor ao longo de cada braço (anisotropia 0,3) dão um acetinado baixo.
  - Chamote: pintas de ferro (`#3A1408`, 0,2–0,6 mm) e raros grãos claros de feldspato
    (`#E8B898`).
  - Arestas um pouco mais redondas (3 mm), com 2–3 microlascas por peça.
  - Subsurface quase nulo (peso 0,05, raio 1 mm), só para a aresta não parecer pintada.
- **Anel (.25).**
  - Faixa de vidro fumê âmbar, deitada: 1,5 cm de largura radial e 5 mm de espessura.
    IOR 1,50, rugosidade 0,02 em cima e 0,08 nas laterais lapidadas.
  - A cor vem de absorção de volume (`#7A3A1A`), não da cor da superfície. Assim as bordas,
    mais espessas no caminho da luz, escurecem e o miolo clareia.
  - Chanfro de 0,6 mm em todas as arestas, para pegar o recorte de luz.
  - No meio da faixa corre um filamento de bronze de 2 mm: metálico, `#B07A52`, rugosidade
    0,28, anisotropia 0,8 com tangente radial, ou seja, escovado em círculo.
  - O anel entra e sai das estações por fendas exatas nas faces internas. Sobre cada
    entalhe ele é uma ponte de vidro. Nos vãos, as pontas se encontram em juntas de 0,15 mm
    às 12, 3, 6 e 9 horas, como os índices principais de um relógio.
- **Ponto.**
  - Porcelana translúcida tingida de terracota, com luz por dentro.
  - Casca acetinada: base `#E4502A`, rugosidade 0,22, coat 0,6 com rugosidade 0,12. Por
    dentro, translucidez quente (`#FF8D6B`) e um emissor de 2000 K com intensidade de abajur.
  - Cúpula baixa (0,8 cm) e borda generosa (raio 1,2 cm).
  - No topo, marcas de torno: sulcos concêntricos finíssimos, com um leve descentramento de
    mão. O torno também é um giro.
  - A cúpula reflete as quatro estações girando em volta.
- **Chão.**
  - Basalto levigado de tom quente (`#1F1A14`), rugosidade 0,38: reflexo borrado, nunca
    espelho. Grão finíssimo e manchas largas que variam ±6% de valor.
  - Sob cada estação, uma "pegada" um pouco mais polida (rugosidade 0,30), que só aparece
    quando a estação sai do lugar.

**Luz.**
- **Principal (key):** área grande (1,2 × 0,6 m) no alto, à direita e atrás da marca, a 35°
  acima do chão, 3200 K. As sombras longas e macias caem para baixo e para a esquerda, em
  direção ao texto, que precisa de escuro.
- **Recorte:** uma faixa fina e longa atrás, no alto do quadro, 3800 K e fraca. Desenha as
  arestas superiores e as bordas do vidro.
- **Lanterna:** é o próprio ponto, a 2000 K. Ilumina as faces internas e, quando as estações
  abrem, vaza pelas frestas e deita quatro línguas de luz quente na pedra. Usar light linking
  para dosar esse vazamento.
- Nenhum preenchimento do lado esquerdo. Nada azul em nenhuma luz.

**Câmera.**
- Lente de 85 mm, a cerca de 2,2 m, com elevação de 64°. A marca lê em pé, com um escorço
  leve.
- No repouso, a marca ocupa 36% da largura do quadro, centrada em (0,58; 0,53).
- Movimento: uma única respiração de 18 s. A câmera orbita 5° no mesmo sentido do giro (o
  que desacelera a leitura do giro), desce para 60° e se aproxima 8 cm. O desvio máximo é aos
  9 s, e a velocidade é zero na emenda.
- f/4,5, com foco no topo do ponto.

**Roteiro (18,0 s).**

| Tempo | Beat | O que acontece |
| --- | --- | --- |
| 0,0–2,5 s | Repouso | A marca inteira. Ela só respira: a lanterna oscila ±10%, a câmera começa a se mover sem que se perceba e um reflexo do key escorrega pelo esmalte. |
| 2,5–6,5 s | Abre (*Recebe*) | Cascata no sentido horário, uma estação a cada 0,5 s: salão aos 2,5, cozinha aos 3,0, entrega aos 3,5, caixa aos 4,0. Cada uma desliza 3,5 cm para fora pela própria diagonal em 2,5 s, apoiada na pedra. O anel se abre nas juntas e vira quatro arcos. Pelas frestas, a luz da lanterna sai e deita na pedra. Aparecem as faces internas e as pegadas polidas. |
| 5,0–14,5 s | Gira (*Conecta*) | Já abertas, as quatro estações dão juntas meia-volta (180°) em torno do ponto, no sentido horário, numa curva senoidal com pico de 30°/s aos 9,75 s. O ponto não gira. As línguas de luz giram junto, e na cúpula as estações passam em miniatura. Aos 9,75 s, com 90° de giro, a marca aparece "em negativo": as peças cruas ocupam a diagonal das esmaltadas. |
| 13,0–17,0 s | Encaixa (*Cuida*) | Enquanto o giro ainda termina, as estações voltam em cascata, uma a cada 0,5 s, numa espiral para dentro com cauda longa: o último milímetro leva 0,6 s. As juntas fecham uma a uma: 12 h aos 16,0, 3 h aos 16,5, 6 h e 9 h aos 17,0. O reflexo do key no vidro, até ali partido em quatro, vira uma linha contínua. É o único "clique" do filme, e é só luz física. |
| 17,0–18,0 s | Respira | Repouso. A câmera chega à pose inicial com velocidade zero. Aos 18,0 s o quadro é igual ao quadro 1: cada estação está onde estava a sua gêmea. |

A quietude atravessa a emenda: são 3,5 s parados (de 17,0 a 18,0 e de 0,0 a 2,5). A emenda
acontece no trecho mais parado do filme.

**Os seis elementos.**

| Elemento | O que acontece |
| --- | --- |
| Canto sup-esq (salão, 1) | Abre primeiro, gira 180° com os outros e termina no lugar do inf-dir. |
| Canto sup-dir (cozinha, .72) | Abre 0,5 s depois e termina no lugar do inf-esq. |
| Canto inf-dir (entrega, 1) | Abre 1,0 s depois e termina no lugar do sup-esq. |
| Canto inf-esq (caixa, .72) | Abre por último e termina no lugar do sup-dir. |
| Ponto (mesa) | Não se move. Respira luz em ciclos de 6 s (três por loop), ilumina o lado de dentro das estações e reflete o giro. |
| Anel | Quatro quartos carregados pelas estações, correndo por dentro delas. Abre quando elas abrem, gira como cata-vento e fecha quando elas encaixam. |

---

### B — Mutirão · *mosaico vivo*

**Ideia.** A marca é um mosaico de milhares de pastilhas cerâmicas. Uma onda que nasce na
mesa central vira cada pastilha, uma por uma, e o desenho se renova inteiro sem nunca deixar
de existir.

**Por que conta a história do sistema.**
- Mutirão é trabalho coletivo em que cada um faz um pouco. Nenhuma pastilha é a marca; todas
  juntas são. É a lógica do mosaico de torcida: milhares de pessoas viram cartões no mesmo
  compasso e formam uma imagem só.
- A onda nasce no ponto (pessoas no centro) e se espalha até as estações. "Recebe → Conecta
  → Cuida" vira uma ordem no espaço.
- O anel é uma "ola" contínua: uma corcova de pastilhas que se levantam e assentam e dá uma
  volta completa a cada loop. É o ritmo passando por todas as estações.
- Cada estação tem o seu andamento, isto é, o jeito como as pastilhas são assentadas:
  - salão em grade ortogonal;
  - cozinha em espinha de peixe;
  - entrega em diagonal de 45°;
  - caixa em juntas amarradas, como as linhas de um livro-caixa;
  - o ponto em círculos concêntricos;
  - o anel numa fila única que segue a curva.

  A cor é a mesma dentro de cada par; a textura muda por estação. Como no SVG, o anel só
  aparece nos vãos e nos entalhes, porque sobre as estações quem manda é a pastilha da estação.

**Escala e material.**
- **Grade:** 1 unidade do SVG = 1 pastilha (18 mm + 2 mm de junta = 20 mm de passo). Como as
  retas da marca caem em coordenadas inteiras, as bordas dos cantos ficam exatas na grade. Só
  os raios de 6 e os círculos pedem pastilhas cortadas, e o corte à mão faz parte do detalhe.
- **Pastilha:** 18 × 18 × 6 mm, cantos com raio 1,2 mm, topo levemente almofadado (+0,3 mm).
  Cada pastilha varia um pouco, sempre com a mesma semente: ±0,3 mm no tamanho, ±0,4 mm na
  altura, ±1,2° de inclinação e ±2° de giro. É essa inclinação solta que faz o mosaico
  cintilar quando a câmera anda, como nos mosaicos bizantinos.
- **Esmaltes:**
  - cantos 1 e ponto em terracota vítrea (`#C33C18`, rugosidade do coat 0,06);
  - cantos .72 em terracota acetinada (`#933116`, rugosidade 0,28);
  - anel em esmalte fumê translúcido sobre corpo escuro (`#432012`, com profundidade);
  - campo em volta em esmalte de ferro tipo tenmoku acetinado (`#1A120C`, rugosidade 0,30),
    quebrando para ferrugem (`#5A2A14`) nas arestas;
  - verso de toda pastilha em barro cru (`#6A3420`) com chamote.
- **Rejunte:** escuro e quente (`#15110C`), arenoso, 1 mm abaixo das pastilhas.
- **Relevo:** as pastilhas da marca ficam 3 mm acima do campo, as do anel 2 mm, e as do
  ponto formam uma cúpula de até 6 mm.

**Luz.**
- Key grande e macia no alto, à direita, a 30° e 3200 K, rasante o bastante para desenhar
  cada junta.
- Um "sol" pequeno pela direita, a 12° e fraco, para as microssombras nítidas do relevo.
- Nada pela esquerda. O campo cai no escuro antes das bordas do quadro.

**Câmera.**
- Lente de 50 mm, elevação de 72°, marca ocupando 36% da largura, centrada em (0,58; 0,53).
- Travelling lateral para a direita de 3% da largura e volta, em 18 s: só o suficiente para
  o mosaico cintilar.
- f/5,6, foco no ponto. Nada de tilt-shift.

**Roteiro (18,0 s).**

| Tempo | Beat | O que acontece |
| --- | --- | --- |
| 0,0–2,5 s | Repouso | Mosaico em relevo. A ola do anel já corre a 20°/s, no sentido horário, passando pela 1 h. |
| 2,5–4,0 s | Inspira | As pastilhas do ponto sobem devagar numa cúpula, 4 mm a mais no centro. |
| 4,0–12,0 s | Mutirão | A cúpula se solta e nasce a onda. Cada pastilha dá uma volta inteira (360°) em torno de um eixo tangente à frente da onda, como quem vira um cartão e volta. Cada virada leva 1,2 s, e a frente avança a cerca de 9 cm/s. No meio da virada aparece o verso cru, então um anel mais escuro se expande pela marca. A onda cruza o anel por volta de 6,5 s e as estações entre 7 e 10 s. Em cada estação ela parece diferente, porque segue o andamento: zigue-zague na espinha de peixe, degraus nas juntas amarradas. No campo a amplitude cai: as pastilhas só se inclinam, e a onda morre antes das bordas. |
| 12,0–15,0 s | Assenta | As últimas pastilhas assentam amortecidas, sem quicar. A cúpula do ponto baixa. |
| 15,0–18,0 s | Repouso | Só a ola do anel continua, até o quadro 1. |

**Os seis elementos.**

| Elemento | O que acontece |
| --- | --- |
| Cantos (os 4) | Mosaicos em relevo, com um andamento por estação. O par 1 é vítreo e o par .72 é acetinado. Cada pastilha vira 360° quando a onda passa e volta igual. |
| Ponto | Mosaico concêntrico em cúpula. Inspira e solta a onda. |
| Anel | Fila única de pastilhas fumê. Carrega a ola contínua, uma volta por loop. |

---

### C — Ponto de vista · *visto do centro, tudo se encaixa*

**Ideia.** As seis peças da marca estão espalhadas a distâncias diferentes num campo de névoa
quente. Quando a câmera dá alguns passos, elas se desencontram. Só quando ela volta ao ponto
de vista de quem está no centro as peças se alinham de novo e viram a marca.

**Por que conta a história do sistema.**
- Cada estação trabalha no seu lugar e na sua distância: a cozinha lá no fundo, o salão
  perto, a entrega lá fora. É o sistema que faz tudo parecer uma coisa só para quem está
  sendo servido. O ponto de alinhamento é o olhar do cliente.
- **A opacidade da marca vira física.** A névoa é feita com a cor exata do painel
  (`#181610`). O par 1 fica perto e chega inteiro. O par .72 fica mais fundo, e a névoa come
  exatamente 28% dele. O anel fica longe, e sobra só 25%. A névoa por profundidade faz a
  mesma conta que o navegador faz ao compor o SVG sobre o fundo, então a marca do HTML e a do
  vídeo batem por construção.
- O ponto é uma esfera, a única forma que é igual vista de qualquer lugar. A câmera mira nela
  o tempo todo: o centro fica no centro e o resto se move em volta.
- O anel é um aro distante que só passa pelos quatro entalhes no ponto de vista certo.
  Coordenação é algo que se enxerga do centro.

**Escala e material.** É uma escala de corpo humano: uma esfera com 75 cm de diâmetro a 9 m e
blocos de 1,6 a 4,7 m. A câmera "anda alguns passos".

| Peça | Distância | Névoa |
| --- | --- | --- |
| Ponto (esfera) | 9 m | 0% |
| Sup-esq | 12 m | 0% |
| Inf-dir | 19 m | 0% (a névoa começa em 20 m) |
| Sup-dir | 34 m | 26% |
| Inf-esq | 36 m | 30% |
| Anel (aro de cerca de 10 m de diâmetro) | 60 m | 75% |

- **Cantos:** blocos de taipa de pilão.
  - Estratos de 6–12 cm em cinco tons de terra: `#6E2A14`, `#7E2E14`, `#8F3A1C`, `#A4482A` e
    `#B65A36`. Cada estrato tem uma linha de compactação mais escura.
  - Cascalho embutido, de 0,5 a 3 cm, com algumas pedras saltando em deslocamento real.
  - Ravinas verticais de chuva e arestas esfareladas no lugar do chanfro.
  - Rugosidade 0,85, sem nenhum brilho.
- **Esfera:** terracota polida (`#C33C18`, rugosidade 0,18) com manchas de pedra. Reflete a
  névoa e o horizonte.
- **Anel:** cobre recozido quente, de `#8A4A2E` a `#C27A50` nos realces, escovado, rugosidade
  0,3. Nunca verde.
- **Espaço:** sem chão. A névoa é feita pelo passe de mist no compositor: determinística, sem
  ruído e barata. Um brilho quente e baixo à direita (de `#3A2416` a `#181610`) faz o papel
  de horizonte.

**Luz.**
- Key quente pela frente e pela direita, alto, para os estratos aparecerem nas faces.
- Recorte por trás e pela direita, para separar os blocos da névoa.
- O lado esquerdo fica sem luz e a névoa mergulha no escuro ali.
- Nenhuma silhueta contra o sol.

**Câmera.**
- Lente de 50 mm, sempre mirando a esfera.
- Percurso fechado: 1,6 m para a direita, 0,5 m para baixo e 0,6 m para frente, voltando por
  um arco mais alto.
- **A câmera vai para a direita de propósito.** O que está atrás do ponto mirado anda na
  mesma direção da câmera, então toda a constelação escorrega para a direita, longe das zonas
  calmas.
- Deslocamento das peças em relação à esfera: o sup-esq anda 6% da largura do quadro, o
  inf-dir 13%, o par do fundo 19% e o anel 22%.
- f/5,6. No alinhamento, foco profundo. No meio do loop, o foco passeia.

**Roteiro (18,0 s).**

| Tempo | Beat | O que acontece |
| --- | --- | --- |
| 0,0–2,0 s | Alinhado | A marca inteira, de frente, na névoa. O par perto está nítido, o par do fundo está velado, o anel está quase dissolvido e passa pelos entalhes. É o pôster. |
| 2,0–8,0 s | Desencontro | A câmera anda para a direita e um pouco para baixo. As peças se desencontram na ordem das distâncias: primeiro o anel escorrega para fora dos entalhes, depois sai o par do fundo, depois o par da frente. O foco deixa a esfera e passa pelo canto mais próximo. |
| 8,0–10,0 s | A planta | No ponto mais distante a câmera quase para. A disposição real fica legível: quatro blocos de terra em quatro distâncias, o aro de cobre enorme lá atrás e a névoa em camadas. O foco vai ao par do fundo. |
| 10,0–16,0 s | Reencontro | A câmera volta por um caminho mais alto. Não é rebobinar: as peças se reencontram pelo outro lado. |
| 16,0–18,0 s | Encaixe | Chegada lenta. No último segundo o anel desliza de volta para dentro dos quatro entalhes, e o foco volta à esfera. Aos 18,0 s o quadro é igual ao quadro 1. |

**Os seis elementos.**

| Elemento | O que acontece |
| --- | --- |
| Canto sup-esq (salão, 1) | Bloco a 12 m, sem névoa. É o que menos se desloca. |
| Canto inf-dir (entrega, 1) | Bloco a 19 m, sem névoa. Desloca-se o dobro do sup-esq. |
| Canto sup-dir (cozinha, .72) | Bloco a 34 m, com 26% de névoa. |
| Canto inf-esq (caixa, .72) | Bloco a 36 m, com 30% de névoa. |
| Ponto | Esfera a 9 m. A câmera mira nela, então fica sempre no mesmo lugar do quadro. |
| Anel | Aro de cobre a 60 m, com 75% de névoa. Só passa pelos entalhes no alinhamento. |

---

## 2. Riscos e o que torna cada conceito memorável

### A — Giro

- **Genérico.** "Logo que gira" é a animação de logo mais comum que existe.
  - *Como evitar:* a marca nunca se desmonta a ponto de sumir; no máximo abre 3,5 cm em
    34. Não há revelação a partir do nada nem brilho passando por cima.
  - *Onde está a graça:* em três ideias que se sentem sem precisar entender — o centro que
    não gira, o anel que só existe com as quatro juntas e a meia-volta que fecha o loop — e
    na verdade dos materiais.
- **Cafona.** O ponto aceso pode virar o "reator" de filme de ficção científica.
  - *Como evitar:* luz de abajur (2000 K, no máximo +0,5 EV acima do meio-tom das estações),
    zero bloom e anel nunca emissivo.
- **Distrair.** É um carrossel atrás de quem digita a senha.
  - *Como evitar:* um único gesto rígido, teto de 30°/s, tudo dentro da zona do sujeito,
    3,5 s de quietude na emenda e nada que pisque.
- **Peso.** O objeto em movimento cobre cerca de 20% do quadro; o resto é pedra escura
  parada. É o mais leve dos três. Mesmo assim, 18 s não cabem nas regras atuais do encoder
  (ver 3.10).
- **Blender por script.** Dificuldade baixa a média. Pontos de atenção:
  - a máscara de quebra do esmalte (o Pointiness depende da densidade da malha; melhor
    curvatura por AO ou pelo nó Bevel);
  - a lanterna dentro de uma casca translúcida (testar no primeiro dia);
  - as fendas por onde o anel atravessa as estações (booleano exato);
  - os gêmeos C2 (instâncias ligadas, sem textura com aleatório por objeto).
- **O que fica na memória.** "A marca dá meia-volta e continua a mesma." Quem olha duas vezes
  percebe que as peças trocaram de lugar e nada mudou. E o dono ganha uma frase para contar:
  o anel só existe quando as quatro estão juntas, e o ritmo só aparece nas passagens.

### B — Mutirão

- **Distrair.** Milhares de brilhos virando na visão periférica de quem digita é exatamente
  o que não pode acontecer.
  - *Como reduzir:* virada lenta, esmalte acetinado e onda que morre antes das bordas. Mesmo
    assim, o risco continua alto.
- **Peso.** É o pior dos três.
  - Textura fina e regular com brilhos especulares em movimento pede taxa alta. Num limite de
    2 a 9 MB isso vira blocagem e "mosquitos", justamente no rejunte.
  - A grade regular de cerca de 20 px, reescalada para 1440, 1268 ou 720 px, gera moiré: a
    grade cintila no vídeo e no navegador.
- **Genérico.** Lembra pin art, painel flip-dot e logo de pixels. Com pastilha grande, vira
  Minecraft; com pastilha pequena, vira ruído.
- **Blender.** Dificuldade média. Geometry Nodes resolve de 4 a 5 mil instâncias. O que dá
  trabalho são os andamentos por estação, com corte nas bordas, e a virada orientada pela
  frente da onda. Render médio, por causa de muito especular com desfoque.
- **O que fica na memória.** Muita coisa: é brasileiro (mutirão, mosaico de torcida, pastilha
  de cozinha dos anos 60), é artesanal e conta "equipe" melhor que os outros dois. Eu o
  escolheria para uma abertura curta e grande, um splash de 3 s, não para um loop atrás de
  uma senha.

### C — Ponto de vista

- **A marca some.** Ela só está legível perto do alinhamento, cerca de 35% do loop. O dono
  pediu a marca como protagonista; aqui ela é a recompensa, não a protagonista.
- **Truque.** A anamorfose é um efeito conhecido (as pinturas de Felice Varini, vários
  comerciais). Repetida a cada 18 s, pode parecer mágica de festa.
- **Pastiche.** Névoa laranja com monólitos lembra Blade Runner 2049.
  - *Como evitar:* névoa quase preta, escala humana e nenhuma silhueta contra o sol.
- **Peso e faixas.** Degradês grandes e escuros de névoa são o pior caso para H.264 de 8 bits:
  aparecem faixas visíveis. Isso exige dither ou grão, que encarecem o vídeo.
- **Calma.** Uma paralaxe de 6% a 22% da largura é muito movimento. Só funciona se tudo
  escorregar para a direita.
- **Blender.** Dificuldade média a baixa na geometria, porque posicionar cada peça por
  projeção é uma conta simples. Média na taipa (estratos e cascalho com deslocamento real). A
  névoa pelo mist resolve sem volume.
- **O que fica na memória.** É o mais memorável dos três. O momento em que o anel volta a
  passar pelos entalhes é um "ah" de verdade, e explicar as opacidades pela distância é a
  ideia mais elegante do documento. Daria um excelente filme de marca para o site, para
  apresentações ou para um institucional de 30 s. Vale guardar para isso.

---

## 3. Recomendação: **Giro**

### 3.1 Por quê

O vídeo do login tem uma ordem de deveres:
1. não atrapalhar quem digita a senha;
2. mostrar a marca;
3. contar a história do sistema;
4. só então surpreender.

O Giro é o único que cumpre os quatro nessa ordem. O Ponto de vista é a ideia mais brilhante,
mas falha no dever 2 em 65% do tempo e arrisca o 1. O Mutirão conta melhor a história das
pessoas, mas falha no 1 e no peso do vídeo.

| Critério | Giro | Mutirão | Ponto de vista |
| --- | --- | --- | --- |
| Marca legível | o tempo todo | o tempo todo, em mosaico | ~35% do loop |
| História do sistema | coordenação, centro imóvel, anel coletivo | equipe, multidão, ritmo | o ponto de vista do cliente |
| Calma atrás do formulário | alta (1 gesto, ≤30°/s) | baixa (milhares de brilhos) | média (paralaxe grande) |
| Peso do vídeo | baixo a médio | alto (moiré, brilhos) | médio (faixas na névoa) |
| Factibilidade por script | alta | média | média a alta |
| Render de 540 quadros a 2048² (estimativa) | 2–3,5 h | 3–5 h | 3–6 h |
| Memorável | médio a alto, com os detalhes | alto | muito alto |
| Clichê a vigiar | "logo que gira" | pin art / flip-dot | anamorfose / 2049 |

O Giro também aproveita o melhor dos outros dois:
- **do Ponto de vista:** o centro imóvel e o rigor de traduzir as opacidades por meios
  físicos (aqui, por acabamento e transparência);
- **do Mutirão:** a grade de ritmo de 0,5 s e o direito de cada par de estações ter o seu
  caráter.

### 3.2 Composição

- **Âncora:** o centro do ponto fica em **(0,58; 0,53)** do master. No repouso, a marca ocupa
  **36% da largura**: x 0,40–0,76 e y 0,37–0,71, contando a espessura visível embaixo.
- **Envelope do movimento:**
  - aberta, a marca vai a x 0,375–0,785;
  - no giro, os cantos arredondados externos descrevem um círculo de raio 0,265 na
    horizontal (cerca de 0,24 na vertical, pelo escorço), ou seja x 0,315–0,845 e y 0,29–0,77.
- **Conferência nas zonas calmas:**
  - Sup-esq: nas posições com x < 0,40, o envelope nunca sobe acima de y 0,354. Fica fora da
    marca do HTML no desktop e no mobile (que vai até y 0,32).
  - Inf-esq: o ponto mais baixo do envelope está em x 0,58 e y 0,77; à esquerda de x 0,52
    ele fica sempre acima de y 0,77. Passa rente ao bloco de texto sem tocá-lo.
  - Sup-dir: o envelope nunca chega ao botão de pausa.
- **Mobile:** o recorte (y 0,20–0,81) contém o envelope inteiro. Em telas de até 640 px
  (y 0,24–0,78), também. Na faixa de 140 px (y 0,34–0,70), a marca em repouso cabe por pouco
  e o giro é cortado de leve por um instante. Por isso 36% de largura e y 0,53 são o teto,
  não o ponto de partida.
- **Janelas de 821–1100 px:** o `object-position` de 40% foi ajustado para a cozinha. Com a
  âncora em x 0,58, ele deveria ir para cerca de 60%. É decisão de integração, a conferir no
  SF6.
- **Peso visual:** a luz vem do alto à direita e as sombras caem para baixo e para a esquerda.
  O lado esquerdo do quadro é a região mais escura da imagem, de propósito. A base da marca
  recebe cerca de 25% do véu inferior do CSS; o key de cima e a lanterna seguram a leitura.

### 3.3 Paleta exata

| Papel | Hex | Nota |
| --- | --- | --- |
| Borda do quadro / vazio | `#120E0A` | nunca `#000000` |
| Fundo do painel (onde o vídeo encontra o CSS) | `#181610` | depois do véu, a borda do vídeo deve cair entre `#120E0A` e `#1A160F` |
| Basalto na sombra | `#15110C` | |
| Basalto iluminado | `#2A231B` | |
| Esmaltado, sombra | `#5C1D0B` | |
| **Esmaltado, meio-tom (marca a 100%)** | **`#C33C18`** | âncora da exposição |
| Esmaltado, luz | `#E4502A` | |
| Esmaltado, brilho | `#FF8D6B` → no máximo `#FFD9C7` | o brilho bate com a cor da marca do HTML no painel escuro |
| Quebra do esmalte (aresta) | `#D9774E` | |
| Poça de esmalte | `#7A2410` | |
| Cru, sombra | `#3E170B` | |
| **Cru, meio-tom (marca a 72%)** | **`#933116`** | |
| Cru, luz | `#B4472A` | |
| Chamote escuro / claro | `#3A1408` / `#E8B898` | |
| **Anel, corpo (marca a 25%)** | **`#432012`** | vidro fumê sobre basalto |
| Anel, borda acesa | `#FF9A72` | |
| Filamento de bronze | `#8A5A3C` → `#E8B48C` | |
| Ponto, corpo | `#E4502A` | |
| Ponto, luz interna | `#FF8D6B` → `#FF9A72` | no máximo +0,5 EV acima do meio-tom esmaltado |
| Luzes | key 3200 K · recorte 3800 K · lanterna 2000 K | |
| Proibido | matiz entre 160° e 260° com saturação > 6% | nada de azul, ciano ou verde-azulado |

### 3.4 Gradação de cor (grading)

- **Transformação de vista AgX**, com o look *Medium High Contrast*, ou *Base Contrast* mais
  uma curva leve.
- **Exposição** calibrada para que o topo do sup-esq, no SF1, meça `#C33C18` com ΔE ≤ 4 no PNG
  final, e de novo no vídeo decodificado (BT.709 em faixa limitada).
- **Branco:** nada acima de `#FFE6D6` em área maior que 0,1% do quadro. Só os brilhos
  especulares chegam lá.
- **Preto:** piso em `#120E0A`. Esmagar o preto gera faixas na compressão.
- **Sombras:** marrom quente, nunca neutras ou azuladas, com saturação 15% abaixo dos
  meios-tons.
- **Vinheta:** −0,35 EV nos cantos e −0,5 EV na borda esquerda, somando ao véu do CSS.
- **Sem grão de filme**, porque custa bits. Dither de saída ligado, e a textura fina do
  basalto ajuda a quebrar os degradês.

### 3.5 Profundidade de campo

- No filme: 85 mm, f/4,5, foco travado no topo do ponto. O foco acompanha os 8 cm da
  aproximação.
- A uns 2,2 m, a faixa nítida (cerca de ±11 cm) cobre a marca inteira, que ocupa ±7,5 cm em
  profundidade a 64° de elevação. A pedra perde nitidez a partir de 1,5 vez o raio da marca,
  e as bordas do quadro ficam macias, o que ajuda a calma e a compressão.
- **Sem troca de foco no filme.** Bokeh com 9 lâminas, sem distorção forte nas bordas.
- Nos quadros de detalhe (SF5): 200 mm a f/8.

### 3.6 Ritmo

Todo começo de movimento cai numa **grade de 0,5 s** (15 quadros a 30 fps). Ninguém conta as
batidas, mas o corpo sente que tudo está "no mesmo ritmo".

| Movimento | Curva (bézier cúbica) | Duração | Amplitude | Pico |
| --- | --- | --- | --- | --- |
| Abertura (cada estação) | `cubic-bezier(0.45, 0, 0.25, 1)` | 2,5 s | 3,5 cm pela diagonal | ~2,8 cm/s |
| Giro (as quatro juntas) | `cubic-bezier(0.37, 0, 0.63, 1)` (senoidal) | 9,5 s | 180° | 29,8°/s aos 9,75 s |
| Encaixe (cada estação) | `cubic-bezier(0.30, 0, 0.10, 1)` | 2,5 s | 3,5 cm | último milímetro em 0,6 s |
| Lanterna | senoide | ciclo de 6 s | ±10% | picos aos 4,5 · 10,5 · 16,5 s |
| Câmera | (1 − cos) / 2 | 18 s | 5° de órbita, −4° de elevação, −8 cm | velocidade zero na emenda |

- **Movimentos encavalados:** o giro começa enquanto as duas últimas estações ainda abrem, e o
  encaixe começa enquanto o giro termina. Por isso as trajetórias são espirais para fora e
  para dentro, não passos de máquina.
- **Respiros:** 2,5 s parados no começo e 1,0 s no fim, ou seja, 3,5 s contínuos atravessando
  a emenda. No quadro 1 a lanterna está no nível médio.
- **Tetos:**
  - rotação até 30°/s;
  - nenhum ponto do quadro acima de 320 px/s no master de 2048 (cerca de 150 px/s num painel
    de 950 px);
  - nenhuma variação de luminância acima de 10% por segundo em área maior que 2% do quadro.
- **Sem quique, sem passar do ponto, sem estalo.** O encaixe é amortecido no limite crítico:
  chega e para.

### 3.7 Roteiro final em quadros (30 fps, 540 quadros; o quadro 541 equivale ao 1)

| Quadros | Tempo | Evento |
| --- | --- | --- |
| 1–75 | 0,0–2,5 s | Repouso. A lanterna desce do nível médio ao vale (1,5 s) e volta a subir. |
| 76 / 91 / 106 / 121 | 2,5 / 3,0 / 3,5 / 4,0 s | Começam a abrir: salão, cozinha, entrega, caixa. Cada abertura dura 75 quadros. |
| 151 | 5,0 s | O giro começa com velocidade zero. O salão termina de abrir. |
| 196 | 6,5 s | O caixa termina de abrir. O giro está em cerca de 11°. |
| 293 | 9,75 s | 90°: a marca "em negativo". Velocidade máxima. Câmera perto do desvio máximo. |
| 391 / 406 / 421 / 436 | 13,0 / 13,5 / 14,0 / 14,5 s | Começam a encaixar, na ordem de quem ocupa sup-esq, sup-dir, inf-dir e inf-esq. O giro chega a 180° no quadro 436. |
| 481 / 496 / 511 | 16,0 / 16,5 / 17,0 s | Fecham as juntas das 12 h, das 3 h e, por fim, das 6 h e 9 h. O reflexo vira linha contínua. |
| 511–540 | 17,0–18,0 s | Respiro. Quadro 541 ≡ quadro 1. |

### 3.8 Momentos de detalhe (para quem olha de perto)

Os tamanhos foram pensados para a entrega: a 1440², 1 cm de marca equivale a cerca de 15 px.

1. **A quebra do esmalte.** Em todo chanfro do par esmaltado corre uma linha fosca e mais
   clara, de 1–1,5 mm (cerca de 2 px), onde o esmalte afinou. No canto de raio 0,5 do entalhe,
   o esmalte empoça mais escuro e mais vítreo. É o que separa cerâmica de plástico laranja.
2. **A ponte âmbar.** Onde o anel cruza o entalhe, o vidro fumê vira uma ponte e projeta na
   pedra uma sombra cor de âmbar, levemente concentrada. Dentro do vidro, o filamento de
   bronze escovado em círculo responde ao giro com um brilho que roda.
3. **O anel que fecha.** As quatro juntas às 12, 3, 6 e 9 horas parecem os índices de um
   relógio. No encaixe, o reflexo do key no vidro passa de quatro pedaços desalinhados para
   uma linha contínua. É o clique sem som e sem efeito.
4. **O torno e o espelho no centro.** O ponto mostra sulcos concêntricos de torno, um pouco
   descentrados, e na cúpula aparecem as quatro estações girando em miniatura enquanto ele
   próprio não se mexe.
5. **O lado de dentro.** Só durante a abertura aparecem:
   - as faces internas iluminadas pela lanterna;
   - as fendas exatas por onde o anel entra;
   - as pegadas mais polidas no basalto, onde cada estação "mora";
   - na face interna de cada entalhe, um selo prensado de 9 mm com a própria marca, como a
     marca de um oleiro. É a marca dentro da marca. A cerca de 13 px na entrega, só aparece
     de perto, de propósito.

### 3.9 Nunca fazer

- Lens flare, bloom, halo, brilho varrendo a marca, faíscas, partículas, poeira, fumaça.
- Cara de reator: ponto muito aceso, anel emissivo, "linhas de energia".
- Quique, passar do ponto, efeito elástico, estalo ou "pop" no encaixe. Nada acima dos tetos
  do item 3.6.
- Câmera na mão, tremida, chicote, câmera inclinada (roll), troca de foco no filme.
- Deformar a marca: esticar, "corrigir" as assimetrias 12/13, acrescentar estação, anel ou
  traço.
- Texto, palavras, números, interface ou ícones dentro do vídeo. A única exceção é o selo
  de 9 mm.
- Comida, louça, utensílio, bancada, cozinha, pessoas desenhadas.
- Azul, ciano, verde-azulado ou luz fria. Cromado, ouro espelhado, "luxo de joalheria".
- Plástico (rugosidade uniforme), computação gráfica limpa demais, nenhuma imperfeição.
- Preto puro `#000000`, branco estourado `#FFFFFF`, degradês grandes e lisos no escuro.
- Qualquer movimento ou brilho nas zonas calmas. Nada claro atrás do texto.
- Emenda com corte, fade, rebobinado (ping-pong) ou salto.
- Ruído de render "fervendo" entre quadros, padrões finos que viram moiré, cintilação.
- HDRI ou textura baixados. Tudo procedural.

### 3.10 Produção: factibilidade e o que muda fora da cena

- **Formato:** 18,0 s a 30 fps, 540 quadros (do 1 ao 540), com o quadro 541 equivalente ao 1
  pela meia-volta. Motion blur real com obturador 0,5.
  - *Por que 30 e não 60 fps:* o render cabe numa noite (540 quadros, estimados em 2 a 3,5 h,
    contra 4 a 7 h para 1080 quadros) e o arquivo fica com cerca de metade do peso. O
    movimento foi desenhado lento para 30 fps. Se o dono quiser 60 fps, a coreografia não
    muda; só o custo.
- **Render:** master de 2048², Cycles com OPTIX, 192 a 256 amostras adaptativas e denoiser
  OIDN.
- **Gêmeos C2:**
  - o inf-dir é uma instância ligada do sup-esq girada 180°, e o inf-esq, do sup-dir;
  - as texturas usam coordenadas de objeto, e não há nenhum aleatório por objeto;
  - a pedra e o ponto ficam parados.

  Assim o quadro 541 sai idêntico ao 1, pixel a pixel.
- **Validação da emenda.** O validador precisa comparar por equivalência (o sup-esq no fim
  equivale ao inf-dir no começo), não objeto por objeto. É assim que o `loop_transform_error`
  do manifesto precisa ser calculado.
- **Encoder.** Hoje o `encode-login-motion.mjs` só aceita 8 s (a ≤30 fps) ou 8/10 s (a 60 fps),
  e o limite para ≤30 fps é 2 MB. Para 18 s é preciso mudar `approvedDurations` e
  provavelmente o limite de peso. Minha estimativa, a medir num teste de 3 s, é de 3 a 5 MB
  em 1080² a 30 fps. A decisão é do dono e fica fora desta direção.
- **Ordem de prova:**
  1. Prancha de escolha: um quadro de cada conceito a 1024², para o dono escolher vendo
     imagens, não texto.
  2. Animatic em Workbench a 512² com o tempo final, para aprovar o ritmo antes do material.
  3. Os seis style frames da seção 4, a 2048².
  4. Render final numa noite.
  5. Encoder e bancada de navegador.

---

## 4. Style frames para aprovação (Giro)

Todos a 2048², com a câmera do filme, exceto o SF5.

**SF1 — Repouso (quadro 1, 0,0 s). É o pôster.**
- *O que se vê:* a marca inteira em (0,58; 0,53), com 36% da largura, vista a 64°. O key
  vem do alto à direita e as sombras longas caem para baixo e para a esquerda. A lanterna
  está no nível médio. O anel está fechado: as quatro juntas mal se veem, e o reflexo no
  vidro já é contínuo. O par esmaltado brilha, o par cru fica acetinado. O basalto
  desaparece no escuro. Os cantos esquerdos estão escuros e vazios.
- *O que aprovar:*
  - Lê como a marca a 2 m de distância e numa miniatura de 64 px?
  - O meio-tom do esmaltado mede `#C33C18`?
  - Os três degraus (100%, 72%, 25%) aparecem sem precisar explicar?

**SF2 — Abertura (quadro 181, 6,0 s).**
- *O que se vê:* salão, cozinha e entrega estão abertos; o caixa está a cerca de 95%. O giro
  começa (cerca de 5°). O anel está partido em quatro arcos com as pontas soltas nos vãos.
  Quatro línguas de luz quente da lanterna deitam na pedra entre as estações. Aparecem as
  faces internas e as pegadas polidas.
- *O que aprovar:* a abertura parece um gesto de equipe ("abrir espaço"), não uma explosão?
  E a luz que vaza é bonita sem virar efeito?

**SF3 — Giro, 90° (quadro 293, 9,75 s).**
- *O que se vê:* o conjunto aberto girado um quarto de volta. As peças cruas ocupam a
  diagonal sup-esq/inf-dir: é a marca "em negativo". A câmera está perto do desvio máximo
  (cerca de +5° de órbita, 60° de elevação) e a pedra deslizou de leve. As bordas externas
  têm um motion blur sutil. Na cúpula do ponto, as quatro estações aparecem refletidas em
  miniatura.
- *O que aprovar:* a velocidade, vista num quadro parado, parece calma? E o ponto se lê como
  o eixo imóvel?

**SF4 — Encaixe (quadro 496, 16,5 s).**
- *O que se vê:* três estações já encaixadas e o caixa nos últimos milímetros. As juntas das
  12 h e das 3 h estão fechadas, com o reflexo do key contínuo de 12 às 6 h; as juntas das
  6 h e das 9 h estão abertas 1 a 2 mm, com o reflexo ainda quebrado ali.
- *O que aprovar:* o clique só de luz física é perceptível de perto e invisível de longe?

**SF5 — Macro de material (fora do filme).**
- *O que se vê:* 200 mm, f/8, a cerca de 45 cm do entalhe do sup-esq, na pose aberta de
  6,0 s. Aparecem a quebra do esmalte no chanfro, a poça no canto de raio 0,5, a ponte de
  vidro com o filamento escovado em círculo, a fenda de entrada do anel na face interna, a
  sombra âmbar na pedra, o selo de 9 mm na face interna e a pegada polida no basalto.
- *O que aprovar:* a verdade do material. Parece cerâmica feita à mão e vidro de verdade, ou
  parece computação gráfica?

**SF6 — No contexto do login (composição).**
- *O que se vê:* o SF1 sob a sobreposição real do HTML (marca e "Restaurant OS" no sup-esq,
  título e texto no inf-esq, botão de pausa no sup-dir, véu do CSS) em vários tamanhos:
  - 1440×900 e 1920×1080;
  - 1000×800 com `object-position` de 40% e de 60%, lado a lado;
  - mobile 390×240, 375×200 e a faixa de 140 px;
  - o SF3 sobreposto, para mostrar o envelope do giro passando junto das zonas calmas.
- *O que aprovar:*
  - Nada disputa com a marca do HTML nem com o texto?
  - O centro de interesse cai no centro-direita em todos os tamanhos?
  - O pôster funciona sozinho no modo leve?
