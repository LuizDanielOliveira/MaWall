# Cenario `aba-oculta` da Central de Entregas (Chromium headless real)

Gerado por `scripts/bench-delivery-scenarios.mjs` (ver o cabecalho do script: o que mede e o que nao mede).

## Ambiente

- **Commit**: indisponivel
- **Node**: v22.23.2
- **Sistema**: linux 6.6.114.1-microsoft-standard-WSL2 x64
- **CPU**: AMD Ryzen 7 5700G with Radeon Graphics × 16
- **Memoria**: 7632.1 MiB
- **Chromium**: Chrome/154.0.8037.57 (/usr/bin/google-chrome)
- **Viewport**: 1440×900, headless, GPU solicitada: software (CDP no JSON)
- **Modo do mapa**: leaflet (sem token Mapbox; tiles indisponiveis sem rede)
- **Build (dist/index.html)**: 2026-09-29T10:01:31.253Z
- **Execucao**: 2026-09-29T10:08:18.268Z -> 2026-09-29T10:13:29.472Z
- **Capturado em**: 2026-09-29T10:07:35.125Z

## Aba oculta por 5 min e retomada (P29)

Perfil **operacao** (60 entregas, 20 corridas). Mecanismo: outra aba ativada (Target.activateTarget) e Page.bringToFront na volta. Estado lido na pagina: oculta = `hidden`, na volta = `visible`; eventos `visibilitychange`: hidden -> visible.

| medida | valor |
| --- | --- |
| leituras de /api/delivery/* enquanto oculta | 0 |
| leituras nos 5 s apos voltar | 2 (/api/delivery/summary, /api/delivery/map-snapshot) |
| primeiro quadro apos `visibilitychange` -> visible | 61.80 ms |
| long tasks nos 5 s apos voltar | 0 (total 0.00 ms, maior — ms) |
| quadros nos 5 s apos voltar | 92 (p50 50.00 ms, p95 117 ms, max 133 ms) |
| motos acompanhadas / ainda no DOM na volta | 12 / 12 |
| deslocamento antes de ocultar -> 200 ms apos voltar (px, p50 / p95 / max) | 0.00 / 59.21 / 63.03 |
| deslocamento 200 ms -> 2 s apos voltar (px, p50 / p95 / max) | 0.00 / 0.45 / 1.00 |
| loops vivos do mapa (antes / durante / depois) | 1 / 1 / 1 |
| heap JS (antes / depois) | 12.9 MiB / 12.6 MiB |
| erros de runtime | 0 |

Leitura: o salto grande de ocultar para voltar e a moto ja na posicao do relogio (o tempo andou enquanto a aba dormia); o deslocamento pequeno entre 200 ms e 2 s depois de voltar mostra que ela nao "replayou" os minutos perdidos numa animacao longa.

## Limitacoes

- Servidor SIMULADO: despachar e recolher respondem 200 na forma de `api.ts`, mas o instantaneo nao muda depois do comando; a coerencia do servidor e das corridas e provada pelas suites de integracao da API, nao aqui.
- Sem Mapbox nem tiles (sem rede): Leaflet com tiles falhando. Software e o padrao; hardware e opt-in. GPU efetiva, CPU e RAM estao no JSON; a flag sozinha nao comprova aceleracao.
- `toque -> quadro pintado` e medido na pagina (ouvinte em captura + rAF + MessageChannel); nao e o INP de campo de um aparelho de loja.

Dados brutos: `/evidence/linux-lifecycle/cenario-aba-oculta.json`.
