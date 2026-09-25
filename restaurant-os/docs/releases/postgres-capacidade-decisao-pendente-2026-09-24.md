# PostgreSQL de produção a 94,7% — decisão pendente do dono

**24/09/2026.** Memorando para o Luiz escolher. **Nada aqui foi executado em
produção.** Toda ação que escreve no banco ou muda o plano da Railway espera o
"pode" dele, passo a passo. Os números vêm só de evidências já versionadas em
`docs/releases/evidence/`; cada um cita a fonte.

---

## 1. Onde estamos

| Instante (UTC) | Usado | % de 5.000 MB | Fonte |
|---|---:|---:|---|
| 22/09 18:43 | 4.699,9 MB | 94,00 | `evidence/postgres-capacity-readonly-2026-09-22T18-44-40-780Z.json` (série 1 h) |
| 23/09 02:25 | 4.723,6 MB | 94,47 | `evidence/postgres-capacity-readonly-2026-09-23T02-25-27-552Z.json` |
| 23/09 08:57 | 4.735,2 MB | 94,70 | `evidence/railway-inventory-go-onboarding-2026-09-23.json` (`status`) |
| **23/09 19:10** | **4.737,3 MB** | **94,75** | `evidence/railway-inventory-close-five-2026-09-23.json` (`status`) |

A leitura das 19:10 é a mais nova do repositório; nenhum documento a citava.
Margem: **~263 MB**. O campo `status` da Railway pode atrasar horas em relação
à série de métricas. Pior: o uso do volume oscila 100 MB ou mais (em 21/09 caiu
120 MB em três horas, logo depois de um autovacuum). Por isso o limite prático
fica **abaixo** de 100%: o WAL pode crescer até ~1 GB durante escrita em massa,
autovacuum ou criação de índice.

**Quem ocupa:** `OperationalMetricSnapshot` tem 4,01 GB de 4,24 GB do banco da
aplicação (94,7%): 0,99 GB de heap e **3,02 GB de índices**
(`postgres-capacity-readonly-2026-09-23T02-25-27-552Z.json`). Os índices medidos
às 02:52 de 23/09 (`postgres-metrics-storage-readonly-2026-09-23T02-52-40-999Z.json`):

| Índice | Tamanho |
|---|---:|
| `..._tenantId_branchId_capturedAt_id_idx` (longo) | 1.532 MB |
| `..._tenantId_branchId_capturedAt_idx` (curto, prefixo do longo) | **928 MB** |
| `_pkey` | 557 MB |

## 2. O ritmo depois do #318

O #318 (publicado em 23/09 às 05:46 UTC) passou a gravar uma linha por filial
só quando algo muda ou a cada 5 minutos, em vez de a cada 15 segundos.

| | Linhas/dia (15 filiais) | Crescimento do volume |
|---|---:|---:|
| antes do #318 | 86.400 | **77,3 MB/dia** (medido na série) |
| depois do #318, piso | 4.320 | **~5–6 MB/dia** (indício) |

O "depois" é **indício, não medição**: vem de duas leituras de `status`
(+0,77 MB em 3,2 h; +2,06 MB em 10,2 h), cerca de 885 B por linha nova mais
~1,9 MB/dia das outras tabelas. Uma leitura nova (seção 5) confirma ou desmente.

| Cenário, a partir da margem das 19:10 de 23/09 | 98% | 100% |
|---|---|---|
| ritmo antigo (77 MB/dia) | ~25/09 | ~27/09 |
| ritmo novo, alto (7,2 MB/dia) | ~16/10 | ~30/10 |
| ritmo novo, médio (5,7 MB/dia) | ~22/10 | ~08/11 |
| ritmo novo, baixo (4,8 MB/dia) | ~27/10 | ~17/11 |

**O espaço antigo não volta sozinho.** A primeira linha vence o TTL de 90 dias
em **29/09 às 08:14:57 UTC**. Mesmo assim, a retenção apaga no máximo
~9.000 linhas/dia (3 processos × 200 por tenant × 15 tenants), cerca de
7,7 MB/dia. Esse espaço fica reaproveitável para a própria tabela só depois de
um VACUUM, e **nunca volta ao volume**. Pelos limiares padrão do PostgreSQL, o
autovacuum dessa tabela só dispararia daqui a ~100 dias nesse ritmo de
exclusão. Os parâmetros reais de produção não estão na evidência; a consulta Q4
os lê.

Banco cheio = pedido, pagamento e caixa param.

## 3. As quatro saídas

### Saída 1 — Plano Pro (10 GB)

- **Ganho:** +5.000 MB; ocupação vai para ~47%.
- **Custo:** mínimo de US$ 20/mês (com US$ 20 de uso incluídos). A fatura atual não está no repositório, então o custo incremental real é desconhecido.
- **Risco:** baixo. Mas não resolve o crescimento nem devolve espaço. O redimensionamento com o banco no ar não foi confirmado nesta conta.
- **Volta atrás?** O plano volta ao Hobby, mas encolher o volume para 5 GB não foi verificado: trate como irreversível sem migrar os dados.
- **Como:** na Railway, Upgrade to Pro, e depois no volume `postgres-volume`, 10 GB. Não há SQL.
- Você já recusou uma vez ("manter Hobby por enquanto").

### Saída 2 — Remover o índice curto

- **Ganho:** ~928 MB devolvidos ao sistema de arquivos na hora. O volume cai para **~3.810 MB (~76%)**, e cada linha nova passa a custar ~684 B em vez de ~885.
- **Custo:** US$ 0.
- **Risco:** médio-baixo. O drill local (`evidence/operational-index-local-2026-09-23.json`, 600 mil linhas sintéticas) mediu:
  - o lote de retenção por tenant foi de 73,0 para 109,9 ms (passou a seq scan);
  - a estatística por tenant melhorou (135 → 67 ms);
  - **as outras consultas não ficaram "iguais ou melhores", como dizia o roteiro de 24/09:** ficaram de 13% a 29% mais lentas. Na escala absoluta a diferença é de dezenas de microssegundos (ex.: `history50` 0,032 → 0,041 ms), provavelmente ruído, mas o registro fica correto.

  Em produção a tabela é bem maior; meça de novo depois.
- **Volta atrás?** Sim, com `CREATE INDEX CONCURRENTLY`, mas isso exige ~0,5 a 0,9 GB livres, mais WAL.
- **Como:** `psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f docs/releases/evidence/operational-index-consolidation-candidate-2026-09-23.sql`. O script roda em autocommit, confere a definição e as dependências e faz `DROP INDEX CONCURRENTLY IF EXISTS`. Fora da janela do backup (o `pg_dump` terminou às 06:20 UTC em 23/09).
- **Depois:** um PR que tira o índice do `schema.prisma` (linha 696) e cria uma migration de uma instrução só com o mesmo `DROP INDEX CONCURRENTLY IF EXISTS`. Ela vira no-op se o DROP já tiver rodado. **Esse PR não existe ainda, de propósito:** uma migration mesclada antes do seu "pode" apagaria o índice no próximo deploy.
- **Atualização de 25/09:** o PR está preparado, em rascunho, no ramo `claude/banco-remove-indice-curto`: migration `20260925140000_operational_snapshot_drop_short_index` e teste de contrato. Continua valendo a regra acima: ele só entra com o seu "pode". Com o "pode", há dois caminhos. Ou roda o script de 23/09 antes e a migration vira no-op, ou o próprio merge apaga o índice no deploy seguinte, sem ninguém precisar de acesso ao banco.

### Saída 3 — Encurtar o TTL de `OPERATIONAL_SNAPSHOT` (hoje 90 dias)

- **Ganho estimado:**
  - TTL de 30 dias: ~2,2 M linhas elegíveis (~1,9 GB);
  - TTL de 14 dias: ~3,6 M (~3,1 GB).

  Esse espaço volta **para a tabela**, não para o volume. Para devolver ao volume é preciso `REINDEX CONCURRENTLY` no índice longo e na pk (~1,3–1,7 GB estimados) e/ou `VACUUM FULL`, que trava a tabela.
- **Custo:** US$ 0, mais mudança de código (`retention-policy.ts`, só a classe OMS; o resumo de uso do iFood continua em 90 dias por exigência do parceiro) e deploy.
- **Risco:** médio-alto.
  - É apagar dados, e o motivo declarado dos 90 dias é "baseline do piloto".
  - A exclusão gera WAL.
  - **Com 263 MB de margem, só é seguro depois da Saída 1 ou da 2.**
- **Volta atrás?** As linhas só voltam por restore de backup.
- **Como:** o motor de retenção atual levaria meses (200 linhas por passagem). É preciso uma drenagem dedicada em lotes, com orçamento de tempo e de WAL, respeitando legal holds, e depois um VACUUM com freio. **O script dessa drenagem ainda não foi escrito nem ensaiado:** só se escreve depois de você escolher o TTL, e só roda depois de passar num drill local igual ao do índice.

### Saída 4 — Combinação (recomendada)

1. **Leitura nova, só leitura** (seção 5).
2. **Saída 2**: volume para ~76%, custo zero, reversível, e dá a folga de WAL de que todo o resto precisa.
3. A partir de 29/09, fazer a retenção de 90 dias reaproveitar espaço. Isto é DDL, também pede "pode", e é reversível:
   ```sql
   ALTER TABLE "OperationalMetricSnapshot"
     SET (autovacuum_vacuum_scale_factor = 0, autovacuum_vacuum_threshold = 20000, vacuum_index_cleanup = on);
   -- reverter:
   ALTER TABLE "OperationalMetricSnapshot"
     RESET (autovacuum_vacuum_scale_factor, autovacuum_vacuum_threshold, vacuum_index_cleanup);
   ```
   Assim a tabela para de crescer à medida que cada tenant passa a ter linhas vencidas. Estimativa, não prova: o fôlego vai para ~2027.
4. Saída 3, só se você quiser.
5. Saída 1 como seguro, se o uso comercial crescer.

**Não drene baixando `RETENTION_SWEEP_INTERVAL_MS`.** Cada passagem grava ~45
`DataRetentionRun` e ~45 `AuditLog`; com intervalo de 10 minutos isso daria
~60 MB/dia só de registro.

## 4. Relação com a DLQ

Os 71.042 envelopes da DLQ do Redis ficam para depois desta decisão. Descartá-los
de uma vez gera mais de 142 mil linhas de journal/auditoria justamente no banco
quase cheio. O plano é fazer em lotes limitados, medindo o espaço antes e
depois, com a sua autorização.

## 5. Medição nova (só leitura)

As consultas estão em
`docs/releases/evidence/postgres-capacity-readonly-queries-2026-09-24.sql`.
Tudo roda dentro de `BEGIN TRANSACTION READ ONLY` com `statement_timeout`
curto e termina em `ROLLBACK`. Quem executa é você, ou quem você autorizar.
Nenhuma credencial de produção passa por esta sessão.

Em 24/09 o arquivo inteiro rodou com `ON_ERROR_STOP=1` num PostgreSQL 16 local,
com as 256 migrations aplicadas e sem dados: zero erro. O `ALTER TABLE` do
passo 3 e a reversão dele também rodaram lá, e o `reloptions` foi conferido nos
dois sentidos. Em produção nada rodou.

## 6. O que não se sabe

- Nenhuma medição depois de 23/09 às 19:10 UTC.
- O ritmo real pós-#318 (o que existe é indício).
- A distribuição de linhas por dia antes de 22/09.
- Quantas filiais existem por tenant em produção.
- Os parâmetros de autovacuum e `wal_level` de produção.
- Se `pg_repack` está disponível.
- A fatura atual da Railway.
- Se o volume redimensiona com o banco no ar nesta conta.

Os tempos e os tamanhos pós-REINDEX desta página são estimativas de engenharia
derivadas do inventário e do drill sintético, não medições de produção.
