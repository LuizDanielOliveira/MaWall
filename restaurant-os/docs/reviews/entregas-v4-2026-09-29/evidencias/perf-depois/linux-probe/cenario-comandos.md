# Cenario `comandos` da Central de Entregas (Chromium headless real)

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
- **Build (dist/index.html)**: 2026-09-29T09:40:14.243Z
- **Execucao**: 2026-09-29T09:52:05.861Z -> 2026-09-29T09:52:28.262Z
- **Capturado em**: 2026-09-29T09:51:45.944Z

## Comandos com o mapa ocupado e rede lenta (P04, P36)

Perfil **pico** (250 entregas, 73 corridas), modo do mapa **auto**. Cada celula: 1 paginas novas; em cada uma, um despacho (linha -> planejador -> confirmar) e um recolhimento (aba Recolher -> botao do cartao). "Em movimento" = arrasto rapido solto sobre o mapa (inercia do Leaflet) + um passo de zoom imediatamente antes de CADA toque. A latencia vale para TODA resposta de `/api/delivery/*` (leituras, opcoes de rota e comandos).

Mediana / maximo, em ms, contados do `pointerdown`:

| latencia | mapa | concluidos (desp. · rec.) | despachar: toque -> quadro pintado | despachar: tela mostra 'Despachando' | despachar: planejador fecha (resposta aplicada) | recolher: toque -> quadro pintado | recolher: botao em andamento | recolher: 'Recolhido' na tela | long tasks na janela (n) | maior long task |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 ms | parado | 1/1 · 1/1 | 220 / 220 | 14.80 / 14.80 | 219 / 219 | 184 / 184 | 104 / 104 | 275 / 275 | 1.5 / 2 | 81.00 / 87.00 |
| 0 ms | em movimento | 1/1 · 1/1 | 55.80 / 55.80 | 12.90 / 12.90 | 160 / 160 | 122 / 122 | 21.60 / 21.60 | 195 / 195 | 1.5 / 2 | 66.50 / 75.00 |

Abertura do planejador (do toque em Despachar na linha):

| latencia | mapa | toque -> quadro pintado | painel visivel | rota pronta para confirmar |
| --- | --- | --- | --- | --- |
| 0 ms | parado | 163 / 163 | 163 / 163 | 187 / 187 |
| 0 ms | em movimento | 183 / 183 | 237 / 237 | 268 / 268 |

Event Timing (entradas >= 16 ms, minimo da API): 0 de 4 toques de comando geraram entrada; nenhum toque passou de 16 ms.

Falhas: nenhuma. Erros de runtime: nenhum.

## Limitacoes

- Servidor SIMULADO: despachar e recolher respondem 200 na forma de `api.ts`, mas o instantaneo nao muda depois do comando; a coerencia do servidor e das corridas e provada pelas suites de integracao da API, nao aqui.
- Sem Mapbox nem tiles (sem rede): Leaflet com tiles falhando. Software e o padrao; hardware e opt-in. GPU efetiva, CPU e RAM estao no JSON; a flag sozinha nao comprova aceleracao.
- `toque -> quadro pintado` e medido na pagina (ouvinte em captura + rAF + MessageChannel); nao e o INP de campo de um aparelho de loja.

Dados brutos: `/evidence/linux-probe/cenario-comandos.json`.
