# Cenario `destinos` da Central de Entregas (Chromium headless real)

Gerado por `scripts/bench-delivery-scenarios.mjs` (ver o cabecalho do script: o que mede e o que nao mede).

## Ambiente

- **Commit**: 3935f6a969f3df0a00d224a4bc8095d83e8a6c24 (arvore com mudancas nao commitadas)
- **Node**: v22.23.2
- **Sistema**: win32 10.0.26200 x64
- **CPU**: AMD Ryzen 7 5700G with Radeon Graphics × 16
- **Memoria**: 15760.3 MiB
- **Chromium**: Chrome/154.0.8037.58 (C:\Program Files\Google\Chrome\Application\chrome.exe)
- **Viewport**: 1440×900, headless, GPU solicitada: hardware (CDP no JSON)
- **Modo do mapa**: leaflet (fixture sem token Mapbox; acesso a tiles depende da rede do ambiente)
- **Build (dist/index.html)**: 2026-09-29T17:38:09.267Z
- **Execucao**: 2026-09-29T17:47:58.866Z -> 2026-09-29T17:48:07.553Z
- **Capturado em**: 2026-09-29T17:47:54.656Z

{
  "cells": [
    {
      "profile": "pico",
      "snapshot": {
        "deliveries": 250,
        "couriers": 60,
        "runs": 73,
        "legacyRuns": 14,
        "byStatus": {
          "DELIVERED": 144,
          "DISPATCHED": 48,
          "PENDING": 38,
          "ASSIGNED": 20
        },
        "byPhase": {
          "AT_STORE": 33,
          "RETURNING": 15,
          "ON_ROUTE": 25
        },
        "onRoad": 192,
        "returned": 0,
        "unsettledDelivered": 77,
        "freshPositions": 30,
        "vertices": 65948,
        "bytes": 2053917
      },
      "runs": [
        {
          "before": {
            "diag": {
              "mapCreated": 1,
              "mapDestroyed": 0,
              "loopsAlive": 1,
              "listeners": 2,
              "setDataCalls": 40,
              "sourceGeometryRebuilds": 80,
              "markersRich": 12,
              "markersLight": 238,
              "reconciles": 1,
              "resizes": 2,
              "uncoveredStops": 0,
              "lastQuality": "full",
              "events": [
                "quality:full:initial",
                "pins:reconcile:rich=12",
                "pins:moveend:rich=12",
                "pins:selection:rich=12"
              ]
            },
            "nodes": 2303
          },
          "after": {
            "diag": {
              "mapCreated": 1,
              "mapDestroyed": 0,
              "loopsAlive": 1,
              "listeners": 2,
              "setDataCalls": 40,
              "sourceGeometryRebuilds": 80,
              "markersRich": 12,
              "markersLight": 238,
              "reconciles": 1,
              "resizes": 2,
              "uncoveredStops": 0,
              "lastQuality": "full",
              "events": [
                "quality:full:initial",
                "pins:reconcile:rich=12",
                "pins:moveend:rich=12",
                "pins:selection:rich=12"
              ]
            },
            "nodes": 2780,
            "buttons": 238,
            "disabled": 0,
            "paint": {
              "domAt": 2396.5,
              "proxyAt": 2415.199999988079
            }
          },
          "interaction": {
            "nextFrameMs": 3.399999988078889,
            "afterPaintMs": 13.799999952316284,
            "eventTiming": {
              "name": "pointerup",
              "startTime": 2384.300000011921,
              "duration": 24,
              "inputDelay": 1.0999999642372131,
              "processing": 0.30000001192092896,
              "interactionId": 8974,
              "target": "summary"
            }
          },
          "window": {
            "durationMs": 592.5,
            "longtasks": {
              "count": 0,
              "maxMs": null,
              "totalMs": 0
            },
            "mapQuality": {
              "atStart": "full",
              "atEnd": "full",
              "fullMs": 592.5
            },
            "longtaskError": null,
            "raf": {
              "frames": 104,
              "p50": 5.599999999999909,
              "p95": 5.600000000000364,
              "max": 16.59999999999991
            },
            "mainThread": null
          },
          "feedbackDomMs": 17.19999998807907,
          "feedbackProxyMs": 35.89999997615814,
          "errors": []
        }
      ],
      "warmups": []
    },
    {
      "profile": "estresse",
      "snapshot": {
        "deliveries": 1000,
        "couriers": 200,
        "runs": 321,
        "legacyRuns": 64,
        "byStatus": {
          "DELIVERED": 562,
          "DISPATCHED": 208,
          "PENDING": 150,
          "ASSIGNED": 80
        },
        "byPhase": {
          "AT_STORE": 147,
          "RETURNING": 47,
          "ON_ROUTE": 127
        },
        "onRoad": 770,
        "returned": 0,
        "unsettledDelivered": 302,
        "freshPositions": 79,
        "vertices": 271939,
        "bytes": 8424732
      },
      "runs": [
        {
          "before": {
            "diag": {
              "mapCreated": 1,
              "mapDestroyed": 0,
              "loopsAlive": 1,
              "listeners": 2,
              "setDataCalls": 174,
              "sourceGeometryRebuilds": 348,
              "markersRich": 12,
              "markersLight": 988,
              "reconciles": 1,
              "resizes": 2,
              "uncoveredStops": 0,
              "lastQuality": "full",
              "events": [
                "quality:full:initial",
                "pins:reconcile:rich=12",
                "pins:moveend:rich=12",
                "pins:selection:rich=12"
              ]
            },
            "nodes": 5107
          },
          "after": {
            "diag": {
              "mapCreated": 1,
              "mapDestroyed": 0,
              "loopsAlive": 1,
              "listeners": 2,
              "setDataCalls": 174,
              "sourceGeometryRebuilds": 348,
              "markersRich": 12,
              "markersLight": 988,
              "reconciles": 1,
              "resizes": 2,
              "uncoveredStops": 0,
              "lastQuality": "full",
              "events": [
                "quality:full:initial",
                "pins:reconcile:rich=12",
                "pins:moveend:rich=12",
                "pins:selection:rich=12"
              ]
            },
            "nodes": 7084,
            "buttons": 988,
            "disabled": 0,
            "paint": {
              "domAt": 2815.7000000476837,
              "proxyAt": 2882.100000023842
            }
          },
          "interaction": {
            "nextFrameMs": 3.899999988078889,
            "afterPaintMs": 34.10000002384186,
            "eventTiming": {
              "name": "pointerup",
              "startTime": 2786.400000035763,
              "duration": 40,
              "inputDelay": 0.699999988079071,
              "processing": 0.10000002384185791,
              "interactionId": 6567,
              "target": "summary"
            }
          },
          "window": {
            "durationMs": 648.5999999642372,
            "longtasks": {
              "count": 1,
              "maxMs": 64,
              "totalMs": 64
            },
            "mapQuality": {
              "atStart": "full",
              "atEnd": "full",
              "fullMs": 648.5999999642372
            },
            "longtaskError": null,
            "raf": {
              "frames": 84,
              "p50": 5.599999999999909,
              "p95": 16.5,
              "max": 72.20000000000027
            },
            "mainThread": null
          },
          "feedbackDomMs": 39.40000003576279,
          "feedbackProxyMs": 105.80000001192093,
          "errors": []
        }
      ],
      "warmups": []
    }
  ],
  "method": "New disclosure first-open diagnostic with complete 250/1000 fixtures, context-isolated page, native click and full-count guard. DOM/rAF-channel proxy are not paint; nearby legacy EventTiming diagnostic only. Used to detect deferred construction cost before the longer matrix, not to approve five-run budgets."
}

## Limitacoes

- Servidor SIMULADO: despachar e recolher respondem 200 na forma de `api.ts`, mas o instantaneo nao muda depois do comando; a coerencia do servidor e das corridas e provada pelas suites de integracao da API, nao aqui.
- Fixture sem token Mapbox; imagens/tiles nativos nao sao interceptados pelo mock HTTP. Informe se a rede externa foi bloqueada no ambiente. Software e o padrao; hardware e opt-in. GPU efetiva, CPU e RAM estao no JSON; a flag sozinha nao comprova aceleracao.
- `toque -> proxy de feedback (rAF + canal)` e medido na pagina (ouvinte em captura + rAF + MessageChannel). E um proxy, nao uma prova de rasterizacao/apresentacao, nem INP de campo. Aceite visual exige Event Timing valido junto do estado ocupado observado e/ou trace de DrawFrame/apresentacao em ensaio separado. Campos raw afterPaintMs permanecem por compatibilidade.

Dados brutos: `C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os\docs\reviews\entregas-v4-2026-09-29\evidencias\perf-depois\windows-gpu-3935f6a9\disclosure-diagnostic\cenario-destinos.json`.
