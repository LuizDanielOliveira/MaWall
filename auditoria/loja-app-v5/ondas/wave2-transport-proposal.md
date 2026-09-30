# Loja App v5 — proposta de transporte autenticado e pedido TABLE

**Estado: proposta para revisão; não implementada.** Leitura feita em 30/09/2026 no checkout autoritativo `C:/Users/Luiz/Documents/GitHub/MaWall`, branch `feat/loja-app-v5`, HEAD `cbee8d2a8af438c54a8d1e6edd39c328ab1fcb67`. Caminhos abaixo são relativos a esse checkout; o produto está em `restaurant-os/`. Nenhum código de produto, hash de congelamento, migração, banco ou ambiente de produção foi alterado nesta análise. Não foram rodados builds, gates ou ensaios de banco/browser nesta frente.

**Decisões atuais do usuário, recebidas durante a análise:** os estados e funções devem funcionar no link público desta campanha; um app futuro não é justificativa para adiá-los. Login por **SMS OTP foi escolhido**; WhatsApp fica fora da etapa atual. O provedor SMS e suas credenciais ainda precisam ser definidos. O usuário autorizou variáveis Railway necessárias quando a prontidão estiver comprovada e determinou configurar CAPTCHA/Turnstile **somente quando estiver pronto para isso**: preparar a integração não autoriza criar widget ou mudar envs agora. Nenhuma dessas decisões aprova mudar o congelamento de pagamento. Informar só o telefone identifica dados deste aparelho; não prova posse para abrir histórico privado, endereços, Clube ou emitir uma sessão verificada.

## 1. Decisão recomendada e limite da conclusão

Existe uma alternativa tecnicamente aditiva para ligar conta, histórico, cupons resgatados e TABLE: um **dispatcher explícito v5**, fora dos blocos congelados, com transporte em `api-customer.ts`, passando pela **mesma rota de pedido e pelo mesmo motor do servidor**. Ele reutiliza a máquina durável, as travas, a UUID, os helpers financeiros e o formulário de cartão existentes; acrescenta identidade e presença à admissão. Não precisa alterar política de pagamento, provedor, reserva, cobrança, estorno, 3DS ou os bytes dos arquivos/blocos protegidos.

Isso não está implementado nem demonstrado por hashes verdes. O dispatcher introduz um novo chamador do protocolo de envio/recuperação, justamente uma superfície sensível. Sua legitimidade depende de preservar a semântica congelada por provas diferenciais e de registrar a costura aditiva com precisão. Não basta deixar `submit` intacto e substituí-lo por uma cópia com dinheiro diferente.

Há também uma tensão documental: `09-plan-v1.md:625` inclui a fiação de props de Checkout/Done no congelamento, enquanto o cabeçalho do teste real `restaurant-os/apps/menu/payment-rail-freeze.test.mjs:52-57` admite fiação para re-skin fora dos blocos. Selecionar um dispatcher novo é mais que re-skin. Recomenda-se registrar no plano a interpretação explícita: **novo transporte/admissão para capacidades novas, mesmas primitivas e mesmos efeitos financeiros; caminho legado e funções congeladas byte-idênticos**. Esta proposta não trata essa interpretação como uma aprovação já dada para trocar a recuperação de pagamentos.

Se a interpretação exigida for que toda chamada de placement, inclusive novas identidades/modalidades, passe exclusivamente pelas quatro funções atuais de `App.tsx`, há incompatibilidade real: elas não carregam Bearer nem TABLE. Nesse caso uma extensão mínima dessas costuras exige aprovação escrita específica, antes de mudar qualquer hash. Não está autorizada por este documento. A UI e os recursos sem essa dependência podem prosseguir enquanto o contrato é resolvido; não se deve declarar conta/cupons de recompensa/TABLE completos usando envios anônimos.

## 2. O que o código já permite e o que falta

| Evidência atual | Implicação |
|---|---|
| `restaurant-os/apps/menu/src/api.ts:1497-1512`: `placeOrderSnapshot(slug, snapshot, key, sealedCard)` envia apenas `Idempotency-Key`; não recebe Authorization. | O chamador atual não pode ligar o pedido à conta por um argumento que não existe. Não alterar silenciosamente `request`, `api`, imports ou `fetch` para contornar isso. |
| `restaurant-os/apps/menu/src/App.tsx:1483-1722`: `submit` prepara PICKUP/DELIVERY; snapshot em `:1659-1697` não inclui QR/identidade de conta. `api.ts:768` define `Fulfillment` como PICKUP/DELIVERY. | Alargar o tipo legado não torna a execução TABLE correta. Helpers existentes têm bifurcações binárias; TABLE precisa de uma modalidade v5 separada. |
| `restaurant-os/apps/menu/src/state/public-order-transaction.ts:219-244`: builder aceita `Record<string, unknown>`; `:568-583` verifica hash e `clientRequestId`; envelopes têm validação própria. | A máquina congelada **não rejeita TABLE ou campos de negócio novos no snapshot**. Pode ser reutilizada sem mudar seu formato, seu storage ou seu hash. |
| `restaurant-os/services/api/src/public-store/public-store.controller.ts:889,982,1002,1105,1152,1253-1256,1299`: quote e orders já recebem Bearer opcional e passam accountId. | O motor já tem a identidade necessária; falta um transporte explícito do cliente e um vínculo estável de recuperação. |
| `restaurant-os/services/api/src/public-store/customer/store-customer.guard.ts:60-89,95-151` e `public-store.controller.ts:1246-1251,1735-1745`: token ausente/ruim nas rotas anônimas vira visitante. | Um v5 que promete pedido de conta não pode depender apenas de preflight `/me`: revogação entre preflight e POST pode degradar silenciosamente para visitante. |
| `restaurant-os/services/api/src/coupons/coupons.service.ts:189,340-345,516-525,575-582`: cupom de conta exige a conta correta; primeiro pedido de conta é tenant-wide. | Bearer deve chegar **a quote e orders**. Uma quote válida não é autorização independente para resgatar o benefício. |
| `restaurant-os/services/api/src/public-store/dto/create-public-order.dto.ts:254-278`: TABLE/tableToken já existem; `public-order.service.ts:743-762,885-886,932-933` faz admissão de mesa, veda online e cupom. | Não é necessário criar outro motor de pedido/financeiro para TABLE. O destino continua sendo a conta da mesa aberta pelo fluxo implementado na Onda 1c. |
| `public-order.service.ts:489-503` elimina elapsedMs/captcha/card/tableToken da identidade do journal; campos de negócio futuros entram por default (`:467`). | Identidade não secreta de conta/mesa pode entrar no corpo canônico; credenciais efêmeras ficam fora dele. |
| `public-store.controller.ts:1258-1300,1330-1336`: fase 1 transacional e fase 2 atual de cartão/Pix. | O cliente v5 deve chamar esta mesma rota. Não criar um controller paralelo que copie reserva/cobrança nem chamar provedor direto. |

## 3. Alternativas avaliadas

| Alternativa | Cobertura e avaliação |
|---|---|
| Re-skin do checkout atual + conta só como tela | Funciona para UI, catálogo e pedido visitante existente. Não entrega o histórico autenticado nem o uso real de recompensas de conta; não é conclusão das Ondas 2–5. |
| Claim autenticado **após** placement | É plausível como recurso adicional, exigindo tracking token do pedido + conta autenticada + telefone verificado compatível + consentimento e CAS. Pode ligar um pedido próprio ao histórico e permitir earn terminal futuro. **Não** autoriza cupom de conta antes do pedido, não aplica a regra tenant-wide de primeiro pedido na criação e não garante bônus de avaliação já ocorrido. Nunca procurar histórico só por telefone. Não recomendar como solução principal. |
| TABLE separado com novo motor/storage | Desnecessário e arriscado. O engine atual aceita snapshot TABLE e o backend atual já o admite. Um storage/chave/trava paralelos abririam duplicação entre abas e checkout legado. |
| Dispatcher v5 explícito + mesmo engine + mesmo endpoint | Alternativa recomendada para revisão: cobre identidade pré-pedido e TABLE sem editar blocos congelados. Precisa contrato de identidade, recuperação, provas diferenciais e decisão documentada sobre a nova fiação; não copiar política financeira. |
| Extensão dos argumentos/corpo das funções congeladas atuais | Menor duplicação de orquestração, porém muda hashes de `submit`/`placeOrderSnapshot`/possivelmente sender/recovery. Só com aprovação escrita específica; não implementar nem repinar como ajuste rotineiro. |
| Interceptar fetch, trocar `api`/imports, injetar headers globalmente ou usar cookie implícito | Rejeitada. Preserva aparência de hashes sem preservar o contrato e torna tenant, cache e concorrência dependentes de estado oculto. |

## 4. Contrato proposto — não confundir com API existente

### 4.1 Conta: identidade estável e credencial separadas

`api-customer.ts` permanece o único módulo que anexa `Authorization: Bearer <sessionToken>` (plano S21, `09-plan-v1.md:210,768`). A conta continua guardada sob `shop:account:v1:<tenantRef>` conforme o plano; esta proposta não inventa proibição de storage que o contrato aprovado não contém. Token de sessão não entra no snapshot de pedido, journal, logs ou chamadas cacheáveis. Tokens são lidos para a chamada e nunca copiados para o corpo de negócio.

Propor um **`customerContextRef` opaco, não autorizante**, retornado nas respostas privadas de verify/me e aceito opcionalmente nos DTOs de quote/orders fora dos blocos de cartão. Ele identifica a mesma conta no mesmo tenant, não o token ou a sessão específica. Deve sobreviver à rotação de sessão para a janela de recuperação do comando. Pode ser derivado com HMAC de propósito separado, versão de chave explícita e suporte às chaves anteriores durante a vida de um comando, ou uma referência estável persistida em migração aditiva. A implementação precisa escolher e testar essa estabilidade; não basta usar o Bearer ou o telefone mascarado como referência.

No modo v5 autenticado:

1. O snapshot congela `customerContextRef` junto do pedido. A referência não concede acesso e não permite consultar a conta sem Bearer.
2. Quote e orders resolvem a sessão pela mesma função atual e exigem que ela corresponda ao contexto. Ausente, revogada, expirada, de outro tenant ou de outra conta → erro de sessão uniforme **antes de nova execução**; nunca fallback silencioso para visitante.
3. A validação do contexto não recebe accountId arbitrário do corpo. O accountId encaminhado a coupons/create continua vindo exclusivamente da sessão resolvida no tenant do slug.
4. Repetir a mesma UUID com outra conta/contexto não muda o dono do comando. A referência está no corpo canônico; uma alteração é payload diferente. Guardar só um token no estado de conta, sem congelar a identidade do comando, não resolve troca de conta após timeout.
5. O modo visitante sem marcador mantém o contrato legado. Não alterar globalmente o significado do Bearer opcional nas rotas existentes.
6. Gates de disponibilidade de recurso novo devem governar **nova execução**, mantendo a recuperação autorizada de recibo já concluído. O kernel já distingue executePrecondition de replay (`public-store.controller.ts:1269-1298`). Desligar uma capability não deve abrir nova execução nem ser tratado no cliente como prova de que uma tentativa anterior não aconteceu.

O contrato permite cupons resgatados, histórico associado e pontos pela execução já implementada. Pontos ainda obedecem telefone do pedido = telefone verificado, sucesso terminal, maturação e estorno. O contexto não substitui essas regras nem adiciona crédito no clique do checkout.

### 4.2 TABLE: presença efêmera e destino durável

Preservar **D28**: ler `#mesa=<token>` uma vez, limpar o fragmento com `replaceState` e armazenar em `sessionStorage` sob `shop:table:v1:<slug>` com TTL de **4 h** (`09-plan-v1.md:699`, `ondas/wave1c-handoff.md:43,112`). Não transformar isso em uma exigência memory-only. O QR não entra no snapshot/journal duráveis de pedido, logs ou query string. O endpoint de mesa continua no-store.

O GET atual retorna `{tableLabel, sessionOpen}`. Propor resposta aditiva com **`tableContextRef` opaco não autorizante**, vinculando mesa **e atendimento aberto**. O snapshot TABLE guarda essa referência, não o QR. Motivo: se o primeiro POST nunca chegou e a recuperação usar QR de outra mesa ou de uma sessão reaberta, o snapshot atual `fulfillment: TABLE` sozinho não fixa o destino original. O código atual remove o QR da identidade por uma razão correta; falta esse vínculo não secreto para um novo frontend recuperável.

Na nova execução, o servidor valida QR ativo da filial + sessão OPEN pelo caminho existente e confere `tableContextRef` contra essa mesa/sessão. Releitura de QR rotacionado para a mesma mesa/mesmo atendimento pode recuperar a UUID original; outra mesa/novo atendimento exige resolver ou abandonar **somente um prepared nunca tentado**, antes de criar outro comando. Replay COMPLETED devolve o pedido original, não transfere seus itens para a nova mesa. A validação de presença para novas execuções deve ficar no handler/execute-precondition do comando, não bloquear um replay já concluído só porque o QR foi rotacionado.

Na chamada HTTP, o transporte acrescenta `tableToken` **somente no último instante**, por inserção de campo efêmero na string, preservando literalmente os bytes do snapshot restante. O engine não recebe nem persiste a credencial. Não parse/stringify o corpo inteiro no retry; parsing para inspecionar modalidade/contexto não pode virar uma reserialização do pedido.

TABLE usa a mesma rota `/orders`, DTO/motor, idempotência e materialização da Onda 1c. Ficam ausentes endereço, taxa de entrega, cupom e agendamento (D26). A modalidade v5 é um tipo próprio `PICKUP | DELIVERY | TABLE`; o tipo binário congelado não é alargado para fazer branches antigos aceitarem TABLE sem revisão.

**Limite financeiro real:** TABLE rejeita PIX_ONLINE/CARD_ONLINE antes dos blocos congelados (`public-order.service.ts:756-762`). O mesmo bloco congelado `:1286-1309` exige pagar antes quando Pix REQUIRED e total acima do piso. Assim, TABLE pode ser indisponível nessa combinação de settings: não existe intenção que satisfaça ambas as regras. A tela deve mostrar indisponibilidade nessa combinação, preservando a política. Não desligar mandatory, converter TABLE para PICKUP no transporte, cobrar online fora do motor ou transferir PaymentCharge para conta de mesa. Ampliar esse caso exigiria uma decisão financeira específica, fora desta proposta.

As formas presenciais são derivadas da **política existente** e filtradas pela vedação TABLE, com rótulo “na mesa”. Não inventar uma lista fixa nem liberar dinheiro/maquininha/Pix que a filial desabilitou. O teto de troco de TABLE é o de PICKUP, porque esse é o argumento do servidor em `public-order.service.ts:1204-1206`; o cliente usa `changeLimitFor(store, 'PICKUP')`, sem segunda fórmula. Voucher só aparece se já permitido pela política/contrato de produto. Não oferecer online na mesa.

### 4.3 Superfície de transporte proposta

| Operação | Caminho e disciplina |
|---|---|
| Quote autenticada v5 | `api-customer.quote`: mesma `/s/:slug/quote`, Bearer explícito e customerContextRef; preservar `previousQuoteToken → quoteToken`, `cartSession`, runtime schema e timeout de comando da implementação atual `api.ts:1469-1485`. |
| Placement autenticado PICKUP/DELIVERY | `api-customer.placeOrderSnapshot`: mesma `/s/:slug/orders`, mesma UUID no body/header, Bearer explícito, snapshot imutável; chamar **o `sealCardIntoSnapshot` existente**, recebendo o `SealedCard` da única chamada atual do formulário. |
| Placement TABLE visitante/autenticado | Transporte explícito do mesmo módulo para orders, QR efêmero no corpo e Bearer somente se conta foi selecionada; snapshot contém modalidade/contexto não secreto. TABLE nunca produz SealedCard. |
| Leitura privada da conta/histórico/endereço/clube | Rotas `/me/...` existentes e guard estrito atual; Authorization só pelo módulo customer. |
| Catálogo/vitrine/cupons públicos/filiais e tracking de pagamento | Chamadores atuais. **Nunca** enviar Authorization a GET `/s`, `/menu`, `/branches`, `/coupons` (S21). `api.track` e serial polling congelados continuam iguais. |

Usar a mesma função `publicRequest` já exportada como alias de request (`api.ts:1300-1322`), runtime schemas, credentials omit e `ENDPOINT_TIMEOUT_MS.command` de `http-contract.ts:25-32`. Não usar o timeout de leitura por omissão, não implementar fetch paralelo e não ligar retry automático em comandos. O comentário atual do alias diz que o trilho legado não passa por essa exportação: a proposta adiciona um caller v5, não muda o que o caller legado chama.

## 5. Dispatcher, execução e recuperação

O dispatcher fica em módulo novo, por exemplo `state/order-dispatcher-v5.ts`, e é ligado fora dos blocos de App. Decide por dados explícitos: pedido visitante PICKUP/DELIVERY sem contexto → funções atuais; pedido autenticado ou TABLE → contrato v5. Recuperação lê a modalidade/contexto do snapshot salvo, **não a conta ou modalidade atualmente selecionada na UI**. Não trocar import congelado, redeclarar símbolos, monkey-patch `api` ou instalar ambient token.

### Protocolo obrigatório do novo chamador

1. Adquirir **a mesma** `withOrderSubmissionLock(slug)`; reler o storage dentro da trava. Uma transação active existente manda para recuperação; não gerar nova UUID/corpo. Legacy e v5 compartilham chave, storage, tombstones e lock, inclusive fallback de lease entre abas.
2. Revalidar loja/menu, disponibilidade, carrinho, limites, quote/cupom, consentimento e anti-bot. Usar `checkoutTotals`, `paymentPolicy`, `paymentCardsFor`, `changeLimitFor`, `validateChange`/`submitBlock` e os demais helpers existentes; não escrever outra política, fórmula de desconto/troco, parcelas ou prepayment. A preparação v5 precisa ensaio diferencial contra a preparação congelada para PICKUP/DELIVERY equivalentes.
3. Para CARD_ONLINE normal, manter **o mesmo `CardPaymentForm` montado e a chamada `seal()` somente no submit de Checkout**, após as guardas atuais (`CheckoutScreen.tsx:650-739`, `CardPaymentForm.tsx:227-279`). Nenhum novo campo de PAN/CVC, novo SDK, antecipação da tokenização, token de cartão persistido ou método paralelo de seal.
4. Criar snapshot com `createOrderTransaction`, mesma UUID e payload de negócio; `writeOrderTransaction` deve retornar true antes de qualquer byte do POST de placement. Leituras e preparação do cartão mantêm a ordem atual. Usar `markAttempt` e persistir a tentativa antes do POST. Não mudar a chave/UUID ao obter QR, captcha ou Bearer novo.
5. O transporte insere apenas os campos efêmeros permitidos e chama a mesma rota orders, sem retry automático. Recuperação nunca manda SealedCard de novo. A regra de cartão já selado, resposta perdida, replay sem cartão e eventual nova coleta continua a existente (`api.ts:1561-1564`).
6. Confirmar com `markConfirmed`, preservar tombstone e tracking antes de navegar. PICKUP/DELIVERY devem reutilizar `completePlacement` atual, incluindo o veto a reabrir Pix/3DS de recibo recuperado. TABLE exige projeção visual própria: o `completePlacement` atual lê o legado `tracked.fulfillment` binário (`App.tsx:1254,1279-1288`), então não serve como fonte de “na mesa”. `serviceMode/table` do tracking são a autoridade depois do reload, sob D30. Não alterar schemas/paymentAction/enum paymentStatus congelados.
7. Reusar `hasServerVerdict` e transições congeladas. Rede, timeout, resposta malformada ou 5xx sem veredito permanecem unknown. Mensagem de sucesso da UI não confirma pagamento; tracking pago e motor atual continuam a autoridade.

### Sessão revogada, troca de conta e resultado unknown

| Situação | Comportamento proposto |
|---|---|
| Sessão expira antes de qualquer tentativa | Pedir login; manter o prepared/identidade. Novo Bearer da **mesma conta** é permitido. Trocar para visitante/outra conta requer descarte explícito apenas quando attempts=0 e nenhum POST saiu. |
| Timeout após possível commit, depois logout/revogação | Preservar unknown e a UUID. Um 401 na admissão da recuperação prova apenas que essa recuperação não executou; **não prova que a tentativa anterior não criou/cobrou**. Não marcar rejected, apagar active ou abrir novo pedido por esse 401. |
| Login de outra conta no aparelho/aba | Snapshot continua associado ao contexto original. Não enviar com a nova conta; pedir reautenticação da original ou mostrar estado pendente. Não buscar o pedido antigo pelo telefone da nova conta. |
| Bearer rotacionado, mesma conta | Reenviar mesmos bytes/chave com credencial atual correspondente ao customerContextRef. Contexto não depende do id da sessão ou do token antigo. |
| QR expirou após timeout | Pedir leitura de QR da mesma mesa/atendimento para nova execução possível; preservar unknown. QR ausente/rotacionado/mesa fechada **não** são prova de ausência da primeira execução. Replay concluído não muda mesa. |
| Pedido confirmado, primeiro Pix/3DS já apresentado | Continuar tracking atual. Recuperação de tombstone não reabre desafio consumido nem inventa charge a partir de dados persistidos. |
| Conta original foi apagada ou recurso desligado, sem tracking token conhecido | Não executar segundo pedido nem recriar UUID. Mostrar pendência recuperável por atendimento/reconciliação. Uma rota futura de consulta de recibo teria de ser estritamente autorizada e **read/replay-only**, sem chamar handler/provider; não consta como implementada nem pode transformar UUID/contextRef em credencial da conta. |

A última linha é uma limitação operacional a resolver na prova final; a proposta garante que ausência de autenticação não vire duplicação financeira. O caminho normal é reautenticar a conta original. Não prometer uma recuperação anônima privada que o backend ainda não oferece.

## 6. Costuras protegidas — manter exatamente o baseline

Os testes existentes são a fonte exata de nomes/hashes. Não regravá-los para acomodar esta proposta.

| Superfície | Limites verificados no baseline |
|---|---|
| `restaurant-os/apps/menu/src/App.tsx` | `completePlacement` 1239–1325; `sendFrozen` 1327–1423; `recoverOrder` 1425–1453; `submit` 1483–1722. Preservar também imports/origens/símbolos de `apps/menu/payment-rail-freeze.test.mjs:227-263`, estado/payment wiring protegido por intenção no plano §4.1. |
| `restaurant-os/apps/menu/src/api.ts` | `api:payment-types` 376–604; `api:order-result` 974–1012; `api:refusal-codes` 1080–1126; `api:place-and-track` 1489–1521; `api:seal-and-request-id` 1541–1600. |
| Schemas/CSP/lazy | `public-response-schemas.ts`: paymentStatus 918–932, acao-exactKeys 947–978; `vite.config.ts`: connect-sources 132–157 e csp 398–483; `state/lazy-screens.ts`: card-form 41–75. |
| Arquivos menu congelados inteiros | `state/card-tokenization.ts`, `state/online-payment.ts`, `state/public-order-transaction.ts`, `state/serial-poll.ts`, `state/card-form.ts`, `state/checkout-failure.ts`, `state/checkout-rules.ts`, `public/3ds.js`, `public/3ds.html`, `serve.mjs`; manifesto em `payment-rail-freeze.test.mjs:188-220`. |
| Formulário de cartão | Preservar a fronteira `CardFormHandle.seal()` e o componente/SDK/secure fields, mesmo que o arquivo todo não conste no manifesto de arquivos inteiros. Não usar essa diferença de cobertura do hash para mudar tokenização ou ciclo de vida. |
| `restaurant-os/services/api/src/public-store/public-order.service.ts` | payment-intent 1202–1311; payment-retention 1369–1379; payment-columns 1434–1440; payment-reserve 1622–1656; reservarPrePagamento 2223–2243; emitirPixSeNecessario 2271–2327; cobrarCartaoSeNecessario 2485–2715. |
| Controller/DTO backend | `public-store.controller.ts`: store:onlinePayment 640–705 e store:onDeliveryPayment 728–755; `dto/create-public-order.dto.ts`: dto:card 64–209 e dto:card-field 389–401. Preservar a ordem fase1 → cartão → Pix de create() por intenção, mesmo fora de um marcador. |
| Arquivos backend congelados inteiros | `public-store/payment-intent.ts`, `store-account-gate.ts`, `online-card-policy.ts`, `online-pix-policy.ts`, `public-order-expiry.service.ts`; **todos os 45 arquivos não-spec de `services/api/src/payments/**`**, lista e conteúdo protegidos pelo manifesto. |
| Proteções além dos bytes | Origens dos imports backend em `payment-rail-freeze.spec.ts:325-361`; sentinelas de retenção/autoaceite/releasedToStoreAt/notify em `:368-372`; campos de pagamento do tracking do plano §4.1. Nenhum shadowing, import redirect, segunda atribuição de retenção ou provider call em nova rota. |

**Modificações aditivas candidatas:** novos módulos customer/dispatcher/context-admission; campos DTO de identidade fora do bloco card; respostas privadas de conta e GET de mesa; checks de contexto antes da mesma execução; novos tipos v5/schemas não financeiros; call sites fora de blocos para seleção explícita de fluxo. Novas rotas, se indispensáveis, ficam em novos controllers sob `public-store/**` conforme D24 (`09-plan-v1.md:556`), com inventários/allowlists e testes. Evitar uma nova rota de placement quando a atual já atende.

## 7. Provas mínimas antes de declarar a costura completa

Esta seção define trabalho futuro; não é uma lista de testes executados nesta análise. Serializar integração PostgreSQL e harness pesado com os demais agentes; usar toolchain Node 22.23.3 deste projeto.

**Contrato estático/unitário**

- Ambos os freezes passam sem alterar uma constante; imports e manifesto continuam iguais. Teste adicional verifica que auth/QR são explícitos, que `api-customer` é o único emissor de Authorization e que nenhum token chega às rotas cacheáveis.
- D28: fragmento lido uma vez/limpo, TTL 4 h e key por slug; nenhum QR em snapshot/localStorage/journal. Conta: key por tenantRef, sem Bearer no snapshot/journal. Cartão: snapshot sem card e `retryHadCardToken === false`.
- Testes diferenciais de preparação/transporte para guest legado vs v5 PICKUP/DELIVERY: mesmos itens/modifiers, quote/cupom/fee/total, forms disponíveis, mandatory, troco, cashTendered, parcelas, consentimento/anti-bot e erros. As diferenças permitidas são contextRef e header Bearer; TABLE adiciona somente as restrições já existentes no servidor.
- Storage indisponível/corrompido, prepared, unknown e confirmed: nenhum POST sem persistência; mesmo lock/storage/UUID entre antigo e novo; tombstone confirmado não perde tracking quando outra tentativa falha.
- Resposta 0 total, 400/402 com veredito, 401 de admissão após unknown, 5xx sem veredito, malformed, timeout e abort: tabela de desfechos comprovada. Nenhum erro novo de identidade apaga uma tentativa possivelmente confirmada.

**PostgreSQL real, descartável**

- Account-bound reward: quote e order com conta correta funcionam; sessão de outro tenant/conta, ausente, revogada ou expirada não ganha o benefício nem degrada pedido marcado para guest. AccountId do body nunca autoriza. Pedido ligado aparece em `/me/orders` só para sua conta; telefone não é chave de recuperação.
- Revogação/troca de sessão concorrente à admissão: definir o ponto de linearização e testar barreiras. Revogar antes desse ponto impede nova execução; um pedido admitido antes do logout pode terminar. Não exigir cancelar financeiramente uma transação já admitida.
- Replay mesma UUID após resposta perdida → um ticket, uma reserva/charge, mesmo receipt; token rotacionado da mesma conta recupera; outra conta/contexto não recebe nem executa o comando. Capability off após commit não cria novo pedido e não transforma recibo válido em nova charge.
- TABLE: QR de outra filial/mesa, rotacionado, ausente; sessão fechada/reaberta; contextRef alterado; prepay REQUIRED acima/abaixo do piso; forms presenciais desabilitadas; cupom/agendamento/online recusados. Aceite concorrente × fechamento mantém conta/sessão corretas e um único pedido/comanda/estoque. Replay completo com QR novo da mesma mesa não transfere destino.
- Mesma sacola disputada por guest/auth/TABLE em abas/replicas: uma identidade de comando, sem segundo pedido. Account-switch ou table-switch não reescreve o snapshot pending.
- Cartão/Pix nas modalidades já permitidas: mesma política, reserva atômica com ticket/journal/outbox, provider somente após commit, retenção até pago; replay sem token não cria cobrança extra; 3DS/decline/expire/refund obedecem baseline. Usar doubles/provider sandbox nos ensaios locais, nunca cobrança real sem fluxo autorizado.
- Loyalty: earn apenas no sucesso terminal e telefone verificado compatível; maturação/daily cap/reversal; redeem concorrente uma recompensa; review próprio, replay idempotente e thanksPoints sem exposição indevida. Não creditar pontos no dispatcher.

**Browser real desktop/mobile**

- Jornada autenticada completa: login/rotação, endereço, filial irmã, cupom resgatado aplicado na quote e no POST, pedido/histórico/recompra, pontos após terminal; tenant diferente nunca recebe token.
- TABLE real: QR → fragmento limpo → sessionStorage com TTL → mesa aberta → sacola → pagar na mesa → inbox → aceite → tracking de mesa. Recarregar antes/depois do POST; trocar QR e fechar/reabrir sessão durante unknown.
- Cartão existente: form montado/iframes com área não zero, seal só ao enviar, crédito/débito presenciais só nota, 3D decorativo, 3DS abre só no gesto, resposta perdida e F5 sem novo cartão/charge. Pix “já paguei” apenas atualiza tracking; pago somente pelo status do servidor.
- Testar também duas abas, refresh, back, storage bloqueado, timeout, consentimento, teclado/leitor de tela/reduced-motion e o CTA de recuperar sempre acessível. Harness e rebaseline na mesma PR da mudança DOM, sem observe mode (D31).
- D30: só emitir novos campos de tracking ≥24 h depois do storefront que os aceita. Hash congelado de `api.track` não será trocado por header de versão. Respostas novas de conta/mesa precisam seus schemas aceitos antes de ativar callers.

## 8. Pendências separadas de pré-ativação

Esses achados são de leitura estática, não explorações ou reproduções dinâmicas. O rótulo “minor” do relatório antigo não autoriza ligar o recurso com uma violação de contrato conhecida.

| Achado e evidência | Severidade/impacto e ação antes de ativar |
|---|---|
| Cap OTP por telefone usa `phone10m:<tenant>:<phone>` e `phone24h:<tenant>:<phone>` em `customer/store-customer-otp.service.ts:190-204`. | **Alta para login real:** vários tenants multiplicam custo/assédio para o mesmo número. Acrescentar reserva global por telefone, sem abandonar caps locais/IP/branch/tenant, e provar concorrência/indisponibilidade Redis fail-closed. |
| Reemissão OTP faz supersede → create sem lock por telefone (`otp.service.ts:251-283`); schema `:8707-8730` não impede dois desafios vivos. CAS final só exige consumedAt null (`otp.service.ts:433-440`), embora a reserva de tentativa verifique superseded/expiry (`:366-378`). | **Alta, corrida plausível ainda não reproduzida:** duas primeiras emissões podem deixar dois códigos vivos; resend entre reserva e consumo pode permitir código substituído. Requisito antes de ligar login: serialização por tenant+telefone e CAS final com todos os predicados pertinentes, comprovados em PG com barreiras. O teste de reissue sequencial não prova a corrida. |
| `release-capabilities.ts:348,408-417` aceita sms como canal real; `messaging/messaging-provider.factory.ts:25-39` manda sms ao noop. O adapter real existente é WhatsApp, fora da etapa atual. | **Alta operacional:** SMS é o canal escolhido, mas ainda não há adapter SMS real. Implementar provedor SMS após a definição do fornecedor, com credencial em secret ref, caps e entrega comprovada; ligar capability só depois de CAPTCHA e adapter/config funcionais. Não emitir sessão para telefone arbitrário e não inventar SMS contratado. |
| Endereço count → create em `store-customer-address.service.ts:147-170`, sem lock da conta; list toma só 5 (`:84`); schema `:8797` é índice, não constraint de cardinalidade. | **Média, requisito de integridade antes de ativar endereços:** dois adds com quatro endereços podem persistir seis e esconder um. Lock da conta/advisory e PG concorrente. |
| `storefront-admin.controller.ts:52` exige branch.manage; `storefront-admin.service.ts:946-955` escreve networkName tenant-wide. | **Média de autorização:** gestor de uma filial renomeia a rede inteira. Campo tenant-wide deve exigir tenant.manage ou rota própria; testar que branch.manage continua alterando somente seus campos locais. |
| Review por tracking token não lê Bearer (`reviews/public-review.controller.ts:72-96`), mas devolve thanksPoints calculado (`store-order-review.service.ts:299-318`). | **Baixa de privacidade, requisito antes de mostrar bônus pessoal:** link pode ser encaminhado. Manter review público, porém só mostrar valor de benefício da conta a sessão correspondente; resposta pública neutra. Provar replay sem vazamento. |
| Queries por IP em `coupons/coupons.service.ts:540-549` e agendamento em `public-order.service.ts:2118` sem índice composto correspondente em `schema.prisma:1393-1403`. | **Média de escala:** adicionar índice CONCURRENTLY em nova migração, não editar migração já aplicada; plano EXPLAIN e limites em PG representativo. |
| `orders/orders.service.ts:1518-1559` emite realtime depois de `$transaction` local; Prisma reutiliza transação ambiente (`database/prisma.service.ts:265-287`). | **Média de consistência:** no aceite transacional do inbox, isso pode publicar antes do commit externo. Usar defer-after-commit já disponível (`prisma.service.ts:351`) e provar rollback sem evento/estoque/comanda visíveis. |
| Inbox mostra qrActive (`public-order-inbox.service.ts:391-464`), mas aceitarNaMesa `:2728-2798` não recusa QR rotacionado de ticket pending. | **Decisão operacional antes de TABLE:** rotação impede novas admissões, não necessariamente rejeita pedido já admitido. Definir “revogar pendentes” vs “admitidos permanecem” e refletir no inbox/tests; não afirmar revogação de pending quando só existe aviso. |
| Projeção capability TABLE em `public-store-vitrine.service.ts:281-282` não contém gate temporal D30. | **Requisito de rollout:** D30 depende de ordem/tempo de deploy, não é garantido por esse boolean. Não ativar TABLE/new tracking keys antes da janela provada. |
| Admin QR throttle 30/600 s (`tables/table-qr-admin.controller.ts:67`); listagem de histórico em `tables/table-qr-admin.service.ts:143-155` sem paginação. | **Baixa operacional:** print-all de >30 mesas pode falhar; definir batch/limite e paginação antes de oferecer essa ação em massa. Não bloquear preparo/impressão individual por capability pública. |

## 9. Ordem de implementação sugerida após revisão

1. Registrar a decisão sobre a costura aditiva e fechar `customerContextRef`/`tableContextRef` com schemas, estabilidade e replay. Nenhuma aprovação de mudança financeira está implícita. Os estados reais são do link público atual, não um app futuro.
2. Corrigir/medir os requisitos de pré-ativação de login/endereços/mesa em PRs pequenas, mantendo recursos desligados até as provas relevantes.
3. Implementar contrato servidor de admissão fora dos congelados e testes PG. Novas permissões/rotas/queries exigem inventários e allowlists D24. Não duplicar rota de placement nem motor de pagamento.
4. Implementar dispatcher/transporte v5 com engine compartilhado e provas diferenciais; preservar caminho legado e card form. Só então conectar CTAs de conta/recompensa/TABLE como funções reais.
5. Concluir telas das Ondas 2–3 e admin Onda 4, rodar gates serializados e matriz browser da Onda 5; respeitar D30 e dependências externas. SMS OTP exige fornecedor, adapter real, secret refs e prova de entrega. Preparar CAPTCHA sem criar widget/mutar env antes da prontidão acordada. Produção e entrega real de OTP/mapa/media têm evidência própria, separada de aprovação local; autorização de Railway só será exercida nessa etapa.

**Resultado desta análise:** a falta de um argumento no `App.submit` atual não torna o produto impossível. O mesmo backend/engine pode suportar uma admissão v5 aditiva. A proposta também não autoriza disfarçar uma nova política financeira sob hashes antigos. O ponto a revisar é o caller/protocolo adicional, com identidade e presença explícitas, prova de equivalência dos pagamentos e limites TABLE já aplicados pelo servidor.
