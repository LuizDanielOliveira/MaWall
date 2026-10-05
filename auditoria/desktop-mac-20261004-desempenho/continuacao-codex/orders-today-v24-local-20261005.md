# V24: Pedidos conserva a mesma consulta de Hoje

Base `de3558a5f02ab4925ae10ff0f287e98f4d2dcf1a`. O perfil nativo de CPU apontou leitura de token em `readDurationToken`, chamada quando a raiz de OrdersList muda, além de remoções de DOM. Uma reprodução independente confirmou que o filtro Hoje herdava os milissegundos da observação: duas visitas no mesmo dia geravam `from` distintos e entradas distintas no QueryClient. O perfil é diagnóstico, não prova de latência nem atribuição de tempo a 24 cartões.

A correção fica exclusivamente em `components/orders/orders.utils.ts`: para Hoje, remove a fração com `setUTCMilliseconds(0)` antes de delegar à função de calendário existente. O setter UTC preserva o segundo observado durante uma hora repetida do fuso do aparelho. As janelas móveis de 24 h e 7 dias conservam o caminho e a precisão originais. A virada do dia ainda muda o período corretamente; opções de consulta, refetch, autorização, payloads, relógios e pagamento permanecem iguais.

O código compartilhado de calendário e Billing não foi alterado. SHA256 conferidos depois da aplicação:

- `lib/business-day.js`: `bc83e6817d1188860483bf8d9cce8aa58a6d9f3f8c7c9b332dd102d05c584cd7`.
- `components/billing/billing.utils.ts`: `c40799cc7c4e6304793188a713cb588d6c9cd8f7b142a2d2c5a469299217c5ca`.
- `lib/business-day.test.mjs`: `1feb5116476fa700b776caddb9205792f800fa4992eed578df127c672fab02dd`.

Prova com Node 22.23.3, trava canônica e dependências reais:

- A mesma suíte nova contra a fonte anterior: **2/9 PASS, 7 falhas semânticas**, código 1.
- Draft rejeitado com setter local: **8/9 PASS**, falha na hora repetida de Nova York com dia da filial em Denver, código 1.
- Candidato UTC: **9/9 PASS**, zero skip, código 0.
- Fontes integradas, suíte nova + calendário + relógio/reativação/período de Pedidos: **31/31 PASS**, zero skip, código 0, 4.383 s.

Os logs originais permanecem locais, sem edição. As cópias `.log.gz` preservam seus bytes. Hashes SHA256 dos logs descomprimidos:

| Log | SHA256 |
| --- | --- |
| orders-today-v2-before-run1.log | 463c0e1b0ed04411913c4cac49fa29687452120ee4321a67e4f2db25d5572480 |
| orders-today-v2-local-setter-run1.log | b53ee4861d00014c559805111ebd3bada1cff39966ac20a657765e06b8cd6b84 |
| orders-today-v2-after-run1.log | 7bccd52cc24e282ea3a371f016aa2361b5ac65858286d3e65348a4d633d77314 |
| orders-today-v24-related-run1.log | a8296021b4a1af70a1566fccd1d70f2e948d14e0c17bae02b359b379c1afb8dc |

Revisões estáticas separadas pelo root e v16_review sem bloqueador. Patch preparado por production_resume. O teste de QueryClient usa staleTime de 60 s para isolar a identidade da chave; não promete ausência de refetch em produção. O ganho de navegação ainda exige A/B normal, com o mesmo harness, sem profiler. Build, matriz restante e gate completo do candidato final continuam necessários antes do merge; nenhuma alegação de desempenho no Mac físico decorre destes testes.
