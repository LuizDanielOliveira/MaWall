# Cenario `qualidade` da Central de Entregas (Chromium headless real)

Gerado por `scripts/bench-delivery-scenarios.mjs` (ver o cabecalho do script: o que mede e o que nao mede).

## Ambiente

- **Commit**: indisponivel
- **Node**: v22.23.2
- **Sistema**: linux 6.6.114.1-microsoft-standard-WSL2 x64
- **CPU**: AMD Ryzen 7 5700G with Radeon Graphics × 16
- **Memoria**: 7632.1 MiB
- **Chromium**: Chrome/154.0.8037.57 (/usr/bin/google-chrome)
- **Viewport**: 1440×900, headless, GPU solicitada: software (CDP no JSON)
- **Modo do mapa**: leaflet (fixture sem token Mapbox; acesso a tiles depende da rede do ambiente)
- **Build (dist/index.html)**: 2026-09-29T15:28:28.093Z
- **Execucao**: 2026-09-29T16:43:38.199Z -> 2026-09-29T16:49:12.986Z
- **Capturado em**: 2026-09-29T16:43:33.379Z

## Completo x Leve x Automatico (P28)

Perfil **pico** (250 entregas, 73 corridas), o mesmo roteiro do bench da doca (10 s parado; rolar, 5 selecoes, 8 teclas, pan + zoom) com `rd-map-quality` fixado antes da app. Mediana / maximo entre execucoes. Cada modo descarta 1 aquecimentos, registrados separadamente.

| modo | parado: rAF p95 (ms) | gestos: long tasks (n) | gestos: long tasks total (ms) | gestos: maior long task (ms) | gestos: rAF p95 (ms) | gestos: rAF max (ms) | lastQuality | marcadores ricos | comandos habilitados | erros |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| full | 16.71 / 16.80 | 0 / 0 | 0.00 / 0.00 | — | 16.80 / 16.80 | 33.40 / 50.10 | full | 12 / 12 | 141 / 141 | 0 |
| lite | 16.80 / 16.80 | 0 / 0 | 0.00 / 0.00 | — | 16.80 / 16.80 | 33.40 / 50.10 | lite | 12 / 12 | 141 / 141 | 0 |
| auto | 16.70 / 16.80 | 0 / 0 | 0.00 / 0.00 | — | 16.80 / 16.80 | 33.40 / 66.70 | full | 12 / 12 | 141 / 141 | 0 |

Comandos (rotulos habilitados na doca, abas, opcoes do mapa e ilha; numeros trocados por #): full x lite: mesmos comandos; full x auto: mesmos comandos.

## Limitacoes

- Servidor SIMULADO: despachar e recolher respondem 200 na forma de `api.ts`, mas o instantaneo nao muda depois do comando; a coerencia do servidor e das corridas e provada pelas suites de integracao da API, nao aqui.
- Fixture sem token Mapbox; imagens/tiles nativos nao sao interceptados pelo mock HTTP. Informe se a rede externa foi bloqueada no ambiente. Software e o padrao; hardware e opt-in. GPU efetiva, CPU e RAM estao no JSON; a flag sozinha nao comprova aceleracao.
- `toque -> proxy de feedback (rAF + canal)` e medido na pagina (ouvinte em captura + rAF + MessageChannel). E um proxy, nao uma prova de rasterizacao/apresentacao, nem INP de campo. Aceite visual exige Event Timing valido junto do estado ocupado observado e/ou trace de DrawFrame/apresentacao em ensaio separado. Campos raw afterPaintMs permanecem por compatibilidade.

Dados brutos: `/evidence/perf-depois/linux-controlado-final/qualidade/cenario-qualidade.json`.
