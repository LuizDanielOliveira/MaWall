# Cenario `permanencia` da Central de Entregas (Chromium headless real)

Gerado por `scripts/bench-delivery-scenarios.mjs` (ver o cabecalho do script: o que mede e o que nao mede).

## Ambiente

- **Commit**: 43a605de5a71d93b39c25cd379a1ea6db0d98702
- **Node**: v22.23.2
- **Sistema**: linux 6.18.44-fc-v37 x64
- **CPU**: Intel(R) Xeon(R) Processor @ 2.10GHz × 4
- **Memoria**: 16095.7 MiB
- **Chromium**: Chrome/141.0.7390.37 (/opt/pw-browsers/chromium-1194/chrome-linux/chrome)
- **Viewport**: 1440×900, headless, `--disable-gpu`
- **Modo do mapa**: leaflet (sem token Mapbox; tiles indisponiveis sem rede)
- **Build (dist/index.html)**: 2026-09-29T04:34:16.072Z
- **Execucao**: 2026-09-29T05:03:41.430Z -> 2026-09-29T06:03:49.026Z
- **Capturado em**: 2026-09-29T05:03:38.485Z

## 60 minutos de operacao (P05)

Perfil **operacao**. A cada minuto: rolar a doca, 2 selecoes, alternar Na rua/Recolher (abrindo e fechando o inspetor na vista Na rua), voltar a Saidas, pan + zoom; o resto do minuto parado (a tela continua lendo o instantaneo no intervalo dela). Instantaneo renovado nos minutos 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60 (mesma semente, `now` novo). Contadores apos `collectGarbage`.

| minuto | heap JS | heap JS apos o censo | nos DOM | ouvintes JS | ouvintes JS apos o censo | long tasks no minuto | long tasks total (ms) | rAF p95 (ms) | loops do mapa | mapas criados | leituras acumuladas |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | 13.4 MiB | — | 2243 | 719 | — | — | — | — | 1 | 1 | 2 |
| 1 | 14.0 MiB | 14.3 MiB | 2264 | 713 | 762 | 3 | 154 | 16.80 | 1 | 1 | 8 |
| 5 | 13.9 MiB | 14.3 MiB | 2555 | 734 | 734 | 4 | 264 | 16.80 | 1 | 1 | 32 |
| 10 | 14.2 MiB | 14.5 MiB | 2589 | 752 | 752 | 2 | 126 | 16.80 | 1 | 1 | 62 |
| 15 | 14.3 MiB | 14.6 MiB | 2601 | 752 | 801 | 1 | 56.00 | 16.80 | 1 | 1 | 92 |
| 20 | 14.3 MiB | 14.6 MiB | 2581 | 752 | 801 | 1 | 57.00 | 16.80 | 1 | 1 | 122 |
| 25 | 14.3 MiB | 14.9 MiB | 2577 | 752 | 801 | 1 | 73.00 | 16.80 | 1 | 1 | 152 |
| 30 | 15.0 MiB | 14.7 MiB | 2581 | 794 | 803 | 1 | 65.00 | 16.70 | 1 | 1 | 182 |
| 35 | 14.1 MiB | 14.4 MiB | 2589 | 752 | 801 | 1 | 58.00 | 16.70 | 1 | 1 | 210 |
| 40 | 14.1 MiB | 14.4 MiB | 2581 | 752 | 801 | 1 | 57.00 | 16.80 | 1 | 1 | 240 |
| 45 | 14.1 MiB | 14.5 MiB | 2577 | 752 | 801 | 3 | 210 | 16.70 | 1 | 1 | 270 |
| 50 | 14.2 MiB | 14.5 MiB | 2581 | 752 | 801 | 1 | 62.00 | 16.80 | 1 | 1 | 300 |
| 55 | 14.1 MiB | 14.4 MiB | 2577 | 752 | 801 | 1 | 56.00 | 16.80 | 1 | 1 | 330 |
| 60 | 14.2 MiB | 14.5 MiB | 2581 | 752 | 801 | 1 | 67.00 | 16.80 | 1 | 1 | 360 |

"Apos o censo": o mesmo contador lido de novo segundos depois, logo apos o censo de ouvintes. `jsEventListeners` conta tambem ouvinte que nenhum objeto vivo segura e que o Blink ainda nao finalizou, e por isso oscila de uma leitura para a outra; a retencao e o censo (secao "Onde os ouvintes entram e saem").

Heap: inicio 13.4 MiB, fim 14.2 MiB, minimo 13.6 MiB, maximo 15.4 MiB. Nos DOM 2243 -> 2581; ouvintes 719 -> 752. Erros de runtime: 0.

Leituras por endpoint nos 60 min (duble da central + duble do gate; 60 entregas, 17 corridas na tela):

| endpoint | leituras | por minuto |
| --- | --- | --- |
| GET /api/tables | 241 | 4.02 |
| GET /api/kitchen/tickets | 241 | 4.02 |
| GET /api/bar/tickets | 241 | 4.02 |
| GET /api/delivery/map-snapshot | 181 | 3.02 |
| GET /api/delivery/summary | 181 | 3.02 |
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
| 1 | −6 | −6 | `img.leaflet-tile :: mousemove` −4; `img.leaflet-tile :: selectstart` −4; `img.leaflet-tile :: error` −2; `img.leaflet-tile :: load` −2; `link :: error` +2 |
| 2 | +21 | +21 | `button.rd-runline-node (fora do documento) :: click` +18; `button.rd-btn.rd-run-more (fora do documento) :: click` +6; `document :: keydown` −1; `img.leaflet-tile :: error` −1; `img.leaflet-tile :: load` −1 |
| 6 | +2 | +2 | `button.rd-btn.rd-band-new (fora do documento) :: click` +1; `document :: keydown` +1 |
| 7 | +1 | +1 | `document :: keydown` −1; `img.leaflet-tile :: error` +1; `img.leaflet-tile :: load` +1 |
| 8 | +1 | +1 | `document :: keydown` +1 |
| 9 | +14 | +14 | `img.leaflet-tile :: mousemove` +4; `img.leaflet-tile :: selectstart` +4; `img.leaflet-tile :: error` +3; `img.leaflet-tile :: load` +3 |
| 12 | −16 | −16 | `img.leaflet-tile :: error` −4; `img.leaflet-tile :: load` −4; `img.leaflet-tile :: mousemove` −4; `img.leaflet-tile :: selectstart` −4 |
| 13 | +16 | +16 | `img.leaflet-tile :: error` +4; `img.leaflet-tile :: load` +4; `img.leaflet-tile :: mousemove` +4; `img.leaflet-tile :: selectstart` +4 |
| 16 | −16 | −16 | `img.leaflet-tile :: error` −4; `img.leaflet-tile :: load` −4; `img.leaflet-tile :: mousemove` −4; `img.leaflet-tile :: selectstart` −4 |
| 17 | +1 | +1 | `document :: keydown` −1; `img.leaflet-tile :: error` +1; `img.leaflet-tile :: load` +1 |
| 18 | +1 | +1 | `document :: keydown` +1 |
| 19 | +14 | +14 | `img.leaflet-tile :: mousemove` +4; `img.leaflet-tile :: selectstart` +4; `img.leaflet-tile :: error` +3; `img.leaflet-tile :: load` +3 |
| 22 | −16 | −16 | `img.leaflet-tile :: error` −4; `img.leaflet-tile :: load` −4; `img.leaflet-tile :: mousemove` −4; `img.leaflet-tile :: selectstart` −4 |
| 23 | +16 | +16 | `img.leaflet-tile :: error` +4; `img.leaflet-tile :: load` +4; `img.leaflet-tile :: mousemove` +4; `img.leaflet-tile :: selectstart` +4 |
| 26 | −16 | −16 | `img.leaflet-tile :: error` −4; `img.leaflet-tile :: load` −4; `img.leaflet-tile :: mousemove` −4; `img.leaflet-tile :: selectstart` −4 |
| 27 | +45 | +1 | `document :: keydown` −1; `img.leaflet-tile :: error` +1; `img.leaflet-tile :: load` +1 |
| 28 | +1 | +1 | `document :: keydown` +1 |
| 29 | +14 | +14 | `img.leaflet-tile :: mousemove` +4; `img.leaflet-tile :: selectstart` +4; `img.leaflet-tile :: error` +3; `img.leaflet-tile :: load` +3 |
| 30 | −2 | 0 | — |
| 31 | −42 | 0 | — |
| 32 | −16 | −16 | `img.leaflet-tile :: error` −4; `img.leaflet-tile :: load` −4; `img.leaflet-tile :: mousemove` −4; `img.leaflet-tile :: selectstart` −4 |
| 33 | +16 | +16 | `img.leaflet-tile :: error` +4; `img.leaflet-tile :: load` +4; `img.leaflet-tile :: mousemove` +4; `img.leaflet-tile :: selectstart` +4 |
| 36 | −16 | −16 | `img.leaflet-tile :: error` −4; `img.leaflet-tile :: load` −4; `img.leaflet-tile :: mousemove` −4; `img.leaflet-tile :: selectstart` −4 |
| 37 | +1 | +1 | `document :: keydown` −1; `img.leaflet-tile :: error` +1; `img.leaflet-tile :: load` +1 |
| 38 | +1 | +1 | `document :: keydown` +1 |
| 39 | +14 | +14 | `img.leaflet-tile :: mousemove` +4; `img.leaflet-tile :: selectstart` +4; `img.leaflet-tile :: error` +3; `img.leaflet-tile :: load` +3 |
| 42 | −16 | −16 | `img.leaflet-tile :: error` −4; `img.leaflet-tile :: load` −4; `img.leaflet-tile :: mousemove` −4; `img.leaflet-tile :: selectstart` −4 |
| 43 | +16 | +16 | `img.leaflet-tile :: error` +4; `img.leaflet-tile :: load` +4; `img.leaflet-tile :: mousemove` +4; `img.leaflet-tile :: selectstart` +4 |
| 46 | −16 | −16 | `img.leaflet-tile :: error` −4; `img.leaflet-tile :: load` −4; `img.leaflet-tile :: mousemove` −4; `img.leaflet-tile :: selectstart` −4 |
| 47 | +1 | +1 | `document :: keydown` −1; `img.leaflet-tile :: error` +1; `img.leaflet-tile :: load` +1 |
| 48 | +1 | +1 | `document :: keydown` +1 |
| 49 | +14 | +14 | `img.leaflet-tile :: mousemove` +4; `img.leaflet-tile :: selectstart` +4; `img.leaflet-tile :: error` +3; `img.leaflet-tile :: load` +3 |
| 52 | −16 | −16 | `img.leaflet-tile :: error` −4; `img.leaflet-tile :: load` −4; `img.leaflet-tile :: mousemove` −4; `img.leaflet-tile :: selectstart` −4 |
| 53 | +16 | +16 | `img.leaflet-tile :: error` +4; `img.leaflet-tile :: load` +4; `img.leaflet-tile :: mousemove` +4; `img.leaflet-tile :: selectstart` +4 |
| 56 | −16 | −16 | `img.leaflet-tile :: error` −4; `img.leaflet-tile :: load` −4; `img.leaflet-tile :: mousemove` −4; `img.leaflet-tile :: selectstart` −4 |
| 57 | +1 | +1 | `document :: keydown` −1; `img.leaflet-tile :: error` +1; `img.leaflet-tile :: load` +1 |
| 58 | +1 | +1 | `document :: keydown` +1 |
| 59 | +14 | +14 | `img.leaflet-tile :: mousemove` +4; `img.leaflet-tile :: selectstart` +4; `img.leaflet-tile :: error` +3; `img.leaflet-tile :: load` +3 |

### Instantaneos do heap (resumo por construtor)

A cada 5 min, no fim do minuto de renovacao do instantaneo (vista Saidas, depois do roteiro e de "Centralizar" o mapa: mesmo enquadramento em todo ponto). "Ouvintes: contador / alcancaveis" e `jsEventListeners` depois do `collectGarbage` contra os `EventListener` que o instantaneo acha alcancaveis logo em seguida. "Instrumento" e o que o proprio benchmark guarda na pagina (`__mawallBench` + duble do gate); "diag do mapa" e o diagnostico que o benchmark liga (`mawall.mapDiag`).

| minuto | zoom do mapa | heap no instantaneo | sem o instrumento | ouvintes: contador / alcancaveis | objetos | DOM destacado | instrumento | diag do mapa | maiores variacoes desde o ponto anterior (retido) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | 12 (centralizado) | 15.4 MiB | 15.4 MiB | 719 / 719 | 311742 | 14 | 12.2 KiB | 1.3 KiB | — |
| 5 | 12 (centralizado) | 16.9 MiB | 16.8 MiB | 756 / 750 | 323755 | 242 | 93.3 KiB | 3.8 KiB | (compiled code) +651.0 KiB (−5616); system +433.8 KiB (+490); (array) +377.5 KiB (+3519); Object +351.6 KiB (+1535) |
| 10 | 12 (centralizado) | 17.1 MiB | 17.0 MiB | 799 / 799 | 327954 | 243 | 90.5 KiB | 4.6 KiB | (compiled code) +89.7 KiB (+52); Object +83.6 KiB (+145); system +77.2 KiB (+70); (array) +66.7 KiB (+1475) |
| 15 | 12 (centralizado) | 17.2 MiB | 17.1 MiB | 832 / 783 | 331030 | 243 | 90.7 KiB | 4.6 KiB | system +98.4 KiB (−19); Array +82.0 KiB (+1454); Object +81.3 KiB (+129); Map +59.8 KiB (0) |
| 20 | 12 (centralizado) | 17.3 MiB | 17.2 MiB | 848 / 799 | 335285 | 243 | 102.6 KiB | 4.6 KiB | Object +56.1 KiB (+233); Array +48.7 KiB (+1462); (array) +42.8 KiB (+1465); Map +41.7 KiB (0) |
| 25 | 12 (centralizado) | 17.3 MiB | 17.2 MiB | 832 / 783 | 335538 | 243 | 102.5 KiB | 4.6 KiB | (compiled code) −33.0 KiB (−131); system +30.2 KiB (−19); Array +20.0 KiB (+519); (closure) +16.5 KiB (−20) |
| 30 | 12 (centralizado) | 17.4 MiB | 17.3 MiB | 799 / 799 | 336826 | 243 | 111.7 KiB | 4.6 KiB | (compiled code) +38.3 KiB (+104); InternalNode +14.3 KiB (+405); Performance +13.1 KiB (0); system −12.7 KiB (+20) |
| 35 | 12 (centralizado) | 17.4 MiB | 17.3 MiB | 832 / 783 | 338014 | 243 | 119.8 KiB | 4.6 KiB | (closure) +28.8 KiB (−24); Array +24.4 KiB (−374); system +21.4 KiB (−1); Map −15.0 KiB (0) |
| 40 | 12 (centralizado) | 17.4 MiB | 17.3 MiB | 848 / 799 | 338553 | 243 | 126.7 KiB | 4.6 KiB | (compiled code) +16.4 KiB (+83); (closure) −9.1 KiB (+21); InternalNode +8.5 KiB (+85); Object +7.8 KiB (+173) |
| 45 | 12 (centralizado) | 17.4 MiB | 17.3 MiB | 832 / 783 | 337566 | 243 | 125.8 KiB | 4.6 KiB | (string) −15.4 KiB (−466); (compiled code) −13.1 KiB (+17); Object −12.9 KiB (+50); Array −11.0 KiB (+12) |
| 50 | 12 (centralizado) | 17.4 MiB | 17.3 MiB | 848 / 799 | 338521 | 243 | 134.1 KiB | 4.6 KiB | (compiled code) +23.3 KiB (+73); system −22.6 KiB (+9); (closure) −20.9 KiB (+19); t −11.2 KiB (0) |
| 55 | 12 (centralizado) | 17.4 MiB | 17.3 MiB | 783 / 783 | 337720 | 243 | 137.7 KiB | 4.6 KiB | system +31.6 KiB (−21); (closure) +25.7 KiB (−20); Array +18.6 KiB (+10); (compiled code) −16.6 KiB (−117) |
| 60 | 12 (centralizado) | 17.5 MiB | 17.3 MiB | 870 / 799 | 338908 | 243 | 154.3 KiB | 4.6 KiB | system −32.2 KiB (+21); (closure) −27.5 KiB (+20); Object +19.2 KiB (+234); (compiled code) +10.7 KiB (−11) |

### Resumo da serie

- Censo de ouvintes: minimo 712, maximo 751; minuto 0: 718, minuto 60: 751; inclinacao 0.177 por minuto.
- Heap sem o instrumento nos pontos comparaveis: minimo 16.8 MiB, maximo 17.3 MiB; minuto 5: 16.8 MiB, minuto 60: 17.3 MiB; inclinacao 6.5 KiB/min.

### Do minuto 5 ao 60 (primeiro e ultimo ponto comparavel)

| construtor | objetos | bytes proprios | bytes retidos |
| --- | --- | --- | --- |
| Object | +1922 | +62.8 KiB | +278.5 KiB |
| Array | +4573 | +71.5 KiB | +247.6 KiB |
| system | +66 | +2.7 KiB | +212.6 KiB |
| (array) | +4494 | +104.9 KiB | +176.6 KiB |
| Map | 0 | 0 B | +165.0 KiB |
| (compiled code) | +925 | +138.2 KiB | +162.8 KiB |
| Performance | 0 | 0 B | +98.1 KiB |
| InternalNode | +1060 | 0 B | +86.8 KiB |
| (closure) | +43 | +1.1 KiB | +40.6 KiB |
| LayoutShift | +110 | +17.2 KiB | +33.5 KiB |
| PerformanceEventTiming | +125 | +32.3 KiB | +32.3 KiB |
| (system) | +205 | +23.2 KiB | +29.9 KiB |
| (string) | +689 | +26.1 KiB | +26.2 KiB |
| PerformanceLongAnimationFrameTiming | +142 | +20.0 KiB | +24.3 KiB |
| (object shape) | +173 | +8.1 KiB | +17.9 KiB |
| LayoutShiftAttribution | +110 | +4.3 KiB | +16.3 KiB |
| <div> | −3 | −376 B | −16.3 KiB |
| <img> | +24 | +5.3 KiB | +15.5 KiB |
| CSSTransition | −16 | −7.4 KiB | −13.9 KiB |
| DOMRectReadOnly | +220 | +12.0 KiB | +12.0 KiB |
| PerformanceLongTaskTiming | +33 | +3.8 KiB | +7.9 KiB |
| KeyframeEffect | −16 | −6.5 KiB | −6.5 KiB |
| R | 0 | 0 B | +5.7 KiB |
| EventListener | +49 | +1.1 KiB | +4.5 KiB |
| PerformanceScriptTiming | +40 | +4.4 KiB | +4.4 KiB |

Por contagem de objetos:

| construtor | objetos | bytes proprios | bytes retidos |
| --- | --- | --- | --- |
| Array | +4573 | +71.5 KiB | +247.6 KiB |
| (array) | +4494 | +104.9 KiB | +176.6 KiB |
| Object | +1922 | +62.8 KiB | +278.5 KiB |
| InternalNode | +1060 | 0 B | +86.8 KiB |
| (compiled code) | +925 | +138.2 KiB | +162.8 KiB |
| (string) | +689 | +26.1 KiB | +26.2 KiB |
| DOMRectReadOnly | +220 | +12.0 KiB | +12.0 KiB |
| (system) | +205 | +23.2 KiB | +29.9 KiB |
| (object shape) | +173 | +8.1 KiB | +17.9 KiB |
| PerformanceLongAnimationFrameTiming | +142 | +20.0 KiB | +24.3 KiB |
| PerformanceEventTiming | +125 | +32.3 KiB | +32.3 KiB |
| LayoutShift | +110 | +17.2 KiB | +33.5 KiB |
| LayoutShiftAttribution | +110 | +4.3 KiB | +16.3 KiB |
| system | +66 | +2.7 KiB | +212.6 KiB |
| EventListener | +49 | +1.1 KiB | +4.5 KiB |
| (number) | +46 | +552 B | +552 B |
| (closure) | +43 | +1.1 KiB | +40.6 KiB |
| PerformanceScriptTiming | +40 | +4.4 KiB | +4.4 KiB |
| PerformanceLongTaskTiming | +33 | +3.8 KiB | +7.9 KiB |
| TaskAttributionTiming | +33 | +4.1 KiB | +4.1 KiB |
| V8EventHandlerNonNull | +27 | +864 B | +864 B |
| <img> | +24 | +5.3 KiB | +15.5 KiB |
| <span> | +24 | +2.4 KiB | +3.4 KiB |
| V8EventListener | +22 | +880 B | +2.5 KiB |
| w | +22 | +440 B | +1.2 KiB |

## Limitacoes

- Servidor SIMULADO: despachar e recolher respondem 200 na forma de `api.ts`, mas o instantaneo nao muda depois do comando; a coerencia do servidor e das corridas e provada pelas suites de integracao da API, nao aqui.
- Sem Mapbox nem tiles (sem rede): Leaflet com tiles falhando. Sem GPU (`--disable-gpu`), CPU compartilhada de 4 vCPUs: medianas valem mais que maximos.
- `toque -> quadro pintado` e medido na pagina (ouvinte em captura + rAF + MessageChannel); nao e o INP de campo de um aparelho de loja.

Dados brutos: `docs/reviews/entregas-v3-2026-09-27/bench-final/final/cenarios/cenario-permanencia.json`.
