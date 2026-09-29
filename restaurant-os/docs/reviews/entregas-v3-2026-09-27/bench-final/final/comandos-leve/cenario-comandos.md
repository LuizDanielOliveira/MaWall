# Cenario `comandos` da Central de Entregas (Chromium headless real)

Gerado por `scripts/bench-delivery-scenarios.mjs` (ver o cabecalho do script: o que mede e o que nao mede).

## Ambiente

- **Commit**: 43a605de5a71d93b39c25cd379a1ea6db0d98702 (arvore com mudancas nao commitadas)
- **Node**: v22.23.2
- **Sistema**: linux 6.18.44-fc-v37 x64
- **CPU**: Intel(R) Xeon(R) Processor @ 2.10GHz × 4
- **Memoria**: 16095.7 MiB
- **Chromium**: Chrome/141.0.7390.37 (/opt/pw-browsers/chromium-1194/chrome-linux/chrome)
- **Viewport**: 1440×900, headless, `--disable-gpu`
- **Modo do mapa**: leaflet (sem token Mapbox; tiles indisponiveis sem rede)
- **Build (dist/index.html)**: 2026-09-29T04:34:16.072Z
- **Execucao**: 2026-09-29T07:56:21.017Z -> 2026-09-29T07:57:18.160Z
- **Capturado em**: 2026-09-29T07:56:18.131Z

## Comandos com o mapa ocupado e rede lenta (P04, P36)

Perfil **pico** (250 entregas, 83 corridas), modo do mapa **lite**. Cada celula: 5 paginas novas; em cada uma, um despacho (linha -> planejador -> confirmar) e um recolhimento (aba Recolher -> botao do cartao). "Em movimento" = arrasto rapido solto sobre o mapa (inercia do Leaflet) + um passo de zoom imediatamente antes de CADA toque. A latencia vale para TODA resposta de `/api/delivery/*` (leituras, opcoes de rota e comandos).

Mediana / maximo, em ms, contados do `pointerdown`:

| latencia | mapa | concluidos (desp. · rec.) | despachar: toque -> quadro pintado | despachar: tela mostra 'Despachando' | despachar: planejador fecha (resposta aplicada) | recolher: toque -> quadro pintado | recolher: botao em andamento | recolher: 'Recolhido' na tela | long tasks na janela (n) | maior long task |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 ms | parado | 5/5 · 5/5 | 44.60 / 95.10 | 35.00 / 50.30 | 110 / 184 | 39.70 / 66.10 | 27.60 / 49.70 | 55.00 / 85.40 | 0 / 1 | 54.00 / 54.00 |
| 0 ms | em movimento | 5/5 · 5/5 | 20.70 / 22.40 | 7.20 / 8.30 | 86.30 / 143 | 43.30 / 75.90 | 28.70 / 32.00 | 124 / 152 | 0 / 1 | 102 / 139 |

Abertura do planejador (do toque em Despachar na linha):

| latencia | mapa | toque -> quadro pintado | painel visivel | rota pronta para confirmar |
| --- | --- | --- | --- | --- |
| 0 ms | parado | 76.70 / 92.00 | 107 / 119 | 125 / 155 |
| 0 ms | em movimento | 110 / 159 | 132 / 161 | 152 / 225 |

Event Timing (entradas >= 16 ms, minimo da API): 17 de 20 toques de comando geraram entrada; duracao mediana 56.00 ms (max 136), atraso de entrada mediano 7.10 ms (max 28.10).

Falhas: nenhuma. Erros de runtime: nenhum.

## Limitacoes

- Servidor SIMULADO: despachar e recolher respondem 200 na forma de `api.ts`, mas o instantaneo nao muda depois do comando; a coerencia do servidor e das corridas e provada pelas suites de integracao da API, nao aqui.
- Sem Mapbox nem tiles (sem rede): Leaflet com tiles falhando. Sem GPU (`--disable-gpu`), CPU compartilhada de 4 vCPUs: medianas valem mais que maximos.
- `toque -> quadro pintado` e medido na pagina (ouvinte em captura + rAF + MessageChannel); nao e o INP de campo de um aparelho de loja.

Dados brutos: `docs/reviews/entregas-v3-2026-09-27/bench-final/final/comandos-leve/cenario-comandos.json`.
