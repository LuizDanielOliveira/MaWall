# Cenario `paineis` da Central de Entregas (Chromium headless real)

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
- **Execucao**: 2026-09-29T15:52:41.748Z -> 2026-09-29T15:53:06.104Z
- **Capturado em**: 2026-09-29T15:52:39.036Z

# Paineis frios: prova funcional compilada

Functional only: native CDP clicks; requested dynamic assets paused before first download. Separate pages/locales. No latency acceptance inferred.

[{"locale":"pt-BR","surface":"inspector","held":["/assets/RunInspector-C-KmC3j6.js"],"placeholder":{"lang":"pt-BR","status":"Carregando…","focusInside":true,"busyStatus":false,"id":"rd-inspector"},"loaded":{"lang":"pt-BR","rawKeys":false},"cancelledWhileAssetPending":true,"noResurrection":true,"errors":[],"mutations":[],"ok":true},{"locale":"pt-BR","surface":"simulation","held":["/assets/RouteSimulationPanel-BQ9RLpg5.js"],"placeholder":{"lang":"pt-BR","status":"Carregando…","focusInside":true,"busyStatus":false,"id":"rd-sim-panel"},"loaded":{"lang":"pt-BR","rawKeys":false},"cancelledWhileAssetPending":true,"noResurrection":true,"errors":[],"mutations":[],"ok":true},{"locale":"pt-BR","surface":"courier","held":["/assets/CourierOperationsModal-DTagCMR6.js","/assets/pt-BR.deliveryOnDemand-Djn5PO1A.js"],"placeholder":{"lang":"pt-BR","status":"Carregando…","focusInside":true,"busyStatus":false,"id":""},"loaded":{"lang":"pt-BR","rawKeys":false},"cancelledWhileAssetPending":true,"noResurrection":true,"errors":[],"mutations":[],"ok":true},{"locale":"en-US","surface":"inspector","held":["/assets/RunInspector-C-KmC3j6.js"],"placeholder":{"lang":"en-US","status":"Loading…","focusInside":true,"busyStatus":false,"id":"rd-inspector"},"loaded":{"lang":"en-US","rawKeys":false},"cancelledWhileAssetPending":true,"noResurrection":true,"errors":[],"mutations":[],"ok":true},{"locale":"en-US","surface":"simulation","held":["/assets/RouteSimulationPanel-BQ9RLpg5.js"],"placeholder":{"lang":"en-US","status":"Loading…","focusInside":true,"busyStatus":false,"id":"rd-sim-panel"},"loaded":{"lang":"en-US","rawKeys":false},"cancelledWhileAssetPending":true,"noResurrection":true,"errors":[],"mutations":[],"ok":true},{"locale":"en-US","surface":"courier","held":["/assets/CourierOperationsModal-DTagCMR6.js","/assets/en-US.deliveryOnDemand-DgenxDKb.js"],"placeholder":{"lang":"en-US","status":"Loading…","focusInside":true,"busyStatus":false,"id":""},"loaded":{"lang":"en-US","rawKeys":false},"cancelledWhileAssetPending":true,"noResurrection":true,"errors":[],"mutations":[],"ok":true}]


## Limitacoes

- Servidor SIMULADO: despachar e recolher respondem 200 na forma de `api.ts`, mas o instantaneo nao muda depois do comando; a coerencia do servidor e das corridas e provada pelas suites de integracao da API, nao aqui.
- Fixture sem token Mapbox; imagens/tiles nativos nao sao interceptados pelo mock HTTP. Informe se a rede externa foi bloqueada no ambiente. Software e o padrao; hardware e opt-in. GPU efetiva, CPU e RAM estao no JSON; a flag sozinha nao comprova aceleracao.
- `toque -> proxy de feedback (rAF + canal)` e medido na pagina (ouvinte em captura + rAF + MessageChannel). E um proxy, nao uma prova de rasterizacao/apresentacao, nem INP de campo. Aceite visual exige Event Timing valido junto do estado ocupado observado e/ou trace de DrawFrame/apresentacao em ensaio separado. Campos raw afterPaintMs permanecem por compatibilidade.

Dados brutos: `C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os\docs\reviews\entregas-v4-2026-09-29\evidencias\perf-depois\cold-panels-3d8-isolated\cenario-paineis.json`.
