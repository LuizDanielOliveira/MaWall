# PostgreSQL: capacidade observada e decisão pendente — 22/09/2026

**Há risco real de capacidade: o volume está aproximadamente 94% ocupado. A retenção está funcionando e não há snapshots vencidos para limpar.** Este diagnóstico não autoriza expansão, exclusão de dados, alteração de TTL ou manutenção do banco.

## Identidade e limite da observação

- Projeto Railway: `e479532f-934b-48c4-a03b-e4fb52b685e2`.
- Ambiente: `production`, UUID `462e1f50-6a07-4673-8e63-d3251d91eb78`.
- Serviço PostgreSQL: `5d08db63-f5ea-4c97-b2f0-10bad1d49a7e`.
- Volume: `6e80189b-17d5-4081-a908-7e8e0946a41f`, 5.000 MB declarados.
- PostgreSQL 18.6, primário, transação de diagnóstico `READ ONLY`, timeout de 8 segundos por consulta e 2 segundos para lock.
- Somente catálogo, tamanhos físicos e agregações; nenhum payload pessoal ou financeiro foi lido. Credenciais permaneceram em memória. Nenhuma variável, privilégio, volume ou dado da aplicação foi alterado; não houve DELETE, VACUUM, REINDEX ou CHECKPOINT.

Os arquivos abaixo são evidência de diagnóstico, não atestação de GO:

- [Capacidade e métricas](postgres-capacity-readonly-2026-09-22T18-44-40-780Z.json).
- [Retenção: observação inicial preservada](postgres-retention-readonly-2026-09-22T18-48-28-174Z.json).
- [Retenção: repetição inicial preservada](postgres-retention-readonly-2026-09-22T18-49-44-761Z.json).
- [Retenção: timestamps corrigidos, versão autoritativa](postgres-retention-readonly-2026-09-22T18-50-39-925Z.json).

**Correção de interpretação dos timestamps:** nas duas observações iniciais, o driver `pg` interpretou colunas `timestamp without time zone` no fuso do Windows, deslocando a serialização em três horas. A última observação emite essas colunas como texto SQL nativo e registra `TimeZone=Etc/UTC`; ela substitui as anteriores para interpretar datas. Isso não prova clock skew no servidor. Contagens e tamanhos não foram afetados. Os arquivos anteriores não foram reescritos.

## Capacidade e frescor

A série Railway marcou **4.699.914.240 bytes às 18:43:30 UTC**, cerca de 30 segundos antes da leitura. Contra os 5.000.000.000 bytes declarados, isso representa **93,998% de ocupação e 300.085.760 bytes de margem**. A consulta `status` ainda mostrava 4.693,598208 MB e não fornecia horário próprio dessa medição; para frescor, vale a série temporal.

Na última hora observada, o crescimento líquido foi aproximadamente 3,42 MB. Em 24 horas, a série variou entre 4,626 e 4,748 GB e terminou abaixo do início. Portanto, **não há prazo de esgotamento comprovado** e não se deve extrapolar uma hora como previsão. Um ponto zero na série de uma hora foi preservado como contagem e excluído dos extremos de crescimento; ele não foi tratado como volume vazio.

Valores decimais; bytes exatos constam do JSON. As consultas e a métrica de volume ocorreram em instantes próximos, mas não em uma captura atômica:

| Componente                         |            Bytes observados | Leitura                                                      |
| ---------------------------------- | --------------------------: | ------------------------------------------------------------ |
| Todos os quatro bancos             |               4.235.820.268 | `pg_database_size`, somado                                   |
| Banco da aplicação                 |               4.212.643.519 | parte do total anterior                                      |
| Tabelas/TOAST da aplicação         |               1.087.045.632 | sem índices                                                  |
| Índices da aplicação               |               3.110.232.064 | principal concentração                                       |
| `OperationalMetricSnapshot`, total |               3.989.118.976 | 94,69% do banco da aplicação; 84,88% do volume utilizado     |
| WAL                                |                  83.886.080 | cinco arquivos, sem retenção por slots                       |
| Arquivos temporários atuais        |                           0 | `pg_ls_tmpdir`                                               |
| Diferença volume − bancos − WAL    | aproximadamente 380.207.892 | outros arquivos/metadados; não classificados individualmente |

Não há slots de replicação, `archive_mode=off` e `logging_collector=off`. A consulta ao diretório de logs retornou `58P01` (diretório indisponível); não se conclui tamanho zero para qualquer log externo. A diferença residual não foi atribuída integralmente a filesystem overhead. A Railway documenta overhead próprio de volumes, mas a coleta não o mediu separadamente. [Referência Railway](https://docs.railway.com/volumes/reference).

## Retenção e origem do crescimento

API, worker e worker-analytics expõem `RETENTION_SWEEP_ENABLED=true` e `RETENTION_PURGE_ENABLED=true`. Intervalo e lote não estão sobrescritos: o código define 24 horas e 200 linhas por tenant/classe, com passagem adicional no boot. A existência dos flags foi corroborada por **615 runs `PURGE/COMPLETED` de `OPERATIONAL_SNAPSHOT` nas últimas 24 horas**, com zero snapshots excluídos e nenhuma falha dessa classe registrada nos últimos sete dias.

A consulta de idade percorreu as 15 filiais e usou `Index Only Scan` na tabela de snapshots; a pequena tabela `Branch` foi enumerada para usar o prefixo `(tenantId, branchId)` dos índices. Resultado às 18:50 UTC:

- **Zero linhas mais antigas que o TTL de 90 dias**; corte `2026-06-24T18:50:33.914Z`.
- Registro mais antigo em `2026-07-01 08:14:57.656`, ainda dentro da política.
- **86.400 snapshots nas últimas 24 horas**, distribuídos nas 15 filiais, compatíveis com a captura padrão a cada 15 segundos por filial.
- A contagem de cerca de 4,65 milhões de linhas vivas no primeiro relatório é estimativa estatística; não foi executado COUNT integral da tabela.

Somando os 90 dias da política ao registro mais antigo, a primeira elegibilidade observada começa logo após **29/09/2026 às 08:14:57.656 UTC**, se esse registro continuar presente e a política não mudar. Trata-se da data de vencimento da amostra mais antiga, não de previsão de esgotamento do disco.

A política vigente preserva 90 dias em `services/api/src/data-retention/retention-policy.ts:312`. A captura de 15 segundos está em `services/api/src/background-jobs/background-jobs.types.ts:118`; o monitor de retenção limita cada passagem em `services/api/src/data-retention/retention.monitor.ts:74`, `:85` e `:294`.

**Não há limpeza vencida que resolva a margem atual.** Diminuir o TTL para reduzir a ocupação seria uma mudança de política e exige decisão explícita. Também há um ponto de dimensionamento futuro: 200 exclusões por tenant/classe a cada 24 horas não acompanham sequer 5.760 novas amostras diárias de uma única filial quando os dados começarem a vencer. Passagens extras por deploy não são garantia de capacidade sustentada. Esse ponto requer desenho de drenagem limitada por tempo/lote, preservando legal holds e isolamento, em uma alteração posterior à janela congelada.

## Índices e plano preparado, ainda não executado

Os três índices observados estão válidos e têm uso registrado:

| Índice de `OperationalMetricSnapshot`  |         Bytes |
| -------------------------------------- | ------------: |
| `(tenantId, branchId, capturedAt, id)` | 1.521.852.416 |
| `(tenantId, branchId, capturedAt)`     |   922.157.056 |
| Chave primária                         |   553.811.968 |

O índice curto é candidato a consolidação por ser prefixo do índice longo; ambos estão declarados em `services/api/prisma/schema.prisma:696`. Isso **não comprova bloat nem autoriza remoção imediata**: é preciso avaliar consultas reais, EXPLAIN, ordenação, custo do índice maior e regressões antes de preparar uma migration. A redução potencial de aproximadamente 922 MB corresponde apenas ao arquivo observado, não a uma promessa de economia líquida ou de melhoria de latência.

Recomendação operacional:

1. **Restabelecer folga antes de rebuilds, reindexação ou manutenção.** Uma proposta inicial de capacidade é 10 GB, que colocaria a ocupação medida perto de 47%; disponibilidade no plano e preço precisam ser conferidos antes da decisão do titular. Nenhuma expansão nem mudança de plano foi executada.
2. Depois da decisão e da folga confirmada, avaliar a consolidação do índice curto em ambiente restaurado, incluindo EXPLAIN e impacto nas consultas de histórico, último snapshot e retenção. Não há migration nova nesta janela.
3. Dimensionar a retenção para a taxa real de ingestão, com execução limitada, prova de concorrência e respeito a holds, preservando os 90 dias. Fazer o teste de carga antes da alteração: DELETE futuro gera WAL, e os 300 MB atuais não justificam acelerar a drenagem sem folga. Essa é uma pendência de engenharia operacional preparada; não uma falha das purgas já concluídas, que corretamente encontraram zero expirados. Não alterar job ou TTL na janela congelada nem apagar telemetria silenciosamente.
4. Manter a capacidade como pendência operacional explícita até haver margem suficiente e uma estratégia de crescimento sustentável. Estar respondendo agora não comprova capacidade para expansão do uso.

O PostgreSQL documenta que `max_wal_size` é um limite flexível; o valor atual de 1.024 MB não limita rigidamente o WAL à folga disponível. Também documenta que VACUUM comum normalmente reutiliza espaço sem devolvê-lo ao sistema operacional, e que VACUUM FULL exige espaço adicional e lock exclusivo. Por isso essas operações não são uma solução improvisada para os 300 MB restantes. [WAL](https://www.postgresql.org/docs/18/wal-configuration.html), [manutenção](https://www.postgresql.org/docs/18/routine-vacuuming.html).

**Decisão pendente do titular:** autorizar ou rejeitar a ampliação proposta após conferir preço/limites; aprovar separadamente qualquer alteração de política de retenção. Esta entrega apenas mediu, documentou e preparou a sequência de reparo.

## Preço conferido e limite da autorização solicitada

Em 22/09, a documentação oficial informa **US$ 0,15 por GB usado/mês** para
volumes, com cobrança proporcional por minuto. A capacidade reservada não é
cobrada integralmente só por ampliar o limite; existem metadados do filesystem
que também ocupam espaço. Ocupar 5 GB adicionais durante um mês acrescentaria
aproximadamente **US$ 0,75 de armazenamento**, antes de créditos e impostos.
[Preço](https://docs.railway.com/pricing),
[cobrança de volumes](https://docs.railway.com/volumes/reference).

A operação preparada é ampliar **somente** o volume PostgreSQL
`6e80189b-17d5-4081-a908-7e8e0946a41f`, de 5 para 10 GB, no ambiente produtivo
identificado no snapshot, sem trocar plano, réplica ou retenção. Foi solicitada
autorização específica ao titular, ainda sem resposta neste registro.
O backup nativo 254 foi restaurado e validado antes dessa proposta.

O Railway documenta live resize em planos pagos, mas a disponibilidade e o
limite devem ser confirmados na conta antes de aplicar. Se exigir mudança de
plano, a autorização limitada acima não cobre essa contratação. A CLI instalada
oferece renomear ou mudar o mount path, não resize; não foi usado `volume update`
como substituto. Nenhuma expansão ocorreu nesta consulta.
[Procedimento oficial](https://docs.railway.com/volumes#live-resizing-the-volume).
