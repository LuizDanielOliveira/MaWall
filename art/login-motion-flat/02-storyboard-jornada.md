# 02 — Storyboard: A Jornada do Pedido

Data: 09/10/2026. Ângulo: **a jornada do pedido**. Lei visual: `01-estilo.md` (gramática,
paleta, traço, zonas calmas); números de base: `src/style.js`. Este documento é o roteiro
quadro a quadro para o animatic. Unidade: px do master 1440×1440; tempo em segundos;
`q` = quadro a 30 fps (q = arredondar(s × 30)). Curvas pelos nomes de `EASE_CURVES`
(`entrar`, `sair`, `mover`, `desenhar`, `girar`, `ponto`, `linear`).

## Logline

Um pedido nasce no ponto central da marca e dá a volta na operação: cada canto do logo que
ele chama se desdobra numa estação viva (o Salão recebe, a Cozinha prepara, a Entrega leva,
o Caixa fecha), enquanto o anel registra o caminho como uma barra de progresso. Com a volta
completa, o pedido retorna às pessoas no centro, tudo bate no mesmo ritmo e se dobra de
novo na marca.

## 0. A ideia em cinco regras (o que este ângulo muda no roteiro-base)

1. **O canto em L é a estação dormindo; a janela é a estação acordada.** As janelas não
   abrem todas juntas: abrem **uma por vez, chamadas pelo pedido**, no sentido horário. O
   cacho se monta *pela* jornada; a composição completa é o clímax, não o começo.
2. **O anel é a barra de progresso.** Ele engorda numa rosca de 5 segmentos apagados no
   começo; o pedido anda sobre ela (raio médio 101) e deixa um **rastro aceso** exatamente
   até onde está. Volta completa (356°) = pedido concluído.
3. **Terracota-vivo `#e4502a` mora num lugar só: onde o pedido está agora** (a ficha, ou a
   forma local dele dentro da estação ativa). Quando o pedido sai, a estação vai para o
   estado **feito** (calmo). O olho sempre sabe onde olhar porque só existe um ponto vivo
   em movimento.
4. **Uma estação fala por vez.** Dormindo (L) → acordando (abre) → ativa (evento +
   micro-laço) → feita (parada, com o resultado à vista).
5. **Três atos com as frases do login.** Recebe (Salão), Conecta (Cozinha e passe),
   Cuida (Entrega, Caixa e volta às pessoas). "Pessoas no centro. Operação no mesmo ritmo."
   é a batida do clímax: o pedido entra no ponto e os quatro colchetes pulsam juntos.

## 1. Ficha técnica

- Master 1440×1440, 30 fps, **17,0 s = 510 quadros** (o token `FRAME.seconds` diz 16:
  atualizar para 17 se este roteiro for o escolhido). Loop sem corte (q 509 ≡ q 0).
- Centro (760, 650). Marca a 8 px/unidade: desenho de 272 px, ponto r 44, anel r 92 com
  traço 12 px a 25 %. Rosca r 78–124 (5 segmentos de `RING.segments`, vãos de 4°,
  contorno carvão 2,25). **Trilho do pedido: r 101.**
- **Marca aberta** (estado intermediário): cada L desliza 45 px para fora na diagonal. Com
  isso o ponto do L mais próximo do centro fica a r ≈ 140 e a rosca (r 124) cabe com
  ≥ 16 px de folga. A marca aberta continua legível como a marca.
- **Pedido (ficha):** círculo r 11 `terracota500`, contorno carvão 2,25, ponto branco r 3,5
  no meio. **Nó de encaixe:** círculo r 13 branco com contorno carvão 2,25 na borda da
  janela; o pedido entra nele com 1 px de folga (o encaixe tem de "clicar"). **Nó da
  rosca:** r 6 branco com contorno, na borda externa da rosca, no ângulo do conector.
- Conectores radiais (permitido pelo estilo para linhas que saem da rosca), carvão 40 %,
  1,5 px, do nó da rosca ao nó de encaixe. O pedido salta pelo raio do trilho até o nó.

| Estação | Canto (opac.) | Janela x, y, w×h | Colchete em | Nó de encaixe | Conector | Salto do pedido | Forma local do pedido | Estado feito |
|---|---|---|---|---|---|---|---|---|
| Salão | TL (1) | 330, 290, 300×260 | (330, 290) | (630, 520), borda direita | −135°, 47 px | 83 px | cartão vivo na tela do tablet do garçom | tela `salvia200` + check `salvia800` |
| Cozinha | TR (.72) | 900, 270, 324×288 | (1224, 270) | (900, 528), borda esquerda | −41°, 49 px | 85 px | cartão vivo novo no KDS | cartão no trilho do passe, `salvia200` + check |
| Entrega | BR (1) | 906, 756, 360×306 | (1266, 1062) | (906, 786), borda esquerda = o restaurante no mapa | 43°, 63 px | 99 px | rota tracejada viva + pino + notificação | rota `terracota200`, pino `salvia800` |
| Caixa | BL (.72) | 402, 768, 252×198 | (402, 966) | (654, 798), borda direita | 126°, 45 px | 81 px | barra viva na tela da maquininha | tela `salvia200`, check na nota |

- **A volta do pedido** (0° = leste, horário): nasce para fora do ponto em **−170°**
  (início de "chega"), para em **−135°** (Salão), **−41°** (Cozinha), **43°** (Entrega),
  **126°** (Caixa), termina em **186°** (= −174°, fim de "pago") e mergulha no ponto. Arcos
  no trilho: 62, 166, 148, 146 e 106 px. "Pronto" (−12° → 28°) acende inteiro na viagem
  Cozinha → Entrega, logo depois do sino do passe.
- **Plaquinha da mesa** (ponto r 6 sobre a mesa do Salão): é o eco do sistema; troca de
  cor com o pedido: `terracota` (recebido) → `mostarda` (em preparo) → `salvia`
  (entregue). Mesmo evento, dois canais: a mesa sabe onde está o pedido.
- **Barras e ladrilhos.** P1–P4 existem desde o pôster e **nunca se movem** (seguram o
  equilíbrio em todos os estados parciais e garantem a emenda):
  - P1 barra `mostarda200` 4u + aba hachurada 1,5u — (330–528, 568–595), vira aba sob o Salão;
  - P2 barra `salvia` 3u + tampa `salvia800` — (702–837, 288–315), entre Salão e Cozinha;
  - P3 barra vertical `carvao` 0,75×2,5u + bloco hachurado — (1044–1071, 600–717);
  - P4 barra `terracota200` 4u + tampa `terracota` — (826–997, 1098–1125), fora da zona do texto.
  Nascem com a sua estação e recolhem com ela: S2 quadrado `terracota200` 1u
  (286–322, 604–640); C2 barra `salvia200` 1,5×0,75u (1152–1206, 216–243) + conector
  ortogonal curto da borda direita da Cozinha até um ponto `mostarda` em (1262, 330); E2
  quadrado branco 1u (1284–1320, 972–1008); X2 quadrado `mostarda` 1u (330–366, 840–876).
  Ladrilhos 2u: ▷▷ (marfim, 2 chevrons vazados) em (726–798, 396–468); sino do passe
  preso sob a Cozinha (1152–1224, 558–630); celular preso sobre a Entrega
  (1176–1248, 684–756). Total: 8 barras + 3 ladrilhos.
- **Figurantes:** linha de chão fina em y 1176 (x 1000–1330); gerente (camisa `salvia800`,
  tablet) em x ≈ 1150 e cliente (camiseta `salvia`, celular) em x ≈ 1240, ≈ 105 px de altura.
- **Regra de composição das cenas:** o que acontece mora perto do centro. Nas janelas de
  cima, o evento fica na metade de baixo (tablet do garçom, plaquinha, cartão do KDS); nas
  de baixo, na metade de cima (rota e casa no mapa, maquininha e nota). Isso põe o olho
  perto da rosca e salva a leitura no recorte mobile (§5).
- Sem reenquadre global: a moldura do login é fixa e as zonas calmas não deixam folga.
  Sem deriva das barras (a emenda fica exata).

## 2. Storyboard

### 2.1 Resumo

| # | Quadro | Tempo (s) | q | Ação principal | Secundárias (≤ 4) |
|---|---|---|---|---|---|
| 1 | Pôster | 0,00–0,80 | 0–23 | (parado) | — |
| 2 | A marca abre espaço | 0,80–1,60 | 24–47 | cantos +45 px; anel → rosca apagada | — |
| 3 | Nasce o pedido | 1,60–2,20 | 48–65 | a ficha sai de trás do ponto | o ponto "inspira" |
| 4 | O Salão acorda | 2,20–3,30 | 66–98 | L do TL → janela do Salão → cena | pedido se aproxima, conector, S2 |
| 5 | Recebe | 3,30–4,30 | 99–128 | encaixe; o garçom registra no tablet | plaquinha, luminária, ▷▷ |
| 6 | Conecta: a Cozinha acorda | 4,30–5,70 | 129–170 | pedido viaja; L do TR → Cozinha | ▷▷ acende, conector, sino/C2, Salão assenta |
| 7 | Prepara → Pronto | 5,70–7,30 | 171–218 | cartão no KDS: entra, cozinha, sobe | cozinheiro(a), vapor/chama, sino |
| 8 | O pronto corre: a Entrega acorda | 7,30–8,80 | 219–263 | "pronto" acende; L do BR → Entrega | mapa, motoboy, celular, conector |
| 9 | Leva → Entregue | 8,80–10,30 | 264–308 | a rota se desenha até a casa; pino | moto anda, notificação, figurantes |
| 10 | O Caixa acorda | 10,30–11,70 | 309–350 | pedido viaja; L do BL → Caixa | conector, X2, Entrega assenta |
| 11 | Pago | 11,70–12,90 | 351–386 | o cartão encosta; check na nota | arcos, nota desenrola |
| 12 | Volta às pessoas · mesmo ritmo | 12,90–14,70 | 387–440 | volta completa, mergulho, batida | gerente aponta, 2 micro-laços |
| 13 | Recolher | 14,70–16,00 | 441–479 | onda horária: janelas → L | segmentos esvaziam (mesma onda) |
| 14 | A marca se fecha | 16,00–17,00 | 480–509 | rosca → anel; cantos voltam | — |

Atos: **Recebe** q 0–128 · **Conecta** q 129–263 · **Cuida** q 264–440 · coda q 441–509.

### 2.2 Quadro a quadro

#### Q1 — Pôster · 0,00–0,80 s · q 0–23

- **Composição:** a marca exata em (760, 650), 272 px (TL/BR a 1, TR/BL a .72, ponto
  r 44, anel r 92 a 25 %). Órbita parada P1 (esquerda), P2 (alto), P3 (direita), P4
  (embaixo, à direita da zona do texto). Zonas calmas vazias. O pedido está escondido
  atrás do ponto (r 0, opacidade 0).
- **Movimento:** nenhum. É o quadro que o Mac do dono vê parado no modo leve.
- **Transição:** sem antecipação; o Q2 começa direto no deslize dos cantos.

#### Q2 — A marca abre espaço · 0,80–1,60 s · q 24–47

- **Composição:** a marca vira **marca aberta** (4 L a +45 px) com a rosca apagada no
  lugar do anel: um mostrador vazio, ainda inteiramente a marca.
- **Entra/sai:**
  - Cantos deslizam 45 px pela diagonal para fora — `entrar` 0,45 s, escalonamento 0,04 no
    sentido horário (TL 0,80 · TR 0,84 · BR 0,88 · BL 0,92).
  - Anel → rosca, 1,00–1,60: o traço engorda de 12 para 46 px (raio médio 92 → 101) e a
    cor 25 % se separa nos 5 apagados, segmento a segmento no sentido horário (`arco`
    0,30 s, escalonamento 0,06: chega 1,00 … pago 1,24); o contorno carvão de cada segmento
    se desenha junto com a cor; o conjunto gira −24° → 0° (`entrar` 0,60) e os vãos de 4°
    abrem no giro.
  - Ordem de segurança: os cantos saem antes de a rosca crescer (a 1,05 s a borda da rosca
    está em r ≈ 107 e o canto mais próximo já em r ≈ 136).
- **Principal:** a marca abre (um gesto só). **Secundárias:** nenhuma.
- **Transição:** a rosca pousa em 0° no mesmo quadro em que o ponto começa a inspirar (Q3).

#### Q3 — Nasce o pedido · 1,60–2,20 s · q 48–65

- **Composição:** a marca aberta; a ficha aparece na borda oeste do ponto.
- **Entra/sai:**
  - O ponto encolhe 1 → 0,96 (`sair` 0,12: 1,60–1,72) e volta a 1 (`entrar` 0,20:
    1,72–1,92): o empurrão.
  - A ficha sai **de trás do ponto** (mascarada pela borda dele) pelo raio de −170°, de
    r 0 até o trilho r 101 (`ponto` 0,38: 1,66–2,04), com overshoot radial ≤ 4 % (só ela
    tem esse direito).
  - Ao pousar no trilho nasce o rastro: o segmento "chega" começa a acender em `terracota`
    exatamente sob a ficha.
- **Principal:** o pedido. **Secundária:** o ponto.
- **Transição:** causa → efeito. Em 2,05 (ainda neste quadro) o canto TL se desprende: o
  pedido chamou o Salão.

#### Q4 — O Salão acorda · 2,20–3,30 s · q 66–98 (antecipa em 2,05)

- **Composição:** Salão abre no alto à esquerda; TR, BR e BL continuam dormindo na marca
  aberta; P1 vira aba sob a janela (18 px de vão). Diagrama M2 (§3) logo depois.
- **Entra/sai:**
  - L do TL vai em linha reta da marca aberta até (330, 290) (`mover` 0,55: 2,05–2,60) e
    afina até o colchete (morph 0,35: 2,25–2,60; braços 64 → 9 px, comprimento 104 → 72 px,
    raio externo 48 → 18).
  - A janela abre pela dobradiça a partir do colchete, para a direita e para baixo:
    horizontal 2,50–2,95, vertical 2,56–3,01 (`entrar` 0,45); moldura carvão 55 %.
  - O pedido anda −170° → −135° (`mover` 0,60: 2,25–2,85), rastro `terracota` até −135°;
    para e espera.
  - Conteúdo (`conteudo` 0,40, escalonamento 0,08): chão `terracota200` sobe 2,75 → mesa
    sobe mascarada pelo chão 2,83 → luminária `mostarda` desce no fio (o fio se desenha do
    topo) 2,91 → cliente em pé desliza 18 px da borda esquerda 2,99 → garçom (bandeja
    erguida, tablet no avental) desliza da direita 3,07; fim 3,47. A plaquinha da mesa
    entra apagada (`pedra`).
  - Nó da rosca em −135° surge 2,95 (`ponto` 0,18); o conector se desenha até (630, 520)
    3,05–3,30 (`desenhar` 0,25); o nó de encaixe surge 3,20 (`ponto` 0,18).
  - S2 cresce 3,10–3,35 (`entrar` 0,25).
- **Principal:** a janela abrindo, depois a cena. **Secundárias:** pedido se aproximando,
  conector, S2.
- **Transição:** o nó de encaixe acende vazio (branco com contorno): é o convite; o
  pedido salta no quadro seguinte.

#### Q5 — Recebe · 3,30–4,30 s · q 99–128

- **Composição:** como M2 (§3): o pedido encaixado na borda direita do Salão, rastro
  aceso de −170° a −135°, três L dormindo.
- **Entra/sai:**
  - O pedido salta pelo conector e encaixa no nó (`mover` 0,25: 3,30–3,55).
  - O cliente ergue a mão (`entrar` 0,30: 3,45–3,75).
  - O garçom vira o tablet: um cartão vivo entra na tela (forma local do pedido; desliza
    0,30: 3,70–4,00).
  - A plaquinha acende `terracota` (`ponto` 0,18: 3,95).
  - Micro-laço: a luminária balança ±2° (período 2,4 s, a partir de 3,60).
  - O ladrilho ▷▷ rola para dentro como cubo chapado (`girar` 0,50: 3,85–4,35): o
    "Conecta" esperando entre Salão e Cozinha.
- **Principal:** o garçom recebe. **Secundárias:** plaquinha, luminária, ▷▷.
- **Transição:** o pedido desencaixa e a tela do tablet esfria.

#### Q6 — Conecta: a Cozinha acorda · 4,30–5,70 s · q 129–170

- **Composição:** Salão feito à esquerda; Cozinha abre no alto à direita; BR e BL
  dormindo; ▷▷ no alto, no meio.
- **Entra/sai:**
  - O pedido desencaixa (`mover` 0,20: 4,30–4,50). Salão vai a feito: o cartão vivo do
    tablet vira `salvia200` com check `salvia800` (0,20: 4,35–4,55); o cliente baixa a mão;
    a luminária assenta em 0° até 5,20.
  - O pedido anda −135° → −41° (`mover` 0,80: 4,50–5,30; 166 px): o rastro termina "chega"
    e começa "cozinha" (`mostarda`).
  - Quando ele passa pelo topo (≈ 4,90), os dois chevrons do ▷▷ enchem de `terracota200`
    um depois do outro (`ponto` 0,18: 4,88 e 4,98). Recebe → Conecta.
  - L do TR vai até (1224, 270) e afina (`mover` 0,55: 4,50–5,05; morph 4,70–5,05); a
    janela abre para a esquerda e para baixo: horizontal 4,95–5,40, vertical 5,01–5,46.
  - Conteúdo (0,40, esc. 0,08): chão `mostarda200` 5,20 → bancada com fogão de 2 bocas e
    panela 5,28 → tela do KDS (moldura carvão) sobe no suporte 5,36 com 3 cartões brancos
    (esc. 0,04) → cozinheiro(a) (dólmã branca, touca, avental `terracota`) desliza da
    borda esquerda 5,44; fim 5,84.
  - Nó da rosca em −41° 5,35; conector até (900, 528) 5,45–5,70; nó de encaixe 5,62.
  - Sino do passe, C2 e o conector ortogonal com ponto `mostarda` crescem 5,45–5,75.
- **Principal:** o pedido viaja, depois a Cozinha abre. **Secundárias:** ▷▷, conector,
  sino/C2, Salão assentando.
- **Transição:** o pedido chega a −41° em 5,30 e espera 0,4 s parado enquanto a cena pousa.

#### Q7 — Prepara → Pronto · 5,70–7,30 s · q 171–218

- **Composição:** a Cozinha é o palco; o resto está parado.
- **Entra/sai:**
  - Encaixe (5,70–5,95).
  - O cartão vivo entra pela esquerda na primeira casa do KDS; os 3 brancos andam uma casa
    e o último sai pela direita, mascarado pela tela (`mover` 0,35: 5,90–6,25). A fila anda.
  - A plaquinha do Salão vira `mostarda` (6,00): eco discreto.
  - O(a) cozinheiro(a) vira para o fogão: cabeça 4°, braço com espátula sobe (6,05–6,35).
  - Micro-laços: vapor (3 linhas se desenham e se apagam, período 1,2 s) desde 6,10;
    chama alterna 2 formas a cada 0,4 s.
  - A barra de tempo do cartão cresce (`linear` 0,70: 6,25–6,95).
  - **Pronto:** o cartão sobe para o trilho do passe no topo da tela (`mover` 0,25:
    6,95–7,20); o sino bate (o badalo inclina, 2 arcos de som surgem — `ponto` 0,18: 7,10).
- **Principal:** o cartão no KDS. **Secundárias:** cozinheiro(a), vapor/chama, sino.
- **Transição:** o sino chama a Entrega: o pedido corre o segmento "pronto" e o canto BR
  parte junto com ele.

#### Q8 — O pronto corre: a Entrega acorda · 7,30–8,80 s · q 219–263

- **Composição:** Salão e Cozinha feitos no alto; a Entrega abre embaixo à direita; só o
  BL dorme.
- **Entra/sai:**
  - Desencaixe 7,30–7,50; o cartão do KDS vai a feito (`salvia200` + check, 7,35–7,55);
    vapor e chama param até 7,90.
  - O pedido anda −41° → 43° (`mover` 0,80: 7,50–8,30; 148 px): termina "cozinha",
    **acende "pronto" inteiro** (`terracota500`, −12° → 28°) e entra em "entregue"
    (`salvia`) até 43°.
  - L do BR vai até (1266, 1062) e afina (`mover` 0,55: 7,50–8,05); a janela abre para a
    esquerda e para cima: horizontal 7,95–8,40, vertical 8,01–8,46.
  - Conteúdo: mapa de 12 quarteirões `salvia`/`salvia200` em ruas de 0,5u, chegando como
    ladrilhos a partir do canto da dobradiça (`ladrilho` 0,30, esc. 0,03: 8,15–8,63; contam
    como uma ação); a casa de destino surge na metade esquerda do mapa, perto de
    (1036, 906) (`ponto` 0,18: 8,55); a faixa de elevação embaixo (2,75u) recebe o
    motoboy parado (capacete `mostarda`, jaqueta `terracota`, bag `terracota900`), que
    desliza da direita 8,45–8,85.
  - O celular sobe preso à borda superior (8,50–8,85), tela `salvia200` vazia; E2 cresce
    à direita da janela (`entrar` 0,25: 8,60–8,85).
  - Nó da rosca em 43° 8,45; conector até (906, 786) 8,55–8,80; nó de encaixe 8,72.
- **Principal:** o pronto correndo, depois a Entrega abrindo. **Secundárias:** mapa/moto,
  celular/E2, conector.
- **Transição:** o nó de encaixe fica no canto do mapa: ele **é** o restaurante no mapa.

#### Q9 — Leva → Entregue · 8,80–10,30 s · q 264–308

- **Composição:** como M3 (§3): três janelas abertas, rastro até 43°, pedido encaixado no
  canto do mapa, rota inteira, pino na casa.
- **Entra/sai:**
  - Encaixe 8,80–9,05.
  - A rota sai do nó: tracejado `terracota500` (4,5 px, traço 12 / vão 8) pelas ruas, com 2
    dobras de 90°, até a casa (`desenhar` 0,70: 9,05–9,75).
  - O motoboy "anda" na faixa de elevação: rodas de 4 raios giram e 3 postes/árvores passam
    da direita para a esquerda no fundo (`linear` 9,05–9,95, desacelerando até 10,10). A
    moto fica no lugar; o fundo é que anda.
  - O pino `terracota500` cai na casa e quica 6 px uma vez (`ponto` 0,20: 9,75–9,95).
  - A plaquinha do Salão vira `salvia` (9,80): o mesmo evento nos dois canais.
  - A notificação desliza na tela do celular: cartão `salvia200` com ponto vivo e 2 barras
    de texto (`entrar` 0,30: 9,90–10,20).
  - Figurantes: a linha de chão se desenha (9,90–10,20) e gerente e cliente deslizam 18 px
    para dentro (0,40, esc. 0,10: 9,95–10,45); conector ortogonal da borda inferior da
    Entrega até um ponto `mostarda` em (1206, 1130), entre os dois.
- **Principal:** a rota, depois o pino. **Secundárias:** moto, notificação, figurantes
  (a plaquinha é micro).
- **Transição:** o pedido desencaixa e a rota esfria.

#### Q10 — O Caixa acorda · 10,30–11,70 s · q 309–350

- **Composição:** a última janela abre embaixo à esquerda, logo acima da zona do texto.
- **Entra/sai:**
  - Desencaixe 10,30–10,50; a rota vira `terracota200` (10,35–10,60), o pino vira
    `salvia800` com ponto branco (10,40), as rodas param.
  - O pedido anda 43° → 126° (`mover` 0,80: 10,50–11,30; 146 px): termina "entregue" e
    começa "pago" (`salvia800`).
  - L do BL vai até (402, 966) e afina (`mover` 0,50: 10,50–11,00); a janela abre para a
    direita e para cima: horizontal 10,90–11,35, vertical 10,96–11,41. A borda de baixo
    fica em y 966, a 14 px da zona do texto: nada passa daí.
  - Conteúdo (0,40, esc. 0,08): chão `pedra` 11,15 → celular com QR abstrato (padrão de
    quadradinhos, ilegível) à esquerda 11,23 → maquininha (corpo carvão, tela `salvia200`
    apagada, teclado de pontos) no meio 11,31 → nota enrolada saindo do topo dela 11,39;
    fim 11,79.
  - Nó da rosca em 126° 11,30; conector até (654, 798) 11,45–11,70; nó 11,62.
  - X2 cresce 11,40–11,65.
- **Principal:** o Caixa abrindo. **Secundárias:** pedido, conector, X2, Entrega assentando.
- **Transição:** o pedido espera 0,4 s no trilho.

#### Q11 — Pago · 11,70–12,90 s · q 351–386

- **Composição:** o Caixa é o palco; todo o resto está feito.
- **Entra/sai:**
  - Encaixe 11,70–11,95.
  - A tela da maquininha acende uma barra viva (o total, sem número; 11,90–12,10).
  - Um cartão (`mostarda` com faixa carvão) desce da borda superior, mascarado pela
    moldura, até encostar na maquininha (`mover` 0,35: 12,05–12,40); os 3 arcos de
    aproximação pulsam (`ponto`, esc. 0,06: 12,30–12,48).
  - A tela vira `salvia200` (12,45); a nota desenrola 12 px, dentro da janela (`entrar`
    0,30: 12,45–12,75); o check `salvia800` carimba a nota (`ponto` 0,18: 12,65).
  - O cartão sobe e sai (`sair` 0,20: 12,70–12,90).
- **Principal:** o pagamento. **Secundárias:** arcos, nota.
- **Transição:** o pedido desencaixa para a volta final.

#### Q12 — Volta às pessoas · mesmo ritmo · 12,90–14,70 s · q 387–440

- **Composição:** o clímax, diagrama M4 (§3): as quatro janelas no estado feito, a rosca
  inteira acesa, os quatro conectores, as 8 barras e 3 ladrilhos, os figurantes.
- **Entra/sai:**
  - Desencaixe 12,90–13,10.
  - O pedido anda 126° → 186° (`mover` 0,45: 13,10–13,55; 106 px): "pago" acende até o
    fim; **a rosca está completa**.
  - O pedido mergulha pelo raio de 186° e entra por trás do ponto (`mover` 0,25:
    13,55–13,80): some a 4° de onde nasceu (saiu por −170°, entra por −174°).
  - **A batida** "Pessoas no centro. Operação no mesmo ritmo.": o ponto pulsa
    1 → 1,04 → 1 (0,32 s: 13,78–14,10) e, nos **mesmos quadros**, os 4 colchetes pulsam
    9 → 12 → 9 px.
  - Repouso 14,10–14,70 com ≤ 3 micro-laços: luminária ±1°, vapor fino na Cozinha e o
    gerente que ergue o braço e aponta para a rosca (`entrar` 0,40: 13,85–14,25, e fica).
- **Principal:** a volta e a batida. **Secundárias:** gerente, micro-laços.
- **Transição:** a onda de recolhimento começa pelo Salão, no mesmo sentido do pedido.

#### Q13 — Recolher · 14,70–16,00 s · q 441–479

- **Composição:** o cacho se desfaz janela a janela de volta para a marca aberta.
- **Entra/sai:** onda horária com escalonamento 0,11 s (Salão 14,70 · Cozinha 14,81 ·
  Entrega 14,92 · Caixa 15,03). Para cada janela, contando do seu início:
  - t 0,00–0,15: o conector se apaga de volta para a rosca e os nós somem (`sair`);
  - t 0,05–0,25: o conteúdo afunda no chão (`sair` 0,20, esc. 0,02; pessoas deslizam 18 px
    para fora); as barras e os ladrilhos da estação recolhem pelo eixo longo;
  - t 0,05–0,35: o(s) segmento(s) da estação esvazia(m) no sentido anti-horário, aceso →
    apagado (`desenhar` 0,30): a barra de progresso rearma;
  - t 0,20–0,51: a janela fecha no colchete (`sair` 0,25, vertical 0,06 s antes do
    horizontal: o inverso da abertura);
  - t 0,51–0,96: o colchete engrossa no L (morph 0,35) e volta à posição da marca aberta
    (`mover` 0,45).
  - Figurantes saem com a Entrega (`sair` 0,20: 14,97–15,17); o ▷▷ rola para fora com o
    Salão (`girar` 0,40: 14,75–15,15). P1–P4 ficam. Última peça pousa em 15,99.
- **Principal:** a onda. **Secundárias:** os segmentos esvaziando (fazem parte da onda).
- **Transição:** com os quatro L na marca aberta e a rosca toda apagada, o quadro é o
  mesmo do fim do Q2: o filme está rebobinado até o estado aberto.

#### Q14 — A marca se fecha · 16,00–17,00 s · q 480–509

- **Composição:** de volta ao pôster.
- **Entra/sai:**
  - Rosca → anel (`mover` 0,60: 16,00–16,60): 46 → 12 px, raio médio 101 → 92, os vãos
    fecham, as 5 cores apagadas convergem para `terracota` 25 %, o contorno carvão vai a
    alfa 0 e o conjunto gira 0° → +24° (horário, como no Q2).
  - Os cantos voltam 45 px pela diagonal até a posição exata da marca (`mover` 0,45, esc.
    0,04 TL → BL: 16,20–16,77). Ordem de segurança: a rosca afina antes (a 16,40 a borda
    está em r ≈ 102 e o canto mais próximo em r ≈ 118).
  - 16,77–17,00 (q 503–509): parado, idêntico ao q 0.
- **Transição:** q 509 → q 0 sem corte (§4).

## 3. Diagramas da composição (4 momentos)

Gerados a partir das coordenadas deste documento: 1 coluna = 20 px, 1 linha = 40 px do
master (72 × 36). Rótulos só existem no diagrama; o vídeo não tem texto.

```
.      zona calma (só papel)               ~ :    recorte mobile central 720×480
%      marca: canto em L ou colchete       #      ponto central
,      anel fino (só no pôster)            o      rosca apagada      @  rosca acesa
*      o pedido                            O      nó de encaixe      \ / -  conector
=      barra decorativa                    >  ladrilho ▷▷   b  sino do passe   p  celular
! - V  rota (Entrega) e pino na casa       _      chão / linha dos figurantes
i      figurante (2 linhas = 1 pessoa)
```

**M1 — Pôster (q 0 ≡ q 509).** A marca sozinha no papel, P1–P4 em órbita parada.

```
+------------------------------------------------------------------------+
|.....................                                           ........|
|.....................                                           ........|
|.....................                                           ........|
|.....................                                           ........|
|.....................                                           ........|
|.....................                                           ........|
|                                                                        |
|                                   =======                              |
|                                                                        |
|                                                                        |
|                                                                        |
|                                                                        |
|                  ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~                  |
|                  :            %%%%%%  %%%%%%        :                  |
|                ===========    %%%%%%  %%%%%%        :                  |
|                  :              ,  ####  ,         ==                  |
|                  :              ,  ####  ,         ==                  |
|                  :            %%%%      %%%%       ==                  |
|                  :            %%%%%%,,%%%%%%        :                  |
|                  :             %%%%%  %%%%%         :                  |
|                  :                                  :                  |
|                  :                                  :                  |
|                  :                                  :                  |
|                  ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~                  |
|                                                                        |
|........................................                                |
|........................................                                |
|........................................ =========                      |
|........................................                                |
|........................................                                |
|........................................                                |
|........................................                                |
|........................................                                |
|........................................                                |
|........................................                                |
|........................................                                |
+------------------------------------------------------------------------+
```

**M2 — Recebe (q 115, 3,83 s).** Salão aberto, pedido encaixado, rastro de −170° a −135°,
três estações dormindo na marca aberta.

```
+------------------------------------------------------------------------+
|.....................                                           ........|
|.....................                                           ........|
|.....................                                           ........|
|.....................                                           ........|
|.....................                                           ........|
|.....................                                           ........|
|                                                                        |
|                %%%%-----------+   =======                              |
|                %              |                                        |
|                |     SALAO    |                                        |
|                |  garcom mesa |                                        |
|                |              |                                        |
|                |______________|~~~~~~~~~~%%%%%~~~~~~~                  |
|                +--------------*\\ oooooo %%%%%      :                  |
|                ===========      @@o    ooo          :                  |
|              ==  :             @@  ####  oo        ==                  |
|                  :             oo  ####  oo        ==                  |
|                  :             ooo      ooo        ==                  |
|                  :          %%%  oooooooo  %%%      :                  |
|                  :          %%%%%        %%%%%      :                  |
|                  :          %%%%%        %%%%%      :                  |
|                  :                                  :                  |
|                  :                                  :                  |
|                  ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~                  |
|                                                                        |
|........................................                                |
|........................................                                |
|........................................ =========                      |
|........................................                                |
|........................................                                |
|........................................                                |
|........................................                                |
|........................................                                |
|........................................                                |
|........................................                                |
|........................................                                |
+------------------------------------------------------------------------+
```

**M3 — Leva → Entregue (q 296, 9,87 s).** Três janelas, rastro até 43° ("pronto" aceso),
pedido no canto do mapa, rota inteira, pino na casa; só o Caixa dorme.

```
+------------------------------------------------------------------------+
|.....................                                           ........|
|.....................                                           ........|
|.....................                                           ........|
|.....................                                           ........|
|.....................                                           ........|
|.....................                                    ====   ........|
|                                             +------------%%%%          |
|                %%%%-----------+   =======   |               %          |
|                %              |             |    COZINHA    |          |
|                |     SALAO    |             |   KDS  fogao  |          |
|                |  garcom mesa |    >>>>     |               |          |
|                |              |    >>>>     |               |          |
|                |______________|~~~~~~~~~~~~~|_______________|          |
|                +--------------O\\ @@@@@@  --O---------------+          |
|                ===========      @@@    @@@-         :   bbbb           |
|              ==  :             @@  ####  @@        ==   bbbb           |
|                  :             oo  ####  @@        ==                  |
|                  :             ooo      @@@        ==     pppp         |
|                  :          %%%  oooooooo-- +-----------------+        |
|                  :          %%%%%         --*-----! :         |        |
|                  :          %%%%%           |     ! : ENTREGA |        |
|                  :                          |     ! :    mapa |        |
|                  :                          |     V :         |        |
|                  ~~~~~~~~~~~~~~~~~~~~~~~~~~~|~~~~~~~~         |        |
|                                             |  moto (elevacao)|==      |
|........................................     |_________________%        |
|........................................     +--------------%%%%        |
|........................................ =========                      |
|........................................                                |
|........................................                                |
|........................................                                |
|........................................                                |
|........................................                                |
|........................................                                |
|........................................                                |
|........................................                                |
+------------------------------------------------------------------------+
```

**M4 — Clímax "mesmo ritmo" (q 425, 14,17 s).** As quatro janelas feitas, rosca inteira
acesa, pedido de volta dentro do ponto, figurantes olhando.

```
+------------------------------------------------------------------------+
|.....................                                           ........|
|.....................                                           ........|
|.....................                                           ........|
|.....................                                           ........|
|.....................                                           ........|
|.....................                                    ====   ........|
|                                             +------------%%%%          |
|                %%%%-----------+   =======   |               %          |
|                %              |             |    COZINHA    |          |
|                |     SALAO    |             |   KDS  fogao  |          |
|                |  garcom mesa |    >>>>     |               |          |
|                |              |    >>>>     |               |          |
|                |______________|~~~~~~~~~~~~~|_______________|          |
|                +--------------O\\ @@@@@@  --O---------------+          |
|                ===========      @@@    @@@-         :   bbbb           |
|              ==  :             @@  ####  @@        ==   bbbb           |
|                  :             @@  ####  @@        ==                  |
|                  :             @@@      @@@        ==     pppp         |
|                  :               @@@@@@@@-- +-----------------+        |
|                  : +-----------O//        --O-----! :         |        |
|                  : |           |            |     ! : ENTREGA |        |
|                === |   CAIXA   |            |     ! :    mapa |        |
|                  : |  maq nota |            |     V :         |        |
|                  ~~%___________|~~~~~~~~~~~~|~~~~~~~~         |        |
|                    %%%%--------+            |  moto (elevacao)|==      |
|........................................     |_________________%        |
|........................................     +--------------%%%%        |
|........................................ =========       i    i         |
|........................................                 i    i         |
|........................................          _________________     |
|........................................                                |
|........................................                                |
|........................................                                |
|........................................                                |
|........................................                                |
|........................................                                |
+------------------------------------------------------------------------+
```

(A borda inferior do Caixa, em y 966, cai na mesma linha de 40 px da zona do texto, que
começa em y 980; no master são 14 px de folga.)

## 4. A emenda do loop

- **q 509 ≡ q 0 bit a bit.** Cantos na posição exata da marca (opacidade 1/.72), anel r 92 /
  12 px / 25 %, ponto em escala 1, pedido em r 0 com opacidade 0 (não confiar só na
  máscara do ponto), P1–P4 nos mesmos pixels, nenhum micro-laço com fase pendente
  (luminária, vapor, chama e rodas zerados antes de 15,0 s).
- **32 quadros parados** na emenda (q 503–509 + q 0–23 = 1,07 s): o olho lê como respiro da
  marca, não como corte. É também o pôster do modo leve.
- **Continuidade de sentido:** tudo gira e anda no sentido horário (Q2 −24° → 0°; pedido
  −170° → 186°; onda do Q13; Q14 0° → +24°). O salto +24° → −24° na emenda é invisível
  porque o anel do pôster é uniforme.
- **A volta fecha no mesmo lugar:** o pedido sai do ponto por −170° e entra por 186°
  (= −174°): 4° de diferença, a mesma "porta".
- **Estado aberto como espelho:** fim do Q2 = fim do Q13 (marca aberta, rosca apagada); o
  Q14 é o Q2 tocado de trás para a frente, com as mesmas curvas espelhadas.
- **Prova no render:** diferença zero entre q 0 e q 509 (PSNR infinito no ffmpeg) e o MP4
  tocado 3 vezes em laço no navegador, olhando a emenda.

## 5. Mobile (≤ 820 px): o recorte 720×480

O que o login faz hoje (`login.css`, `LoginMotion.tsx`): no mobile entra **outro arquivo**,
720×480, numa faixa de 240 px de altura (140 px em tela baixa), com `object-fit: cover` e
`object-position: center 58%`. O mesmo arquivo entra em **qualquer aparelho de toque**
(`pointer: coarse`), mesmo com mais de 820 px.

**Recorte pedido (central 1:1: x 360–1080, y 480–960).** Numa faixa de 240 px em tela de
390 px (escala 0,54), aparece o master em y ≈ 501–944, largura inteira do recorte.

- Pôster: a marca inteira (y 514–786), P1 cortada pela borda esquerda, P3 inteira.
- Jornada: a rosca inteira e os **quatro nós de encaixe** (y 520–798): a volta do pedido e
  o rastro se leem de ponta a ponta. Caixa quase inteiro (maquininha, nota, check);
  Entrega com o mapa, a rota e a casa (casa na metade esquerda, x ≤ 1080, y ≤ 940); do
  Salão e da Cozinha só a faixa do chão e os pés.
- Problemas: os L da marca aberta vão até y 469, então o topo de TL e TR perde 11 px no
  arquivo e ~32 px na faixa de 240 durante 1,0–4,5 s. Na faixa de 140 px só aparece
  y ≈ 608–867: o pôster vira meio logo e o alto da rosca some.

**Recorte recomendado (testar no animatic):** janela de 840×560 centrada em (760, 664) — x
340–1180, y 384–944 — reduzida para 720×480 (×0,857), gerada pelo mesmo renderizador.

- Faixa de 240: mostra y ≈ 409–925 — a marca aberta inteira, a rosca, os 4 nós, a metade de
  baixo do Salão e da Cozinha (tablet, plaquinha, cozinheiro), o Caixa até o chão e o mapa
  da Entrega com rota e casa.
- Faixa de 140: mostra y ≈ 534–835 — a rosca perde ~8 px no topo e o pôster ~20 px (contra
  ~95 px no recorte central).
- Custo: o pedido fica com ~10 px de diâmetro no celular (contra ~12 px no 1:1). Se sumir,
  o arquivo mobile pode ser renderizado com a ficha em r 13 (é outro render).

Em qualquer dos dois recortes a história mobile é **rosca + pedido + nós**: o pedido
salta, o nó enche, o rastro anda. Por isso os nós de encaixe ficam todos a ≤ 200 px do
centro. Em tablets (painel grande, arquivo 720×480 ampliado ~1,7×) só o miolo aparece
(x ≈ 494–1026 do master), e os quatro nós continuam dentro.

## 6. Riscos

1. **Duração.** 17 s (510 q) contra o token de 16 s: atualizar `FRAME.seconds`; o MP4 cresce
   ~6 % contra o orçamento de 2 MB.
2. **Composição completa curta.** As quatro janelas juntas só existem de 11,4 s a ~15,0 s;
   em 75 % do laço o quadro está "incompleto" (1 a 3 janelas). Cada estado parcial precisa
   ser bonito sozinho: a marca aberta com L dormindo e P1–P4 seguram o peso. No começo
   (só o Salão aberto) o peso cai para cima-esquerda. Conferir quadros parados em 3,8 /
   6,5 / 9,9 s no animatic.
3. **Ritmo apertado.** Entre o canto partir e o pedido encaixar há ~1,2 s por estação. Se
   ficar corrido, o primeiro corte é a espera do pedido (0,4 s); o segundo é subir para
   18 s (540 q).
4. **Lógica salão × delivery.** Um pedido recebido à mesa que sai de moto. A leitura
   pretendida é "o sistema cobre os quatro postos", e a plaquinha ("mesmo evento em dois
   canais") ajuda. Se o dono estranhar, o Salão vira balcão (pedido para viagem): muda o
   desenho, não o roteiro.
5. **Duas manchas vivas.** Depois de 8,3 s o segmento "pronto" aceso tem a cor do pedido.
   Ele está parado e o pedido tem contorno e ponto branco; se confundir mesmo assim,
   "pronto" aceso passa a `terracota900`.
6. **Colisão rosca × cantos** na abertura e no fechamento. As margens estão calculadas
   (≥ 16 px em repouso) e a ordem resolve: cantos saem antes; a rosca afina antes. Conferir
   os quadros 24–48 e 480–503 um por um.
7. **Mobile e toque.** O recorte central corta a marca aberta e a faixa de 140 px mostra meio
   logo (§5). Tablets e notebooks de toque recebem o arquivo de 720×480 no painel grande,
   ampliado ~1,7×: fica mole. Esse defeito vem do pipeline atual, não deste roteiro, mas
   aparece nele.
8. **Telas de 821–1100 px** (`object-position: 60% 55%`) cortam as laterais: figurantes, E2 e
   celular (x > 1176) podem sumir. Nada da história depende deles.
9. **Excesso de checks** no clímax (tablet, KDS, nota) pode parecer lista de tarefas. Se
   pesar, "feito" vira só troca de cor e o check fica exclusivo do Caixa (pago).
10. **14 px até a zona do texto.** A nota que desenrola no Caixa fica limitada a 12 px e
    dentro da janela; nada da cena passa de y 966.
11. **Emenda frágil.** O salto de −24°/+24° só é invisível porque o anel do pôster é
    uniforme e sem contorno; qualquer contorno ou marca no anel do pôster expõe a emenda.
12. **Pôster.** A recomendação é marca + P1–P4 (órbita calma, promete o cacho). A
    alternativa, só a marca, também funciona no laço porque P1–P4 nunca se movem. Decidir
    comparando os dois parados, do tamanho do painel do login.
