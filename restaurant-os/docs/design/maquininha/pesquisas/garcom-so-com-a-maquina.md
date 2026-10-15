# Garçom só com a maquininha: síntese (15/10/2026)

Objeção do dono: "em restaurantes o garçom só vem com a máquina, não com o celular ... adicionar mais um aparelho na mão do garçom é regresso".

Base: três pesquisas (`pesquisa-mercadopago-na-mesa.md`, `pesquisa-mercado-brasileiro.md`, `pesquisa-autoatendimento-e-mawall.md`), dois verificadores independentes (16 + 21 afirmações; cópias em `scratchpad/verif-mp` e `scratchpad/maq/verif`) e a especificação (`restaurant-os/docs/design/maquininha/especificacao.md`, resumo, §1, §4.3, §4.4, §4.7, §5, §8, §9). Toda fonte foi lida em **15/10/2026**; os ids [Fx] estão na tabela do fim.
Legenda: **DOC** = documentação oficial. **MKT** = blog ou página comercial. **INFERÊNCIA** = deduzido. **NÃO ACHADO** = procurado e não encontrado. **NÃO MEDIDO** = só o aparelho real responde. Onde a pesquisa e o verificador divergem, vale o verificador.

---

## 1. Resposta direta ao dono

- **Como se cobra hoje.** Existem dois jeitos comuns, e os dois são vendidos em 2026. (1) O sistema do restaurante roda **dentro** de uma maquininha smart, e o garçom lança, imprime a pré-conta, divide e cobra no mesmo aparelho: Saipos, Consumer, Suit, CPlug, Anota AI, TOTVS e Linx fazem isso em Stone, Cielo, PagBank, Rede, GetNet e Vero [F20-F24]. (2) A comanda fica no celular ou no tablet e o sistema **manda o valor** para a maquininha. É assim que o próprio Mercado Pago descreve (blog de 03/09/2026) e que a Consumer vende [F13, F21].
- **"Garçom só com a maquininha" é o padrão?** É um padrão forte e tem mercado: a Suit cobra R$ 29,90 por garçom por mês só para pôr o app na maquininha [F22]. Mas não é o único, e ninguém mediu quantos restaurantes usam um aparelho e quantos usam dois (NÃO ACHADO). O que vale como regra para o desenho é isto: **na hora de cobrar, o garçom chega à mesa só com a maquininha.**
- **O que a Point Mini NFC 2 permite.** Ela é só um leitor de cartão: usa o Bluetooth e a internet do celular, e o app do Mercado Pago tem de estar aberto. Nas palavras do MP: "o celular deve estar sempre por perto e com o aplicativo aberto" [F14, 14/04/2026]. Ela não recebe valor de nenhum sistema (está fora da API de Orders) e não roda app [F3]. Com a Mini, **o celular já faz parte da máquina**: o garçom anda com os dois, com ou sem MaWall. O que o MaWall pode fazer é não pedir nada a mais desse celular.
- **O que a Point Smart 1/2 e a Pro 2/3 permitem.** Elas têm internet própria e aceitam a API de Orders: o MaWall manda o valor, ele aparece sozinho na maquininha, a resposta volta e a conta é baixada [F3, F4]. Limites escritos na documentação:
  - uma cobrança por vez em cada maquininha (erro 409);
  - nenhuma lista de mesas para escolher na tela;
  - prazo de espera de 30 s a 3 h (padrão de 15 min).

  Só a Smart 1/2 imprime texto e QR mandados pelo sistema, o que serve para a pré-conta [F6]. O garçom pode cancelar a cobrança na própria Smart [F5]. A maquininha não pede nada ao MaWall, então **quem dispara a cobrança é o caixa, o painel ou o próprio MaWall**.
- **O MaWall pode rodar dentro da maquininha do MP?** Existe um caminho oficial, o **SmartApps**, só na Point Smart (modelos A910 e N950). O kit está vivo: versão 7.2.0 de 05/08/2026, último envio em 15/10/2026 [F7-F10]. As exigências são:
  - contato comercial com o MP antes de qualquer código;
  - app Android nativo (WebView proibida, então o app do garçom de hoje não serve);
  - homologação de cada versão;
  - OAuth.

  **Incerto:** a documentação diz que os apps são "privados, para uso exclusivo da empresa". Não está escrito se um sistema que atende vários restaurantes pode distribuir o app, e só o MP responde. Nenhum sistema de restaurante anuncia app dentro da Point (NÃO ACHADO): com o MP, todos mandam o valor pela nuvem [F23, F24].
- **Em uma frase:** com a Mini, "só a máquina" não existe por causa do aparelho. Com a Smart 2, existe desde já, desde que quem dispare o valor seja o caixa ou o sistema, não o celular do garçom.

---

## 2. Opções viáveis no trilho Mercado Pago

Fatos de base usados em todas as opções:
- Orders aceita Smart 1/2 e Pro 2/3 [F3].
- A fila tem uma order por aparelho: `409 already_queued_order_for_terminal` [F4]. A impressão (`POST /terminals/v1/actions`) usa **a mesma fila** (o mesmo 409 aparece na referência de impressão) [F6].
- Sem `default_type`, o cliente escolhe débito, crédito ou Pix na maquininha [F4].
- `canceled_on_terminal` é diferente de `canceled_by_api` [F4].
- Não há webhook para `at_terminal` [F5].
- Em modo PDV a maquininha "aguarda ordens de cobrança do sistema externo em vez de operar de forma autônoma" [F11], então o catálogo e a divisão nativos da Smart saem de cena (INFERÊNCIA).
- O que aparece na tela além do valor (`description`, até 150 caracteres): **NÃO MEDIDO** [F4, F11].

### (a) O caixa ou o painel manda para a Smart do garçom (API de Orders)

- **Garçom:** recebe o pedido de conta da mesa 12 e avisa o caixa (de voz ou chegando lá). Vai à mesa só com a Smart. A pré-conta já saiu impressa nela, e o valor aparece em seguida. O cliente escolhe o meio e paga. Se a mesa na tela não é a dele, o garçom cancela na própria Smart (botão inferior direito) e o caixa reenvia.
- **Caixa:** no Caixa (`PendingBillsPanel`), na linha da mesa 12, toca em "Cartão · Point do João". O MaWall imprime a pré-conta na Smart do João e manda a order. A faixa "Na maquininha agora" mostra o andamento.
- **Quem dispara:** uma pessoa no caixa ou no painel da mesa (desktop ou tablet fixo), nunca a maquininha.
- **Como a mesa fecha:** `order.processed` mais o pagamento conferido no MP (§2.1 da especificação) quitam a conta. Liberar a mesa precisa de um gancho novo no servidor: hoje só o cliente web fecha a conta e a mesa (`WaiterCheckout.tsx:1343,1367`; `bills.service.ts:2592`) [autoatendimento B3]. A liberação vira uma regra da filial: "liberar a mesa sozinha ao quitar".
- **Divisão:** o caixa diz "dividir em 3" ou escolhe as partes. O MaWall manda uma order por parte. A próxima sai **sozinha** quando a anterior fecha, para a mesma Smart. Não dá para mudar o valor na maquininha (INFERÊNCIA: a order tem `amount` fixo).
- **O que precisa:**
  - comprar uma Smart 2 (D-6);
  - conta de teste e webhook (D-3, D-4);
  - um caixa MP por aparelho (§5.1);
  - vínculo maquininha ↔ garçom ou setor, que é dado novo;
  - pedir ao Suporte do MP que libere a impressão, se for preciso [F6].

  Não exige homologação do MP.
- **Prazo (INFERÊNCIA):** o núcleo já está nos pacotes PK-01 a PK-11. A mais: fila por aparelho, roteamento, impressão e gatilho no Caixa, uns 3 pacotes. Na prática, o mesmo caminho da especificação com o Caixa como superfície principal.
- **Riscos:**
  - duas mesas para a mesma Smart, o que exige fila no MaWall;
  - o garçom ainda não chegou à mesa e a order vence (prazo da order maior que o de hoje, reenvio pelo caixa);
  - a tela da Smart talvez mostre só o valor, e aí o garçom confere a mesa pela pré-conta impressa (NÃO MEDIDO);
  - a impressão ocupa a fila antes da order, com tempo NÃO MEDIDO;
  - o caixa vira gargalo no pico.

### (b) Envio automático quando a mesa pede a conta

- **Gatilho:** o pedido de conta que já existe (`PATCH /bills/:id/request-payment`, `bills.service.ts:582`, com a conta em `PAYMENT_REQUESTED` e a mesa em `WAITING_PAYMENT`) [autoatendimento B1]. Hoje ele pode vir de três lugares: o painel da mesa, o app do garçom e a IA. O que se acrescenta: o botão "Pedir a conta" no Caixa, e depois o cliente pelo QR da mesa.
- **Garçom:** não toca em nada. A Smart dele imprime a pré-conta e recebe o valor. Ele leva à mesa e o cliente paga.
- **Caixa:** só acompanha a fila e resolve exceções: pular, trocar de maquininha, reenviar.
- **Quem dispara:** o servidor, ao pedir a conta, para a Smart **da mesa**. A ordem de escolha é: o garçom da mesa (vínculo do turno), depois o setor da mesa, depois a maquininha padrão. Se houver cobrança viva nela, a nova entra na fila do MaWall.
- **"Pular a mesa da vez":** o garçom cancela na Smart (`canceled_on_terminal`) e o MaWall põe a mesa no fim da fila e manda a próxima (INFERÊNCIA; NÃO MEDIDO se o cancelamento no aparelho chega sempre com esse motivo).
- **Como a mesa fecha e a divisão:** iguais a (a). Se a divisão for pedida junto com a conta, as partes entram na fila em sequência.
- **O que precisa:** o mesmo de (a), mais uma regra da filial ("mandar sozinho para a maquininha ao pedir a conta", desligada por padrão) e o vínculo garçom → maquininha feito no Caixa ou em Configurações no começo do turno, porque o garçom não tem celular para "Ficar com a Salão 1".
  - **Pedir a conta pelo QR da mesa** desfaz uma decisão escrita no código: "Na mesa o pagamento é feito com o garçom", `public-order.service.ts:777-797`, atrás de `PUBLIC_TABLE` com `safeDefault: false` [autoatendimento B2]. Fica para depois e depende de decisão do dono.
- **Prazo (INFERÊNCIA):** +1 pacote sobre (a). Com o QR da mesa, +1 ou 2 pacotes e uma onda própria.
- **Riscos:**
  - a maquininha "presa" na primeira mesa enquanto o garçom atende outra;
  - pedido de conta por engano manda cobrança;
  - a conta muda depois do envio: a especificação já trata isso em §3.7 e cancela ou reenvia;
  - o QR da mesa abre dinheiro numa superfície pública.

### (c) Pré-conta com QR Pix: o cliente paga sozinho

- **Garçom:** entrega a pré-conta impressa com o QR. Quem paga com Pix escaneia no próprio celular, e o garçom não precisa de aparelho nenhum para essa conta.
- **Caixa:** nada. A conta quita sozinha e aparece paga.
- **Quem dispara:** o cliente, no app do banco.
- **Como a mesa fecha:**
  - O Pix é pago por webhook e chega a `settleFromWebhook` (`payment-charges.service.ts:3899`). A conta fica `PAID`, mas **hoje a mesa não fecha sozinha**: precisa do mesmo gancho de servidor que em (a) [autoatendimento B3].
  - O MP recomenda "levar a conta impressa com o QR do pedido" [F15, 02/10/2026].
- **Divisão:** um QR por parte, impressos juntos ("Parte 1 de 3"). Também dá um QR do total e o resto na maquininha.
- **O que precisa:**
  - QR no ESC/POS (`escpos-documents.ts` não tem comando de QR);
  - ou a pré-conta impressa na Smart com `{qr}` [F6];
  - Pix nascido junto com a pré-conta, com validade do tamanho da mesa (hoje 30 min, `payment-charges.service.ts:212`) e reemitido se a conta mudar;
  - fechamento no servidor.

  Não exige homologação do MP: usa o trilho Pix que já está em produção.
- **Prazo (INFERÊNCIA):** 2 pacotes. É o único que **funciona hoje, só com a Mini** e a impressora térmica do caixa.
- **Alcance:** o Pix é 20,5% das vendas presenciais em bares e restaurantes, e 17% em restaurantes de refeição completa (Abrasel, 08/2026) [F17]. Isso não dispensa a maquininha: cartão é cerca de 67%.
- **Riscos:**
  - QR vencido numa mesa demorada;
  - a conta mudou depois da impressão (o QR antigo tem de ser cancelado);
  - Pix pago e cartão cobrado ao mesmo tempo: a especificação já trata pagamento tardio em §3.6 (aproveitar ou estornar), mas o cancelamento da order quando o Pix quita é novo;
  - golpe do QR colado (mitigado: o QR é impresso e único por conta, INFERÊNCIA).

### (d) O MaWall dentro da maquininha

- **No MP (SmartApps), só na Point Smart.**
  - **Garçom:** um aparelho só. Abre a mesa, lança o pedido, imprime a pré-conta, divide e cobra pelo SDK (`launchPaymentFlow`, retorno por callback) [F7, F8].
  - **Caixa:** só acompanha.
  - **Quem dispara:** o próprio garçom, na Smart.
  - **A mesa fecha** pelo callback mais a conferência no servidor.
  - **O que precisa:**
    - contato com o time de Negócios do MP **antes** de qualquer código;
    - Smart de desenvolvimento pedida ao assessor, e SmartPOS em sandbox;
    - app Android nativo ou Flutter, porque WebView é proibida e o PWA `/waiter` não serve;
    - sem Google Play Services nem Firebase;
    - OAuth;
    - APK com menos de 50 MB e homologado a cada versão;
    - distribuição como Mini App, pela loja do terminal, ou Main App, instalado pelo MP com serial e `user_id` [F8, F9].
  - **Prazo:** NÃO ACHADO no MP. INFERÊNCIA: é um projeto à parte, de meses (um app nativo novo), que só começa depois da resposta comercial.
  - **Riscos:**
    - o ISV pode não ser aceito ("uso exclusivo da empresa", **incerto**);
    - a contradição na doc entre Ionic e WebView;
    - nenhum caso publicado de restaurante [F23];
    - a impressão interna aceita texto com tags e `{qr}` [F8, correção do verificador].
- **Fora do MP.**
  - **Quem permite hoje, com regra escrita:**
    - Stone: homologação em até 5 dias úteis no mundo físico, deploy só de segunda a quinta [F25].
    - PagBank: cadastro obrigatório com o time comercial e homologação em 7 dias úteis; página atualizada em 26/08/2026 [F26].
    - Cielo Smart: certificação na Cielo Store, WebView proibida, e desde 15/10/2025 só Cielo Smart nas trocas e contratações [F27].
  - **O que custaria à decisão "tudo no MP":**
    - uma segunda credenciadora com conciliação D+1 própria (o `settlement-matcher` lê o CSV do MP);
    - um segundo grupo fiscal (CNPJ da credenciadora e `tpIntegra`);
    - o restaurante preso à maquininha dessa credenciadora;
    - **o mesmo app Android nativo** (WebView também é proibida na Cielo);
    - a perda do Pix e do cartão online que já rodam no MP.

    INFERÊNCIA: o custo seria maior que o do SmartApp no MP, sem ganho de prazo.

### (e) Mini no balcão ou no caixa

- **Garçom:** chega à mesa sem nada. Quem paga com cartão vai até o caixa, ou paga com o QR Pix da pré-conta (c).
- **Caixa:** cobra na Mini pelo app do MP no celular do caixa e vincula no MaWall pelo modo Mini (§1.3), que é o fluxo que a especificação já desenhou.
- **Quem dispara:** o operador do caixa, no app do MP. O MaWall acha o pagamento e o operador toca "Usar Visa •••• 1234".
- **A mesa fecha:** o vínculo quita a conta, e o caixa fecha como faz hoje (`settlePendingBill`).
- **Divisão:** cada cliente passa no caixa, e cada pagamento é vinculado à sua parte.
- **O que precisa:** nada novo. É o PK-06 mais o modo Mini do componente.
- **Prazo:** já está na especificação.
- **Riscos:**
  - é "pagar no caixa", não "pagar na mesa", e em restaurante de serviço à mesa isso é pior para o cliente;
  - fila no caixa no pico.
- **Variante NÃO recomendada:** a Mini pareada a um celular "da casa" parado no caixa e levada à mesa pelo garçom. O alcance do Bluetooth e o "sempre por perto" do MP tornam isso frágil, e o valor teria de ser digitado no celular do caixa (NÃO MEDIDO, INFERÊNCIA).
- **Status quo honesto:** o garçom com Mini e celular só com o app do MP. O MaWall não entra no celular para cobrar: o vínculo é feito no caixa ou na mesa, ou fica automático quando for inequívoco (D-2f). É o mesmo que o restaurante já faz com qualquer maquininha comum (modelo A da pesquisa de mercado), só que o MaWall acha o pagamento sozinho.

---

## 3. Recomendação

**Hoje (só a Mini): nenhum aparelho e nenhum app a mais na mão do garçom.**
- O garçom fica com o que já tem: a Mini e o celular com o app do Mercado Pago. Esse celular existe por causa da Mini, não por causa do MaWall. O MaWall **não exige** ser aberto nele para cobrar.
- Ele cobra na Mini como sempre. O MaWall acha o pagamento na conta sozinho, e o caixa ou o painel da mesa confirma com um toque ("Usar Visa •••• 1234"). Quando só houver um candidato possível, o vínculo pode ser automático, se o dono ligar a D-2f.
- A pré-conta sai com QR Pix: quem paga por Pix (cerca de 1 em cada 5) paga sozinho, e a mesa se libera sozinha.
- Quem prefere pagar no balcão paga na Mini do caixa.
- A peça que tira o celular da mão do garçom é **comprar uma Point Smart 2** (D-6 passa a ser prioridade). É o único modelo que faz as três coisas: Orders, impressão e SmartApp.

**Amanhã (Smart 2): garçom só com a maquininha, sem regresso.**
- Cada Smart 2 fica com um garçom ou um setor durante o turno. O vínculo é feito no Caixa no começo do turno, não no celular.
- A conta é pedida no caixa ou no painel da mesa (e, depois, pelo QR do cliente). O MaWall imprime a pré-conta com QR **na própria Smart** e em seguida manda o valor para ela. O garçom vai à mesa só com a Smart, e o cliente escolhe débito, crédito ou Pix na tela.
- Aprovou: a conta está paga e a mesa se libera sem ninguém tocar em nada (regra da filial).
- Dividir: quem pede a conta diz "em 3". O MaWall manda uma parte por vez, e a próxima sai sozinha quando a anterior é paga.
- Duas mesas para a mesma Smart: elas esperam na fila do MaWall, que aparece no Caixa ("Na maquininha agora"), com "pular" e "trocar de maquininha". O garçom pula a mesa da vez cancelando na própria Smart.
- O app do garçom no celular continua **opcional**, para quem quiser lançar pedido nele. Ele nunca é exigido para cobrar.
- **Antes do código:** medir numa Smart 2 real o que a tela mostra (a mesa ou só o valor) e quanto tempo a impressão ocupa a fila.
- **Fase 2, só com "sim" por escrito do MP:** o MaWall como SmartApp na Smart 2, lançando pedido e cobrando no mesmo aparelho. Escrever agora ao time de Negócios com quatro perguntas:
  1. Um ISV pode distribuir o app para vários restaurantes?
  2. Qual é o prazo?
  3. O que a order mostra na tela?
  4. Como funciona o Pix no SDK?

  Não trocar de credenciadora.

---

## 4. O que muda na especificação

### 4.1 Seções e pacotes afetados
- **Resumo para o dono e §1.2:** o passo a passo da Smart troca de ator. Quem toca "Cobrar" é o caixa ou o painel, ou o envio é automático ao pedir a conta. A Smart é "a do garçom da mesa". O tipo de cartão deixa de ser escolhido no MaWall por padrão: sem `default_type`, o cliente escolhe na maquininha (rever D-2e).
- **§1.1 (regra de escolha):** a "posse" (`HELD_BY_ME`) deixa de vir do celular do garçom. Entram a regra **"maquininha do garçom da mesa"** e, logo depois, "do setor da mesa", que passam a valer antes de `STATION`/`SURFACE`. A posse passa a ser gravada pelo Caixa ou por Configurações, em nome do garçom.
- **§2.1 (máquina de estados):** novo estado anterior ao envio, "na fila do MaWall" (`WAITING_TURN`), com a próxima parte ou mesa despachada ao fim da anterior. `canceled_on_terminal` na fila vira "pular" e volta para o fim (INFERÊNCIA a confirmar no PK-01).
- **§4.3 Garçom (PK-13):** deixa de ser a superfície principal da Smart. O que fica: o modo Mini (o celular já existe por causa da Mini), a pílula "Mesa 7 na Point do João" (só para acompanhar) e "Pedir a conta". O CTA "Cobrar na Salão 1" vira opcional, atrás de uma regra da filial. O PK-13 encolhe.
- **§4.4 Mesa/PDV (PK-14):** o CTA passa a mandar para **outra** maquininha ("Mandar para a Point do João"), com "Imprimir pré-conta na Point". O cartão vivo diz onde está a cobrança, não "aqui".
- **§4.7 Caixa (PK-17):** vira a superfície principal. Entram a fila por maquininha, enviar, reenviar, pular, trocar de maquininha, "dividir em N" com envio em sequência, "Pedir a conta" e o vínculo de turno garçom ↔ maquininha. O PK-17 cresce.
- **§5.2 e §5.3:** dado novo de roteamento (maquininha ↔ garçom no turno, maquininha ↔ setor ou mesa), numa **migração nova**, sem editar a do PK-04. "Ficar com a Salão 1" sai do celular e vai para o Caixa e Configurações.
- **§3 (cenários):** novos cenários de fila, pular, vencer na fila, conta mudada com parte na fila, Pix da pré-conta pago com order viva, pedido de conta por engano.

### 4.2 O que fica igual
- PK-01 a PK-06: sondagem, mockup como lei visual, adaptador Orders, migração do PK-04, chave `TERMINAL_ORDERS` e Mini endurecida.
- PK-07 (núcleo, mais o estado novo), PK-08 a PK-11 (motion, avisos, rotas, pareamento) e PK-12 (componente único).
- PK-15 Conta, PK-16 Vender, PK-18 Recebimento, PK-19 (caixa, D+1, nota), PK-20 e PK-21.
- A convergência, a idempotência e a conferência no MP antes de "pago".

### 4.3 Pacotes novos (INFERÊNCIA de tamanho)
- **PK-22 Fila por maquininha** (servidor): estado `WAITING_TURN`, despacho da próxima ao fim da anterior, "pular" e "trocar", sem violar o índice de uma viva por aparelho.
- **PK-23 Roteamento e envio ao pedir a conta:** gancho em `request-payment`, regra da filial (desligada por padrão), garçom ou setor ↔ maquininha e divisão em N.
- **PK-24 Impressão na Smart:** `POST /terminals/v1/actions` (pré-conta com `{qr}`), na mesma fila da order, com impressão antes da order.
- **PK-25 Pré-conta com QR Pix e fechamento no servidor:** QR no ESC/POS (`GS ( k`), Pix sobre a `Bill` emitido com a pré-conta, reemissão se a conta mudar, cancelamento da order viva quando o Pix quita e regra "liberar a mesa sozinha ao quitar".
- **PK-26 (onda própria, depois) Pedir a conta pelo QR da mesa:** reverte `public-order.service.ts:777-797`, fica atrás de `PUBLIC_TABLE`.
- **SmartApp:** fora desta especificação, só depois da resposta do MP.
- **Ordem sugerida:** PK-22 → PK-23 → PK-24 entre PK-11 e PK-12. O PK-25 pode correr em paralelo com o PK-15, porque mexe em arquivos disjuntos.

### 4.4 Decisões do dono que entram na §9
- **D-12:** gatilho só pelo botão do Caixa, ou também envio automático ao pedir a conta.
- **D-13:** Smart por garçom ou por setor.
- **D-14:** pré-conta com QR Pix, e a mesa se libera sozinha ao quitar.
- **D-15:** abrir "pedir a conta pelo QR da mesa", o que reverte uma decisão registrada.
- **D-16:** o CTA de cobrar a Smart no celular do garçom fica (opcional) ou sai.
- **D-17:** como o garçom lança pedido sem celular (comanda de papel mais o caixa, um tablet fixo no salão ou só o SmartApp). Cobrar sem celular não resolve o lançamento.
- **D-18:** autorizar o e-mail ao MP sobre SmartApp ISV.
- **D-6:** sobe para a primeira posição.

---

## Fontes (todas lidas em 15/10/2026)

| Id | URL | Tipo |
| --- | --- | --- |
| F3 | https://www.mercadopago.com.br/developers/pt/docs/mp-point/overview.md | DOC: aparelhos de Orders (Smart 1/2, Pro 2/3) |
| F4 | https://www.mercadopago.com.br/developers/pt/reference/in-person-payments/point/orders/create-order/post.md | DOC: 409 `already_queued_order_for_terminal`, `expiration_time` PT30S-PT3H, `description` ≤150 |
| F5 | https://www.mercadopago.com.br/developers/pt/docs/mp-point/payment-processing.md ; https://www.mercadopago.com.br/developers/pt/docs/mp-point/notifications.md | DOC: padrão de 15 min, Atualizar, cancelar no aparelho, 6 eventos sem `at_terminal` |
| F6 | https://www.mercadopago.com.br/developers/pt/docs/mp-point/configure-printings.md ; https://www.mercadopago.com.br/developers/pt/reference/in-person-payments/point/impressions/create-terminal/post.md | DOC: impressão só Smart 1/2, 100-4096 caracteres, `{qr}`, mesmo 409 |
| F7 | https://www.mercadopago.com.br/developers/pt/docs/smartapps/overview.md | DOC: Main/Mini Apps, contato comercial antes, "privados ... uso exclusivo da empresa" |
| F8 | https://www.mercadopago.com.br/developers/pt/docs/smartapps/integrate-payment-flow.md ; https://www.mercadopago.com.br/developers/pt/docs/smartapps/terminal-features/configure-printings.md | DOC: `launchPaymentFlow`, callback, impressão de texto com tags |
| F9 | https://www.mercadopago.com.br/developers/pt/docs/smartapps/restrictions.md ; https://www.mercadopago.com.br/developers/pt/docs/smartapps/deployment.md | DOC: A910/N950, WebView proibida, OAuth, APK <50 MB, serial e `user_id` |
| F10 | https://github.com/mercadopago/point-smartapp-demo-android | Kit: criado em 30/06/2026, 7.2.0 em 05/08/2026, push em 15/10/2026 (gh api) |
| F11 | https://www.mercadopago.com.br/blog/integrar-point-sistema-comandas-restaurante | MKT 17/07/2026: "quando o garçom fecha a comanda"; modo PDV |
| F12 | https://www.mercadopago.com.br/blog/point-smart-2-restaurantes-bares-comandas-caixa | MKT 31/07/2026: "o garçom leva o terminal pelo salão"; "não é um sistema de gestão de comandas" |
| F13 | https://www.mercadopago.com.br/blog/aplicativos-organizacao-pagamentos-comandas-bar | MKT 03/09/2026: comanda em celular ou tablet e cobrança na Point; Point Tap |
| F14 | https://www.mercadopago.com.br/blog/point-mini-nfc-2-ou-point-air-2 | MKT 14/04/2026: Mini "Requer celular", app aberto |
| F15 | https://www.mercadopago.com.br/blog/solucoes-mercado-pago-simplificar-caixa-restaurante | MKT 02/10/2026: "conta impressa com o QR do pedido" |
| F16 | https://www.mercadopago.com.br/developers/pt/changelog/?page=17 | DOC: deep link do Point descontinuado em fev/2024 |
| F17 | https://www.diariodepernambuco.com.br/economia/2026/08/11720566-pix-amplia-participacao-nos-pagamentos-em-bares-e-restaurantes.html | IMPRENSA 08/2026 (Abrasel): crédito 41,5%, débito 25,1%, Pix 20,5% |
| F18 | https://www.mercadopago.com.br/developers/pt/docs/llms.txt | DOC: índice sem seção de Tap to Pay ou Point Tap para terceiros |
| F20 | https://saipos.com/saipos-garcom ; https://saipos.com/gestao-financeira/smart-pos | MKT: app no celular, tablet ou SmartPOS; MP não citado |
| F21 | https://consumer.com.br/aplicativo-para-garcom | MKT: app do garçom no celular manda o valor para a maquininha; diz atender Point Mini/Smart/Pro |
| F22 | https://intercom.help/suitableapp/pt-BR/articles/12132631-ativar-garcom-suit-waiter | DOC do fornecedor 24/07/2026: app na maquininha, R$ 29,90/mês por usuário, sem MP |
| F23 | https://www.rabiscaai.com.br/maquininha-integrada | MKT: dentro da Cielo Smart; na Point "recebem a cobrança direto do Balcão, sem instalar nada" |
| F24 | https://vexmenu.com/funcionalidades/pdv-restaurante ; https://anota.ai/home/funcionalidade/salao-de-restaurante/ | MKT: cobrança vai do sistema para a Point; Anota AI na Maquinona |
| F25 | https://lp.stone.com.br/partnerprogram/homologacao/ | DOC: até 5 dias úteis no mundo físico; deploy de segunda a quinta |
| F26 | https://developer.pagbank.com.br/docs/homologacao-smartpos | DOC 26/08/2026: cadastro comercial obrigatório; 7 dias úteis |
| F27 | https://github.com/DeveloperCielo/LIO-SDK-Sample-Integracao-Local | DOC: Cielo Smart até 15/10/2025; WebView proibida; certificação |

NÃO ACHADO em todas as pesquisas:
- proporção de restaurantes com um aparelho ou com dois;
- proporção de quem paga na mesa ou no caixa;
- SmartApp de restaurante publicado;
- regra sobre ISV no SmartApps;
- prazo de homologação do MP;
- API do Point Tap ou do Tap to Pay para terceiros.

NÃO MEDIDO, só no aparelho:
- o que a Smart mostra numa order;
- o tempo da impressão na fila;
- o motivo do cancelamento feito no aparelho.

Código citado: worktree `plano-fiscal`, ramo `feat/nota-fiscal-maquininha`, lido pela pesquisa de autoatendimento (seção B) e não reconferido nesta síntese.
