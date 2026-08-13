# Checklist 38.5 — fechamento diário do piloto

Fonte: auditoria exaustiva 2026-08-11, §38.5. Executado **todo dia**, no fim da
operação. O objetivo é sair do dia com dinheiro reconciliado, filas vazias e
uma decisão explícita — continuar ou pausar — em vez de descobrir amanhã o que
aconteceu hoje.

Data: `____________`  Operador: `________________`

## Dinheiro

- [ ] **Caixa reconciliado** — fechamento do caixa com contagem física versus
  sistema; divergência documentada com motivo e valor, nunca "zerada" para
  fechar.
- [ ] **Pedidos por canal/status** — conferência do dia por canal (salão,
  retirada pública, delivery se ligado): nenhum pedido preso em status
  intermediário sem explicação.
- [ ] **Pagamentos/refunds** — todos os refunds do dia listados com motivo e
  autorizador; total de pagamentos bate com o total de pedidos fechados.
- [ ] **Tickets sem order** — zero comprovante público sem pedido
  correspondente; cada ocorrência é incidente de integridade (PUB-01), não
  ruído.

## Máquina

- [ ] **Jobs/outbox/DLQ** — `/health/operations/outbox` zerado ou drenando;
  DLQ vazia ou com plano por item (`docs/dlq-runbook.md`); nenhum job repetindo
  em loop.
- [ ] **Estoque anômalo** — sem saldo negativo nem consumo desproporcional ao
  vendido; anomalia registrada com hipótese antes de qualquer ajuste manual.
- [ ] **Backup agendado/último status** — cron de backup armado para hoje à
  noite; último resultado `COMMITTED` e watchdog silencioso
  (`docs/runbooks/backup-r2.md`).

## Encerramento

- [ ] **Incidentes** — todo incidente do dia registrado com impacto e estado
  (aberto/fechado); incidente aberto de dinheiro/tenant impede o item final de
  ser "continuar" sem mitigação escrita.
- [ ] **Feedback** — observações de operadores e clientes anotadas (inclusive
  "nada a relatar" — ausência registrada é diferente de ausência de registro).
- [ ] **Decisão continuar/pausar** — decisão explícita para amanhã, com nome e
  horário: continuar, continuar com escopo reduzido (flag desligada) ou pausar
  o piloto. Sem decisão registrada, o padrão é **pausado**.
