# Cenario `comandos` da Central de Entregas (Chromium headless real)

Gerado por `scripts/bench-delivery-scenarios.mjs` (ver o cabecalho do script: o que mede e o que nao mede).

## Ambiente

- **Commit**: 93616ec7 (copia por `git archive`, sem `.git`; conferida arquivo por arquivo)
- **Node**: v22.23.2
- **Sistema**: linux 6.18.44-fc-v37 x64
- **CPU**: Intel(R) Xeon(R) Processor @ 2.10GHz × 4
- **Memoria**: 16095.7 MiB
- **Chromium**: Chrome/141.0.7390.37 (/opt/pw-browsers/chromium-1194/chrome-linux/chrome)
- **Viewport**: 1440×900, headless, `--disable-gpu`
- **Modo do mapa**: leaflet (sem token Mapbox; tiles indisponiveis sem rede)
- **Build (dist/index.html)**: 2026-09-28T22:05:08.644Z
- **Execucao**: 2026-09-28T22:13:34.365Z -> 2026-09-28T22:18:36.898Z
- **Capturado em**: 2026-09-28T22:13:31.512Z

## Comandos com o mapa ocupado e rede lenta (P04, P36)

Perfil **pico** (250 entregas, 83 corridas). Cada celula: 5 paginas novas; em cada uma, um despacho (linha -> planejador -> confirmar) e um recolhimento (aba Recolher -> botao do cartao). "Em movimento" = arrasto rapido solto sobre o mapa (inercia do Leaflet) + um passo de zoom imediatamente antes de CADA toque. A latencia vale para TODA resposta de `/api/delivery/*` (leituras, opcoes de rota e comandos).

Mediana / maximo, em ms, contados do `pointerdown`:

| latencia | mapa | concluidos (desp. · rec.) | despachar: toque -> quadro pintado | despachar: tela mostra 'Despachando' | despachar: planejador fecha (resposta aplicada) | recolher: toque -> quadro pintado | recolher: botao em andamento | recolher: 'Recolhido' na tela | long tasks na janela (n) | maior long task |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 ms | parado | 5/5 · 5/5 | 135 / 272 | 134 / 257 | 207 / 324 | 99.90 / 131 | 72.60 / 84.80 | 140 / 152 | 1 / 3 | 63.00 / 100 |
| 0 ms | em movimento | 5/5 · 5/5 | 73.30 / 540 | 59.10 / 563 | 127 / 648 | 84.00 / 135 | 56.20 / 69.20 | 143 / 163 | 2.5 / 19 | 80.00 / 318 |
| 800 ms | parado | 5/5 · 5/5 | 179 / 215 | 201 / 242 | 950 / 978 | 87.60 / 118 | 57.90 / 82.90 | 866 / 891 | 1.5 / 3 | 84.00 / 89.00 |
| 800 ms | em movimento | 5/5 · 5/5 | 49.40 / 197 | 68.50 / 252 | 892 / 1018 | 61.00 / 113 | 41.00 / 70.50 | 851 / 888 | 4 / 9 | 87.00 / 100 |
| 3000 ms | parado | 5/5 · 5/5 | 127 / 168 | 127 / 172 | 3105 / 3119 | 60.40 / 97.90 | 47.20 / 74.20 | 3053 / 3080 | 1 / 2 | 54.00 / 74.00 |
| 3000 ms | em movimento | 5/5 · 5/5 | 88.50 / 205 | 96.90 / 220 | 3065 / 3235 | 59.80 / 127 | 45.20 / 64.30 | 3053 / 3071 | 4.5 / 16 | 96.00 / 230 |

Abertura do planejador (do toque em Despachar na linha):

| latencia | mapa | toque -> quadro pintado | painel visivel | rota pronta para confirmar |
| --- | --- | --- | --- | --- |
| 0 ms | parado | 128 / 176 | 114 / 148 | 141 / 200 |
| 0 ms | em movimento | 101 / 135 | 86.80 / 106 | 127 / 152 |
| 800 ms | parado | 108 / 148 | 92.90 / 130 | 896 / 933 |
| 800 ms | em movimento | 131 / 159 | 106 / 147 | 947 / 1409 |
| 3000 ms | parado | 102 / 133 | 88.20 / 108 | 3093 / 3112 |
| 3000 ms | em movimento | 156 / 195 | 119 / 146 | 3121 / 3254 |

Event Timing (entradas >= 16 ms, minimo da API): 45 de 60 toques de comando geraram entrada; duracao mediana 104 ms (max 576), atraso de entrada mediano 12.70 ms (max 265).

Falhas: nenhuma. Erros de runtime: nenhum.

## Limitacoes

- Servidor SIMULADO: despachar e recolher respondem 200 na forma de `api.ts`, mas o instantaneo nao muda depois do comando; a coerencia do servidor e das corridas e provada pelas suites de integracao da API, nao aqui.
- Sem Mapbox nem tiles (sem rede): Leaflet com tiles falhando. Sem GPU (`--disable-gpu`), CPU compartilhada de 4 vCPUs: medianas valem mais que maximos.
- `toque -> quadro pintado` e medido na pagina (ouvinte em captura + rAF + MessageChannel); nao e o INP de campo de um aparelho de loja.

Dados brutos: `docs/reviews/entregas-v3-2026-09-27/bench-final/antes/cenarios/cenario-comandos.json`.
