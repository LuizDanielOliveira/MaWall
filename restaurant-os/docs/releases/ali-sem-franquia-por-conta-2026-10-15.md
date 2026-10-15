# ALI sem franquia por conta

Decisao explicita do dono em 15/10/2026: retirar o orcamento da IA de todas as
contas, inclusive a demonstracao e contas futuras. Esta decisao substitui apenas
as exigencias de teto monetario e franquia de IA do escopo W1 de 11/10/2026.

- `ai.cost.daily.cents`, `ai.requests.month`, `ai.recommendations.monthly` e
  `ai.executions.monthly` resolvem limite efetivo `null`, inclusive quando ha
  valores antigos em planos ou overrides. O resumo de assinatura mostra a mesma
  politica aplicada na reserva de uso.
- `AI_DAILY_COST_CAP_CENTS` continua aceito como configuracao legada, sem bloquear
  chamadas nem exigir alteracao nas variaveis dos servicos existentes.
- Reservas, consumo, custo real e estimativas de chamadas continuam registrados;
  nenhum historico, plano ou assinatura precisa ser apagado ou migrado.
- Permanecem a autorizacao por usuario/filial, as capabilities habilitadas, a
  assinatura efetiva, os rate limits, a concorrencia, os tokens, o prazo e o numero
  de iteracoes por pedido. Limites de outros servicos nao mudam.
- O verificador de release passa a exigir medicao de custo sem teto por conta;
  todos os demais requisitos de provedor, privacidade e qualidade permanecem.

O custo cobrado pelo provedor continua existindo. Esta alteracao remove a
interrupcao causada pela franquia interna de uma conta; nao altera planos ou
credito do provedor. O comportamento e o mesmo em macOS e Windows porque a
politica e aplicada no servidor.
