# Cenario `aba-oculta` da Central de Entregas (Chromium headless real)

Gerado por `scripts/bench-delivery-scenarios.mjs` (ver o cabecalho do script: o que mede e o que nao mede).

## Ambiente

- **Commit**: 033b90db5339b1075b65c54fa58e30bd5f61bb11 (arvore com mudancas nao commitadas)
- **Node**: v22.23.2
- **Sistema**: win32 10.0.26200 x64
- **CPU**: AMD Ryzen 7 5700G with Radeon Graphics × 16
- **Memoria**: 15760.3 MiB
- **Chromium**: Chrome/154.0.8037.58 (C:\Program Files\Google\Chrome\Application\chrome.exe)
- **Viewport**: 1440×900, headless, GPU solicitada: hardware (CDP no JSON)
- **Modo do mapa**: leaflet (fixture sem token Mapbox; acesso a tiles depende da rede do ambiente)
- **Build (dist/index.html)**: 2026-09-29T13:22:55.009Z
- **Execucao**: 2026-09-29T14:08:13.123Z -> 2026-09-29T14:13:23.526Z
- **Capturado em**: 2026-09-29T14:07:23.386Z

## Aba oculta por 5 min e retomada (P29)

Perfil **operacao** (60 entregas, 20 corridas). Mecanismo: outra aba ativada (Target.activateTarget) e Page.bringToFront na volta. Estado lido na pagina: oculta = `hidden`, na volta = `visible`; eventos `visibilitychange`: hidden -> visible.

| medida | valor |
| --- | --- |
| leituras de /api/delivery/* enquanto oculta | 0 |
| leituras nos 5 s apos voltar | 2 (/api/delivery/summary, /api/delivery/map-snapshot) |
| primeiro quadro apos `visibilitychange` -> visible | 31.50 ms |
| long tasks nos 5 s apos voltar | 0 (total 0.00 ms, maior — ms) |
| quadros nos 5 s apos voltar | 707 (p50 7.00 ms, p95 7.10 ms, max 132 ms) |
| motos acompanhadas / ainda no DOM na volta | 12 / 12 |
| deslocamento antes de ocultar -> 200 ms apos voltar (px, p50 / p95 / max) | 0.00 / 59.21 / 63.03 |
| deslocamento 200 ms -> 2 s apos voltar (px, p50 / p95 / max) | 0.00 / 0.45 / 1.00 |
| loops vivos do mapa (antes / durante / depois) | 1 / 1 / 1 |
| heap JS (antes / depois) | 13.3 MiB / 13.7 MiB |
| erros de runtime | 0 |

Leitura: o salto grande de ocultar para voltar e a moto ja na posicao do relogio (o tempo andou enquanto a aba dormia); o deslocamento pequeno entre 200 ms e 2 s depois de voltar mostra que ela nao "replayou" os minutos perdidos numa animacao longa.

## Limitacoes

- Servidor SIMULADO: despachar e recolher respondem 200 na forma de `api.ts`, mas o instantaneo nao muda depois do comando; a coerencia do servidor e das corridas e provada pelas suites de integracao da API, nao aqui.
- Fixture sem token Mapbox; imagens/tiles nativos nao sao interceptados pelo mock HTTP. Informe se a rede externa foi bloqueada no ambiente. Software e o padrao; hardware e opt-in. GPU efetiva, CPU e RAM estao no JSON; a flag sozinha nao comprova aceleracao.
- `toque -> proxy de feedback (rAF + canal)` e medido na pagina (ouvinte em captura + rAF + MessageChannel). E um proxy, nao uma prova de rasterizacao/apresentacao, nem INP de campo. Aceite visual exige Event Timing valido junto do estado ocupado observado e/ou trace de DrawFrame/apresentacao em ensaio separado. Campos raw afterPaintMs permanecem por compatibilidade.

Dados brutos: `C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os\docs\reviews\entregas-v4-2026-09-29\evidencias\perf-depois\lifecycle-retention-final\cenario-aba-oculta.json`.
