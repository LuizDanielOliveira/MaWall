# Revisão de migrations e rollback isolado — 23/09/2026

Estado posterior: a [convergência com o rollback publicado 6d720b20](migration-convergence-6d720b20-2026-09-23.md)
comprovou os 20 findings restantes para esse fallback específico. O gate exige
identidade observada, schema e dependências inalterados e recibo exato; sem
essas condições, os 20 continuam bloqueados. Isso não torna os backfills
históricos reversíveis nem autoriza voltar ao artefato anterior de agosto.

Atualização posterior: a [prova PostgreSQL de 23/09](migration-review-local-2026-09-23.md)
encerrou cinco operações estruturais com exceções exatas vinculadas ao arquivo
inteiro. A [continuação do terminal](migration-terminal-enum-review-2026-09-23.md)
encerrou mais três enums, deixando **20 findings em 13 migrations**; as
limitações e pendências das demais linhas abaixo continuam válidas. O texto
original registra o estado anterior, de 28 findings, e não foi reescrito como
se as provas posteriores já existissem naquela execução.

A migration nova de [grant iFood](migration-ifood-grant-review-2026-09-23.md)
teve função/trigger revisados à parte: 17 grupos PostgreSQL passaram, incluindo
rollback integral de falha tardia do DDL e preservação do journal legado NULL.
São duas exceções novas exatas; não alteram a contagem histórica dos 20 restantes.

Em 27/09/2026 as quatro migrations da [Entregas V3](migration-entregas-v3-review-2026-09-27.md)
(revisão do portal em duas partes — coluna e tabela, depois os gatilhos —,
recibo da corrida e índice concorrente da parada) passaram, nos bytes finais,
em 30 grupos PostgreSQL 18.4 sobre o histórico N-1 aplicado pelo Prisma. São
nove exceções novas exatas; a janela histórica não muda por elas.

## Decisão e escopo

A política de migrations continua **fail-closed**. Os 28 apontamentos em 17
migrations não representam 28 defeitos de execução comprovados; representam
operações que a política exige revisar explicitamente. Esta análise não altera
SQL aplicado, checksums, `migrationPolicy.baseSha`, exceções ou promoção.

O ensaio executável **M→N-1→M passou** em restauração local sintética, schema 254,
18/18 verificações HTTP e reconciliação intacta. Ele complementa a prova de
restore produtivo anterior, sem reutilizar ou baixar de novo seus dados.

Checkout: `auditoria-main-20260921/MaWall`, branch
`codex/operacao-producao-20260923`, ponto de partida
`0fa0374535d722a55a64adacea55c806313c67b4`. A janela julgada permanece
`1dcb53badf370fe3274e380974d97daae2b584f4..0fa0374535d722a55a64adacea55c806313c67b4`.
As funções oficiais selecionam 66 migrations novas, sem alteração, exclusão ou
renomeação de migration da base. Os 28 findings se dividem em 14 valores de enum,
9 escritas de dados, 3 remoções de constraint e 2 rotinas/trigger.

O relatório [local prerequisites](release-local-prerequisites-2026-09-22.json)
preserva os hashes completos das instruções, e o
[preflight C](release-preflight-c892da71-2026-09-22.json) registra o bloqueio
oficial. A correção posterior do relatório preserva a lista estruturada inteira
mesmo quando o texto curto da falha é truncado. Ela não mudou o classificador.

## Revisão dos 17 arquivos / 28 instruções

Os caminhos abaixo são relativos a `services/api/prisma/migrations/`. “Falta”
indica evidência não satisfeita por leitura de código nem pelo smoke de leitura
proposto neste documento. Não se presume aprovação a partir dos comentários SQL.

| Migration                                         |          Findings | Efeito e revisão                                                                                                                                                                                                                                         | Evidência mínima ainda necessária                                                                                                                                                                                 |
| ------------------------------------------------- | ----------------: | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `20260822113000_catalog_item_price_command`       |            1 enum | Acrescenta `UPDATE_CATALOG_ITEM_PRICE` em `ProviderCommandType`; não remove dados. Escritor/leitor antigo pode não reconhecer o comando novo.                                                                                                            | Escritor bloqueado durante convivência, ou consumo/idempotência pelo N-1 real, com evidência de filas persistidas.                                                                                                |
| `20260822160100_consumer_cancellation_commands`   |           2 enums | Acrescenta `ACCEPT_CONSUMER_CANCELLATION` e `DENY_CONSUMER_CANCELLATION`. Intenções de cancelamento exigem preservar semântica e evitar repetição externa.                                                                                               | N-1 e worker processando/recusando esses estados sem perda ou dupla ação; gates efetivos dos escritores.                                                                                                          |
| `20260826135000_money01_caixa_zerado`             |      1 constraint | Substitui CHECK de `CashMovement` dentro de `BEGIN/COMMIT`, com timeouts e validação. Mantém ajuste assinado não zero; admite abertura/fechamento em zero; demais tipos continuam positivos. O DROP isolado não demonstra perda da proteção após commit. | Casos de fronteira SQL válidos/inválidos, lock/rollback da transação e cálculo de caixa no N-1.                                                                                                                   |
| `20260826160000_maquininha_pareada_por_filial`    |           3 enums | Acrescenta trilho `TERMINAL`, métodos crédito/débito terminal, campos e tabela aditivos. Pareamento e ativação consultam `TERMINAL_PAYMENTS`; isso é uma defesa observada no código atual, não prova histórica de todas as versões.                      | Evidência do bloqueio de todos os escritores na convivência e comportamento de leitor antigo diante de charge terminal já persistida.                                                                             |
| `20260826170000_pagar_antes_de_a_loja_ver`        |         1 escrita | Cria `releasedToStoreAt`, preenche com `createdAt` onde nulo e só então define o default. Preserva a chegada histórica dos tickets existentes; não sobrepõe um campo de retenção pré-existente. Novos campos têm defaults.                               | Fixture pré-migration de tickets/concorrência e prova da decisão de liberação; N-1 criando e lendo tickets enquanto o backfill ocorre.                                                                            |
| `20260826180000_pix_e_cartao_ja_vem_ligados`      |        2 escritas | Muda Pix `DISABLED→OFFERED` e cartão `false→true` em todas as linhas correspondentes. Sobrescreve escolhas explícitas indistinguíveis dos defaults; a escrita não registra o valor anterior.                                                             | Aceite explícito do efeito, contagem pré/pós e backup anterior; prova de anúncio apenas com conta válida no N-1. A migration seguinte documenta uma incompatibilidade histórica real de ordem de deploy para Pix. |
| `20260827120000_pix_ligado_so_onde_ha_conta`      |         1 escrita | Corrige `OFFERED→DISABLED` somente sem conta Mercado Pago ACTIVE com refs necessárias; respeita tenant+branch e preserva `REQUIRED`. É correção forward, sem reescrever o SQL anterior. Não recupera preferências apagadas pelo backfill.                | Fixture com conta válida/inválida, tenant/branch divergentes, modos REQUIRED/OFFERED e revinculação; anúncio pelo N-1.                                                                                            |
| `20260827140000_o_pedido_so_chega_depois_de_pago` |         1 escrita | Muda `publicOrderPaymentFirst=false→true` e default. Aplica decisão de produto a todas as filiais existentes, não só às nunca configuradas.                                                                                                              | Prova de retenção/liberação online e preservação do fluxo na entrega nas versões envolvidas; aceite do alcance e recuperação dos valores anteriores quando exigida.                                               |
| `20260827160000_o_link_aceita_qualquer_valor`     |         1 escrita | Altera teto exato `50000→10000000`; preserva outros tetos. Não distingue o default de uma escolha explícita de R$500; amplia também exposição a pedidos pagos na entrega.                                                                                | Aceite do alcance, limites de money-core e testes N-1; não é reversível de maneira exata sem estado anterior.                                                                                                     |
| `20260829120000_logistica_reversa_ate_a_origem`   |           2 enums | Acrescenta `REPORT_GOING_TO_ORIGIN` e `REPORT_ARRIVED_AT_ORIGIN`. O reporter atual documenta ausência de gatilho automático para o primeiro; isso não elimina caminhos deliberados ou leitores antigos.                                                  | Emissão/consumo dos dois tipos por versões e invariantes de retorno/idempotência.                                                                                                                                 |
| `20260829130000_pos_core_a_capability_do_produto` |         1 escrita | Insere `pos.core=true` em toda PlanVersion, com `ON CONFLICT DO NOTHING`. Preserva entitlement existente, mas concede a capability em planos sem linha, deliberadamente.                                                                                 | Fixture de planos/entitlements existentes, ausentes e desabilitados; autorização comercial e leitura N-1.                                                                                                         |
| `20260829160000_livro_do_repasse_do_canal`        | 2 rotinas/trigger | Cria função e trigger novos, sem `OR REPLACE`, sobre tabela nova append-only. O segundo finding é `CREATE TRIGGER`, não uma segunda função. UPDATE/DELETE/TRUNCATE lançam SQLSTATE 55000; índice único impede revisão repetida.                          | Prova SQL append-only e concorrência/atomicidade com o vínculo; verificar que N-1 não depende de apagar o novo ledger. As specs de integração existentes não são consideradas executadas nesta revisão.           |
| `20260902120000_a_disputa_do_cartao_tem_estado`   |           2 enums | Acrescenta `DISPUTED` e `CHARGED_BACK`, mais campos nulos. Compatibilidade envolve dinheiro e ordenação de webhook, não somente parse do enum.                                                                                                           | N-1 recebendo estados persistidos, eventos atrasados e duplicados sem reapresentar cobrança como paga ou reembolsável.                                                                                            |
| `20260903120000_o_86_do_complemento`              |           3 enums | Acrescenta `PAUSE_CATALOG_OPTION`, `RESUME_CATALOG_OPTION`, `UPDATE_CATALOG_OPTION_PRICE`. Código atual reconhece os comandos.                                                                                                                           | Writers/worker N-1 e catálogo remoto idempotente; comprovar gates de cada caminho de emissão.                                                                                                                     |
| `20260915010000_product_media_upload`             |            1 enum | Acrescenta `PRODUCT_VIDEO`; não altera valores anteriores. O leitor antigo pode não suportar o tipo em storage/confirmação/publicação.                                                                                                                   | Leitura e confirmação por N-1 ou exclusão controlada de escrita até convergir a frota.                                                                                                                            |
| `20260919160000_delivery_code_waive_rbac`         |        2 escritas | Upsert da permissão `delivery.code.waive`; concede somente às chaves literais owner/admin/manager, preservando outros cargos. É expansão de autoridade relevante; não infere concessão a partir de `delivery.cancel`.                                    | Matriz de cargos legados/novos, ausência nos demais, idempotência e auditoria/justificativa da liberação; avaliação N-1.                                                                                          |
| `20260922121000_retention_personal_classes`       |     2 constraints | Substitui CHECKs de Run/Hold dentro da mesma transação com timeouts, `NOT VALID` e `VALIDATE`; admite classes pessoais/integração. Não há commit intermediário sem proteção.                                                                             | Prova dos domínios aceitos/rejeitados, rollback em falha de validação e interpretação dessas classes pelo job N-1.                                                                                                |

O classificador usa motivos deliberadamente conservadores. Por exemplo,
`function-or-procedure` também inclui triggers; não afirma que duas funções foram
sobrescritas. Nenhuma correção do SQL atual é justificada apenas por esse rótulo.

As guardas atuais de publicação/cancelamento do canal e as políticas de Pix/cartão
ajudam a entender a intenção, mas não substituem prova de frota N-1, migração sobre
dados pré-existentes ou reversão exata de preferências. Não se criou exceção ampla
para “migrations já aplicadas”, nem se avançou a base para esconder as operações.

## Recuperação que já existia e limite de reutilização

O [restore native254](backup-native254-and-api-d003aede-2026-09-22.md) comprovou
backup produtivo 254, 439 indicadores e leitura da API M. O cleanup registrado
removeu cluster, dump claro e ciphertext temporário. Permaneceram somente builds
locais e evidências. Não existe uma cópia restaurada em execução para reaproveitar.

Este trabalho não baixa esse backup novamente, não dispara outro backup, não
abre conexão com PostgreSQL produtivo e não executa mutation Railway/R2.
Produz uma fixture sintética própria, faz dump/restore local e ensaia a mudança
de artefatos sobre essa restauração. Essa prova complementa a anterior; não deve
ser apresentada como rollback sobre os mesmos dados produtivos recuperados.

## Alvo legítimo e procedimento executável

O inventário Railway autenticado versionado identifica, para **API**:

- Atual: `d003aede3342b9c7dfcaf435aa4d9bd96933ad18` (M).
- Anterior observado: `7be9f5b228856156cf603b3ca43ed81354cedb72`.
- `41105334` era alvo anterior do **web**, portanto não foi usado como se fosse
  o deployment anterior da API.

O alvo API é ancestral de M. `git diff` não encontra diferença na árvore
`services/api/prisma` entre os dois SHAs: migrations, schema e contrato de
isolamento são iguais. Isso permite ensaiar rollback apenas do artefato; não
autoriza rodar um down SQL ou reverter dados. O script recusa SHA idêntico,
alvo não ancestral e qualquer diferença nessa árvore.

Esse alvo N-1 já contém as 254 migrations. Compatibilidade entre ele e M não
certifica a convivência com o código anterior a cada uma das 66 migrations da
janela histórica; são perguntas diferentes e o gate histórico continua fechado.

Implementação: `scripts/drill-artifact-rollback-local.mjs`, com subprocesso
`scripts/lib/isolated-artifact-read-smoke.cjs`. Exemplo, usando ferramentas
PostgreSQL 18 já instaladas:

```powershell
node scripts/drill-artifact-rollback-local.mjs `
  --postgres-bin '<diretorio PostgreSQL 18/bin>' `
  --current-sha d003aede3342b9c7dfcaf435aa4d9bd96933ad18 `
  --target-sha 7be9f5b228856156cf603b3ca43ed81354cedb72 `
  --report '<arquivo novo de evidencia.json>'
```

O procedimento reserva um arquivo novo de evidência; exporta ambos os SHAs sem
mudar checkout; compila e registra hashes; cria PG18 próprio com SCRAM,
loopback/porta aleatória, ACL privada e ownership marker; aplica migrations no
banco sintético; insere cardápio e lançamentos sintéticos; faz dump e restore
em outro banco próprio; executa M→N-1→M com usuário SELECT-only, jobs/integrations
desligados e 11 controles de egress; reconcilia fingerprints, sentinelas e
checksums das migrations; para e remove somente seus recursos, com ownership
conferido antes da exclusão. URLs/senhas não são emitidas na evidência.

As dependências são as já instaladas localmente. Build local de código observado
não é a imagem Railway. O ensaio não promete compatibilidade de escrita,
pagamentos, retomada de jobs/filas, roteamento produtivo ou RTO/RPO de toda a frota.

## Execuções e resultado

As tentativas [1](artifact-rollback-local-2026-09-23-attempt-1.json),
[2](artifact-rollback-local-2026-09-23-attempt-2.json) e
[3](artifact-rollback-local-2026-09-23-attempt-3.json) falharam antes de iniciar
PostgreSQL: a captura de `git show` do lockfile ultrapassava 256 KiB. A hipótese
inicial de falha do compilador não se confirmou. O runner agora calcula o hash
do lockfile em streaming, sem armazenar/imprimir seu texto. O teste usa 512 KiB
e também exige falha quando o subprocesso devolve saída parcial e exit não zero.
As três tentativas preservadas registram cleanup concluído; não são contadas
como prova da aplicação.

A [tentativa 4](artifact-rollback-local-2026-09-23-attempt-4.json) concluiu:

- M compilou 836 arquivos JS; N-1, 835. Ambos apresentam migration head
  `20260922121000_retention_personal_classes`, 254 migrations e fingerprint
  `sha256:140bd065a03af211`.
- Dump/restore da fixture em banco distinto preservou **189 métricas**, catálogo,
  sentinelas e checksums do ledger de migrations. Não se confundem com os 439
  indicadores do restore produtivo anterior: o agrupamento desta fixture tem
  apenas lançamentos sintéticos de abertura zero e ajuste negativo, além do
  cardápio, sem vendas produtivas.
- Os três starts M→N-1→M passaram **18/18 verificações HTTP** no total:
  liveness 200, readiness 503 esperado com banco up e jobs desligados, cardápio
  200 com produto/preço conferidos no banco, ETag 304, loja inexistente 404 e
  rota protegida 401.
- Cada start passou 11 controles negativos de rede e controle positivo de
  loopback. A aplicação efetuou zero tentativas bloqueadas de egress, rodou
  com papel SELECT-only e encerrou antes da troca para o próximo artefato.
- Após cada start, as 189 métricas e o ledger permaneceram idênticos. O fluxo
  total, incluindo builds/cleanup, levou 206,512 s; dump+restore+primeira
  reconciliação, 7,005 s. São tempos locais, não RTO/RPO de produção.
- Cluster e arquivos privados próprios foram parados/removidos; nenhuma
  operação em Railway/R2 ou conexão com banco produtivo foi feita.

Os **6/6 testes focados** de `scripts/tests/artifact-rollback-local.test.mjs`
passaram em Node 22.23.2, incluindo limites de argumentos, identidade de artefato,
alvo de banco, ownership para cleanup e preservação das barreiras do subprocesso.
A [execução final](artifact-rollback-local-2026-09-23.json), de
`2026-09-23T02:48:19.170Z` a `02:51:14.535Z` (22/09, 23:48–23:51 em São Paulo),
repetiu o resultado com o runner final formatado e diagnósticos sanitizados:
**175,365 s** incluindo builds/cleanup; **4,325 s** para dump+restore+primeira
reconciliação; starts de M/N-1/M em 9,635/9,421/8,796 s. Os 18 GETs, 33 controles
negativos, 189 métricas e 254 migrations passaram novamente; aplicação fechada
em todos os starts e diretório privado ausente após cleanup.

Foi conferido o hash do runner final
`757dc8c5814d0320d53bf802881768e45d11452818df9d15f08095bff8cdb1ab`
contra o recibo, assim como o hash do subprocesso em todos os starts. Nenhum
cluster local desta frente permaneceu ativo. A política continua sem exceções
novas; nenhuma migration aplicada foi alterada.

## Continuação necessária para remover o bloqueio de política

1. Para cada hash exato, registrar alcance, produtor/leitor N-1 e decisão de
   recuperação; priorizar os backfills que sobrescrevem preferências.
2. Exercitar dados pré-migration e concorrência em banco descartável. Uma base
   criada do zero não contém as preferências antigas que tornam os backfills
   arriscados.
3. Se a compatibilidade e o efeito forem aceitos com prova, adicionar somente
   exceções de caminho/regra/hash exatos, com rationale e testes que falhem
   quando a instrução mudar. Caso contrário, corrigir forward e manter bloqueado.
4. Separadamente ensaiar rollback de imagem/roteamento e recuperação da frota
   no ambiente autorizado. O smoke local não fornece esse recibo.

Esta frente não promove o candidato para GO.
