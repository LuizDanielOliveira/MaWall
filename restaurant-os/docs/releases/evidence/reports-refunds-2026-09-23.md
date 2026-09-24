# Relatorios e estornos no caixa — 23/09/2026

## Escopo

Base: `5d627692f1070cf783430702a5ad286675b68a93`. Branch de trabalho:
`codex/relatorios-caixa-estornos-20260923`. Esta evidencia cobre a reformulacao
dos relatorios e a contabilizacao/apresentacao dos estornos, sem substituir a
certificacao geral de lancamento. Nao altera migrations, credenciais, permissao
de canais externos ou configuracao dos processadores de pagamento.

## Comportamento financeiro

- Pagamentos confirmados mostram recebido bruto, estornos confirmados e liquido.
  `PENDING` nao e recebimento. O campo legado `grossPaymentsCents` continua com
  sua semantica liquida anterior; os campos novos sao aditivos.
- O extrato de estornos usa a data de registro da reversao, com escopo explicito
  de tenant e filial. Inclui pagamentos antigos ou sem vinculo a um caixa.
  Mostra os 100 registros mais recentes e informa truncamento; os totais abrangem
  todos os registros do periodo.
- Recebimentos vinculados a um caixa e estornos registrados durante seu periodo
  sao bases diferentes, identificadas na interface. O total do segundo extrato
  nao e subtraido novamente do primeiro.
- Estornos de Pix/cartao reduzem recebimentos, sem retirar dinheiro da gaveta.
  Devolucoes em dinheiro respeitam a composicao fisica e o corte do fechamento.
  Caixa fechado preserva sua fotografia fisica diante de estornos posteriores.
- Estorno e fechamento disputam a mesma trava de caixa. A ordem de travas do
  estorno e Bill -> CashRegister -> Wallet. O instante financeiro e obtido do
  PostgreSQL depois da espera pela trava, para nao retroagir uma devolucao ao
  fechamento. As provas incluem as duas ordens de execucao concorrente.
  O fechamento usa o mesmo relogio e preserva os instantes ja incluidos no
  snapshot, inclusive diante de diferenca entre o relogio da API e do banco.
- Caixa, relatorio diario, documento A4 e recibos ESC/POS mostram os valores
  bruto/estornado/liquido. Recibos termicos limitam detalhes a 10 estornos e
  informam essa limitacao sem truncar os totais.

## Experiencia dos relatorios

Os 17 destinos existentes continuam acessiveis, agrupados por assunto, com
busca e seletor compacto no celular. Os filtros mantem o periodo na URL e
suportam comparacao com periodo anterior de igual duracao. A pausa interrompe
a atualizacao periodica; dados antigos nao aparecem como se fossem do novo
periodo. Consultas e impressoes abandonadas ao trocar de contexto sao descartadas.

Tabelas possuem busca, ordenacao pelos valores originais e paginacao. A impressao
preserva todas as linhas filtradas, inclusive fora da pagina atual. Exportacoes
CSV incluem as colecoes aninhadas, preservam centavos e neutralizam formulas.
Estados sem permissao, sem dados, em carregamento, com erro ou sem conexao
continuam identificados, sem inventar zeros financeiros.

## Validacao local

Logs operacionais ficam em `.tmp` e nao contem credenciais no documento versionado.

- 3.006 testes web passaram; typecheck e lint passaram.
- Dez gates estaticos: bundle, seguranca, segredos, identidade do build,
  acessibilidade, design, tokens, traducoes, console e orcamento de integracoes.
- 149 testes unitarios API de caixa, relatorios, documentos e reversao passaram;
  a suite ESC/POS tambem passou (29 testes).
- 28 integracoes reais passaram em PostgreSQL privado com migrations aplicadas:
  sete de relatorios/concorrencia/relogio e 21 de caixa, reversao e carteira.
  As provas capturaram a falha antes e o sucesso depois da correcao. Os bancos
  temporarios foram removidos ao terminar; nao houve leitura/escrita produtiva.
- Inspecao da interface dos 17 relatorios em dados ficticios, incluindo telas
  estreitas, temas claro/escuro, busca, ordenacao, paginacao e navegacao.
- Baselines revisadas somente nos sete tamanhos de `/app/reports/impact`, em cada
  tema. Nenhuma outra rota teve expectativa visual alterada.
- Chromium completo: 185/185 no tema claro e 185/185 no escuro; Firefox: oito
  cenarios sem falhas. Uma primeira execucao escura capturou CLS 0,1842 em
  `/app/billing` compact (limite 0,1), rota nao alterada. A rechecagem isolada
  mediu 0,0319 e a repeticao completa passou, sem alterar limite ou baseline
  dessa rota. A primeira falha foi preservada no log local.
- Build final executado com Node 22.23.2 e pnpm 11.26.0. Os logs finais principais
  sao `browser-flow-test-1790211347727.log`,
  `browser-flow-browser-1790211394066.log` (claro),
  `browser-flow-browser-1790211981736.log` (escuro),
  `browser-flow-firefox-1790211491465.log` e
  `browser-flow-build-1790211872785.log`, todos em `.tmp`.

## Limites

Os testes financeiros nao movimentaram dinheiro produtivo. A inspecao local de
viewport nao e prova em iPhone fisico, e a geracao ESC/POS nao e impressao em
hardware. GitHub Actions continua uma pendencia conhecida do projeto. A prova
de deploy e de leitura dos dados produtivos deve ser registrada separadamente
apos o merge; este documento nao declara GO geral.
