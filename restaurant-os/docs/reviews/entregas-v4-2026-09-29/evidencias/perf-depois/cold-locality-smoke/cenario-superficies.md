# Cenario `superficies` da Central de Entregas (Chromium headless real)

Gerado por `scripts/bench-delivery-scenarios.mjs` (ver o cabecalho do script: o que mede e o que nao mede).

## Ambiente

- **Commit**: 73bcc5fbc5c4bf17813f5e6aa5969366b7aab8ce (arvore com mudancas nao commitadas)
- **Node**: v22.23.2
- **Sistema**: win32 10.0.26200 x64
- **CPU**: AMD Ryzen 7 5700G with Radeon Graphics × 16
- **Memoria**: 15760.3 MiB
- **Chromium**: Chrome/154.0.8037.58 (C:\Program Files\Google\Chrome\Application\chrome.exe)
- **Viewport**: 1440×900, headless, GPU solicitada: hardware (CDP no JSON)
- **Modo do mapa**: leaflet (fixture sem token Mapbox; acesso a tiles depende da rede do ambiente)
- **Build (dist/index.html)**: 2026-09-29T14:32:49.684Z
- **Execucao**: 2026-09-29T14:39:46.628Z -> 2026-09-29T14:39:50.166Z
- **Capturado em**: 2026-09-29T14:39:43.901Z

# Primeira abertura de Historico e Recibo

Pico; nova aba/cache HTTP desativado por rodada; um aquecimento por latencia excluido. API sintetica de schema 2, 30 linhas no historico. Recibo aberto pela linha do historico, primeiro carregamento dos dois chunks. Dados completos no JSON; rAF+canal e apenas proxy. Nenhuma mutacao financeira.

[{"latencyMs":0,"warmups":0,"runs":1,"ok":true}]


## Limitacoes

- Servidor SIMULADO: despachar e recolher respondem 200 na forma de `api.ts`, mas o instantaneo nao muda depois do comando; a coerencia do servidor e das corridas e provada pelas suites de integracao da API, nao aqui.
- Fixture sem token Mapbox; imagens/tiles nativos nao sao interceptados pelo mock HTTP. Informe se a rede externa foi bloqueada no ambiente. Software e o padrao; hardware e opt-in. GPU efetiva, CPU e RAM estao no JSON; a flag sozinha nao comprova aceleracao.
- `toque -> proxy de feedback (rAF + canal)` e medido na pagina (ouvinte em captura + rAF + MessageChannel). E um proxy, nao uma prova de rasterizacao/apresentacao, nem INP de campo. Aceite visual exige Event Timing valido junto do estado ocupado observado e/ou trace de DrawFrame/apresentacao em ensaio separado. Campos raw afterPaintMs permanecem por compatibilidade.

Dados brutos: `C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os\docs\reviews\entregas-v4-2026-09-29\evidencias\perf-depois\cold-locality-smoke\cenario-superficies.json`.
