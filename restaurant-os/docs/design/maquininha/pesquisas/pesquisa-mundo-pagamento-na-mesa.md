# Catálogo mundial: como se fecha e se paga a conta do restaurante (2023-2026)

Pesquisa feita em 15/10/2026 (todas as URLs consultadas nessa data, salvo indicação).
Objetivo: dar ao MaWall (Brasil, trilho 100% Mercado Pago, dono com Point Mini NFC 2 e querendo maquininha com tela; regra do dono: **na mesa o garçom vai só com a maquininha**) o mapa do que o mundo usa, o que foi medido e o que cabe aqui.

Legenda:
- **[fornecedor]** número medido e divulgado pelo próprio vendedor do produto (interesse comercial).
- **[independente]** pesquisa acadêmica, órgão público, associação ou instituto sem produto no meio.
- **[imprensa]** número repassado por jornal, sem acesso à fonte primária.
- **NÃO ACHADO** procurei e não encontrei fonte.
- **INFERÊNCIA** conclusão minha a partir das fontes, não afirmada por elas.

Limitação honesta: vários sites primários (mercadopago.com.br/blog, toasttab.com/blog, estadao, pulse2) bloquearam a leitura direta (HTTP 403/DNS). Nesses casos a afirmação vem do resumo do buscador sobre a página e está marcada assim. Nenhum número sem URL.

---

## Resumo em uma tela

| # | Modo | Garçom leva | Quem já usa | Melhor número medido (quem mediu) | Cabe no Brasil com MP? |
|---|------|-------------|-------------|-----------------------------------|------------------------|
| 1 | Maquininha que é o sistema (handheld POS) | 1 aparelho | Toast Go 3, Square Handheld, Clover Flex, Lightspeed, Dojo Pocket | Toast: giro 15-20% melhor; Odd Duck 250→400 clientes/noite [fornecedor] | **Sim**: Point Smart 2 + SmartApp (app do MaWall dentro da maquininha) ou Orders API (a maquininha "puxa" a conta) |
| 2 | QR na mesa, cliente paga no próprio celular | nada | sunday, me&u/Mr Yum, Qerko, Toast Pay, Square Scan to Pay, Flipdish | sunday: −12 min/mesa, +11% gorjeta EUA [fornecedor]; só 46% dos americanos topam pagar via QR [associação, via imprensa] | **Sim**: Orders API tipo QR (dinâmico/híbrido) + Pix; cartão via checkout online |
| 3 | Tap to Pay no celular do atendente | celular | Square, Stripe, Adyen, Lightspeed, Clover, MP Tap | NÃO ACHADO número de restaurante | Só pelo app do Mercado Pago; **sem SDK público para app de terceiro** (NÃO ACHADO) → não integra ao MaWall |
| 4 | Tablet na mesa / totem | nada | Ziosk (Chili's 1.100+ lojas), t'order (Coreia), Japão | Tempo de refeição −~10%, venda/minuto +~11% [independente, Management Science 2020] | Possível, mas hardware caro e fora do trilho Point. Baixa prioridade |
| 5 | Conta aberta com pré-autorização / cartão guardado / "pague e saia" | 1 aparelho na abertura | Bares EUA/UK (Square, Toast, Clover, SpotOn), Qkr | Toast: 10-20 calotes por fim de semana num bar sem auto-fechamento [relato de usuário] | Parcial (INFERÊNCIA): pré-autorização existe no checkout online do MP; na Point não achei |
| 6 | Ásia: QR do cliente lendo QR da loja, tablet, UPI | nada ou 1 | China, Coreia, Japão, Índia, Singapura, Tailândia | Coreia: t'order 244 mi pedidos/US$ 3,4 bi em 2024 [fornecedor]; Índia: UPI = 90% do pagamento digital a lojista [independente, IIM Bangalore] | O equivalente brasileiro é o **Pix QR**, que já está no MP |
| 7 | Brasil: Pix QR, Pix por aproximação, maquininha na mesa | 1 aparelho | todo o mercado | Pix = 20,5% das vendas presenciais em bares/restaurantes (Abrasel, 2.109 lojas) [independente/associação] | **Sim**, nativo |
| 8 | NFC na mesa (encostar o celular na etiqueta) | nada | Flypay (UK, 2014), Qiiosk (UK), me&u Sydney (2019), Merivale | NÃO ACHADO número | Sim, como "porta de entrada" para o modo 2 (INFERÊNCIA) |

---

## 1. A maquininha que É o sistema (handheld POS)

### Como funciona (passo a passo)
1. Garçom abre a mesa no aparelho, lança os pedidos ali (vai direto para cozinha/KDS).
2. Na hora da conta, no mesmo aparelho: mostra a conta, divide (igual, por item, por valor), cliente escolhe gorjeta na tela, encosta/insere o cartão.
3. Caixa só vê o fechamento; não há "ir ao caixa buscar a maquininha".

### Quem usa
- **Toast Go 3** (EUA verão/2025; UK, Irlanda, Canadá, Austrália em 28/04/2026): celular embutido, IP65, bateria 24 h, aguenta queda de 5 pés; aceita tarja, aproximação, chip, PIN na tela.
  - https://pos.toasttab.com/news/new-toast-go-3-handheld-with-cellular-connectivity-toastiq
  - https://www.fintechfutures.com/press-releases/toast-launches-toast-go-3-handheld-point-of-sale-device-globally
  - https://pos.toasttab.com/hardware/toast-go
- **Square Handheld** (EUA 13/05/2025; Austrália jul/2025; Irlanda out/2025): tela 6,2", IP54, 315 g, a partir de US$ 399 [imprensa]; divide itens entre várias contas ("Item Splits").
  - https://squareup.com/us/en/press/releases-food-and-beverage (lido direto: data, IP54, Item Splits; preço não consta no release)
  - https://www.businesswire.com/news/home/20250513633195/en/
- **Clover Flex**: tela ~6", **impressora embutida**, leitor de código; planos de restaurante com mapa de mesas, conta aberta com pré-autorização, divisão de conta, gorjeta. https://clover.com/pos-solutions/full-service-restaurant
- **Lightspeed**: dois caminhos — Tableside (iPhone vira o aparelho do garçom, divide conta, aceita até offline segundo a página UK) e Pay at Table (terminal dedicado Castles S1F2, divide em partes iguais ou desiguais, gorjeta). https://lightspeedhq.com/pos/restaurant/tableside ; https://k-series-support.lightspeedhq.com/hc/en-us/articles/5012416749211-Pay-at-Table
- **Dojo** (Reino Unido): "Pay at Table" no terminal — imprime a conta, divide, gorjeta, fecha sem voltar ao caixa; Dojo Pocket = handheld. https://dojo.tech/industry/full-service-restaurants
- **SumUp**: NÃO ACHADO material de pay at table/divisão de conta.

### Plataformas que deixam app de terceiro rodar dentro do terminal (o modelo que interessa ao MaWall)
- **Stripe Terminal "Apps on Devices"**: seu app Android roda no leitor (S700/S710); ao cobrar, o app de pagamento da Stripe assume e devolve o controle no fim. Exige SDK Android 2.22.0+, revisão do app pela Stripe, DevKit (até 5 por usuário). Sem launcher de apps; não abre configurações do Android. https://docs.stripe.com/terminal/features/apps-on-devices/build ; https://docs.stripe.com/terminal/features/apps-on-devices/troubleshooting
- **Adyen Android terminals (AMS1 portátil, SFO1 balcão)**: aceita app próprio ou de terceiro; o app é enviado, a Adyen assina e distribui; permissões restritas; responsabilidade do lojista. AMS1 = Android 10, Wi-Fi/4G, câmera. https://docs.adyen.com/point-of-sale/android-terminals ; https://help.adyen.com/knowledge/in-person-payments/get-started/can-i-use-android-terminals-with-adyen
- **Mercado Pago SmartApps (Point Smart)** — o equivalente brasileiro, e o mais importante deste documento:
  - "Main App" (Android nativo): **o app vira a interface principal do terminal**. "Mini App" (Android/Ionic/Flutter): baixado do marketplace do terminal.
  - Distribuição fechada, para uso exclusivo da empresa.
  - **Pré-requisito: contato formal com o time comercial do MP antes de qualquer coisa**; terminal de desenvolvimento (USB liberado) pedido ao assessor comercial; APK sandbox; chaves Pix cadastradas.
  - Fluxo: o app cria o pedido via SDK → o gerenciador de pagamento do MP cobra no próprio aparelho → callback com o status → venda fechada.
  - A página cita só "Point Smart" (não diz "Smart 2").
  - https://www.mercadopago.com.br/developers/pt/docs/smartapps/overview (lido direto)
  - https://www.mercadopago.com.br/developers/pt/docs/smartapps/development-environment
- PAX/Sunmi com app de PDV: NÃO ACHADO fonte específica nesta rodada (é o mesmo padrão "Android smart POS"; INFERÊNCIA: no Brasil, a Point Smart do MP já é esse tipo de aparelho).

### Resultados medidos
- Toast: clientes viram o tempo de giro de mesa melhorar 15-20% **[fornecedor]**; caso Odd Duck (Austin): turno lado a lado papel × handheld, 46 min economizados por giro, sexta passou de 250 para 400 clientes atendidos, cada garçom ~US$ 7.000/ano a mais de gorjeta **[fornecedor + depoimento do gerente]**; Tio's Mexican Cafe: tempo de ticket 12 min com handheld (meta era 15) **[fornecedor]**. Fonte: https://pos.toasttab.com/blog/on-the-line/handheld-pos-systems (bloqueou leitura direta; dados via resumo do buscador) e https://pos.toasttab.com/customers/tios-mexican-cafe
- Toast diz que seus handhelds já processaram mais de 2 bilhões de pedidos **[fornecedor]**.
- Estudo independente com o handheld isolado: NÃO ACHADO.

### Pré-requisitos e falhas conhecidas
- Wi-Fi/4G no salão inteiro; bateria para o turno; aparelho resistente (IP54/65, queda).
- Square Handheld **não tem impressora** (crítica de review). Clover Flex tem.
- Toast Go 2 deixou de ser vendido fora dos EUA (dez/2025) — trocas de geração forçam o restaurante a comprar de novo. https://support.toasttab.com/article/Setting-Up-Your-Toast-Go-2-and-Accepting-Payments

### Cabe no Brasil com MP?
**Sim, e é o modo que respeita a regra do dono.** Dois caminhos (detalhe no fim):
- (a) **SmartApp MaWall na Point Smart 2** = "Toast Go brasileiro". Barreira: aprovação comercial do MP.
- (b) **Orders API Point**: o MaWall cria a order e **o terminal carrega a order automaticamente**; status volta sozinho. Terminais citados: Point Smart 1, Point Smart 2, Point Pro 2 (anúncio 16/07/2025); a visão geral também lista Point Pro 3. **A Point Mini não aparece em nenhuma das duas páginas** (INFERÊNCIA: a Mini NFC 2 do dono, que depende do celular por Bluetooth, não entra nesse fluxo integrado).
  - https://www.mercadopago.com.br/developers/pt/news/2025/07/16/Transform-your-point-of-sale-with-the-new-integration-between-Point-and-the-Orders-API (lido direto)
  - https://www.mercadopago.com.br/developers/pt/docs/mp-point/overview (lido direto)

---

## 2. Pagar na mesa pelo celular do CLIENTE com QR (pay at table)

### Como funciona
1. Cliente aponta a câmera para o QR (adesivo na mesa ou impresso na conta). Sem app.
2. Vê a conta viva da mesa; escolhe pagar tudo, dividir em partes iguais ou **pagar só os itens dele**; escolhe gorjeta; paga com Apple Pay/Google Pay/cartão.
3. O sistema dá baixa na conta; quando o saldo zera, a **mesa fecha sozinha** no PDV. Alguns pedem avaliação (Google) logo depois.
4. Garçom: nada a fazer, ou só confirmar. Caixa: nada.

### Quem usa e o que medem
- **sunday** (França/EUA/UK; pagamentos processados pela Stripe): Série B de US$ 21 mi em 13/11/2025; 3.000+ restaurantes, 80+ mi clientes/ano, 3 países **[fornecedor, release]**. Números de resultado: giro **12 min mais rápido por mesa**, **+11% de gorjeta nos EUA**, 5x mais avaliações no Google **[fornecedor, repassado pela imprensa; não constam do trecho do release]**. Em 2021 a mesma empresa dizia +40% de gorjeta e mesas 10% mais rápidas — **os números do fornecedor mudam muito entre anúncios**.
  - https://www.businesswire.com/news/home/20251113471652/en/sunday-Raises-%2421M-to-Grow-the-Payment-Platform-Used-by-80M-Diners
  - https://pulse2.com/sunday-raises-21-million-series-b/
  - Falha conhecida: em jul/2022 a sunday **saiu de 60% dos mercados** (Espanha, Portugal, Canadá, Itália) e demitiu, 16 meses após o lançamento. https://sifted.eu/articles/sunday-payments-quits-four-markets ; https://www.restaurantdive.com/news/restaurant-payments-app-sunday-cuts-staff-exits-60-of-its-markets/627312/
- **me&u / Mr Yum** (Austrália/UK/EUA; fundiram-se no fim de 2023): ticket médio +20-40% (Mr Yum) e "até 30% mais" (me&u) **[fornecedor]**; gorjeta: oferecem com valor padrão pré-selecionado opcional — percentual de ganho NÃO ACHADO. Produto "Flex" com cartão guardado (conta aberta). https://techcrunch.com/?p=2240007 ; https://meandu.helpjuice.com/en_US/us/foh-staff-training-material-usa
- **Qerko** (República Tcheca, expandindo a vizinhos; licença europeia do banco central tcheco): gorjeta média 7% no app contra 5% no cartão (2023) **[fornecedor, dados de uso]**; um restaurante (Malešická tvrz) estima 65 h/mês de garçom economizadas **[depoimento]**. Viés: Qerko está mais em casas premium. https://forbes.cz/qerko-chutna-nejen-hospodskym-zajem-o-nej-roste-prinasi-i-vyssi-spropitne/ ; https://expats.cz/czech-news/article/czechs-tip-more-generously-when-paying-by-card-in-restaurants
- **Toast Pay (QR na conta impressa)**: incluído no Core POS sem mensalidade, cobra taxa de cartão não presente; padrão para clientes novos desde dez/2023; tem avaliação de item e "dividir igual"; **não disponível em Canadá, Irlanda e UK**. "Mobile Order & Pay" (pedir e pagar pelo celular com conta contínua por mesa) é produto separado e pago. https://support.toasttab.com/en/article/Get-Started-with-Toast-Pay ; https://support.toasttab.com/en/article/Setting-Up-Toast-Mobile-Order-and-Pay
- **Square Scan to Pay**: QR na conta impressa; checkout com cartão digitado, Apple/Google/Samsung Pay; 2,9% + 30¢ (página beta); **não divide a conta num único QR** (tem que dividir no PDV e imprimir vários); **não imprime QR offline**. https://squareup.com/help/us/es/article/8184-beta-scan-to-pay
- **Flipdish** (Irlanda/UK): QR da mesa → site → número da mesa → paga antes (ou dinheiro). https://help.flipdish.com/en/articles/9585439-table-ordering-and-qr-code-faq
- **OpenTable**: só piloto antigo de pagamento pelo app (São Francisco/NY, antes de 2017, sem QR). Lançamento 2024-2026 de QR: **NÃO ACHADO**. https://techcrunch.com/?p=954305

### Medição independente (a que mais importa)
- **Aceitação do cliente**: 59% dos americanos usam QR para ver cardápio, só 48% pediriam e **46% pagariam a conta por QR** (dados da National Restaurant Association citados por análise da Escoffier, dez/2024) **[associação, via imprensa]**. 64% preferem experiência "sem tecnologia" (definição vaga). https://www.thedrinksbusiness.com/2024/12/most-diners-want-to-keep-tech-out-of-restaurants-report-finds/
- Reino Unido: 15% dos 18-34 anos preferem pedir e pagar por QR quando há opção (Barclays, fev/2024) **[banco]**. https://catererlicensee.com/15-of-18-34s-order-and-pay-at-restaurants-by-scanning-a-qr-code-as-contactless-preferred-for-restaurant-bills/
- Gorjeta sugerida em tela: 40% dos americanos são contra, 24% a favor; 72% contra taxa de serviço automática (Pew Research, ~12 mil entrevistados, nov/2023) **[independente]**. https://edition.cnn.com/2023/11/10/business/tipping-dinner-how-much
- Brasil: "QR é odiado como cardápio mas amado para pagar" (Diário do Comércio, 16/09/2022, com PwC; sem percentual de preferência). https://diariodocomercio.com.br/negocios/qr-codes-sao-odiados-como-cardapio-mas-amados-para-pagar/

### Falhas conhecidas
- **Fraude do adesivo**: QR falso colado por cima do QR da mesa desvia o pagamento (Malásia ago/2025 e nov/2023; alertas de órgãos dos EUA). Mitigação: QR **dinâmico por conta** (gerado pelo sistema, impresso/mostrado na hora) em vez de adesivo estático; conferir o recebedor. https://www.thevibes.com/articles/news/111792/man-fakes-nasi-lemak-order-replaces-qr-code-to-steal-restaurant-payments ; https://vsafe.gov/wp-content/uploads/sites/14/2024/11/QR-Code-Fraud.pdf
- Cliente sem bateria/sem dados/idoso: precisa sempre haver o caminho do garçom (lição da China, seção 6).
- Mesa "esquecida": cliente acha que pagou, não pagou — exige sinal claro na tela do garçom.

### Cabe no Brasil com MP?
**Sim.** A Orders API tem tipo `qr` com `config.qr.mode` = `dynamic` (QR exclusivo por cobrança) ou `hybrid` (associa ao caixa via `external_pos_id` e devolve QR da transação); status único na order (`created`, `accredited`, `refunded`, `expired`...). https://www.mercadopago.com.br/developers/pt/news/2025/09/24/QR-Code-Integration-with-Orders-API ; https://www.mercadopago.com.br/developers/pt/docs/qr-code/migrate-dynamic-qr-model-to-orders
INFERÊNCIA: no Brasil o "pague pela mesa" vira principalmente **Pix** (o cliente já paga Pix lendo QR todo dia), com cartão via Apple/Google Pay no checkout online como segunda opção.

---

## 3. Tap to Pay no celular do atendente

### Como funciona
Atendente abre o app, digita/puxa o valor, cliente encosta cartão ou celular atrás do telefone do atendente. Sem maquininha.

### Quem usa
- **Square** (Android desde abr/2023 em EUA, AU, IE, FR, ES, UK; no app Restaurants **só alguns Samsung são compatíveis** na Austrália; não funciona offline). https://squareup.com/help/au/en/article/7960-get-started-with-tap-to-pay-on-android ; https://www.businesswire.com/news/home/20230419005400/en
- **Stripe** (Dashboard e SDK; Brasil **não aparece** na lista de países do app). https://stripe.com/docs/no-code/tap-to-pay
- **Adyen**: disponibilidade no Brasil NÃO ACHADO.
- **Lightspeed, Clover Go**: Tap to Pay on iPhone. https://resto-support.lightspeedhq.com/hc/en-us/articles/42826731222811-Tap-to-Pay-on-iPhone-with-Lightspeed-Payments
- **Tap to Pay on iPhone no Brasil**: lançado pela Apple em 19/09/2023 (InfinitePay primeiro; Stone, SumUp, Nubank, Granito depois). https://9to5mac.com/2023/09/19/apple-tap-to-pay-brazil/
- **Mercado Pago Tap (Point Tap)**: Android 10+ com NFC; iPhone 11+ compatível com Tap to Pay; débito 0,89%, crédito à vista 3,09% (recebimento "em segundos"), parcelado até 18x; Visa, Master, Elo, Apple/Google/Samsung Pay; sem mensalidade. Pix no Tap: a página **não diz**. https://www.mercadopago.com.br/ferramentas-para-vender/point-tap (lido direto)

### Resultados medidos
NÃO ACHADO número de restaurante (giro, gorjeta) para Tap to Pay.

### Falhas conhecidas
- Telefone do garçom vira equipamento de trabalho (bateria, queda, uso pessoal); lista restrita de aparelhos compatíveis; sem impressora; sem offline (Square).

### Cabe no Brasil com MP?
**Só como cobrança avulsa pelo app do MP.** SDK público de Tap to Pay do MP para app de terceiro: **NÃO ACHADO** (busca em pt/es). INFERÊNCIA: o MaWall não consegue empurrar a conta da mesa para o Tap do MP; o garçom teria de digitar o valor à mão = erro e retrabalho, e viola a regra "só a maquininha". **Não recomendado como modo principal**; serve de reserva quando a maquininha falha.

---

## 4. Tablet na mesa e totens de autoatendimento

### Como funciona
Tablet preso à mesa: cardápio, pedido, chamar garçom, jogos, e no fim **pagar ali mesmo** (cartão no leitor do tablet), dividir, gorjeta (Ziosk sugere 20% por padrão), pesquisa de satisfação. Totem: pede e paga no balcão/entrada.

### Quem usa
- **Ziosk**: Chili's usou 2014-2020, foi para Presto, e **voltou à Ziosk em ago/2024 em 1.100+ restaurantes**; o concorrente parou de vender tablets de mesa. https://www.restaurantdive.com/news/chilis-ziosk-tabletop-tech-deployment-1100-restaurants/723194/ ; https://www.restaurantbusinessonline.com/technology/chilis-reunites-ziosk-its-tabletop-payment-supplier
- Olive Garden: teste com gorjeta maior, refeição mais rápida, satisfação maior — **sem números** **[rede]**. https://www.nrn.com/restaurant-technology/olive-garden-to-roll-out-tabletop-tablets
- Coreia (t'order, seção 6), Japão (seção 6).

### Resultados medidos
- **Estudo independente mais forte deste catálogo**: Tan & Netessine, *Management Science* 2020 (doi 10.1287/mnsc.2019.3430), diferenças-em-diferenças numa rede que implantou tablets em etapas: **duração da refeição −~10%**, **venda por minuto +~11%**, venda por conta +~1% (IC 0,8-1,02%); não mudou o número de funcionários; ajuda mais os garçons mais fracos. **[independente]** https://pubsonline.informs.org/doi/10.1287/mnsc.2019.3430 ; https://faculty.wharton.upenn.edu/wp-content/uploads/2017/09/2017.9.10_Tabletop_For_Submission_WithNames.pdf
- Susskind & Curry, *Service Science* 2016: 1.343 transações em 20 lojas; ~79% dos que usaram disseram que melhorou a experiência, ~80% mais propensos a voltar; gorjeta % ligada positivamente à boa experiência (observacional) **[independente]**. https://business.cornell.edu/hub/2016/06/08/research-customer-service-table-top-technology/
- Ziosk: gorjeta +10-15% **[fornecedor]**. https://dallasinnovates.com/ziosks-tabletop-tablets-were-cooked-up-in-a-class-at-smu/

### Falhas conhecidas
Hardware caro por mesa (aluguel + revenue share na Ziosk), quebra, limpeza, carga; fornecedor que sai do mercado (Presto). Pessoas que querem "menos tecnologia" (1/3 dos adultos americanos em restaurantes de serviço completo, NRA, via mesma matéria da Drinks Business).

### Cabe no Brasil com MP?
Tecnicamente sim (tablet Android + Orders API QR/Point), mas **custo por mesa alto e fora do pedido do dono** (INFERÊNCIA). O que vale copiar: **o resultado medido vem de tirar a espera pela conta**, não do tablet em si — o celular do cliente (modo 2) entrega o mesmo efeito sem hardware.

---

## 5. Conta aberta com pré-autorização, cartão guardado, "pague e saia"

### Como funciona
1. Na abertura, cliente entrega/encosta o cartão; o sistema faz **pré-autorização** (bloqueio) e guarda o token.
2. Cliente consome à vontade.
3. Na saída, ou fecha com o garçom, ou simplesmente vai embora: a conta é cobrada no cartão guardado (com gorjeta padrão ou manual).

### Quem usa
- **Square**: pré-autorização para "bar tabs", bloqueio dura ~36 h (varia por banco/bandeira); exige Open Tickets; **não sincroniza com KDS, Loyalty, Gift Card**; disponibilidade varia por app. https://squareup.com/help/us/en/article/8058-bar-tabs-with-pre-authorization-for-square-point-of-sale
- **Toast**: recusa no fechamento quando a conta passa do valor pré-autorizado; recomenda lançar itens antes de autorizar. Usuário relata **10 a 20 clientes por fim de semana saindo sem fechar** e pede auto-fechamento após 30 min com gorjeta padrão (pedido de recurso, não recurso existente). https://support.toasttab.com/en/article/Preauthorized-Cards-Decline-When-Closing ; https://community.toasttab.com/t5/back-office-team/order-and-pay-payment-problems-and-suggestions/m-p/16745
- **Clover**: "open tabs with card pre-authorization" no plano de restaurante. **SpotOn**: Amex não aceita pré-autorização. **Qkr (Mastercard)**: conta esquecida fecha sozinha no fim da noite.
- me&u Flex: "card on file" (detalhes NÃO ACHADO).

### Resultados medidos
NÃO ACHADO número de giro ou gorjeta. O dado concreto é de **falha** (calote/conta aberta) relatado por usuário Toast.

### Cabe no Brasil com MP?
Parcial. INFERÊNCIA: o checkout online do MP permite autorizar e capturar depois (cartão), mas pré-autorização **na Point** não foi achada nesta pesquisa (NÃO ACHADO). No Brasil o costume de bar é a **comanda** (cartão de consumo), e Pix não tem "bloqueio". Bom para baladas/bares; para restaurante de mesa o ganho é pequeno.

---

## 6. Ásia

### China — QR do cliente na mesa (WeChat/Alipay)
- Fluxo: QR na mesa → mini-programa do WeChat → cardápio, pedido e pagamento no celular. "Comum" segundo China Daily (2023), sem percentual nacional.
- Amostra de 100 restaurantes em Xangai (The Paper, mar/2021): 72 ofereciam pedir por QR; **em 35 deles era preciso seguir a conta da loja no WeChat antes** (coleta de dados) **[imprensa]**. https://www.sixthtone.com/news/1007222/in-chinas-restaurants%2C-data-hungry-apps-will-take-your-order
- **Reação negativa (jun/2023)**: rede de Xangai recusou casal idoso sem smartphone; pediu desculpas, voltou o cardápio impresso e o atendimento pelo garçom; o People's Daily defendeu que **QR não pode ser a única opção**; hashtag com 280 mi de visualizações. Regra obrigando cardápio/dinheiro: NÃO ACHADO. https://www.chinadaily.com.cn/a/202306/21/WS64922dc1a310bf8a75d6afc4.html
- Banco central chinês limitou pagamento por **QR estático** a 500 yuan/dia por consumidor (antifraude). https://nfctimes.com/news/china-cracks-down-static-qr-codes-regulations-take-effect-limit-risk
- **Lição para o MaWall**: o QR do cliente funciona em escala, mas **tem que ser opção, nunca obrigação**, e não pode exigir cadastro.

### Japão — paga no caixa, tablet para pedir
- Cultura: pedir no tablet da mesa e pagar no caixa/saída (cartão, código QR tipo PayPay). Sem estatística de adoção em restaurantes: NÃO ACHADO.
- Cashless no Japão: 42,8% em 2024 (meta 40% superada); cartão = 82,9% do valor cashless, código QR = 9,6% (METI, 31/03/2025) **[independente/governo]**. https://www.meti.go.jp/english/press/2025/0331_001.html
- Autoatendimento em restaurantes: 13,1% das pessoas já usaram caixa self em restaurante, 31,9% querem (iBridge/Freeasy, abr/2024, 1.000 pessoas) **[instituto]**. https://www.zaikei.co.jp/releases/2850142/ (via resumo do buscador)

### Coreia — tablet na mesa que já cobra
- t'order: >60% do mercado de pedido na mesa; 244 mi pedidos e US$ 3,4 bi em 2024 **[fornecedor]**; ~10 mil lojas com pedido na mesa de um potencial de 300 mil (estimativa do setor, jun/2024) **[imprensa]**. Motor: salário mínimo alto; governo subsidia parte do tablet/quiosque. Muitas vezes **paga-se adiantado** no aparelho. https://view.asiae.co.kr/en/article/2024062815334733122 ; https://www.streetinsider.com/Business+Wire/t%27order+Leads+Contactless+Dining+Revolution/24405806.html

### Índia — UPI QR
- UPI P2M = **90% do pagamento digital formal a lojistas** no fim do ano fiscal 2024-25; cartão de crédito 3,7% (IIM Bangalore) **[independente]**. QR UPI dobraram de 321 mi para 678 mi (jan/2024-jun/2025); P2M 67 bi transações no 1º sem/2025 (+37%) (Worldline) **[fornecedor de pagamento]**. Recorte de restaurante: NÃO ACHADO. "Soundbox" (caixinha que fala "recebido R$ X") virando infraestrutura comum da NPCI.
  - https://www.iimb.ac.in/sites/default/files/2025-07/UPI_%20QR-ecosystem.pdf
  - https://worldline.com/content/dam/worldline/local/en-in/documents/main-page11111/Worldline-India-Digital-Payment-Report-1H-2025-1.pdf
- **Lição**: o "soundbox" resolve o problema de o garçom/caixa **confirmar que o Pix caiu** sem olhar celular — no MaWall isso é a tela da maquininha/painel mostrando "pago" (INFERÊNCIA).

### Sudeste Asiático
- Singapura: **SGQR** (um QR nacional com PayNow, GrabPay, PayLah! etc.); QR por mesa sem app. Tailândia: **PromptPay**, com QR **dinâmico por conta** gerado pelo restaurante. Taxas citadas são de fornecedor (PayNow ~0-0,8%; cartão 2,5-3,5%). https://www.eats365pos.com/blog/post/understanding-sgqr-revolutionizing-payments-singapores-eateries ; https://www.thailandstarterkit.com/money/promptpay-and-qr-payments-for-foreigner-in-thailand/
- TabSquare: NÃO ACHADO nesta rodada.

---

## 7. Brasil

### Números do setor
- **Abrasel (pesquisa de conjuntura, 2.109 estabelecimentos, divulgada ago/2026)**: nas vendas presenciais de bares/restaurantes, crédito 41,5%, débito 25,1%, **Pix 20,5%** (era 16,5% na edição de 2024, 1.466 lojas), dinheiro 8,3%. Em lojas até R$ 130 mil/ano, Pix = 30,4%; Norte 29,8%, Nordeste 24,2% **[associação setorial]**. https://www.diariodepernambuco.com.br/economia/2026/08/11720566-pix-amplia-participacao-nos-pagamentos-em-bares-e-restaurantes.html ; https://www.folhape.com.br/economia/pix-amplia-participacao-nos-pagamentos-em-bares-e-restaurantes/505193/
- Pix total 2025: 80 bi transações, R$ 35 tri (apresentação do presidente do BC, 24/08/2026) **[independente/BC]**. https://www.bcb.gov.br/conteudo/home-ptbr/TextosApresentacoes/Apresentacao_GabrielGalipolo_FebrabanTech_24.8.2026.pdf
- Pix por QR Code: 2,7 bi transações em jan/2026 (número citado pela Apple ao Cade, via imprensa). https://economicnewsbrasil.com.br/2026/02/16/pix-por-aproximacao-apple-cade-brasil/
- 73,6% dos pagamentos com cartão já são por aproximação (Abecs, via imprensa). https://mercadoeconsumo.com.br/02/03/2026/servicos/pix-por-aproximacao-completa-um-ano-com-baixa-adesao/

### Pix QR estático × dinâmico
- **Estático**: fixo, cliente digita o valor (ou valor fixo); BC indica para pessoa física/pequeno varejo. Risco: adesivo falso, valor errado, conciliação manual.
- **Dinâmico**: um por cobrança, uso único, valor e identificador já embutidos → conciliação automática. É o que a Orders API do MP gera (`mode: dynamic`/`hybrid`). https://blog.nubank.com.br/pix-qr-code-estatico-dinamico/ ; URLs da Orders API na seção 2.
- Na **Point Smart 2**: digita valor → "Pix" → QR aparece na tela → confirmação na própria tela; taxa Pix 0,49% (blog MP, via resumo do buscador; leitura direta bloqueada). https://www.mercadopago.com.br/blog/point-smart-2-restaurantes-bares-comandas-caixa ; https://www.mercadopago.com.br/blog/taxas-point-smart-2-por-transacao
- O próprio blog do MP admite: **a Point Smart 2 sozinha não é sistema de comanda** (não manda à cozinha, não abre mesa, não divide por item) → é exatamente o buraco que o MaWall preenche (via SmartApp ou Orders API). Ela aceita **várias formas de pagamento na mesma sessão** (parte cartão, parte Pix).
- Vale-refeição/alimentação na Smart 2: **fontes do MP se contradizem** (página do produto diz que não aceita; blog diz Alelo e VR). Confirmar com o MP antes de prometer.

### Pix por aproximação (status em 15/10/2026)
- Lançado em 28/02/2025, **só Android** (Carteira do Google, Samsung Wallet ou app do banco). https://static.poder360.com.br/2024/08/pix-aproximacao-comunicado-banco-central.pdf
- Adoção **baixíssima**: 1,057 mi operações em jan/2026 = **0,01%** dos 6,33 bi Pix do mês; R$ 568,73 mi = 0,02% do valor (dados BC via imprensa) **[BC, via imprensa]**. https://economicnewsbrasil.com.br/2026/03/01/pix-por-aproximacao-um-ano-baixa-adesao/
- **Limite de R$ 500 por transação acabou em 01/10/2026**: IN BCB nº 746 (assinada 16/06, DOU 17/06/2026) revogou o art. 16-A da IN 512/2024; agora o limite é o que cada banco/cliente define. https://www.tabnews.com.br/normativodev/pix-por-aproximacao-perde-regra-propria-de-limites-na-in-bcb-746-vigencia-01-10-2026 ; https://www.tribunapr.com.br/noticias/economia/pix-por-aproximacao-deixa-de-ter-teto-de-r-500-a-partir-de-hoje/
- **iPhone continua fora**: Cade investiga a Apple desde abr/2025 (acesso ao NFC); Apple sinalizou acordo sem taxa em jun/2026; **acordo assinado ou lançamento: NÃO ACHADO** até 15/10/2026. https://macmagazine.com.br/post/2026/03/18/cade-volta-a-investigar-ausencia-do-pix-por-aproximacao-no-iphone/ ; https://www.letsmoney.com.br/noticias/apple-cade-pix-aproximacao-nfc-iphone/
- Na Point Smart 2: ativável no app ("Pix" → QR → "Cobrar por aproximação"); cliente encosta o celular na tela (blog MP via resumo do buscador).
- **Conclusão**: útil como opção extra no terminal; **não dá para basear o fluxo nele** (0,01% de uso, sem iPhone).

### Pix Automático
- Em operação desde 16/06/2025; recorrência autorizada uma vez (contas, assinaturas); recebedor precisa ser PJ. https://olhardigital.com.br/2025/06/04/pro/agora-e-oficial-banco-central-apresenta-o-pix-automatico/
- **Para fechar conta de mesa: não se aplica** (INFERÊNCIA). Serve para a **mensalidade do MaWall** cobrada do restaurante, ou clube de assinatura/fiado de cliente fixo.

### Maquininha na mesa (o padrão brasileiro de hoje)
Garçom leva a maquininha **avulsa**, digita o valor que leu da comanda/caixa, cobra. Problemas (INFERÊNCIA a partir do próprio blog do MP e da prática): valor digitado à mão (erro), sem baixa automática na mesa, divisão feita de cabeça, ida ao caixa para buscar a conta. **É o que o MaWall deve eliminar.**

### Pagamento pelo celular na mesa no Brasil
Tentativas antigas (Visa + Restorando/MyCheck em 15 restaurantes de SP, 2016; PicPay com Troisgros). Players atuais com divisão por item via Pix: NÃO ACHADO nesta rodada (ver `pesquisa-mercado-brasileiro.md` na mesma pasta, se existir). https://olhardigital.com.br/2016/12/06/pro/agora-da-para-pagar-a-conta-no-restaurante-pelo-celular-sem-chamar-o-garcom/

---

## 8. NFC na mesa (encostar o celular numa etiqueta)

### Como funciona
Etiqueta NFC (geralmente junto do QR) na mesa → celular encostado abre o link da conta (mesmo fluxo do modo 2) → paga. Variante: chamar garçom, pedir.

### Quem usa
Flypay (UK, 2014: etiqueta NFC ou QR abre a conta, paga inteira ou dividida com cartão pré-cadastrado); Qiiosk "Menu Tile" (UK, 2021); me&u em Sydney (2019, beacon + NFC); Merivale (Sydney, 2019). Fontes 2014-2021; quais seguem ativos: NÃO ACHADO. https://www.nfcw.com/2014/03/12/328259/flypay-raises-1m-develop-nfc-qr-based-restaurant-payment-app/ ; https://www.nfcw.com/2019/12/05/365196/merivale-to-let-sydney-diners-tap-table-tags-to-order-food-and-drinks/

### Resultados medidos
NÃO ACHADO.

### Cabe no Brasil com MP?
Sim, como **porta de entrada** para o modo 2 (INFERÊNCIA: a etiqueta só carrega uma URL; o pagamento continua sendo Pix/checkout MP). Atenção: **não confundir com Pix por aproximação** (esse é o celular do cliente encostando na maquininha). Vantagem sobre adesivo QR: mais difícil de falsificar visualmente, mas uma etiqueta também pode ser trocada (INFERÊNCIA).

---

## Os 5 modos mais fortes para o MaWall (e por quê)

Critérios, nesta ordem: (1) respeita a regra do dono — garçom só com a maquininha; (2) tira a **espera pela conta**, que é o que o estudo independente mostrou valer (−10% de duração, +11% de venda por minuto, Management Science 2020); (3) zero digitação de valor; (4) cabe 100% no Mercado Pago com API pública; (5) nunca obriga o cliente a usar celular (lição da China e dos 46%).

### 1. "Maquininha MaWall" — a Point Smart 2 vira o aparelho do garçom (modelo Toast Go)
- O que é: app do MaWall rodando como **Main App (SmartApp)** na Point Smart 2: abrir mesa, lançar pedido, ver conta, dividir por item/pessoa/igual, gorjeta/10%, cobrar cartão, Pix QR na tela ou Pix por aproximação — tudo no mesmo aparelho, baixa automática.
- Por quê: é o único modo que entrega o ganho do handheld (Toast: 15-20% no giro [fornecedor]) **com um aparelho só na mão do garçom**. O próprio MP diz que a Smart 2 sozinha não é sistema de comanda — o MaWall preenche isso.
- Risco: depende de **aprovação comercial do MP** e homologação do SmartApp; distribuição fechada. Começar o contato já.

### 2. "Conta empurrada para a maquininha" — Orders API Point (caminho que não depende de aprovação)
- O que é: o MaWall cria a order com o valor exato da mesa (ou da parte de um cliente) e **o terminal carrega sozinho**; o status volta automaticamente e a mesa dá baixa. Terminais: Point Smart 1/2, Point Pro 2 (Pro 3 na visão geral).
- Por quê: mata a digitação de valor e o "ir ao caixa" **hoje**, com API pública. Funciona como degrau até o modo 1.
- Limite: o garçom não "escolhe a mesa" no terminal (quem dispara é o MaWall — caixa, painel, ou o próprio cliente pedindo a conta pelo QR); **a Point Mini NFC 2 não está na lista** → para isso o dono precisa da Smart 2 (ou Pro 2/3).

### 3. "Mesa que se paga" — QR/NFC na mesa com Pix dinâmico (modelo sunday adaptado ao Pix)
- O que é: QR (e opcionalmente etiqueta NFC) da mesa abre a **conta viva** no celular do cliente, sem app e sem cadastro; paga tudo, a parte dele ou os itens dele; Pix dinâmico via Orders API (`type: qr`, `mode: dynamic`) e cartão por Apple/Google Pay; **mesa fecha sozinha** quando o saldo zera.
- Por quê: Pix já é 20,5% do presencial e crescendo (Abrasel); tira o garçom do fechamento; sunday mede −12 min/mesa [fornecedor].
- Cuidados: sempre opcional (só 46% topam pagar por QR nos EUA); QR **gerado por conta**, não adesivo estático (fraude do adesivo); o garçom precisa ver na maquininha/painel "Mesa 12 paga".

### 4. MODO NOVO proposto — "Conta Compartilhada" (o celular do cliente e a maquininha do garçom fecham a MESMA conta)
- INFERÊNCIA/proposta (não achei ninguém no mundo fazendo exatamente isto com Pix + maquininha integrada):
  1. Mesa de 4. Dois clientes pagam a parte deles pelo QR/NFC da mesa com Pix, quando quiserem (até no meio da refeição).
  2. Os outros dois pedem a conta ao garçom. O MaWall **empurra para a maquininha só o saldo que falta**, já dividido ("Mesa 12 — faltam R$ 46,00 de 2 pessoas: R$ 23,00 cada").
  3. O garçom não calcula nada, não digita nada, não vai ao caixa. A mesa fecha sozinha quando o último centavo entra, venha de onde vier (Pix QR, Pix por aproximação, cartão na Point).
  4. Gorjeta/10% tratado uma vez só, proporcional, no mesmo modelo nas duas pontas.
- Por quê: junta o melhor do modo 1/2 (garçom só com maquininha) com o modo 3 (cliente autônomo), sem obrigar ninguém a usar o celular — e resolve a dor real brasileira da **divisão de conta** que a Point sozinha não faz e o Square Scan to Pay também não (não divide num QR único).
- Pré-requisito: um "razão" de pagamentos por mesa no MaWall que aceite várias orders MP (QR + Point) contra a mesma conta, com idempotência (a Orders API recusa reuso de `X-Idempotency-Key` com corpo diferente).

### 5. Pix na tela da maquininha (QR dinâmico + Pix por aproximação) como opção-padrão no fechamento
- O que é: na mesma Point, ao cobrar, o cliente escolhe cartão **ou** Pix (QR na tela, ou encostar o celular Android).
- Por quê: Pix tem a menor taxa (0,49% na Smart 2, blog MP) contra 0,89%/3,09% de débito/crédito (Tap MP), e é o meio que mais cresce no setor; o fim do teto de R$ 500 (01/10/2026) tira o obstáculo de conta grande.
- Cuidado: Pix por aproximação ainda é 0,01% do Pix e **não funciona em iPhone** — sempre manter o QR na tela.

### O que fica de fora (e por quê)
- **Tap to Pay no celular do garçom** (modo 3): é "outro aparelho/maquininha avulsa"; sem SDK público do MP para o MaWall empurrar a conta → volta a digitação. Só como **reserva** se a Point falhar.
- **Tablet por mesa** (modo 4): ganho medido real, mas o mesmo efeito vem do celular do cliente sem comprar hardware por mesa.
- **Pré-autorização/"pague e saia"** (modo 5): bom para bar/balada; no restaurante brasileiro com Pix dominante o ganho é pequeno e a pré-autorização na Point não foi achada.
- **Pix Automático**: não serve para mesa; serve para cobrar a mensalidade do próprio MaWall.

### Próximos passos que dependem de fora (paredes externas)
1. Contato comercial MP para SmartApp na Point Smart 2 (pré-requisito declarado pelo MP).
2. Confirmar com o MP: Point Mini fora da Orders API; Smart 2 com gorjeta configurável (NÃO ACHADO); vale-refeição na Smart 2 (fontes do MP se contradizem); pré-autorização na Point (NÃO ACHADO).
