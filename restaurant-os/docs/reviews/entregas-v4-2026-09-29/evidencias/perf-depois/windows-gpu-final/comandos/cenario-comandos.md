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
- **Build (dist/index.html)**: 2026-09-29T15:28:28.093Z
- **Execucao**: 2026-09-29T16:28:14.969Z -> 2026-09-29T16:31:19.966Z
- **Capturado em**: 2026-09-29T16:28:12.485Z

## Comandos com o mapa ocupado e rede lenta (P04, P36)

Perfil **pico** (250 entregas, 73 corridas), modo do mapa **auto**. Cada celula: 1 aquecimentos excluidos + 5 paginas medidas; em cada uma, um despacho (linha -> planejador -> confirmar) e um recolhimento (aba Recolher -> botao do cartao). "Em movimento" = arrasto rapido solto sobre o mapa (inercia do Leaflet) + um passo de zoom imediatamente antes de CADA toque. A latencia vale para TODA resposta de `/api/delivery/*` (leituras, opcoes de rota e comandos).

Mediana / maximo, em ms, contados do `pointerdown`:

| latencia | mapa | concluidos (desp. · rec.) | despachar: toque -> proxy de feedback (rAF + canal) | despachar: tela mostra 'Despachando' | despachar: planejador fecha (resposta aplicada) | recolher: toque -> proxy de feedback (rAF + canal) | recolher: botao em andamento | recolher: 'Recolhido' na tela | long tasks na janela (n) | maior long task |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 ms | parado | 0/5 · 5/5 | — | — | — | 32.00 / 42.00 | 15.50 / 18.80 | 49.10 / 60.30 | 0 / 0 | — |
| 0 ms | em movimento | 0/5 · 5/5 | — | — | — | 37.90 / 43.10 | 22.90 / 27.00 | 57.20 / 70.70 | 0 / 0 | — |
| 800 ms | parado | 0/5 · 5/5 | — | — | — | 32.30 / 35.30 | 15.30 / 16.40 | 846 / 848 | 0 / 0 | — |
| 800 ms | em movimento | 0/5 · 5/5 | — | — | — | 41.90 / 46.30 | 23.10 / 25.10 | 854 / 870 | 0 / 1 | 62.50 / 64.00 |
| 3000 ms | parado | 0/5 · 5/5 | — | — | — | 35.00 / 42.00 | 14.90 / 23.70 | 3048 / 3057 | 0 / 0 | — |
| 3000 ms | em movimento | 0/5 · 5/5 | — | — | — | 36.40 / 43.10 | 18.80 / 27.00 | 3045 / 3053 | 0 / 1 | 54.00 / 54.00 |

Abertura do planejador (do toque em Despachar na linha):

| latencia | mapa | toque -> proxy de feedback (rAF + canal) | painel visivel | rota pronta para confirmar |
| --- | --- | --- | --- | --- |
| 0 ms | parado | — | — | — |
| 0 ms | em movimento | — | — | — |
| 800 ms | parado | — | — | — |
| 800 ms | em movimento | — | — | — |
| 3000 ms | parado | — | — | — |
| 3000 ms | em movimento | — | — | — |

### Percentis por celula (sem substituir p95 por media)

| latencia | mapa | acao | amostras do proxy | proxy p95 (ms) | proxy max (ms) | amostras Event Timing | Event Timing p95 (ms) | Event Timing max (ms) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 ms | parado | planner | 0/5 | — | — | 0/5 | — | — |
| 0 ms | parado | dispatch | 0/5 | — | — | 0/5 | — | — |
| 0 ms | parado | collect | 5/5 | 41.58 | 42.00 | 5/5 | 40.00 | 40.00 |
| 0 ms | em movimento | planner | 0/5 | — | — | 0/5 | — | — |
| 0 ms | em movimento | dispatch | 0/5 | — | — | 0/5 | — | — |
| 0 ms | em movimento | collect | 5/5 | 43.08 | 43.10 | 5/5 | 38.40 | 40.00 |
| 800 ms | parado | planner | 0/5 | — | — | 0/5 | — | — |
| 800 ms | parado | dispatch | 0/5 | — | — | 0/5 | — | — |
| 800 ms | parado | collect | 5/5 | 34.70 | 35.30 | 5/5 | 38.40 | 40.00 |
| 800 ms | em movimento | planner | 0/5 | — | — | 0/5 | — | — |
| 800 ms | em movimento | dispatch | 0/5 | — | — | 0/5 | — | — |
| 800 ms | em movimento | collect | 5/5 | 45.60 | 46.30 | 5/5 | 46.40 | 48.00 |
| 3000 ms | parado | planner | 0/5 | — | — | 0/5 | — | — |
| 3000 ms | parado | dispatch | 0/5 | — | — | 0/5 | — | — |
| 3000 ms | parado | collect | 5/5 | 41.88 | 42.00 | 5/5 | 40.00 | 40.00 |
| 3000 ms | em movimento | planner | 0/5 | — | — | 0/5 | — | — |
| 3000 ms | em movimento | dispatch | 0/5 | — | — | 0/5 | — | — |
| 3000 ms | em movimento | collect | 5/5 | 42.18 | 43.10 | 5/5 | 38.40 | 40.00 |

Event Timing tem limiar de 16 ms. Entradas ausentes permanecem ausentes, nao viram zero; a tabela informa o denominador observado. Percentis com cinco interacoes sao estimativas de laboratorio, nao INP de campo.

Event Timing (entradas >= 16 ms, minimo da API): 30 de 60 toques de comando geraram entrada; duracao mediana 32.00 ms (max 48.00), atraso de entrada mediano 4.40 ms (max 11.50).

Falhas: 0 ms / parado: nenhuma linha com Despachar; 0 ms / parado: nenhuma linha com Despachar; 0 ms / parado: nenhuma linha com Despachar; 0 ms / parado: nenhuma linha com Despachar; 0 ms / parado: nenhuma linha com Despachar; 0 ms / movimento: nenhuma linha com Despachar; 0 ms / movimento: nenhuma linha com Despachar; 0 ms / movimento: nenhuma linha com Despachar; 0 ms / movimento: nenhuma linha com Despachar; 0 ms / movimento: nenhuma linha com Despachar; 800 ms / parado: nenhuma linha com Despachar; 800 ms / parado: nenhuma linha com Despachar; 800 ms / parado: nenhuma linha com Despachar; 800 ms / parado: nenhuma linha com Despachar; 800 ms / parado: nenhuma linha com Despachar; 800 ms / movimento: nenhuma linha com Despachar; 800 ms / movimento: nenhuma linha com Despachar; 800 ms / movimento: nenhuma linha com Despachar; 800 ms / movimento: nenhuma linha com Despachar; 800 ms / movimento: nenhuma linha com Despachar; 3000 ms / parado: nenhuma linha com Despachar; 3000 ms / parado: nenhuma linha com Despachar; 3000 ms / parado: nenhuma linha com Despachar; 3000 ms / parado: nenhuma linha com Despachar; 3000 ms / parado: nenhuma linha com Despachar; 3000 ms / movimento: nenhuma linha com Despachar; 3000 ms / movimento: nenhuma linha com Despachar; 3000 ms / movimento: nenhuma linha com Despachar; 3000 ms / movimento: nenhuma linha com Despachar; 3000 ms / movimento: nenhuma linha com Despachar. Erros de runtime: nenhum.

## Limitacoes

- Servidor SIMULADO: despachar e recolher respondem 200 na forma de `api.ts`, mas o instantaneo nao muda depois do comando; a coerencia do servidor e das corridas e provada pelas suites de integracao da API, nao aqui.
- Fixture sem token Mapbox; imagens/tiles nativos nao sao interceptados pelo mock HTTP. Informe se a rede externa foi bloqueada no ambiente. Software e o padrao; hardware e opt-in. GPU efetiva, CPU e RAM estao no JSON; a flag sozinha nao comprova aceleracao.
- `toque -> proxy de feedback (rAF + canal)` e medido na pagina (ouvinte em captura + rAF + MessageChannel). E um proxy, nao uma prova de rasterizacao/apresentacao, nem INP de campo. Aceite visual exige Event Timing valido junto do estado ocupado observado e/ou trace de DrawFrame/apresentacao em ensaio separado. Campos raw afterPaintMs permanecem por compatibilidade.

Dados brutos: `C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os\docs\reviews\entregas-v4-2026-09-29\evidencias\perf-depois\windows-gpu-final\comandos\cenario-comandos.json`.
