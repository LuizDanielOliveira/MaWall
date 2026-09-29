# Cenario `comandos` da Central de Entregas (Chromium headless real)

Gerado por `scripts/bench-delivery-scenarios.mjs` (ver o cabecalho do script: o que mede e o que nao mede).

## Ambiente

- **Commit**: 3d8f30f6dbf6788fe1e0ac3aa01471fc6e207453 (arvore com mudancas nao commitadas)
- **Node**: v22.23.2
- **Sistema**: win32 10.0.26200 x64
- **CPU**: AMD Ryzen 7 5700G with Radeon Graphics × 16
- **Memoria**: 15760.3 MiB
- **Chromium**: Chrome/154.0.8037.58 (C:\Program Files\Google\Chrome\Application\chrome.exe)
- **Viewport**: 1440×900, headless, GPU solicitada: hardware (CDP no JSON)
- **Modo do mapa**: leaflet (fixture sem token Mapbox; acesso a tiles depende da rede do ambiente)
- **Build (dist/index.html)**: 2026-09-29T09:51:42.030Z
- **Execucao**: 2026-09-29T16:22:51.579Z -> 2026-09-29T16:28:08.621Z
- **Capturado em**: 2026-09-29T16:22:48.687Z

## Comandos com o mapa ocupado e rede lenta (P04, P36)

Perfil **pico** (250 entregas, 73 corridas), modo do mapa **auto**. Cada celula: 1 aquecimentos excluidos + 5 paginas medidas; em cada uma, um despacho (linha -> planejador -> confirmar) e um recolhimento (aba Recolher -> botao do cartao). "Em movimento" = arrasto rapido solto sobre o mapa (inercia do Leaflet) + um passo de zoom imediatamente antes de CADA toque. A latencia vale para TODA resposta de `/api/delivery/*` (leituras, opcoes de rota e comandos).

Mediana / maximo, em ms, contados do `pointerdown`:

| latencia | mapa | concluidos (desp. · rec.) | despachar: toque -> proxy de feedback (rAF + canal) | despachar: tela mostra 'Despachando' | despachar: planejador fecha (resposta aplicada) | recolher: toque -> proxy de feedback (rAF + canal) | recolher: botao em andamento | recolher: 'Recolhido' na tela | long tasks na janela (n) | maior long task |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 ms | parado | 5/5 · 5/5 | 16.10 / 23.30 | 3.70 / 9.70 | 64.10 / 66.70 | 36.40 / 40.70 | 23.40 / 26.60 | 67.70 / 71.50 | 0 / 0 | — |
| 0 ms | em movimento | 5/5 · 5/5 | 16.10 / 29.90 | 9.20 / 11.20 | 61.60 / 76.10 | 36.20 / 37.30 | 22.80 / 24.10 | 60.00 / 62.20 | 0 / 1 | 57.00 / 57.00 |
| 800 ms | parado | 5/5 · 5/5 | 12.80 / 24.80 | 3.70 / 4.30 | 839 / 856 | 34.00 / 38.10 | 20.90 / 22.10 | 841 / 844 | 0 / 0 | — |
| 800 ms | em movimento | 5/5 · 5/5 | 19.80 / 31.20 | 4.80 / 10.50 | 850 / 868 | 30.70 / 47.40 | 20.10 / 32.00 | 836 / 866 | 0 / 0 | — |
| 3000 ms | parado | 5/5 · 5/5 | 10.00 / 21.50 | 3.40 / 11.40 | 3040 / 3050 | 35.30 / 39.00 | 22.20 / 25.40 | 3042 / 3045 | 0 / 0 | — |
| 3000 ms | em movimento | 5/5 · 5/5 | 19.70 / 26.90 | 5.20 / 12.40 | 3041 / 3059 | 30.60 / 39.30 | 20.90 / 25.50 | 3035 / 3046 | 0 / 0 | — |

Abertura do planejador (do toque em Despachar na linha):

| latencia | mapa | toque -> proxy de feedback (rAF + canal) | painel visivel | rota pronta para confirmar |
| --- | --- | --- | --- | --- |
| 0 ms | parado | 25.90 / 37.20 | 48.40 / 64.50 | 61.50 / 78.90 |
| 0 ms | em movimento | 24.40 / 42.30 | 44.80 / 69.00 | 62.60 / 87.20 |
| 800 ms | parado | 23.30 / 26.00 | 44.30 / 46.00 | 848 / 848 |
| 800 ms | em movimento | 24.30 / 27.20 | 43.70 / 50.00 | 855 / 861 |
| 3000 ms | parado | 25.70 / 30.80 | 46.40 / 52.80 | 3049 / 3059 |
| 3000 ms | em movimento | 25.90 / 31.00 | 45.90 / 54.40 | 3059 / 3071 |

### Percentis por celula (sem substituir p95 por media)

| latencia | mapa | acao | amostras do proxy | proxy p95 (ms) | proxy max (ms) | amostras Event Timing | Event Timing p95 (ms) | Event Timing max (ms) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 ms | parado | planner | 5/5 | 35.00 | 37.20 | 5/5 | 38.40 | 40.00 |
| 0 ms | parado | dispatch | 5/5 | 21.86 | 23.30 | 5/5 | 32.00 | 32.00 |
| 0 ms | parado | collect | 5/5 | 40.40 | 40.70 | 5/5 | 38.40 | 40.00 |
| 0 ms | em movimento | planner | 5/5 | 39.64 | 42.30 | 5/5 | 32.00 | 32.00 |
| 0 ms | em movimento | dispatch | 5/5 | 27.26 | 29.90 | 5/5 | 24.00 | 24.00 |
| 0 ms | em movimento | collect | 5/5 | 37.16 | 37.30 | 5/5 | 38.40 | 40.00 |
| 800 ms | parado | planner | 5/5 | 25.88 | 26.00 | 5/5 | 24.00 | 24.00 |
| 800 ms | parado | dispatch | 5/5 | 24.02 | 24.80 | 5/5 | 30.40 | 32.00 |
| 800 ms | parado | collect | 5/5 | 37.34 | 38.10 | 5/5 | 48.00 | 48.00 |
| 800 ms | em movimento | planner | 5/5 | 26.70 | 27.20 | 5/5 | 32.00 | 32.00 |
| 800 ms | em movimento | dispatch | 5/5 | 28.98 | 31.20 | 5/5 | 24.00 | 24.00 |
| 800 ms | em movimento | collect | 5/5 | 44.78 | 47.40 | 5/5 | 38.40 | 40.00 |
| 3000 ms | parado | planner | 5/5 | 29.86 | 30.80 | 5/5 | 32.00 | 32.00 |
| 3000 ms | parado | dispatch | 5/5 | 19.72 | 21.50 | 4/5 | 24.00 | 24.00 |
| 3000 ms | parado | collect | 5/5 | 38.40 | 39.00 | 5/5 | 48.00 | 48.00 |
| 3000 ms | em movimento | planner | 5/5 | 30.04 | 31.00 | 5/5 | 40.00 | 40.00 |
| 3000 ms | em movimento | dispatch | 5/5 | 26.60 | 26.90 | 4/5 | 24.00 | 24.00 |
| 3000 ms | em movimento | collect | 5/5 | 38.42 | 39.30 | 5/5 | 38.40 | 40.00 |

Event Timing tem limiar de 16 ms. Entradas ausentes permanecem ausentes, nao viram zero; a tabela informa o denominador observado. Percentis com cinco interacoes sao estimativas de laboratorio, nao INP de campo.

Event Timing (entradas >= 16 ms, minimo da API): 58 de 60 toques de comando geraram entrada; duracao mediana 28.00 ms (max 48.00), atraso de entrada mediano 4.70 ms (max 12.00).

Falhas: nenhuma. Erros de runtime: nenhum.

## Limitacoes

- Servidor SIMULADO: despachar e recolher respondem 200 na forma de `api.ts`, mas o instantaneo nao muda depois do comando; a coerencia do servidor e das corridas e provada pelas suites de integracao da API, nao aqui.
- Fixture sem token Mapbox; imagens/tiles nativos nao sao interceptados pelo mock HTTP. Informe se a rede externa foi bloqueada no ambiente. Software e o padrao; hardware e opt-in. GPU efetiva, CPU e RAM estao no JSON; a flag sozinha nao comprova aceleracao.
- `toque -> proxy de feedback (rAF + canal)` e medido na pagina (ouvinte em captura + rAF + MessageChannel). E um proxy, nao uma prova de rasterizacao/apresentacao, nem INP de campo. Aceite visual exige Event Timing valido junto do estado ocupado observado e/ou trace de DrawFrame/apresentacao em ensaio separado. Campos raw afterPaintMs permanecem por compatibilidade.

Dados brutos: `C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os\docs\reviews\entregas-v4-2026-09-29\evidencias\perf-antes\windows-gpu-final\comandos\cenario-comandos.json`.
