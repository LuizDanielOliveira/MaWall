# Cenario `aba-oculta` da Central de Entregas (Chromium headless real)

Gerado por `scripts/bench-delivery-scenarios.mjs` (ver o cabecalho do script: o que mede e o que nao mede).

## Ambiente

- **Commit**: 93616ec7 (copia por `git archive`, sem `.git`; conferida arquivo por arquivo)
- **Node**: v22.23.2
- **Sistema**: linux 6.18.44-fc-v37 x64
- **CPU**: Intel(R) Xeon(R) Processor @ 2.10GHz × 4
- **Memoria**: 16095.7 MiB
- **Chromium**: Chrome/141.0.7390.37 (/opt/pw-browsers/chromium-1194/chrome-linux/chrome)
- **Viewport**: 1440×900, headless, `--disable-gpu`
- **Modo do mapa**: leaflet (sem token Mapbox; tiles indisponiveis sem rede)
- **Build (dist/index.html)**: 2026-09-28T22:05:08.644Z
- **Execucao**: 2026-09-28T22:26:49.591Z -> 2026-09-28T22:32:00.195Z
- **Capturado em**: 2026-09-28T22:26:47.156Z

## Aba oculta por 5 min e retomada (P29)

Perfil **operacao** (60 entregas, 17 corridas). Mecanismo: outra aba ativada (Target.activateTarget) e Page.bringToFront na volta. Estado lido na pagina: oculta = `hidden`, na volta = `visible`; eventos `visibilitychange`: hidden -> visible.

| medida | valor |
| --- | --- |
| leituras de /api/delivery/* enquanto oculta | 2 |
| leituras nos 5 s apos voltar | 4 (/api/delivery/summary, /api/delivery/map-snapshot, /api/delivery/sinapse/departures) |
| primeiro quadro apos `visibilitychange` -> visible | 30.00 ms |
| long tasks nos 5 s apos voltar | 0 (total 0.00 ms, maior — ms) |
| quadros nos 5 s apos voltar | 300 (p50 16.70 ms, p95 16.80 ms, max 33.40 ms) |
| motos acompanhadas / ainda no DOM na volta | 16 / 16 |
| deslocamento antes de ocultar -> 200 ms apos voltar (px, p50 / p95 / max) | 0.00 / 62.00 / 63.03 |
| deslocamento 200 ms -> 2 s apos voltar (px, p50 / p95 / max) | 0.00 / 0.25 / 1.00 |
| loops vivos do mapa (antes / durante / depois) | 1 / 1 / 1 |
| heap JS (antes / depois) | 12.7 MiB / 11.7 MiB |
| erros de runtime | 0 |

Leitura: o salto grande de ocultar para voltar e a moto ja na posicao do relogio (o tempo andou enquanto a aba dormia); o deslocamento pequeno entre 200 ms e 2 s depois de voltar mostra que ela nao "replayou" os minutos perdidos numa animacao longa.

## Limitacoes

- Servidor SIMULADO: despachar e recolher respondem 200 na forma de `api.ts`, mas o instantaneo nao muda depois do comando; a coerencia do servidor e das corridas e provada pelas suites de integracao da API, nao aqui.
- Sem Mapbox nem tiles (sem rede): Leaflet com tiles falhando. Sem GPU (`--disable-gpu`), CPU compartilhada de 4 vCPUs: medianas valem mais que maximos.
- `toque -> quadro pintado` e medido na pagina (ouvinte em captura + rAF + MessageChannel); nao e o INP de campo de um aparelho de loja.

Dados brutos: `docs/reviews/entregas-v3-2026-09-27/bench-final/antes/cenarios/cenario-aba-oculta.json`.
