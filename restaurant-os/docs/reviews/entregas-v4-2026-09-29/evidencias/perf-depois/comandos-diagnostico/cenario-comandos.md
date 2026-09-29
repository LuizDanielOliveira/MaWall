# Cenario `comandos` da Central de Entregas (Chromium headless real)

Gerado por `scripts/bench-delivery-scenarios.mjs` (ver o cabecalho do script: o que mede e o que nao mede).

## Ambiente

- **Commit**: 2c9a4c83a6d1d3b93c340a299f49f7e94af12038 (arvore com mudancas nao commitadas)
- **Node**: v22.23.2
- **Sistema**: win32 10.0.26200 x64
- **CPU**: AMD Ryzen 7 5700G with Radeon Graphics × 16
- **Memoria**: 15760.3 MiB
- **Chromium**: Chrome/154.0.8037.58 (C:\Program Files\Google\Chrome\Application\chrome.exe)
- **Viewport**: 1440×900, headless, GPU solicitada: software (CDP no JSON)
- **Modo do mapa**: leaflet (sem token Mapbox; tiles indisponiveis sem rede)
- **Build (dist/index.html)**: 2026-09-29T09:40:14.243Z
- **Execucao**: 2026-09-29T09:45:40.370Z -> 2026-09-29T09:46:49.688Z
- **Capturado em**: 2026-09-29T09:45:36.789Z

## Comandos com o mapa ocupado e rede lenta (P04, P36)

Perfil **pico** (250 entregas, 73 corridas), modo do mapa **auto**. Cada celula: 2 paginas novas; em cada uma, um despacho (linha -> planejador -> confirmar) e um recolhimento (aba Recolher -> botao do cartao). "Em movimento" = arrasto rapido solto sobre o mapa (inercia do Leaflet) + um passo de zoom imediatamente antes de CADA toque. A latencia vale para TODA resposta de `/api/delivery/*` (leituras, opcoes de rota e comandos).

Mediana / maximo, em ms, contados do `pointerdown`:

| latencia | mapa | concluidos (desp. · rec.) | despachar: toque -> quadro pintado | despachar: tela mostra 'Despachando' | despachar: planejador fecha (resposta aplicada) | recolher: toque -> quadro pintado | recolher: botao em andamento | recolher: 'Recolhido' na tela | long tasks na janela (n) | maior long task |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 ms | parado | 0/2 · 2/2 | — | — | — | 88.40 / 91.40 | 58.40 / 58.50 | 130 / 132 | 0 / 0 | — |
| 0 ms | em movimento | 1/2 · 2/2 | 41.50 / 41.50 | 6.10 / 6.10 | 112 / 112 | 72.05 / 72.90 | 50.15 / 51.60 | 92.40 / 95.10 | 0 / 1 | 66.00 / 66.00 |

Abertura do planejador (do toque em Despachar na linha):

| latencia | mapa | toque -> quadro pintado | painel visivel | rota pronta para confirmar |
| --- | --- | --- | --- | --- |
| 0 ms | parado | — | — | — |
| 0 ms | em movimento | 130 / 130 | 104 / 104 | 168 / 168 |

Event Timing (entradas >= 16 ms, minimo da API): 4 de 8 toques de comando geraram entrada; duracao mediana 112 ms (max 152), atraso de entrada mediano 21.40 ms (max 26.30).

Falhas: 0 ms / parado: planejador sem rota para confirmar; 0 ms / parado: planejador sem rota para confirmar; 0 ms / movimento: planejador sem rota para confirmar. Erros de runtime: nenhum.

## Limitacoes

- Servidor SIMULADO: despachar e recolher respondem 200 na forma de `api.ts`, mas o instantaneo nao muda depois do comando; a coerencia do servidor e das corridas e provada pelas suites de integracao da API, nao aqui.
- Sem Mapbox nem tiles (sem rede): Leaflet com tiles falhando. Software e o padrao; hardware e opt-in. GPU efetiva, CPU e RAM estao no JSON; a flag sozinha nao comprova aceleracao.
- `toque -> quadro pintado` e medido na pagina (ouvinte em captura + rAF + MessageChannel); nao e o INP de campo de um aparelho de loja.

Dados brutos: `C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os\docs\reviews\entregas-v4-2026-09-29\evidencias\perf-depois\comandos-diagnostico\cenario-comandos.json`.
