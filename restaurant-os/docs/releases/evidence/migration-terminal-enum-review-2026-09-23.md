# Terminal: três enums aditivos, escritores fechados

Continuação posterior: os outros 20 findings têm uma
[prova condicionada ao rollback publicado 6d720b20](migration-convergence-6d720b20-2026-09-23.md).
As três exceções e os bloqueios produtivos do terminal descritos aqui permanecem
inalterados; a prova nova não ativa pagamentos de terminal.

Esta continuação encerra três dos 23 findings históricos restantes após a
[primeira prova](migration-review-local-2026-09-23.md). A janela
`1dcb53badf370fe3274e380974d97daae2b584f4..f9e80fbe77dd9d130b3da9cb2f81cbfe31ba8e39`
agora tem **20 findings em 13 migrations: 11 enums e nove escritas de dados**.
Migrations novas ainda não commitadas não entram nessa contagem.

Os valores são `PaymentChargeRail.TERMINAL`,
`PaymentMethod.CARD_TERMINAL_CREDIT` e `CARD_TERMINAL_DEBIT`, exclusivamente do
arquivo `20260826160000_maquininha_pareada_por_filial`. A exceção permite a
expansão do schema; **não habilita maquininha, cobrança ou pareamento produtivo**.
`TERMINAL_PAYMENTS` continua false em produção mesmo quando configurada true.

## Evidência

- O [censo produtivo](terminal-enum-production-census-2026-09-23T05-03-50-161Z.json)
  às 05:03:48 UTC, em transação `REPEATABLE READ READ ONLY`, encontrou **zero**
  cobranças TERMINAL, pagamentos no ledger com os dois métodos novos,
  PaymentTerminal e terminais ativos, em todos os tenants. Somente agregados
  foram persistidos; nenhuma credencial/linha de cliente e nenhuma escrita.
- A [suite canônica PostgreSQL](terminal-enum-pg-proof-2026-09-23.json) passou
  **22/22**. Quatro casos novos atravessam controller, kernel e banco reais com
  `NODE_ENV=production`, flag false/true e crédito/débito. Mesmo com aparelho
  sintético pareado, a emissão falha **antes** de criar journal, charge ou
  ledger, com zero chamadas ao transporte do provedor.
- **17 testes unitários focados** passaram nas suites
  `payment-terminals.release-wall.spec.ts` e `bills.service.spec.ts` (36 outros
  testes foram explicitamente filtrados). Comprovam o bloqueio de
  descobrir/parear/ativar em produção, inclusive env=true, e da porta humana
  que tentaria registrar os dois métodos diretamente como recebimento.
- O [drill de migration](migration-terminal-local-2026-09-23.json) passou
  **15 grupos** em PostgreSQL 18.6, entre 05:09:42 e 05:09:58 UTC. Inclui os
  14 grupos anteriores e a expansão terminal sobre tabelas sintéticas mínimas.
  Gera Prisma com os enums reais de
  `baf3ac0ec842a6f0cfb6841e811f52587a91b9d7`, pai da introdução. Após aplicar o
  SQL original inteiro, esse cliente ainda lê as linhas antigas PIX/CASH e
  cria CARD/CREDIT_MACHINE sem mudança dos valores.
- O controle negativo insere TERMINAL deliberadamente no banco sintético:
  **o cliente com enum antigo rejeita a leitura**. Portanto não se alegou que
  leitores antigos toleram valores novos. A compatibilidade desta expansão
  depende precisamente de não emitir esses valores durante a convivência.
- O módulo real `release-capabilities.ts` do commit de introdução
  `a518e8ecf2719fcb2521e667a33a6abcaae4621e` e o atual foram executados: ambos
  resolvem TERMINAL_PAYMENTS=false em produção para env false e true.

O cliente histórico é uma projeção mínima dos modelos com os enums originais,
gerada com Prisma instalado 7.10.0. Não é o artefato completo N-1 nem uma prova
de hardware. A tabela nova não tem backfill/default que transforme cobranças
ou pagamentos antigos em terminal. A liquidação terminal exige uma cobrança
terminal preexistente, ausente no censo.

Cada uma das três exceções exige caminho, regra, hash da instrução e hash do
arquivo SQL inteiro. O teste de política também executa o hard-off produtivo:
abrir o trilho exige revisar essa suposição. O controle de mutação altera o
índice do arquivo sem mudar o ALTER TYPE e exige os três findings de volta.

O runner final foi identificado no recibo pelo hash
`f8bf322201f561b2001ce7e1ce51efdb930a096ec707162ae28694f6ce7ffcb4`.
Todos os clusters locais foram parados e removidos, incluindo a primeira
tentativa, que falhou ao resolver dependências do cliente gerado. A segunda
usou o diretório de dependências isolado do pacote Prisma; a final reforçou o
controle negativo de enum e registrou os três novos hashes aceitos.

## O que impede encerrar os outros enums por analogia

Na revisão do código anterior, o guard HTTP `INTEGRATION_WRITES_ENABLED`
sozinho não fechava todos os escritores de catálogo:
`ChannelAvailabilityService.propagatePrice`, `propagateOption` e
`propagateOptionPrice` eram chamados por preço/estoque e podiam persistir
comandos diretamente. Um gate somente na chamada remota não evita que o worker
antigo encontre um enum novo na fila. A correção paralela na working tree agora
adiciona `catalogWritesEnabled()` antes desses acessos, com produção fechada.
Ainda faltam a prova dessa proteção no artefato final/frota e a evidência sobre
linhas já persistidas e o consumidor N-1. Por isso os quatro enums de catálogo
não receberam exceção automática apenas por essa nova leitura de código.

Também continuam sem prova suficiente os dois estados financeiros
DISPUTED/CHARGED_BACK, os dois comandos de cancelamento do consumidor, os dois
comandos de retorno à origem e PRODUCT_VIDEO. Uma consulta de banco não
substitui ordenação/replay financeiro, consumo do worker ou leitura/publicação
de mídia pelo cliente antigo.

Não houve alteração de SQL aplicado, da base histórica ou de decisão GO. O
julgamento de 20 findings usa as funções oficiais sobre SQL commitado f9 com
o verificador identificado da working tree; não é o preflight integral de um
candidato final ainda em preparação.
