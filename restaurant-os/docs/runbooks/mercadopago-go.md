# Mercado Pago — prova financeira real e cenários controlados (schema v2)

Este roteiro preserva Pix e cartão reais. Seu objetivo é distinguir três coisas:
código implementado, operações financeiras efetivamente observadas e autorização
formal de lançamento. Uma não substitui a outra.

O pacote `payments-live.json` v2 é validado por
`scripts/check-payment-live-evidence.mjs`. Ele **não é**, sozinho, o receipt
assinado de promoção de `go-promotion.md`. Aceitar sua estrutura não declara GO.

## 1. Limites de segurança obrigatórios

- Não desligar `PUBLIC_PIX_ONLINE` ou `PUBLIC_CARD_ONLINE`, revogar a conta
  comercial, trocar credenciais da filial ou interromper consumidores para
  “fazer o teste passar”.
- Não provocar DLQ desvinculando a conta que recebe vendas reais. A versão
  anterior deste roteiro fazia isso; esse procedimento foi retirado.
- Não orientar uma contestação bancária fictícia. Disputa de teste somente
  pelos mecanismos autorizados pelo PSP; uma disputa legítima existente pode
  ser observada com autorização, sem fabricar seu fato gerador.
- Valores e participantes das transações reais devem ser previamente
  autorizados pelo responsável. Usar pedido de teste identificável, valor
  mínimo permitido pelo PSP, pagador consentido e orçamento limitado.
- Cenários de falha usam filial/tenant separados e conta de teste autorizada,
  sem compartilhar credenciais de recebimento com a operação comercial.
  Acompanhar a saúde da filial comercial antes, durante e depois.
- Não gerar uma segunda cobrança para “resolver” timeout ou estado desconhecido.
  Primeiro consultar o PSP e reconciliar a mesma operação.
- Não publicar tokens, CPF, PAN, CVV, assinaturas de webhook nem dados pessoais.
  Comprovantes completos ficam no armazenamento de evidências com acesso
  controlado; o pacote contém somente identificadores permitidos e digests.

## 2. Escopo aprovado, antes da coleta

O pacote declara `releaseProfile`, mas não escolhe sozinho o que pode dispensar.
O operador/verificador fornece separadamente o perfil esperado e o SHA-256 do
**manifesto do candidato revisado**. A CLI confere o arquivo contra esse digest
e deriva o escopo de `betaProfile`:

| Perfil              | Pix real    | Cartão real | Point          |
| ------------------- | ----------- | ----------- | -------------- |
| `beta-online`       | obrigatório | obrigatório | fora do escopo |
| `online-with-point` | obrigatório | obrigatório | obrigatório    |

`PUBLIC_PIX_ONLINE` e `PUBLIC_CARD_ONLINE` precisam estar declarados `"true"`
em ambos os perfis. `TERMINAL_PAYMENTS` deve ser exatamente `"false"` ou
`"true"`, respectivamente. O produtor não pode retirar casos Point de um
manifesto que exige Point.

O digest esperado deve vir da revisão do candidato, não ser copiado de um
manifesto fornecido pelo próprio pacote. O verificador final ainda precisa
atar manifesto/configuração/deploy ao SHA e à frota autenticada.

### Point não é liberada por este roteiro

O beta mantém `TERMINAL_PAYMENTS=false`. Enquanto a capacidade continuar em
`BETA_BLOCKED_CONDITIONAL_CAPABILITIES`, definir `true` em produção faz o
preflight recusar a inicialização da API. **Não ligar essa variável diretamente.**

Se Point fizer parte da oferta, primeiro homologar venda, cancelamento,
queda, retomada e settlement no equipamento real em ambiente autorizado;
revisar a remoção da barreira e testes; aprovar o perfil; implantar; somente
depois ativar a configuração aprovada. Não usar `NODE_ENV` incorreto para
contornar o bloqueio de produção.

## 3. Pré-requisitos da prova financeira

1. Fixar o candidato e obter sua identidade autenticada. Registrar SHA completo,
   deployment da API, schema/fingerprints, filial e conta que recebe.
2. Em Conta que recebe, confirmar vínculo `ACTIVE`, `linked=true`,
   `cardReady=true` e ambiente `production`. Conta antiga pronta para Pix
   não prova que o cartão está pronto; conferir o estado efetivo da loja.
3. Conferir OAuth por filial, collector correto, callback e webhook HTTPS:
   `MERCADOPAGO_REDIRECT_URI`, `MERCADOPAGO_WEBHOOK_URL`, autenticação de
   webhook configurada e sem token global de recebimento.
4. Conferir o comportamento efetivo do job `payment.reconcile`. O padrão
   `PAYMENT_RECONCILE_ENABLED=auto` é ligado; somente `false` o desliga.
   A ausência de `true` explícito não demonstra desligamento. Exigir scheduler,
   worker vivo, execução concluída e resultados de reconciliação/estorno.
5. Confirmar atenção financeira, alertas, responsável e canal de suporte.
   Não começar transações se há divergência de identidade ou dúvida sobre
   a conta que receberá.

Registrar `PaymentCharge.id`, `RefundIntent.id`, filial e request IDs como
UUID; IDs de pagamentos/estornos Mercado Pago no formato aceito pelo contrato.
Nunca usar chave pública/token/CPF como identificador de prova.

## 4. Matriz obrigatória v2

O topo `environment: "production"` identifica a prova financeira comercial.
**Cada caso também declara seu próprio ambiente e sua própria filial.** Não
interpretar o topo como afirmação de que os ensaios de sandbox moveram dinheiro.

| Caso                 | Ambiente                                    | Evidência mínima                                                                       |
| -------------------- | ------------------------------------------- | -------------------------------------------------------------------------------------- |
| `pix-minimo`         | `production`, filial comercial              | Pix pago, webhook autêntico/reconsulta, mesmo valor e collector, liquidação no sistema |
| `pix-replay`         | `production`, mesma cobrança                | replay autorizado sem duplicação financeira                                            |
| `pix-reconcile`      | `production`, mesma cobrança                | job efetivo sem segundo pagamento                                                      |
| `pix-refund`         | `production`, mesma cobrança                | devolução total confirmada pelo PSP e pelo pagador                                     |
| `card-frictionless`  | `production`, filial comercial              | captura real, valor/collector/taxas observados; não inventar status 3DS                |
| `card-refund`        | `production`, cartão de `card-frictionless` | estorno real e confirmação financeira                                                  |
| `card-challenge-3ds` | `sandbox` ou `isolated-production`          | desafio determinístico autorizado pelo PSP e autenticação confirmada                   |
| `card-recusa`        | `sandbox` ou `isolated-production`          | recusa controlada e classificação correta, sem nova cobrança automática                |
| `reconcile-preso`    | `sandbox` ou `isolated-production`          | recuperação de caso preso e alerta                                                     |
| `dlq-controlada`     | `sandbox` ou `isolated-production`          | retry esgotado, alerta e redrive autorizado ou encerramento sem captura                |
| `disputa-controlada` | `sandbox` ou `isolated-production`          | mecanismo de disputa autorizado, estado/alerta/razão e desfecho observado              |
| `point-pagamento`    | `production`, somente perfil Point          | venda no equipamento e pagamento recebido                                              |
| `point-cancelamento` | `production`, somente perfil Point          | outra intenção cancelada, sem pagamento                                                |

Os seis casos financeiros online não podem ser substituídos por sandbox.
Os cinco cenários controlados continuam obrigatórios; não foram dispensados.
`isolated-production` significa infraestrutura de produção com filial/conta
de ensaio separadas, não a filial comercial. Esse rótulo não é uma variável
`NODE_ENV`. A CLI rejeita caso controlado com o `branchId` comercial.

### 4.1 Pix real: uma cobrança, quatro verificações

Criar pedido autorizado pela loja pública, pagar o QR no banco do participante
e comparar tela do cliente, pedido no painel, PSP e razão. Não aceitar apenas
a aparência de “Pix aprovado”. Conferir valor e conta beneficiária.

Reentregar a notificação pela ferramenta autorizada do PSP ou usar replay
assinável autorizado, sem divulgar assinatura. Confirmar ausência de segunda
cobrança, duplicação de caixa e duplicação de pedido. Observar a varredura
`payment.reconcile` sobre a mesma cobrança. Solicitar devolução total pelo
fluxo normal e conferir `RefundIntent=SUCCEEDED`, comprovante do PSP e retorno
ao pagador. Os quatro casos usam os mesmos IDs, valores e ordem temporal.

### 4.2 Cartão real e desafio determinístico são provas diferentes

A captura real deve usar Secure Fields do provedor, conta habilitada e pagador
consentido. O emissor decide se uma transação real pede desafio. Não alterar
a integração para um modo inexistente nem repetir compras até provocar
autenticação. Se o cenário observado difere do planejado, registrar a verdade
e replanejar com o PSP.

Para 3DS determinístico, usar o cenário documentado/habilitado pelo PSP em
sandbox, ou conta isolada de produção expressamente autorizada. Observar
abertura do desafio, autenticação concluída, atualização do pagamento e tela.
Interrupção/reabertura e recusa também precisam de cobertura de navegador.

`threeDSStatus: "authenticated"` não pode ser inferido de mera captura,
`CHALLENGE_REQUIRED`, pop-up aberto ou texto da loja. O caso exige
`providerProof` com origem `SIGNED_WEBHOOK` ou `AUTHORITATIVE_REQUERY`,
estado `THREE_DS_AUTHENTICATED` e SHA-256 de comprovante API/webhook.
Se o PSP não fornece essa comprovação no fluxo escolhido, o caso continua
pendente até definir uma fonte verificável; não preencher o campo por suposição.

O estorno financeiro usa o cartão real de `card-frictionless`, nunca a
cobrança sandbox de desafio. Conferir valor integral e confirmação do PSP.

### 4.3 Reconciliação e DLQ sem interromper a loja

Usar conta e filial de ensaio separadas. Em sandbox, falhas podem ser induzidas
pelo mecanismo autorizado do provedor ou por um harness isolado. Em produção
isolada, é necessária autorização de janela, limite e método que não afete
a filial comercial. Não revogar vínculo de vendas para gerar falha.

Observar criação do intent, retentativas, `DEAD_LETTER`,
`PAYMENT_REFUND_DEAD_LETTER`, recebimento humano e redrive auditado. A chave
do estorno deve permanecer a mesma. “Encerrar sem devolver” com
`SEM_CAPTURA` somente quando a consulta autoritativa confirma que nunca houve
captura; não serve para apagar dívida com cliente.

Registrar exatamente qual falha foi induzida, em qual ambiente, como ficou
restrita ao ensaio e como foi resolvida. Os contadores da operação comercial
devem permanecer saudáveis.

### 4.4 Disputa controlada, nunca uma contestação fictícia

Usar evento/cenário de homologação autorizado pelo PSP. Não instruir o portador
a alegar fraude ou contestar compra legítima somente para cumprir checklist.
Uma ocorrência legítima pode ser usada somente com autorização e rastreabilidade.

O caso `disputa-controlada` referencia a cobrança de `card-challenge-3ds`,
no mesmo ambiente/filial e com o mesmo valor; essa cobrança não pode ter sido
usada em `card-refund`. Confirmar `DISPUTED`, alerta
`PAYMENT_CHARGE_DISPUTED`, atenção `DISPUTE` e resolução:
`dispute-won`/`DISPUTE_WON` ou `charged-back`/`CHARGED_BACK`.
Exigir comprovante do provedor por consulta autoritativa/webhook autenticado.

Homologação de software não prova os prazos contratuais, taxas e perdas reais
de uma disputa. Registrar essa limitação e obter a aceitação aplicável.
Não declarar que sandbox satisfaz silenciosamente a política assinada de GO.

## 5. Formato e validação

Schema v1 é histórico e não é aceito como v2. Não trocar apenas
`schemaVersion`: preencher campos novos com evidência efetivamente coletada.

Campos de topo: `schemaVersion: 2`, `releaseProfile`, `candidateSha`,
`branchId` comercial, `environment: "production"`, `executedAt`, `cases`.
Cada caso exige `environment`, `branchId`, os IDs do cenário, horários e
`receipts`. Casos de desafio/disputa exigem também `providerProof`:

```json
{
  "source": "AUTHORITATIVE_REQUERY",
  "observedStatus": "THREE_DS_AUTHENTICATED",
  "sha256": "<digest real de 64 caracteres do comprovante>"
}
```

Esse digest deve coincidir com um receipt `api-response` ou
`webhook-delivery`. O validador local verifica formato e referências, **não
autentica por conta própria a consulta ou o arquivo remoto**. O coletor e o
revisor devem conferir os bytes, a origem e os fatos no PSP.

Exemplo de comando (substituir os valores pelos aprovados):

```bash
pnpm check:payment-live-evidence -- \
  --file=docs/releases/evidence/payments-live-<data>.json \
  --expect-sha=<SHA-completo-aprovado> \
  --expect-branch=<Branch.id-comercial> \
  --expect-profile=beta-online \
  --release-manifest=docs/releases/rel-00-beta-candidate.json \
  --expect-manifest-sha256=<digest-revisado-do-manifesto>
```

A CLI rejeita argumentos duplicados/desconhecidos, binding ausente, digest ou
perfil divergente, casos faltando, sandbox no lugar de dinheiro real, valores
inconsistentes, cronologia impossível e refund/disputa da mesma cobrança.
Imprime separadamente `liveMoneyCases` e `controlledCases`, além de
`validation: "structure-and-bindings-only"` e `promotionEligible: false`.

## 6. Fechamento e fronteira com a promoção

1. Revisar os comprovantes reais, referências/digests e execução no candidato.
2. Confirmar novamente conta, pagamentos ativos, filas/alertas e identidade.
3. Anexar o pacote com classificação fiel de ambientes e as aprovações.
4. Executar os demais gates e o fluxo de promoção, sem editar estados de GO
   manualmente ou transformar um teste em atestado operacional.

**Limite explícito:** o receipt principal ainda possui contrato próprio de
`payments-live` em produção e recusará evidência sandbox incompatível.
Este v2 não altera esse contrato nem entrega aprovação de lançamento.
A aceitação de homologação determinística como evidência separada precisa de
revisão versionada de política, schema, coletor e testes do fluxo de promoção.
Até essa revisão e as provas reais necessárias, o gate permanece NO-GO.

A criação de ferramentas ou uma suíte verde não encerra automaticamente
pagamentos, tenant, backups/restore, segurança ou FIELD. Nenhuma etapa deste
roteiro autoriza desligar Pix/cartão reais.
