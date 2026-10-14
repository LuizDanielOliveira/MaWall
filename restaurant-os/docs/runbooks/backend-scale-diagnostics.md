# Busca comercial, revalidação realtime e diagnóstico paginado

Recibos locais em `restaurant-os/artifacts/agency-evolution/backend/scale-implementation.json`. Estes ensaios usam PostgreSQL 16.15 descartável em WSL, Node 22.23.3 no Windows e dados sintéticos. Não são resultados de produção nem Core Web Vitals.

## Busca em português

O corpus julgado de 15 consultas cobre acentos compostos/decompostos, caixa, termos parciais, telefone com máscara em qualquer lado, SKU, descrição, categoria e estação. A base contém 3.006 produtos e 3.003 clientes, mais um produto igual em outra filial. A baseline acertou 7/15 casos; a busca normalizada acertou 15/15. A ordem comercial continua categoria.sortOrder, produto.sortOrder e nome. Não foi introduzido ranking por similaridade.

`mawall_search_fold` aplica a mesma tabela explícita de caracteres latinos/PT que `foldCommercialSearch`. As colunas geradas em Product, Category, KitchenStation e Customer são mantidas pelo PostgreSQL, inclusive para escritores antigos e atualizações diretas. Não dependem de extensão, job, reindexador externo ou escrita duplicada na aplicação. Telefones são comparados pelos dígitos somente quando a consulta tem formato de telefone; `Maria11` não vira busca pelo número 11.

A migration `20261013214000_commercial_search_fold` calcula colunas STORED nas linhas existentes. Isso reescreve as quatro tabelas e precisa de lock: a transação tem teto de espera de lock de 5 segundos e teto por statement de 60 segundos. Qualquer falha reverte a transação; o operador deve seguir o procedimento Prisma de recuperação de migration falha e dimensionar janela/volume antes de produção. Não remover as colunas enquanto versões novas ainda as consultarem.

As métricas medem cinco amostras aquecidas por consulta dos serviços reais. O p95 de cinco amostras corresponde ao maior valor observado; não é uma estimativa de cauda de produção. A correção aumenta o conjunto recuperado em oito casos; comparar tempos de consulta que antes retornava vazio com resultados enriquecidos não prova ganho de velocidade. O artefato inclui EXPLAIN ANALYZE/BUFFERS do filtro candidato de texto, sem fingir representar todos os joins e enriquecimentos do serviço. Nenhum novo índice ou pg_trgm foi escolhido com essa amostra pequena. O catálogo continua com a cardinalidade de retorno anterior; ampliar paginação pública é outra mudança de contrato.

## Autorização realtime

A baseline de 250 sockets/25 usuários fazia 250 consultas de identidade simultaneamente enfileiradas por varredura. A implementação faz 25 consultas, com até quatro promessas de banco não concluídas. Agrupa somente dentro da varredura; nenhuma autorização é reutilizada no próximo intervalo. Cada socket continua comparado com seu próprio fingerprint e prazo JWT. Revalidação de eventos recebidos, intervalo configurado e timer de expiração permanecem ativos.

Fila e consulta compartilham um orçamento de 1 segundo por varredura. Falha, identidade ausente, mudança de permissões/geração ou orçamento excedido desconectam o socket. Esse limite troca disponibilidade por segurança sob banco lento; não amplia a janela de revogação. Promessas de banco que não respondem continuam ocupando o contador global de quatro, impedindo acumular consultas órfãs a cada intervalo. Respostas tardias não reautorizam sockets.

`realtime_auth_sweep` registra totais de sockets, usuários, consultas, erros, desconexões, consultas ainda pendentes e duração, sem identidades. A integração PostgreSQL altera authVersion e comprova revogação em duas instâncias do gateway, além de rejeitar reconexão com geração antiga. O harness não usa transporte Socket.IO/Redis real; multi-host, redis failover e jitter de rede não são certificados por ele.

## Drift acima de 5.000 registros

O endpoint de diagnóstico rápido mantém seu teto e falha explicitamente quando excedido. A ferramenta de operador oferece caminho completo por páginas de até 500 IDs:

```powershell
# Na pasta restaurant-os/services/api, com DATABASE_URL autorizado para leitura.
pnpm exec tsx src/projections/projection-drift.cli.ts TENANT_ID BRANCH_ID resultado.json 500
```

A CLI valida a filial, inicia apenas o serviço de diagnóstico e não inicia HTTP, schedulers, provedores nem reparos. Retorna código 0 para CONSISTENT, 2 para diagnóstico concluído com drift/lag/reparo exigido e 1 para falha. Só grava um relatório completo após sucesso da leitura; verifique o código de saída e measuredAt para não confundir um arquivo de execução anterior com o resultado atual.

O cursor interno pagina a união lógica de IDs canônicos e projetados via FULL OUTER JOIN de duas listas limitadas. Ambos os lados têm tenant e filial explícitos; o PostgreSQL determina a mesma collation usada pelo cursor. Assim órfãos e lacunas não somem nas bordas. Todas as páginas compartilham uma transação REPEATABLE READ; não se agregam páginas HTTP de momentos diferentes.

Contagens são somadas exatamente, eventos pendentes são contados uma vez por projeção e amostras ficam limitadas ao teto solicitado. Cada página reutiliza os comparadores existentes. A transação termina em até 60 segundos (statement até 55 segundos); se não concluir, nenhum estado parcial vira certificado. Um snapshot longo pode reter versões MVCC e ocupar conexão, portanto essa execução é uma operação explícita, não polling por socket. A memória de trabalho é proporcional à página e aos grupos de itens, não ao total da filial; o artefato registra memória do processo antes/depois, sem apresentar isso como pico RSS.

O corpus PostgreSQL contém 10.006 registros canônicos e 10.007 projetados. Detecta quatro divergências, incluindo campo errado e evento de abertura ausente na última página, projeção ausente e duas órfãs. Uma segunda conexão modifica a última página durante a leitura: o relatório atual mantém o snapshot; a próxima execução encontra a mudança.

## Gates locais

```powershell
pnpm test --runTestsByPath src/projections/projection-drift.spec.ts src/projections/projection-drift.service.spec.ts src/realtime/realtime-authorization.spec.ts src/realtime/realtime.gateway.spec.ts src/products/products.service.spec.ts src/common/commercial-search.spec.ts
pnpm test:integration --runInBand --runTestsByPath src/projections/projection-drift-pagination.integration.spec.ts src/realtime/realtime-authorization.integration.spec.ts src/products/commercial-search.integration.spec.ts
```

O segundo comando exige `TEST_DATABASE_URL` descartável. Para salvar medições, definir `DRIFT_BENCHMARK_OUTPUT`, `REALTIME_BENCHMARK_OUTPUT` e `SEARCH_CORPUS_OUTPUT` com caminhos de saída locais antes de executar. Asserções de relevância, ordem e limite de consultas são obrigatórias mesmo sem essas variáveis.
