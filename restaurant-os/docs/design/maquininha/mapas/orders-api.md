# Mapa da API de Orders do Mercado Pago para Point (lido em 15/10/2026)

Pesquisador: agente de pesquisa da API (somente leitura no repo). Fonte primária: `mercadopago.com.br/developers`.
Como foi lido: as páginas de referência e de guia têm versão `.md` (ex.: `.../create-order/post.md`); baixei por `curl` e li **inteiras** (cópias em `scratchpad/maq/raw/`). As `.md` de referência vêm em inglês mesmo sob `/pt/`. Onde só consegui resumo (WebFetch), digo.

Legenda: **DOC** = está escrito na fonte citada. **INFERÊNCIA** = deduzido de exemplos ou de páginas vizinhas, não afirmado. **NÃO DOCUMENTADO** = procurei e a fonte não diz. **NÃO MEDIDO** = só um teste real responde.

## Fontes

| Id | URL | O que é |
| --- | --- | --- |
| R1 | https://www.mercadopago.com.br/developers/pt/reference/in-person-payments/point/orders/create-order/post | Referência: criar order (lida inteira, `.md`) |
| R2 | .../point/orders/get-order/get | Referência: consultar order (inteira) |
| R3 | .../point/orders/cancel-order/post | Referência: cancelar (inteira) |
| R4 | .../point/orders/refund-order/post | Referência: reembolsar (inteira) |
| R5 | .../point/orders/simulate-order/post | Referência: simular estado (inteira) |
| R6 | .../point/terminals/get-terminals/get | Referência: listar terminais (inteira) |
| R7 | .../point/terminals/update-operation-mode/patch | Referência: modo de operação (inteira) |
| R8 | .../point/pos/create-pos/post | Referência: criar caixa (lida até os erros) |
| R9 | .../point/overview | Índice da referência Point (inteiro) |
| R10 | .../point/impressions/create-terminal/post, get-action/get, cancel-action/post | Referência: ações de impressão (erros e estados lidos) |
| D1 | https://www.mercadopago.com.br/developers/pt/docs/mp-point/overview | Guia: visão geral e aparelhos (inteiro) |
| D2 | .../docs/mp-point/payment-processing | Guia: criar, cancelar, reembolsar, consultar (inteiro) |
| D3 | .../docs/mp-point/resources/status-order-transaction | Estados e diagrama (resumo WebFetch) |
| D4 | .../docs/mp-point/notifications | Webhook `order` e assinatura (`.md` inteiro, 43 KB, buscado por trecho) |
| D5 | .../docs/mp-point/configure-terminal | Lojas, caixas, modo PDV, login no aparelho (`.md` + resumo) |
| D6 | .../docs/mp-point/configure-printings | Impressão (inteiro) |
| D7 | .../docs/mp-point/integration-test | Testes e aparelho virtual (`.md` + resumo) |
| D8 | .../docs/mp-point/go-to-production | Ir para produção (`.md` + resumo) |
| D9 | .../docs/mp-point/resources/troubleshooting | Problemas comuns (resumo) |
| D10 | .../docs/mp-point/resources/migrate-payment-intent-to-orders | Migração da API legada (resumo das duas metades, 114 KB) |
| D11 | .../docs/mp-point/optional-notifications | Tópicos opcionais (resumo) |
| D12 | .../docs/mp-point/resources/test-accounts | Contas de teste (inteiro) |
| D13 | .../docs/mp-point/resources/application-details | Detalhes da aplicação, medição (trecho) |
| D14 | https://www.mercadopago.com.br/developers/pt/docs/integration-quality | Medição de qualidade geral (inteiro, `.md`) |
| D15 | https://www.mercadopago.com.br/developers/pt/docs/your-integrations/notifications/webhooks | Webhooks gerais e tópicos (trechos) |
| D16 | https://www.mercadopago.com.br/developers/pt/reference/online-payments/checkout-api-payments/get-payment/get | `GET /v1/payments/{id}` (campos lidos) |
| C1 | https://www.mercadopago.com.br/developers/pt/changelog/?page=17 | Changelog fev/2024: Deep Link do Point |
| G1 | https://github.com/mercadopago/point-android_integration | Exemplo antigo de deep link/intent (resumo) |
| B1 | https://www.mercadopago.com.br/blog/pagamento-integrado-mercado-pago | Blog 28/09/2026 (marketing) |
| B2 | https://www.mercadopago.com.br/blog/integrar-point-sistema-comandas-restaurante | Blog 17/07/2026 (marketing) |
| B3 | https://www.mercadopago.com.br/blog/integrar-point-smart-sistema-pdv | Blog 26/06/2026 (marketing) |
| X1 | https://www.mercadopago.com.br/developers/pt/docs/mp-point/integration-quality | **HTTP 404 hoje** (curl em 15/10; também `/en/` e `.com.ar`). O menu do Point não lista mais a página; só o QR Code tem a sua. |

---

## 1. Criar order: `POST https://api.mercadopago.com/v1/orders`

**Cabeçalhos (R1, D2):**
- `Authorization: Bearer <token>`: token da conta (integração própria) ou o obtido por OAuth (terceiros).
- `X-Idempotency-Key`: **obrigatório** (R1: "required"; sem ele `400 empty_required_header`).
- `Content-Type: application/json`.

**Efeito de repetir a chave (R1, texto do cabeçalho):** com uma chave já usada, a API devolve **o recurso já criado** por aquela requisição, não um novo. Com a mesma chave e **corpo diferente** nas últimas 24 h: `409 idempotency_key_already_used`. Falha na própria validação: `500 idempotency_validation_failed` ("tente de novo"). D10 confirma que a chave é obrigatória em criar, cancelar e reembolsar e que reutilizar com outro corpo dá `idempotency_key_already_used`.
NÃO MEDIDO: se a repetição ainda devolve a order depois que ela venceu ou foi cancelada; por quanto tempo a resposta fica guardada além das 24 h citadas para o 409.

**Corpo (R1, D2):**

| Campo | Regra documentada |
| --- | --- |
| `type` | `"point"` (único valor). |
| `external_reference` | Até 64 caracteres, só `A-Z a-z 0-9 - _`, **único por order**, sem dado pessoal (PII). Obrigatório no guia (D2) e na migração (D10). |
| `expiration_time` | Duração ISO 8601. Mínimo `PT30S`, máximo `PT3H`, padrão **15 min** se omitido. Vencida, a order não volta: cria-se outra. |
| `transactions.payments[].amount` | **String em reais**, com 0 ou 2 casas (`"24.00"`). Só **1 transação por order** quando `type = point`. (A API legada usava inteiro em centavos, D10.) |
| `config.point.terminal_id` | Exatamente como vem da listagem: `TIPO__SERIAL` (ex.: `NEWLAND_N950__N950NCB801293324`); o serial é o da etiqueta traseira. |
| `config.point.print_on_terminal` | `seller_ticket` (padrão) ou `no_ticket`. Não há opção de via do cliente documentada. |
| `config.payment_method.default_type` | Opcional. `debit_card`, `credit_card`, `voucher_card` (oferece Pluxee ou Alelo na tela) ou `qr` ("só QR e Pix"). Omitido: o cliente escolhe no aparelho. |
| `config.payment_method.default_installments` | Pré-seleciona parcelas e pula a tela; **só Point Pro 2 e Pro 3**. Se o cartão não aceitar, o aparelho mostra a escolha. |
| `config.payment_method.installments_cost` | `seller` (sem juros, exige plano ativo na conta e valor mínimo do plano) ou `buyer` (com juros). Obrigatório quando parcelas > 1 (`400 missing_installments_cost`); `buyer` com 1 parcela é erro. |
| `description` | Até **150** caracteres. |
| `integration_data.platform_id`, `integrator_id`, `sponsor.id` | Opcionais; `sponsor.id` = USER_ID do sistema integrador. |
| `ticket_number` | **Não existe na API de Orders** (R1 não lista). Era da API legada e ficou opcional em jul/2024 (changelog `.com.ar` página 10). |

**Resposta (R1):** `201` com `id` (`ORD` + 26 caracteres, R4), `status: created`, `status_detail: created`, `processing_mode: automatic`, `country_code`, `currency: BRL`, `config` ecoado, `transactions.payments[0].id` (`PAY...`) e `status: created`. D2 manda guardar o `id` da order e o `id` do pagamento.
**Entrega ao aparelho (D2):** automática; se não carregar, o operador aperta **Atualizar** (ou o **botão verde**, quando houver).

## 2. Estados e transições (D3, R2, R5, D7)

| Order | Significado | Quem leva até ele |
| --- | --- | --- |
| `created` | Criada, aparelho ainda não pegou. | A integração (POST). |
| `at_terminal` | O aparelho pegou e está pronto para cobrar. | O aparelho. **Não gera webhook** (D4 lista só 6 eventos; ver §5). |
| `processed` (`accredited` no pagamento) | Paga e creditada. | O processamento no aparelho. |
| `failed` | Não concluída; motivo em `transactions.payments[].status_detail`. | Emissor, antifraude, erro de componente ou "reverso EMV" (diagrama D3). |
| `canceled` | Cancelada (`canceled_by_api` ou `canceled_on_terminal`). | API (em `created`, síncrono; em `at_terminal`, depois da confirmação) ou operador no aparelho. |
| `expired` | Venceu sem pagamento. | O tempo (`created` ou `at_terminal`). |
| `action_required` (`check_on_terminal` ou `waiting_payment`) | "A transação precisa de confirmação; confira no aparelho." Surge **40 s depois do início do processamento** em `at_terminal`. R2: "é um estado que **não será alterado**" e o sistema deve se atualizar conforme o que o aparelho mostrar. | O sistema do provedor. |
| `refunded` | Reembolsada por inteiro. | API, painel ("atividade") ou aparelho, a partir de `processed`. |

Pagamento: `at_terminal` + `cancellation_requested` = pedido de cancelamento aceito, ainda não efetivado.
`status_detail` de falha (R2, D3): `bad_filled_card_data`, `high_risk`, `rejected_by_issuer`, `required_call_for_authorize`, `max_attempts_exceeded`, `card_disabled`, `insufficient_amount`, `amount_limit_exceeded`, `processing_error`, `invalid_installments`, `in_review` (estado desconhecido, revisar), e `rejected_other_reason` (só no simulador, R5).
Finais: `failed`, `canceled`, `expired`, `refunded` e, na prática, `action_required` (congelado pela API). `processed` só anda para `refunded`. A página não rotula "finais" (D3); isto é INFERÊNCIA do diagrama.
Simulador (R5): toda order passa por `at_terminal` antes do estado final, exceto `refunded`, que vai direto.

## 3. Consultar, cancelar, reembolsar

**`GET /v1/orders/{id}` (R2, D2):** devolve tudo em tempo real, incluindo `payments[].paid_amount`, `refunded_amount`, `reference_id` (id do pagamento associado), `payment_method.{id,type,installments}`, `card.{first_digits,last_digits}` (só cartão) e `refunds[]`. Só para orders com **menos de 3 meses**. D2: "o uso recorrente desta consulta **não é recomendado**", prefira o webhook. Erros: `400 bad_request`, `401`, `404 order_not_found`, `500`.
Não existe busca de orders por `external_reference` na referência do Point (R9 lista só criar, obter, cancelar, reembolsar, simular). NÃO DOCUMENTADO.

**`POST /v1/orders/{id}/cancel` (R3, D2):**
- `X-Idempotency-Key` obrigatório.
- Em `created`: síncrono, **HTTP 200**, order `canceled`, pagamento `canceled_by_api`. O cabeçalho extra é ignorado.
- Em `at_terminal`: exige `x-allow-cancelable-status: at_terminal`; responde **HTTP 202**, a order **continua** `at_terminal` e o pagamento vira `cancellation_requested`. Só vale depois do webhook. "Se o pagamento já estiver em processamento, o aparelho pode priorizá-lo e não concluir o cancelamento."
- **Aparelhos:** cancelar `at_terminal` pela API só na **Point Smart 1 e Smart 2 com software atualizado**; nos demais o pedido é tratado como sem cabeçalho e dá `409 cannot_cancel_order`.
- **No aparelho:** Smart 1/2: botão inferior direito, "sair sem terminar" → Sim. Pro 2/3: segurar o **botão vermelho** → Sim. Chega `order.canceled` com `canceled_on_terminal`.
- Erros: `409 cannot_cancel_order`, `409 order_already_canceled`, `409 idempotency_key_already_used`, `404 order_not_found`, `400 empty_required_header`, `500 idempotency_validation_failed`.

**`POST /v1/orders/{id}/refund` (R4, D2):**
- Sem corpo = **reembolso total**. Só order `processed`. Cartão físico: até **90 dias** do pagamento. `X-Idempotency-Key` obrigatório. Resposta `201`, order `refunded`, `refunds[].status: processing` (R4) ou `processed` (exemplo de D2): o desfecho vem por webhook.
- Parcial: o guia D2 diz "sempre total"; o índice R9 diz "fully or partially"; R4 lista erros de parcial (`400 unsupported_partially_refunds`, `400 refund_amount_exceeds`, `403 partial_refund_forbidden_with_tips`); D10 cita `partially_refunded`. **Contradição**: tratar Point como só total até medir.
- Outros erros: `401 user_not_authorized`, `404 transaction_not_found`, `409 order_already_refunded`, `409 cannot_refund_order`, `409 refund_period_exceeded`, `409 action_not_allowed_for_current_state`, `409 refund_in_progress`, `409 movement_operations_pending`, `422 payment_not_refundable`, `422 amount_not_refundable`, `422 max_refunds_exceeded`, `425 order_payment_not_yet_enabled_for_refund`, `428 insufficient_money_for_refund`.
- Plano B quando a API falha (D9): reembolsar no aparelho (Mais opções > Atividade com este Point > Detalhes > Ações relacionadas > Devolver dinheiro) ou no painel; conferir o `order.refunded`.

## 4. Erros e cenários de aparelho

| Cenário | O que a documentação diz | Fonte |
| --- | --- | --- |
| **Aparelho ocupado** | `409 already_queued_order_for_terminal`: "o terminal já tem uma order esperando; finalize ou cancele para mandar outra". O mesmo 409 aparece ao criar **impressão** (R10): a fila do aparelho é uma só. | R1, R10 |
| Aparelho de outra conta | `403 forbidden_checking_terminal_owner`. | R1 |
| **Desligado / sem rede** | Nenhum erro na criação: a order nasce `created` e fica até o aparelho pegar ou vencer. Causa citada: rede; solução: apertar **Atualizar**; se precisar, cancelar (em `created` pela API; em `at_terminal` com o cabeçalho ou no aparelho). | D9, D2 |
| **Modo errado (STANDALONE)** | Nenhum código de erro documentado para criar order num aparelho fora do PDV. O guia só exige PDV. NÃO DOCUMENTADO / NÃO MEDIDO. | D2, R1 |
| Mudança de modo não aparece | Reiniciar o aparelho; toda mudança de modo exige reinício. | D9, D5 |
| API de pagamento fora do ar | Paliativo do provedor: pôr o aparelho em `STANDALONE`, reiniciar, cobrar avulso; voltar a PDV depois. | D9 |
| Valor mínimo / máximo | Não há mínimo/máximo geral documentado. Só `400 minimum_amount_not_met` (abaixo do mínimo do plano de parcelas) e o `failed` com `amount_limit_exceeded` (limite do emissor). | R1, R2 |
| Parcelamento mal configurado | `400 invalid_installments_cost_config`, `invalid_default_installments`, `invalid_installments_cost_single`, `invalid_payment_method_for_installments`, `missing_installments_cost`. | R1 |
| Corpo inválido | `400 required_properties`, `unsupported_properties`, `minimum_properties`, `property_type`, `minimum_items`, `maximum_items`, `property_value`, `json_syntax_error`. | R1 |
| Token | `401 unauthorized`. | R1 |
| Limite de taxa | `429` **não documentado** na API de Orders (D10 diz isso explicitamente). | D10 |
| Genérico | `500` sem código: "tente de novo". | R1 |

Formato do corpo de erro (campos `error`, `message`, `details`...): **NÃO DOCUMENTADO** nas páginas lidas; R1 só manda "conferir a mensagem no detalhe do erro".

## 5. Webhook do tópico `order` (D4, D15, D8)

- **Configurar:** Suas integrações > aplicação > Webhooks > Configurar notificações > aba **Modo produção** > URL HTTPS > marcar **"Order (Mercado Pago)"** > Salvar (gera a chave secreta; sem validade, "Redefinir" troca). Integração de terceiros por OAuth: o webhook é configurado **na aplicação principal** (D8), e o corpo traz `user_id` do vendedor. O antigo `point_integration_wh` deve ser **desligado** (D10, D9: tópicos misturados geram avisos inconsistentes). A URL por cobrança **não vale para Point** (D15: "This configuration is not allowed for Mercado Pago Point").
- **Eventos (6):** `order.processed`, `order.canceled`, `order.refunded`, `order.action_required`, `order.failed`, `order.expired`. **Não há evento de `created` nem de `at_terminal`.** (D10 cita `created`/`at_terminal` como "status monitorados", mas a lista de eventos de D4 não os tem.)
- **Requisição:** `POST <url>?data.id=ORD...&type=order`. Corpo: `action`, `api_version: v1`, `application_id`, `date_created`, `id` (da notificação), `live_mode`, `type: order`, `user_id`, `data` com `id`, `external_reference`, `status`, `status_detail`, `total_paid_amount`, `type: point`, **`version`** (3 nos exemplos) e `transactions.payments[]` com `id`, `amount`, `paid_amount`, `status`, `status_detail`, `payment_method.{id,type,installments}` e **`reference.id`** (id numérico do pagamento). No `action_required`, `data` vem **sem** `transactions`.
- **Assinatura:** cabeçalho `x-signature: ts=<epoch ms>,v1=<hex>` e `x-request-id`. Manifesto **`id:[data.id];request-id:[x-request-id];ts:[ts];`**, com `data.id` **em minúsculas** (`ORD01JQ...` vira `ord01jq...`); se `data.id` ou `x-request-id` faltar, tira-se o pedaço do manifesto. `v1` = HMAC-SHA256 em hexadecimal, chave = segredo do painel. SDK oficial valida; falha → 401 nos exemplos.
- **Garantias:** responder **200 ou 201 em até 22 s**; sem isso, reenvio **a cada 15 min**, prazo estendido depois da 3ª tentativa, "as entregas continuam". Máximo de tentativas, **ordem** e **unicidade**: NÃO DOCUMENTADOS. Recomenda-se responder antes e processar depois, idempotência por `data.id` + `action` (D4) ou pelo `id` da notificação (D11), e consultar `GET /v1/orders/{id}` só se faltar dado.
- `data.version` como número de versão para descartar aviso velho: INFERÊNCIA (o campo existe; a semântica não está escrita).
- **Simulação no painel:** "Simular" com URL, evento e `Data ID`.
- Tópicos opcionais (D11): `mp-connect` (vínculo/desvínculo OAuth), `topic_claims_integration_wh` (reclamações), `topic_chargebacks_wh` (contestações).

## 6. Terminais, lojas e caixas

- **`GET /terminals/v1/list` (R6):** `limit` 1 a **50** (padrão 50), `offset` ≥ 0, filtros `store_id` (string) e `pos_id` (inteiro). Resposta `data.terminals[]` com `id`, `pos_id` (inteiro), `store_id`, `external_pos_id`, `operating_mode` (`PDV` | `STANDALONE` | `UNDEFINED`), e `paging.{total,offset,limit}`. Erros `401`, `500 internal_error`. Não traz nome comercial, apelido, bateria nem "online".
- **Tipos aceitos (R6, R7):** "os únicos terminais permitidos são **NEWLAND_N950, INGENICO_MOVE2500, GERTEC_MP35P, PAX_A910 e PAX_Q92**". (R7 contradiz no erro `403 terminal_not_allowed_action`, que diz só PAX_A910 e NEWLAND_N950.)
- Mapa tipo → nome comercial: **NÃO DOCUMENTADO**. Pista: o exemplo de D2 usa `NEWLAND_N950` com `description: "Point Smart 2"` (INFERÊNCIA fraca). Resumos de busca citam A910 e N950 como as duas versões da Point Smart (não confirmado em página oficial aberta).
- **`PATCH /terminals/v1/setup` (R7, D5):** corpo `{"terminals":[{"id":"...","operating_mode":"PDV"}]}`; **um terminal por requisição** (D10); `200` ecoa o modo. **Reiniciar** o aparelho e conferir em Mais opções > Configurações > Modo de vinculação = "Ponto de Venda (PDV)". Se já está em PDV, a doc manda ignorar. Erros: `400 unsupported_site` (só AR, BR, CL, MX), `403 store_pos_not_found` (aparelho sem loja ou sem caixa), `412 "Only one pos-store with PDV mode ON or SUSPENDED is allowed"` (caixa já tem um aparelho em PDV), `404 not_found`.
- **Lojas e caixas são obrigatórios:** "cada caixa aceita **apenas um terminal em modo PDV**"; vários aparelhos = um caixa por aparelho (D5). Loja: `POST /users/{user_id}/stores` com `name` e `location` (rua, número, cidade, estado, latitude, longitude), `external_id` opcional até 60. Caixa: `POST /v2/pos` com `store_id` ou `external_store_id`, `name` até 45, `external_id` alfanumérico até 40 e único, `X-Idempotency-Key` obrigatório; `409 pos_already_exists`, `409 conflict` (mesma chave em paralelo: esperar e repetir igual) (R8). Também pelo painel.
- **Login no aparelho (D5):** ligar, escolher "Sou responsável pelo negócio" ou "Sou um colaborador", ler o QR do aparelho com o app do Mercado Pago, **escolher loja e caixa no aparelho**, confirmar endereço, criar senha. Em produção, refazer loja, caixa e login com a conta real (D8).

## 7. Aparelhos compatíveis com Orders

- **DOC (D1, R9):** Point **Smart 1**, Point **Smart 2**, Point **Pro 2**, Point **Pro 3**. Cartão (débito, crédito, pré-pago; chip, NFC, tarja) e vale-refeição/alimentação nos quatro; "QR code e Pix" aparece na grade com "-" em dois deles (a `.md` não diz quais). Pré-requisito declarado: "**Point Smart ou Point Pro**".
- **Point Tap, Point Mini (qualquer), Point Air:** **não aparecem** em nenhuma página de Orders lida, nem na lista de tipos aceitos (R6/R7). Conclusão: **a Point Mini NFC 2 não entra na API de Orders.** A Mini é leitor Bluetooth sem conexão própria, que usa o 4G/Wi-Fi do celular pelo app (resultado de busca sobre a página da loja/ajuda do MP).
- **Ressalva de marketing:** B1 (28/09/2026) diz que o "Pagamento Integrado" "funciona apenas com a **Point Pro 2**"; B2 (17/07/2026) recomenda a **Smart 2** para restaurante e diz que a **Pro 3** "também é compatível". A documentação de desenvolvedor (D1) lista as quatro. Vale a doc de desenvolvedor; confirmar no aparelho real.
- Recursos por modelo: parcelas pré-selecionadas só Pro 2/3 (R1); cancelar pela API em `at_terminal` só Smart 1/2 atualizadas (R3); impressão por API só Smart 1/2 (D6).

## 8. Point Mini: cobrar a partir de terceiro

- **Deep link: descontinuado.** C1 (changelog, **fevereiro de 2024**, categoria "Remoção", produto Mercado Pago Point): "Deep Link em processo de descontinuação em Mercado Pago Point"; as referências foram retiradas da documentação do Point. Data de desligamento definitivo: NÃO DOCUMENTADA.
- O formato antigo só sobrevive no repositório de exemplo G1: link `https://secure.mlstatic.com/org-img/point/app/index.html` com `amount` e `description` (obrigatórios), `card_type`, `client_id`, `client_secret`, `success_url`, `fail_url`...; e intent Android `com.mercadopago.PAYMENT_ACTION` com resultado em `onActivityResult` (`result_status`, `payment_id`, `card_type`, `installments`, `error`). O repositório não diz se está arquivado. **NÃO MEDIDO** se ainda funciona; usar seria depender de algo removido oficialmente.
- O padrão `point/integrations?amount=` da pergunta: **não achei** em fonte oficial atual.
- **Esquema `mercadopago://`:** não documentado (a busca só achou o retorno do checkout para o app do lojista). O que existe: pacote Android `com.mercadopago.wallet` e app iOS `id925436649` (links de D1). Abrir o app por intent Android genérico é comportamento do Android, não integração do MP; NÃO MEDIDO.
- **Webhook de venda feita na Mini pelo app do MP para app conectado por OAuth:** NÃO DOCUMENTADO. D15 descreve o tópico `payment` ("criação e atualização de pagamentos") para Checkout Transparente legado e Wallet Connect; Point vai por `orders` (e o legado `point_integration_wh`, só para cobranças da API). Nenhuma página diz que venda avulsa no app gera aviso para terceiros. O caminho seguro é o que o MaWall já usa: `GET /v1/payments/search` com o token da filial (`mercadopago-card-machine.client.ts:14, 207`).

## 9. Simulador e testes (D7, R5, D12)

- **Aparelho virtual:** serial `SBX0000001`, aceita qualquer tipo válido do país: `NEWLAND_N950__SBX0000001`. **Não vale para a medição de qualidade.**
- **`POST /v1/orders/{id}/events`** (só order criada com credencial de teste; **204** sem corpo): `status` (`processed`, `failed`, `canceled`, `expired`, `refunded` só depois de `processed`, `action_required`), `payment_method_type` (`debit_card`, `credit_card`, `qr`, `voucher_card`), `installments` (só crédito), `payment_method_id` (`amex`, `master`, `visa`, `debmaster`, `debvisa`, `diners`, `elo`, `hipercard`, `voucher_card`; só com `processed`/`failed`), `status_detail` (`accredited` ou um dos motivos de falha). Leva até **10 s** (até **40 s** para `action_required`). Erros `400 bad_request` (ULID inválido, corpo inválido, **transição proibida pela máquina de estados**), `403`, `404`.
- O simulador "não gera eventos nem interação com o aparelho" (R5), mas os webhooks chegam (D7 lista o `action` de cada cenário).
- **Contas de teste:** criadas automaticamente com a aplicação; até 15; Vendedor, Comprador, Integrador. Para receber webhook com credencial de teste: entrar no Developers **com o usuário de teste** e configurar o webhook em modo produção nessa conta (D4, D7).
- **Aparelho físico com conta de teste não processa pagamento real**; para cobrar de verdade, conta de produção com cartão real (D7).
- D7 diz que o token de teste começa com `APP_USR`, mas o exemplo usa `TEST-`: inconsistência do próprio texto.

## 10. Medição de qualidade

- A página específica do Point (X1) responde **404 hoje**. Vale a página geral D14 e D13:
- **Nota mínima 73**; recomendado 100. Exige um **ID de pagamento de produção** (D14). Resultados de busca da página do Point (já fora do ar) falavam em Order ID de produção pago em aparelho físico (pt) ou dos últimos 7 dias (en): **não consegui conferir**.
- **Automática:** mensal, para Checkout Pro, Transparente, Bricks e **Point**, sobre um pagamento de produção; D13 diz "do dia 1º ao 7 de cada mês". **Manual:** Suas integrações > aplicação > "Medir qualidade" com o ID.
- Aspectos: experiência do comprador, conciliação financeira, aprovação, escalabilidade, segurança. Classes: **ações obrigatórias** (exemplos dados: **ativar Webhooks** e **enviar referência externa**), **recomendadas**, **boas práticas**. A lista completa de itens para Point: NÃO DOCUMENTADA (aparece só no resultado da medição).
- O que o sistema precisa ter, pelo conjunto das páginas: webhook `order` em produção, `external_reference` único, `X-Idempotency-Key` em criar/cancelar/reembolsar, cancelamento e reembolso funcionando, PDV em todos os aparelhos, credencial de produção/OAuth correta. `integration_data` (platform_id, integrator_id, sponsor) pesar na nota: NÃO MEDIDO.

## 11. Impressão no aparelho (D6, R10, D9)

- **Só Point Smart 1 e 2.**
- `POST /terminals/v1/actions` com `X-Idempotency-Key`; corpo `type: print`, `external_reference` (mesmas regras: 64, único, sem PII), `config.point.terminal_id`, `config.point.subtype`:
  - `custom`: texto de **100 a 4.096 caracteres** (tags inclusas), com ao menos uma tag: `{b}`, `{w}` (letra grande), `{s}` (pequena), `{br}`, `{left}`, `{center}`, **`{qr}`** (QR do texto), **`{pdf417}`**. Não há `{right}` nem código de barras 1D documentados.
  - `image`: PNG ou JPEG em base64, **até 1 MB**; maior que o papel é ajustado automaticamente.
- Resposta: `id` da ação e `status: created`; vira `on_terminal` quando o aparelho pega. `GET /terminals/v1/actions/{id}`: `created`, `on_terminal`, `canceled`, `processed`, `failed`. Cancelar só em `created`.
- Erros: `409 already_queued_order_for_terminal` (fila compartilhada com a cobrança), `400 "The content file size exceeds the limit 1MB"`, `400` base64 inválido, `403 forbidden_checking_terminal_owner`.
- D9: se não imprime, a função pode precisar ser **habilitada pelo Suporte**; ou falta papel / bobina quente.
- Exigir modo PDV para imprimir: NÃO DOCUMENTADO. Largura do papel (58 mm citado em resumo de busca para o N950): NÃO MEDIDO.

## 12. Dados do pagamento para o grupo de cartão da NFC-e

| Dado | Onde vem | Fonte |
| --- | --- | --- |
| Bandeira | `payments[].payment_method.id` (`visa`, `master`, `elo`, `debvisa`, `debmaster`, `amex`, `hipercard`, `diners`...) | R2, D4 |
| Tipo (débito/crédito/voucher/qr) | `payments[].payment_method.type` | R2 |
| Parcelas | `payments[].payment_method.installments` | R2 |
| Primeiros/últimos dígitos | `payments[].card.first_digits` / `last_digits` (só cartão; nulos no exemplo) | R2 |
| Id do pagamento clássico | `payments[].reference_id` (GET) / `reference.id` (webhook) | R2, D4 |
| **Código de autorização (cAut)** | `GET /v1/payments/{reference_id}` → `authorization_code` ("numérico, 6 dígitos", cartões de crédito, débito e voucher) | D16 |
| Data de aprovação | `/v1/payments` → `date_approved` | D16 |
| Líquido | `/v1/payments` → `transaction_details.net_received_amount`; valor da parcela `installment_amount` | D16 |
| Data de liberação | `/v1/payments` → `money_release_date`; `money_release_schema = payment_in_flow` = liberado por parcela | D16 |
| Referência do adquirente | `/v1/payments` → `transaction_details.acquirer_reference`, `acquirer` | D16 |
| **NSU** | **NÃO DOCUMENTADO** como campo; candidato `acquirer_reference` (NÃO MEDIDO). | D16 |
| Taxa | `fee_details` **não aparece** na referência lida; o MaWall já lê taxa do `/v1/payments` no fluxo legado (medido no código, `maquininha-medido.md` linha 4). | D16 |
| CNPJ da credenciadora | não vem na API; MP IP CNPJ 10.573.521/0001-91 (fato E4, conferir com contador) | E4 |

O `/v1/payments/{id}` funcionar para pagamento nascido de order: INFERÊNCIA forte (R2 chama o `reference_id` de "ID do pagamento associado"); NÃO MEDIDO.

---

## Implicações para o MaWall

Estado medido do código (worktree `plano-fiscal`): o cliente do Point ainda fala com a API legada (`services/api/src/payments/mercadopago-point.client.ts:213, 247, 279`, rotas `payment-intents`); não há nenhuma chamada a `/v1/orders` nem a `/terminals/v1` em `services/api/src/payments`; o webhook só trata `payment` e chargebacks e devolve 200 para qualquer outro assunto (`mercadopago-webhook.controller.ts:198, 232`), então um aviso `order` hoje seria **engolido**. A assinatura já segue o manifesto da doc, com o id em minúsculas (`mercadopago-webhook-authenticity.ts:16-20, 85-87, 122`). A Mini usa o "vínculo depois" por `/v1/payments/search` (`mercadopago-card-machine.client.ts:14, 207`).

1. **Dois trilhos, uma tela.** Maquininha com tela (Smart 1/2, Pro 2/3) → API de Orders: o MaWall manda o valor. Point Mini NFC 2 (e qualquer Bluetooth) → continua no "vínculo depois"; não existe hoje caminho oficial para mandar valor ao app do MP (deep link removido em fev/2024). A tela de cobrança deve saber de que tipo é cada aparelho da filial e oferecer "Cobrar na maquininha" só onde a API alcança; para a Mini, "Já cobrei na Mini" com a lista de aprovados.

2. **Idempotência resolve a "resposta perdida" (M-d).** Gravar a cobrança com a `X-Idempotency-Key` e o corpo **antes** do POST; se a resposta sumir, repetir o mesmo POST com a mesma chave e o mesmo corpo devolve a order já criada (R1). Não existe busca por `external_reference` para Point, então a chave guardada é o único jeito documentado de reencontrar a order. Nova tentativa (depois de vencida/cancelada) = nova chave e novo `external_reference` (único por order; até 64, `[A-Za-z0-9_-]`, sem PII): ex. `<idDaCobranca>-<tentativa>`.

3. **Uma order viva por aparelho, em todas as telas.** `409 already_queued_order_for_terminal` é o "ocupado". O MaWall precisa de trava por aparelho (hoje a trava é por alvo/conta, e há uma maquininha por filial pelo índice parcial). Ao bater no 409, a tela diz "Maquininha ocupada" no próprio botão e oferece: ver a cobrança que está lá (se for do MaWall), cancelá-la, ou escolher outro aparelho. A impressão do DANFE compete pela mesma fila: imprimir só depois que a order terminar.

4. **Estados → tela (sem toast, no próprio elemento, ≤ 2 linhas):**
   - `created`: "Enviando para a maquininha". Se passar de alguns segundos sem `at_terminal`, "A maquininha não pegou ainda. Aperte Atualizar nela" (D2/D9), com "Cancelar" (síncrono, 200).
   - `at_terminal`: "Na maquininha: aproxime ou insira o cartão". **Não há webhook para `at_terminal`**: só se sabe por `GET /v1/orders/{id}` enquanto a tela está aberta (poucas consultas, com recuo; a doc desaconselha consulta recorrente).
   - `processed` (webhook): liquidar, lançar no caixa, guardar os dados do §12.
   - `failed` + `status_detail`: texto curto por motivo (recusado pelo banco, saldo, cartão bloqueado, parcelas inválidas, risco), com "Tentar de novo" (nova order).
   - `expired`: "Venceu sem pagamento", com "Cobrar de novo".
   - `canceled`: distinguir "cancelada aqui" (`canceled_by_api`) de "cancelada na maquininha" (`canceled_on_terminal`).
   - `action_required`: **parada obrigatória**. "Confira na maquininha se aprovou". A API não muda mais esse estado; a pessoa confirma "Aprovou" ou "Não aprovou", e o MaWall concilia pelo `reference_id`/busca de pagamentos antes de lançar. É exatamente a "queda" da parede BLK-TEF-001.
   - Cancelamento em `at_terminal`: Smart 1/2 → pedido pela API (202 = "cancelando…", só vale o webhook; o pagamento pode vencer a corrida). Pro 2/3 ou `409 cannot_cancel_order` → "Cancele na maquininha: segure o botão vermelho" (Pro) ou "botão inferior direito" (Smart).

5. **Webhook `order`:** acrescentar o assunto `order` no controlador (hoje cai no `return { ok: true }` da linha 232), roteando pelo `user_id` do corpo para a filial (o padrão já existe para chargebacks: `contaApontadaPeloCorpo`). Responder 200 em até 22 s, processar depois, idempotente por `id` da notificação / `data.id` + `action`, tolerar fora de ordem (reconsultar a order ou usar `data.version`, que é INFERÊNCIA). Desligar `point_integration_wh` no painel. Em OAuth, o webhook é da **aplicação do MaWall**, não da conta do restaurante.

6. **Vencimento alinhado.** Mandar `expiration_time` igual ao prazo local (entre `PT30S` e `PT3H`) e nunca marcar vencida no MaWall antes de o provedor dizer `expired`/`canceled`; a varredura `payment.reconcile` passa a consultar orders sem desfecho (só até 3 meses).

7. **Pareamento novo.** Para cada aparelho: loja (uma por filial, com endereço e coordenadas) e **um caixa por aparelho** criados pela API na conta da filial (`POST /users/{user_id}/stores`, `POST /v2/pos` com chave de idempotência); a pessoa faz login no aparelho com o app do MP e escolhe esse caixa; o MaWall faz `PATCH /terminals/v1/setup` (um por vez) e pede para **reiniciar**; confere `operating_mode = PDV` na listagem (paginar de 50 em 50). Tratar `403 store_pos_not_found` e `412` com texto que diz o que fazer. Mostrar apelido e final do serial, nunca o id cru. O índice "uma ativa por filial" precisa virar "várias por filial, uma por caixa" para escolher o aparelho por cobrança. Se o OAuth atual da filial dá permissão para lojas, caixas, terminais e orders: **NÃO MEDIDO**.

8. **Atalhos que a API permite e o MaWall deve usar:** se o operador já escolheu "Débito"/"Crédito"/"Vale"/"Pix" na tela, mandar `default_type` e o aparelho pula a escolha; parcelas pré-escolhidas só na Pro 2/3 (com `installments_cost` correto, senão 400). `print_on_terminal`: decidir por configuração da filial (`seller_ticket` padrão ou `no_ticket`).

9. **Estorno:** total pela order (`/refund`, até 90 dias, só `processed`), com plano B escrito (aparelho ou painel) e cada código de erro do §3 com texto próprio (`425` = "ainda não liberado para estorno, tente mais tarde"; `428` = "saldo insuficiente na conta"). Parcial: tratar como indisponível até medir.

10. **Nota fiscal:** bandeira e parcelas vêm da order; `cAut` vem de `authorization_code` em `/v1/payments/{reference_id}`; NSU não tem campo documentado. Guardar tudo no pagamento no momento do `processed`. A DANFE NFC-e pode sair na própria Smart 1/2 com `subtype: custom` e `{qr}` (100 a 4.096 caracteres) ou como imagem até 1 MB, mas a impressão por API pode depender de o Suporte habilitar: fazer impressão-teste no aparelho real antes de prometer.

11. **Prova:** desenvolver contra `NEWLAND_N950__SBX0000001` + `/events` (cenários: aprovado débito/crédito, cada motivo de falha, cancelado, vencido, `action_required`, estorno), com webhook configurado logado como usuário de teste. O aparelho virtual **não serve** para a medição de qualidade, e aparelho físico com conta de teste não cobra: a medição (nota ≥ 73, webhook e referência externa obrigatórios) só sai com venda real na conta de produção de uma filial com Smart/Pro. **O dono hoje só tem a Mini**: sem comprar uma Smart 2 ou Pro, o trilho com tela só chega até o simulador.

12. **Contradições a resolver com teste real ou suporte:** quais modelos o "Pagamento Integrado" aceita (blog 28/09 diz só Pro 2; doc diz quatro); reembolso parcial; erro ao criar order em aparelho fora do PDV; mapa tipo → nome comercial; se a repetição com a mesma chave devolve a order depois de vencida.
