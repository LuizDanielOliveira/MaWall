# Maquininha no MaWall: mockup do desenho aprovado (PK-02)

`mockup.html` é o desenho estático e interativo da cobrança na maquininha, feito a partir de [`especificacao.md`](especificacao.md). Ele mostra o bloco "Cobrar no cartão" nas cinco telas (Garçom, Mesa/PDV, Conta, Vender, Caixa) e o pareamento em Configurações > Recebimento, com os textos reais da §3 e o motion da Brasa v2 (§7).

**O desenho já está aprovado (D-1, §9, 15/10/2026).** O dono aprovou o desenho da especificação: o resumo, a §1, a §4 e a §7 são a lei visual. Este mockup materializa essa lei e não pode contrariá-la. Onde ele se afasta da especificação, **vale a especificação** até o dono decidir ou a §4.4/§4.9 ser emendada. Cada afastamento está em [Divergências da especificação](#divergências-da-especificação-que-pedem-decisão-do-dono). O componente do PK-12 segue a especificação e usa o mockup como referência onde os dois concordam.

## Revisão de 15/10 (regra 8 do dono): o Garçom pode mudar

A linha 3 da especificação registra a revisão de 15/10/2026: o garçom vai à mesa só com a maquininha, com o modo novo **Conta na Mesa**, e diz que [`especificacao-v2.md`](especificacao-v2.md) vence a especificação onde as duas divergirem. **Esse arquivo ainda não está no ramo** (`feat/nota-fiscal-maquininha`, conferido em 15/10). Por isso este mockup desenha a especificação de hoje e:

- **a superfície Garçom (celular) fica sujeita à v2.** O que está desenhado nela (o bloco no checkout, a folha acima do rodapé, a pílula) pode mudar quando a v2 chegar; não vale como lei visual do Garçom antes de a v2 ser conferida contra ela;
- as outras quatro telas e o pareamento seguem a especificação de hoje;
- escrever a v2 é tarefa de outro pacote; quando ela entrar no ramo, o Garçom deste mockup é revisto contra ela.

## Como abrir

- Dê dois cliques em `mockup.html`. Abre em qualquer navegador atual (Chrome, Edge, Safari 16.4+), sem servidor e sem instalar nada.
- O arquivo é um só: CSS e JS ficam dentro dele. A única coisa de fora são as fontes da casa (Space Grotesk, Hanken Grotesk, JetBrains Mono) pelo Google Fonts. Sem internet, ele usa as fontes do sistema e funciona igual (medido: ver abaixo).
- A página lembra as suas escolhas (tela, aparelho, largura, tema) neste navegador. Para começar do zero, limpe os dados do site.

## O que cada controle faz

| Controle | O que muda |
| --- | --- |
| **Superfície** | A tela em volta do bloco: Garçom (celular), Mesa / PDV, Conta (folha Receber), Vender (balcão), Caixa (contas a receber) e Configurações › Recebimento (o assistente de pareamento). |
| **Aparelho** | Point Mini (pelo app, o caso de hoje), Smart, Pro e Virtual (a maquininha do sandbox, com a bandeja do simulador no cartão). |
| **Fase** | As fases do cliente da §2.2, agrupadas em "Antes de enviar", "Envio e espera", "Dúvida e atenção" e "Desfecho", mais `choosing` (só na Mesa com a Pro: as parcelas no cartão vivo antes de "Enviar", §4.4). A Mini tem as dela (`link_waiting`, `link_suggested`, `link_choosing`, `link_none`, `link_linking`). Em Configurações, os passos do assistente. |
| **Cenário da fase** | A variação da fase, com o id da §3 (por exemplo, `declined` tem S39, S40, S41 e S42). O texto da tela muda junto. |
| **Largura** | 360, 390, 768 ou 1280 px. A moldura fica com essa largura de verdade e é reduzida só para caber na sua janela (a etiqueta "escala" mostra quanto). |
| **Tema** | Sistema, Claro ou Escuro. Os tokens são os de `apps/web/src/design-system/v2/tokens.css`, nos dois temas. |
| **Movimento reduzido** | Liga o modo Silêncio (§7.5): estado final sem caminho, o pavio vira texto, o voo some, os números vão direto ao valor final, o botão mostra "Enviando…" no lugar do anel. |
| **Câmera lenta** | Multiplica cada duração da Brasa por 4 para inspecionar uma coreografia quadro a quadro. Só existe no mockup. |
| **Reproduzir coreografia** | Toca uma das coreografias da §7.4 na tela escolhida. O "Roteiro da coreografia" mostra os tempos e acende a linha que acabou de tocar. |

O quadro também responde ao toque. "Cobrar" envia, "Cancelar" cancela, a bandeja da maquininha virtual aprova, recusa ou pede conferência, e "Já cobrei", "Cobrou outro valor?" e "Usar Visa •••• 1234" fazem o caminho da Mini. Na Mesa, os azulejos Débito e Crédito escolhem o tipo. Um botão recém-trocado engole o toque nos primeiros 300 ms (a guarda do polegar), e o painel "Leitor de tela e háptica" registra o que aconteceu.

A **Ficha da fase** mostra:
- a fase do cliente e a do servidor;
- o papel ARIA, a cadência da consulta, o motion e a háptica;
- a altura da célula na largura escolhida, dizendo se ela é a da especificação ou uma divergência medida aqui;
- cada frase com a contagem de caracteres e as linhas medidas na largura escolhida, com a etiqueta de origem por linha (§3 Sxx ou "proposta"), e a linha de estado quando ela é proposta.

**Auditoria no console.** Abra o console do navegador e rode `__maq.audit()`. Ela varre as 5 telas × 4 aparelhos × débito e crédito × cada fase e cenário × 360/390/768/1280 px e devolve o que mediu: rótulos de botão cortados (`scrollWidth > clientWidth` em todo `.ds-btn-content` visível), botões que passam da própria caixa, títulos e linhas com mais de uma linha (pelos retângulos do texto), dinheiro partido entre linhas, rolagem para o lado e, por tela, família e largura, a altura natural da fase mais alta e o lugar do primário. Os números da seção [Medido](#medido-neste-mockup-chrome-sem-janela-15102026) saem dela.

## Onde mora o primário em cada tela (§4.9)

O polegar não se move (§0.1, ideia 5): o slot primário fica sempre no mesmo lugar e troca de rótulo ali.

| Tela | Slot primário | Cartão vivo |
| --- | --- | --- |
| Garçom (celular) | o botão do rodapé fixo | folha acima do rodapé |
| Garçom ≥ 40rem, Conta, Vender ≥ 1024 | o botão do próprio bloco; no cartão vivo, embaixo à esquerda (cartão < 40rem) ou embaixo à direita (cartão ≥ 40rem) | no lugar do bloco |
| Mesa / PDV | **o gatilho do cartão de ação**, entre "Gerar QR Pix" e o registro ("Cobrar R$ 54,00 na Salão 1" vira "Aguardando o cartão", "Aprovou na maquininha", "Cobrar de novo R$ 54,00", "Liberar mesa"; com a Pro e crédito, "Enviar" depois das parcelas) | a faixa "Em curso", só com as secundárias (no máximo 2) |
| Vender ≤ 760 px | o botão da barra do total, a toda a largura, com o que falta na linha de cima | folha acima da barra |
| Caixa | sem cobrança viva, **o 1º botão rápido "Cartão"** (§4.7), sempre com esse rótulo; o nome acessível diz a ação inteira ("Cartão: Cobrar R$ 54,00 na Salão 1"). Com cobrança viva, o botão do próprio cartão, com o rótulo inteiro | na própria linha; ações à direita quando o cartão passa de 40rem |

**Botão nunca espremido.** Todo `.ds-btn` tem `min-inline-size: max-content`: o rótulo inteiro sempre cabe. No cartão estreito (< 40rem), primário e secundária dividem a linha quando os dois cabem inteiros; quando não cabem, a secundária sobe (`flex-wrap: wrap-reverse`) e o primário fica no pé do cartão, no mesmo lugar. No cartão largo (≥ 40rem), as ações ficam numa coluna do tamanho do rótulo mais longo, presas embaixo à direita; a partir de 60rem (a linha do Caixa no desktop) o cartão vira três colunas: glifo e valor, frase, ações.

## Coreografias (§7.4)

| | Nome | O que observar |
| --- | --- | --- |
| A | Envio | Peso e Brasa no botão; o cartão nasce do toque; o ponto voa da conta até a tela do glifo (+120 ms) e o valor aparece lá (+640 ms). No celular, a barra do rodapé vira a folha (FLIP). |
| B | Na maquininha | As ondas e o ponto do chip respiram 3 vezes e param. Depois disso só o relógio muda, uma vez por segundo. |
| C | Aprovado | ✓ desenhado no glifo, o ícone salta, o comprovante chega (+36), o botão troca no lugar e arma (+300), o ponto sai do cartão (+480) e pousa em "Pago"; **só então** (+1000) Pago e Falta rolam dígito a dígito; em +1400 "Conta quitada" nasce na mola. |
| C′ | Pagou antes de cancelar | C sem o voo, em verde, porque o veredito é pago. |
| D | Recusado | ✕ em dois traços, borda no tom de perigo, sem tremor; "Cobrar de novo R$ 54,00" arma em +300 ms. |
| E | Cancelado | As ondas recolhem, o glifo recua, o valor é riscado, o cartão sai e o recado fica fora dos ramos. |
| F | Vencido | O pavio dos últimos 30 s (aqui acelerado para 3 s) chega a zero e fica; o recado é âmbar. |
| G | Conferência e atenção | Na conferência, "?" desenhado e o anel âmbar respira 3 vezes. Em "falta lançar" (attention), o glifo e o ícone mostram o ✓ verde do cartão aprovado com o crachá âmbar. Nada de verde sem prova; nada de "?" fora da conferência. |
| H | Retomada | F5: tudo aparece pronto, sem animação, com "Retomado" por 6 s. |
| I | Indisponível | Nenhum cartão nasce; o motivo entra sob o botão. |
| J | Troca de aparelho | O glifo antigo sai, o novo entra, o apelido no botão troca e o chip ganha um anel. |
| K | Mini | O cartão nasce sem voo; achou um pagamento: o candidato sai do glifo (Trânsito ao contrário); o toque na linha registra e roda C: o ponto sai da linha escolhida em +480 e Pago e Falta rolam em +1000. |
| L | Folha do garçom | A barra vira a folha, que recolhe numa pílula de 56 px e volta. |
| M | Cancelar na Pro | A instrução troca no lugar do Cancelar e o contorno da tecla vermelha se desenha uma vez. |
| P | Pareamento | Os seis passos de Configurações, com os pontos que acendem em fila, o reinício que pulsa 3 vezes e o anel de "pronta". |

### Dinheiro: o valor do pagamento, nunca o da conta, e a próxima parte

- **Mini.** Um toque registra **o valor do candidato tocado** (§3 S73). Com um candidato de R$ 45,00 numa conta de R$ 54,00, o aprovado mostra Pago R$ 45,00 e Falta R$ 9,00, o primário vira "Cobrar próxima · R$ 9,00" (§2.2) e o cartão termina em "Pago R$ 45,00 · faltam R$ 9,00" (proposta). "Liberar mesa" só aparece com a conta quitada. O mesmo vale para o caminho "Nenhum cartão" → "Cobrou outro valor?" → candidato menor. Com dois candidatos (S72), o comprovante é o do cartão tocado.
- **Próxima parte (§1.2 passo 6, S04).** "Cobrar próxima" não envia nada e não recomeça a conta: o bloco volta ao idle **com a próxima parte pré-selecionada** e Pago e Falta onde estavam. Depois de S73: "Cobrar R$ 9,00 na Mini", Pago R$ 45,00, Falta R$ 9,00. Depois de S04: "Cobrar R$ 32,00 na Salão 1", Total R$ 86,00, Pago R$ 54,00, Falta R$ 32,00. O envio seguinte cobra essa parte (o glifo, o "Copiar", as frases e o campo da tela mostram o valor dela) e, aprovada, a conta fecha em "Liberar mesa" / "Finalizar" / "Nova venda". Só esse botão de fim, ou trocar de tela, largura ou aparelho, recomeça a demonstração em R$ 54,00.
- O "falta" do cabeçalho da folha Receber (Conta) é o mesmo número da tela e rola junto com Pago e Falta.

### Leitura adotada onde a especificação permite duas

- **Pro em `on_device`.** A tabela da §2.2 diz "Cancelar (Smart) **ou** a instrução (Pro)"; a S45 e a coreografia M descrevem o caminho do 409 (o operador toca Cancelar, a Pro responde `cannot_cancel_order`, a instrução troca no lugar do Cancelar). O mockup segue S45/M: a Pro mostra "Cancelar" até o 409 e, a partir dele, "Cancele na própria maquininha". O PK-12 decide por `cancelPlan(family, phase)`. Se a leitura certa for a da tabela (instrução desde o início na Pro), o dono diz e o mockup muda.
- **Parcelas da Pro na Mesa (§4.4).** A §4.4 cita o passo `choosing`, que a tabela da §2.2 não lista. O mockup o desenha assim: com o azulejo Crédito e a Pro, o gatilho abre o cartão vivo na faixa com "Parcelas" (1x a 12x, `select` nativo) e passa a dizer "Enviar"; durante o envio a escolha trava; Débito no meio do passo volta ao gatilho. A meta do cartão e a linha de `on_device` mostram a parcela escolhida ("Crédito 6x · R$ 54,00 · há 0:12").
- **Conta: o bloco antes do registro manual.** A §4.5 põe o bloco dentro de `.bil-pix`, ao lado do Pix, sem dizer a ordem em relação ao `RegisterPaymentForm`. O mockup segue o Vender (§4.6, o bloco acima do formulário): assim o motivo da trava ("Há uma cobrança na maquininha") entra embaixo do formulário e nada acima dele se move.

## O que o dono confere

1. A Mini de hoje no Garçom (390 px): Cobrar → procurando → achou → Usar → Aprovado (coreografia K). Depois o caminho do valor menor: fase `link_none` → "Cobrou outro valor?" → toque no candidato de R$ 45,00 → falta R$ 9,00 → "Cobrar próxima · R$ 9,00" → o idle com "Cobrar R$ 9,00 na Mini".
2. A Smart no Garçom e na Mesa: A, B, C e D. Na Mesa, confira que o primário fica no gatilho e, com a Pro e o azulejo Crédito, o passo das parcelas. Repita com o tema escuro e com o movimento reduzido.
3. Conta e Caixa a 768 e 1280 px: o rótulo inteiro nos botões ("Cobrar próxima · João · R$ 32,00" em S04) e, no Caixa, o 1º rápido "Cartão".
4. As frases de cada fase em uma linha cada (título e linha) nas cinco telas e nas quatro larguras. A ficha mostra a medida na largura escolhida.
5. As frases marcadas como **proposta** (lista abaixo).
6. O pareamento em Configurações (coreografia P), incluindo "falta escolher o caixa" e "caixa com outra maquininha".
7. As [divergências](#divergências-da-especificação-que-pedem-decisão-do-dono): para cada uma, emendar a especificação ou apertar o desenho.

## Medido neste mockup (Chrome sem janela, 15/10/2026)

Tudo abaixo saiu de `__maq.audit()` e de cliques de verdade no quadro, rodados no Chrome 155 sem janela.

- **7.228 combinações** de tela (5) × aparelho (4) × débito e crédito (crédito só fora da Mini) × fase × cenário × largura (360, 390, 768, 1280), em três rodadas: com as fontes da casa, com as fontes do sistema (Google Fonts bloqueado) e com movimento reduzido. Nas três: **0 rótulo de botão cortado, 0 botão fora da caixa, 0 título ou linha em mais de uma linha, 0 valor em dinheiro partido entre linhas, 0 rolagem para o lado** dentro das telas, 0 erro de script.
- **O que entra na medida de linhas:** o título e a linha do cartão vivo, o título e a linha do recado, a faixa de aviso (S33, S34), "Nada em curso" da Mesa, a trava do registro manual, as linhas da faixa "Na maquininha agora" do Caixa e a pílula da folha. Cada um conta uma linha só. Na rodada anterior, o README dizia "728 frases no Garçom e no Vender a 360 e 390 px"; agora a medida cobre as cinco telas nas quatro larguras.
- **Lugar do primário:** em cada tela × família × largura com célula fixa, o topo do primário é o mesmo em todas as fases vivas (fora S09, que abre a fileira de aparelhos, e a bandeja do Virtual, que fica fora da altura fixa).
- **Textos do JSON:** 216 textos de tela conferidos contra a especificação, caractere a caractere (os de `Sxx` na própria linha da §3; os outros no texto da seção citada); 53 propostas, todas no grupo "propostas" ou com `src: "proposta"`; toda frase do cartão tem L1 ≤ 40 e L2 ≤ 44, propostas incluídas.
- **Nenhum `<script src>` externo** e nenhum CRLF no arquivo.
- **Cliques de verdade:**
  - S73r → "Cobrar próxima · R$ 9,00" → idle com "Cobrar R$ 9,00 na Mini", Pago R$ 45,00, Falta R$ 9,00 (Garçom 390, Mesa 1280, Conta 1280 e Caixa 768, onde o 1º rápido diz "Cartão" e o nome acessível "Cartão: Cobrar R$ 9,00 na Mini").
  - S04 na Conta → "Cobrar R$ 32,00 na Salão 1" com Total R$ 86,00, Pago R$ 54,00, Falta R$ 32,00 e o cabeçalho "falta R$ 32,00" → envio com o cartão em R$ 32,00 → aprovado → Pago R$ 86,00, Falta R$ 0,00, cabeçalho "falta R$ 0,00", "Finalizar".
  - A73 no Garçom → "Cobrar próxima · R$ 9,00" → idle a R$ 9,00.
  - Mesa com a Pro: azulejo Crédito → gatilho → `choosing` com "Parcelas" e "Enviar" → 6x → Enviar → `queued` com "Aguardando o cartão" → `on_device` com "Crédito 6x · R$ 54,00 · há 0:12".
- **Coreografia C:** no relógio da coreografia (o aprovado entra em +500), o ponto sai em ~990 ms (+480 do evento) e "Pago" só muda em ~1.530 ms (+1000). Com movimento reduzido: sem voo, "Pago" no valor final já no aprovado.
- **As 15 coreografias** rodam sem erro no Garçom 390, na Conta 1280 e no Caixa 768, com e sem movimento reduzido.

## Divergências da especificação que pedem decisão do dono

Estas são as diferenças entre o desenho aprovado e o que o mockup precisou para desenhar. **Nenhuma é lei:** o PK-12 segue a especificação até o dono decidir cada uma (emendar a §4.4/§4.9/§7.7 ou apertar o desenho).

1. **Altura da célula (`--maq-slot-h`, §4.9) e teto da faixa da Mesa (§4.4).** Medi a altura natural da fase mais alta (célula zerada) por tela, família e largura, com as fontes da casa e com as do sistema, e arredondei para cima em 0,25rem. Onde a fase mais alta cabe no valor da §4.9, o mockup usa a §4.9; onde não cabe, usa a medida para não pular entre fases. A especificação dá um valor só por tela e não fala de 360/390 px na Mesa, na Conta e no Caixa; o mockup fixa a célula também nessas larguras (a §4.5 prevê a Conta em uma coluna até 64rem, e a §4.4 a Mesa empilhada abaixo de 600 px).

   | Tela | §4.9 | Smart/Pro 360 · 390 · 768 · 1280 | Mini 360 · 390 · 768 · 1280 | O que puxa a altura |
   | --- | --- | --- | --- | --- |
   | Garçom | 15rem (≥ 40rem) | folha · folha · **18.75** · **18.75** | folha · folha · **23.75** · **23.75** | S33/S34; S72 |
   | Mesa (faixa) | 17rem, teto de 300 px | **17.75** · **17.75** · 17 · **18.25** | **23.25** · **22.75** · **20** · **23.25** | S33; S72/S74 (passa do teto de 300 px) |
   | Conta | 16rem | **21.25** · **19.5** · **16.75** · **16.75** | **26.75** · **26.25** · **20** · **20** | S33, S22 (no estreito); o idle da Pro com crédito (a linha das parcelas); S72/S74 |
   | Vender | 16rem (≥ 1024) | folha · folha · **16.75** · **20** | folha · folha · **20** · **26.75** | o idle da Pro com crédito; S22; S72/S74 |
   | Caixa (linha) | 13rem | **21.25** · **19.5** · **15.25** · 13 | **26.75** · **26.25** · **20** · **15.25** | S33, S22; S72/S74 |

   Em negrito, onde diverge (rem). O que puxa a altura: a lista de dois candidatos da Mini (S72) e o candidato "acima da conta" (S74), a faixa de aviso de S33/S34, as duas secundárias de S22 que no cartão estreito vão para uma segunda linha, e a linha "Parcelas" do idle da Pro com crédito. Caminhos para decidir: (a) emendar a §4.9 com estes valores e o teto da §4.4 para a Mini; (b) apertar o desenho, por exemplo mostrando um candidato por vez em S72, pondo o aviso de S33/S34 na própria linha de estado e as parcelas da Pro no cartão vivo (como na Mesa). Na folha do celular a altura acompanha o conteúdo até 46%, como a especificação manda.
2. **`--ros-text-base` não existe** em `tokens.css` (a §7.7 cita esse token). O mockup usa `--ros-text-md` (1rem) no título da frase e `--ros-text-sm` na segunda linha.
3. **A frase encolhe no cartão estreito.** Na coluna da Mesa, da Conta e do Caixa a 360 px, o cartão tem cerca de 276 px de miolo; a frase mais longa da §3 ("Este pagamento é de cobrança integrada", 38 caracteres) precisa de ~300 px em 1rem. Para caber em uma linha, o título usa `clamp(--ros-text-sm, 5.25cqi, --ros-text-md)` e a linha `clamp(--ros-text-xs, 4.95cqi, --ros-text-sm)`: em 1rem/0,875rem a partir de ~305 px de miolo (o Garçom no celular, a 360 px, fica no tamanho cheio), e no mínimo ~14,5 px/13,7 px a 360 px. Junto, a 360-390 px o recuo em volta do cartão cai de 16 para 12 px. A §7.7 dá um tamanho fixo; a alternativa é encurtar as frases mais longas da §3 para caber em 1rem nessas colunas.
4. **O ícone do veredito está na cabeça do cartão**, ao lado do valor; a anatomia da §7.7 não o põe em lugar nenhum. Ao lado da frase, ele roubava largura e fazia "O Mercado Pago confirmou: aprovado" e "Pago em outra conta do Mercado Pago" quebrarem a 360 px. O recado também ganhou a segunda linha na largura toda, pelo mesmo motivo.
5. **Fontes sem bloquear.** O link do Google Fonts no topo segurava o script quando a rede estava lenta. O mockup injeta a folha pelo script; no app as fontes já vêm empacotadas.

## Para quem escreve o PK-12

- **Os seletores de animação do mockup não são o contrato.** Aqui várias batidas usam atributos de apoio (`data-glyph-beat`, `data-breathe`, `data-ring`, `data-in`/`data-out`, `data-beat`, `data-fuse`) para tocar uma parte isolada. No componente, toda `animation:` fica atrás de `[data-maq-beat="<verbo>"]` no `.maq-card` (§7.2, §7.3), e o MOT cobra isso. Copie o tempo, a curva e o que se move; não copie o seletor.
- O grupo "propostas" do JSON do mockup é a lista de chaves de texto que ainda não têm frase na especificação. Elas só entram em `pt-BR.cardTerminal.ts` depois do aceite do dono.
- Os textos da §3 são moldes com o exemplo de R$ 54,00 na Salão 1: o mockup troca o aparelho e o valor da parte ("Cobre R$ 32,00 na Mini", "Copiar 32,00"), como o componente faz com os valores reais.
- O "botão nunca espremido" (`min-inline-size: max-content` + `wrap-reverse` no estreito + coluna `max-content` no largo) e o "R$" colado ao número (espaço inseparável) são parte do desenho, não do mockup.

## Frases propostas (não estão na especificação)

Todas aparecem no mockup pelo grupo "propostas" do JSON (ou com `src: "proposta"`) e pedem o aceite do dono. Todas têm no máximo 44 caracteres.

**Fases e botões**
- Fase `silent` (PROVIDER_SILENT): **Sem desfecho do Mercado Pago** / Confira na maquininha e toque Conferir agora
- Mini paga em parte (S73, fim): **Pago R$ 45,00 · faltam R$ 9,00** / Toque para cobrar o resto na Mini
- S04 com a Mini (a §3 só traz "na Salão 1"): segunda linha "Toque para cobrar na Mini"
- On_device na Pro com crédito parcelado: segunda linha "Crédito 3x · R$ 54,00 · há 0:12"
- Botão inerte em `queued`/`on_device`: **Aguardando o cartão**
- Botão inerte em `cancelling`: **Cancelando…**
- Botão inerte no empate (S09): **Escolha a maquininha**; rótulo do chip no empate: "Escolher" (a chave `cardTerminal.chip.choose` não tem texto)

**Linhas de estado**
- "há 0:03" (dispatching), "aprovado às 20:41", "vinculado às 20:41" (Mini), "recusado às 20:41", "pago às 20:41", "pago às 20:41 · visto depois" (S37), "aprovado às 20:41 · nada lançado" (attention), "há 6:40 · venceu 20:47" (silent)
- Mini: "procurando há 0:18 · a cada 6 s", "procurando há 1:10 · a cada 15 s" (S78), "1 cartão achado · busca em pausa", "2 cartões achados · busca em pausa", "procurou por 10:00 · parado", "o pagamento saiu da lista" (S75, S76), "R$ 45,00 no cartão · Visa •••• 1234" (S73 pago em parte)
- S04: "Ana pagou R$ 54,00 no cartão"
- Linha do candidato: "aprovado às 20:41" e, no menor, "faltam R$ 9,00"

**Bloco, faixa, folha e simulador**
- Subtítulo do bloco: "o Mercado Pago confirma"
- Faixa da Mesa: título "Em curso"; vazia: **Nada em curso** / Aparece aqui quando você tocar em Cobrar
- Pílula da folha com a Mini: "Mesa 7 · R$ 54,00 na Mini" (formato de S36)
- Bandeja do simulador: "Simulador da maquininha virtual" (a chave `cardTerminal.sim.title` não tem texto)
- Fileira de maquininhas: "livre", "sempre" (Mini), "precisa reiniciar"

**Pareamento (Configurações › Recebimento)**
- Descrições dos seis passos: "Pré-requisito: o OAuth que já existe", "Lista as maquininhas da conta, de 50 em 50", "Smart ou Pro, apelido e posto", "Uma loja por filial, um caixa por aparelho", "Modo PDV, um aparelho por vez", "Só no modo PDV a maquininha entra em serviço"
- Passo 2: "Parear", "modo avulso · achada agora"; passos 3 e 4: "Continuar"
- Passo 3: "N950 sugere Smart; confira na etiqueta" (a §5.1 diz que o prefixo é só dica)
- Títulos e pílulas: "Maquininhas desta filial", "Nova maquininha", "conta de produção", "pronta", "modo avulso", "cobrando · Mesa 4", "pelo app", "Cobra pelo app; o MaWall acha o pagamento"

O passo 5 usa a segunda linha de S12 ("Desligue e ligue a maquininha"), e o modo avulso mostra só o título da §5.4 com "Voltar ao integrado". O botão "Enviar" do passo das parcelas vem da §4.4.

## Fora desta aprovação visual

Estes cenários da §3 têm texto mas vivem em telas em volta do bloco, nos padrões que já existem nelas. O mockup não os desenha; os pacotes de cada tela (PK-10, PK-14, PK-15) os desenham com os textos da §3:

| Cenário | Onde | Texto da §3 |
| --- | --- | --- |
| S64 | Conta: pílula do pagamento | "Contestado" |
| S65 | Conta: estorno total | **Estorno pedido** / O Mercado Pago confirma em instantes |
| S66 | Conta: estorno feito no aparelho | **Estornado na maquininha** / Lançamento compensado |
| S67 | Conta e Mesa: desconto ou taxa com cobrança viva | **Cancele a cobrança na maquininha** / Depois mude a conta |
| S68 | Mesa: item cancelado com cobrança armada | **Cobrança na maquininha em curso** / Conclua ou cancele antes do item |
| S70 | Conta dividida: chip da parte com cobrança viva | **Na Salão 1** |

## Aceite em aberto

- **Gravação das coreografias A, C, D e K** (pedida no aceite do PK-02, §8): **não entregue neste pacote.** Ela precisa de um arquivo de vídeo ou GIF fora dos dois arquivos do pacote e de um registro na §8. Para gravar: abra o mockup no Garçom a 390 px, ligue a câmera lenta se quiser, toque A, C e D com a Smart e K com a Mini, e grave a moldura (o gravador de GIF do Chrome serve). Fica como aceite em aberto com o dono.
- **A revisão de 15/10 (Garçom).** Ver [Revisão de 15/10](#revisão-de-1510-regra-8-do-dono-o-garçom-pode-mudar): o Garçom é revisto quando a `especificacao-v2.md` entrar no ramo.

## Limites do mockup

- Não há rede: os tempos de resposta são simulados (900 ms no envio, 800 ms no vínculo da Mini).
- A háptica só vibra num celular, depois do primeiro toque na página; no computador ela aparece só no registro.
- "Copiar 54,00" usa a área de transferência quando o navegador deixa.
- A bandeja do simulador (aparelho Virtual) fica fora da altura fixa: ela só existe no sandbox.
- A fileira de aparelhos (S09, ou o toque no chip) cresce o bloco enquanto está aberta; no componente ela é o `CardTerminalDevicePicker`.
- Na próxima parte, o valor menor de "Cobrou outro valor?" segue a proporção do exemplo (R$ 45,00 de R$ 54,00), só para a demonstração ter um número.
