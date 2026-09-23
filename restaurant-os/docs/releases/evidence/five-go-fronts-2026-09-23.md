# Cinco frentes de GO — entrega e limites de 23/09/2026

**Atualização:** a [continuação das provas](go-closure-followup-2026-09-23.md)
registra a verificação de `1195aaea` e corrige a interpretação do rollback
histórico abaixo: `276921da → efc3b53f` usava artefatos iguais e não atendia ao
fallback do manifesto. A prova válida posterior é `1195aaea → 6d720b20 → 1195aaea`.

Esta rodada executa o trabalho técnico disponível nas cinco frentes solicitadas.
Capacidade do banco, GitHub Actions sem orçamento e aprovação externa do iFood
permanecem fora da execução por decisão do titular. Essa exclusão não muda os
critérios globais de promoção: **NO_GO e promotionEligible=false permanecem**.

| Frente | Comprovado nesta rodada | O que ainda impede conclusão integral |
| --- | --- | --- |
| Filas, workers e conta nova | Três ensaios de processo locais PASS: background, conta nova e Kafka/outbox. Bind loopback configurável com 97 contratos aprovados. | Gate formal no SHA final; passivos produtivos de DLQ têm tratamento separado. |
| Recuperação | Backup real schema 256 restaurado com API, três workers e Redis; 444 métricas preservadas. Rollback local 276921da → efc3b53f → 276921da passou. | Três backups naturais no schema atual, imagem/rota cloud, recuperação de segredos/filas e RTO/RPO de desastre. |
| Exceções financeiras | Encerramento “sem captura” passa a rejeitar evidência de pagamento sob lock; concorrência e idempotência exercitadas. Censo completo de 71.042 envelopes Redis. | Disposição auditada de cada refund/outbox pendente e provas externas ainda ausentes. Nenhuma cobrança, estorno ou descarte em massa foi feito nesta rodada. |
| Monitoramento | Watchdog natural 8/8 saudável após carência; oito jornadas sintéticas naturais; Luiz confirmou recebimento no Discord e assumiu a resposta. | Encerramento de incidente cronometrado, findings de recuperação da frota e observação própria após nova publicação. |
| Campo móvel | Relato do titular: fluxo normal no iPhone 12/Safari funcionou. Quatro casos Chromium controlados já passaram; roteiro físico pronto. | Titular só poderá testar depois. Rede/teclado/GPS/recuperação física continuam pendentes. |

## Evidências e escopo

- [Processos reais e isolamento local](go-process-proof-2026-09-23.md): APIs,
  Redis e Redpanda privados; conta do zero em 40 chamadas HTTP; crash/restart,
  deduplicação, quarentena e recuperação de falha transitória. A tentativa
  interrompida pelo Docker está preservada, separada da repetição aprovada.
- [Recuperação e monitoramento](recovery-monitor-close-five-2026-09-23.md):
  provas referem-se à publicação `276921da`, com hashes e horários próprios.
  Não certificam automaticamente o próximo merge.
- [Exceções financeiras e plano da fila](financial-exceptions-closure-2026-09-23.md):
  correção de encerramento sem captura, provas concorrentes, censo completo e
  separação entre a DLQ Redis e os 16 eventos financeiros na outbox.
- [Roteiro cloud](cloud-recovery-execution-plan-2026-09-23.md): ainda faltam
  acesso executável à imagem original e bloqueio de saída comprovado no Hobby.
  Não está pronto para aprovar gasto; nenhum recurso temporário cloud foi criado.
- [Campo móvel](mobile-field-status-2026-09-23.md): registro do que o titular
  efetivamente testou e dos limites dos testes controlados. O
  [roteiro do iPhone](../../runbooks/iphone-safari-checkout-field.md) permite
  começar por endereço/teclado e perda de rede sem gerar cobrança.

## Dependências que não podem ser encerradas por declaração

Os backups mais recentes são de schemas 256, 254 e 251. Com a frequência diária
atual, três dias consecutivos no schema 256 só podem existir a partir de 25/09,
se as próximas execuções passarem e não houver nova migration. A origem natural
também precisa ser comprovada; o horário compatível com cron não basta.

O censo Redis é diferente das intenções de estorno e da outbox PostgreSQL. Tarefas
periódicas antigas podem ser substituídas por ticks atuais, mas o descarte auditado
gera journal, itens e auditoria. Liberar os 71 mil grupos de uma vez criaria mais
de 142 mil linhas, além de auditoria/WAL, no banco quase cheio. Por isso o plano
exige lote limitado, medida de espaço e saúde atual antes de qualquer execução;
a flag global de descarte permanece como observada.

3DS depende das possibilidades oferecidas pelo provedor e da decisão do emissor.
Não se fabrica um desafio ou chargeback real para produzir um recibo. Provas
controladas, sandbox e transações reais devem aparecer com seus limites próprios.

As provas locais e as leituras produtivas ficam vinculadas a suas identidades.
Depois do merge, o preflight, o verificador completo e a observação da publicação
devem registrar o SHA final. Nenhum gate foi desabilitado para chamar a rodada de
concluída, e não foi emitido receipt de promoção.
