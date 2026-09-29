# Cenario `comandos` da Central de Entregas (Chromium headless real)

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
- **Execucao**: 2026-09-29T17:57:33.922Z -> 2026-09-29T17:57:56.651Z
- **Capturado em**: 2026-09-29T17:57:30.486Z

## Comandos com o mapa ocupado e rede lenta (P04, P36)

Perfil **pico** (250 entregas, 73 corridas), modo do mapa **auto**. Cada celula: 0 aquecimentos excluidos + 1 paginas medidas; em cada uma, um despacho (linha -> planejador -> confirmar) e um recolhimento (aba Recolher -> botao do cartao). "Em movimento" = arrasto rapido solto sobre o mapa (inercia do Leaflet) + um passo de zoom imediatamente antes de CADA toque. A latencia vale para TODA resposta de `/api/delivery/*` (leituras, opcoes de rota e comandos).

Mediana / maximo, em ms, contados do `pointerdown`:

| latencia | mapa | concluidos (desp. · rec.) | despachar: toque -> proxy de feedback (rAF + canal) | despachar: tela mostra 'Despachando' | despachar: planejador fecha (resposta aplicada) | recolher: toque -> proxy de feedback (rAF + canal) | recolher: botao em andamento | recolher: 'Recolhido' na tela | long tasks na janela (n) | maior long task |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 ms | parado | 1/1 · 1/1 | 19.50 / 19.50 | 10.20 / 10.20 | 54.50 / 54.50 | 39.20 / 39.20 | 23.50 / 23.50 | 68.30 / 68.30 | 0 / 0 | — |
| 0 ms | em movimento | 1/1 · 1/1 | 26.00 / 26.00 | 16.30 / 16.30 | 59.40 / 59.40 | 31.60 / 31.60 | 21.90 / 21.90 | 57.40 / 57.40 | 0 / 0 | — |

Abertura do planejador (do toque em Despachar na linha):

| latencia | mapa | toque -> proxy de feedback (rAF + canal) | painel visivel | rota pronta para confirmar |
| --- | --- | --- | --- | --- |
| 0 ms | parado | 31.80 / 31.80 | 60.00 / 60.00 | 84.20 / 84.20 |
| 0 ms | em movimento | 32.00 / 32.00 | 56.40 / 56.40 | 81.30 / 81.30 |

### Percentis por celula (sem substituir p95 por media)

| latencia | mapa | acao | amostras do proxy | proxy p95 (ms) | proxy max (ms) | amostras Event Timing | Event Timing p95 (ms) | Event Timing max (ms) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 ms | parado | planner | 1/1 | 31.80 | 31.80 | 1/1 | 48.00 | 48.00 |
| 0 ms | parado | dispatch | 1/1 | 19.50 | 19.50 | 1/1 | 40.00 | 40.00 |
| 0 ms | parado | collect | 1/1 | 39.20 | 39.20 | 1/1 | 32.00 | 32.00 |
| 0 ms | em movimento | planner | 1/1 | 32.00 | 32.00 | 1/1 | 56.00 | 56.00 |
| 0 ms | em movimento | dispatch | 1/1 | 26.00 | 26.00 | 1/1 | 32.00 | 32.00 |
| 0 ms | em movimento | collect | 1/1 | 31.60 | 31.60 | 1/1 | 32.00 | 32.00 |

Event Timing tem limiar de 16 ms. Entradas ausentes permanecem ausentes, nao viram zero; a tabela informa o denominador observado. Percentis com cinco interacoes sao estimativas de laboratorio, nao INP de campo.

Event Timing (entradas >= 16 ms, minimo da API): 4 de 4 toques de comando geraram entrada; duracao mediana 32.00 ms (max 40.00), atraso de entrada mediano 1.95 ms (max 4.80).

Falhas: nenhuma. Erros de runtime: nenhum.

## Same-gesture presentation (new instrumented matrix)

{
  "method": "Separate new instrumented canonical matrix on BOTH artifacts; 1 excluded warmup +5 retained per latency/motion cell; nearest-rank p95 (five => maximum). No sampling retries, null substitution, overhead discount or pooling across positions/cells. Legacy nearby EventTiming is diagnostic. Missing proof is unknown, not a functional failure or pass.",
  "rawTraceFolder": "C:\\Users\\Luiz\\Documents\\GitHub\\MaWall\\restaurant-os\\.tmp\\central-command-presentations-1790704650370-50380",
  "cells": [
    {
      "latencyMs": 0,
      "moving": false,
      "action": "dispatch-open",
      "samples": 1,
      "presented": 0,
      "coverageComplete": false,
      "feedbackPresentationP95Ms": null,
      "feedbackPresentationMaxMs": null,
      "interactionEndpointP95Ms": null,
      "localBudget200MsPassed": null,
      "feedbackDomP95Ms": null,
      "terminalDomP95Ms": null,
      "cameraReasonAtPointerdownCount": 0,
      "motionLimit": "moving requires a trusted native wheel after trace startup, active camera reason and Leaflet zoom-animation class at the exact command pointerdown; identical algorithm before/after; no presumption from scenario name",
      "missing": [
        {
          "run": 1,
          "reason": "exact-gesture-presentation-not-proven"
        }
      ]
    },
    {
      "latencyMs": 0,
      "moving": false,
      "action": "dispatch-confirm",
      "samples": 1,
      "presented": 1,
      "coverageComplete": false,
      "feedbackPresentationP95Ms": null,
      "feedbackPresentationMaxMs": null,
      "interactionEndpointP95Ms": null,
      "localBudget200MsPassed": null,
      "feedbackDomP95Ms": null,
      "terminalDomP95Ms": null,
      "cameraReasonAtPointerdownCount": 0,
      "motionLimit": "moving requires a trusted native wheel after trace startup, active camera reason and Leaflet zoom-animation class at the exact command pointerdown; identical algorithm before/after; no presumption from scenario name",
      "missing": []
    },
    {
      "latencyMs": 0,
      "moving": false,
      "action": "collect",
      "samples": 1,
      "presented": 0,
      "coverageComplete": false,
      "feedbackPresentationP95Ms": null,
      "feedbackPresentationMaxMs": null,
      "interactionEndpointP95Ms": null,
      "localBudget200MsPassed": null,
      "feedbackDomP95Ms": null,
      "terminalDomP95Ms": null,
      "cameraReasonAtPointerdownCount": 0,
      "motionLimit": "moving requires a trusted native wheel after trace startup, active camera reason and Leaflet zoom-animation class at the exact command pointerdown; identical algorithm before/after; no presumption from scenario name",
      "missing": [
        {
          "run": 1,
          "reason": "exact-gesture-presentation-not-proven"
        }
      ]
    },
    {
      "latencyMs": 0,
      "moving": true,
      "action": "dispatch-open",
      "samples": 1,
      "presented": 0,
      "coverageComplete": false,
      "feedbackPresentationP95Ms": null,
      "feedbackPresentationMaxMs": null,
      "interactionEndpointP95Ms": null,
      "localBudget200MsPassed": null,
      "feedbackDomP95Ms": null,
      "terminalDomP95Ms": null,
      "cameraReasonAtPointerdownCount": 1,
      "motionLimit": "moving requires a trusted native wheel after trace startup, active camera reason and Leaflet zoom-animation class at the exact command pointerdown; identical algorithm before/after; no presumption from scenario name",
      "missing": [
        {
          "run": 1,
          "reason": "no-visible-new-feedback-before-exact-presentation"
        }
      ]
    },
    {
      "latencyMs": 0,
      "moving": true,
      "action": "dispatch-confirm",
      "samples": 1,
      "presented": 1,
      "coverageComplete": false,
      "feedbackPresentationP95Ms": null,
      "feedbackPresentationMaxMs": null,
      "interactionEndpointP95Ms": null,
      "localBudget200MsPassed": null,
      "feedbackDomP95Ms": null,
      "terminalDomP95Ms": null,
      "cameraReasonAtPointerdownCount": 1,
      "motionLimit": "moving requires a trusted native wheel after trace startup, active camera reason and Leaflet zoom-animation class at the exact command pointerdown; identical algorithm before/after; no presumption from scenario name",
      "missing": []
    },
    {
      "latencyMs": 0,
      "moving": true,
      "action": "collect",
      "samples": 1,
      "presented": 0,
      "coverageComplete": false,
      "feedbackPresentationP95Ms": null,
      "feedbackPresentationMaxMs": null,
      "interactionEndpointP95Ms": null,
      "localBudget200MsPassed": null,
      "feedbackDomP95Ms": null,
      "terminalDomP95Ms": null,
      "cameraReasonAtPointerdownCount": 1,
      "motionLimit": "moving requires a trusted native wheel after trace startup, active camera reason and Leaflet zoom-animation class at the exact command pointerdown; identical algorithm before/after; no presumption from scenario name",
      "missing": [
        {
          "run": 1,
          "reason": "exact-gesture-presentation-not-proven"
        }
      ]
    }
  ]
}

## Limitacoes

- Servidor SIMULADO: despachar e recolher respondem 200 na forma de `api.ts`, mas o instantaneo nao muda depois do comando; a coerencia do servidor e das corridas e provada pelas suites de integracao da API, nao aqui.
- Fixture sem token Mapbox; imagens/tiles nativos nao sao interceptados pelo mock HTTP. Informe se a rede externa foi bloqueada no ambiente. Software e o padrao; hardware e opt-in. GPU efetiva, CPU e RAM estao no JSON; a flag sozinha nao comprova aceleracao.
- `toque -> proxy de feedback (rAF + canal)` e medido na pagina (ouvinte em captura + rAF + MessageChannel). E um proxy, nao uma prova de rasterizacao/apresentacao, nem INP de campo. Neste instrumento novo, aceite visual exige o join exato frame/node/interaction/type/track sem fallback e estado DOM visivel novo observado antes da apresentacao do mesmo clique; DrawFrame proximo e Event Timing legado sem identidade nao aprovam. Campos raw afterPaintMs permanecem por compatibilidade.

Dados brutos: `C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os\docs\reviews\entregas-v4-2026-09-29\evidencias\perf-depois\windows-gpu-3935f6a9\comandos-presentation-smoke\cenario-comandos.json`.
