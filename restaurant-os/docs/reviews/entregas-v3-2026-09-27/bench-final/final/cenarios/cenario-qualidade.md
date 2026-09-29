# Cenario `qualidade` da Central de Entregas (Chromium headless real)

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
- **Execucao**: 2026-09-29T04:53:23.240Z -> 2026-09-29T04:58:17.252Z
- **Capturado em**: 2026-09-29T04:53:20.386Z

## Completo x Leve x Automatico (P28)

Perfil **pico** (250 entregas, 83 corridas), o mesmo roteiro do bench da doca (10 s parado; rolar, 5 selecoes, 8 teclas, pan + zoom) com `rd-map-quality` fixado antes da app. Mediana / maximo entre execucoes.

| modo | parado: rAF p95 (ms) | gestos: long tasks (n) | gestos: long tasks total (ms) | gestos: maior long task (ms) | gestos: rAF p95 (ms) | gestos: rAF max (ms) | lastQuality | marcadores ricos | comandos habilitados | erros |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| full | 16.70 / 16.80 | 3 / 4 | 246 / 355 | 108 / 183 | 33.40 / 33.40 | 117 / 183 | full | 12 / 12 | 203 / 203 | 0 |
| lite | 16.80 / 16.80 | 1 / 2 | 106 / 178 | 97.00 / 106 | 33.30 / 33.30 | 117 / 117 | lite | 12 / 12 | 203 / 203 | 0 |
| auto | 16.70 / 16.80 | 2 / 3 | 216 / 302 | 114 / 168 | 33.30 / 33.40 | 133 / 200 | full | 12 / 12 | 203 / 203 | 0 |

Comandos (rotulos habilitados na doca, abas, opcoes do mapa e ilha; numeros trocados por #): full x lite: mesmos comandos; full x auto: mesmos comandos.

## Limitacoes

- Servidor SIMULADO: despachar e recolher respondem 200 na forma de `api.ts`, mas o instantaneo nao muda depois do comando; a coerencia do servidor e das corridas e provada pelas suites de integracao da API, nao aqui.
- Sem Mapbox nem tiles (sem rede): Leaflet com tiles falhando. Sem GPU (`--disable-gpu`), CPU compartilhada de 4 vCPUs: medianas valem mais que maximos.
- `toque -> quadro pintado` e medido na pagina (ouvinte em captura + rAF + MessageChannel); nao e o INP de campo de um aparelho de loja.

Dados brutos: `docs/reviews/entregas-v3-2026-09-27/bench-final/final/cenarios/cenario-qualidade.json`.
