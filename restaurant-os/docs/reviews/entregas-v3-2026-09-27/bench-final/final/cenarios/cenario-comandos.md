# Cenario `comandos` da Central de Entregas (Chromium headless real)

Gerado por `scripts/bench-delivery-scenarios.mjs` (ver o cabecalho do script: o que mede e o que nao mede).

## Ambiente

- **Commit**: 43a605de5a71d93b39c25cd379a1ea6db0d98702
- **Node**: v22.23.2
- **Sistema**: linux 6.18.44-fc-v37 x64
- **CPU**: Intel(R) Xeon(R) Processor @ 2.10GHz × 4
- **Memoria**: 16095.7 MiB
- **Chromium**: Chrome/141.0.7390.37 (/opt/pw-browsers/chromium-1194/chrome-linux/chrome)
- **Viewport**: 1440×900, headless, `--disable-gpu`
- **Modo do mapa**: leaflet (sem token Mapbox; tiles indisponiveis sem rede)
- **Build (dist/index.html)**: 2026-09-29T04:34:16.072Z
- **Execucao**: 2026-09-29T04:45:47.384Z -> 2026-09-29T04:50:27.785Z
- **Capturado em**: 2026-09-29T04:45:44.665Z

## Comandos com o mapa ocupado e rede lenta (P04, P36)

Perfil **pico** (250 entregas, 83 corridas). Cada celula: 5 paginas novas; em cada uma, um despacho (linha -> planejador -> confirmar) e um recolhimento (aba Recolher -> botao do cartao). "Em movimento" = arrasto rapido solto sobre o mapa (inercia do Leaflet) + um passo de zoom imediatamente antes de CADA toque. A latencia vale para TODA resposta de `/api/delivery/*` (leituras, opcoes de rota e comandos).

Mediana / maximo, em ms, contados do `pointerdown`:

| latencia | mapa | concluidos (desp. · rec.) | despachar: toque -> quadro pintado | despachar: tela mostra 'Despachando' | despachar: planejador fecha (resposta aplicada) | recolher: toque -> quadro pintado | recolher: botao em andamento | recolher: 'Recolhido' na tela | long tasks na janela (n) | maior long task |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 ms | parado | 5/5 · 5/5 | 93.40 / 124 | 65.50 / 85.50 | 163 / 223 | 75.20 / 91.60 | 42.70 / 72.80 | 89.90 / 113 | 0 / 2 | 60.00 / 60.00 |
| 0 ms | em movimento | 5/5 · 5/5 | 22.00 / 24.40 | 6.80 / 12.50 | 95.00 / 124 | 57.30 / 94.60 | 35.20 / 39.70 | 135 / 161 | 0 / 3 | 94.00 / 140 |
| 800 ms | parado | 5/5 · 5/5 | 80.80 / 128 | 70.30 / 73.40 | 921 / 967 | 47.50 / 72.80 | 31.40 / 51.20 | 858 / 880 | 0 / 1 | 50.00 / 50.00 |
| 800 ms | em movimento | 5/5 · 5/5 | 68.00 / 81.70 | 12.50 / 58.90 | 889 / 908 | 70.40 / 74.70 | 37.90 / 49.50 | 892 / 927 | 0 / 6 | 66.50 / 93.00 |
| 3000 ms | parado | 5/5 · 5/5 | 76.50 / 122 | 68.40 / 96.40 | 3114 / 3165 | 49.60 / 74.20 | 17.70 / 51.20 | 3046 / 3080 | 0 / 1 | 60.00 / 60.00 |
| 3000 ms | em movimento | 5/5 · 5/5 | 118 / 163 | 29.50 / 81.40 | 3161 / 3202 | 126 / 139 | 34.10 / 94.10 | 3132 / 3147 | 0.5 / 10 | 60.00 / 113 |

Abertura do planejador (do toque em Despachar na linha):

| latencia | mapa | toque -> quadro pintado | painel visivel | rota pronta para confirmar |
| --- | --- | --- | --- | --- |
| 0 ms | parado | 97.10 / 142 | 131 / 177 | 156 / 202 |
| 0 ms | em movimento | 116 / 162 | 140 / 199 | 154 / 219 |
| 800 ms | parado | 89.90 / 105 | 128 / 135 | 930 / 938 |
| 800 ms | em movimento | 105 / 117 | 101 / 148 | 910 / 953 |
| 3000 ms | parado | 85.20 / 119 | 110 / 120 | 3113 / 3123 |
| 3000 ms | em movimento | 94.50 / 139 | 126 / 173 | 3129 / 3180 |

Event Timing (entradas >= 16 ms, minimo da API): 41 de 60 toques de comando geraram entrada; duracao mediana 72.00 ms (max 192), atraso de entrada mediano 10.40 ms (max 44.60).

Falhas: nenhuma. Erros de runtime: nenhum.

## Limitacoes

- Servidor SIMULADO: despachar e recolher respondem 200 na forma de `api.ts`, mas o instantaneo nao muda depois do comando; a coerencia do servidor e das corridas e provada pelas suites de integracao da API, nao aqui.
- Sem Mapbox nem tiles (sem rede): Leaflet com tiles falhando. Sem GPU (`--disable-gpu`), CPU compartilhada de 4 vCPUs: medianas valem mais que maximos.
- `toque -> quadro pintado` e medido na pagina (ouvinte em captura + rAF + MessageChannel); nao e o INP de campo de um aparelho de loja.

Dados brutos: `docs/reviews/entregas-v3-2026-09-27/bench-final/final/cenarios/cenario-comandos.json`.
