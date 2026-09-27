# Cenario `qualidade` da Central de Entregas (Chromium headless real)

Gerado por `scripts/bench-delivery-scenarios.mjs` (ver o cabecalho do script: o que mede e o que nao mede).

## Ambiente

- **Commit**: c01b78923a6e7ab2bf9c09d9acb0b1a1e2c01476
- **Node**: v22.22.2
- **Sistema**: linux 6.18.44-fc-v37 x64
- **CPU**: Intel(R) Xeon(R) Processor @ 2.80GHz × 4
- **Memoria**: 16095.7 MiB
- **Chromium**: Chrome/141.0.7390.37 (/opt/pw-browsers/chromium-1194/chrome-linux/chrome)
- **Viewport**: 1440×900, headless, `--disable-gpu`
- **Modo do mapa**: leaflet (sem token Mapbox; tiles indisponiveis sem rede)
- **Build (dist/index.html)**: 2026-09-27T07:50:49.472Z
- **Execucao**: 2026-09-27T07:56:51.486Z -> 2026-09-27T08:00:15.131Z
- **Capturado em**: 2026-09-27T07:51:37.643Z

## Completo x Leve x Automatico (P28)

Perfil **pico** (250 entregas, 83 corridas), o mesmo roteiro do bench da doca (10 s parado; rolar, 5 selecoes, 8 teclas, pan + zoom) com `rd-map-quality` fixado antes da app. Mediana / maximo entre execucoes.

| modo | parado: rAF p95 (ms) | gestos: long tasks (n) | gestos: long tasks total (ms) | gestos: maior long task (ms) | gestos: rAF p95 (ms) | gestos: rAF max (ms) | lastQuality | marcadores ricos | comandos habilitados | erros |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| full | 33.40 / 33.40 | 13 / 14 | 1541 / 1573 | 243 / 367 | 84.13 / 99.97 | 333 / 367 | full | 12 / 12 | 206 / 206 | 0 |
| lite | 33.30 / 33.30 | 12 / 12 | 1233 / 1251 | 286 / 299 | 83.26 / 99.90 | 283 / 383 | lite | 12 / 12 | 206 / 206 | 0 |
| auto | 33.40 / 33.40 | 16 / 16 | 1764 / 1827 | 315 / 323 | 99.07 / 117 | 367 / 417 | full | 12 / 12 | 206 / 206 | 0 |

Comandos (rotulos habilitados na doca, abas, opcoes do mapa e ilha; numeros trocados por #): full x lite: mesmos comandos; full x auto: mesmos comandos.

## Limitacoes

- Servidor SIMULADO: despachar e recolher respondem 200 na forma de `api.ts`, mas o instantaneo nao muda depois do comando; a coerencia do servidor e das corridas e provada pelas suites de integracao da API, nao aqui.
- Sem Mapbox nem tiles (sem rede): Leaflet com tiles falhando. Sem GPU (`--disable-gpu`), CPU compartilhada de 4 vCPUs: medianas valem mais que maximos.
- `toque -> quadro pintado` e medido na pagina (ouvinte em captura + rAF + MessageChannel); nao e o INP de campo de um aparelho de loja.

Dados brutos: `docs/reviews/entregas-v2-2026-09-26/bench/cenario-qualidade.json`.
