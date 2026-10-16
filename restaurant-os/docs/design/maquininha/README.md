# Maquininha no MaWall: mockup do desenho aprovado (PK-02 e PK-27)

`mockup.html` é o desenho estático e interativo da cobrança na maquininha. Ele tem duas partes, na mesma bancada:

- **v1 (PK-02)**, feita a partir de [`especificacao.md`](especificacao.md): o bloco "Cobrar no cartão" nas cinco telas (Garçom, Mesa/PDV, Conta, Vender, Caixa) e o pareamento em Configurações > Recebimento, com os textos da §3 e o motion da Brasa v2 (§7).
- **v2 (PK-27)**, feita a partir de [`especificacao-v2.md`](especificacao-v2.md) §7: o garçom só com a maquininha. O quadro "Na maquininha agora" do Caixa (raias, fila, bandejas, barra "Pedir a conta", folha do turno), a caixa de entrada da Mini, a Mesa com `mode="send"` e a Conta na Mesa recolhida com o palco do QR, o garçom no celular só acompanhando (pílula, selos, "Em quantas partes?"), a página pública da Conta na Mesa, a pré-conta impressa nas três saídas e o seletor "Como o seu salão cobra" do Recebimento.

`medir-mockup.mjs` mede o mockup num Chrome sem janela e é o aceite do PK-27 (seção [Medido](#medido-neste-mockup-chrome-sem-janela-16102026)).

**O desenho já está aprovado (D-1, 15/10/2026).** A especificação é a lei visual e este mockup a materializa. A v2 propõe a mesma regra para as superfícies novas (**D-1b**: o dono confere este mockup no fim, junto da bateria). Onde o mockup se afasta da especificação, **vale a especificação** até o dono decidir. Cada afastamento está em [Divergências](#divergências-da-especificação-que-pedem-decisão-do-dono) ou em [Leitura adotada](#leitura-adotada-onde-a-especificação-permite-duas).

## A v2 está no ramo: o que mudou para o PK-02

A `especificacao-v2.md` entrou no ramo `feat/nota-fiscal-maquininha` no commit `7e183bae`. A §8.2 dela decide que **o PK-02 fecha como está** (a lei visual da v1) e passa ao **PK-27** a gravação das coreografias A, C, D e K e as cinco divergências de altura. As duas estão feitas aqui: a gravação sai do `medir-mockup.mjs --gravar` e as alturas estão em [Divergências](#divergências-da-especificação-que-pedem-decisão-do-dono), cada uma com o número medido.

- **A superfície Garçom da v1 agora é a S208:** o garçom só vê o bloco da Smart com a regra "Cobrar pelo celular do garçom" ligada (D-16, desligada por padrão). O garçom de todo dia é a superfície **Garçom · v2**.
- As outras quatro telas da v1 e o pareamento seguem valendo. Elas ganham, da v2, o `mode="send"` (superfície **Mesa · fila**) e o seletor do Recebimento.
- **Achados finais do revisor do PK-02, corrigidos antes de estender** (o v1 tinha fechado com eles, §8.2):
  1. **S17 cobrava o valor errado.** "Usar R$ 30,00" agora pré-seleciona o novo restante: o idle oferece "Cobrar R$ 30,00 na Salão 1", com Pago R$ 24,00 e Falta R$ 30,00. No Caixa, o nome acessível do 1º rápido é "Cartão: Cobrar R$ 30,00 na Salão 1". O clique de verdade está no roteiro do `medir-mockup.mjs` (Mesa, Conta e Caixa a 1280, Garçom a 390).
  2. **"Outra maquininha" numa cobrança viva** (queued, S22a e S22b) agora cancela primeiro: vai a `cancelling` (S48), depois ao idle com o recado S43 ("Cobrança cancelada / Nada foi cobrado") e a fileira aberta. Nenhuma order fica esquecida na maquininha (§2.1 #1, §2.2, §7.4 E).
  3. **Dinheiro partido na linha do candidato da Mini (S73).** Agora todo `R$` sai colado ao número por espaço inseparável, inclusive no `brl()` e no número que rola. A diferença ("faltam R$ 9,00") e o "acima da conta" foram para baixo do valor, e a linha do cartão cabe em uma linha a 360 px.
  4. **O recado vazio da faixa da Mesa ia a 3 linhas a 360 px.** A proposta encurtou para "Aparece quando você cobrar", e "Nada em curso" e a frase agora são dois elementos medidos em uma linha cada.
  5. **A auditoria era cega para esses defeitos.** `__maq.audit()` agora mede **toda folha de texto visível** do quadro, e não uma lista de seletores: cada bloco cabe em até 2 linhas, e as frases (título e linha do cartão e do recado, frase da faixa vazia, linha do candidato, trava, pílula, `[data-one]`) cabem em 1. Ela também confere dinheiro em todo nó de texto e registra o primário **nos dois eixos**. Os números da seção Medido saem dessa auditoria nova.
  6. **S59, S60 e S62 sem secundária:** a leitura está registrada (vista de quem não tem permissão, ver Leitura adotada).
  7. **"Copiar 54,00" no computador:** some com ponteiro fino (§1.3). Fica no Garçom e em toda tela até 768 px, e some a 1280. As células da Mini foram medidas de novo.
  8. **S06 só com Cancelar:** toda variante de `queued` com o relógio acima de 15 s ganha "Outra maquininha" (§2.2).
  9. **Textos inventados fora do grupo propostas:** "conta inteira" e "ou no cartão, abaixo" agora estão no grupo "propostas" (`metaWhole`, `pixOrCard`).
  10. **O primário andava 10 px na Conta a 768:** a barra de rolagem que aparece com a trava estreitava o conteúdo. As molduras de computador e tablet agora reservam a calha (`scrollbar-gutter: stable`) e a do celular usa barra sobreposta, como o aparelho. A auditoria mede o X e o Y do primário.
  11. **README defasado:** é esta seção.

## Como abrir

- Dê dois cliques em `mockup.html`. Abre em qualquer navegador atual (Chrome, Edge, Safari 16.4+), sem servidor e sem instalar nada.
- O arquivo é um só: CSS, JS, os textos (dois blocos JSON) e o gerador de QR ficam dentro dele. Nenhum `<script src>`. A única coisa de fora são as fontes da casa (Space Grotesk, Hanken Grotesk, JetBrains Mono) pelo Google Fonts, injetadas sem bloquear. Sem internet, a página usa as fontes do sistema e funciona igual (medido: ver abaixo).
- A página lembra as suas escolhas (tela, aparelho, largura, tema, o cenário de cada superfície v2) neste navegador. Para começar do zero, limpe os dados do site.
- Para medir: `node docs/design/maquininha/medir-mockup.mjs --todas` (Node 22, Chrome ou Edge instalado; `CHROME_BIN` escolhe outro).

## O que cada controle faz

| Controle | O que muda |
| --- | --- |
| **Superfície** | v1: Garçom, Mesa / PDV, Conta, Vender, Caixa e Configurações. v2: **Caixa · fila**, **Mini · caixa de entrada**, **Mesa · fila**, **Garçom · v2**, **Conta na Mesa** e **Pré-conta**. Configurações › Recebimento ganhou o seletor "Como o seu salão cobra" (é a mesma tela da v1). |
| **Aparelho** | Só nas telas da v1: Point Mini (pelo app), Smart, Pro e Virtual (a do sandbox). As superfícies v2 trazem os próprios aparelhos (Salão 1, Varanda 1 e a Mini). |
| **Fase** | v1: as fases da §2.2. v2: as fases de cada superfície (estado da raia e da linha da fila; fase da linha da caixa de entrada; fase do bloco em `mode="send"`; fase da página pelo §3.10; documento impresso). No Recebimento: o seletor (as três opções, Personalizado, S230 e a Point sem setor) e os passos do pareamento. |
| **Cenário da fase** | A variação, com o id da §3 (v1) ou da §6 da v2 (S84-S236). O texto da tela muda junto. |
| **Largura** | 360, 390, 768 ou 1280 px. A moldura fica com essa largura de verdade e só é reduzida para caber na janela (a etiqueta "escala" mostra quanto). |
| **Tema** | Sistema, Claro ou Escuro. O painel usa os tokens de `apps/web/src/design-system/v2/tokens.css`. A página pública usa os da loja (`apps/menu/src/shop-tokens.css`), nos dois temas. |
| **Movimento reduzido** | O modo Silêncio (v1 §7.5, v2 §7.10): estado final sem caminho. Na v2, o anel do respiro e o pavio viram texto que conta ("sai em 0:12", "valor em 0:25", "Desfazer · 0:05"), e nada voa nem faz FLIP. |
| **Câmera lenta** | Multiplica cada duração da Brasa por 4. Só existe no mockup. |
| **Reproduzir coreografia** | As da v1 (A a P) e as da v2 §7.9: **N** (entrar na fila), **Q** (a cabeça sobe), **S** (pulada), **MI-C** (vincular a Mini), **CP-A** (a entrada da página), **CP-D** (o Pix nasce), **CP-G** (pago) e **CE-B** (o Pix do QR caiu). |

**O quadro responde ao toque também na v2.** Na barra "Pedir a conta", digite o número da mesa: o Enter só escolhe com o código **exato** ("1" não escolhe a 12 nem a 10). Enter de novo manda, e o botão vira "Desfazer" por 5 s. Depois a Point livre puxa a cabeça (Q) e imprime (R). Os chips Inteira · 2 · 3 · 4 · + dividem, e as partes aparecem como o `allocateCents` grava ("R$ 61,64 + 2 x R$ 61,63"). Também respondem ao toque: o "⋯" da linha (Mandar agora · Trocar de maquininha ▸ · Pular · Tirar da fila), Segurar no respiro, Pular a da vez, "Ver na fila" na conta pendente, a folha "Maquininhas do turno" (o "Encerrar turno" pede o segundo toque), "Vincular à Mesa 7" (MI-C), o "⋯" de "Não é de conta" (menu de motivos), "Não vincular" no pavio, "Mostrar QR" (o palco), "Gerar novo QR", a escolha e a composição da página pública, "Gerar Pix", "Copiar código Pix", "Já paguei" e a troca PT · EN.

**A composição da página pública recalcula a parte (CP-C).** Em "Pagar meus itens", a linha inteira do item é o alvo (um `<label>` de 56 px, e não só a caixinha de 20 px). Marcar ou desmarcar um item, ou o serviço, refaz a conta pela regra do `payLinkQuote` (§3.4, modo `ITEMS`), que é o valor que o servidor recalcula (outro número no `expectedAmountCents` volta `409 AMOUNT_CHANGED`). A conta do exemplo tem S = R$ 168,80 (os itens), F = R$ 16,88 (serviço travado), T = Tg = R$ 184,90 e, portanto, desconto D = R$ 0,78. Com Σ = os itens marcados: a parte com serviço é G = round(Σ × Tg / S), o serviço da parte é f = round(Σ × F / S) e, sem serviço, a parte é G − f. Exemplo: Picanha, Risoto e Caipirinha (Σ = R$ 141,00) dão "Você paga R$ 154,45" (serviço R$ 14,10 e "Desconto da mesa −R$ 0,65", à direita de "Itens R$ 141,00"); sem serviço, R$ 140,35. "Itens R$ …", o valor do serviço, o desconto, "Você paga" (o número rola), a frase S143 ou S147 e o primário "Gerar Pix de R$ …" mudam juntos, e a célula da composição não cresce. Desmarcar o serviço risca o valor dele (`scaleX(0)` → 1) e mostra "O serviço é opcional". Com tudo desmarcado (abaixo do mínimo de R$ 1,00, `BILL_LINK_MIN_CENTS`), o primário fica desabilitado como "Gerar Pix", e o motivo "Marque um item: o Pix mínimo é R$ 1,00" entra embaixo dele, no lugar do texto do pé (fase `blocked` da §3.10; o polegar não se move). A cabeça guarda a última frase válida (nunca "R$ 0,00 / 0 itens"): o motivo já está no pé. Os quadros estáticos S143 e S147 abrem na frase da §6.5 (divergência 4). Em "Escolha a sua parte" (S171), cada parte é uma linha inteira tocável, e o primário passa a cobrar a parte escolhida. Em "Dividir igual", o − e o + vão de 2 a 20 pessoas: a primeira parte leva o centavo que sobra, como no `allocateCents` ("Sua parte: R$ 36,98 / Parte 1 de 5 · a mesa dividiu em 5"). "Gerar Pix" cobra a parte composta na tela, e "Já paguei" (CP-G) mostra esse mesmo valor: "Pago! R$ …", o "Faltam R$ …" (o total menos o que já estava pago e menos ele) e o segmento novo da barra. Se a parte fecha a conta, a página vai a "Mesa paga" (S139).

**A conta ao vivo atravessa as fases da página (§3.4, §3.10).** O que está pago, o que um Pix alheio reserva, o serviço já dispensado (W) e a divisão igual em curso passam de escolher a compor, ao Pix, ao pago e de volta à conta. Nenhuma troca de fase volta a conta para "nada pago". A composição nasce do **livre** A = T − P − Res: "Pagar tudo" cobra A (S159: R$ 138,67; S157, com o Pix alheio de R$ 46,23 vivo: R$ 138,67, nunca R$ 184,90). "Dividir igual" divide A pelas partes que faltam. Com uma parte igual paga, N fica travado e a vista é a do segundo celular (S141, "1 de 4 pagas · sua parte R$ 46,23"). Sem parte paga e com uma parte igual alheia viva, a linha conta as vivas ("1 de 4 em pagamento · sua parte …"), nunca "0 de 4 pagas" (proposta; nenhum cenário de hoje chega aí). "Pagar meus itens" também se mede contra A: a parte (ou, sem serviço, a reserva G inteira) acima do livre vai a `blocked` (§3.10). O primário fica desabilitado como "Gerar Pix", o pé diz a S146 com o livre real ("Acima do que falta (R$ 138,67)"), a cabeça mostra o que foi composto e nenhum Pix nasce (o `cpMakePix` também recusa, como o `409 AMOUNT_CHANGED` do QR1). Com A = 0, o motivo é a S158 com o valor reservado. Os itens que alguém já pagou ou que um Pix vivo reserva vêm travados, com "pago" ou "em pagamento" e desmarcados (I5): o segmento da barra leva os itens dele. Na volta à composição, os itens do exemplo que ainda estão livres vêm marcados (se nenhum estiver, o primeiro livre), e a parte é a do §3.4. A dispensa do serviço respeita w = min(f, F − W − Σ dispensas vivas). Com A = 0, a escolha vai a `blocked` (S158), com o valor que o Pix alheio reserva de fato. "Ver a conta da mesa" (o primário de `paid_mine` e de `staff_released`) volta à conta da mesa com o pago e o "faltam" ao vivo. Ele vai a "Mesa paga" só quando o pago chega ao total: um Pix alheio vivo ainda não é pagamento (`table_paid` vem da conta PAID, §3.10). Sem serviço, a cobrança é G − w e a barra reserva G inteiro (I1). Na liquidação, W sobe w e o total da mesa cai (T = S + F − W − D): em S147, "Pago! R$ 52,00 / Faltam R$ 127,70", com total R$ 179,70. O resto da mesa não paga o serviço que o cliente dispensou.

**Teclado na raia (§7.2):** as setas andam pelas linhas da mesma raia, Enter abre o menu da linha e Esc fecha e devolve o foco à linha. A fila mudar nunca rouba o foco: a linha focada continua focada e, se ela sai, o foco vai à seguinte da mesma raia, sem rolar. Na caixa de entrada, passar o dedo ou o foco num chip de dúvida acende a linha da conta correspondente (`data-mni-peer`, sem movimento).

**A Ficha da fase** mostra, na v2, a tela, a fase, o cenário, os ids da §6, o componente que nasce dela, o motion e a célula fixa. Cada frase de cenário vem com a contagem de caracteres e as linhas medidas na largura escolhida, e as propostas aparecem marcadas.

**Auditoria no console.** `__maq.audit()` varre a v1 (5 telas × 4 aparelhos × débito e crédito × fase × cenário × 4 larguras). `__maq.auditV2()` varre a v2 (6 superfícies × cada cenário × 4 larguras, mais o Recebimento). As duas devolvem rótulos cortados, botões fora da caixa, blocos de texto acima do limite, dinheiro partido, rolagem lateral e, por célula, a altura natural da fase mais alta e o lugar do primário. A v2 devolve também cada frase de cenário com as linhas por largura e **o alvo de toque** (§7.1 da v2): todo botão, `summary`, campo, link e papel de controle visível tem de ter 44 × 44 px (`small`), e o campo dentro de um `<label>` conta pelo label. O alvo também tem de receber o toque (`covered`): rolado até o meio da tela, o ponto do centro dele cai nele mesmo. Uma folha, um menu ou um palco abertos de propósito por cima não contam, e o que está dentro de um `<details>` fechado fica de fora.

## As superfícies novas (v2 §7)

| Superfície | Componente que nasce dela (pacote) | O que mostra |
| --- | --- | --- |
| **Caixa · fila** | `TerminalQueueBoard`, `CashTableRequestBar`, `ShiftTerminalsSheet` (PK-17, PK-17B) | Uma raia por Smart, na ordem da configuração, com glifo 40×54, "com João · Salão" e "N na fila". A vez tem altura fixa (`--tq-now-h`) e mostra o cartão em linha, a impressão (o papel sai do glifo, `.maq-glyph-paper`) ou "Livre". Na fila, cada linha tem a posição (vira o anel do respiro), "Mesa 7 · parte 2 de 3", o valor e "há 3 min", e mostra os estados respiro, desfazer, Pix do cliente, entre mesas, pronta, pulada e só papel. Fila longa mostra 6 linhas e "+ 4 na fila". As bandejas Paradas, Sem maquininha e Pelo QR aparecem só com itens. A barra "Pedir a conta" recolhe num botão abaixo de 40rem. A folha do turno é lateral no computador e de baixo no celular. Abaixo de 40rem as raias recolhem num cabeçalho de 56 px, e a que tem atenção abre sozinha. Na linha da conta pendente: "● 2º na Salão 1", "Ver na fila", o 1º rápido "Salão 1" com o glifo e o chip "QR · 1 de 4". |
| **Mini · caixa de entrada** | `MiniInbox`, `MiniInboxRow` (PK-32) | "Pagamentos da Mini para vincular", com o contador e "Conferido há 0:08". Uma linha por pagamento (5 colunas a partir de 720 px, 3 faixas entre 480 e 719, empilhada abaixo de 480), em todas as fases do §4.6, inclusive o pavio do automático, a soma com o colchete e a dúvida com chips. O menu "Não é de conta" lista os motivos. O rodapé "Fora de conta hoje" e o aviso do fechamento (S206). |
| **Mesa · fila** | `CardTerminalCharge mode="send"`, `ContaNaMesaLane`, `ContaNaMesaStage` (PK-12, PK-14, PK-48) | O gatilho "Mandar R$ 184,90 para a Salão 1", com "Imprimir pré-conta na Salão 1", e "Pedir a conta e mandar", com "Só pedir a conta" (§2.12). O chip "Garçom: João ▾". As fases da fila no próprio slot. A Mini compacta com "Usar" no lugar do primário (S199). A Conta na Mesa recolhida em 72 px, com a lista viva por disclosure, "Gerar novo QR" e "Liberar o Pix do cliente". O palco do QR, em tela clara forçada. O quitou com "Conta fechada · nota pedida" e "Liberar mesa" (S219). |
| **Garçom · v2** | `WaiterShell`, `WaiterTables`, `WaiterTableDetail`, `WaiterCheckout` (PK-33) | A pílula nos 4 estados (queued, sent, review, paid), os selos "Conta pedida", "Na Point" e "Paga", a folha "Em quantas partes?" (Inteira, 2 a 5, Mais) e o checkout da Mini com a sugestão (S211). Também a faixa "Falta R$ 138,67 · cobre só isto na Mini" (D-55), a S207 e o "Mostrar QR" só para exibir (D-58). |
| **Conta na Mesa** | `apps/menu/conta.html` (PK-47) | A página pública em todas as fases do §3.10: carregando, 404, pausada, escolher, compor (tudo, igual, itens, outro valor, parte da equipe), na maquininha, tirando, não dá para tirar, Pix, conferindo, pago, mesa paga, venceu, liberado pela equipe, chegou depois, devolução e retido. Também a banda sem internet e o en-US. O QR é real. |
| **Pré-conta** | `point-print-prebill.ts`, `escpos-documents.ts`, `PreBillDocument.tsx` (PK-24, PK-29, PK-48) | Um montador e três saídas: a Smart (bobina de 58 mm), a térmica do caixa e o navegador a 58 e 80 mm (32 e 48 colunas, a quebra na palavra como a impressora faz). Com QR, sem QR, dividida, com a Mini ("Pagou parte pelo QR? Mostre ao garçom o que falta"), as fichas do turno, da mesa, do corte e da parte, e a etiqueta da impressão-teste. |
| **Recebimento** (tela v1) | `PointTerminalPanel` (PK-18) | O seletor "Como o seu salão cobra" no topo, nas três opções e em Personalizado, com "Ajustes finos" recolhido e os blocos do §7.7. A tabela do que cada opção grava está em `RCV`, linha a linha. Também a S230, "Esta Point não cobre nenhum setor", o Setor no passo 3 e a etiqueta no passo 6. |

**O QR é de verdade.** O mockup traz um gerador próprio (modo byte, correção M, Reed-Solomon, as 8 máscaras). O `medir-mockup.mjs` confere contra o `qrcode-generator` (o pacote que o `PreBillDocument` vai usar) de dois jeitos:

1. **O QR desenhado.** O script lê a matriz do próprio SVG, em cada tela da pré-conta e da Mesa que desenha um QR. Depois lê a máscara dela e a da biblioteca nos 15 bits de formato, tira as duas e compara módulo a módulo: os de função (localizadores, temporização, alinhamento, módulo escuro) e os de dados.
2. **O codificador.** O gerador do mockup, forçado na máscara da biblioteca, dá a matriz dela inteira.

As duas máscaras **não são as mesmas**: o desenho usa a 2 nos dois links, e a biblioteca usa a 6 e a 3. A penalidade que escolhe a máscara é diferente nos dois, e as duas leituras decodificam o mesmo texto. O `PreBillDocument` imprime a máscara da biblioteca. Aponte a câmera para o palco ou para a pré-conta e o celular abre `cantina-brasa.mawall.app/pedir/c#…`, um endereço de exemplo.

### Onde mora cada frase da §6

| Cenários | Superfície | Lugar |
| --- | --- | --- |
| S84-S90, S92-S118, S120, S121, S124, S126-S129, S131, S136, S150 (Caixa), S161, S163, S174, S217, S218, S224-S226, S228 (Caixa), S229, S236 | Caixa · fila | recado da raia, bandejas, cartão da vez, barra, folha do turno, linha da conta |
| S134 | Caixa · fila | a região `aria-live` do quadro (a fala) |
| S119, S122, S123, S125, S160, S166, S172-S174, S199, S219, S220, S228 (Caixa), S235 | Mesa · fila | recado do bloco, cartão da faixa, trava do registro, recado da Conta na Mesa |
| S132, S186, S207, S209-S211 | Garçom · v2 | pílula, folha, checkout |
| S137-S159, S161-S165, S167-S171, S176, S221, S227, S228 (página), S232, S234 | Conta na Mesa | cabeçalho e total (S137), composição, cartão do Pix, selo, recado |
| S177-S206, S223, S233 | Mini · caixa de entrada | a frase da linha; S195, S201 e S202 na seção; S206 no fechamento |
| S230 | Recebimento | o bloco Conta na Mesa dos ajustes finos |
| sem tela (motivo no JSON `fora`) | — | S91, S130, S133 (rodada reduzida), S135 (só o chip "Virtual · teste"), S175, S197 (vira a S233), S208 (a v1), S212-S216 (SmartApp nativo), S222 (o papel da térmica) |

## Onde mora o primário em cada tela (§4.9)

O polegar não se move (§0.1, ideia 5): o slot primário fica sempre no mesmo lugar e troca de rótulo ali.

| Tela | Slot primário | Cartão vivo |
| --- | --- | --- |
| Garçom (celular, com a regra D-16) | o botão do rodapé fixo | folha acima do rodapé |
| Garçom ≥ 40rem, Conta, Vender ≥ 1024 | o botão do próprio bloco; no cartão vivo, embaixo à esquerda (cartão < 40rem) ou embaixo à direita (cartão ≥ 40rem) | no lugar do bloco |
| Mesa / PDV (v1 e v2) | **o gatilho do cartão de ação**, entre "Gerar QR Pix" e o registro. Na v2 em `mode="send"`: "Mandar R$ 184,90 para a Salão 1" vira "Segurar", "Desfazer", "2º na fila da Salão 1", "Imprimindo a pré-conta", "Reenviar", "Usar" ou "Liberar mesa" no mesmo lugar | a faixa "Em curso", só com as secundárias (no máximo 2) |
| Vender ≤ 760 px | o botão da barra do total | folha acima da barra |
| Caixa (linha da conta) | sem cobrança viva, o 1º botão rápido ("Cartão" na Mini; "Salão 1" com o glifo quando há rota; "Ver na fila" com entrada) | na própria linha |
| Caixa · fila (a vez) | o 1º botão do cartão da vez, no pé da célula de altura fixa | a vez da raia |
| Caixa de entrada | o primário da linha, no pé da linha de altura fixa | — |
| Página pública | o botão de 56 px do pé fixo (largura − 2 × 16 px) | — |

**Botão nunca espremido.** Todo `.ds-btn` tem `min-inline-size: max-content`, então o rótulo inteiro sempre cabe. No cartão estreito, primário e secundária dividem a linha quando os dois cabem inteiros. Quando não cabem, a secundária sobe (`wrap-reverse`) e o primário fica no pé. **O lugar medido do primário:** borda esquerda e topo no cartão estreito; borda direita e topo no cartão largo (≥ 40rem, onde a coluna das ações é presa à direita e a largura segue o rótulo); topo da própria seção no gatilho da Mesa; pé da célula na vez do quadro e no pé da página.

## Coreografias (v1 §7.4 e v2 §7.9)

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
| **N** | Entrar na fila | Toque em "Pedir a conta e mandar" (Peso e Brasa, loading). Na resposta, `.maq-fly`: **a conta viaja do CTA até o lugar da linha na raia**. Em +520, a linha sobe (`maq-rise`), o número ganha o anel de brasa, "1 na fila" rola e o `aria-live` fala uma frase. Depois, 5 s de "Desfazer" com o anel. |
| **O** | Respiro | O anel do número se apaga em `tq-grace` (dado medido, `animation-delay` negativo), com "sai em 0:15" ao lado. |
| **Q** | A cabeça sobe | FLIP da linha até a vez (translate + scale a partir do canto, `--ros-duration-context`); em +360, R: o papel sai do glifo (`maq-print-feed`). |
| **S** | Pulada | E em âmbar no cartão da vez; a linha reaparece no fim por FLIP com "pulada 1×" (`maq-pop`) e "volta em 1:30"; a próxima cabeça faz Q; o recado da raia entra. |
| **MI-C** | Vincular (Mini) | ✓ no glifo da Mini; o ponto voa do valor da linha até o restante da Mesa 7 em "Contas pendentes"; "Vinculado à Mesa 7" no lugar do primário; o restante rola até R$ 0,00; depois do hold, a linha e a conta saem e as irmãs sobem por FLIP. |
| **MI-D, MI-F** | Dúvida, fora de conta | Chips em fila; a linha sai para a direita e o rodapé "Fora de conta hoje" rola. |
| **CP-A** | Entrada da página | Da cena "carregando": o esqueleto da mesma altura sai em `--store-dur-standard`; cabeça, total, barra e escolhas sobem `translateY(.5rem)` → 0 em fila (36 ms, teto 6), com `--store-dur-enter` e `--store-ease-enter` (há opacidade, então sem mola); a barra cresce de `scaleX(0)` até o pago em mola (só transform). Em S137 nada foi pago, e a barra fica vazia. |
| **CP-B, CP-D** | Escolha, o Pix nasce | A escolha encolhe (Peso) e sai mais rápido (`--store-ease-exit`); a composição entra pela direita: o `translateX(1.5rem)` → 0 vai em mola e a opacidade em `--store-ease-enter`, em duas animações (a lei da loja: mola só em transform). O cartão do Pix **sai da fenda** (`translateY(-100%)` → 0 em `overflow: clip`, `--store-dur-hero`), o relógio por último e "Copiar código Pix" arma em 300 ms; o ponto de "Esperando o banco" respira 3 vezes (`cm-breathe`). |
| **CP-C** | A parte muda | Ao marcar um item ou o serviço, ao escolher a parte ou mudar as pessoas: "Você paga" rola dígito a dígito (`translateY` por coluna, `--store-dur-enter`), o serviço desmarcado risca com `scaleX(0)` → 1 e o primário troca o valor no lugar. A linha do item tem Peso no toque (`scale(.985)`) e o contorno da marca quando escolhida. |
| **CP-G** | Pago (ao vivo, uma vez) | O selo se desenha e o cartão assenta (`scale(.92)` → 1); em +160, o ponto voa do cartão à ponta do segmento novo (celular → conta); em +610, o segmento cresce em mola; `vibrate(18)` onde existir. |
| **CE-A, CE-B, CE-E** | QR novo, o Pix do QR caiu, tela cheia | A miniatura antiga sai e a nova ganha o anel. No CE-B, o ponto voa do glifo do QR até o "Pago" da conta; Pago e Falta rolam; o anel de quitação avança uma vez; a linha segura; **nenhuma háptica**. No CE-E, FLIP da miniatura até o palco. |

### Dinheiro: o valor do pagamento, nunca o da conta, e a próxima parte (v1, PK-02)

Estas regras vêm do PK-02 e continuam valendo (a §8.2 da v2 fecha o PK-02 como está). O PK-12 as implementa a partir daqui. O `medir-mockup.mjs` refaz os cliques delas (ver [Medido](#medido-neste-mockup-chrome-sem-janela-16102026)).

- **Mini.** Um toque registra **o valor do candidato tocado** (§3 S73). Com um candidato de R$ 45,00 numa conta de R$ 54,00, o aprovado mostra Pago R$ 45,00 e Falta R$ 9,00, o primário vira "Cobrar próxima · R$ 9,00" (§2.2) e o cartão termina em "Pago R$ 45,00 · faltam R$ 9,00" (proposta). "Liberar mesa" só aparece com a conta quitada. O mesmo vale para o caminho "Nenhum cartão" → "Cobrou outro valor?" → candidato menor. Com dois candidatos (S72), o comprovante é o do cartão tocado.
- **Próxima parte (§1.2 passo 6, S04).** "Cobrar próxima" não envia nada e não recomeça a conta: o bloco volta ao idle **com a próxima parte pré-selecionada** e Pago e Falta onde estavam. Depois de S73: "Cobrar R$ 9,00 na Mini", Pago R$ 45,00, Falta R$ 9,00. Depois de S04: "Cobrar R$ 32,00 na Salão 1", Total R$ 86,00, Pago R$ 54,00, Falta R$ 32,00. O envio seguinte cobra essa parte (o glifo, o "Copiar", as frases e o campo da tela mostram o valor dela) e, aprovada, a conta fecha em "Liberar mesa" / "Finalizar" / "Nova venda". Só esse botão de fim, ou trocar de tela, largura ou aparelho, recomeça a demonstração em R$ 54,00.
- O "falta" do cabeçalho da folha Receber (Conta) é o mesmo número da tela e rola junto com Pago e Falta.
- **S17 (achado do revisor do PK-02):** "Usar R$ 30,00" pré-seleciona o novo restante, e o idle cobra R$ 30,00 com Falta R$ 30,00, sem enviar nada.
- Na página pública (v2), "Gerar Pix" cobra a parte composta na tela (CP-C): os itens marcados pelo `payLinkQuote` da §3.4 (com o desconto da conta pro rata, com ou sem serviço), a parte da equipe escolhida ou a parte de N pessoas. "Já paguei" termina com o valor desse Pix: "Pago! R$ …" e "Faltam R$ …" na frase e na cabeça.

## O que o dono confere

1. **Caixa · fila a 1280 e 390:** digite `12`, Enter, Enter na barra (N), espere o Desfazer acabar (Q e R). Toque "Pular" (S). Abra "Maquininhas do turno" e troque a Salão 1 de garçom (S84).
2. **As bandejas e a atenção da raia:** as variantes de Paradas, Sem maquininha e Pelo QR; S109 (raia pausada), S110 e S111.
3. **Mini · caixa de entrada a 1280 e 390:** "Vincular à Mesa 7" (MI-C), a dúvida (S187), o automático com o pavio (S178), "Não é de conta" (o menu), S223.
4. **Mesa · fila:** "Mandar R$ 184,90 para a Salão 1", as fases da fila no mesmo gatilho, "Mostrar QR" (o palco) e CE-B.
5. **Conta na Mesa a 390, claro e escuro:** a coreografia CP-A (a entrada); escolher → compor → Gerar Pix (CP-D) → Já paguei (CP-G), e o valor pago e o "faltam" são os do Pix; em "Pagar meus itens", toque na linha de um item e no serviço e veja "Você paga" rolar (CP-C), e desmarque tudo para ver o motivo do primário desabilitado; o + e o − de "Dividir igual"; S149/S150 (a conta na maquininha), S228 e en-US (S176).
6. **Pré-conta:** a Smart a 58 mm, a térmica a 58 e 80 mm e o navegador; aponte a câmera para o QR.
7. **Recebimento:** as três opções do seletor, "Ajustes finos" e S230.
8. **A carga do caixa** (abaixo) e as [propostas](#frases-propostas-não-estão-na-especificação).
9. As [divergências](#divergências-da-especificação-que-pedem-decisão-do-dono), em especial as alturas medidas.
10. As gravações das coreografias (abaixo).

## Medido neste mockup (Chrome sem janela, 16/10/2026)

Tudo abaixo saiu de `node docs/design/maquininha/medir-mockup.mjs --todas`, rodado no Chrome 155 sem janela depois da rodada 3 de correções do PK-27. O relatório completo sai com `--relatorio=<arquivo.json>`.

- **Cinco rodadas, todas verdes:** claro · normal · fontes da casa (362 s); escuro · normal · fontes da casa (316 s); claro · reduzido · fontes da casa (370 s); escuro · reduzido · fontes da casa (311 s); claro · normal · fontes do sistema (333 s). Comando: `node docs/design/maquininha/medir-mockup.mjs --todas`, saída 0 e "VERDE: nenhuma falha". A quinta rodada bloqueia o Google Fonts e mede com as fontes do sistema. Nas outras quatro, as fontes da casa carregaram (Hanken Grotesk e Space Grotesk, conferido em `document.fonts`).
- **v1 (PK-02), em cada rodada:** 7.228 combinações de tela × aparelho × débito e crédito × fase × cenário × largura, e ~235 mil blocos de texto medidos. Resultado: 0 rótulo cortado, 0 botão fora da caixa, 0 bloco acima do limite (frases em 1 linha, o resto em até 2), 0 dinheiro partido, 0 rolagem lateral.
- **Textos da v1 contra a `especificacao.md`** (a medida do PK-02, que o script agora refaz): 217 textos do JSON `#maq-cenarios` conferidos caractere a caractere, os de `Sxx` na própria linha da §3 e os outros no texto da seção citada (§1.1 a §1.4, §2.2, §4.1, §4.4, §4.6, §4.7, §5.1, §5.2, §5.4, §5.5, §7.4, §7.5 e o Resumo): 0 diferentes. Também há 57 propostas, todas no grupo "propostas" ou com `src: "proposta"` e todas com até 44 caracteres. Toda frase do cartão tem L1 ≤ 40 e L2 ≤ 44.
- **v2 (PK-27), em cada rodada:** 900 combinações (6 superfícies × cada cenário × 360/390/768/1280, mais o Recebimento nas 6 variantes do seletor) e ~39 mil blocos de texto. Os mesmos zeros.
- **Alvos de toque da v2:** 11.550 controles visíveis medidos por rodada (botão, `summary`, campo, link e papel de controle; o campo dentro de um `<label>` conta pelo label). Resultado: 0 abaixo de 44 × 44 px e 0 coberto (o centro de cada um, rolado até o meio da tela, cai nele mesmo), nas cinco rodadas. **Prova de que a régua pega:** com o PT · EN de volta a 32 px e o pé da página de volta a absoluto, a mesma auditoria a 390 px acusa 90 alvos pequenos ("PT" e "EN", 44 × 32) e 11 cobertos ("Ver itens (5)", "Serviço (10%)" e "Voltar" sob o pé).
- **Frases da §6:** 140 cenários com tela e 289 frases. O script lê a própria `especificacao-v2.md` e compara cada frase do mockup, caractere a caractere: 0 diferentes. Cada frase aparece na tela (0 sem tela) e cabe em **1 linha a 360 e a 390 px** (0 acima), nas cinco rodadas. A fala da S134 está na região `aria-live` do quadro. Os ids sem tela têm o motivo no JSON (`fora`). Nenhuma frase aparece com dois textos em telas diferentes (a auditoria guarda o segundo texto e a tela, e o script reprova; 0 nas cinco rodadas).
- **Células fixas:** o script junta as cinco rodadas e julga cada célula contra a fase mais alta de todas, inclusive com as fontes do sistema. Ela cabe e nada sobra 0,25rem ou mais, em todas as tabelas das [Divergências](#divergências-da-especificação-que-pedem-decisão-do-dono) (v1 `SLOT_H`; v2 `TQ_NOW_H`, `MNI_ROW_H`, `TB_SLOT_H`, `CM_SLOT_H`).
- **O primário não se move:** em cada tela, família e largura da v1 (fora a Virtual, cuja bandeja fica fora da célula, e o S09), e na vez do quadro, no gatilho da Mesa e no pé da página da v2, há um só lugar (X e Y) entre todas as fases.
- **QR contra o `qrcode-generator`:** versão 5, 37 × 37, correção M nos dois links. O QR desenhado (lido do SVG, em 42 telas o primeiro link e em 1 o segundo) usa a máscara 2, e a biblioteca usa a 6 e a 3. Sem as máscaras, há 0 módulos de função e 0 de dados diferentes nos dois. O codificador do mockup, forçado na máscara da biblioteca, também dá 0 módulos diferentes nos dois.
- **Fluxos com clique e tecla de verdade:**
  - S17 → "Usar R$ 30,00" → "Cobrar R$ 30,00 na Salão 1" e Falta R$ 30,00 (Mesa, Conta e Caixa a 1280, Garçom a 390; no Caixa, o nome acessível "Cartão: Cobrar R$ 30,00 na Salão 1").
  - **Próxima parte:** S73r → "Cobrar próxima" → o idle com "Cobrar R$ 9,00 na Mini", Pago R$ 45,00 e Falta R$ 9,00 (Garçom 390 e Mesa 1280). S04 → "Cobrar próxima" → "Cobrar R$ 32,00 na Salão 1", Pago R$ 54,00 e Falta R$ 32,00 (Conta 1280). Em nenhum dos três "Liberar mesa" aparece antes de quitar, e nada é enviado.
  - "Outra maquininha" em S22a passa por `cancelling` e chega ao idle com o recado "Cobrança cancelada" e a fileira aberta. S06 tem "Outra maquininha". "Copiar" some na Conta a 1280 e fica no Garçom a 390.
  - Na raia, a seta para baixo anda para a linha seguinte, Enter abre o menu e Esc fecha e devolve o foco. O ponteiro no chip "Mesa 12" acende só a conta da Mesa 12.
  - **Conta na Mesa a 390 (CP-C, CP-D, CP-G), pela §3.4:** em S143, o toque no nome da Picanha (não na caixinha) marca o item: "Você paga R$ 154,45", "Seus itens: R$ 154,45 / 3 itens · serviço 10% incluído", "Gerar Pix de R$ 154,45", "Itens R$ 141,00", serviço R$ 14,10 e "−R$ 0,65" de desconto. O toque em "Serviço (10%)", abaixo da dobra, desmarca o serviço: "R$ 140,35", "Sem serviço: R$ 140,35" e o valor do serviço riscado. A célula da composição fica com a mesma altura nos três passos (516 px). Desmarcados os três itens, o primário é "Gerar Pix", desabilitado e sem ação, e o pé diz "Marque um item: o Pix mínimo é R$ 1,00" em 1 linha a 390 e 2 a 360. A cabeça guarda "Sem serviço: R$ 13,94". Remarcada a Caipirinha (sem serviço), "Gerar Pix de R$ 13,94" → Pix de R$ 13,94 → "Já paguei" → "Pago! R$ 13,94 / Faltam R$ 169,56": a liquidação dispensa R$ 1,40 de serviço e o total cai para R$ 183,50. O "faltam" da cabeça é o mesmo, e o segmento novo ocupa 7,60 % da barra. S143 sem toque: só a frase da §6.5 e a coerência da tela (o Pix cobra o que o primário diz, e o "faltam" é o total menos ele), porque o dinheiro dela é a divergência 4. Em S171, o toque na Parte 1 leva o primário a "Gerar Pix de R$ 61,64". Em S140, o + leva a "Sua parte: R$ 36,98 / Parte 1 de 5 · a mesa dividiu em 5", "Gerar Pix" abre o Pix de R$ 36,98 e "Já paguei" mostra "Pago! R$ 36,98 / Faltam R$ 147,92" (segmento em 20 %).
  - **A conta ao vivo (§3.4, §3.10):** daí, "Ver a conta da mesa" volta à escolha com "R$ 36,98 pagos · faltam R$ 147,92", e "Dividir igual" é a vista do segundo celular ("A mesa dividiu em 5 / 1 de 5 pagas · sua parte R$ 36,98"). S140 → Pix → "Pago! R$ 46,23 / Faltam R$ 138,67" → "Ver a conta da mesa" → a escolha com R$ 138,67 faltando (não "Mesa paga") → "Dividir igual" = "1 de 4 pagas · sua parte R$ 46,23". S228 → "Ver a conta da mesa" → "Total R$ 184,90 · nada pago ainda". S159 → "Pagar tudo" = R$ 138,67 → Pix → "Mesa paga. Obrigado!". S157 → "Pagar tudo" = R$ 138,67 → Pix → "Pago! R$ 138,67 / Faltam R$ 46,23" → "Ver a conta da mesa" → "Pagar tudo" → `blocked`, "R$ 46,23 já estão num Pix da mesa". A conta na maquininha (R$ 54,00 pagos) → "Dividir igual" = R$ 32,73 (o livre R$ 130,90 em 4). S143 sem serviço → "Gerar Pix de R$ 51,76" (a barra reserva R$ 56,96) → "Pago! R$ 51,76 / Faltam R$ 127,94", com total R$ 179,70. S147 → Pix de R$ 52,00 → "Faltam R$ 127,70".
  - **"Pagar meus itens" a partir da conta ao vivo:** S159 (R$ 46,23 pagos) → "Pagar meus itens" abre em "Gerar Pix de R$ 56,96". Com os 4 itens (R$ 184,90), o primário vira "Gerar Pix", desabilitado, e o pé diz "Acima do que falta (R$ 138,67)" em até 2 linhas. Tocar nele não gera Pix. Com os 2 do exemplo de novo, Pix de R$ 56,96 → "Pago! R$ 56,96" e faltam R$ 81,71. S157 (Pix alheio vivo de R$ 46,23): os 4 itens bloqueiam com o mesmo teto, e a barra não passa de 100 %. S147 pago → "Ver a conta da mesa" (faltam R$ 127,70) → "Pagar meus itens": Risoto e Caipirinha vêm travados como "pago" e desmarcados. A Picanha vem marcada ("Gerar Pix de R$ 97,49"). Picanha + Chopp (R$ 127,94) passa do livre e bloqueia com "Acima do que falta (R$ 127,70)".
  - **Guarda geral:** toda leitura da página nos fluxos, e cada um dos 47 quadros estáticos da Conta na Mesa, sem "faltam" negativo e sem barra (pago + reservado) acima de 100 % do total.
- **Coreografias:** as 23 (A a P da v1, mais N, Q, S, MI-C, CP-A, CP-D, CP-G e CE-B) tocam sem erro de script nas cinco rodadas.
- **0 erro de script** nas cinco rodadas. **Nenhum `<script src>`** e nenhum CRLF no HTML (618 KiB, autocontido).

## A carga do caixa (o roteiro do §8.4, no protótipo)

O `medir-mockup.mjs` faz o roteiro "aviso de voz → Smart imprimindo" com **teclado e mouse de verdade** (eventos de entrada do Chrome, não chamadas de função). Ele parte da barra vazia com o foco no campo, como o Caixa fica depois de cada envio. Toque = cada ação distinta: digitar o número da mesa, um Enter ou um clique. Teclas = cada tecla.

| Roteiro | Toques | Teclas | Do último toque à Smart imprimindo | Do primeiro toque à Smart imprimindo |
| --- | --- | --- | --- | --- |
| conta inteira (Mesa 12) | 3 | 4 | 5,78 s | 6,87 s |
| dividida em 3 (Mesa 12) | 4 | 5 | 5,82 s | 7,28 s |
| comanda de papel lançada (Mesa 10) | 3 | 4 | 5,79 s | 6,87 s |

- **Conta inteira e comanda de papel: 3 toques**, dentro da meta (≤ 3). O tempo até a Smart imprimir é quase todo os **5 s do "Desfazer"** (Q2), que a especificação manda, mais a resposta simulada de 600 ms.
- **Dividida em 3: 4 toques, acima da meta.** Digitar, Enter (escolhe), o chip "3" e o primário. Pelo desenho da §7.2, o chip é um toque a mais, e não há como dividir com menos ações. Isto é um achado para o PK-21 e para o dono, e o mockup não inventa a saída. Um caminho, se o dono quiser: um atalho no próprio campo (por exemplo, `12/3` Enter Enter), que fica em 3 toques e precisa entrar na especificação antes. O PK-21 mede a carga real no pico.
- A comanda de papel é lançada no painel da mesa que já existe (D-17, §1.7). O protótipo conta do "comanda lançada" (Mesa 10 aberta) até a Smart imprimir. O lançamento em si é medido pelo PK-21.
- Os segundos do protótipo não incluem o tempo de o caixa ouvir e digitar. A meta de ≤ 10 s (PK-21) fica com uns 3 s para isso.

## Gravações das coreografias

`node docs/design/maquininha/medir-mockup.mjs --gravar --saida=<pasta>` (também na primeira rodada do `--todas`) grava **A, C, D, K, N, Q, S, MI-C, CP-D, CP-G e CE-B**. Cada gravação é feita de quadros da própria moldura, tirados pelo Chrome enquanto a coreografia toca, e vira um tocador `coreografia-<id>.html` autocontido, com o tempo de cada quadro. Por padrão a pasta fica fora do repositório (no temporário do sistema), porque os quadros não são parte do pacote. Para guardar uma gravação com o ramo, escolha a pasta e registre-a fora destes três arquivos.

Última gravação (16/10/2026, rodada 2, clara, fontes da casa): A 64 quadros em 3,2 s; C 72 quadros em 3,6 s; D 52 quadros em 2,5 s; K 165 quadros em 8,9 s; N 111 quadros em 7,3 s; Q 43 quadros em 2,5 s; S 45 quadros em 2,7 s; MI-C 79 quadros em 4,5 s; CP-D 62 quadros em 3,1 s; CP-G 53 quadros em 2,6 s; CE-B 48 quadros em 2,5 s.

## Divergências da especificação que pedem decisão do dono

**Nenhuma é lei:** o PK-12 em diante segue a especificação até o dono decidir cada uma.

### 1. As 5 alturas do PK-02, resolvidas com número

A §8.2 da v2 passou ao PK-27 as cinco divergências de altura da célula única (`--maq-slot-h`, §4.9) e do teto da faixa da Mesa (§4.4). O `medir-mockup.mjs` mede, em cada tela, família e largura, a altura natural da **fase mais alta** (célula zerada). Ele reprova se ela não cabe na célula em uso, ou se a célula sobra 0,25rem ou mais (fora do valor da §4.9). Os números abaixo são os que passaram, e cada um é a fase mais alta arredondada para cima em 0,25rem:

| Tela | §4.9 | Smart/Pro 360 · 390 · 768 · 1280 | Mini 360 · 390 · 768 · 1280 | O que puxa a altura |
| --- | --- | --- | --- | --- |
| Garçom | 15rem (≥ 40rem) | folha · folha · **18.75** · **18.75** | folha · folha · **23.75** · **23.75** | S33/S34; S72 |
| Mesa (faixa) | 17rem, teto de 300 px | **17.75** · **17.75** · 17 · **18.25** | **22.5** · **22.75** · **20** · **23.25** | S33; S72 (passa do teto de 300 px) |
| Conta | 16rem | **21.25** · **19.5** · **16.75** · **16.75** | **26** · **26.25** · **20** · **20** | S33, S22 (estreito); o idle da Pro com crédito; S72 |
| Vender | 16rem (≥ 1024) | folha · folha · **16.75** · **20** | folha · folha · **20** · **26.75** | o idle da Pro com crédito; S22; S72 (a 1280, com as fontes do sistema) |
| Caixa (linha) | 13rem | **21.25** · **19.5** · **15.25** · 13 | **26** · **26.25** · **20** · **15.25** | S33, S22; S72 |

Em negrito, onde diverge (rem). Mudou desde o PK-02: a Mini da Mesa, da Conta e do Caixa a 360 encolheu 0,75rem (a linha do candidato S74 cabe em uma linha), e a Mini do Vender a 1280 caiu de 26,75 para 23,5rem ("Copiar" some com ponteiro fino) e **voltou a 26,75rem na rodada 2 do PK-27**. O medir agora julga cada célula contra a fase mais alta de **todas** as rodadas, inclusive a das fontes do sistema (sem internet a página tem de caber igual). Em S72 a 1280, os dois botões da Mini ("Toque no do cliente" e "Procurar de novo") somam 324 px com as fontes da casa, exatamente a largura da linha (folga de 0 px). Com as fontes do sistema eles passam e vão para duas linhas: a fase mede 426 px contra 376 px. Com as fontes da casa, essa célula sobra 54 px. Se o dono preferir a célula justa, o caminho é apertar a linha das ações da Mini nessa largura (é desenho da v1). **Proposta:** emendar a §4.9 com esta tabela, que é o caminho (a) do PK-02. O caminho (b), apertar o desenho (um candidato por vez em S72, o aviso de S33/S34 na própria linha de estado), segue possível e mudaria só a Mini e o S33.

### 2. As células fixas novas (v2), com número

| Célula | Especificação | 360 · 390 · 768 · 1280 | Fase mais alta |
| --- | --- | --- | --- |
| `--tq-now-h` (a vez da raia) | proposta 13rem; o PK-17 mede e fixa | **13.5** · **13.75** · **14** · **12.25** | o cartão em conferência (S109); a 1280, a confirmação de S224 |
| `.mni-row` (linha de um alvo) | sem número | 16.75 · 14.25 · 10.75 · 4.25 | a linha com "Anexar comprovante" (S184) a 360; "acima" (S191) a 390; a sugestão a 768 e 1280 |
| faixa da Mesa com a fila | §4.4: 17rem, teto de 300 px | 16 · 16.25 · 13.5 · 16.75 | o respiro (Segurar + Dividir) |
| `.cm-slot` (página) | "altura mínima por fase" | escolher 18; compor: tudo 9, igual 13.5-13.75, itens 32-32.25, outro valor 16; Pix 20.25-20.5; na maquininha 7.25 (o recado sem cartão em volta); tirando 5.75-6; pago 10-10.25; mesa paga 11.25-12.75; venceu 6.75-7 (a tabela inteira, por largura, é `CM_SLOT_H`) | por fase e, na composição, por modo |

- **A v2 cita um número velho.** A §7.2 diz que "o PK-02 mediu que a Mini passa disso na linha do Caixa (README, divergência 1: 16,75rem)". Esse número já não existia no README, e a Mini nunca tem raia (§5.2): a vez da raia só recebe Smart. Os números certos estão nas duas tabelas acima. Este arquivo não edita a especificação, então o aviso fica para o dono da v2.
- **`.mni-row`:** a altura fixa vale para a linha de **um** alvo (sugerido ↔ vinculando ↔ vinculado ↔ falhou, que trocam no lugar). A dúvida com dois chips (S187, S188) é mais alta. O menu "Não é de conta" abre por cima da linha e não a faz crescer.
- **`.cm-slot`:** a altura é por fase e, na composição, por modo, porque a §3.10 chama a fase de `compose:{mode}`. O primário de 56 px é fixo no pé da página, então a célula mudar de altura entre fases não move o polegar. O Pix a 390 foi de 20,25 para 20,5rem: com as fontes do sistema, S138 mede 325 px (324 com as da casa).

### 3. As da v1 que continuam

- **`--ros-text-base` não existe** em `tokens.css` (a §7.7 da v1 o cita). O mockup usa `--ros-text-md` e `--ros-text-sm`.
- **A frase encolhe no cartão estreito** (`clamp` com `cqi`) para caber em uma linha a 360 px. A v2 usa a mesma regra nos recados novos (`.v2-msg`).
- **O ícone do veredito está na cabeça do cartão**, ao lado do valor, e a anatomia da §7.7 não o põe em lugar nenhum. A vez da raia o esconde: o glifo já mostra o ✓.
- **Fontes sem bloquear:** a folha do Google Fonts entra pelo script.

### 4. Novas, da v2

- **A frase da S143 (e da S147) e o desconto da mesa.** A frase da §6.5 ("Seus itens: R$ 57,20 / 2 itens · serviço 10% incluído", e "Sem serviço: R$ 52,00") é R$ 52,00 + 10 %, sem o desconto. A regra do §3.4 (G = round(Σ × Tg / S)) dá R$ 56,96 nesta conta, que tem desconto de R$ 0,78 (e R$ 51,76 sem serviço). Só os dois quadros estáticos, S143 e S147, mostram a frase da especificação e a composição "Itens R$ 52,00 · Serviço (10%) R$ 5,20". Por isso o mesmo par de itens tem dois preços no protótipo: R$ 57,20 no quadro estático e R$ 56,96 depois de marcar e desmarcar a Picanha. O `medir-mockup.mjs` confere no quadro estático só a frase e a coerência da tela, e não trava como certo o dinheiro que ela cobra. A regra fica provada nos fluxos que tocam a composição. Todo o resto segue o §3.4: o primeiro toque num item ou no serviço recalcula pela regra (com "Desconto da mesa"), e S144 e S145 abrem em R$ 41,62 (Risoto, R$ 38,00 com serviço e desconto de R$ 0,18). Uma consequência medida: S147 cobra R$ 52,00 (e não os R$ 51,76 do §3.4), então todo o desconto de R$ 0,78 fica com o resto da mesa. Depois dele, os dois itens livres (Picanha + Chopp) dão G = R$ 127,94 pelo §3.4 e o livre é R$ 127,70. "Pagar meus itens" bloqueia por R$ 0,24, e o resto paga por "Pagar tudo". Com os números do §3.4 (R$ 51,76), o livre seria R$ 127,94 e os dois itens fechariam a conta exatos. **Proposta:** a §6.5 trocar os números da frase pelos do §3.4 ou dizer que ela vale para conta sem desconto. O PK-41 (`payLinkQuote`) prova a regra.
- **S228 na página.** A §3.9 diz "Não pague: se já pagou, o valor entra na conta ou volta para você" (65 caracteres, acima de 44). A tabela da §6.7 diz "Se já pagou, o valor volta ou entra na conta". O mockup usa a da §6.7, que cabe.
- **A pré-conta da Smart só existe a 58 mm:** a Smart 2 tem bobina de 58 mm. A 80 mm saem só a térmica e o navegador.
- **A raia em `waiting`** (respiro, Desfazer, entre mesas, Pix do cliente) mostra a vez como "Livre" ou como o papel já impresso (S225). A §7.2 não desenha a vez nesse estado.

## Leitura adotada onde a especificação permite duas

- **Pro em `on_device` (v1):** a Pro mostra "Cancelar" até o 409 e, a partir dele, "Cancele na própria maquininha" (S45, coreografia M). O PK-12 decide por `cancelPlan(family, phase)`.
- **Parcelas da Pro na Mesa (v1, §4.4):** o passo `choosing` no cartão vivo, com "Parcelas" e "Enviar".
- **Conta: o bloco antes do registro manual (v1).**
- **S59, S60 e S62 (attention) mostram a vista de quem não tem permissão:** primário "Chamar gerente", sem secundária. As L2 dessas frases já dizem "O gerente confere/lança". A vista com permissão é a de S57 ("Tentar lançar") e S58 ("Estornar R$ 54,00"), com "Chamar gerente" como secundária.
- **"Copiar" e o ponteiro grosso:** o mockup chama de ponteiro grosso o Garçom e toda tela até 768 px (celular e tablet). A 1280, onde o caixa usa mouse, "Copiar" some.
- **"Outra maquininha" em PENDING cancela antes de abrir a fileira** (`cancelling` → recado S43 → fileira). Fica ao lado de "Cancelar" a partir de 15 s.
- **A barra "Pedir a conta":** mesa aberta → "Pedir a conta e mandar"; conta já pedida no painel ou no tablet → "Mandar para a Salão 1" (§7.2). No exemplo, a 12, a 10 (a comanda de papel acabou de ser lançada) e a 1 estão abertas, e a 7 já pediu.
- **O cartão da vez (`CardTerminalLive layout="row"`):** glifo, valor e meta numa linha; o chip do garçom à direita; a frase; "Aguardando o cartão" (inerte) e "Pular". Ele não repete a linha de estado, porque a L2 já traz o relógio.
- **Os recados informativos** (a barra e a raia) usam o tom neutro. O tom de marca e os de sucesso, aviso e perigo ficam para quando há dinheiro ou risco.
- **A mesa numa bandeja não está na Point:** nas variantes de Paradas, Sem maquininha e Pelo QR, a vez da Salão 1 é de outra mesa.
- **O Garçom da v1 é a S208** (regra D-16 ligada).

## Para quem escreve o código (PK-12, PK-17, PK-32, PK-47, PK-48)

- **Os seletores de animação do mockup não são o contrato.** Aqui várias batidas usam atributos de apoio (`data-in`, `data-out`, `data-new`, `data-ring`, `data-breathe`, `data-rise`, `data-grow`, `data-paper-beat`, `data-glyph-beat`). No componente, toda `animation:` fica atrás de `[data-maq-beat]`, `[data-tq-beat]`, `[data-mni-beat]` ou `[data-cm-beat]` (§7.1 da v2), e o MOT cobra isso. Copie o tempo, a curva e o que se move, não o seletor.
- **A página pública segue as leis de movimento da loja** (`apps/menu/src/shop-tokens.css`): mola só em entrada e só em transform. Quando a entrada também muda a opacidade (CP-B), são duas animações: o transform em `--store-ease-spring` e a opacidade em `--store-ease-enter`. As medidas são só os degraus `--store-text-*` (o menor é `--store-text-label`, 14 px, o piso da loja) e as sombras são cópia fiel das de `shop-tokens.css`.
- **O pé da página não rola junto.** Ele fica no fim de uma coluna flex que ocupa a tela, com `position: sticky; inset-block-end: 0`. Absoluto dentro do rolador, ele subia com o conteúdo e cobria o fim da página: a 390 px, o serviço e "Voltar" ficavam embaixo dele, sem toque possível. A auditoria de alvo (`covered`) pega isso.
- **Renderizar nunca anima:** trocar de cenário, de largura ou de tema é um rebase. Só a ação ou a coreografia põem o atributo da batida. A exceção são os relógios medidos (o anel do respiro e o pavio), que usam `animation-delay` negativo contra o tempo do servidor.
- **O FLIP é o da casa** (teto 8, `web/ui/flip.ts`). A linha que vira a vez (Q) usa translate + scale a partir do canto.
- Os grupos "propostas" dos dois JSON são as chaves de texto sem frase na especificação. Elas só entram nos `parts/*.ts` depois do aceite do dono.
- O "R$" colado ao número (espaço inseparável) e o "botão nunca espremido" são parte do desenho.
- **A tabela `RCV`** (o que cada opção do seletor grava) é a do §7.7, e o PK-18 a prova.

## Frases propostas (não estão na especificação)

Todas estão no grupo "propostas" do JSON (v1 em `#maq-cenarios`, v2 em `#maq-v2`) e pedem o aceite do dono.

**v1 (PK-02)**
- Fases e botões: **Sem desfecho do Mercado Pago** / Confira na maquininha e toque Conferir agora; **Pago R$ 45,00 · faltam R$ 9,00** / Toque para cobrar o resto na Mini; "Toque para cobrar na Mini"; "Crédito 3x · R$ 54,00 · há 0:12"; **Aguardando o cartão**; **Cancelando…**; **Escolha a maquininha**; "Escolher".
- Linhas de estado: "há 0:03", "aprovado às 20:41", "vinculado às 20:41", "recusado às 20:41", "pago às 20:41", "pago às 20:41 · visto depois", "aprovado às 20:41 · nada lançado", "há 6:40 · venceu 20:47", "procurando há 0:18 · a cada 6 s", "procurando há 1:10 · a cada 15 s", "1 cartão achado · busca em pausa", "2 cartões achados · busca em pausa", "procurou por 10:00 · parado", "o pagamento saiu da lista", "R$ 45,00 no cartão · Visa •••• 1234", "Ana pagou R$ 54,00 no cartão", "aprovado às 20:41", "faltam R$ 9,00".
- Bloco, faixa e folha: "o Mercado Pago confirma"; "Em curso"; **Nada em curso** / Aparece quando você cobrar (encurtada no PK-27); "conta inteira"; "ou no cartão, abaixo"; "Mesa 7 · R$ 54,00 na Mini"; "Simulador da maquininha virtual"; "livre", "sempre", "precisa reiniciar".
- Pareamento: as descrições dos seis passos, "Parear", "modo avulso · achada agora", "Continuar", "N950 sugere Smart; confira na etiqueta", "Maquininhas desta filial", "Nova maquininha", "conta de produção", "pronta", "modo avulso", "cobrando · Mesa 4", "pelo app", "Cobra pelo app; o MaWall acha o pagamento".

**v2 (PK-27), 114 textos**
- Quadro e raia: "2 Points · 3 mesas na fila"; "A próxima mesa sai daqui"; "pausada", "fora do modo integrado", "cobrança de fora"; "Trocar todas"; "teste", "Pular na maquininha", "Imprimiu", "Não imprimiu"; os nomes acessíveis "Mais ações da Salão 1", "Ações da Mesa 7", "Abrir a raia da Salão 1".
- Linha e barra: "Desfazer · 0:05"; "valor em 0:25"; "volta em 1:30"; "Pré-conta · sai na vez dela"; "agora"; "Digite o número e Enter"; "Nenhuma mesa com esse número"; "setor Varanda"; "com João"; "Mesa 12 · conta inteira".
- Bandejas, conta e turno: "Salão 1 · há 12 min"; "Conta na Mesa"; "Contas pendentes"; "O que precisa de você"; **Foi a mesa errada**, **Estornar e cobrar**, **Manter** (S224); "Fechar"; "Ficha do turno impressa às 19:02".
- Caixa de entrada: **Por que não é de conta?** e os motivos "Não é de conta", "Gorjeta", "Outra filial", "Teste", "Acima da conta", "Outro motivo"; "Mais ações deste pagamento"; **Estorne no app do MP** (o primário inerte de `over`); "Parte 2 de 3 · Mesa 7"; "pedida há 3 min"; **Não deu para vincular agora** / O Mercado Pago não respondeu · tente de novo; **Fechar o caixa**, **Ver os pagamentos** (S206).
- Mesa: "Pago na Mini"; "QR na pré-conta · nada pago ainda"; "Paga pelo QR · 4 de 4"; "Pix depois do fechamento · R$ 46,23"; "Tirando R$ 46,23 da Salão 1…"; "Pix pelo QR"; **Nada na maquininha** / Aparece quando você mandar; "Mesa 7 · conta inteira"; "Aberta"; "Fechar".
- Garçom: "Minhas mesas", "Mesas", "Pedidos", "Eu", "Receber".
- Página: "Carregando a conta da mesa"; "Itens da mesa"; "Parte"; "pago", "em pagamento", "livre"; "Itens R$ 52,00 · serviço R$ 5,20"; "Desconto da mesa"; "Marque um item: o Pix mínimo é R$ 1,00" (o motivo do primário desabilitado); "Quanto você paga"; "pessoas"; as segundas linhas dos quatro cartões ("Paga o que falta da mesa", "De 2 a 20 pessoas", "Escolha o que você consumiu", "Digite um valor"); os três passos do Pix ("Copie o código ou mostre o QR", "Pague no app do seu banco", "Volte aqui: a conta atualiza sozinha"); e o en-US inteiro da S176 ("Pay it all", "Pays what the table still owes", "Split equally", "From 2 to 20 people", "Pay my items", "Pick what you had", "Other amount", "Type an amount", "Pix by Mercado Pago · Not a tax receipt", "This table's bill", "This page shows only this table's bill. We don't ask for your data.", "See items (5)").
- Pré-conta: "Smart 2 · bobina de 58 mm", "Térmica do caixa · ESC/POS", "Navegador · PreBillDocument", "a Smart usa só a bobina de 58 mm".
- Recebimento: os efeitos das três opções ("O caixa manda a conta; a Smart imprime e cobra", "Ele cobra no app; o MaWall acha o pagamento", "O cliente paga no balcão; nada vai sozinho"), "Você mudou um ajuste fino", "Gravado agora", "Respiro antes de mandar", "Ligar a Conta na Mesa" / "O QR na pré-conta paga a parte por Pix", "Prévia da pré-conta com o QR", "Etiqueta impressa", e os efeitos dos ajustes finos ("Só age com pedido do painel ou de tablet", "Sai com MESA 12 grande e o QR", "Um papel com a parte antes do valor", "Ninguém fica com uma Point de ontem", "Desligado: a Smart só recebe pelo caixa", "O garçom vê o ajuste na conta", "Com aviso ao gerente").

## Fora desta aprovação visual

| Cenário | Onde | Texto da §3 |
| --- | --- | --- |
| S64 | Conta: pílula do pagamento | "Contestado" |
| S65 | Conta: estorno total | **Estorno pedido** / O Mercado Pago confirma em instantes |
| S66 | Conta: estorno feito no aparelho | **Estornado na maquininha** / Lançamento compensado |
| S67 | Conta e Mesa: desconto ou taxa com cobrança viva | **Cancele a cobrança na maquininha** / Depois mude a conta |
| S68 | Mesa: item cancelado com cobrança armada | **Cobrança na maquininha em curso** / Conclua ou cancele antes do item |
| S70 | Conta dividida: chip da parte com cobrança viva | **Na Salão 1** |
| S212-S216 | SmartApp (fase 2, PK-SA) | telas nativas |
| §2.17 | Mesa: o ladrilho do salão com o selo "Paga" e o anel de quitação | `StudioTableBadge` (encaixe NÃO MEDIDO na v2) |

## Limites do mockup

- Não há rede: as respostas são simuladas (600 ms no envio da barra, 800 ms no vínculo, 700 ms no Pix).
- A háptica só vibra num celular, depois do primeiro toque; no computador ela aparece só no registro.
- A bandeja do simulador (Virtual) fica fora da altura fixa: ela só existe no sandbox.
- Os nomes, mesas, itens e valores (Cantina Brasa, Cantina Aurora, João, Ana, Mesa 12 de R$ 184,90) são só o cenário do mockup. O link do QR é um exemplo e não abre nada.
- A página pública usa os tokens da loja copiados de `shop-tokens.css`. O teto de bytes dela (D-46) é do PK-47.
