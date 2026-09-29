# Cenario `comandos` da Central de Entregas (Chromium headless real)

Gerado por `scripts/bench-delivery-scenarios.mjs` (ver o cabecalho do script: o que mede e o que nao mede).

## Ambiente

- **Commit**: fd090967a9846b6f6d3f6a698c60e2be1ee132ee
- **Node**: v22.23.2
- **Sistema**: linux 6.18.44-fc-v37 x64
- **CPU**: Intel(R) Xeon(R) Processor @ 2.10GHz × 4
- **Memoria**: 16095.7 MiB
- **Chromium**: Chrome/141.0.7390.37 (/opt/pw-browsers/chromium-1194/chrome-linux/chrome)
- **Viewport**: 1440×900, headless, `--disable-gpu`
- **Modo do mapa**: leaflet (sem token Mapbox; tiles indisponiveis sem rede)
- **Build (dist/index.html)**: 2026-09-28T22:06:17.491Z
- **Execucao**: 2026-09-28T23:21:36.458Z -> 2026-09-28T23:26:12.535Z
- **Capturado em**: 2026-09-28T23:21:33.918Z

## Comandos com o mapa ocupado e rede lenta (P04, P36)

Perfil **pico** (250 entregas, 83 corridas). Cada celula: 5 paginas novas; em cada uma, um despacho (linha -> planejador -> confirmar) e um recolhimento (aba Recolher -> botao do cartao). "Em movimento" = arrasto rapido solto sobre o mapa (inercia do Leaflet) + um passo de zoom imediatamente antes de CADA toque. A latencia vale para TODA resposta de `/api/delivery/*` (leituras, opcoes de rota e comandos).

Mediana / maximo, em ms, contados do `pointerdown`:

| latencia | mapa | concluidos (desp. · rec.) | despachar: toque -> quadro pintado | despachar: tela mostra 'Despachando' | despachar: planejador fecha (resposta aplicada) | recolher: toque -> quadro pintado | recolher: botao em andamento | recolher: 'Recolhido' na tela | long tasks na janela (n) | maior long task |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 ms | parado | 5/5 · 5/5 | 86.60 / 115 | 103 / 134 | 154 / 212 | 47.00 / 76.70 | 36.70 / 62.90 | 60.30 / 112 | 0 / 2 | 59.50 / 65.00 |
| 0 ms | em movimento | 5/5 · 5/5 | 43.60 / 57.00 | 35.80 / 41.40 | 94.30 / 138 | 59.60 / 96.00 | 39.40 / 75.10 | 102 / 154 | 0 / 2 | 54.00 / 64.00 |
| 800 ms | parado | 5/5 · 5/5 | 90.80 / 112 | 81.50 / 136 | 903 / 912 | 60.40 / 131 | 47.30 / 52.30 | 853 / 860 | 0 / 1 | 55.00 / 55.00 |
| 800 ms | em movimento | 5/5 · 5/5 | 83.30 / 110 | 45.90 / 133 | 870 / 893 | 74.50 / 134 | 42.00 / 54.90 | 847 / 859 | 1 / 3 | 67.00 / 129 |
| 3000 ms | parado | 5/5 · 5/5 | 72.70 / 122 | 88.50 / 173 | 3101 / 3140 | 60.10 / 76.10 | 39.40 / 53.60 | 3047 / 3058 | 0 / 1 | 54.00 / 54.00 |
| 3000 ms | em movimento | 5/5 · 5/5 | 64.60 / 71.40 | 47.10 / 64.80 | 3055 / 3067 | 77.70 / 88.50 | 51.90 / 66.90 | 3057 / 3072 | 1 / 3 | 66.00 / 75.00 |

Abertura do planejador (do toque em Despachar na linha):

| latencia | mapa | toque -> quadro pintado | painel visivel | rota pronta para confirmar |
| --- | --- | --- | --- | --- |
| 0 ms | parado | 95.80 / 101 | 71.70 / 87.60 | 102 / 107 |
| 0 ms | em movimento | 142 / 171 | 97.70 / 109 | 162 / 191 |
| 800 ms | parado | 104 / 109 | 82.60 / 94.80 | 887 / 897 |
| 800 ms | em movimento | 125 / 161 | 92.50 / 102 | 895 / 907 |
| 3000 ms | parado | 106 / 116 | 91.30 / 96.00 | 3094 / 3099 |
| 3000 ms | em movimento | 107 / 154 | 94.20 / 129 | 3097 / 3131 |

Event Timing (entradas >= 16 ms, minimo da API): 42 de 60 toques de comando geraram entrada; duracao mediana 76.00 ms (max 144), atraso de entrada mediano 12.05 ms (max 79.10).

Falhas: nenhuma. Erros de runtime: nenhum.

## Limitacoes

- Servidor SIMULADO: despachar e recolher respondem 200 na forma de `api.ts`, mas o instantaneo nao muda depois do comando; a coerencia do servidor e das corridas e provada pelas suites de integracao da API, nao aqui.
- Sem Mapbox nem tiles (sem rede): Leaflet com tiles falhando. Sem GPU (`--disable-gpu`), CPU compartilhada de 4 vCPUs: medianas valem mais que maximos.
- `toque -> quadro pintado` e medido na pagina (ouvinte em captura + rAF + MessageChannel); nao e o INP de campo de um aparelho de loja.

Dados brutos: `docs/reviews/entregas-v3-2026-09-27/bench-final/depois/cenarios/cenario-comandos.json`.
