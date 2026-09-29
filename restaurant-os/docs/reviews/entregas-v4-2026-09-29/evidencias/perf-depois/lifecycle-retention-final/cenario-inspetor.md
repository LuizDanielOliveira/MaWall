# Cenario `inspetor` da Central de Entregas (Chromium headless real)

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
- **Execucao**: 2026-09-29T14:07:26.047Z -> 2026-09-29T14:08:13.116Z
- **Capturado em**: 2026-09-29T14:07:23.386Z

## Inspetor e doca abertos repetidamente (P21)

Perfil **operacao** (60 entregas, 20 corridas), vista "Na rua". Por execucao: 20 ciclos abrir (botao "..." do cartao, alternando cartoes) / fechar (Escape) do inspetor, depois 20 ciclos Saidas <-> Na rua (desmonta e remonta os cartoes). Contadores apos `HeapProfiler.collectGarbage`: antes -> depois do inspetor -> depois das abas.

O JSON compara o estado canonico de DOM antes/depois: aba, busca, ids ordenados das corridas, inspetor fechado, quantidade de mapas e overflow do body. Foco e tempos seguem medidos separadamente; o relogio de negocio nao e congelado.

| execucao | campos alterados apos inspetor | campos alterados apos abas |
| --- | --- | --- |
| 1 | nenhum | nenhum |

| execucao | ciclos ok | abrir (ms, med / max) | fechar (ms, med / max) | foco volta ao gatilho | heap JS | nos DOM | ouvintes JS | documentos | erros |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 20/20 | 22.00 / 36.20 | 6.65 / 12.50 | 20/20 | 13.9 MiB -> 14.4 MiB -> 14.1 MiB | 1857 -> 1886 -> 2137 | 705 -> 714 -> 724 | 1 -> 1 | 0 |

Thread principal nos 20 ciclos do inspetor (`Performance.getMetrics`, do primeiro toque ao ultimo Escape; inclui as sondas do benchmark, entao e um teto). Layout thrashing apareceria como dezenas de layouts por ciclo; "tela branca" e a pagina ou os cartoes sumirem depois de fechar.

| execucao | layouts (por ciclo) | recalculos de estilo (por ciclo) | layout (ms) | estilo (ms) | script (ms) | tela branca | foco fora do gatilho | gatilho trocado (o mesmo cartao) / cartao saiu |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 116 (5.8) | 2009 (100.5) | 55.85 | 847 | 505 | 0/20 | — | 0 / 0 |

## Limitacoes

- Servidor SIMULADO: despachar e recolher respondem 200 na forma de `api.ts`, mas o instantaneo nao muda depois do comando; a coerencia do servidor e das corridas e provada pelas suites de integracao da API, nao aqui.
- Fixture sem token Mapbox; imagens/tiles nativos nao sao interceptados pelo mock HTTP. Informe se a rede externa foi bloqueada no ambiente. Software e o padrao; hardware e opt-in. GPU efetiva, CPU e RAM estao no JSON; a flag sozinha nao comprova aceleracao.
- `toque -> proxy de feedback (rAF + canal)` e medido na pagina (ouvinte em captura + rAF + MessageChannel). E um proxy, nao uma prova de rasterizacao/apresentacao, nem INP de campo. Aceite visual exige Event Timing valido junto do estado ocupado observado e/ou trace de DrawFrame/apresentacao em ensaio separado. Campos raw afterPaintMs permanecem por compatibilidade.

Dados brutos: `C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os\docs\reviews\entregas-v4-2026-09-29\evidencias\perf-depois\lifecycle-retention-final\cenario-inspetor.json`.
