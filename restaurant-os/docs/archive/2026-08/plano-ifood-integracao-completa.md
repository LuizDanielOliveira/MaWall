# Integração iFood completa — plano de execução

> **HISTÓRICO** — baseline declarado: 29/07/2026. Superado, como fonte de ESTADO do programa, por [`docs/program/README.md`](../../program/README.md). Continua válido como contexto e evidência. Índice completo: [`docs/archive/README.md`](../README.md).

**Baseline:** 29/07/2026
**Objetivo declarado:** o pedido feito no iFood chega sozinho, aparece para aceitar como qualquer pedido do link, com todos os dados; o cardápio é publicado a partir daqui; estoque e cardápio conversam; e pedido e relatório distinguem cada canal.

---

## 0. O bloqueio de hoje, e por que ele decide a ordem do plano

Neste momento há **2 pedidos parados** aguardando materialização e **12 pendências de produto**. Nenhum vira pedido, e a causa é uma só:

> um item do iFood só vira item daqui quando alguém diz qual produto local ele é.

Hoje esse mapeamento não tem tela e é feito por script. Pior: no ambiente de teste o iFood **sorteia um código novo a cada pedido**, então cada pedido novo volta a travar.

Existem duas saídas, e elas não competem — uma resolve o presente, a outra elimina o problema:

| Saída | O que faz | Quando serve |
|---|---|---|
| **Tela de mapeamento** | operador liga o item do parceiro ao produto local, uma vez por SKU | cardápio já existe no iFood, cadastrado por fora |
| **Publicar o cardápio** | nosso produto vai para o iFood carregando o **nosso id** como `externalCode` | o pedido chega **já mapeado**, para sempre |

**Publicar o cardápio é a resposta estrutural.** Enquanto o cardápio for cadastrado no painel do iFood e espelhado aqui por adivinhação, todo item novo é uma pendência manual. Quando o cardápio nasce aqui e é publicado lá, o vínculo já vem pronto e o mapeamento deixa de existir como tarefa.

Por isso o Bloco 2 vem antes de estoque e relatório: sem ele, os outros operam sobre um fluxo que trava.

---

## 1. Bloco 1 — Pedido entra sozinho e aparece para aceitar

### 1.1 Chegada sem clique · **feito**
Polling a cada 30s por conexão ativa, com guard contra empilhamento. Também é o que **mantém a loja online** no iFood: a documentação condiciona o status online ao polling periódico, então o botão manual tirava a loja do ar entre um clique e outro.

### 1.2 Confirmação de evento · **feito**
`acknowledgment` de todos os eventos, inclusive os ignorados, sempre **depois** de persistir. Sem isso o mesmo evento voltava a cada ciclo — 15 pedidos chegaram a virar 106 espelhos.

### 1.3 Chega aguardando decisão · **feito**
Pedido recém-colocado entra como rascunho. Não abre comanda e não confirma no parceiro: os dois são consequência do aceite.

### 1.4 Ações de aceitar e recusar · **falta**
- aceitar → confirma no iFood, promove o pedido, abre comanda por estação, cria a entrega
- recusar → cancela no parceiro com motivo do catálogo dele
- prazo visível: o iFood cancela sozinho quem não confirma

### 1.5 Aparecer sem atualizar a tela · **falta**
O pedido precisa surgir na tela como o do link surge hoje. Já existe realtime no sistema; falta emitir o evento na materialização e a tela escutar.

### 1.6 Ciclo de vida · **falta**
`startPreparation` quando a produção começa, `dispatch` quando sai para entrega. Os comandos já existem no adapter.

---

## 2. Bloco 2 — Cardápio: publicar, não adivinhar

### 2.1 Espelho do cardápio do parceiro
Ler categorias, itens, complementos, preços e disponibilidade que já existem no iFood. Sem isso não há como comparar os dois lados.

### 2.2 Publicação do nosso cardápio
Enviar categoria, produto, preço, descrição e foto, gravando **o nosso id como `externalCode`**. É esse campo que faz o pedido chegar mapeado.

Requisitos que não podem ser esquecidos:
- publicação é operação com efeito comercial: precisa de pré-visualização do impacto e confirmação
- preço no marketplace costuma ser diferente do salão — o modelo precisa aceitar **preço por canal**, não sobrescrever o preço da casa
- item indisponível aqui deve poder pausar lá, e voltar

### 2.3 Sincronização de disponibilidade
Produto sem estoque ou pausado aqui → pausado no iFood. É o caminho mais curto entre estoque e cardápio, e evita a pior falha do delivery: vender o que acabou.

### 2.4 Reconciliação de catálogo
Divergência de preço, item que existe de um lado só, item pausado em desacordo. Cada divergência com dono e ação, não só aviso.

---

## 3. Bloco 3 — Estoque conversa com o cardápio

### 3.1 Diagnóstico cardápio × estoque
Uma tela que responde três perguntas que hoje ninguém consegue responder junto:
- que produto do cardápio **não tem ficha técnica** (logo, não baixa estoque)
- que insumo está abaixo do mínimo e **sustenta quais produtos**
- que produto está publicado no iFood **sem lastro de estoque**

### 3.2 Adição rápida guiada
Fluxo de cadastro que pergunta o essencial e nada além:
> "Este produto consome insumo? Quais? Quanto de cada?"
> "Vende no iFood? Por qual preço?"
> "Some do cardápio quando o insumo acabar?"

O objetivo é que cadastrar um produto novo já o deixe correto nos três lugares — cardápio, estoque e canal — em vez de deixar três pendências para depois.

### 3.3 Baixa de estoque por pedido de canal
Hoje a matriz de autoridade permite conceder ou não a baixa. Falta o efeito existir quando concedido, com a mesma trilha do pedido de salão.

---

## 4. Bloco 4 — Pedido sabe de onde veio

### 4.1 Origem explícita
Hoje `OrderChannel` só distingue salão, balcão, retirada e entrega — **não distingue o canal comercial**. Um pedido do iFood e um do link público são ambos `DELIVERY` e ficam indistinguíveis na lista.

Precisa de origem própria: `SALÃO`, `BALCÃO`, `LINK`, `IFOOD` e o que vier depois. Sem isso nada abaixo funciona.

### 4.2 Na tela de pedidos
Etiqueta visível, filtro por origem e contadores por canal. O pedido do iFood mostra também o identificador de lá, para casar com o painel do parceiro em caso de disputa.

### 4.3 Fila de aceite
Painel de pedidos aguardando decisão, como o "Pedidos do link" que já existe — mesmo lugar, mesma linguagem, para o operador não aprender duas coisas.

---

## 5. Bloco 5 — Relatórios com o canal dentro

### 5.1 Vendas por canal
Faturamento, ticket médio, quantidade e horário de pico **por origem**. É a pergunta comercial que hoje não tem resposta: quanto o iFood traz de verdade.

### 5.2 Custo do canal
Taxa do marketplace, taxa de entrega, promoção custeada pela casa. Receita bruta e **líquida** por canal — sem isso, comparar iFood com link é comparar coisas diferentes.

### 5.3 Produto por canal
O que vende no iFood e não vende no salão, e vice-versa. Alimenta a decisão de preço por canal do Bloco 2.

### 5.4 Operação
Tempo entre chegada e aceite, entre aceite e pronto, taxa de recusa e de cancelamento por canal.

---

## 6. Ordem de execução

A ordem não é por tamanho, é por dependência.

| # | Entrega | Por que antes |
|---|---|---|
| 1 | **Origem do pedido** (4.1) | tudo que distingue canal depende deste campo; adiar obriga a reescrever pedido e relatório depois |
| 2 | **Aceitar / recusar** (1.4) + realtime (1.5) | é o que torna o fluxo usável hoje |
| 3 | **Tela de mapeamento de produto** | destrava os pedidos parados sem esperar a publicação de cardápio |
| 4 | **Publicar cardápio** (2.2) | elimina o mapeamento como tarefa recorrente |
| 5 | **Disponibilidade** (2.3) + baixa de estoque (3.3) | evita vender o que acabou |
| 6 | **Diagnóstico e cadastro guiado** (3.1, 3.2) | qualidade de dado sobre um fluxo que já funciona |
| 7 | **Relatórios por canal** (5) | precisa de histórico com origem para valer |

---

## 7. O que continua dependendo de terceiro

- **homologação do iFood** para o fluxo de pedido em produção
- **permissão de catálogo** na aplicação, para publicar cardápio
- **credencial de produção** e rotação do segredo que passou por chat
- coordenada real do endereço: o sandbox devolve `0,0`, que é descartado de propósito — `0,0` é um ponto válido no Golfo da Guiné, e plotar o pedido no Atlântico é pior que não ter mapa

---

## 8. Estado da execução (29/07/2026)

Verificado com a suíte inteira verde: **1534 unitários (245 suítes) · 174 de
integração (29 suítes) · 274 de contrato do web**.

### Entregue e provado

**Item 1 — origem do pedido.** `OrderOrigin` (`INTERNAL` / `PUBLIC_LINK` /
`IFOOD`) e `originRef` no `Order`, migração `20260729140000_order_origin` com
reclassificação do histórico (96 internos, 7 do link, 2 do iFood, ambos com
referência externa). Gravado nos três caminhos de criação, filtrável na API
(`GET /orders?origin=`) e na tela: selo na lista, filtro na barra e coluna nos
relatórios. O selo **não** aparece para `INTERNAL` — marcar a maioria só
esconderia o que interessa.

**Item 2 — aceitar e recusar.** `ChannelOrderReviewService` com transição
condicionada ao estado lido: dois operadores clicando juntos, o segundo recebe
conflito em vez de abrir uma segunda comanda. Aceitar promove o pedido, abre uma
comanda **por estação** e enfileira `ACCEPT_ORDER`; recusar cancela com motivo
obrigatório e registra em auditoria. A ordem é gravar primeiro, avisar o
parceiro depois — confirmar no iFood antes assumiria com o cliente um pedido que
a casa pode não ter conseguido gravar. Rotas em `/channel-orders`, fora do
controlador de integrações porque quem aceita pedido é o salão, não quem
configura integração. Provado por 16 testes unitários e 5 contra Postgres real.

**Aparecer sem clicar.** A sincronização agora emite `order.created` **depois do
commit** para cada pedido materializado. O roteador de invalidação do front já
escutava `order.*`, então a lista, a cozinha e o bar se atualizam sozinhos.
Antes disso o pedido era gravado corretamente e ninguém no salão ficava sabendo.

**Item 3 — mapeamento acionável.** O backend já existia; a tela mostrava
`MAPPING_MISSING · PRODUCT · 3397` — um código cru, impossível de agir. Agora
mostra o **nome** do produto, a quantidade, o pedido que revelou a falta, e abre
a busca já preenchida com esse nome. Itens sem código do parceiro vêm marcados:
o vínculo vale só pelo nome e é mais frágil.

**Item 7 — relatórios por canal.** `GET /reports/channels` e aba "Canais".
Receita, participação, ticket médio, margem, cancelamento, tempo de aceite e de
entrega (medianas) e produto campeão por origem. **Não** reaproveita o relatório
de produtos: aquele parte da conta fechada de uma sessão de mesa, e pedido de
marketplace não tem sessão nem conta — reusá-lo contaria o canal como zero.
11 testes, incluindo os casos que enganam: cancelado não vira receita, canal só
com cancelamento devolve zero e não `NaN`, entrega só conta quando **todos** os
itens saíram.

### Não entregue

**Item 4 — publicar cardápio.** Bloqueado por terceiro: exige permissão de
catálogo na aplicação do iFood Developer, que precisa ser solicitada no portal.
Sem ela não há como escrever cardápio nenhum. É também a correção estrutural do
mapeamento: publicando com o nosso id como `externalCode`, o vínculo nasce
pronto e o sorteio de código do sandbox deixa de importar.

**Item 5 — baixa de estoque por pedido de canal.** Não iniciado.

**Item 6 — diagnóstico cardápio × estoque com cadastro guiado.** Não iniciado.

**Comissão do marketplace.** O relatório mostra margem sobre o custo do produto,
não sobre o que o iFood cobra. A comissão não vem no payload de pedido — vem da
API financeira, que é outra permissão. Enquanto isso, a margem por canal está
**otimista** para o iFood, e isso precisa ser dito a quem lê o relatório.

---

## 9. Por que o pedido não aparecia — diagnóstico com dados (29/07/2026)

Duas causas, e a segunda não estava no plano.

### Causa 1 — o iFood sorteia o código do item a cada pedido

Três pedidos de teste chegaram sozinhos às 19:08:51, 19:09:21 e 19:09:47. Todos
espelhados, todos vinculados, **nenhum materializado**. Os itens:

| pedido   | códigos          | nomes                                  |
|----------|------------------|----------------------------------------|
| 19:08:51 | `7847`, `6364`   | PRODUTO 1 · PRODUTO 2 (COMBO)          |
| 19:09:21 | `3307`, `4360`   | PRODUTO 1 · PRODUTO 2 (COMBO)          |
| 19:09:47 | `7827`, `3476`   | PRODUTO 1 · PRODUTO 2 (COMBO)          |

Os **mesmos dois produtos**, com **código novo toda vez**. Só dois nomes
distintos apareceram no histórico inteiro, 9 vezes cada. Um vínculo preso ao
código resolve um pedido e nunca o próximo — que é exatamente o que se observou.

**Correção:** `IntegrationMapping.externalNameKey` — uma segunda forma de achar
o **mesmo** vínculo, pelo nome normalizado (caixa, acento e espaço). Não é um
segundo vínculo: a unicidade por produto local proíbe isso. O código continua
vencendo na leitura, porque onde ele é estável (SKU de cardápio publicado) ele é
a decisão mais específica — um restaurante pode renomear um item sem que ele
vire outro produto.

Provado contra os payloads reais que falharam: os três passaram de
`MAPPING_REQUIRED` para `PLANNED`, com produto e total corretos, sem nenhum dos
seis códigos ter sido mapeado.

### Causa 2 — o sandbox cancela sozinho em ~8 minutos

Os mesmos três pedidos foram **cancelados pelo iFood** às 19:17, 19:17 e 19:18 —
entre 8 e 9 minutos depois de chegarem. Pedido cancelado na origem nunca vira
venda aqui, de propósito.

Isso muda o protocolo de teste: **não adianta mapear com calma**. Enquanto o
produto não estiver vinculado, o relógio do parceiro corre. Com o vínculo por
nome já gravado, o próximo pedido materializa no primeiro ciclo de polling
(≤30s) e a janela deixa de importar.

---

## 10. A chamada atende as duas origens (29/07/2026)

O link público já tocava como um telefone — `<dialog>` na *top layer*, alarme
que escala, tela do balcão acordada, aviso em voz alta quando o navegador
bloqueia o som. O iFood chegava calado.

Agora as duas origens entram na **mesma fila**, ordenada pelo mais antigo. Uma
campainha só: duas telas disputando a camada de topo dariam duas chamadas
simultâneas para o mesmo operador, e a segunda cobriria a primeira.

**A diferença é visual e vem antes do texto.** O avatar e o halo assumem o
vermelho do iFood (`#ea1d2c`) com o wordmark no lugar da sacola. Isso não é
enfeite: pedido do marketplace já foi pago no aplicativo, tem prazo do parceiro
correndo e **cancela sozinho em ~8 minutos** se ninguém aceitar. Quem atende
precisa saber qual é antes de ler qualquer coisa.

Três regras que o contrato guarda:

- **Som bloqueado ganha da marca do parceiro.** A regra combinada
  `.sfr--ifood.sfr--muted` vem depois no arquivo de propósito — um alarme mudo
  que ninguém sabe que está mudo continua sendo o pior estado possível.
- **Aceitar usa a rota da origem.** O id normalizado carrega de onde veio;
  aceitar pedido de canal pela rota do link falharia em silêncio, com o operador
  achando que aceitou.
- **Não acorda quem não pode decidir.** A chamada do canal exige
  `order.send_to_kitchen`, separado do `order.view` + `order.create` do link,
  porque aceitar pedido de canal promove o pedido e abre comanda.

`order.*` no roteador de realtime agora também invalida `channel-orders`, então
a chamada toca na materialização e não no refetch de 30 segundos.

**Bug corrigido junto:** o filtro de origem na tela de Pedidos mostrava
`orders.toolbar.allOrigins` cru — as chaves tinham caído em
`brain.dashboard.toolbar` (o marcador de indentação casou com o bloco errado).

---

## 11. Itens 5 e 6 (29/07/2026)

Suíte: **1567 unitários · 176 de integração · 279 de contrato do web.**

### Item 5 — baixa de estoque (metade local ✅)

O aceite do pedido de canal agora baixa estoque **pelo mesmo caminho do pedido
de salão** (`consumeOrderItemsAtTiming` com `ON_ORDER_SENT`). Reusar em vez de
escrever uma baixa própria não foi economia: aquele caminho já respeita o momento
configurado na filial e já é idempotente por `stockConsumedAt` mais checagem de
movimento duplicado. Uma segunda regra divergiria da primeira no primeiro ajuste.

Reusar trouxe de graça a **blindagem de disponibilidade** que já existia: quando
o insumo zera, os produtos que dependem dele viram indisponíveis e a tela recebe
`menu.updated`. A metade local de "não vender o que acabou" ficou pronta sem
código novo.

**O gate é a matriz de autoridade**, via `resolveAuthority`, não o flag cru:

- modo espelho → não baixa, mesmo com `ownsStockEffects` ligado;
- `ownsStockEffects` sem `ownsOrderLifecycle` → política incoerente, não baixa;
- política ausente → não baixa. Ausência nunca vira permissão.

Ler `ownsStockEffects` direto reimplementaria essas três regras pela metade.
7 testes unitários e 2 de integração contra a política real gravada no banco.

**A metade que falta** é pausar o item **no iFood** — mesma parede do item 4:
exige permissão de catálogo. Não existe `PAUSE_CATALOG_ITEM` no diário de
comandos porque enfileirar um comando que nenhum adapter reclama seria uma fila
que não anda, disfarçada de recurso.

### Item 6 — diagnóstico e cadastro guiado ✅

`GET /channel-orders/menu-stock-diagnosis` cruza cardápio, ficha técnica,
estoque e publicação em canal. Classificação num módulo puro
(`menu-stock-diagnosis.ts`, 21 testes) porque o que erra caro é dizer que um
produto tem lastro quando não tem — não a consulta.

Decisões que os testes guardam:

- **Ficha vazia conta como ausente.** Uma ficha criada e nunca preenchida não
  baixa nada; tratá-la como rastreada esconderia justo o cadastro pela metade.
- **O mínimo não é seguro.** Chegar no ponto de reposição é `AT_RISK`, não `OK` —
  o mínimo existe para avisar antes do zero.
- **Insumo referenciado que desapareceu conta como acabado.** Assumir que está
  cheio afirmaria lastro sem haver como saber.
- **`AT_RISK` publicado não entra em "sem lastro".** Ainda sai hoje; alarmar
  gastaria a atenção que o caso `OUT` precisa.

Rodado contra o banco real, achou de primeira: **7 dos 8 produtos ativos sem
ficha técnica, e 2 deles publicados no iFood** — Batata Frita e Brownie,
exatamente os que os pedidos de teste usam. Hoje todo pedido do iFood deixa o
estoque intacto.

O **cadastro guiado** abre na própria linha do diagnóstico. Pergunta primeiro se
o produto consome insumo, porque existe produto que legitimamente não baixa
(lata comprada pronta): sem essa saída o operador é empurrado a inventar ficha
falsa para calar o aviso, e o dado fica pior do que estava. Quando responde
"comprado pronto" o fluxo **não grava nada** e diz que o produto vai continuar
aparecendo — hoje não existe como marcar "não rastreado de propósito", e fingir
que salvou seria pior. Ficha vazia também não salva: apagaria o aviso sem
resolver o problema.

### Ainda faltando

**Item 4 — publicar cardápio.** Não iniciado. A escrita depende de permissão de
catálogo no iFood Developer; o modelo de preço por canal, o construtor do payload
e a reconciliação de catálogo não dependem e seguem em aberto.

---

## 12. Item 4 — a parede caiu (29/07/2026)

**A permissão de catálogo já existe.** Verificado pela API, não pela afirmação:
`testConnection` agora sonda o módulo de catálogo separadamente e devolveu
`catalogAccess: GRANTED`, HTTP 200. Autenticar prova que a credencial vale, não
que ela alcança o cardápio — sem essa sonda, a única forma de descobrir que
faltava permissão seria uma publicação falhando no meio.

O `merchantId` configurado já é o UUID (`14b02779…`), não o id numérico de
exibição do portal.

### O que ficou pronto

**Leitura do catálogo do parceiro** (`fetchPartnerCatalog`). É o lado esquerdo de
qualquer comparação: sem saber o que está publicado não há como dizer o que a
publicação vai **mudar**, e publicar sem saber isso é alterar preço na loja do
cliente às cegas. Catálogo real lido: `cbc5c1e0…`, contexto DEFAULT, vazio.

**Planejador de publicação** (`catalog-publication.ts`, 30 testes). Módulo puro
porque publicar cardápio é a operação de integração com maior efeito comercial
direto. Decisões que os testes guardam:

- **`externalCode` recebe o NOSSO id de produto.** É a correção estrutural do
  problema de código instável: o pedido volta já mapeado, e o `productNameKey`
  passa a ser rede de segurança para quem não publicou por aqui.
- **Preço por canal nunca sobrescreve o preço da casa.** Tabela
  `ProductChannelPrice` separada, com FK composta por tenant. Ausência de linha
  = usa o preço da casa; **zero é um preço válido** (brinde), e testar por
  veracidade transformaria zero em "não configurado".
- **Indisponível aqui sobe PAUSADO, não é omitido.** Omitir deixaria o item
  visível no parceiro com o estado antigo.
- **Inativo não vai para o canal.** Cardápio arquivado; publicar ressuscitaria
  item que o restaurante tirou.
- **Órfão é apontado, nunca removido.** Apagar item do parceiro por ausência no
  nosso cardápio faria um produto legítimo desaparecer da loja no primeiro erro
  de mapeamento.
- **Categoria é reusada ignorando caixa e acento.** Criar "Porções" ao lado de
  "PORCOES" duplicaria a seção na loja.

**Escrita no adapter**: `createPartnerCategory`, `publishPartnerItem`
(um item por chamada — o `PUT /items` não é transacional em lote, e uma lista
parcialmente aceita deixaria metade do cardápio publicado sem saber qual
metade), e `patchItemStatus`.

**A metade travada do item 5 destravou junto:** `PAUSE_CATALOG_ITEM` e
`RESUME_CATALOG_ITEM` existem no diário e o adapter os declara como suportados —
`PATCH /items/status` por `externalCode`. A blindagem local que pausa o produto
quando o insumo acaba agora tem para onde propagar.

### Pré-visualização real do cardápio de hoje

4 categorias a criar, 8 itens a criar, 1 subiria pausado (Onion Rings, que está
indisponível aqui), nenhum bloqueio, nenhum órfão.

### O que falta

**Executar a publicação.** Não foi executada, e isso é de projeto, não omissão:
publicação altera a loja do cliente e o próprio plano exige pré-visualização e
confirmação humana. Falta a tela que mostra este preview e o botão que confirma.

---

## 13. Cardápio publicado (29/07/2026)

**8 de 8 itens e 4 categorias no ar** na loja de teste, verificado lendo o
catálogo de volta pelo iFood — não pelo nosso registro.

| item | preço | status |
|---|---|---|
| Cerveja Brahma | 6,00 | AVAILABLE |
| Burger da Casa | 32,00 | AVAILABLE |
| Burger Duplo | 42,00 | AVAILABLE |
| Sanduíche Vegetariano | 28,00 | AVAILABLE |
| Batata Frita | 18,00 | AVAILABLE |
| Brownie | 16,00 | AVAILABLE |
| Petit Gateau | 24,00 | AVAILABLE |
| Onion Rings | 22,00 | **UNAVAILABLE** |

Onion Rings subiu pausado porque está indisponível aqui — a regra funcionou em
produção, não só em teste.

Todo `externalCode` é o nosso id de produto, e os vínculos locais foram
reescritos para apontar para ele (os de Batata Frita e Brownie substituíram o
código sorteado). **Republicar agora reporta 8 UNCHANGED, 0 a criar** — a
idempotência está provada.

### Dois erros do caminho, e o que ficou no código

**`item.productId` e `products[0].id` são obrigatórios e precisam ser UUID.** A
primeira tentativa levou 400 nos 8 itens. Nossos ids já são UUID, então o mesmo
id virou o `id` do produto no iFood — o que torna a republicação idempotente sem
guardar um segundo identificador.

O 400 era **mudo**: o adapter descartava o corpo da resposta, e a API dizia
exatamente qual campo faltava. `describeProviderError` agora extrai o campo
recusado para o diário de comandos. Um erro de payload se corrige lendo a
reclamação; sem ela, cada falha custa uma rodada de diagnóstico.

**`includeItems=true` é camelCase.** `include_items` também responde 200 — e
devolve `items: []` em toda categoria, que é o modo silencioso de estar errado.
Sem o parâmetro certo o plano leria o catálogo como vazio, classificaria tudo
como CREATE e tomaria 409 "already exist" em cada republicação. Foi assim que o
bug apareceu: eu reportei "8/8 publicados" e a leitura de volta mostrou zero.

### Ressalva honesta

O gerador de "pedido de teste" do sandbox usa os produtos fixos dele
(`PRODUTO 1 - NÃO ENTREGAR`), não o cardápio publicado. Então o pedido de teste
continua chegando pelo casamento por nome. O `externalCode` publicado é o que
vale em **produção**, com cardápio real.

---

## 14. Três interruptores desligados (29/07/2026)

Levantado no banco, não de memória. Estes três estão **construídos e desligados
por configuração** — e isso muda o que o sistema faz hoje, independente do código:

| o que | onde | estado | consequência de estar assim |
|---|---|---|---|
| `ownsStockEffects` | `IntegrationAuthorityPolicy` do pedido | **false** | pedido do iFood **não baixa estoque**. O gate está correto: a política diz, com motivo gravado, *"Piloto de homologação iFood: o Restaurant OS assume pedido e comanda; estoque, conta e fiscal seguem fora."* Foi decisão, não esquecimento. |
| `autoMarkProductUnavailableWithoutStock` | `BranchSettings` | **false** | produto **não** vira indisponível sozinho quando o insumo acaba |
| `stockConsumptionTiming` | `BranchSettings` | `ON_ITEM_DELIVERED` | a baixa acontece na entrega do item, não no aceite. O gancho de aceite que foi adicionado só dispara em filial configurada como `ON_ORDER_SENT` — nas outras, o caminho compartilhado do KDS resolve |

**Correção do que eu disse antes:** afirmei que reusar o caminho de estoque
trouxe "de graça" a blindagem de disponibilidade. O caminho está lá e correto,
mas nesta filial a blindagem está desligada — então hoje ela não protege nada.
Ligar é uma linha em Configurações; saber que está desligada é o que importava.

### Ficha técnica do que foi publicado

Dos 8 itens no ar no iFood, **só 1 tem ficha técnica** (Cerveja Brahma). Os
outros 7 vendem sem lastro de estoque. É exactamente o que o diagnóstico do item
6 aponta, e o cadastro guiado resolve — mas ninguém rodou ainda.

### Vínculos depois da publicação

8 vínculos de produto, **nenhum por nome**. A publicação substituiu o casamento
frágil por `externalCode` = nosso id, como projetado. O casamento por nome
continua no código como rede para quem não publicou por aqui.

---

# 15. FECHAMENTO DO PLANO (30/07/2026)

**Os 7 itens estão entregues.** Suíte final: **1647 unitários (248 suítes) ·
176 de integração (29 suítes) · 322 de contrato do web** — verdes. Gate de
escopo por tenant: **OK**, com 29 queries a menos que o ponto de partida.

| # | item | estado | prova |
|---|---|---|---|
| 1 | Origem do pedido | ✅ | migração + histórico reclassificado; selo/filtro/relatório |
| 2 | Aceitar/recusar + tempo real | ✅ | pedido 4959 apareceu sozinho e foi aceito na tela |
| 3 | Mapeamento acionável | ✅ | nome do produto + busca pré-preenchida; vínculo por nome |
| 4 | Publicar cardápio | ✅ | 8/8 no ar, verificado lendo DO iFood; tela com preview+confirmação |
| 5 | Disponibilidade + baixa de estoque | ✅ | baixa via matriz de autoridade; ciclo pausar→retomar provado no iFood real |
| 6 | Diagnóstico cardápio × estoque + cadastro guiado | ✅ | achou 7/8 sem ficha na primeira rodada real |
| 7 | Relatórios por canal | ✅ | aba Canais; 11 testes cobrindo os casos que enganam |

## A tela de publicação (2.2 + 2.4, concluídas por último)

Construída com pipeline de 55 agentes: 2 de especificação, 2 de implementação em
arquivos disjuntos, 1 de contrato, 4 lentes adversariais, ~30 refutadores
independentes (um por achado) e 1 de correção. Cada defeito só virou correção
depois de sobreviver a uma tentativa independente de refutação.

**Backend** (`catalog-publication.service.ts` + controller):
- `preview` só lê — nem categoria cria. Devolve o plano com **fingerprint**
  (SHA-256 do conjunto ordenado de decisões).
- `publish` exige `confirm === publicId` + motivo (12–500) + **o fingerprint do
  preview** — a terceira tranca: prova O QUE foi confirmado, não só quem e por
  quê. Replaneja DENTRO da lease e recusa 409 se o cardápio ou o catálogo
  mudaram entre o preview e o clique.
- Exclusividade por lease durável (não advisory lock: publicar faz N chamadas de
  rede e travar transação por elas seria pior). Segunda publicação simultânea → 409.
- Resultado **por item** (`PUBLISHED/UNCHANGED/REJECTED/RETRYABLE/UNKNOWN/SKIPPED`
  com motivo de pulo), 200 mesmo em falha parcial — 4xx só em pré-voo, porque um
  5xx no meio jogaria fora o relatório do que JÁ subiu. AuditLog gravado dentro
  da lease, antes do return: é a cópia que sobrevive a um socket que caiu.
- `RETRYABLE` ≠ `UNKNOWN` de propósito: transitório = o parceiro NÃO processou;
  desconhecido = pode ter processado e a resposta se perdeu.
- Vínculo `IntegrationMapping` garantido também para `UNCHANGED` (publicação
  anterior pode ser de antes desta etapa existir), com `FOR UPDATE` na revisão
  da conexão.

**Tela** (`CatalogPublicationPanel` no Centro de Integrações):
- O impacto vem antes do botão: resumo, item por item com ação/preço/**variação
  com sinal**, origem do preço (canal vs casa), quem sobe pausado, órfãos com
  texto explícito de que NÃO são removidos, impedimentos por código de máquina
  traduzido na tela.
- Gate de confirmação no padrão do repo (digitar o publicId + motivo) e
  expiração do plano em 5 minutos.
- Query do preview em raiz própria (`integration-catalog-preview`), fora de
  `["integrations"]` — herdar a raiz faria cada invalidate do painel disparar
  OAuth + paginação no iFood → 429. Há teste que trava isso.
- 92 chaves i18n nos dois catálogos, namespace verificado mecanicamente.

**Defeitos que a revisão adversarial pegou antes de você** (amostra):
- **Cliente chamava rotas que não existiam** (`/integrations/.../catalog/...` vs
  `/catalog-publication/...`) — a tela quebraria no primeiro clique.
- **Cliente omitia o `planFingerprint`** que o DTO exige — todo publish daria 400.
- Tipos do cliente divergentes do que o serviço devolve (preview e resultado).
- `fetchPartnerCatalog` não checava o status da resposta de categorias — um 429
  viraria "catálogo vazio", e o plano criaria tudo de novo.
- Três pares de cor abaixo de AA no tema claro.
- TTL "5 minutos" escrito à mão nas traduções em vez de interpolado da regra.
- **Trava de complementos obrigatórios** (`REQUIRED_MODIFIER_GROUPS`): produto
  com grupo obrigatório não publica, porque o payload ainda sobe `optionGroups:
  []` e o cliente pediria um burger sem escolher o ponto da carne.

## A trava pegou um erro real no mesmo dia

A publicação manual da manhã subiu **Burger da Casa** e **Burger Duplo** — ambos
com "Ponto da carne" obrigatório — sem os complementos. No iFood dava para pedir
sem escolher o ponto. **Os dois foram pausados no parceiro** (confirmado lendo de
volta: `UNAVAILABLE`) até existir publicação de complementos. O preview os
mostra como órfãos + impedimento, que é o estado honesto.

## O PATCH de disponibilidade, corrigido contra a API real

O endpoint exige `{itemId, status}` **singular**, com o id do item NO PARCEIRO —
não aceita `externalCode` (400 "PatchItemStatusDto is not valid"). O adapter
agora resolve nosso id → itemId lendo o catálogo (não por coluna local, que
apodreceria na primeira recriação do item lá), é idempotente (estado já vigente
= SUCCESS sem PATCH) e carrega o motivo do parceiro no erro. Ciclo completo
provado contra o iFood real: pausar → `UNAVAILABLE` → retomar → `AVAILABLE` →
repetição → SUCCESS.

## O que fica registrado como próximo (fora deste plano)

- **Publicação de complementos** (`optionGroups`) — destrava os dois burgers.
- Remoção assistida de órfãos (o plano aponta; remover é decisão separada).
- Ligar os interruptores da seção 14 quando a operação quiser:
  `ownsStockEffects`, `autoMarkProductUnavailableWithoutStock`.
- Rotação do `clientSecret` do iFood (passou por chat/imagem) e homologação
  para produção.

---

# 16. COM LOUVOR — os asteriscos removidos (30/07/2026)

Os três pontos que impediam o "com louvor" da seção 15 foram fechados. Suíte
final: **1697 unitários · 176 integração · 330 contrato · gate de tenant OK.**

## Complementos publicados (a lacuna do 2.2)

Formato conquistado empiricamente contra a API real (três tentativas, o 400
ensinou cada passo):

- `optionGroups` exigem **`optionIds`** — sem eles: *"Options provided in
  payload but no optionGroups have optionIds"*;
- cada opção é também um **produto** (uma entrada em `products` por opção);
- o produto principal referencia os grupos com `{id, min, max, sequence}`;
- ids nossos como `id` E `externalCode` em grupo e opção — republicação
  idempotente pela mesma estratégia dos itens.

Regras que os testes guardam: opção inativa não sobe ("Costela desfiada" ficou
de fora, provado); grupo obrigatório sem opção ativa vira o blocker novo
`REQUIRED_GROUP_WITHOUT_OPTIONS` (com o nome do grupo, para o operador achar);
`min = max(1, minSelected)` no obrigatório; o blocker antigo
`REQUIRED_MODIFIER_GROUPS` **deixou de existir** — publicar o grupo é a
solução, não o aviso.

**Achado de sondagem que valia dinheiro:** a listagem `includeItems=true`
**reindexa `sequence`** numa ordem diferente do detalhe do item (provado com o
mesmo item nas duas leituras). `sequence` ficou fora da comparação de UNCHANGED
— compará-lo faria todo item com grupos virar UPDATE eterno.

## Foto publicada (a outra lacuna do 2.2)

- Upload: `POST .../image/upload` com `{image: "data:image/png;base64,..."}` →
  201 `{imagePath}`. Sem o prefixo data-URI: 400 `NotABase64`.
- `products[0].imagePath` no PUT → o GET devolve a URL de CDN completa.
- Pipeline: `imageUrl` local → download → sha256 → upload → cache do caminho em
  `IntegrationMapping.metadata.image` (mesma foto não sobe duas vezes).
- **Foto é acessório, preço é essencial**: falha de upload vira `photoWarning`
  por item — o item publica, o aviso aparece, nada é derrubado.
- Nenhum produto local tem foto ainda; o encanamento foi provado com um PNG
  sintético na Cerveja (imagePath aceito e lido de volta da CDN).

## O `publish()` teve sua primeira execução real

Pelo serviço, com fingerprint + lease + replanejamento: `{published: 1
(Burger Duplo, com os 2 grupos), unchanged: 7, rejected: 0, mappingsWritten: 8}`.

## Estado verificado no iFood (lido de lá)

| item | status | grupos |
|---|---|---|
| Burger da Casa | AVAILABLE | Ponto da carne (1-1) + Adicionais (0-3) |
| Burger Duplo | AVAILABLE | Ponto da carne (1-1) + Adicionais (0-3) |
| Onion Rings | UNAVAILABLE | — (indisponível aqui, correto) |
| demais 5 | AVAILABLE | — |

Segundo preview: **8/8 UNCHANGED, 0 órfãos, 0 impedimentos, publishable:
false**. O botão de publicar deixou de estar refém dos burgers — não há mais
nada travando.

## Revisão adversarial da rodada (22 agentes)

8 defeitos únicos confirmados após refutação independente — quase todos
contratos de fio entre tela e servidor (`photoWarning` vs `imageWarning`,
contagens de grupos que o servidor não enviava, `groupName` ausente no tipo do
cliente, colisão de linhas de blocker) — todos corrigidos com teste que falharia
sem a correção. Dois achados de fundo: timeout ausente no download de imagem e
categoria fora do orçamento de deadline, ambos fechados.

## O que segue sendo de fora (parede externa, listado por honestidade)

- Rotação do `clientSecret` (passou por chat) e homologação para produção.
- Interruptores da seção 14 (`ownsStockEffects`, blindagem de disponibilidade)
  — desligados por decisão, uma linha para ligar.
- Fichas técnicas dos 7 produtos — o cadastro guiado espera uso.
- Fotos reais dos produtos — o encanamento espera a primeira foto.

---

# 17. Entrega roteada — a dívida da tarefa #17 paga (30/07/2026)

**Correção de honestidade primeiro:** o Bloco 1 dizia *"aceitar → … cria a
entrega"* e essa metade tinha ficado aberta atrás do problema da coordenada —
e passou indevidamente pelo fechamento das seções 15/16. Está paga.

**Agora o aceite de um pedido de entrega do iFood cria a `DeliveryOrder`** — o
pedido entra na Central de Rotas & Entregas com pino no mapa, elegível a rota,
entregador e otimização, como o pedido do link público.

Decisões que os 9 testes novos guardam (7 unitários + 2 contra Postgres real):

- **Entregador do parceiro fica fora da rota.** `deliveredBy: IFOOD` = motoboy
  deles; nenhuma concorrente roteia entregador alheio. `deliveredBy` ausente
  conta como entrega própria — pular por falta de campo perderia a rota em
  silêncio (o caso ruim); uma rota a mais o operador vê e ignora.
- **Coordenada: payload primeiro, geocodificação como rede.** Produção manda
  lat/lng real; o sandbox manda `0,0`, que é descartado (Golfo da Guiné). Sem
  coordenada, o endereço passa pelo MESMO `AddressSearchService` do link
  público — um segundo geocodificador divergiria no primeiro endereço ambíguo.
- **Geocodificação roda FORA da transação** (rede não segura lock) e **a
  entrega é criada DENTRO dela**, como no link: o caso ruim do contrário é
  comida na cozinha e nada na Central, que ninguém descobre até o cliente ligar.
- **Falha de geocodificação não derruba o aceite.** A cozinha vem primeiro; a
  rota é consequência. Cada não-criação vai à auditoria com motivo nomeado
  (`PARTNER_LOGISTICS`, `NO_ADDRESS`, `NO_COORDINATES`…) — "não criou rota" sem
  motivo vira chamado de suporte sem resposta.
- **Mesmo extrator da materialização** (`extractChannelDelivery`, agora puro e
  exportado): dois parsers fariam o endereço aparecer de um jeito na nota e de
  outro na rota.

Suíte: **1704 unitários · 178 integração · gate de tenant OK.** API no ar com o
código novo.

**Ressalva do sandbox:** o gerador de teste manda endereço fictício ("Rua
TESTE, 999999") — a geocodificação real pode não achá-lo, e nesse caso o aceite
segue sem rota, com o motivo na auditoria. Em produção o iFood manda a
coordenada real no payload e a rota nasce sem geocodificar.

---

# 18. Financeiro do canal — bruto, taxa do iFood e líquido em TUDO (31/07/2026)

**O pedido:** *"tudo que for feito pelo iFood também na conta precisa ir para o
relatório com a logo do que for do iFood, explicando exatamente o que foi do
iFood e quanto o iFood pegou de taxa"*.

**A parede encontrada primeiro:** o módulo financeiro do iFood responde **404
no sandbox** (4 endpoints sondados). A comissão REAL não vem pela API hoje.
Decisão honesta: a comissão é uma **estimativa configurável por conexão**
(`config.commissionBps`, 0–50%, editável na tela da conexão) e a tela diz
isso com todas as letras — nunca finge ser o extrato do iFood.

## O modelo: congelado por pedido, nunca recalculado em silêncio

Seis colunas novas em `ChannelOrderLink`: `grossCents`, `deliveryFeeCents`,
`commissionCents`, `commissionBpsApplied`, `netCents`, `prepaid` — todas
anuláveis. O financeiro é **congelado na materialização** com a configuração
daquele momento; mudar a comissão depois vale só para os próximos pedidos.
Reescrever o passado exige o caminho explícito e auditável:
`scripts/backfill-channel-finance.mjs` (idempotente, importa a fórmula do
`dist/` — o MESMO código da sincronização; um segundo parser divergiria).

Regras que os testes prendem:

- **Null nunca vira zero.** Comissão não configurada = `commissionCents: null`
  = "—" na tela, nunca R$ 0,00. `Number(null) === 0` era um defeito real no
  `cents()` do adapter — pego pela revisão, corrigido. Zero informado é zero.
- **`deliveredBy: IFOOD` subtrai a taxa de entrega do líquido** (o motoboy é
  deles); entrega própria não subtrai.
- Pedido sem total informado fica FORA do bruto e é contado
  (`ordersWithoutTotal`) — somar ausência como zero mentiria para baixo.

## O relatório (aba Canais)

Cada linha de canal ganha o bloco `finance` (aninhado, anulável): Bruto,
Taxa iFood, Taxa entrega, Líquido — com **chip vermelho do iFood**
(`#ea1d2c`, o único literal permitido pelo contrato de tela), nota permanente
de estimativa e aviso `role="alert"` com o caminho ("configure a comissão na
conexão") quando `ordersWithoutCommission > 0`. Balcão e link público têm
`finance: null` — não são canal, e a tela mostra traço, não zero.

## Os dois críticos que a revisão adversarial pegou (14 agentes, 8 defeitos)

1. **Contrato achatado vs aninhado**: o front lia `c.grossCents` onde o
   backend manda `c.finance.grossCents` — a aba renderizaria lixo. O teste de
   contrato novo **cruza a fronteira**: lê o `reports.service.ts` do backend e
   o tipo do front no mesmo teste, e proíbe a leitura achatada.
2. **Salvar a comissão apagava a conexão**: o PATCH de config **substituía** o
   JSON inteiro — gravar `{commissionBps}` teria apagado `merchantId` e
   derrubado o polling. Agora o servidor **mescla** (`null` explícito remove a
   chave), `commissionBps` é parâmetro operacional (não muda a identidade da
   fonte — editar estimativa não pode rebaixar a conexão a DRAFT), e o
   `config` voltou a ser devolvido no GET e no PATCH (sem segredos — segredo
   inline é barrado na escrita).

## Prova de runtime (código do dist, banco real, 31/07)

- Backfill: `38 vínculos: 38 atualizados` → 2ª execução `0 atualizados, 38 já
  corretos` (idempotente).
- `channels()` do dist com comissão de demonstração de 12%: **IFOOD 10 pedidos
  → Bruto R$ 270,00 · Taxa iFood R$ 32,40 (12% exatos) · Taxa entrega
  R$ 45,00 · Líquido R$ 237,60**; PUBLIC_LINK e INTERNAL com `finance: null`.
- Suíte: **1732 API · 340 web · typecheck ×2 · gate de tenant OK.** Migrações
  aplicadas (`channel_order_link_finance`, `commission_bps_operational_config`).

**Nota do 12%:** é valor de DEMONSTRAÇÃO no sandbox (plano básico do iFood).
O real se ajusta em Integrações → conexão iFood → "Comissão do canal (%)" —
e vale para os pedidos seguintes; para reprocessar o histórico, o backfill.

## Também nesta rodada: estações corrigidas (o "brownie no bar")

Não era defeito da integração — os `kitchenStationId` dos produtos estavam
invertidos no CADASTRO. Corrigido por dado (7 comidas → Cozinha, Cerveja
Brahma → Bar). Higiene de cadastro, listada aqui para não virar lenda de bug.

---

# 19. Coleta, motoboy e taxas de verdade — pronto para produção (31/07/2026)

**As perguntas que abriram a rodada:** *"entregas no iFood têm código — tem
para o motoboy que chega pegar do restaurante? estava no plano?"* e *"é para
ter os dados certos de quanto o iFood pega"*. Resposta honesta primeiro: **não
estava no plano** — a seção 17 criou a entrega e a rota, mas código de coleta
e identidade do entregador ficaram de fora. Agora estão dentro, com pesquisa
oficial e implementação verificada.

## O que a pesquisa oficial confirmou (developer.ifood.com.br + páginas de parceiros)

- **Código de coleta (`delivery.pickupCode`) existe** — é o código que o
  ENTREGADOR informa ao restaurante na coleta; o restaurante confere. Validação
  remota `POST /orders/{id}/validatePickupCode` (só logística iFood, quando
  habilitada; handshake por evento com tipo VISUAL ou CODE).
- **Existe também o código da PORTA** (fluxo separado): confirmação de entrega
  com o localizador de 8 dígitos (`customer.phone.localizer`) + código de 4
  dígitos do cliente — `POST /orders/{id}/verifyDeliveryCode`; após sucesso o
  próprio iFood conclui o pedido. Vale para a NOSSA frota entregando pedido do
  iFood (e blinda contra "pedido não entregue").
- **Motoboy do iFood**: evento `ASSIGN_DRIVER` traz nome, foto e veículo (sem
  telefone/placa); tracking `GET /orders/{id}/tracking` dá posição + ETA
  (1 req/30s; 404 antes de alocar). Sandbox não mobiliza entregador físico —
  eventos DELIVERY e tracking só se provam em produção (parede externa).
- **Taxas oficiais vigentes**: Básico 12% · Entrega 23% · Flex 12%/23% por
  pedido · + 3,2% de pagamento online (só pedido pago no app). E a doc oficial
  diz que VARIAM por contrato/região — presets editáveis, nunca constante fixa.
- **Comissão REAL por pedido existe em produção**: módulo Financial v3
  (`financial-events`: `ORDER_COMMISSION` com percentual e base, no mesmo dia).
  Exige homologação própria (CNPJ). O 404 do sandbox é DOCUMENTADO como
  esperado ("ainda não é possível testar Financial com pedidos de teste").

## O que foi implementado (workflow de 29 agentes; 13 defeitos únicos corrigidos pós-revisão)

- **Coleta e porta na tela**: o painel do pedido de canal ganhou o bloco
  "Logística do canal": código de coleta em destaque, localizador do cliente,
  conferência do código do entregador (local sempre; parceiro quando o
  handshake exigir), confirmação de entrega com o código do cliente (frota
  própria, permissão `delivery.deliver`), entregador do iFood (nome/veículo/
  foto) e timeline dos eventos DELIVERY. Congelados no `ChannelOrderLink`
  (backfill preencheu os 38 pedidos existentes a partir dos espelhos).
- **Ponte de eventos DELIVERY**: o polling agora carrega `fullCode`+`metadata`;
  os 13 fullCodes confirmados entram na timeline do vínculo (dedupe, teto 50),
  `ASSIGN_DRIVER` grava o motoboy, `DEALLOCATED` o limpa, e nada disso muda
  status de pedido. `order.updated` pós-commit mantém a tela viva.
- **Bônus da revisão adversarial**: status terminal do parceiro (CON/CAN)
  agora reflete no pedido local (concluído/cancelado idempotente); e eventos
  além do corte de limit não são mais ack-ados sem processar (perda silenciosa).
- **Logística reversa CONFIRMADA no sandbox**: nossa frota entregando pedido
  do iFood reporta ao app do cliente — `POST /logistics/v1.0/orders/{id}/
  assignDriver` (202 provado ao vivo), `goingToDestination`, `arrivedAtDestination`,
  enfileirados pelo diário de comandos a partir das transições da Central de
  Rotas (idempotente por transição). O cliente vê o entregador no app do iFood
  — paridade real com concorrente.
- **Taxas v2**: config da conexão ganhou `commissionBpsIfoodDelivery` e
  `paymentFeeBps`; painel virou "Taxas do canal" com presets dos planos
  oficiais (Básico/Entrega/Flex/personalizado), tudo editável, com aviso de que
  o valor do contrato mora no Portal do Parceiro. Fórmula v2 congelada por
  pedido: comissão por quem entrega + 3,2% só em pedido pré-pago + entrega
  descontada só quando o iFood entrega. Null nunca vira zero.
- **Conciliação com o REAL (produção)**: job diário consome `financial-events`
  (janela de 30 dias), sobrescreve estimativa com `ORDER_COMMISSION` +
  `PAYMENT_TRANSACTION_FEE` + `DELIVERY_FEE_IFOOD` reais e marca
  `financeSource='PARTNER'` (nunca regride; líquido recalculado pela fórmula da
  casa, não pela soma do repasse). No sandbox degrada com honestidade
  (`FINANCIAL_UNAVAILABLE` = execução pulada com motivo). Relatório mostra
  "conciliados" e mantém a nota de estimativa enquanto não houver dado real.

## Prova de runtime (dist + banco real, 31/07)

- Backfill: 38 vínculos com pickupCode/localizador/deliveredBy + financeiro v2
  (ex.: R$ 27,00 → comissão R$ 3,24 + pagamento R$ 0,86 → líquido R$ 22,90).
- `channels()`: IFOOD Bruto R$ 270,00 · Comissão R$ 32,40 · Taxa pagamento
  R$ 7,74 · Entrega R$ 45,00 · Líquido R$ 206,10 · conciliados=0 (correto).
- Vínculo real: pickupCode `1477`, localizador `34085318`, bps aplicados
  auditáveis, `financeSource='ESTIMATE'`.
- Suíte: **1825 API · 354 web · typecheck ×2 · gate de tenant OK.**

## Paredes externas (por honestidade, para produção)

1. **Homologação do módulo Financial** (CNPJ + formulário + revisão do iFood) —
   sem ela a conciliação real não liga; o sistema já está pronto para o dia em
   que ligar.
2. Eventos DELIVERY/tracking/handshake de coleta só se provam com pedido real
   e entregador físico — validar na primeira semana de produção.
3. As taxas de demonstração (12%/23%/3,2%) devem ser trocadas pelas do CONTRATO
   (Portal do Parceiro → Financeiro) na tela de Taxas do canal.
4. Continuam: rotação do clientSecret, homologação Order/Logistics, fichas
   técnicas e fotos reais.

---

# 20. Régua nas concorrentes — o mapa honesto do que falta (31/07/2026)

Pesquisa em 3 lentes (módulos oficiais do iFood; o que Saipos/Anota AI/Consumer/
Colibri/Teknisa/Cardápio Web/Delivery Direto/Goomer/Hubster/MarketUP documentam;
checklist de homologação 2026). Fontes no histórico da sessão.

## Onde estamos NA FRENTE do mercado pesquisado

- **Catálogo**: criamos itens via API com foto+complementos+pausa por item.
  Saipos (2026) edita sem criar/excluir; Consumer declara NÃO propagar
  esgotamento; só a Hubster tem gestor comparável.
- **Financeiro**: estimativa congelada por pedido + conciliação Financial v3
  pronta — NENHUMA concorrente pesquisada documenta conciliação iFood nativa.
- **Logística**: tracking do motoboy + código de coleta + reporte da frota
  própria ao app do cliente — Consumer declara não ter tracking; reporte de
  entrega própria só a Saipos tangencia.
- **Aceite com contexto** (estoque, estação, rota, alarme) e realtime.

## Mesa do mercado que AINDA NÃO TEMOS (toda concorrente relevante tem)

1. **Pausar/fechar a LOJA pelo sistema** (Merchant: interruptions/status) —
   Saipos, Consumer, MarketUP, Hubster têm; nós não. Inclui horários
   (opening-hours) como diferencial (nem a Saipos tem).
2. **Aceite automático configurável + impressão automática** da comanda do
   canal — padrão em Saipos/Anota/Consumer/Cardápio Web.
3. **Recusa que CHEGA ao iFood** — hoje nossa recusa é só local (decisão
   antiga documentada). Concorrentes fazem parcial; e é OBRIGATÓRIO na
   homologação (abaixo).

## Obrigatórios de HOMOLOGAÇÃO que faltam (sem isso não há produção)

1. **Cancelamento com motivos dinâmicos**: GET cancellationReasons (lista
   dinâmica, hardcode reprova) → POST requestCancellation → refletir
   CANCELLED/CANCELLATION_REQUEST_FAILED.
2. **Plataforma de Negociação (handshake)**: HANDSHAKE_DISPUTE →
   accept/reject/alternative com prazo (expiresAt) + HANDSHAKE_SETTLEMENT.
3. **Pedidos AGENDADOS** (orderTiming SCHEDULED): confirmar em 8min do
   preparationStartDateTime, nunca antecipar preparo, startPreparation na hora.
4. **readyToPickup** para TAKEOUT (obrigatório) e aviso de pronto no DELIVERY.
5. **Sincronização de status não-terminal**: pedido confirmado no Gestor de
   Pedidos do iFood precisa sair da nossa fila de aceite (hoje só CON/CAN
   refletem).
6. Exibição obrigatória: bandeira do cartão, troco, patrocinador do cupom,
   CPF/CNPJ na nota — conferir cobertura das telas.

## Diferenciais em aberto (a API tem, NINGUÉM entrega)

- **Avaliações**: módulo Review (ler + responder) — lacuna geral do mercado.
- **Sob Demanda/Entrega Fácil**: chamar motoboy do iFood para pedidos do NOSSO
  link público (Anota/Goomer/Delivery Direto vendem isso como módulo pago).
- **Widget oficial** embutido (chat com cliente) — Saipos/Cardápio Web fazem.

## Resumo executivo

Profundidade: acima da régua. Largura: faltam **3 itens de mesa**, **6 de
homologação** (parcialmente sobrepostos) e **3 diferenciais**. Nada disso
depende de credencial de produção para ser construído e testado no sandbox —
exceto validar handshake de disputa com pedido real.

---

# 21. Plano "Teto do iFood" — tudo que o concorrente tem, e além (31/07/2026)

Decisão do dono: *"temos que ter tudo que o concorrente tem, e bater no teto do
iFood integrando tudo, e aprimorar ainda mais"*. 12 frentes em 3 ondas.
Regra de execução de sempre: cada onda só fecha com prova (teste + sonda no
sandbox quando existir), revisão adversarial e honestidade sobre o que só se
valida em produção.

## Onda 1 — Homologação (obrigatórios; sem isso não há produção) — ✅ ENTREGUE 31/07 (§22)

1. **Cancelamento com motivos dinâmicos.** GET /orders/{id}/cancellationReasons
   (lista dinâmica — hardcode reprova) → recusa/cancelamento na UI escolhe o
   motivo → POST requestCancellation via diário (retry) → refletir CANCELLED /
   CANCELLATION_REQUEST_FAILED. A recusa local passa a SEMPRE tentar o
   cancelamento no parceiro.
2. **Plataforma de Negociação (handshake).** Eventos HANDSHAKE_DISPUTE /
   HANDSHAKE_SETTLEMENT; modelo ChannelOrderDispute; responder
   accept/reject/alternative (REFUND, ADDITIONAL_TIME) dentro do expiresAt;
   evidências (cancellationEvidences); tela com prazo ao vivo + alarme.
3. **Pedidos agendados.** orderTiming SCHEDULED + deliveryDateTimeStart +
   preparationStartDateTime capturados e congelados; chip "AGENDADO" na fila;
   nunca abrir cozinha antes da hora; alarme no preparationStart.
4. **readyToPickup.** Comando novo (obrigatório TAKEOUT; sinal de pronto no
   DELIVERY do iFood); disparo pelo passe do KDS/painel.
5. **Sincronização de status não-terminal.** CFM vindo do Gestor de Pedidos
   tira o pedido da nossa fila (aceite idempotente sem re-confirmar no
   parceiro); DSP reflete despacho.
6. **Exibição obrigatória.** Bandeira do cartão, troco, patrocinador do
   cupom/benefício (iFood × Loja), CPF/CNPJ na nota, observações — capturados
   no payload canônico e exibidos na fila/painel.

## Onda 2 — Mesa do mercado

7. **Módulo Merchant.** Painel "Loja no iFood": status ao vivo com validações
   explicáveis (is-connected, opening-hours…), pausar/reabrir com motivo e
   duração (interruptions), horários (opening-hours GET/PUT — nem a Saipos tem).
8. **Aceite automático + impressão automática.** Config por conexão (com
   salvaguardas: mapeamento completo/estoque); comanda imprime no aceite.

## Onda 3 — Diferenciais (a API tem, ninguém entrega)

9. **Avaliações (Review).** Ler + responder de dentro do sistema.
10. **Sob Demanda (Shipping).** Chamar motoboy do iFood para pedidos do NOSSO
    link público: cotação → requestDriver → eventos REQUEST_DRIVER_* →
    cancelRequestDriver → trackingUrl para o cliente.
11. **Webhook com assinatura HMAC** (alternativa ao polling; exige URL pública
    — produção) + verificação x-IFood-Signature.
12. **Widget oficial** (chat/notificações) embutido, se o Portal liberar a
    configuração — degradação honesta se não.

Paredes conhecidas: disputa real e Sob Demanda podem não disparar no sandbox
(validação final em produção); webhook exige URL pública; Review no sandbox é
incógnita — tudo com estado honesto na tela.

---

# 22. Onda 1 entregue — homologação coberta (31/07/2026)

29 agentes; 22 achados → 16 defeitos únicos corrigidos com teste. Sondas na API
real do sandbox fixaram os contratos que a doc não mostra:

- **Cancelamento**: `requestCancellation` EXIGE `cancellationCode` (400 sem);
  `cancellationReasons` responde **204** (lista vazia legítima) fora da janela;
  recusa local agora SEMPRE enfileira o cancelamento no parceiro com motivo
  escolhido de lista DINÂMICA (hardcode reprovaria).
- **Disputa (Plataforma de Negociação)**: rota real de contraproposta é
  `POST /disputes/{id}/alternatives/{alternativeId}` (`/alternative` NÃO
  existe — 404); REJECT exige `reason` no body; ACCEPT aceita `{}`;
  ADDITIONAL_TIME exige `{type, metadata}`, REFUND exige também `amount`;
  alternativas vêm em `metadata.alternatives[]` do HANDSHAKE_DISPUTE.
  Modelo ChannelOrderDispute + card com prazo regressivo + realtime
  `channel.dispute`; disputa vencida vira EXPIRED e não é acionável.
- **Agendados**: `preparationStartDateTime` vem MESMO em IMMEDIATE (== created)
  — só SCHEDULED trava cozinha; aceite de agendado grava SENT sem comanda e o
  tick idempotente abre na hora certa; chip AGENDADO na fila e painel.
- **readyToPickup**: 202 provado; comando novo; obrigatório TAKEOUT, aviso de
  pronto no DELIVERY.
- **Sync não-terminal**: CFM do Gestor de Pedidos promove a fila local pelo
  MESMO pipeline do aceite (sem re-confirmar no parceiro; ator PARTNER_SYNC);
  DSP reflete despacho na entrega.
- **Exibição obrigatória**: bandeira, troco, CPF/CNPJ, benefícios com
  patrocinador (iFood × Loja, rateio por sponsorshipValues, zero preservado)
  congelados no vínculo e exibidos.
- Correções de fundo da revisão: comando IN_FLIGHT sem lease ganhou reaper;
  autoridade `mayCreateKitchenTickets` agora vale no aceite; prepaid tri-estado
  restaurado; canal TAKEOUT do pedido respeitado (não mais DELIVERY fixo).

Validação independente: **1925 API (252 suites) · 368 web · typecheck ×2 ·
gate de tenant OK**; migration `homologation_wave1` aplicada; backfill
estendido idempotente (38 vínculos); API no ar do dist novo.

---

# 23. Onda 2 entregue — mesa do mercado coberta (31/07/2026)

**Nota de execução honesta:** o workflow da Onda 2 foi interrompido no meio pelo
limite de uso do modelo, com os três implementadores já tendo escrito em disco e
a revisão adversarial nunca tendo rodado. O trabalho parcial foi auditado à mão,
completado e validado — está registrado aqui porque a próxima onda precisa saber
que esta não teve o mesmo crivo de 29 agentes das anteriores.

## Painel "Loja no iFood" (módulo Merchant) — completo

- **Status por operação** (entrega/retirada/salão) com as validações do parceiro
  traduzidas para linguagem de dono: "Sistema conectado ao iFood", "Dentro do
  horário", "Cardápio publicado e ativo", "Repasse liberado"… Cache de 30s por
  conexão (chave `tenant:conexão`), escrita nunca cacheada.
- **Pausar a loja** em dois cliques: presets 30min/1h/2h/4h + motivo
  obrigatório. A tela manda DURAÇÃO, o servidor monta a janela — relógio de
  caixa errado não vira pausa recusada. Sobreposição vira 409 próprio com
  "reabrir a atual"; pausa aplicada pelo iFood (`reopenable:false`) é exibida
  como não-reabrível, sem prometer o que a API não faz.
- **Horários**: editor dos 7 dias que SEMPRE envia a semana inteira. O PUT do
  iFood substitui tudo — dia omitido fecha a loja naquele dia. A validação roda
  no servidor (dia válido, HH:MM:SS, duração 1..1440, turnos sem sobreposição) e
  a auditoria nomeia os dias que ficaram fechados. Nem a Saipos edita horário
  pelo sistema.

## Aceite automático — com o aviso honesto

Toggle por conexão (`config.autoAcceptOrders`). O gancho roda PÓS-commit, depois
da promoção por CFM (pedido já confirmado no Gestor de Pedidos não gera eco) e
antes do drain (o ACCEPT_ORDER sai no mesmo ciclo — o SLA de 8min é o que está
em jogo). Reusa o pipeline inteiro: comanda só na hora certa em agendado,
estoque e comanda respeitando a matriz de autoridade, rota criada, corrida com
o aceite humano resolvida por `updateMany` condicionado (conflito silencioso).
Recusa automática não existe: recusar é decisão humana.

## Impressão automática — a decisão de NÃO duplicar

O sistema **já imprime sozinho** a comanda do pedido: configuração de filial
`autoPrintKitchenOnOrderSent` / `autoPrintBarOnOrderSent`, aplicada nos cartões
de produção e do KDS. Pedido de canal aceito abre comanda e imprime por ali. Um
segundo gatilho na central de pedidos imprimiria a MESMA comanda duas vezes —
papel gasto e cozinha produzindo em dobro. O contrato
`channel-merchant-contract.test.mjs` agora prende essa decisão: a central de
pedidos não pode ganhar `window.print()` nem `autoOpen`.

## Validação

**1965 API (253 suites) · 375 web · typecheck ×2 · gate de tenant OK.** Dois
defeitos de compilação deixados pela interrupção foram corrigidos (interface sem
index signature barrando o Json da auditoria; `Object.fromEntries` que não
garantia os 7 dias do rascunho). i18n dos dois catálogos completo e verificado
por árvore (68 chaves), não por regex de folha. As 6 rotas do Merchant
respondendo na API no ar.

---

# 23. Ondas 2 e 3 entregues — plano do Teto fechado (01/08/2026)

124 agentes em 4 workflows (29 + 29 + 40 + 26), cada defeito só aceito depois
de refutação independente. As sondas contra a loja de teste real derrubaram
suposições que a documentação não conta — estão listadas porque cada uma
custaria horas a quem repetir o caminho.

## Onda 2 — mesa do mercado (29 agentes, 22 defeitos)

**Frente 7 — módulo Merchant.** Painel "Loja no iFood": status por operação com
as validações explicadas em português (`is-connected`, `opening-hours`…),
pausar/reabrir com motivo e duração, editor de horários da semana.

Três descobertas da sonda ao vivo:
1. **As datas vêm em UTC SEM o `Z`.** Pausa criada às 22:25Z voltava como
   `...T22:25:05.452` e `new Date()` lia como hora LOCAL — janela 3h adiantada
   e pausa vencida contada como ativa. O adapter normaliza para `...Z`.
2. **A lista NÃO é de "pausas ativas" e é eventualmente consistente** (~5-6s
   para aparecer, 5-15s para sumir; pausa encerrada há 1h50 ainda listada) —
   a tela filtra por `end > agora` em vez de confiar na lista.
3. **O status NÃO reflete pausa ativa** (`state=OK` por 102s com pausa nossa
   em vigor) — "pausada" sai da lista de interruptions, nunca do status.

**Frente 8 — aceite automático + impressão automática.** Aceite por conexão
(com o aviso do SLA de 8min e da penalidade); impressão por DISPOSITIVO
(quem imprime é o navegador do caixa), com dedupe entre abas e marca de
"imprimo desde quando" — carimbar tudo na montagem apagava comanda que
entrava no intervalo.

## Onda 3 — diferenciais (40 + 26 agentes, 22 defeitos)

**Frente 9 — Avaliações.** `/review/v1.0` está MORTA (410 Gone); a real é
**v2.0**. Resposta é `{text}` com **10 a 300 caracteres** (o validador diz
"reply" mas lê `text` — engana quem confia na mensagem). Paginação é
`pageSize` + `addCount=true`; mandar `size` devolve páginas de 10 e **pula
avaliações**. Janela máxima de 90 dias. Painel lê, filtra não respondidas e
responde com o contador no limite REAL.

**Frente 10 — Sob Demanda.** Cotação provada ao vivo (R$ 9,99 na porta,
R$ 14,99 a 3km, `NO_COVERAGE` a 7,8km); `deliveryTime` vem em SEGUNDOS e
`distance` em METROS de rota — não em minutos/km. O corpo do **pedido
externo** (registrar pedido do NOSSO link para chamar motoboy do iFood) foi
mapeado campo a campo por **115 sondas de validação, com ZERO pedidos
criados**: a última resposta reclamou de exatamente UM campo
(`Name is a required field`), provando que todo o resto passou. Cada campo do
builder cita no comentário a reclamação literal que o exigiu; nenhum campo
entrou por chute. **A primeira criação real acontece em produção, no clique
do dono** — o módulo mobiliza entregador de verdade e não se testa às cegas.
Dinheiro nesse corpo é em REAIS (provado), não centavos.

**Frente 11 — Webhook do parceiro.** Rota pública com HMAC SHA256 do corpo
CRU e comparação em tempo constante, 401 genérico, teto de tamanho, ack
dentro de orçamento e reuso do pipeline de ingestão (nada de segundo caminho
de materialização). Fica **desligada por padrão** (`IFOOD_WEBHOOK_ENABLED`,
503 explícito enquanto off) porque depende de URL pública — parede honesta.

**Frente 12 — Widget.** Slot que só aparece com `config.widgetUrl` válida;
sem ela, estado honesto explicando que depende do Portal.

**Prontidão para produção.** Painel novo que computa de DADO REAL o que está
pronto e o que falta, dizendo em cada item quem resolve (você ou o sistema) e
o passo exato: conexão e polling, catálogo publicado, produtos sem
mapeamento, comissão configurada, conciliação financeira, motivos de
cancelamento, disputas abertas, homologações, rotação do clientSecret, URL de
webhook e widget.

## Estado final verificado

- **2334 testes de API (265 suítes) · 454 testes web · typecheck ×2 · gate de
  tenant OK.** Migrações aplicadas; API no ar do `dist` novo.
- Rotas novas respondendo: `readiness`, `channel-reviews`,
  `channel-shipping`, `channel-orders/disputes` (401 = existem e exigem
  login); webhook em 503 por estar desligado, como projetado.
- Backfill não mexeu nos 38 vínculos antigos — e está certo: os espelhos
  foram capturados pelo adapter anterior e não contêm os campos novos.
  Pedido novo já nasce completo.

## As paredes que sobram (todas do lado de fora, nenhuma de código)

1. **Homologação Order** (self-service no Portal: confirmar, cancelar,
   despachar, concluir; conta CNPJ; 1 tentativa a cada 4h).
2. **Homologação Logistics** (sessão agendada de 45-60min com acesso remoto;
   `verifyDeliveryCode` é item crítico; 15 dias de espera se reprovar).
3. **Homologação Financial** (CNPJ + formulário) — libera a comissão REAL.
4. **Rotação do clientSecret** (passou por chat).
5. **URL pública HTTPS + allowlist de IP** para ligar o webhook.
6. Validação em produção do que o sandbox não dispara: eventos DELIVERY,
   tracking, disputa real, Sob Demanda e o primeiro pedido externo.
