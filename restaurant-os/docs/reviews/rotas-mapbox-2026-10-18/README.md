# Mapa de Rotas (Mapbox): carregamento e re-renderizações (18/10/2026)

Build de produção do web (`pnpm --filter @restaurant-os/web build`), servido
pelo preview comprimido do gate e aberto num Chromium headless 1194 com WebGL
por software (SwiftShader), num contêiner de 4 núcleos e 16 GB. Banco:
`scripts/bench-delivery-mapbox-load.mjs`, perfil `operacao` da fixture da
Central, 5 execuções depois de 1 aquecimento, mediana. Cada resposta de
`/api/delivery/*` atrasada em 600 ms (`--api-latency=600`).

O contêiner não alcança `api.mapbox.com`: o banco desvia esses pedidos para um
servidor local que entrega o `mapbox-gl.js`/`.css` 3.9.0 oficiais (pacote npm,
mesmo arquivo do CDN) e um estilo mínimo, sem tiles. Mede o caminho do nosso
código, não o CDN nem uma GPU de verdade.

- **desktop**: sem limitação.
- **celular**: CPU 4x mais lenta, rede "Slow 4G" (150 ms de RTT, 1,6 Mbps) e
  `navigator.deviceMemory = 4`, `hardwareConcurrency = 4`.
- **revisita**: o aparelho já abriu Rotas nesta loja antes (a lembrança
  `rd-map-engine-mapbox` no `localStorage`). No build antigo a revisita é igual
  à primeira visita.

Tempos em ms desde o início da navegação.

## Celular

| Medida | Antes | Depois (1ª visita) | Depois (revisita) |
|---|---:|---:|---:|
| Doca com cartões | 3.320 | 3.146 | 3.409 |
| Pedido do chunk do motor | 2.980 | 2.756 | 2.462 |
| Pedido do `mapbox-gl.js` | 3.803 | 3.790 | 2.645 |
| Primeiro pino no mapa | 8.195 | 8.091 | **6.945** |
| Renders do mapa até ficar pronto | 8 | 6 | 6 |
| Renders do mapa em 10 s parado | 1 | 0 | 0 |
| Renders do mapa em 5 seleções | 10 | **5** | **5** |
| Tarefas longas nos 10 s após o 1º pino | 1.880 | **1.187** | 1.404 |
| Modo do mapa no 1º pino | completo | leve | leve |
| MSAA | sim | não | não |

## Desktop

| Medida | Antes | Depois (1ª visita) | Depois (revisita) |
|---|---:|---:|---:|
| Doca com cartões | 1.385 | 1.368 | 1.328 |
| Pedido do chunk do motor | 1.318 | 1.307 | 639 |
| Pedido do `mapbox-gl.js` | 1.669 | 1.447 | 691 |
| Primeiro pino no mapa | 3.174 | **2.852** | 2.977 |
| Renders do mapa em 5 seleções | 10 | **5** | **5** |
| Tarefas longas até o 1º pino | 1.494 | 1.227 | 1.437 |

## Leitura

- A revisita no celular mostra o mapa 1,25 s antes (−15%): o SDK começa a
  baixar na montagem da tela, sem esperar os dados nem o chunk do motor.
- A doca na revisita do celular ficou em 3.256–3.708 ms contra 3.155–3.524
  antes: dentro do ruído, mas é o ponto a vigiar, porque o SDK agora disputa a
  rede com ela (o preload sai com `fetchpriority="low"` por isso).
- Na primeira visita no celular o ganho some: a rede de 1,6 Mbps é o gargalo
  e reordenar os pedidos não encurta o total. No desktop o SDK sai ~220 ms
  antes e o primeiro pino ~320 ms antes.
- Do fim do download do SDK ao pedido do estilo ainda passam ~1 s (avaliação
  do SDK e criação do contexto WebGL em software). Isso não muda com estas
  mudanças.
- Cada seleção custava 2 renders do motor (3.800 linhas); agora custa 1.
  O tempo de script das 5 seleções variou demais entre execuções para dar um
  número confiável.
- O aparelho modesto nasce no modo leve e evita a fase em que o medidor ainda
  não tinha caído para o leve: −37% de tarefas longas nos 10 s depois do mapa
  aparecer.

Os números das colunas "Depois" foram medidos com o modo leve do aparelho
modesto como ponto de partida recuperável; o código final o trata como piso
(igual ao Mac Intel). Nos primeiros 10 s os dois são idênticos, porque a
recuperação exige 20 s de janelas boas.

JSON completo: `bench-antes.json`, `bench-depois.json`, `bench-revisita.json`.
