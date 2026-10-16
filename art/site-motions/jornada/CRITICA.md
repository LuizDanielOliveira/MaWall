# Crítica independente: "A jornada do #128" (16/10/2026)

**Nota: 5/10.**
**Veredito: NÃO mostrar ao dono ainda.**

O filme é um diagrama animado bem construído e muito bem engenheirado (contrato do ao vivo, emenda
e validação impecáveis). Ainda não é um filme do nível do login, por três motivos que o dono vê no
primeiro play:

1. A lógica do restaurante está errada: um pedido de mesa sai de moto para a casa de outra pessoa.
2. Não tem abertura nem fechamento. É o ato do meio do login sem o primeiro e sem o terceiro.
3. Na escala real da seção, as ações são pequenas demais para a história se ler sozinha.

Os pedaços (bonecos do kit, Porta, comanda) estão no padrão. Falta a dramaturgia.

---

## O que olhei e o que medi

- **Li:** `BRIEF.md`, `00-secoes.md`, `login-motion-flat/01-estilo.md`, `01-storyboard.md`, `NOTAS.md`,
  `film.js` inteiro e trechos de `art/cozinha.mjs` e `art/comanda.mjs`. Li também, no site
  (`siteMaWall/index.html`, seção `#jornada`), os 5 textos de etapa que vão ficar ao lado do filme.
- **Olhei:** `render/folha.png`, os compostos `render/secao/` (pôster e q 366, 5 viewports, com a
  vista de 1440×900 e a de 390×844 em tamanho cheio), `render/stills/q0000.png` em 1:1 e, para
  comparar, `login-motion-flat/review/keyframes.png` e `sinapse/render/folha.png`.
- **Movimento:** extraí quadros do `preview.mp4` com o FFmpeg. Fiz 4 folhas com 1 quadro a cada 10
  (q 0–470) e folhas densas, recortadas em escala cheia, nas transições: o pedido nasce
  (q 12–46, de 2 em 2), a 1ª perna (q 38–62), o pronto (q 140–178), a sacola (q 176–248), a moto
  (q 236–320), a porta (q 314–410) e o fechamento (q 400–456). Fiz também um recorte do cozinheiro
  em q 158, 164 e 176.
- **Energia (medi eu mesmo, não copiei do NOTAS):** quadros em cinza a 480 px de largura, soma da
  diferença absoluta entre quadros vizinhos (pixels que mudaram mais de 8 níveis), por segundo.
  As unidades são outras que as do NOTAS, mas o formato da curva confere:

| Filme | s0 | s1 | s2 | s3 | s4 | s5 | s6 | s7 | s8 | s9 | s10 | s11 | s12 | s13 | s14 | s15 | Total |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Login (aprovado)** | 1,4 | **55,5** | 3,0 | 1,7 | 1,9 | 2,1 | 2,4 | 2,0 | 2,1 | 2,8 | 2,0 | 3,3 | 5,4 | 4,7 | **57,0** | 2,0 | 149 |
| **Jornada** | 0,9 | 5,7 | 3,4 | 4,4 | 1,6 | 3,8 | 2,9 | 4,4 | **9,6** | **11,9** | 8,2 | 5,0 | 4,6 | 8,4 | 1,7 | 0,0 | 77 |

  O login tem dois picos, cerca de 20× o miolo, na montagem (s1) e no recolhimento (s14). A jornada
  é plana, e o pico dela é a **rua da moto correndo**, uma ação secundária de fundo. O "entregue"
  (s12), que é o clímax da história, soma 4,6. Trechos parados de 6 quadros ou mais na jornada:
  q 2–14, 75–80, 214–220, 439–444 e 447–479. Na emenda são 46 quadros parados (1,5 s); o login tem
  29. Somando o trecho quase parado de q 424–447 (só o relógio e a moldura apagando), a jornada tem
  **cerca de 2,3 s sem nada acontecendo** em volta da emenda.
- **Escala na seção:** é o `cover` do palco de 782,3 × 576,7 em 1440×900, o que dá 0,543 px CSS por
  px do master. No celular, a caixa de 350 × 350 dá 0,324. Os números abaixo saem dessas escalas e
  da geometria do `film.js` e do `comanda.mjs`.

| Peça (px no master) | Desktop 1440×900 (px CSS) | Celular 390×844 (px CSS) |
|---|---|---|
| cacho inteiro, 1008 × 792 | 548 × 430 dentro de uma caixa de 782 × 577 (cerca de 117 px de papel vazio de cada lado) | 327 × 257 |
| comanda, 84 × 34 | 46 × 18 | 27 × 11 |
| glifo "#128", altura 13 | **7,1** | **4,2** (ilegível) |
| linha do pedido, 1,5 a 40 % de carvão | 0,8 | **0,5** (some) |
| boneco de cena, 176 de altura (cabeça de 22) | 96 (cabeça 12) | 57 (cabeça 7) |
| nó da batida, r 9 → 12 | o raio cresce 1,7 px | o raio cresce 1 px |
| moldura ativa, 1,75 → 2,6 px | 0,95 → 1,4 | 0,57 → 0,84 |

---

## As 7 perguntas

### 1. A história se entende sozinha em 16 s, sem texto?

**Em parte, e só em tamanho cheio.** A 1440 px de largura, quem presta atenção lê a cadeia: mesa,
maquininha, tela da cozinha, fogão, sino, sacola, moto, mapa e porta. Na seção, não lê. A folha de 10
quadros-chave prova o problema: **os 10 quadros parecem o mesmo desenho**, e a única diferença
visível de longe é um retângulo vermelho de 46 px trocando de lugar. Os motivos:

- As 9 janelas estão sempre acesas e com o mesmo peso. Não há hierarquia nem protagonista grande,
  diferente da rosca do login e da marca/cartão da Sinapse.
- A estação ativa só se marca pela moldura, que passa de 0,95 a 1,4 px na tela. Ninguém percebe.
- A comanda, que é a protagonista, mede 46 × 18 px na tela. A linha por onde ela corre some no
  celular.
- **O nascimento do pedido não aparece.** No pôster, a comanda #128 já está encaixada sob a MAQ e a
  MAQ já mostra o cartão vivo, antes de a cliente erguer a mão (q 14). O filme começa no meio da
  história.
- **O fim também não fecha.** Depois de entregue, o mesmo #128 volta ao Salão e a MAQ mostra o
  cartão vivo de novo (q 424–432). Para quem lê, o pedido entregue foi pedido outra vez.

### 2. A lógica do restaurante confunde quem conhece a operação?

**Confunde, e de um jeito que não dá para disfarçar com o título.** A imagem diz "pedido de mesa"
com todas as letras: a cliente sentada ergue a mão e o garçom registra na maquininha. Depois, esse
pedido sai de moto e é entregue a **outra pessoa** (cachos e camiseta mostarda) numa casa. Qualquer
dono de restaurante pergunta: "a mesa 12 pediu e a comida foi para a casa de quem?".

Há um agravante: **o próprio site já resolve isso, e o filme contradiz o texto ao lado dele.** Na
`#jornada`, a etapa 01 diz "A Mesa 12 pede", a 04 diz "A mesa fecha. O giro continua." (Caixa) e a 05
usa **outro pedido, o #232 Delivery** ("Da cozinha até a porta"). O filme não tem Caixa e manda o #128
de moto.

**Correção recomendada (a mais simples que fecha a lógica e mantém "do salão até a porta"):** o #128
vira um **pedido de entrega feito pelo site próprio**, pela **mesma cliente que abre a porta no fim**.

- O filme abre na casa: a cliente aparece na janela da fachada com o celular, toca, a tela passa do
  cartão vivo para o ✓ (pago no Pix) e a comanda clica no nó da Porta.
- A **primeira estação continua sendo o Salão**: a MAQ vira a tela do balcão do salão (como o tablet
  de delivery que fica no balcão em quase todo restaurante). O cartão chega com o ícone de sacola/moto,
  a luva aceita e o garçom olha para ela. A cliente da mesa vira só a vida do salão: come, bebe, não
  ergue a mão. O garçom continua só com a maquininha.
- Daí segue igual: cozinha, expedição, rua e porta. **O filme termina na porta** (a perna de volta ao
  Salão sai). A comanda fica no nó da Porta, o ✓ some quando a porta fecha, e esse é o pôster.
- O título passa a se ler literalmente: o #128 entra no restaurante pelo salão e termina na porta. De
  quebra, a mesma personagem abre e fecha o laço (pediu, chegou), o filme vende o canal "Site
  próprio" e o pagamento online cobre a ausência do Caixa.
- **Plano B, se o dono quiser o pedido nascendo dentro da janela do Salão:** pedido por telefone ou
  WhatsApp no balcão. A MAQ mostra um telefone que vibra (arcos), a luva atende e o cartão vira
  comanda. É mais fraco: o toque sem som lê pior, e quem recebe na porta continua sendo uma
  desconhecida.
- **Não serve só trocar o título** para "do restaurante até a porta": a figura da mesa continua
  dizendo "pedido de mesa".
- **Fase 2 (integração):** com qualquer uma das duas correções, os textos das etapas 01, 04 e 05 do
  site precisam ser reescritos para contar a mesma história, ou o filme não pode ficar preso ao lado
  deles. Isso é decisão do dono e precisa ir junto com a prévia.

### 3. Encanto, "uau" e abertura

**Não tem.** O cacho já começa montado e a vida vem toda de peças de 10–50 px. O login encanta porque
a marca se abre em painéis: os L puxam as janelas pela dobradiça, as cenas entram e a rosca infla
(55 de energia em 1 s). Depois tudo volta para a marca. O próprio NOTAS admite "mais diagrama que
funciona do que espetáculo".

**O que dá para fazer, dentro da gramática e do motor que já existem:**

- **Abertura "a linha abre o restaurante".** O pôster vira o mínimo: a linha do pedido apagada, os
  nós, o relógio, a constelação de peças e a comanda dormindo na porta. Primeiro a linha se desenha a
  partir do relógio (`desenhar`, 0,45 s) e os nós surgem em cascata (`ponto`, 0,06 s entre um e
  outro). Depois as janelas **desdobram pela dobradiça a partir da linha**, na ordem da viagem: as do
  restaurante abrem para cima, presas à borda de baixo; as da rua abrem para baixo, presas à borda de
  cima; a expedição abre para a direita, presa à ponta da linha; os ladrilhos MAQ e sino entram como
  cubo que rola. São 0,5 s por janela e 0,2 s entre elas. O efeito de livro pop-up, espelhado em cima
  e embaixo, é o "uau" que falta, e é vocabulário do 01-estilo (§2.4, itens 1 e 3). O `windowSvg` do
  motor já escala o conteúdo pela dobradiça (`local`, "o painel que o L puxa").
- **Recolhimento no fim:** as janelas dobram de volta para a linha na mesma ordem (`sair`, 0,35 s,
  0,12 s entre elas) e a linha esvazia. Isso substitui os 2,3 s mortos.
- **Pôster do modo parado:** com a montagem, o q 0 deixa de mostrar a viagem inteira. A solução é a
  mesma do login (decisão de 09/10): exportar um pôster alternativo do clímax, por volta da entrega,
  para o modo parado e o Save-Data.

### 4. Composição e escala na seção (desktop e celular)

- **Desktop:** o cacho ocupa 70 % × 75 % da caixa e deixa cerca de 117 px de papel morto de cada lado.
  Ao lado da coluna de texto, o filme parece menor e mais vazio que a tela de sistema que ele
  substitui, que hoje enche o palco.
- **Celular:** a comanda tem 27 px e o "#128" tem 4 px. KDS, etiqueta, ✓ da MAQ e batida viram
  manchas. Sobra folga vertical: o cacho ocupa y 144–936, e a faixa sempre visível vai de y 9 a 1071.
  São cerca de 270 px do master sem uso, 25 % da altura.
- **A espinha não tem peso.** A linha do pedido é o conceito do filme ("metrô"), mas é o traço mais
  fraco do quadro: 1,5 px a 40 %. A faixa do meio (y 456–624) lê como um vão que parte o cacho em
  duas fileiras, não como uma linha que as une.
- O relógio (aro mostarda, r 54) é a peça saturada mais forte da metade esquerda e disputa atenção
  com a comanda sem contar nada visível. Um passo do ponteiro de 4 ou 5 minutos não se lê a 0,5 de
  escala.
- O que está bom: a silhueta em degraus, o "cheio dentro, vazio fora" e as zonas calmas limpas.

### 5. Acabamento do traço, dos bonequinhos e das cenas

- **Os bonecos estão no nível do login**, porque saem do mesmo kit: garçom, cozinheiro, motoboy e as
  duas clientes. A Porta é a melhor cena nova: cornija, luminária, a entrega de mão em mão, a
  cliente que recolhe a sacola e recua. A comanda está bem desenhada (bilhete com entalhes e o ponto
  da ficha do login no canhoto).
- **Defeito visível, o braço do cozinheiro (q 154–172):** no "pronto", o braço de trás sobe a 152°
  (`art/cozinha.mjs:136`, `a1: lerp(-6, 152, u)`) e fica escondido atrás da cabeça. Só a luva aparece
  acima da touca, como uma pena ou vela saindo do chapéu. Em q 176, já descendo, a pose está certa.
  O C2 do login não ergue o braço.
- **Expedição, a cena mais fraca:** a etiquetadora lê como um rádio ou micro-ondas preto; as marmitas
  na prateleira leem como panquecas ou livros; a marmita descendo e a dobra são invisíveis na escala
  da seção. A passagem da sacola para o motoboy não acontece: a sacola afunda atrás do balcão e uma
  etiqueta aparece no baú.
- **Mapa:** os três quarteirões chapados em sálvia escura pesam e não significam nada (leem como
  terrenos vazios). Restaurante e casa são ícones de cerca de 30 px.
- **Saídas por máscara:** o motoboy some da moto e entra na porta deslizando 36 px, sem andar. Passa
  em 30 q, como o NOTAS reconhece, mas é o ponto em que a cena parece recortada.

### 6. Ritmo

- **Morto:** cerca de 2,3 s na emenda (q 424 a q 14 do laço seguinte), com o pior lugar no fim da
  história; 1,5 s de micro-ações invisíveis na expedição (q 178–222, com a comanda parada); o início
  (q 0–14), parado e sem gancho.
- **Agitado no lugar errado:** a rua da moto, com prédios, copas, postes, faixas e vento, corre 74 q
  enquanto a rota desenha ao lado. É o pico de energia do filme, e é fundo.
- **Paradas demais:** são 7 encaixes em 13 s (MAQ, KDS, Cozinha, Sacola, Moto, Mapa, Porta), um a
  cada 1,5–2 s, todos com o mesmo peso. KDS e Cozinha são uma etapa só; Moto e Mapa também. O site
  conta em 5 etapas.
- **A batida do "entregue" não existe na escala da seção:** são nós de 9 px pulsando.
- Na fileira de cima, cada perna desce o ramal, anda 168 px e sobe de novo (MAQ → KDS → Cozinha). O
  "U" mecânico se repete e cansa.

### 7. Fidelidade à gramática visual

- **Fiel:** chapado; traço carvão constante; sem gradiente, sombra ou texto (fora o "#128"); conectores
  retos; janelas em mosaico com chão; entradas `entrar` e saídas `sair`; pino com quique só de 6 px;
  terracota-vivo só onde o pedido está.
- **Faltam:**
  - **O canto-memória e o colchete terracota**, a assinatura da gramática do login, que deixa a marca
    visível no cacho. Aqui não há marca nenhuma.
  - Os **pontos mostarda nas pontas livres** dos conectores.
  - A cascata de montagem (§2.3) e o reenquadramento vivo (§2.5).
- **Contraria:** o "ao vivo" do KDS pisca por 11 s seguidos (q 72–422, período de 35 q), contra o
  "micro-laço só na estação ativa".

---

## Correções priorizadas

Cada item diz o que mudar, onde e como, e quando dá para considerar pronto. Os números de linha são do
`film.js` atual.

### Essenciais (antes de mostrar ao dono)

**E1. Lógica: o #128 vira pedido de entrega do site, da mesma cliente que recebe na porta.**
- **Onde:**
  - storyboard: "A ideia", "Elenco" (Cliente do Salão e Cliente em casa), folha de tempo #1, #2, #12
    e #13, "A emenda do laço";
  - `film.js`: `STATIONS` e `ORDER` (l. 81 e 259), `T.leg` (l. 109–117), `NEXT`, `LEAVE` e `CLEAR0`
    (l. 221–224), `T.mao`, `T.enviado` e `T.active.salao` (l. 120, 131 e 134);
  - arte: `art/porta.mjs` (cliente na janela da fachada com o celular), `art/maq.mjs` (cartão com o
    ícone de entrega e "aceitar"), `art/salao.mjs` (a cliente da mesa sem o gesto de pedir).
- **Como:**
  - A viagem passa a ser porta → MAQ (balcão do salão) → cozinha → expedição → rua → porta.
  - Sai a perna `maq` de q 404–424.
  - O pôster passa a ter a comanda no nó da Porta; o ✓ some quando a porta fecha.
  - A ordem continua no sentido horário (porta → MAQ sobe pela esquerda).
- **Junto com a prévia:** avisar o dono que os textos das etapas 01, 04 e 05 do site terão de mudar
  na fase 2. Plano B: telefone ou WhatsApp no balcão (veja a pergunta 2).
- **Pronto quando:** ninguém que conheça restaurante consegue fazer a pergunta "a mesa pediu e foi
  para a casa de quem?". Teste: mostrar 3 quadros (nasce, cozinha, porta) a alguém de fora, sem
  explicar.

**E2. Abertura e fechamento: "a linha abre o restaurante" e o recolhimento.**
- **Onde:** storyboard, nas novas seções "Abertura" e "Recolhimento". No `film.js`:
  - `janela()` (l. 318–325) recebe um progresso de dobradiça por janela: `rect` cresce a partir da
    borda presa e `local` = tamanho cheio, para o conteúdo escalar junto, como o painel puxado pelo L
    no login;
  - `T` ganha `monta` e `recolhe` por janela;
  - `linhaSvg()` passa a desenhar a linha (`desenhar`) e os ramais;
  - o atalho `T.still` (l. 172) e `POSTER` (l. 43) mudam;
  - nova exportação `POSTER_ALT` (o clímax) para o modo parado.
- **Como:**
  - Pôster: o mínimo (linha, nós, relógio, peças, comanda).
  - A linha se desenha do relógio e os nós entram em cascata.
  - As janelas desdobram a partir da linha na ordem da viagem: as de cima para cima, as de baixo
    para baixo, a expedição para a direita; os ladrilhos entram como cubo que rola.
  - Por último entra o conteúdo: chão sobe, pessoas deslizam 18 px.
  - No fim, o caminho inverso.
- **Pronto quando:** a curva de energia tiver dois picos, na montagem e no recolhimento, de pelo
  menos 4× a mediana do miolo, e a rua não for mais o pico; e quando um quadro a 0,6 s e outro a
  1,5 s mostrarem estados claramente diferentes na folha.

**E3. A linha do pedido vira a rosca do login desenrolada: uma faixa com peso que acende atrás da
comanda.**
- **Onde:** `linhaSvg()` (l. 211–218) e a tinta `CONN` (l. 193); `noSvg()` (l. 226–241); a nova
  camada pode reaproveitar a chave `linha`.
- **Como:**
  - A linha horizontal vira uma faixa de 12–14 px com contorno carvão de 2,25, apagada em pedra
    `#e8e2d6`, para ler sobre o marfim. Os ramais continuam conectores finos.
  - Na ida pelo restaurante, os trechos que a comanda já percorreu acendem em cor quente (terracota e
    mostarda), com varredura no sentido do movimento (o `arco` de 0,35 s do login).
  - Na volta pela rua, a mesma faixa **vira sálvia** atrás da comanda. A troca de quente para frio
    conta "saiu do restaurante, está na rua" sem texto.
  - Os ramais das estações visitadas acendem junto.
  - No "entregue", a linha inteira está acesa e pulsa. No recolhimento, ela esvazia.
- **Pronto quando:** no composto de 390×844, a linha e o trecho já percorrido são visíveis (pelo menos
  4 px CSS de faixa colorida), e a folha de 10 quadros-chave mostra o progresso da viagem sem
  precisar achar a comanda.

**E4. Estação ativa e batida com a gramática do login: o colchete terracota.**
- **Onde:** `janela()` / `windowSvg` (passar `corner` e `radius` 18 no canto externo de cada
  estação); os helpers de colchete do login (`brand-motion/film.js`, "o colchete da estação bate
  quando a ficha encaixa no nó dela" e a batida final de 16 → 36 px); `T.batida` (l. 171) e
  `noSvg()` (l. 234–240); `FRAME()` (l. 194) passa a ser só secundário.
- **Como:**
  - O colchete (braço de 2u, `STROKE.colchete` 9) aparece no canto externo da janela ativa quando a
    comanda encaixa, bate (1 → 1,15 → 1) e some quando ela sai.
  - No "entregue", **todos os colchetes engordam em cascata**, na ordem da viagem, e anéis abrem do nó
    da Porta.
  - Seguir a regra do login: o colchete só cresce para onde há papel livre. Aqui, com janelas
    coladas, isso decide em qual canto fica cada colchete.
  - Isso substitui os nós de 9 px e devolve a marca ao cacho.
- **Pronto quando:** num quadro qualquer, a 360 px de largura, o olho acha a estação ativa em menos
  de 1 s; e a batida aparece no composto de celular.

**E5. Ritmo: 5 paradas, a rota como ação principal, emenda curta.**
- **Onde:** `T` inteira, `STATIONS`, `PORT`, `DOCK` e `LEGS`; `art/moto.mjs` (postes); `roadOffset`
  (l. 414–424) e `T.rua`.
- **Como:**
  - Ficam 5 encaixes: Salão, **Cozinha** (encaixa sob o KDS, e o cozinheiro ao lado responde),
    Expedição, **Rua** (encaixa entre Moto e Mapa; a moto parte e a rota desenha juntas) e Porta.
    Isso bate com as 5 etapas do site.
  - A expedição cai de 1,8 s para cerca de 1,0 s.
  - Na rua, tirar os postes e baixar a velocidade da paralaxe, mantendo o fecho do laço (a distância
    total continua um múltiplo exato do período das copas e dos prédios).
  - A emenda fica com 0,8 s parado ou menos; o resto vira recolhimento.
- **Esboço de folha de tempo (q):**

| q | Trecho |
|---|---|
| 0–14 | pôster |
| 14–70 | montagem |
| 70–96 | o pedido nasce na porta |
| 96–136 | Salão aceita |
| 136–214 | Cozinha (KDS, fogo, sino) |
| 214–258 | Expedição |
| 258–326 | Rua (moto e rota) |
| 326–396 | Porta (entrega e batida) |
| 396–452 | recolhimento |
| 452–480 | pôster |

  As pernas têm 12–18 q cada. Mesmo assim fica mais folgado que o pedido do login, que tem 5 etapas
  em 6,8 s.
- **Pronto quando:** nenhum trecho parado de 10 q ou mais fora da emenda; a emenda com 26 q ou menos;
  e o pico de energia do miolo no "entregue", não na rua.

**E6. Legibilidade no tamanho real: comanda maior e cacho maior.**
- **Onde:** `art/comanda.mjs` (`W` e `H` nas l. 19–20, `TXT_H` na l. 72, traço do glifo 2,6 e
  contorno 2,5); `PLUG` e `DOCK` no `film.js` (l. 91–100); o layout `WIN` (l. 61–71); `const H = 22`
  em `salao.mjs`, `cozinha.mjs` e `porta.mjs`.
- **Como:**
  - Comanda de 84 × 34 para cerca de 120 × 48. Glifo de 13 para 19 px. Traço do glifo 3,4.
  - Usar a folga vertical: o cacho de y 144–936 vai para cerca de y 72–1008, e x de 216–1224 para
    180–1260. As janelas ficam 15–20 % maiores, e os bonecos passam de H 22 para H 25–26.
  - A faixa do meio continua com altura para a comanda maior.
- **Pronto quando:** "#128" com 10 px CSS ou mais em 1440×900 (19 × 0,543 = 10,3) e 6 px ou mais no
  celular (19 × 0,324 = 6,2); e nada importante fora de x 180–1260.

**E7. Consertar o braço do cozinheiro.** É barato e aparece no beat do "pronto".
- **Onde:** `art/cozinha.mjs:136`.
- **Como:** limitar `a1` a cerca de 115–125° para o braço sair para o lado, livre da touca, ou erguer
  para trás. Conferir com recorte em q 156–172.
- **Pronto quando:** em nenhum quadro a luva ou o antebraço aparecem como uma "pena" sobre a touca.

### Desejáveis (depois dos essenciais, em ordem)

- **D1. Relógio com setor de tempo decorrido** (`art/relogio.mjs`; `film.js` l. 129 e 551):
  - Um setor mostarda200 cresce a partir das 12 conforme o turno anda, em vez de um ponteiro que
    salta 4 ou 5 minutos. Lê a 0,3 de escala.
  - No recolhimento, o setor recolhe. Isso acaba com o "voltar no tempo" de 20:41 para 20:00 na
    emenda.
  - Baixar um tom o aro mostarda, para não disputar com a comanda.
- **D2. Expedição legível a 0,3** (`art/sacola.mjs`):
  - Sacola cerca de 1,4× maior; sem a prateleira de marmitas; etiquetadora menor, branca, encostada
    na sacola.
  - A etiqueta que salta é uma miniatura do bilhete #128 (a mesma forma).
  - Na saída, a sacola desliza para fora da janela em direção à rua, em vez de afundar atrás do
    balcão.
- **D3. Mapa** (`art/mapa.mjs`): trocar 1 ou 2 dos quarteirões chapados escuros por telhados ou
  praça; restaurante e casa um pouco maiores; rota tracejada mais grossa.
- **D4. "Ao vivo" do KDS só na estação ativa** (`janelaKds`, l. 357; `T.kds.vivo`): hoje pisca 11 s.
- **D5. Nós e pontas na gramática:**
  - Ponto mostarda cheio nas pontas livres: a ponta da linha na expedição e a ponta do relógio, se
    ficar livre.
  - Nó creme nas quebras.
  - Peças decorativas derivando até 6 px no repouso, como micro-laço do login, voltando ao lugar.
- **D6. Motoboy:**
  - Chega à porta com uma troca de peso, em vez de deslizar 36 px.
  - Na rua, a tampa do baú abre e fecha quando a sacola chega, para mostrar a passagem expedição →
    moto.
- **D7. Fase 2, alinhar com a rolagem:**
  - O filme é função pura de `f`. No palco preso, o site pode mapear a rolagem das 5 etapas para
    trechos do filme (cada etapa ativa segura e repete o seu trecho), em vez de rodar um laço
    independente do texto.
  - Com E1, E5 e os textos reescritos, filme e etapas contam a mesma coisa.
- **D8. Revisar os quadros-chave** (`KEYFRAMES`, l. 182–186) depois das mudanças, para que a folha de
  10 quadros conte a história parada. Hoje ela mostra 10 vezes o mesmo desenho.

---

## O que manter

- A engenharia: contrato do ao vivo, camadas estáveis, emenda provada sem o atalho, zonas calmas
  limpas, MP4 e pôster.
- A regra do garçom só com a maquininha; a lógica de cor (terracota-vivo só onde o pedido está; o
  restaurante quente, a rua fria, a casa quente de novo); a comanda como bilhete com o ponto da
  ficha do login.
- A cena da Porta e a ideia de a rua frear quando o pino pousa.
- A ideia da "linha de metrô". Só falta a linha ter o peso de protagonista (E3).
