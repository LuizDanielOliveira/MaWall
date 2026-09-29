# Cenario `comandos` da Central de Entregas (Chromium headless real)

Gerado por `scripts/bench-delivery-scenarios.mjs` (ver o cabecalho do script: o que mede e o que nao mede).

## Ambiente

- **Commit**: ccd7f6d10762b8fa447a485fa88ac2891c94b6f4 (arvore com mudancas nao commitadas)
- **Node**: v22.23.2
- **Sistema**: win32 10.0.26200 x64
- **CPU**: AMD Ryzen 7 5700G with Radeon Graphics × 16
- **Memoria**: 15760.3 MiB
- **Chromium**: Chrome/154.0.8037.58 (C:\Program Files\Google\Chrome\Application\chrome.exe)
- **Viewport**: 1440×900, headless, `--disable-gpu`
- **Modo do mapa**: leaflet (sem token Mapbox; tiles indisponiveis sem rede)
- **Build (dist/index.html)**: 2026-09-29T09:07:31.572Z
- **Execucao**: 2026-09-29T09:17:03.354Z -> 2026-09-29T09:22:32.804Z
- **Capturado em**: 2026-09-29T09:17:00.574Z

## Comandos com o mapa ocupado e rede lenta (P04, P36)

Perfil **pico** (250 entregas, 73 corridas), modo do mapa **auto**. Cada celula: 5 paginas novas; em cada uma, um despacho (linha -> planejador -> confirmar) e um recolhimento (aba Recolher -> botao do cartao). "Em movimento" = arrasto rapido solto sobre o mapa (inercia do Leaflet) + um passo de zoom imediatamente antes de CADA toque. A latencia vale para TODA resposta de `/api/delivery/*` (leituras, opcoes de rota e comandos).

Mediana / maximo, em ms, contados do `pointerdown`:

| latencia | mapa | concluidos (desp. · rec.) | despachar: toque -> quadro pintado | despachar: tela mostra 'Despachando' | despachar: planejador fecha (resposta aplicada) | recolher: toque -> quadro pintado | recolher: botao em andamento | recolher: 'Recolhido' na tela | long tasks na janela (n) | maior long task |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 ms | parado | 4/5 · 5/5 | 54.90 / 119 | 20.75 / 23.50 | 121 / 182 | 33.70 / 62.40 | 17.20 / 28.50 | 49.30 / 76.30 | 0 / 0 | — |
| 0 ms | em movimento | 5/5 · 5/5 | 33.50 / 66.30 | 7.70 / 44.40 | 88.40 / 118 | 47.30 / 54.30 | 22.70 / 35.90 | 60.60 / 67.00 | 0 / 0 | — |
| 800 ms | parado | 3/5 · 5/5 | 40.60 / 49.40 | 8.90 / 15.90 | 883 / 884 | 38.40 / 50.40 | 18.30 / 20.50 | 846 / 853 | 0 / 0 | — |
| 800 ms | em movimento | 5/5 · 5/5 | 30.20 / 97.20 | 6.90 / 62.60 | 876 / 936 | 41.70 / 62.90 | 21.50 / 34.00 | 853 / 869 | 0 / 0 | — |
| 3000 ms | parado | 3/5 · 5/5 | 47.70 / 48.60 | 20.10 / 20.90 | 3089 / 3095 | 35.20 / 54.50 | 16.40 / 34.20 | 3049 / 3073 | 0 / 0 | — |
| 3000 ms | em movimento | 5/5 · 5/5 | 29.00 / 33.60 | 5.90 / 9.40 | 3067 / 3071 | 37.80 / 42.20 | 18.70 / 21.40 | 3045 / 3047 | 0 / 0 | — |

Abertura do planejador (do toque em Despachar na linha):

| latencia | mapa | toque -> quadro pintado | painel visivel | rota pronta para confirmar |
| --- | --- | --- | --- | --- |
| 0 ms | parado | 91.70 / 134 | 87.85 / 134 | 106 / 159 |
| 0 ms | em movimento | 81.70 / 88.70 | 71.70 / 77.20 | 88.70 / 134 |
| 800 ms | parado | 77.80 / 87.30 | 70.50 / 80.40 | 884 / 886 |
| 800 ms | em movimento | 73.00 / 85.70 | 63.90 / 85.60 | 883 / 889 |
| 3000 ms | parado | 91.10 / 91.30 | 83.00 / 84.50 | 3086 / 3090 |
| 3000 ms | em movimento | 77.60 / 86.00 | 69.00 / 77.10 | 3078 / 3086 |

Event Timing (entradas >= 16 ms, minimo da API): 8 de 60 toques de comando geraram entrada; duracao mediana 96.00 ms (max 136), atraso de entrada mediano 6.50 ms (max 19.80).

Falhas: 0 ms / parado: planejador sem rota para confirmar; 800 ms / parado: planejador sem rota para confirmar; 800 ms / parado: planejador sem rota para confirmar; 3000 ms / parado: planejador sem rota para confirmar; 3000 ms / parado: planejador sem rota para confirmar. Erros de runtime: nenhum.

## Limitacoes

- Servidor SIMULADO: despachar e recolher respondem 200 na forma de `api.ts`, mas o instantaneo nao muda depois do comando; a coerencia do servidor e das corridas e provada pelas suites de integracao da API, nao aqui.
- Sem Mapbox nem tiles (sem rede): Leaflet com tiles falhando. Sem GPU (`--disable-gpu`), CPU compartilhada de 4 vCPUs: medianas valem mais que maximos.
- `toque -> quadro pintado` e medido na pagina (ouvinte em captura + rAF + MessageChannel); nao e o INP de campo de um aparelho de loja.

Dados brutos: `C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os\docs\reviews\entregas-v4-2026-09-29\evidencias\perf-antes\comandos\cenario-comandos.json`.
