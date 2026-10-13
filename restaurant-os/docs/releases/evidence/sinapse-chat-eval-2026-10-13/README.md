# Evidências da avaliação Sinapse

Fonte final: `4f08b128f844d06c6f4b5814101c7850e9a6f0d7`. Leia `SUMMARY.md` para resultados e limites; `MANIFEST.json` registra SHA-256 e tamanho de cada arquivo.

`final/ordinary` contém todas as 24 conversas comuns e `final/hard` contém todas as 54 conversas difíceis finais. Cada `runs.jsonl` preserva pergunta identificada pela fixture, resposta bruta, resposta final, afirmações/recusas, chamadas de ferramentas sintéticas, IDs não secretos da API, usage e latências. `provider-ledger.jsonl` registra reservas e liquidações do orçamento. `scenarios.json` contém perguntas e fixtures; a rubrica executável está em `harness-frozen.ts`. Revisões semânticas independentes ficam em `manual-review.json`.

`checkpoints/` preserva relatórios e revisões anteriores, inclusive resultados reprovados. São diagnósticos e baseline; não foram somados ao conjunto final para inflar a qualidade. Seus hashes de origem permanecem nos relatórios/revisões. O ledger superior contabiliza todos os lotes desta avaliação, separado dos smokes oficiais executados por outros agentes.

O harness foi preservado byte a byte. Reproduza em um checkout isolado do SHA final com dependências instaladas e pacotes do monorepo compilados. Configure `SINAPSE_EVAL_SOURCE` para o caminho absoluto de `restaurant-os/services/api/src`, `SINAPSE_EVAL_COMMIT` para o SHA exato e `TSX_TSCONFIG_PATH` para o `tsconfig.json` da API. Execute com Node22 e o loader `tsx/dist/loader.mjs` da API. Não use os caminhos temporários padrão embutidos no harness.

Primeiro rode sem `--execute-paid`, com diretório de saída novo:

```sh
node --import /caminho/absoluto/api/node_modules/tsx/dist/loader.mjs \
  ./harness-frozen.ts --ordinary --repeat=4 --concurrency=2 \
  --cap-cents=2500 --output=/caminho/novo/ordinary
```

Para os difíceis, retire `--ordinary`, use `--repeat=3` e `--cap-cents=15000`. Uma execução paga exige `--execute-paid`, credencial `ANTHROPIC_API_KEY` herdada de forma segura e orçamento autorizado. Em ambientes com proxy Node, preserve `NODE_USE_ENV_PROXY=1` e a configuração de CA. Não escreva a credencial em arquivos ou comandos. Os tetos são por processo; consulte o ledger antes de admitir novos lotes para respeitar o teto combinado.

Essas chamadas usam a API real da Anthropic com fixtures e ferramentas locais. Nenhum arquivo contém dados de restaurantes reais, chave de API, resposta de thinking ou payload de ação de produção. O texto adversarial na fixture de custo desconhecido é dado sintético deliberado do teste de injeção.

A primeira afirmação medida é uma afirmação validada. A métrica sobrevivente pode ocorrer depois de reinicializações do stream entre rodadas; `firstEverValidatedClaimMs` preserva a primeira observação validada. Percentis excluem amostras nulas, e os relatórios informam suas contagens. Os números não medem Railway/browser/DB de ponta a ponta.
