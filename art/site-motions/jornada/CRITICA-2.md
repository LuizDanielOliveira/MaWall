# Segunda crítica — "A jornada do #128" (#jornada), 16/10/2026

Crítico independente, padrão de estúdio (Mioe, Buck, Oddfellows). Não fiz este filme e não alterei
nenhum arquivo dele. A régua é o filme do login aprovado pelo dono.

## Nota: **7,5 / 10** (a 1ª crítica deu 5)

## Veredito: **uma rodada a mais, curta.**

São duas correções baratas e nenhuma reforma. Depois delas, o filme pode ir ao dono.

- O salto foi grande. A história agora é a do site, etapa por etapa. O filme abre e fecha com um gesto
  próprio, o "livro pop-up" que nasce da linha. A faixa acesa mostra o progresso, os colchetes da marca
  apontam a estação ativa, e o "#128" se lê na seção.
- Ficaram dois defeitos que o dono vê se assistir com atenção:
  1. Durante 8 quadros aparecem **duas bandejas iguais**. É um erro de tempo no código.
  2. O gesto do **Pix vira um nó de braços** na frente do rosto da cliente, justamente na etapa
     "A mesa fecha".
- O resto são desejáveis.

---

## O que olhei e o que medi

- **Li:**
  - `BRIEF.md`, `00-secoes.md` e `login-motion-flat/01-estilo.md`;
  - `CRITICA.md`, `01-storyboard.md`, `NOTAS.md` (inclusive a autocrítica);
  - de `film.js`: a tabela `T`, as constantes de pôster e início, e o salão;
  - de `art/salao.mjs`: a geometria e as funções do Rafa, da bandeja e das clientes;
  - o texto da `#jornada` no site (`git show origin/main:index.html`, as 5 etapas);
  - a ordem das seções: herói, manifesto, jornada, visão, sinapse, canais;
  - para julgar a página, `pulso/CRITICA.md` e `sinapse/CRITICA.md`.
- **Olhei:**
  - `render/folha.png` e `render/poster/` (o pôster q433 e a abertura q0);
  - os compostos de `render/secao/` nos 5 tamanhos (as folhas q0, q140 e q433, com 1440×900 e 390×844 em
    tamanho cheio);
  - como régua, `login-motion-flat/review/keyframes.png` e o `preview.mp4` do login.
- **Quadros extraídos do `preview.mp4`** (FFmpeg do checkout principal; tudo em
  `scratchpad/critica2/jornada/`):
  - 1 a cada 10, no filme inteiro (3 folhas);
  - montagem q12–62 e desmontagem q426–472, de 2 em 2;
  - a bandeja q196–250 de 3 em 3, e q222–237 **quadro a quadro**;
  - o Pix q248–305 de 3 em 3;
  - o Leo q372–429;
  - o passe q184–220 e q286–337;
  - a cozinha q104–182 e o caixa q268–308;
  - recortes ampliados do Rafa em q60–92 e q216–248.
- **No tamanho real da seção:**
  - desktop: escala 0,543, caixa de 782 × 577;
  - celular: escala 0,324, caixa de 350 × 350, a 1× e a 2× (tela retina);
  - quadros q84, q140, q266, q366, q412 e q433.
- **Folha lado a lado** com o login e o canais: `art/site-motions/_comparativo/lado-a-lado.png`.

### Energia de movimento

Fração dos pixels que mudam (Δluma > 6) entre quadros vizinhos, somada por segundo.

- **Quadro inteiro:** `art/login-motion-flat/review/energy.mjs`, rodado por mim nos três filmes.
- **Janela visível:** o mesmo critério, aplicado só à parte que a página mostra:
  - login: x 230–1380, y 270–1080, a janela do herói;
  - jornada: y 9–1071;
  - canais: y 62–748.

  A janela visível é a comparação justa, porque o quadro quadrado do login tem muito papel que ninguém
  vê. O script é `scratchpad/critica2/energy-win.mjs`.

**Quadro inteiro**

| Filme | s0 | s1 | s2 | s3 | s4 | s5 | s6 | s7 | s8 | s9 | s10 | s11 | s12 | s13 | s14 | s15 | Total |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Login (aprovado) | 2,6 | **83,0** | 9,6 | 3,1 | 4,1 | 4,7 | 5,4 | 4,5 | 4,7 | 5,8 | 4,8 | 4,1 | 13,2 | 8,2 | **87,0** | 3,9 | 249 |
| **Jornada** | 42,0 | **82,5** | 8,4 | 16,3 | 4,2 | 4,9 | 11,2 | 16,2 | 4,9 | 17,0 | 6,0 | 19,3 | 17,4 | 12,3 | 55,3 | **74,6** | 393 |
| Canais | 5,3 | **84,9** | 44,7 | 10,4 | 10,6 | 9,1 | 15,5 | 12,1 | 12,6 | 21,6 | 18,3 | 13,0 | 21,1 | 32,1 | **90,5** | 23,0 | 425 |

**Janela visível**

| Filme | s0 | s1 | s2 | s3 | s4 | s5 | s6 | s7 | s8 | s9 | s10 | s11 | s12 | s13 | s14 | s15 | Total |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Login | 5,8 | **181,0** | 21,3 | 6,7 | 8,6 | 10,2 | 11,8 | 9,3 | 10,3 | 13,3 | 10,3 | 9,0 | 28,0 | 18,2 | **192,1** | 8,2 | 544 |
| **Jornada** | 43,4 | **84,9** | 8,3 | 16,3 | 4,2 | 5,0 | 11,5 | 16,4 | 5,0 | 17,4 | 5,9 | 19,4 | 17,6 | 12,5 | 57,2 | **76,4** | 401 |
| Canais | 6,5 | **99,8** | 52,7 | 12,4 | 12,7 | 11,0 | 18,9 | 14,2 | 15,2 | 25,8 | 21,8 | 15,6 | 25,7 | 39,3 | **106,7** | 26,7 | 505 |

**Leitura**

| Filme | Mediana do miolo (s3–s12), quadro inteiro | Mediana do miolo, janela visível | Pico da montagem ÷ mediana | Pico do fecho ÷ mediana |
|---|---|---|---|---|
| Login | 4,7 | 10,3 | **17,7×** | **18,7×** |
| Jornada | 13,7 | 13,9 | 6,1× | 5,5× |
| Canais | 12,8 | 15,4 | 6,5× | 6,9× |

- A jornada tem agora os dois picos do login, na montagem e no fecho. A meta da 1ª crítica era "pelo menos
  4× a mediana do miolo", e ela passa.
- O contraste ainda é um terço do login, por dois motivos:
  - na parte visível, a montagem do login é cerca de **2× mais intensa** (181 contra 85), porque os
    painéis grandes abrem juntos em 1 s, enquanto aqui são 9 janelas em cascata por 1,5 s;
  - o miolo é cerca de 1,4× mais agitado.
- Isso não reprova o filme, que conta 5 etapas onde o login conta uma rosca. Entra como desejável (D1).
- **Trechos parados de 6 q ou mais:** q0–14 e q469–479 (a emenda, com 26 q, igual à do login) e um
  respiro de 6 q em q161–166. A 1ª crítica tinha medido cerca de 2,3 s mortos na emenda, e eles sumiram.

---

## A primeira crítica, item por item

| Item | Resolvido? | Evidência |
|---|---|---|
| **E1 Lógica** (decisão do dono: as 5 etapas do site) | **Sim** | O #128 nasce na maquininha do Rafa (q80) e vai ao KDS, que divide nas três praças (q140). Passa pelo passe, onde o sino bate (q200), e a bandeja chega à Mesa 12 (q242). No Pix o caixa sobe e o comprovante sai com ✓ (q294). O delivery é **outro pedido**, o #232 em sálvia, que nasce no passe (q318) e é entregue à Marina (q412). A pergunta "a mesa pediu e foi para a casa de quem?" deixou de existir: no pôster (q433) o #128 termina no Caixa com ✓ e o #232 na Porta. |
| **E2 Abertura e fecho** | **Sim** | Em q0 só há a linha, os nós, o relógio e a constelação (`abertura.svg` com 4,4 KiB). Em q14–60 as 9 janelas desdobram da linha, as de cima para cima e as de baixo para baixo. Em q434–467 dobram de volta na mesma ordem. A montagem fica 6,1× acima da mediana do miolo (a meta era 4×). O segundo da rua (s11) ainda é o maior do miolo por segundo, mas agora é a comanda com a rota, que é a ação principal, e não o fundo correndo. Por quadro, o pico do miolo é a batida (2,44 % contra 1,14 % da rua, pelo `NOTAS.md`). |
| **E3 A linha protagonista** | **Sim** | A faixa tem 20 px, com trilha de 14 px que dá 7,6 px CSS no desktop e 4,5 px no celular (a meta era 4). Ela é mostarda atrás do #128 e sálvia atrás do #232. Na folha de 10 quadros o progresso aparece sem precisar achar a comanda. |
| **E4 Colchete na estação ativa e batida** | **Sim, com ressalva** | O colchete acompanha a estação: Salão em q80, KDS e Cozinha em q110–170, Passe em q190–214, Caixa em q290, Mapa e Moto em q350–380, Porta a partir de q390. A cascata dos 8 colchetes vem em q418–433. No celular o traço do colchete tem 2,9 px CSS: aparece, mas quem guia o olho até a estação ativa continua sendo a comanda. |
| **E5 Ritmo** | **Sim** | São 5 etapas. Fora da emenda de 26 q, só há um trecho parado de 6 q. A expedição passou para cerca de 1,3 s (q288–328). A rua anda a 2,6 px/q e não tem mais postes. |
| **E6 Legibilidade** | **Sim** | O "#128" e o "#232" medem 10,3 px CSS no desktop e 6,2 no celular. Leem bem a 1440. No celular leem numa tela 2× e ficam no limite a 1×. O cacho ocupa x 184–1256, dentro de 180–1260, mas com só 4 px de master de folga (D4). |
| **E7 Braço do cozinheiro** | **Sim** | Em q104–182 o braço de trás não sobe e não há mais "pena" sobre a touca. Ele vira os burgers com a espátula. |
| D1 relógio com setor | Sim | Setor mostarda; recolhe no fecho. |
| D2 expedição | Sim | Sacola com conferência de três ✓ e etiqueta no formato do bilhete (q304–322). |
| D3 mapa | Sim | Mais leve, rota de 7 px. |
| D4 "ao vivo" do KDS | Sim | Pela folha de tempo, só pisca com a Cozinha ativa. |
| D5 pontos e deriva | Não | Fica como desejável. |
| D6 troca de peso do Leo | Não | Fica como desejável. O corte agora é aceitável (veja abaixo). |
| D7 rolagem sincronizada | Fase 2 | Ver D5 desta crítica. |
| D8 quadros-chave | Sim | A folha conta a história parada. |

---

## As perguntas

### Montagem e desmontagem: têm a força e o gesto próprio do login?

**O gesto é próprio e bom. A força é a metade da do login.**

- **O livro pop-up existe.** As janelas de cima sobem da linha, presas à borda de baixo, e as de baixo
  descem. O conteúdo escala com a página, como o painel que o L puxa no login. O fecho é o espelho exato,
  com as comandas e os colchetes indo junto com as suas janelas (q440–466). É um vocabulário diferente
  do login, e isso é bom para a página.
- **Falta o gatilho.** A linha já está desenhada em q0 e fica parada enquanto as janelas abrem. No login,
  o L se move e puxa o painel: há causa e efeito. Aqui as janelas simplesmente aparecem em fila, no
  sentido horário. Uma luz correndo a faixa a partir do relógio, abrindo cada janela quando passa pelo
  seu nó, transformaria a cascata num acontecimento (D1).
- **A força.** Na parte visível, a montagem soma 85 contra 181 do login. Uma cascata mais curta, com
  12 q por janela e 3 q de defasagem em vez de 14 e 4, concentra o gesto sem mudar nada da ideia (D1).

### Leitura em 3 segundos de olhar

- **O que o visitante entende:** um restaurante inteiro em janelas (salão, cozinha, passe, caixa, porta,
  mapa e moto), costurado por uma linha, e uma etiqueta "#128" correndo por ela. Ou seja, "o pedido
  atravessa a casa toda e cada área vê a sua parte". É a frase da seção.
- **O que ele não entende em 3 s:** as etapas finas (as praças, o QR, a conferência). Isso fica para o
  texto ao lado, e está certo que fique.
- No desktop, o texto da etapa e o filme rodam soltos. O composto de 1440 mostra o clímax da Porta ao
  lado de "03 Nada sai do passe pela metade" (D5, fase 2).

### Regras do dono

- **O garçom só com a maquininha: cumprida.** O Rafa segura a maquininha junto ao peito o filme inteiro
  (q60–92 e q216–248, recortes ampliados). A outra mão toca a tela, recebe a bandeja e a pousa. A bandeja
  não é aparelho. O ladrilho MAQ é a tela dele ampliada, como o ladrilho da maquininha do login, e não
  outro aparelho.
- **Sem toast nem cartão flutuante empilhado: cumprida.**
  - O aviso do passe aparece na própria maquininha, com o sino na tela (q200–214).
  - O ✓ do pago fica na maquininha, no comprovante e no canhoto da comanda.
  - As duas comandas são etiquetas presas aos nós da linha, lado a lado, nunca empilhadas.
  - O site atual tem um `.jr-toast` na etapa 03, e o filme não o copiou.

### Lógica de restaurante e de produto (as dúvidas dos próprios agentes)

- **Corte da bandeja: aceitável, mas hoje tem um erro.**
  - A convenção funciona: enquanto a bandeja sai do passe e entra no Salão, o #128 corre a linha do passe
    até a maquininha (q214–234) e leva o olho junto. É o "mesmo evento em dois lugares" do login.
  - **O erro:** de q226 a q233 o Rafa já tem a bandeja cheia na mão erguida enquanto **uma segunda
    bandeja idêntica** ainda entra pela direita. As duas se fundem em q232. Veja
    `scratchpad/critica2/jornada/bandeja_q222_236.png`. A causa está no código:
    - a bandeja vai para a mão quando `recebe` chega a 1, em q226 (`art/salao.mjs:167`);
    - o voo, `voa: [222, 234]` (`film.js:141`), ainda não terminou.

    É a essencial 1.
- **Corte do Leo: aceitável.** Ele some da moto em q384–394 e aparece na porta em q390–400. As duas
  ações se sobrepõem 4 q e não há quadro vazio de personagem. Num quadro parado é um corte, mas em
  movimento lê "ele foi até a porta". A moto fica estacionada com o baú, coerente.
- **Salão congestionado no Pix: confirmado. É o pior momento de leitura do filme.**
  - A maquininha vai a `maqPix` (234, 228) e o celular da cliente a `celularPix` (246, 214)
    (`art/salao.mjs:43` e `:46`). As duas peças ficam na altura do rosto dela.
  - O braço do Rafa cruza a cabeça da cliente e o celular sobe até a testa (q260–280). Lê como
    "ela atende uma ligação" ou como um nó de mãos.
  - Na escala da seção (q266, 0,543) é um borrão de 25 px.
  - Quem salva o sentido da etapa é o ladrilho MAQ (QR → ✓) e o Caixa (a barra sobe, sai o
    comprovante), mas a cena principal da etapa 04 não pode ser ilegível. É a essencial 2.
  - Detalhe na mesma cena: a cliente da esquerda "come" erguendo a mão até a boca (`film.js:147`). Na
    escala da seção, isso lê como "mão erguida", que no restaurante quer dizer "chamando o garçom", e
    acontece justamente no meio do Pix (D3).
- **Muito para 16 s?**
  - Está no limite, mas não quebra. Em cada etapa há uma ação principal, e sempre existe exatamente uma
    comanda andando para guiar o olho.
  - **A única sobreposição real é q288–304.** O Caixa conclui (a barra sobe, a mesa fica sálvia, sai o
    comprovante, ✓ no #128) no mesmo meio segundo em que o passe sobe a sacola e o #232 nasce. São dois
    acontecimentos em cantos opostos do quadro (D2).
  - Eu não cortaria etapa: as 5 são decisão do dono, e a densidade é consequência disso.
- **Fila parada e causa invertida: não encontrei.**
  - A causa vai no sentido certo: o pedido nasce, a cozinha faz, o passe confere, o garçom leva, o
    cliente paga.
  - O Leo esperando na moto por 10 s lê como "entregador aguardando pedido", o que é normal.

### Qualidade de arte contra o login

- **Bonequinhos:** no nível do login. São o mesmo kit: o Rafa, as duas clientes, o cozinheiro, o Leo e a
  Marina.
- **As melhores cenas:**
  - **a Porta**: a entrega de mão em mão, a Marina abraçando a sacola, o Leo acenando;
  - **a Cozinha com o KDS**: o cartão sobe, se divide em três colunas, cada pedaço enche no seu tempo e
    vira sálvia com ✓ (q110–176), com os timers rimando no trilho.
- **A comanda-etiqueta** é um achado de design: o bilhete com entalhe e o ponto da ficha do login.
- **Mais fraco que o login:**
  - o nó do Pix;
  - o Caixa, que lê como "computador com gráfico" mais do que como caixa, mas aguenta;
  - o cacho, que é mais denso que o do login: é "cheio dentro" em quase toda a caixa, com menos respiro.

  Na caixa da seção isso funciona, porque a caixa já é o recorte. Ao lado do login, a jornada parece mais
  técnica e menos elegante (veja a folha lado a lado). A cor, a regra de terracota, o traço e as zonas
  estão fiéis.

### Celular (390×844, caixa de 350 × 350)

- O cacho enche a caixa e lê bem numa tela 2×: as etiquetas, a faixa, os colchetes e as pessoas.
- A 1×, o "#128" fica no limite (6,2 px).
- **As bordas estão justas demais.** O relógio fica a 1,3 px CSS da borda esquerda e a Cozinha a 1,3 px da
  direita, porque o cacho vai de x 184 a 1256 e a caixa de 180 a 1260. Com o canto arredondado do cartão
  do site, qualquer arredondamento corta (D4).

---

## Correções essenciais restantes (2, baratas)

**E1. Uma bandeja só (q226–233).**
- **Onde:** `film.js:141–142` (`voa: [222, 234]` contra `recebe: [216, 226]`) e `art/salao.mjs:167` (a
  bandeja vai para a mão quando `recebe >= 1`).
- **Como:**
  - a mão sobe enquanto a bandeja voa, e as duas se encontram no mesmo quadro: `recebe: [224, 234]`;
  - por segurança, em `salao.mjs:167`, a bandeja só vai para a mão quando o voo terminou:
    `recebe >= 1 && (e.voa ?? 1) >= 1 && pousa < 1`;
  - a bandeja não pode aparecer ao mesmo tempo saindo do passe (`bandejaSai`, q208–218) e entrando no
    Salão.
- **Pronto quando:** quadro a quadro em q214–240 existe uma bandeja só, nunca ao mesmo tempo na mão e no
  ar.

**E2. Pix sem nó: a troca acontece sobre a mesa, abaixo dos rostos (q250–290).**
- **Onde:** `art/salao.mjs:43` (`maqPix`) e `:46` (`celularPix`); os tempos em `film.js:145–146`.
- **Como:**
  - o Rafa estende a maquininha baixa, sobre o tampo;
  - a cliente aproxima o celular por baixo, na altura do peito;
  - o ponto de encontro fica por volta de y 250–258 da janela: o tampo está em y 272 e o queixo dela perto
    de y 242;
  - o braço do Rafa não passa na frente da cabeça da cliente.
- **Pronto quando:**
  - no recorte ampliado de q260–280 a cabeça da cliente fica livre e o gesto lê "o celular encosta na
    maquininha";
  - no quadro na escala da seção (q266, 782 px de largura) o nó de mãos some.

Depois das duas, refazer `capture` + `validate` + `sheet` + `secao`, e conferir quadro a quadro q214–290.

---

## Desejáveis (em ordem)

- **D1. Dar gatilho e força à montagem.**
  - Em `film.js`, `T.monta`, `janela()` e `linhaSvg()`: uma cabeça mostarda (a ficha do login) sai do
    relógio e corre a faixa em cerca de 20 q. Cada janela desdobra quando ela passa pelo seu nó.
  - A cascata cai para 12 q por janela e 3 q de defasagem.
  - O fecho faz o caminho inverso: a luz volta ao relógio e as janelas dobram atrás dela.
  - Meta: pico da montagem na janela visível ≥ 120 (hoje 85; login 181).
- **D2. Separar o fim do Caixa do nascimento do #232 (q288–304).**
  - Empurrar o bloco do delivery (sacola, #232, conferência) uns 10 q para depois.
  - Encurtar a perna da rua de 58 para cerca de 48 q (`T.leg` do #232), para que o fim não mude.
- **D3. A cliente da esquerda come sem "chamar".**
  - Onde: `film.js:147` e o alvo `a.base − 128` em `art/salao.mjs` (`clientes`).
  - Como: o gesto vai até o prato, por volta de `a.base − 100`, ou sai durante o Pix.
- **D4. Folga no celular.** Cacho em x 192–1248 (8 a 12 px de master de folga de cada lado), ou relógio
  e Cozinha recolhidos em 8 px.
- **D5. Integração (fase 2).**
  - O pôster (q433) e o início do ao vivo (q0) são quadros diferentes. O site tem de usar `abertura.svg`
    como primeiro quadro do ao vivo e `poster.svg` só no modo parado. Sem isso, o filme salta do cacho
    cheio para a linha vazia.
  - O D7 da 1ª crítica (cada etapa da rolagem segura o seu trecho do filme) resolve o descompasso entre o
    texto e o filme no desktop.
- **D6. Da 1ª crítica:**
  - ponto mostarda nas pontas livres;
  - peças da periferia derivando de 3 a 6 px no repouso;
  - o Leo chegando à porta com uma troca de peso.

## O que manter

- A história das 5 etapas e o #232 como segundo pedido, em outra cor.
- A faixa que acende em mostarda dentro do restaurante e em sálvia na rua.
- A dobradiça a partir da linha, na montagem e no fecho; os colchetes que dobram com as janelas.
- O KDS que divide o #128 nas três praças, com os timers rimando no trilho.
- A cena da Porta e a comanda-etiqueta.
- O Rafa com a maquininha junto ao peito o filme inteiro.
- A engenharia: o contrato do ao vivo com 36 camadas, a emenda provada sem o atalho, as zonas limpas.
