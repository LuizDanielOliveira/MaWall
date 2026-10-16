# A jornada do #128 — storyboard (16/10/2026, rodada da 2ª crítica)

Filme da seção `#jornada` do site ("Acompanhe o #128 do salão até a porta."). Lei visual:
`art/login-motion-flat/01-estilo.md`; régua de acabamento: o filme do login. Contrato e
ferramentas: `art/site-motions/README.md`. Medidas da seção: `art/site-motions/00-secoes.md`.
Crítica que motivou esta versão: `CRITICA.md` (nesta pasta).

Master **1440 × 1080** (4:3), fundo **#f3efe7** (o `body` do site, = `PALETTE.marfim`: janela
neutra aqui é papel ou branco, nunca marfim). **16,0 s, 30 fps, 480 quadros**, q 480 ≡ q 0. A fonte
dos números é a tabela `T` de `film.js`; este roteiro foi escrito a partir dela.

## A história (a mesma dos textos ao lado do filme)

O filme conta as 5 etapas que a seção já conta, na ordem e com os mesmos personagens:

| Etapa no site | O que o filme mostra |
|---|---|
| 01 "A noite começa no salão." | a Mesa 12 pede; o #128 nasce na maquininha do garçom Rafa, que leva só ela |
| 02 "Um pedido. Três praças. Um só ritmo." | no KDS o #128 se divide em grelha, fritadeira e bar; cada praça enche o seu tempo |
| 03 "Nada sai do passe pela metade." | os três itens chegam juntos à bandeja; com o último, o sino bate, o aviso vai para a maquininha do Rafa e a bandeja vai à Mesa 12 |
| 04 "A mesa fecha. O giro continua." | Pix na mesa, a mesa é liberada, o caixa do dia sobe e sai o comprovante |
| 05 "Da cozinha até a porta." | outro pedido, o #232 (sálvia), conferido na embalagem no passe, sai com o Leo de moto; a rota anda no mapa junto com a comanda e chega à porta da Marina |

O #128 vai do salão ao caixa; o #232 entra na etapa 5. O conjunto lê "o turno, do salão até a
porta". Os únicos textos são "#128", "#232" (glifos desenhados em caminho) e o relógio.

## A ideia visual

- **A linha do pedido é a protagonista.** Uma faixa de 20 px (pedra, contorno carvão) atravessa o
  quadro. Em cima fica o restaurante (Salão, a tela do garçom, KDS, Cozinha); embaixo, Caixa e a rua
  (Porta, Mapa, Moto). Na ponta esquerda fica o relógio do turno; na direita, o passe. A faixa
  **acende por dentro atrás de cada comanda**: mostarda para o #128 (o restaurante) e sálvia para o
  #232 (a rua). Os ramais das estações visitadas acendem na mesma cor, e o nó ganha o ponto "feito".
- **A linha abre o restaurante.** No q 0 há só a linha, os nós, o relógio e a constelação de peças.
  Uma luz mostarda (a ficha do login) sai do relógio e corre a faixa, acendendo-a; cada janela
  desdobra quando a luz passa pelo seu ponto da linha, como um livro pop-up: as de cima presas à borda de baixo, as
  de baixo à de cima, o passe à esquerda. O conteúdo vem junto (escala com a página). No fim, dobram
  de volta na mesma ordem e a faixa esvazia rumo ao relógio. As peças decorativas viajam com as suas
  janelas, da órbita da linha até a periferia, como as do login.
- **O colchete terracota da marca marca a estação ativa:** um L no canto externo da janela (TL e BR a
  100 %, TR e BL a 72 %, como os cantos do RestaurantOsMark), com o canto da janela arredondado (r 14).
  Ele cresce quando a comanda encaixa, engorda no clique e recolhe quando ela sai. No "entregue",
  os oito colchetes batem em cascata, na ordem da viagem, com a faixa e os nós pulsando.

## Composição (px do master)

```
 y  60                                   ┌─── COZINHA (praças) ──┐ TR
 y  72 TL┌──── SALÃO (Mesa 12) ─────┐       │ grelha · frit. · bar  │
 y 228   │ Rafa atrás da mesa,       │ TL┌─ KDS ──┤ trilho c/ 3 timers   │
 y 348   │ 2 clientes, luminária     ├MAQ┤ 3 col. │                      │
 y 444   │                           │   │        └──────┬───────────────┤
 y 468   └───────────────────────────┴─●─┴────●──┘      │  PASSE        │
 y 540  (◷)══════════════ faixa (20 px) ═══════════════════● (ponta)    │ BR
 y 612 ┌─●─ CAIXA ─┬──●── PORTA ──┬─────●─ MAPA ──┬─●──── MOTO ────┐──┘
       │ gráfico    │  Marina, Leo │ rota + pino    │ Leo na moto  BR│ y 816
 y 876 BL──────────┘              │             BR└─────────────────┘
 y 924                             │  (porta até y 1008)   BL
       x 192        408           672             948          1236  1256
```

| Janela | Retângulo (x, y, w × h) | Fundo | Dobradiça | Colchete |
|---|---|---|---|---|
| Salão (Mesa 12) | 196, 72, 344 × 396 | terracota100 / chão terracota200 | baixo | TL |
| MAQ (a tela do Rafa, ladrilho) | 540, 348, 120 × 120 | pedra | baixo | — |
| KDS | 660, 228, 252 × 240 | mostarda100 / bancada mostarda200 | baixo | TL (72 %) |
| Cozinha (3 praças) | 912, 60, 340 × 384 | mostarda100 / mostarda200 | baixo | TR (72 %) |
| Passe | 1068, 444, 184 × 192 | branco / balcão pedra | esquerda | BR |
| Moto | 948, 636, 288 × 180 | salvia100 / rua salvia200 | cima | BR |
| Mapa | 672, 612, 276 × 312 | salvia100 | cima | BR |
| Porta (Marina) | 408, 612, 264 × 396 | terracota100 / calçada pedra | cima | BL (72 %) |
| Caixa | 196, 612, 212 × 264 | branco / balcão pedra | cima | BL (72 %) |
| Relógio | centro (232, 540), r 42 | aro mostarda200, setor mostarda | — | — |

- **Faixa:** y 540, de x 274 (o relógio) a x 1068 (o passe). Trilha acesa: 14 px por dentro.
- **Nós de porta** (r 10, branco): MAQ (600, 468), KDS (786, 468), passe (1068, 540, ponta), Caixa
  (336, 612), Porta (504, 612), Mapa (860, 612), Moto (1000, 636). Ramais finos até a faixa.
- **Comandas:** 120 × 48, glifo de 19 px com traço 3,4 (10,3 px CSS no desktop, 6,2 no celular). O
  #128 é terracota-viva (#e4502a, a ficha do login); o #232 é sálvia escura. Encaixam 8 px por
  dentro da borda da janela, cobrindo o nó.
- **Faixa sempre visível** (x 180–1260, y 9–1071): o cacho mora em x 190–1252, y 60–1008 (8–16 px de
  folga no recorte do celular). Fora dela só decoração.
- **Zonas calmas:** as laterais que o celular corta (x < 168 e x > 1272): nada mexe lá.
- **Cores:** o restaurante quente (terracota, mostarda), a rua fria (sálvia), a casa quente de novo.
  Terracota-vivo só onde o #128 está (a comanda, o cartão no KDS e na MAQ). Terracota cheio só nos
  colchetes (a marca).

## Elenco

- **Rafa** (garçom do login: camisa branca, avental carvão, coque), de pé atrás da mesa. **Só com a
  maquininha** (regra do dono): a mão de trás a segura à frente do peito; a da frente toca a tela,
  recebe a bandeja e a pousa na mesa; no Pix, ele estende a maquininha para a cliente.
- **As clientes da Mesa 12**: à esquerda, camiseta terracota e coque (come depois que a comida
  chega); à direita, camiseta sálvia e rabo de cavalo (pede, e paga com o celular).
- **Cozinheiro** (dólmã, touca, avental terracota) na grelha, com a espátula. O braço de trás fica
  em repouso: o defeito da "pena" saindo da touca saiu.
- **Leo** (entregador: capacete mostarda, jaqueta terracota, baú terracota900), na moto e a pé.
- **Marina** (cachos, camiseta mostarda, calça sálvia escura), na porta.

## Folha de tempo

| # | Quadro | Tempo (s) | q | Ação principal | Secundárias |
|---|---|---|---|---|---|
| 1 | **Abertura** | 0,00–0,47 | 0–13 | (parado) a linha, os nós, o relógio às 20:00 e a constelação | — |
| 2 | A linha abre o restaurante | 0,47–1,67 | 14–50 | a luz sai do relógio e corre a faixa (q 18–32); cada janela desdobra quando ela passa (18 q, `mover`): Caixa, Salão, Porta, MAQ, KDS, Mapa, Cozinha, Moto, Passe | a faixa acende em mostarda claro e apaga; as peças viajam da órbita para a periferia |
| 3 | **1 Salão** | 1,80–3,07 | 54–92 | a cliente ergue a mão; o Rafa toca a maquininha; a MAQ rola para o cartão vivo e o #128 nasce no nó; a luva aperta o verde e a tela vira ✓ | luminária balança; colchete do Salão |
| 4 | Para a cozinha | 3,07–3,47 | 92–104 | a comanda corre de 600 a 786 e encaixa sob o KDS | a faixa acende em mostarda atrás dela |
| 5 | **2 Cozinha** | 3,47–6,00 | 104–180 | o cartão sobe no KDS e se divide nas três colunas; cada pedaço enche o seu tempo: bar (q 142), fritadeira (156), grelha (168) | as praças trabalham: burgers virando, cesto no óleo, copo enchendo; timers no trilho viram ✓ |
| 6 | Para o passe | 5,87–6,33 | 176–190 | a comanda corre até a ponta da linha | os pedaços saem do KDS pela direita |
| 7 | **3 Passe** | 6,33–7,27 | 190–218 | bebidas, fritas e burgers chegam à bandeja nessa ordem; o sino bate | a MAQ mostra o aviso (sino na tela mostarda) |
| 8 | A bandeja vai à Mesa 12 | 7,13–8,53 | 214–256 | a comanda volta ao nó da MAQ; a bandeja sai do passe, entra no Salão e chega à mão do Rafa no mesmo quadro em que ela termina de subir (uma bandeja só); pousa na mesa | — |
| 9 | **4 Caixa** | 8,33–9,93 | 250–298 | a MAQ rola para o QR; sobre a mesa, abaixo dos rostos, o Rafa estende a maquininha e a cliente encosta o celular nela; a tela vira ✓; a comanda desce ao Caixa: a barra do dia sobe, a Mesa 12 fica sálvia, sai o comprovante; ✓ no #128 | a plaquinha da mesa fica sálvia |
| 10 | **5 Delivery: conferência** | 10,00–11,33 | 300–340 | a sacola sobe no passe, o #232 nasce na ponta da linha, a conferência marca três ✓ e a etiqueta sálvia cola; a sacola desce para a rua | — |
| 11 | A rota anda com a comanda | 11,20–12,80 | 336–384 | o #232 vai do passe à porta numa perna só (48 q); a moto parte e a rota se desenha no mapa no mesmo passo; o pino cai quando a comanda chega | a faixa acende em sálvia; colchetes da Moto e do Mapa |
| 12 | **Na porta** | 12,80–14,20 | 384–426 | o Leo desce da moto e aparece na porta, a porta abre, a sacola passa de mão; ✓ no #232; a Marina abraça a sacola e o Leo acena | rota e pino esfriam |
| 13 | **A batida** | 13,93–14,43 | 418–433 | os 8 colchetes batem em cascata, as comandas estufam, a faixa e os nós pulsam | — (q 433 é o **pôster do modo parado**) |
| 14 | O restaurante dobra de volta | 14,47–15,47 | 434–464 | a luz volta do passe ao relógio (q 434–454); as janelas dobram atrás dela (14 q, `mover`), as comandas somem nos nós e a faixa esvazia no passo da luz; o setor do relógio recolhe | as peças voltam à órbita |
| 15 | **Emenda** | 15,60–16,00 | 468–479 | parado, idêntico ao q 0 | — |

### Quadro a quadro

1. **Abertura (q 0–13).** A linha do pedido apagada (pedra) com os 7 nós e os ramais, o relógio às
   20:00 com o setor vazio e sete peças em órbita (barras com tampa, hachura, quadrados chapado,
   carvão e vazado). É o START_FRAME do ao vivo: 4,4 KiB de SVG.
2. **A linha abre o restaurante (q 14–50).** A luz nasce no relógio (q 14–20, o relógio dá um tique) e
   corre a faixa de x 274 a 1068 (q 18–32, `mover`), deixando-a mostarda clara (apaga em q 34–56). Cada
   janela desdobra em 18 q (`mover`) quando a luz passa pelo seu ponto: Caixa (q 21,6), Salão (23),
   Porta (23,9), MAQ (24,6), KDS (25,7), Mapa (26,3), Cozinha (27,1), Moto (28,2), Passe (32). Os nós
   pulsam quando a luz passa. Cada peça decorativa viaja com a sua janela.
3. **1 Salão (q 54–92).** A luminária balança (50–120); a cliente da direita ergue a mão (54–64); o Rafa leva a mão à tela (66–72);
   a MAQ rola do repouso para o cartão vivo (70–76) e o #128 nasce no nó da MAQ (76–84, curva
   `ponto`); a luva aperta o verde (76–90) e a MAQ rola para o ✓ de enviado (82–88). O relógio começa
   a encher o setor.
4. **Para a cozinha (q 92–104).** Uma curva `mover` só: desce o ramal, corre, sobe e encaixa sob o KDS
   com clique e contorno que se abre.
5. **2 Cozinha (q 104–180).** O cartão sobe por baixo da tela (106–114) e se divide nas três colunas
   (116–124). Os tempos: bar 124–142, fritadeira 124–156, grelha 124–168; pronto, o pedaço fica
   sálvia com ✓. Na Cozinha: a espátula vira os dois burgers (126–138, 146–158), o cesto desce no
   óleo (116–122) e sobe (154–160), o copo enche (124–142), e no trilho os timers enchem nos mesmos
   tempos. Os três saem do KDS pela direita (172–180). O "ao vivo" do KDS pisca só aqui.
6. **Para o passe (q 176–190).** A comanda corre até a ponta da linha.
7. **3 Passe (q 190–218).** Os itens descem para a bandeja na ordem em que ficaram prontos: bebidas
   (186–192), fritas (189–195), burgers (192–198); o sino bate (198–214); a MAQ rola para o aviso
   (200–206). A bandeja sai pela esquerda (208–218).
8. **A bandeja vai à Mesa 12 (q 214–256).** A comanda volta ao nó da MAQ (214–234). No Salão a
   bandeja entra pela direita (222–234) enquanto o Rafa ergue a mão (224–234): as duas se encontram em
   q 234, e só então a bandeja passa à mão (nunca há duas bandejas). Pousa na mesa (236–248).
9. **4 Caixa (q 250–298).** A MAQ rola para o QR (250–256); o Rafa estende a maquininha baixa, sobre o
   tampo (250–260), e a cliente encosta o celular nela na altura do peito (256–266): a troca fica
   abaixo dos rostos; a MAQ rola para o ✓ de pago (266–272). A comanda desce ao Caixa (268–282): a
   barra do dia sobe (284–296), a Mesa 12 fica sálvia no mapa das mesas e na plaquinha (284–292), o
   comprovante sai com ✓ (286–298); ✓ no canhoto do #128 (288–294). A cliente da esquerda come depois
   (304–322), com a mão até o prato.
10. **5 Delivery: conferência (q 300–342).** Começa depois de o Caixa terminar. No passe, a sacola sobe
    atrás do balcão (300–310), o #232 nasce na ponta da linha (308–316), a conferência marca três ✓ na
    etiqueta de papel (316–328), a etiqueta sálvia (o bilhete em miniatura) cola na sacola (328–334) e
    a sacola desce para a rua (334–342); a etiqueta aparece no baú da moto (342–348).
11. **A rota anda com a comanda (q 336–384).** O #232 vai da ponta da linha até a Porta numa perna
    só de 48 q; a moto parte (336–344), a rua corre devagar e freia quando ele chega (372–384); a
    rota se desenha no mapa com a mesma curva da comanda, com a ficha do login como cabeça; o pino
    cai na casa (376–384). Os ramais da Moto e do Mapa acendem quando a comanda passa por eles.
12. **Na porta (q 384–426).** O Leo some da moto pela esquerda (384–394) e entra na Porta pela
    direita (390–400); a porta abre (394–402); as mãos se encontram e a sacola troca de mão no meio
    do gesto (402–416); ✓ mostarda no #232 (410–416); a Marina abraça a sacola e o Leo acena
    (416–426); a rota e o pino esfriam (412–420).
13. **A batida (q 418–433).** Colchetes em cascata (Salão, KDS, Cozinha, Passe, Caixa, Moto, Mapa,
    Porta; 1 q entre eles, crescem em 4 q e engordam 8 px), as duas comandas estufam 12 %, a faixa
    engorda 70 % e os nós 20 %. **q 433 é o pôster do modo parado** (`POSTER`): o cacho inteiro, as
    duas comandas concluídas, a faixa acesa, os colchetes.
14. **O restaurante dobra de volta (q 434–464).** A luz renasce na ponta da linha e volta ao relógio
    (434–454); as janelas dobram atrás dela, 14 q cada (`mover`): Passe (434) … Caixa (446,8); as
    comandas encolhem com as janelas em que estão; a faixa esvazia no passo da luz; os pontos "feito"
    somem; o setor do relógio recolhe até 20:00 (434–466) e o relógio dá um tique quando a luz chega.
15. **Emenda (q 468–479).** Idêntico ao q 0 (sem o atalho, `buildFilm({ raw: true })` chega lá
    sozinho em q 468; o validate prova).

## A emenda do laço

Nada precisa "voltar" por um caminho escondido: o restaurante dobra de volta para a linha e o
estado das cenas reinicia com as janelas dobradas. De q 468 a q 479 e de q 0 a q 13 o quadro é a
abertura parada: 26 quadros iguais (0,87 s), como no login.

## Contrato do ao vivo

37 camadas estáveis: a faixa, os ramais, as 9 janelas, as 7 peças, os 7 nós, os 8 colchetes, o
relógio, a luz e as 2 comandas. Janela dobrada não desenha nem registra recortes. Recortes pelo contexto da
camada (`ctx.clip*`); SVG só com tags e atributos entre aspas duplas.

## O que mudou da versão anterior (rodada da crítica)

A versão anterior (nota 5/10 em `CRITICA.md`) mandava o pedido da Mesa 12 de moto para a casa de
outra pessoa, não tinha abertura nem fechamento, e as ações eram pequenas demais na escala da
seção. Mudou: a história segue as 5 etapas do site (com o #232 no delivery); a linha virou faixa com
trilha acesa; o restaurante abre e fecha a partir dela; colchetes terracota na estação ativa e na
batida; comanda de 84 × 34 para 120 × 48; bonecos de cabeça 22 para 25; cacho de y 144–936 para
y 60–1008; o pico de energia do miolo passou da rua para a batida; o braço do cozinheiro foi
corrigido; relógio com setor de tempo decorrido; "ao vivo" do KDS só na estação ativa; mapa 3 × 3
mais leve com rota mais grossa; a sacola do passe com conferência em vez da etiquetadora.

## Rodada da 2ª crítica (CRITICA-2.md, 7,5/10)

Uma bandeja só (a mão sobe enquanto ela voa e a bandeja passa à mão só quando o voo termina); o Pix
sobre a mesa, abaixo dos rostos; a luz que sai do relógio e abre cada janela ao passar (montagem em
um segundo, 18 q por janela, `mover`), e o caminho inverso no fecho; o fim do Caixa separado do
nascimento do #232 (o delivery começa 10 q depois e a perna da rua encurtou de 58 para 48 q, com o
mesmo fim); a cliente da esquerda come com a mão até o prato, depois do Pix; colchete ativo mais
longo e mais grosso (14 px); cacho recolhido para x 190–1252.
