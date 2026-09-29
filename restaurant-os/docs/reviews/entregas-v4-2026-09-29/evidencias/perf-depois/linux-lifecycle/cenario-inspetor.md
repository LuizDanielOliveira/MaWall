# Cenario `inspetor` da Central de Entregas (Chromium headless real)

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
- **Execucao**: 2026-09-29T10:07:42.069Z -> 2026-09-29T10:08:18.225Z
- **Capturado em**: 2026-09-29T10:07:35.125Z

## Inspetor e doca abertos repetidamente (P21)

Perfil **operacao** (60 entregas, 20 corridas), vista "Na rua". Por execucao: 20 ciclos abrir (botao "..." do cartao, alternando cartoes) / fechar (Escape) do inspetor, depois 20 ciclos Saidas <-> Na rua (desmonta e remonta os cartoes). Contadores apos `HeapProfiler.collectGarbage`: antes -> depois do inspetor -> depois das abas.

O JSON compara o estado canonico de DOM antes/depois: aba, busca, ids ordenados das corridas, inspetor fechado, quantidade de mapas e overflow do body. Foco e tempos seguem medidos separadamente; o relogio de negocio nao e congelado.

| execucao | campos alterados apos inspetor | campos alterados apos abas |
| --- | --- | --- |
| 1 | nenhum | nenhum |

| execucao | ciclos ok | abrir (ms, med / max) | fechar (ms, med / max) | foco volta ao gatilho | heap JS | nos DOM | ouvintes JS | documentos | erros |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 20/20 | 59.95 / 351 | 15.60 / 32.60 | 20/20 | 12.9 MiB -> 14.1 MiB -> 14.1 MiB | 1761 -> 1760 -> 2027 | 684 -> 690 -> 703 | 1 -> 1 | 0 |

Thread principal nos 20 ciclos do inspetor (`Performance.getMetrics`, do primeiro toque ao ultimo Escape; inclui as sondas do benchmark, entao e um teto). Layout thrashing apareceria como dezenas de layouts por ciclo; "tela branca" e a pagina ou os cartoes sumirem depois de fechar.

| execucao | layouts (por ciclo) | recalculos de estilo (por ciclo) | layout (ms) | estilo (ms) | script (ms) | tela branca | foco fora do gatilho | gatilho trocado (o mesmo cartao) / cartao saiu |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 85 (4.3) | 495 (24.8) | 171 | 665 | 1188 | 0/20 | — | 0 / 0 |

## Limitacoes

- Servidor SIMULADO: despachar e recolher respondem 200 na forma de `api.ts`, mas o instantaneo nao muda depois do comando; a coerencia do servidor e das corridas e provada pelas suites de integracao da API, nao aqui.
- Sem Mapbox nem tiles (sem rede): Leaflet com tiles falhando. Software e o padrao; hardware e opt-in. GPU efetiva, CPU e RAM estao no JSON; a flag sozinha nao comprova aceleracao.
- `toque -> quadro pintado` e medido na pagina (ouvinte em captura + rAF + MessageChannel); nao e o INP de campo de um aparelho de loja.

Dados brutos: `/evidence/linux-lifecycle/cenario-inspetor.json`.
