# O turno no mesmo pulso — storyboard (16/10/2026, rodada da crítica)

Filme da seção `#visao` do site ("O turno inteiro, no mesmo pulso." — "Salão, cozinha, caixa e
delivery no mesmo painel, com a Sinapse apontando o próximo passo."). Lei visual:
`art/login-motion-flat/01-estilo.md`; régua: o filme do login. Contrato e ferramentas:
`art/site-motions/README.md`; medidas da seção: `art/site-motions/00-secoes.md`. Esta versão aplica a
crítica independente (`CRITICA.md`, E1–E8 e D1–D6); o que mudou e por quê está em `NOTAS.md`.

Master **1440 × 810 (16:9)**, fundo **#f3efe7** (o `body` do site, = `PALETTE.marfim`: janela neutra
aqui é papel ou branco, nunca marfim). **16,0 s, 30 fps, 480 quadros**, q 480 ≡ q 0. `POSTER` = q 428
(o painel cheio, para o modo parado e o Save-Data); `START_FRAME` = q 0 (só o coração). Os números
finais moram na tabela `T` de `film.js`.

## A ideia em uma frase

O turno é um **coração**: cada estação faz a sua parte **no seu tempo** e manda um ponto para o painel;
os quatro pontos **chegam juntos** e o coração **bate em resposta** — é isso o "mesmo pulso". O painel
**se monta por batidas, quatro de cada vez**, e **se desmonta por diástole**. No meio, a Sinapse **se
adianta ao pico**: aponta uma mesa livre, o garçom a abre e os clientes chegam.

## Composição (px do master; grade de 48 ancorada no centro 720, 405)

```
 x 288            600     840 864             1152
 y 45  ╭─ SALÃO (cena) ──┬─ MAPA DO ──┐ ┌─ COZINHA (cena) ──╮  y 69
       │ garçom, a mesa  │  SALÃO     │ │ cozinheiro, fogão │
 y 237 ╰─(L TL)──────────┤ 4 mesas    │ │            (L TR) │
                         └─────●──────┘ └───────────────────┤  y 285
 y 285 ┌─ CAIXA ─────────┐     ┃       ┌─ KDS ──────────────┤
       │ maquininha,     ●━━━━ (●) ━━━━● esteira de comandas │   o coração: ponto + anel
       │ cartão, Pix     │     ┃       │ o passe            │   (os L moram nos cantos)
 y 525 ├─ O TURNO ───────┤ ┌───●──────┐└────────────────────┘
       │ a curva         │ │ MAPA DAS │ ┌─ MOTOBOY (cena) ──╮  y 573
 y 741 ╰─(L BL)──────────╯ │ ENTREGAS │ │ a rua, sempre      │
                           └──────────┘ ╰────────────(L BR)─╯  y 765
  gerente ▏ (x 232)
```

| Janela | Retângulo (x, y, w × h) | Fundo | Dobradiça (borda presa) | Papel |
|---|---|---|---|---|
| Salão (cena) | 288, 45, 312 × 192 | terracota100 / chão terracota200 | direita (com o mapa) | o garçom só com a maquininha (o modelo comum dos filmes, na cintura); a mesa de dois, vazia no começo; colchete TL |
| Mapa do salão | 600, 69, 240 × 192 | papel | baixo (o nó, 720 × 261) | 4 mesas a 1,3×; cadeiras cheias = ocupada; o garçom é um ponto com coque |
| Cozinha (cena) | 864, 69, 288 × 216 | mostarda100 / mostarda200 | baixo (com o KDS) | o C2 do login (escala 0,92), prateleira e passe; colchete TR |
| KDS | 864, 285, 288 × 240 | mostarda100 / passe mostarda200 | esquerda (o nó, 864 × 405) | a esteira de 4 comandas |
| Motoboy (cena) | 840, 573, 312 × 192 | salvia100 / rua salvia200 | esquerda (com as entregas) | o E4 do login (escala 1,25); a rua anda sempre; colchete BR |
| Mapa das entregas | 600, 549, 240 × 192 | salvia100 | cima (o nó, 720 × 549) | a loja, 4 casas e a moto |
| O turno (gráfico) | 288, 525, 288 × 216 | branco | cima (com o caixa) | a curva da receita (6 pontos) e a projeção do pico; colchete BL |
| Caixa | 288, 285, 288 × 240 | branco / balcão pedra | direita (o nó, 576 × 405) | a maquininha, o cartão e a plaquinha do Pix |

- **O mapa da marca** (D1): TL salão, TR cozinha, BR entregas, BL caixa — o mesmo do herói, da Sinapse e
  dos canais. Os **quatro L da marca** viram colchetes terracota (16 px, raio 48 = o canto-memória) nos
  cantos de fora das quatro cenas, nas opacidades da marca (TL e BR 1; TR e BL 0,72). **A marca compacta
  não aparece em nenhum quadro**: no centro ficam só o ponto (r 34) e o anel (r 62). A marca está aberta
  sobre o turno inteiro.
- **Os fios** saem do anel nas quatro direções até os nós na borda dos ladrilhos de sistema, todos a
  144 px do centro (2,5 px a 55 %: leem no celular).
- **Silhueta em degraus** (D2): as cenas TL e BR saem 24 px para fora; os canais de 24 px abrem nos
  quatro lados.
- **Periferia**: 6 peças (hachura, quadrado carvão, barra sálvia, quadrado mostarda, quadrado vazado,
  barra terracota com tampa) chegam com a janela a que pertencem; 2 pontas livres com ponto mostarda nos
  canais de cima e de baixo; a gerente com o tablet, num chão fino à esquerda do gráfico.
- **Zonas calmas**: nenhum texto do site fica por cima do filme. Declaro calmas as bordas que o celular
  corta (x < 168 e x > 1272): só fundo.

## A batida de rotina (a causa no lugar certo, E4)

| Quadros (batida em b) | O que acontece |
|---|---|
| b − 19 … b − 13 | **o evento acontece na estação**, em cascata horária de 2 q (salão b − 19, cozinha b − 17, rua b − 15, caixa b − 13): no mapa uma mesa muda (ocupa, paga, é servida, libera); no KDS a comanda pronta sobe e as outras andam (um movimento); nas entregas a moto chega à casa (✓ na casa); no caixa o cartão encosta ou o QR do Pix fica sálvia (a tela da maquininha aprova) |
| e … e + 4 | no lugar exato da mudança **nasce o ponto terracota** (o ponto da marca, r 10): a mesma forma nas quatro estações |
| e + 4 … b | o ponto vira **faísca** e corre para dentro: do evento ao nó (o nó pulsa quando ela passa) e do nó ao anel. As viagens duram 15, 13, 11 e 9 q: **as quatro chegam ao anel no quadro b** |
| b | **o coração bate em resposta** (ponto +12 %, anel e os 4 L dos cantos +7 px para fora no mesmo quadro); o gráfico desenha o ponto seguinte (10 q); o ponto "agora" do gráfico bate junto |
| b + 1 … b + 10 | um eco fino sai do coração e passa por baixo das janelas; as **molduras dos quatro ladrilhos acendem juntas** (3,5 px, carvão 80 %) e apagam: "todo mundo vê o mesmo" |
| depois | repouso (só a rua, o vapor e, quando há, a moto do mapa) |

As pessoas **não** batem no compasso: a rua anda em velocidade constante (0,6 px/q, a moto nunca para) e
o cozinheiro joga a frigideira no tempo dele (q 268 e q 392, fora das batidas e dos ecos).

## Quadros

| # | Tempo | Quadros | O que se vê | Ação principal |
|---|---|---|---|---|
| 1 | 0,0–0,47 s | q 0–13 | **Abertura**: só o coração — o ponto **com o anel visível** (nunca o ponto sozinho, que é o começo da Sinapse) — e a gerente olhando para ele. | parado (≡ q 468–479) |
| 2 | 0,47–1,1 s | q 14–32 | **1ª sístole** (q 20): o ponto inspira e bate; os **4 fios disparam juntos** do anel e os 4 nós surgem. | os fios |
| 3 | 1,3–1,9 s | q 38–57 | **2ª sístole** (q 44): os **4 ladrilhos de sistema abrem juntos**, cada um preso ao seu nó (o conteúdo escala com a dobradiça); o eco sai. | os ladrilhos |
| 4 | 2,1–2,7 s | q 62–82 | **3ª sístole** (q 68): as **4 cenas desdobram juntas** a partir dos ladrilhos (salão para a esquerda, cozinha para cima, moto para a direita, gráfico para baixo): o cata-vento gira sem girar; os **4 L chegam aos cantos**; as peças crescem; as pontas livres desenham. O gráfico abre com o ponto do começo do turno. | as cenas e os L |
| 5 | 2,7–3,6 s | q 82–107 | repouso (18 q) | — |
| 6 | 3,6–4,6 s | q 108–136 | **1ª rotina** (b = 124): mesa C ocupa, comanda pronta sobe, moto chega à 1ª casa, cartão; os pontos correm, chegam juntos, o coração responde, o gráfico ganha o 2º ponto. | a rima → as faíscas → a batida |
| 7 | 4,6–5,3 s | q 137–159 | repouso (23 q) | — |
| 8 | 5,3–6,3 s | q 160–188 | **2ª rotina** (b = 176): mesa D paga, Pix. | a batida |
| 9 | 6,5–7,1 s | q 196–212 | **A projeção do pico**: no gráfico, uma linha tracejada (terracota-vivo) sobe à frente do ponto "agora" até um pico vazado. Repouso em volta. | a projeção |
| 10 | 7,1–8,1 s | q 208–244 | **A Sinapse** (q 214, a batida mais forte: ponto +34 %, os L 11 px, **as oito molduras acendem** — o painel inteiro presta atenção —, dois ecos largos): o **✦ azul** (o glifo da Sinapse, `#2f7fe8`, decisão do dono; r 20) sai do anel ao norte, o arco de cima do anel acende (100°), o fio do norte fica firme; o ✦ passa pelo nó, **sobe pelo corredor do meio do mapa** e chega a uma **mesa livre** (A), onde abre nos **colchetes da marca** (terracota), por dentro da janela do mapa. | o ✦ → os colchetes |
| 11 | 7,8–8,5 s | q 235–254 | leitura parada (20 q): os colchetes na mesa livre, a projeção no gráfico. | — |
| 12 | 8,5–9,5 s | q 254–284 | **O garçom abre a mesa**: anda até ela (na cena e, como ponto, no mapa; a perna troca a cada 5 q, inclina 3°), ergue a maquininha e toca: **✓ na tela da maquininha e na plaquinha da mesa** (e no ponto do mapa). A gerente ergue o tablet, que mostra o ✦. | o ✓ |
| 13 | 9,6–10,4 s | q 288–312 | **Os clientes chegam** (deslizam 18 px da borda, varridos) e sentam; no mapa as cadeiras enchem. A mesa ocupada **volta ao painel**: o ponto nasce na mesa e corre ao coração; **o coração bate (q 312)** e a projeção vira linha cheia: o pico chegou. Os colchetes ficam sálvia e saem. | a mesa chega ao painel |
| 14 | 10,8–11,4 s | q 325–353 | repouso (a gerente baixa o tablet) | — |
| 15 | 11,8–14,1 s | q 354–424 | **3ª e 4ª rotinas** (b = 370 e 412): mesa B servida, cartão; mesa D libera, Pix. O gráfico fecha cheio. | as batidas |
| 16 | 14,27 s | q 428 | **POSTER**: o painel cheio, tudo parado (o pôster do modo parado). | — |
| 17 | 14,3–15,6 s | q 428–468 | **Diástole**, em onda (curva `mover`): um eco **converge** de fora para o coração (q 430–440) e as 4 cenas dobram para os ladrilhos em q 437–448 (os L somem com elas; as peças e as pontas recolhem); o 2º eco (q 446–456) dobra os 4 ladrilhos para os nós em q 451–462; os fios voltam ao anel e os nós somem; o coração bate a última vez (q 456) e repousa. | a diástole |
| 18 | 15,6–16,0 s | q 468–479 | parado ≡ q 0 | — |

## A emenda do laço (q 480 ≡ q 0)

- q 0–13 e q 468–479 são o mesmo quadro (26 parados): `layers()` devolve q 0 a partir de `CUES.still`;
  com `buildFilm({ raw: true })` o filme chega ao q 0 sozinho (o validate prova).
- Como o painel nasce e morre dentro do laço, **nenhum contador precisa voltar**: o gráfico abre vazio e
  fecha cheio, as mesas, a esteira e a moto contam a história de um turno. A rua anda sem parar e não
  precisa fechar: a janela dela está fechada na emenda.

## Ritmo

- **Hierarquia**: a montagem e a diástole são os picos do filme (9,4 % e 12,4 % de pixels mudando);
  a Sinapse é a batida mais forte do miolo (4,1 %), acima das rotinas (3,5 %); entre elas, três
  repousos de 20 q ou mais.
- Uma ação principal por vez: a rima de cada estação é uma ação só (como os 64 ladrilhos da
  referência); a resposta é a batida, o eco e as molduras.
- Entradas desaceleram (`entrar`), saídas aceleram curtas (`sair`), viagens em `mover`; só pontos e nós
  usam `ponto`; a faísca anda em velocidade constante (um sinal). Nada quica, nada gira no plano.

## Cor

- Uma família por estação, como no login. Terracota cheio = a marca (os L, o anel, o ponto, o ponto
  "agora", as faíscas — o ponto da marca — e os colchetes da Sinapse). **Única exceção ao "sem azul"**: o glifo ✦ da Sinapse é o azul do mascote, o `--ai` do site no fundo claro (`#2f7fe8`), por decisão do dono (16/10), igual nos dois filmes; 3,4:1 sobre o fundo, 3,75:1 sobre o papel do mapa, contorno carvão. Terracota-vivo = o pedido
  (a comanda nova, o total na maquininha) e a projeção do pico. Sálvia800 = resolvido / aberto (✓).
  Terracota900 = mesa ocupada (fora do terracota da marca).
- Traço sempre carvão, composto sobre o fundo real da seção (`inkOver(a, #f3efe7)`).
