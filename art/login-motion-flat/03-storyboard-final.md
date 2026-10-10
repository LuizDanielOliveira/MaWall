# 03 — Storyboard final: a marca vira a operação

> **SUPERADO NO MAPA DE TEMPO E EM TRÊS MECÂNICAS (revisão 09/10/2026, painel crítico).** A
> história, as estações, a rosca e a gramática continuam valendo; os números deste documento
> **não** são mais as deixas do filme. Fonte única de tempo: a tabela `T` de `src/film.js`
> (**16,0 s = 480 quadros, q 480 ≡ q 0**, pôster em q 0–13 e q 468–479). Mudou:
> 1. **Sem ladrilhos** (§ Q03/Q04/Q14): cada bloco é um painel com dobradiça que o L puxa
>    aberto e empurra de volta (a máscara vai do canto de dentro do bloco até o canto do L,
>    com o arco r 48 do L). Os 138 ladrilhos, as linhas internas e o "tapete enrolado" saíram.
> 2. **Pôster** (§ Q01): sem as 4 tampas; a marca com uma constelação assimétrica de peças
>    (hachura, quadrado carvão, barra com tampa, aba sálvia, quadrado mostarda, quadrado
>    vazado) e duas pessoas olhando a marca (a gerente aponta; uma cliente em cadeira de rodas).
>    As peças viajam com os blocos até a periferia do cacho. Pôster alternativo para o modo
>    leve: q 380 (`review/poster-climax.png`).
> 3. **Celular** (§ zonas): recorte de largura inteira 1440×960 em y 8 (`style.js
>    FRAME.mobileCrop`), medido por `review/mobile.mjs`; os recortes 720×480 abaixo estão
>    superados.
> O resto das mudanças (ficha r 14 com halo, nós r 17, colchetes de 16 px, rosca que infla do
> anel fino, segmento "pronto" aceso em branco, rebobinar sequencial) está no cabeçalho de
> `src/film.js` e no README.

Data: 09/10/2026. Diretor responsável: este documento funde `02-storyboard-modular.md` e
`02-storyboard-jornada.md` e é o roteiro **executável** do animatic e do render. A lei visual
continua em `01-estilo.md`. Os números vivem em `src/style.js` (tokens, já atualizados) e em
`src/layout-final.mjs` (geometria desta fusão: grade, blocos, janelas, rosca, nós, tampas e o
gerador do canto L ↔ colchete). As pranchas desta etapa estão em `prancha/03-*.png`, geradas por
`node src/prancha-final.mjs`. Elas são esboço de **composição**: as cenas são marcadores, não a arte.

- Master **1440×1440, 30 fps, 17,0 s = 510 quadros (q 0–509)**, loop sem corte (**q 509 ≡ q 0**).
- Tempo escrito em segundos (vírgula) e quadros (`q`), com q = arredondar(s × 30).
- Curvas pelos nomes de `EASE_CURVES`: `entrar`, `sair`, `mover`, `desenhar`, `girar`, `ponto`, `linear`.

## 1. Julgamento dos dois storyboards

Notas de 0 a 10, dadas depois de montar as duas composições em prancha e vê-las no tamanho do
painel do login (1440×900, painel de 950 px).

| Critério | Modular | Jornada | Final (fusão) |
|---|---|---|---|
| Encanto / "uau" | **9**: a marca puxa a grade e, montada, é a própria logo feita de janelas | 7: o mostrador abrindo é bonito, mas as janelas chegam uma a uma e o cacho só fica completo no fim | 9 |
| Fidelidade ao estilo da referência | **9**: mosaico com borda compartilhada, ladrilhos em onda, dente, cubo que rola, abas | 6: quatro janelas soltas com vão, perto de um infográfico; falta o mosaico | 9 |
| A logo como protagonista | 9 | 8: a marca aberta fica muito tempo na tela | **10**: o canto do bloco é o contorno exato do L e o colchete é o L esvaziado |
| Clareza da história do sistema | 6: a ficha entra e sai de quatro raios e de um trecho ortogonal; o segmento acende do ponto de toque | **9**: um único ponto vivo, rosca como barra de progresso, estação dormindo → ativa → feita, plaquinha da mesa | 8 |
| Calma atrás do formulário | 6: a grade ocupa 73 % da largura e há 2 micro-laços contínuos | 7: uma estação fala por vez, mas há movimento estrutural grande durante 75 % do laço | 8 |
| Emenda do loop | 9 | 9 | 9 |
| Viabilidade | 6: 12 janelas, 7 pessoas e o sistema de ladrilhos | 7 | 7 |
| **Soma (70)** | **54** | **53** | **60** |

**Escolha: a base é o Modular** (composição, gramática da referência e logo protagonista). Por
cima dela entram **as regras narrativas da Jornada**, que resolvem o ponto fraco do Modular, a
clareza. Mudanças de diretor, conferidas em prancha:

1. **Escala da grade 0,89 (m = 48 em vez de 54).** A grade passa de 73 % para 65 % da largura
   (x 301–1240), igual à densidade da referência (55–65 %). Ganha papel em volta do título e
   folga nas zonas calmas. Bônus: 48 px = 6 unidades da marca. Comparação lado a lado em
   `prancha/03-login-m48-climax.png` × `03-login-m54-climax.png`. Em m = 54 a barra sob a Entrega
   já encostava nos figurantes.
2. **O canto do bloco é o contorno do L.** Raio do canto-memória 48 px (o raio externo do L na
   escala 8), braços do colchete com o comprimento exato do L (104 × 96/104 px). A morfose só
   **esvazia** o L: o contorno externo nunca muda, só a borda interna anda (k de 8 → 1,125
   unidade). O ladrilho do canto já nasce como quarto de disco de r 48 = m. Verificado: em k = 8
   o gerador `cantoPath` reproduz os 4 paths do `BrandMark.tsx` ponto a ponto
   (`prancha/03-morfose.png`).
3. **A rosca é o anel da marca, que só engorda.** r 70–114, centro do traço em r 92 (o raio do
   anel). Não muda de raio, só de espessura (12 → 44). A ficha anda nesse mesmo r 92.
4. **Da Jornada:** o pedido **nasce do ponto** (pessoas no centro) e **volta para dentro dele**;
   o anel é **barra de progresso** (o rastro aceso vai exatamente até a ficha e só anda no
   sentido horário); o **vivo `#e4502a` é só do pedido** (por isso "pronto" aceso passa a
   `terracota900`); **uma estação fala por vez** (micro-laço só na ativa); a **plaquinha da mesa**
   em S2 ecoa o estado (terracota → mostarda → sálvia); a batida final pulsa o ponto e os 4
   colchetes nos mesmos quadros.
5. **Caminho da ficha simplificado.** Ela vive no trilho r 92 e só anda no sentido horário. Em
   cada estação dá um **salto curto pelo raio** (112 px) até o **nó de porta** e encaixa nele com
   um "clique". A exceção é a Cozinha, que ela **atravessa**: entra pelo nó de −45° e sai pelo
   passe (C3), pelo conector ortogonal, até 0°. Fora isso não há mergulho dentro de janela.
6. **Sem a respiração dos blocos** do Modular (risco de ler como engasgo), substituída pela
   batida da Jornada. **Sem micro-laços contínuos**: vapor, rua e luminária só se mexem quando a
   estação está ativa.
7. **Estado "feito" sem checks.** O nó de porta vira um disco sálvia quando a ficha sai. O único
   check do filme é o do pagamento (K2).

## 2. A composição montada

Prancha: `prancha/03-montado-climax.png` (tudo aceso), `03-montado-meio.png` (passo COZINHA) e
`03-montado-zonas.png` (zonas calmas, faixa sempre visível e recorte mobile).

### 2.1 Grade e blocos (m = 48, ancorada em (760, 650))

Linhas: x = 712 − 48k (esquerda) e 808 + 48k (direita); y = 602 − 48k (alto) e 698 + 48k (baixo).
O canal em cruz mede 96 px (x 712–808 / y 602–698). Cada bloco é um L grosso com o **dente**
(2×2 m, vazio) voltado para a rosca.

| Bloco (canto, opac.) | Retângulo | Dente vazio | Canto externo (colchete, r 48) | Nó de porta `nd.*` | Ladrilhos |
|---|---|---|---|---|---|
| Salão (TL, 1) | x 328–712 · y 362–602 | 616–712 × 506–602 | (328, 362) | (616, 506) a −135° | 36 |
| Cozinha (TR, .72) | x 808–1192 · y 362–602 | 808–904 × 506–602 | (1192, 362) | (904, 506) a −45° | 36 |
| Entrega (BR, 1) | x 808–1240 · y 698–986 | 808–904 × 698–794 | (1240, 986) | (904, 794) a 45° | 50 |
| Caixa (BL, .72) | x 472–712 · y 698–890 | 616–712 × 698–794 | (472, 890) | (616, 794) a 135° | 16 |

Total: **138 ladrilhos de 48 px**. Os 4 nós ficam a r 203,6 do centro. O canto da caixa do L na
marca, por exemplo (624, 514), fica a 11 px do nó do seu bloco (616, 506): o L parte praticamente
do nó. A folga
mínima entre a rosca (r 114) e uma janela é de 37,8 px (cantos de S3, S2, C1, C3, E2, E5, K2).

### 2.2 Janelas (◆ = porta, encostada no dente; é por onde o pedido entra)

| Id | Retângulo (px) | Tamanho | Fundo / chão | O que mostra |
|---|---|---|---|---|
| `jn.S1` | 328–520 × 362–602 | 192×240 | `terracota100` / `terracota200` 38 px | garçom com bandeja, cliente sentado, mesa de dois, luminária. Canto TL r 48 + colchete |
| `jn.S2` | 520–712 × 362–506 | 192×144 | `marfim` | mapa do salão de cima: 4 mesas, 8 cadeiras, ponto de status |
| `jn.S3` ◆ | 520–616 × 506–602 | 96×96 | `branco` | tablet do garçom |
| `jn.C1` | 808–1000 × 362–506 | 192×144 | `mostarda100` | tela do KDS: 2 cartões e 1 vaga |
| `jn.C2` | 1000–1192 × 362–602 | 192×240 | `mostarda100` / `mostarda200` 38 px | cozinheiro(a), fogão, panela, coifa, chama, vapor. Canto TR r 48 + colchete |
| `jn.C3` ◆ | 904–1000 × 506–602 | 96×96 | `mostarda200` | cubo: timer (face A) → sino do passe (face B) |
| `jn.E1` | 1000–1240 × 698–986 | 240×288 | `salvia100` | mapa de quarteirões, casa, rota, pino. Canto BR r 48 + colchete |
| `jn.E2` ◆ | 904–1000 × 698–842 | 96×144 | `salvia200` | celular com a notificação do pedido |
| `jn.E5` | 808–904 × 794–842 | 96×48 | `branco` | etiqueta de entrega (lacre + hachura que se imprime) |
| `jn.E4` | 808–1000 × 842–986 | 192×144 | `salvia100` / rua `salvia200` 23 px | motoboy de perfil na moto |
| `jn.K1` | 472–616 × 698–890 | 144×192 | `branco` / balcão `pedra` 31 px | maquininha, mão com cartão, arcos de aproximação. Canto BL r 48 + colchete |
| `jn.K2` ◆ | 616–712 × 794–890 | 96×96 | `pedra` | cubo: QR do Pix (face A) → comprovante com check (face B) |

Regra das cenas: **o que acontece mora perto do centro** (portas e metades internas). **Nada
essencial sob o colchete nem sob o arco r 48** (TL: faixa de 9 px em x 0–104 do topo e y 0–96 da
esquerda da janela; idem espelhado nos outros cantos).

### 2.3 Centro, ligações, decoração e gente

- **Rosca** `ro.*`: r 70–114, 5 segmentos de `RING.segments` com vãos de 4° e contorno carvão
  2,25. Chega `terracota100 → terracota`, cozinha `mostarda100 → mostarda`, pronto
  `terracota200 → terracota900`, entregue `salvia100 → salvia`, pago `pedra → salvia800`.
  **Ponto** `mk.dot` r 44 `terracota`.
- **Rastro** `ro.trail`: o preenchimento aceso de cada segmento recortado entre −170° e θ (ângulo
  do rastro), com a borda de ataque radial. θ segue a ficha quando ela está no trilho e para
  quando ela salta.
- **Ficha** `fi`: r 11, `terracota500`, contorno carvão 2,25, ponto branco r 3,5. Trilho r 92.
- **Nó de porta** `nd.salao|cozinha|entrega|caixa`: r 13, contorno carvão 2,25. Estados:
  `vazio` (branco) → `encaixado` (a ficha dentro, com 1 px de branco em volta) → `feito`
  (disco `salvia`).
- **Nó da rosca** `nr.-135|-45|0|45|135`: r 6, branco, contorno carvão 55 % 1,5, na borda r 114.
- **Raios** `tr.*`: conector carvão 40 % 1,5 px, de `nr` até `nd`, sempre radiais (cerca de 70 px
  visíveis).
- **Conector do pronto** `cx.pronto`: (874, 650) → (952, 650) → (952, 602), com nó `marfim` r 6
  `nq.pronto` na quebra (952, 650). Termina na base de C3.
- **Pontas livres** `pl.*` (conector + ponto `mostarda` r 6,5): `pl.s2` (664, 362) → (664, 322);
  `pl.c2` (1192, 398) → (1228, 398); `pl.e4` (856, 986) → (856, 1022).
- **Tampas do canal em cruz** `tp.*` (o filme inteiro, inclusive o pôster, **nunca se mexem**):
  `tp.topo` barra `terracota200` 712–784 × 326–350 + tampa `carvao` 784–808, com 2 **chevrons
  fechados** `tp.chev1|2` (11×14, branco com contorno carvão 1,5; é a única seta do filme:
  Recebe → Conecta); `tp.esq` quadrado `terracota200` 328–364 × 632–668; `tp.dir` quadrado
  `mostarda` 1204–1240 × 632–668; `tp.baixo` barra `terracota200` 712–784 × 900–918 + tampa
  `terracota` 784–808, encostada na borda de E4.
- **Abas** `ab.*` (presas aos blocos): `ab.s1` hachura 27×90 em x 301–328 · y 434–524 (12 listras
  carvão 1,5); `ab.c2` aba `salvia` 27×81 + tampa `salvia800` 27×27 em x 1192–1219 · y 452–560;
  `ab.e1` barra `terracota200` 180×27 + tampa `terracota` 27×27 em x 1033–1240 · y 986–1013.
- **Figurantes** (H 13, cerca de 105 px): chão direito `fg.chaoDir` x 1060–1300 · y 1150, com
  `fg.gerente` em x 1150 e `fg.cliente` em x 1222; chão esquerdo `fg.chaoEsq` x 360–472 · y 890,
  que prolonga o balcão do Caixa, com `fg.clienteCaixa` em x 410.
- **Zonas** conferidas em `03-montado-zonas.png`. Marca (x 0–420 · y 0–250), pausar
  (x 1280–1440 · y 0–250) e texto (x 0–800 · y 980–1440) ficam **só com papel o filme inteiro**.
  Tudo mora na faixa sempre visível (x 190–1310 · y 290–1200).

### 2.4 Ordem de camadas (de baixo para cima)

papel → raios, conector do pronto e pontas livres → abas → ladrilhos/janelas (fundo, conteúdo
recortado, moldura) → colchetes/L → rosca (base, rastro, contornos) → ponto → nós (`nr`, `nq`,
`nd`) → ficha → figurantes e chãos. Exceções da ficha: no nascimento e no mergulho ela fica **sob
o ponto** (máscara = disco r 44); na travessia da Cozinha fica **sob C3** (máscara = retângulo de
C3). O L em viagem fica sempre **acima** dos ladrilhos.

## 3. Mapa de tempo

| Quadro | Tempo (s) | q | Ação principal |
|---|---|---|---|
| Q01 | 0,00–0,70 | 0–20 | pôster parado |
| Q02 | 0,70–1,20 | 21–35 | despertar: o anel respira; nós e trilhos |
| Q03 | 1,20–2,60 | 36–77 | **a marca puxa a grade**: os L viajam e esvaziam; os ladrilhos pousam |
| Q04 | 2,60–3,20 | 78–95 | **a grade vira janelas** |
| Q05 | 3,20–4,40 | 96–131 | **o anel vira rosca**; as cenas entram |
| Q06 | 4,40–4,80 | 132–143 | ligações, abas e gente |
| Q07 | 4,80–6,33 | 144–189 | pedido **CHEGA**: nasce do ponto e o Salão recebe |
| Q08 | 6,33–8,20 | 190–245 | **COZINHA**: o KDS recebe e o preparo corre |
| Q09 | 8,20–9,40 | 246–281 | **PRONTO**: o sino do passe; a ficha sai pelo passe |
| Q10 | 9,40–10,80 | 282–323 | **ENTREGUE**: notificação, rota, pino; a bandeja pousa |
| Q11 | 10,80–12,93 | 324–387 | **PAGO**: cartão na maquininha; Pix vira comprovante |
| Q12 | 12,93–14,60 | 388–437 | **volta às pessoas, mesmo ritmo**: rosca completa, mergulho, batida |
| Q13 | 14,60–15,60 | 438–467 | rebobinar: o progresso rearma, a rosca vira anel, as janelas viram ladrilhos |
| Q14 | 15,60–17,00 | 468–509 | **a grade se enrola de volta na marca**; repouso q 504–509 ≡ q 0 |

Arco: montagem 4,1 s (q 21–143) · pedido 9,8 s (q 144–437) · desmontagem 2,2 s (q 438–503) ·
repouso na emenda 0,9 s (q 504–509 + q 0–20 = 27 quadros imóveis).
Atos com as frases do login: **Recebe** q 144–189 · **Conecta** q 190–281 · **Cuida** q 282–437.

## 4. Quadros

Cada linha: `id` — o que faz — quadros — curva. "Clique" = escala do nó 1 → 1,12 → 1 (`ponto`, 4 q).

### Q01 · Pôster — 0,00–0,70 s · q 0–20

- A marca em (760, 650): os 4 cantos `mk.tl|tr|br|bl` (paths exatos, `cantoPath(c, 8, …)`,
  opacidade 1/.72/1/.72), `mk.dot` r 44 e `mk.ring` r 92 com traço 12 `terracota` a 25 %. Em
  volta, só as 4 tampas `tp.*`, com os chevrons brancos.
- Nada se move. É o quadro do modo leve do Mac (`prancha/03-poster.png`, e no login
  `03-login-poster.png`) e é idêntico a q 504–509.

### Q02 · Despertar — 0,70–1,20 s · q 21–35

- `mk.ring` respira 1 → 1,04 → 1: q 21–36, `mover`, pico em q 28, fecha exatamente em 1.
- `nd.*` surgem `vazio` no sentido horário: TL q 22, TR q 24, BR q 26, BL q 28 (`ponto` 6 q).
- `tr.*` se desenham do nó até o anel (r 98), 2 q depois do nó: TL q 24–33, TR q 26–35,
  BR q 28–37, BL q 30–39 (`desenhar` 9 q). Ficam quase todos atrás dos L: só aparecem uns 18 px
  entre o nó e o arco do L, como dicas.

### Q03 · A marca puxa a grade — 1,20–2,60 s · q 36–77

- **Viagem dos L** (`mover`), translação reta do canto externo da marca até o canto externo do
  bloco: `mk.tl` (624, 514) → (328, 362) em q 36–57; `mk.tr` (896, 514) → (1192, 362) em
  q 41–62; `mk.br` (896, 786) → (1240, 986) em q 46–70; `mk.bl` (624, 786) → (472, 890) em
  q 51–66.
- **Esvaziar** (k, espessura do braço em unidades da marca): k = 8 (L intacto, ainda é a logo)
  até 40 % da viagem; de 40 % a 100 %, k = 8 → 1,125 (`entrar`). O contorno externo, o raio 48
  e a opacidade não mudam. Chega como colchete de 9 px.
- **Ladrilhos** `ld.<janela>.<i>,<j>`: cada um nasce quando a projeção do canto externo do L
  (na direção da viagem) passa pelo centro dele. Nunca aparece à frente do L. Cresce como
  dobradiça a partir do canto voltado para o nó, com o eixo horizontal 2 q antes do vertical
  (`entrar` 9 q). Já nasce com o **fundo da sua janela** (`WINDOW_FILL`). Linha de ladrilho:
  carvão **40 %**, 1,5 px (mais leve que a moldura de janela, para não parecer planilha). O
  ladrilho do canto externo nasce como **quarto de disco r 48**, por último, quando o colchete
  pousa nele.
- O último ladrilho de cada bloco pousa até 3 q depois do seu L. O último de todos (Entrega)
  pousa em q 73. **q 73–77: as 4 grades completas ficam paradas 5 q** (`prancha/03-ladrilhos.png`).

### Q04 · A grade vira janelas — 2,60–3,20 s · q 78–95

- As linhas internas de cada janela se apagam do meio para as pontas (`desenhar` invertido, 8 q).
  A onda sai do nó para fora, a 1 q por módulo: Salão começa em q 78, Cozinha em q 80, Entrega
  em q 82, Caixa em q 84. Tudo termina por volta de q 94.
- As bordas que sobram (as molduras das 12 janelas) sobem de carvão 40 % para **55 %**
  (q 84–95, `entrar`). Sobra um mosaico de borda compartilhada, colorido e vazio.

### Q05 · O anel vira rosca; as cenas entram — 3,20–4,40 s · q 96–131

- **Rosca (principal).** `mk.ring` → `ro.*`: o traço engorda de 12 para 44 px em volta de r 92
  (q 96–108, `mover`) e a opacidade vai de 25 % para 100 %. Os segmentos se separam um a um no
  sentido horário, ganham a cor apagada e o contorno: chega q 98, cozinha q 100, pronto q 103,
  entregue q 105, pago q 108 (`entrar` 10 q cada). O conjunto gira −24° → 0° (q 96–120,
  `mover`). O ponto não se mexe. A rosca cobre a parte de dentro dos trilhos, que viram os raios.
- **Cenas (secundária),** bloco a bloco no sentido horário: Salão q 100–118, Cozinha q 104–122,
  Entrega q 108–128, Caixa q 112–130. Dentro de cada bloco, nesta ordem e com 2–3 q de
  defasagem:
  1. o chão sobe da borda de baixo (`entrar` 9 q);
  2. os objetos de chão sobem mascarados pelo chão (`entrar` 12 q): mesa, fogão, maquininha;
  3. o que pende desce da borda de cima, com o fio se desenhando antes (`entrar` 12 q):
     luminária, coifa;
  4. as pessoas deslizam 18 px a partir da borda mais próxima, mascaradas pela janela
     (`entrar` 12 q);
  5. janelas sem chão: em S2 as mesas crescem do centro (`entrar` 8 q, defasagem 2 q); em C1 o
     KDS sobe no suporte; em E1 os quarteirões chegam em cascata a partir do canto do nó
     (`entrar` 9 q, defasagem 1 q), depois a casa; E2 e o celular sobem da borda de baixo; E5 a
     etiqueta desliza da esquerda;
  6. **a porta por último em cada bloco**, para o olho terminar perto da rosca: S3 o tablet sobe;
     C3 e K2 entram **rolando como cubo chapado** (`girar` 15 q, face A no fim); E2 o celular.
- Estado inicial das portas: tablet sem cartão, KDS com a vaga vazia, timer com ponteiro a 0°,
  celular com a tela branca vazia, QR, etiqueta sem listras, mapa sem rota nem pino. S2 com os
  4 pontos em `pedra`.

### Q06 · Ligações e gente — 4,40–4,80 s · q 132–143 (os figurantes terminam em q 157)

- `nr.*` surgem: −135° q 132, −45° q 134, 0° q 136, 45° q 136, 135° q 138 (`ponto` 5 q).
- `cx.pronto` se desenha da rosca até a base de C3 (q 134–146, `desenhar`). `nq.pronto` surge em
  q 141 (`ponto`).
- `pl.s2` q 136–145, `pl.c2` q 139–148, `pl.e4` q 142–151: a linha se desenha para fora da janela
  (`desenhar` 9 q) e o ponto `mostarda` surge quando ela chega (`ponto` 5 q).
- `ab.s1` q 134–145, `ab.c2` q 137–148, `ab.e1` q 140–151 crescem pelo eixo longo, saindo de
  baixo da borda onde ficam presas (`entrar` 11 q).
- `fg.chaoEsq` e `fg.chaoDir` se desenham (q 138–148, `desenhar`). Os figurantes sobem de trás da
  sua linha de chão, mascarados por ela (`entrar` 12 q): `fg.clienteCaixa` q 140–152,
  `fg.gerente` q 142–154, `fg.cliente` q 145–157.

### Q07 · CHEGA (Recebe) — 4,80–6,33 s · q 144–189

- `s1.cliente` ergue a mão: o chamado (q 144–153, `entrar`).
- `mk.dot` inspira: 1 → 0,96 (q 150–154, `sair`) → 1 (q 154–160, `entrar`).
- `fi` nasce **de trás do ponto** pelo raio de −170°, de r 0 até o trilho r 92 (q 152–163,
  `ponto`, overshoot radial ≤ 4 %, que só a ficha tem). Começa mascarada pelo disco do ponto.
- q 163: o rastro nasce em −170° sob a ficha. `fi` anda de −170° a −135° (56 px, q 163–173,
  `mover`), com o rastro `terracota` acompanhando.
- `fi` salta pelo raio até `nd.salao` (112 px, q 173–180, `mover`). Clique em q 180–184.
- `s3.cartao` (`terracota500`) desce para dentro da tela do tablet (q 181–188, `entrar`).
  `s2.status` da mesa 2 acende `terracota` (q 183–188, `ponto`).
- Micro-laço da estação ativa: `s1.luminaria` balança ±2° (q 170–206, um período, começa e
  termina em 0°). `s1.cliente` baixa a mão (q 186–195, `entrar`).

### Q08 · COZINHA (Conecta) — 6,33–8,20 s · q 190–245

- `fi` volta ao trilho (q 190–196, `mover`). `s3.cartao` esfria: `terracota500` → `salvia200`
  (q 192–198). `nd.salao` → `feito` (q 196–201, `ponto`).
- `fi` anda de −135° a −45° (144 px, q 196–216, `mover`). O rastro termina "chega" (até −100°),
  pula o vão e acende "cozinha" em `mostarda`.
- Quando a ficha cruza o topo (−90°, por volta de q 204), `tp.chev1` e `tp.chev2` enchem de
  `mostarda` (q 205 e q 208, `ponto` 5 q): **Recebe → Conecta**.
- `fi` salta até `nd.cozinha` (q 216–223). Clique em q 223–227.
- `c1.novo` (`terracota500`, barras brancas) sobe na vaga do KDS, mascarado pela tela
  (q 224–233, `entrar`). `s2.status` → `mostarda` (q 227–232, `ponto`): o eco na mesa.
- `c3.ponteiro` dá uma volta (q 228–246, `linear`). `c2.cozinheiro` ergue a frigideira 6 px,
  inclinando 8°, e volta (q 230–242, `mover`).
- Micro-laços da estação ativa (3 no máximo): `c2.chama` alterna 2 formas a cada 4 q
  (q 224–266); `c2.vapor` com 3 linhas que se desenham e se apagam, período 0,6 s (q 224–266);
  `c3.ponteiro`.

### Q09 · PRONTO (passe) — 8,20–9,40 s · q 246–281

- `c1.novo` esfria para `salvia200` (q 246–249) e sai por cima da tela, mascarado (q 249–257,
  `sair`): foi para o passe.
- **A ficha atravessa a Cozinha:** desliza 30 px do nó para dentro de C3 e some sob a janela
  (máscara de C3; q 246–252, `sair`). `nd.cozinha` → `feito` (q 252–257).
- `c3` **rola como cubo chapado**: o timer achata para baixo e o sino entra por cima, faces
  `mostarda200`/`mostarda100` sem luz (q 250–265, `girar`).
- O sino toca: 3 tiques carvão em leque surgem (`ponto` 5 q) e o botão desce 3 px (q 264–270).
  Vapor e chama apagam (q 264–270).
- `fi` **sai pela base de C3** em (952, 602): desce até a quebra, faz a curva (raio 12), segue
  para oeste pelo conector até o trilho em 0° (852, 650) e continua pelo anel até 45°. É um
  movimento só (227 px, q 266–291, `mover`).
- **O rastro alcança a ficha:** de −45° a 0°, numa varredura horária (q 271–281, `desenhar`),
  termina "cozinha" e acende "pronto" (`terracota900`) até a ficha cruzar 0° (por volta de
  q 281). Dali em diante segue com ela.
- Secundária: `e5.listras`, as 9 listras da etiqueta, se imprimem uma por quadro (q 272–281). A
  Entrega já sabe.

### Q10 · ENTREGUE (Cuida) — 9,40–10,80 s · q 282–323

- `fi` chega a 45° em q 291 (fim do movimento de Q09). O rastro fecha "pronto" e acende
  "entregue" (`salvia`) até 45°.
- `fi` salta até `nd.entrega` (q 291–298). Clique em q 298–302.
- `e2.notif` desce na tela do celular: cartão branco com ponto `terracota500` e 2 barras
  (q 299–307, `entrar`).
- `e1.rota` (cápsulas `terracota500` 12×6, vão 8, sem traço) se desenha da borda esquerda, ao
  lado do nó (o restaurante), até a casa, com 2 dobras de 90° (q 300–315, `desenhar`). `e1.pino`
  cai na casa e quica 6 px (q 314–320, `ponto`).
- Micro-laço da estação ativa: `e4.faixas` correm para a esquerda e `e4.rodas` giram (`linear`,
  q 300–320), desacelerando até parar em q 328. A moto fica no lugar; quem anda é a rua.
- Secundária, pequena: `s1.garcom` pousa a bandeja na mesa (q 314–326, `mover`) e `s2.status`
  fica `salvia` (q 320–325, `ponto`). É o mesmo evento nos dois canais (ver risco 4).

### Q11 · PAGO — 10,80–12,93 s · q 324–387

- `fi` volta ao trilho em 45° (q 324–330). `nd.entrega` → `feito` (q 330–335). A Entrega
  esfria: `e1.rota` → `terracota200` (q 326–334), `e1.pino` → `salvia800` (q 330),
  ponto de `e2.notif` → `salvia` (q 330).
- `fi` anda de 45° a 135° (144 px, q 330–350, `mover`). O rastro fecha "entregue" e acende
  "pago" (`salvia800`).
- `fi` salta até `nd.caixa` (q 350–357). Clique em q 357–361.
- `k1.tela` acende uma barra `terracota500`, o total sem número (q 358–363, `ponto`).
  `k1.mao` com o cartão `mostarda` avança 18 px e encosta na maquininha (q 358–367, `mover`).
  `k1.arcos` pulsam, 3 arcos com 2 q de defasagem (q 365–371, `ponto`). A barra da tela vira
  `salvia800` (q 371): aprovado.
- `k2` **rola como cubo:** o QR do Pix vira o comprovante (q 368–383, `girar`). `k2.check`
  (`salvia800`) carimba o comprovante (q 383–388, `ponto`). É o único check do filme.

### Q12 · Volta às pessoas · mesmo ritmo — 12,93–14,60 s · q 388–437

- `fi` volta ao trilho em 135° (q 388–394). `nd.caixa` → `feito` (q 394–399).
- `fi` anda de 135° a 186° (82 px, q 394–407, `mover`). "Pago" acende até o fim e **a rosca
  fica completa** (q 407).
- `fi` mergulha pelo raio de 186° para dentro do ponto, de r 92 a r 0, mascarada pelo disco
  (q 407–414, `mover`; some em q 411). Entra a 4° de onde nasceu.
- **A batida** "Pessoas no centro. Operação no mesmo ritmo.", nos mesmos quadros (q 412–422):
  `mk.dot` 1 → 1,04 → 1; os 4 colchetes engrossam 9 → 13 → 9 px (k 1,125 → 1,625 → 1,125, só a
  borda interna anda); os 4 `nd` (`feito`) fazem 1 → 1,15 → 1. Tudo em `mover`.
- `fg.gerente` ergue o tablet na direção do centro (q 414–426, `entrar`) e mantém.
- q 426–437: repouso no clímax (`prancha/03-montado-climax.png`). O quadro todo aceso fica na tela
  de q 407 a q 441, mais de 1 s. Nenhum micro-laço.

### Q13 · Rebobinar — 14,60–15,60 s · q 438–467

Todas as saídas usam `sair`, curtas.

- Periferia: os pontos `mostarda` encolhem (`ponto` invertido, 5 q; `pl.e4` q 438, `pl.c2`
  q 440, `pl.s2` q 442) e as linhas voltam para dentro das janelas (6 q, logo depois).
  `cx.pronto` se apaga da rosca para C3 (q 438–448). `nq.pronto` sai em q 440–444. `nr.*` saem
  no sentido anti-horário, de 135° a −135°, 1 q de defasagem (q 442–450). `ab.e1` q 438,
  `ab.c2` q 440, `ab.s1` q 442 encolhem para dentro das bordas (9 q).
- Os figurantes afundam atrás das linhas de chão (8 q): `fg.clienteCaixa` q 440, `fg.gerente`
  q 442 (o braço baixa junto), `fg.cliente` q 444. As linhas de chão se apagam em q 450–458.
- **O progresso rearma:** `ro.trail` recua no sentido anti-horário de 186° a −170° numa varredura
  só (q 442–454, `desenhar` invertido). Por onde passa, `nd.*` volta a `vazio` (caixa q 444,
  entrega q 447, cozinha q 451, salão q 453; `ponto` 4 q) e os chevrons voltam a branco (q 452).
- As cenas afundam no chão, bloco a bloco no anti-horário (8 q, defasagem de 1 q dentro do
  bloco): Caixa q 444, Entrega q 446, Cozinha q 448, Salão q 450. Os chãos descem pela borda de
  baixo (q 452–458). Os estados das portas voltam ao inicial.
- **A rosca vira anel** (q 454–467, `mover`): o traço vai de 44 para 12 em volta de r 92, os
  contornos vão a alfa 0, as cores apagadas convergem para `terracota` a 25 %, os vãos fecham e
  o conjunto gira de 0° a +24° (invisível no fim, porque o anel é uniforme).
- As linhas internas voltam a se desenhar e as janelas viram ladrilhos (q 458–466, `desenhar`).
  As molduras descem de 55 % para 40 %.

### Q14 · A grade se enrola de volta na marca — 15,60–17,00 s · q 468–509

- **Os colchetes viram L e voltam** (`mover`), na ordem inversa da montagem: `mk.bl` q 468–483,
  `mk.br` q 471–495, `mk.tr` q 474–495, `mk.tl` q 477–498. Nos primeiros 60 % da volta,
  k = 1,125 → 8 (`entrar`); nos 40 % finais é o L intacto, que pousa macio na posição exata da
  marca.
- **Tapete enrolado:** por onde o L passa, os ladrilhos encolhem para o canto voltado ao nó e
  somem sob ele (`sair` 6 q). A ordem vai do canto externo para o nó.
- `tr.*` se apagam do nó para o anel, no anti-horário (BL q 494, BR q 495, TR q 496, TL q 497;
  `desenhar` invertido 6 q). Os `nd.*` somem (BL q 496, BR q 497, TR q 498, TL q 499; `ponto`
  invertido 5 q).
- **q 504–509: imobilidade total, igual a q 0 pixel a pixel.**

## 5. Elementos: entrada, saída e curva (índice)

| Id | Entra | Sai | Curva (entrada / saída) | Observação |
|---|---|---|---|---|
| `mk.tl/tr/br/bl` | no pôster | volta ao pôster em q 498 | `mover` + morfose `entrar` | `cantoPath(c, k, ox, oy)`; k = 8 no pôster |
| `mk.dot` | no pôster | nunca | inspira q 150–160, batida q 412–422 | escala sempre volta a 1 |
| `mk.ring` → `ro.*` | no pôster | volta a anel em q 467 | respira `mover`; engorda `mover`; segmentos `entrar` | r 92 fixo; rotação −24° → 0° → +24° |
| `ro.trail` | q 163 | q 442–454 | segue a ficha; varredura `desenhar` | só horário na ida, só anti-horário na volta |
| `fi` | q 152 | q 411 | nasce `ponto`; viagens e saltos `mover` | sob o ponto (nascer/mergulhar) e sob C3 (passe) |
| `nd.*` | q 22–28 | q 496–503 | `ponto` | vazio → encaixado → feito → vazio (q 444–457) |
| `tr.*` | q 24–39 | q 494–503 | `desenhar` | viram raios quando a rosca engorda |
| `ld.*` (138) | q 37–73 | q 458 (redesenham) → somem q 470–498 | dobradiça `entrar` / `sair` | linha 40 %; o do canto é quarto de disco |
| `jn.*` (molduras) | q 78–95 | q 458–466 | `desenhar` invertido / `desenhar` | 40 % → 55 % → 40 % |
| conteúdo das cenas | q 100–130 | q 444–458 | `entrar` / `sair` | regra do §4 Q05 |
| `nr.*` | q 132–143 | q 442–450 | `ponto` | |
| `cx.pronto`, `nq.pronto` | q 134–146 | q 438–448 | `desenhar` / `ponto` | |
| `pl.*` | q 136–156 | q 438–453 | `desenhar` + `ponto` | |
| `ab.*` | q 134–151 | q 438–451 | `entrar` / `sair` (eixo longo) | saem de baixo da borda |
| `tp.*` | no pôster | nunca | — | chevrons: branco → mostarda q 205/208 → branco q 452 |
| `fg.*` e chãos | q 138–157 | q 440–458 | sobem/afundam atrás da linha de chão | |
| `s2.status` (mesa 2) | q 112 (`pedra`) | com a cena | `ponto` | `terracota` q 183 → `mostarda` q 227 → `salvia` q 320 |

## 6. O que cada estação faz (resumo do pedido)

| Passo | Por onde a ficha anda | Rastro | A estação responde | Fica "feito" assim |
|---|---|---|---|---|
| CHEGA | nasce do ponto (−170°) → −135° → salta a `nd.salao` | chega | mão do cliente, cartão no tablet, mesa 2 `terracota` | cartão `salvia200`, nó sálvia |
| COZINHA | −135° → −45° (chevrons) → salta a `nd.cozinha` | chega + cozinha | cartão no KDS, timer, frigideira, chama, vapor | (segue no passe) |
| PRONTO | entra em C3 → sai pela base → conector → 0° → 45° | cozinha + pronto | C3 rola para o sino, que toca; etiqueta imprime | cartão do KDS sai; nó sálvia |
| ENTREGUE | salta a `nd.entrega` | entregue | notificação, rota, pino, moto anda, bandeja pousa, mesa `salvia` | rota `terracota200`, pino `salvia800` |
| PAGO | 45° → 135° → salta a `nd.caixa` | pago | barra na tela, cartão encosta, arcos, Pix → comprovante + check | barra `salvia800`, nó sálvia |
| VOLTA | 135° → 186° → mergulha no ponto | completo | batida: ponto + colchetes + nós; gerente ergue o tablet | — |

## 7. A emenda do loop

- **q 504–509 e q 0–20 são idênticos pixel a pixel** (27 quadros imóveis, 0,9 s): marca nos paths
  exatos (k = 8), opacidade 1/.72, ponto em escala 1, anel r 92 com traço 12 a 25 %, as 4 tampas
  com chevrons brancos. A ficha está em r 0 **com opacidade 0** (não confiar só na máscara).
- Tudo o que não está no pôster some até q 503: nós, trilhos, colchetes, ladrilhos, abas, pontas,
  figurantes, ficha, rastro.
- As únicas escalas sobre elementos do pôster (respiração do anel, inspiração e batida do ponto)
  terminam exatamente em 1,0. Os micro-laços morrem com as cenas no Q13; não há fase pendente.
- O giro do anel (+24° no fim, −24° no começo) é invisível porque o anel do pôster é uniforme e
  sem contorno. Nunca pôr marca nem contorno no anel do pôster.
- **Guardas do render:** diferença zero entre q 509 e q 0 (PSNR infinito no ffmpeg), e o MP4
  tocado 3 vezes em laço no navegador, olhando a emenda.

## 8. Mobile (≤ 820 px) e larguras estreitas

Prancha: `prancha/03-mobile.png`.

- **Recorte central pedido** (x 360–1080 · y 480–960): cabem a rosca, os 4 nós, as 4 portas, K1
  e E5. Com o CSS atual (`object-position: center 58%`), a faixa 390×240 mostra y 501–944 (tudo,
  menos o alto dos nós de cima) e a 820×240 só mostra y 636–847 (meia rosca).
- **Recomendado** (decisão do dono, fora desta pasta): **`crop=720:480:400:410`**, recorte 1:1
  centrado na rosca. A faixa 390×240 passa a mostrar y 431–874 (as 4 portas inteiras) e a
  820×240 mostra y 566–777 (rosca centrada, com o ponto inteiro). Lembrete: hoje o
  `scripts/design/encode-login-motion.mjs` não faz recorte 1:1 (pega a largura inteira × 2/3 a
  50 %). Sem o recorte, a ficha fica com cerca de 6 px no celular.
- **821–1100 px** (`60% 55%`): numa tela de 1024×768 aparece x 103–1371 (tudo). Em 821×800, S1 e
  E1 cortam nas laterais, mas a rosca e as portas ficam.

## 9. Ilustrações a produzir

Formato comum: um módulo por janela, `src/arte/<ID>.mjs`, que exporta
`{ id, w, h, camadas: { chao, objetos, suspensos, pessoas, porta } }`. Cada camada é
`(estado) => string` (um `<g>` SVG em coordenadas locais da janela, com a origem no canto
superior esquerdo). O renderizador desenha fundo, moldura, recorte e as entradas e saídas por
camada. Os parâmetros animados são números de 0 a 1 (ou ângulos) com os nomes abaixo. Traço:
carvão 2,25 (contorno) e 1,5 (detalhe), cap/join redondos; cores só de `PALETTE`; nenhum texto,
número ou "R$"; rosto liso; mão em luva. O tamanho é aproximado, em px do master. Conferir sempre
reduzido a 0,66 (cerca de 950 px): nenhuma linha some e cada porta lê como ícone (o ícone ocupa
60–70 % da porta).

### Lote A — Salão + Cozinha + seus bonequinhos (peso ≈ 21)

| # | Asset | Tamanho | Estados / parâmetros | Peso |
|---|---|---|---|---|
| A0 | `src/arte/pessoa.mjs`, o **construtor de pessoa** (proporções de `FIGURE`). **Primeira entrega**, porque o Lote B usa | — | `pessoa({ x, base, H, cores, pose, lado })`; poses: `emPe`, `bracoErguido` (0–1), `bandeja` (0 erguida → 1 pousada), `sentado`, `ergueObjeto` (0–1), `seguraJuntoAoPeito`; `lado` espelha | 3 |
| A1 | **S1** (192×240): `s1.garcom` H 20 (≈160 px; camisa branca, avental longo carvão, coque, pele `terracota900`) com bandeja 38×4 + copo 8×14 `mostarda200` + prato 12×5 `terracota200`; `s1.cliente` sentado H 20 (≈120 px; camiseta `salvia`, calça `mostarda200`, pele `mostarda`, cabelo `terracota900`) em cadeira de perfil 26×44 `terracota900`; `s1.mesa` tampo 64×8 branco, pé 44, base 28; `s1.luminaria` fio 44 + cúpula 36×28 `mostarda`, pivô no teto | janela inteira | `bandeja` 0→1 (pivô no ombro), `mao` 0→1, `luminaria` ±2° | 5 |
| A2 | **S2** mapa do salão (192×144): 2 mesas redondas r 15 + 2 quadradas 30×30 brancas, 8 cadeiras 12×16 r 3 `terracota200`, ponto de status r 5 em cada mesa | janela inteira | `status` da mesa 2: `pedra`/`terracota`/`mostarda`/`salvia` | 2 |
| A3 | **S3** ◆ tablet (96×96): corpo 52×66 r 8 carvão, tela 42×56 `salvia200` com 2 barras; `s3.cartao` 34×20 r 2 | porta | `cartao`: ausente → desce (0–1) → `terracota500` → `salvia200` | 1,5 |
| A4 | **C1** KDS (192×144): monitor 148×96 r 8 carvão, haste 14 + pé 40; 3 colunas 38×66: 2 cartões brancos com 3 barras e 1 vaga tracejada (branco 35 %); `c1.novo` cartão `terracota500` com barras brancas | janela inteira | `novo` 0 (abaixo) → 1 (na vaga) → `salvia200` → sai (0–1) | 2,5 |
| A5 | **C2** (192×240): `c2.cozinheiro` H 20 (dólmã branca com 2 colunas de 3 pontos, avental `terracota`, touca em cúpula, pele `terracota200`) com frigideira (cabo 18 + panela 22×8); `c2.fogao` bancada 116×46 `marfim` com 2 bocas 40×10; `c2.panela` 26×16; `c2.chama` 2 formas 16×12 `mostarda`; `c2.vapor` 3 linhas de 18 px (detalhe); `c2.coifa` 84×26 `marfim` em x local 56–140 (fora do arco e do colchete) | janela inteira | `frigideira` 0→1 (sobe 6 px, inclina 8°), `chama` 0/1, `vapor` fase 0–1 | 5 |
| A6 | **C3** ◆ cubo de 2 faces (96×96): face A timer (círculo r 26 branco, ponteiro, coroa 12×6 carvão); face B sino do passe (cúpula 44×26 branca + botão 8×5 + base 50×6 carvão); `c3.tiques` 3 traços de 6 px | porta | `rolar` 0→1 (giro chapado de cubo, faces `mostarda200`/`mostarda100`), `ponteiro` 0→1, `tiques` 0→1, `botao` 0→1 | 2 |

Bonequinhos do Lote A: garçom (2 poses), cliente sentado (2 poses), cozinheiro(a) (2 poses).

### Lote B — Caixa + Entrega + centro/rosca/conectores + bonequinhos restantes + decorativos (peso ≈ 21)

| # | Asset | Tamanho | Estados / parâmetros | Peso |
|---|---|---|---|---|
| B1 | **K1** (144×192, balcão `pedra` 31 px): maquininha 54×94 r 8 carvão em x local 52–106, tela 38×26, teclado 3×3 pontos r 3,4 `marfim`; `k1.mao` luva `terracota200` + manga `salvia` + cartão 30×20 r 3 `mostarda` com faixa carvão; `k1.arcos` 3 arcos de aproximação (r 8/13/18, detalhe) | janela inteira | `tela`: `salvia200` / barra `terracota500` / barra `salvia800`; `encosta` 0→1 (18 px); `arcos` 0→1 | 2,5 |
| B2 | **K2** ◆ cubo de 2 faces (96×96): face A celular 44×70 r 8 com QR **abstrato** 5×5 (sem os 3 quadrados de canto do QR real, ilegível); face B comprovante 40×66 serrilhado branco com 2 barras; `k2.check` r 9 `salvia800` com check branco | porta | `rolar` 0→1, `check` 0→1 | 2 |
| B3 | **E1** mapa (240×288): 4×4 quarteirões 44×54 (`salvia`/`salvia200`, 4 escuros fixos), ruas `salvia100`; `e1.casa` 28×34 (parede branca, telhado `terracota900`); `e1.rota` cápsulas 12×6 vão 8 (caminho ≈ 270 px, 2 dobras); `e1.pino` gota 28×36 com ponto branco r 6 | janela inteira | `rota` 0→1 (desenho) + cor viva/fria; `pino` 0→1 (cai e quica) + cor | 3 |
| B4 | **E2** ◆ celular (96×144): corpo 44×88 r 8 carvão, tela branca 36×74; `e2.notif` cartão 30×20 r 2 com ponto r 3,5 e 2 barras | porta | `notif` 0→1 (desce) + cor do ponto | 1 |
| B5 | **E5** etiqueta (96×48): 72×24 branca, lacre 14×16 `terracota`, 9 listras de 1,5 px (vão 3,5) | janela inteira | `listras` 0–9 | 0,5 |
| B6 | **E4** (192×144, rua `salvia200` 23 px com traços brancos 22×3): moto de perfil 90×50 (2 rodas r 12 carvão com 4 raios `marfim`, corpo `terracota`); `e4.motoboy` sentado H 16 (capacete `mostarda` r 11 com viseira carvão, jaqueta `terracota`, calça carvão), bag 34×34 `terracota900` com faixa `mostarda200` | janela inteira | `rodas` ângulo, `faixas` deslocamento (`linear`) | 4 |
| B7 | **Figurantes** H 13 (≈105 px), com o construtor A0: `fg.gerente` (camisa `salvia800`, calça carvão, pele `terracota200`; tablet 16×12 com mini gráfico de 3 barras), `fg.cliente` (camisa `terracota`, calça `salvia200`, pele `mostarda`, cabelo `terracota900`), `fg.clienteCaixa` (camiseta `salvia`, calça carvão, pele `terracota900`, celular na mão); 2 linhas de chão | — | `ergue` 0→1 (gerente) | 3 |
| B8 | **Centro, procedural** em `src/centro.mjs`: rosca (`arcPath`), `ro.trail`, ponto, `fi`, `nd.*` (3 estados + clique), `nr.*`, `tr.*`, `cx.pronto` + `nq.pronto`, `pl.*`, cantos e colchetes (`cantoPath`), ladrilhos (onda pela projeção, dobradiça, quarto de disco), molduras e máscaras das janelas | — | tudo com função do quadro | 4 |
| B9 | **Decorativos**: `tp.topo` (72×24 + 24×24 + 2 chevrons fechados 11×14), `tp.esq` 36×36, `tp.dir` 36×36, `tp.baixo` 72×18 + 24×18, `ab.s1` hachura 27×90, `ab.c2` 27×81 + 27×27, `ab.e1` 180×27 + 27×27 | — | chevrons branco/`mostarda` | 1 |

Bonequinhos do Lote B: motoboy (1 pose, rodas animadas), gerente (2 poses), cliente, cliente do
caixa.

**Equilíbrio:** cada lote tem cerca de 21 pontos. O Lote A concentra as 2 cenas grandes com gente
e o construtor de pessoa; o Lote B tem mais peças, só que menores, e a parte procedural. Ordem
interna dos dois lotes: **portas primeiro** (S3, C3, E2, K2: carregam o pedido e o mobile),
depois as cenas grandes, depois os apoios. O Lote B começa com o `person()` de
`src/prancha-final.mjs` como marcador até o A0 chegar (a API é a mesma).

## 10. Mudanças de tokens (já feitas em `src/style.js`)

- `FRAME.seconds` 16 → **17** (510 quadros; o MP4 cresce cerca de 6 % contra o teto de 2 MB).
- `RING`: `rMid` 92, `rInner` 78 → **70**, `rOuter` 124 → **114**; pronto aceso `terracota500` →
  **`terracota900`**.
- `RADIUS.cantoMemoria` 18 → **48**. `GRID.m = 48` (novo).
- `LAYOUT.janelas` está marcado como do esboço 00; a geometria final é a de
  `src/layout-final.mjs`. As pranchas `00-*` foram regeradas com os tokens novos.

## 11. Riscos e planos B

1. **Os ladrilhos podem ter cara de planilha** (Q03–Q04): a grade parada fica só 5 q, a linha é
   leve (40 %), o ladrilho já nasce colorido e a onda acompanha o L. Se o animatic ainda ler como
   "carregando", os ladrilhos passam a 2×2 m onde a janela permitir (metade das linhas).
2. **Compressão:** 138 linhas finas por cerca de 1 s. Fazer um encode de teste cedo (H.264,
   17 s, ≤ 2 MB). Plano B: linha de ladrilho a 2 px e 35 %.
3. **A marca muda de forma** só na espessura do braço; o contorno externo é sempre o do L. Em
   k = 8 o path é o do `BrandMark.tsx` (verificado). Mesmo assim, vale a revisão de quem cuida da
   marca.
4. **Pedido de mesa entregue por moto:** é simbólico ("o sistema cobre os quatro postos"), e a
   plaquinha da mesa reforça. Se o dono estranhar, sai a bandeja do Q10 (custa 0,4 s de desenho),
   ou o S1 vira balcão de pedido para viagem.
5. **Vaivém da ficha:** são 4 saltos de ida e volta pelo mesmo raio curto. Se ler como ir e
   voltar, plano B: a ficha para no nó da rosca (r 114), o `nd` só acende e não há salto.
6. **Densidade no Q05 e no Q13:** uma ação principal por vez. Se embolar, o Q13 pode tomar até
   6 q do repouso da emenda (27 → 21 q).
7. **Estado "feito"** (4 nós sálvia mais a rosca acesa) pode parecer lista de tarefas. Plano B: o
   nó volta a branco quando a ficha sai, e só a rosca guarda o progresso.
8. **Detalhe em m = 48:** uma porta tem cerca de 63 px na tela de 1440×900. O ícone da porta tem
   de ser chapado e grande (60–70 % da porta); o detalhe fino fica nas cenas grandes.
9. **Mobile:** o recorte recomendado depende do encoder, que está fora desta pasta (§8).
10. **Sem NFC-e no produto:** K2 é comprovante genérico, sem símbolo fiscal. Nenhum texto,
    número nem "R$" em lugar nenhum.
11. **17 s contra 16 s:** se o arquivo passar de 2 MB, o primeiro corte é o repouso do clímax
    (q 426–437, −0,3 s), depois o hold dos ladrilhos.

## 12. Quadros para conferir parados no animatic

q 0 (pôster) · q 60 (L no meio da viagem) · q 75 (grade completa) · q 95 (janelas vazias) ·
q 131 (cenas) · q 157 (montado, rosca apagada) · q 185 (Salão recebe) · q 240 (KDS) ·
q 268 (sino) · q 318 (rota e pino) · q 385 (comprovante) · q 425 (clímax) · q 460 (rebobinando) ·
q 485 (enrolando) · q 509 (≡ q 0). Cada um tem de ser bonito sozinho no painel de 950 px.
