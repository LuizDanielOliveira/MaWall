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
- **Execucao**: 2026-09-29T16:41:50.346Z -> 2026-09-29T16:42:06.964Z
- **Capturado em**: 2026-09-29T16:41:47.774Z

## Comandos com o mapa ocupado e rede lenta (P04, P36)

Perfil **pico** (250 entregas, 73 corridas), modo do mapa **auto**. Cada celula: 0 aquecimentos excluidos + 1 paginas medidas; em cada uma, um despacho (linha -> planejador -> confirmar) e um recolhimento (aba Recolher -> botao do cartao). "Em movimento" = arrasto rapido solto sobre o mapa (inercia do Leaflet) + um passo de zoom imediatamente antes de CADA toque. A latencia vale para TODA resposta de `/api/delivery/*` (leituras, opcoes de rota e comandos).

Mediana / maximo, em ms, contados do `pointerdown`:

| latencia | mapa | concluidos (desp. · rec.) | despachar: toque -> proxy de feedback (rAF + canal) | despachar: tela mostra 'Despachando' | despachar: planejador fecha (resposta aplicada) | recolher: toque -> proxy de feedback (rAF + canal) | recolher: botao em andamento | recolher: 'Recolhido' na tela | long tasks na janela (n) | maior long task |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 ms | parado | 1/1 · 1/1 | 13.60 / 13.60 | 7.70 / 7.70 | 31.10 / 31.10 | 18.30 / 18.30 | 12.10 / 12.10 | 28.60 / 28.60 | 0 / 0 | — |
| 0 ms | em movimento | 1/1 · 1/1 | 20.70 / 20.70 | 10.90 / 10.90 | 45.90 / 45.90 | 31.20 / 31.20 | 22.00 / 22.00 | 45.80 / 45.80 | 0 / 0 | — |

Abertura do planejador (do toque em Despachar na linha):

| latencia | mapa | toque -> proxy de feedback (rAF + canal) | painel visivel | rota pronta para confirmar |
| --- | --- | --- | --- | --- |
| 0 ms | parado | 18.70 / 18.70 | 32.90 / 32.90 | 49.30 / 49.30 |
| 0 ms | em movimento | 101 / 101 | 79.90 / 79.90 | 105 / 105 |

### Percentis por celula (sem substituir p95 por media)

| latencia | mapa | acao | amostras do proxy | proxy p95 (ms) | proxy max (ms) | amostras Event Timing | Event Timing p95 (ms) | Event Timing max (ms) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 ms | parado | planner | 1/1 | 18.70 | 18.70 | 1/1 | 24.00 | 24.00 |
| 0 ms | parado | dispatch | 1/1 | 13.60 | 13.60 | 1/1 | 16.00 | 16.00 |
| 0 ms | parado | collect | 1/1 | 18.30 | 18.30 | 1/1 | 24.00 | 24.00 |
| 0 ms | em movimento | planner | 1/1 | 101 | 101 | 0/1 | — | — |
| 0 ms | em movimento | dispatch | 1/1 | 20.70 | 20.70 | 1/1 | 24.00 | 24.00 |
| 0 ms | em movimento | collect | 1/1 | 31.20 | 31.20 | 1/1 | 32.00 | 32.00 |

Event Timing tem limiar de 16 ms. Entradas ausentes permanecem ausentes, nao viram zero; a tabela informa o denominador observado. Percentis com cinco interacoes sao estimativas de laboratorio, nao INP de campo.

Event Timing (entradas >= 16 ms, minimo da API): 4 de 4 toques de comando geraram entrada; duracao mediana 24.00 ms (max 32.00), atraso de entrada mediano 2.65 ms (max 11.00).

Falhas: nenhuma. Erros de runtime: nenhum.

## Limitacoes

- Servidor SIMULADO: despachar e recolher respondem 200 na forma de `api.ts`, mas o instantaneo nao muda depois do comando; a coerencia do servidor e das corridas e provada pelas suites de integracao da API, nao aqui.
- Fixture sem token Mapbox; imagens/tiles nativos nao sao interceptados pelo mock HTTP. Informe se a rede externa foi bloqueada no ambiente. Software e o padrao; hardware e opt-in. GPU efetiva, CPU e RAM estao no JSON; a flag sozinha nao comprova aceleracao.
- `toque -> proxy de feedback (rAF + canal)` e medido na pagina (ouvinte em captura + rAF + MessageChannel). E um proxy, nao uma prova de rasterizacao/apresentacao, nem INP de campo. Aceite visual exige Event Timing valido junto do estado ocupado observado e/ou trace de DrawFrame/apresentacao em ensaio separado. Campos raw afterPaintMs permanecem por compatibilidade.

Dados brutos: `C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os\docs\reviews\entregas-v4-2026-09-29\evidencias\perf-antes\windows-gpu-final\comandos-canonicos-smoke\cenario-comandos.json`.
