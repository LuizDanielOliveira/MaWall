# Cenario `permanencia` da Central de Entregas (Chromium headless real)

Gerado por `scripts/bench-delivery-scenarios.mjs` (ver o cabecalho do script: o que mede e o que nao mede).

## Ambiente

- **Commit**: 80a1660b717f7d611231b312ea6d11943582553b (arvore com mudancas nao commitadas)
- **Node**: v22.23.2
- **Sistema**: win32 10.0.26200 x64
- **CPU**: AMD Ryzen 7 5700G with Radeon Graphics × 16
- **Memoria**: 15760.3 MiB
- **Chromium**: Chrome/154.0.8037.58 (C:\Program Files\Google\Chrome\Application\chrome.exe)
- **Viewport**: 1440×900, headless, GPU solicitada: software (CDP no JSON)
- **Modo do mapa**: leaflet (sem token Mapbox; tiles indisponiveis sem rede)
- **Build (dist/index.html)**: 2026-09-29T09:40:14.243Z
- **Execucao**: 2026-09-29T09:41:48.809Z -> 2026-09-29T10:41:58.932Z
- **Capturado em**: 2026-09-29T09:41:41.123Z

## 60 minutos de operacao (P05)

Perfil **operacao**. A cada minuto: rolar a doca, 2 selecoes, alternar Na rua/Recolher (abrindo e fechando o inspetor na vista Na rua), voltar a Saidas, pan + zoom; o resto do minuto parado (a tela continua lendo o instantaneo no intervalo dela). Instantaneo renovado nos minutos 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60 (mesma semente, `now` novo). Contadores apos `collectGarbage`.

| minuto | heap JS | heap JS apos o censo | nos DOM | ouvintes JS | ouvintes JS apos o censo | long tasks no minuto | long tasks total (ms) | rAF p95 (ms) | loops do mapa | mapas criados | leituras acumuladas |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | 13.2 MiB | — | 2110 | 738 | — | — | — | — | 1 | 1 | 2 |
| 1 | 14.2 MiB | 14.7 MiB | 2129 | 749 | 792 | 5 | 375 | 66.60 | 1 | 1 | 8 |
| 5 | 14.4 MiB | 14.8 MiB | 2407 | 763 | 811 | 5 | 367 | 66.60 | 1 | 1 | 32 |
| 10 | 14.9 MiB | 15.1 MiB | 2414 | 769 | 812 | 0 | 0.00 | 50.10 | 1 | 1 | 62 |
| 15 | 15.0 MiB | 15.3 MiB | 2434 | 764 | 812 | 1 | 64.00 | 50.00 | 1 | 1 | 92 |
| 20 | 14.9 MiB | 15.5 MiB | 2405 | 764 | 812 | 0 | 0.00 | 33.40 | 1 | 1 | 122 |
| 25 | 16.5 MiB | 15.6 MiB | 2409 | 804 | 812 | 3 | 169 | 50.00 | 1 | 1 | 152 |
| 30 | 14.8 MiB | 15.1 MiB | 2422 | 769 | 812 | 1 | 66.00 | 33.40 | 1 | 1 | 181 |
| 35 | 14.9 MiB | 15.2 MiB | 2406 | 764 | 812 | 2 | 132 | 50.10 | 1 | 1 | 211 |
| 40 | 15.8 MiB | 15.3 MiB | 2406 | 809 | 812 | 1 | 82.00 | 50.00 | 1 | 1 | 241 |
| 45 | 14.8 MiB | 15.1 MiB | 2396 | 764 | 842 | 1 | 54.00 | 33.40 | 1 | 1 | 271 |
| 50 | 14.8 MiB | 15.2 MiB | 2398 | 764 | 812 | 1 | 63.00 | 33.40 | 1 | 1 | 301 |
| 55 | 14.9 MiB | 15.2 MiB | 2433 | 764 | 817 | 3 | 316 | 50.00 | 1 | 1 | 331 |
| 60 | 14.9 MiB | 15.3 MiB | 2409 | 764 | 812 | 1 | 73.00 | 50.00 | 1 | 1 | 361 |

"Apos o censo": o mesmo contador lido de novo segundos depois, logo apos o censo de ouvintes. `jsEventListeners` conta tambem ouvinte que nenhum objeto vivo segura e que o Blink ainda nao finalizou, e por isso oscila de uma leitura para a outra; a retencao e o censo (secao "Onde os ouvintes entram e saem").

Heap: inicio 13.2 MiB, fim 14.9 MiB, minimo 14.0 MiB, maximo 16.5 MiB. Nos DOM 2110 -> 2409; ouvintes 738 -> 764. Erros de runtime: 0.

Leituras por endpoint nos 60 min (duble da central + duble do gate; 60 entregas, 20 corridas na tela):

| endpoint | leituras | por minuto |
| --- | --- | --- |
| GET /api/tables | 241 | 4.02 |
| GET /api/kitchen/tickets | 241 | 4.02 |
| GET /api/bar/tickets | 241 | 4.02 |
| GET /api/delivery/summary | 181 | 3.02 |
| GET /api/delivery/map-snapshot | 181 | 3.02 |
| GET /api/auth/me | 121 | 2.02 |
| GET /api/feature-flags/effective | 121 | 2.02 |
| GET /api/v1/storefront/orders | 121 | 2.02 |
| GET /api/channel-orders/awaiting | 121 | 2.02 |
| GET /api/operational-alerts/summary | 121 | 2.02 |
| GET /api/brain/initiative | 61 | 1.02 |
| GET /api/settings/regionalization | 1 | 0.02 |
| GET /api/settings/branch | 1 | 0.02 |
| GET /api/shifts/current | 1 | 0.02 |
| GET /api/cash-registers/current | 1 | 0.02 |

### Onde os ouvintes entram e saem

Censo de todo `EventTarget` vivo (`Runtime.queryObjects` + `getEventListeners`), depois do `collectGarbage` de cada minuto; alvo descrito por tag e classes. So os minutos em que algo mudou:

| minuto | ouvintes JS (contador) | censo | maiores mudancas (alvo :: evento) |
| --- | --- | --- | --- |
| 1 | +11 | +6 | `link :: error` +2; `link :: load` +2; `article.rd-row :: click` −1; `article.rd-row.is-sel :: click` +1; `document :: keydown` +1 |
| 2 | +3 | +3 | `button.rd-runline-node (fora do documento) :: click` +13; `button.rd-btn.rd-run-more (fora do documento) :: click` +6; `img.leaflet-tile.leaflet-tile-loaded :: error` −4; `img.leaflet-tile.leaflet-tile-loaded :: load` −4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −4 |
| 3 | +11 | +16 | `img.leaflet-tile.leaflet-tile-loaded :: error` +4; `img.leaflet-tile.leaflet-tile-loaded :: load` +4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +4 |
| 4 | −14 | −16 | `img.leaflet-tile.leaflet-tile-loaded :: error` −4; `img.leaflet-tile.leaflet-tile-loaded :: load` −4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −4 |
| 5 | +14 | +16 | `img.leaflet-tile.leaflet-tile-loaded :: error` +4; `img.leaflet-tile.leaflet-tile-loaded :: load` +4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +4 |
| 6 | +3 | +3 | `button.rd-btn.rd-band-new (fora do documento) :: click` +1; `div.leaflet-marker-icon.rd-vehicle-marker :: animationcancel` +1; `div.leaflet-marker-icon.rd-vehicle-marker :: animationend` +1 |
| 7 | −18 | −18 | `img.leaflet-tile.leaflet-tile-loaded :: error` −4; `img.leaflet-tile.leaflet-tile-loaded :: load` −4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −4; `div.leaflet-marker-icon.rd-vehicle-marker :: animationcancel` −1 |
| 8 | +16 | +16 | `img.leaflet-tile.leaflet-tile-loaded :: error` +4; `img.leaflet-tile.leaflet-tile-loaded :: load` +4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +4 |
| 9 | −16 | −16 | `img.leaflet-tile.leaflet-tile-loaded :: error` −4; `img.leaflet-tile.leaflet-tile-loaded :: load` −4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −4 |
| 10 | +21 | +16 | `img.leaflet-tile.leaflet-tile-loaded :: error` +4; `img.leaflet-tile.leaflet-tile-loaded :: load` +4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +4 |
| 11 | +2 | +2 | `div.leaflet-marker-icon.rd-vehicle-marker :: animationcancel` +1; `div.leaflet-marker-icon.rd-vehicle-marker :: animationend` +1 |
| 12 | −23 | −18 | `img.leaflet-tile.leaflet-tile-loaded :: error` −4; `img.leaflet-tile.leaflet-tile-loaded :: load` −4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −4; `div.leaflet-marker-icon.rd-vehicle-marker :: animationcancel` −1 |
| 13 | +16 | +16 | `img.leaflet-tile.leaflet-tile-loaded :: error` +4; `img.leaflet-tile.leaflet-tile-loaded :: load` +4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +4 |
| 14 | −16 | −16 | `img.leaflet-tile.leaflet-tile-loaded :: error` −4; `img.leaflet-tile.leaflet-tile-loaded :: load` −4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −4 |
| 15 | +16 | +16 | `img.leaflet-tile.leaflet-tile-loaded :: error` +4; `img.leaflet-tile.leaflet-tile-loaded :: load` +4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +4 |
| 17 | −16 | −16 | `img.leaflet-tile.leaflet-tile-loaded :: error` −4; `img.leaflet-tile.leaflet-tile-loaded :: load` −4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −4 |
| 18 | +16 | +16 | `img.leaflet-tile.leaflet-tile-loaded :: error` +4; `img.leaflet-tile.leaflet-tile-loaded :: load` +4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +4 |
| 19 | −16 | −16 | `img.leaflet-tile.leaflet-tile-loaded :: error` −4; `img.leaflet-tile.leaflet-tile-loaded :: load` −4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −4 |
| 20 | +16 | +16 | `img.leaflet-tile.leaflet-tile-loaded :: error` +4; `img.leaflet-tile.leaflet-tile-loaded :: load` +4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +4 |
| 22 | −16 | −16 | `img.leaflet-tile.leaflet-tile-loaded :: error` −4; `img.leaflet-tile.leaflet-tile-loaded :: load` −4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −4 |
| 23 | +56 | +16 | `img.leaflet-tile.leaflet-tile-loaded :: error` +4; `img.leaflet-tile.leaflet-tile-loaded :: load` +4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +4 |
| 24 | −16 | −16 | `img.leaflet-tile.leaflet-tile-loaded :: error` −4; `img.leaflet-tile.leaflet-tile-loaded :: load` −4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −4 |
| 25 | +16 | +16 | `img.leaflet-tile.leaflet-tile-loaded :: error` +4; `img.leaflet-tile.leaflet-tile-loaded :: load` +4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +4 |
| 27 | −56 | −16 | `img.leaflet-tile.leaflet-tile-loaded :: error` −4; `img.leaflet-tile.leaflet-tile-loaded :: load` −4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −4 |
| 28 | +16 | +16 | `img.leaflet-tile.leaflet-tile-loaded :: error` +4; `img.leaflet-tile.leaflet-tile-loaded :: load` +4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +4 |
| 29 | −16 | −16 | `img.leaflet-tile.leaflet-tile-loaded :: error` −4; `img.leaflet-tile.leaflet-tile-loaded :: load` −4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −4 |
| 30 | +21 | +16 | `img.leaflet-tile.leaflet-tile-loaded :: error` +4; `img.leaflet-tile.leaflet-tile-loaded :: load` +4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +4 |
| 31 | −5 | 0 | — |
| 32 | −16 | −16 | `img.leaflet-tile.leaflet-tile-loaded :: error` −4; `img.leaflet-tile.leaflet-tile-loaded :: load` −4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −4 |
| 33 | +16 | +16 | `img.leaflet-tile.leaflet-tile-loaded :: error` +4; `img.leaflet-tile.leaflet-tile-loaded :: load` +4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +4 |
| 34 | −16 | −16 | `img.leaflet-tile.leaflet-tile-loaded :: error` −4; `img.leaflet-tile.leaflet-tile-loaded :: load` −4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −4 |
| 35 | +16 | +16 | `img.leaflet-tile.leaflet-tile-loaded :: error` +4; `img.leaflet-tile.leaflet-tile-loaded :: load` +4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +4 |
| 37 | +14 | −16 | `img.leaflet-tile.leaflet-tile-loaded :: error` −4; `img.leaflet-tile.leaflet-tile-loaded :: load` −4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −4 |
| 38 | +18 | +18 | `img.leaflet-tile.leaflet-tile-loaded :: error` +5; `img.leaflet-tile.leaflet-tile-loaded :: load` +5; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +4 |
| 39 | −18 | −18 | `img.leaflet-tile.leaflet-tile-loaded :: error` −5; `img.leaflet-tile.leaflet-tile-loaded :: load` −5; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −4 |
| 40 | +31 | +16 | `img.leaflet-tile.leaflet-tile-loaded :: error` +4; `img.leaflet-tile.leaflet-tile-loaded :: load` +4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +4 |
| 41 | +15 | 0 | — |
| 42 | −61 | −16 | `img.leaflet-tile.leaflet-tile-loaded :: error` −4; `img.leaflet-tile.leaflet-tile-loaded :: load` −4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −4 |
| 43 | +31 | +16 | `img.leaflet-tile.leaflet-tile-loaded :: error` +4; `img.leaflet-tile.leaflet-tile-loaded :: load` +4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +4 |
| 44 | −31 | −16 | `img.leaflet-tile.leaflet-tile-loaded :: error` −4; `img.leaflet-tile.leaflet-tile-loaded :: load` −4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −4 |
| 45 | +1 | +16 | `img.leaflet-tile.leaflet-tile-loaded :: error` +4; `img.leaflet-tile.leaflet-tile-loaded :: load` +4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +4 |
| 47 | −16 | −16 | `img.leaflet-tile.leaflet-tile-loaded :: error` −4; `img.leaflet-tile.leaflet-tile-loaded :: load` −4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −4 |
| 48 | +16 | +16 | `img.leaflet-tile.leaflet-tile-loaded :: error` +4; `img.leaflet-tile.leaflet-tile-loaded :: load` +4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +4 |
| 49 | −16 | −16 | `img.leaflet-tile.leaflet-tile-loaded :: error` −4; `img.leaflet-tile.leaflet-tile-loaded :: load` −4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −4 |
| 50 | +16 | +16 | `img.leaflet-tile.leaflet-tile-loaded :: error` +4; `img.leaflet-tile.leaflet-tile-loaded :: load` +4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +4 |
| 52 | −16 | −16 | `img.leaflet-tile.leaflet-tile-loaded :: error` −4; `img.leaflet-tile.leaflet-tile-loaded :: load` −4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −4 |
| 53 | +16 | +16 | `img.leaflet-tile.leaflet-tile-loaded :: error` +4; `img.leaflet-tile.leaflet-tile-loaded :: load` +4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +4 |
| 54 | −16 | −16 | `img.leaflet-tile.leaflet-tile-loaded :: error` −4; `img.leaflet-tile.leaflet-tile-loaded :: load` −4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −4 |
| 55 | +16 | +16 | `img.leaflet-tile.leaflet-tile-loaded :: error` +4; `img.leaflet-tile.leaflet-tile-loaded :: load` +4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +4 |
| 57 | −16 | −16 | `img.leaflet-tile.leaflet-tile-loaded :: error` −4; `img.leaflet-tile.leaflet-tile-loaded :: load` −4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −4 |
| 58 | +16 | +16 | `img.leaflet-tile.leaflet-tile-loaded :: error` +4; `img.leaflet-tile.leaflet-tile-loaded :: load` +4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +4 |
| 59 | −16 | −16 | `img.leaflet-tile.leaflet-tile-loaded :: error` −4; `img.leaflet-tile.leaflet-tile-loaded :: load` −4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −4 |
| 60 | +16 | +16 | `img.leaflet-tile.leaflet-tile-loaded :: error` +4; `img.leaflet-tile.leaflet-tile-loaded :: load` +4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +4 |

### Instantaneos do heap (resumo por construtor)

A cada 5 min, no fim do minuto de renovacao do instantaneo (vista Saidas, depois do roteiro e de "Centralizar" o mapa: mesmo enquadramento em todo ponto). "Ouvintes: contador / alcancaveis" e `jsEventListeners` depois do `collectGarbage` contra os `EventListener` que o instantaneo acha alcancaveis logo em seguida. "Instrumento" e o que o proprio benchmark guarda na pagina (`__mawallBench` + duble do gate); "diag do mapa" e o diagnostico que o benchmark liga (`mawall.mapDiag`).

| minuto | zoom do mapa | heap no instantaneo | sem o instrumento | ouvintes: contador / alcancaveis | objetos | DOM destacado | instrumento | diag do mapa | maiores variacoes desde o ponto anterior (retido) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | 12 (centralizado) | 23.6 MiB | 23.6 MiB | 789 / 748 | 409792 | 12 | 12.7 KiB | 1.3 KiB | — |
| 5 | 12 (centralizado) | 26.1 MiB | 26.0 MiB | 850 / 802 | 424044 | 218 | 56.8 KiB | 3.7 KiB | (GC roots) +2.5 MiB (0); (compiled code) +1.1 MiB (−3621); Object +460.0 KiB (+1409); blink::HeapHashTableBacking +345.5 KiB (+256) |
| 10 | 12 (centralizado) | 26.5 MiB | 26.4 MiB | 803 / 803 | 429054 | 222 | 73.8 KiB | 4.6 KiB | (GC roots) +437.3 KiB (0); blink::NetworkResourcesData::ResourceData +214.3 KiB (+671); blink::HeapHashTableBacking +191.6 KiB (−2); blink::InspectorNetworkAgent +182.3 KiB (0) |
| 15 | 12 (centralizado) | 26.7 MiB | 26.6 MiB | 851 / 803 | 431803 | 222 | 82.7 KiB | 4.6 KiB | blink::InspectorNetworkAgent +214.4 KiB (0); blink::NetworkResourcesData +214.4 KiB (0); blink::NetworkResourcesData::ResourceData +214.4 KiB (+672); (GC roots) +208.0 KiB (0) |
| 20 | 12 (centralizado) | 27.1 MiB | 27.0 MiB | 851 / 803 | 435957 | 222 | 93.2 KiB | 4.6 KiB | (GC roots) +425.0 KiB (0); blink::HeapHashTableBacking +229.7 KiB (+3); blink::InspectorNetworkAgent +223.6 KiB (0); blink::NetworkResourcesData +223.6 KiB (0) |
| 25 | 12 (centralizado) | 27.3 MiB | 27.2 MiB | 851 / 803 | 438766 | 222 | 87.7 KiB | 4.6 KiB | blink::InspectorNetworkAgent +215.5 KiB (0); blink::NetworkResourcesData +215.5 KiB (0); blink::NetworkResourcesData::ResourceData +215.5 KiB (+675); blink::HeapHashTableBacking +210.0 KiB (+1) |
| 30 | 12 (centralizado) | 28.0 MiB | 27.9 MiB | 851 / 803 | 444569 | 222 | 107.6 KiB | 4.6 KiB | (GC roots) +698.4 KiB (0); blink::HeapHashTableBacking +516.7 KiB (+26); HTMLDocument +295.9 KiB (0); blink::StyleResolver +295.5 KiB (0) |
| 35 | 12 (centralizado) | 28.2 MiB | 28.1 MiB | 851 / 803 | 445165 | 222 | 98.6 KiB | 4.6 KiB | blink::HeapHashTableBacking +234.8 KiB (+1); blink::InspectorNetworkAgent +231.2 KiB (0); blink::NetworkResourcesData +231.2 KiB (0); blink::NetworkResourcesData::ResourceData +231.2 KiB (+731) |
| 40 | 12 (centralizado) | 28.5 MiB | 28.4 MiB | 851 / 803 | 446886 | 222 | 121.1 KiB | 4.6 KiB | (GC roots) +299.6 KiB (0); blink::InspectorNetworkAgent +225.9 KiB (0); blink::NetworkResourcesData +225.9 KiB (0); blink::NetworkResourcesData::ResourceData +225.9 KiB (+712) |
| 45 | 12 (centralizado) | 28.8 MiB | 28.6 MiB | 851 / 803 | 449040 | 222 | 121.2 KiB | 4.6 KiB | (GC roots) +282.3 KiB (0); blink::HeapHashTableBacking +261.5 KiB (0); blink::InspectorNetworkAgent +230.4 KiB (0); blink::NetworkResourcesData +230.4 KiB (0) |
| 50 | 12 (centralizado) | 28.9 MiB | 28.8 MiB | 851 / 803 | 450044 | 222 | 131.9 KiB | 4.6 KiB | blink::InspectorNetworkAgent +235.4 KiB (0); blink::NetworkResourcesData +235.4 KiB (0); blink::NetworkResourcesData::ResourceData +235.4 KiB (+746); (GC roots) +193.0 KiB (0) |
| 55 | 12 (centralizado) | 29.1 MiB | 29.0 MiB | 896 / 803 | 450891 | 222 | 127.0 KiB | 4.6 KiB | blink::InspectorNetworkAgent +235.4 KiB (0); blink::NetworkResourcesData +235.4 KiB (0); blink::NetworkResourcesData::ResourceData +235.4 KiB (+746); blink::HeapHashTableBacking +227.5 KiB (−11) |
| 60 | 12 (centralizado) | 28.9 MiB | 28.8 MiB | 843 / 803 | 450966 | 222 | 143.0 KiB | 4.6 KiB | (synthetic) −364.7 KiB (0); blink::MemoryCache −364.2 KiB (0); blink::ScriptResource −335.8 KiB (−108); blink::InspectorNetworkAgent +236.3 KiB (0) |

### Resumo da serie

- Censo de ouvintes: minimo 737, maximo 765; minuto 0: 737, minuto 60: 763; inclinacao 0.064 por minuto.
- Heap sem o instrumento nos pontos comparaveis: minimo 26.0 MiB, maximo 29.0 MiB; minuto 5: 26.0 MiB, minuto 60: 28.8 MiB; inclinacao 57.1 KiB/min.

### Do minuto 5 ao 60 (primeiro e ultimo ponto comparavel)

| construtor | objetos | bytes proprios | bytes retidos |
| --- | --- | --- | --- |
| (GC roots) | 0 | 0 B | +2.8 MiB |
| blink::HeapHashTableBacking | −213 | −64.8 KiB | +2.5 MiB |
| blink::NetworkResourcesData::ResourceData | +7812 | +2.1 MiB | +2.4 MiB |
| blink::InspectorNetworkAgent | 0 | 0 B | +2.4 MiB |
| blink::NetworkResourcesData | 0 | 0 B | +2.4 MiB |
| (synthetic) | 0 | 0 B | −420.8 KiB |
| blink::MemoryCache | 0 | 0 B | −364.1 KiB |
| Object | +2434 | +78.1 KiB | +344.8 KiB |
| blink::ScriptResource | −108 | −315.6 KiB | −335.8 KiB |
| Array | +4918 | +76.8 KiB | +304.1 KiB |
| blink::XHRReplayData | +1638 | +281.5 KiB | +281.5 KiB |
| system | +245 | +27.1 KiB | +278.6 KiB |
| (array) | +4792 | +151.0 KiB | +225.6 KiB |
| blink::ComputedStyle | +27 | +1.9 KiB | +222.5 KiB |
| blink::HeapVectorBacking | +175 | +70.6 KiB | +204.0 KiB |
| Map | 0 | 0 B | +201.6 KiB |
| (compiled code) | +1974 | +169.1 KiB | +195.4 KiB |
| blink::StyleResolver | 0 | 0 B | +180.8 KiB |
| StyleEngine | 0 | 0 B | +180.8 KiB |
| HTMLDocument | 0 | 0 B | +168.5 KiB |
| CSSStyleSheet | 0 | 0 B | +131.2 KiB |
| blink::CachedMatchedProperties | −79 | −10.5 KiB | +124.7 KiB |
| Performance | 0 | 0 B | +78.0 KiB |
| blink::LocalFrameView | 0 | 0 B | +64.3 KiB |
| blink::PaintArtifact | 0 | 0 B | +63.9 KiB |

Por contagem de objetos:

| construtor | objetos | bytes proprios | bytes retidos |
| --- | --- | --- | --- |
| blink::NetworkResourcesData::ResourceData | +7812 | +2.1 MiB | +2.4 MiB |
| Array | +4918 | +76.8 KiB | +304.1 KiB |
| (array) | +4792 | +151.0 KiB | +225.6 KiB |
| Object | +2434 | +78.1 KiB | +344.8 KiB |
| (compiled code) | +1974 | +169.1 KiB | +195.4 KiB |
| blink::XHRReplayData | +1638 | +281.5 KiB | +281.5 KiB |
| (string) | +837 | +22.7 KiB | +22.8 KiB |
| (number) | +248 | +2.7 KiB | +2.7 KiB |
| system | +245 | +27.1 KiB | +278.6 KiB |
| (object shape) | +228 | +9.5 KiB | +32.4 KiB |
| DOMRectReadOnly | +220 | +12.0 KiB | +12.0 KiB |
| blink::HeapHashTableBacking | −213 | −64.8 KiB | +2.5 MiB |
| blink::HeapVectorBacking | +175 | +70.6 KiB | +204.0 KiB |
| InteractionContentfulPaint | +131 | +13.3 KiB | +30.6 KiB |
| LargestContentfulPaint | +131 | +17.4 KiB | +17.4 KiB |
| blink::MemoryCacheEntry | −114 | −1.8 KiB | −1.8 KiB |
| LayoutShift | +110 | +16.3 KiB | +32.7 KiB |
| LayoutShiftAttribution | +110 | +4.3 KiB | +16.3 KiB |
| blink::ScriptCachedMetadataHandler | −108 | −5.1 KiB | −5.1 KiB |
| blink::ScriptResource | −108 | −315.6 KiB | −335.8 KiB |
| blink::ComputedStyleBase::StyleBoxData | +96 | +16.5 KiB | +16.5 KiB |
| blink::ComputedStyleBase::StyleSurroundData | +92 | +28.0 KiB | +28.0 KiB |
| blink::ComputedStyleBase::StyleBackgroundData | +84 | +7.9 KiB | +10.1 KiB |
| blink::ComputedStyleBase::StyleMiscInherited1Data | +82 | +16.7 KiB | +21.8 KiB |
| blink::ComputedStyleBase::StyleMiscInheritedData | +82 | +2.6 KiB | +24.6 KiB |

## Limitacoes

- Servidor SIMULADO: despachar e recolher respondem 200 na forma de `api.ts`, mas o instantaneo nao muda depois do comando; a coerencia do servidor e das corridas e provada pelas suites de integracao da API, nao aqui.
- Sem Mapbox nem tiles (sem rede): Leaflet com tiles falhando. Software e o padrao; hardware e opt-in. GPU efetiva, CPU e RAM estao no JSON; a flag sozinha nao comprova aceleracao.
- `toque -> quadro pintado` e medido na pagina (ouvinte em captura + rAF + MessageChannel); nao e o INP de campo de um aparelho de loja.

Dados brutos: `C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os\docs\reviews\entregas-v4-2026-09-29\evidencias\perf-depois\permanencia\cenario-permanencia.json`.
