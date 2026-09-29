# Cenario `qualidade` da Central de Entregas (Chromium headless real)

Gerado por `scripts/bench-delivery-scenarios.mjs` (ver o cabecalho do script: o que mede e o que nao mede).

## Ambiente

- **Commit**: fd090967a9846b6f6d3f6a698c60e2be1ee132ee
- **Node**: v22.23.2
- **Sistema**: linux 6.18.44-fc-v37 x64
- **CPU**: Intel(R) Xeon(R) Processor @ 2.10GHz × 4
- **Memoria**: 16095.7 MiB
- **Chromium**: Chrome/141.0.7390.37 (/opt/pw-browsers/chromium-1194/chrome-linux/chrome)
- **Viewport**: 1440×900, headless, `--disable-gpu`
- **Modo do mapa**: leaflet (sem token Mapbox; tiles indisponiveis sem rede)
- **Build (dist/index.html)**: 2026-09-28T22:06:17.491Z
- **Execucao**: 2026-09-28T23:29:04.762Z -> 2026-09-28T23:33:59.165Z
- **Capturado em**: 2026-09-28T23:29:02.338Z

## Completo x Leve x Automatico (P28)

Perfil **pico** (250 entregas, 83 corridas), o mesmo roteiro do bench da doca (10 s parado; rolar, 5 selecoes, 8 teclas, pan + zoom) com `rd-map-quality` fixado antes da app. Mediana / maximo entre execucoes.

| modo | parado: rAF p95 (ms) | gestos: long tasks (n) | gestos: long tasks total (ms) | gestos: maior long task (ms) | gestos: rAF p95 (ms) | gestos: rAF max (ms) | lastQuality | marcadores ricos | comandos habilitados | erros |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| full | 16.70 / 16.80 | 4 / 5 | 259 / 420 | 104 / 144 | 33.30 / 33.40 | 100 / 150 | full | 12 / 12 | 203 / 203 | 0 |
| lite | 16.70 / 16.70 | 2 / 4 | 116 / 334 | 97.00 / 116 | 33.30 / 33.38 | 133 / 150 | lite | 12 / 12 | 203 / 203 | 0 |
| auto | 16.70 / 16.80 | 3 / 5 | 232 / 352 | 91.00 / 144 | 33.30 / 33.40 | 117 / 183 | full | 12 / 12 | 203 / 203 | 0 |

Comandos (rotulos habilitados na doca, abas, opcoes do mapa e ilha; numeros trocados por #): full x lite: mesmos comandos; full x auto: mesmos comandos.

## Limitacoes

- Servidor SIMULADO: despachar e recolher respondem 200 na forma de `api.ts`, mas o instantaneo nao muda depois do comando; a coerencia do servidor e das corridas e provada pelas suites de integracao da API, nao aqui.
- Sem Mapbox nem tiles (sem rede): Leaflet com tiles falhando. Sem GPU (`--disable-gpu`), CPU compartilhada de 4 vCPUs: medianas valem mais que maximos.
- `toque -> quadro pintado` e medido na pagina (ouvinte em captura + rAF + MessageChannel); nao e o INP de campo de um aparelho de loja.

Dados brutos: `docs/reviews/entregas-v3-2026-09-27/bench-final/depois/cenarios/cenario-qualidade.json`.
