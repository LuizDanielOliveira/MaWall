# Conciliação do custo de IA

`AiProviderTelemetry` passa a distinguir a reserva conservadora, o custo
calculado pelo uso retornado e o custo faturado (inicialmente `null`). O campo
legado `AiPromptLog.costCents` mantém seu contrato para não enfraquecer quotas:
uso calculado quando os contadores estão completos, reserva conservadora na falha
ou no sucesso sem consumo informado. Os adaptadores marcam contadores obrigatórios
ausentes ou inválidos como desconhecidos, inclusive em uma tentativa de fallback.
O gateway mantém toda a reserva nas duas rotas; a telemetria grava
`reserved_on_missing_usage` e custo calculado `null`. Zero explicitamente informado
continua válido. Resposta válida não prova custo conhecido. Cada recibo ganha `attemptId`, versão da tabela,
moeda estimada BRL, câmbio de referência 5 e sua versão. O câmbio de referência
não é a taxa efetiva da fatura; nenhum preço foi atualizado nesta evolução.

O gateway transmite a reserva das duas rotas (resposta e pesquisa) ao recibo de
sucesso. Prompts, respostas, bytes, assinatura de raciocínio e dados de clientes
não entram na exportação de conciliação.

## Execução offline

Em `services/api`, use:

```text
pnpm ai:cost:reconcile --input=exportacao-autorizada.json --output=conciliacao.json
```

O schema estrito está em `src/core-ai/common/cost-reconciliation.ts`. Recebe
período UTC `[start,end)`, tentativas normalizadas de `AiPromptLog` e linhas de
uma exportação financeira autorizada, com hash do arquivo de origem e referência
da autorização de exportação. Valores são centavos inteiros em BRL; exportações
em outra moeda devem passar por conversão contábil rastreável antes desta
comparação. Créditos da fatura podem ser negativos. O comando não busca faturas,
acessa banco, faz chamadas pagas, modifica limites nem sobrescreve relatório.

O exportador deve mapear explicitamente `tenantRef`, provider, modelo, workload,
data, `attemptId`, os dois custos estimados e versões, sem conteúdo textual.
Para registros legados sem os novos campos, não fabricar reserva nem uso de
falha: requerem classificação separada antes de participar desse schema.
`flowRef`/`flowCompleted` são opcionais e dependem de correlação comprovada pela
aplicação/exportador; sucesso de uma chamada ao modelo não prova fluxo concluído.

A fatura só é alocada a tenant/workload quando a exportação fornece ambos.
Totais organizacionais ficam em grupos não alocados; não são distribuídos por
proporção. Retries não podem duplicar `attemptId` ou linha de fatura. Diferença
de custo fica `null` se há uso desconhecido, fatura ausente ou só um agregado
organizacional. Custo por fluxo é delimitado ao grupo tenant/provider/modelo/
workload; não somar médias entre modelos como se fossem a jornada completa.

Os testes usam dados sintéticos. Não houve importação de fatura real ou
autorização de treinamento/provedor, e não se afirma economia percentual.
