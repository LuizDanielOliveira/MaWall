# Cenario `comandos` da Central de Entregas (Chromium headless real)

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
- **Execucao**: 2026-09-27T07:51:41.597Z -> 2026-09-27T07:55:09.117Z
- **Capturado em**: 2026-09-27T07:51:37.643Z

## Comandos com o mapa ocupado e rede lenta (P04, P36)

Perfil **pico** (250 entregas, 83 corridas). Cada celula: 3 paginas novas; em cada uma, um despacho (linha -> planejador -> confirmar) e um recolhimento (aba Recolher -> botao do cartao). "Em movimento" = arrasto rapido solto sobre o mapa (inercia do Leaflet) + um passo de zoom imediatamente antes de CADA toque. A latencia vale para TODA resposta de `/api/delivery/*` (leituras, opcoes de rota e comandos).

Mediana / maximo, em ms, contados do `pointerdown`:

| latencia | mapa | concluidos (desp. · rec.) | despachar: toque -> quadro pintado | despachar: tela mostra 'Despachando' | despachar: planejador fecha (resposta aplicada) | recolher: toque -> quadro pintado | recolher: botao em andamento | recolher: 'Recolhido' na tela | long tasks na janela (n) | maior long task |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 ms | parado | 3/3 · 3/3 | 229 / 244 | 276 / 285 | 388 / 416 | 135 / 176 | 114 / 122 | 144 / 211 | 2.5 / 9 | 98.00 / 141 |
| 0 ms | em movimento | 3/3 · 3/3 | 99.60 / 269 | 124 / 293 | 200 / 415 | 108 / 135 | 88.80 / 109 | 176 / 181 | 8.5 / 17 | 133 / 303 |
| 800 ms | parado | 3/3 · 3/3 | 186 / 234 | 234 / 265 | 998 / 1083 | 123 / 139 | 102 / 116 | 910 / 932 | 4.5 / 8 | 85.00 / 115 |
| 800 ms | em movimento | 3/3 · 3/3 | 85.30 / 108 | 99.60 / 135 | 1043 / 1076 | 118 / 122 | 98.80 / 103 | 919 / 954 | 6.5 / 12 | 117 / 222 |
| 3000 ms | parado | 3/3 · 3/3 | 165 / 247 | 197 / 290 | 3177 / 3216 | 124 / 203 | 105 / 164 | 3113 / 3193 | 4 / 7 | 78.50 / 122 |
| 3000 ms | em movimento | 3/3 · 3/3 | 87.80 / 152 | 63.20 / 151 | 3068 / 3142 | 108 / 108 | 79.90 / 87.30 | 3090 / 3096 | 6 / 10 | 117 / 129 |

Abertura do planejador (do toque em Despachar na linha):

| latencia | mapa | toque -> quadro pintado | painel visivel | rota pronta para confirmar |
| --- | --- | --- | --- | --- |
| 0 ms | parado | 131 / 144 | 113 / 126 | 139 / 213 |
| 0 ms | em movimento | 194 / 202 | 174 / 185 | 215 / 318 |
| 800 ms | parado | 164 / 169 | 134 / 151 | 936 / 952 |
| 800 ms | em movimento | 153 / 158 | 132 / 140 | 1212 / 1699 |
| 3000 ms | parado | 113 / 216 | 98.20 / 188 | 3101 / 3189 |
| 3000 ms | em movimento | 145 / 178 | 123 / 162 | 3154 / 3324 |

Event Timing (entradas >= 16 ms, minimo da API): 23 de 36 toques de comando geraram entrada; duracao mediana 152 ms (max 328), atraso de entrada mediano 30.40 ms (max 166).

Falhas: nenhuma. Erros de runtime: nenhum.

## Limitacoes

- Servidor SIMULADO: despachar e recolher respondem 200 na forma de `api.ts`, mas o instantaneo nao muda depois do comando; a coerencia do servidor e das corridas e provada pelas suites de integracao da API, nao aqui.
- Sem Mapbox nem tiles (sem rede): Leaflet com tiles falhando. Sem GPU (`--disable-gpu`), CPU compartilhada de 4 vCPUs: medianas valem mais que maximos.
- `toque -> quadro pintado` e medido na pagina (ouvinte em captura + rAF + MessageChannel); nao e o INP de campo de um aparelho de loja.

Dados brutos: `docs/reviews/entregas-v2-2026-09-26/bench/cenario-comandos.json`.
