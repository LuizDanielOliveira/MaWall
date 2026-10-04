### CPU por processo (média em 60 s, % de um núcleo; 100% = um núcleo inteiro)

| execução | estado | Principal | GPU | Painel | Barra | Total |
|---|---|---|---|---|---|---|
| before-win32 | visível | 0.2 | 29.9 | 10.7 | 0 | 40.9 |
| before-win32 | escondida | 0.2 | 33.7 | 12.1 | 0 | 46 |
| after-win32 | visível | 0.2 | 32.9 | 12.4 | 0 | 45.6 |
| after-win32 | escondida | 0.2 | 28.2 | 11.3 | 0 | 39.6 |
| before-darwin | visível | 0.2 | 35 | 12.9 | 0 | 48.1 |
| before-darwin | escondida | 0.2 | 28.5 | 11.3 | 0 | 40 |
| after-darwin | visível | 0.2 | 32.6 | 12.3 | 0 | 45.1 |
| after-darwin | escondida | 0.1 | 0.1 | 0 | 0 | 0.2 |

### Linha de base do shell: servidor fora do ar, página indisponível no lugar do painel (média em 30 s)

| execução | estado | Principal | GPU | página indisponível | Barra | Total |
|---|---|---|---|---|---|---|
| offline-before-darwin | visível | 0.1 | 0.1 | 0 | 0.1 | 0.3 |
| offline-before-darwin | escondida | 0.1 | 0.1 | 0 | 0 | 0.2 |
| offline-after-darwin | visível | 0.1 | 0.1 | 0 | 0 | 0.3 |
| offline-after-darwin | escondida | 0 | 0.1 | 0 | 0 | 0.2 |

### Consultas do painel de teste (uma por segundo, só com a página não oculta)

| execução | visível (60 s) | escondida (60 s) | minimizada (1,5 s) | escondida, impressão automática ligada (≈5 s) | escondida, desligada (≈5 s) |
|---|---|---|---|---|---|
| before-win32 | 60 | 60 | 8 | 8 | 8 |
| after-win32 | 60 | 60 | 9 | 9 | 9 |
| before-darwin | 60 | 60 | 8 | 8 | 9 |
| after-darwin | 60 | 0 | 0 | 8 | 0 |

### O painel com a janela fora da frente (visibilityState e quadros/s medidos por requestAnimationFrame)

| execução | visível | escondida (fechar) | minimizada | escondida, impressão automática ligada em Pedidos | escondida, impressão automática desligada |
|---|---|---|---|---|---|
| before-win32 | visible, 180/s | visible, 180/s | visible, 1/s | visible, 180/s | visible, 180/s |
| after-win32 | visible, 180/s | visible, 180/s | visible, 1/s | visible, 180/s | visible, 180/s |
| before-darwin | visible, 180/s | visible, 180/s | visible, 1/s | visible, 180/s | visible, 180/s |
| after-darwin | visible, 180/s | hidden, 0/s | hidden, 0/s | visible, 180/s | hidden, 0/s |

### Redução de segundo plano do painel (getBackgroundThrottling)

| execução | ao abrir | Pedidos + interruptor ligado | interruptor desligado |
|---|---|---|---|
| before-win32 | false | false | false |
| after-win32 | false | false | false |
| before-darwin | false | false | false |
| after-darwin | true | false | true |

### Tempestade de resize (3 s, um setBounds na janela a cada 8 ms)

| execução | eventos resize | setBounds nas views | por evento | setVisible | estado da barra (IPC) | CPU do processo principal |
|---|---|---|---|---|---|---|
| before-win32 | 191 | 382 | 2 | 191 | 0 | 26% |
| after-win32 | 192 | 382 | 2 | 0 | 0 | 25.7% |
| before-darwin | 190 | 380 | 2 | 190 | 0 | 27.8% |
| after-darwin | 191 | 255 | 1.3 | 0 | 0 | 25.5% |

### Abertura fria contra a produção (perfil novo a cada vez; ms desde o início do processo principal da bancada)

| execução | janela aparece | barra pronta | abertura pronta | painel did-finish-load | abertura destruída | recarga com a janela na frente (ms) | redução depois da carga |
|---|---|---|---|---|---|---|---|
| startup-after-darwin-1 | 290 | 289 | 284 | 985 | 992 | 612 | true |
| startup-after-darwin-2 | 276 | 276 | 271 | 995 | 1003 | 614 | true |
| startup-after-darwin-3 | 301 | 300 | 321 | 1003 | 1009 | 604 | true |
| startup-after-darwin-4 | 282 | 282 | 275 | 1107 | 1114 | 618 | true |
| startup-after-win32-1 | 279 | 279 | 275 | 1494 | 1500 | 615 | false |
| startup-after-win32-2 | 279 | 278 | 272 | 1167 | 1173 | 610 | false |
| startup-after-win32-3 | 276 | 276 | 270 | 1345 | 1352 | 622 | false |
| startup-after-win32-4 | 279 | 278 | 278 | 1147 | 1152 | 605 | false |
| startup-before-darwin-1 | 273 | 272 | 262 | 1094 | 1101 | 615 | false |
| startup-before-darwin-2 | 285 | 285 | 275 | 1062 | 1069 | 605 | false |
| startup-before-darwin-3 | 275 | 274 | 267 | 1036 | 1043 | 611 | false |
| startup-before-darwin-4 | 282 | 281 | 274 | 1089 | 1095 | 606 | false |
| startup-before-win32-1 | 285 | 285 | 279 | 1122 | 1128 | 613 | false |
| startup-before-win32-2 | 289 | 288 | 288 | 1029 | 1035 | 605 | false |
| startup-before-win32-3 | 276 | 275 | 271 | 1557 | 1563 | 611 | false |
| startup-before-win32-4 | 590 | 265 | 590 | 1358 | 1363 | 613 | false |

### Abertura, mediana das 4 aberturas frias por variante

| variante | janela aparece | painel did-finish-load | recarga |
|---|---|---|---|
| before-darwin | 278.5 | 1075.5 | 608.5 |
| after-darwin | 286 | 999 | 613 |
| before-win32 | 287 | 1240 | 612 |
| after-win32 | 279 | 1256 | 612.5 |

### Diagnóstico de desempenho, texto real (Electron 44 no Windows, Mac emulado no processo principal)

```
MaWall — diagnóstico de desempenho
Gerado em: 2026-10-04T09:24:39.132Z
App: MaWall 0.0.0 para Mac · Electron 44.4.4 · Chromium 152.0.7977.130
Sistema: macOS 10.0.26200 · app x64 · Rosetta: não · na bateria: não · temperatura: unknown
Computador: modelo desconhecido · AMD Ryzen 7 5700G with Radeon Graphics · 16 núcleos lógicos · memória 15.4 GB
Tela: 1920×1080 · escala 1x · 180 Hz
Janela: 1424×835 · visível: sim · em foco: sim · tela cheia: não · zoom 100%
Painel: / · visível · 180 quadros/s em 3 s · animações rodando: 0 (infinitas: 0) de 0
Painel ocupado em 3 s: 0 tarefas longas (0 ms) · 0 quadros lentos (pior: 0 ms)
Painel com a janela escondida: pausado pelo Chromium (impressão automática de Pedidos desligada)
GPU (recursos): 2d_canvas=enabled; direct_rendering_display_compositor=disabled_off_ok; gpu_compositing=enabled; multiple_raster_threads=enabled_on; opengl=enabled_on; rasterization=enabled; raw_draw=disabled_off_ok; skia_graphite=disabled_off; trees_in_viz=disabled_off; video_decode=enabled; video_encode=enabled; webgl=enabled; webgpu=enabled; webnn=disabled_off
GPU (placas): 10de:2207, 1414:008c
GPU (detalhes): amdSwitchable=false; optimus=false; skiaBackendType=None; passthroughCmdDecoder=false; targetCpuBits=64
Processos (CPU média em 5 s, 100% = um núcleo inteiro · memória):
  GPU GPU: 35.6% · 155 MB
  Painel (Tab): 13.4% · 125 MB
  Principal (Browser): 0.8% · 143 MB
  Utility network.mojom.NetworkService: 0% · 84 MB
  Barra (Tab): 0% · 113 MB
Total: 49.8% · 620 MB
```

Coleta: 5067 ms. Aviso: "Diagnóstico copiado." / "Cole o texto na conversa com o suporte do MaWall.".
