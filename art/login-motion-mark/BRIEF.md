# Login motion — a marca (brief compartilhado)

Data: 08/10/2026. Pedido do dono (Luiz), em palavras dele: "quero detalhes, mas quero algo
a ver com o sistema, extremamente bem pensado, algo envolvendo a logo, misturando, 15 ou 20
segundos no máximo, criar no Blender (5.2 do sistema)". "É o login mas para mim é muito
importante." Quer outro Blender **sem nada a ver** com a cozinha atual.

## O que o dono REPROVOU (não repetir)

As três cozinhas do Codex (`art/login-motion-kitchen*`): prato, panela, bancada, cenário de
cozinha parisiense, câmera fixa e só vapor se mexendo. Ele achou bonito mas: (1) sem detalhes,
(2) nada a ver com o sistema, (3) não envolve a marca. Nada de comida, utensílio ou cenário
literal de restaurante como protagonista.

## A marca (protagonista)

`restaurant-os/apps/web/src/design-system/v2/BrandMark.tsx` — viewBox 48×48:

```
canto sup-esq  : M7 19V13a6 6 0 0 1 6-6h7v8h-4.5a.5.5 0 0 0-.5.5V19H7Z      opacity 1
canto sup-dir  : M28 7h7a6 6 0 0 1 6 6v7h-8v-4.5a.5.5 0 0 0-.5-.5H28V7Z     opacity .72
canto inf-dir  : M41 29v6a6 6 0 0 1-6 6h-7v-8h4.5a.5.5 0 0 0 .5-.5V29h8Z    opacity 1
canto inf-esq  : M20 41h-7a6 6 0 0 1-6-6v-7h8v4.5a.5.5 0 0 0 .5.5H20v8Z     opacity .72
ponto central  : circle cx24 cy24 r5.5                                       opacity 1
anel           : circle cx24 cy24 r11.5 stroke 1.5                           opacity .25
```

Significado oficial (comentário do código): "Four coordinated service stations around one
shared table. The open corners keep the mark directional instead of turning it into another
generic app grid." Ou seja: 4 estações (salão, cozinha, caixa, entrega/delivery) em volta de
uma mesa compartilhada (o ponto), o anel = a coordenação/o ritmo que liga tudo. Os cantos são
em L, abertos para o centro — cada um é metade de uma moldura, e os pares diagonais têm
opacidade alternada (1 / .72).

Nome exibido no login: "Restaurant OS" (produto MaWall). Frases do painel do login:
- "Pessoas no centro." / "Operação no mesmo ritmo."
- "Salão, cozinha e gestão trabalhando como uma equipe só — com contexto para decidir e
  liberdade para servir melhor."
- fluxo: "Recebe → Conecta → Cuida"; rodapé "Tecnologia que trabalha junto" /
  "Pessoas / serviço / inteligência".

## Paleta

- Terracota da marca: `#c33c18` (claro) / `#e4502a` / acento no escuro `#ff8d6b` `#ff9a72`.
- Fundo escuro do painel: `#181610` / `#1a160f`; papel `#fbf9f5`; marfim `#f3efe7`;
  texto claro `#f8f5ef`. Sistema "Aurora OS": terracota quente, sem azul.

## Onde o vídeo vive (restrições de composição)

- Desktop: grid `minmax(0,1fr) | minmax(420px,34%)` → o painel visual ocupa ~66% da largura e
  100% da altura (em 1920×1080 ≈ 1268×1080, razão ~1,17; em 1440×900 ≈ 950×900). Vídeo é
  quadrado e entra com `object-fit: cover`, `object-position: center 55%` — as laterais do
  quadrado podem ser cortadas em janelas estreitas (821–1100 px usa 40% 55%).
- Sobreposto ao vídeo, em HTML: marca + "Restaurant OS" no canto SUPERIOR ESQUERDO; título e
  texto no canto INFERIOR ESQUERDO (max-width 440 px); botão pausar 44 px no canto SUPERIOR
  DIREITO. Há gradiente escuro por cima (topo e base mais escuros). → O centro de interesse
  deve ficar no centro/centro-direita, e os cantos esquerdos precisam ficar calmos e escuros.
- Mobile (≤820 px): faixa de 240 px de altura no topo, largura total (≈390×240, razão ~1,6);
  usa um recorte 720×480 do master. O texto do painel some no mobile.
- Loop silencioso (`<video loop muted>`), sem áudio. O emenda último→primeiro quadro precisa
  ser invisível. O primeiro quadro vira o poster (aparece antes do vídeo e no modo leve /
  movimento reduzido) — então o quadro 1 precisa ser bonito sozinho.
- Orçamento de download atual no encoder (`restaurant-os/scripts/design/encode-login-motion.mjs`):
  ≤30 fps: 2.000.000 B desktop / 700.000 B mobile; alta taxa: 9.000.000 / 3.000.000 B; SSIM ≥0,97.
  A cozinha v3 (10 s 60 fps 1440²) ficou em 8,6 MB. Tela de login é a primeira carga — peso
  importa. O componente só baixa o vídeo depois do poster e de idle.

## Máquina

Windows 11, RTX 3070 Ti 8 GB (OPTIX), Blender 5.2 em
`C:\Program Files\Blender Foundation\Blender 5.2\blender.exe` (Python 3.13). Rodar Blender em
`--background` com scripts Python versionados. A cozinha v3 levou 3h38 para 600 quadros a 256
samples em 2048² — orçamento razoável de render final: até ~4–6 h numa noite.
Ffmpeg: ver como o encoder o recebe (`--ffmpeg` ou `FFMPEG_BIN`).

## O que se aproveita do Codex

Só o encanamento: `LoginMotion.tsx`, `login-motion-assets.ts`, `encode-login-motion.mjs`,
`check-login-motion.mjs`, `render-login-motion.py` (helper de GPU/recibo). Toda a cena é nova.

## Pasta deste trabalho

`art/login-motion-mark/` — brief, planos, scripts, renders de revisão (renders pesados em
`.local/` ou ignorados no git).
