# A Sinapse liga os pontos: storyboard (16/10/2026, revisto na rodada da crítica)

Seção `#sinapse` do site (fundo escuro, `data-dark`). Master **1440 × 900 (16:10)**, fundo
**#171719** (`--night`), 30 fps, **16,0 s = 480 quadros**, laço sem corte (q 480 ≡ q 0).
Lei visual: `art/login-motion-flat/01-estilo.md`; paleta: `../style-noturno.js`.
Os quadros exatos moram na tabela `T` de `film.js`; este documento é o plano e o porquê.

## A ideia em uma frase

O restaurante à noite, em pleno turno; no meio dele só o ponto terracota, uma semente. (Revisto na 2ª crítica: maquininha de verdade na cintura do garçom, a luz do cartão em varredura, a descoberta com acento, a marca inteira por mais tempo, os colchetes voltando com peso, o ✓ do salão na plaquinha, a moto esperando na loja e o ✦ azul como opção.)
1. Três **sintomas** acendem no sentido horário: a mesa espera, o prato atrasa, a moto para.
2. A linha de cada sintoma **traz o seu L** até o ponto. O anel se desenha na volta.
3. No canto vazio o anel manda uma linha **para fora**, até o Caixa, onde o pote vinha esvaziando
   calado: **a causa**.
4. O 4º L entra e a marca se completa. A marca é o **resultado de ligar os pontos**.
5. Ela se abre num cartão que mostra:
   - a evidência: o mini-mapa dos 4 sinais ligados à causa;
   - uma ação: repor o insumo;
   - o efeito: o gráfico.
6. O gerente toca o ✓, e o toque escolhe o futuro no gráfico.
7. A decisão volta em ordem causal (pote → cozinha → mesa → moto).
8. O cartão apaga e fecha. Fica a mira, e os colchetes voltam pelas linhas até as portas. Fica o ponto.

## Composição (px do master)

```
 x 120                                                                     1320  ← faixa sempre visível (o celular corta fora)
   ┌──────────── S-A Salão ─────┬ S-B ┐          ┌ C-B ┬──────── C-A Cozinha ───╮
   │ janela c/ estrelas · lâmp. │mapa │          │ KDS │ coifa · fogão · cozinheiro│   y 114 / 162
   │ garçom (maquininha) · mesa │mesas│          │     │                           │
   │                            ●─────┘ (528,258)└─────●                           │   ● = porta (nó)
   └────────────────────────────┘ ╲                  ╱ └───────────────────────────╯   y 402
                                    ╲                ╱
            (canal vazio)                  ●            ← no pôster, só o ponto (720,450): a semente
                                    ╱                ╲
   ╭───── K-A Caixa ──────┬─────────●(528,642)  (912,642)●──────┬───── D-A Entrega ─────╮   y 498
   │ prateleira · potes   │ K-B lista│      ⊙ botão        │ D-B │ rua · postes · moto   │
   │ balcão · maquininha  └──────────┘      🧍 gerente      │ mapa│ lua                   │
   ╰──────────────────────┘ y 738        ─────── chão y 786└─────┴───────────────────────╯   y 786
```

- **Quatro blocos em L** (o canto de dentro recortado, como o L da marca). Cada bloco tem uma cena em
  elevação, com gente, e um ladrilho de sistema (vista de cima ou tela). Os cantos são os do login:
  Salão TL, Cozinha TR, Entrega BR, Caixa BL.
- **Portas** nos cantos de dentro, a 45° do centro: (528,258), (912,258), (912,642), (528,642). Cada L
  nasce na sua porta e viaja pela diagonal até a posição dele na marca. No fim, o colchete faz o
  caminho de volta.
- **Palco central** x 576–864, y 306–594: o cartão abre aqui. Os cantos dele ficam nas mesmas
  diagonais.
- **O gerente** fica no canal de baixo, num chão em y 786. Ele segura o tablet aceso com a mão da
  frente e toca o botão (o ponto que desceu do centro) com a outra.
- **Zonas calmas**: x < 120 e x > 1320 (o celular 4:3 corta). Nenhum texto do site fica por cima do
  filme.

## Regras de cor da noite (decididas peça a peça)

- **O mundo**:
  - papel #171719 e traço creme #f5f1eb;
  - janelas nos tons 100 noturnos, chãos nos 200.
- **Telas acesas usam a paleta do dia** (KDS, maquininha, tablets e o desenho dentro do cartão). O
  papel do cartão aceso é o creme do texto da seção (#f5f1eb), nunca mais claro que a página.
- **Gente**:
  - contorno creme; roupa em tons médios, ou escuros na calça e no avental;
  - roupa clara só onde o detalhe interno vai no escuro: a dólmã do cozinheiro, em pedra do dia,
    tem os botões no fundo;
  - pele e cabelo da paleta.
- **Sinais**: mostarda (atenção) ou terracota-vivo (urgente); resolvido = sálvia. Terracota cheio só
  na marca.
- **O anel fraco** usa alfa 0,38, a paridade de contraste do 25 % do dia (1,44:1).

## Quadros

| # | Tempo | Quadros | Quadro (o que se vê) | Ação principal |
|---|---|---|---|---|
| 1 | 0,0–0,47 s | q 0–13 | **Pôster**: o restaurante à noite, calmo; no meio, só o ponto terracota. O garçom espera ao lado da mesa com a maquininha na cintura. A moto espera o pedido na porta da loja. O gerente olha para o ponto. | parado (≡ q 468–479) |
| 2 | 0,47–1,0 s | q 14–30 | **Pleno turno**: a luminária balança, o vapor sobe, o cozinheiro joga a frigideira, o ponto respira. | o ponto respira |
| 3 | 1,0–2,0 s | q 30–60 | **Sintoma 1 · Salão**: o cliente ergue a mão e a mesa fica terracota (no salão e no mapa). Acende um pulso (relógio + anéis) e uma faísca corre do pulso até a porta. **O L de cima à esquerda nasce na porta e traz a linha até o ponto**, encaixa e ecoa. | a mão → o pulso → o L viaja |
| 4 | 2,0–3,0 s | q 60–90 | **Sintoma 2 · Cozinha**: o cartão do KDS atrasa (terracota, barra estourada). Acende o pulso (ampulheta) e o L de cima à direita vem pela linha. | o cartão atrasa |
| 5 | 3,0–4,0 s | q 90–120 | **Sintoma 3 · Entrega**: a moto espera na loja há tempo demais e acende o pulso (pausa); o marcador do mapa fica mostarda. O L de baixo à direita vem pela linha. Enquanto isso, um pote do Caixa esvazia sem pulso (q 30–126): a causa escondida. | a espera |
| 6 | 4,0–5,9 s | q 120–178 | **A volta acha a causa**: o anel se desenha do zero no horário (270°, q 120–138) e **para** no canto vazio (q 138–144). A linha sai até a porta do Caixa com a faísca maior e um rastro creme (q 144–156). A faísca segue até o pote: a moldura da janela do Caixa acende ("achou", q 162–180) e o pulso ganha o anel duplo. O 4º L vem pela linha e o anel fecha junto (q 164–178). | a descoberta |
| 7 | 5,9–6,4 s | q 178–192 | **A marca completa**: inteira e sozinha (q 178); os quatro pulsos respondem (q 182) e o ponto inspira. | a marca se forma |
| 8 | 6,3–10,0 s | q 190–300 | **A hipótese**: o ponto desce e vira o botão (q 190–202). Os L afinam e abrem a mira (q 192–204) e o cartão abre escuro (q 196–208). Os selos entram pelas quinas (q 206–223), e **a luz sobe numa varredura de baixo para cima** dentro da silhueta (q 218–230). Com a opção ligada, o ✦ azul aparece preso na borda de cima. Depois vêm as linhas sintoma → causa, a seta → [pote ↑] e o gráfico (q 230–300). | o cartão se preenche |
| 9 | 10,0–11,5 s | q 300–346 | **A decisão é humana**: leitura (q 300–304). O gerente ergue a mão até o botão (q 304–320), o ✓ se desenha e um anel se abre. **O toque escolhe**: o "sem ação" esmaece, o "com ação" engrossa e a ação ganha um ✓ (q 322–336). | o toque |
| 10 | 10,8–13,0 s | q 324–390 | **A decisão volta, em ordem causal**, uma faísca sálvia a cada 14 q: o pote enche (q 338); o KDS limpa e o cozinheiro joga a frigideira (q 352); o garçom pousa o prato e o cliente baixa a mão (q 366), e **o ✓ do salão desce e pousa na plaquinha** (q 372–384); **a moto sai com o pedido** (✓ em q 380, sai em q 382–390). O "agora" anda pela linha sálvia (q 338–380). | um efeito por vez |
| 11 | 12,9–14,4 s | q 386–432 | **Acalma**: os ✓ saem juntos (q 388–400). **A luz desce numa varredura de cima para baixo**, levando o conteúdo (q 386–400). O cartão escuro fecha por trás do ponto (q 402–414). Fica **a mira**, e a moto volta para a próxima coleta (q 418–432). | a luz desce |
| 12 | 14,4–15,5 s | q 432–465 | **O gesto final**: numa curva só, os colchetes voltam pelas linhas engrossando (k 2 → 5) e afundam nas portas (q 432–465). O anel se apaga para trás, o prato se recolhe, a mesa volta ao neutro e o ponto respira uma última vez. | os L voltam às portas |
| 13 | 15,5–16,0 s | q 466–479 | Pôster parado ≡ q 0. | parado |

## A emenda do laço

- q 0–13 e q 468–479 são o mesmo quadro (26 quadros parados). `layers()` devolve q 0 a partir de
  `CUES.still`; com `buildFilm({ raw: true })` o filme tem de chegar ao pôster sozinho, e o validate
  prova.
- Tudo o que muda volta ao valor do pôster com uma curva que termina em 0 exato (`prog`, `wave`,
  `pulse`). Os L, as portas, as linhas e o anel não existem no pôster: nascem nos sintomas e somem no
  gesto final.
- **A moto** (2ª crítica): espera na porta da loja desde o pôster; sai pela direita com o pedido e volta
  pela esquerda durante a mira. A rua não anda. As rodas giram pelo caminho andado (330 + 300 px) num
  passo que fecha em quartos de volta: no fim ela está onde estava, byte a byte.
- **O anel**: aceso, ele vira o fraco escondido sob o cartão (q 224) e é apagado para trás no gesto
  final.

## Ritmo (uma ação principal por vez)

- **Sintomas**: 3 tempos de 1 s (desvio → pulso → faísca → o L viaja), nunca dois juntos.
- **A causa**: tem o seu próprio tempo, com a linha saindo, e não chegando.
- **Micro-laços de repouso**: luminária, vapor e rua.
- **Depois do toque**:
  - resolução a cada 14 q (0,47 s);
  - as saídas em uma curva só (o suspiro e o gesto final);
  - nenhum segundo passa de 20 de energia.
- **Curvas**: entradas desaceleram (`entrar`), saídas aceleram curtas (`sair`), viagens em `mover`;
  só pontos e nós usam `ponto`. Nada quica, nada gira no plano, a câmera não se move.

## Rodada da crítica (16/10, depois de `CRITICA.md`: 6,0/10)

O que mudou neste storyboard, correção por correção:

| Correção | O que mudou |
|---|---|
| E1 · maquininha | O garçom não tem mais tablet: segura a maquininha junto ao peito, com a luva por cima. Ele não viaja: na resolução, pousa o prato com a mão livre. |
| E2 · hipótese | Três sintomas no horário e uma causa escondida (o pote vinha esvaziando). O anel acha a causa no canto vazio e manda a linha **para fora**. O cartão mostra o mini-mapa 2×2 com os selos, as linhas sintoma → causa e **uma** ação [pote ↑]. A resolução segue a causa, a cada 14 q. |
| E3 · o toque escolhe | O "sem ação" esmaece para 25 % e o "com ação" engrossa (3,5 → 4,75). O ponto do "agora" anda pela linha sálvia até o último ✓. Na ponta vermelha fica o relógio, na verde o ✓. Saiu o relógio do eixo. |
| E4 · montagem própria | O pôster tem só o ponto. Cada linha traz o seu L e o anel se desenha na volta. A marca cheia existe uma vez só (~0,4 s, q 172–184). O fim é um gesto só: os colchetes da mira voltam pelas linhas até as portas. Como repouso final usei a mira, a forma que a crítica mais elogiou e propôs como alternativa: sem engrossar de volta os 4 L, o fim fica abaixo de 20 de energia. |
| E5 · cartão sem clarão | O cartão abre escuro e os selos entram nele ainda escuro. Ele acende linear em 18 q, com o papel creme #f5f1eb. Apaga em 40 q e fecha escuro, por trás do ponto. Não há quadro de cartão claro vazio, nem "aba", nem "botão de gravar". |
| E6 · q 330–424 | A resolução fica a cada 14 q. Os ✓ saem juntos, a moto anda a meia velocidade e para no gesto final, a luz baixa devagar e não há L engrossando no fim. Medido: nenhum segundo depois do toque passa de 20 (máx. 19,7, no gesto final). |
| Baratas e desejáveis | Cozinheiro com cara mostarda e dólmã clara com botões escuros; anel a 0,38; pulsos r 18 com glifo de 3 px; faíscas r 7; linhas de 2,5 px a 0,65; o tablet do gerente na mão da frente, aceso. |

## Rodada da 2ª crítica (16/10, depois de `CRITICA-2.md`: 8,0/10, "mostrar ao dono")

| Correção | O que mudou |
|---|---|
| E1 · maquininha | A Smart da família, copiada do canais e redesenhada na noite (bobina, tela acesa, 3 teclas de cor), a ~1,0 × 1,5 cabeça, segurada na cintura (`frente: { alvo }`, sem `seguraJuntoAoPeito`), com a luva na lateral, longe das teclas de cor. |
| D1 · varredura | A luz sobe de baixo para cima (12 q, `entrar`) dentro da silhueta e desce de cima para baixo (14 q) levando o conteúdo. Nenhum quadro de cartão cinza. |
| D2 · descoberta | Pausa de 6 q depois dos 270°; faísca r 10 com rastro creme; a moldura do Caixa acende ~18 q; anel duplo no pulso da causa. |
| D3 · marca | Inteira e sozinha por 4 q; os pulsos respondem depois; ~0,47 s de marca cheia. |
| D4 · colchetes | Voltam engrossando de 2 para 5. |
| D5 · ✓ do salão | Desce e pousa na plaquinha da mesa, virando o ponto de estado. |
| D6 · moto | Espera na loja (fachada, toldo, porta acesa); sai com o pedido e volta para a próxima coleta; o marcador do mapa anda pela rota e volta à loja com um pulo. |
| ✦ azul | `ESTRELA_AZUL` (exportada em `film.js`, ligada): um ✦ #7cb4ff preso na borda de cima do cartão enquanto ele está aceso (q 228–390), 0,012 % do quadro, dentro da camada "cartao". Desligada, nenhum azul. |
