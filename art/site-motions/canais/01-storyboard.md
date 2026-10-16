# 01 — Storyboard: "Todos os canais, um padrão" (#canais)

16/10/2026. Filme da seção `#canais` do site (`siteMaWall`), na gramática do login
(`art/login-motion-flat/01-estilo.md`) e no contrato do ao vivo.

| Parâmetro | Valor |
|---|---|
| Master | 1440 × 810 (16:9) |
| Fundo | #f3efe7, o `body` do site (janela neutra é papel ou branco, nunca marfim) |
| Duração | 16,0 s, 30 fps, 480 quadros |
| Laço | sem corte (q 480 ≡ q 0) |

Frase da seção: *"Cada canal entra do seu jeito. A cozinha recebe num só padrão."*

> **Versão da rodada da 2ª crítica** (`CRITICA-2.md`, 8,0/10, "mostrar ao dono"), depois da 1ª
> (`CRITICA.md`, 6,0/10). As mudanças e as medidas estão em `NOTAS.md`. Os números deste storyboard
> batem com `film.js`.
>
> - O ao vivo começa em **q 0** (a abertura), e o clímax q 402 é só o pôster do modo parado. O
>   arquivo `render/poster/abertura.*` também é exportado.
> - O canal D é o **Balcão**, como no site ("Salão · Balcão"). O telefone saiu, e não há cobrança
>   (a letra miúda diz que "Caixa · Pagamentos" está em desenho).
> - A montagem ficou concentrada num gesto só: q 28–59.
> - O delivery tem a motinho no app.

## A ideia em uma linha

1. **A marca MaWall respira e lança o cacho, num gesto só.** Pelas frestas da esquerda saem os fios
   e as quatro janelas dos canais; pela da direita saem o KDS, o passe e a chapa. As comandas caem na
   tela.
2. **Cada canal manda o pedido numa ficha de forma e cor próprias**, que acende o fio na sua cor.
3. **A cozinha libera uma vaga enquanto a ficha corre o funil.** O cozinheiro bate no sino, a
   comanda pronta enrola para cima e a vaga fica tracejada, esperando.
4. **Na marca acontece a tradução.** O ponto vira um palco branco e os cantos fecham como prensa. O
   anel lê o pedido na cor do canal e escreve em terracota. A ficha achata e o cartão-padrão abre
   pela dobradiça.
5. **O cartão corre num fio de uma cor só (a da marca)** e é impresso na vaga livre, como comanda
   igual às outras.
6. **O ritmo acelera.** As traduções duram 24, 16, 12 e 10 quadros. Delivery e balcão chegam
   juntos e a marca morde duas vezes seguidas.
7. **Clímax:** as 4 comandas iguais se erguem juntas. Depois tudo volta para a marca.

## Composição (px do master)

A faixa sempre visível vai de x 180 a 1260 e de y 77 a 734.

```
 x 192         470 512    548  650  752 790                     1248
 ┌╭────────────┐ ┊                         ┌──────────────────────╮┐ y 168
 │ A SALÃO      ●─┤                          │ K1 KDS (monitor)     │
 ├──┬───────────┤ ┊         ┌  ┐            │ [▭][▭][▭][▭]          │
 │  │ B SITE    ●─┤        (  ●  )──────────●  bancada c/ potes    │ y 405
 ├──┴─────────┬─┘ ●junção   └  ┘            ├────────┬─────────────┤ y 480
 │ C DELIVERY ●───┤               ┌─────────┤ (vão)  │ K2 PASSE    │
 ├──┬─────────┴┐  ┊               │ K4 CHAPA│        │ coz.+sino   │
 │  │ D BALCÃO ●──┘               └─────────┴────────┴─────────────┘ y 696/720
 └──┴──────────┘
  ╭ = canto-memória com colchete terracota (Salão em cima à esquerda, KDS em cima à direita)
```

| Peça | Retângulo | Fundo | O que tem | Abre pela borda |
|---|---|---|---|---|
| A Salão | 192, 96, 278 × 192 | terracota100, chão terracota200 | garçom **só com a maquininha** (Smart a ~1,0 × 1,5 cabeça), cliente sentado, mesa com QR, luminária | direita (nó) |
| B Site próprio | 254, 288, 216 × 144 | salvia100, mesinha | busto da cliente com o celular aberto na loja (2 × 2 produtos, botão de pedir) | direita |
| C Delivery | 192, 432, 254 × 168 | mostarda100, chão mostarda200 | **o lado do cliente**: em casa, no sofá, pedindo pelo app (faixa mostarda com a sacola térmica, mapinha com a rota até a casa e a **motinho** que anda depois do "pedir") | direita |
| D Balcão | 254, 600, 216 × 120 | branco, balcão pedra com portas de armário | a cliente **em pé no balcão** pede; a operadora registra no terminal; a tela confirma; o tíquete do pedido sai da impressora e a cliente pega. Sem maquininha, sem gaveta, sem pagamento | direita |
| marca | centro (650, 405), escala 6 (204 px), frestas de 54 px | — | 4 cantos (opacidades 1 e 0,72), anel 25 %, ponto que abre em palco branco (r 46) | — |
| K1 KDS | 790, 168, 458 × 312 | papel, bancada pedra | monitor no suporte de teto; 4 vagas fixas (a mais antiga à esquerda) | esquerda (nó) |
| K2 Passe | 948, 480, 300 × 216 | branco, passe pedra (piso 162) | cozinheiro no centro, **sino no passe na frente dele**, pratos, luminária de calor, prateleira de panelas | topo (divide com o KDS) |
| K4 Chapa | 680, 540, 268 × 180 | mostarda100, chão mostarda200 | segunda cozinheira com a frigideira, chama e vapor, coifa; fecha o buraco embaixo da marca | direita (divide com o passe) |
| fora da faixa (só desktop) | x < 180 e x > 1260 | — | cliente com o celular (chão y 720), gerente com o tablet (chão y 696), constelação | — |

**Fichas.** São quatro, com r 16, contorno carvão 2,5, halo do fundo e miolo branco:

| Canal | Forma | Cor |
|---|---|---|
| Salão | círculo | terracota-vivo |
| Site | quadrado arredondado | sálvia |
| Delivery | hexágono | mostarda |
| Balcão | losango | salvia800 |

No quadro de abertura as quatro esperam em coluna na linha do futuro tronco (x 512).

**Funil.**
- Os fios quebram em 90°, sem raio, com nós creme nas quebras (512, y de cada ramo) e na junção
  (512, 405); a junção clica quando uma ficha passa.
- As pontas livres têm o ponto mostarda.
- A rota da ficha termina na **porta do palco** (x 598, dentro da fresta da esquerda). O último
  passo até o centro leva 6 q.

**Rastros.** A ficha acende o fio na cor do canal e o rastro escoa para dentro da marca. O cartão
acende o fio da cozinha em terracota. Quatro cores entram e uma sai.

**Cartão-padrão.** Nasce com 45 × 57 (1,5×) e encolhe para 30 × 38 na viagem ao KDS. Tem a faixa
de cabeçalho, duas barras e o chip da origem (a forma da ficha em miniatura, na cor dela).

**Comanda** (84 × 152). É a mesma para todos, com os cinco campos da seção, nada legível (barras e
ícones):
- origem: cabeçalho pedra com o chip, escala 0,6, e o ponto de estado;
- cliente;
- itens (3 linhas);
- pagamento;
- prazo: relógio e barra de tempo.

**KDS sem esteira.**
- Cada canal tem a sua vaga: Salão 1, Site 2, Delivery 3, Balcão 4.
- As comandas do começo são pedidos antigos, com o prazo pela idade (a mais velha à esquerda).
- A cada pedido, a comanda velha do mesmo canal ganha o selo sálvia, enrola para cima como persiana
  (10 q) e deixa a vaga tracejada.
- A nova é **impressa** de cima para baixo (14 q), nasce terracota-viva e esfria em 42 q.

**Zonas calmas.** O texto da seção não cobre o filme. As calmas são as faixas que o desktop corta:
y < 60 e y > 750.

## Quadros (q = quadro a 30 fps)

| # | Tempo | Quadros | O que acontece (ação principal em **negrito**) |
|---|---|---|---|
| Q01 | 0,00–0,47 s | 0–13 | **Abertura parada** (≡ q 468–479): a marca, a constelação em órbita e as 4 fichas em coluna à esquerda. É o quadro em que **o ao vivo começa** (`START_FRAME = 0`) e o `render/poster/abertura.*`. |
| Q02 | 0,47–0,93 | 14–27 | **A marca respira sozinha**: o ponto inspira e os cantos mordem de leve. |
| Q03 | 0,93–2,0 | 24–59 | **A marca lança o cacho, num gesto só.** Os cantos mordem 9 px e soltam (q 24–36) e os fios saem das frestas (q 28–36). As fichas sobem e descem o tronco até os nós (q 28–37). As janelas abrem pela dobradiça quase juntas (KDS 33, Salão 34, Site 35, Delivery 36, Balcão 37, passe 38, chapa 40; 8 q cada). O conteúdo entra em 6–9 q, o monitor desce do teto e as comandas caem (q 46–59). Os colchetes crescem e a gente das laterais sobe do chão. Tudo cabe em 1 s (era q 16–79). |
| Q04 | 2,0–2,5 | 60–75 | Respiro: o cacho montado, parado. |
| Q05 | 2,5–3,1 | 76–92 | **Salão**: o cliente ergue a mão, o garçom ergue a maquininha e o pedido aparece na tela da Smart, que vira o check sálvia. |
| Q06 | 3,1–4,3 | 92–128 | **A ficha redonda corre o funil**, com o fio aceso em terracota-vivo. Ao mesmo tempo a cozinha libera a vaga 1: o selo sálvia, o cozinheiro bate no sino, a comanda pronta enrola para cima e fica a vaga tracejada esperando. |
| Q07 | 4,3–5,1 | 128–152 | **A prensa (24 q, a primeira, devagar)**. O ponto abre no palco branco e os cantos fecham 19 px. O anel varre em terracota-vivo (lendo) e depois em terracota (escrevendo). A ficha achata numa linha, o cartão abre dela pela dobradiça, o chip cai no cabeçalho e as barras se desenham. **O KDS fica parado.** |
| Q08 | 5,1–6,5 | 152–196 | **O cartão sai pela fresta da direita e corre até o nó do KDS**, encolhendo de 1,5× para 1× com o fio aceso em terracota. O nó clica; a comanda nova é impressa na vaga 1, viva, e a cozinheira da chapa joga a frigideira. |
| Q09 | 5,5–8,2 | 166–264 | **Site próprio (16 q)**: o toque com dois anéis no botão da loja, que vira check. A vaga 2 se libera durante a corrida e o resto é o mesmo trajeto, mais rápido. |
| Q10 | 8,1–9,7 | 242–290 | **Balcão e delivery juntos.** No balcão, a cliente em pé ergue a mão aberta e pede; a operadora a olha, estende o braço e toca o terminal; o pedido sobe na tela e vira o check; o tíquete do pedido sai da impressora e a cliente o pega e segura no peito. Em casa, a cliente toca "pedir" no app, a ficha hexagonal sai e a motinho anda um trecho da rota. A cozinha dá um "pronto" duplo (vagas 3 e 4, com 6 q de diferença). |
| Q11 | 9,7–11,2 | 290–336 | **Duas mordidas seguidas, sem fila no funil e sem espera**: a hexagonal entra no palco e é prensada (12 q, anel mostarda → terracota). A losango acelera no funil e chega à porta quando o cartão do delivery já está saindo; entra direto e é prensada logo depois (10 q, anel salvia800 → terracota). O palco fica aberto entre as duas prensas. Os dois cartões vão ao KDS em fila indiana. |
| Q12 | 11,1–13,0 | 334–388 | **Os dois cartões são impressos nas vagas 3 e 4.** As fichas renascem nos nós em cascata (Salão 360, Site 366, Delivery 372, Balcão 378). |
| Q13 | 12,9–13,7 | 388–412 | **Clímax "um só padrão"**, o pico da parte central (ver as medidas em `NOTAS.md`). As 4 comandas sobem 6 px juntas e acendem inteiras em mostarda (75 %). O trilho mostarda liga a linha da origem das quatro, de uma vez. Cada chip pulsa junto com a ficha da mesma cor no nó da esquerda. A marca respira (cantos 10 px para fora, anel e ponto 1,08). A gerente aponta a tela e a cliente ergue a cabeça. **Pôster vetorial e modo parado: q 402** (o ao vivo começa em q 0). |
| Q14 | 13,8–15,5 | 414–466 | **Desmontagem**, um empurrão por vez. A gente afunda e os colchetes recolhem; as comandas sobem para fora; o conteúdo de cada janela afunda e cada janela fecha de volta na sua borda. As fichas voltam para a coluna da espera. Os fios recolhem para dentro da marca: ramos, tronco, meio e o fio do KDS. |
| Q15 | 15,5–16,0 | 466–479 | Repouso; q 468–479 idênticos ao q 0 (26 quadros parados com q 0–13). |

## Movimento

- **Curvas** (as do `style.js`):

  | Movimento | Curva |
  |---|---|
  | viagens | `mover` |
  | entradas e dobradiças | `entrar` |
  | saídas e o fechar da prensa | `sair` |
  | nós e pontos | `ponto` |
  | anel, rastros e barras | `desenhar` |

- Janelas nunca giram nem quicam. Uma ação principal por vez.
- **Sem esteira.** A comanda velha sai por persiana (wipe) e a nova entra por impressão (wipe), com
  o conteúdo parado. Assim cada batida do KDS é uma ação pequena. A queda e a subida de placa ficam
  para a montagem e a desmontagem.
- **Micro-laços:**
  - a luminária do Salão balança 2°;
  - o ponto "ao vivo" do KDS pisca (períodos de 1,2 s);
  - chama e vapor na chapa;
  - três peças da constelação derivam de 3 a 5 px.

## Emenda do laço

O fim volta ao quadro de abertura por construção. As janelas fecham, as comandas saem, as fichas
voltam para a espera, os fios recolhem e a constelação volta à órbita. Os estados de cena só
precisam valer com as janelas abertas. q 468–479 e q 0–13 ficam parados (`CUES.still` e
`CUES.poster`), e `validate.mjs` prova isso com `raw: true`.
