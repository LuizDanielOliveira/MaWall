# Migrations: cinco apontamentos encerrados com prova local

Continuação: a [prova do terminal](migration-terminal-enum-review-2026-09-23.md)
encerrou depois mais três enums com censo produtivo zero e escritores fechados.
A janela histórica passou a **20 findings em 13 migrations**. Os números abaixo
preservam a primeira execução, anterior a essa continuação.

A política histórica passou de **28 apontamentos em 17 migrations para 23 em
14 migrations**. Foram encerrados somente os três `DROP CONSTRAINT` recompostos
na mesma transação e a função/trigger novos do ledger. Os 14 valores de enum e
as nove escritas de dados continuam bloqueados. Não houve alteração de SQL já
aplicado, de checksums Prisma, da base `1dcb53badf370fe3274e380974d97daae2b584f4`
ou do estado de promoção.

O [recibo executável final](migration-review-local-2026-09-23.json) registra
14 grupos de provas em PostgreSQL **18.6**, Node **22.23.2**, entre
04:57:45 e 04:58:02 UTC de 23/09/2026. O runner final tem SHA-256
`63045203a70622e377cfcb4e5c088fc6077fb4f7a52326866eae84515740c95b`.
O cluster era próprio, loopback, SCRAM, senha aleatória e diretório privado.
Foi parado e removido com conferência de ownership. Não foram usados endpoint,
credencial, dados ou escrita de produção.

## O que a prova encerra

| Migration | Prova executada | Exceções exatas |
| --- | --- | ---: |
| `20260826135000_money01_caixa_zerado` | 42 combinações de tipo/valor, abertura legada zero, validação final, rollback que preserva o CHECK anterior e conexão concorrente bloqueada durante a troca. Método `calculateFinancialSnapshot` do pai real da migration executado com registros sintéticos: zero e ajuste negativo preservam cálculo. | 1 |
| `20260922121000_retention_personal_classes` | 12 classes e NULL aceitos em Run/Hold; quatro classes inválidas recusadas. Falha no primeiro **e no segundo** VALIDATE restaura ambos os CHECKs. Nenhuma conexão concorrente escreve na janela de substituição. Política N-1 original executada reconhece as 12 classes e encontra recursos para cada uma. | 2 |
| `20260829160000_livro_do_repasse_do_canal` | SQL original cria tabela/função/trigger aditivos; UPDATE, DELETE e TRUNCATE retornam 55000. Revisão duplicada retorna 23505; falha desfaz alteração de vínculo na mesma transação. Segunda conexão observada esperando lock no insert não confirmado; depois do commit a revisão concorrente é rejeitada. Nenhuma referência à tabela existe no source/schema N-1. | 2 |

Os SHAs N-1, hashes de fonte/método, hashes das migrations e findings completos
estão no recibo. A execução de método/política histórica é uma prova restrita;
não é um boot integral de aplicação N-1 nem comprovação da frota Railway.
O vínculo da prova de atomicidade do ledger é uma tabela sintética controlada;
ela demonstra a garantia SQL de transação e unicidade, não a execução completa
do serviço de conciliação.

As cinco exceções de `REVIEWED_BETA_MIGRATION_EXCEPTIONS` exigem caminho, regra,
SHA-256 da instrução **e SHA-256 do arquivo SQL inteiro**. Este último normaliza
somente CRLF para LF. Mudar o ADD, o predicado, o índice único, a validação ou o
limite de transação faz os findings voltarem, mesmo que o DROP não mude. Não há
coringa, exceção por data ou aprovação geral de migrations já aplicadas.

## O que foi provado e permanece pendente

- **Liberação de tickets:** o backfill preserva `createdAt` histórico; escritores
  antigos que omitem a coluna recebem o default; retenção explícita por NULL
  funciona. Contudo, reaplicar isoladamente o UPDATE depois da entrada dos
  escritores novos libera tickets que estavam retidos. Isso não reprova por si
  só uma aplicação única transacional do deploy, mas impede afirmar replay
  arbitrário seguro. Não reaplicar manualmente esse UPDATE como recuperação.
- **Pix sem conta:** a matriz PostgreSQL comprova tenant/branch, conta ativa,
  credenciais presentes, REQUIRED/DISABLED preservados e idempotência. Falta a
  prova do anúncio/relincagem pelo N-1 e a decisão documentada sobre preferências
  anteriores que o SQL não consegue reconstruir.
- **Defaults de pagamento e limite de pedido:** a fixture distingue a intenção
  sintética “valor de fábrica” de “mesmo valor escolhido explicitamente”. Ambos
  sofrem exatamente o mesmo UPDATE. REQUIRED e limite customizado diferente
  de 50000 são preservados. Replay é idempotente, mas reversão exata sem estado
  anterior não é possível. Teste verde de SQL não fornece aceite comercial.
- **`pos.core`:** planos sem entitlement recebem a capability; entitlement
  desabilitado/configurado permanece intacto e replay não duplica. Falta o
  aceite de alcance comercial e a prova de leitura N-1.
- **`delivery.code.waive`:** owner/admin/manager recebem a permissão uma única
  vez; waiter/courier/custom-cancel/Owner não recebem. ID preexistente de
  permissão é respeitado. Falta completar prova de autoridade/auditoria e
  convivência N-1; não se inferiu consentimento comercial do comentário SQL.
- **14 valores de enum:** adicionar valores sem erro não comprova que o Prisma
  e o worker antigos desserializam/consomem linhas com esses valores, nem que
  todo escritor esteja efetivamente fechado durante a convivência. Permanecem
  os casos específicos da [revisão anterior](migration-and-rollback-review-2026-09-23.md).

## Execução e limite da decisão

```powershell
node scripts/drill-migration-review-local.mjs `
  --postgres-bin '<PostgreSQL 18/bin>' `
  --report '<arquivo de evidencia novo.json>'
node --test scripts/tests/migration-review-local.test.mjs
```

O runner lê SQL original e usa fixtures mínimas anteriores às migrations, com
tipos/predicados relevantes reproduzidos. Não é uma aplicação de todas as 254
migrations sobre dump produtivo. O histórico original continua imutável.

Ele também usa `candidateMigrationFiles` e `verifyCandidateMigrationPolicy`,
as funções oficiais do preflight, sobre as **66 migrations commitadas até
f9e80fbe77dd9d130b3da9cb2f81cbfe31ba8e39**, com o verificador da working tree
identificado no recibo. O resultado é **BLOCKED, 23 findings: 14 enum + 9
data-write**. Isso não é um preflight completo, não inclui as migrations novas
criadas paralelamente nesta sessão e não constitui promoção do candidato.

Os **19 testes focados** de política/preflight/runner passaram, incluindo a
mutação do predicado/index sem mudar o DROP/função, caminho renomeado, limites
de limpeza e permanência dos backfills no gate. Uma execução mais ampla de
56 testes passou 55 e encontrou uma divergência transitória entre o novo
`IFOOD_ORDERS_ENABLED` no catálogo backend e os perfis de release ainda não
atualizados pelo trabalho paralelo; não foi contada como suíte integral verde.
O integrador deve executar o conjunto completo após reunir as frentes.

As [tentativas 1](migration-review-local-2026-09-23-attempt-1.json),
[2](migration-review-local-2026-09-23-attempt-2.json) e
[3](migration-review-local-2026-09-23-attempt-3.json) foram preservadas.
A primeira tinha uma classe histórica extra na fixture de retenção, corrigida
na segunda. A segunda acrescentou falha do segundo CHECK e espera concorrente
observada. A terceira acrescentou as demais fixtures e o julgamento oficial,
mas aparava a quebra de linha final de `git show`, impedindo casar a identidade
do arquivo inteiro. A execução final preserva os bytes completos e dá o
resultado acima. Todas encerraram seus clusters próprios.

**GO continua pendente.** A redução é revisão demonstrada de cinco operações,
não remoção dos demais riscos ou substituição das provas produtivas.
