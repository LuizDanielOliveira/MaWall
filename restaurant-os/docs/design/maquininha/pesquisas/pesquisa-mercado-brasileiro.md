# Como o restaurante brasileiro fecha a conta na mesa (2024-2026)

Pesquisa feita em 15/10/2026, para responder à objeção do dono: "em restaurantes o garçom só vem com a máquina, não com o celular [...] adicionar mais um aparelho na mão do garçom é regresso".

Todas as páginas foram acessadas em 15/10/2026. "Data da página" é a data que a própria página mostra. Quando ela não mostra, está escrito "sem data".

Legenda:
- **DOC**: documentação oficial de desenvolvedor ou ajuda oficial.
- **MKT**: página comercial ou blog do próprio fornecedor. É a palavra do fornecedor, não uma medição.
- **IMPRENSA**: notícia de terceiros.
- **NÃO ACHADO**: procurei e não encontrei.
- **INFERÊNCIA**: conclusão minha, não dita pela fonte.

Limites desta pesquisa:
- Os blogs do Mercado Pago bloqueiam o WebFetch com erro 403. Baixei as páginas com `curl` e li o texto.
- Os textos de blog de 2026 das credenciadoras têm cara de SEO escrito em série. Uso esses textos para descrever o fluxo que a credenciadora vende, não para afirmar fatos técnicos.

---

## 1. Fluxo comum de fechar a conta na mesa

### 1.1 O garçom leva só a maquininha. Isso é o padrão vendido e documentado.

- **Mercado Pago (MKT, sem data, baixada em 15/10/2026):** a página diz que, com a Point Smart 2, "o garçom leva o terminal pelo salão e processa o pagamento onde o cliente está". A mesma página dá o fluxo **sem sistema**:
  1. Abrir o catálogo de produtos na maquininha.
  2. Selecionar os itens.
  3. Escolher a forma de pagamento.
  4. Apresentar o terminal ao cliente.

  A página também diz que a Point Smart 2 "não é um sistema de gestão de comandas" e "pode ser integrada ao sistema de comandas". https://www.mercadopago.com.br/blog/point-smart-2-restaurantes-bares-comandas-caixa
- **Mercado Pago (MKT, sem data):** descreve o fluxo **integrado**. O garçom lança os itens na comanda eletrônica. Ao fechar a mesa, "o software calcula o total automaticamente e envia o valor para a maquininha Point sem intervenção manual". Depois, "a confirmação retorna ao sistema em segundos". Para isso a maquininha fica em "modo PDV" e aguarda ordens do sistema. A página cita Otoos e Goomer como compatíveis. https://www.mercadopago.com.br/blog/integrar-point-sistema-comandas-restaurante
- **Cielo (MKT, sem data; imagens de 2026/06):** conta o caso de um restaurante da Ilha do Bom Jesus (BA). Nele, os garçons registram o pedido na mesa **pela maquininha Cielo Smart**, o pedido vai para a cozinha e o pagamento sai no mesmo aparelho. A página diz "do registro do pedido ao pagamento final". https://blog.cielo.com.br/dicas-e-historias-de-sucesso/restaurante-das-aguas-bahia/
- **Cielo (MKT, sem data; imagens de 2026/03):** na Cielo Smart "você pode instalar aplicativos de parceiros e concentrar várias tarefas no mesmo lugar". A ideia é dispensar tablet, celular, computador e maquininha separados. https://blog.cielo.com.br/?p=20301

### 1.2 Pré-conta impressa

- **Menew/Linx (MKT, sem data):** o garçom "consegue extrair a pré-conta e a conta diretamente na maquininha e receber o pagamento". O app emite pré-conta e divide a conta. https://www.menew.com.br/blog/descubra_as_razoes_para_ter_um_pdv_movel_no_seu_restaurante (o resumo da busca juntou trechos de várias páginas do blog da Menew).
- **TOTVS Chef (DOC TDN):** a "impressão do fechamento de conta e conferência da conta" sai "na impressora no PDV ou no SmartPOS". A geração fiscal fica só no PDV, a não ser que a licença seja a superior. https://tdn.totvs.com/pages/viewpage.action?pageId=463801122
- **Linx Degust (DOC):** permite "fechamento parcial" de uma mesa no app (Mobile): o garçom escolhe os itens de uma pessoa e fecha só essa parte. https://share.linx.com.br/display/FOOD/Degust+Mobile+Com+Pagamento (a página de configuração é de 25/09/2020; o fechamento parcial apareceu no resumo da busca no Linx Share)
- **NÃO ACHADO:** uma pesquisa que diga quantos restaurantes imprimem pré-conta. INFERÊNCIA: a pré-conta impressa é comum. Todos os sistemas olhados oferecem essa impressão, no PDV ou na própria Smart POS.

### 1.3 Divisão da conta

- **Point Smart 2, sem sistema (MKT):** divide por pessoa ou em partes iguais e cobra os pagamentos em sequência, cada um com a sua forma (cartão, Pix, aproximação). Fonte: o mesmo post de 1.1.
- **Consumer (MKT, "© 2026"):** divide igual ou por item, com cálculo automático. "Cada cliente paga na maquininha o valor da sua parte." https://consumer.com.br/aplicativo-para-garcom
- **GrandChef (MKT/blog):** divide pelo número de pessoas e calcula o troco no app. https://www.grandchef.com.br/funcionalidades/aplicativo-para-garcom

### 1.4 Quem dispara o valor

Há três modelos.

| Modelo | Como funciona | Quem usa (exemplos) | O sistema fica sabendo? |
|---|---|---|---|
| **A. O garçom digita o valor na maquininha comum** | O sistema imprime a pré-conta, o garçom digita o total e o caixa dá baixa à mão | Restaurante sem integração | **Não.** É anotado depois. A Saipos chama isso de "POS" e diz que o lançamento é manual, ao contrário da "Smart POS". https://saipos.com/gestao-financeira/smart-pos |
| **B. O caixa ou o sistema envia o valor para a maquininha** | A maquininha fica esperando ("modo PDV"). O caixa ou a comanda manda o total da mesa | Mercado Pago Point Smart/Pro pela API, Goomer Pago com Stone, Menew com Stone no delivery | **Sim**, pela volta da credenciadora |
| **C. O app do sistema roda dentro da maquininha (Smart POS Android)** | O garçom lança pedido, vê a mesa, imprime a pré-conta, cobra e fecha, tudo no mesmo aparelho | Saipos, Consumer, Linx (Degust/Menew), TOTVS Chef, GrandChef, Colibri, Suit, Anota AI, Alterdata, CPlug | **Sim**, e a mesa baixa sozinha |

- **Modelo B, detalhe Goomer (DOC):** "Ao realizar um pedido pelo tablet e escolher uma forma de pagamento, automaticamente o Goomer Pago identificará o pagamento pendente e iniciará o fluxo de pagamento pela maquininha" (Stone). https://ajuda.goomer.com.br/cardapio-digital/painel/solucao-em-autoatendimento/vinculando-o-goomer-pago-ao-tablet
- **Modelo B, detalhe Menew (MKT):** "Os dados do Linx Menew PDV são transmitidos ao POS Stone". A maquininha recebe uma lista de até 30 pedidos, que o entregador escolhe e cobra. O pagamento volta sozinho ao PDV. https://www.menew.com.br/blog/descubra_as_vantagens_de_ter_maquininhas_de_cartao_integradas_ao_pdv_no_seu_delivery_
- **INFERÊNCIA sobre o modelo C:** ele é o que mais se vende em 2024-2026. Todos os grandes sistemas para restaurante pequeno e médio anunciam "app do garçom na Smart POS". Não achei nenhum número de adoção (NÃO ACHADO).

### 1.5 Como o sistema fica sabendo do pagamento

- **Integrado:** a Saipos diz que, com a Smart POS, "os dados são sincronizados de forma automática" (MKT). O Consumer Cloud diz que "o pedido é baixado assim que o pagamento aprova" (MKT, https://consumer.com.br/consumer-cloud).
- **Anotado depois:** é o caso da maquininha comum (modelo A). Também é o caso da Point Mini do MaWall hoje, em que o pagamento é achado depois na conta pelo "vínculo".
- **Mercado Pago, sobre o histórico (MKT):** se as vendas da Point aparecem no sistema "Depende do nível de integração do software. Alguns sistemas importam automaticamente [...] Outros apenas enviam a cobrança". Fonte: o post "integrar-point-sistema-comandas-restaurante" citado em 1.1.

---

## 2. Os sistemas concorrentes, um por um

Tabela-resumo. O detalhe e as fontes de cada linha estão abaixo dela.

| Sistema | App do garçom roda NA maquininha (POS Android)? | Credenciadoras / aparelhos citados | O caixa envia o valor para a maquininha? | A mesa fecha sozinha ao pagar? | Fonte principal |
|---|---|---|---|---|---|
| **Saipos** (do iFood desde 04/2025) | **Sim** ("smartphones, tablets ou a maquininha SmartPOS") | Stone, PagSeguro, Rede, iFood Pago (Maquinona), Cielo, GetNet; Tectoy P2. Mercado Pago **não** citado | NÃO ACHADO | Sim, segundo o MKT ("finalização de pedidos através da própria máquina"); fluxo exato NÃO ACHADO | saipos.com/saipos-garcom; saipos.com/gestao-financeira/smart-pos; saipos.com/integracoes/ifood/ifood-pago (atualizada 30/09/2026) |
| **Consumer** | **Sim** (app "Consumer Comanda" na loja do terminal; também roda no celular) | Stone (Sunmi P2, GPOS700X, Positivo L300/L400, Tectoy T8, P2 A11), Cielo Smart/LIO, PagSeguro Smart, iFood Maquinona, GetNet; diz suportar Mercado Pago Point Mini/Smart/Pro "via envio" | **Sim**: o garçom fecha no app do celular e "envia o valor para a Stone via Bluetooth ou Wi-Fi" | Sim, segundo o MKT ("o pedido é baixado assim que o pagamento aprova") | consumer.com.br/aplicativo-para-garcom; consumer.com.br/consumer-cloud; ajuda.programaconsumer.com.br/como-utilizar-o-consumer-comanda-na-smartpos-da-stone/ |
| **Goomer** | NÃO ACHADO (o foco é tablet na mesa e QR) | Stone (Goomer Pago); "Mini Clover com máquina de cartão"; multiadquirente | **Sim**: o tablet do cliente dispara a cobrança na Stone | INFERÊNCIA: sim no autoatendimento | ajuda.goomer.com.br/.../vinculando-o-goomer-pago-ao-tablet; goomer.com.br/planos |
| **Linx Degust** (Stone) | **Sim** (Degust Mobile no APOS; "SmartPOS" Linx+Stone como PDV móvel) | Stone (hardware); Ingenico APOS com D-TEF Linx; existe página "Degust Mobile / Cielo Lio" | NÃO ACHADO | NÃO ACHADO | share.linx.com.br (FAQ SmartPOS, alterada em 24/01/2024; Degust Mobile com pagamento, 25/09/2020) |
| **Linx Menew** | **Sim** (Smart POS ou celular; "Menew Pay") | Stone citada | Sim no delivery (lista de até 30 pedidos no POS Stone) | Sim, segundo o MKT ("a informação volta do POS para o PDV automaticamente") | menew.com.br/blog/... |
| **TOTVS Chef** | **Sim** ("TOTVS Chef Comanda" na loja da GetNet e na Cielo Store) | GetNet (N910, Ingenico APOS A8), Cielo LIO v1/v2 | NÃO ACHADO | INFERÊNCIA: sim (a licença "pagamento móvel" recebe cartão na SmartPOS) | tdn.totvs.com pageId=463801122 e 454457535 |
| **NCR Colibri** | **Sim** (FoodPay: lança, fecha, emite o fiscal e cobra na maquininha) | Rede (FoodPay); PagSeguro Moderninha X/Smart (2019) | NÃO ACHADO | Sim, segundo a IMPRENSA | consumidormoderno.com.br (02/04/2019) |
| **Anota AI** (do iFood) | **Sim** ("Pedidos e pagamentos no mesmo equipamento") | iFood Pago (Maquinona) | NÃO ACHADO | Sim, segundo o MKT ("Fechamento de conta direto na mesa, com recibo impresso") | anota.ai/home/funcionalidade/salao-de-restaurante/ |
| **iFood (Garçom/Maquinona)** | INFERÊNCIA: sim, por meio de Saipos/Anota AI na Maquinona; um app próprio na Maquinona: NÃO ACHADO | iFood Pago (Maquinona, tecnologia Adyen) | NÃO ACHADO | NÃO ACHADO | mobiletime.com.br (27/06/2025); consumidormoderno.com.br/ifood-app-salao-totens/ |
| **GrandChef** | **Sim** ("atenda clientes na mesa e lance pedidos [...] diretamente da POS da Stone") | Stone; Rede e PagSeguro "em breve" | NÃO ACHADO | INFERÊNCIA: sim (integração com o frente de caixa) | grandchef.com.br; gironews (2021) |
| **Suit (Suit Waiter)** | **Sim** ("SUIT WAITER POS"; o celular só lança, a maquininha lança e cobra) | Vero, Stone (P2, P2-A11, L400), Rede L400, PagSeguro (P2, GPOS780), Cielo (A8, DX800, L400), Sicredi, GetNet | Não: cobra no próprio aparelho | Sim, segundo a DOC ("lançar e pagar pedidos") | intercom.help/suitableapp/... (24/07/2026); R$ 29,90/mês por usuário na maquininha |
| **Alterdata (Spice)** | **Sim** ("Comanda Alterdata Smart POS") | NÃO ACHADO | Não: cobra no aparelho e gera Pix na tela | INFERÊNCIA: sim | ajuda.alterdata.com.br/spicebase/... |
| **CPlug (ConnectPlug)** | **Sim** (app "Atendimento de Mesas") | Stone (Tectoy T8, Sunmi P2 A11), Cielo (Smart TEF na LIO) | NÃO ACHADO | Sim: "nas POS homologadas, cartão e PIX utilizam integração TEF nativa"; "nos smartphones o pagamento é registrado manualmente" | manual.cplug.com.br |
| **Omie PDV Restaurante** | **Sim** (maquininhas compatíveis da GetNet, PagBank e Rede) | GetNet, PagBank, Rede | NÃO ACHADO | NÃO ACHADO | ajuda.omie.com.br/pt-BR/articles/8950073 |
| **Bling** | NÃO ACHADO | NÃO ACHADO | NÃO ACHADO | NÃO ACHADO | (só a integração com o iFood, startups.com.br) |
| **Tagme** | NÃO ACHADO (o único registro é a parceria com o PayPal em 2015) | NÃO ACHADO | NÃO ACHADO | NÃO ACHADO | panrotas.com.br (2015) |

### Detalhes e trechos

- **Saipos.** "Ele pode ser baixado em smartphones, tablets ou a maquininha SmartPOS"; "Clientes Saipos podem utilizar o app sem custo adicional" (MKT, https://saipos.com/saipos-garcom). A Smart POS faz "Atendimento na mesa; [...] Fechamento de mesa". A página cita "Integração com as principais maquininhas Smart POS do mercado": Stone, PagSeguro, Rede, iFood Pago, Cielo, GetNet (MKT, https://saipos.com/gestao-financeira/smart-pos). O Saipos Garçom pode ser integrado à Maquinona do iFood Pago (MKT, atualizada em 30/09/2026, https://saipos.com/integracoes/ifood/ifood-pago). O iFood comprou 100% da Saipos, da Opdv e da 3S Checkout em 30/04/2025 (IMPRENSA, https://www.bloomberglinea.com.br/negocios/ifood-adquire-tres-empresas-de-gestao-e-avanca-pelo-salao-dos-restaurantes/).
- **Consumer.** Na Stone, o app é instalado pela "loja de aplicativos diretamente pelo seu SmartPOS". A rede Wi-Fi é "obrigatoriamente na mesma rede local do PDV". A página é sem data, com imagens de 2025/10 (DOC, https://ajuda.programaconsumer.com.br/como-utilizar-o-consumer-comanda-na-smartpos-da-stone/). Há ajudas iguais para Cielo e PagSeguro. O blog diz "visualiza o consumo, feche a conta e processe o pagamento no mesmo dispositivo" (MKT, 24/04/2026, atualizado em 13/10/2026, https://blog.consumer.com.br/artigo/comanda-digital-que-integra-com-maquininha). A página do app diz que é compatível com Point Mini/Smart/Pro do Mercado Pago (MKT). INFERÊNCIA: a parte da Mini é marketing solto. A doc do MP não deixa mandar valor para a Mini (ver 3.6).
- **Linx (Stone).** "A SmartPOS é a integração do hardware da Stone com os softwares da Linx, transformando o aparelho em um PDV Móvel" (DOC, alterada em 24/01/2024, https://share.linx.com.br/pages/viewpage.action?pageId=461490345). A Stone comprou a Linx em 2020 por R$ 6,04 bi (IMPRENSA, baguete.com.br).
- **TOTVS Chef.** "O cliente deve acessar a loja da GETNET pela aba APPS do aparelho, localizar a comanda TOTVSChef Comanda e realizar a instalação". Funciona também na Cielo LIO v1/v2 pela Cielo Store (DOC TDN, https://tdn.totvs.com/pages/viewpage.action?pageId=463801122 e https://tdn.totvs.com/pages/viewpage.action?pageId=454457535). As páginas são antigas: os metadados indicam mais de 5 anos.
- **Colibri/FoodPay.** O atendente lança o pedido na maquininha da Rede, que manda para a cozinha. A maquininha "também tem a função para o fechamento da conta, emissão do comprovante fiscal e, por fim, o pagamento" (IMPRENSA, 02/04/2019, https://consumidormoderno.com.br/rede-e-ncr-brasil-lancam-produto-que-integra-maquininha-e-sistema-de-gestao/).
- **Anota AI.** "Pedidos e pagamentos no mesmo equipamento"; "Fechamento de conta direto na mesa, com recibo impresso". A maquininha é a Maquinona do iFood Pago (MKT, sem data, https://anota.ai/home/funcionalidade/salao-de-restaurante/). O iFood comprou a Anota AI (IMPRENSA, startups.com.br).
- **iFood Pago / Maquinona.** É a POS do iFood, com tecnologia Adyen. A meta era chegar a 4 mil restaurantes em 2025 (IMPRENSA, 27/06/2025, https://www.mobiletime.com.br/noticias/27/06/2025/ifood-pago-faz-um-ano/). O ecossistema de salão do iFood tem o app "Garçom", a Maquinona e o totem (IMPRENSA, https://consumidormoderno.com.br/ifood-app-salao-totens/).
- **Suit Waiter.** "custo adicional de R$ 29,90/mês por usuário ativo" para usar o app na maquininha. A maquininha lança e paga; o celular só lança (DOC, 24/07/2026, https://intercom.help/suitableapp/pt-BR/articles/12132631-ativar-garcom-suit-waiter).
- **GrandChef.** "Atenda clientes na mesa e lance pedidos para a cozinha diretamente da POS da Stone, integrado com o sistema frente de caixa"; "Integração com POS Rede e PagSeguro em breve" (MKT, https://www.grandchef.com.br/). A integração com a Stone foi anunciada em 01/2021 (IMPRENSA, https://gironews.com/food-service/sistema-para-o-food-service-62214/).
- **Menew.** Diz que um garçom atende "7 mesas" sem o lançamento móvel e "15 mesas" com ele (MKT, número do fornecedor, não verificado).

---

## 3. Plataformas abertas de POS das credenciadoras

| Plataforma | O app do sistema roda no aparelho? | Precisa de certificação? | Prazo e custo | O restaurante fica preso à credenciadora? |
|---|---|---|---|---|
| **Cielo Smart (antiga LIO)** | Sim, pela Cielo Store (Marketplace público ou Custom Distribution) | Sim: "submeta seu aplicativo para certificação" | Prazo NÃO ACHADO. No Marketplace, a Cielo cobra do lojista nos recebíveis e repassa ao desenvolvedor por mês | Sim. O app usa o SDK e a loja da Cielo |
| **Stone (POS Android)** | Sim. SDK Android em POS Positivo, Sunmi, Tectoy, Gertec e outros | Sim: homologação pelo Partner Hub; credencial de produção só depois | Resposta em até 5 dias úteis (mundo físico); deploy só de segunda a quinta. Custo NÃO ACHADO | Sim |
| **PagBank (Moderninha Smart / SmartPOS)** | Sim. PlugPagServiceWrapper, já instalado no terminal | Sim: "parceria comercial ativa" + APK + vídeo + revisão de segurança | 7 dias úteis (DOC, 26/08/2026). Custo NÃO ACHADO | Sim |
| **GetNet (POS digital)** | Sim. Loja de apps no aparelho (exemplo: TOTVS Chef Comanda) | INFERÊNCIA: sim. A doc oficial do SDK: NÃO ACHADO | NÃO ACHADO | Sim |
| **Rede (Smart Rede / POS)** | Sim. Loja própria, Android modificado | INFERÊNCIA: sim. Doc oficial NÃO ACHADO | NÃO ACHADO | Sim |
| **TEF multiadquirente (PayGo, SiTef)** | Sim. m-SiTef ou PayGo Integrado em POS Android ou Android + pinpad | Sim: homologação com a PayGo / Software Express | NÃO ACHADO | **Não**. Esse é o ponto do TEF |
| **Mercado Pago SmartApps (Point Smart)** | **Sim.** "Main App" (vira a tela principal do terminal) ou "Mini App" (baixado no marketplace do terminal) | Sim. Contato comercial **antes** de tudo, kit, Point Smart de desenvolvimento, revisão do APK | Prazo e custo NÃO ACHADO | Sim, fica preso ao MP. O dono já escolheu o MP |

### 3.1 Cielo
- A Cielo Store tem dois formatos. **Apps Marketplace** fica "disponível em todas as LIOs do Brasil" e a Cielo cobra do lojista nos recebíveis. **Custom Distribution** deixa o desenvolvedor escolher quem acessa (DOC, https://desenvolvedores.cielo.com.br/api-portal/en).
- O repositório oficial avisa:
  - os apps precisavam se adaptar à **Cielo Smart** até 15/10/2025;
  - "todas as trocas de terminais e novas contratações serão feitas exclusivamente com terminais Cielo Smart";
  - "O uso de WebView não é permitido na nova Cielo Smart";
  - a integração é por deeplink, com `cs_integration_type=uri`;
  - o terminal de teste é pedido no portal;
  - a publicação passa por "certificação" na Cielo Store e depois por "promover para produção".

  Fonte: DOC, https://github.com/DeveloperCielo/LIO-SDK-Sample-Integracao-Local
- A Cielo Store tinha cerca de 80 apps em 2018 (IMPRENSA, mobiletime.com.br). A Cielo cita "mais de 250 apps" em 2026 (MKT, caso da Bahia).

### 3.2 Stone
- O SDK Android aceita pagamento "em conjunto com Pinpad ou um POS". O token do PackageCloud vem do time de Parcerias (DOC, https://sdkandroid.stone.com.br/docs/o-que-e-a-sdk-android).
- A homologação tem "SLA de resposta [...] até 3 dias úteis" (online) e "até 5 dias úteis" (mundo físico). "Os deploys de aplicações são feitos somente de segunda à quinta feira". O envio é pelo Partner Hub (DOC, https://lp.stone.com.br/partnerprogram/homologacao/).
- A primeira versão precisa da função de pagamento do SDK. Na Gertec é preciso a JKS da Gertec (DOC, https://sdkandroid.stone.com.br/page/pos-android).
- O parceiro "precisa negociar os terminais diretamente com as fabricantes". A homologação é dividida: o fabricante certifica o app com o SDK e a Stone certifica o terminal com o SDK (DOC, https://sdkpos.stone.com.br/docs/fabricantes; resumo da busca).

### 3.3 PagBank
- "Para iniciar o processo de homologação, é necessário ter uma parceria comercial ativa com o PagBank." O envio leva APK release, vídeo e guia do usuário. "A SLA de homologação é de 7 dias uteis." A página foi atualizada em 26/08/2026 (DOC, https://developer.pagbank.com.br/docs/homologacao-smartpos).
- Mais detalhes, ainda não conferidos na página aberta:
  - a APN é privada, então é preciso declarar endpoints e IPs;
  - os terminais do cliente são ligados ao "Reseller" por chamado, em 24 h úteis;
  - trocar o `packageName` obriga a homologar de novo.

  Fonte: resumo da busca, https://developer.pagbank.com.br/docs/faq-smartpos
- A biblioteca já vem instalada no terminal. A faixa de API aceita é a 25 a 28 (DOC, https://developer.pagbank.com.br/v1/reference/smart-pos-guide).

### 3.4 GetNet e Rede
- **GetNet:** a doc pública do SDK do POS: NÃO ACHADO. A existência da loja de apps no aparelho foi provada pela TOTVS (DOC TDN). Em 01/2025 a GetNet abriu o Tap on Phone para apps de parceiros (IMPRENSA, tiinside.com.br, 13/01/2025).
- **Rede:** a Smart Rede roda um Android modificado (Poynt), com loja de apps própria (IMPRENSA, antiga). A doc oficial do SDK: NÃO ACHADO.

### 3.5 TEF em POS Android (Sunmi, PAX, Gertec)
- O **m-SiTef** é um app Android que roda no "celular, no tablet ou no POS" e é chamado por Intent. A Software Express diz ter mais de 4.500 parceiros de automação homologados (DOC, https://docs.apis-fiserv.com/latam/docs/integracao-com-clisitef-android; https://dev.softwareexpress.com.br/en/docs/clisitef/apresentacao).
- O **PayGo Android** roda em "GPOS 780 multiadquirente ou em um Android padrão + pinpad". A homologação é pedida ao time comercial. Também há o aviso de que "essas máquinas (POS) geralmente funcionam somente com SDK próprio devido às questões comerciais da própria adquirente" (fórum ACBr, https://www.projetoacbr.com.br/forum/profile/123419-pedrofrayman/solutions/; fonte de comunidade).
- INFERÊNCIA: o TEF tira a amarração a uma só credenciadora, mas exige outro aparelho e outra homologação. Isso não serve ao MaWall, porque o dono já decidiu que o trilho é só Mercado Pago.

### 3.6 Mercado Pago: existe equivalente? **Sim, o SmartApps.**
- Um SmartApp é um app de gestão integrado à Point Smart para usar as funções do terminal. "Os aplicativos são privados, com um modelo de distribuição fechado para uso exclusivo da empresa" (DOC, https://www.mercadopago.com.br/developers/pt/docs/smartapps/overview).
- Há dois tipos. O **Main App** "becomes the main interface of the terminal". O **Mini App** é baixado do marketplace do terminal. Os dois aceitam cartão (chip, NFC, tarja), QR/Pix, impressão própria, câmera e Bluetooth (DOC, https://www.mercadopago.com.br/developers/en/docs/main-apps/landing).
- Requisitos:
  - contato com o time de negócios do MP **antes** de qualquer passo técnico: o processo "can only begin after this formal contact";
  - kit de desenvolvimento;
  - Point Smart de desenvolvimento, pedida ao assessor comercial;
  - SmartPOS em versão sandbox.

  Fonte: mesma página.
- Os passos, segundo https://www.mercadopago.com.br/developers/en/docs/main-apps/introduction:
  1. criar o app;
  2. instalar o kit;
  3. integrar o SDK;
  4. testar no sandbox;
  5. criar lojas e caixas;
  6. enviar o APK;
  7. esperar a aprovação;
  8. acompanhar a distribuição.
- Para publicar, o APK tem de ter menos de 50 MB, versão sempre crescente e assinatura V1+V2 com a mesma chave. Os Main Apps são **distribuídos pelo MP** nos terminais. Para pré-configurar um terminal, é preciso mandar ao Suporte o **número de série e o `user_id`** (DOC, https://www.mercadopago.com.br/developers/pt/docs/smartapps/deployment.md).
- Restrições que pesam para o MaWall (DOC, https://www.mercadopago.com.br/developers/pt/docs/smartapps/restrictions):
  - **WebView proibida**;
  - sem Google Play Services, porque os terminais rodam Android AOSP;
  - sem bibliotecas de PagSeguro, Cielo, GetNet, PAX ou Sunmi;
  - OAuth obrigatório;
  - `minSdkVersion` 23 na Point Smart A910 e 31 na N950;
  - cobrança, impressão, Bluetooth e câmera só pelo SDK do MP.
- Os aparelhos citados nas páginas lidas são só a **Point Smart**. A Smart 2 é a N950 (INFERÊNCIA a partir das restrições). Point Pro e Mini não aparecem nas páginas de SmartApps lidas.
- **Contradição na doc:** os Mini Apps aceitam "Ionic e Flutter", mas a página de restrições proíbe WebView, e o Ionic roda em WebView. NÃO MEDIDO. Perguntar ao MP.
- **NÃO ACHADO:** uma lista de SmartApps de restaurante já publicados no Brasil. Também não achei se um ISV, um fornecedor de software que atende muitas lojas como o MaWall, pode distribuir um app para várias contas de vendedor. A frase "uso exclusivo da empresa" sugere que não sem acordo comercial (INFERÊNCIA).
- **A Point Mini NFC 2 depende do celular.** Ela "funciona com o seu celular através de Bluetooth" e usa "o 4G ou o Wi-fi do seu celular". Sem o celular por perto e com o app aberto, não conclui a venda (DOC/MKT, https://www.mercadopago.com.br/ferramentas-para-vender/maquininhas-point/point-mini e o resumo da busca nas ajudas do MP). A Point Air 2 tem 4G e Wi-Fi próprios.

---

## 4. Comanda eletrônica na maquininha: o garçom lança e cobra no mesmo aparelho

- **É comum e é o que se vende hoje.** Saipos, Consumer, Linx Degust/Menew, TOTVS Chef, Colibri, GrandChef, Suit, Anota AI, Alterdata, CPlug e Omie anunciam todos o garçom com a Smart POS lançando e cobrando. As credenciadoras vendem a mesma ideia: a Cielo diz "do registro do pedido ao pagamento final" e o Mercado Pago diz "o garçom leva o terminal pelo salão" (fontes acima).
- **Porte:** nenhuma pesquisa diz em que porte isso é mais comum (NÃO ACHADO). Indícios:
  - a Saipos e a Anota AI miram restaurante pequeno e médio; a 3S Checkout atende grandes redes (IMPRENSA, abril de 2025);
  - a Cielo vende a Smart para "pequenos negócios" e mostra um restaurante turístico de ilha;
  - a TOTVS e a Linx Degust atendem redes e franquias com Smart POS e TEF;
  - INFERÊNCIA: vai do bar pequeno à franquia. Para o pequeno, é o que dispensa celular e tablet. Para a rede grande, convive com tablet/PDA e TEF.
- **Dois aparelhos ainda existem no mercado.** O app de garçom no celular continua sendo vendido: Consumer, GrandChef, Anota AI e Saipos rodam no celular. Nesse caso, o modelo de cobrança é o "envia para a maquininha" (Consumer) ou "registra manual" (CPlug: "nos smartphones o pagamento é registrado manualmente"). A Suit cobra R$ 29,90 por usuário a mais para pôr o app **na maquininha**, sinal de que o mercado paga por um aparelho só.
- **Dados de pagamento no salão (Abrasel, 08/2026):** crédito 41,5%, débito 25,1%, Pix 20,5%, dinheiro 8,3% das vendas presenciais (IMPRENSA, https://www.correiodamanha.com.br/economia/2026/08/309251-pix-amplia-participacao-nos-pagamentos-em-restaurantes.html). Cerca de 87% é eletrônico. Isso reforça que a maquininha vai à mesa quase sempre. A pesquisa não mede como a conta é fechada.

---

## Afirmações centrais

1. **O dono está certo sobre a prática.** O padrão vendido em 2024-2026 é o garçom com **um aparelho só**, a Smart POS Android, lançando pedido, imprimindo pré-conta, dividindo, cobrando e fechando a mesa.
   - Mercado Pago: https://www.mercadopago.com.br/blog/point-smart-2-restaurantes-bares-comandas-caixa
   - Cielo: https://blog.cielo.com.br/dicas-e-historias-de-sucesso/restaurante-das-aguas-bahia/
   - Saipos: https://saipos.com/saipos-garcom
   - Anota AI: https://anota.ai/home/funcionalidade/salao-de-restaurante/
2. **Quase todo concorrente relevante tem app na maquininha.** Pelo menos 10 sistemas anunciam isso. Saipos, Consumer, Linx, TOTVS, GrandChef e Suit cobrem Stone, Cielo, PagBank, GetNet e Rede. **Nenhum** dos olhados anuncia app **dentro** da Point do Mercado Pago (NÃO ACHADO). A Consumer só diz que envia o valor para a Point.
3. **O "caixa envia o valor" existe** (Mercado Pago modo PDV/Orders, Goomer+Stone, Menew+Stone), mas na prática é o modelo B. O garçom continua com só a maquininha, e quem dispara é o sistema: comanda, caixa ou tablet. https://www.mercadopago.com.br/blog/integrar-point-sistema-comandas-restaurante
4. **Toda credenciadora tem loja e SDK de POS, com homologação e amarração:**
   - Cielo: "certificação"; WebView proibida na Cielo Smart;
   - Stone: SLA de 5 dias úteis, deploy de segunda a quinta;
   - PagBank: parceria comercial obrigatória, 7 dias úteis.

   Fontes: https://github.com/DeveloperCielo/LIO-SDK-Sample-Integracao-Local ; https://lp.stone.com.br/partnerprogram/homologacao/ ; https://developer.pagbank.com.br/docs/homologacao-smartpos
5. **O Mercado Pago tem o equivalente: SmartApps na Point Smart** (Main App vira a tela do terminal; Mini App vem do marketplace). As condições:
   - começa com **contato comercial obrigatório**;
   - precisa de aparelho de desenvolvimento;
   - o APK é revisado e o MP distribui;
   - WebView e Google Play Services são proibidos;
   - prazo e custo: NÃO ACHADO.

   Fontes: https://www.mercadopago.com.br/developers/pt/docs/smartapps/overview ; https://www.mercadopago.com.br/developers/pt/docs/smartapps/restrictions
6. **A Point Mini NFC 2 depende de um celular** (Bluetooth, internet do celular, app aberto). Com a Mini, "só a maquininha" não existe: o garçom **já** anda com celular e Mini. https://www.mercadopago.com.br/ferramentas-para-vender/maquininhas-point/point-mini

## Implicações para o MaWall

1. **O desenho atual (app do garçom no celular disparando a cobrança) contraria a prática.** No mercado, o celular do garçom aparece como alternativa barata, e a cobrança nesse caso é enviada a outro aparelho ou registrada à mão. O que o mercado paga a mais é ter **um aparelho só** (Suit cobra R$ 29,90 por usuário por isso). INFERÊNCIA.
2. **Com Mercado Pago há três caminhos, em ordem de esforço:**
   - **(a) Modelo B pela API de Orders, sem app no aparelho. Possível já, no desenho atual.**
     - O garçom leva só a Point Smart 2 ou Pro.
     - Quem dispara a cobrança é o **caixa ou o próprio MaWall**. Exemplo: o garçom pede a conta da mesa 12, o caixa toca "Cobrar na maquininha do João" e a cobrança cai no aparelho dele. O pagamento volta pelo webhook e a mesa fecha sozinha.
     - Falta ao garçom, no aparelho, lançar pedido e ver a mesa. A pré-conta pode sair na própria Smart pela impressão por API (Smart 1/2, segundo o mapa orders-api.md).
     - Custo: zero homologação.
   - **(b) Modelo C pelo SmartApp do MP: o MaWall roda dentro da Point Smart.**
     - É a paridade com Saipos e Consumer.
     - Exige contato comercial, kit, Point de desenvolvimento, app **nativo Android** (WebView proibida; o PWA não serve), revisão do APK e distribuição pelo MP para cada serial e `user_id`.
     - Não se sabe se é permitido a um ISV com várias contas. Perguntar ao MP antes de qualquer código.
   - **(c) Point Mini: fica como "vínculo depois".** Ela já exige celular, então não resolve a objeção. O certo é dizer ao dono que, para o garçom andar **só** com a máquina, a filial precisa de **Point Smart 2 ou Pro** (ou Air 2, mas a Air não recebe Orders, conforme orders-api.md).
3. **Divisão e pré-conta precisam funcionar sem celular.**
   - No caminho (a): divisão feita no caixa, e uma order por parte enviada em sequência para a mesma maquininha. A pré-conta é impressa no caixa ou na Smart.
   - No caminho (b): tudo no aparelho.
4. **Nada de trocar de credenciadora ou usar TEF.** Stone, Cielo e PagBank exigem parceria e homologação própria e amarram o lojista. O dono já fechou "tudo no Mercado Pago". O TEF multiadquirente exige outro hardware.
5. **Próximo passo de medição, não de opinião:**
   - perguntar ao comercial do MP se o MaWall pode ser SmartApp ISV, com prazo e custo;
   - comprar ou emprestar uma Point Smart 2 para provar o caminho (a) no aparelho real, já que o simulador não mede qualidade (mapa orders-api.md, item 11).
