# Leaflet: repetição nativa e memória de cinco minutos após a correção

Executado localmente em 2026-10-05, HEAD limpo
`86eb66933758acc465a26ef2ad4311e1e3e8c608`, Node22.23.3, Chrome154.0.8037.95.
Artefato `dist-resume-v26-leaflet-typed`, índice
`4495c58195a3bae2ccf24d0a9c98c3a544270e5679f11969d7213353e87d3ebf`;
build `resume-v26-leaflet-typed-build.json`, SHA256
`7f2b17b95d39c76dacfc59d7795882ccf040fc8eee5a5c3337d6e041344bf92d`.

## Regressão identificada

O diagnóstico anterior mostrou a árvore do mapa retida pelo handler scroll de
Leaflet no host que React Activity conserva. A correção remove esse registro
do host possuído depois de map.remove. Os testes com Leaflet/React reais
distinguem o controle antigo (0/6) da correção (6/6), sem manter o mapa vivo.

O recibo `memory-retention-v2-hYlIIR/receipt.json`, SHA256
`a4c004d562d25ad26b5e583251d415a98ef46535fd319f00f60cf1d490b27fd7`,
registrou 40 censos/3 voltas completas, sem ação ausente, erros ou falha de
cleanup. Depois de GC, cada volta teve 3971 nós e 700 listeners. A inspeção
nativa final registrou zero árvores destacadas. Chrome saiu naturalmente0;
inputs/artefato preservados. `retentionRegression.status=PASS` tem esse escopo,
não significa ausência universal de vazamento.

## Bancada oficial, sem o censo/heap snapshot diagnóstico

As duas execuções usaram `run-smoothness.mjs`, SHA256
`4d9281cf03b57e64a2669de6b5d20f247a02d5ec676e53220e2ef47c114f4362`,
fonte oficial `90454049a2fcfe1c879984e203428edb396804f6e2a5ca6410eff793021a700d`,
fonte gerada `f6d63d96ca65e5de5c6eab6e996483fdc1abf7caaf8d023ab3793d9763c473b1`.
Somente a fase memory, 5min, CPU4, MacIntel, claro, 1792×1120/DPR2,
warm0, settle8000ms, mesma navegação/ações canônicas. Cada run foi isolada
pela trava compartilhada e teve exit0. Nenhuma fonte de produto foi alterada.

| Modo | Voltas | Nós em todas | Listeners em todas | Heap inicial→final | Crescimento | Limite |
|---|---:|---:|---:|---:|---:|---:|
| Normal | 7 | 3971 | 700 | 13,7→15,3MB | 11,7% | ≤20%: PASS |
| Leve | 7 | 3971 | 700 | 13,7→15,3MB | 11,7% | ≤20%: PASS |

Recibos e logs originais:

- `smoothness-v26-memory-full-run1.json`, SHA256
  `a3ade2870b1eb6660a8216e7f06f706ce92fd6a71a1f59e63e710a79b13d0523`;
  log de mesmo prefixo.
- `smoothness-v26-memory-lite-run1.json`, SHA256
  `db4071ac86d5493ae3e6b966705179e8aa4ac29d95610b500e071e164b7645f4`;
  log de mesmo prefixo.

Antes, na bancada a60 de ambos os modos, os contadores aumentavam22 por volta
(3993/722 até4125/854). Esses resultados antigos permanecem preservados.
O heap inicial→final não caiu; o ganho comprovado é a eliminação desse
acúmulo repetitivo de nós/listeners do mapa, com memória dentro do orçamento.

Windows/Chromium com perfil CPU4 é aproximação; não certifica Mac, Radeon ou
Brave físico. Não foram medidas aqui latência, tema, fluidez de rolagem ou
instaladores. O texto genérico do CLI “todos os orçamentos” vale apenas para
a única fase selecionada. Os FAILs anteriores de tema/navegação continuam
abertos até uma nova medição pertinente.
