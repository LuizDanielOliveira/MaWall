# Grant iFood: revisão transacional e compatibilidade do journal

A migration nova `20260923150000_ifood_orders_production_grants` recebeu duas
exceções exatas de função/trigger, depois de executar seu SQL integral em
PostgreSQL 18.6 privado. O arquivo aceito tem SHA-256
`dfaa3f27860c80331591798835a04dcb22e8d7ab691d7cd24ec65c39fec1ec05`.
As instruções mantêm os hashes
`29733d70c00ce7a2a734abe8029f0b2f6221760fbd7b73016caeb06ca4181e12` e
`8cd5e07870c7198439bbec8801f2b846b2aa1f867450923ac1a88658f2f7a43e`.

O [recibo final](migration-ifood-grant-transaction-local-2026-09-23.json)
registra **17 grupos PASS**. Os dois grupos novos exercitam o grant e o
journal sobre tabelas sintéticas anteriores à migration:

- Linhas antigas e INSERT de escritor antigo que omite `executionRevision`
  continuam com NULL. A migration não preenche nem abandona backlog.
- A revisão fornecida pelo escritor precisa corresponder à conexão no mesmo
  tenant e filial. Revisão errada e conexão de outro escopo são recusadas.
- A conexão é lida com `FOR SHARE`: outra sessão tentando modificar sua revisão
  recebe lock timeout enquanto a inserção está aberta. Depois do término da
  transação a mudança funciona; a revisão anterior passa a ser recusada.
- O índice recusa dois grants ativos para uma conexão, e a FK recusa escopo
  estrangeiro. Falha no comando durante uma troca de grant reverte a troca
  inteira e preserva o grant anterior.
- Falha tardia de DDL por trigger duplicada reverte tabela de grant, coluna
  do journal e função recém-criadas. O trigger anterior e o escritor anterior
  continuam funcionando. **Cada instrução SQL é enviada separadamente** nesse
  teste; usar uma única consulta com múltiplas instruções poderia mascarar a
  falta de BEGIN pela transação implícita do protocolo PostgreSQL.

O SQL final contém BEGIN/COMMIT, lock timeout local de 5 s e statement timeout
local de 60 s. As primeiras provas sem esse envelope foram preservadas como
tentativas históricas; seus hashes não estão mais aceitos pela política.

O cluster usa loopback, SCRAM, senha aleatória e diretório privado; foi parado
e removido após a prova. Nenhuma URL, credencial ou dado produtivo entrou no
drill. Isso comprova o comportamento SQL e os limites de compatibilidade do
journal; não comprova aprovação do aplicativo, autorização da loja, chamada
externa ao iFood ou prontidão para habilitar o provider.

Os testes de `migration-review-local.test.mjs`, `release-candidate.test.mjs` e
`release-preflight.test.mjs` passaram **57/57**, incluindo mutação que remove
o lock do trigger e faz ambas as exceções voltarem a bloquear. Cada exceção
exige caminho, regra, hash da instrução e hash do arquivo inteiro; não existe
waiver por data ou por migration já aplicada.

A janela histórica f9, reavaliada em
`3c7b5209ba51c0d4c73e18ee0592b4cb5094d577` sem mudança de SQL commitado,
continua com **20 findings em 13 migrations**, contra
28 em 17 no início: oito históricos foram encerrados com provas e dois novos
do grant foram revisados separadamente. O recibo declara explicitamente que o
julgamento dessa janela usa SQL commitado e o verificador da working tree.
Migrations novas não commitadas não são adicionadas artificialmente à contagem
histórica. O preflight integral precisa ser repetido no candidato final.

Continuam pendentes onze enums e nove escritas de dados, detalhados na
[prova do terminal](migration-terminal-enum-review-2026-09-23.md) e na
[prova dos backfills](migration-review-local-2026-09-23.md). Nenhum SQL
histórico, base da política ou estado de promoção foi reescrito.
