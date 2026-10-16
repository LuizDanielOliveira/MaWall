# Motions do site — a base comum

Quatro filmes curtos para o site institucional (`siteMaWall`), no motor, na gramática e no
contrato ao vivo do filme do login: 2D chapado, vetor ao vivo, 16,0 s, 30 fps, 480 quadros,
laço sem corte. O briefing é o `BRIEF.md`, a gramática visual é
`art/login-motion-flat/01-estilo.md` e as medidas das seções estão em `00-secoes.md`
(dados de máquina em `secoes.json`).

| Pasta / arquivo | O que é |
|---|---|
| `BRIEF.md` | os 4 filmes, a régua (o login) e as regras de trabalho |
| `00-secoes.md`, `secoes.json` | as 4 seções medidas em 5 tamanhos: espaço do filme, fundo, textos, master recomendado e faixa sempre visível |
| `style-noturno.js` | a paleta noturna (#sinapse) com as mesmas chaves de `style.js`, e `paraNoite(svg)` |
| `noturno-contraste.mjs` | confere a paleta noturna (chaves, tokens do site, contraste, paridade do alfa, `paraNoite` sobre a arte real) |
| `_modelo/film.js` | o modelo de filme: o mínimo comentado que já cumpre o contrato |
| `_modelo-noite/film.js` | o mesmo modelo na paleta noturna, no master e no fundo de #sinapse |
| `<filme>/film.js` | cada filme (jornada, visao, sinapse, canais), criado a partir do modelo |
| `<filme>/render/`, `render/` | saídas das ferramentas e capturas das seções (ignoradas no git; refazem-se da fonte) |

As ferramentas (palco, captura, validação e revisão) ficam em `art/login-motion-flat/`.
Todas aceitam `--film` e rodam com o Node do sistema, sem dependências: **não rode
`npm`/`pnpm install` aqui**. Sem `--film`, elas rodam o filme do login exatamente como antes.

## Master e fundo por seção (de `00-secoes.md`)

| Filme | Seção | Espaço em 1440×900 | Master | Fundo (`BACKGROUND`) | Faixa sempre visível (`ALWAYS_VISIBLE`) |
|---|---|---|---|---|---|
| A jornada do #128 | `#jornada` | 782 × 577 (1,36) | **1440 × 1080** (4:3) | `#f3efe7` | x 180–1260, y 9–1071 |
| O turno no mesmo pulso | `#visao` | 1280 × 671 (1,91) | **1440 × 810** (16:9) | `#f3efe7` | x 180–1260, y 28–782 |
| A Sinapse liga os pontos | `#sinapse` | 1280 × 802 (1,60) | **1440 × 900** (16:10) | `#171719` (noite) | x 120–1320, y 0–900 |
| Todos os canais, um padrão | `#canais` | 1280 × 610 (2,10) | **1440 × 810** (16:9) | `#f3efe7` | x 180–1260, y 77–734 |

- **As seções claras ficam sobre `#f3efe7`, e não sobre o papel do login (`#fbf9f5`).** Esse
  tom é o `PALETTE.marfim`. Por isso, nessas seções uma janela neutra usa papel ou branco,
  nunca marfim. O traço com alfa deve ser composto sobre o fundo da seção:
  `inkOver(a, BACKGROUND)`. O `inkOver` do motor, sem o segundo argumento, compõe sobre o
  papel do login.
- **Enquadramento** (o mesmo jeito do herói):
  - no desktop, a caixa é o espaço medido e o filme entra em cover (`xMidYMid slice`);
  - no tablet, a caixa tem a largura do conteúdo e a proporção do master, e o filme aparece inteiro;
  - no celular, a caixa tem 350 px de largura e proporção 1:1 na jornada e 4:3 nas outras três.

  A ação principal mora na faixa sempre visível. O que fica fora dela, o celular corta.
- O player do site (`parts/10-film.js`) tem `VIEWBOX = "0 0 1440 1440"` fixo. Na fase 2, o
  viewBox tem de vir do filme: `0 0 ${MASTER.w} ${MASTER.h}`. O `player.ts` do app já recebe
  o viewBox como parâmetro.

## Criar um filme novo

```sh
# no worktree; copie o modelo
cp -r art/site-motions/_modelo art/site-motions/jornada     # ou: Copy-Item -Recurse no PowerShell
```

Em `art/site-motions/jornada/film.js`:

1. Ajuste `MASTER`, `BACKGROUND`, `SECTION` e `ALWAYS_VISIBLE` pela tabela acima. Em
   `CALM_ZONES`, ponha os retângulos onde nada pode mexer. Quando um texto da seção fica por
   cima do filme, use o retângulo do texto e declare a cor dele em `texto: "#hex"`.
2. Escreva a folha de tempo `T` (em quadros) e os rótulos `SCENES` e `KEYFRAMES`.
3. Desenhe as peças como funções puras do quadro `f` e registre cada uma numa chave de
   `LAYER_KEYS`. As chaves ficam estáveis e na ordem de desenho, e cada janela, nó, ficha e
   figurante ganha a sua: assim o worker só reenvia o que mudou.
4. Mantenha o pôster: q 0–13 e q 468–479 parados (`CUES.poster`/`CUES.still`). Com
   `buildFilm({ raw: true })` desligado, o atalho tem de chegar ao pôster sozinho. `POSTER` é o
   pôster vetorial e o modo parado, e precisa ser um quadro bonito sozinho. `START_FRAME` é o
   quadro em que o ao vivo começa.

**O contrato** (o validate confere tudo):

- tudo é função pura de `f`;
- `layers(f, ctxFor)` devolve uma string por chave em todo quadro;
- `draw(f, ctx) === layers(f, () => ctx).join("")`;
- q 480 ≡ q 0 por camada;
- o SVG só tem tags e atributos entre aspas duplas, sem texto solto: nada de palavras no
  filme além de ícones e números curtos que o desenho pede.

**O kit**, importado do app pelo prefixo `../../../restaurant-os/apps/web/src/auth/brand-motion/`:

| Peça | De onde vem |
|---|---|
| pessoas | `art/pessoa.mjs` (`pessoa`, `ELENCO`, `POSES`, `OBJETOS`, `cadeiraRodas`) |
| figurantes prontos | `art/figurantes.mjs` (as posições são as do login) |
| janelas com camadas que entram e saem | `engine.js` `windowSvg` + `layerMotion` (`subir`, `subirChao`, `descer`, `deslizar`, `afundar`, `recolher`, `partir`, `rolar`…) |
| conectores e revelações | `strokeReveal`, `polylineD`, `pointAlong` |
| curvas | `prog`, `pulse`, `wave`, `keys` com os nomes de `style.js` (`entrar`, `sair`, `mover`, `desenhar`, `ponto`…) |
| caixas e barras de texto | `art/util.mjs` (`caixa`, `barras`, `tubo`) |
| cenas do login | `art/S1…K2.mjs`, que podem servir de ponto de partida |

## Rodar (de `art/login-motion-flat/`)

`--film` aceita o nome da pasta (`jornada`), um caminho relativo à pasta atual ou um caminho
relativo à raiz do repositório (`art/site-motions/jornada/film.js`). As saídas vão para
`art/site-motions/<filme>/render/`.

```sh
# ffmpeg: o worktree não tem restaurant-os/.local; aponte para o do checkout principal (só leitura)
$env:FFMPEG = "C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os\.local\dev\tools\python\imageio_ffmpeg\binaries\ffmpeg-win-x86_64-v7.1.exe"

node serve.mjs --film jornada                    # imprime o endereço do palco: ...stage.html?film=art/site-motions/jornada/film.js
node capture.mjs --film jornada --stills 0,q240  # quadros soltos → render/stills/q0240.png (número solto = segundos)
node capture.mjs --film jornada                  # laço inteiro → render/frames/ + render/preview.mp4 (H.264, 1440 de largura)
node validate.mjs --film jornada --video render/preview.mp4   # emenda, contrato do ao vivo, zonas calmas → render/validate/report.json
node review/svgcheck.mjs --film jornada          # todos os quadros no Node: NaN/undefined, erros
node review/sheet.mjs --film jornada --list chaves --cols 4 --w 360   # folha de quadros-chave (KEYFRAMES) → render/folha.png
node review/sheet.mjs --film jornada --list cenas                      # idem com SCENES
node review/energy.mjs --film jornada            # energia de movimento por quadro (ritmo, trechos parados)
node review/secao.mjs --film jornada --frames q0,q240   # compostos da seção nos 5 tamanhos medidos → render/secao/
node review/posters.mjs --film jornada           # pôster vetorial (POSTER e START_FRAME) em SVG, @2x WebP e PNG → render/poster/
```

- **Palco**: `?film=` troca o filme. A vista "Quadro W × H" mostra o master; as vistas
  "Seção #… W × H" mostram o filme ao vivo dentro da captura da seção, com a caixa e o
  enquadramento recomendados. Em ajuda dá para ligar a grade de 48 px, a `ALWAYS_VISIBLE` e
  as `CALM_ZONES`. Espaço toca, ← → andam um quadro e Shift anda 10. A URL guarda o quadro (`#q=240`).
- **Prévia MP4**: `capture.mjs` sem `--stills`, com `--res 1440` (o padrão: é a largura; a
  altura segue o master). Sai H.264 Main, yuv420p, BT.709, `+faststart`, CRF 18.
- **Validação** (sai 1 se falhar):
  1. emenda no SVG (`render(0) === render(16)`) e, sem o atalho, o pôster parado;
  2. **contrato do ao vivo**: `LAYER_KEYS`, `layers`/`draw` coerentes em todo quadro, q 480 ≡ q 0 por camada, camadas que o worker analisa;
  3. **o player em Node**: os remendos de `motion-frames.js` (o código do worker), aplicados
     quadro a quadro a partir da abertura, reproduzem cada camada de cada quadro. O custo
     também sai: setAttribute e markup por quadro;
  4. emenda no pixel;
  5. `CALM_ZONES`: só fundo, sem movimento, e contraste do texto da seção ≥ 4,5:1 (ALERTA; `--strict` reprova).
- **Compostos da seção**: o quadro entra em vetor (nítido a 2× no tablet e no celular).
  Quando a caixa recomendada é mais baixa que o visual de hoje, o resto da seção sobe. Na
  jornada em desktop, o composto é a tela com o palco preso. A caixa do composto é pintada
  com o fundo da seção, para cobrir o visual atual. No site, o ao vivo não tem retângulo de
  fundo: as camadas ficam sobre a seção. Na #sinapse, por isso, a grade diagonal da seção
  continua aparecendo nas áreas vazias do filme.

## A paleta noturna (`style-noturno.js`)

Tem as mesmas chaves de `style.js`. A regra é inverter a luz e manter o matiz; os acesos ficam
iguais.

| Papel | Dia → noite |
|---|---|
| papel | `#171719`, o `--night` da seção, exato |
| carvão (todo traço) | `#f5f1eb`, o `--night-ink` |
| tons 100/200, marfim, pedra e branco | tons escuros do mesmo matiz (fundos de janela, chão, superfícies) |
| terracota (marca), terracota500 (pedido), mostarda, sálvia | iguais ao dia |
| terracota900, salvia800 | o polo claro da família |
| alfa do traço | paridade de contraste com o dia: moldura 0,55 → 0,42; conector 0,40 → 0,29; barras de texto 0,30 → 0,22 |

Os números completos estão no cabeçalho do arquivo e em `node art/site-motions/noturno-contraste.mjs` (PASSA):

| Medida | Contraste |
|---|---|
| traço × fundo | 15,9:1 |
| moldura × fundo | 3,8:1 (igual ao dia) |
| marca | 3,4:1 |
| pedido | 4,7:1 |
| traço × superfícies | 9,2–14:1 |
| fundos de janela × fundo | 1,14–1,25:1 (dia: 1,08–1,15) |
| aceso × apagado na rosca | o aceso sempre mais forte |

Há dois jeitos de usar a paleta:

- **escrever o filme direto na noite**: importe `PALETTE`, `ink`, `inkOver` e `STATIONS` de
  `../style-noturno.js` no lugar de `style.js`;
- **reaproveitar a arte do dia** (pessoas, janelas do login): desenhe sobre o papel do dia e
  passe cada camada por `paraNoite(svg)`. Ela troca as cores da paleta e as misturas entre
  duas delas (com o carvão numa das pontas, pela paridade), o `rgba` do carvão e o
  `stroke-/fill-opacity` de traço carvão. A troca leva cerca de 1,7 ms por quadro inteiro do
  login e roda dentro de `layers()`, ou seja, no worker. `_modelo-noite` faz exatamente isso.

Ao reaproveitar a arte do dia, há dois efeitos a levar em conta:

- **A inversão pura troca roupa clara por escura nos bonecos do kit** (veja
  `_modelo-noite/render/stills/`): a camisa branca do garçom fica escura e o avental carvão fica
  creme. Para o filme da Sinapse, decida peça a peça: passe a `pessoa()` cores já noturnas
  pensadas para a noite (por exemplo, `camisa: N.branco`, `avental: N.terracota200`) ou mantenha a
  inversão onde ela ler bem.
- **O contorno creme quase some sobre as cores claras** (mostarda, sálvia e os 900/800
  noturnos), com contraste de 1,5–2,4:1. Nelas, quem lê é a silhueta. Para detalhe interno, use
  `TRACO_SOBRE_CLARO` (o próprio fundo).

## Provas desta base (16/10/2026)

**Login sem regressão.** Os comandos do login rodaram antes e depois da generalização, e o
resultado é idêntico:

- `capture.mjs --stills 0,q382`, o laço inteiro, os 3 quadros da emenda do `validate` e o
  `preview.mp4`: 486 arquivos com o mesmo SHA-256;
- `validate.mjs --video render/preview.mp4`: as mesmas 89 linhas (fora o tempo da análise) e o
  mesmo `report.json` (fora a data). Veredito PASS;
- `review/energy.mjs`, `review/svgcheck.mjs` e uma folha de `review/sheet.mjs`: iguais.

`node validate.mjs --contrato` passa o login pelo verificador novo: 52 camadas, o player em Node
reproduz os 480 quadros a partir do q 382, com 10.935 setAttribute e markup novo p95 0,78 KiB por
quadro.

**`_modelo` (16:9, #visao).**

| Item | Resultado |
|---|---|
| validate | PASS: emenda 0 nível, 26 quadros parados na emenda |
| contrato | 9 camadas |
| ao vivo | 480/480 quadros iguais, 1.054 setAttribute (p95 8 por quadro) |
| zonas calmas | só fundo |
| prévia | H.264 1440×810, 16,00 s, 0,17 MB |

**`_modelo-noite` (16:10, #sinapse).** O validate passa com o mesmo resultado, e `paraNoite`
não deixa nenhuma cor fora da paleta no laço.

## Fase 2 (integração, só depois de o dono aprovar as prévias)

- Copiar o filme para `siteMaWall/src/film/<filme>/` e trocar o prefixo de import pelo da cópia do motor.
- Criar um worker por filme, a partir de `login-motion.worker.js`, com a arte importada estaticamente.
- O player recebe o viewBox do master.
- Tocar só o filme que está na tela; fora da tela, pausar e liberar.
- Movimento reduzido e Save-Data mostram o pôster (`review/posters.mjs`); o modo leve automático toca.
- #sinapse: o espaço medido hoje tem as abas e o botão "Comparar cenário", e trocar o painel
  pelo filme tira a simulação clicável. Isso é decisão da integração.
- #jornada: no tablet e no celular não existe palco; o filme entra como um bloco único sobre os cartões.
- #canais: a caixa precisa de altura fixa, porque o funil varia de 584 a 636 px.
