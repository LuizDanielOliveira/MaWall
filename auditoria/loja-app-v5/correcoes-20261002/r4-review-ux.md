# R4: revisão de UX do código (03/10/2026, 09:45–10:05)

Revisor de UX independente, só leitura. Escrevi só este relatório e as capturas em `r4-review-ux/`. Árvore: `fix/loja-v5-r4` sobre `93533cfd`, com a R4 não commitada; `apps/menu/dist` de 09:32 (nenhuma fonte de `apps/menu/src`, `apps/web/src`, `services/api/src` ou do gate mais nova que ele, conferido com `find -newer`). Não fiz commit, add, stash, checkout nem install, e não toquei na Railway.

Navegador só pelo PowerShell e com o semáforo `r3-browser.lock` (rótulo `r4-review-ux`, das 09:51 às 09:58, devolvido sem Chrome vivo). Para medir o que o gate não fotografa, usei uma **cópia do gate em scratch** (`scratchpad/r4-review-ux/gate-ux.mjs`, gerada por `make-copy.mjs` e `make-copy2.mjs`). Os remendos ficaram só nela: capturas, dois estados do acompanhamento e dois percursos de variante.

## Veredito: **APPROVE-WITH-CHANGES**: 0 blocker, 4 major, 9 minor

O que a R4 prometeu de UX **funciona**:
- o motivo fechado do 402 escolhe a saída do bloco;
- o acompanhamento para de dizer "O prazo de pagamento terminou";
- a linha "No celular" mede o que a loja desenha: refiz a prova, com **1.423 frases e 0 divergência**;
- a regra das duas linhas **não regrediu** em nada que eu medi.

Os quatro majors não quebram dinheiro e não violam as duas linhas. Eles são saídas que não levam a lugar nenhum e ruído que a própria casa produz:
1. **M1:** depois da recusa por valor (e por dado), o rodapé ainda oferece "Pagar com cartão", que dá a mesma recusa (medido);
2. **M2:** o acompanhamento promete "Pix ou outro cartão" sem caminho real para o cartão, e promete Pix na loja que não tem Pix;
3. **M3:** o texto **padrão** do Clube, escrito por nós, tem 3 linhas, e a aba avisa o dono para encurtar um texto que ele não escreveu;
4. **M4:** o pacote das 25 regressões é bom para engenheiro e difícil para o dono.

---

## 1. O que medi (comando → resultado)

| # | O quê | Resultado | Recibo |
|---|---|---|---|
| U1 | Cópia do gate, `--include-conditional-online-payment --journey=card-online-refused --journey=card-online-declined --journey=card-online-refused-data --viewport=mobile`, com captura do bloco da recusa a **360 px** | Os três blocos com **2 linhas** e botões de 298×44. `refused` (AMOUNT): só "Trocar para Pix", bloco de 131 px. `declined` (emissor): "Trocar para Pix" e "Usar outro cartão", 183 px. `refused-data` (CARD_DATA, variante minha): "Trocar para Pix" e "Corrigir dados", 183 px | `r4-review-ux/checkout/*-360.{png,json}` |
| U2 | Variante `card-online-refused-again`: depois da recusa por VALOR, tocar o "Pagar com cartão" do rodapé | O rodapé dizia "Pagar com cartão · R$ 32,00". Contagem no dublê, antes → depois: **tokens 1 → 2, criações 1 → 2, recusas 1 → 2**, e a mesma frase de novo | `r4-review-ux/checkout/card-online-refused-again.json` |
| U3 | Cópia do gate, `--only-message-states` filtrado para os estados do acompanhamento, com dois estados meus: **sem Pix** (`pix: "disabled"`) e **com código e total** (A12, R$ 32,00) | `status: passed`, 12 capturas (360 e 390, claro e escuro), 0 violação das duas linhas | `r4-review-ux/acompanhamento/*.png` |
| U4 | `node apps/web/scripts/measure-storefront-phone-lines.mjs` (o script de prova do implementador, rodado por mim) | `status: passed`, 17 lugares, **1.423 frases comparadas, `failures: []`**. A seção `gate` reproduz os números do relatório: aviso 1/2/5, banner 1/2/2, story 1, Clube 1/2/**3**, botão 1 | `scratchpad/r4-review-ux/phone-lines-reviewer.{json,txt}` |
| U5 | Pacote `r4-admin-regressoes/index.html` aberto por CDP a 390 (claro e escuro) e a 1280 | Sem rolagem lateral (`scrollWidth = clientWidth`; a tabela larga fica dentro do `<details>`, que rola). Página com **44.805 px a 390** (~53 telas) e 33.013 px a 1280; 25 cartões e 50 `<details>` | `r4-review-ux/pacote/*.png` |
| U6 | Recibos do implementador, lidos: `r4-loja-final-menu-browser-{beta,online,public-link}.json` e `r4-loja-final-menu-message-states.json` (build de 09:32) | Os três perfis `passed`, com **0 violação** em 11, 29 e 25 superfícies de percurso e **48 estados** cada. O perfil de entrega com pino reprova só por falta de `VITE_MAPBOX_PUBLIC_TOKEN` (ambiente); o `delivery-simple` passa | arquivos citados |
| U7 | Conferência das afirmações do pacote no `git log` | Baseline completa em `205652ab` (#339, 24/09 19:32). "Sinapse Chegada" em `f2db1e95` (#387, 28/09). O seletor de seções em `736d2c87` (30/09). Batem | — |

---

## 2. A recusa do cartão no checkout (k1)

**O que está bom.**
- O título curto e o motivo do servidor cabem em **2 linhas a 360** nas três famílias que medi.
- Na recusa por valor, "Usar outro cartão" **sumiu**, como a revisão da R3 (m7) pedia.
- Sem Pix online, a primeira saída vira "Escolher outra forma de pagamento".
- Os botões têm 44 px, a 12 px ou mais da borda do aviso. Não há toast.
- A reserva curta (`said.length <= 50`) protege a regra contra uma API antiga com frase longa.

### M1 (major): o rodapé continua oferecendo a saída que o bloco acabou de tirar

**O que se vê** (`checkout/card-online-refused-360.png`).
- Logo abaixo do bloco, com "Nada foi cobrado: valor não aceito no cartão." e o único botão "Trocar para Pix", o rodapé fixo segue com o botão primário laranja **"Pagar com cartão · R$ 32,00"**.
- São dois botões laranja cheios, um sobre o outro. O maior manda fazer exatamente o que não vai funcionar.

**O que acontece no toque** (U2).
- `CheckoutScreen` não zera `cardPrepared` na recusa: o `catch` de `CARD_DECLINED_CODE`, `CheckoutScreen.tsx:1025-1039`, só grava `cardRefusal`.
- O toque sela um **token novo** com o mesmo cartão e abre um **segundo ticket**, que recebe **a mesma recusa** (tokens 1 → 2, criações 1 → 2).
- Nada é cobrado, mas é um laço. Cada volta gasta uma tentativa do teto de tentativas e um pedido recusado no painel da loja.

**Onde mais vale.** O mesmo laço existe nas recusas determinísticas por dado: CPF, e-mail, dados do cartão e parcelas. O mesmo corpo leva à mesma recusa. Já nas do emissor ("libere a compra no banco", "confirme no app do banco"), tentar de novo pelo rodapé é legítimo.

**Conserto sugerido** (é tela, fora dos blocos congelados; mesmo assim, levar o diff exato ao revisor de pagamento):
- no `catch`, quando `cardRefusalReason` é de família da criação (todas menos `ISSUER_DECLINED` e `GENERIC`), fazer `setCardPrepared(false)`, para o rodapé voltar a pedir o cartão;
- em `AMOUNT`, o rodapé não oferece cartão para este total. O verbo vira o da saída ("Trocar para Pix") ou fica desabilitado com a razão no próprio botão;
- uma asserção no percurso `card-online-refused`: depois da recusa por valor, **nenhum** controle visível diz "Pagar com cartão".

### m1 (minor): "Corrigir dados" apaga tudo

`retryWithAnotherCard` remonta o formulário (`cardFormKey + 1`). `CardPaymentForm` nasce com `EMPTY_CARD_HOLDER_FIELDS` (`CardPaymentForm.tsx:106-108`). Quem errou só o CPF ou o e-mail redigita número, validade, CVC, nome, CPF e e-mail.

O rótulo promete corrigir, mas a tela pede para começar de novo. Duas saídas:
- guardar nome, CPF e e-mail na remontagem (só os campos seguros precisam nascer de novo) e focar o campo do motivo: CPF em `PAYER_DOCUMENT`, e-mail em `PAYER_EMAIL`, parcelas em `INSTALLMENTS`;
- ou dar ao botão o nome do que ele faz ("Digitar o cartão de novo").

Em `INSTALLMENTS`, "Corrigir dados" ao lado de "escolha outras parcelas" também não casa: "Escolher parcelas" casaria.

### m2 (minor): na recusa do emissor, o botão contradiz a frase em 3 das 6 frases

Com `ISSUER_DECLINED` o botão é sempre "Usar outro cartão". Ele casa com "o cartão está sem limite" e "este cartão não passou". Não casa com:
- "confira os dados do cartão" (a frase do percurso `card-online-declined`, `checkout/card-online-declined-360.png`);
- "confirme no app do banco";
- "libere a compra no banco".

Nessas três, a saída natural é **o mesmo cartão**. O botão faz a coisa certa (o formulário limpo aceita o mesmo cartão), só o nome erra. Como o contrato não abre o balde do emissor (de propósito), o conserto é um rótulo neutro que sirva às seis, por exemplo "Tentar com cartão" ou "Digitar cartão de novo".

---

## 3. O acompanhamento do cartão recusado (k2)

**O que está bom.**
- `paymentView=v2` é aditivo: o dublê do gate só responde `CARD_REFUSED` a quem manda o parâmetro, e o estado reprova se a tela voltar ao texto velho.
- O título "Cartão recusado" e o corpo cabem em 2 linhas a 360 e 390.
- O motivo do ticket e o bloco de pagamento não repetem "nada foi cobrado" uma terceira vez.
- A linha do tempo e a previsão somem.
- "Pedir de novo com Pix" monta um pedido **novo**, e o carrinho já foi limpo em `completePlacement`, então os itens não dobram.

Capturas: `acompanhamento/acompanhamento-cartao-recusado-*`, `…-com-codigo-*` e `…-sem-pix-*`.

### M2 (major): a frase oferece duas saídas, e só uma existe (às vezes nenhuma)

- **Com Pix online.** O corpo diz "Nada foi cobrado. Peça de novo com Pix **ou outro cartão**." Só existe "Pedir de novo com Pix". "Outro cartão" depende de "Fazer outro pedido", um link pequeno que leva ao cardápio **vazio**: o cliente monta a sacola de novo, item por item.
- **Sem Pix online** (`acompanhamento-recusado-sem-pix-360-claro.png`). O corpo continua prometendo **Pix**, que a filial não recebe. `onRetryWithPix` é `null` (`App.tsx`, `refusedOrder && pixOnline`), e sobra como saída o link pequeno "Fazer outro pedido", sob "A filial ainda não publicou um telefone de contato." A frase mente sobre a saída, que é o mesmo erro que a R3 corrigiu no checkout ("prometer Pix que a loja não recebe").

**Conserto sugerido:**
- a ação vira "Pedir de novo" (`onReorder`) e existe **sempre** que os itens estão no aparelho. Com Pix, chega ao fechamento com o Pix escolhido; sem Pix, sem forma pré-escolhida;
- a frase depende da filial: com Pix, "Nada foi cobrado. Peça de novo com Pix ou outro cartão."; sem Pix, "Nada foi cobrado. Peça de novo com outro cartão.";
- o estado novo `acompanhamento-recusado-sem-pix` entra em `MESSAGE_STATES` com `forbid: /Pix/`.

### m3 (minor): a captura do estado do dono mostra "Total do pedido R$ 0,00" e "Pedido enviado"

As duas vêm do dublê, não da tela: `totalCents: gate.lastTotalCents ?? 0`, e sem `displayCode`. Com total e código (o meu estado `com-codigo`), aparecem "Pedido A12" e "R$ 32,00".

Como as capturas são o que o dono olha, o estado `acompanhamento-cartao-recusado` deveria semear `totalCents` e `displayCode`. Hoje a evidência mostra um pedido de R$ 0,00.

### m4 (minor): ações de pedido vivo num pedido morto

O desfecho recusado ainda mostra:
- "Copiar link do pedido" e "Compartilhar pedido", em dois botões grandes;
- "Guarde este link para acompanhar." (390).

Não há o que acompanhar nem compartilhar num pedido que não vai existir. Com `refused`, esses três somem, e "Pedir de novo" sobe na tela.

Borda que não medi:
- `TrackingScreen` marca o desfecho por `paymentStatus === 'CARD_REFUSED'` em qualquer degrau, e `DoneScreen` só em `PENDING_REVIEW` ou desfecho ruim;
- num `PENDING_REVIEW` com `CARD_REFUSED` (corrida entre a cobrança e o ticket), `canCancel` continua verdadeiro e "Cancelar pedido" aparece ao lado de "Pedir de novo com Pix".

Vale um teste de comportamento.

### Nota (não é achado): a recusa por valor no acompanhamento sugere "outro cartão"

O k2 não leva o motivo, de propósito. Logo, quem perdeu o 402 de uma recusa por **valor** lê "ou outro cartão", que não resolve. É raro (o 402 é a regra) e aceitável. Fica registrado.

---

## 4. A linha "No celular" da aba (E12)

**Exata, medida de novo** (U4): rodei o script de prova eu mesmo, com 1.423 frases nos 17 lugares, a loja de verdade (`apps/menu/dist`) contra o `measurePhoneLines` transpilado no painel (`apps/web/dist`), e deu **0 divergência**.

A régua é a certa:
- 360 px, a largura mais estreita da regra;
- celular emulado, sem a barra de rolagem clássica;
- as mesmas fontes, nas mesmas versões (`@fontsource-variable/*` 5.3.0 nos dois apps; o painel as importa em `main.tsx`);
- a mesma contagem de caixas de linha do `messageLinesProbe`.

O aviso do dia mede `.shop-home-aviso > p`, que é o único lugar onde a loja mostra o aviso (`HomeContent.tsx:37`).

**Útil e sem ruído no uso normal.**
- Um número pequeno ("1 linha", "2 linhas") ao lado do contador de caracteres, sem linha nova.
- A frase de aviso só aparece embaixo do campo quando passa de 2.
- Na faixa do Início, a pílula aparece só quando passa ("5 linhas no celular").
- Nunca bloqueia salvar e nunca vira toast.
- O leitor de tela ouve a frase pelo `aria-describedby`.
- Nas capturas do implementador (`r4-admin/e12-capturas/`), o número bate com o celular da prévia: banner 2+2 e Clube 3.

### M3 (major): o texto padrão do Clube, nosso, tem 3 linhas, e a aba manda o dono encurtar

"Peça o que você gosta e troque seus pontos por recompensas." é o padrão do teaser do Clube, em:
- `services/api/src/public-store/storefront-loyalty-teaser.ts:25`;
- `apps/menu/src/loyalty-teaser.ts:19`;
- os dicionários do painel.

A loja o desenha em **3 linhas** a 360 (U4; capturas `storefront-mobile-clube-banner.png` e `storefront-short-clube-banner.png`, celular da prévia com 3 linhas). O dono que abre o editor do Clube pela primeira vez vê "⚠ 3 linhas" e "No celular: 3 linhas. Encurte para caber em 2." sobre um texto que ele nunca escreveu.

O gate do painel **prende** isso como esperado (`STOREFRONT_PHONE_LINES.club`, `clubDescription: 3`). Isso tem dois efeitos:
- é o primeiro contato do dono com o contador, e ele desconfia do número ou da casa;
- toda loja com o Clube ligado e sem texto próprio mostra ao cliente um texto que a regra da casa reprova.

**Conserto sugerido:**
- encurtar o padrão nos três lugares para caber em 2 linhas a 190 px, medindo com o script (por exemplo, "Peça e troque seus pontos por recompensas.");
- passar a expectativa do estado `clube-banner` para 2. Não é afrouxar: o texto da fixture muda junto;
- criar um estado com uma descrição digitada de 3 ou mais linhas, para o caminho do aviso continuar coberto, como o `aviso-celular-passa`;
- se o padrão é gravado por loja no banco (não conferi), as lojas que já salvaram o texto velho seguem avisadas até alguém editar. Vale olhar.

### m5 (minor): a unidade da regra no banner diverge entre a aba e a guarda da loja

**A aba** mede cada campo do banner sozinho (chamada, título, subtítulo, cada um com no máximo 2). **A guarda da loja** põe `.shop-banner__copy` **inteiro** na lista `MESSAGE` (`check-menu-browser-quality.mjs:5748`), com chamada, título e subtítulo contados como **uma** mensagem de no máximo 2 linhas.

Pela régua da loja, qualquer banner com os três campos preenchidos reprova: 1+1+1 já dá 3. O banner da fixture da aba (1+2+2 = 5 linhas, tudo verde na aba) seria 5. Ninguém viu isso porque a `STORE_FIXTURE` da loja **não tem banner**: a regra existe na lista e nunca mediu nada.

Conserto: decidir a unidade e ter uma régua só. O natural é por campo, como a aba: na guarda da loja, `.shop-banner__copy > strong` e `.shop-banner__copy > span:not(.shop-banner__eyebrow):not(.shop-banner__offer)`, mais um estado de mensagem com banner para a regra passar a medir de verdade.

### m6 (minor): a prévia "Como o cliente vê" mostra o aviso de fechada antigo, em 3 linhas

Na captura `storefront-desktop-aviso-celular-passa.png`, o celular da prévia diz "A loja está fechada agora. / Abre às 11:00. Dá para ver o cardápio, mas não enviar pedido.". Isso vem de `preview.pt-BR.ts:176-177`.

A loja real, desde o polimento da R3, diz "Fechado · abre hoje às 11:00" e "Veja o cardápio e peça quando abrir.", em 2 linhas. Fica o contador de linhas, exato, ao lado de uma prévia que desenha uma mensagem de 3 linhas que o cliente não vê. O defeito vem de antes, mas mora no mesmo quadro e mina a confiança do dono no número. Conserto: alinhar as frases de fechada, pausada e sem horário da prévia às da loja (`strings.ts`, `closedBanner*`).

### m7 (minor): mede no navegador de quem administra

A conta roda no motor do dono: Chrome, Edge ou Safari no computador dele. A prova (U4) é Chrome contra Chrome. No iPhone do cliente (WebKit), a quebra pode mudar uma palavra na fronteira da segunda linha.

Sugestão barata: quando a última linha medida passar de ~85% da largura e o total for 2, o chip diz "2 linhas (no limite)". Com isso o dono sabe que um iPhone pode quebrar em 3. Nit no mesmo lugar: "Encurte para caber em 2." fica mais claro como "Encurte para no máximo 2 linhas.".

---

## 5. O pacote das 25 regressões para o dono (`r4-admin-regressoes/index.html`)

**O que está bom.**
- As 25 caem em **4 grupos por causa**, cada um com a recomendação ("aceitar") no topo, e a página diz que nada foi regravado.
- Os números e as linhas cruas do portão ficam dobrados em `<details>`.
- Funciona a 390 sem rolagem lateral, e no escuro.
- As afirmações de fato batem com o `git log` (U7).
- O grupo das Entregas pede ao dono o que só ele sabe julgar: "conferir na captura que o seletor de cima da lista saiu por querer".

### M4 (major): escrito para quem conhece o gate, não para o dono

1. **Jargão no que ele lê primeiro**: "portão do navegador", "baseline estrutural", `1e567491 (R0)`, "contêiner Linux", "âncoras 42 a 44", "faixa de texto visível (caracteres, de 32 em 32)", "tolerância de altura é 24 px".
2. **A decisão é dirigida a um engenheiro.** "Aceitar = rodar `pnpm check:web:browser:rebaseline` no contêiner Linux… mesclar as duas baselines" não diz ao dono **o que responder**.
3. **As imagens pedem leitura técnica.**
   - As caixas tracejadas da "baseline esperava" são desenhadas sobre a tela **de hoje**, então apontam para um lugar onde a coisa já não está.
   - Os rótulos são índices de âncora (`0`, `1`, `4`, `6`, `11`), e no cartão do celular o "4" e o "11" se sobrepõem (`pacote/pacote-cartao11-1280.png`).
4. **É longo e repetido.** 25 cartões repetem o mesmo "O que mudou" e o mesmo "Por quê" do grupo (dez vezes o mesmo parágrafo no grupo da Sinapse Chegada), com quatro imagens cada: 44.805 px no celular, umas 53 telas.

**Conserto sugerido** (sem mudar nada do que está provado, só a camada de cima):
- um bloco "Para você decidir" de uma tela, com **4 cartões, um por grupo**. Cada cartão tem uma captura limpa de hoje, sem caixas ou com uma caixa cheia com o nome em palavras ("menu de Configurações: uma aba a mais"), uma frase do que mudou e uma do porquê;
- no fim, uma pergunta só: "Responda **aceito os 4** ou diga qual tela quer consertar; a regravação e a conferência das capturas ficam com a gente";
- os 25 cartões atuais descem para "Detalhes técnicos (25 linhas do portão)", dobrado;
- detalhe de exatidão: "baseline gravada em 24/09… Nada foi regravado" omite que a baseline foi **ajustada à mão** em 03/10 (R3, `admin-sinapse-off`, botão da Sinapse em 131 entradas). Uma frase resolve.

---

## 6. A regra das duas linhas: nada regrediu

- **Gate do implementador** (U6): 0 violação nos três perfis, nas 11 + 29 + 25 superfícies de percurso e nos **48** estados (os 44 da R3 mais os 4 do acompanhamento).
- **As minhas medidas**: os três blocos de recusa a 360 com 2 linhas (U1), os dois estados novos do acompanhamento a 360 e 390 com 0 violação (U3), e os botões com 44 px e sem aperto.
- **Os títulos de erro do servidor** encurtados pela R4 (`public-store-error-copy.ts`) melhoram a pendência 2 do polimento da R3: título com no máximo 50 caracteres, mais a dica da loja, dá ~80. Nenhum percurso do gate passa por eles, como antes. Nit: "Peça ao garçom para abrir a mesa." emendado a "Nada foi cobrado. Ajuste e envie de novo." soa estranho, e "Mesa não achada" destoa do "Não achamos esta mesa." da home.
- **A extração m20** (frases do Clube, carteira, entrada e conta para `strings-account`/`strings-app`) mudou o lugar, não o texto, nas frases que conferi. As frases descritivas longas dessas telas continuam fora da guarda, como a R3 registrou (pendência 4 do polimento).
- **O pedido na mesa com a conta ainda carregando** agora diz "Confirme a conta ou siga como visitante." (39 caracteres) antes do `submit` congelado, no lugar da frase de 80 que dava 3 linhas. Bom.

## 7. O que levar ao dono

- M1 e M2 mexem só em tela (`CheckoutScreen`, `DoneScreen`/`TrackingScreen`, `App.tsx`). Mesmo assim, o M1 muda quando a loja pede um token novo, então vale levar o diff exato ao revisor de pagamento antes do merge.
- M3 é decisão de texto: o padrão do Clube. Precisa de uma frase curta aprovada.
- M4 é só a camada de leitura do pacote; as provas embaixo dela estão certas.
