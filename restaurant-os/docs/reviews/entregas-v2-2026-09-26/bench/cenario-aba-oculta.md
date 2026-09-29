# Cenario `aba-oculta` da Central de Entregas (Chromium headless real)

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
- **Execucao**: 2026-09-27T08:00:15.147Z -> 2026-09-27T08:05:25.882Z
- **Capturado em**: 2026-09-27T07:51:37.643Z

## Aba oculta por 5 min e retomada (P29)

Perfil **operacao** (60 entregas, 17 corridas). Mecanismo: outra aba ativada (Target.activateTarget) e Page.bringToFront na volta. Estado lido na pagina: oculta = `hidden`, na volta = `visible`; eventos `visibilitychange`: hidden -> visible.

| medida | valor |
| --- | --- |
| leituras de /api/delivery/* enquanto oculta | 2 |
| leituras nos 5 s apos voltar | 4 (/api/delivery/summary, /api/delivery/map-snapshot, /api/delivery/sinapse/departures) |
| primeiro quadro apos `visibilitychange` -> visible | 37.20 ms |
| long tasks nos 5 s apos voltar | 0 (total 0.00 ms, maior — ms) |
| quadros nos 5 s apos voltar | 282 (p50 16.70 ms, p95 33.30 ms, max 50.10 ms) |
| motos acompanhadas / ainda no DOM na volta | 16 / 16 |
| deslocamento antes de ocultar -> 200 ms apos voltar (px, p50 / p95 / max) | 0.00 / 62.00 / 63.03 |
| deslocamento 200 ms -> 2 s apos voltar (px, p50 / p95 / max) | 0.00 / 0.25 / 1.00 |
| loops vivos do mapa (antes / durante / depois) | 1 / 1 / 1 |
| heap JS (antes / depois) | 12.7 MiB / 11.5 MiB |
| erros de runtime | 0 |

Leitura: o salto grande de ocultar para voltar e a moto ja na posicao do relogio (o tempo andou enquanto a aba dormia); o deslocamento pequeno entre 200 ms e 2 s depois de voltar mostra que ela nao "replayou" os minutos perdidos numa animacao longa.

## Limitacoes

- Servidor SIMULADO: despachar e recolher respondem 200 na forma de `api.ts`, mas o instantaneo nao muda depois do comando; a coerencia do servidor e das corridas e provada pelas suites de integracao da API, nao aqui.
- Sem Mapbox nem tiles (sem rede): Leaflet com tiles falhando. Sem GPU (`--disable-gpu`), CPU compartilhada de 4 vCPUs: medianas valem mais que maximos.
- `toque -> quadro pintado` e medido na pagina (ouvinte em captura + rAF + MessageChannel); nao e o INP de campo de um aparelho de loja.

Dados brutos: `docs/reviews/entregas-v2-2026-09-26/bench/cenario-aba-oculta.json`.
