# Fechar a conta sem aparelho extra na mão do garçom — pesquisa (15/10/2026)

Objeção do dono: "em restaurantes o garçom só vem com a máquina, não com o celular ... adicionar mais um aparelho na mão do garçom é regresso". O desenho atual (`docs/design/maquininha/especificacao.md`) põe o garçom com o celular (PWA `/waiter`) disparando a cobrança.

Legenda: **DOC** = escrito na fonte citada. **INFERÊNCIA** = deduzido, não afirmado. **NÃO ACHADO** = procurei e não achei. **NÃO MEDIDO** = só teste real responde. Todas as URLs foram lidas em **15/10/2026** (WebSearch/WebFetch; as páginas do Mercado Pago bloqueiam WebFetch com 403, então baixei por `curl` e li o texto; cópias em `scratchpad/maq/raw2/`). Código lido no worktree `plano-fiscal`, ramo `feat/nota-fiscal-maquininha`, somente leitura.

---

## 0. Resposta curta

1. **O dono está certo sobre o padrão de mercado.** O fluxo que o próprio Mercado Pago descreve para restaurante é: o **sistema** manda o valor para a maquininha "quando o garçom fecha a comanda", e o garçom só leva a Point até a mesa. Não há celular no meio. (B2, B3)
2. **Com a Point Mini isso é impossível por construção.** A Mini é leitor Bluetooth que depende do celular pareado e do app do MP (mapa `orders-api.md` §7), e não entra na API de Orders. Garçom "só com a máquina" exige **Point Smart 1/2 ou Pro 2/3** (as que têm conexão própria).
3. **Existe um caminho para "um aparelho só" com o MaWall dentro:** o programa **SmartApps** do MP deixa um app de terceiro rodar **dentro da Point Smart** (Main App ou Mini App). Mas: Android **nativo** (WebView é proibida, então a PWA do garçom não serve), contrato com o time comercial do MP, homologação de APK. (D-SA1..3)
4. **O complemento sem hardware na mão do garçom é o QR Pix impresso na pré-conta** (o MP recomenda "levar a conta impressa com o QR do pedido"), mas Pix é só **20,5%** das vendas presenciais em bares e restaurantes; **cartão é 66,6%** (crédito 41,5% + débito 25,1%). Pix sozinho não elimina a maquininha. (B4, P1)
5. **Hoje o MaWall não tem nenhum desses três:** a pré-conta impressa não tem QR; o pedido pela mesa (QR da mesa) **proíbe** pagamento online de propósito; o Pix pago deixa a conta `PAID` mas a mesa só fecha quando alguém toca em "fechar".

---

## A. Web

### A1. Como se cobra hoje na mesa (Mercado Pago, fonte oficial de marketing)

| Id | Fonte (data de publicação) | O que diz |
| --- | --- | --- |
| B2 | https://www.mercadopago.com.br/blog/integrar-point-sistema-comandas-restaurante (17/07/2026) | DOC: no modo PDV "a maquininha aguarda ordens de cobrança do sistema externo em vez de operar de forma autônoma. O valor é enviado automaticamente pelo software **quando o garçom fecha a comanda**, e o cliente só precisa realizar o pagamento no terminal." Vários terminais: "o software pode direcionar a cobrança para a maquininha correta **conforme a mesa ou o caixa**". Recomenda a Point Smart; Pro 3 "também é compatível". Cita "Otoos, Goomer e outros PDVs" como compatíveis. |
| B3 | https://www.mercadopago.com.br/blog/pagamento-integrado-mercado-pago (28/09/2026) | DOC: "Pagamento Integrado": "ao fechar uma venda no sistema, o valor se envia automaticamente para a tela da Point". Afirma "funciona apenas com a Point Pro 2" (contradiz a doc de desenvolvedor, que lista Smart 1/2 e Pro 2/3; ver `mapas/orders-api.md` §7). |
| B4 | https://www.mercadopago.com.br/blog/point-smart-2-restaurantes-bares-comandas-caixa (31/07/2026) | DOC: "o garçom leva o terminal pelo salão e processa o pagamento onde o cliente está"; a Smart 2 sozinha tem catálogo de produtos, mas "não envia pedidos para a cozinha, não abre fichas de mesa interligadas"; para comanda "você precisa de um software dedicado" e pode "conectar a maquininha a essa solução ... usando a Point Smart 2 apenas para processar o pagamento no fechamento da mesa". |
| B5 | https://www.mercadopago.com.br/blog/point-pro-3-restaurantes-bares-lanchonetes (31/07/2026) | DOC: "Quando o atendente chega com a conta, já pode processar o pagamento ali mesmo"; Pro 3 imprime comprovante e tem 4G. Dica: "Posicione um QR Code fixo em cada mesa ... Clientes que preferem pagar pelo celular via Pix podem fazer isso de forma autônoma". |
| B6 | https://www.mercadopago.com.br/blog/solucoes-mercado-pago-simplificar-caixa-restaurante (02/10/2026) | DOC: "Quem atende pode levar a **conta impressa com o QR do pedido**, ou o cliente escaneia um QR fixo na mesa após a conferência do valor." O "Point Tap dá mobilidade para mesas" (celular do garçom vira maquininha). |
| B7 | https://www.mercadopago.com.br/blog/automatizar-pedidos-pagamentos-restaurantes (03/09/2026) | DOC: duas opções de pagar na mesa: QR (cliente "confere o valor da conta e paga diretamente pelo app") e Point Tap (celular do garçom). "o valor da conta vai automaticamente para a maquininha" quando integrada. |

**Leitura:** o MP vende três jeitos de fechar a conta na mesa: (a) maquininha com tela levada pelo garçom, com o valor vindo do sistema; (b) QR (impresso na conta ou fixo na mesa) pago no celular do cliente; (c) Point Tap no celular do garçom. Só (a) e (b) atendem a objeção. (c) é exatamente o "celular na mão do garçom".

**Fluxo (a) em detalhe — o que a API permite e o que limita** (doc de desenvolvedor, já lida em `mapas/orders-api.md`): uma order viva por aparelho (`409 already_queued_order_for_terminal`); `description` até 150 caracteres (é o que identifica a mesa na tela da Point); sem evento de `at_terminal`; não há na maquininha uma "lista de contas" para o garçom escolher (NÃO ACHADO em nenhuma página de Orders). Ou seja: **quem escolhe a mesa é o sistema, não o garçom na maquininha.**

### A2. O sistema DENTRO da maquininha (um aparelho só)

| Id | Fonte | O que diz |
| --- | --- | --- |
| D-SA1 | https://www.mercadopago.com.br/developers/pt/docs/smartapps/overview (`.md` lido inteiro) | DOC: "integrating your company's own business management applications (SmartApp) with Mercado Pago's Point Smart". Dois tipos: **Main Apps** (Android nativo; "the application becomes the main interface of the terminal") e **Mini Apps** (Android nativo, Ionic e Flutter; "download the application from the terminal marketplace"). Ambos: cartão (chip, NFC, tarja), QR e Pix, login no terminal, câmera para QR, Bluetooth, **impressão customizada**. Pré-requisito: "contact Mercado Pago's Business team ... The SmartApp integration and approval process can only begin after this formal contact"; Point Smart de desenvolvimento (USB e debug ligados) pedida ao assessor comercial. Fluxo: o app cria a order pelo SDK, o gerenciador de pagamento do MP no aparelho cobra, e devolve ao app por callback. |
| D-SA2 | https://www.mercadopago.com.br/developers/pt/docs/smartapps/restrictions | DOC: **Point Smart A910 = Android 6 (API 23); Point Smart N950 = Android 12 (API 31)**; "AOSP ... do not include Google and Firebase services". Câmera, impressão, Bluetooth e leitura de cartão **só pelo SDK**. Em "Other restrictions": **"Use of Webview"** proibido; sem Google Play Services; OAuth obrigatório para operar na conta do vendedor. Não pode usar "Mercado Pago" no nome. |
| D-SA3 | https://www.mercadopago.com.br/developers/pt/docs/smartapps/deployment | DOC: toda SmartApp passa por homologação de segurança do MP; APK **< 50 MB**, assinado V1+V2; Main Apps são **instaladas manualmente pelo MP** nos terminais informados (serial + `user_id`); Mini Apps vão para a **loja oficial do terminal** ("users can install it directly from the terminal"). |
| D-SA4 | https://www.mercadopago.com.br/developers/pt/docs/smartapps/development-environment | DOC: metadado `OAUTH_ENABLED` "activates the OAuth security protocol when terminals use accounts different from the developer's main account" (modelo SaaS: o app do MaWall rodando na conta de cada restaurante). SDK `nativesdk-*.aar` fornecido no kit. |
| M1 | https://intercom.help/suitableapp/pt-BR/articles/12132631-ativar-garcom-suit-waiter (sem data na página) | DOC (fornecedor): app de garçom que roda **na maquininha** (Vero, Stone, PagSeguro homologados), R$ 29,90/mês por usuário, instalado pela loja de apps da maquininha. Prova de que "garçom só com a maquininha, com o sistema dentro" é categoria de produto no Brasil (em adquirentes que não são o MP). |

- Contradição a resolver com o MP: D-SA1 diz que Mini Apps podem ser **Ionic** (que roda em WebView) e D-SA2 proíbe WebView. NÃO MEDIDO.
- "Applications are private, with a closed distribution model for exclusive company use" (D-SA1) × Mini Apps na loja do terminal (D-SA3) × `OAUTH_ENABLED` para contas de terceiros (D-SA4): se um SaaS multi-restaurante como o MaWall é aceito como Mini App público: **NÃO ACHADO**; só o time comercial responde.
- Se a Point Smart tem navegador para abrir a PWA: **NÃO ACHADO** (AOSP sem Google; a doc não menciona navegador).

### A3. Pré-conta com QR Pix impresso

- **MP recomenda** (B6, 02/10/2026): "conta impressa com o QR do pedido".
- **API de QR do MP** — https://www.mercadopago.com.br/developers/pt/docs/qr-code/overview e `.../qr-code/payment-processing` (`.md` lidos): três modelos: **estático** ("fixed QR code associated with a POS for multiple transactions"; o valor da order criada aparece ao escanear), **dinâmico** ("unique QR code generated specifically for each transaction", formato EMVCo, "can be converted into a QR code for printing") e **híbrido** (os dois juntos). Notificação por webhook e "automatic reconciliation".
- Qualquer app de banco paga o QR **estático** do MP (interoperabilidade Pix)? **NÃO ACHADO** nas páginas lidas. O dinâmico em EMVCo é Pix copia-e-cola padrão (INFERÊNCIA forte; o MaWall já gera `qr_code` desse tipo: `services/api/src/payments/mercadopago.client.ts:323`).
- Golpe do "QR colado" em estabelecimentos: citado em https://www.letsmoney.com.br/noticias/golpe-qr-code-colado-pix-brasil/ (resumo de busca, não aberto). QR **impresso na pré-conta e único por conta** reduz esse risco frente a QR fixo na mesa (INFERÊNCIA).
- Adoção medida de "pré-conta com QR Pix" no Brasil: **NÃO ACHADO**.

### A4. QR da mesa: "pedir a conta" / "pagar pela mesa"

| Quem | Fonte (data) | O que achei |
| --- | --- | --- |
| Goomer | https://gironews.com/food-service/goomer-aposta-em-pagamento-no-cardapio-digital-para-agilizar-operacoes/ (19/03/2026) | Pagamento online **no cardápio digital**, inclusive "pedidos feitos diretamente no cardápio via QR Code"; "o pedido só entra em preparo após a confirmação do pagamento" (é **pré-pago por pedido**, não fechamento da conta da mesa). Meios aceitos e fechar a conta da mesa: NÃO informado. |
| Goomer | https://ajuda.goomer.com.br/goomergo/painel/naloja/meus-qr-codes/modo-de-operacao-mesa (sem data) | Modo Mesa: "todos os pedidos realizados no QR code daquele número de mesa ficam em conjunto na mesma conta", paga "no final da refeição". Se o cliente pede/paga a conta pelo celular: NÃO informado. |
| Goomer | https://gironews.com/food-service/food-service-digital-68639/ (2022) | Anunciou "Gestor de Mesas" e pagamento online "em breve" no QR Code. |
| iFood "Na Mesa" | https://canaltech.com.br/apps/na-mesa-ifood-testa-recurso-para-pedidos-feitos-dentro-de-restaurantes-148019/ (2019); https://mercadoeconsumo.com.br/2020/06/30/foodservice/cliente-podera-fazer-pedido-dentro-do-restaurante-com-solucao-do-ifood/ (30/06/2020) | Pedido e pagamento pelo app do iFood a partir de QR na mesa; teste em 2019, expansão em 2020 (meta de 50 mil restaurantes). **Status em 2026: NÃO ACHADO.** |
| Tagme | https://gironews.com/food-service/tagme-aposta-em-integracao-para-simplificar-gestao-de-restaurantes/ (abr/2026, resumo de busca) | Integra Ditti e Shopfood: reserva, "pedido pré-pago", gestão de pedido na mesa. Produto de **pagar a conta pela mesa**: NÃO ACHADO. |
| Abrasel "pague na mesa" | — | **NÃO ACHADO** (nenhum programa com esse nome nas buscas). |
| Payby | https://bpmoney.com.br/bpm-escuta/payby-usa-tecnologia-para-solucionar-pepino-dos-restaurantes (resumo de busca, não aberto) | QR na mesa para "ver, dividir e pagar a conta" sem app e sem esperar o garçom; Pix, cartão, Apple/Google Pay. Data e adoção: NÃO conferidas. |
| Percepção do cliente | https://diariodocomercio.com.br/negocios/qr-codes-sao-odiados-como-cardapio-mas-amados-para-pagar/ (16/09/2022, Folhapress) | Qualitativo: QR "odiado como cardápio", bem aceito para **pagar**; Goomer dizia que a adoção de cardápio QR "estagnou". Sem percentual de preferência. Dado antigo. |

**Leitura:** "pagar a conta inteira da mesa pelo QR" existe no Brasil como nicho (Payby, iFood Na Mesa em 2020), mas o que os grandes de cardápio digital empurram em 2026 é **pré-pagamento por pedido** (Goomer). Adoção medida de "fechar a conta pelo QR da mesa": **NÃO ACHADO**.

### A5. Tap to Pay — correção de premissa

- Tap to Pay é a **maquininha no celular do VENDEDOR** (o cliente só aproxima cartão ou carteira). Não existe "Tap to Pay no celular do cliente". Apple lançou no Brasil em 19/09/2023: https://olhardigital.com.br/2023/09/19/pro/apple-lanca-no-brasil-servico-que-faz-do-iphone-uma-maquininha-de-pagamento-por-nfc/ . MP oferece "Tap to Pay no iPhone" (https://mercadopago.com.br/ferramentas-para-vender/tap-to-pay-no-iphone ; blog https://www.mercadopago.com.br/blog/venda-por-aproximacao-ios-tap-to-pay : iPhone XS+, iOS 17+) e Point Tap no Android (B6, B7).
- Para a objeção do dono, isto é o **contrário** do pedido (o celular do garçom vira a máquina). Só serviria se o celular fosse o único aparelho e o MaWall disparasse a cobrança nele; terceiro disparar Point Tap/Tap to Pay do MP: **NÃO ACHADO** (o deep link do Point foi descontinuado em fev/2024, `mapas/orders-api.md` §8).

### A6. Pix por aproximação e Pix Automático (status 2025-2026)

- Lançado em **28/02/2025** pela Jornada Sem Redirecionamento (Open Finance); regras nas Resoluções BCB 406 e 407 (ago/2024): https://startups.com.br/negocios/fintech/bc-divulga-regras-que-viabilizam-pagamento-com-pix-por-aproximacao/ (resumo de busca).
- Adoção, dados do BC citados em https://mercadoeconsumo.com.br/02/03/2026/servicos/pix-por-aproximacao-completa-um-ano-com-baixa-adesao/ (02/03/2026): **jan/2026 = 1,057 milhão de transações em 6,33 bilhões de Pix (≈0,01%)**, R$ 568,73 mi (≈0,02% do valor); jul/2025 = 35,3 mil; nov/2025 passou de 1 milhão. Teto padrão de R$ 500 por transação (Google Pay).
- **IN 746/2026** revoga o teto padrão de R$ 500 do Pix por aproximação e da JSR; bancos até **01/10/2026**: https://jornalcontabil.com.br/noticia/banco-central-estabelece-novo-limite-para-o-pix-por-aproximacao/ (18/06/2026; imprensa, texto da norma no BCB NÃO lido).
- Barreira do iPhone (NFC fechado pela Apple, inquérito no Cade): https://finsidersbrasil.com.br/?p=361109 (resumo de busca, não aberto).
- Pix por aproximação é pago **numa maquininha/leitor** do lojista (o cliente encosta o celular); não tira o aparelho da mão do garçom (INFERÊNCIA a partir do desenho da JSR).
- **Pix Automático** é débito recorrente autorizado (assinaturas, contas mensais); não se aplica à conta de mesa. INFERÊNCIA; não pesquisei a fundo.

### A7. O que o cliente final usa (preferência medida)

- **Abrasel, sondagem mensal, 2.109 estabelecimentos**, publicada pela Agência Brasil em 07/08/2026: https://www.diariodepernambuco.com.br/economia/2026/08/11720566-pix-amplia-participacao-nos-pagamentos-em-bares-e-restaurantes.html — participação nas vendas **presenciais**: crédito **41,5%**, débito **25,1%**, Pix **20,5%** (16,5% em 2024), dinheiro **8,3%**, voucher **4,6%**, cheque < 1%. Pix maior no Norte (29,8%) e Nordeste (24,2%), menor no Sul (16,5%); 30,4% em casas com faturamento até R$ 130 mil; **17%** em restaurantes de refeição completa.
- Pagamento na mesa por QR ou autoatendimento: a matéria **não traz dado** (NÃO ACHADO).
- **Leitura:** ~71% das vendas (crédito + débito + voucher) precisam de cartão físico ou carteira por aproximação num terminal. Um fluxo só de QR Pix atende no máximo ~1 em cada 5 contas; a maquininha continua indispensável (INFERÊNCIA dos números).

---

## B. Código do MaWall (somente leitura)

### B1. "Pedir a conta" / conta pedida / pré-conta

- Estados: `BillStatus` = `OPEN | PAYMENT_REQUESTED | PARTIALLY_PAID | PAID | CLOSED | CANCELLED` (`services/api/prisma/schema.prisma:281-288`); `TableStatus` tem `WAITING_PAYMENT` (`schema.prisma:83-91`).
- Rota: `PATCH /bills/:id/request-payment` (`services/api/src/bills/bills.controller.ts:90-96`) → `BillsService.requestPayment` (`services/api/src/bills/bills.service.ts:582`): só de `OPEN` (600-601), só conta de mesa (603-606), recusa com pedido em rascunho (626-627), opcionalmente com produção pendente (637); põe a conta em `PAYMENT_REQUESTED` e a mesa em `WAITING_PAYMENT` (771-793).
- **Pagamento antes de pedir a conta não muda o estado:** `recalculateBill` mantém `OPEN` enquanto a conta está `OPEN` (`bills.service.ts:2999-3013`). Fechar exige mesa em `WAITING_PAYMENT` (2524-2528) e conta `PAID` (2539-2546).
- Quem pede a conta: garçom (`apps/web/src/waiter/routes/WaiterTableDetail.tsx:355-358`, botão 1040-1057), mesa no painel, e a IA (`services/api/src/core-ai/actions/action.service.ts:1673`). **O cliente não pede a conta** (ver B2).
- Pré-conta: `GET /documents/bills/:billId/pre-bill` e `/pre-bill/escpos` (`services/api/src/documents/documents.controller.ts:47-49, 116-121`); `DocumentsService.preBill` (`services/api/src/documents/documents.service.ts:371-395`): mesa, itens, subtotal, serviço, desconto, total, rodapé "Não é documento fiscal." **Sem QR, sem Pix, sem link.**
- ESC/POS: `CUSTOMER_PRE_BILL` cai em `renderBill` (`services/api/src/printing/escpos-documents.ts:809, 444-473`): só texto. **O codificador não tem comando de QR** (busca por `qr`/`GS ( k` em `escpos-documents.ts` sem resultado).
- Onde se imprime: só no painel da mesa (`apps/web/src/components/table-action/TableOperationModal.tsx:2422-2430`, `PrintButton` com permissão `document.print_bill`); **o app do garçom não imprime nada** (nenhum `Print` em `waiter/routes/WaiterTableDetail.tsx` nem `WaiterCheckout.tsx`). Impressão automática da pré-conta ao pedir a conta: **não existe** (`printCustomerBill` só controla o botão, `apps/web/src/components/billing/BillDetailPanel.tsx:701`).

### B2. Cardápio / QR da mesa para o cliente

- Existe QR **por mesa**, emitido no painel (`apps/web/src/components/settings/StorefrontTablesQrBlock.tsx:26-37`: segredo aparece uma vez, "Substituir QR" invalida a folha anterior); backend `services/api/src/public-store/tables/table-qr-admin.{controller,service}.ts`.
- Lado do cliente: `GET /s/:storeSlug/table/:tableToken` (`services/api/src/public-store/public-catalog.controller.ts:137`) devolve só `tableLabel` e `sessionOpen` (`apps/menu/src/api-table.ts:4-12`); tela `apps/menu/src/screens/TableCheckoutScreen.tsx` (74 linhas) faz **pedido** para a mesa.
- **Pagamento pelo QR da mesa é proibido de propósito:** `services/api/src/public-store/public-order.service.ts:777-797`: com `fulfillment === 'TABLE'`, `PIX_ONLINE` e `CARD_ONLINE` são recusados ("Na mesa o pagamento é feito com o garçom"), porque migrar cobrança online para a conta compartilhada "é uma frente de dinheiro que esta onda não abre". Texto ao cliente: "O pagamento é feito com o garçom." (`apps/menu/src/strings-table.ts:7`); só intenções presenciais (`strings-table.ts:9`). Comentário de cabeça: "Metadata de destino, nunca pagamento" (`services/api/src/public-store/public-order-table-binding.ts:11`).
- Atrás da parede `PUBLIC_TABLE` (`services/api/src/config/release-capabilities.ts:105`, `safeDefault: false`).
- "Pedir a conta" / "chamar o garçom" / "ver a conta da mesa" pelo QR: **não existe** (nenhuma ocorrência em `apps/menu/src` nem `public-store`).

### B3. Pix online que fecha a conta sozinho

- Criar: `PaymentChargesService.createPixCharge` (`services/api/src/payments/payment-charges.service.ts:1698-1710`); validade **30 min** (`CHARGE_EXPIRES_MIN = 30`, linha 212; aplicada em 1630).
- Liquidar: webhook → `settleFromWebhook` (`payment-charges.service.ts:3899`) → `bills.registerPayment` com `PIX_ONLINE`/`CARD_ONLINE` (4951-...). Resultado: conta vai a `PAID` **se já estava pedida** (B1).
- **Não fecha sozinho:** fechar a conta e liberar a mesa são chamadas do **cliente web** (`apps/web/src/waiter/routes/WaiterCheckout.tsx:1343` `closeBill`, `1367` `closeTableSession`; o Caixa faz o mesmo em `settlePendingBill`). Server-side, `closeBillWithin` só é chamado por `bills.service.ts:2592`, `table-sessions.service.ts:781` e `delivery.service.ts:5478` (nenhum a partir da liquidação do Pix). Um Pix pago pelo cliente sem ninguém na tela deixa a mesa em `WAITING_PAYMENT` com a conta `PAID`.
- UI: `apps/web/src/components/billing/PixChargeButton.tsx` (gate `canOfferPixOnline` 42; valor = restante inteiro 57-65; poll de 3 s 154-156; QR **na tela**, em diálogo). Mesmo padrão no garçom e na mesa (`mapas/telas.md` §1, §2, §9).
- Pix da loja pública (pré-pagamento de ticket): `createTicketPixCharge` (`payment-charges.service.ts:1754`), sem conta (`Bill`); por isso a mesa não usa.

### B4. Impressoras e documentos

- Transporte: ponte nativa do desktop (Electron, `apps/desktop/src/main.cjs`, spool do Windows/CUPS `cups.cjs`) e **WebSerial** no navegador (`apps/web/src/lib/thermal-printer.ts:1-40`); papel por documento: pré-conta, conta final, recibo e resumo de caixa vão para a impressora do **caixa** (`thermal-printer.ts:166-172`). Porta guardada **por aparelho** (WebSerial não viaja entre aparelhos).
- Documentos: `CUSTOMER_PRE_BILL`, `CUSTOMER_FINAL_BILL`, `PAYMENT_RECEIPT`, `CASH_REGISTER_SUMMARY`, `DAILY_REPORT`, tickets de cozinha/bar (`escpos-documents.ts:800-829`). Nenhum com QR.
- Impressão **na Point Smart** pela API de Orders (`POST /terminals/v1/actions`, `{qr}` e imagem): documentada e ainda não usada (`mapas/orders-api.md` §11; nenhuma chamada a `/terminals/v1` em `services/api/src/payments`).

### B5. O app do garçom num POS Android

- PWA: manifesto "MaWall Garçom", `start_url: '/waiter'`, `display: 'standalone'`, `orientation: 'portrait'` (`apps/web/vite.config.ts:445-452`); instalação por "Adicionar à tela inicial" no Chrome/Safari (`apps/web/WAITER_APP.md`, seção "Como testar no celular").
- Alvo de navegador: `chrome >= 107`, `safari >= 16.4` (`apps/web/package.json:6-12`).
- Na **Point Smart via SmartApps: não roda como está.** A doc proíbe WebView (D-SA2) e exige Android nativo (Main App) ou Native/Ionic/Flutter (Mini App); Smart 1 é Android 6 (API 23), cujo WebView de AOSP sem Play Store fica muito abaixo do Chrome 107 (INFERÊNCIA). Na Smart 2 (Android 12) também não há caminho documentado para PWA. Abrir a PWA num navegador da Point: NÃO ACHADO.
- Em POS abertos de outras adquirentes (Stone, PagSeguro, Vero), apps de garçom são instalados pela loja do POS (M1), também como APK. Não é o trilho do dono (tudo no MP).
- Conclusão: "o MaWall dentro da maquininha" = **um app Android nativo novo** que reusa a API do MaWall, não o código React do `/waiter`.

### B6. Tela que o caixa usa para cobrar várias mesas

- `/app/cash` → `CashCenter` com `PendingBillsPanel` (`apps/web/src/components/cash/PendingBillsPanel.tsx:36-41` `QUICK_METHODS` = CASH, CREDIT_MACHINE, DEBIT_MACHINE, PIX_EXTERNAL). Fonte: `GET /cash-registers/pending-bills` (`services/api/src/cash-registers/cash-registers.controller.ts:82`; cliente `apps/web/src/lib/api.ts:13041-13042`). Um toque **anota** o restante do alvo e fecha a conta quando quita (`mapas/telas.md` §5). **Não cobra em aparelho nenhum** e não tem Pix online.
- Alternativas por conta: `/app/billing` (`BillDetailPanel` + `PixChargeButton`) e a mesa no salão (`PaymentPanel`). Nenhuma manda valor para maquininha de garçom hoje (a API do Point usada é a legada de intents, sem Orders: `mapas/orders-api.md`, "Implicações").

---

## Implicações para o MaWall

1. **Refazer a premissa do desenho: quem dispara é o sistema, não o celular do garçom.** O padrão que o MP descreve (B2, B3) e que o dono pede é "garçom com a Point; o valor chega sozinho". No MaWall o gatilho natural já existe: **`request-payment`** (B1). Proposta: ao pedir a conta (pelo garçom em qualquer tela, pelo caixa ou pelo painel), o MaWall cria a order na Point **do garçom/setor daquela mesa**, com `description` = "Mesa 12 · R$ 184,90" (≤150). O garçom só caminha até a mesa com a Point. A tela do celular do garçom deixa de ser obrigatória para cobrar.
2. **Isso exige Point Smart 1/2 ou Pro 2/3. A Mini não atende a objeção, nunca.** A Mini depende do celular pareado e do app do MP; não recebe valor de terceiros. Decisão de negócio para o dono: comprar uma Smart 2 (ou Pro 3, que imprime) antes de prometer "só a máquina". Com a Mini, o "vínculo depois" continua, mas é um fluxo de celular.
3. **Limite duro da API a desenhar desde o início:** uma order viva por aparelho e nenhuma lista de contas na tela da Point. Com duas mesas pedindo a conta ao mesmo tempo para o mesmo garçom, a segunda fica **na fila do MaWall**, não da maquininha. É preciso: fila por aparelho no servidor, ordem visível no painel/caixa, "pular/trocar a mesa da vez" no caixa, vencimento curto (`expiration_time`) para a maquininha não ficar presa numa mesa que não está pronta. Divisão de conta: uma order por parte, em sequência. INFERÊNCIA a partir de `mapas/orders-api.md` §4.
4. **Roteamento mesa → aparelho é dado novo.** Hoje há "uma maquininha ativa por filial" (`mapas/telas.md` §8). Precisa de: vários aparelhos por filial (um caixa MP por aparelho, regra do MP), apelido ("Point do João", "Point Varanda") e vínculo setor/garçom → aparelho. O B2 cita isso ("conforme a mesa ou o caixa").
5. **Caminho "um aparelho só com o MaWall dentro" = SmartApp, e é outro projeto.** Mini App na Point Smart 2 (Android 12): app **nativo** (Kotlin) com pedido, mesa, conta e cobrança pelo SDK do MP, impressão pelo SDK, OAuth por restaurante (`OAUTH_ENABLED`). A PWA não serve (WebView proibida). Exige contato comercial com o MP, aparelho de desenvolvimento, homologação de APK e confirmar se um SaaS multi-restaurante entra na loja do terminal (NÃO ACHADO). Vale como fase 2; o item 1 entrega a objeção sem isso.
6. **Complemento sem aparelho: QR Pix na pré-conta impressa.** Hoje faltam três peças: (a) QR no ESC/POS (`escpos-documents.ts` não tem) ou a pré-conta impressa **na própria Point Smart** via `/terminals/v1/actions` com `{qr}`; (b) cobrança Pix nascida no `request-payment`/impressão, com validade compatível com a mesa (hoje 30 min, `payment-charges.service.ts:212`), reemitida se a conta mudar; (c) **fechar a conta e liberar a mesa no servidor** quando o Pix liquida e quita (hoje só o cliente web fecha, B3), com regra da filial ("liberar a mesa sozinha ao quitar por Pix"). Alcance realista: ~20% das contas (Pix 20,5% pela Abrasel; 17% em restaurante de refeição completa). Não substitui a maquininha.
7. **QR da mesa "ver e pagar a conta" contraria uma decisão registrada no código** (`public-order.service.ts:781-797`: "frente de dinheiro que esta onda não abre"). Se for aberta: endpoint público de leitura da conta pela sessão da mesa (token da mesa já existe), Pix online sobre a `Bill` (não ticket), divisão e concorrência com o garçom cobrando ao mesmo tempo (trava por conta). Adoção desse modelo no Brasil é nicho e sem número (A4). Prioridade abaixo de 1 e 6.
8. **Não usar Tap to Pay/Point Tap como resposta**: é o celular do garçom virando máquina (A5), o oposto da objeção, e o MaWall não consegue disparar.
9. **Pix por aproximação não muda o desenho:** ≈0,01% dos Pix em jan/2026 e paga-se num terminal do lojista (A6). Quando a Point aceitar, entra pela mesma order (`default_type: qr`), sem tela nova.
10. **Caixa central:** o `PendingBillsPanel` já lista as contas pendentes de todas as mesas (B6); é o lugar para o operador ver a fila "conta pedida → enviada para a Point de X → paga", reenviar ou trocar de aparelho, sem toast.
11. **Revisar a especificação:** `especificacao.md` e `mapas/telas.md` tratam o `WaiterCheckout` (celular) como superfície principal da cobrança na mesa. Com a objeção, a superfície principal vira **o servidor + a Point**; o celular do garçom fica opcional (acompanhar, dividir, anotar dinheiro), e o caixa/painel ganha a fila por aparelho.
