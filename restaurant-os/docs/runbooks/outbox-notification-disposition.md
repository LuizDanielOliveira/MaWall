# Encerrar notificações de estornos já conciliados

Este procedimento dispõe **avisos antigos**, não estornos nem dinheiro. A implementação
não autoriza executá-lo em produção. A aprovação humana do change record por lote,
prevista em `BLK-DLQ-AUTH-001`, continua necessária. Nenhum evento é alterado por
migração, deploy ou preview.

## Alcance fechado

Somente pares do mesmo tenant, filial, RefundIntent e partição no tópico legado
`restaurant.payments.v1`:

- `payment.refund.requested`, `DEAD_LETTER`, exatamente 10 tentativas;
- `payment.refund.dead_lettered`, `PENDING`, zero tentativas, posterior ao primeiro.

De 1 a 8 pares completos por chamada, sempre IDs exatos. Não há descoberta automática
nem seleção por idade, wildcard, limiar de health ou “todos”. Qualquer evento adicional
do mesmo agregado no tópico legado recusa o lote. Outra classe exige novo diagnóstico.

A transação revalida `SUCCEEDED/NOT_CAPTURED`, zero devolvido, cobrança sem captura
ou lançamento financeiro, auditoria de encerramento com autor/motivo e notificação
canônica em `billing.v1` já `PUBLISHED`, com recibo Inbox do consumer configurado e
hash do envelope compatível. Declaração do dono continua identificada como
`OWNER_ATTESTATION`, **sem se transformar em confirmação do PSP**.

O resultado é `SUPERSEDED_NOTIFICATION`, jamais `PUBLISHED`. Não há envio Kafka,
consulta PSP, reembolso, redrive ou alteração de RefundIntent/PaymentCharge.

## Preparação do operador

1. Publicar primeiro a migração `20261021020000_outbox_notification_disposition`
   mais a validação `20261021020001_outbox_notification_disposition_validate`,
   e os leitores atualizados em todas as APIs/workers/consumers. Durante rollout
   misto, o código antigo pode não reconhecer o novo enum e continuar tratando
   superados como predecessores bloqueantes. **Não executar apply durante rollout.**
2. Conferir versão publicada, prontidão do outbox e consumer, leases e quarentena.
   Disposição não resolve publisher parado nem jobs sem heartbeat.
3. Atualizar a investigação somente leitura. Confirmar que os 16 avisos de agosto
   ainda são aqueles diagnosticados; o relatório de 20/10 é histórico.
4. Preparar um change record aprovado pelo dono/Incident Commander contendo:
   tenant/filial, os IDs completos de cada par, evidências de encerramento/Inbox,
   motivo, autor da aprovação, janela e a decisão explícita de **encerrar apenas
   notificações sem movimentar dinheiro nem publicar mensagens antigas**. Calcular
   SHA-256 dos bytes do arquivo aprovado, guardar o arquivo em local privado.
   O servidor guarda o identificador/hash; não hospeda nem aprova o documento.
5. Entrar com conta administrativa habilitada em `SUPER_ADMIN_EMAILS`, sessão
   direta vigente e segundo fator recente. A API recusa sessão de suporte/impersonação
   no apply. Não usar senha de banco nem script SQL para substituir a operação.

## Preview e apply

No painel, abra **Plataforma → Encerrar notificações antigas da outbox**. A seção
começa recolhida e carrega seu código somente ao abrir; nenhuma consulta ou
disposição é enviada até uma ação do operador. Informe tenant, filial, IDs exatos,
identificador/hash do change record e motivo. Use **Conferir prévia somente leitura**,
compare eventos, provas e hashes com o documento aprovado, digite a confirmação
exata do servidor e marque a confirmação de aprovação humana. O botão **Encerrar
somente estas notificações** usa o fluxo central de segundo fator do painel.

Alterar os campos invalida a prévia; troca de sessão ou autorização impede usar
uma revisão antiga. Se o resultado do envio ficar incerto, mantenha a tela aberta:
**Repetir a mesma tentativa** preserva corpo e `Idempotency-Key` em memória, inclusive
ao recolher a seção. Não recarregue nem navegue para criar uma nova tentativa; se a
sessão ou a página for encerrada, investigue o resultado antes de reiniciar o fluxo.
Recusa por prova alterada exige nova leitura e revisão. Guarde o recibo confirmado
no change record e siga a conferência operacional abaixo. A tela não aprova o
documento nem substitui a autorização por lote exigida neste procedimento.

Use a API administrativa autenticada (mesmo protocolo de sessão/CSRF do painel).
Primeiro `POST /platform/outbox/notifications/preview`:

```json
{
  "tenantId": "UUID-DO-TENANT",
  "branchId": "UUID-DA-FILIAL",
  "eventIds": ["UUID-REQUESTED", "UUID-DEAD-LETTERED"]
}
```

O preview roda em transação `REPEATABLE READ READ ONLY`; devolve `batchDigest`,
`confirmation`, estados anteriores, hashes e vínculos das provas, sem payloads de
clientes. Compare o resultado com o change record. `409` recusa tudo e informa
`code`; não interpretar recusa como autorização para contornar predicados.

Para o primeiro par aprovado, `POST /platform/outbox/notifications/dispose` com
`Idempotency-Key` nova e estável para esta tentativa:

```json
{
  "tenantId": "UUID-DO-TENANT",
  "branchId": "UUID-DA-FILIAL",
  "eventIds": ["UUID-REQUESTED", "UUID-DEAD-LETTERED"],
  "batchDigest": "HASH-EXATO-DO-PREVIEW",
  "confirmation": "CONFIRMACAO-EXATA-DO-PREVIEW",
  "changeRecordId": "CHG-IDENTIFICADOR-APROVADO",
  "changeRecordSha256": "SHA256-DO-ARQUIVO-APROVADO",
  "reason": "Motivo conferido e aprovado para este par"
}
```

Preserve corpo e chave se a resposta se perder: repetir ambos devolve o mesmo
recibo transacional. Corpo diferente com a mesma chave é conflito. Uma segunda
chave não permite dispor os mesmos eventos novamente. Mudança entre preview e
apply (`OUTBOX_DISPOSITION_PREVIEW_STALE`) exige nova leitura e revisão; não
trocar o hash cegamente. Expiração do step-up exige renovar o segundo fator.

Sucesso retorna `commandId`, `batchDigest`, IDs e `disposed: 2` (ou tamanho do lote),
`providerMoneyMovement: false`, `brokerPublishes: 0`, `financialRecordsChanged: false`.
Cada evento mantém envelope, tentativas, erro, datas e `publishedAt: null`, com
um `OutboxNotificationDisposition` imutável. O comando grava uma auditoria
`outbox.notifications_superseded` na mesma transação. O commit é tudo ou nada.

## Conferência antes dos outros sete pares

- Contar duas disposições e os dois eventos `SUPERSEDED_NOTIFICATION`; conferir
  commandId, ator, motivo, hash do lote/change record e provas.
- Confirmar RefundIntent, PaymentCharge, lançamentos e recibos Inbox anteriores
  inalterados. Nenhum recibo Inbox artificial é criado.
- Confirmar que o relay não publicou esses IDs. O predecessor superado libera
  somente sucessores realmente pendentes; estes podem ser publicados normalmente.
- A métrica `restaurant_os_outbox_events{status="SUPERSEDED_NOTIFICATION"}`
  conta os superados separadamente. `DEAD_LETTER` e `PENDING` caem apenas na
  quantidade disposta. Nenhum alerta é silenciado e nenhuma prontidão é forçada.
- Repetir preview dos sete pares restantes e aplicar só após conferir o primeiro.
  Validar snapshot fresco de health e observar a janela definida no change record.

## Concorrência, retenção e recuperação

O apply trava RefundIntent → PaymentCharge → eventos, em ordem determinística,
revalida provas e usa CAS. `lock_timeout=1s`, `statement_timeout=5s`, transação
limitada a 15s: lock concorrente prolongado recusa a operação em vez de prender
o sistema. O preview tem limite de 12s. Não repetir indefinidamente durante pico.

O Inbox toma lock compatível com essa serialização antes de inserir recibo de um
evento legado. Se o consumo terminou primeiro, a disposição recusa. Se a disposição
terminou primeiro, consumo tardio falha **antes de executar efeitos**; investigue
a entrega inesperada, sem redrive automático. O mecanismo não declara que uma
mensagem com resultado histórico ambíguo jamais esteve no broker.

Recibos são `ARCHIVE_ONLY`, protegidos contra UPDATE/DELETE/TRUNCATE. O envelope
superado é imutável, e o fechamento publicado que sustenta a prova é preservado
por FK e excluído da retenção de envelopes publicados. Inbox/auditoria mantêm suas
políticas existentes. Não desabilitar triggers para “limpar” esses registros.

Antes do apply, a retenção também preserva os dois tipos de fechamento canônico
em `billing.v1` enquanto houver qualquer metade do aviso legado em
`restaurant.payments.v1` ainda `PENDING`, `PROCESSING`, `FAILED` ou `DEAD_LETTER`,
no mesmo tenant, filial e agregado `RefundIntent`. Uma filial nula só corresponde
a outra nula para preservar investigação; isso não a torna elegível ao endpoint.
Não é preciso já existir disposition para preservar a prova. Outros envelopes
publicados e fechamentos sem aviso legado pendente continuam sujeitos aos 30 dias.
A consulta pode usar o índice existente de tenant/tipo/agregado e restringe cada
correlação ao mesmo tenant.

Isso não recupera envelopes removidos anteriormente. `CLOSURE_DELIVERY_MISSING`
continua bloqueando o lote: uma auditoria ou um Inbox próximo no tempo não substitui
o envelope original nem comprova o vínculo pelo hash. Não fabricar um fechamento,
republicar estorno ou relaxar o preview. Preservar as evidências existentes e
investigar uma cópia original verificável em recuperação separada. Backfills externos
de eventos legados exigem coordenação própria com a retenção; os escritores atuais
publicam somente no tópico canônico.

Migração usa espera de lock de 1s e statement de 10s, sem backfill. A constraint
de estado é ampliada atomicamente como NOT VALID; a validação vem em migração
separada, com lock de 1s e statement de 5min, permitindo leituras/escritas normais.
Se a criação
de triggers/estrutura não adquirir lock, a transação de estrutura reverte; o valor
de enum, aditivo, pode já existir. Resolver a migração falhada conforme o runbook
de migrações e repetir fora de pico; não apagar o valor de enum.

**Depois do primeiro apply não existe undo automático.** A partição pode já ter
liberado eventos posteriores. Rollback de aplicação precisa manter suporte ao
novo estado. Reabertura seria outra operação, com investigação de ordem/efeitos,
aprovação e implementação auditada; este endpoint não a oferece. Antes de qualquer
apply, rollback de código pode deixar tabela/enum aditivos sem uso.

## Prova local

`outbox-notification-disposition.integration.spec.ts` usa apenas PostgreSQL
descartável e fixtures locais: preview sem escrita, concorrência administrativa,
replay, prova alterada, escopo, lote parcial, estado inválido, captura conflitante,
Inbox atrasado, relay, métricas, retenção e imutabilidade. O HTTP/PSP não é substituído
por um mock “bem sucedido”: o serviço não possui essas dependências.

Os testes locais não executam a decisão de disposição em produção. Aprovação do
lote, passo administrativo e comprovação operacional permanecem posteriores.
