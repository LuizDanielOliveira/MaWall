# SLO inicial para comandos operacionais

As séries HTTP existentes dão um SLI de **disponibilidade do comando na API**,
não prova de liquidação financeira, entrega física ou jornada inteira no browser.
O objetivo inicial de engenharia é 99,5% em uma janela móvel de 28 dias. Não é
contrato comercial nem resultado já observado em produção.

| Jornada | POSTs incluídos, com ou sem prefixo `/v1` | Denominador | Falha |
| --- | --- | --- | --- |
| Pedido | `/orders`, `/orders/direct` | respostas 2xx + 5xx | respostas 5xx |
| Pagamento | `/bills/:id/payments` | respostas 2xx + 5xx | respostas 5xx |
| Entrega | `/delivery/:id/dispatch`, `/delivery/:id/deliver` | respostas 2xx + 5xx | respostas 5xx |

São tentativas HTTP terminadas e observadas, inclusive retries; não pedidos,
pagamentos ou clientes únicos. As recusas 4xx continuam visíveis nas séries HTTP,
mas não são sucessos nem entram nesse denominador. O SLI não cobre indisponibilidade
antes de chegar à API, guard que responda antes do interceptor, requests sem
conclusão, telemetria perdida, todas as rotas públicas, PSP ou GPS em segundo
plano. Os probes/deadman/alertas existentes continuam necessários.

`restaurant_os_journey_availability:ratio28d` existe somente com observações
elegíveis. Sem tráfego não retorna 100%; início de monitoramento com histórico
menor que 28 dias precisa ser tratado como cobertura parcial. A série agrega
tentativas por jornada, sem IDs de conta/pedido no rótulo.

`MaWallCommandBudgetBurn` exige, simultaneamente, consumo superior a 7,2 vezes
o orçamento de erro de 0,5% em 5 min e em 1 h, pelo menos 20 tentativas/5 min e
100/h, sustentado por 2 min. Cortes iniciais deliberados para avaliar o piloto;
dependem de calibração operacional. Baixo volume não prova saúde e pode ficar
abaixo desse alerta. O objetivo é tornar o denominador explícito e evitar que
um único retry em uma amostra pequena seja interpretado como pane geral.

Usamos `increase` em cada série antes de somar, preservando o tratamento de
reinício do contador documentado pelo
[Prometheus](https://prometheus.io/docs/prometheus/latest/querying/functions/#increase).
O desenho com janelas longa/curta segue o princípio descrito no
[Google SRE Workbook](https://sre.google/workbook/alerting-on-slos/); os números
acima são escolhas locais iniciais, não métricas certificadas do MaWall.

As simulações `alerts.test.yml` cobrem as três jornadas, recuperação, pouco
tráfego, séries ausentes, recusas de negócio e reset do contador. A entrega de
notificação a um destinatário real não foi executada. Os recibos de restore em
`artifacts/agency-evolution/` descrevem ensaios descartáveis; RPO com relógio
fixo de fixture não deve ser divulgado como RPO observado da produção.
