# Cenario `comandos` da Central de Entregas (Chromium headless real)

Gerado por `scripts/bench-delivery-scenarios.mjs` (ver o cabecalho do script: o que mede e o que nao mede).

## Ambiente

- **Commit**: bd159c0a1ac23b996e58a5abf2d6eac627e76b37 (arvore com mudancas nao commitadas)
- **Node**: v22.22.2
- **Sistema**: linux 6.18.44-fc-v37 x64
- **CPU**: Intel(R) Xeon(R) Processor @ 2.80GHz × 4
- **Memoria**: 16095.7 MiB
- **Chromium**: Chrome/141.0.7390.37 (/opt/pw-browsers/chromium-1194/chrome-linux/chrome)
- **Viewport**: 1440×900, headless, `--disable-gpu`
- **Modo do mapa**: leaflet (sem token Mapbox; tiles indisponiveis sem rede)
- **Build (dist/index.html)**: 2026-09-27T08:49:38.783Z
- **Execucao**: 2026-09-27T08:53:38.614Z -> 2026-09-27T08:54:48.606Z
- **Capturado em**: 2026-09-27T08:53:34.334Z

## Comandos com o mapa ocupado e rede lenta (P04, P36)

Perfil **pico** (250 entregas, 83 corridas). Cada celula: 3 paginas novas; em cada uma, um despacho (linha -> planejador -> confirmar) e um recolhimento (aba Recolher -> botao do cartao). "Em movimento" = arrasto rapido solto sobre o mapa (inercia do Leaflet) + um passo de zoom imediatamente antes de CADA toque. A latencia vale para TODA resposta de `/api/delivery/*` (leituras, opcoes de rota e comandos).

Mediana / maximo, em ms, contados do `pointerdown`:

| latencia | mapa | concluidos (desp. · rec.) | despachar: toque -> quadro pintado | despachar: tela mostra 'Despachando' | despachar: planejador fecha (resposta aplicada) | recolher: toque -> quadro pintado | recolher: botao em andamento | recolher: 'Recolhido' na tela | long tasks na janela (n) | maior long task |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 ms | parado | 3/3 · 3/3 | 259 / 351 | 301 / 456 | 464 / 514 | 230 / 267 | 209 / 235 | 274 / 316 | 4.5 / 7 | 146 / 153 |
| 0 ms | em movimento | 3/3 · 3/3 | 447 / 937 | 487 / 684 | 841 / 973 | 230 / 458 | 195 / 439 | 582 / 850 | 11.5 / 19 | 308 / 428 |

Abertura do planejador (do toque em Despachar na linha):

| latencia | mapa | toque -> quadro pintado | painel visivel | rota pronta para confirmar |
| --- | --- | --- | --- | --- |
| 0 ms | parado | 474 / 518 | 296 / 337 | 531 / 606 |
| 0 ms | em movimento | 459 / 964 | 276 / 521 | 494 / 1327 |

Event Timing (entradas >= 16 ms, minimo da API): 12 de 12 toques de comando geraram entrada; duracao mediana 268 ms (max 640), atraso de entrada mediano 73.35 ms (max 290).

Falhas: nenhuma. Erros de runtime: nenhum.

## Limitacoes

- Servidor SIMULADO: despachar e recolher respondem 200 na forma de `api.ts`, mas o instantaneo nao muda depois do comando; a coerencia do servidor e das corridas e provada pelas suites de integracao da API, nao aqui.
- Sem Mapbox nem tiles (sem rede): Leaflet com tiles falhando. Sem GPU (`--disable-gpu`), CPU compartilhada de 4 vCPUs: medianas valem mais que maximos.
- `toque -> quadro pintado` e medido na pagina (ouvinte em captura + rAF + MessageChannel); nao e o INP de campo de um aparelho de loja.

Dados brutos: `/tmp/claude-0/-home-user-MaWall/11f326f0-c4d3-53ac-92eb-34a14ac27c4f/scratchpad/ab/antes/cenario-comandos.json`.
