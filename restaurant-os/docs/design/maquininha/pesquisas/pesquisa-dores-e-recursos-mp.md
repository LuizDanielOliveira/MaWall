# Fechamento da conta: dores e recursos do Mercado Pago

Pesquisa feita em 15/10/2026. Todas as URLs foram acessadas nessa data. Nenhum repositório foi editado.

Como ler as marcas:
- **FORNECEDOR**: o número foi medido pela própria empresa que vende a solução. Serve como indício, não como prova.
- **INDEPENDENTE**: o número vem de associação, órgão público, pesquisa acadêmica ou instituto sem produto à venda naquele tema.
- **NAO ACHADO**: procurei e não encontrei fonte.
- **INFERENCIA**: é conclusão minha, tirada de fontes, mas não está escrita em nenhuma delas.
- **CONFLITO**: duas fontes dizem coisas diferentes.

Observação de método: as páginas de produto e o blog do Mercado Pago (mercadopago.com.br/point, /blog/..., mercadolivre.com.br/blog) devolveram HTTP 403 ao leitor automático. Nesses casos, uso o trecho que o buscador mostrou e marco a citação como "trecho do buscador". A documentação de desenvolvedores (mercadopago.com.br/developers) abriu normalmente.

---

## 0. As 12 afirmações centrais

1. No Brasil, o Pix já responde por 20,5% das vendas presenciais em bares e restaurantes, e o crédito por 41,5%. Fonte INDEPENDENTE: Abrasel, 2.109 estabelecimentos, matéria de 06/08/2026. https://www.folhape.com.br/economia/pix-amplia-participacao-nos-pagamentos-em-bares-e-restaurantes/505193/
2. Esperar a conta é uma dor medida fora do Brasil. 88% esperam receber a conta em até 5 minutos (Mystery Dining 2023, cerca de 300 clientes). Entre os 12% que admitiram sair sem pagar, metade culpou a espera ou não achou quem cobrasse (QikServe 2016, FORNECEDOR). No Brasil, esse dado ficou NAO ACHADO.
3. A Toast mediu nos próprios dados que pagar pelo QR da conta poupa 2,5 minutos por mesa e aumenta a gorjeta em 3,8 pontos percentuais. FORNECEDOR: cerca de 15 mil restaurantes, jun-ago/2026. https://support.toasttab.com/en/article/Get-Started-with-Toast-Pay?lang=en_US
4. Mostrar sugestões de gorjeta já preenchidas aumenta a gorjeta, mas também aumenta quem não deixa nenhuma. INDEPENDENTE: Haggag & Paci, AEJ Applied 2014, 13 milhões de corridas de táxi. https://ideas.repec.org/a/aea/aejapp/v6y2014i3p1-19.html
5. No Brasil, os 10% de serviço são opcionais para o cliente e pertencem aos trabalhadores (Lei 13.419/2017). O sistema precisa deixar claro que é opcional e registrar o rateio.
6. O Mercado Pago unificou Point, QR e pagamento online numa só API, a Orders API. Point entrou em 16/07/2025 e QR em 24/09/2025. As APIs antigas de QR (Instore v1/v2 e Dynamic QR) e de Point (Payment Intents) vão ser descontinuadas, sem data publicada. https://www.mercadopago.com.br/developers/pt/news/2025/09/24/QR-Code-Integration-with-Orders-API
7. O QR presencial tem três modos: `static`, `dynamic` e `hybrid`. O antigo "atendido" é hoje o `static`: um QR fixo por caixa, em que o sistema publica o valor. No `hybrid`, o QR fixo e um QR único funcionam ao mesmo tempo, e pagar por um desliga o outro. https://www.mercadopago.com.br/developers/pt/docs/qr-code/payment-processing
8. **CONFLITO** sobre Pix de qualquer banco no QR integrado. A página de produto do MP diz que o QR aceita apps de outras instituições do Pix. A documentação da API não fala nisso. Uma prova de conceito no GitHub afirma que o QR dinâmico do MP (formato EMVCo) "não será reconhecido por outros bancos". Só um teste com Nubank, Itaú etc. resolve. Já o Pix da Orders API online devolve um código "copia e cola" de Pix de verdade.
9. Na Point, a API aceita só Point Smart 1 e 2 e Point Pro 2 e 3. A **Point Mini não aparece** em nenhuma fonte. Ela depende de Bluetooth e do app do MP aberto no celular, e o deep link que permitiria integrá-la está em descontinuação. Resultado: hoje o garçom precisa levar um celular e digitar o valor, o que vai contra a regra do dono.
10. A Point Smart 2 tem chip 4G, Wi-Fi, impressora, bateria de até 3 dias e Android 12, e mostra o Pix em QR na tela. Um app próprio rodando nela (SmartApp) só sai com contato comercial e homologação do MP, e a distribuição é "fechada". Se um fornecedor de software (ISV) pode distribuir para vários restaurantes ficou NAO ACHADO.
11. A API do Brasil não tem divisão entre pagadores nem gorjeta nativas: cada order aceita uma única transação de pagamento. Dividir a conta significa criar N orders, e o MaWall tem de fazer a conta das partes. Isso é INFERENCIA a partir da documentação.
12. As tarifas variam por plano e faturamento, e as fontes divergem. A tabela da seção B12 mostra cada valor com a fonte. O valor que vale é o que aparece na conta do dono, em "Custos".

---

## A. Dores do fechamento da conta

### A1. Como se paga hoje em bares e restaurantes no Brasil

Pesquisa de conjuntura da Abrasel, segunda edição com pergunta sobre meios de pagamento. Amostra de 2.109 estabelecimentos; a edição de 2024 ouviu 1.466. Fonte INDEPENDENTE (associação do setor), publicada pela Agência Brasil em 06/08/2026: https://www.folhape.com.br/economia/pix-amplia-participacao-nos-pagamentos-em-bares-e-restaurantes/505193/

| Meio (vendas presenciais) | Participação |
|---|---|
| Cartão de crédito | 41,5% |
| Cartão de débito | 25,1% |
| Pix | 20,5% (era 16,5% em 2024) |
| Dinheiro | 8,3% |
| Voucher | 4,6% |

- O Pix pesa mais nos pequenos: 30,4% nas casas com faturamento de até R$ 130 mil por ano, contra 14,9% a 17,5% nas que faturam acima de R$ 1 milhão.
- Por região: Norte 29,8%, Nordeste 24,2%, Sudeste 18,1%, Sul 16,5%.
- Em restaurantes de refeição completa, que são o caso de mesa com garçom, o Pix é 17%.
- **Consequência (INFERENCIA):** cerca de 70% do valor ainda passa por cartão. O cartão continua sendo o centro da operação, e o Pix precisa de um caminho sem atrito ao lado dele.

Para dar escala: o Pix teve 79,8 bilhões de operações em 2025, contra 63,5 bilhões em 2024, segundo números do BC citados pela imprensa: https://metropoles.com/brasil/pix-bate-recorde-em-2025-e-movimenta-r-354-trilhoes

### A2. Esperar a conta

| Dado | Fonte | Quem mediu |
|---|---|---|
| 88% esperam a conta em até 5 min depois de pedir; só 1 em cada 10 aceita esperar até 10 min | Mystery Dining, 2023, cerca de 300 clientes, Reino Unido. https://www.mysterydining.com/blog/how-you-really-feel-about-payments | FORNECEDOR (empresa de cliente oculto), amostra pequena |
| Espera média de 6 min 45 s para acertar a conta; 29% já pediram desculpas aos convidados pela demora | comparethemarket.com, cerca de 2021, 2.000 clientes (citado em pesquisa; página primária não aberta) | FORNECEDOR, Reino Unido |
| 22% não têm paciência nem para 5 a 10 min; 36% reclamam depois de 10 min | YouGov, citado pela sunday. https://sundayapp.com/en-gb/?p=9263 | Fonte secundária: original do YouGov NAO ACHADO |
| Esperar a conta está entre as 10 maiores frustrações; é a principal para 8% dos clientes de 18 a 25 anos | HGEM. https://www.hgem.com/opinion/revealed-guests-top-dining-grievances | FORNECEDOR (empresa de experiência do cliente) |
| 42% já reclamaram em voz alta da demora para pagar | Streamline, 2012, 2.000 pessoas. https://www.restaurantonline.co.uk/Article/2012/05/11/Restaurants-leave-customers-playing-the-waiting-game/ | FORNECEDOR (adquirente), dado antigo |
| A tecnologia de pagamento venceu o fluxo tradicional (entregar o cartão ao garçom) nos 8 critérios, inclusive satisfação | Kimes & Collier, Cornell CHR, 1.297 respondentes, 2014. https://www.qsrmagazine.com/news/study-finds-consumers-eager-payment-technology/ | INDEPENDENTE (acadêmico); não mede minutos |

- **Brasil:** NAO ACHADO. Não há pesquisa da Abrasel, do Sebrae ou da Galunion sobre tempo para fechar a conta. A pesquisa Sebrae/Abrasel 2023 (6.351 casos) mostra que o atendimento pesa mais que o preço na escolha do lugar: cordialidade 17%, preço 7,2%. Não mede pagamento. https://agenciasebrae.com.br/dados/limpeza-e-atendimento-pesam-mais-que-preco-na-hora-de-brasileiros-escolherem-um-bar-ou-restaurante

**Por que a espera acontece (INFERENCIA, a partir dos fluxos descritos pela NCCUSA e pela Toast):** o garçom faz várias viagens. Ele percebe o pedido, imprime a pré-conta, leva, volta, busca a maquininha, digita o valor e volta à mesa. Com divisão, repete os últimos passos para cada pessoa. https://www.nccusa.com/?p=13677

### A3. Cliente que vai embora sem pagar

| Dado | Fonte | Quem mediu |
|---|---|---|
| 8% dos adultos do Reino Unido admitem já ter saído sem pagar; 39% deles dizem que "esqueceram" | takepayments, 1.500 adultos, jan/2026. https://www.restaurantonline.co.uk/Article/2026/01/26/8-of-brits-admit-to-leaving-a-restaurant-without-paying-survey-finds | FORNECEDOR (maquininha). As estimativas de perda (£ 8 bi e £ 13,6 bi) se contradizem: não usar |
| 12% admitiram sair sem pagar; metade culpou a espera ou a falta de alguém para cobrar | QikServe, 2016. https://restaurantonline.co.uk/Article/2016/09/13/One-in-10-diners-admit-to-not-paying-the-bill-because-of-waiting | FORNECEDOR (pedido e pagamento por app) |
| Um terço dos associados já teve cliente que se recusou a pagar | UKHospitality, citado no mesmo artigo de 2026 | Associação do setor, via fonte secundária |

- **Brasil, número de "calote" ou pendura:** NAO ACHADO.
- **Brasil, golpe do comprovante Pix falso e do Pix agendado:** existe e está documentado em reportagens. O cliente mostra um comprovante falso ou agenda um Pix e cancela depois que sai. A estimativa de prejuízo de R$ 5 milhões em 2023 é de um portal de contabilidade, sem método: https://www.letsmoney.com.br/noticias/golpe-pix-agendado-ia-comprovante-falso/ e https://jornalcontabil.com.br/noticia/pagamento-com-pix-ganha-espaco-no-setor-de-bares-e-restaurantes-e-novo-tipo-de-golpe-surge/amp/
- **Consequência (INFERENCIA):** o garçom nunca deveria precisar conferir um comprovante. A confirmação tem de vir do sistema, por webhook do MP, e aparecer onde ele está olhando.

### A4. Maquininha sem bateria ou sem sinal

- A **Point Mini não processa sem internet**. Ela não tem chip próprio, usa a internet do celular por Bluetooth (alcance ideal de até 10 m) e exige o **app do Mercado Pago aberto** durante a venda. Fonte: blog do MP e página da Point Mini (trechos do buscador): https://www.mercadopago.com.br/blog/point-mini-funciona-sem-internet e https://www.mercadopago.com.br/ferramentas-para-vender/maquininhas-point/point-mini
- A **Point Smart 2** tem chip 4G (Tim, Claro ou Vivo) e Wi-Fi 5,8 GHz. A página oficial brasileira informa bateria de 3.300 mAh e "até 3 dias" (FORNECEDOR, trecho do buscador): https://www.mercadopago.com.br/ferramentas-para-vender/maquininhas-point/point-smart. A página do México informa 5.200 mAh: CONFLITO entre versões.
- Autonomia real da Point Mini: NAO ACHADO.
- Taxa de falha por sinal em restaurantes: NAO ACHADO.
- **Consequência (INFERENCIA):** a Point Mini quebra a regra "garçom só com a maquininha", porque o celular é obrigatório. A Point Smart 2 resolve o sinal (4G mais Wi-Fi) e a bateria (3 dias, segundo o fornecedor).

### A5. Uma maquininha para vários garçons

- NAO ACHADO: nenhuma pesquisa mede o quanto isso atrasa o serviço.
- **INFERENCIA:** quando a maquininha é compartilhada, a mesa espera duas vezes, pela conta e pela maquininha. Com terminais integrados, o sistema pode mandar a cobrança para o terminal livre mais próximo (`terminal_id`), em vez de o garçom procurar o aparelho.

### A6. Erro de digitação do valor e cobrança em dobro

- O Procon-SP orienta "sempre conferir o valor digitado" e não usar máquina danificada. O caso clássico é o golpe da maquininha no delivery, com visor danificado e valor maior. Erro honesto de digitação também é citado (Correio Braziliense, 2023): https://edicao.correiobraziliense.com.br/correiobraziliense/2023/02/06/180603/pdf/A16-CID-0602-DIG.pdf e https://olhardigital.com.br/noticia/queixas-de-golpe-do-delivery-no-procon-somam-r-600-mil-em-debitos/104514
- Taxa de erro de digitação em restaurantes: NAO ACHADO.
- **A causa no MaWall de hoje:** a Point Mini em modo avulso (standalone) obriga o garçom a digitar o valor. Com a Orders API, o valor vem do sistema (`transactions.payments.amount`) e o garçom não digita nada.
- **Contra a cobrança em dobro:** a Orders API exige o cabeçalho `X-Idempotency-Key` ao criar, cancelar e reembolsar. Repetir a mesma chave com outro corpo dá erro `idempotency_key_already_used`, e a chave vale por 24 h. https://www.mercadopago.com.br/developers/pt/docs/qr-code/migrate-dynamic-qr-model-to-orders
- Cancelar uma cobrança que já está na tela da maquininha (`at_terminal`) pela API só funciona na Point Smart 1 e 2, com software atualizado. https://www.mercadopago.com.br/developers/pt/docs/mp-point/payment-processing

### A7. Divisão confusa

- Brasil, quanto se divide a conta e como: NAO ACHADO.
- No exterior, o "Toast Pay" divide só em partes iguais ("cannot split by item yet"): https://support.toasttab.com/en/article/Get-Started-with-Toast-Pay?lang=en_US. A sunday divide por item, por lugar, por número de pessoas ou por valor livre: https://sundayapp.com/?p=40643
- **INFERENCIA:** dividir por item é o que mais gera erro quando é feito de cabeça na mesa. Quem consegue fazer isso bem é o sistema, que conhece os itens.

### A8. Taxa de serviço de 10% e gorjeta

- **Regra no Brasil:** Lei 13.419/2017, que mudou o art. 457 da CLT. A taxa é **opcional** para o cliente (MPCE: https://mpce.mp.br/decon/duvidas/bares-e-restaurantes/cobranca-de-10/). Gorjeta e taxa de serviço são receita dos trabalhadores. O rateio segue convenção ou acordo coletivo. A carteira registra o salário fixo e a média de 12 meses da gorjeta.
- **Retenção pelo empregador:** a imprensa cita até 20% no Simples e até 33% fora dele, mas um artigo cita 22%. CONFLITO: conferir o texto do art. 457 no Planalto antes de codificar. https://istoedinheiro.com.br/camara-aprova-projeto-que-regulamenta-rateio-de-gorjeta-para-garcons
- **Sugestão de gorjeta já preenchida:** pesquisa INDEPENDENTE de Haggag & Paci (2014) com mais de 13 milhões de corridas de táxi em Nova York. Opções mais altas (20/25/30% contra 15/20/25%) aumentaram a gorjeta média, mas **também aumentaram a fatia de quem não deu gorjeta nenhuma** no cartão. https://ideas.repec.org/a/aea/aejapp/v6y2014i3p1-19.html
- **Números de fornecedor:** Toast, +3,8 pontos percentuais de gorjeta com pagamento pelo QR (cerca de 15 mil restaurantes, jun-ago/2026). NCR Voyix e sunday, +10% de gorjeta com sugestão pré-calculada, sem método: https://thefintechtimes.com/ncr-voyix-brings-qr-powered-pay-at-table-software-solution-to-us-restaurants/ (21/05/2024).
- **INFERENCIA:** no Brasil a sugestão natural é "10% marcado, editável, com o botão 'sem taxa' visível". A lei e o Procon tratam a cobrança forçada como abusiva.

### A9. Troco

- O dinheiro é só 8,3% das vendas presenciais (Abrasel, A1). O troco é uma dor que está encolhendo.
- O Pix Troco existe e tem limite noturno de R$ 1.000 (20h às 6h, ou 22h às 6h a pedido do cliente): https://cooperativismodecredito.coop.br/2021/11/bc-altera-regra-que-limita-transacoes-com-pix/
- **Limite noturno do Pix:** R$ 1.000 entre 20h e 6h para operações **entre pessoas físicas, inclusive MEI**, em vigor desde 04/10/2021. Fonte secundária, porque a página do bcb.gov.br não abriu: https://tecnoblog.net/497467/limite-de-r-1-000-no-pix-ja-tem-data-para-entrar-em-vigor-diz-bc/. **INFERENCIA:** um restaurante com CNPJ provavelmente não cai nessa regra, mas um restaurante MEI pode cair numa conta grande no jantar. Confirmar na norma do BC.

### A10. Conferência do caixa e conciliação

- Uma análise da Audtax (2023), citada pelo Estado de Minas em 02/2026, aponta taxa cobrada acima da contratada e antecipações não autorizadas. Vouchers de refeição têm mais discrepâncias. Segundo o Sebrae, 56% das micro, pequenas e médias empresas usam maquininha. https://www.em.com.br/mundo-corporativo/2026/02/7347700-falhas-em-taxas-afetam-pmes-que-usam-maquininhas.html. Percentual de divergência em restaurantes: NAO ACHADO.
- A sunday afirma que o fechamento do turno passa de "30 minutos para 30 segundos" (FORNECEDOR, sem método): https://sundayapp.com/?p=40643
- **INFERENCIA:** a conciliação automática exige que cada cobrança carregue a referência da mesa e da parte (`external_reference`, até 64 caracteres, único por order). Isso é impossível com valor digitado à mão na Point Mini.

---

## B. Recursos do Mercado Pago para pagar a conta na mesa

### B1. A Orders API unifica tudo

- Point entrou na Orders API em 16/07/2025, com Point Smart 1, Point Smart 2 e Point Pro 2: https://www.mercadopago.com.br/developers/en/news/2025/07/16/Transform-your-point-of-sale-with-the-new-integration-between-Point-and-the-Orders-API
- O QR Code entrou em 24/09/2025. O anúncio diz "Point e Código QR numa só integração", junto com o Checkout Transparente: https://www.mercadopago.com.br/developers/pt/news/2025/09/24/QR-Code-Integration-with-Orders-API
- As APIs antigas "descontinuarão", sem data publicada: https://www.mercadopago.com.br/developers/pt/docs/qr-code-legacy/overview
- **Webhooks:** usam o tópico **"Order (Mercado Pago)"**, configurado em "Suas integrações". Não existe mais `notification_url`, e os tópicos `payments` e `merchant_orders` não valem para a Orders API. https://www.mercadopago.com.br/developers/pt/docs/qr-code/migrate-dynamic-qr-model-to-orders

### B2. QR presencial (Orders API, `type: "qr"`)

Fonte: https://www.mercadopago.com.br/developers/pt/docs/qr-code/payment-processing

| Modo | Como funciona | Uso na mesa |
|---|---|---|
| `static` (padrão; é o antigo "Atendido") | Um QR fixo do caixa recebe cada order que o sistema publica | Adesivo de QR em cada mesa, com um "caixa" por mesa; o MaWall publica o valor |
| `dynamic` | QR único por transação, montado a partir de `type_response.qr_data` | QR na pré-conta impressa ou na tela |
| `hybrid` | A order fica ligada ao QR fixo do caixa e um QR dinâmico é gerado em paralelo; pagar por um desliga o outro | Adesivo da mesa e QR da pré-conta valendo ao mesmo tempo |

Detalhes medidos na documentação:
- **Criação:** `POST /v1/orders` com `config.qr.external_pos_id` (igual ao `external_id` do caixa) e `config.qr.mode`.
- **Expiração:** `expiration_time` vai de 30 segundos a 3.600 horas. O padrão é 15 minutos.
- **Uma única transação** de pagamento por order. No modo híbrido, só um dos QR pode ser pago.
- **Cancelamento** só com a order em `created`. **Reembolso** sempre total, em até 180 dias. **Consulta** só para orders dos últimos 3 meses.
- **Status:** `created`, `processed`, `canceled`, `refunded` e `expired`. O status `rejected` não aparece mais.
- **Caixa (loja e POS):** `POST /v2/pos` com `config.qr.operating_mode` igual a `pdv` (atendido) ou `standalone`. A resposta traz `qr_response` com imagem, PDF de modelo e `qr_code`. https://www.mercadopago.com.br/developers/pt/docs/qr-code/create-store-and-pos
- **Limite de caixas por loja:** NAO ACHADO.
- **Mais de uma order ativa ao mesmo tempo no mesmo caixa:** NAO ACHADO. **INFERENCIA:** para dividir a conta pelo QR fixo, cada parte entra em sequência, uma depois da outra.

**Pix de qualquer banco ou só o app do MP? CONFLITO.**
- A página de produto do MP (lida em 15/10/2026) diz: "Com seu código QR, você pode aceitar pagamentos de outros apps de instituições cadastradas no Pix". Diz também que o cliente paga com "Pix, Mercado Crédito ou com cartão de débito ou crédito". https://www.mercadopago.com.br/ferramentas-para-vender/codigo-qr-e-pix
- A documentação da API de QR e a referência de `POST /v1/orders` **não mencionam Pix**. Dizem só que o comprador paga "com o meio selecionado" e citam o app do MP nos testes. https://www.mercadopago.com.br/developers/pt/reference/in-person-payments/qr-code/orders/create-order/post
- A prova de conceito https://github.com/dannevesdantas/poc-mercadopago diz que o QR dinâmico do MP, por ser EMVCo, "não será reconhecido por outros bancos". É uma fonte informal e sem data.
- **Verificação obrigatória antes de prometer:** criar uma order `static` e uma `dynamic` em produção, com R$ 1, e escanear com Nubank, Itaú, Bradesco, Caixa e Inter.
- Se outros bancos não lerem, o caminho garantido é o B3.

### B3. Pix dinâmico pela Orders API online (`type: "online"`, `payment_method.id: "pix"`)

Fonte: https://www.mercadopago.com.br/developers/pt/docs/checkout-api-orders/payment-integration/pix
- A resposta traz `qr_code` (o "copia e cola" do Pix), `qr_code_base64` e `ticket_url`. O QR é "de uso único".
- **Expiração:** padrão de 24 horas; mínimo de **30 minutos** e máximo de 30 dias. Para a mesa, isso obriga o sistema a cancelar ativamente a order que ficou para trás.
- O status inicial é `action_required` / `waiting_transfer`. Orders vencidas devem ser canceladas para não bagunçar a conciliação.
- **INFERENCIA:** por ser Pix de verdade, este é o meio que funciona com o app de **qualquer banco**. A tarifa provavelmente é a de venda online e não a presencial; ver B12.

### B4. Point integrada (Orders API, `type: "point"`)

Fonte: https://www.mercadopago.com.br/developers/pt/docs/mp-point/payment-processing e https://www.mercadopago.com.br/developers/pt/docs/mp-point/overview
- **Aparelhos citados:** Point Smart 1, Point Smart 2, Point Pro 2 e Point Pro 3. **A Point Mini não aparece.**
- O terminal precisa estar em **modo PDV** (configurado por PATCH). O `terminal_id` vem de `GET /terminals/v1/list`.
- **Campos:** `config.payment_method.default_type` aceita `debit_card`, `credit_card`, `voucher_card` ou `qr`; sem ele, o cliente escolhe. `config.point.print_on_terminal` controla a impressão. Parcelamento usa `default_installments` e `installments_cost`; a pré-seleção de parcelas só funciona na Pro 2 e 3.
- **Expiração:** de 30 segundos a 3 horas; padrão de 15 minutos.
- **Cancelamento** em `at_terminal`: pela API (HTTP 202) só na Smart 1 e 2; nas outras, só no próprio terminal. **Reembolso** sempre total, em até 90 dias.
- **Meios de pagamento:** débito, crédito e pré-pago (chip, aproximação e tarja), vale-refeição e alimentação, QR e Pix, que exige chave Pix cadastrada.
- **Gorjeta na API:** NAO ACHADO.
- **INFERENCIA, o que falta no fluxo:** o sistema empurra a cobrança para um `terminal_id`, mas sem um app nosso no terminal, o garçom **não escolhe a mesa na maquininha**. Alguém (o caixa, o painel ou o próprio cliente) dispara a cobrança. Isso define o desenho da seção D.

### B5. Point Mini NFC (o aparelho que o dono tem)

- Funciona por Bluetooth com celular ou tablet (Android 5 ou mais, iOS 12 ou mais), com o app do MP aberto, e não funciona sem internet. Trechos do buscador: https://www.mercadopago.com.br/blog/point-mini-funciona-sem-internet e https://www.mercadopago.com.br/ferramentas-para-vender/maquininhas-point/point-mini
- A integração antiga por Intent ou Deep Link (projeto https://github.com/mercadopago/point-android_integration) aceitava valor e descrição. O changelog oficial diz que o deep link está "em processo de descontinuação" e que foi retirado da documentação da Point (trecho do buscador, changelog do MP Developers).
- **Conclusão (INFERENCIA forte):** a Point Mini não entra no fluxo integrado. Na mesa, ela significa digitar o valor e levar um celular. Serve como **reserva avulsa**, não como caminho principal.
- Não achei nenhuma referência ao nome comercial "NFC 2" nas fontes. As fontes falam em "Point Mini NFC", com pareamento D175 BT.

### B6. Point Smart 2 e Point Pro 3

- **Point Smart 2:** Android 12, tela de 5,5", 2 GB de RAM, chip 4G e Wi-Fi, impressora térmica, aproximação, chip e tarja. No Pix, "Será gerado um código QR na tela" (FAQ oficial, trecho do buscador): https://www.mercadopago.com.br/ferramentas-para-vender/maquininhas-point/point-smart
- **Pix por aproximação:** o blog do MP diz que "já está disponível nas maquininhas Point Pro e Smart": https://www.mercadopago.com.br/blog/pix-por-aproximacao-point-mercado-pago. A FAQ da Smart 2 só fala do Pix por QR: CONFLITO leve, confirmar no aparelho.
- O Pix por aproximação do BC estreou em 28/02/2025 no Google Pay (Android), com limite padrão de R$ 500 por transação, ajustável: https://tecnoblog.net/noticias/pix-por-aproximacao-chega-na-sexta-28-02-saiba-como-vai-funcionar/

### B7. App próprio na Point Smart (SmartApps)

Fonte: https://www.mercadopago.com.br/developers/pt/docs/smartapps/overview
- **Main App:** em Android nativo, "o aplicativo se torna a interface principal do terminal". **Mini App:** em Android, Ionic ou Flutter, baixado pelo marketplace do terminal.
- O app pode usar a câmera para ler QR e código de barras, imprimir comprovantes próprios e usar Bluetooth.
- **Requisitos:** **contato com o time comercial** antes de começar, kit do MP, terminal de desenvolvimento pedido ao assessor, versão sandbox e envio do APK para homologação.
- Distribuição "fechada para uso exclusivo da empresa". Se um ISV como o MaWall pode distribuir para vários restaurantes: **NAO ACHADO**. É uma pergunta para o comercial do MP.

### B8. Point Tap e Tap to Pay (celular como maquininha)

- O Tap to Pay no iPhone chegou ao MP no Brasil em maio de 2025: exige iPhone XS ou mais novo, aceita até 12x e até R$ 70 mil por pagamento, e funcionários podem cobrar no próprio aparelho: https://macmagazine.com.br/post/2025/05/13/mercado-pago-agora-suporta-pagamentos-com-o-tap-to-pay/
- A Point Tap (Android com NFC) é citada no Brasil com tarifas próprias, como débito a 0,89% (blog de terceiros): https://tecnoblog.net/responde/como-receber-pelo-mercado-pago-produtos-ou-servicos/
- **API ou SDK para um sistema de terceiros acionar o Tap:** NAO ACHADO.
- **INFERENCIA:** a Point Tap põe um celular na mão do garçom, o que vai contra a regra do dono. Não serve como caminho principal.

### B9. Checkout Pro, Bricks e link de pagamento no celular do cliente

- O Checkout Pro aceita no Brasil cartão de crédito e débito, Pix, boleto, saldo da conta MP e "Linha de Crédito", e permite **pagar sem conta MP, como convidado**: https://www.mercadopago.com.br/developers/pt/docs/checkout-pro/overview
- Bricks disponíveis: Payment, Card Payment, Wallet e Status Screen. Os meios no Brasil incluem Pix, cartão e conta MP: https://www.mercadopago.com.br/developers/pt/docs/checkout-bricks/overview
- **INFERENCIA:** uma página do MaWall aberta pelo QR da mesa pode usar o Pix da B3 (qualquer banco) mais o Card Payment Brick. Assim o MaWall controla a divisão, a gorjeta e a conta por item, coisas que o MP não oferece.

### B10. Divisão entre vários pagadores

- Não existe recurso nativo no Brasil. A order de QR e a de Point aceitam **uma transação de pagamento** cada (B2, B4). O "split" do MP serve para dividir recebimento entre vendedores, não entre pagadores (INFERENCIA, não aprofundado).
- **Como fazer:** N orders, uma por parte, com `external_reference` do tipo `mesa12-conta345-p2de3`. O MaWall fecha a mesa quando a soma das partes processadas é igual ao total.

### B11. Gorjeta

- API do Brasil: NAO ACHADO.
- Point Smart no México: "permite integrar propinas en cada cobro con tarjeta y personalizar los porcentajes" (blog do MP México, trecho do buscador): https://www.mercadopago.com.mx/blog/activar-propinas-terminal-point. No Brasil: NAO ACHADO.
- **INFERENCIA:** a gorjeta e os 10% entram no `total_amount` calculado pelo MaWall, que guarda a parte de cada garçom para o rateio da Lei 13.419.

### B12. Tarifas (tudo a confirmar em "Custos" na conta do dono)

| Modo | Valor | Fonte | Quem mediu / ressalva |
|---|---|---|---|
| QR presencial: Pix | 0,49% na hora | https://www.mercadopago.com.br/ferramentas-para-vender/codigo-qr-e-pix (15/10/2026) | MP, página de produto; tabela meio desformatada |
| QR presencial: débito | 1,99% na hora | mesma | MP |
| QR presencial: crédito | 4,98% na hora; 3,98% em 30 dias | mesma | MP |
| Point: Pix pelo QR na maquininha | "sem taxa" | https://ecommercenapratica.com/como-funciona-o-mercado-pago/ | Terceiro, sem data. CONFLITO: iDinheiro fala em 0,49%; calculadoradetaxas fala em 0% a 0,49% conforme o plano |
| Point: débito | 1,99% na hora | Tecnoblog e ecommercenapratica (acima) | Terceiros |
| Point: crédito à vista | 4,98% ou 4,74% na hora; 3,79% em 14 dias; 3,03% em 30 dias | mesmas | Terceiros. CONFLITO 4,98% x 4,74% |
| Point: faixa por faturamento | de 1,99% / 4,98% (até R$ 3 mil por mês) a 1,25% / 3,08% (acima de R$ 50 mil por mês) | https://www.calculadoradetaxas.com.br/mercado-pago/taxas | Terceiro (afiliado), jul/2026. Cai com o volume; o blog do MP confirma o princípio: https://www.mercadopago.com.br/blog/taxa-progressiva-point-mercado-pago |
| Point Tap | débito 0,89%; crédito 3,09% na hora | Tecnoblog (acima) | Terceiro |
| Online (Checkout ou link): Pix | 0,99% na hora | https://tecnoblog.net/responde/como-receber-pelo-mercado-pago-produtos-ou-servicos/ | Terceiro, sem data |
| Online: crédito | 4,99% na hora; 4,49% em 14 dias; 3,99% em 30 dias | mesma | Terceiro |

**INFERENCIA de custo:** levar o Pix da maquininha para o celular do cliente (B3, online) pode sair mais caro por transação (0,99% contra 0% a 0,49%) do que o Pix na Point ou no QR presencial. A troca é: a mesa paga sozinha e qualquer banco funciona, contra uma tarifa menor. Medir na conta real antes de decidir.

---

## C. O que o mundo usa (referências para escolher)

| Modo | Onde | O que tira do garçom | Número (quem mediu) |
|---|---|---|---|
| QR impresso na conta, pago no celular (Toast Pay, sunday, NCR Aloha Pay-At-Table) | EUA, Reino Unido, França | As viagens até a mesa e a maquininha | Toast: -2,5 min por mesa e +3,8 pontos de gorjeta (FORNECEDOR, cerca de 15 mil lojas, 2026). sunday: "até 10 min" por mesa (FORNECEDOR, sem método). NCR: 15 min (FORNECEDOR, sem método) |
| Maquininha com tela levada à mesa (handheld) | EUA, Europa | A ida até o caixa | NAO ACHADO medida independente |
| Celular como maquininha (Tap to Pay) | Global; MP Brasil desde 05/2025 | O hardware | NAO ACHADO |
| Pix por aproximação | Brasil, 02/2025 | Escanear QR e abrir app | Limite padrão de R$ 500 (BC, via Tecnoblog) |
| Caixinha de som que anuncia o pagamento recebido (Paytm Soundbox) | Índia (UPI) | **Conferir o pagamento no celular** | Paytm: 5,8 milhões de aparelhos entre POS e Soundbox no 3º tri do ano fiscal 2023 (FORNECEDOR): https://www.businessinsider.in/business/news/how-paytm-soundbox-is-fuelling-growth/amp_articleshow/96911126.cms |
| Cartão ou pulseira pré-paga (Zig) | Brasil (eventos e baladas) | Cobrar no fim e o calote | Mais de mil estabelecimentos e 5 mil eventos em 2023 (imprensa): https://bpmoney.com.br/?p=301163 |
| Escanear, pedir e pagar na mesa (Alipay/WeChat) | China | Tudo | Sem número buscado |

---

## D. O que dá para combinar com a maquininha para tirar o trabalho do garçom

Regra do dono: o garçom vai à mesa **só com a maquininha**. Tudo abaixo respeita essa regra. Onde a fonte não basta, está marcado.

**1. O valor nunca é digitado (resolve A6).**
- Trocar a Point Mini por Point Smart 2 (ou Pro 3) em **modo PDV**.
- O MaWall cria a order `type: "point"` com o total exato da mesa ou da parte, mais `external_reference` e `X-Idempotency-Key`.
- O garçom só aproxima o cartão.
- Base: B4. A Point Mini fica como reserva avulsa (B5).

**2. A cobrança vai até a maquininha certa, e não o garçom até o caixa (resolve A5).**
- O pedido de cobrança nasce do cliente (QR da mesa, item 3) ou do caixa/painel.
- O MaWall escolhe o `terminal_id` do garçom daquela praça.
- **Limite (INFERENCIA):** sem SmartApp, o garçom não escolhe a mesa na própria maquininha. Para isso, é preciso abrir a conversa comercial do Main App com o MP (B7).

**3. Uma forma nova de pagar, "Conta na Mesa" (INFERENCIA de desenho, juntando B2, B3, B9 e C).**
- Um QR fixo do MaWall em cada mesa abre a conta itemizada.
- A pessoa divide por item, por pessoa ou por valor (B10).
- Os **10% vêm marcados e editáveis**, com "sem taxa" visível. Isso segue a Lei 13.419 e Haggag & Paci, sem forçar padrões altos.
- Na hora de pagar, a pessoa escolhe:
  - **(a) Pix de qualquer banco** no próprio celular (Orders online, B3);
  - **(b) cartão** no Card Payment Brick;
  - **(c) "Chamar a maquininha"**, que manda a parte daquela pessoa direto para a Point do garçom, com o valor já posto.
- Para quem não quer usar o celular, nada muda: o garçom chega com a maquininha já carregada com o valor.

**4. QR do MP como opção extra, e não como base.**
- O modo `hybrid` (adesivo da mesa mais QR na pré-conta ou na tela da Smart) é útil para quem tem o app do MP.
- Só vira caminho principal **depois do teste com 5 bancos** (CONFLITO em B2).

**5. O garçom nunca confere comprovante (resolve A3, golpe do Pix falso).**
- A confirmação vem só pelo webhook do tópico Order (B1).
- Inspirado na Soundbox (C), a mesa muda de cor e o terminal ou o painel avisa "Mesa 12, parte 2 de 3 paga". Um comprovante na tela do cliente não vale nada.

**6. A mesa não fecha com saldo em aberto (resolve A3, A7 e A10).**
- A mesa só libera quando a soma das orders `processed` é igual ao total.
- Se a mesa for marcada como desocupada com saldo, o painel avisa na hora.
- As orders `created` que ficaram para trás são canceladas pelo sistema:
  - QR: expiração de 30 s até 3.600 h;
  - Point: expiração de 30 s até 3 h, com cancelamento pela API só na Smart;
  - Pix online: mínimo de 30 min, cancelamento ativo.

**7. O fechamento do dia e a gorjeta saem prontos (resolve A8 e A10).**
- Cada order carrega a mesa, a parte, o garçom e a gorjeta.
- A conciliação compara o MaWall com o relatório de liberações do MP.
- O rateio dos 10% sai por garçom ou por equipe, conforme a convenção.
- Antes de codificar a retenção de 20%/33%, conferir o art. 457 da CLT (CONFLITO em A8).

**8. Sinal e bateria (resolve A4).**
- A Smart 2 tem 4G próprio mais Wi-Fi e bateria de até 3 dias (FORNECEDOR).
- Isso elimina a dependência do celular do garçom, que é o ponto fraco da Point Mini.

**Perguntas abertas, para fechar antes de construir:**
- **(i)** O QR `static`/`dynamic` integrado aceita Pix de outros bancos? Exige teste real.
- **(ii)** Pode haver mais de uma order ativa por caixa de QR? A documentação não diz.
- **(iii)** Um ISV pode distribuir SmartApp para vários restaurantes? Pergunta para o comercial do MP.
- **(iv)** Quais são as tarifas reais da conta do dono por modo? Ver em "Custos".
- **(v)** Existe gorjeta nativa na Point do Brasil? NAO ACHADO.
- **(vi)** O limite noturno do Pix afeta restaurante MEI? Ver a norma do BC.
