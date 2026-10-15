# Mercado Pago na mesa: o garçom só com a maquininha (pesquisa de 15/10/2026)

Pergunta do dono: "em restaurantes o garçom só vem com a máquina, não com o celular [...] adicionar mais um aparelho na mão do garçom é regresso".
Escopo: o que o Mercado Pago oferece para o garçom cobrar **só com a maquininha**, e o que isso muda no desenho da maquininha (`docs/design/maquininha/especificacao.md`, `mapas/orders-api.md`, `mapas/telas.md`).

Como foi lido: páginas `.md` de `mercadopago.com.br/developers` baixadas por `curl` e lidas inteiras (cópias em `scratchpad/maq/raw3/`); blogs do MP baixados por `curl` e convertidos em texto (cópias em `scratchpad/maq/raw2/blog-*.txt`); repositório do GitHub lido por `gh api`; o resto por WebFetch (resumo) ou WebSearch (resultado de busca). **Todo acesso em 15/10/2026.**
Legenda: **DOC** = escrito em fonte oficial. **MKT** = blog/marketing do MP (texto comercial, às vezes contradiz a doc). **TERCEIRO** = site de outra empresa. **INFERÊNCIA** = deduzido. **NÃO ACHADO** = procurei e não encontrei.

## Fontes

| Id | URL | O que é | Como li |
| --- | --- | --- | --- |
| S1 | https://www.mercadopago.com.br/developers/pt/docs/smartapps/overview | SmartApps: visão geral (Main Apps e Mini Apps) | `.md` inteiro |
| S2 | https://www.mercadopago.com.br/developers/pt/docs/smartapps/restrictions | Restrições (aparelhos, Android, permissões, proibições) | `.md` + WebFetch |
| S3 | https://www.mercadopago.com.br/developers/pt/docs/smartapps/integrate-payment-flow | SDK: `launchPaymentFlow`, callback, status | `.md` inteiro |
| S4 | https://www.mercadopago.com.br/developers/pt/docs/smartapps/terminal-features/configure-printings | Impressão pelo SDK (bitmap, Bluetooth) | WebFetch |
| S5 | https://www.mercadopago.com.br/developers/pt/docs/smartapps/development-environment | Ambiente: `.aar`, terminal de desenvolvimento, PLATFORM_ID | `.md` + WebFetch |
| S6 | https://www.mercadopago.com.br/developers/pt/docs/smartapps/deployment | Homologação e distribuição | `.md` inteiro |
| S7 | https://www.mercadopago.com.br/developers/pt/docs/smartapps/create-application | Criar aplicação, OAuth | WebFetch |
| S8 | https://www.mercadopago.com.br/developers/en/docs/mini-apps/apps-section | Hoje redireciona para o conteúdo de SmartApps | WebFetch |
| S9 | https://github.com/mercadopago/point-smartapp-demo-android | Kit oficial "Third-Apps Integration Kit" | `gh api` (README, CHANGELOG, releases, commits) |
| S10 | `.../developers/{es,en}/docs/main-apps/landing` e `/introduction` (.com.br, .com.ar, .cl) | Documentação antiga de Main Apps | `curl`: **HTTP 404** em todas |
| O1..O13 | ver `mapas/orders-api.md` (R1-R10, D1-D9) | API de Orders, já mapeada hoje | reaproveitado; conferido por `grep` nas cópias de `scratchpad/maq/raw/` |
| L1 | https://www.mercadopago.com.br/developers/en/docs/mp-point-legacy/integration-configuration/integrate-with-pdv/configure-devices | API legada, modo PDV | WebFetch |
| B1 | https://www.mercadopago.com.br/blog/integrar-point-sistema-comandas-restaurante | Blog 17/07/2026 | `curl`, texto inteiro |
| B2 | https://www.mercadopago.com.br/blog/point-smart-2-restaurantes-bares-comandas-caixa | Blog 31/07/2026 | `curl`, texto inteiro |
| B3 | https://www.mercadopago.com.br/blog/point-smart-2-pedidos-mesa-delivery | Blog 12/06/2026 | `curl`, texto inteiro |
| B4 | https://www.mercadopago.com.br/blog/pagamento-integrado-mercado-pago | Blog 28/09/2026 | `curl`, texto inteiro |
| B5 | https://www.mercadopago.com.br/blog/integrar-point-smart-sistema-pdv | Blog 26/06/2026 | `curl`, texto inteiro |
| B6 | https://www.mercadopago.com.br/blog/aplicativos-point-smart-2-vender-mais | Blog 31/07/2026 | `curl`, texto inteiro |
| B7 | https://www.mercadopago.com.br/blog/point-smart-vs-point-pro | Blog 12/09/2026 | `curl`, texto inteiro |
| B8 | https://www.mercadopago.com.br/blog/solucoes-mercado-pago-simplificar-caixa-restaurante | Blog 02/10/2026 | `curl`, texto inteiro |
| B9 | https://www.mercadopago.com.br/blog/point-mini-nfc-2-ou-point-air-2 | Blog: Mini NFC 2 × Air 2 | cópia de `scratchpad/maq/raw/` (grep) |
| P1 | https://www.mercadopago.com.br/ferramentas-para-vender/point-tap | Página do produto Point Tap | WebFetch |
| P2 | https://mercadopago.com.br/ferramentas-para-vender/tap-to-pay-no-iphone | Página do Tap to Pay no iPhone | resultado de busca |
| P3 | https://www.mercadopago.com.br/partners/pt | Programa de Parcerias | `curl`, texto |
| T1 | https://www.rabiscaai.com.br/maquininha-integrada | TERCEIRO: sistema de restaurante | WebFetch |
| T2 | https://intercom.help/suitableapp/pt-BR/articles/12132631-ativar-garcom-suit-waiter | TERCEIRO: app de garçom em POS (24/07/2026) | WebFetch |
| T3 | https://saipos.com/gestao-financeira/smart-pos | TERCEIRO: Saipos Smart POS | WebFetch |

---

## 1. Aplicativo de terceiro rodando na Point (SmartApps)

**Existe, é oficial, está ativo em 2026 e se chama SmartApps.** Só na **Point Smart**.

- **O que é (DOC, S1):** "aplicativos de gestão da própria empresa integrados à Point Smart". Dois tipos:
  - **Main Apps**: Android nativo; "uma vez integrado, o aplicativo se torna a **interface principal do terminal**".
  - **Mini Apps**: Android nativo, Ionic e Flutter; "pode ser baixado no **marketplace do terminal**".
  - Os dois aceitam cartão (débito, crédito, pré-pago; chip, NFC, tarja) **e QR/Pix**. O app usa login do terminal, câmera (QR e código de barras), Bluetooth (teclado, impressora, leitor) e **impressão personalizada**.
- **Como cobra (DOC, S1, S3):** o app cria o pedido; chama o "gerenciador de pagamentos do Mercado Pago no dispositivo" pelo SDK; o cliente paga; o controle **volta ao app** com um callback.
  - `MPManager.paymentFlow.launchPaymentFlow(PaymentFlowRequestData)`: `amount` (String, obrigatório), `description` (obrigatório e **único por transação**, porque é a chave de consulta), `paymentMethod` (opcional, valores vindos de `getPaymentMethods`), `installments` (só crédito), `printOnTerminal` (padrão `true`), `subMerchantData`, `paymentTransactionMetadata.external_reference` (até 64, `A-Z a-z 0-9 - _`).
  - Retorno `PaymentResponse`: `paymentReference`, `paymentMethod`, `paymentAmount`, `paymentCreationDate`, `paymentInstallments`, `paymentLastFourDigits`, `paymentSnDevice`, `paymentBrandName`, `tipAmount`, `externalReference`.
  - `MPManager.paymentStatus.getPaymentStatus(description)` devolve `paymentId`, `status`, `brandName`, `lastFourDigits`, `externalReference`, `tip`.
  - S3 não fala de reembolso pelo SDK nem do valor de `paymentMethod` para Pix: **NÃO ACHADO** nessa página (S1 diz que Pix/QR é aceito).
- **Impressão no app (DOC, S4):** `MPManager.bitmapPrinter.print(bitmap)` na impressora térmica do aparelho (PNG/JPEG, até 1 MB); texto em impressora Bluetooth externa pareada.
- **Aparelhos (DOC, S2):** **Point Smart A910** (Android 6, `minSdk` 23) e **Point Smart N950** (Android 12, `minSdk` 31). Point Pro 2/3, Mini, Air e Tap **não aparecem** em nenhuma página de SmartApps.
  - INFERÊNCIA: A910 = Point Smart (1ª geração) e N950 = Point Smart 2. B6 confirma "Android 12" para a Smart 2, e o exemplo da API de Orders usa `NEWLAND_N950` com "Point Smart 2".
- **Requisitos para começar (DOC, S1, S5):**
  - "Antes de criar sua aplicação ou iniciar qualquer configuração técnica, entre em contato com o time de **Negócios** do Mercado Pago. O processo [...] **só pode começar depois desse contato formal**."
  - Terminal **de desenvolvimento** (USB e depuração ligados), obtido com o "assessor comercial da conta".
  - SmartPOS em versão **Sandbox**, pedida ao time do MP.
  - `PLATFORM_ID` e `INTEGRATOR_ID` fornecidos pelo time de integração; `.aar` local (`nativesdk-...aar`).
- **Restrições que pesam no MaWall (DOC, S2):**
  - **OAuth obrigatório** para acessar pagamentos ou a conta do vendedor.
  - **WebView proibida.** O app do garçom (PWA) **não pode** ser só embrulhado: tem de ser nativo ou Flutter.
    - Contradição: S1 cita Ionic para Mini Apps, e Ionic roda em WebView. Confirmar com o MP.
  - Sem Google Play Services nem Firebase, porque o aparelho é AOSP.
  - Sem tráfego em texto claro (`cleartext`).
  - Leitor de cartão, impressora, Bluetooth e câmera só pelo SDK.
  - Bibliotecas PagSeguro, Cielo, Getnet, PAX e Sunmi proibidas.
  - Sem "Mercado Pago" no nome do app nem logotipo do MP.
- **Homologação e distribuição (DOC, S6):**
  - APK com menos de 50 MB, enviado ao representante do MP para revisão de segurança; mesma chave de assinatura sempre; `versionName` sempre crescente.
  - Para pré-configurar, o MP pede o **número de série** de cada terminal e o `user_id` da conta.
  - Main Apps: o time do MP **instala manualmente** o APK nos terminais.
  - Mini Apps: o app é publicado na **loja oficial do terminal** (ou URL própria), e o usuário instala pelo próprio aparelho.
  - Prazos: **NÃO ACHADO**.
- **Para quem é:**
  - S1 diz que os apps são "privados, com modelo de distribuição fechado para uso exclusivo da empresa".
  - Isso esbarra no caso do MaWall, um SaaS que atende vários restaurantes. Existem indícios de que o caminho de integrador está previsto: OAuth obrigatório (S2), `subMerchantData` (S3), `INTEGRATOR_ID` (S5) e a loja do terminal para Mini Apps (S6). Mas é **INFERÊNCIA**: nenhuma página diz "software house pode distribuir para vários vendedores".
  - Volume mínimo ou exigência de conta grande: **NÃO ACHADO** (a doc não fala em volume; só exige o contato comercial).
- **Estado em 2025-2026:**
  - **Ativo.** O repositório S9 ("Third-Apps Integration Kit") foi criado em 30/06/2026, tem release **7.0.0 em 30/06/2026** e **7.2.0 em 05/08/2026** ("Integrator ID support"), e o último push é de **15/10/2026**. Não está arquivado.
  - O CHANGELOG registra a migração de "point-mainapp-demo" para "point-smartapp-demo" e recursos "pensados para o app PDV [...] habilitados para outros smart apps".
  - As imagens da página S1 têm data de setembro de 2025.
  - As páginas antigas de "Main Apps" (S10) dão **404**: o conteúdo foi consolidado em SmartApps.
- **Deep link e intent antigos do Point (`com.mercadopago.PAYMENT_ACTION`, `secure.mlstatic.com/org-img/point/app/...`):** descontinuados desde fev/2024 (já mapeado em `mapas/orders-api.md` §8). Não servem.

## 2. API de Orders (modo PDV): o que acontece na maquininha

O que já estava mapeado em `mapas/orders-api.md` e se confirmou aqui; acrescento o que importa para a mesa.

- **O que a tela mostra quando chega uma order:** **NÃO DOCUMENTADO.** Nenhuma página de Orders (R1, D2, D9) nem a legada (L1) descreve a tela.
  - B1 (MKT) só diz: "Confirme que o **valor** aparece corretamente na tela".
  - O campo `description` (até 150 caracteres) existe na order, mas não há frase dizendo que ele aparece no aparelho.
  - `ticket_number` não existe na API de Orders.
  - INFERÊNCIA: o aparelho mostra o valor e as opções de pagamento. Mesa ou número de conta na tela só se medem no aparelho real.
- **Fila:** **uma order por vez por terminal** (DOC, R1).
  - `409 already_queued_order_for_terminal`: "o terminal já tem uma order esperando; é preciso finalizar ou cancelar para enviar outra".
  - A impressão (`/terminals/v1/actions`) usa **a mesma fila** (R10).
- **O operador escolher na maquininha qual order cobrar:** **não existe.**
  - INFERÊNCIA forte: com uma order por terminal, não há lista para escolher.
  - A order "é carregada automaticamente" no terminal indicado (D2). Se não carregar, o operador aperta **Atualizar** (D2, B5).
- **Um terminal por caixa:** cada caixa (POS) aceita **um terminal em modo PDV** (D5). L1 acrescenta que o aparelho "deve ser operado apenas por um operador da loja".
- **Imprimir na maquininha (DOC, D6, R10):** sim, **só Point Smart 1 e 2**.
  - `POST /terminals/v1/actions` com `type: print`.
  - `subtype: custom`: texto livre de **100 a 4.096 caracteres**, com tags `{b}`, `{w}`, `{s}`, `{br}`, `{left}`, `{center}`, `{qr}`, `{pdf417}`. Serve para **pré-conta** e para o QR da NFC-e.
  - `subtype: image`: PNG/JPEG em base64, até 1 MB.
  - Comprovante do pagamento: `print_on_terminal` = `seller_ticket` (padrão) ou `no_ticket`.
  - Pode ser preciso pedir ao Suporte para habilitar a impressão (D9).
- **Tempo de espera:** `expiration_time` de **`PT30S` a `PT3H`**, padrão 15 min (R1).
- **Aparelhos aceitos (DOC, D1):** Point Smart 1, Smart 2, Pro 2 e Pro 3.
  - B4 (MKT, 28/09/2026) diz que o Pagamento Integrado funciona "apenas com a Point Pro 2", o que contradiz D1 e B1/B5, que recomendam a Smart 2. Vale a documentação de desenvolvedor.

## 3. Como o Mercado Pago vende a Point para restaurante

- **Cobrar na mesa sem sistema (MKT, B2, 31/07/2026):** "o garçom leva o terminal pelo salão".
  - Na Point Smart 2 ele escolhe os itens no **catálogo** do próprio aparelho, escolhe o meio e cobra.
  - **Divide a conta** no terminal (por pessoa ou em partes iguais, pagamentos em sequência, meios mistos).
  - Imprime o comprovante.
  - O mesmo texto admite: "A Point Smart 2 **não é um sistema de gestão de comandas**. Ela não envia pedidos para a cozinha, não abre fichas de mesa interligadas".
  - B2 e B6 dizem ainda que a Smart 2 emite NFC-e/NF-e no terminal "sem integração com sistemas externos". Não conferido em fonte de desenvolvedor.
- **Com sistema de comandas (MKT, B1, 17/07/2026):** "O valor é enviado automaticamente pelo software **quando o garçom fecha a comanda**, e o cliente só precisa realizar o pagamento no terminal." Modo PDV: a maquininha "aguarda ordens de cobrança do sistema externo em vez de operar de forma autônoma".
  - Recomenda a **Point Smart 2** para restaurante; a Pro 3 "também é compatível".
  - Cita **Otoos e Goomer** como sistemas compatíveis.
  - Várias maquininhas por sistema: "o software pode direcionar a cobrança para a maquininha correta conforme a mesa ou o caixa".
  - O blog não diz de onde o garçom "fecha a comanda" (celular, tablet ou caixa).
- **B3 (MKT, 12/06/2026):** para comandas, o MP indica integração com **Yooga e Deli**; "a Point Smart 2 segue sendo o terminal de pagamento [...] O software parceiro cuida da organização dos pedidos antes do pagamento chegar à maquininha". O texto aponta para uma "página de parcerias PDV" sem link no HTML: **NÃO ACHADO**.
- **Lista oficial de parceiros ou integradores de Point para restaurante:** **NÃO ACHADO.** O Programa de Parcerias (P3) é voltado a checkout e e-commerce ("Conectamos negócios on-line com parceiros especialistas em integrações de checkout"). B4 dá o contato `atendimentoparcerias@mercadopago.com.br` para indicação de parceiro integrado.
- **Como os parceiros fazem: app no aparelho ou envio pela nuvem?**
  - Nenhuma página do MP diz se Yooga, Deli, Otoos ou Goomer rodam **dentro** da Point: **NÃO ACHADO**.
  - O único sistema de restaurante achado que descreve os dois modos é o **RabiscaAI (TERCEIRO, T1)**. Na **Cielo Smart**, o app "RabiscaAI Maquininha" roda **dentro da máquina** ("instalado pela Cielo Store"), e o "PDV do garçom" faz o atendimento "na mão do garçom" (R$ 29,90/mês). No **Mercado Pago Point Smart e Point Pro**, a cobrança chega "pela nuvem, sem instalar nada na máquina".
- **O mercado em geral confirma o dono (TERCEIRO):**
  - App de garçom **dentro do POS** é o padrão de quem atende restaurante.
  - O **Suit Waiter** (T2, 24/07/2026) roda na maquininha em Vero (P2, L300, **N950**), Stone (P2, P2-A11, L400), Rede (L400), PagSeguro (P2, GPOS780), Cielo (A8, DX800, L400), Sicredi e Getnet, por R$ 29,90/mês por usuário. **Mercado Pago não está na lista.**
  - A **Saipos** (T3) vende Smart POS Android com "atendimento na mesa" e lista integrações com Stone, PagSeguro, Rede, iFood Pago, Cielo e Getnet, **sem Mercado Pago**.
  - INFERÊNCIA: no Mercado Pago, o caminho "app do garçom dentro da máquina" existe (SmartApps), mas é recente para terceiros (kit público desde 30/06/2026) e passa por aprovação comercial. Por isso os sistemas de restaurante usam o envio pela nuvem (Orders).

## 4. Point Tap e Tap to Pay (o celular vira maquininha)

- **Produto (P1):** no app do Mercado Pago, "Cobrar" > Point Tap, **digita o valor** e o cliente aproxima.
  - Android 10 ou mais com NFC.
  - iPhone 11 ou mais com iOS atual (P1); P2 é a página do Tap to Pay no iPhone.
  - Taxas da página: débito 0,89%, crédito à vista 3,09%.
  - **Disponível no Brasil** em Android e iPhone.
- **API ou SDK para um app de terceiro disparar a cobrança com valor preenchido e receber o resultado:** **NÃO ACHADO**, nem na documentação de desenvolvedor (busca restrita a `mercadopago.com.br/developers`), nem na página do produto ("não descreve integração com sistemas, terceiros ou API").
  - Point Tap não está entre os terminais da API de Orders (só NEWLAND_N950, INGENICO_MOVE2500, GERTEC_MP35P, PAX_A910 e PAX_Q92; R6).
  - O "SDK Nativo" anunciado em 11/06/2025 é para cartão em app online (resultado de busca), não para NFC presencial.
- **Consequência:** com o Point Tap, o garçom usa um aparelho só (o celular), mas troca de app e digita o valor à mão. O MaWall só acha o pagamento depois, pela conta, como já faz com a Mini (vínculo).

## 5. Point Mini NFC 2

- **Exige celular pareado e app do Mercado Pago. Não há modo autônomo** (B9 e páginas do produto via busca):
  - "utiliza a conexão Bluetooth do seu celular"; "O celular deve estar sempre por perto e com o aplicativo aberto para validar a transação"; tabela "Independência: **Requer celular**" (B9).
  - Usa o 4G ou o Wi-Fi do celular. Pareia em "Seu negócio > Point > Maquininhas Bluetooth".
  - Um celular por vez.
  - O aparelho do MP que "funciona sozinho" na mesma faixa é a **Point Air 2** (chip 4G próprio). A Air também **não** está na API de Orders nem em SmartApps.
- **Na API de Orders e em SmartApps:** a Mini não aparece (já mapeado em `orders-api.md` §7).

---

## Afirmações centrais

| # | Afirmação | Fonte (acesso 15/10/2026) | Certeza |
| --- | --- | --- | --- |
| A1 | Existe app de terceiro **dentro** da Point: SmartApps (Main App = interface principal do terminal; Mini App = loja do terminal). O app chama o pagamento pelo SDK (`launchPaymentFlow`) e recebe o resultado em callback. | S1, S3 | Alta (DOC) |
| A2 | SmartApps só na **Point Smart** (A910 e N950); Pro 2/3, Mini, Air e Tap fora. | S2, S1 | Alta para a lista (DOC); a equivalência N950 = Smart 2 é INFERÊNCIA forte |
| A3 | SmartApps exige contato **comercial prévio**, terminal de desenvolvimento do assessor, homologação do APK pelo MP, **OAuth**, e proíbe **WebView**, Google Play Services e Firebase. O PWA do garçom não roda lá como está. | S1, S2, S5, S6 | Alta (DOC) |
| A4 | O kit de SmartApps está **vivo**: releases 7.0.0 (30/06/2026) e 7.2.0 (05/08/2026), push em 15/10/2026. | S9 | Alta (medido por `gh api`) |
| A5 | A doc chama SmartApps de "privados, distribuição fechada para uso exclusivo da empresa". Se um SaaS pode distribuir o app para vários restaurantes não está escrito (há indícios: OAuth, `subMerchantData`, `INTEGRATOR_ID`, loja do terminal). | S1, S2, S3, S5, S6 | Média: só o MP responde |
| A6 | API de Orders: **uma order por terminal** (409 `already_queued_order_for_terminal`), impressão na mesma fila, sem escolha de order no aparelho; `expiration_time` de 30 s a 3 h (padrão 15 min). | R1, R10, D2 (`mapas/orders-api.md`) | Alta (DOC) para a fila; "sem escolha" é INFERÊNCIA forte |
| A7 | O que a maquininha mostra ao receber a order (além do valor) **não está documentado**. | R1, D2, L1, B1 | Alta de que não está escrito; só o aparelho responde |
| A8 | Impressão de texto livre (100 a 4.096 caracteres, com `{qr}`) e de imagem por API, **só Point Smart 1/2**: dá pré-conta e QR da NFC-e na mesa. | D6, R10 | Alta (DOC) |
| A9 | O MP vende para restaurante assim: garçom leva a **Point Smart 2** à mesa. Sem sistema: catálogo e divisão de conta nativos, "não é sistema de comandas". Com sistema: "o valor é enviado automaticamente pelo software quando o garçom fecha a comanda". | B2, B1, B3 | Alta de que é o discurso (MKT); o fluxo é marketing |
| A10 | No mercado, o app de garçom roda **dentro do POS** (Suit Waiter em Stone, Cielo, PagSeguro, Rede, Getnet, Vero; RabiscaAI na Cielo Smart). Para Mercado Pago, os sistemas achados usam envio **pela nuvem**, e MP não aparece nas listas de POS homologados. | T1, T2, T3 | Média-alta (TERCEIRO, amostra pequena) |
| A11 | Lista oficial de parceiros de restaurante integrados à Point: **NÃO ACHADA**. Nomes citados pelo MP: Otoos, Goomer, Yooga, Deli. | P3, B1, B3 | Média |
| A12 | Point Tap e Tap to Pay: no Brasil, Android e iPhone, só pelo app do MP com valor digitado; **sem API ou SDK** para terceiros. | P1, P2, R6 | Alta para o produto; "sem API" = NÃO ACHADO |
| A13 | Point Mini NFC 2: **sempre** com celular pareado e app do MP aberto; sem modo autônomo. | B9 | Alta |

## Implicações para o MaWall

1. **O dono tem razão sobre o costume do salão.** O mercado põe o garçom só com o POS (A9, A10). O desenho atual (celular do garçom dispara a cobrança) só é necessário por causa da **Point Mini**. Com a Mini, dois aparelhos na mão são inevitáveis, com MaWall ou sem ele (A13). A objeção atinge o **hardware**, não só o desenho.
2. **Com o hardware de hoje (Mini NFC 2), não existe "só a maquininha".** O máximo é um aparelho só usando o **Point Tap** no celular: valor digitado no app do MP, MaWall acha o pagamento pela conta, sem a Mini (A12). Isso não é "só a máquina", é "só o celular", e o vínculo continua manual.
3. **O alvo de restaurante é a Point Smart 2**, em dois degraus:
   - **Degrau 1, já desenhado (API de Orders, sem aprovação do MP):**
     - O garçom carrega só a Smart 2. A cobrança vem da nuvem. Quem aperta "cobrar mesa 12 na maquininha do João" **não pode ser a maquininha**: é o caixa, o computador do salão ou o próprio cliente (ex.: "pedir a conta" pelo QR da mesa). A Orders não tem lista de mesas no aparelho (A6).
     - Na prática: maquininha **atribuída ao garçom ou ao setor**; o MaWall manda **a pré-conta impressa** e depois a order para a maquininha dele (A8). Uma coisa por vez na fila (A6).
     - Mudança no desenho: **tirar o celular do garçom do caminho da cobrança na Smart/Pro**; o gatilho passa para o caixa, a tela do salão ou o QR do cliente. O app do garçom fica opcional, para lançar pedido, e não é exigido para cobrar.
     - Medir no aparelho real o que a tela mostra (A7). Se só aparece o valor, o garçom confere a mesa pela pré-conta impressa.
   - **Degrau 2, "garçom só com a maquininha" completo (SmartApp):**
     - O app do garçom do MaWall roda **dentro** da Smart 2: lista mesas, lança pedido, imprime pré-conta, cobra pelo SDK e recebe o resultado na hora (A1). É o que Suit Waiter e RabiscaAI fazem nas outras credenciadoras (A10).
     - Custo: contato comercial antes de qualquer código, terminal de desenvolvimento, app **nativo ou Flutter** (o PWA não serve: WebView proibida), OAuth, homologação a cada versão e distribuição pela loja do terminal (Mini App) ou instalação manual pelo MP (Main App) (A3).
     - Pergunta aberta só o MP responde: um SaaS pode distribuir o mesmo app para vários restaurantes? (A5)
4. **Próximo passo que não custa código:** escrever ao Mercado Pago (time de Negócios ou `atendimentoparcerias@mercadopago.com.br`) com quatro perguntas:
   - (a) Software house pode publicar Mini App para vários vendedores?
   - (b) Qual o prazo de homologação?
   - (c) O que a Smart 2 mostra numa order da API (mostra `description`?).
   - (d) Pix pelo SDK de SmartApps: como funciona?
   Em paralelo, comprar ou emprestar **uma Point Smart 2** para medir A7 e a impressão (A8).
5. **A Mini continua útil**, mas no papel certo: caixa ou balcão (o operador já está no celular ou no computador) e restaurante pequeno que aceita dois aparelhos. Não deve ser o desenho-padrão do garçom no salão.
6. **Riscos a registrar:** blogs do MP se contradizem sobre o modelo compatível (Pro 2 em B4; Smart 2 em B1, B5). A doc de desenvolvedor (D1) diz Smart 1/2 e Pro 2/3 para Orders e só Smart para SmartApps e impressão. Projetar para a **Smart 2**, a única que faz as três coisas (Orders, impressão e SmartApp).
