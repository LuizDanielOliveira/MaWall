# Continuidade do software Orders — 21/10/2026

Este registro descreve codigo e testes locais. Nao e certificacao de hardware, aprovacao do provedor, publicacao ou ativacao de producao.

## Entrega atual

- Onboarding usa `FiscalReadinessService.readinessWithin(tx, scope)` do Focus e os mesmos bloqueios de cadastro, tributacao e ambiente. Fiscal continua opcional para go-live; prontidao homologacao nao declara producao habilitada.
- `terminal-orders-authorization.ts` reconsulta o grant por tenant, filial, ambiente e conta. Expiracao e revogacao sao lidas na reserva e antes de cada tentativa de criar order, inclusive retomada. Desligar a chave nao impede recuperar, cancelar ou liquidar dinheiro ja enviado.
- Grant exige SuperAdmin e StepUp para emitir/revogar; tem motivo, seis referencias de evidencia, conta, data e validade de ate 30 dias. O administrador precisa conferir as provas reais: preencher referencias nao certifica hardware automaticamente. Concessao/substituicao/revogacao sao auditadas e serializadas pelo lock da filial.
- PK11 tem API propria Orders; nenhuma chamada Smart/Pro usa o protocolo legado. Configuracao externa de loja/POS no Mercado Pago e requisito explicito, sem criar lojas/caixas duplicados automaticamente.
- Setup, conferencia e despareamento usam lease persistente de 10 minutos e CAS. Terminal fica fora de servico durante operacao. Timeout/falha conserva registro para nova conferencia. Resposta antiga nao reativa configuracao posterior. Reserva de cobranca toma o mesmo lock do terminal e rele prontidao/ocupacao.
- Rotas antigas de configuracao filtram LEGACY e recusam usar o protocolo antigo em terminal Orders.
- Webhook `order` verifica a assinatura existente do recurso da query e reconsulta a order usando a conta/ambiente da cobranca. Corpo do aviso nunca declara valor ou pagamento. Resposta perdida pode ser ligada por referencia exata, terminal e conta, sem repetir a criacao. Falha transitoria retorna retry ao provedor.
- Vigia de EXPIRED/CANCELLED/FAILED dentro de `terminalWatchUntil` procura pagamento tardio por order ou referencia exata; alerta o operador e conserva status fechado sem lancar dinheiro automaticamente. A revisao aprovada com order `action_required` pesquisa pagamentos sem reenviar a order; vazio, ambiguidade, divergencia ou indisponibilidade mantem o bloqueio.
- `terminalOrderPayload` congela todas as entradas de criacao antes do primeiro despacho. Alterar nome da filial, codigo da mesa, familia ou impressao nao muda o corpo de uma retentativa. Linha antiga ja despachada sem snapshot entra em vigia; nunca recebe um corpo reconstruido possivelmente diferente.
- `TERMINAL_ORDERS_SOFTWARE_READY=true` identifica o fluxo manual implementado (PK09/10/11 e interface), com revisao financeira e testes locais. Nao certifica hardware nem ativa a chave: `TERMINAL_ORDERS` e `TERMINAL_PAYMENTS` permanecem desligados por padrao. Producao exige certificacao administrativa e grant vivo da filial/conta. PK22 e evolucao v2 fora deste escopo, nao pre-requisito artificial do manual.

## Contrato para a tela de Recebimento

Todas as rotas usam tenant/filial da sessao, nunca do corpo. `GET /payments/terminals/orders` exige `settings.view`; as demais exigem `settings.manage`.

Excecao de leitura para caixa/garcom: `GET /payments/terminals/orders/available` exige `bill.payment.register`. Retorna somente `{ branchReleased, terminals: [{ publicId, label, family, isDefault, readiness }] }`, sem identificadores do provedor, serial ou cobrancas. A selecao e novamente validada sob lock na reserva.

| Metodo e caminho relativo | Entrada / comportamento |
| --- | --- |
| GET raiz | `{ accountLinked, environment, branchReleased, terminals }` |
| POST `/discover` | Retorna `{ devices, panel }`; leitura remota explicita |
| POST `/pair` | `{ deviceId, label, family: SMART ou PRO, homeSurface?: FLOOR/COUNTER/CASH/null, printOnTerminal?: boolean }`; cadastra fora de servico |
| POST `/:publicId/setup` | Solicita PDV; ainda precisa reiniciar/conferir |
| POST `/:publicId/verify` | Rele modo real e coloca em servico somente se PDV e, em producao, loja/POS presentes; requer autorizacao viva |
| PATCH `/:publicId` | label/family/homeSurface/printOnTerminal/active; `inService` aceita somente false |
| DELETE `/:publicId` | Solicita STANDALONE antes de remover linha; falha remota conserva registro fora de servico |

Parear, setup, editar e desparear exigem `Idempotency-Key`. Discover e verify usam leitura/convergencia e nao congelam resposta em recibo. Cada mutacao bem-sucedida retorna o painel atualizado.

Cada terminal retorna publicId, deviceId, label, family, homeSurface, printOnTerminal, active, inService, operatingMode, modeRequestedAt, modeCheckedAt, lastSeenAt, providerStoreId, providerPosId, readiness, setupInProgress, busy. Readiness e READY/BUSY/NEEDS_RESTART/NOT_PDV. `busy` identifica a cobranca pendente.

Tratar `TERMINAL_POS_REQUIRED` com instrucao para associar aparelho a loja e caixa no painel Mercado Pago, depois Conferir. `TERMINAL_SETUP_BUSY` pede aguardar operacao corrente; `TERMINAL_SETUP_STALE` pede nova conferencia. `TERMINAL_BUSY` exige terminar cobranca; `TERMINAL_CLAIMED_ELSEWHERE` exige desparear na filial anterior. Nenhum desses casos deve virar sucesso silencioso. Saida/desativacao local permanece acessivel com release/grant desligados.

## API administrativa de grants

`GET/POST /platform/tenants/:tenantId/branches/:branchId/terminal-orders-grants`; `POST /:grantId/revoke`. POST exige StepUp e Idempotency-Key. Emissao: reason de 12 a 500 caracteres, expiresAt ISO, evidence `{ version: 1, environment: production, accountRef, testedAt, cases: { sale, cancellation, interruption, resume, settlement, providerApproval } }`; cada referencia tem 12 a 1000 caracteres. Total serializado ate 8192. Revogar recebe reason. Visao retorna certificationConfigured e grants com evidencia e estado live; live nao substitui release/funcionalidades completas.

## Recuperacao humana PK10

`TerminalOrderReviewService` valida tenant/filial, conta receptora, ambiente, BRL, referencia, terminal e valor pela reconsulta autenticada antes da transacao. O comando rele a cobranca sob lock de Bill e PaymentCharge e recusa prova velha ou alvo alterado. As tres mutacoes usam journal de idempotencia e auditoria; repetir comando concluido nao exige uma nova resposta disponivel do PSP.

| Rota relativa a `/payments` | Contrato |
| --- | --- |
| GET `/terminal-charges/live?billId=UUID` | `bill.payment.register`; `{ charges, truncated }`, ate 100. Inclui PENDING, PAID ainda sem lancamento e tardios sem estorno solicitado; exclui historico SETTLED. O filtro de conta e opcional, sempre limitado a filial. |
| GET `/charges/:id/terminal` | `bill.payment.register`; visao atual, sem novo despacho. |
| POST `/charges/:id/terminal/review` | `bill.payment.register`, Idempotency-Key; `{ verdict: approved_on_device ou not_approved_on_device }`. Pagamento confirmado vence o relato humano. Sem captura, aprovado permanece REVIEW_SEARCHING; nao aprovado libera e vigia por 24 horas. |
| POST `/charges/:id/terminal/late-payment/adopt` | `bill.payment.register`, Idempotency-Key; `{ orderId?: string }`. Exige saldo e alvo livres, recusa estorno ja solicitado e usa liquidacao normal depois do commit. |
| POST `/charges/:id/terminal/late-payment/refund` | `bill.payment.reverse`, StepUp financeiro, Idempotency-Key; `{ reason: string de 3 a 280 caracteres, orderId?: string }`. Enfileira estorno total; nao envia dinheiro no request. |

O `orderId` nao e solicitado no caso normal: a referencia gravada e usada. Somente uma cobranca orfa sem ID retorna `TERMINAL_ORDER_REFERENCE_REQUIRED`; o operador pode informar a referencia obtida do provedor/suporte. O sistema faz GET e exige correspondencia da cobranca, aparelho e pagamento antes de vincular atomicamente. ID errado retorna `TERMINAL_REVIEW_IDENTITY_MISMATCH`; evidencia financeira incompatível retorna `TERMINAL_REVIEW_PAYMENT_REQUIRES_RECONCILIATION`. Adocao tambem recupera esse ID, para permitir devolucao posterior pelo mesmo protocolo. Nao se presume um caminho de cliques no painel Mercado Pago nao testado.

O worker chama [refund da order Point](https://www.mercadopago.com.br/developers/pt/reference/in-person-payments/point/orders/refund-order/post) com chave estavel `refund-intent:<id>`. HTTP 201 continua pendente: somente reconsulta que confirma estorno integral conclui a intencao. Parcial, 409/425/428 ou evidencia inconclusiva conservam conciliacao. Devolucao tardia sem recebimento local nao inventa pagamento nem reversao; devolucao de recebimento liquidado compensa exatamente o registro existente. Reversao manual nao disputa um journal Orders pendente; a compensacao interna confirmada continua disponivel. Alerta de dinheiro preso e resolvido apos liquidacao/adocao bem-sucedida ou confirmacao de refund; webhook repetido nao reabre pagamento tardio ja devolvido.

Busca vazia so e aceita como evidencia quando `paging.total` inteiro corresponde a lista completa. Resultado ilegivel, truncado ou de outra referencia e erro retentavel, jamais prova de ausencia. Desconto/alteracao de total em conta com cobranca terminal viva retorna `TERMINAL_CHARGE_LIVE_LOCK`.

## Fechamento do fluxo manual

1. PK10 implementa decisao humana auditada, adocao/estorno tardio, locks financeiros e idempotencia. As regressões incluem notificacao repetida apos devolucao, pagamento orfao seguido de adocao/estorno e disputa com reversao manual.
2. `PaymentPanel` monta `TerminalManualPayment`: selecao Smart/Pro, valor e parcelas, recuperacao apos recarga, retentativa da mesma intencao, consulta sequencial e cancelamento explicito. Cobranca viva bloqueia recebimento manual concorrente. `REVIEW`, `REVIEW_SEARCHING`, `LATE_PAYMENT` e `POST_BLOCKED` encaminham a recuperacao sem inventar conclusao.
3. A configuracao tem painel Orders proprio. Cache e operacoes visuais sao isolados por usuario/tenant/filial/sessao de suporte; respostas de uma tela desmontada nao atualizam a nova conta. O gateway confirma o estado novamente antes de cada comando financeiro.
4. A atestacao integral do candidato fica em `docs/releases/evidence/gate/`, separada dos testes focados abaixo. Dependencias externas permanecem: credenciais, loja/POS, provas reais do dispositivo/provedor e habilitacao administrativa. Nenhuma foi ativada por esta mudanca.

PK22 nao sera implementado neste lote: o DTO de criacao manual exclui `QUEUE` e `TERMINAL_APP`, e a fila compartilhada e outro fluxo v2. `finalListener`/`onChargeFinal` sao portas futuras, nao uma dependencia do despacho manual.

Contrato externo PK09 conferido na [documentacao oficial de notificacoes Point](https://www.mercadopago.com.br/developers/pt/docs/mp-point/notifications): tipo `order`, assinatura do recurso e consulta em `/v1/orders/{id}`. Nao confundir com notificacoes do protocolo legado.

## Limites de autorizacao

Revogacao reconsultada antes do efeito impede novos envios depois de observada. Uma requisicao ja despachada ao provedor pode concluir apos revogacao; ela precisa convergir/cancelar normalmente. Lease e CAS protegem estado local; o provedor nao oferece fencing token para impedir fisicamente uma requisicao ja em voo. Nao afirmar revogacao retroativa do dinheiro.

## Evidencia local deste lote

- API typecheck com Prisma atualizado: passou.
- 106 testes PostgreSQL passaram: terminal-orders-grants (inclui setup/lease), terminal-order-lifecycle, terminal-order-recovery, onboarding-branch-facts; banco descartavel criado e removido pelo runner.
- Apos PK09 e os hooks PK10/snapshot: 105 testes PostgreSQL passaram nas suites terminal-order-lifecycle, terminal-order-recovery e terminal-orders-grants. Incluem concorrencia de aviso/revisao, vigia tardia, isolamento da selecao, troca de familia exigindo nova conferencia e retentativas identicas apesar de cadastro alterado. Nao somar esses numeros como testes distintos: ha sobreposicao entre lotes.
- 63 testes unitarios de autorizacao, legado, release wall, tenant context e inventarios passaram; grafo de injecao tambem passou no lote anterior.
- PK10: 17 testes PostgreSQL passaram em `terminal-order-review.integration.spec.ts`, incluindo concorrencia adotar/estornar, replay com PSP indisponivel, recuperacao de ID orfao antes da adocao e estorno posterior, confirmacao apos HTTP 201, alertas e webhooks depois da devolucao, reversao manual concorrente e conciliacao externa com journal em dead-letter. Banco descartavel removido pelo runner.
- PK10: 328 testes unitarios passaram nas suites adapter Point Orders, classificacao de atencao, RefundIntentService e maquina terminal. Typecheck API, ESLint do escopo alterado, `check-tenant-query-scoping` e `git diff --check` passaram. Logs locais em `artifacts/fiscal-completion-20261021/pk10-*`; nao somar esses numeros com lotes anteriores sobrepostos.
- Revisao independente: 57/57 PostgreSQL de recuperacao passaram, incluindo corpo identico apos alterar `platformId`, null congelado e snapshot legado sem prova do corpo. Nenhum P1/P2 permaneceu aberto no fluxo financeiro revisado.
- Interface manual: 33/33 testes de componente/cliente/regressao, 3/3 de tipografia, 12 estados visuais e duas composicoes reais do PaymentPanel passaram. Configuracao Orders: 7/7 testes; gateway humano: 9/9, incluindo referencia obrigatoria para ordem orfa. Navegador local usa API simulada.
- Marcador de software pronto, certificacao e permissoes: 168/168 testes passaram com a configuracao final. Tambem foi testada a retomada de uma trava de software sem aceitar certificacao como contorno.
- Sem rede PSP, pagamento, nota real, certificacao fisica ou deploy.
