# Pesquisa: o que as melhores lojas de pedido de comida fazem no celular (18/11)

Para o redesenho da loja online da pizzaria (3 marcas, 1 cozinha): cardápio → produto → pizza meio a meio/borda → sacola → checkout com CEP → acompanhamento.

**Como ler.** Cada padrão diz o que é, quem faz, por que funciona (com fonte) e como aplicar aqui. Onde não achei número em fonte pública, escrevi "sem número". Avisos sobre as fontes:
- Os guias completos do Baymard são pagos. Uso só o que eles publicam de graça.
- Números que vêm de quem vende o serviço (DoorDash, Grubhub, Snappr, agências) são marcados como **dado do fornecedor**.
- Wolt, Rappi, Glovo, Talabat e iFood quase não publicam estudos de UX. Sobre eles achei pouco: análises de terceiros e notas de marca.
- Não achei app de comida premiado no Apple Design Award.

---

## Números de referência (servem para todo o resto)

| Número | Fonte |
|---|---|
| Em média, 70,22% dos carrinhos são abandonados (média de 50 estudos, 2006–2025) | https://baymard.com/lists/cart-abandonment-rate |
| Motivos do abandono, tirando quem "só estava olhando": custo extra alto 40%; entrega lenta 20%; não confia no site para dar o cartão 19%; exigência de criar conta 18%; checkout longo ou complicado 17%; erro ou travamento 17%; não conseguiu ver o total antes 12%; poucas formas de pagamento 9% | mesma |
| Um checkout melhor pode aumentar a conversão em até 35,26% (média de um site grande) | mesma |
| O checkout médio tem 11,3 campos; 8 bastam | https://baymard.com/blog/checkout-flow-average-form-fields |
| 42% das pessoas digitaram o nome completo no campo "nome"; ~30% travaram no campo "complemento" | mesma |
| 60% dos sites não preenchem cidade e estado a partir do CEP; isso corta ~40% da digitação do endereço | https://baymard.com/blog/zip-code-auto-detection |
| Nos 8 maiores apps de comida (Uber Eats, DoorDash, Deliveroo, Domino's, Just Eat, McDonald's, KFC, Burger King), a UX vai de "ruim" a "medíocre". Os furos: pedir de novo, personalização ou restrição alimentar, e caminho de volta | https://baymard.com/blog/food-delivery-and-takeout-ux-benchmark-2026 |
| Cardápio com foto vende até 44% mais por mês; com descrição, até 18% (DoorDash, 15 mil restaurantes, 2022; dado do fornecedor) | https://merchants.doordash.com/blog/restaurant-delivery-menu-design |
| Mostrar os 5 pratos mais pedidos aumentou a demanda por eles em 13–20% (experimento de campo em restaurante, AER 2009) | https://www.nber.org/papers/w13516 · https://today.duke.edu/2009/06/dining_study.html |
| Com 5 avaliações, a chance de compra é 270% maior que com nenhuma; quase todo o ganho vem nas 10 primeiras | https://spiegel.medill.northwestern.edu/How-Online-Reviews-Influence-Sales |
| Mostrar o trabalho sendo feito ("ilusão do trabalho") aumenta o valor percebido. Num restaurante, mostrar a cozinha ao cliente e o cliente à cozinha subiu a qualidade percebida em 22,2% e cortou o tempo de atendimento em 19,2% | Buell & Norton 2011; Buell, Kim & Tsay 2017 — https://econpapers.repec.org/RePEc:inm:ormnsc:v:63:y:2017:i:6:p:1673-1695 |
| Brasil: canais de mensagem já são o meio mais usado para pedir comida (38,7%); quase 60% pedem fora dos apps (mensagem, rede social, telefone) | https://www.band.com.br/economia/noticias/60-dos-pedidos-de-delivery-sao-feitos-fora-dos-apps-revela-pesquisa-202512051446 |
| Brasil, do lado dos restaurantes (Abrasel): o WhatsApp é usado por 78% dos negócios e traz 26% do faturamento de delivery | https://gironews.com/food-service/whatsapp-representa-26-do-faturamento-do-food-service-com-delivery/ |
| Brasil: 43% usam Pix na hora da entrega; 46% usam Pix em apps de delivery (Fiserv, ~2024) | https://www.fiserv.com.br/insights/fiserv-insights-pix-e-oportunidade-para-o-varejo |
| Chipotle depois do app novo: vendas no celular +41% e usuários diários ×4 (inscrição em Cannes); pedidos no celular +50% (página da Deloitte). Dado de agência | https://lovethework.com/work-awards/campaigns/chipotle-mobile-applications-446429 · https://www.deloittedigital.com/us/en/work/chipotle.html.html |
| &pizza: clientes novos +~360% e volume digital ×10 em semanas (dado de agência) | https://www.happycog.com/work/andpizza-digital-transformation |
| Domino's: mais de 85% das vendas nos EUA são digitais (2025); o rastreador já acompanhou ~2,5 bilhões de pedidos | https://sporked.com/article/dominos-changing-pizza-tracker/ |

---

## OS 10 PADRÕES DE MAIOR IMPACTO

### 1. Total sem surpresa desde o primeiro toque (taxa de entrega, mínimo e prazo à vista)
- **O que é.** Taxa de entrega, pedido mínimo e prazo aparecem antes de montar a sacola, no topo da loja e na barra da sacola. O total final é igual ao que a pessoa viu.
- **Quem faz.** Uber Eats, DoorDash e Wolt mostram taxa e prazo na capa da loja.
- **Por que funciona.** Custo extra é o motivo nº 1 de abandono (40%), e 12% desistem por não conseguir ver o total antes (Baymard, tabela acima).
- **Como aplicar aqui.** Logo depois do CEP (ver padrão 4), mostrar no cabeçalho de cada marca: "Entrega R$ X · 35–45 min · mínimo R$ Y". Na sacola, o total já com a taxa. Nunca uma taxa nova no último passo. Nas 3 marcas, a taxa é da mesma cozinha: mostrar igual.

### 2. "Pedir de novo" na página inicial, com a personalização salva
- **O que é.** Um bloco no topo da página inicial com o último pedido (ou o pedido de sempre) e um botão "Adicionar" ou "Repetir pedido", trazendo meio a meio, borda e observações.
- **Quem faz.**
  - Chipotle mostra o pedido de sempre na página inicial com botão de adicionar (melhor prática no teste do Baymard).
  - DoorDash tem "Order Again".
  - Deliveroo passou a repetir itens "com todas as modificações anteriores".
  - Domino's tem o "Easy Order", e a Pizza Hut tem "fast paths".
- **Por que funciona.**
  - No Baymard, pedir de novo é das tarefas mais comuns e a menos atendida.
  - O usuário procura primeiro na página inicial. O Starbucks e o Uber Eats falharam nisso no teste.
  - Baymard recomenda mostrar só um ou poucos pedidos anteriores.
  - Fontes: https://baymard.com/blog/food-delivery-takeout-launch · https://merchants.deliveroo.com/whats-new-in-menus · https://www.nrn.com/restaurant-technology/pizza-hut-launches-redesigned-mobile-app-for-new-generation
- **Número.** Sem número de conversão.
- **Como aplicar aqui.**
  - Identificar o cliente pelo telefone ou WhatsApp, sem senha.
  - Mostrar "Seu pedido de sexta: ½ Calabresa ½ Portuguesa, borda catupiry — R$ 74 · Repetir".
  - Se uma marca pediu antes e outra não, o bloco aparece só na marca certa. Ou aparece na capa da cozinha, com o selo da marca.

### 3. Foto real em todo item (ao menos nos mais vendidos)
- **O que é.** Uma foto própria e de verdade em cada item, começando pelos mais pedidos. Uma foto de "cara" no topo da loja.
- **Quem faz.** Deliveroo (cardápio "image-led"), DoorDash e Grubhub (oferecem sessão de fotos grátis). O Zomato proibiu foto gerada por IA para manter a confiança.
- **Por que funciona (dados do fornecedor).**
  - DoorDash: até +44% de vendas mensais com foto.
  - Grubhub: até +30% nas vendas do item.
  - Deliveroo (citado pela Snappr): foto em só 10% do cardápio = +12% de pedidos.
  - Fontes: https://merchants.doordash.com/blog/restaurant-delivery-menu-design · https://get.grubhub.com/?p=2160 · https://www.snappr.com/enterprise-blog/how-deliveroo-became-the-uks-1-food-delivery-platform-by-supporting-restaurants-with-better-food-photos · https://analyticsindiamag.com/ai-news-updates/zomato-bans-ai-generated-food-images-to-maintain-customer-trust/
- **Como aplicar aqui.**
  - Uma tarde de fotos na própria cozinha, com luz de janela e fundo da marca. Cada marca com o seu fundo e a sua louça, para não parecer a mesma pizza.
  - Prioridade: os 10 mais vendidos por marca.
  - Não usar foto de banco de imagem nem de IA.

### 4. CEP primeiro, que preenche o resto
- **O que é.**
  - O CEP é a primeira pergunta e define na hora se entrega, a taxa e o prazo.
  - Ele preenche rua, bairro e cidade. A pessoa só digita número e complemento.
  - O complemento fica num link "Adicionar complemento". A busca dispara no último dígito, sem esperar sair do campo.
  - Os campos preenchidos continuam editáveis.
- **Quem faz.** Todos os grandes de e-commerce. O Baymard cita a Home Depot como erro, porque preenche e não deixa editar.
- **Por que funciona.** Corta ~40% da digitação do endereço, e 60% dos sites não fazem isso. ~30% travaram no campo de complemento.
  - Fontes: https://baymard.com/blog/zip-code-auto-detection · https://baymard.com/blog/checkout-flow-average-form-fields
- **Como aplicar aqui.**
  - O CEP decide a área de entrega. Se não entrega, oferecer "Retirar no balcão" na mesma tela, em vez de um erro seco.
  - Deixar a opção "Não sei meu CEP" (localização ou busca por rua).
  - Guardar o endereço no telefone do cliente para a próxima vez.

### 5. Checkout de uma tela, sem conta, com 8 campos ou menos
- **O que é.**
  - Nome (um campo só), telefone, endereço (pelo CEP), pagamento e confirmar.
  - Conta, se houver, é oferecida depois do pedido ("Salvar para a próxima? só confirme o código").
  - O cupom fica escondido atrás de um link.
- **Quem faz.** Pizza Hut ("carrinho simplificado"), Shake Shack (fluxo "simplificado", Monstarlab) e Toast/Square Online (pedido como convidado).
- **Por que funciona.**
  - Criar conta obrigatória causa 18% dos abandonos; checkout longo, 17%.
  - Um campo de nome em vez de dois evita o erro de 42%.
  - 84% dos sites não deixam a conta para o fim.
  - Fontes: https://baymard.com/lists/cart-abandonment-rate · https://baymard.com/blog/checkout-flow-average-form-fields
- **Como aplicar aqui.**
  - Um checkout só para as 3 marcas, com o selo da marca da sacola.
  - Telefone com máscara e teclado numérico.
  - Confirmação pelo WhatsApp em vez de senha.

### 6. Pagamento brasileiro de primeira: Pix, cartão e "pago na entrega" com troco
- **O que é.**
  - As opções aparecem como botões grandes: Pix (QR e copia-e-cola, com contador), cartão salvo ou carteira digital, e "Pagar na entrega" (maquininha ou dinheiro, com "Troco para quanto?").
  - Ícones de segurança perto do botão de pagar.
- **Quem faz.** iFood e Rappi no Brasil. Chipotle colocou Apple Pay e Google Pay por ser "particularmente importante".
- **Por que funciona.**
  - Não confiar no site para dar o cartão causa 19% dos abandonos; poucas formas de pagamento, 9% (Baymard).
  - No Brasil, 43% usam Pix na hora da entrega (Fiserv).
  - Na pesquisa citada, "pagamento na entrega" aparece com 27% no e-commerce em geral (2024): https://startups.com.br/pesquisas/pix-parcelado-desafia-dominio-do-cartao-de-credito-diz-estudo/
- **Como aplicar aqui.**
  - Mostrar "Pagar na entrega" com o mesmo peso visual do Pix. O garçom e o entregador já levam a maquininha.
  - O Pix com tela de espera bonita e status ao vivo ("Recebemos! Já mandamos para o forno").

### 7. Construtor de pizza numa tela só, com a pizza desenhada ao vivo
- **O que é.**
  - Uma tela com um círculo de pizza que muda conforme a escolha: metade esquerda e direita, borda que aparece em volta.
  - Ordem das perguntas: tamanho → sabores (1, 2 ou 3) → borda → extras/observação.
  - Preço no botão fixo de baixo ("Adicionar · R$ 68,90"), atualizado a cada toque.
- **Quem faz.**
  - Domino's: construtor 3D no iPad (2014) e depois o "Pizza Chef" em realidade aumentada.
  - Pizza Hut: "single-page builder" (2025).
  - DoorDash: o guia para pizzarias prevê um seletor de lado com desenho em setor circular (metade esquerda, metade direita, inteira).
  - Fontes: https://techcrunch.com/2014/04/24/dominos-launches-its-ipad-pizza-ordering-app-with-3d-custom-pizza-builder · https://www.nrn.com/restaurant-technology/pizza-hut-launches-redesigned-mobile-app-for-new-generation · https://developer.doordash.com/docs/marketplace/how_to/implement_pizza_menus
- **Por que funciona.**
  - O Baymard achou que os sites não descrevem as opções de personalização na página do item. Isso deixa restrição e alergia difíceis de resolver.
  - O teste dele também viu montagens perdidas com o botão "voltar" (Domino's esvaziou a sacola).
  - Número de conversão: sem número.
  - Fonte: https://baymard.com/blog/food-delivery-takeout-launch
- **Como aplicar aqui.**
  - O sabor escolhido "pinta" a metade com a foto do sabor.
  - Regra de preço escrita perto da escolha: "No meio a meio vale o preço do sabor mais caro" (ou a regra da casa).
  - O construtor guarda o estado ao voltar ou recarregar.
  - Cada marca usa o mesmo construtor com a sua cor.

### 8. Editar item na sacola sem refazer
- **O que é.** Cada item da sacola tem "Editar", que reabre o construtor com tudo preenchido. Também tem "+/−" e remover.
- **Quem faz.** Chipotle (link claro de "Edit" em cada item). O DoorDash mobile foi citado como erro por não deixar editar.
- **Por que funciona.** No Baymard, quem acha que precisa apagar e montar de novo muitas vezes abandona o pedido.
  - Fonte: https://baymard.com/blog/food-delivery-takeout-launch
- **Número.** Sem número.
- **Como aplicar aqui.** Na sacola, a pizza aparece como o mesmo desenho do construtor em miniatura (meia-meia, borda), com "Editar" ao lado.

### 9. Acompanhamento em etapas da cozinha, com o rosto da casa
- **O que é.**
  - Etapas claras e com nome da casa: Recebido → Na massa → No forno → Saiu para entrega → Entregue.
  - Prazo atualizado. Mapa só quando o entregador sai.
  - Live Activity ou notificação, para não precisar deixar o app aberto.
- **Quem faz.**
  - Domino's Tracker (desde 2008; em 2026 ganhou prazo mais preciso, Live Activities no iPhone e etapas enxutas).
  - Swiggy e Zomato (Live Activity com ilustração por etapa).
- **Por que funciona.**
  - Transparência sobre o trabalho aumenta o valor percebido e a qualidade percebida (Buell). Ver a tabela acima.
  - A "volta" parece mais curta com atualizações frequentes; controle reduz ansiedade: https://thehustle.co/originals/how-the-dominos-pizza-tracker-conquered-the-business-world
  - Na Swiggy, um ícone de 24 px bastou para comunicar o status. Ela trocou barra e mapa por ilustração de etapa para não prender o usuário na tela: https://www.thetechoutlook.com/new-release/software-apps/while-ordering-food-on-swiggy-we-came-across-this-new-feature-allowing-to-track-order-status-on-ios-lock-screen/
- **Como aplicar aqui.**
  - O status vem do próprio KDS da cozinha (o "No forno" é real, não um temporizador).
  - Link do acompanhamento enviado pelo WhatsApp.
  - Mesma tela para as 3 marcas, com a ilustração da marca.

### 10. "Mais pedidos" de verdade, no topo do cardápio
- **O que é.** Uma seção "Mais pedidos da semana" com 3 a 5 itens numerados, calculada com os pedidos reais.
- **Quem faz.** Uber Eats (a categoria "Most Popular Items" começou como experimento da operação em Toronto), DoorDash e iFood.
- **Por que funciona.** Mostrar o ranking dos 5 mais pedidos subiu a demanda deles em 13–20%. Só citar o prato como "exemplo" não mudou nada. O efeito foi maior em quem vai pouco, e quem viu o ranking ficou mais satisfeito.
  - Fontes: https://www.nber.org/papers/w13516 · https://insights.top4.com.au/2017/06/20/design-ubereats-team/
- **Como aplicar aqui.**
  - O ranking é por marca: "Top 5 da [marca] esta semana".
  - O ranking precisa ser verdadeiro; o autor do estudo diz que o efeito depende de confiar no ranking.

---

## OS OUTROS PADRÕES (por etapa)

### Início e cardápio

**11. Capa da loja com prova social curta.**
- **O que é.** Nota, número de avaliações, prazo e taxa numa linha só, mais uma foto de "cara".
- **Quem faz.** Uber Eats e Wolt.
- **Por que funciona.** 5 avaliações dão 270% mais chance de compra que nenhuma (Spiegel).
- **Como aplicar aqui.** "4,8 ★ (312 pedidos avaliados)". Avaliar depois da entrega com 1 toque no WhatsApp.

**12. Abas de categoria fixas no topo.**
- **O que é.** Abas fixas que rolam junto e marcam a categoria visível; o toque leva até ela.
- **Quem faz.** Uber Eats, DoorDash, Deliveroo e iFood.
- **Por que funciona.** O Baymard achou que orientação e caminho de volta falham em toda etapa: https://baymard.com/blog/food-delivery-and-takeout-ux-benchmark-2026
- **Número.** Sem número.
- **Como aplicar aqui.** As abas são as categorias da marca (Tradicionais, Especiais, Doces, Bebidas, Combos).

**13. Trocar de marca sem perder a sacola.**
- **O que é.** Um seletor no topo para trocar de marca, sem perder a sacola. Se as marcas não puderem dividir a sacola, avisar antes de adicionar.
- **Quem faz.** Ninguém dos citados faz exatamente isso. As cozinhas virtuais de Uber Eats e DoorDash tratam cada marca como uma loja separada.
- **Número.** Sem número.
- **Como aplicar aqui.** Ver as "ideias criativas" no fim.

**14. Promoção em cartão fixo, não em carrossel girando sozinho.**
- **O que é.** Uma ou duas promoções como cartões fixos que se arrastam à mão, com regra clara ("Terça e quinta: 2ª pizza 50%").
- **Por que funciona.** O NN/g registrou cegueira a banner e carrossel automático mal achado (citado por terceiros): https://usability.yale.edu/usability-best-practices/hero-imagescarousels

**15. Busca simples com sugestão.**
- **O que é.** Busca que acha por sabor e ingrediente ("bacon", "sem cebola").
- **Quem faz.** DoorDash e Uber Eats.
- **Por que funciona.** O Baymard achou falta de filtro para restrição alimentar em toda a indústria (benchmark 2026).
- **Número.** Sem número.

**16. Etiquetas de dieta e ingredientes no cartão.**
- **O que é.** Etiquetas como vegetariana, sem lactose ou picante no cartão e no filtro.
- **Quem faz.** Sweetgreen (alérgenos e calorias por ingrediente).
- **Por que funciona.** Benchmark 2026 do Baymard; https://desirabilitylab.com/backfill/backfill-2025-379-sweetgreen-bowl-customization
- **Número.** Sem número.

**17. Descrição que lista o que vai na pizza.**
- **O que é.** Uma linha de descrição com os ingredientes, sem poesia.
- **Por que funciona.** +18% em vendas mensais (DoorDash, dado do fornecedor).
- **Aviso.** O famoso "+27% com nome descritivo" vem do Wansink, cujos estudos foram contestados. Não usar esse número.

**18. Horário e estado da loja claros.**
- **O que é.** "Aberto até 23h30" ou "Abre às 18h — agende seu pedido". Agendamento com dia primeiro, hora depois.
- **Por que funciona.** O Baymard achou que seletor tipo calendário em camadas testa melhor que listas longas, e uma pessoa não percebeu que a lista do DoorDash já estava em datas futuras: https://baymard.com/blog/food-delivery-takeout-launch

**19. Não empurrar o app nem banner de instalar.**
- **Por que funciona.** O banner "Install App" do Panera tampava o cardápio no celular (Baymard).
- **Como aplicar aqui.** Loja na web, com atalho na tela inicial só depois do primeiro pedido.

**20. Pedido em grupo (link compartilhado).**
- **O que é.** Uma sacola compartilhada por link, com prazo para fechar e divisão da conta.
- **Quem faz.** Uber Eats.
- **Fonte.** https://www.uber.com/blog/business-meal-group-orders
- **Número.** Sem número.
- **Como aplicar aqui.** "Monte a pizza com a família": cada um escolhe a sua metade pelo WhatsApp.

### Cartão e página do produto

**21. Cartão com foto à direita, nome, 1 linha e preço "a partir de".**
- **O que é.** Foto à direita, nome, uma linha de descrição e preço "a partir de R$ X" (o menor tamanho), mais um "+" de adição rápida quando não há escolha obrigatória.
- **Quem faz.** Uber Eats, DoorDash, Deliveroo e iFood.
- **Número.** Sem número.

**22. Página do produto em folha que sobe da base.**
- **O que é.** Uma folha que sobe da base, com foto grande no topo e botão fixo "Adicionar · R$".
- **Quem faz.** Wolt, Uber Eats e Deliveroo.
- **Por que funciona.** Mantém o lugar no cardápio, o que conversa com o problema de "caminho de volta" do Baymard.

**23. Grupos de opção com regra visível.**
- **O que é.** Cada grupo diz se é obrigatório e quantos escolher ("Obrigatório · escolha 1", "Até 3"); um grupo obrigatório que falta rola a tela e brilha.
- **Quem faz.** iFood, Uber Eats e DoorDash.
- **Número.** Sem número.

**24. Venda adicional curta e relevante.**
- **O que é.** 2 a 3 sugestões que combinam (refri 2 L, borda, doce), na sacola, não num pop-up no meio.
- **Quem faz.** Toast, cujo algoritmo sugere os itens no carrinho.
- **Números.** Sem número público de aumento do ticket. O único número da Toast é de 2016: pedido online tem ticket 23% maior que no balcão, o que não é efeito da venda adicional.
- **Fontes.** https://support.toasttab.com/en/article/Online-Ordering-Menu-Item-Upsell · https://pos.toasttab.com/news/restaurants-online-ordering-23-percent-larger-check-size

**25. Combo como "monte o seu".**
- **O que é.** Combo com passos numerados (pizza + refri + doce) e economia à vista ("economize R$ 12").
- **Quem faz.** Domino's e Pizza Hut (combos e "deals").
- **Número.** Sem número.

**26. Quantidade só depois de montar.**
- **O que é.** O seletor de quantidade fica junto ao botão final. No construtor de pizza, a quantidade quase não importa; o padrão é 1.
- **Número.** Sem número.

### Construtor de pizza

**27. Escolher o número de sabores antes dos sabores.**
- **O que é.** "Inteira", "2 sabores" ou "3 sabores" vem antes de escolher os sabores. A divisão aparece no desenho.
- **Quem faz.** Seletor de setor circular do guia da DoorDash; POS como o Rezku aplicam o adicional só na metade escolhida.
- **Fonte.** https://developer.doordash.com/docs/marketplace/how_to/implement_pizza_menus
- **Número.** Sem número.

**28. Ingrediente com foto colorida e "tirar" fácil.**
- **O que é.** Cada ingrediente com foto colorida; tirar ou pôr com um toque.
- **Quem faz.** &pizza (lista grande de ingredientes, cada um com foto colorida) e Sweetgreen.
- **Fonte.** https://www.happycog.com/work/andpizza-digital-transformation
- **Como aplicar aqui.** "Sem cebola" como botão, não como texto livre. Assim a cozinha recebe limpo, como o KDS do &pizza, que mostra ingredientes e substituições fáceis de ler.

**29. Barra de progresso do construtor.**
- **O que é.** Tamanho ✓ · Sabores ✓ · Borda · Extras.
- **Quem faz.** Sweetgreen (base → proteína → coberturas). No teste de um protótipo, a posição do indicador foi ajustada.
- **Número.** Sem número.

**30. Preço que muda com animação curta.**
- **O que é.** Quando a borda soma R$ 8, o número do botão conta até o novo valor e a diferença pisca ("+R$ 8").
- **Quem faz.** Wolt usa motion para dar retorno e mostrar estado.
- **Fonte.** https://www.protopie.io/blog/how-wolt-uses-protopie-for-product-motion-design
- **Número.** Sem número.

### Sacola e checkout

**31. Barra fixa da sacola, sempre visível.**
- **O que é.** "Ver sacola · 2 itens · R$ 96" fixa na base, com animação curta ao adicionar.
- **Quem faz.** iFood (sacola na base da tela), Uber Eats e Wolt.

**32. Barra "faltam R$ X para entrega grátis".**
- **O que é.** Uma barra que mostra quanto falta para o frete grátis.
- **Números.** Só de fornecedores: +9% a +17% no ticket médio num relatório de agência; até 38% em fornecedores de app. É evidência fraca, então testar antes.
- **Fonte.** https://cleancommit.io/ab-tests/visual-free-shipping-progress-indicator/

**33. Cupom atrás de link e desconto aplicado sozinho.**
- **Por que funciona.** Campo aberto faz o cliente sair para procurar cupom e se sentir pagando caro. O Baymard recomenda esconder o campo e aplicar o desconto sozinho.
- **Fonte.** https://baymard.com/blog/checkout-flow-average-form-fields
- **Como aplicar aqui.** A promoção de terça entra automaticamente, com o aviso "Promoção de terça aplicada: −R$ 15".

**34. Instruções para o entregador.**
- **O que é.** Instruções salvas que funcionam: portaria, "não tocar a campainha", ponto de referência.
- **Por que funciona.** O DoorDash falhou ao salvar essas instruções no teste do Baymard; faltava explicar como falar com o entregador.

**35. Gorjeta com valor e percentual juntos, se houver.**
- **Por que funciona.** O Panera mostrava só um dos dois e as pessoas tinham que fazer conta; a Shipt mostra os dois (Baymard). A Swiggy tem estudo de gorjeta: https://medium.com/swiggydesign/designing-a-tipping-experience-for-swiggy-delivery-271ba79d08a
- **Número.** Sem número.

**36. Nada se perde.**
- **O que é.** Voltar, recarregar ou trocar entrega por retirada nunca esvazia a sacola. A sacola fica guardada no aparelho e no telefone.
- **Por que funciona.** A Domino's esvaziou a sacola no "voltar" e deu página em branco ao trocar para retirada (Baymard). Erros e travamentos causam 17% dos abandonos.

### Acompanhamento e encanto

**37. Tela de confirmação que celebra.**
- **O que é.** Logo depois de pagar, uma animação curta da marca (a massa sendo aberta, o forno acendendo), o número do pedido grande e "Chega por volta de 20h40".
- **Por que funciona.** A Wolt diz que uma boa animação de espera faz a espera parecer menor; o Domino's Tracker "acelera o tempo" (Hustle).
- **Número.** Sem número.

**38. Momentos humanos e reais da cozinha.**
- **O que é.** "A Ana está abrindo sua massa", o horário em que entrou no forno, foto da pizza saindo do forno (opcional).
- **Quem faz.** O Domino's fez temas com voz e vídeo narrado sobre o preparo da pizza de massa artesanal (2013).
- **Por que funciona.** Ilusão do trabalho (Buell).
- **Fonte.** https://media.dominos.com/stories/tracker-15th-birthday/

**39. Avisar o status fora do app.**
- **O que é.** Live Activity no iPhone e WhatsApp no Brasil.
- **Quem faz.** Zomato e Swiggy (Live Activity), Domino's (2026).
- **Fonte.** https://dribbble.com/shots/19855562-Live-Activities-on-Zomato-App
- **Como aplicar aqui.** Na loja web, os avisos vão por WhatsApp com o link do acompanhamento.

**40. Avaliação de 1 toque e retorno.**
- **O que é.** Depois da entrega, "Como estava?" com 1 toque. Uma nota ruim abre um canal direto; uma nota boa vira prova social (padrão 11).
- **Número.** Sem número.

### Personalidade e marca

**41. A marca no quadro, não no meio do pedido.**
- **O que é.** Cor da marca só em botões e destaques; tipografia própria; a foto da comida é a estrela.
- **Quem faz.** Wolt: tipografia Omnes arredondada, azul só em botão e destaque, as fotos dos parceiros "emolduradas" por grade limpa (leitura não oficial: https://madegooddesigns.com/?p=109639). As ilustrações da Wolt aparecem até nos estados de erro.
- **Como aplicar aqui.**
  - Um só sistema de design com 3 "peles": cor, tipografia de título, ilustração e tom de cada marca.
  - Botões, espaços e fluxo idênticos.

**42. Tom de voz pensado.**
- **O que é.** Um tom de voz escolhido de propósito.
- **Por que funciona.** No NN/g, o tom casual foi visto como mais amigável (+0,7 numa escala de 5) e um pouco mais confiável (+0,3) que o sério. Mas o tom certo depende do público.
- **Fonte.** https://www.nngroup.com/articles/tone-voice-users/
- **Como aplicar aqui.** Cada marca com um tom, e erros sempre claros antes de engraçados ("Não entregamos nesse CEP ainda. Quer retirar no balcão?").

**43. Motion consistente e com função.**
- **O que é.** Motion para retorno, orientação e personalidade, como nos princípios da Wolt.
- **Por que funciona.** NN/g: nada de spinner abaixo de 1 s; skeleton até ~10 s; acima de 10 s, progresso com estimativa.
- **Fontes.** https://www.nngroup.com/articles/progress-indicators · https://nngroup.com/articles/skeleton-screens/

---

## ERROS COMUNS QUE DERRUBAM CONVERSÃO (Baymard e afins)

1. Taxa ou total que só aparece no fim (40% e 12% dos abandonos).
2. Conta obrigatória (18%).
3. Checkout longo: dois campos de nome, complemento aberto, cobrança separada aberta (17%).
4. Erros que perdem a montagem: "voltar" esvazia a sacola, troca entrega/retirada não salva (17%).
5. Pouca confiança no pagamento: sem selo, sem marca do meio de pagamento conhecida (19%).
6. Campo de cupom aberto, que faz o cliente sair para procurar código.
7. Não dá para editar o item na sacola.
8. Pedir de novo escondido ou ausente na página inicial.
9. Página do item que não explica opções nem restrições.
10. Banner de app e carrossel automático tampando o cardápio.
11. Lista de horários sem hierarquia (data e hora misturadas).
12. Foto que não bate com a comida, que gera reclamação. Petpooja: https://blog.petpooja.com/operations-workflows/tips-to-create-profile-on-food-delivery-apps/

---

## IDEIAS CRIATIVAS QUE QUASE NINGUÉM FAZ E FUNCIONARIAM NUMA PIZZARIA

1. **Meio a meio entre marcas da mesma cozinha.** Uma metade da marca A e outra da marca B, se o forno e a massa são os mesmos. Nenhum agregador faz isso, porque lá cada marca é uma loja separada.
2. **Uma sacola só para as 3 marcas.** Pizza de uma, sobremesa da outra, com uma taxa de entrega só. É a vantagem real de ter uma cozinha: o motoboy leva tudo junto.
3. **"Sua pizza agora" com foto real.** Uma foto da pizza saindo do forno, tirada no KDS (um toque do pizzaiolo), mandada no acompanhamento. É a ilusão do trabalho no seu máximo (Buell).
4. **Etapas com o nome da casa.** "Abrindo a massa", "No forno a 300 °C", "Cortando em 8", vindas do KDS real em vez de um temporizador, com nome e foto do pizzaiolo de plantão.
5. **Pizza desenhada que "assa".** No acompanhamento, o mesmo desenho do construtor (a sua meia-meia) vai dourando conforme as etapas: crua → no forno → pronta → numa caixa saindo.
6. **"O de sempre" pelo WhatsApp.** Uma mensagem com botão "Repetir" no horário em que o cliente costuma pedir (sexta 20h). Só para quem pediu isso e com opção de sair.
7. **Ranking vivo do bairro.** "Mais pedida no seu bairro hoje", calculado pelo CEP. Aproveita o efeito do ranking (13–20%) e é local.
8. **Sugestão pelo tamanho do grupo.** "Quantas pessoas?" → "Para 4: 1 grande + 1 broto doce". Resolve a dúvida mais comum de pizza.
9. **Troco calculado na tela.** "Vai pagar com R$ 100? Levamos R$ 26 de troco", confirmado na comanda do entregador.
10. **Pedido em família por link.** Cada um escolhe a sua metade ou sabor no próprio celular. O Uber Eats tem pedido em grupo, mas não "monte a pizza juntos".
11. **"Avise quando sair do forno".** Para retirada, um aviso quando a pizza sai do forno, como no &pizza (SMS na retirada na calçada), mais "Estou chegando" com placa do carro.
12. **Celebração do 1º pedido e do 10º.** Uma animação da marca e um brinde de verdade (borda grátis na próxima), sem pop-up que atrapalhe.
13. **Prova de higiene e frescor.** "Massa de hoje, fermentada 48 h", com horário em que a massa foi feita, como transparência de operação.

---

## Fontes por referência pedida (o que achei)

| Referência | Material |
|---|---|
| Wolt | Princípios de motion (ProtoPie); leitura de marca não oficial (madegooddesigns); animação no pré-pedido (careers.wolt.com/en/blog/tech/design-engineer-product-features-wolt-pre-ordering-food) |
| Uber Eats | Como o time desenha e "Most Popular Items"; pedido em grupo; benchmark do Baymard |
| DoorDash | Números de foto e descrição (merchants); "Order Again"; guia de pizza para desenvolvedores; falhas no Baymard |
| Deliveroo | Cardápio "image-led", repetir item com modificações (merchants.deliveroo.com/whats-new-in-menus) |
| Swiggy e Zomato | Live Activity e Dynamic Island; gorjeta (Swiggy Design no Medium, que bloqueou a leitura direta; usei resumos) |
| Domino's | Tracker (história, temas, 2026), construtor 3D e AR, Easy Order; falhas no Baymard |
| Pizza Hut | App 2025: construtor numa tela, "fast paths", carrinho simplificado |
| &pizza | Happy Cog: ingredientes com foto, KDS, retirada na calçada, +360% clientes novos |
| Sweetgreen | Construtor por etapas com alérgenos (comentário de terceiros) |
| Chipotle | Deloitte: Webby de melhor interface, +41% vendas no celular, Apple e Google Pay |
| Shake Shack | Monstarlab e Fuzz: fluxo simplificado; retirada na calçada = 30% dos pedidos no app nas lojas elegíveis (Acquia) |
| Toast e Square | Venda adicional automática na sacola (Toast); Square só como plataforma, sem dado de UX |
| Glovo e Talabat | Só sistemas de design (Helio, Talabat DS); Talabat EAU +60% pedidos em 2021 depois do rebrand (portfólio de designer, não confirmado) |
| Rappi e iFood | Quase nada público de UX. iFood: sacola na base e edição a qualquer momento (Buscapé, TI Inside) |
| Apple Design Award e Awwwards | Nenhum app de comida achado entre vencedores ou finalistas. Awwwards só tem a landing do RappiPay (Oui Will) |
