# A jornada do #128 — notas de produção (16/10/2026)

Filme da seção `#jornada` do site, no motor, na gramática e no contrato ao vivo do filme do
login. Master 1440 × 1080 (4:3), fundo #f3efe7, 16,0 s, 30 fps, 480 quadros, laço sem corte.
Roteiro e folha de tempo: `01-storyboard.md`. Críticas independentes: `CRITICA.md` (1ª versão, 5/10) e
`CRITICA-2.md` (2ª versão, 7,5/10).

## O que tem nesta pasta

| Arquivo | O que é |
|---|---|
| `01-storyboard.md` | a história (as 5 etapas do site), a ideia visual, a composição em px, o elenco, a folha de tempo (15 quadros com q e s), a emenda e o que mudou na rodada da crítica |
| `film.js` | o filme: layout, tabela `T`, a luz que abre e fecha o restaurante, a faixa e as trilhas, os nós, as duas comandas, as janelas que desdobram, os colchetes, a constelação; 37 camadas estáveis |
| `art/comanda.mjs` | as etiquetas #128 (terracota-viva) e #232 (sálvia escura), 120 × 48, glifos "#", "1", "2", "3", "8" desenhados em caminho |
| `art/relogio.mjs` | o relógio do turno: ponteiro das horas nas 8, setor mostarda do tempo decorrido |
| `art/salao.mjs` | Mesa 12: Rafa atrás da mesa (só com a maquininha), duas clientes, a bandeja que chega e pousa, o Pix |
| `art/maq.mjs` | a tela do Rafa: repouso → pedido → enviado → aviso do passe → QR do Pix → pago, em cubo que rola |
| `art/kds.mjs` | KDS de 3 colunas (grelha, fritadeira, bar): o #128 sobe, se divide e cada pedaço enche o seu tempo |
| `art/cozinha.mjs` | as três praças (grelha com o cozinheiro, fritadeira, bar) e o trilho com um timer por praça |
| `art/passe.mjs` | o passe: os três itens se juntam na bandeja e o sino bate; depois a sacola do #232 é conferida |
| `art/caixa.mjs` | o caixa: gráfico do dia, mapa das mesas (a Mesa 12 fica livre), comprovante |
| `art/moto.mjs` | o Leo na moto (do E4 do login, espelhada, 1,2×); rua lenta, sem postes |
| `art/mapa.mjs` | mapa 3 × 3 com praça, telhados, restaurante e casa; rota com a ficha do login como cabeça |
| `art/porta.mjs` | a porta da Marina: a sacola de mão em mão, a Marina abraça a sacola, o Leo acena |
| `render/` | saídas (fora do git): `preview.mp4`, `folha.png`, `secao/`, `poster/`, `validate/report.json`, `frames/` |

Nada fora desta pasta foi editado; as ferramentas de `art/login-motion-flat` só foram executadas (no primeiro teste da captura, na 1ª versão, `--film _modelo --stills q160` regravou um still em `_modelo/render/stills/`, saída ignorada pelo git, sem tocar fonte).

## Rodada da crítica (16/10/2026)

A crítica deu 5/10 e "não mostrar ao dono ainda". O diretor decidiu: **o texto do site não muda**;
o filme passa a contar a história que a seção já conta. O que mudou, item por item:

| Correção | O que fiz |
|---|---|
| 1. Lógica (decisão do diretor) | As 5 etapas do site: Salão (a Mesa 12 pede, o #128 nasce na maquininha do Rafa) → Cozinha (o #128 se divide em grelha, fritadeira e bar, cada uma no seu tempo) → Passe (os itens se juntam, o sino bate, o aviso vai à maquininha, a bandeja vai à Mesa 12) → Caixa (Pix na mesa, mesa liberada, caixa do dia sobe) → Delivery (o #232 sálvia, conferido no passe, sai com o Leo; a rota anda no mapa junto com a comanda; entrega à Marina). |
| 2. Abertura e fechamento | O q 0 é só a linha, os nós, o relógio e a constelação. As 9 janelas desdobram da linha como livro pop-up (as de cima para cima, as de baixo para baixo, o passe para a direita), no sentido horário, e dobram de volta no fim. As peças viajam com as janelas. Pôster do modo parado = o clímax (`POSTER = 433`); o ao vivo começa na abertura (`START_FRAME = 0`). `review/posters.mjs` exporta os dois (`poster.*` e `abertura.*`). |
| 3. A linha protagonista | Faixa de 20 px (pedra, contorno carvão 2,25) com trilha de 14 px que acende atrás de cada comanda: mostarda para o #128, sálvia para o #232. Ramais visitados acendem (5 px) e os nós ganham o ponto "feito". No fim a faixa esvazia rumo ao relógio. |
| 4. Colchete terracota | O L da marca no canto externo da estação ativa (TL/BR a 100 %, TR/BL a 72 %, canto da janela r 14): cresce no encaixe, engorda no clique, recolhe na saída. Na batida, os 8 colchetes em cascata, as comandas estufam, faixa e nós pulsam. Os colchetes acompanham a janela quando ela dobra. |
| 5. Ritmo | 5 etapas, a do delivery com uma perna só (passe → porta) e a moto e a rota respondendo a ela. Rua mais lenta (2,6 px/q, era 6,25) e sem postes. Nenhum trecho parado fora da emenda além de um respiro de 6 q; emenda de 26 q. |
| 6. Tamanho | Comanda 84 × 34 → 120 × 48; glifo 13 → 19 px (10,3 px CSS em 1440 × 900, 6,2 no celular); bonecos de cabeça 22 → 25; cacho de y 144–936 para y 60–1008 e x 184–1256. |
| 7. Braço do cozinheiro | O cozinheiro não ergue mais o braço de trás (a luva saía da touca como uma pena); ele trabalha com a espátula, e o "pronto" vem dos timers e do sino. |
| D1 relógio | Setor mostarda do tempo decorrido, aro um tom abaixo (mostarda200); o setor recolhe no fim. |
| D2 expedição | Sacola maior, conferência com três ✓, etiqueta sálvia na forma do bilhete; a sacola desce para a rua e a etiqueta aparece no baú. |
| D3 mapa | 1 quarteirão escuro a menos, telhados, restaurante e casa maiores, rota de 7 px. |
| D4 KDS | O "ao vivo" pisca só com a Cozinha ativa (q 104–180). |
| D8 quadros-chave | `KEYFRAMES` refeitos: a folha de 10 quadros conta a história parada (abertura, montagem, as 5 etapas, a rota, o clímax). |
| Não fiz | D5 (pontos mostarda em pontas livres, nós creme nas quebras, peças derivando), D6 (troca de peso do Leo, tampa do baú abrindo), D7 (sincronizar com a rolagem: é da fase 2). |

Rodadas desta revisão (stills e recortes a 2× olhados a cada passo; folhas de montagem, fecho e
transições):
- **R-A:** a comanda #128 no Caixa cobria o relógio (relógio e nó do Caixa afastados); o 3º timer
  encostava na dispensadora do bar (trilho subiu 20 px).
- **R-B:** o relógio e a borda direita saíam do recorte do celular (x 180–1260): relógio a x 184,
  Cozinha e Passe terminam em x 1256; a trilha tinha 3,9 px CSS no celular (faixa 18 → 20, trilha 14).
- **R-C:** o validate reprovou a emenda: janelas dobradas ainda registravam recortes (`<defs>`) no
  quadro inteiro; agora janela dobrada não desenha nem registra nada. A sacola na mão do Leo ainda
  tinha a etiqueta vermelha antiga (virou o bilhete sálvia do #232). Anéis da batida cruzavam as
  janelas e o "#128" (removidos; a batida ficou nos colchetes, na faixa e nas comandas).
- **R-D:** no pôster a Marina parecia ainda receber a sacola (agora abraça a sacola e o Leo acena);
  o vaso da janela atrás do capacete do Leo parecia orelhas (mudou de lado).

## Medidas (as da rodada da crítica; as atuais estão na seção da 2ª crítica, abaixo)

`node validate.mjs --film jornada --video render/preview.mp4` → **PASS**

| Item | Resultado |
|---|---|
| Emenda SVG | `render(0) === render(16)` |
| Emenda sem o atalho (`raw`) | q 468–480 e q 0–13 idênticos à abertura: **26 quadros parados** (como o login) |
| Contrato do ao vivo | **36 camadas**, 481 quadros, `draw = layers().join("")`, q 480 ≡ q 0 por camada; abertura q 0 e pôster q 433 no laço; maior quadro 71,2 KiB; maior camada `janela.salao` 18,6 KiB |
| Ao vivo (player em Node) | **480/480** quadros iguais a `renderLayers`; abertura 4,3 KiB; 12.023 setAttribute (p95 60/quadro); markup novo p95 0,91 KiB/quadro (máx 15,2 KiB, quando uma janela desdobra); 59 camadas trocadas inteiras (as janelas aparecem e somem) |
| Emenda no pixel | t = 16 s × q 0: **0 nível**; q 479 × q 0: 0 |
| Zonas calmas | 0,00 % de tinta e de movimento nas duas laterais |
| `review/svgcheck.mjs` | nenhum NaN/undefined, nenhum erro de arte |
| MP4 | H.264 Main, 1440 × 1080, 16,00 s, 30 fps, 1,27 MB |
| Pôster | `poster.*` (q 433): SVG 70,8 KiB · @2x WebP 130,8 KiB · PNG 129,9 KiB; `abertura.*` (q 0): SVG 4,4 KiB |

Energia de movimento (`review/energy.mjs`, % de pixels que mudam por quadro):

| Trecho | Soma | Pico por quadro |
|---|---|---|
| montagem (q 14–60) | 124,6 | 4,40 % (13,8× a mediana do miolo) |
| rua (q 326–384) | 35,1 | 1,14 % |
| entrega + batida (q 394–433) | 26,9 | **2,44 %** (o pico do miolo) |
| recolhimento (q 434–467) | 110,7 | 6,15 % (19,3× a mediana) |
| mediana do miolo (q 62–417) | 0,318 % por quadro | |

Por segundo: 42 · 82,5 · 8,4 · 16,3 · 4,2 · 4,9 · 11,2 · 16,2 · 4,9 · 17 · 6 · 19,3 · 17,4 · 12,3 ·
55,3 · 74,6. Dois picos, na montagem e no recolhimento, como o login (a crítica mediu 55 e 57 nas
unidades dela). Trechos parados ≥ 6 q: a emenda e um respiro de 6 q (q 161–166).

## Entregas

- `render/preview.mp4` — a prévia (1440 de largura, H.264).
- `render/folha.png` — 10 quadros-chave.
- `render/secao/` — os compostos nos 5 tamanhos medidos, no pôster (q 433), na Cozinha (q 140) e na
  abertura (q 0), com as folhas.
- `render/poster/` — `poster.svg|@2x.webp|.png` (o clímax, modo parado) e `abertura.*` (q 0).

Para refazer (de `art/login-motion-flat`, com `FFMPEG` no ffmpeg do checkout principal):
`node capture.mjs --film jornada`, `node validate.mjs --film jornada --video render/preview.mp4`,
`node review/sheet.mjs --film jornada --list chaves --cols 5 --w 360`,
`node review/secao.mjs --film jornada --frames q433,q140,q0`, `node review/posters.mjs --film jornada`.

## Autocrítica honesta (depois da rodada)

- **A história agora bate com o site, mas é muita coisa em 16 s.** São 5 etapas e um segundo pedido;
  cada uma tem de 1 a 2,5 s. Quem olha por 3 s vê "um restaurante que abre, trabalha e entrega", não
  as etapas. A leitura fina (pedaços do KDS, timers no trilho, QR na MAQ) só fecha a 1440 px ou com
  atenção.
- **O cacho do meio ainda é estático.** O "uau" está na abertura e no fecho; entre um e outro a
  vida é a comanda, a faixa acendendo e as cenas. A faixa dá progresso visível, mas o meio continua
  mais diagrama do que espetáculo.
- **A bandeja e o Leo trocam de janela por convenção.** A bandeja sai do passe pela esquerda e
  reaparece no Salão pela direita; o Leo some da moto e entra na porta deslizando. Lê a 30 q; num
  quadro parado é um corte.
- **O salão está cheio no centro.** Rafa atrás da mesa, duas clientes, bandeja, maquininha e celular
  dividem 120 px no Pix; a 0,5 de escala o gesto do Pix é a cena mais confusa.
- **O que não medi:** não vi o vídeo em tempo real (julguei por quadros, folhas e energia) nem rodei o
  filme no player do site (fase 2). O custo ao vivo subiu (59 trocas de camada inteira, picos de
  15 KiB quando uma janela desdobra); passa no contrato, mas vale medir no Mac do dono.

## Rodada da 2ª crítica (16/10/2026)

A 2ª crítica deu 7,5/10 e "uma rodada a mais, curta": duas essenciais baratas e desejáveis.

| Item | O que fiz |
|---|---|
| **E1. Uma bandeja só** (q 226–233) | `recebe` passou de q 216–226 para **q 224–234**: a mão sobe enquanto a bandeja voa (q 222–234) e as duas se encontram em q 234. Em `art/salao.mjs`, a bandeja só passa à mão quando o voo terminou (`recebe >= 1 && voa >= 1 && pousa < 1`). A bandeja que sai do passe (q 208–218) e a que entra no Salão (q 222–234) não se cruzam no tempo. Conferido quadro a quadro em q 222–236. |
| **E2. Pix sem nó de braços** (q 250–290) | O encontro saiu da altura do rosto da cliente (`maqPix` 234, 228; `celularPix` 246, 214) para cima do tampo: `maqPix` (216, 254) e `celularPix` (234, 266), com o tampo em y 272 e o queixo dela em ~236. A bandeja pousa 16 px mais à esquerda (x 194) para deixar a ponta direita da mesa para o Pix. O braço do Rafa não cruza mais a cabeça da cliente; conferido em recorte a 3× (q 268) e no tamanho da seção (q 266, 782 px). |
| **D1. Gatilho e força da montagem** | Uma luz mostarda (a ficha do login) sai do relógio (o relógio dá um tique) e corre a faixa em q 18–32, deixando-a mostarda clara; cada janela desdobra quando a luz passa pelo seu ponto (o nó, ou o meio da janela): Caixa, Salão, Porta, MAQ, KDS, Mapa, Cozinha, Moto, Passe. Os nós pulsam quando a luz passa. As páginas abrem em 18 q com `mover` (aceleram e pousam): toda a montagem cabe em q 20–50. No fecho, o caminho inverso: a luz volta do passe ao relógio (q 434–454), as janelas dobram atrás dela (14 q) e a faixa esvazia no passo da luz. |
| **D2. Caixa e #232 separados** (q 288–304) | O Caixa termina um pouco antes (comanda no Caixa em q 282, barra q 284–296, comprovante q 286–298) e o bloco do delivery começa 10 q depois (sacola q 300–310, #232 nasce q 308–316, conferência q 316–328). A perna da rua encurtou de 58 para **48 q** (q 336–384), com o mesmo fim. |
| **D3. A cliente da esquerda não "chama"** | O gesto de comer saiu do meio do Pix e vai até o prato (`a.base − 100`), em q 304–322. |
| **D4. Folga no celular** | Cacho em x 190–1252 (era 184–1256): relógio em x 190, Salão e Caixa em x 196, Cozinha e Passe terminam em x 1252. |
| **Colchete ativo no celular** | Ativo, o colchete tem 14 px de espessura (4,5 px CSS no celular; era 10 e 3,2) e braços de 72 px (eram 58). Na batida, os 8 voltam a 10 px. |
| **Regra da página** | Confirmada: o ao vivo começa em q 0 (a abertura, `START_FRAME = 0`) e o pôster parado é o clímax (`POSTER = 433`; o fecho só começa em q 434). `review/posters.mjs` gera `abertura.*` (q 0) e `poster.*` (q 433). |
| Mantido | Tudo de "o que manter" da crítica: as 5 etapas e o #232 em outra cor, a faixa mostarda/sálvia, a dobradiça a partir da linha, os colchetes que dobram com as janelas, o KDS que divide em três praças com os timers, a Porta, a comanda-etiqueta, o Rafa só com a maquininha, a engenharia do ao vivo. |
| Não fiz | D5 (integração, fase 2) e D6 (pontas mostarda, deriva das peças, troca de peso do Leo). |

Rodadas desta revisão (`--jobs 2`, a máquina estava carregada):
- **R1:** folhas recortadas da bandeja (q 214–248) e do Pix (q 250–286) depois de E1 e E2; folha da
  montagem com a luz. Achado: com a luz em q 16–36 e 12 q por janela, a montagem rendia 119,7 por
  segundo; o 1º quadro (q 13) ainda mudava por causa do tique do relógio (a luz passou a nascer em q 14).
- **R2:** páginas de 18 q com `mover` e luz de 14 q: 152,7 por segundo. Achado: 12 q parados entre a
  montagem e o Salão (q 51–62); a luminária passou a balançar desde q 50 e a cliente pede em q 54.
  Bandeja quadro a quadro em q 222–236 (uma só em todos), o Pix no tamanho da seção e o composto de
  celular conferidos de novo no filme final.

### Medidas atuais

`node validate.mjs --film jornada --video render/preview.mp4` → **PASS**

| Item | Resultado |
|---|---|
| Emenda SVG | `render(0) === render(16)` |
| Emenda sem o atalho | q 468–480 e q 0–13 idênticos à abertura (26 quadros parados) |
| Contrato | **37 camadas** (entrou a luz), 481 quadros, tudo coerente; abertura q 0 e pôster q 433 no laço |
| Ao vivo | **480/480**; 12.509 setAttribute (p95 75/quadro); markup novo p95 0,86 KiB/quadro (máx 15,2); 63 camadas trocadas inteiras |
| Emenda no pixel | 0 nível |
| Zonas calmas | 0,00 % |
| svgcheck | nenhum NaN/undefined, nenhum erro |
| MP4 | H.264, 1440 × 1080, 16,00 s, 1,38 MB |
| Pôsteres | `poster.*` (q 433): SVG 71,3 KiB · @2x WebP 132,0 KiB · PNG 130,7 KiB; `abertura.*` (q 0): SVG 4,4 KiB |

### Energia da montagem e do fecho, antes e depois

`review/energy.mjs` (quadro inteiro, % de pixels com Δluma > 6, somado):

| | Antes (rodada da crítica) | Depois (esta rodada) |
|---|---|---|
| Montagem: soma q 14–60 | 124,6, espalhada por 46 q | **153,8**, concentrada em q 20–50 |
| Montagem: segundos s0 / s1 | 42,0 / 82,5 | 12,5 / **142,2** |
| Montagem: melhor janela de 1 s | ≤ 124,6 (o s1 dava 82,5) | **152,7** (q 20–49) |
| Montagem: pico por quadro | 4,40 % | **12,92 %** |
| Fecho: soma q 434–467 | 110,7 | **143,7** |
| Fecho: segundos s14 / s15 | 55,3 / 74,6 | **85,8** / 75,2 |
| Fecho: pico por quadro | 6,15 % | **12,06 %** |
| Mediana do miolo por segundo (s3–s12) | 13,7 (pela crítica) | 12,2 |
| Montagem ÷ mediana do miolo | 6,1× | **11,7×** (o login: 17,7×) |

A meta da crítica era ≥ 120 no segundo da montagem (o login faz 181 na janela visível, 83 no quadro
inteiro). O s1 chegou a 142,2 no quadro inteiro, acima do login no mesmo critério (83,0), porque as
janelas cobrem quase toda a caixa e abrem dentro do mesmo segundo. Trechos parados ≥ 6 q fora da emenda:
dois respiros de 6 q (q 295–300, entre o Caixa e a sacola; q 323–328, na conferência).

### Autocrítica desta rodada

- A luz resolve a causa (a linha abre o restaurante), mas ela corre em 14 q: em tempo real é um risco
  rápido; a força vem das páginas, não dela.
- O Pix agora lê como "o celular encosta na maquininha", mas continua pequeno: na seção são uns 30 px,
  e quem confirma o pagamento é o ladrilho MAQ (QR → ✓) e o Caixa.
- O custo ao vivo subiu um pouco (63 trocas inteiras, p95 de 75 setAttribute), por causa das 9 páginas
  abrindo juntas; passa no contrato.
