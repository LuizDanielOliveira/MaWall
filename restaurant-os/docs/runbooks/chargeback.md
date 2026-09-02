# Chargeback e disputa de cartão (Mercado Pago)

Este runbook cobre o que o sistema faz sozinho quando o Mercado Pago avisa que
um pagamento foi **contestado** (`in_mediation`), **estornado por força**
(`charged_back`) ou **devolvido no painel do provedor** (`refunded` sem
estorno pedido aqui) — e o que **o dono** precisa fazer, com prazos, no painel
do Mercado Pago. Vale para Pix e cartão online do link público e para a
maquininha (Point), porque no Mercado Pago pagamento é uma entidade só.

Desde 02/09/2026. Antes disso não havia estado, webhook, tela nem runbook:
a reconsulta devolvia "não pago", a cobrança ficava `SETTLED` e o dinheiro já
tinha saído da conta.

## O que o sistema faz sozinho

O corpo do webhook **nunca decide**. Ele só aponta qual pagamento (ou qual
chargeback) reconsultar; quem decide é a consulta autenticada ao Mercado Pago
com a credencial da filial dona da cobrança. Um aviso forjado, no máximo,
provoca uma consulta inócua.

| O provedor diz                         | Estado da cobrança                                       | Razão (conta)                                                                                         | Alerta                                                           |
| -------------------------------------- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `in_mediation` (cliente contestou)     | `DISPUTED`                                               | **não muda** — o valor pode voltar                                                                    | CRITICAL "Pagamento contestado pelo cliente: disputa aberta"     |
| `approved` de novo, sem disputa        | volta a `SETTLED` (ou `PAID` se ainda era pré-pagamento) | não muda                                                                                              | resolvido automaticamente                                        |
| `charged_back` (chargeback consumado)  | `CHARGED_BACK`                                           | estorno forçado (`PaymentReversal`, motivo "Chargeback confirmado pelo provedor") pelo valor debitado | CRITICAL "Chargeback consumado: o dinheiro saiu da conta"        |
| `refunded` **sem** estorno pedido aqui | `CHARGED_BACK`                                           | estorno forçado (motivo "Devolução feita no painel do provedor")                                      | CRITICAL "Estorno feito no Mercado Pago sem passar pelo sistema" |
| `refunded` **com** estorno pedido aqui | intocado                                                 | quem escreve é a fila de estorno (`RefundIntent`)                                                     | nenhum (é a nossa devolução chegando)                            |

Garantias:

- **Nada libera pedido novo.** O aceite do link público recusa (409, "Este
  pedido tem pagamento em disputa ou com chargeback") qualquer ticket com
  cobrança `DISPUTED`/`CHARGED_BACK`, no Pix e no cartão; ela não acende a
  fila e não migra para a conta. Um pré-pagamento contestado antes do aceite
  fica retido no ticket até a disputa ter desfecho: se a casa ganhar com o
  ticket ainda na fila, a cobrança volta a `PAID` e o aceite segue normal; se
  a casa ganhar e o ticket já tiver sido recusado, expirado ou cancelado pelo
  cliente, a devolução ao cliente nasce sozinha (`RefundIntent`) na mesma
  transação que restaura `PAID`.
- **Nada estorna por cima.** A tela da conta não oferece "Estornar" para
  cobrança em disputa ou com chargeback; a expiração do pedido também não cria
  devolução automática para ela. Devolver de novo seria pagar duas vezes.
- **O estorno forçado é idempotente.** A chave é
  `payment-charge-chargeback:{id da cobrança}`; reentrega do webhook ou
  "Reconsultar" na cobrança nunca lança duas vezes.
- **O marcador `CHARGEBACK_UNSETTLED:` nasce junto com o `CHARGED_BACK`**, no
  mesmo comando que muda o status, e só some quando o lançamento no razão
  conclui. Uma queda do processo entre a mudança de estado e o lançamento não
  deixa chargeback sem rastro: a cobrança aparece em "Dinheiro preso", e a
  reentrega do webhook, o **Reconsultar** e a varredura de conciliação (a
  cada 5 min) retentam pela mesma chave; o alerta é reemitido na retomada.
- **Se o razão recusar o lançamento** (caixa fechado), a cobrança fica
  `CHARGED_BACK` com o marcador, o webhook pede reentrega e o alerta diz que o
  razão ainda não bate. Abra o caixa (ou corrija a causa) e use **Reconsultar**
  na cobrança — ou espere a varredura. Se o pagamento **nunca entrou no razão**
  (registro no caixa recusado na liquidação), não há o que reverter: o marcador
  fica visível, o webhook responde OK (reentregar não criaria o lançamento) e o
  alerta manda conferir a conta manualmente antes de qualquer estorno.
- **O valor revertido** é o que o provedor afirma ter tirado
  (`transaction_amount_refunded`); se ele não informar um valor legível, o
  razão reverte o valor inteiro da cobrança (a leitura conservadora) e o
  extrato do provedor corrige na conciliação.

## Onde ver no painel

- **Central de ocorrências**: o alerta `PAYMENT_CHARGE_DISPUTED` (crítico,
  entrega imediata, sem silêncio noturno). A ação principal abre o extrato do
  gateway já na linha da cobrança.
- **Relatórios → Gateway → Dinheiro preso** (e a mesma lista no Caixa): a
  classe **"Contestação ou chargeback"**, com o rótulo "disputa aberta" ou
  "dinheiro já saiu". O status cru do provedor aparece ao passar o mouse no
  rótulo — é o que você cita ao suporte do Mercado Pago.
- **Conta**: o lançamento de estorno forçado aparece no histórico de
  pagamentos da conta, com o id do pagamento do provedor como referência.

## O que o dono faz — disputa aberta (`in_mediation`)

O prazo para responder corre **no Mercado Pago**, não aqui. Trate como se
fosse de poucos dias: uma contestação sem resposta é perdida por revelia.

1. Abra o painel do Mercado Pago → **Atividade** → localize o pagamento pelo
   id que está no alerta / na linha de "Dinheiro preso" (`providerChargeId`).
2. Entre na contestação (**Reclamações** / **Contestações**, conforme o
   painel mostrar) e leia o motivo alegado pelo cliente e o **prazo** para
   enviar documentação.
3. Responda dentro do prazo com o que o sistema já guarda do pedido:
   - nome, telefone e e-mail informados no pedido;
   - endereço e horário de entrega ou retirada;
   - itens e valor (a comanda);
   - comprovante de entrega (assinatura, foto, mensagem do cliente);
   - para cartão, o resultado do 3DS (`threeDSStatus` na cobrança): autenticado
     com sucesso desloca a responsabilidade para o emissor;
   - a bandeira e os quatro últimos dígitos (`cardBrand`/`cardLast4`).
4. **Não estorne e não aceite pedido novo** por esta cobrança enquanto a
   disputa estiver aberta.
5. Se a disputa for ganha, o Mercado Pago volta o pagamento a `approved`, o
   webhook reconsulta e a cobrança volta a `SETTLED` sozinha; o alerta se
   resolve. Se for perdida, o pagamento vira `charged_back` e o item abaixo
   se aplica.

**Reconsultar** não converge uma disputa: o poll da tela não reconsulta
cobrança já liquidada ou em disputa, de propósito (seria uma chamada de rede
por tela aberta). Se o webhook não chegar, reenvie a notificação pelo painel
do Mercado Pago (**Suas integrações → Webhooks → Histórico**) ou espere o
próximo aviso do provedor. O que **Reconsultar** faz é retentar o lançamento
no razão de uma cobrança `CHARGED_BACK` com o marcador `CHARGEBACK_UNSETTLED:`
(seção seguinte).

## O que o dono faz — chargeback consumado (`charged_back`)

O dinheiro **já saiu** da conta Mercado Pago da filial. O que resta:

1. Confira no painel do Mercado Pago se ainda cabe **recurso** e o prazo. Se
   couber, envie a documentação acima.
2. Confira na conta do sistema o lançamento de estorno forçado. Se a cobrança
   estiver com `CHARGEBACK_UNSETTLED:` em "Dinheiro preso", corrija a causa
   (normalmente caixa fechado) e use **Reconsultar** na cobrança até o
   marcador sumir — a varredura de conciliação também retenta sozinha.
   Enquanto isso o razão está errado pelo valor do chargeback. Se o alerta
   disser que o pagamento **não foi localizado no razão**, não registre
   estorno manual: aquele pagamento nunca entrou na conta, e provedor e razão
   já batem.
3. Decida a cobrança do cliente por outro meio, se couber (a conta volta a
   ficar em aberto pelo valor debitado).
4. Encerre a ocorrência na central como **revisada** — este tipo de alerta
   pode ser encerrado mesmo com o chargeback consumado, porque a causa é
   permanente; o encerramento fica auditado.

## O que o dono faz — devolução feita no painel do provedor

Alguém devolveu o dinheiro ao cliente **direto no Mercado Pago**, fora do
sistema. O razão foi ajustado. Descubra quem fez e por quê (painel → Atividade
→ o pagamento → detalhes da devolução) e, se foi indevido, trate com o cliente
— não há como "desfazer" uma devolução pelo sistema.

## Configuração exigida (uma vez, pelo dono)

- O webhook do Mercado Pago já é configurado por pagamento (`notification_url`)
  para o tópico **Pagamentos**; é por ele que `in_mediation`, `charged_back` e
  `refunded` chegam. Não há nada a fazer.
- O tópico **Chargebacks** (`topic_chargebacks_wh`) é opcional e chega **só**
  pelo webhook configurado na aplicação (painel do Mercado Pago → Suas
  integrações → a aplicação → Webhooks). Marque-o com a mesma URL
  (`MERCADOPAGO_WEBHOOK_URL`) e o mesmo segredo (`MERCADOPAGO_WEBHOOK_SECRET`).
  Ele traz o id do chargeback, não do pagamento; o sistema consulta
  `GET /v1/chargebacks/{id}` com a credencial da conta apontada pelo aviso
  (`user_id`) e converge os pagamentos listados pelo mesmo caminho do tópico
  de pagamentos. Sem esse tópico marcado, nada se perde: o tópico de
  pagamentos avisa a mesma mudança de status.
- Assinatura: a mesma verificação HMAC do tópico de pagamentos vale para o de
  chargebacks; aviso sem assinatura válida recebe 401 e não consulta nada.

## Prova ao vivo (Fase D)

A matriz ao vivo do cartão inclui um chargeback real. O evidence pack
(`payments-live.json`) precisa mostrar: o webhook recebido (assinado), a
reconsulta com `charged_back`, a cobrança em `CHARGED_BACK`, o
`PaymentReversal` com a chave `payment-charge-chargeback:{id}` e o alerta
`PAYMENT_CHARGE_DISPUTED` entregue. Sem isso, este runbook está provado só
contra o provedor dublado (`chargeback-e-disputa.spec.ts`,
`mercadopago-disputa.client.spec.ts`).

## Campos do provedor tratados como opcionais

Só `status`/`status_detail` e `transaction_amount_refunded` do pagamento e
`payments` do chargeback são lidos. Motivo da contestação, cobertura
(`coverage_applied`), prazo (`date_documentation_deadline`) e afins não são
lidos nem mostrados: leia-os no painel do Mercado Pago.

Limites conhecidos (decisão conservadora, registrada):

- **Devolução parcial feita no painel do provedor** não é detectada: o
  pagamento continua `approved` com `transaction_amount_refunded > 0`, e só o
  `status` decide. O extrato do provedor é a fonte para conciliar esse caso.
- **Extrato do gateway**: o bruto do gateway soma só cobranças `SETTLED`;
  depois de um chargeback a cobrança sai desse bruto, enquanto a seção por
  método mantém o pagamento menos o `PaymentReversal`. Os dois brutos diferem
  pelo valor do chargeback até o refinamento (bruto + estorno) entrar.
- **Chargeback com devolução nossa já morta na fila** (`RefundIntent` em
  dead-letter): a devolução morta não conta como "em andamento"; o estorno
  forçado é lançado aqui, e o runbook de dead-letter continua valendo para o
  lado do provedor.
