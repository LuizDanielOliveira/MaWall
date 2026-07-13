# Retenção, legal hold e particionamento — Onda 2

> Estado: controle técnico pronto para piloto e **não aprovado juridicamente**.
> A política `2026-07-13.v1` precisa ser ratificada pelo controlador, privacy
> owner e jurídico antes de qualquer purge em produção.

## Resultado deste recorte

O sistema agora possui política executável e versionada, inventário por classe,
relatório dry-run, archive criptografado, legal hold persistente e purge em
lotes. Report, archive e purge exigem tenant explícito e geram
`DataRetentionRun`; exclusões e alterações de legal hold gravam `AuditLog` no
mesmo limite transacional da mutação protegida.

O modo padrão é `report`. Nenhuma validação automatizada desta entrega executa
purge. `EventStoreEntry`, auditoria, decisões/execuções de IA e projeções não
possuem caminho de exclusão.

## Política `2026-07-13.v1`

| Classe | Recursos | Janela inicial | Ação codificada | Fundamento operacional |
| --- | --- | ---: | --- | --- |
| IA bruta | `AiPromptLog` | 30 dias | delete em lote | minimização de prompt/input/output/erro |
| IA derivada | `AiInsight`, `AiForecast` | 180 dias | archive-only | avaliação, drift e explicabilidade |
| decisão IA | recomendação, execução, decisão e feedback | 180 dias | archive-only | cadeia decisória não pode ser quebrada |
| auditoria | `AuditLog` | 1.825 dias | archive-only | prazo é hipótese sujeita a validação legal |
| evento de domínio | `EventStoreEntry` | 1.825 dias | archive-only | fonte da verdade para replay |
| snapshot operacional | `OperationalMetricSnapshot` | 90 dias | delete em lote | agregado derivado e reconstruível |
| transitório técnico | outbox publicado | 30 dias | delete em lote | somente `PUBLISHED`; falhas e pendências ficam |
| transitório técnico | idempotência expirada | 7 dias após expirar | delete em lote | somente estados fora de `IN_PROGRESS` |
| projeções | checkpoints e cinco read models | n/a | fora da retenção | descarte apenas por rebuild controlado |

Endereço fiscal, pagamentos, caixa, entregador, cliente, reservas e dados
trabalhistas não entram nesse job. Eles dependem de prazos fiscais, contratuais
e direitos do titular ainda não aprovados; exclusão genérica permanece proibida.

## Invariantes de segurança

1. Tenant e identidade `requestedBy` são obrigatórios; branch, quando informada,
   é provada por FK composta `(tenantId, branchId)` com `ON DELETE RESTRICT`.
2. Um advisory lock por tenant serializa report, archive, purge e alterações de
   legal hold.
3. O hold é consultado dentro da mesma transação e depois da aquisição do lock.
   Hold de tenant cobre todas as filiais; uma execução tenant-wide respeita
   qualquer hold de filial correspondente.
4. Purge requer simultaneamente `RETENTION_PURGE_ENABLED=true`, confirmação
   exata de tenant/branch/classe/policy e lote entre 1 e 1.000.
5. Candidatos usam ordem temporal, `FOR UPDATE SKIP LOCKED` e limite. Reexecução
   é idempotente; uma chamada remove no máximo um lote total.
6. Atualização do run e `AuditLog` ocorre na transação do delete. Se a auditoria
   falhar, a exclusão é revertida.
7. Legal hold impede somente destruição. Archive continua permitido porque
   preserva evidência e registra os holds ativos no relatório.
8. Archive nunca grava plaintext: AES-256-GCM, IV aleatório, header autenticado,
   arquivo atômico com permissão restrita, SHA-256 e verificação integral antes
   de marcar o run como concluído.
9. Arquivo e manifest guardam apenas basename no banco. Caminho local não é
   persistido e chave jamais entra em log, manifest ou relatório.
10. `EventStoreEntry`, `AuditLog` e `AI_DECISION` são bloqueados em código mesmo
    se alguém fornecer opt-in e confirmação válidos.

## Uso seguro

Todos os argumentos usam `--nome=valor`. Execute a partir de `restaurant-os`.

### Dry-run — operação permitida na validação

```powershell
pnpm retention report --tenant=<tenant-uuid> --requested-by=security-operator
```

Uma classe ou filial pode ser limitada:

```powershell
pnpm retention report --tenant=<tenant-uuid> --branch=<branch-uuid> --data-class=AI_RAW --requested-by=security-operator
```

O relatório informa cutoff, quantidade elegível, registro mais antigo/novo,
holds e estimativa global de linhas/bytes da tabela. Ele não lê payloads.

### Legal hold

Criar hold tenant-wide para todas as classes:

```powershell
pnpm retention hold:create --tenant=<tenant-uuid> --requested-by=privacy-owner --reason="Preservação vinculada ao protocolo LEGAL-2026-001" --legal-reference=LEGAL-2026-001
```

Para limitar por filial/classe, acrescente `--branch=<uuid>` e
`--data-class=AI_RAW`. `--expires-at=<ISO-8601>` é opcional; sem expiração o
hold só termina por liberação explícita.

```powershell
pnpm retention hold:release --tenant=<tenant-uuid> --hold-id=<hold-uuid> --requested-by=privacy-owner --reason="Liberação aprovada no protocolo LEGAL-2026-001"
```

Criação e liberação são transacionais e auditadas. A razão completa fica no
registro restrito; não deve conter mais dados pessoais do que o necessário.

### Archive

A chave deve vir de KMS/secret manager como base64 canônico de 32 bytes. Não
reutilizar chave de JWT, MFA ou banco. `RETENTION_ARCHIVE_KEY_VERSION` identifica
a versão, sem revelar material criptográfico.

```powershell
$env:RETENTION_ARCHIVE_KEY_BASE64='<secret-manager-reference>'
$env:RETENTION_ARCHIVE_KEY_VERSION='kms-2026-01'
pnpm retention archive --tenant=<tenant-uuid> --data-class=DOMAIN_EVENT --output-dir=<diretorio-restrito> --requested-by=security-operator
```

Verificação independente, sem consultar o banco:

```powershell
pnpm retention archive:verify --manifest=<arquivo.manifest.json>
```

O formato `mw-retention-archive-v1` é:

```text
MWRET001 | uint32 header length | JSON header/AAD | AES-GCM ciphertext | 16-byte tag
```

O ciphertext contém NDJSON com `resource`, `id`, `retentionTimestamp` e o
registro PostgreSQL original. O manifest `mw-retention-manifest-v1` contém
SHA-256, bytes, contagens por recurso e header, mas nenhum payload.

### Purge — procedimento de mudança, nunca smoke test

1. Aprovar ticket com privacy owner, jurídico, DBA e owner do tenant.
2. Fazer backup/restore drill e, se exigido, archive + `archive:verify`.
3. Criar/consultar legal holds e rodar novo dry-run.
4. Gerar a frase exata sem executar delete:

```powershell
pnpm retention confirmation --tenant=<tenant-uuid> --data-class=AI_RAW --requested-by=security-operator
```

5. Em janela controlada, habilitar o opt-in apenas no processo do job e copiar
   a confirmação entre aspas simples, pois `|` é operador do PowerShell:

```powershell
$env:RETENTION_PURGE_ENABLED='true'
pnpm retention purge --tenant=<tenant-uuid> --data-class=AI_RAW --batch-size=100 --requested-by=security-operator --confirm='PURGE|2026-07-13.v1|<tenant-uuid>|*|AI_RAW'
```

6. Conferir `deletedByResource`, `DataRetentionRun`, `AuditLog`, latência e
   bloqueios. Repetir pequenos lotes somente enquanto o ticket estiver aberto.
7. Remover `RETENTION_PURGE_ENABLED` do processo ao concluir.

Classes destrutivas aceitas nesta versão: `AI_RAW`, `OPERATIONAL_SNAPSHOT` e
`TECHNICAL_TRANSIENT`. `AI_DERIVED`, `AI_DECISION`, `AUDIT` e `DOMAIN_EVENT`
falham fechado.

## Restauração de archive

O comando atual verifica autenticidade e legibilidade, mas deliberadamente não
reinsere linhas no banco de produção. Uma restauração exige:

1. preservar o arquivo e manifest originais como somente leitura;
2. recuperar a versão correta da chave por KMS e executar `archive:verify`;
3. restaurar primeiro o backup PostgreSQL em banco/schema descartável;
4. descriptografar o formato documentado somente dentro do ambiente isolado e
   importar por recurso em tabelas de staging, nunca diretamente nas tabelas
   operacionais;
5. validar tenant/branch, schema version, FKs, contagens, SHA-256 e duplicatas;
6. para Event Store, comparar streams/versões e executar rebuild das projeções;
7. submeter plano de merge/replay a dupla aprovação; produzir novo backup antes
   de qualquer promoção;
8. registrar teste, evidências e destruir plaintext/staging no prazo aprovado.

Extração automática e merge continuam bloqueados até existir reconciliação
específica por recurso. Essa limitação evita que um utilitário genérico burle
invariantes, sobrescreva eventos ou reintroduza dados de outro tenant.

## Particionamento

Esta migration **não converte tabelas existentes em partições**. PostgreSQL
exige troca/recriação de tabela para esse tipo de conversão; fazer isso sem
volume, janela e plano de rollback medidos introduziria risco maior que o ganho.

Foram adicionados índices compostos tenant/branch/tempo/id nos candidatos de IA,
auditoria, Event Store e snapshots, além de índices parciais para outbox
publicado e idempotência finalizada. O dry-run marca
`REVIEW_MONTHLY_PARTITIONING` quando a tabela global atingir 10 milhões de linhas
ou 20 GiB.

Quando um limiar for atingido:

1. medir `EXPLAIN (ANALYZE, BUFFERS)`, crescimento diário e tempo de batch;
2. escolher partição mensal por `createdAt`, `recordedAt` ou `capturedAt`;
3. provar unicidade/FKs e roteamento Prisma numa réplica do volume real;
4. criar partições futuras, default partition monitorada e alertas;
5. migrar histórico por janela com dupla escrita ou troca atômica ensaiada;
6. validar restore, replay, archive, RLS/tenant constraints e rollback;
7. só então promover por tenant/ambiente.

## Lacunas antes de produção

- aprovação jurídica dos prazos e bases legais;
- KMS, storage imutável/versionado e política de acesso ao archive;
- job agendado com aprovação operacional (o executor atual é invocável por CLI);
- alerta para runs `FAILED`, `SKIPPED_HOLD` e backlog elegível;
- restore automatizado específico por recurso, com reconciliação;
- teste em volume representativo antes de particionamento real;
- console de direitos do titular e anonimização de entidades transacionais.
