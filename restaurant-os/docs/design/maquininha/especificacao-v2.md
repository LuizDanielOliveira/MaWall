# Cobrança na mesa, v2: o garçom só com a maquininha (Smart pela fila, Conta na Mesa, Mini sem nada a mais, base do SmartApp)

> **Vence a [`especificacao.md`](especificacao.md) onde as duas divergirem.** Onde esta não fala, vale a de 15/10, que continua a lei do que ela já resolveu (convergência, idempotência, conferência no Mercado Pago, componente único, motion Brasa). O §1 diz seção por seção o que foi substituído, ajustado ou mantido.

Integração de 15/10/2026 dos três desenhos de área da revisão v2 (envio para a Smart e fila; Conta na Mesa; Mini, app do garçom e SmartApp), sobre a regra 8 do dono ([decisão escrita](../../releases/nota-fiscal-e-maquininha-decisao-do-dono-2026-10-15.md), regras 1 a 8) e a síntese [`pesquisas/garcom-so-com-a-maquina.md`](pesquisas/garcom-so-com-a-maquina.md). O dono: _"envio para a Smart agora, Conta na Mesa, Mini sem nada a mais, e o SmartApp quando o Mercado Pago responder"_; depois: _"temos que fazer isso então com o smartapps, mas até lá, termine o que precisa terminar"_.

Worktree `plano-fiscal`, ramo `feat/nota-fiscal-maquininha`, HEAD `d80e75ff`, com o trabalho não commitado do PK-02, PK-03 e PK-04 no disco (git status de 15/10). Caminhos relativos a `restaurant-os/`; `api/` = `services/api/src/`, `web/` = `apps/web/src/`, `menu/` = `apps/menu/`.

Marcas: `arquivo:linha` sem marca = conferido pelo integrador nesta tarefa; **[área]** = lido por um dos três desenhos de área em 15/10 e não reconferido aqui; `(espec §n)` = vem da especificação de 15/10; **NÃO MEDIDO** = só o provedor, o aparelho ou uma execução respondem; **INFERÊNCIA** = deduzido.

---

## 0. Resumo para o dono (uma página)

**Em uma frase:** o garçom vai à mesa só com a maquininha; quem manda o valor para ela é o caixa (ou o próprio MaWall, quando a conta é pedida no painel ou num tablet fixo); quem quiser paga a sua parte pelo celular com o QR da pré-conta; e a Mini continua como está, com o MaWall achando o pagamento sozinho.

**Com franqueza:** sem celular na mão do garçom, **quem dispara a cobrança é o caixa**. O garçom avisa (de voz ou passando lá) e o caixa digita o número da mesa. O envio automático só ajuda quando a conta é pedida no painel da mesa ou num tablet fixo no salão. O caixa também lança a comanda de papel (D-17) e resolve as paradas. Por isso a bateria final mede a carga dele no pico (meta: até 3 toques por conta, PK-21). O único gatilho que tira o caixa do laço é o cliente pedir a conta pelo QR da mesa (D-15): hoje fica fora desta onda, mas você pode antecipá-lo.

**Hoje, com a sua Point Mini (nada a mais para o garçom):**
1. O garçom cobra na Mini pelo app do Mercado Pago, como sempre. Ele não abre o MaWall para cobrar.
2. No Caixa aparece **"Pagamentos da Mini para vincular"**, cada um já com a mesa sugerida ("R$ 54,00 · Visa •••• 1234 → Mesa 7 · conta pedida há 3 min"). Um toque em **"Vincular à Mesa 7"** e a conta está paga, com comprovante. Se você ligar, o MaWall vincula sozinho quando só existe uma conta possível, depois de 20 segundos à vista para alguém dizer "Não vincular".
3. Dois cartões iguais, cobrança repetida, valor maior que a conta: a linha explica em duas linhas e pede o olho de alguém. Nada some sem rastro: o que "não é de conta" aparece no fechamento do caixa.
4. O cliente não vê diferença nenhuma. Se a **Conta na Mesa** estiver ligada, ele também pode pagar a parte dele por Pix pelo QR da pré-conta.
5. **Com a Mini, o MaWall detecta, mas não protege.** O garçom digita o valor no app do MP a partir do papel e não vê o que já entrou pelo QR. A pré-conta e a página avisam ("Pagou parte pelo QR? Mostre ao garçom o que falta" e "Falta R$ 138,67: cobre só isto na maquininha", D-55). Se mesmo assim ele cobrar o total do papel, o cliente paga duas vezes, e o MaWall só percebe depois, na caixa de entrada ("Estorne no app e cobre R$ 138,67", S223).
6. **Sem impressora no caixa** (T6), o QR da Conta na Mesa aparece em "Mostrar QR" no app do garçom, no celular que já existe por causa da Mini, só para exibir (D-58).

**Amanhã, com uma Point Smart 2 (é preciso comprar uma; a Mini não recebe valor de sistema nenhum):**
1. **Configura uma vez:** cada Point cobre um setor ("Salão 1 · Varanda"); no pareamento ela imprime uma etiqueta com o apelido em letra grande, para colar no aparelho. **Se quiser,** no começo do turno, diga no Caixa com quem cada uma está. Isso não é obrigatório.
2. **A mesa 12 pede a conta.** O garçom avisa o caixa, que digita `12` e Enter (a mesa só é escolhida com o número exato, e o envio fica 5 segundos com "Desfazer"). Se a conta for pedida no painel ou num tablet e você ligar o envio automático, ela vai sozinha, com 15 segundos para segurar um pedido por engano.
3. **A Smart imprime a pré-conta** com **MESA 12** em letra grande (e o QR da Conta na Mesa, se ligada) e, logo em seguida, o valor aparece na tela dela.
4. O garçom leva a Smart e o papel à mesa. **O cliente paga no cartão, débito ou crédito, na própria Smart.** Pix e vale-refeição na tela da Smart dependem de você aprovar a D-20, porque o plano escrito deixou "Pix na maquininha" de fora. O MaWall confere no Mercado Pago antes de dar a mesa por paga.
5. **Dividir em 3:** uma parte por vez, e a próxima parte **da mesma mesa** sai sozinha 4 segundos depois. **Duas mesas para a mesma Smart:** a segunda espera na fila. Quando a primeira é paga, a Smart imprime a pré-conta da próxima mesa e só manda o valor **25 segundos depois**, tempo de o garçom sair da mesa anterior (o número é ajustado no aparelho, D-8 e D-56). Assim ninguém da Mesa 12 paga a conta da Mesa 7 por engano. Se preferir, ligue "Próxima mesa só pelo caixa".
6. **A mesa não está pronta:** o garçom cancela na Smart (canto inferior direito, Sim). A mesa vai para o fim da fila e volta depois de 1 minuto e meio, com uma ficha "MESA 12" impressa de novo.
7. **No Caixa**, o quadro **"Na maquininha agora"** mostra uma raia por Smart: a mesa da vez, a fila e o que está parado esperando você ("venceu", "pulada duas vezes", "três recusas"). Pular, mandar agora, trocar de maquininha e reenviar ficam a um toque.
8. **Quitou:** a conta fecha sozinha e a **nota fiscal sai sozinha** (a nota nasce no fechamento da conta). Isso vem ligado junto com a fila e com a Conta na Mesa (D-14). A mesa continua **"Paga · ocupada"** no mapa, porque o cliente costuma ficar para o café; alguém toca "Liberar", ou, se você ligar, ela se libera sozinha alguns minutos depois.

**Conta na Mesa (modo novo, desligado até você ligar):**
- A pré-conta traz um QR. O cliente aponta a câmera, vê o nome do restaurante, a mesa e o total, e escolhe: **pagar tudo**, **dividir igual**, **pagar os meus itens** ou **outro valor**. O serviço de 10 % vem marcado e ele pode desmarcar na parte dele (se você permitir).
- Paga por Pix no app do banco. Nada pessoal é pedido: nem nome, nem CPF, nem telefone.
- **Com a Smart pela fila, a maquininha recebe só o que falta.** Se a conta está na Smart e ninguém começou a pagar nela, o MaWall tira a parte do cliente de lá, imprime uma ficha curta ("MESA 12 · Pix do cliente R$ 46,23 · Falta R$ 138,67") e manda o resto, sem o garçom tocar em nada. Se alguém já está pagando na Smart, o QR espera. **Com a Mini, quem garante é o garçom** (item 5 de "Hoje").
- Mudou de ideia depois de gerar o Pix? O caixa toca "Liberar o Pix do cliente" e a mesa volta a andar; se o cliente pagar mesmo assim, o valor entra na conta se ainda couber, ou volta para ele.
- A conta fecha quando o último centavo entra, venha de onde vier.

**Depois, com o SmartApp (o MaWall dentro da Smart):** o garçom abre a mesa, lança o pedido, imprime, divide e cobra no mesmo aparelho. Depende do "sim" do time de Negócios do Mercado Pago (a mensagem que você vai mandar, T9). O que fazemos agora já deixa o servidor pronto para isso (§5): a fila entrega a próxima mesa ao app, sem retrabalho.

**O que fica com você, no fim** (lista completa no §9): comprar uma Smart 2 (D-6, primeira da lista); criar as contas de teste do Mercado Pago (D-3); **aprovar por escrito a mudança no trilho de pagamento congelado** (D-47: sem ela nenhum pacote de dinheiro pode ser mesclado; o congelamento já reprova no ramo hoje, §1.2); dizer se a loja tem impressora (T6); Pix e vale-refeição na Smart (D-20, muda o plano); a espera entre mesas (D-56); o teto de bytes da página do QR (D-46); a mensagem ao Mercado Pago (T9); e as decisões de produto, cada uma com a proposta padrão.

---
## 1. O que muda em relação à `especificacao.md`

### 1.1 Seção por seção

| Seção da `especificacao.md` | Situação | O que vale |
| --- | --- | --- |
| Cabeçalho (linha 3) | ajustada | Aponta para este arquivo, que agora existe |
| Resumo para o dono | **substituída** | §0 deste arquivo. O "Hoje" da Mini continua valendo para quem cobra no caixa ou no balcão (o modo Mini do bloco não muda) |
| §0.1 Seis ideias | igual | — |
| §0.2 Conferido no código | ajustada | Somam-se os fatos do §1.2 deste arquivo |
| §0.3 Erros corrigidos | igual | A linha "`default_type` vai sempre" passa a valer só no modo na mão (`hand`); na fila, D-20 |
| **§1.1 Modelo mental e regra de escolha** | **substituída** | Texto novo no §1.4 |
| **§1.2 Passo a passo Smart/Pro** | **substituída** | Texto novo no §1.5 (1.2a pela fila, 1.2b na mão) |
| §1.3 Passo a passo Mini | ajustada | Passo 0 novo: se a caixa de entrada já sugere esta conta, o bloco nasce em "Usar Visa •••• 1234" (S199). Passo 8: vínculo automático pelo §4.3 deste arquivo. Item novo: "Anexar comprovante" a um registro manual (S184) |
| §1.4 O que é igual | ajustada | (1) A trava "Há um Pix aguardando nesta conta" (S19) vale só para Pix **da equipe** no mesmo alvo; o Pix do QR não bloqueia o registro: o registro passa a receber até o **livre do alvo** (`livreDoAlvo`, §3.4), que conta as reservas da mesma parte e as da conta inteira (S173). (2) Plano B (S79): o pagamento da Smart em modo avulso também cai na caixa de entrada (S198) |
| §1 (nova §1.5) | nova | Conta na Mesa: §3 deste arquivo |
| §2.1 Máquina da `PaymentCharge` | ajustada | (1) Subseção nova 2.1b Fila (§2.8 a §2.14 deste arquivo). (2) `terminalQueueEntryId`, TTL `PT15M` e corpo sem `default_type` quando a cobrança nasce da fila (D-20, D-23); gancho `onChargeFinal`. (3) `lancamentoDoTrilho` em cobrança da fila: `qr`/`account_money` → `PIX_ONLINE` e `voucher_card` → `VOUCHER` (só com a D-20 aprovada; até lá a fila manda `debit_card`). (4) A transição #1 recusa com `busy.kind = 'PRINTING'` quando a Smart imprime pela fila. (5) O cancelamento pedido pelo corte da Conta na Mesa é a transição #19/#20 sem autor humano (`pendingAction = 'TRIM'`, §2.8 Q34). (6) Vocabulário: `terminalProtocol` aceita `'sdk'`, `terminalSurface` aceita `'QUEUE'` e `'TERMINAL_APP'` (§1.3, D-34). (7) Constante nova na tabela: `TERMINAL_DISPATCH_LAST_RETRY_LEAD_MS = 3000`. A tentativa dos 90 s cai exatamente no corte, e a regra #5 só deixa um POST sair com `agora < envio + 90 s`; por isso a vaga dela abre 3 s antes (aos 87 s, um intervalo de consulta da tela) e fecha no corte. Nenhum POST de nenhuma tentativa sai com `agora ≥ envio + 90 s`; vaga perdida é a transição 6 (PK-07). (8) Marcador novo de POST_BLOCKED: `TERMINAL_PAYMENT_UNVERIFIED` (a order viu o dinheiro, `processed` ou `refunded` quando o `processed` se perdeu, e o `/v1/payments` recusou a identidade do pagamento: referência de outra cobrança, conta, ambiente, captura ou valor; ou o leu com a identidade certa e sem crédito, como `approved` com `partially_refunded` ou `refunded` sobre a linha ainda PENDING). PAID sem lançamento, atenção `SETTLE_BLOCKED` e o aviso de dinheiro preso, uma vez; a conferência que passar depois tira a marca, lança e resolve o aviso (PK-07). No `refunded` a varredura seguinte leva a linha (já PAID) à disputa de sempre: CHARGED_BACK com o marcador permanente `CHARGEBACK_UNSETTLED:<valor>:REFUNDED:CHARGEBACK_JOURNAL_MISSING` (nada foi lançado, nada a reverter), o aviso da disputa, o aviso da marca resolvido e a mesa e a Smart soltas. A marca não sobrescreve outro marcador da linha (`TARGET_ALREADY_PAID`, falha de lançamento, valor não conferido). (9) Conta trocada sem dinheiro visto (S62 com a order em `created`/`at_terminal`/`action_required`): a linha continua PENDING com `TERMINAL_ACCOUNT_CHANGED`, segurando a mesa e a Smart, e a marca acende o aviso de dinheiro preso, que se resolve sozinho quando o retrato aplicado tira a marca (o vínculo voltou); os três POST_BLOCKED da maquininha avisam uma vez por marca; a saída humana é a D-59 (PK-10) |
| §2.2 Fase do bloco | ajustada | Fases novas `in_queue`, `in_queue_grace`, `in_queue_undo`, `waiting_pix`, `table_gap`, `ready`, `printing`, `parked` e o `idle` em modo `send` (§2.12); `link_suggested` ganha `origin: 'inbox' \| 'search'` (§4.7); `idle` mostra o livre `A` e a linha "R$ 46,23 em Pix do cliente" (§3.4) |
| §3 Matriz (83) | ajustada | Vira "(236)": S84-S236 no §6 deste arquivo (S223-S236 vêm da revisão independente, §6.7); cenários antigos que mudam no §6.8 |
| §4.1 Um componente | ajustada | `CardTerminalCharge` ganha `mode: "hand" \| "send"` e `queueEntry`; glifo ganha `.maq-glyph-paper`; `CardTerminalLiveStrip variant="strip"` sai (o quadro do Caixa entra no lugar); arquivos novos do §7 |
| §4.2 Reidratação | ajustada | A conta com entrada de fila mostra `in_queue`/`printing`/`parked` pronta, sem animar; o quadro do Caixa reidrata por `GET /payments/terminal-queue` |
| **§4.3 Garçom** | **substituída** | Texto novo no §1.6 |
| §4.4 Mesa / PDV | ajustada | `mode="send"` ("Mandar R$ X para a Salão 1", "Imprimir pré-conta na Salão 1"), "Pedir a conta e mandar", chip "Garçom: João ▾", os dois `toast.success` do fluxo saem, a ordem da coluna `.paypanel-live` do §7.6 (Mini compacta, bloco, Conta na Mesa recolhida) |
| §4.5 Conta | ajustada | A folha "Receber" ganha a linha compacta da caixa de entrada (§7.5) |
| §4.6 Vender | ajustada | Sem mudança de fluxo (balcão é sempre `hand`); só a recusa `busy.kind = 'PRINTING'` |
| **§4.7 Caixa** | **substituída** | Texto novo no §1.7 |
| §4.8 Delivery | igual | — |
| §4.9 Larguras | ajustada | Linhas novas do §7.2 (quadro), §7.5 (caixa de entrada), §7.4 (página pública). As divergências medidas pelo PK-02 (README §"Divergências") continuam abertas e passam para o PK-27 |
| §4.10 Texto | ajustada | Grupos novos do §7.11; parte nova `contaNaMesa` |
| §5.1 Pareamento | ajustada | Passo 3 ganha **Setor** (obrigatório na Smart; o turno é opcional, D-13); passo 6 ganha **Imprimir teste** (`printCapability`), que imprime a **etiqueta** com o apelido em letra grande e pede para colar no aparelho; Configurações > Recebimento ganha o seletor "Como o seu salão cobra" e os blocos de ajuste fino (§7.7) |
| §5.2 Várias por filial | ajustada | `floorAreaId`, `printCapability`, segundo índice "uma entrada em curso por Smart", "Tirar de serviço" recusa com fila, uma raia por Smart em serviço (a Mini nunca tem raia) |
| **§5.3 Qual aparelho cada um usa** | **substituída** | Texto novo no §1.8 |
| §5.4 Modo PDV e plano B | igual | — |
| §5.5 Simulador | ajustada | A bandeja da raia ganha "Pular na maquininha" e, só no dublê, "Imprimiu"/"Não imprimiu" (S135) |
| §5.6 Fica para depois | ajustada | "Vínculo automático da Mini" sai daqui e entra atrás de D-2f (§4.3). "Mini com apelido" continua para depois, salvo se o T5 mostrar o serial da Mini no pagamento |
| §6.1 Adaptador | ajustada | (1) As fixtures estão em `services/api/test/fixtures/providers/mercadopago-orders/` (16 arquivos no disco, inclusive `cancel-200.json` e `get-refunded.json`), não em `mercadopago/orders/`. (2) `buildPointOrderBody` recebe `expiration` e `kind: 'debit' \| 'credit' \| 'any'` (`any` omite `default_type`). (3) `terminalDescription(charge)` única, sem PII, ≤ 150. (4) O porto ganha as ações de impressão no PK-24 |
| §6.2 Convergência | igual | O desfecho de cobrança com `terminalQueueEntryId` chama `terminalQueue.onChargeFinal` depois do commit |
| §6.3 Migração | ajustada | Emenda da migração do PK-04 **antes do primeiro commit** (§1.3) e três migrações novas (§8.3) |
| §6.4 Rotas | ajustada | Rotas novas do §2.15, §3.13 e §4.9; `CardTerminalContext` ganha `route`, `queue`, `miniInbox` e `surfacePolicy`. **`revision` não é o `updatedAt` em ISO:** é um token de igualdade (hash curto só das colunas que mudam o estado). O CAS de consulta (`terminalSyncedAt`) move o `updatedAt` a cada poll, e a tela animaria por poll (R1). Só se compara com `===`; não se ordena nem se conta (PK-07). Sem escolha de aparelho, o protocolo da precondição (§6.13) é `ORDERS` quando a filial tem **alguma** Smart/Pro pareada pelo trilho novo, em serviço ou não; a prontidão (reinício, fora do PDV, fora de serviço) responde 503 `TERMINAL_NOT_READY` com `reason`, nunca a parede do legado (PK-07, TOL [S14]). O teto de 40/min do `refresh` vale **por IP** (o rastreador do throttler é o balde de IP): todas as telas atrás do NAT da loja dividem os 40, e com a consulta de 3 s duas telas o esgotam. O PK-12 trata o 429 como conexão lenta e o PK-21 mede a carga no pico; se a medida pedir, a chave ou o número mudam |
| §6.5 Liquidação | ajustada | Mapeamento do modo fila (D-20); identidade "uma viva" ignora `payLinkId`; capacidade **por alvo** (`livreDoAlvo`, §3.4), com a do QR contando `amountCents + serviceWaivedCents`; o `excludeTarget` nunca tira uma cobrança do QR, e a reserva do QR não usa `excludeTarget` (§3.6); liquidação do QR aplica W e itens; estorno devolve W (I3); guarda do Pix do QR tardio (QR7, contra o livre); a cobrança da fila que cobra uma parte igual grava `payLinkMode = 'EQUAL'` (§3.4); `registerLinkedWithin` baixa o item da caixa de entrada |
| §6.6 Idempotência | ajustada | Linhas novas do §2.14, §3.6 e §4.5 |
| §6.7 Varredura | ajustada | (1) Job novo `terminal-queue.tick` (5 s). (2) A varredura de 5 min ganha: entrada em PRINTING/CHARGING com cobrança já final → `onChargeFinal`; sincronizar a caixa de entrada das filiais com D-2f e conta pedida; expirar itens de 12 h. (3) Job novo `table.auto-release` (§2.17). (4) Job novo `card-machine-inbox.sync`, posto na fila pelo `GET` da caixa de entrada (§4.5): **nenhum `GET` escreve** |
| §6.8 Realtime | ajustada | Eventos `payment.terminal_queue.updated`, `payment.card_machine.inbox_updated`, `payment.bill_link.updated`; todos com `payment` no nome: nenhuma mudança no roteador |
| §6.9 Atenção, alertas, auditoria | ajustada | `CARD_MACHINE_UNLINKED`, `BILL_LINK_LATE`, `BILL_LINK_REFUND_STUCK`; alertas `PAYMENT_CARD_MACHINE_UNLINKED`, `PAYMENT_BILL_LINK_LATE` (com `inspect`); auditorias novas listadas no §2, §3 e §4 |
| §6.10 Caixa e D+1 | ajustada | Fechamento ganha o bloco "Mini sem conta" (abertos, fora de conta, vencidos), aviso sem trava (D-31) |
| §6.11 Nota | ajustada | Serviço líquido (`serviceFeeCents − serviceWaivedCents`); Pix com `endToEndId`; Pix pago na Smart (`PIX_ONLINE` da fila) leva o grupo de pagamento do Pix (D-11 ampliada); o anexo da Mini (S184) leva bandeira e autorização a pagamentos anotados à mão |
| §6.12 Erros | igual | — |
| §6.13 Parede | ajustada | Capacidade nova `BILL_PAY_LINK` (`safeDefault: false`) + chave da filial `billPayLinkEnabled`; exige `PUBLIC_PIX_ONLINE` |
| §7.1-§7.2 Brasa v2 e R1 | ajustada | Valem para todas as folhas novas (`terminal-queue.css`, `mini-inbox.css`, `conta-na-mesa.css`). **`motionBeat` (S38):** como `revision` é token de igualdade (§6.4 acima), "salto de 1-2 revisões" e "salto ≥ 3" passam a ser decididos pela **fase**: mudança para a fase seguinte do caminho (adjacente) toca a coreografia do estado novo; mudança de fase **não adjacente** toca só o verbo final, sem Trânsito. `revision` diferente com a mesma fase (cartão, motivo) não anima. Se um dia houver uma coluna de ordinal, ela pode voltar a contar saltos (PK-12) |
| §7.3 Keyframes | ajustada | `maq-print-feed`, `maq-print-tear`, `tq-grace`, `tq-dim` (§7.8) |
| §7.4 Coreografias | ajustada | Fila N-Y, Mini MI-A a MI-G, Conta na Mesa CP-A a CP-L (página) e CE-A a CE-E (equipe) (§7.9) |
| §7.5 Movimento reduzido | ajustada | Linhas novas (§7.10) |
| §7.6 Háptica | ajustada | No Caixa (computador) não há háptica; nenhuma háptica para mudança que outro causou (envio pelo caixa, vínculo da Mini, Pix do QR) |
| §7.7 Anatomia do cartão | igual | — |
| **§8 Pacotes** | **substituída** | §8 deste arquivo (lista completa e ordenada) |
| **§9 Decisões** | **substituída** | §9 deste arquivo (as antigas continuam, com as revistas marcadas) |

### 1.2 Fatos que decidem, conferidos pelo integrador

| Fato | Onde | Consequência |
| --- | --- | --- |
| **O congelamento de `services/api/src/payments/**` já reprova no ramo.** O spec hasheia todo `.ts` que não é spec numa lista com 50 arquivos; o git tem 53 (o commit `891d09d2` de 15/10, P1 da Mini, acrescentou `card-machine-payments.service.ts`, `mercadopago-card-machine.client.ts` e `mercadopago-card-machine.registry.ts` sem repinar; o último repino é `d6a68ddf`, de 10/10) e o disco tem 58 (PK-03) | `api/public-store/payment-rail-freeze.spec.ts:51-59` (regra), `:556-559` (50 arquivos), `:560-583` (o caminho), `:696-708` (a comparação); contagem por `find` e `git ls-files` | Dedução direta do código, **não executado**. Nenhum pacote de dinheiro desta especificação mescla sem o "sim" por escrito do dono para a mudança específica (D-47). Um repino só, no fim, citando a frase (PK-28) |
| `split()` já recusa com cobrança viva na conta inteira (`BILL_SPLIT_ACTIVE_CHARGE`) e com cobrança de qualquer status numa parte | `api/bills/bills.service.ts:1311-1326`, `:1329-1341` | A guarda "dividir com cobrança na Smart" (S125) e "dividir com Pix do QR vivo" (S172) já existem para a cobrança; só a entrada de fila em PRINTING (sem cobrança ainda) e a divisão do QR começada (`equalParts`) são guardas novas |
| `split()` exige conta pedida e nenhum pagamento | `bills.service.ts:1254-1268` | "Pedir a conta em N" faz `requestPayment` antes de `split` |
| Pedir a conta: só de `OPEN`, só com sessão de mesa | `bills.service.ts:582-608` | A fila nunca pega balcão, retirada nem entrega |
| A guarda do registro manual recusa qualquer pagamento no alvo com cobrança `PENDING`/`PAID`/`DISPUTED`, exceto a chave `payment-charge:{id}` | `bills.service.ts:1709-1742` | O Pix do QR sai desta guarda, e no lugar dela o registro mede o **livre do alvo** (§3.4); o vínculo da Mini numa conta com Smart viva é descartado no casamento |
| A capacidade do registro é **da conta inteira**: `reservedPaymentCentsWithin` sem `excludeTarget`, comparada com o restante da conta, não com o da parte | `bills.service.ts:1921-1932`; `api/payments/payment-target-reservations.ts:11-52`, `:54-66` | Sozinha, ela deixa o caixa receber na parte 1 o que um Pix do QR da parte 1 já reserva (a conta inteira ainda comporta), e trava a parte 2 por um Pix da parte 1. Daí a função única `livreDoAlvo` (§3.4), usada no registro, no despachante, no QR1 e no casamento da Mini |
| A capacidade soma as cobranças vivas e exclui as do próprio alvo quando pedido | `payment-target-reservations.ts:4-8, 11-52` (exclusão em `:44-48`) | O despachante da fila cobra o **livre do alvo**, nunca o restante cru; o `excludeTarget` nunca tira uma cobrança do QR |
| A apuração do Pix e da maquininha (`travarContaEApurarSaldo`) chama a capacidade **com** `excludeTarget` = o próprio alvo; quem impede a segunda cobrança no mesmo alvo é a busca de identidade "uma viva por alvo", logo depois | `payment-charges.service.ts:1389` e `:1519-1528` (capacidade com `excludeTarget`), `:1553-1610` (chamada, identidade e guarda de trilho) | A reserva do QR **não** reaproveita essa fase: ela não usa `excludeTarget` e conta toda cobrança viva da conta (Smart, Pix da equipe, outro QR). Se reaproveitasse, a Smart viva no alvo inteiro sairia da conta e o cliente pagaria Pix e cartão (§3.6) |
| Ator de sistema para liquidar sem toque humano já existe | `api/payments/payment-charges.service.ts:1069-1077` (`settlementActor`), usado em `:4952`, `:5534` | O vínculo automático da Mini (D-2f) e o fechamento automático da conta (e a liberação da mesa) têm molde; o PK-31 e o PK-25 provam o caminho exato |
| Pix vale 30 min; cobrança de maquininha 5 min; Pix exige conta pedida | `payment-charges.service.ts:212`, `:223`, `:1420-1427` | Prazo do Pix do QR (D-44); o QR só cobra com a conta pedida |
| O cliente MP não tem método de cancelar Pix pendente | `api/payments/mercadopago.client.ts:268-587` (métodos `createPixCharge`, `consultCharge`, `findChargeback`, `findChargeByReference`, `listChargesByReference`, `refundPixCharge`) | "Desistir do Pix" (pagador) só depois da sondagem (PK-40); "Liberar o Pix do cliente" (equipe) solta a reserva só no MaWall e não depende dela (§3.9) |
| O próprio código registra o custo de uma reserva longa: "Um prazo longo aqui não protege ninguém — prende a mesa" | `payment-charges.service.ts:214-223` | Um Pix do QR de 30 min sem saída prenderia a mesa; por isso "Liberar o Pix do cliente" (§3.9) |
| `TableSession.waiterId` (texto) e `openedBy`; abrir grava `dto.waiterId ?? user.sub` | `prisma/schema.prisma:2563-2577`; `api/table-sessions/table-sessions.service.ts:365, 448` | Sem celular, quem abre a mesa é o caixa ou a recepção, e o "garçom da mesa" vira o **caixa**. Por isso a rota `TABLE_WAITER` exige garçom com o papel `waiter` (chave do catálogo, `api/auth/rbac-catalog.ts:602`) **e** posse gravada pelo turno (`holdKind = 'SHIFT'`), e abrir a mesa por quem não é garçom deixa `waiterId` vazio (§1.4) |
| `FloorArea` sem chave composta; a mesa aponta o setor só por `id` | `schema.prisma:2465-2483`, `:2513-2530` | A FK `PaymentTerminal.floorAreaId` exige índice único novo `(tenantId, branchId, id)` em `FloorArea` |
| `BranchSettings` tem serviço, parcial, troco, caixa aberto, produção pendente e pedido depois da conta; **não tem** fechamento automático da conta nem liberação automática da mesa | `schema.prisma:1552-1590` | Colunas novas `autoCloseBillOnPaid` e `autoReleaseTableAfterPaidMin` (PK-25) |
| A mesa só é liberada pelo cliente web, em dois passos: fecha a conta, depois a sessão | `apps/web/src/waiter/routes/WaiterCheckout.tsx:1336-1372`; o painel faz o mesmo em `web/components/table-action/TableOperationModal.tsx:1373-1378` | "A conta fecha no último centavo" precisa do gancho no servidor (PK-25), nos mesmos dois passos |
| `closeBillWithin` é o fechamento único; chamado por fechar conta, baixa da entrega e fechar sessão | `bills.service.ts:2823`; chamadores `:2592`, `api/delivery/delivery.service.ts:5478`, `api/table-sessions/table-sessions.service.ts:781` | O chamador de `:781` só roda para conta **zerada** (`totalCents === 0`, `table-sessions.service.ts:770-781`); não é o caminho de uma conta paga |
| `TableSessionsService.close` **recusa** conta com total > 0 que não esteja `CLOSED` ("Feche a conta antes de fechar a sessão"), conta com pedido em rascunho e produção pendente | `table-sessions.service.ts:617-627`, `:688-695` (releitura sob trava), `:698-711` (rascunho), `:713-738` (produção) | Fechar a sessão de uma conta paga e não fechada **sempre falha**. O fechamento automático é `BillsService.close` com ator de sistema; liberar a mesa é outro passo, que pode desistir pelos motivos de `:698-738` (§2.17) |
| `BillsService.close` exige a mesa em `WAITING_PAYMENT` e a conta `PAID`, fecha por `closeBillWithin` e grava `bill.closed` | `bills.service.ts:2508`, `:2524-2529` (mesa), `:2539-2547` (pago), `:2592-2598` (`closeBillWithin`) | É o passo 1 do fechamento automático: `bill.closed` sai e **a nota fiscal é pedida** (F3 do plano fiscal) |
| O observador do outbox não recebe o id do agregado | `api/domain-events/outbox-published.observer.ts:4-9` | O gancho da fila no pedido de conta é uma função na mesma transação, não um ouvinte |
| Evento com `payment` no nome vai às salas `bill.view` e `cash_register.view` | `api/realtime/realtime.service.ts:241-243` | Os três eventos novos não mexem no roteador |
| Jobs nomeados; `payment.reconcile` existe | `api/background-jobs/background-jobs.types.ts:25-41` | Três jobs novos: `terminal-queue.tick`, `table.auto-release`, `card-machine-inbox.sync` (os `GET` só põem trabalho na fila, §2.13, §4.5) |
| Allowlist de escopo de sistema por nome e dono | `api/database/tenant-context.service.ts:10`, `courier-link-resolution` e `payment-webhook-lookup` em `:46-58` | Entradas novas: `terminal-queue-tick`, `table-auto-release`, `bill-pay-link-resolution` |
| Teto do FLIP: 8 | `web/ui/flip.ts:29` | O quadro anima no máximo 8 linhas por mudança |
| A Mini: janela de 30 min, vínculo até 12 h, 5 candidatos, exclui pagamento com `external_reference`; a busca no MP pede `limit` fixo | `api/payments/card-machine-payments.service.ts:43, 51, 53, 218-224`; `api/payments/mercadopago-card-machine.client.ts:203` | A caixa de entrada usa 12 h e pagina |
| A Mini separa a cobrança integrada da avulsa por dois critérios: `externalReference` vazio e `alreadyTaken`, que procura `providerChargeId` em `PaymentCharge`. Na espec, o `providerChargeId` da Orders só é gravado em `processed`, e se o pagamento herda o `external_reference` está NÃO MEDIDO | `card-machine-payments.service.ts:218-224`, `:435-460`; `especificacao.md:232`, `:726`, `:1213` | Na janela entre o cartão aprovado na Smart e o `processed` gravado (webhook perdido: até 5 min de varredura; vigia de não confirmado), um cartão da Smart pode entrar como "pagamento da Mini". Até o PK-01 provar o `external_reference`, o item que bate com uma cobrança Orders viva fica em espera (§4.2, S197, S233) |
| Pré-conta: envelope sem QR; rotas de documento e de ESC/POS | `api/documents/documents.service.ts:371-397`; `api/documents/documents.controller.ts:47, 116` | O link entra no envelope; QR no ESC/POS é peça nova, a mesma que o DANFE da nota precisa (PK-29) |
| Nenhum comando de QR no ESC/POS | `api/printing/` (`escpos-encoder.ts`, `escpos-documents.ts`): busca por QR sem resultado | PK-29 compartilhado com o F4 da nota |
| O painel da mesa tem 22 chamadas `toast.*`; quatro estão no fluxo de cobrança: pedir a conta, retomar, encerrar o atendimento e fechar a conta | `web/components/table-action/TableOperationModal.tsx` (contagem), `:1349`, `:1360`, `:1383`, `:1394` | O PK-14 tira as quatro (retorno no próprio slot); as outras ficam como dívida anotada |
| O pedido pelo QR da mesa recusa Pix/cartão online ("Na mesa o pagamento é feito com o garçom") | `api/public-store/public-order.service.ts:777-797` | A Conta na Mesa paga uma `Bill`, não um pedido: não mexe nessa regra |
| Teto da loja: `totalJs: 246_246` Brotli, sem folga | `menu/performance-budget.test.mjs:233-238` | A página do QR precisa de teto próprio (D-46) |
| Divisão igual: 2 a 20 partes | `api/bills/dto/split-bill.dto.ts:53-54` | "Pedir a conta em N" usa 2-20 no Caixa **e** no garçom (a área propôs 1-8 no garçom; vale 2-20) |
| `PaymentCharge` → `BillSplit` com FK composta `ON DELETE RESTRICT` | `schema.prisma:4884` | A entrada de fila **não** tem FK para `BillSplit` (redividir apaga partes) |
| A migração do PK-04 está fora do git; o CHECK fixa `terminalProtocol = 'orders'`, `terminalSurface IN ('WAITER','TABLE','SELL','BILLING','CASH')` e `apiVersion IN ('LEGACY','ORDERS')` | `services/api/prisma/migrations/20261016120000_maquininha_orders_retomada/migration.sql:41, 48, 63-65, 80-84, 88-89`, `PaymentTerminal_orders_shape_check`; `git status` (`??`) | Emenda barata agora, `DROP CONSTRAINT` bloqueante depois (§1.3) |
| PK-03: prazo fixo `PT5M` e `default_type` sempre | `api/payments/mercadopago-point-orders.client.ts:93, 334, 359, 380` | Parâmetros novos (§6.1 ajustada) |
| `PaymentTerminal` só tem `@@unique([tenantId, id])` e `@@unique([provider, deviceId])`; `Bill` e `PaymentCharge` têm `@@unique([tenantId, branchId, id])` (em `PaymentCharge`, `billId` é opcional) | `schema.prisma:8825`, `:8832` (terminal); `:4486` (conta); `:4889` (`PaymentCharge`) | A FK composta da fila para a Smart exige índice único novo `(tenantId, branchId, id)` em `PaymentTerminal` (§2.16) |
| `allocateCents` dá o centavo que sobra à fração maior e, no empate, à **primeira** parte | `bills.service.ts:3272-3287` | R$ 184,90 em 3 = R$ 61,64 + R$ 61,63 + R$ 61,63. A divisão igual do QR usa a mesma regra (§3.4) |
| O plano escrito diz que a Smart recebe valor "de todas as telas de cobrança (... Conta e app do garçom)" e põe "Pix na maquininha" fora do plano | `docs/releases/nota-fiscal-e-maquininha-decisao-do-dono-2026-10-15.md:37`, `:142` (D5), `:275` | A D-16 (celular do garçom desligado) e a D-20 (Pix na Smart) contrariam o plano; o §1.9 diz o que ajustar nele |
| `test/jest-integration.json` lista cada spec de integração à mão (`testMatch`, 150 caminhos), e o INT roda `pnpm check:integration-registration` | `services/api/test/jest-integration.json:6` em diante | Todo pacote que cria `*.integration.spec.ts` toca esse arquivo (§8.4) |
| Os arquivos da catraca (`cenarios.json`, a lista de pacotes concluídos, `card-terminal-scenario-coverage.contract.test.mjs`) não existem no disco | `ls` em `docs/design/maquininha/` e `apps/web/src/lib/` | Nascem no PK-07; a lista de concluídos vira uma pasta, um arquivo por pacote, para dois pacotes em paralelo não escreverem no mesmo arquivo (§8.1) |

### 1.3 Conflitos entre as áreas e como foram resolvidos

| Conflito | Decisão | Por quê |
| --- | --- | --- |
| Ids de cenário: fila S84-S136, Conta na Mesa S120-S159, Mini S160-S199 (colidem) | Fila mantém S84-S136; **Conta na Mesa +17 → S137-S176**; **Mini/garçom/SmartApp +17 → S177-S216**; integrador S217-S222. Tabela de-para no §6.0 | O deslocamento é o mesmo nas duas áreas, o que reduz erro de cópia |
| Regra "garçom cobra na Smart pelo celular": `terminalWaiterPhoneCharge` (fila, migração da fila) × `waiterPhoneSendsToSmart` (Mini, migração da Mini) | **Um nome só: `BranchSettings.terminalWaiterPhoneCharge`**, na migração da fila (PK-22); a recusa `403 TERMINAL_SURFACE_DISABLED` fica no PK-33 | Uma regra, uma coluna |
| Quem divide: o Caixa grava `BillSplit`; a Conta na Mesa dizia que "dividir em N do Caixa escreve o `equalParts` do link" | **Uma divisão por conta.** A equipe divide por `BillSplit` (Caixa, painel, garçom); o QR divide por `BillPayLink.equalParts`. Com `BillSplit`, o QR só oferece "Escolha a sua parte"; com divisão do QR começada, `split()` recusa `409 BILL_LINK_DIVISION_ACTIVE`. Com `equalParts`, a fila manda uma parte igual por vez (Q36) | As duas escritas no mesmo lugar eram contraditórias |
| O corte da Smart pela Conta na Mesa criava a nova order sozinho (`terminalSurface: 'BILL_LINK'`) | **O corte só existe para cobrança despachada pela fila** (`terminalSurface = 'QUEUE'`, Smart). Confirmado o cancelamento, a mesma transação reserva o Pix do pagador e devolve a entrada à cabeça da fila (Q34); o despachante manda o livre. Cobrança na mão: `canTrim: false` (S221) | Um caminho de reenvio só (o da fila), que já recalcula o valor no despacho e respeita o índice por aparelho; o valor `'BILL_LINK'` sai do vocabulário |
| A fila cobrava "o restante do alvo"; com Pix do QR reservado, a reserva da Smart estouraria `PAYMENT_TARGET_OVERLAP` | O despachante cobra o **livre do alvo** (`livreDoAlvo`, §3.4: o menor entre o restante da parte menos as reservas da parte e o restante da conta menos todas as reservas). `A = 0` com reserva viva: espera (`waiting_pix`, Q35); `A = 0` sem reserva: sai da fila (Q4) | `payment-target-reservations.ts:54-66` recusaria; o livre só da conta inteira prenderia a parte 2 por um Pix da parte 1 (revisão independente) |
| Ação de fila "Segurar" (`hold`) × posse da Smart (`hold`) | A ação de fila vira `park`; a posse em nome de outro vira rota própria `POST /payments/terminals/:publicId/holder` com `cash_register.manage`; o `hold` de si mesmo continua o da espec | Permissão por rota, não por corpo |
| "Não vincular" da Mini chamado `hold-auto` | Vira `stop-auto` | Mesmo motivo |
| Letras de coreografia: fila N-Y, Mini N-T, Conta P-A..P-L e N-A..N-E | Fila fica N, O, Q-Y; **Mini → MI-A a MI-G**; **Conta página → CP-A a CP-L**; **Conta equipe → CE-A a CE-E** | Uma letra, uma coreografia |
| Transições: fila Q1-Q33, Conta Q1-Q9 | Fila Q1-Q36 (Q34-Q36 do integrador); **Conta → QR1-QR9** | Idem |
| Migrações: fila `…130000`, Conta `20261017120000`, Mini `2026101709xxxx` | Ordem do §8.3: PK-04 emendada (`20261016120000`), Mini `20261016130000_mini_caixa_de_entrada`, fila `20261016140000_maquininha_fila_da_point`, Conta `20261017120000_conta_na_mesa` | A ordem dos nomes é a ordem dos pacotes |
| Vocabulário do PK-04: a Mini pedia `'sdk'` e `'TERMINAL_APP'`; a Conta pedia `'BILL_LINK'` | Emenda **antes do primeiro commit**: `terminalProtocol IN ('orders','sdk')`; `terminalSurface` + `'QUEUE'`, `'TERMINAL_APP'`; `apiVersion IN ('LEGACY','ORDERS','SMARTAPP')` (o integrador soma: um aparelho com o SmartApp pode não aceitar Orders ao mesmo tempo, P11); índices `:63-65`, `:80-84`, `:88-89` com `terminalProtocol IN ('orders','sdk')` | Valor novo em CHECK depois de mesclado exige `DROP CONSTRAINT`, bloqueante na política beta |
| Pílula do garçom: espec "criadas por mim"; fila "posição na fila"; Mini "minhas mesas" | `GET /payments/terminal-charges/live?mine=1` devolve `{ charges, queue }` das **minhas mesas** (`TableSession.waiterId = eu`), das criadas por mim e do aparelho que seguro, mais as pagas nos últimos 2 min | Uma fonte para os três estados da pílula |
| Onde moram as regras novas: fila (Recebimento), Mini (PK-34, tela de regras não localizada), Conta (PK-48 em `PointTerminalPanel`) | **Todas em Configurações > Recebimento**, num só pacote de tela (PK-18): "Cobrança na mesa", "Point Mini", "Conta na Mesa" e "Liberar a mesa sozinha". O PK-34 é absorvido | Uma tela, um pacote; tira o conflito de arquivo entre PK-18, PK-34 e PK-48 |
| A coluna da Mesa (`.paypanel-live`, ~515 px): bloco + Mini compacta + Conta na Mesa | Ordem fixa: Mini compacta (só com sugestão, 56 px) → bloco → Conta na Mesa recolhida em uma linha (72 px), com o QR em palco sobreposto | O orçamento de altura da espec §4.4 |
| Caixa: quadro da fila acima do `PendingBillsPanel`; Mini em `.cash-exceptions`; Conta "Pelo QR" na faixa | Ordem: **quadro "Na maquininha agora"** (raias + bandejas Paradas, Sem maquininha e **Pelo QR**) → `.cash-exceptions` com **Mini para vincular** → órfãos → contas pendentes | O que pede decisão sobe |
| "Liberar a mesa sozinha" sem dono (fila e Conta citavam o PK-25 da pesquisa sem desenhá-lo) | Pacote novo **PK-25** (§2.17), colunas na migração da fila: **fechar a conta** no último centavo (`autoCloseBillOnPaid`, a nota sai) e, separado, **liberar a mesa** N min depois (`autoReleaseTableAfterPaidMin`, opcional) | Sem ele, nenhuma das três promessas fecha a conta; juntar as duas coisas mostraria a mesa livre com o cliente ainda sentado (revisão independente) |
| QR no ESC/POS: a Conta na Mesa precisa (pré-conta no caixa) e a nota fiscal também (DANFE, F4) | Pacote novo **PK-29**, compartilhado | Uma peça, dois usos |
| Mockup: o PK-02 desenhou o garçom como superfície principal da Smart | PK-02 fecha como está (lei visual da v1); **PK-27** atualiza o mesmo arquivo com as superfícies novas | §8.2 |

### 1.4 Texto novo da §1.1 (modelo mental e regra de escolha)

O operador não escolhe "API" nem "trilho": escolhe **onde o cliente vai passar o cartão**. Existem dois modos de envio para a Smart:

| Modo | Quem está com a Smart | Onde acontece | Débito/crédito |
| --- | --- | --- | --- |
| `hand` (na mão) | quem toca o botão: Vender, Caixa com a própria Smart (inclusive o dono que é caixa e garçom ao mesmo tempo), garçom com a regra `terminalWaiterPhoneCharge` (D-16) | o bloco da espec, inteiro | chip Débito/Crédito (o MaWall manda o tipo) |
| `route` (mandar) | outra pessoa: o MaWall manda para a Smart do garçom ou do setor | Caixa, painel da mesa, envio automático ao pedir a conta | com a D-20: o cliente escolhe na Smart; sem ela: `debit_card`, como hoje (§2.10) |

Os aparelhos da lista continuam os da espec (Smart/Pro pareada, "Point Mini · pelo app", "Registrar sem vínculo").

**Regra de escolha** (`resolveTerminalForCharge(mode, …)`, `api/payments/terminal-device-resolution.ts`, pura):

| Ordem `route` | Regra | `why` |
| --- | --- | --- |
| 1 | A cobrança viva desta conta | `LIVE` |
| 2 | Escolha explícita (`terminalPublicId`) | `CHOSEN` |
| 3 | A Smart que está com o garçom da mesa: `holderUserId = TableSession.waiterId`, posse < 12 h, **`holdKind = 'SHIFT'`** (gravada pela folha do turno, nunca pelo "Ficar com esta" de si mesmo) **e** o `waiterId` é de um usuário com o papel `waiter` (`api/auth/rbac-catalog.ts:602`; o critério exato de "papel de garçom" o PK-23 fixa e prova) | `TABLE_WAITER` ("com João") |
| 4 | A Smart do setor da mesa (`PaymentTerminal.floorAreaId = RestaurantTable.floorAreaId`); com várias, a de fila mais curta | `TABLE_AREA` ("da Varanda") |
| 5 | A Smart padrão da filial (`active`) | `BRANCH_DEFAULT` |
| 6 | Nenhuma | `NONE`: a conta vai para a bandeja "Sem maquininha" do Caixa |

Em `route`, Smart ocupada **não** vira `FREE_SIBLING`: a mesa entra na fila. Só a rota de setor muda de Smart sozinha (Q27).

**Quem é o garçom da mesa:** abrir a mesa grava hoje `dto.waiterId ?? user.sub` (`table-sessions.service.ts:365, 448`). Muda no PK-23: o padrão `user.sub` só vale quando quem abre tem o papel de garçom; aberta pelo Caixa, pela recepção ou pelo painel, a mesa nasce com `waiterId` vazio, e o chip "Garçom ▾" do cabeçalho pede o nome (opcional). Sem isso, um caixa que segura a Smart do balcão receberia pela rota `TABLE_WAITER` a conta de toda mesa que abriu (S231).

| Ordem `hand` | Igual à espec §1.1: `LIVE`, `CHOSEN`, `HELD_BY_ME`, `STATION`, `SURFACE`, `LAST_USED`, `ONLY`, `FREE_SIBLING`, `MINI`, empate. "Aparelho com posse de outra pessoa só entra no empate" vale só aqui |

A posse (`holderUserId`, `heldAt`, `holdKind`) passa a ser gravada também em nome de outra pessoa, pelo Caixa (§1.8).

### 1.5 Texto novo da §1.2 (passo a passo Smart/Pro)

**1.2a Pela fila (o caminho do restaurante com garçom):**
1. O caixa toca "Pedir a conta e mandar" (ou "Mandar para a Salão 1"), com 5 s de "Desfazer" no próprio botão; ou o pedido de conta feito no painel ou no tablet entra sozinho na fila se a regra estiver ligada (respiro de 15 s).
2. A conta voa até a raia da Smart no quadro do Caixa. Se a Smart está livre, a entrada vira a da vez.
3. Na Smart 1/2 com impressão ligada, sai a pré-conta (MESA 12 grande, itens, total, partes, QR da Conta na Mesa se ligada). Depois, a order: `PT15M`, `description = "MaWall <filial> Mesa 12 parte 2/3"`, sem `default_type` só com a D-20 (até lá, `debit_card`).
4. O garçom leva a Smart. O cliente paga no cartão (e, com a D-20, escolhe débito, crédito, Pix ou vale-refeição na tela dela).
5. Aprovado e provado no MP (espec §2.1 #12 e §6.5): a entrada vira DONE. A próxima **parte da mesma mesa** sai em 4 s. A próxima **mesa** imprime a pré-conta na hora e só manda o valor 25 s depois (`TERMINAL_QUEUE_NEXT_TABLE_GAP_MS`, Q5b), ou espera o caixa com a regra "Próxima mesa só pelo caixa".
6. Recusado: a mesma cobrança volta em 1,5 s; na 3ª recusa seguida, a mesa para no Caixa. Cancelado na Smart: a mesa vai para o fim da fila com 90 s de espera e volta com a ficha "MESA 12" impressa de novo; pulada duas vezes (contando só as puladas depois de um papel com a mesa), para no Caixa.
7. Conferência (`action_required`): a raia pausa e o caixa responde "Aprovou"/"Não aprovou" no cartão da raia (espec §3.5 inteira).
8. Quitou: com `autoCloseBillOnPaid`, a conta fecha sozinha 20 s depois e a nota sai pelo fechamento; a mesa fica "Paga · ocupada" até alguém tocar "Liberar mesa" ou até `autoReleaseTableAfterPaidMin` (§2.17).

**1.2b Na mão:** o texto da espec §1.2, inteiro, para quem está com a Smart (Vender, Caixa com a própria Smart, garçom com D-16 ligada). Débito pré-escolhido, crédito em um toque, "Cobrar próxima" pré-selecionado e **sem** envio.

### 1.6 Texto novo da §4.3 (garçom no celular, opcional)

O celular do garçom **deixa de ser a superfície principal** da Smart. Ele é opcional e nunca exigido para cobrar.

| Peça | Agora |
| --- | --- |
| Lançar pedido (`WaiterOrder`) | fica, opcional |
| "Pedir a conta" (`WaiterTableDetail.tsx:1044-1058` [área]) | fica, com a folha "Em quantas partes?" (Inteira, 2, 3, 4, 5, Mais até 20); passa pelo mesmo gancho da fila (§2.2) |
| Pílula no `WaiterShell` | fica, **só acompanhamento**, das minhas mesas (`waiterId = eu`): "Mesa 7 · 2º na Salão 1", "Mesa 7 · na Point do João", "Mesa 7 espera conferência", "Mesa 7 paga". Toque abre a mesa |
| Selo na lista de mesas | novo: "Conta pedida", "Na Point", "Paga" |
| Modo Mini no checkout | fica: mostra as sugestões da caixa de entrada desta mesa ("Pago na Mini: Visa •••• 1234 / Usar"); "Procurar na conta" arma a busca da espec §1.3. Com a Conta na Mesa e algo pago pelo QR, o topo diz **"Falta R$ 138,67 · cobre só isto na Mini"** (D-55) |
| "Mostrar QR" da Conta na Mesa | novo, opcional (D-58): o mesmo palco do §7.6 no celular do garçom, **só para exibir** o QR da conta à mesa quando a filial não imprime (S230). Não cobra nada |
| CTA "Cobrar na Salão 1", chip do aparelho, "Ficar com a Salão 1", folha `.maq-dock` | **só com a regra `terminalWaiterPhoneCharge`** (D-16, desligada); o servidor também recusa `403 TERMINAL_SURFACE_DISABLED` com a regra desligada e `surface = WAITER` (S207) |
| Seção legada `wt-terminal` | sai (igual à espec) |
| Pix online e registro manual | ficam; o azulejo de cartão ganha o ponto de 6 px só com sugestão da Mini para a mesa |

Háptica: `confirm` só ao pedir a conta (ação dele); nenhuma para o que outro causou.

### 1.7 Texto novo da §4.7 (Caixa, a superfície principal)

O Caixa é onde a cobrança na mesa é comandada. Sem celular na mão do garçom, **todo pedido de conta passa por aqui** (o garçom avisa de voz), salvo o que vem do painel ou de um tablet fixo; a carga do caixa no pico é medida no PK-21 (meta: até 3 toques e 10 s por conta, do aviso à Smart imprimindo). Na aba "Caixa atual", de cima para baixo:
1. **Quadro "Na maquininha agora"** (`TerminalQueueBoard`, §7.2): monta quando a filial tem Smart em serviço **ou** Conta na Mesa ligada. Cabeçalho com a barra **"Pedir a conta"** e o botão **"Maquininhas do turno"**; bandejas **Paradas**, **Sem maquininha** e **Pelo QR** (só com itens); uma raia por Smart, na ordem da configuração.
2. **"O que precisa de você"** (`.cash-exceptions`, `CashCenter.tsx:984-1050` [área]): primeiro **"Pagamentos da Mini para vincular"** (§7.5), depois os pagamentos órfãos e as contas pendentes.
3. A linha da conta pendente (`PendingBillsPanel`): o **primeiro** botão rápido vira o da Smart da rota ("Salão 1") quando a conta é de mesa e há rota; com entrada na fila, vira **"Ver na fila"**; os meios manuais continuam, bloqueados com motivo enquanto há cobrança viva. Sem Smart e sem rota, o primeiro botão continua "Cartão" (modo Mini, como na espec).

**Lançar a comanda de papel (D-17):** sem celular, o caixa lança o pedido que o garçom traz no papel pelo painel da mesa que já existe (`TableOperationModal`, aba da comanda). Uma tela própria de lançamento rápido **não** é desenhada nesta especificação: o PK-21 mede os toques por pedido lançado no painel atual, e, se passar da meta, a D-17 abre o pacote dessa tela antes da piloto.

A faixa `CardTerminalLiveStrip variant="strip"` da espec sai: as atenções S56 e S63 sobem às bandejas e às raias. Sem toast.

### 1.8 Texto novo da §5.3 (qual aparelho cada um usa)

- **Setor ↔ Smart (a base, configurada uma vez):** `PaymentTerminal.floorAreaId`, escolhido no pareamento e trocável no Caixa. Várias Smarts podem cobrir o mesmo setor. O pareamento imprime a etiqueta com o apelido grande ("SALÃO 1") para colar no aparelho: é assim que o caixa sabe qual Smart física é qual.
- **Garçom ↔ Smart (turno, opcional, D-13):** gravado no Caixa (folha "Maquininhas do turno") ou em Configurações, **em nome do garçom**, por `POST /payments/terminals/:publicId/holder { userId | null }` com `cash_register.manage`, com `holdKind = 'SHIFT'`. Segurar outra solta a anterior na mesma transação. Vale 12 h ou até o fechamento do caixa (regra `terminalReleaseHoldsOnCashClose`, ligada). A cada troca, a Smart imprime a ficha do turno (se imprime); quem confere a ficha é o próprio garçom, ao pegar a Smart.
- **Garçom da mesa:** `TableSession.waiterId` (regra do §1.4); chip "Garçom: João ▾" no cabeçalho da mesa grava por `PATCH /table-sessions/:id/waiter` (`table.session.transfer`). Vazio, sem papel de garçom ou sem Smart de turno, a mesa cai no setor.
- **"Ficar com esta"** (posse de si mesmo, `POST …/hold` da espec, `holdKind = 'SELF'`) só existe em `hand` e nunca alimenta a rota `TABLE_WAITER`.
- **SmartApp (fase 2):** a sessão de operador do app (`operator-session`, §5.2) grava `holderUserId` com `holdKind = 'TERMINAL_APP'`. O Caixa só muda a posse de um aparelho **sem** sessão de app viva (409 `TERMINAL_APP_SESSION_LIVE`).
- **Posto da tela** (`ros-maq:station:{branchId}`) igual à espec, só em `hand`.
- Ordem: a do §1.4.

### 1.9 O que muda no plano escrito do dono

O plano ([decisão escrita](../../releases/nota-fiscal-e-maquininha-decisao-do-dono-2026-10-15.md)) e esta especificação não podem se contradizer. Quando o dono aprovar as decisões do §9, o mesmo commit ajusta o plano:
- **Item 4 (`:37`) e D5 (`:142`):** a Smart recebe valor da Mesa/PDV, do balcão, do Caixa e da Conta; o app do garçom só com a regra "Cobrar pelo celular do garçom" (D-16), como manda a regra 8.
- **Apêndice A:** o caminho da Smart passa a ser o da fila (§2 deste arquivo), com o Caixa como superfície principal.
- **"Fora deste plano" (`:275`, "Pix na maquininha"):** sai da lista **só** se o dono aprovar a D-20; senão a fila manda `debit_card` e o §0 fica em "débito ou crédito".

---
## 2. Envio para a Smart e fila

### 2.1 Quem faz o quê

**Garçom (só com a Smart):**
1. Começo do turno: nada. A Smart dele é a do setor, com a etiqueta "SALÃO 1" colada. Se o caixa disser que a Salão 1 está com ele (opcional, D-13), a Smart imprime a **ficha do turno** ("SALÃO 1 · com João desde 19:02 · Setor Varanda · Para pular uma mesa: canto inferior direito > Sim · A próxima mesa sai sozinha"), e ele confere ao pegar a Smart.
2. A mesa 12 pede a conta: ele avisa o caixa (de voz ou passando lá). Só quando a conta é pedida no painel ou num tablet fixo, e o envio automático está ligado, ela vai sem o caixa.
3. A Smart imprime a **pré-conta da mesa 12** e, em seguida, o valor aparece na tela.
4. Vai à mesa, entrega a pré-conta, estende a Smart. O cliente paga no cartão (débito ou crédito; Pix e vale-refeição na tela só com a D-20).
5. Aprovou: ele não toca em nada. Em 4 s chega a **parte 2 da mesma mesa**. Se a próxima da fila é **outra mesa**, a Smart imprime a pré-conta dela na hora e só mostra o valor 25 s depois (Q5b): tempo de ele sair da mesa 12 com o papel da próxima na mão.
6. A mesa não está pronta: **cancela na Smart**. A mesa vai para o fim da fila e volta depois de 1:30, com a ficha "MESA 12" impressa de novo.
7. Recusado: a mesma cobrança volta em 1,5 s para outro cartão; na 3ª recusa seguida, a mesa para e o caixa decide.
8. Nunca: escolher mesa na Smart (não existe lista), digitar valor, abrir o celular.

**Caixa:**
1. Uma vez só, no pareamento: o **setor** de cada Smart. No turno, se quiser, em "Maquininhas do turno": **com quem** está cada uma (um garçom ou ninguém).
2. Na barra **"Pedir a conta"** digita `12`: a sugestão só é escolhida pelo Enter quando o número bate **exatamente** com o código de uma mesa. A prévia mostra "Mesa 12 · R$ 184,90", a Smart com o porquê ("● Salão 1 · setor Varanda") e os chips de divisão (Inteira, 2, 3, 4, +). Enter de novo: **"Pedir a conta e mandar"**, que fica 5 s com **"Desfazer"** no lugar do botão antes de a entrada valer (Q2).
3. Acompanha o quadro "Na maquininha agora" e resolve as bandejas: **Reenviar**, **Mandar agora**, **Pular**, **Trocar de maquininha**, **Tirar da fila**, **Segurar**.
4. Conferência: a raia pausa; o caixa pergunta ao garçom e responde no cartão da raia.
5. Recebe no balcão como hoje (dinheiro, Pix da casa): a entrada sai sozinha da fila (S120).
6. Lança a comanda de papel que o garçom traz (D-17, §1.7).

**Cliente:** pede a conta; recebe a pré-conta impressa (com o QR da Conta na Mesa, se ligada); paga na Smart que o garçom estende (cartão por aproximação ou inserido; Pix pelo QR na tela da Smart só com a D-20, e ainda NÃO MEDIDO); em conta dividida, passa a Smart ao próximo, cujo valor já está lá.

### 2.2 O gancho no pedido de conta

- Hoje: `PATCH /bills/:id/request-payment` (`api/bills/bills.controller.ts:90`) → `BillsService.requestPayment` (`bills.service.ts:582`), uma transação que grava conta, mesa, histórico, evento e auditoria, depois realtime [área: `:767-873`].
- **Gancho:** dentro da **mesma transação**, depois de gravar a conta, `enqueueOnBillRequestWithin(tx, input)` (`api/payments/terminal-queue/terminal-queue.writer.ts`, função sem DI) lê a regra da filial e, se ligada e a conta tiver mesa, grava a entrada `WAITING_TURN` com `notBefore = agora + respiro`. Um pedido de conta nunca existe sem a entrada (nem o contrário); o observador do outbox não serve (não recebe o id); a função recebe `tx` e não cria ciclo `BillsModule` ↔ `PaymentsModule`.
- Depois do commit, `terminalQueue.kick(branchId)` em fogo e esquece (erro só em log). Se o processo morrer, o relógio acha a entrada em até 5 s.
- Vale para toda origem de `requestPayment` (painel, garçom, IA, Caixa). Conta sem mesa nunca entra (`bills.service.ts:604-608`). Sob a regra 8, a origem comum é o Caixa, que já manda pela barra (Q2); o automático só muda algo quando a conta é pedida no painel, num tablet fixo ou, depois, pelo QR da mesa (D-15).

### 2.3 Divisão

- "Pedir a conta em 3" (Caixa, painel, garçom): na mesma requisição de domínio, `requestPayment` (se `OPEN`) → `split(EQUAL, 3)` (exige conta pedida e nenhum pagamento, `bills.service.ts:1254-1268`) → 3 entradas contíguas (`sortKey` = t, t + 1 ms, t + 2 ms), `partIndex` 1-3, `targetKey` = id de cada parte.
- Com o envio automático, a conta entra como uma entrada `WHOLE`. Dividir durante o respiro, enquanto ela espera **ou parada** (`PARKED`) troca a entrada `WHOLE` por N entradas com o **mesmo** `sortKey` base, na transação da divisão (Q25, S124); as N nascem no estado da `WHOLE` (esperando ou paradas com o mesmo motivo).
- **A próxima sai sozinha:** a parte N+1 sai 4 s depois de a parte N ficar SETTLED (ou PAID com atenção: o dinheiro entrou, Q10b). Na mão continua pré-selecionada, sem envio.
- **Divisão do QR** (`BillPayLink.equalParts`, §3.5): a entrada `WHOLE` cobra a parte igual que falta (`payLinkQuote(EQUAL)` sobre o livre do alvo) e, quitada a parte com saldo restante, a fila cria a próxima entrada contígua (Q36, S217). A cobrança da fila que cobra uma parte igual grava `payLinkMode = 'EQUAL'` (com `payLinkId` nulo), e `payLinkQuote` conta essas cobranças junto com as do QR: um segundo celular com a Smart viva na parte 2 de 4 vê `left = 2`, não 3 (§3.4).
- Parte pulada vai ao fim; a próxima parte da mesma mesa sai antes das outras mesas porque o `sortKey` dela é anterior (S104).

### 2.4 A pré-conta na própria Smart

- **Quando:** a entrada carrega `printDue` (o papel que precisa sair antes da cobrança) e a Smart é 1/2 com `printCapability = OK`. Mesma fila da order (o mesmo 409), antes dela. `printDue` vale:
  - `PRE_BILL` na primeira entrada da conta, com a regra `terminalPrintPreBill` (ligada). Partes seguintes não reimprimem.
  - `TABLE_SLIP` ("MESA 12" grande) quando a entrada **volta** depois de pulada (Q13) ou parada (Q31), e quando a cobrança anterior nesta Smart foi de **outra conta** e a pré-conta desta já saiu antes (impressa pelo caixa ou numa ida anterior). Ligada sempre; não depende da D-24.
  - `TRIM_SLIP` depois de um corte da Conta na Mesa (Q34): "MESA 12 · Pix do cliente R$ 46,23 · Falta R$ 138,67".
  - `PART_SLIP` antes de cada parte, só com a regra `terminalPrintPartSlip` (D-24, desligada).
- **Como:** `POST /terminals/v1/actions` (`type: print`, `subtype: custom`), `X-Idempotency-Key = mw-print-<entryId>-<n>`, `external_reference = mwp-<entryId sem hífens>-<n>` (≤ 64, sem PII); consulta `GET /terminals/v1/actions/{id}` a cada 2 s pela fila (não há aviso de ação documentado).
- **Texto** (montador puro único `api/payments/terminal-queue/point-print-prebill.ts`, 100 a 4.096 caracteres com as tags, colunas assumidas 32, NÃO MEDIDO; sintaxe real das tags fixada pela fixture do PK-24 depois da sondagem). É o **mesmo** renderizador que o SmartApp vai pedir (§5.3):

```
[center][w][b] MESA 12
[center]       Pré-conta · 20:41
[left]         2x Chopp 300 ml            29,80
               1x Picanha p/ 2           139,00
               (+ 6 itens)                         <- só quando passaria de 4.096
               Subtotal                  168,80
               Serviço 10%                16,88
               Desconto                   -0,78
[b][w]         TOTAL              R$ 184,90
[left]         Dividida em 3: R$ 61,64 + 2 x R$ 61,63
[center][qr]   <link da Conta na Mesa>             <- só com a Conta na Mesa ligada
[center][s]    Pague a sua parte pelo celular
[center][s]    Confira: Mesa 12 · R$ 184,90
[center]       Pague na maquininha com o garçom
[center][s]    Não é documento fiscal.
```

- **Ficha do turno** (entrada `PRINT_ONLY`, `printKind = SHIFT_SLIP`), **ficha da mesa** (`TABLE_SLIP`), **ficha do corte** (`TRIM_SLIP`) e **ficha da parte** (opcional, D-24, `PART_SLIP`): "SALÃO 1", "MESA 12", "MESA 12 · Falta R$ 138,67" ou "MESA 12 · PARTE 2/3" grande, hora e rodapé fixo que completa os 100 caracteres. **Impressão-teste** (`TEST`) no passo 6 do pareamento grava `printCapability` e sai como **etiqueta**: o apelido em letra grande e "Cole esta etiqueta na maquininha".
- **Falhas:** não pegou em 20 s → cancela a ação (só em `created`) e segue com a cobrança (Q6, S97); `failed`/`403`/400 de conteúdo → `printCapability = DISABLED` e segue (Q7, S98); Pro → nunca imprime (S99). A pré-conta continua pela térmica do caixa (`GET /documents/bills/:billId/pre-bill/escpos`, `documents.controller.ts:116`, com QR depois do PK-29).
- **Conta mudou entre imprimir e cobrar:** a pré-conta grava `printedTotalCents = Bill.totalCents` (o total da conta, não o valor da order) e `printedRevision`; na hora do despacho, `Bill.totalCents` ≠ `printedTotalCents` → reimprime uma vez (S126). Nunca se compara com o valor da order: numa conta dividida ou com Pix do QR, a order cobra a parte ou o livre, que quase sempre difere do total impresso.

### 2.5 O que o garçom vê na tela da Smart

| Momento | Pior caso (só o valor) | Se a `description` aparecer (NÃO MEDIDO) | O que segura o desenho |
| --- | --- | --- | --- |
| Pré-conta saindo | papel com **MESA 12** | igual | o papel |
| Order chegou | R$ 184,90 e as opções | "MaWall Mesa 12" | o papel na mão |
| Parte 2 de 3 | R$ 61,63 | "MaWall Mesa 12 parte 2/3" | a pré-conta lista as partes |
| Duas mesas seguidas | o papel da mesa seguinte sai 4 s depois; o **valor** dela só 25 s depois do papel (Q5b) | idem; a espera pode cair (D-56) | o papel e a espera |
| A mesa volta depois de pulada | ficha "MESA 12" | idem | a ficha |

**O risco do pior caso, e por que a espera entre mesas existe:** se a tela mostra só o valor (P14, NÃO MEDIDO), um segundo cliente da Mesa 12 que queira pagar à parte pode passar o cartão no valor da Mesa 7 que acabou de chegar, com o garçom ainda na Mesa 12. O MaWall provaria o pagamento e o lançaria na conta errada. Por isso a próxima **mesa** nunca sai em 4 s: o papel dela sai primeiro e o valor só depois de `TERMINAL_QUEUE_NEXT_TABLE_GAP_MS` (Q5b), ou só pelo caixa com a regra `terminalNextTableManual`. Se o PK-01 provar que a `description` aparece na tela, a D-56 pode encurtar a espera. Se mesmo assim acontecer, o caixa desfaz (S224).

Corpo da order da fila: `description = terminalDescription(charge)` = "MaWall <filial> Mesa 12 parte 2/3" (≤ 150, sem nome de cliente nem de garçom), `expiration_time = "PT15M"` (D-23), `default_type` omitido só com a D-20 (até lá, `debit_card`), `print_on_terminal` da Smart; a linha grava `terminalSurface = 'QUEUE'` e `createdBy = 'terminal-queue'`.

### 2.6 O envio automático (regra da filial, desligada)

- `BranchSettings.terminalAutoDispatchOnBillRequest` (padrão `false`). Ligada: todo pedido de conta de mesa entra na fila da Smart da mesa. Sem celular na mão do garçom, ela só tira trabalho do caixa quando a conta é pedida no painel, num tablet fixo ou, depois, pelo QR da mesa (D-15); o pedido feito na barra do Caixa já manda (Q2).
- `BranchSettings.terminalNextTableManual` (padrão `false`, D-56): ligada, a próxima **mesa** de uma raia imprime a pré-conta e espera o caixa tocar "Mandar agora" (fase `ready`); a próxima **parte** da mesma mesa continua saindo sozinha.
- **Respiro:** `terminalQueueGraceSeconds` (padrão 15, de 0 a 120). Enquanto corre, a linha mostra "sai em 0:12" com o anel em volta do número; o caixa pode **Segurar** (vira parada) ou **Dividir**.
- Desligada: nada sai sozinho; a linha da conta e o painel oferecem "Mandar para a Salão 1".

### 2.7 Reidratação

O quadro monta pronto, sem animar, com o kicker "Retomado" por 6 s (espec coreografia H). A fila mora no banco: F5, troca de computador e reinício do servidor não perdem nada. O relógio retoma impressões e despachos interrompidos pelo `printActionId`/`currentChargeId`, gravados **antes** da rede. No painel da mesa, a conta na fila mostra `in_queue` ("2º na fila da Salão 1"); a que está na Smart mostra o cartão vivo com "Na Salão 1 · com João".

### 2.8 Servidor: `TerminalQueueEntry`

Estados em TEXT com CHECK (nenhum enum novo).

| Estado | Significa | Marcas |
| --- | --- | --- |
| `WAITING_TURN` | Na fila da Smart (ou sem Smart, `terminalId` nulo) | `notBefore` (respiro, desfazer, recuo, espera depois de pular, espera de Pix, espera entre mesas); `needsRelease` (só sai com "Mandar agora") |
| `PRINTING` | Pré-conta ou ficha indo para a Smart | `printDue`, `printActionId`, `printStatus`, `printAttempts` |
| `CHARGING` | Cobrança viva ligada (`currentChargeId`); a fase real é a da `PaymentCharge` | `declineStreak` |
| `APP_READY` | Fase 2: a cabeça de uma Smart com o SmartApp, entregue ao app sem POST (Q38) | — |
| `PARKED` | Parada: precisa do caixa | `parkedReason` ∈ `HELD`, `SKIPPED_TWICE`, `DECLINED_3X`, `EXPIRED`, `UNCONFIRMED`, `STALE`, `REVIEW_RELEASED`, `DEVICE_LOST`, `PARTIAL_LEFT`, `MONEY_HELD` |
| `DONE` | Paga (ou impressa, no `PRINT_ONLY`) | `endedAt` |
| `CANCELLED` | Saiu da fila sem cobrar | `endedReason` ∈ `REMOVED`, `PAID_ELSEWHERE`, `BILL_REOPENED`, `SPLIT_REPLACED`, `BILL_CLOSED` |

Colunas de intenção (integrador): `pendingAction` ∈ `SKIP`, `MOVE`, `REMOVE`, `TRIM` + `pendingActionAt` + `pendingTerminalId`, gravadas **antes** de pedir o cancelamento da order, para o desfecho `CANCELLED:API` saber o que fazer (Q14-Q16, Q34). `printDue` ∈ `PRE_BILL`, `TABLE_SLIP`, `TRIM_SLIP`, `PART_SLIP` (§2.4); `printedOnThisTurn` (houve papel com a mesa neste despacho, para contar a pulada, Q13).

Fase derivada para a tela (`terminalQueuePhaseOf(entry, lane, now)`, pura): `grace`, `undo`, `cooldown`, `waiting_pix`, `table_gap`, `ready`, `next`, `queued`, `printing`, `charging`, `app_ready`, `parked`, `unrouted`, `done`, `cancelled`.

**Transições** (gatilho: **T** toque, **R** pedido de conta, **D** despachante, **W/C/V** como na espec §2.1, **B** mudança na conta, **L** Conta na Mesa):

| # | De | Evento | Para | Gatilho | Guarda / efeito |
| --- | --- | --- | --- | --- | --- |
| Q1 | — | pedido de conta com a regra ligada | WAITING_TURN (`source = AUTO_REQUEST`, `notBefore = +respiro`) | R | mesma transação do `requestPayment`; índice "uma aberta por alvo" |
| Q2 | — | "Mandar para a Salão 1" / "Pedir a conta e mandar" / "Imprimir pré-conta na Salão 1" | WAITING_TURN (`notBefore = +5 s`, fase `undo`) | T | idem; "Desfazer" nos 5 s → Q32 sem recado; `PRINT_ONLY` não entra no índice de alvo |
| Q3 | WAITING_TURN | Smart livre, `notBefore ≤ agora`, `needsRelease = false`, é a cabeça | PRINTING (com `printDue`, Smart 1/2, impressão OK) ou CHARGING | D | CAS `state = 'WAITING_TURN' ∧ updatedAt = lido`; índice "uma em curso por Smart" (P2002 = outro despachante ganhou). Smart sem impressão e cobrança anterior de outra conta há < 2 min: `notBefore = fim da anterior + espera entre mesas` antes de sair |
| Q4 | WAITING_TURN | restante do alvo = 0 e nenhuma reserva viva | CANCELLED (`PAID_ELSEWHERE`) | D | segue para a próxima cabeça |
| Q5 | PRINTING | ação `processed`, e a cobrança anterior nesta Smart foi da mesma conta (ou a Smart estava livre há ≥ 2 min) | CHARGING | D | grava `printedTotalCents = Bill.totalCents`, `printedOnThisTurn = true` |
| **Q5b** | PRINTING | ação `processed`, e a cobrança anterior nesta Smart foi de **outra conta**, terminada há < `TERMINAL_QUEUE_TABLE_RECENT_MS` | WAITING_TURN na cabeça (`sortKey` mantido, `printDue = null`, `notBefore = +NEXT_TABLE_GAP`, fase `table_gap`); com `terminalNextTableManual`: `needsRelease = true`, fase `ready` | D | o papel da próxima mesa sai já; o valor só depois da espera ou do toque do caixa (S225) |
| Q6 | PRINTING | ação em `created` há 20 s | CHARGING (`printStatus = skipped`) | D | cancela a ação (só em `created`); vale a regra de Q5/Q5b para a espera |
| Q7 | PRINTING | `failed`, `403`, 400 de conteúdo | CHARGING; Smart `printCapability = DISABLED` | D | nunca repete no turno; idem |
| Q8 | PRINTING | `409 already_queued_order_for_terminal` | WAITING_TURN (`notBefore = +10 s`, `busyRetries + 1`) | D | 6 tentativas → raia `busy_external` |
| Q9 | CHARGING (sem cobrança) | reserva + despacho (espec §2.1 #1-#3) | CHARGING (`currentChargeId`) | D | valor = **livre do alvo agora** (`livreDoAlvo`, recalculado nesta transação); TTL `PT15M`; `terminalQueueEntryId` na cobrança |
| **Q9a** | CHARGING (sem cobrança) | o livre do alvo virou 0 depois do CAS (o caixa recebeu durante a impressão) | sem reserva viva: CANCELLED (`PAID_ELSEWHERE`); com reserva viva: WAITING_TURN na cabeça (`notBefore = +15 s`, Q35) | D | nada vai à Smart; a raia segue |
| Q10 | CHARGING | cobrança SETTLED | DONE | W, C, V | próxima cabeça: **mesma conta** → `notBefore = +4 s`; **outra conta** → `notBefore = +4 s` para o papel e Q5b para o valor; ver Q36 e Q37 |
| **Q10b** | CHARGING | cobrança PAID com `POST_BLOCKED` (meio sem lançamento, ex.: vale-refeição sem a D-20) ou `AMOUNT_HELD` | PARKED (`MONEY_HELD`) | W, C, V | o dinheiro entrou e não lançou: a mesa **não some** como DONE; a raia anda; primário "Abrir a conta" (o gerente lança, S229); lançado e o alvo zerado → Q23 |
| Q11 | CHARGING | DECLINED e `declineStreak < 2` | CHARGING com cobrança nova em 1,5 s | W, C, V | mesmo alvo, valor recalculado |
| Q12 | CHARGING | DECLINED pela 3ª vez seguida | PARKED (`DECLINED_3X`) | W, C, V | a raia anda |
| Q13 | CHARGING | CANCELLED:TERMINAL (garçom pulou) | WAITING_TURN (`sortKey = agora`, `notBefore = +90 s`, `printDue = TABLE_SLIP`) | W, C, V | `skipCount + 1` **só** se `printedOnThisTurn` (houve papel com a mesa neste despacho) ou a Smart não imprime; `skipCount = 2` → PARKED (`SKIPPED_TWICE`) |
| Q14 | CHARGING | CANCELLED:API com `pendingAction = SKIP` | igual a Q13 | T → W/C | o 202 da Smart só vale com o desfecho |
| Q15 | CHARGING | CANCELLED:API com `pendingAction = MOVE` | WAITING_TURN na Smart nova, `sortKey` mantido | T → W/C | pagou antes de cancelar → Q10 (S115) |
| Q16 | CHARGING | CANCELLED:API com `pendingAction = REMOVE` | CANCELLED (`REMOVED`) | T → W/C | |
| Q17 | CHARGING | EXPIRED:PROVIDER | PARKED (`EXPIRED`) | W, C, V | a raia anda |
| Q18 | CHARGING | EXPIRED:UNCONFIRMED ou CANCELLED:UNCONFIRMED_DISPATCH | PARKED (`UNCONFIRMED`); a raia segura 30 s | C, V | "se aparecer na Smart, cancele lá" |
| Q19 | CHARGING | REVIEW / REVIEW_SEARCHING | CHARGING; **raia pausada** | W, C | nada despacha até a resposta |
| Q20 | CHARGING | RELEASED | PARKED (`REVIEW_RELEASED`) | T | a raia volta a andar |
| Q21 | CHARGING | NOT_SENT:BUSY_EXTERNAL | WAITING_TURN como Q8 | D | |
| Q22 | CHARGING | NOT_SENT:REVOKED/OTHER_OWNER/NOT_READY | PARKED (`DEVICE_LOST`); raia `offline` | D | entradas de setor re-rotam (Q27) |
| Q23 | WAITING_TURN/PARKED | pagamento registrado zera o alvo | CANCELLED (`PAID_ELSEWHERE`) | B | gancho no registro, mesma transação |
| Q24 | WAITING_TURN/PARKED | `resume` (retomar consumo) | CANCELLED (`BILL_REOPENED`) | B | com PRINTING/CHARGING o `resume` recusa 409 (S123) |
| Q25 | WAITING_TURN **ou PARKED** (`WHOLE`) | `split` | CANCELLED (`SPLIT_REPLACED`) + N novas, mesmo `sortKey` base, no estado da `WHOLE` (PARKED herda o motivo) | B | com PRINTING o `split` recusa 409 `TERMINAL_QUEUE_IN_FLIGHT`; com CHARGING já recusa hoje (`bills.service.ts:1311-1341`). Uma `WHOLE` parada nunca fica aberta ao lado das partes |
| Q26 | WAITING_TURN | 45 min na fila | PARKED (`STALE`) | D | |
| Q27 | WAITING_TURN de rota `TABLE_WAITER`/`TABLE_AREA` | posse trocou, Smart saiu, irmã do setor livre | WAITING_TURN em outra Smart, `sortKey` mantido | D | rota `CHOSEN` nunca muda sozinha |
| Q28 | WAITING_TURN | "Mandar agora" | `sortKey = cabeça − 1 ms`, `notBefore = agora`, `needsRelease = false` | T | é também o toque da fase `ready` |
| Q29 | WAITING_TURN | "Segurar" (`park`) | PARKED (`HELD`) | T | |
| Q30 | WAITING_TURN/PARKED | "Trocar de maquininha" | WAITING_TURN na Smart nova, `sortKey` mantido | T | rota vira `CHOSEN` |
| Q31 | PARKED | "Reenviar" | WAITING_TURN, `sortKey = cabeça − 1 ms`, `skipCount = 0`, `declineStreak = 0`, `printDue = TABLE_SLIP` | T | |
| Q32 | WAITING_TURN/PARKED | "Tirar da fila" (ou "Desfazer" no `undo`) | CANCELLED (`REMOVED`) | T | |
| Q33 | qualquer aberta | conta fechada | CANCELLED (`BILL_CLOSED`) | B | gancho em `closeBillWithin` |
| **Q34** | CHARGING | CANCELLED:API com `pendingAction = TRIM` (corte da Conta na Mesa) | WAITING_TURN na mesma Smart, `sortKey` mantido, `notBefore = agora`, sem `skipCount` | L → W/C | na **mesma transação**, lê o `BillPayLinkTrim`: `REQUESTED` → QR1 com o livre de agora; passou: corte `DONE`, `printDue = TRIM_SLIP`; QR1 recusou: corte `ABORTED_RESERVE`, nenhum Pix, a página recebe 409 `AMOUNT_CHANGED` com o novo A. Corte já `ABORTED_*` (venceu os 45 s): a entrada volta igual, sem Pix, e o corte fica como está (S234). `processed` antes do corte → Q10 |
| **Q35** | WAITING_TURN (cabeça) | livre = 0 e há reserva viva de outra cobrança no alvo (Pix do QR, Pix da equipe) | WAITING_TURN, `notBefore = +15 s`, fase `waiting_pix` | D | nunca cancela por isso; a reserva vencida ou liberada (§3.9) devolve o saldo |
| **Q36** | DONE de entrada `WHOLE` com `equalParts` no link | restante do alvo > 0 | nova WAITING_TURN contígua (`sortKey` + 1 ms, `notBefore = +4 s`) | D | a próxima parte igual da mesma mesa (S217) |
| **Q37** | DONE de entrada que cobrou menos que o restante (o livre descontava uma reserva viva de outra cobrança) | restante do alvo > 0 depois do desfecho | nova WAITING_TURN contígua, `notBefore` = vencimento da reserva viva mais tardia + 15 s, fase `waiting_pix` | D | na vez dela: restante 0 → Q4 (o Pix pagou; Q23 já cancela antes); reserva ainda viva → Q35; **sem reserva e restante > 0 → PARKED (`PARTIAL_LEFT`)**: "Mesa 12: sobrou R$ 46,23 · o Pix do cliente venceu", primário Reenviar. Nunca vai sozinha à Smart: o garçom já saiu da mesa (S226, S227) |
| **Q38** | WAITING_TURN (cabeça) numa Smart com `apiVersion = 'SMARTAPP'` (`terminalProtocol = 'sdk'`) | despacho | APP_READY (nenhum POST) | D | fase 2: o app lê por `GET /terminal-app/v1/queue` e cria a cobrança com `queueEntryId` → CHARGING; o desfecho volta por `onChargeFinal` como na Orders. No PK-22 só existem o estado, o desvio e a prova de que nenhum POST sai |

**Regras que nunca mudam:** só a `PaymentCharge` decide dinheiro (a entrada nunca diz "pago"); toda mudança é CAS `WHERE state = <lido> AND updatedAt = <lido>`; a entrada nunca regride de DONE/CANCELLED; a fila nunca dispara cobrança numa Smart com `PaymentCharge` viva (índice da espec §6.3) nem com entrada em PRINTING/CHARGING/APP_READY (índice novo); a fila nunca faz POST de order para uma Smart `SMARTAPP`; a próxima **mesa** nunca recebe o valor em menos de `NEXT_TABLE_GAP` depois da anterior.

### 2.9 Constantes (`api/payments/terminal-queue/terminal-queue.constants.ts`)

| Constante | Valor | Por quê |
| --- | --- | --- |
| `TERMINAL_QUEUE_TICK_MS` | 5000 | o relógio acha respiros vencidos e despachos interrompidos |
| `TERMINAL_QUEUE_GRACE_DEFAULT_S` | 15 | respiro do envio automático (regra 0-120) |
| `TERMINAL_QUEUE_NEXT_GAP_MS` | 4000 | **só entre partes da mesma mesa**: a Smart termina a via e volta ao repouso (NÃO MEDIDO; ajustado na D-8) |
| `TERMINAL_QUEUE_NEXT_TABLE_GAP_MS` | 25000 (proposta 20 000 a 30 000) | **entre mesas**: o garçom sai da mesa anterior antes de o valor da próxima aparecer (Q5b). Ajustado na D-8 e na D-56; pode cair se o PK-01 provar que a `description` aparece na tela (P14) |
| `TERMINAL_QUEUE_TABLE_RECENT_MS` | 120000 | a cobrança anterior de outra conta conta como "acabou de sair da mesa" |
| `TERMINAL_QUEUE_UNDO_MS` | 5000 | "Desfazer" do envio pelo caixa (Q2) |
| `TERMINAL_QUEUE_DECLINE_RESEND_MS` | 1500 | o garçom pede outro cartão |
| `TERMINAL_QUEUE_DECLINE_MAX` | 3 | depois disso a mesa para |
| `TERMINAL_QUEUE_SKIP_COOLDOWN_MS` | 90000 | a mesa pulada não volta logo |
| `TERMINAL_QUEUE_SKIP_MAX` | 2 | a 2ª pulada para a mesa |
| `TERMINAL_QUEUE_BUSY_RETRY_MS` | 10000 (3000 para parte seguinte) | 409 de fila do provedor |
| `TERMINAL_QUEUE_BUSY_MAX` | 6 | ~1 min, depois a raia avisa |
| `TERMINAL_QUEUE_PIX_WAIT_MS` | 15000 | espera do Pix do cliente (Q35) |
| `TERMINAL_QUEUE_STALE_MS` | 2700000 | 45 min na fila |
| `TERMINAL_QUEUE_UNCONFIRMED_HOLD_MS` | 30000 | a Smart pode mostrar a order não confirmada |
| `TERMINAL_QUEUE_SIBLING_HINT_MS` | 120000 | sugerir a irmã livre do setor |
| `TERMINAL_PRINT_PICKUP_MS` | 20000 | impressão que não pegou |
| `TERMINAL_PRINT_DONE_MS` | 45000 | impressão em `on_terminal` sem terminar |
| `TERMINAL_PRINT_POLL_MS` | 2000 | consulta da ação |
| `TERMINAL_ORDER_TTL_QUEUE` | `"PT15M"` | o garçom anda até a mesa (D-23) |

### 2.10 O que muda na `PaymentCharge`

- Coluna `terminalQueueEntryId` (FK composta que prende também a conta, §2.16; várias cobranças por entrada, por causa das recusas). A view ganha `queue: { entryId, position, partIndex, partCount } | null`.
- Na transição para qualquer final, `convergeTerminalOrder` chama `terminalQueue.onChargeFinal(chargeId)` **depois** do commit (falha só em log; o relógio cobre).
- Cobrança da fila: `terminalSurface = 'QUEUE'`, TTL `PT15M`. **Até a D-20, a fila manda `debit_card` como hoje** e o mapeamento abaixo fica sem chamador. Se a Smart deixa o cliente trocar para crédito com `default_type` presente: NÃO MEDIDO (PK-01); se não deixar, crédito pela fila depende da D-20.
- **Com a D-20** (que reverte o "Pix na maquininha" fora do plano, §1.9): corpo sem `default_type`; `lancamentoDoTrilho` mapeia `qr` e `account_money` para `PIX_ONLINE` (o Pix que cai no gateway, fora da gaveta) e `voucher_card` para `VOUCHER` (o código fiscal 11 já decidido na migração `20260818010000_vale_refeicao_no_link`; o contador confere, D-11). Se o provedor aceitar excluir tipos (`default_type` com lista, ou equivalente: NÃO MEDIDO, PK-01), a filial que não aceita vale-refeição o exclui na própria Smart. Meio que continuar sem lançamento cai em `POST_BLOCKED` e a entrada vai para **Paradas** (`MONEY_HELD`, Q10b), nunca some como DONE (S229).
- A cobrança da fila que cobra uma parte igual da Conta na Mesa grava `payLinkMode = 'EQUAL'` com `payLinkId` nulo (§3.4, §3.14).
- Reserva na mão numa Smart com entrada em PRINTING: 409 `TERMINAL_BUSY` com `busy.kind = 'PRINTING'` ("Imprimindo pré-conta · Mesa 12").

### 2.11 A raia (derivada, nunca gravada)

`laneStateOf(device, inFlight, entries)`: `offline` (readiness ≠ READY) → `paused_review` (cobrança em REVIEW*) → `busy_external` (`busyRetries ≥ 6`) → `printing` → `charging` (inclui `APP_READY`) → `waiting` (só respiro, desfazer, espera entre mesas, espera ou Pix) → `idle`. Tom: `danger`, `warning`, `warning`, `brand`, `brand`, `neutral`, `neutral`.

### 2.12 Cliente

**Puro novo** `web/lib/terminal-queue-board.js` (`node --test`): `boardFromView(view)` (raias na ordem fixa da configuração, nunca reordenadas por estado; bandejas `parked`, `unrouted` e `qr` no topo); `entryPhaseOf(entry, lane, serverNow)`; `graceLeftMs`; `positionLabel`; `queueMotionPlan(prev, next)` → `{ arrive, promote, flip, toTray, exit, lanePause }` (teto 8, `flip.ts:29`); `queueAnnouncement(prev, next)` → uma frase para o `aria-live`.

**Fases novas no bloco** `CardTerminalCharge` (Mesa, Conta, Caixa):

| Fase | Vem de | Slot primário | Secundárias | `role` |
| --- | --- | --- | --- | --- |
| `in_queue` | o alvo tem entrada WAITING_TURN | inerte "2º na fila da Salão 1" | Mandar agora · Tirar da fila | `status` |
| `in_queue_grace` | idem, no respiro | **Segurar** | Dividir | `status` |
| `in_queue_undo` | idem, nos 5 s do Q2 | **Desfazer** (no lugar do botão que mandou) | — | `status` |
| `waiting_pix` | idem, Q35 ou Q37 | inerte "Esperando o Pix do cliente" | Tirar da fila | `status` |
| `table_gap` | idem, Q5b | inerte "Pré-conta impressa · sai em 0:25" | Mandar agora | `status` |
| `ready` | idem, Q5b com `terminalNextTableManual` | **Mandar agora** | Tirar da fila | `status` |
| `printing` | entrada PRINTING | inerte "Imprimindo a pré-conta" (ou "a ficha da mesa") | — | `status` |
| `parked` | entrada PARKED | **Reenviar** (com `MONEY_HELD`: **Abrir a conta**) | Trocar de maquininha · Tirar | `alert` |
| `idle` em `mode="send"` | sem viva, rota resolvida para outra Smart | **Mandar R$ X para a Salão 1** | Imprimir pré-conta na Salão 1 | — |

### 2.13 O despachante

`advanceLane(tenantId, branchId, terminalId)` em `terminal-queue.service.ts`:
1. Lê a Smart; readiness ≠ READY → re-rota entradas de setor (Q27) e sai. Smart `apiVersion = 'SMARTAPP'` → a cabeça vai a APP_READY (Q38), sem POST, e sai.
2. Há entrada PRINTING → consulta a ação (Q5-Q8) e sai. Há CHARGING ou APP_READY → sai.
3. Há `PaymentCharge` viva no aparelho (cobrança na mão) → sai.
4. Cabeça = primeira WAITING_TURN por `(sortKey, createdAt)` com `notBefore ≤ agora` e `needsRelease = false`.
5. Sob a trava da conta: `restante` e `livre` pela função única `livreDoAlvo` (§3.4; `api/bills/bill-payment-targets.ts`, nasce no PK-30): o menor entre o restante da parte menos as reservas vivas com o mesmo `billSplitId` e o restante da conta menos todas as reservas vivas. `restante = 0` → Q4; `livre = 0` com reserva → Q35; com `equalParts`, valor = `min(livre, payLinkQuote(EQUAL))`.
6. CAS para PRINTING/CHARGING; P2002 no índice por Smart → sai. Na passagem a CHARGING, o livre é **recalculado** na transação da reserva (Q9/Q9a).
7. Rede **fora** de qualquer transação (espec §2.1 #2): a chave nasce antes do POST.

Quem chama: o commit de toda mudança da fila (`kick`), `onChargeFinal` e o relógio **`terminal-queue.tick`** (job novo, 5 s, faixa `critical`, escopo de sistema `terminal-queue-tick` na allowlist, só `WHERE state IN ('WAITING_TURN','PRINTING') AND (notBefore IS NULL OR notBefore <= now()) AND NOT needsRelease`, 25 por rodada). **Nenhum `GET` despacha:** `GET /payments/terminal-queue` só lê, e, se a cabeça de alguma raia está vencida, põe na fila um `terminal-queue.tick` da filial (`jobId` por filial e janela de 3 s, sem esperar a resposta). Assim nenhuma navegação, proxy ou repetição de navegador cria `PaymentCharge` ou faz POST no MP. Carga do relógio: NÃO MEDIDO (PK-21 mede no bench).

### 2.14 Idempotência (soma à espec §6.6)

| Camada | Chave | Garante |
| --- | --- | --- |
| Pedido de conta → entrada | mesma transação + índice "uma aberta por alvo" | dois pedidos, uma entrada |
| Toque na fila | recibo HTTP `payment.terminal-queue.<ação>` | duplo toque não pula duas vezes |
| Entrada → Smart | índice "uma em curso por Smart" | duas réplicas não despacham duas cabeças |
| Impressão | `X-Idempotency-Key = mw-print-<entryId>-<n>` | resposta perdida não imprime duas vezes (NÃO MEDIDO para ações) |
| Cobrança | a da espec (`X-Idempotency-Key = charge.id`) | inalterado |
| Fila × caixa | CAS `state + updatedAt` | dois caixas pulando a mesma: um vence, o outro vê a fila nova (S129) |
| Corte × pular | `pendingAction` gravado antes do cancelamento; um por vez (CAS `pendingAction IS NULL`) | o desfecho do cancelamento faz uma coisa só |
| Leitura × escrita | nenhum `GET` escreve `PaymentCharge`, `ExternalPaymentRecord`, `TerminalQueueEntry` nem `CardMachineInboxItem`; o `GET` só põe um job na fila | navegador, proxy ou F5 nunca cobram nem vinculam (prova com espião no Prisma, PK-22, PK-30, PK-31) |

### 2.15 Rotas

| Rota | Permissão | Idempotência | Notas |
| --- | --- | --- | --- |
| `GET /payments/terminal-queue` (nova) | `bill.payment.register` | — | quadro inteiro + `serverNow`; **só lê**; com cabeça vencida, põe um `terminal-queue.tick` da filial na fila (sem esperar) |
| `POST /payments/bills/:billId/terminal-queue` (nova) | `bill.payment.register` | domínio `payment.terminal-queue.enqueue` | conta já pedida: `{ split?: { count }, terminalPublicId?, print?, kind?: 'CHARGE' \| 'PRINT_ONLY' }` |
| `POST /payments/bills/:billId/request-and-queue` (nova) | `bill.request_payment` **e** `bill.payment.register` | domínio `payment.terminal-queue.request-and-enqueue` | "Pedir a conta e mandar": `requestPayment` + `split?` + entrada, numa transação. Permissão por rota, não por corpo (§1.3) |
| `POST /payments/terminal-queue/:entryId/{send-now, skip, move, remove, resend, park}` (novas) | `bill.payment.register` | http `payment.terminal-queue.<ação>` | 409 `QUEUE_STALE` com a view nova |
| `POST /payments/terminals/:publicId/holder` (nova) | `cash_register.manage` | http `payment.terminal.holder` | `{ userId \| null }`; grava `holdKind = 'SHIFT'`; enfileira a ficha do turno; aparelho com sessão de app viva → 409 `TERMINAL_APP_SESSION_LIVE` |
| `POST /payments/terminals/release-holds` (nova) | `cash_register.manage` | http `payment.terminal.holds-release` | "Encerrar turno" |
| `PATCH /payments/terminals/:publicId` (muda) | `settings.manage` | a da espec | + `floorAreaId` |
| `POST /payments/terminals/:publicId/print-test` (nova) | `settings.manage` | domínio `payment.terminal.print-test` | entrada `PRINT_ONLY` `TEST`; grava `printCapability` |
| `PATCH /table-sessions/:id/waiter` (nova) | `table.session.transfer` | http `table-session.waiter` | `{ waiterId }` |
| `GET /payments/terminal-charges/live?mine=1` (muda) | a da espec | — | `{ charges, queue }` das minhas mesas (§1.3) |

Inventários juntos (espec §6.4): `route-authority-inventory`, `route-authentication-contract`, `http-idempotency-route-inventory`, `CRITICAL_COMMAND_ROUTES`, `financial-http-command-proof` (o `request-and-queue` muda a conta), `role-negative-authority` (holder sem `cash_register.manage` = 403; `request-and-queue` sem `bill.request_payment` = 403, mesmo com `bill.payment.register`), `web/lib/api.ts` + `api-routes-exist-contract.test.mjs`.

### 2.16 Migração da fila (`20261016140000_maquininha_fila_da_point`, PK-22)

Regras da espec §6.3 (um `ADD COLUMN` por comando, `NOT VALID` + `VALIDATE`, sem `DROP`/`DO`/enum/função/escrita, `TIMESTAMP(3)`):

```sql
CREATE TABLE "TerminalQueueEntry" (
  "id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "branchId" TEXT NOT NULL,
  "kind" TEXT NOT NULL, "printKind" TEXT, "billId" TEXT, "targetKey" TEXT, "billSplitId" TEXT,
  "partIndex" INTEGER, "partCount" INTEGER, "terminalId" TEXT,
  "state" TEXT NOT NULL DEFAULT 'WAITING_TURN', "source" TEXT NOT NULL, "route" TEXT NOT NULL,
  "sortKey" TIMESTAMP(3) NOT NULL, "notBefore" TIMESTAMP(3),
  "needsRelease" BOOLEAN NOT NULL DEFAULT false,
  "skipCount" INTEGER NOT NULL DEFAULT 0, "declineStreak" INTEGER NOT NULL DEFAULT 0,
  "busyRetries" INTEGER NOT NULL DEFAULT 0,
  "printDue" TEXT, "printedOnThisTurn" BOOLEAN NOT NULL DEFAULT false,
  "printActionId" TEXT, "printStatus" TEXT, "printAttempts" INTEGER NOT NULL DEFAULT 0,
  "printedTotalCents" INTEGER, "printedRevision" INTEGER, "currentChargeId" TEXT,
  "parkedReason" TEXT, "endedReason" TEXT, "endedAt" TIMESTAMP(3),
  "pendingAction" TEXT, "pendingActionAt" TIMESTAMP(3), "pendingTerminalId" TEXT,
  "dispatchClaimedAt" TIMESTAMP(3), "createdBy" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TerminalQueueEntry_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "TerminalQueueEntry_tenantId_branchId_id_key" ON "TerminalQueueEntry"("tenantId","branchId","id");
CREATE UNIQUE INDEX "TerminalQueueEntry_tenantId_branchId_billId_id_key" ON "TerminalQueueEntry"("tenantId","branchId","billId","id");
CREATE UNIQUE INDEX "TerminalQueueEntry_one_open_per_target" ON "TerminalQueueEntry"("tenantId","branchId","billId","targetKey")
  WHERE "kind" = 'CHARGE' AND "state" IN ('WAITING_TURN','PRINTING','CHARGING','APP_READY','PARKED');
CREATE UNIQUE INDEX "TerminalQueueEntry_one_in_flight_per_terminal" ON "TerminalQueueEntry"("tenantId","branchId","terminalId")
  WHERE "state" IN ('PRINTING','CHARGING','APP_READY');
CREATE INDEX "TerminalQueueEntry_lane_idx" ON "TerminalQueueEntry"("tenantId","branchId","terminalId","state","sortKey");
CREATE INDEX "TerminalQueueEntry_due_idx" ON "TerminalQueueEntry"("state","notBefore") WHERE "state" IN ('WAITING_TURN','PRINTING');
-- A Smart ganha a chave composta que a FK da fila exige (hoje so @@unique([tenantId, id]),
-- schema.prisma:8825; sem ela, a FK reduzida a (tenantId, terminalId) deixaria a entrada
-- apontar a Smart de OUTRA filial):
CREATE UNIQUE INDEX "PaymentTerminal_tenantId_branchId_id_key" ON "PaymentTerminal"("tenantId","branchId","id");
-- FKs compostas NOT VALID + VALIDATE, ON DELETE RESTRICT:
--   (tenantId, branchId, billId)            -> Bill(tenantId, branchId, id)
--   (tenantId, branchId, terminalId)        -> PaymentTerminal(tenantId, branchId, id)
--   (tenantId, branchId, pendingTerminalId) -> PaymentTerminal(tenantId, branchId, id)
--   (tenantId, branchId, currentChargeId)   -> PaymentCharge(tenantId, branchId, id)   (schema.prisma:4889)
-- SEM FK para BillSplit: split apaga e recria partes (bills.service.ts:1343); a parte e validada no codigo.
-- CHECKs: kind IN ('CHARGE','PRINT_ONLY'); printKind IN ('PRE_BILL','SHIFT_SLIP','PART_SLIP','TABLE_SLIP','TEST');
--   printDue IN ('PRE_BILL','TABLE_SLIP','TRIM_SLIP','PART_SLIP');
--   state IN ('WAITING_TURN','PRINTING','CHARGING','APP_READY','PARKED','DONE','CANCELLED');
--   source IN ('AUTO_REQUEST','CASH','TABLE','WAITER','AI','SHIFT','SETTINGS','TERMINAL_APP');
--   route IN ('CHOSEN','TABLE_WAITER','TABLE_AREA','BRANCH_DEFAULT','NONE');
--   parkedReason IN ('HELD','SKIPPED_TWICE','DECLINED_3X','EXPIRED','UNCONFIRMED','STALE','REVIEW_RELEASED',
--                    'DEVICE_LOST','PARTIAL_LEFT','MONEY_HELD'); endedReason;
--   pendingAction IN ('SKIP','MOVE','REMOVE','TRIM'); kind = 'CHARGE' => billId e targetKey NOT NULL.
ALTER TABLE "PaymentCharge" ADD COLUMN "terminalQueueEntryId" TEXT;
-- FK composta PaymentCharge(tenantId, branchId, billId, terminalQueueEntryId)
--   -> TerminalQueueEntry(tenantId, branchId, billId, id): a cobranca nao aponta a entrada de OUTRA conta;
-- CHECK terminalQueueEntryId IS NULL OR billId IS NOT NULL (com billId nulo a FK composta nao seria conferida).
CREATE UNIQUE INDEX "FloorArea_tenantId_branchId_id_key" ON "FloorArea"("tenantId","branchId","id");
ALTER TABLE "PaymentTerminal" ADD COLUMN "floorAreaId" TEXT;
ALTER TABLE "PaymentTerminal" ADD COLUMN "printCapability" TEXT NOT NULL DEFAULT 'UNKNOWN';
ALTER TABLE "PaymentTerminal" ADD COLUMN "printCheckedAt" TIMESTAMP(3);
ALTER TABLE "PaymentTerminal" ADD COLUMN "holdKind" TEXT;
-- FK composta PaymentTerminal(tenantId, branchId, floorAreaId) -> FloorArea ON DELETE RESTRICT
-- CHECK printCapability IN ('UNKNOWN','OK','DISABLED'); holdKind IN ('SELF','SHIFT','TERMINAL_APP');
--   (holderUserId IS NULL) = (holdKind IS NULL)
ALTER TABLE "BranchSettings" ADD COLUMN "terminalAutoDispatchOnBillRequest" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "BranchSettings" ADD COLUMN "terminalQueueGraceSeconds" INTEGER NOT NULL DEFAULT 15;
ALTER TABLE "BranchSettings" ADD COLUMN "terminalPrintPreBill" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "BranchSettings" ADD COLUMN "terminalPrintPartSlip" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "BranchSettings" ADD COLUMN "terminalNextTableManual" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "BranchSettings" ADD COLUMN "terminalReleaseHoldsOnCashClose" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "BranchSettings" ADD COLUMN "terminalWaiterPhoneCharge" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "BranchSettings" ADD COLUMN "autoCloseBillOnPaid" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "BranchSettings" ADD COLUMN "autoReleaseTableAfterPaidMin" INTEGER;
-- CHECK terminalQueueGraceSeconds BETWEEN 0 AND 120; autoReleaseTableAfterPaidMin IS NULL OR BETWEEN 1 AND 120
```

A coluna `holdKind` nasce nula nas linhas que já existem (a coluna `holderUserId` é do PK-04 e ainda não está em produção); o CHECK `(holderUserId IS NULL) = (holdKind IS NULL)` exige que o PK-22 grave `holdKind = 'SELF'` no `POST …/hold` da espec, na mesma mudança. As linhas com posse anterior à migração: nenhuma em produção (o PK-04 não mesclou).

`tenant-isolation.contract.json`: `TerminalQueueEntry` em `branchRequired`; relações críticas `TerminalQueueEntry.bill`, `.terminal`, `.pendingTerminal`, `.currentCharge`, `PaymentCharge.queueEntry`, `PaymentTerminal.floorArea`; constraints novas em `requiredValidatedConstraints`. Retenção: a entrada segue a conta. LGPD: nenhum nome casa com o crivo de dado pessoal (espec §6.3). O schema ganha `@@unique([tenantId, branchId, id])` em `FloorArea`, `PaymentTerminal` e `TerminalQueueEntry`, e `@@unique([tenantId, branchId, billId, id])` em `TerminalQueueEntry`. Casos novos no INT de índices (PK-22): entrada com `terminalId` da Smart de **outra filial** → violação de FK; `pendingTerminalId` idem; `currentChargeId` de outra filial → violação; cobrança com `terminalQueueEntryId` de entrada de **outra conta** → violação.

**`autoCloseBillOnPaid` nasce `false` no banco** (nenhuma filial muda sem pedir), mas o seletor "Como o seu salão cobra" (§7.7) e o ato de ligar a fila ou a Conta na Mesa gravam `true` junto (D-14): é o padrão de quem usa qualquer dos dois.

### 2.17 Quitou: a conta fecha sozinha; a mesa fica "Paga · ocupada" (PK-25; serve à fila, à Conta na Mesa e à Mini)

A regra 8 pede "a mesa fecha quando o último centavo entra". O que precisa fechar no último centavo é a **conta** (é o fechamento que pede a nota fiscal). A **mesa** no mapa é outra coisa: no Brasil o cliente paga e continua sentado (café, sobremesa), e liberar a mesa em 20 s a mostraria livre com gente nela. Por isso, dois passos e duas regras:

| Passo | Regra | Padrão | O que faz |
| --- | --- | --- | --- |
| 1. Fechar a conta | `autoCloseBillOnPaid` | `true` sempre que a fila ou a Conta na Mesa estiverem ligadas (D-14) | `BillsService.close` com o ator de sistema: `bill.closed`, a nota é pedida, o link da Conta na Mesa vira `CLOSED`, entrada de fila aberta vira CANCELLED (`BILL_CLOSED`, Q33) |
| 2. Liberar a mesa | `autoReleaseTableAfterPaidMin` | nula (desligada): alguém toca "Liberar mesa" | `TableSessionsService.close` com o ator de sistema, N minutos depois do fechamento da conta |

- **Gatilho:** depois do commit de todo registro que deixa a conta `PAID` (registro manual, liquidação da Smart e do Pix, Pix do QR, vínculo da Mini), `tableAutoRelease.kick(billId)` em fogo e esquece; e o job **`table.auto-release`** (60 s, 25 por rodada, escopo de sistema `table-auto-release` na allowlist) acha `Bill.status = PAID` não fechada com a regra 1 ligada, e conta `CLOSED` com sessão `OPEN` há mais de N minutos com a regra 2 ligada.
- **Espera do passo 1:** `TABLE_AUTO_CLOSE_HOLD_MS = 20000` depois do `PAID` (o cartão vivo segura o aprovado e o garçom vê "Paga"). Desiste sem efeito se aparecer cobrança viva, entrada de fila aberta ou item novo.
- **Como (passo 1):** `BillsService.close` (`bills.service.ts:2508`), com o ator de sistema no molde de `settlementActor` (`payment-charges.service.ts:1069-1077`). Ele exige a mesa em `WAITING_PAYMENT` (`:2524-2529`) e a conta `PAID` (`:2539-2547`) e chama `closeBillWithin` (`:2592`). **Não** é o fechamento de sessão: `TableSessionsService.close` recusa conta com total > 0 que não esteja `CLOSED` (`table-sessions.service.ts:617-627`, `:688-695`), e o `closeBillWithin` dele (`:781`) só roda para conta zerada (`:770-781`). Se `BillsService.close` exigir do ator mais do que o guarda HTTP (`bill.close`): NÃO MEDIDO; o PK-25 confere e prova.
- **Como (passo 2), numa ação separada:** `TableSessionsService.close` com o ator de sistema, a mesma sequência que o painel faz hoje (`TableOperationModal.tsx:1373-1378`). As recusas reais da sessão viram **desistência sem efeito**, com texto, e a mesa fica "Paga · ocupada" até alguém resolver:

| Recusa | Onde | Texto (L1 / L2) |
| --- | --- | --- |
| pedido em rascunho | `table-sessions.service.ts:698-711` | **Mesa 12 tem pedido em rascunho** / Envie ou descarte antes de liberar |
| produção pendente | `:713-738` | **Mesa 12 ainda tem itens na cozinha** / A mesa fica aberta até sair tudo |
| a sessão mudou | `:672-686` (releitura sob trava) | **A Mesa 12 mudou** / Confira e toque Liberar mesa |

- **Estado "Paga · ocupada":** conta `CLOSED` com sessão `OPEN`; o ladrilho do salão mostra o selo "Paga" e o slot da mesa mostra **"Liberar mesa"** (espec S03). O status da mesa depois de `BillsService.close` (o que `closeBillWithin` faz com ela) e o que acontece com um pedido novo numa sessão de conta fechada (café depois de pagar): NÃO MEDIDO; o PK-25 lê os dois caminhos e, se o pedido novo for recusado, a tela diz "Conta fechada: abra uma nova comanda para pedir mais" em vez de falhar calada.
- **Efeitos:** `bill.closed` sai como hoje; **a nota fiscal é pedida** pelo consumidor fiscal do F3 (plano fiscal D3, "no fechamento da conta"). Auditoria `bill.auto_closed` com o pagamento que quitou e, no passo 2, `table.auto_released`. Sem as regras, nada muda: "Fechar conta" e "Liberar mesa" no slot (espec S03).

---

## 3. Conta na Mesa

### 3.1 A frase do modo e as três peças

**A pré-conta traz o QR da conta. Quem quiser paga a sua parte no próprio celular, por Pix. Com a Smart pela fila, a maquininha recebe só o que falta, já dividido; com a Mini, o garçom cobra o que a página mostra que falta. A conta fecha quando o último centavo entra, venha de onde vier.**

- **A conta** (`Bill`) continua a única fonte de quanto se deve. Nada do QR vira dinheiro sem `registerPayment`, e só depois de o Mercado Pago confirmar.
- **O link da conta** (`BillPayLink`, novo): um por conta, gerado com a pré-conta, impossível de adivinhar, morto quando a conta fecha.
- **A página pública** (`/pedir/c#<token>`, documento próprio no `apps/menu`): mostra a conta e emite Pix; não decide nada.

Peças que reaproveita [área, `payment-charges.service.ts:1533-1710`]: a **trava da conta** e a **emissão fora da transação** (fase 2); a liquidação com `settlementActor`; o e-mail fixo e o nome "Cliente" no corpo do Pix (`mercadopago.client.ts:268-288` [área]): nenhum dado pessoal sai do MaWall. **Não reaproveita** a apuração `travarContaEApurarSaldo` (`payment-charges.service.ts:1389`, capacidade com `excludeTarget` em `:1519-1528`): ela tira da conta as cobranças vivas do mesmo alvo porque a busca "uma viva por alvo" logo depois recusa ou reaproveita a que achar. A cobrança do QR não passa por essa busca (a identidade dela é `(payLinkId, payerHash)`, I2), então a reserva do QR mede o **livre do alvo sem `excludeTarget`**, contando toda cobrança viva da conta: Smart (na mão ou da fila), Pix da equipe e os outros Pix do QR (§3.6).

### 3.2 Quem faz o quê

**Cliente (celular próprio, sem app, sem cadastro):**
1. Recebe a pré-conta (papel da Smart, da térmica do caixa) ou vê o QR no "Mostrar QR" (tablet do caixa virado para a mesa ou, numa filial sem impressora, o celular do garçom, D-58). No pé do papel: o QR, "Pague a sua parte pelo celular", "Confira: Mesa 12 · R$ 184,90" e, quando a filial cobra com a Mini, "Pagou parte pelo QR? Mostre ao garçom o que falta" (D-55).
2. Aponta a câmera. Vê o nome e a marca do restaurante, "Mesa 12", o **total** grande, a barra do que já entrou e quatro escolhas: **Pagar tudo**, **Dividir igual** (2 a 20), **Pagar meus itens**, **Outro valor**. Se a equipe dividiu a conta, as escolhas viram **"Escolha a sua parte"** (Parte 1, 2, 3, sem nomes).
3. Monta a parte: itens ou parte, **Serviço (10%)** com a caixa **marcada**, desconto da mesa, **"Você paga R$ 55,00"**. Desmarcar tira o serviço **da parte dele** ("O serviço é opcional").
4. Toca **"Gerar Pix de R$ 55,00"**: o cartão do Pix sai "da fenda" como um recibo (valor, "vence em 9:41", **"Copiar código Pix"**, "Mostrar QR", os três passos).
5. Paga no app do banco e volta. A página confere sozinha (3 s nos primeiros 2 min, depois 6 s, só com a aba visível); "Já paguei" força a conferência. Ninguém declara pago na palavra.
6. Aprovado: o selo se desenha, o valor viaja até a barra da mesa, "Pago! R$ 55,00 / Faltam R$ 129,90". Com algo ainda faltando e a filial na Mini, a página mostra em destaque **"Falta R$ 129,90: cobre só isto na maquininha"** para ele mostrar ao garçom (D-55). Último centavo: **"Mesa paga. Obrigado!"** e, quando a nota sair, "Nota fiscal da mesa".
7. Se a conta já estava na Smart pela fila: "A conta está na maquininha / Quer pagar a sua parte no Pix?" (§3.3).

**Garçom (só com a Smart):** leva a Smart e o papel. Ele não calcula nada: se alguém paga pelo QR enquanto o valor está na Smart **e ninguém começou a pagar nela**, a Smart imprime uma ficha curta ("MESA 12 · Pix do cliente R$ 46,23 · Falta R$ 138,67") e, em seguida, recebe o **valor menor**. Se o cliente já está interagindo com a Smart, o QR espera (`canTrim: false`, S232). Com a mesa dividida pelo QR, a Smart recebe uma parte por vez (Q36). Quitou: a conta fecha sozinha (§2.17).

**Garçom (com a Mini):** cobra no app do MP o valor que a página do cliente ou a pré-conta mandam ("Falta R$ X"). Se cobrar o total do papel depois de um Pix do QR, o cliente paga duas vezes: o MaWall acha na caixa de entrada (`OVER`, "Estorne no app e cobre R$ 138,67 de novo", S223), mas não impede. Com a Mini, a Conta na Mesa **detecta**; só a Smart pela fila **protege**.

**Caixa / painel da mesa:** liga o modo em Configurações > Recebimento (D-40, que exige a resposta da T6: com impressora, sem impressora ou só Smart). "Pedir a conta" imprime a pré-conta com o QR. No painel da mesa, a linha recolhida **"Conta na Mesa"** mostra a miniatura do QR, "Mostrar QR" (palco em tela cheia), "Gerar novo QR" e o que entrou. O aviso de Pix pago aparece **sem toast**, na linha da conta, no ladrilho da mesa e na bandeja **"Pelo QR"** do quadro do Caixa: "Mesa 12: R$ 46,23 pagos por Pix / Faltam R$ 138,67 · 1 de 4 partes". Reservado aparece como reservado: "R$ 46,23 em Pix do cliente · vence 20:51", com **"Liberar o Pix do cliente"** (§3.9).

### 3.3 "A maquininha recebe só o que falta": o corte (só na fila, só antes de o cliente tocar a Smart)

Quando a cobrança Smart viva da conta nasceu da fila (`terminalSurface = 'QUEUE'`, `QUEUED`/`ON_DEVICE`) e o cliente pede um Pix de G maior que o livre do alvo:
1. A página recebe `409 BILL_LINK_ON_TERMINAL { amountCents, canTrim }` e pergunta **"A conta está na maquininha / Quer pagar a sua parte no Pix?"**.
2. "Sim" → `POST …/charges` com `trimTerminal: true`. O servidor **consulta a order** (`GET /v1/orders/{id}`; não há webhook de `at_terminal`): só com a order em `created` segue. Em `at_terminal` (o cliente já está na tela da Smart) → `canTrim: false` e a S152/S232 ("A maquininha está cobrando agora"). Em `created`: grava `BillPayLinkTrim` (um vivo por link) com o pedido do pagador, grava `pendingAction = TRIM` na entrada da fila e pede o cancelamento da order **sem** `x-allow-cancelable-status: at_terminal` (espec §2.1 #19/#20). Se a order passar a `at_terminal` entre a consulta e o cancelamento, o MP recusa e o corte vira `ABORTED_REFUSED` (S232; o comportamento exato do cancelamento sem o cabeçalho: NÃO MEDIDO, PK-01). Resposta `202 { phase: 'TRIMMING' }`.
3. Desfechos (webhook, consulta ou varredura, pela mesma `convergeTerminalOrder`), sempre pela Q34, que **lê o status do corte**:
   - `canceled` com o corte `REQUESTED` → numa transação, sob a trava da conta: QR1 com o livre de agora. Passou: Pix do pagador reservado, corte `DONE`, entrada de volta à cabeça com `printDue = TRIM_SLIP`. Depois do commit, o despachante imprime a ficha do corte e manda o **livre** (que já desconta o Pix) para a mesma Smart.
   - `canceled`, mas o QR1 recusa (o livre mudou: outro Pix entrou, item novo, `AMOUNT_CHANGED`) → corte `ABORTED_RESERVE`, nenhum Pix, a entrada volta à cabeça sem Pix; a página sai de `trimming` com `409 AMOUNT_CHANGED { amountCents: novo A }` e volta a `compose` (S234).
   - `canceled` chegando **depois** de o corte vencer (`ABORTED_TIMEOUT`) → a entrada volta à cabeça sem Pix (o despachante manda o livre de novo); o corte fica como está; a página já tinha saído para S152 e pode tentar de novo (S234).
   - `processed` (o cartão passou antes) → o corte aborta, nenhum Pix nasce: "A mesa pagou na maquininha" (S151).
   - sem desfecho em 45 s → o corte aborta (`ABORTED_TIMEOUT`, S152).
4. `canTrim: false` quando a cobrança não é da fila (na mão, S221), quando a order está em `at_terminal` (S232), na Pro com o cartão em curso (espec S45), quando já há corte vivo, ou quando a entrada já teve `BILL_LINK_TRIM_MAX_PER_ENTRY = 2` cortes (S227).

Por que pela fila: o reenvio precisa da trava da conta, do índice "uma viva por aparelho" e do valor recalculado no despacho; a fila já faz as três coisas. Por que só em `created`: cancelar com o cliente na tela derrubaria o pagamento que outra pessoa está fazendo naquele momento, e a Smart voltaria com um valor diferente do papel sem explicação (por isso também a ficha do corte, que é a única exceção à D-50).

**Corte pedido e Pix abandonado:** quem tem o QR pode pedir o corte, gerar o Pix e não pagar. A Smart recebe só o resto, a fila fecha a entrada, e o valor do Pix vencido sobraria sem cobrança. A Q37 cobre isso: a entrada que cobrou menos que o restante gera uma nova, que espera o Pix vencer e, sem reserva e com saldo, **para** no Caixa (`PARTIAL_LEFT`, S226, S227). O teto de 2 cortes por entrada segura o abuso que o teto por pagador não segura (o `payerKey` é gerado pelo próprio cliente).

### 3.4 Dinheiro (todas as grandezas sob `lockBillForUpdate`, em centavos)

| Símbolo | Significado | Origem |
| --- | --- | --- |
| S | subtotal | `Bill.subtotalCents` |
| F | serviço travado ao pedir a conta | `Bill.serviceFeeCents` (`bills.service.ts:2974-2990` [área]) |
| W | serviço dispensado por pagadores do QR (novo) | `Bill.serviceWaivedCents` |
| D | desconto | `Bill.discountCents` |
| T | total = S + F − W − D | `recalculateBill` passa a subtrair W |
| Tg | total bruto = T + W | derivado |
| P | pago | `Bill.paidCents` |
| R | restante da conta = T − P | derivado |
| R(t) | restante do alvo `t` (a conta inteira, ou uma parte de `BillSplit`) | função única de alvos (`bill-payment-targets.ts`) |
| Res | reservado na conta = Σ cobranças vivas; a do QR conta `amountCents + serviceWaivedCents` | `reservedPaymentCentsWithin` alterado |
| Res(t) | reservado no alvo = Σ cobranças vivas com o mesmo `billSplitId` do alvo | idem, filtrado |
| A(t) | **livre do alvo** = min(R(t) − Res(t), R − Res) | `livreDoAlvo(tx, { billId, billSplitId, excludeChargeId? })` |

**`livreDoAlvo` é a função única** (`api/bills/bill-payment-targets.ts`, PK-30), usada em quatro lugares, todos sob a trava da conta: (1) o **registro manual** (`registerPayment`), no lugar da guarda `PIX_CHARGE_ACTIVE` para cobranças do QR e da capacidade da conta inteira de `bills.service.ts:1921-1932`; o Pix **da equipe** continua barrado no mesmo alvo pela guarda de `:1709-1742` (S19); (2) o **despachante** da fila (§2.13); (3) a **reserva do QR** (QR1); (4) o **casamento da Mini** (`matchCardMachineInbox`, §4.2). Na liquidação de uma cobrança, a própria sai da conta (`excludeChargeId`, como hoje). Exemplo (3 partes: R$ 61,64, R$ 61,63, R$ 61,63; Pix do QR vivo de R$ 61,64 na parte 1): A(parte 1) = min(61,64 − 61,64, 184,90 − 61,64) = 0, então R$ 61,64 em dinheiro na parte 1 recusa (antes passava e o cliente pagava duas vezes); A(parte 2) = min(61,63 − 0, 123,26) = 61,63, então a parte 2 segue (antes ficava em `waiting_pix` por até 30 min). Na conta sem divisão, A(conta) = R − Res, como antes.

**Invariantes** (cada uma com teste): **I1** `P + Res ≤ T` e, por alvo, `pago(t) + Res(t) ≤ T(t)`; **I2** uma cobrança do QR viva por `(payLinkId, payerHash)` (índice único parcial); **I3** W só **sobe** na liquidação, na mesma transação do `registerPayment` daquela cobrança, e só **desce** no estorno total daquela cobrança, na mesma transação do estorno (`W −= charge.serviceWaivedCents`); devolução de uma cobrança que nunca lançou (QR6, QR7 sem lançamento) não mexe em W; estorno parcial não mexe em W; `0 ≤ W ≤ F` (com a exceção do teto no `recalculateBill`, §3.7); **I4** rota anônima nunca lança dinheiro (só intenção e reserva de itens); **I5** unidades reservadas de um item (HELD + PAID) ≤ `BillItem.quantity`; **I6** uma conta tem no máximo um link `ACTIVE` e o token só resolve a conta dele.

**Como cada escolha vira valor** (`payLinkQuote`, `api/bill-pay-link/pay-link-money.ts`, puro; o servidor recalcula tudo e responde `409 AMOUNT_CHANGED { amountCents }` se divergir do `expectedAmountCents`). A = o livre do alvo:

| Modo | Parte bruta G | Serviço da parte f | Notas |
| --- | --- | --- | --- |
| `ALL` | G = A | round(G × F / Tg) | "Pagar tudo" paga o livre, não o total |
| `EQUAL` | `left = N − (partes iguais pagas ou vivas)`; `left = 1` → G = A; senão G = floor(A / left) + (A mod left > 0 ? 1 : 0) | round(G × F / Tg) | N fica no link (`equalParts`), visível a todos; só muda sem parte paga ou viva (S142). **O centavo cai nas primeiras partes**, como no `allocateCents` da equipe (`bills.service.ts:3272-3287`): R$ 184,90 em 4 = 46,23 + 46,23 + 46,22 + 46,22. **Contam como partes iguais** as cobranças do QR com `payLinkMode = 'EQUAL'` **e** as cobranças da fila com `payLinkMode = 'EQUAL'` (Q36), vivas ou liquidadas sem estorno total |
| `ITEMS` | Σ unidades × preço unitário × Tg / S, arredondado uma vez | round(Σ itens × F / S) | preço unitário = `BillItem.totalCents / quantity`, centavo residual na última unidade |
| `AMOUNT` | digitado, 100 ≤ G ≤ A | 0 | "Outro valor não separa o serviço" |
| `SPLIT` | min(restante da parte da equipe, A da parte) | round(G × F / Tg) | só com `BillSplit`; a cobrança leva `billSplitId` |

**Dispensa do serviço** (só `ALL`/`EQUAL`/`ITEMS`/`SPLIT`, só com a regra `billPayLinkServiceWaiver`, D-41): w = min(f, F − W − Σ dispensas vivas); a cobrança guarda `amountCents = G − w` e `serviceWaivedCents = w`; a reserva conta G inteiro (I1). Exemplo: S = 100, F = 10, T = 110; igual em 2: parte 55 (f = 5); o primeiro desmarca, paga 50 e reserva 55; liquidou: P = 50, W = 5, T = 105, R = 55; o segundo paga 55; fecha exato. Se o primeiro for estornado (QR8): P = 0, W = 0, T = 110 = S + F − D (I3, CMI [S162]). **Mínimo:** R$ 1,00 (`BILL_LINK_MIN_CENTS = 100`; o mínimo do MP: NÃO MEDIDO, PK-40).

### 3.5 Uma divisão por conta (regra integrada)

| Situação | O que vale |
| --- | --- |
| A equipe dividiu (`BillSplit`: Caixa, painel, garçom) | A página só oferece `SPLIT` ("Escolha a sua parte"); "Pagar tudo" some. A fila manda as partes uma por vez; uma parte paga pelo QR sai da fila sozinha (Q23, S127) |
| O QR dividiu (`equalParts` gravado) ou há cobrança do QR viva/paga | `split()` recusa `409 BILL_LINK_DIVISION_ACTIVE`. A fila cobra a parte igual que falta, uma por vez (Q36, S217) |
| Pix do QR vivo na conta inteira | `split()` já recusa hoje com `BILL_SPLIT_ACTIVE_CHARGE` (`bills.service.ts:1311-1326`); a tela traduz para "Há Pix do QR aguardando" (S172) |

### 3.6 Concorrência (quem vence)

| Corrida | Regra | Onde muda o código |
| --- | --- | --- |
| Dois pagadores do QR | a trava da conta serializa; I1 decide; o segundo recebe `AMOUNT_CHANGED` com o novo A | a reserva do QR (QR1) **não** passa por `travarContaEApurarSaldo` nem por `excludeTarget`: mede `livreDoAlvo` contando **toda** cobrança viva da conta; a identidade dela é só `(payLinkId, payerHash)` (I2) |
| Smart viva (na mão ou da fila) × "Pagar tudo" no QR | a reserva do QR conta a da Smart; A < G → `409 BILL_LINK_ON_TERMINAL` nasce **dessa** conta (`canTrim` só na fila); nenhum Pix é emitido | QR1; prova CMR: Smart viva na mão no alvo inteiro + "Pagar tudo" → 409 e nenhuma chamada ao `createPixCharge` (o corte já tem S221; a capacidade ganha este caso) |
| Pix do QR × Smart, Pix da equipe (do lado deles) | a apuração deles continua com `excludeTarget` (a busca "uma viva por alvo" resolve as cobranças do mesmo trilho), mas o `excludeTarget` **nunca** tira uma cobrança com `payLinkId` | `payment-target-reservations.ts:44-48` (a exclusão por alvo pula as do QR); a busca "uma viva por alvo" (`payment-charges.service.ts:1563-1610`) ignora cobranças com `payLinkId` |
| Pix do QR × Smart da fila | a Smart reserva o que mandou; o QR vê A; A < G → oferta de corte (§3.3); o despachante cobra o livre (Q9, Q35) | `BillPayLinkTrim`, Q34, Q35 |
| Pix do QR × dinheiro do caixa | o caixa recebe até o **livre do alvo**; acima, `PAYMENT_TARGET_OVERLAP` traduzido (S173); o Pix do QR **não** dispara `PIX_CHARGE_ACTIVE` | `bills.service.ts:1709-1742` passa a ignorar cobranças com `payLinkId`, e a capacidade de `:1921-1932` passa a ser `livreDoAlvo` (a da conta inteira deixava o caixa receber na parte que o Pix já reserva). Prova CMR [S173], com `BillSplit`: Pix do QR vivo na parte 1 + dinheiro na parte 1 → recusa; dinheiro na parte 2 → passa |
| Pix do QR × Mini (caixa de entrada) | o casamento usa o livre do alvo; um item da Mini só vira `EXACT_*` contra o livre | `matchCardMachineInbox` (§4.2) |
| Pix do QR × desconto, divisão, cancelamento de item, cancelamento da conta | recusa com motivo enquanto houver Pix do QR **vivo** (`409 BILL_LINK_CHARGE_LIVE`) | `applyDiscount`, `split()` (já recusa), cancelamento de item (`orders.service.ts:3049-3058` [espec S68]), cancelamento da conta (ponto NÃO MEDIDO) |

Retomar a conta (`resume`) com Pix do QR vivo é permitido: o Pix cabe (o total só cresce); a página diz "A mesa pediu mais itens" (S148).

### 3.7 Serviço (Lei 13.419/2017)

- Hoje: `serviceFeePercent` por filial (padrão 10, `schema.prisma:1563`), travado ao pedir a conta; nenhuma rota tira ou muda o serviço de uma conta [área, `bills.controller.ts:53-223`]; gorjeta acima disso não existe.
- **Leitura jurídica não conferida:** a lei trata o serviço como gorjeta e regula o rateio; o caráter opcional para o cliente vem do CDC e dos Procons. Conferir com o contador (D-41).
- **Mudança:** `Bill.serviceWaivedCents`; `recalculateBill` calcula `total = subtotal + serviceFee − serviceWaived − discount`, e a dispensa sobrevive à retomada.
- **Teto na retomada:** se a conta é retomada (S148) e o novo pedido de conta trava um F menor que o W já dispensado (item cancelado, serviço desligado na filial), o `recalculateBill` grava `W = F` na mesma transação, com auditoria `bill.service_waiver_capped { antes, depois }`, em vez de reprovar no CHECK `serviceWaivedCents BETWEEN 0 AND serviceFeeCents` e deixar a conta sem recalcular. Recusar a mudança travaria o pedido de conta da mesa. Prova no CMI: dispensa de R$ 5,00, retomada, serviço desligado, novo pedido de conta → W = 0 = F e auditoria.
- **Pré-conta, conta final, relatório e nota** mostram o serviço líquido e, quando houver, "Serviço dispensado pelo cliente". O montador da NFC-e (F3 do plano fiscal) lê `serviceFeeCents − serviceWaivedCents`; o defeito medido "conta com taxa de serviço reprova" é corrigido lá com este dado.

### 3.8 Sobrepagamento, estorno e pagamento depois de fechar

| Caso | O que o sistema faz | Quem vê |
| --- | --- | --- |
| Pix aprovado e cabe | `registerPayment` + W + itens PAID + `revision++` + evento | página e equipe |
| Pix aprovado e não cabe (conta já quitada ou fechada) | PAID com `settleError` (`TARGET_ALREADY_PAID`/`BILL_CLOSED`); com `billPayLinkAutoRefund` (D-45) o `RefundIntent` (`refund-intent:{id}`, existente) devolve o valor inteiro, e a atenção `BILL_LINK_LATE` alerta o gerente | página: "Seu Pix chegou depois / Vamos devolver …"; Caixa: bandeja "Pelo QR" |
| Pix aprovado depois de vencido/cancelado (a atualização para PAID não é CAS por status, `payment-charges.service.ts:4852-4862`) | guarda nova em `settleIfPaidWithinTenant`: QR com status ∉ {PENDING, PAID} e pagamento aprovado → `BILL_LINK_LATE`; lança **só se o livre do alvo ≥ valor** (não o restante: a Smart pode já ter reservado o resto); senão, devolve. Um `PAYMENT_TARGET_OVERLAP` no `registerPayment` dessa liquidação tardia (corrida com uma reserva nova) também vira `REFUNDING` (D-45), nunca atenção presa. Prova CMR: Pix vencido aprovado com a Smart reservando o resto → devolução | idem |
| Valor pago diferente | `AMOUNT_UNVERIFIED` existente; nada lança; atenção | "Estamos conferindo seu Pix" |
| Estorno pedido pela equipe | fluxo de estorno da Conta, existente; o estorno **total** devolve a dispensa: `W −= serviceWaivedCents` da cobrança, na mesma transação (I3) | "Pagamento estornado" |
| Devolução recusada pelo MP | atenção `BILL_LINK_REFUND_STUCK` | "Devolução em andamento" |

### 3.9 Prazo da reserva

Hoje o Pix vale 30 min (`payment-charges.service.ts:212`). Alvo: **10 min** (`BILL_LINK_PIX_TTL_MIN`) e **cancelar no provedor** quando o pagador desiste. O mínimo de `date_of_expiration` e o cancelamento de Pix pendente são NÃO MEDIDOS (o cliente MP não tem esse método, §1.2) e são o primeiro item do PK-40. Se o mínimo for 30 min ou não houver cancelamento provado: 30 min e sem "Desistir" na página (D-44).

**"Liberar o Pix do cliente" não depende do PK-40.** Um cliente que gera "Pagar tudo" e muda de ideia (quer pagar no cartão) prenderia a mesa por até 30 min: a Smart em `waiting_pix`, o caixa só recebendo acima do livre, e desconto, divisão e cancelamento recusados com `BILL_LINK_CHARGE_LIVE` (o próprio código já registra esse custo, `payment-charges.service.ts:214-223`). Por isso a equipe com `bill.payment.register` tem **"Liberar o Pix do cliente"**, que solta a reserva **só no MaWall**: a cobrança vai a `CANCELLED` com `settleError = BILL_LINK_CANCELED:STAFF`, os itens reservados voltam a `RELEASED`, a fila vê o saldo de volta (Q35 acaba) e a página do pagador mostra **"O restaurante cancelou este Pix" / "Não pague: se já pagou, o valor entra na conta ou volta para você"**. O QR continua pagável no banco até vencer; um pagamento que aparecer depois segue pela QR7: lança se o livre do alvo ainda couber, senão devolve sozinho (D-45). Com o PK-40 provado, "Liberar" também cancela no provedor. Cenário S228; prova CMR (liberar → registrar em dinheiro → o Pix tardio aprovado → devolução, nenhum lançamento duplo).

### 3.10 Máquinas de estado

**`BillPayLink.status`** (TEXT com CHECK):

| De | Evento | Para | Gatilho |
| --- | --- | --- | --- |
| — | pré-conta impressa ou "Mostrar QR", com a conta pedida e o modo ligado | `ACTIVE` | equipe (`POST /bills/:billId/pay-link`) |
| `ACTIVE` | "Gerar novo QR" | `REVOKED` + novo `ACTIVE` (novo `nonce`) | equipe |
| `ACTIVE` | conta `CLOSED` | `CLOSED` (`closedAt`) | `closeBillWithin` |
| `ACTIVE` | conta `CANCELLED` | `REVOKED` | cancelamento |
| `CLOSED` | `now > closedAt + 2 h` | (derivado) vencido → 404 | leitura |
| `ACTIVE` | `now > createdAt + 24 h` | (derivado) vencido → 404 | leitura |

Fase da conta vista pelo link: `OPEN` → `paused`; `PAYMENT_REQUESTED`/`PARTIALLY_PAID` → `payable`; `PAID` → `paid`; `CLOSED` → `closed`.

**Cobrança do QR** (`PaymentCharge rail = PIX`, `payLinkId` preenchido; fase derivada por `payLinkPhaseOf(row)`): `RESERVED` (PENDING sem `qrText`), `ISSUED` (PENDING com `qrText` e prazo futuro), `CANCELLING` (PENDING com `payLinkCancelRequestedAt`, só depois do PK-40), `PAID` → `SETTLED`, `EXPIRED`, `CANCELLED` (`settleError = BILL_LINK_CANCELED:PAYER` ou `:STAFF`), `HELD` (`AMOUNT_UNVERIFIED`), `LATE` (`settleError` começa por `BILL_LINK_LATE`), `REFUNDING`/`REFUNDED`.

| # | De | Evento | Para | Gatilho | Guarda |
| --- | --- | --- | --- | --- | --- |
| QR1 | — | `POST …/charges` | RESERVED | página | trava da conta; I1, I2, I5; teto por link; `expectedAmountCents` |
| QR2 | RESERVED | fase 2 do Pix (existente) | ISSUED | servidor | fora da transação |
| QR3 | ISSUED | webhook `payment` / consulta / varredura, pago e valor certo | PAID → SETTLED | W, C, V | `registerPayment(settlementActor)` + W + itens + `revision++` |
| QR4 | ISSUED | vence | EXPIRED | C, V | solta reserva e itens; a fila vê o saldo de volta |
| QR5 | ISSUED | "Desistir" (pagador) | CANCELLING → CANCELLED (`BILL_LINK_CANCELED:PAYER`) | página | cancelamento no provedor (só depois do PK-40); provedor diz pago → QR3 |
| QR5b | RESERVED/ISSUED | "Liberar o Pix do cliente" (equipe, `bill.payment.register`) | CANCELLED (`BILL_LINK_CANCELED:STAFF`) | equipe | **só no MaWall, sem PK-40** (§3.9): solta a reserva e os itens; com o PK-40 provado, também cancela no provedor; pago depois → QR7 |
| QR6 | PAID | a conta não comporta | LATE → REFUNDING | S | D-45 |
| QR7 | EXPIRED/CANCELLED | aprovado tardio | LATE → lança (livre do alvo ≥ valor) ou REFUNDING | W, V | guarda nova; `PAYMENT_TARGET_OVERLAP` na liquidação → REFUNDING |
| QR8 | SETTLED | estorno da equipe | REFUNDING → REFUNDED | equipe | existente; o estorno total devolve W (I3) |
| QR9 | qualquer viva | valor pago difere | HELD | W, C, V | existente |

**Corte** (`BillPayLinkTrim.status`): `REQUESTED` → `DONE` | `ABORTED_PAID` | `ABORTED_TIMEOUT` | `ABORTED_REFUSED` (o provedor recusou o cancelamento, inclusive porque a order passou a `at_terminal`) | `ABORTED_RESERVE` (a Smart cancelou, mas o QR1 recusou na hora de reservar: o livre mudou). Toda saída tem destino escrito na Q34: com `ABORTED_*` a entrada volta à cabeça sem Pix. **Reserva de item** (`BillPayLinkClaim.status`): `HELD` → `PAID` | `RELEASED`.

**Página** (`menu/src/conta/phase.ts`, puro, `node --test`):

| Fase | Vem de | Primário (fixo, 56 px) | Secundárias | Consulta |
| --- | --- | --- | --- | --- |
| `loading` | abrir | — (esqueleto da mesma altura, sem brilho) | — | — |
| `gone` | 404 | — | — | nenhuma |
| `paused` | conta `OPEN` | — | Atualizar | 15 s |
| `choose` | `payable`, sem Pix meu | a escolha tocada | Ver itens | 10 s visível |
| `compose:{mode}` | escolha | **Gerar Pix de R$ X** | Voltar | 10 s |
| `on_terminal` | 409 `BILL_LINK_ON_TERMINAL` | **Pagar minha parte no Pix** (só `canTrim`) | Voltar | 5 s |
| `trimming` | 202 | inerte "Tirando da maquininha…" | — | 2 s até 45 s; `ABORTED_RESERVE` → `compose` com o novo A (409 `AMOUNT_CHANGED`) |
| `staff_released` | meu Pix `BILL_LINK_CANCELED:STAFF` | **Ver a conta da mesa** | — | 15 s até vencer (um pagamento tardio vira `late`) |
| `pix` | meu Pix ISSUED | **Copiar código Pix** | Mostrar QR · Já paguei · Desistir | 3 s × 40, depois 6 s |
| `pix_checking` | "Já paguei" | o botão em carregamento | — | uma vez |
| `paid_mine` | meu Pix SETTLED ao vivo | **Ver a conta da mesa** | — | 10 s |
| `table_paid` | conta PAID/CLOSED | — (Nota fiscal, se houver) | — | 30 s até fechar |
| `expired` | meu Pix EXPIRED | **Gerar outro Pix** | Voltar | — |
| `late` / `refunding` / `refunded` | meu Pix LATE/REFUND | — | — | 15 s |
| `held` | meu Pix HELD | — | — | 15 s |
| `blocked` | motivo local (acima do livre, mínimo, item tomado) | desabilitado com motivo embaixo | a ação do motivo | — |

Banda `connection: online | lost` (S168); aba oculta, nenhuma consulta; celebração uma vez por `chargeId`.

**Linha "Conta na Mesa" da equipe** (`web/lib/conta-na-mesa-phase.js`): `off`, `ready`, `live`, `partial`, `paid` ("Liberar mesa" se a regra automática estiver desligada), `attention` (LATE, HELD, devolução travada), `trimming`.

### 3.11 Segurança, privacidade e LGPD

- **Token:** 32 bytes, derivado e não guardado: `token = base64url(HMAC-SHA256(BILL_LINK_TOKEN_SECRET, "bill-link:v1:" + linkId + ":" + nonce))`; no banco só `tokenHash = sha256(token)` (único). O guarda compara só o hash, então girar o segredo nunca derruba um QR já impresso. **Reimprimir** deriva com o segredo atual; se `sha256` não bater com `tokenHash`, deriva com o `_PREVIOUS`; se nenhum bater (o segredo do link já saiu dos dois), gira o `nonce` e o `tokenHash` na mesma transação, como "Gerar novo QR" (o QR antigo para de abrir; auditoria `bill.pay_link.rotated_on_reprint`). Prova CMG: girar o segredo, reimprimir → mesmo token pelo `_PREVIOUS`; girar duas vezes, reimprimir → token novo e o antigo dá 404. "Gerar novo QR" troca o `nonce`. Chaves `BILL_LINK_TOKEN_SECRET` e `_PREVIOUS` no molde do keyring da loja [área, `public-store-token-keyring.ts:23-42`], obrigatórias em produção só com `BILL_PAY_LINK` ligada.
- **Resolução:** `BillPayLinkGuard` copia o `CourierLinkGuard` [área, `api/delivery/courier-link.guard.ts:35-127`]: forma antes do banco; `findUnique({ tokenHash })` sob `runWithSystemScope('bill-pay-link-resolution')` (nova entrada na allowlist, `tenant-context.service.ts:10`); comparação em tempo constante com hash ausente; exige link vivo; `bindBillPayLinkTenant(tenantId, branchId)` com fonte `'bill-link'`; **um 404 só** para inexistente, revogado, vencido, capacidade desligada e filial sem o modo.
- **URL:** `https://<origem da loja>/pedir/c#<token>`; o token no **fragmento** (não chega ao servidor estático nem a log de borda), como o QR da mesa [área, `table-qr-admin.service.ts:122-126`]; a API recebe no caminho (`/public/v1/conta/:token`). ~85 caracteres, QR versão 5 ou 6 (legibilidade a 58 mm: NÃO MEDIDO, PK-29/PK-49).
- **Validade:** enquanto a conta não fecha; depois, só leitura por 2 h; teto de 24 h; "Gerar novo QR" mata o anterior na hora.
- **QR falso:** o QR nasce por conta (nunca adesivo); a página mostra nome, mesa e total iguais ao papel; o papel imprime "Confira: Mesa 12 · R$ 184,90"; Pix dinâmico com o recebedor do MP do restaurante.
- **Quem tem o token pode:** ver itens, total, pago e falta; gerar Pix até o livre; tirar o serviço da própria parte; pedir o corte da própria parte. **Não pode:** ver nome de garçom, de cliente ou de parte, observação, CPF, telefone, cartão; lançar dinheiro; mudar a conta, o desconto ou a divisão da equipe; aumentar o serviço; cancelar a cobrança inteira da Smart.
- **Tetos:** 4 Pix do QR vivos por conta; 30 criações por link; 6 por 10 min por pagador (o `payerKey` é do próprio cliente, então este teto não segura um abuso; quem segura são os de link e o de cortes); **2 cortes por entrada da fila** (`BILL_LINK_TRIM_MAX_PER_ENTRY`, §3.3); leitura 60/min e escrita 10/min por link (contador Redis, falha fechada na escrita, molde [área] `store-customer-account-throttle.guard.ts:33-55`); `@Throttle` por IP 120/min (leitura) e 20/min (escrita); teto global de 100/min por IP (`app.module.ts:87`, valor efetivo NÃO MEDIDO, risco de NAT da casa, S167).
- **`@PublicRoute`:** _"Conta na Mesa: o cliente da mesa, sem conta no sistema, vê a conta e paga a sua parte por Pix. Autorizada pelo BillPayLinkGuard: token opaco de 32 bytes no caminho, só o hash no banco, conferido em tempo constante, com prazo, revogação e o mesmo 404 para todo motivo; tenant e filial vêm da linha do link. Lê só itens, valores e o estado da própria conta, sem dado pessoal. Escreve apenas intenções de Pix (cobrança pendente e reserva de itens) dentro da capacidade da conta; dinheiro só entra pela liquidação conferida no Mercado Pago. Tetos por link, por pagador e por IP."_
- **LGPD:** nada pessoal entra; a página cria uma chave aleatória de 128 bits (`localStorage`, em try/catch) para retomar o próprio Pix; o servidor guarda só `sha256` dela em `payLinkPayerHash`, **zerado** 24 h depois de o link fechar (classe nova em `data-retention/retention-policy.ts`). "Zerar" = sobrescrever com 64 zeros (`'0' × 64`), em `PaymentCharge.payLinkPayerHash` e em `BillPayLinkTrim.payerHash`: o CHECK `(payLinkId IS NULL) = (payLinkPayerHash IS NULL)` recusaria `NULL`, e o de `BillPayLinkTrim` exige 64 hexadecimais; os índices únicos que usam o hash só valem para cobrança `PENDING` e corte `REQUESTED`, que já acabaram. O `retention-policy.spec` prova as duas colunas; sem cookie, sem IP gravado, sem telemetria nova; nenhum suboperador novo; rodapé "Esta página mostra só a conta desta mesa. Não pedimos seus dados." com link para o aviso de privacidade da loja. Se a consulta do MP devolver dados do pagador, o PK-43 prova que a view pública e as tabelas novas não os guardam.

### 3.12 Onde mora a página e as paredes

- **`apps/menu`, terceiro documento `conta.html`, TS sem React, um chunk**, no molde do portal do motoboy [área, `menu/serve.mjs:179-225`, `menu/courier-bundle.test.mjs:11-59`]. O painel (`apps/web`) não serve: entrada de até 165 KiB gzip, autenticação, roteador e a origem dos cookies da equipe.
- **Teto de bytes:** `totalJs: 246_246` soma todo `.js` do `dist` sem folga (`menu/performance-budget.test.mjs:233-238`). Proposta: teto próprio `contaJs ≤ 20 KiB` Brotli e a soma da loja excluindo `conta-*.js` (quem abre a loja nunca baixa a página). **O PK-47 não espera a D-46** (regra 3: o que depende do dono fica no fim): ele nasce com o teto proposto num teste próprio, `apps/menu/conta-bundle.test.mjs`, e só a edição de `performance-budget.test.mjs` (tirar `conta-*.js` da soma) fica para o fim, num commit separado, depois do "sim" da D-46. Até lá o `performance-budget.test.mjs` reprova no ramo quando o chunk existe, como o FREEZE (esperado; nenhum pacote o conserta por conta própria).
- **Congelamento da loja:** a página tem `menu/src/conta/api.ts` próprio e não toca os blocos congelados de `menu/src/api.ts` nem `connectSources()` [área, `menu/payment-rail-freeze.test.mjs:30-40`]; não carrega SDK de provedor (copia e cola e a imagem do QR que a API devolve).
- **Congelamento do trilho do servidor:** os ganchos do §3.6 mexem em `api/payments/**`. Já reprova no ramo (§1.2): D-47 e o repino único do PK-28.
- **Rota:** `serve.mjs` ganha `CONTA_PATH = /^\/pedir\/c\/?$/`, `no-store`, `noindex`, `Referrer-Policy: no-referrer`, `Permissions-Policy: camera=(), microphone=(), payment=(), geolocation=()`; `GET /conta.html` responde 404.
- **Língua:** `menu/src/conta/strings.ts` pt-BR e en-US por `navigator.languages`, troca "PT · EN" no rodapé (D-52); moeda por `Intl.NumberFormat`.

### 3.13 Rotas

| Rota | Autorização | Idempotência | Notas |
| --- | --- | --- | --- |
| `GET /public/v1/conta/:token` | `@PublicRoute` + `BillPayLinkGuard` | — | view sem PII: nome, marca, mesa, itens, serviço, desconto, total, pago, reservado, livre, `equalParts`, partes, `pix: boolean`, `revision`, `serverNow` |
| `POST /public/v1/conta/:token/charges` | idem | `clientRequestId` + I2 | `{ mode, equalParts?, items?, amountCents?, billSplitId?, waiveService, expectedAmountCents, payerKey, trimTerminal? }` |
| `GET /public/v1/conta/:token/charges/:chargeId` | idem + `payerKey` | — | CAS de consulta de 5 s por cobrança |
| `POST /public/v1/conta/:token/charges/:chargeId/cancel` | idem + `payerKey` | http | só depois do PK-40 |
| `POST /bills/:billId/pay-link` / `GET` / `DELETE` | `bill.request_payment` / `bill.view` / `bill.request_payment` | http `bill.pay-link.<ação>` | emitir, ler, girar |
| `POST /bills/:billId/pay-link/charges/:chargeId/release` | `bill.payment.register` | http `bill.pay-link.release` | "Liberar o Pix do cliente" (QR5b, §3.9): só no MaWall agora; no provedor também, depois do PK-40 |

Inventários juntos, mais `EXPECTED_PUBLIC_ROUTES` e o contrato de autenticação de rota.

### 3.14 Migração (`20261017120000_conta_na_mesa`, PK-42)

```sql
CREATE TABLE "BillPayLink" (
  "id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "branchId" TEXT NOT NULL, "billId" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL, "nonce" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "equalParts" INTEGER, "revision" INTEGER NOT NULL DEFAULT 0,
  "createdBy" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL, "revokedAt" TIMESTAMP(3), "revokedBy" TEXT, "closedAt" TIMESTAMP(3),
  CONSTRAINT "BillPayLink_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "BillPayLink_tenantId_branchId_id_key" ON "BillPayLink"("tenantId", "branchId", "id");
CREATE UNIQUE INDEX "BillPayLink_tenantId_branchId_billId_id_key" ON "BillPayLink"("tenantId", "branchId", "billId", "id");
CREATE UNIQUE INDEX "BillPayLink_tokenHash_key" ON "BillPayLink"("tokenHash");
CREATE UNIQUE INDEX "BillPayLink_one_active_per_bill" ON "BillPayLink"("tenantId", "branchId", "billId") WHERE "status" = 'ACTIVE';
-- FK composta para Bill; CHECK status IN ('ACTIVE','REVOKED','CLOSED'); equalParts NULL ou 2..20;
--   tokenHash ~ '^[0-9a-f]{64}$'; char_length(nonce) <= 64
CREATE TABLE "BillPayLinkClaim" (
  "id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "branchId" TEXT NOT NULL, "payLinkId" TEXT NOT NULL,
  "billItemId" TEXT NOT NULL, "paymentChargeId" TEXT NOT NULL, "units" INTEGER NOT NULL,
  "amountCents" INTEGER NOT NULL, "status" TEXT NOT NULL DEFAULT 'HELD',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BillPayLinkClaim_pkey" PRIMARY KEY ("id")
);
-- FKs compostas para BillPayLink, BillItem e PaymentCharge; CHECK units >= 1, amountCents >= 0,
--   status IN ('HELD','PAID','RELEASED'); indice (tenantId, branchId, payLinkId, billItemId, status)
CREATE TABLE "BillPayLinkTrim" (
  "id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "branchId" TEXT NOT NULL, "billId" TEXT NOT NULL, "payLinkId" TEXT NOT NULL,
  "terminalChargeId" TEXT NOT NULL, "queueEntryId" TEXT NOT NULL, "payerHash" TEXT NOT NULL,
  "request" JSONB NOT NULL, "status" TEXT NOT NULL DEFAULT 'REQUESTED',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "resolvedAt" TIMESTAMP(3),
  CONSTRAINT "BillPayLinkTrim_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "BillPayLinkTrim_one_live_per_link" ON "BillPayLinkTrim"("tenantId", "branchId", "payLinkId") WHERE "status" = 'REQUESTED';
-- CHECK status IN ('REQUESTED','DONE','ABORTED_PAID','ABORTED_TIMEOUT','ABORTED_REFUSED','ABORTED_RESERVE');
--   payerHash ~ '^[0-9a-f]{64}$' (a retencao "zera" com 64 zeros, que passa no CHECK)
-- FKs compostas com a conta: (tenantId, branchId, billId, queueEntryId) -> TerminalQueueEntry(tenantId, branchId, billId, id)
--   (a migracao da fila vem antes); (tenantId, branchId, billId, payLinkId) -> BillPayLink(tenantId, branchId, billId, id);
--   (tenantId, branchId, terminalChargeId) -> PaymentCharge(tenantId, branchId, id)
ALTER TABLE "PaymentCharge" ADD COLUMN "payLinkId" TEXT;
ALTER TABLE "PaymentCharge" ADD COLUMN "payLinkPayerHash" TEXT;
ALTER TABLE "PaymentCharge" ADD COLUMN "payLinkMode" TEXT;
ALTER TABLE "PaymentCharge" ADD COLUMN "payLinkClientRequestId" TEXT;
ALTER TABLE "PaymentCharge" ADD COLUMN "payLinkCancelRequestedAt" TIMESTAMP(3);
ALTER TABLE "PaymentCharge" ADD COLUMN "payLinkSyncedAt" TIMESTAMP(3);
ALTER TABLE "PaymentCharge" ADD COLUMN "serviceWaivedCents" INTEGER NOT NULL DEFAULT 0;
-- CHECK payLinkMode NULL ou IN ('ALL','EQUAL','ITEMS','AMOUNT','SPLIT'); serviceWaivedCents >= 0;
--   (payLinkId IS NULL) = (payLinkPayerHash IS NULL); payLinkId NOT NULL => rail = 'PIX' AND billId IS NOT NULL;
--   payLinkMode NOT NULL AND payLinkId IS NULL => payLinkMode = 'EQUAL' AND terminalQueueEntryId IS NOT NULL
--   (a cobranca da fila que cobra uma parte igual, contada pelo payLinkQuote, §3.4)
CREATE UNIQUE INDEX "PaymentCharge_one_live_per_pay_link_payer"
  ON "PaymentCharge"("tenantId", "branchId", "payLinkId", "payLinkPayerHash")
  WHERE "payLinkId" IS NOT NULL AND "status" = 'PENDING'::"PaymentChargeStatus";
CREATE UNIQUE INDEX "PaymentCharge_pay_link_request_key"
  ON "PaymentCharge"("tenantId", "branchId", "payLinkId", "payLinkClientRequestId")
  WHERE "payLinkClientRequestId" IS NOT NULL;
-- FK composta PaymentCharge(tenantId, branchId, billId, payLinkId) -> BillPayLink(tenantId, branchId, billId, id):
--   a cobranca da conta A nunca aponta o link da conta B da mesma filial (prova no INT de indices do PK-42)
ALTER TABLE "Bill" ADD COLUMN "serviceWaivedCents" INTEGER NOT NULL DEFAULT 0;
-- CHECK serviceWaivedCents BETWEEN 0 AND serviceFeeCents (o recalculateBill limita W a F com auditoria, §3.7)
ALTER TABLE "BranchSettings" ADD COLUMN "billPayLinkEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "BranchSettings" ADD COLUMN "billPayLinkServiceWaiver" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "BranchSettings" ADD COLUMN "billPayLinkAutoRefund" BOOLEAN NOT NULL DEFAULT true;
```

`tenant-isolation.contract.json`: as três tabelas em `branchRequired`; relações críticas `BillPayLink.bill`, `BillPayLinkClaim.item`, `.charge`, `BillPayLinkTrim.queueEntry`, `PaymentCharge.payLink`; constraints validadas. Retenção: `Claim` e `Trim` seguem a conta; `payLinkPayerHash` e `BillPayLinkTrim.payerHash` sobrescritos com 64 zeros 24 h depois do fechamento do link (§3.11). O `BillPayLinkTrim.queueEntryId` e o `terminalChargeId` também prendem a conta: `BillPayLinkTrim` ganha `billId` e as FKs `(tenantId, branchId, billId, queueEntryId)` → `TerminalQueueEntry` e `(tenantId, branchId, billId, payLinkId)` → `BillPayLink`; `BillPayLinkClaim.billItemId` é conferido contra a conta do link no serviço, com teste no CMI (o `BillItem` não tem chave com a conta).

### 3.15 Evento, atenção e capacidade

- Evento `payment.bill_link.updated { billId, revision }` (só ids); chaves `["bill", billId, "pay-link"]` e `["bill", "pay-link-live"]`.
- `ATTENTION_KINDS` + `BILL_LINK_LATE`, `BILL_LINK_REFUND_STUCK`; alerta `PAYMENT_BILL_LINK_LATE` com ramo em `inspect`.
- Capacidade nova `BILL_PAY_LINK` (`safeDefault: false`, global) + `billPayLinkEnabled` por filial; exige `PUBLIC_PIX_ONLINE`, como o Pix da equipe [área, `payments.controller.ts:323, 348`].

---

## 4. Mini sem nada a mais (caixa de entrada) e o app do garçom

### 4.1 O desenho

**Promessa:** o garçom com a Mini não abre o MaWall para cobrar. O MaWall acha o pagamento sozinho e alguém no Caixa (ou no painel da mesa) confirma com um toque. Vínculo sem toque só se o dono ligar (D-2f).

**Garçom (Mini + celular com o app do MP):** a mesa 7 pede a conta; ele avisa o caixa ou toca "Pedir a conta" no app do MaWall, se usar (opcional). O caixa imprime a pré-conta. Ele cobra R$ 54,00 no app do MP, como sempre. **Nada se ensina a mais** (D-33): se a descrição do pagamento vier por acaso com o número da mesa, o MaWall aproveita como dica; ninguém pede ao garçom que a digite. Volta sem dizer nada. Cobrou errado: estorna no app do MP; o MaWall avisa no Caixa.

**Caixa:** a seção **"Pagamentos da Mini para vincular"** abre "O que precisa de você", com contador. Cada pagamento aprovado na conta do MP da filial, que não seja cobrança integrada, entra sozinho (até ~10 s depois do aprovado com o Caixa aberto). Cada linha vem com a sugestão ("R$ 54,00 · Visa débito •••• 1234 · 20:41 → **Mesa 7** · conta pedida há 3 min") e **"Vincular à Mesa 7"** (44 px, lugar fixo). Um toque: relê no MP (prova), registra o cartão com comprovante, e a linha da Mesa 7 em "Contas pendentes" rola até R$ 0,00. Dúvidas aparecem explicadas em até 2 linhas. "Não é de conta" grava motivo e continua visível no rodapé "Fora de conta hoje" e no fechamento.

**Painel da mesa:** se a caixa de entrada já tem pagamento sugerido para esta conta, a coluna mostra "Pago na Mini: Visa •••• 1234" com **"Usar"**, sem armar a busca (S199).

**Cliente:** nada muda. **Com a Conta na Mesa, a Mini não protege, só detecta.** O garçom digita o valor no app do MP a partir da pré-conta impressa e não vê o que já entrou pelo QR. O que o MaWall faz para ele cobrar certo (D-55): a pré-conta, quando a filial cobra com a Mini, imprime "Pagou parte pelo QR? Mostre ao garçom o que falta"; a página do QR mostra em destaque "Falta R$ 138,67: cobre só isto na maquininha"; e o app do garçom, se ele usar, mostra o mesmo no topo do checkout. Se ele cobrar só o que falta, a caixa de entrada casa com o **livre atual** (S183). Se cobrar o total do papel (R$ 184,90 depois de R$ 46,23 pelo QR), o cliente paga duas vezes: a linha da caixa de entrada vira `OVER` ("R$ 184,90 é mais que a Mesa 12 · Estorne no app e cobre R$ 138,67 de novo") e, se ninguém resolver, aparece no fechamento do caixa como "Mini sem conta" (S223).

### 4.2 Regra de casamento (`matchCardMachineInbox`, `api/payments/card-machine-inbox-match.ts`, puro)

**Entradas** (todas do banco, sem rede): itens `OPEN` da filial (≤ 12 h); alvos = toda conta em `OPEN | PAYMENT_REQUESTED | PARTIALLY_PAID` com **livre do alvo** > 0 (`livreDoAlvo`, §3.4: reservas da mesma parte e da conta inteira), uma por parte quando há `BillSplit` (função única `api/bills/bill-payment-targets.ts`, espelho de `web/components/billing/payment-balances.ts:17-33` [espec]), cada uma com `requestedAt`, `tableNumber`, `openedAt` e as travas `liveTerminal` e `manualTwin`; `tableHint` (1 a 3 dígitos tirados da descrição do pagamento; a descrição crua **não** é guardada); e as **cobranças Orders vivas da filial** (`rail = TERMINAL`, `terminalProtocol = 'orders'`, não finais ou em vigia de não confirmado), com valor e `dispatchedAt`.

**Passos por item** (valor `a`, aprovado em `t`):
0. **Pode ser da Smart?** Se `a` é igual ao valor de uma cobrança Orders viva ou em vigia da filial e `t ∈ [dispatchedAt − 60 s, agora]`, o item vira `TERMINAL_SUSPECT` e nada mais se decide: nenhuma sugestão, nunca automático. Vale **até o PK-01 provar** que o pagamento da order herda o `external_reference` (`especificacao.md:1213`, NÃO MEDIDO). O motivo: o `alreadyTaken` procura `providerChargeId` (`card-machine-payments.service.ts:435-460`), que a Orders só grava em `processed` (`especificacao.md:232`, `:726`); com o webhook perdido (até 5 min de varredura) ou na vigia, um cartão da Smart passaria por "pagamento da Mini", a conta certa seria descartada no passo 1 (Smart viva) e outra mesa com o mesmo valor viraria o único exato. Quando a cobrança Orders fica final, o item é reavaliado: o `providerChargeId` bate → `GONE` ("Era da Smart"); não bate → segue o casamento normal (S233).
1. Descarta alvo aberto depois de `t + 2 min` e alvo com cobrança Smart viva (a guarda `bills.service.ts:1709-1742` recusaria).
2. Exatos `E = { alvo | livre = a }`; pedidos `R = { e ∈ E | requestedAt ∈ [t − 3 h, t + 10 min] }`.
3. Dica `H` = alvos da mesa `tableHint`.
4. Decisão:

| Situação | `matchKind` | O que a linha oferece | Automático? |
| --- | --- | --- | --- |
| bate com uma cobrança Orders viva (passo 0) | `TERMINAL_SUSPECT` | inerte "Pode ser da Salão 1 · conferindo" | nunca |
| `|R| = 1` e a dica não contradiz | `EXACT_REQUESTED` | **Vincular à Mesa 7** | sim, com D-2f e o §4.3 |
| `|R| ≥ 2` e a dica reduz a 1 | `EXACT_REQUESTED` + `hint` | **Vincular à Mesa 12** | não |
| `|R| ≥ 2` sem dica útil, ou `|R| = 0` e `|E| ≥ 2` | `AMBIGUOUS` | um chip por alvo (até 3) + "Outra conta" | não |
| `|R| = 0` e `|E| = 1`, conta inteira | `EXACT_OPEN` | **Vincular à Mesa 7** ("a conta ainda não foi pedida") | não |
| `|R| = 0` e `|E| = 1`, uma parte | `EXACT_PART` | **Vincular à parte 2** | não |
| outro item `OPEN` do mesmo valor, ±10 min, mesmo único alvo | o mais antigo fica com a sugestão; o novo vira `DUPLICATE_SUSPECT` | novo: "Escolher conta" + "Não é de conta" | não |
| sem exato; o alvo pedido tem `manualTwin` de valor `a` | `MANUAL_TWIN` | **Anexar comprovante** | não |
| sem exato; 2 a 4 itens em 20 min somam o livre de um único alvo pedido | `SUM_GROUP` | **Vincular os 2** | não |
| sem exato; `a <` livre de alvos pedidos | `FITS` | "Cabe na Mesa 7 (faltam R$ 9,00)" + **Vincular R$ 45,00** | não |
| `a >` livre de todos os pedidos | `OVER` | "Estorne no app e cobre de novo" + "Não é de conta" | não |
| nada acima | `NONE` | **Escolher conta** + "Não é de conta" | não |

5. Ordem: `TERMINAL_SUSPECT`, `AMBIGUOUS`, `DUPLICATE_SUSPECT`, `OVER` → `EXACT_REQUESTED` com automático em contagem → demais exatos → `SUM_GROUP` → `MANUAL_TWIN` → `FITS` → `NONE`; no grupo, o mais antigo primeiro.
6. **Recalculado na leitura**, nunca guardado: a sugestão muda sozinha quando a conta muda (Pix do QR, divisão, outra linha vinculada).

### 4.3 Vínculo automático (D-2f, desligado)

Liga em `BranchSettings.miniAutoLink` (Configurações > Recebimento). Um item vincula sozinho só se **todas** valerem: `EXACT_REQUESTED` sem dica e `|E| = 1` na filial inteira; nenhum outro item `OPEN` do mesmo valor em ±15 min; alvo sem cobrança viva e sem `manualTwin`; elegível sem interrupção por `MINI_AUTO_LINK_QUIET_MS = 20000` (a linha mostra o pavio e "Não vincular"); ninguém tocou "Não vincular"; a releitura no MP (`prepareLink`) passa.

Executor: **só jobs**: o `card-machine-inbox.sync` (posto na fila pelo `GET` da tela aberta, §4.5) e a varredura `payment.reconcile` para filiais com `miniAutoLink` e conta pedida. Nenhum `GET` vincula. O automático também recusa todo item `TERMINAL_SUSPECT` (passo 0), até o PK-01. CAS `autoLinkStartedAt IS NULL ∧ status = OPEN ∧ autoLinkHeldBy IS NULL`; chave do kernel `card-machine-auto:{providerPaymentId}`; ator de sistema `'card-machine-auto-link'` no molde de `settlementActor` (`payment-charges.service.ts:1069-1077`, conferido: o caminho de ator de sistema existe; o PK-31 prova que o registro da Mini aceita esse ator); auditoria `payment.card_machine.auto_linked` com a regra e os números que a provaram. **Falhou uma vez: volta ao manual.** Sem caminho limpo no kernel, D-2f cai para "pré-selecionado, um toque" e o PK-31 encolhe.

**Nunca:** vincular sem releitura no MP; vincular valor diferente do pagamento [área, `card-machine-payments.service.ts:144-149`]; um pagamento em duas contas (unicidade do comprovante, `schema.prisma:5170-5171` [área]); esconder um aprovado sem rastro.

### 4.4 Servidor: `CardMachineInboxItem`

| Estado | Como entra | Como sai |
| --- | --- | --- |
| `OPEN` | a sincronização vê pagamento aprovado de cartão, sem `external_reference`, fora de `alreadyTaken`; se bate com uma cobrança Orders viva, entra marcado `terminalSuspectChargeId` (em espera, §4.2 passo 0) | vínculo, anexo, dispensa, sumiço (inclusive "era da Smart"), prazo |
| `LINKED` | `registerLinkedWithin` (toque ou automático) ou `attachReceiptWithin`, **na mesma transação** do comprovante (`linkMode = TAP \| AUTO \| ATTACH`) | não sai; estorno externo depois marca `refundedAfterLinkAt` (S200) |
| `DISMISSED` | "Não é de conta" (`cash_register.manage`, D-30), motivo `NOT_A_BILL \| TIP \| OTHER_BRANCH \| TEST \| OVER_BILL \| OTHER` + nota ≤ 200 | "Desfazer" no mesmo dia → `OPEN` |
| `GONE` | a releitura diz não aprovado, ou outra filial com a mesma conta do MP vinculou primeiro | não sai |
| `EXPIRED` | `approvedAt` passou de 12 h (`card-machine-payments.service.ts:51`) | não sai; aparece no fechamento |

Transições por CAS (`updateMany … WHERE status = 'OPEN'`); toda transição emite `payment.card_machine.inbox_updated { count, revision }` (sem valor nem cartão) e auditoria (`linked`, `auto_linked`, `attached`, `dismissed`, `restored`, `auto_link_held`). Colunas do automático: `autoLinkEligibleAt`, `autoLinkHeldBy`/`autoLinkHeldAt`, `autoLinkStartedAt`, `autoLinkFailedCode`.

### 4.5 Sincronização com o MP (`CardMachineInboxService.syncIfStale`)

| Passo | Regra |
| --- | --- |
| Gatilho | o job `card-machine-inbox.sync` (novo), posto na fila pelo `GET /payments/card-machine/inbox` (Caixa, painel, garçom) sem esperar a resposta (`jobId` por filial e janela de 8 s), e a varredura (5 min) só para filiais com D-2f e conta pedida. O `GET` **só lê** o banco; o job grava e emite `payment.card_machine.inbox_updated`, e a tela relê pelo evento. Prova (PK-30): espião no Prisma, o `GET` não escreve `CardMachineInboxItem`, `CardMachineInboxCursor`, `PaymentCharge` nem `ExternalPaymentRecord` |
| CAS por filial | `UPDATE "CardMachineInboxCursor" SET "syncedAt" = now() WHERE … AND ("syncedAt" IS NULL OR "syncedAt" < now() − 8 s)`; `count = 0` responde do banco. Teto: 7,5 buscas/min por filial |
| Janela | primeira do dia `[agora − 12 h, agora + 2 min]`; depois `[fim da última − 5 min, agora + 2 min]` |
| Paginação | `offset` de 50 em 50 até o fim ou 10 páginas (o cliente hoje pede `limit` fixo, `mercadopago-card-machine.client.ts:203`) |
| Filtro | o crivo da Mini com o valor do próprio pagamento + sem `external_reference` (`card-machine-payments.service.ts:218-224`) + fora de `alreadyTaken` (`:435-460`) + cruzamento com as cobranças Orders vivas da filial (§4.2 passo 0) |
| Gravação | `upsert` por `(tenantId, branchId, provider, providerPaymentId)`; nunca regride item fora de `OPEN` |
| Falha | 401/403 → banda `revoked` (S201); 5xx, 429, corpo ilegível → `stale` (S202); **nunca 500** |
| Expiração | na mesma passada, `OPEN` com mais de 12 h → `EXPIRED` |

`CardMachineInboxCursor`: `tenantId`, `branchId` (único), `syncedAt`, `windowEnd`, `lastErrorCode`, `consecutiveFailures`.

### 4.6 Tela: fase de cada linha (`web/lib/card-machine-inbox.js`, puro)

| Fase | Vem de | Primário (44 px) | Secundárias | `data-mni-tone` |
| --- | --- | --- | --- | --- |
| `suggested` | `EXACT_*` | **Vincular à Mesa 7** | Outra conta | `brand` |
| `autolink` | elegível com D-2f | **Vincular agora** | Não vincular | `brand` + pavio |
| `ambiguous` | `AMBIGUOUS` | inerte "Toque na mesa certa" | chips; Outra conta | `warning` |
| `duplicate` | `DUPLICATE_SUSPECT` | **Escolher conta** | Não é de conta | `warning` |
| `twin` | `MANUAL_TWIN` | **Anexar comprovante** | Outra conta | `brand` |
| `sum` | `SUM_GROUP` (líder; as outras recuadas) | **Vincular os 2** | Separar | `brand` |
| `fits` | `FITS` | **Vincular R$ 45,00** | Outra conta | `neutral` |
| `over` | `OVER` | inerte (manda estornar) | Não é de conta | `danger` |
| `terminal_suspect` | `TERMINAL_SUSPECT` | inerte "Pode ser da Salão 1 · conferindo" | — | `neutral` |
| `none` | `NONE` | **Escolher conta** | Não é de conta | `neutral` |
| `linking` | toque | o primário em `loading` | — | o mesmo |
| `linked` | 201 | "Vinculado à Mesa 7" (segura `--ros-duration-hold`) | Ver conta | `success` |
| `failed` | 409/503 | **Tentar de novo** ou a ação do motivo | Outra conta | `danger` |
| `gone` | `GONE` | — (sai com a frase da S203) | — | `neutral` |

Banda da seção: `fresh` | `stale` | `revoked` | `off` (sem conta do MP: não monta). Cadência `inboxPollDelayMs`: aba visível e (item `OPEN`, conta pedida ou item novo há < 15 min) → 10 s; senão 30 s; oculta → para; nunca abaixo do CAS de 8 s. Celebração única por `celebratedItemIds`.

### 4.7 O bloco no modo Mini (muda a espec §2.2)

`link_suggested` ganha `origin: 'inbox' | 'search'`. Com `inbox`, o bloco **nasce** em `link_suggested` (sem `link_waiting`), com a frase da S199, e "Não é este" volta a `link_waiting` (a busca de hoje). `CardTerminalContext` ganha `miniInbox: { itemId, providerPaymentId, amountCents, approvedAt, cardType, cardBrand, cardLast4, installments, matchKind, targetBillSplitId }[]` (só banco) e `surfacePolicy: { waiterSend: boolean }`.

### 4.8 O app do garçom no celular

O texto novo da espec §4.3 está no §1.6. Passo a passo de quem usa o app:
1. Abre a mesa e lança pedidos como hoje.
2. Toca **"Pedir a conta"**: a folha "Em quantas partes?" com "Inteira" já escolhido (1 toque para seguir, 2 para dividir). A mesa vira "Conta pedida".
3. Com Smart: a pílula diz "Mesa 7 · 2º na Salão 1" e depois "Mesa 7 · na Point do João"; ele vai só com a Smart. Com a Mini: cobra no app do MP.
4. A pílula vira "Mesa 7 paga" (verde, uma vez) quando a conta quita por qualquer meio provado; toque leva à mesa (a conta pode já ter fechado sozinha, §2.17; a mesa fica "Paga · ocupada").
5. Vincular a Mini ele mesmo: "Receber" mostra "Pago na Mini: Visa •••• 1234" e "Usar".
6. Com a Conta na Mesa: o topo do checkout mostra "Falta R$ 138,67 · cobre só isto na Mini" quando algo entrou pelo QR (D-55); e, numa filial sem impressora, "Mostrar QR" abre o palco do QR da conta para ele mostrar à mesa, só para exibir (D-58, S230).

| Elemento | Estado | Texto | Motion |
| --- | --- | --- | --- |
| Pílula | `queued` | **Mesa 7 · 2º na Salão 1** / A Mesa 12 está na maquininha agora | `maq-pill-in` só na criação |
| Pílula | `sent` | **Mesa 7 · na Point do João** / há 0:42 · toque para ver | ponto `maq-breathe` 3× |
| Pílula | `review` | **Mesa 7 espera conferência** / Salão 1 · o caixa confere | anel âmbar 3× |
| Pílula | `paid` | **Mesa 7 paga** / Visa •••• 1234 · toque para ver | `maq-ring` verde + ✓ `maq-draw` (MI-G); some em 2 min |
| Selo da mesa | `requested` / `on-device` / `paid` | "Conta pedida" / "Na Point" / "Paga" | `playOperationalChange` |
| Folha "Em quantas partes?" | aberta | **Em quantas partes?** / O caixa e a maquininha seguem esta conta | `maq-dock-in`; `RollingNumber` |

### 4.9 Rotas

| Rota | Permissão | Idempotência | Notas |
| --- | --- | --- | --- |
| `GET /payments/card-machine/inbox` (nova) | `bill.payment.register` ou `cash_register.view` | — | **só lê**: itens com casamento (o `syncIfStale` vira o job `card-machine-inbox.sync`, posto na fila sem esperar) + `foot` + `connection` + `serverNow`; `@Throttle 30/60s`; nunca 500 |
| `POST /payments/bills/:billId/card-machine-payments` (muda) | `bill.payment.register` | a que existe | baixa o item do mesmo `providerPaymentId` para `LINKED`, na mesma transação |
| `POST /payments/card-machine/inbox/:itemId/attach` (nova) | `bill.payment.register` | domínio `payment.card-machine.attach` | `{ billId, paymentId }`: comprovante para `DEBIT_MACHINE`/`CREDIT_MACHINE` existente, sem estorno, valor e tipo iguais; releitura antes |
| `POST /payments/card-machine/inbox/:itemId/dismiss` (nova) | `cash_register.manage` (D-30) | http | `{ reason, note? }` |
| `POST /payments/card-machine/inbox/:itemId/restore` (nova) | `cash_register.manage` | http | só no mesmo dia |
| `POST /payments/card-machine/inbox/:itemId/stop-auto` (nova) | `bill.payment.register` | http | "Não vincular" |
| `GET /payments/bills/:billId/card-terminal` (muda) | a que existe | — | + `miniInbox`, `surfacePolicy`, `route`, `queue` |
| `POST /payments/bills/:billId/terminal-charges` (muda) | a que existe | a que existe | `surface = WAITER` sem `terminalWaiterPhoneCharge` → 403 `TERMINAL_SURFACE_DISABLED` |

### 4.10 Migração (`20261016130000_mini_caixa_de_entrada`, PK-30)

Tabelas `CardMachineInboxItem` (`id`, `tenantId`, `branchId`, `provider`, `providerPaymentId`, `amountCents`, `approvedAt`, `cardType`, `cardBrand`, `cardLast4`, `installments`, `tableHint`, `status`, `linkMode`, `linkedReceiptId`, `linkedBy`, `linkedAt`, `dismissReason`, `dismissNote`, `dismissedBy`, `dismissedAt`, `refundedAfterLinkAt`, `terminalSuspectChargeId` (FK composta para `PaymentCharge(tenantId, branchId, id)`, §4.2 passo 0), colunas do automático, `firstSeenAt`, `lastSeenAt`, `createdAt`, `updatedAt`; único `(tenantId, branchId, provider, providerPaymentId)`) e `CardMachineInboxCursor`; `BranchSettings.miniAutoLink BOOLEAN NOT NULL DEFAULT false`. FKs compostas com `Branch` e `CardMachineReceipt` (`NOT VALID` + `VALIDATE`); CHECKs de `status`, `dismissReason`, `linkMode`, `tableHint ~ '^[0-9]{1,3}$'`, `char_length(dismissNote) <= 200`; carimbos `TIMESTAMP(3)`. Isolamento: as duas em `branchRequired`. Retenção: classe das duas tabelas (o item segue o comprovante; dispensados ficam até o fechamento do mês). A regra do celular do garçom é `terminalWaiterPhoneCharge`, na migração da fila (§1.3).

---

## 5. Base do SmartApp (fase 2: contrato de backend e perguntas ao MP)

Nenhum código de app agora. O que se faz agora é deixar o servidor pronto para não refazer.

### 5.1 Princípios

1. **Namespace próprio e versionado:** `/terminal-app/v1/*`, DTOs estáveis e documentados, sobre os serviços que existem. O app Android não consome `web/lib/api.ts`.
2. **Mesmo kernel de dinheiro:** toda escrita com `Idempotency-Key` [área, `RequireIdempotency`, `payments.controller.ts:273-274`]; toda cobrança é `PaymentCharge` com a chave `payment-charge:{id}`. **O callback do SDK é dica; a prova é a releitura no MP pelo servidor.**
3. Erros com nome, nunca 500 (espec §6.12).
4. `serverNow` em toda resposta, ETag nas listas, `X-Terminal-App-Version`; versão abaixo da mínima → `426 TERMINAL_APP_UPGRADE_REQUIRED`.
5. Offline só para pedido, nunca para dinheiro (plano fiscal E12).

### 5.2 Sessão (aparelho + operador)

| Rota | Faz | Guarda |
| --- | --- | --- |
| `POST /terminal-app/v1/device-sessions` `{ deviceId, mpUserId, appVersion, pairingCode }` | liga a Smart à filial; `pairingCode` de 6 dígitos (Recebimento, 10 min, uso único); confere `PaymentTerminal` da filial com `family = 'SMART'` e `apiVersion = 'SMARTAPP'`, e que `mpUserId` é a conta do MP da filial | 403 `TERMINAL_APP_ACCOUNT_MISMATCH` (S212); token de aparelho `terminal-app:device`, 30 dias, revogável |
| `GET /terminal-app/v1/operators` | nomes e iniciais de quem opera (sem e-mail) | token de aparelho |
| `POST /terminal-app/v1/operator-sessions` `{ userId, pin }` | garçom entra com PIN (D-35); token de 12 h com a **interseção** das permissões dele e da lista do app (`table.view`, `order.create`, `bill.view`, `bill.request_payment`, `bill.payment.register`, `document.print_bill`); grava a posse do aparelho (`holderUserId` = o garçom, `holdKind = TERMINAL_APP`), que vence a do Caixa enquanto a sessão vive | bloqueio por tentativas (molde `auth/account-lockout.ts` [área]) |
| `DELETE /terminal-app/v1/operator-sessions/current` | troca de garçom no mesmo aparelho | — |

### 5.3 Operação

| Rota | Reusa | Notas |
| --- | --- | --- |
| `GET /terminal-app/v1/queue` | a fila do aparelho da sessão (`TerminalQueueEntry` em `APP_READY` e as `WAITING_TURN` atrás dela) | a próxima mesa chega ao app pela **mesma** fila: a entrada vira `APP_READY` no despacho (Q38), sem POST; ETag; vem também em `/changes` |
| `GET /terminal-app/v1/tables` | mesas + sessão + conta | `bill: { id, status, totalCents, remainingCents, requestedAt, parts }`, `liveCharge`, `queue`, `mine` |
| `POST /terminal-app/v1/tables/:tableId/sessions` | abrir sessão | idempotente |
| `GET /terminal-app/v1/catalog?since=<revision>` | categorias, produtos, modificadores | ETag; guarda para trabalhar sem rede |
| `POST /terminal-app/v1/orders` | `POST /orders` | `clientOrderId` = chave; pode sair da fila offline |
| `GET /terminal-app/v1/bills/:billId` | conta | `targets` da função única `bill-payment-targets.ts` |
| `POST /terminal-app/v1/bills/:billId/request-payment` | `requestPayment` + o gancho da fila | `{ parts? }` |
| `POST /terminal-app/v1/bills/:billId/splits` | `split` | iguais, por pessoa, por item |
| `GET /terminal-app/v1/bills/:billId/print/:kind` (`pre-bill`, `final-bill`, `nfce`) | `GET /documents/bills/:billId/pre-bill` (`documents.controller.ts:47`) | `{ smartTags (100-4096), lines, qr? }`: o **mesmo** `point-print-prebill.ts` do PK-24; texto com tags ou bitmap (P7) |

### 5.4 Pagamento pelo SDK no aparelho

```
1. POST /terminal-app/v1/bills/:billId/device-payments
   { billSplitId?, amountCents, kind?: 'debit'|'credit'|'pix'|null, clientAttemptId, queueEntryId? }
   -> 201 { chargeId, description: "MW-<chargeId sem hifens>", externalReference: chargeId,
            amount: "54.00", expiresAt, view: TerminalChargeView }
   (PaymentCharge rail=TERMINAL, terminalProtocol='sdk', terminalSurface='TERMINAL_APP',
    terminalDeviceId = o aparelho da sessao; uma viva por alvo e por aparelho)
2. O app chama launchPaymentFlow(amount, description, external_reference = chargeId).
3. POST /terminal-app/v1/device-payments/:chargeId/result
   { outcome: 'approved'|'declined'|'canceled'|'error', paymentReference?, paymentMethod?,
     paymentInstallments?, paymentLastFourDigits?, paymentBrandName?, tipAmount?, sdkRaw? (sem PII) }
   -> o servidor RELE GET /v1/payments/{paymentReference} e confere collector da filial, live_mode,
      BRL, approved/accredited, valor igual, external_reference = chargeId (ou description, se o
      external_reference nao propagar: P3), tip = 0. Passou: PAID -> SETTLED pela chave
      payment-charge:{id}. Nao passou: a fase diz por que.
4. Sem resultado (app fechou): ao voltar, o app lista GET /terminal-app/v1/device-payments?state=open
   e chama getPaymentStatus(description); a varredura procura por external_reference (espec §6.7).
```

Fases: as da espec §2.1 com o retrato do SDK (`RESERVED` → `ON_DEVICE` quando o app avisa `launched` → `PAID`/`SETTLED`, `DECLINED`, `CANCELLED:TERMINAL`, `EXPIRED:UNCONFIRMED` com vigia de 30 min, `REVIEW` quando o app diz aprovado e o MP não mostra, S215). Com `queueEntryId`, a cobrança nasce com `terminalQueueEntryId`, a entrada passa de `APP_READY` a `CHARGING` e o desfecho volta à fila por `onChargeFinal`, como na Orders (Q10-Q13). Gorjeta `tipAmount > 0` → `AMOUNT_HELD` até o dono decidir (D-32). Avisos ao app: `GET /terminal-app/v1/changes?since=<cursor>` (consulta longa até 25 s ou a cada 5 s); socket só se o MP aceitar a biblioteca (P15); sem Firebase.

### 5.5 O que fazemos agora para o SmartApp reaproveitar

| Agora | Onde | Reaproveita |
| --- | --- | --- |
| Emendar o PK-04 antes do 1º commit: `terminalProtocol IN ('orders','sdk')`, `terminalSurface` + `'TERMINAL_APP'`, `apiVersion` + `'SMARTAPP'`, índices com `IN ('orders','sdk')` (D-34) | PK-04 | sem `DROP` bloqueante depois |
| Função única de alvos no servidor | PK-30 | `targets` do app |
| Renderizador único da pré-conta em texto com tags | PK-24 | `print/:kind` |
| `terminalDescription(charge)` única, sem PII, ≤ 150 | PK-03/PK-07 | a `description` que o SDK exige |
| `convergeTerminalOrder` atrás de uma porta por protocolo (`TerminalProtocolReader`: `orders` agora) | PK-07 | `sdk` entra como segundo leitor |
| `TerminalChargeView` com `phase` e vocabulário de motivo | PK-07/PK-10 | o app mostra os mesmos estados |
| A fila por aparelho e o roteamento de mesa, com o estado `APP_READY` e o desvio do despachante para `apiVersion = SMARTAPP` (Q38, sem POST) já no PK-22; `holdKind` com `TERMINAL_APP` e a recusa `TERMINAL_APP_SESSION_LIVE` no PK-23 | PK-22/PK-23 | o app recebe "a próxima mesa" por `GET /terminal-app/v1/queue` e paga por `device-payments` com `queueEntryId`; a posse vem da sessão de operador (`holdKind = TERMINAL_APP`), e o Caixa só muda a posse de aparelho sem sessão viva (§1.8). Sem isso, o despachante faria POST de order num aparelho que talvez não aceite Orders (P11) e haveria duas fontes de "quem está com a Smart" |
| A caixa de entrada da Mini | PK-30 | Smart em modo avulso e qualquer cobrança fora do MaWall caem nela (S198) |
| O documento do contrato | PK-35 | a conversa com o MP |

### 5.6 Perguntas ao Mercado Pago (mensagem do dono, T9)

Primeiro P1, P3, P4, P14, P2 (as que mudam o desenho):

| # | Pergunta |
| --- | --- |
| P1 | Um ISV que atende vários restaurantes pode distribuir o SmartApp para as contas dos clientes? Mini App na loja do terminal ou Main App por serial? Há contrato, custo ou repasse? |
| P2 | Quanto leva a homologação de cada versão? Há caminho rápido para correção urgente? |
| P3 | `launchPaymentFlow` cria uma order na API de Orders? O pagamento herda o `external_reference`? Dá para buscar por `external_reference` em `/v1/payments/search`? |
| P4 | Como se cobra Pix pelo SDK (valor de `paymentMethod`, o QR na tela, o callback)? |
| P5 | Dá para desligar a gorjeta (`tipAmount`) no fluxo? |
| P6 | Vários `launchPaymentFlow` em sequência para dividir a conta: há limite ou intervalo? |
| P7 | A impressora interna aceita texto com tags (`{b}`, `{qr}`) pelo SDK, ou só bitmap? |
| P8 | Ionic aparece como opção de Mini App, mas WebView é proibida: qual vale? Kotlin com Compose é aceito? |
| P9 | Com `OAUTH_ENABLED`, como o app obtém a autorização do restaurante? Serve a conta já vinculada ao MaWall por OAuth? |
| P10 | Como Main App, o restaurante ainda vende avulso no app do MP no mesmo aparelho? |
| P11 | Um aparelho com o SmartApp pode receber orders da API (modo PDV) ao mesmo tempo? Dividem a fila? |
| P12 | Estorno pelo SDK ou só pela API de pagamentos? |
| P13 | Como pedir o terminal de desenvolvimento e o SmartPOS em sandbox? Há custo? |
| P14 | O que a tela da Smart mostra numa order da API de Orders: só o valor, ou também a `description`? |
| P15 | Há restrição de bibliotecas de rede (WebSocket, OkHttp) ou de domínio no aparelho? |
| P16 | O app pode forçar versão mínima, ou cada versão passa pela instalação do MP? |

---

## 6. Cenários novos (S84-S236)

### 6.0 Convenções e de-para

Convenções da espec §3: **L1** em negrito ≤ 40 caracteres, L2 ≤ 44 (a medida real a 360 e 390 px é aceite do PK-21, do PK-49 e da página); motion pelas letras do §7.9 (A-M da espec); háptica entre parênteses só no celular do autor; no Caixa (computador) não há háptica. A catraca `apps/web/src/lib/card-terminal-scenario-coverage.contract.test.mjs` (nasce no PK-07) cobra cada id cujo pacote dono tem arquivo em `docs/design/maquininha/pacotes-concluidos/` (um `PK-xx.json` por pacote, §8.1).

**Provas novas.** Fila: API **QM** `terminal-queue/terminal-queue-machine.spec.ts`, **TQL** `terminal-queue-lifecycle.integration.spec.ts`, **TQR** `terminal-queue-routing.integration.spec.ts`, **TQP** `terminal-queue-print.integration.spec.ts`, **PRN** `point-print-prebill.spec.ts`; web **QB** `terminal-queue-board.test.mjs`, **CQ** `cash-terminal-queue.behavior.test.mjs`. Conta na Mesa: API **CMM** `bill-pay-link/pay-link-money.spec.ts`, **CMI** `bill-pay-link.integration.spec.ts`, **CMR** `bill-pay-link-race.integration.spec.ts`, **CMT** `bill-pay-link-trim.integration.spec.ts`, **CMG** `bill-pay-link.guard.spec.ts`, **CMC** `bill-pay-link-public.controller.spec.ts`; página **CNP** `menu/src/conta/phase.test.ts`, **CNV** `view.test.ts`, **CNM** `motion-contract.test.ts`; equipe **CMW** `conta-na-mesa-surfaces.behavior.test.mjs`. Mini: API **INB** `card-machine-inbox-match.spec.ts`, **INBI** `card-machine-inbox.integration.spec.ts`, **AUTO** `card-machine-auto-link.integration.spec.ts`, **SURFP** `terminal-surface-policy.integration.spec.ts`; web **INBW** `card-machine-inbox.test.mjs`, **INBB** `mini-inbox.behavior.test.mjs`, **WPILL** `waiter-live-pill.behavior.test.mjs`. Integrador: API **TAR** `table-auto-release.integration.spec.ts`, **ESC** `printing/escpos.spec.ts` (existe). SmartApp: **TAPP** `terminal-app-contract.spec.ts` (só na fase 2). As da espec (ADP, MAQ, RES, TOL, TOR, TOV, CTX, WH, MINI, PH, CTC, CTM, SURF, MOT, WTR) continuam.

**De-para dos ids das áreas:** fila S84-S136 = igual; Conta na Mesa S120-S159 → **S137-S176** (+17); Mini, garçom e SmartApp S160-S199 → **S177-S216** (+17); integrador S217-S222; revisão independente S223-S236.

### 6.1 Fila: vínculo, roteamento e gatilho (dono: PK-23, salvo indicação)

| # | Gatilho | O sistema faz | Tela (L1 / L2) | Motion | Prova |
| --- | --- | --- | --- | --- | --- |
| S84 | Caixa põe a Salão 1 com João | `holder { userId }`; solta a Smart anterior dele; entrada `PRINT_ONLY` da ficha do turno | **Salão 1 agora está com João** / A ficha do turno saiu na maquininha | W → R | TQR [S84]; CQ [S84] |
| S85 | Mesa do João pede a conta, regra ligada | Q1 com rota `TABLE_WAITER`, respiro 15 s | **Mesa 12 sai em 0:15 · Salão 1** / Toque Dividir para mandar em partes | N (sem voo) + O | TQR [S85]; QB [S85] |
| S86 | O garçom gravado na mesa não tem Smart | resolução cai em `TABLE_AREA` | **Mesa 12 vai para a Varanda 1** / Mandada para a Point do setor da mesa | J no chip | TQR [S86]; RES [S86] |
| S87 | Nenhuma Smart serve a mesa | entrada com `terminalId` nulo na bandeja | **Mesa 12 está sem maquininha** / Escolha uma Point para mandar a conta | T em âmbar | TQR [S87]; CQ [S87] |
| S88 | Regra desligada (padrão) | nenhuma entrada; a linha oferece mandar | **Mesa 12 pediu a conta** / Mande para a Salão 1 quando quiser | linha chega (`data-operational-change`) | TQR [S88]; SURF [S88] |
| S89 | Caixa pede a conta pela barra | `request-and-queue`: `requestPayment` + Q2 (`source = CASH`, 5 s com "Desfazer") | **Mesa 12 na fila da Salão 1 · 1º** / Ela imprime a pré-conta e cobra | N (com voo) | TQR [S89]; CQ [S89] |
| S90 | "Pedir a conta em 3" | `requestPayment` → `split(EQUAL, 3)` → 3 entradas contíguas | **Mesa 12 em 3 partes · R$ 184,90** / R$ 61,64 + 2 x R$ 61,63, uma por vez | N, 3 linhas em fila (`--ros-stagger`) | TQR [S90]; QB [S90] |
| S91 | Conta sem mesa (balcão, retirada, entrega) | nunca enfileira | (nada) | — | TQR [S91] |
| S92 | Pedido de conta por engano, no respiro | "Segurar" → Q29 | **Mesa 12 segurada** / Nada foi para a maquininha | T | TQL [S92]; CQ [S92] (dono PK-22) |
| S93 | A posse de João passa para a Salão 2 com mesas dele na fila | Q27: as WAITING_TURN seguem a posse; a CHARGING fica | **Mesa 7 foi para a Salão 2** / Acompanha a Point que está com João | V | TQR [S93] |
| S94 | Pedir a conta recusado (rascunho, produção pendente) | o erro de `requestPayment` volta sob o botão; nada entra | **Mesa 12 tem pedido em rascunho** / Envie ou descarte o pedido antes | I | TQR [S94]; CQ [S94] |

### 6.2 Fila: despacho (dono: PK-22, salvo indicação)

| # | Gatilho | O sistema faz | Tela (L1 / L2) | Motion | Prova |
| --- | --- | --- | --- | --- | --- |
| S95 | Duas mesas para a mesma Smart | a 2ª espera atrás da 1ª | **Mesa 7 é a 2ª na Salão 1** / Sai sozinha quando a Mesa 12 terminar | N | TQL [S95]; QB [S95] |
| S96 | Despacho com pré-conta | Q3 → PRINTING → Q5 → Q9 | **Imprimindo a pré-conta na Salão 1** / Mesa 12 · R$ 184,90 · depois a cobrança | Q + R | TQP [S96]; PRN [S96] (dono PK-24) |
| S97 | A impressão não pega em 20 s | Q6 | **A Salão 1 não imprimiu** / Seguimos com a cobrança sem a pré-conta | R em âmbar | TQP [S97] (PK-24) |
| S98 | A impressão falha (`failed`/`403`) | Q7: `printCapability = DISABLED` | **A Salão 1 não imprime pela API** / Peça ao Mercado Pago para liberar | — | TQP [S98]; ADP [S98] (PK-24) |
| S99 | Smart Pro (sem impressora) | pula PRINTING | **Mesa 12 enviada para a Pro 1** / A Pro não imprime: leve a pré-conta | — | TQP [S99] (PK-24) |
| S100 | Mesa paga, há outra **mesa** na fila | Q10; o papel da Mesa 7 sai em 4 s; o valor dela, 25 s depois (Q5b) | **Mesa 12 paga · agora a Mesa 7** / Pré-conta já; o valor vai em 0:25 | C → X → Q | TQL [S100]; CQ [S100] |
| S101 | Parte 1 de 3 paga | a parte 2 vira cabeça na frente das outras mesas | **Parte 1 de 3 paga** / A parte 2 (R$ 61,63) sai em 0:04 | C → X | TQL [S101]; QB [S101] |
| S102 | Garçom cancela na Smart (pula) | Q13; volta com a ficha "MESA 12" (`printDue = TABLE_SLIP`) | **Mesa 12 pulada na Salão 1** / Volta ao fim da fila em 1:30 | S | TQL [S102]; WH [S102] |
| S103 | Pulada pela 2ª vez | Q13 → PARKED (`SKIPPED_TWICE`) | **Mesa 12 pulada 2 vezes** / Reenvie ou troque de maquininha | T | TQL [S103] |
| S104 | Garçom pula uma parte | a parte vai ao fim; a próxima da mesma mesa sai antes | **Parte 2 de 3 pulada** / A parte 3 sai agora; a 2 volta depois | S | TQL [S104] |
| S105 | Recusado na fila | Q11 | **Recusado · a Salão 1 cobra de novo** / Peça outro cartão ao cliente | D → A curto | TQL [S105] |
| S106 | Terceira recusa seguida | Q12 | **Mesa 12: 3 recusas seguidas** / A fila andou; cobre por outro meio | D + T | TQL [S106] |
| S107 | A order vence na Smart (`PT15M`) | Q17 | **Mesa 12 venceu na Salão 1** / Reenvie quando o garçom estiver lá | F + T | TQL [S107] |
| S108 | Envio não confirmado em 90 s | Q18 | **Envio da Mesa 12 não confirmado** / Se aparecer na Salão 1, cancele lá | F + T | TQL [S108] |
| S109 | Conferência na fila | Q19: raia pausada | **Salão 1 pausada: conferir Mesa 12** / Pergunte ao garçom se aprovou | G + U | TQL [S109]; CQ [S109] |
| S110 | Smart ocupada fora do MaWall | Q8/Q21; 6 tentativas → `busy_external` | **Salão 1 tem cobrança de fora** / Finalize ou cancele nela; tentamos de novo | U | TQL [S110] |
| S111 | Smart sai do modo integrado com fila | Q22 + Q27; mesas de garçom com "Trocar todas" | **Salão 1 saiu do modo integrado** / 3 mesas esperando · troque de maquininha | U em perigo | TQR [S111] (PK-23) |
| S112 | Caixa: "Mandar agora" | Q28 | **Mesa 7 é a próxima na Salão 1** / Sai assim que a atual terminar | Q (FLIP ao topo) | TQL [S112] |
| S113 | Caixa: "Pular" a da vez | Q14 (Smart: 202; Pro: instrução da espec S45) | **Pulando a Mesa 12 na Salão 1…** / Aguarde a maquininha confirmar | E → S | TQL [S113] |
| S114 | Caixa troca de Smart uma mesa na fila | Q30, `sortKey` mantido | **Mesa 7 foi para a Salão 2 · 1º** / Entrou na fila pela hora do pedido | V | TQL [S114] |
| S115 | Troca com a cobrança viva; o cliente paga antes | Q15 → Q10 | **O cliente pagou antes da troca** / Visa •••• 1234 · aut. 123456 | C′ | TQL [S115] |
| S116 | Caixa: "Tirar da fila" | Q32/Q16 | **Mesa 7 saiu da fila** / A conta continua pedida no Caixa | Y | TQL [S116] |
| S117 | Mesa esperando há 45 min | Q26 | **Mesa 7 esperou 45 min na fila** / Confira se a mesa ainda está lá | T | TQL [S117] |
| S118 | Irmã do setor livre há 2 min | rota de setor: Q27 sozinho; rota de garçom: sugestão | **Varanda 2 está livre** / Mande a Mesa 7 para ela agora | V | TQR [S118] (PK-23) |
| S119 | Cobrança na mão numa Smart com fila | permitida (`CHOSEN`), a fila espera | **Salão 1 tem 2 mesas na fila** / Cobrar aqui passa na frente delas | chip em aviso | CTX [S119]; CTC [S119] (PK-23; o CTC entra no PK-12) |

### 6.3 Fila: a conta muda com parte na fila (dono: PK-23)

| # | Gatilho | O sistema faz | Tela (L1 / L2) | Motion | Prova |
| --- | --- | --- | --- | --- | --- |
| S120 | Pagamento por outro meio quita o alvo | Q23 na mesma transação do registro | **Mesa 7 saiu da fila: já está paga** / Recebida no caixa · nada foi enviado | Y | TQR [S120] |
| S121 | Item novo na conta pedida (`allowNewOrdersAfterBillRequested` ligada) | o valor fica vivo até o despacho | **Mesa 7 agora é R$ 96,00** / O valor vai certo quando chegar a vez | `RollingNumber` | TQR [S121]; QB [S121] |
| S122 | Item novo com a cobrança na Smart | a regra desligada já recusa [área, `orders.service.ts:3372`]; ligada, a guarda da espec S67 recusa | **Cancele a cobrança na Salão 1** / Depois lance o item novo | — | TQR [S122] |
| S123 | Retomar consumo com a mesa na fila | Q24; com PRINTING/CHARGING, 409 | **A Mesa 12 está na Salão 1 agora** / Cancele lá antes de reabrir a conta | — | TQR [S123] |
| S124 | Dividir com a conta inteira na fila | Q25 | **Mesa 12 agora em 2 partes** / As duas ficam no mesmo lugar da fila | N (a linha se parte em 2) | TQR [S124] |
| S125 | Dividir com a Smart cobrando ou imprimindo | CHARGING: `BILL_SPLIT_ACTIVE_CHARGE` (já existe, `bills.service.ts:1311-1326`); PRINTING: 409 `TERMINAL_QUEUE_IN_FLIGHT` (novo) | **Há cobrança na Salão 1 nesta conta** / Cancele lá antes de dividir | — | TQR [S125] |
| S126 | A conta mudou entre imprimir e cobrar | reimprime uma vez | **A conta mudou: reimprimindo** / Mesa 12 · agora R$ 196,90 | R | TQP [S126] (PK-24) |
| S127 | O Pix do QR paga uma parte que está na fila | o alvo cai: Q4/Q23; com a order viva, vale o corte (§3.3) | **Parte paga pelo Pix na mesa** / Saiu da fila da Salão 1 | Y | TQR [S127] |

### 6.4 Fila: retomada, plataforma e celular opcional

| # | Gatilho | O sistema faz | Tela (L1 / L2) | Motion | Prova |
| --- | --- | --- | --- | --- | --- |
| S128 | F5 no Caixa | o quadro monta pronto | **Salão 1 · Mesa 12 na maquininha** / Retomado · 2 na fila | H | CQ [S128] (PK-17) |
| S129 | Dois caixas pulam a mesma mesa | CAS; o 2º recebe 409 `QUEUE_STALE` | **Já foi pulada por Ana** / A fila foi atualizada | troca no lugar | TQL [S129]; CQ [S129] (PK-22) |
| S130 | O servidor cai no meio da impressão | o relógio retoma pelo `printActionId`; sem id, repete o POST com a mesma chave | (invisível) | — | TQP [S130] (PK-24) |
| S131 | Fechamento do caixa | regra (ligada) solta as posses; entradas de garçom re-rotam ao setor | **Turno encerrado: Points soltas** / As mesas seguem pela Point do setor | W ao contrário | TQR [S131] (PK-23) |
| S132 | Garçom com o app (opcional), mesa na fila | pílula `queued`; sem CTA de cobrar (D-16) | **Mesa 7 · 2º na Salão 1** / A Mesa 12 está na maquininha agora | `maq-pill-in` | SURF [S132]; WPILL [S132] (PK-33) |
| S133 | Movimento reduzido no Caixa | sem FLIP, sem voo; respiro e pavio viram texto | (textos iguais) | Silêncio | MOT [S133]; CQ [S133] (PK-17) |
| S134 | Leitor de tela | uma região `aria-live="polite"` por quadro | (fala) "Mesa 7 entrou na fila da Salão 1, em segundo." | — | CQ [S134] (PK-17) |
| S135 | Maquininha virtual | a raia ganha "Pular na maquininha" e, só no dublê, "Imprimiu"/"Não imprimiu" | chip: **Virtual** · teste | o real | TQL [S135]; CQ [S135] (PK-22) |
| S136 | Painel: "Imprimir pré-conta na Salão 1" | entrada `PRINT_ONLY` na vez dela | **Pré-conta na fila da Salão 1** / Sai na vez dela · 2º na fila | R | TQP [S136] (PK-24) |

### 6.5 Conta na Mesa (S137-S176)

| # | Gatilho | O sistema faz | Tela (L1 / L2) | Motion | Prova (dono) |
| --- | --- | --- | --- | --- | --- |
| S137 | Cliente abre o QR; conta pedida, nada pago | guarda resolve o hash; view sem PII | **Cantina Brasa · Mesa 12** / Total R$ 184,90 · nada pago ainda | CP-A | CMG [S137]; CMC [S137]; CNV [S137] (PK-44) |
| S138 | "Pagar tudo" | QR1 com `ALL`, G = A; QR2 emite (10 min) | **Pix de R$ 184,90 pronto** / Copie o código e pague no app do banco | CP-B → CP-D | CMI [S138]; CNP [S138] (PK-43) |
| S139 | Pix aprovado e quitou | webhook → `settleIfPaid` → `registerPayment(settlementActor)`; conta PAID; fechamento automático da conta em 20 s, a nota é pedida (§2.17) | **Mesa paga. Obrigado!** / Pode ir quando quiser | CP-G → CP-I | CMI [S139]; CNP [S139] (PK-43) |
| S140 | "Dividir igual", 4 pessoas (o primeiro) | grava `equalParts = 4`; G = R$ 46,23 (R$ 184,90 em 4: o centavo cai nas primeiras partes, como no `allocateCents`) | **Sua parte: R$ 46,23** / Parte 1 de 4 · a mesa dividiu em 4 | CP-C | CMM [S140]; CMI [S140] (PK-41) |
| S141 | Segundo celular com N = 4 e 1 parte paga | view traz `equalParts` e `equalPaidParts` | **A mesa dividiu em 4** / 1 de 4 pagas · sua parte R$ 46,23 | CP-H | CMI [S141]; CNV [S141] (PK-43) |
| S142 | Mudar N depois de uma parte paga ou viva | `409 BILL_LINK_DIVISION_LOCKED` | **A divisão já começou** / Pague uma parte ou escolha outro valor | CP-J | CMM [S142]; CMI [S142] (PK-41) |
| S143 | "Pagar meus itens", 2 itens | `ITEMS`; reserva `HELD` por unidade | **Seus itens: R$ 57,20** / 2 itens · serviço 10% incluído | CP-C | CMM [S143]; CMI [S143] (PK-41) |
| S144 | Item já reservado por outro Pix vivo | item desabilitado com cadeado | **Este item está sendo pago** / Alguém da mesa gerou um Pix com ele | CP-J | CNV [S144]; CMI [S144] (PK-43) |
| S145 | Dois celulares tocam o mesmo item | trava da conta; o 2º recebe `409 CLAIM_TAKEN` | **Alguém pegou este item agora** / Sua seleção foi atualizada | CP-J | CMR [S145] (PK-43) |
| S146 | "Outro valor" acima do livre ou abaixo de R$ 1,00 | bloqueio local e no servidor | **Acima do que falta (R$ 130,90)** / Digite até R$ 130,90 | CP-J | CNP [S146]; CMM [S146] (PK-41) |
| S147 | Cliente desmarca o serviço | w = f; cobra `G − w`, reserva G; W só na liquidação | **Sem serviço: R$ 52,00** / O serviço é opcional · o garçom vê o ajuste | CP-C | CMM [S147]; CMI [S147] (PK-41) |
| S148 | A conta foi retomada (`OPEN`) com o link aberto | fase `paused`; Pix vivo continua valendo | **A mesa pediu mais itens** / A conta volta quando o garçom fechar | CP-J | CMI [S148]; CNP [S148] (PK-43) |
| S149 | Smart viva **da fila** cobre todo o livre | `409 BILL_LINK_ON_TERMINAL { canTrim: true }` | **A conta está na maquininha** / Quer pagar a sua parte no Pix? | CP-J | CMT [S149]; CNP [S149] (PK-46) |
| S150 | "Pagar minha parte no Pix" (order em `created`) | consulta a order (`created`) → `BillPayLinkTrim` + `pendingAction = TRIM` → cancel sem `at_terminal` 202 → `canceled` → numa transação: Pix do pagador (QR1) + Q34; a Smart imprime a ficha do corte e o despachante manda o livre a ela | página: **Tirando R$ 46,23 da maquininha…** / Não pague na maquininha ainda → CP-D; Caixa: **Mesa 12: maquininha atualizada** / R$ 138,67 · R$ 46,23 em Pix do cliente | CP-F; E → A na Smart; CE-B | CMT [S150] (dublê: consulta `created`, cancel, Q34, ficha `TRIM_SLIP`, nova order com o livre, índice por aparelho respeitado) (PK-46) |
| S151 | O cartão passou antes do corte | `processed` vence; Trim `ABORTED_PAID`; nenhum Pix | **A mesa pagou na maquininha** / Nada foi cobrado no seu Pix | CP-I | CMT [S151] (PK-46) |
| S152 | Order em `at_terminal` (Smart ou Pro), ou corte sem desfecho em 45 s | `canTrim: false` ou `ABORTED_TIMEOUT` | **A maquininha está cobrando agora** / Espere terminar ou peça ao garçom | CP-J | CMT [S152] (PK-46) |
| S153 | Pix vence sem pagar | QR4; a fila vê o saldo de volta (Q35 acaba) | **Seu Pix venceu** / Gere outro quando quiser pagar | CP-E | CMI [S153]; CNP [S153] (PK-43) |
| S154 | "Desistir deste Pix" (depois do PK-40) | QR5 | **Pix cancelado** / Nada foi cobrado · escolha de novo | CP-E | CMI [S154] (PK-43) |
| S155 | Desistiu, mas o banco já tinha pago | o provedor recusa o cancelamento; a convergência acha pago → QR3 | **Seu Pix já tinha sido pago** / R$ 46,23 entrou na conta da mesa | CP-G sem voo | CMR [S155] (PK-43) |
| S156 | F5 ou voltar à página com Pix vivo | a chave do pagador acha a cobrança; sem animação | **Seu Pix de R$ 46,23 continua** / Vence em 7:12 · copie o código de novo | CP-K | CNP [S156]; CMI [S156] (PK-43) |
| S157 | Outro celular, sem a chave, vê um Pix alheio vivo | view mostra a reserva sem dono | **R$ 46,23 aguardando outro Pix** / Você pode pagar o restante | CP-H | CNV [S157] (PK-47) |
| S158 | Dois "Pagar tudo" ao mesmo tempo | o 1º reserva todo o livre; o 2º recebe `409 AMOUNT_CHANGED { amountCents: 0 }` e cai em `blocked` | **R$ 184,90 já estão num Pix da mesa** / Espere ele pagar ou vencer | CP-J | CMR [S158] (PK-43) |
| S159 | Alguém paga enquanto eu olho | `revision` muda; a barra ganha um segmento | **Alguém pagou R$ 46,23 por Pix** / Faltam R$ 138,67 | CP-H | CNP [S159]; CNM [S159] (PK-47) |
| S160 | Quitou pelo QR com "fechar a conta sozinha" desligada (`autoCloseBillOnPaid = false`) | conta PAID; a equipe fecha | **Mesa 12 paga pelo QR** / Feche a conta para a nota sair | CE-C | CMW [S160] (PK-48) |
| S161 | Pix aprovado depois de a conta fechar ou quitar | QR6/QR7; devolução automática (D-45); alerta | página: **Seu Pix chegou depois** / Vamos devolver R$ 46,23 em instantes; Caixa: **Pix depois do fechamento · Mesa 12** / R$ 46,23 · devolução automática pedida | CP-J; CE-D | CMI [S161]; spec de alerta (PK-45) |
| S162 | Devolução confirmada | `RefundIntent` concluído | **Devolvido: R$ 46,23** / O valor volta pelo seu banco | CP-G (selo neutro) | CMI [S162] (PK-43) |
| S163 | Devolução recusada | atenção `BILL_LINK_REFUND_STUCK` | página: **Devolução em andamento** / O restaurante foi avisado; Caixa: **Devolução travada · Mesa 12** / R$ 46,23 · resolva no Recebimento | CE-D | CMI [S163] (PK-45) |
| S164 | Valor pago diferente | QR9 | **Estamos conferindo seu Pix** / O restaurante confere antes de baixar | CP-F parado | CMI [S164] (PK-43) |
| S165 | Token inexistente, revogado, vencido, 2 h depois de fechar | 404 único, mesmo corpo e tempo | **Este link não está ativo** / Peça ao garçom o QR da conta | CP-L | CMG [S165] (PK-44) |
| S166 | Equipe toca "Gerar novo QR" | `REVOKED` + novo `ACTIVE`; Pix vivos continuam | **Novo QR gerado** / O QR antigo parou de abrir | CE-A | CMI [S166]; CMW [S166] (PK-45) |
| S167 | Teto por link/pagador/IP, ou 4 Pix vivos | 429 com `Retry-After`, ou `409 BILL_LINK_TOO_MANY_LIVE` | **Muitas tentativas agora** / Espere um minuto e tente de novo | CP-J | CMC [S167] (Redis fora: escrita 503, leitura passa) (PK-44) |
| S168 | O celular perde a internet | `connection: lost`; consulta pausa | **Sem internet neste celular** / Seu Pix continua valendo no banco | linha em aviso | CNP [S168] (PK-47) |
| S169 | Pix indisponível (MP desconectado, `PUBLIC_PIX_ONLINE` falsa, filial sem o modo) | view `pix: false`; só leitura | **Pagamento pelo QR indisponível** / Pague com o garçom na maquininha | — | CMC [S169]; CNV [S169] (PK-44) |
| S170 | Filial sem pagamento parcial | só `ALL` | **Esta casa recebe a conta inteira** / Para dividir, fale com o garçom | — | CMM [S170]; CNV [S170] (PK-41) |
| S171 | A equipe dividiu (`BillSplit`) | só `SPLIT`, partes sem nome | **Escolha a sua parte** / A conta foi dividida pelo garçom | CP-B | CMI [S171] (PK-43) |
| S172 | Equipe tenta desconto, dividir, cancelar item reservado ou cancelar a conta com Pix do QR vivo | `409 BILL_LINK_CHARGE_LIVE` (a divisão já recusa com `BILL_SPLIT_ACTIVE_CHARGE`, traduzido) | **Há Pix do QR aguardando** / Desconto só depois que ele pagar ou vencer | I | CMR [S172] (os quatro caminhos) (PK-43) |
| S173 | Caixa registra dinheiro com Pix do QR vivo | dentro do livre: passa (sem `PIX_CHARGE_ACTIVE`); acima: `PAYMENT_TARGET_OVERLAP` traduzido | **R$ 46,23 estão num Pix do cliente** / Receba até R$ 138,67 ou espere o Pix | CE-B | CMR [S173], com `BillSplit`: Pix do QR vivo na parte 1 + dinheiro na parte 1 → recusa; dinheiro na parte 2 → passa (`livreDoAlvo`) (PK-43) |
| S174 | Alguém pagou pelo QR (o aviso) | `payment.bill_link.updated { billId, revision }` | **Mesa 12: R$ 46,23 pagos por Pix** / Faltam R$ 138,67 · 1 de 4 partes | CE-B | CMW [S174]; CMI [S174] (PK-48) |
| S175 | Duplo toque, duas abas, webhook repetido ou ausente | `clientRequestId` + I2; chave `payment-charge:{id}`; consulta e varredura | (nada novo) | um voo só | CMR [S175] (PK-43) |
| S176 | Movimento reduzido, leitor de tela, inglês, modo leve | estados finais iguais; `aria-live`; en-US pela língua do aparelho | en-US: **Cantina Brasa · Table 12** / Total R$184.90 · nothing paid yet | silêncio | CNM [S176]; CNP [S176] (PK-47) |

### 6.6 Mini, garçom e SmartApp (S177-S216)

| # | Gatilho | O sistema faz | Tela (L1 / L2) | Motion | Prova (dono) |
| --- | --- | --- | --- | --- | --- |
| S177 | Mini aprovada, Mesa 7 pedida, único exato | sync cria `OPEN`; `EXACT_REQUESTED`; toque → `prepareLink` + kernel + item `LINKED` na mesma transação | **Mesa 7 · R$ 54,00 na Mini** / Visa débito •••• 1234 às 20:41 → **Vinculado à Mesa 7** / A conta da Mesa 7 está quitada | MI-A → MI-B → MI-C | INB [S177]; INBI [S177]; INBB [S177] (PK-30) |
| S178 | Igual, com D-2f ligado | o executor vincula aos 20 s | **Vincula sozinho na Mesa 7** / Em 0:20 · toque Não vincular se errado | MI-A → MI-E → MI-C sem toque | AUTO [S178]; INBB [S178] (PK-31) |
| S179 | "Não vincular" durante os 20 s | grava `autoLinkHeldBy`; vira `suggested` | **Vínculo automático parado** / Confira e toque Vincular quando quiser | pavio sai (`maq-recede`) | AUTO [S179] (PK-31) |
| S180 | Ninguém com o Caixa aberto, D-2f ligado | a varredura sincroniza e vincula; a linha nasce `LINKED` | **Vinculado sozinho às 20:44** / Mesa 7 · Visa •••• 1234 | H | AUTO [S180] (PK-31) |
| S181 | Conta dividida em 3, três cartões | cada item `EXACT_PART`; nenhum automático | **Parte 2 de 3 da Mesa 7** / Visa •••• 1234 · R$ 28,33 | MI-B no chip da parte | INB [S181]; INBI [S181] (PK-30) |
| S182 | Dois cartões somam a conta pedida | `SUM_GROUP`; dois vínculos em sequência | **Os 2 cartões somam a Mesa 7** / R$ 45,00 + R$ 40,00 = R$ 85,00 | colchete `maq-draw`; MI-C duas vezes em fila | INB [S182]; INBB [S182] (PK-30) |
| S183 | Pix do QR pagou R$ 30,00; a Mini cobrou R$ 24,00 antes de o Pix liquidar | primeiro `FITS`; o Pix liquida; vira `EXACT_REQUESTED` | **Agora fecha a Mesa 7: R$ 24,00** / O Pix pagou R$ 30,00; a Mini paga o resto | troca no lugar | INB [S183]; INBI [S183] (PK-30) |
| S184 | O caixa já anotou "Débito na maquininha" R$ 54,00 sem vínculo | `MANUAL_TWIN`; "Anexar comprovante" sem dinheiro novo | **Mesa 7 já tem R$ 54,00 no débito** / Anexe este comprovante ao registro | MI-B ligando a linha ao pagamento | INB [S184]; INBI [S184] (PK-30) |
| S185 | Valor menor que a única conta pedida | `FITS`; vincula o valor do pagamento (`allowPartialPayments`) | **Cabe na Mesa 7 (faltam R$ 9,00)** / Vincular registra R$ 45,00 nesta conta | restante rola | INB [S185]; INBI [S185] (PK-30) |
| S186 | "Pedir a conta em 3" pelo celular | partes iguais + conta pedida; cartões casam por parte | **Conta da Mesa 7 pedida em 3** / R$ 28,34 + 2 x R$ 28,33 · o caixa acompanha | folha `maq-dock-in`; `RollingNumber` (`confirm`) | WTR [S186]; INBI [S186] (PK-33) |
| S187 | Um cartão, duas contas pedidas com o mesmo livre | `AMBIGUOUS`; chips | **Mesa 7 ou Mesa 12?** / Confira com o garçom qual mesa cobrou | MI-D | INB [S187]; INBB [S187] (PK-30) |
| S188 | Dois cartões iguais, duas contas iguais | os dois `AMBIGUOUS`; vincular um tira o alvo do outro | **R$ 54,00 serve em 2 contas** / Toque na mesa que o garçom cobrou | troca no lugar | INB [S188]; INBI [S188] (PK-30) |
| S189 | Dois cartões iguais em 4 min, uma conta | o antigo `suggested`; o novo `DUPLICATE_SUSPECT`; nenhum automático | **Mesmo valor cobrado duas vezes?** / Se repetiu, estorne um no app do MP | anel âmbar 3× (só no novo) | INB [S189]; AUTO [S189] (PK-31) |
| S190 | Pagamento sem nenhuma conta possível | `NONE` | **Não casa com nenhuma conta aberta** / Escolha a conta ou toque Não é de conta | linha neutra | INB [S190]; INBB [S190] (PK-30) |
| S191 | Cartão acima de toda conta pedida | `OVER` | **R$ 59,00 é mais que a Mesa 7** / Estorne no app e cobre R$ 54,00 de novo | crachá em perigo, sem tremor | INB [S191]; INBB [S191] (PK-30) |
| S192 | "Não é de conta" com motivo | `DISMISSED`; rodapé e fechamento | **Marcado como fora de conta** / Aparece no fechamento do caixa | MI-F | INBI [S192]; INBB [S192] (PK-30) |
| S193 | "Desfazer" no mesmo dia | `DISMISSED` → `OPEN`, auditado | **Voltou para vincular** / Fora de conta desfeito por Ana | `maq-rise` | INBI [S193] (PK-30) |
| S194 | Duas telas vinculam o mesmo pagamento | uma ganha; a outra recebe 409 `ALREADY_LINKED` e relê | **Ana já vinculou à Mesa 7** / Nada foi registrado duas vezes | troca para `linked` sem MI-C | INBI [S194]; MINI [S75] (PK-30) |
| S195 | Item aberto há 30 min | atenção `CARD_MACHINE_UNLINKED` + alerta (resolve sozinho no `inspect`) | **2 pagamentos da Mini sem conta** / Há 34 min · vincule antes de fechar | ponto respira 3× | INBI [S195]; spec de alerta (PK-31) |
| S196 | Passou de 12 h sem vínculo | `EXPIRED` | **Passou do prazo para vincular** / Registre sem vínculo ou chame o gerente | E neutro | INBI [S196] (PK-30) |
| S197 | Cobrança integrada (Pix online; Smart Orders) | Pix online: excluída por `external_reference` e `alreadyTaken`. Smart Orders: **depende do PK-01** (se o pagamento herda o `external_reference`, NÃO MEDIDO); até a prova, o passo 0 do §4.2 (`TERMINAL_SUSPECT`, S233) | (não aparece; ou "Pode ser da Salão 1") | — | INB [S197]; INBI [S197] (PK-30; a parte da Orders fecha só com o recibo do PK-01) |
| S198 | Smart em modo avulso (plano B, espec S79) cobrou | entra como pagamento da Mini | **Mesa 7 · R$ 54,00 na Mini** / Visa débito •••• 1234 às 20:41 | MI-A | INBI [S198] (PK-30) |
| S199 | Painel da mesa abre e a caixa de entrada já tem o pagamento | `CardTerminalContext.miniInbox`; bloco nasce em `link_suggested` (`origin: inbox`) | **Pago na Mini: Visa •••• 1234** / Aprovado às 20:41 · confira e toque Usar | K (achou) sem armar | CTX [S199]; CTM [S199]; SURF [S199] (PK-12) |
| S200 | Estorno no app do MP depois do vínculo | `refundedAfterLinkAt` + atenção; nenhum estorno automático na conta. Onde o webhook de pagamento estornado da Mini cai hoje: NÃO MEDIDO | **Estornado no app depois do vínculo** / O gerente estorna também na conta | G (`warning` só no Caixa) | INBI [S200]; WH [S200] (PK-31) |
| S201 | Conta do MP desconectada | sync 401/403; banda `revoked` | **Mercado Pago desconectado** / Chame o gerente para reconectar | I | INBI [S201]; INBB [S201] (PK-30) |
| S202 | MP fora do ar na sync | banda `stale` | **Sem resposta do Mercado Pago** / A lista volta a se atualizar sozinha | linha de estado em aviso | INBI [S202]; INBB [S202] (PK-30) |
| S203 | Releitura no vínculo diz estornado | `GONE`; nada registrado | **Este pagamento foi estornado** / Ele saiu da lista; nada foi registrado | E neutro | INBI [S203]; MINI (PK-30) |
| S204 | Mesma conta do MP em duas filiais | a outra filial marca `GONE` | **Vinculado em outra filial** / Ele saiu desta lista | E neutro | INBI [S204] (PK-30) |
| S205 | Dica "12" na descrição desfaz a dúvida | `EXACT_REQUESTED` + `hint`; nunca automático | **Mesa 12 · R$ 54,00 na Mini** / O garçom escreveu 12 na cobrança | MI-B | INB [S205]; INBI [S205] (PK-30; NÃO MEDIDO se a descrição chega: T5) |
| S206 | Fechar o caixa com itens abertos ou fora de conta | aviso no fechamento, sem trava (D-31) | **3 pagamentos da Mini sem conta** / R$ 162,00 · vincule ou feche assim | — | `cash-registers.service.spec` [S206]; INBB [S206] (PK-19) |
| S207 | Regra `terminalWaiterPhoneCharge` desligada (padrão) | o checkout não monta o CTA da Smart; `surface = WAITER` → 403 | **A cobrança na Smart sai pelo caixa** / Peça ao caixa ou ligue a regra da filial | I (`error`) | SURFP [S207]; WTR [S207] (PK-33) |
| S208 | Regra ligada | o fluxo da espec §4.3 volta inteiro, em `hand` | (os textos da espec §3) | A-M | WTR [S208]; SURF [S35] (PK-33) |
| S209 | O caixa mandou a Mesa 7 do João; ela está na Smart | pílula `sent` (minhas mesas) | **Mesa 7 · na Point do João** / há 0:42 · toque para ver | `maq-pill-in`; ponto 3× | WPILL [S209]; CTX [S209] (PK-33) |
| S210 | Mesa do garçom quitada (Smart, Mini, Pix) | pílula `paid` por 2 min; selo "Paga" | **Mesa 7 paga** / Visa •••• 1234 · toque para ver | MI-G; sem háptica | WPILL [S210] (PK-33) |
| S211 | Garçom abre "Receber" e a caixa de entrada já achou | sugestão no bloco e ponto no azulejo de cartão | **Pago na Mini: Visa •••• 1234** / Aprovado às 20:41 · confira e toque Usar | K sem armar (`confirm` ao vincular, `success` no aprovado) | WTR [S211]; CTM [S199] (PK-33) |
| S212 | Smart logada em outra conta do MP | `device-sessions` → 403 `TERMINAL_APP_ACCOUNT_MISMATCH` | **Esta Point é de outra conta** / Entre com a conta do restaurante | (nativo) | TAPP [S212] (PK-SA) |
| S213 | SDK aprovado e o callback chega | `result` → releitura → SETTLED | **Aprovado** / Visa •••• 1234 · aut. 123456 | (nativo) | TAPP [S213] (PK-SA) |
| S214 | O app fecha antes do callback | ao voltar, `getPaymentStatus(description)`; o servidor procura por `external_reference` | **Conferindo o último pagamento** / Não cobre de novo ainda | (nativo) | TAPP [S214] (PK-SA) |
| S215 | App diz aprovado e o MP não mostra | `REVIEW` (espec §3.5) | **Ainda não achamos o pagamento** / Confira de novo ou toque Não aprovou | (nativo) | TAPP [S215] (PK-SA) |
| S216 | Pedido lançado sem rede | fila do aparelho com `clientOrderId`; dinheiro nunca entra nela | **Pedido guardado no aparelho** / Sai sozinho quando a rede voltar | (nativo) | TAPP [S216] (PK-SA) |

### 6.7 Cenários do integrador (S217-S222) e da revisão independente (S223-S236)

| # | Gatilho | O sistema faz | Tela (L1 / L2) | Motion | Prova (dono) |
| --- | --- | --- | --- | --- | --- |
| S217 | A mesa dividiu em 4 pelo QR; 1 pagou por Pix; a conta está na fila da Salão 1 | o despachante cobra `min(livre, parte igual)` = R$ 46,23 e grava `payLinkMode = EQUAL` na cobrança; quitada, cria a próxima entrada contígua (Q36). Um 2º celular com a Smart viva vê `left = 2` (a parte da Smart conta) | Caixa: **Mesa 12 · parte igual 2 de 4** / R$ 46,23 na Salão 1 · a próxima sai sozinha | N (a linha nova entra atrás) | TQL [S217] (com a Smart viva e um 2º pagador no QR); CMM [S217] (a contagem de partes iguais inclui a cobrança da fila); CMI [S217] (PK-46) |
| S218 | A cabeça da fila tem livre 0 porque um Pix do cliente está vivo | Q35: espera 15 s e tenta de novo; não cancela | **Mesa 12 espera o Pix do cliente** / A Salão 1 cobra o resto se ele não pagar | ponto respira 3× e fica aceso | TQL [S218]; QB [S218] (PK-22) |
| S219 | Conta quitada com `autoCloseBillOnPaid` ligada | 20 s depois, `BillsService.close` com o ator de sistema; `bill.closed`; nota fiscal pedida; a sessão continua aberta | Mesa: **Mesa 12 paga · conta fechada** / A nota sai sozinha · toque Liberar mesa | o selo "Paga" no ladrilho (`playOperationalChange`); a mesa não fica livre | TAR [S219] (`bill.closed` uma vez; a sessão segue `OPEN`) (PK-25) |
| S220 | Quitou, regra ligada, mas entrou item novo ou cobrança viva nos 20 s | desiste sem efeito | **Mesa 12 tem item novo** / A conta continua aberta | — | TAR [S220] (PK-25) |
| S221 | Cliente pede o corte e a cobrança na Smart é **na mão** (não da fila) | `canTrim: false` | **A maquininha está cobrando agora** / Espere terminar ou peça ao garçom | CP-J | CMT [S221] (PK-46) |
| S222 | Pré-conta com QR na térmica do caixa (sem Smart, ou na Pro) | `GS ( k` no ESC/POS, com "Confira: Mesa 12 · R$ 184,90" | (papel) | — | ESC [S222]; CMI [S222] (PK-29) |
| S223 | Mini cobra o total depois de um Pix do QR (R$ 46,23 pagos pelo QR; o garçom cobra os R$ 184,90 do papel) | caixa de entrada: `OVER` contra o livre (R$ 138,67); nada é vinculado; sem resolução, aparece no fechamento como "Mini sem conta" (D-31). O cliente pagou duas vezes: a Mini **detecta**, não protege (§4.1, D-55) | **R$ 184,90 é mais que a Mesa 12** / Estorne no app e cobre R$ 138,67 de novo | crachá em perigo, sem tremor | INB [S223]; INBI [S223] (PK-30) |
| S224 | Cliente da mesa anterior paga a order da próxima (o valor da Mesa 7 chegou com o garçom ainda na Mesa 12) | o MaWall prova e lança na Mesa 7 (não tem como saber). Por 10 min, o cartão pago da raia oferece "Foi a mesa errada": estorno da cobrança pelo fluxo de estorno da Conta (o cartão recebe de volta), a Mesa 7 volta a dever e reentra na fila, e a Mesa 12 é mandada de novo | Caixa: **Estornar e cobrar a Mesa 12?** / A Mesa 7 volta a dever e entra na fila | E em âmbar no cartão; V | TQL [S224] (no fim, o razão das duas contas certo e nenhum lançamento duplo) (PK-22) |
| S225 | Próxima **mesa** na mesma Smart | Q10 → pré-conta da Mesa 7 em 4 s → Q5b (`table_gap`, 25 s) → cobrança; com `terminalNextTableManual`, fase `ready` até "Mandar agora" | **Mesa 7: pré-conta impressa** / O valor vai para a Salão 1 em 0:25 | anel `tq-grace` | TQL [S225]; TQP [S225]; QB [S225] (PK-22; impressão PK-24) |
| S226 | Pix do QR vence depois de a Smart cobrar o resto | Q10 com restante > 0 → Q37 (nova entrada espera o vencimento) → sem reserva e com saldo → PARKED `PARTIAL_LEFT` | **Mesa 12: sobrou R$ 46,23** / O Pix do cliente venceu · reenvie à Salão 1 | T | TQL [S226]; CMT [S226] (PK-46) |
| S227 | Corte pedido e Pix abandonado; um 3º corte na mesma entrada | o saldo segue a S226; o 3º corte → `canTrim: false` (`BILL_LINK_TRIM_MAX_PER_ENTRY = 2`) | página: **Já tiramos 2 vezes da maquininha** / Pague na maquininha ou fale com o garçom | CP-J | CMT [S227] (PK-46) |
| S228 | Equipe toca "Liberar o Pix do cliente" | QR5b: `CANCELLED` (`BILL_LINK_CANCELED:STAFF`) só no MaWall; reserva e itens soltos; a Q35 acaba; Pix pago depois → QR7 (lança se couber, senão devolve) | Caixa: **Pix do cliente liberado** / A mesa pode pagar de outro jeito; página: **O restaurante cancelou este Pix** / Se já pagou, o valor volta ou entra na conta | CE-A neutro; CP-E | CMR [S228] (liberar → dinheiro → Pix tardio aprovado → devolução) (PK-43; rota no PK-45) |
| S229 | Vale-refeição (ou outro meio sem lançamento) pago na fila | PAID com `POST_BLOCKED` → Q10b → PARKED `MONEY_HELD`; a raia anda; com a D-20, `voucher_card` lança `VOUCHER` e isto não acontece | **Mesa 12 pagou com vale-refeição** / Abra a conta: o gerente lança o pagamento | T em âmbar | TQL [S229]; MAQ [S60] (PK-22) |
| S230 | Filial sem impressora (T6), com a Conta na Mesa | o QR só existe em "Mostrar QR": tablet do caixa virado para a mesa ou o app do garçom (D-58); o bloco Conta na Mesa de Recebimento avisa ao ligar | Recebimento: **Sem impressora, o QR aparece na tela** / Mostre no tablet ou no celular do garçom | CE-E | CMW [S230] (PK-48); WTR [S230] (PK-33) |
| S231 | Mesa aberta pelo caixa, que segura a Smart do balcão | `waiterId` vazio (quem abriu não é garçom); a posse `SELF` nunca alimenta `TABLE_WAITER`; a rota cai no setor | **Mesa 12 vai para a Varanda 1** / Mandada para a Point do setor da mesa | J no chip | TQR [S231]; RES [S231] (PK-23) |
| S232 | Corte pedido com o cliente já na tela da Smart | a consulta acha `at_terminal` → `canTrim: false`, nenhum cancelamento enviado; virou `at_terminal` depois da consulta → o MP recusa → `ABORTED_REFUSED` | **A maquininha está cobrando agora** / Espere terminar ou peça ao garçom | CP-J | CMT [S232] (dublê com `at_terminal`; os dois ramos) (PK-46) |
| S233 | Cartão da Smart aparece na busca da Mini antes do `processed` | `TERMINAL_SUSPECT` (§4.2 passo 0): nada sugere, nada vincula sozinho; com a order final, `GONE` ("Era da Smart") ou casamento normal | **Pode ser da Salão 1 · R$ 54,00** / Conferindo antes de sugerir uma mesa | linha neutra | INBI [S233]; AUTO [S233] (o automático recusa; outra mesa de mesmo valor não é vinculada) (PK-30; PK-31) |
| S234 | O cancelamento do corte chega depois dos 45 s, ou o QR1 recusa na hora | Q34 lê o corte: `ABORTED_TIMEOUT` → a entrada volta à cabeça sem Pix; `REQUESTED` com QR1 recusado → `ABORTED_RESERVE`, a página recebe 409 `AMOUNT_CHANGED` com o novo A | página: **O valor da sua parte mudou** / Confira e gere o Pix de novo | CP-J | CMT [S234] (os dois ramos; a fila nunca fica sem regra) (PK-46) |
| S235 | `autoReleaseTableAfterPaidMin` ligada; a liberação encontra pedido em rascunho ou produção pendente | `TableSessionsService.close` com ator de sistema recusa (`table-sessions.service.ts:698-738`); desiste sem efeito; a mesa fica "Paga · ocupada" | **Mesa 12 ainda tem itens na cozinha** / A mesa fica aberta até sair tudo | — | TAR [S235] (os dois motivos, cada um com o seu texto) (PK-25) |
| S236 | Barra "Pedir a conta": "1" e Enter, Enter no pico | o Enter só escolhe com o código **exato** da mesa; com a Mesa 1 escolhida, o envio fica 5 s com "Desfazer" (Q2 → Q32 sem recado) | **Mesa 1 vai para a Salão 1** / Toque Desfazer se não era esta | O (anel de 5 s) | CQ [S236] (PK-17B) |

### 6.8 Cenários antigos que mudam ou caem

| Cenário | Situação | O que muda |
| --- | --- | --- |
| S01, S02 | ajustado | Valem em `hand`. Pela fila: sem chip de tipo, o cliente escolhe na Smart (D-20), prazo `PT15M` (S107) |
| S03 | ajustado | Com `autoCloseBillOnPaid`, "Fechar conta" some do slot 20 s depois do pago (a conta fechou sozinha, S219) e fica **"Liberar mesa"**; com `autoReleaseTableAfterPaidMin`, a mesa se libera sozinha N min depois (S235). O retorno é no próprio slot, sem toast (PK-14) |
| S04 | ajustado | Na mão continua; pela fila a próxima parte sai sozinha (S101) |
| S08 | ajustado | `FREE_SIBLING` só em `hand`; em `route` a mesa entra na fila (S95) ou a irmã do setor é sugerida (S118) |
| S09 | ajustado | Empate e "escolher grava a posse" só em `hand` |
| S10 | ajustado | Em `route`, Smart ocupada pelo MaWall = fila (S95); em `hand`, continua 409 `TERMINAL_BUSY` (+ `busy.kind = 'PRINTING'`) |
| S19 | ajustado | Só Pix **da equipe** no mesmo alvo bloqueia; o Pix do QR não (S173) |
| S35 | ajustado | Garçom só com a regra D-16 (S208) |
| S36 | ajustado | A pílula segue as minhas mesas e a fila (S132, S209, S210) |
| S56, S63 | ajustado | Aparecem nas bandejas e raias do quadro do Caixa, não na faixa que saiu |
| S60 | ajustado | Na fila, só com a D-20: `qr`/`account_money` lançam `PIX_ONLINE` e `voucher_card` lança `VOUCHER`. Meio que continuar sem lançamento: a entrada vai para Paradas (`MONEY_HELD`, S229), nunca some como DONE |
| S67 | ajustado | A guarda cobre também Pix do QR vivo (S172) e entrada em PRINTING |
| S71 | ajustado | Ganha a origem `inbox` (S199) |
| S79 | ajustado | O pagamento avulso também cai na caixa de entrada (S198) |
| Nenhum | cai | Nenhum cenário antigo sai; os que valiam só para o celular do garçom passam a valer com a regra D-16 |

**`docs/design/maquininha/cenarios.json`** nasce no PK-07 já com S01-S236 (nenhum outro pacote o edita, §8.1), cada um com o dono indicado nas tabelas (o da primeira prova da linha, salvo indicação); S212-S216 com dono `PK-SA`, que não ganha arquivo em `pacotes-concluidos/` até a fase 2.

---

## 7. Motion e telas novas (sobre a espec §7)

### 7.1 Regras que valem para todas as superfícies novas

- Movimento Brasa v2 (espec §7.1-§7.2): **Trânsito** (o dinheiro anda pelo caminho real: conta → Smart quando o MaWall manda; Smart, Mini ou celular do cliente → conta quando o dinheiro entra) e **Fôlego** (espera humana respira três vezes e para).
- Animação só por evento visto ao vivo, atrás de um atributo de batida por folha: `data-maq-beat` (bloco), `data-tq-beat` (quadro), `data-mni-beat` (caixa de entrada), `data-cm-beat` (página pública). Reidratar, F5, refetch e aba oculta fazem **rebase** (estado final sem caminho).
- Só `transform`/`opacity` (exceção: `stroke-dashoffset` em SVG pequeno, 1 ou 3 vezes); nenhum `infinite` além do `ds-spin` do `Button`; nada de `height` animado, gradiente ou `backdrop-filter`; `will-change` só durante a batida; `@media (prefers-reduced-motion: reduce)` no fim de cada folha.
- Tokens `--ros-*` no painel; `--store-*` na página pública (as leis da loja: 4 durações, 3 curvas, `menu/src/shop-tokens.css:233-256` [área]). Nenhum token novo além dos cinco do PK-08.
- Alvos de 44 px literais (`min-block-size: 44px`), primário de 48 px no celular e 56 px na página pública; avisos em até 2 linhas a 360-390 px; **sem toast** (MOT reprova `toast` importado nas folhas e componentes novos); `@container` no lugar de `@media` de largura.
- O FLIP é o da casa (`web/ui/flip.ts`, teto 8, `flip.ts:29`), com raiz no `.tq-board` (uma linha pode voar entre raias e bandejas).

### 7.2 Caixa com fila: o quadro "Na maquininha agora"

`web/components/cash/terminal-queue/TerminalQueueBoard.tsx` (lazy, parte `cardTerminal`), montado no `CashCenter.tsx` acima de `.cash-exceptions`. Folha `terminal-queue.css` com apelidos `--tq-*` que só apontam para `--ros-*`.

```
.tq-board (container-type: inline-size; container-name: tqboard)
├ .tq-board-head   "Na maquininha agora" · contadores · [Pedir a conta] [Maquininhas do turno]
├ .tq-request      barra "Pedir a conta" (recolhida em botão abaixo de 40rem)
├ .tq-tray[data-kind="parked"]     "Paradas (2)": cartões âmbar, ação primária no próprio cartão
├ .tq-tray[data-kind="unrouted"]   "Sem maquininha (1)": primário "Escolher Point"
├ .tq-tray[data-kind="qr"]         "Pelo QR (1)": Pix tardio, conferindo, devolução travada (Conta na Mesa)
└ .tq-lanes (grid; ordem fixa da configuração)
  └ .tq-lane[data-lane-state][data-tq-tone][data-flip-root]
    ├ .tq-lane-head: .maq-glyph 40×54 | apelido + chip "com João · Varanda" | "3 na fila" (RollingNumber) | menu ⋯
    ├ .tq-lane-now  (altura fixa --tq-now-h): CardTerminalLive layout="row" | .tq-printing | "Livre"
    └ ol.tq-queue
      └ li.tq-entry[data-flip-id=<entryId>]  (min-block-size 3.25rem)
        ├ .tq-pos    "2" (ou o anel do respiro)       ├ .tq-what  "Mesa 7 · parte 2 de 3"
        ├ .tq-amount "R$ 88,00" (tabular, rolante)    ├ .tq-age   "há 3 min" (<time>, relógio de 1 Hz)
        └ .tq-more   botão 44×44 → Mandar agora · Trocar de maquininha ▸ · Pular · Tirar da fila
.tq-live (aria-live="polite", visualmente oculto)
```

- **Larguras pelo contêiner:** `≥ 64rem` raias em `repeat(auto-fit, minmax(18rem, 1fr))`; `40-64rem` duas colunas; `< 40rem` raias empilhadas e recolhidas num cabeçalho de 56 px (glifo, apelido, estado, contador) que abre uma por vez; a raia com atenção abre sozinha na montagem, sem animar.
- **Altura fixa** de `.tq-lane-now`: `--tq-now-h`, proposta 13rem; o PK-02 mediu que a Mini passa disso na linha do Caixa (README, divergência 1: 16,75rem), então o PK-17 mede a fase mais alta e fixa.
- Fila visível: 6 linhas; depois "+ 4 na fila" (disclosure com seta que gira 90° em `--ros-duration-fast`).
- Linha no respiro: o número vira um anel SVG 20×20 que se apaga (`tq-grace`); "sai em 0:12"; ações à vista **Segurar** e **Dividir**. Linha em `waiting_pix`: ponto âmbar e "esperando o Pix do cliente". Linha em `table_gap`: o papel do glifo já impresso, o anel `tq-grace` de 25 s e "pré-conta impressa · sai em 0:25", com **Mandar agora** à vista; em `ready` (regra "Próxima mesa só pelo caixa"), o mesmo sem anel e **Mandar agora** como primário. Linha em `undo` (5 s depois de mandar pela barra ou pela linha): **Desfazer** no lugar do botão, com o anel de 5 s.
- **Teclado:** setas navegam as linhas da raia; Enter abre o menu; Esc fecha; mudança da fila nunca rouba o foco (se a linha focada sai, o foco vai à seguinte da mesma raia, sem rolar).
- **Barra "Pedir a conta"** (`CashTableRequestBar.tsx`): campo Mesa (`inputmode="numeric"`, combobox com `listbox`, "12 · R$ 184,90 · João · Varanda"; mesa já na fila leva à linha dela). Escolhida a mesa, a prévia nasce no lugar (`maq-rise`): valor grande (`RollingNumber`), chips **Inteira · 2 · 3 · 4 · +** (segmentado, 44 px; "+" abre 5 a 20), "R$ 61,64 + 2 x R$ 61,63" (rola; as partes como o `allocateCents` as grava), o chip da Smart com o porquê e "Imprimir a pré-conta" (some na Pro). Primário **Pedir a conta e mandar** (mesa `OPEN`) ou **Mandar para a Salão 1**. O Enter só escolhe quando o texto bate **exatamente** com o código de uma mesa (digitar "1" não escolhe a 12 nem a 10; com várias sugestões e nenhuma exata, o Enter não faz nada e a lista fica aberta). Enter de novo envia, e o envio fica 5 s com **Desfazer** no lugar do primário (Q2), como o automático já tem o respiro; depois o campo limpa e o foco volta (pico). Erros sob o botão (coreografia I).
- **Folha "Maquininhas do turno"** (`ShiftTerminalsSheet.tsx`, `ui/dialog-presence.tsx`: lateral no computador, de baixo no celular): um cartão por Smart com **Com** (garçons ativos, "Ninguém") e **Setor** ("Qualquer"); trocar grava na hora e mostra "Ficha do turno na fila da Salão 1"; o cartão que perdeu o garçom ganha a nota "João deixou a Salão 2" (`maq-note-in`). Rodapé **Encerrar turno: soltar todas**, com confirmação no próprio botão ("Toque de novo para soltar" por `--ros-duration-hold`), nunca janela.
- **Linha da conta** (`PendingBillsPanel`): primeiro botão rápido "Salão 1" (com o glifo) que manda e roda N; com entrada, uma pílula sob o nome ("● 2º na Salão 1", "● Na Salão 1 agora", "Parada · venceu") e o botão vira **Ver na fila** (rola até a linha e acende `maq-ring`); chip "QR · 1 de 4" com anel quando há Conta na Mesa. O `Loader2` com `ndl-spin` passa a `Button state="loading"`.

### 7.3 Pré-conta impressa (três saídas, um conteúdo)

| Saída | Como | Conteúdo |
| --- | --- | --- |
| Smart 1/2 | `point-print-prebill.ts` → `POST /terminals/v1/actions` (§2.4) | MESA grande, itens, total, partes, `{qr}` da Conta na Mesa, "Confira: Mesa 12 · R$ 184,90", "Não é documento fiscal." |
| Térmica do caixa | `GET /documents/bills/:billId/pre-bill/escpos` + QR por `GS ( k` (PK-29, o mesmo que o DANFE da nota usa) | igual |
| Navegador | `web/components/documents/PreBillDocument.tsx` com `qrcode-generator` [área, `apps/web/package.json:41`] | igual |

O envelope `CUSTOMER_PRE_BILL` (`documents.service.ts:371-397`) ganha `payLink: { url } | null` (só com o modo ligado, conta pedida e Pix disponível), `parts: { count, amountCents }[] | null` (as partes como gravadas, "R$ 61,64 + 2 x R$ 61,63") e `miniHint: boolean`: com a Conta na Mesa ligada e a filial cobrando com a Mini (sem Smart em serviço), o pé imprime **"Pagou parte pelo QR? Mostre ao garçom o que falta"** (D-55). Legibilidade do QR de ~85 caracteres a 58 mm: NÃO MEDIDO (PK-29 imprime a prova; PK-49 lê com 3 celulares).

### 7.4 Página pública da Conta na Mesa (360-390 px; centrada até 30rem)

```
.cm-page[data-cm-phase][data-cm-beat?]           fundo --store-bg
├ .cm-head   marca, nome (1 linha), chip "Mesa 12" (32 px), cadeado "Conta desta mesa"
├ .cm-hero   total (--store-text-display, tabular, rolante), "R$ 54,00 pagos · faltam R$ 130,90"
│  └ .cm-bar barra segmentada (um segmento por pagamento; reservado em listras sólidas; 10 px)
├ .cm-live   faixa opcional: "R$ 130,90 na maquininha do garçom" / "R$ 46,23 aguardando outro Pix" /
│            na filial com a Mini, depois de um pagamento: "Falta R$ 138,67: cobre só isto na maquininha"
│            (em destaque, valor em --store-text-display, para mostrar ao garçom; D-55)
├ .cm-slot   célula única (grid "stack", altura mínima por fase): escolhas | composição | Pix | pago
│  ├ .cm-choices 4 cartões de 64 px    ├ .cm-compose stepper 44 px, itens de 56 px, teclado, nota da parte
│  ├ .cm-pix   valor, relógio em texto, código mono truncado no meio, "Mostrar QR", 3 passos, recebedor
│  └ .cm-done  selo, "Pago! R$ 55,00", "Faltam R$ 129,90", "Nota fiscal da mesa" quando houver
├ .cm-note   recado fora dos ramos (role=alert/status), 2 linhas
├ .cm-items  "Ver itens (8)" (details): livre / em pagamento / pago, com ícone e texto
└ .cm-foot   fixo: primário de 56 px (largura − 2 × 16 px) + "Pix pelo Mercado Pago · Não é documento fiscal" + PT · EN
```

Tokens só `--store-*` (ação `--store-brand` com `--store-brand-contrast`; sucesso, aviso, perigo), temas claro e escuro da loja. Acessibilidade: `lang` segue a língua; h1 = restaurante e mesa; uma região `aria-live="polite"` e `role="alert"` nas recusas; foco fica no botão que disparou; números rolantes com `aria-label` falado completo; caixa do serviço é `<input type="checkbox">` nativo; stepper com "Menos uma pessoa"/"Mais uma pessoa"; contraste ≥ 4,5:1 nos dois temas (PK-49); zoom de 200 % sem rolagem lateral; prazo do Pix em texto (WCAG 2.2.1), vencer não perde nada.

### 7.5 Caixa de entrada da Mini

Arquivos em `web/components/billing/card-terminal/`: `MiniInbox.tsx` (seção e variante `compact`), `MiniInboxRow.tsx`, `MiniInboxTargetPicker.tsx`, `use-card-machine-inbox.ts` (chave `["bill", "card-machine-inbox"]`), `mini-inbox.css` (na lista de `scripts/check-web-design-contract.mjs`), puro `web/lib/card-machine-inbox.js` (+ `.d.ts`).

```
.mni-inbox (section, aria-labelledby)                     @container mni (inline-size)
├ .mni-head: "Pagamentos da Mini para vincular" · .mni-count (RollingNumber) · .mni-sync role=status "Conferido há 0:08"
├ ul.mni-list
│ └ li.mni-row[data-mni-phase][data-mni-tone][data-mni-beat?][data-mni-kind]
│   ├ .mni-glyph (glifo da Mini, 32×42)   ├ .mni-amount (display, xl, tabular)
│   ├ .mni-card "Visa débito •••• 1234 · 20:41"   ├ .mni-target chip(s) 44 px "Mesa 7 · pedida há 3 min"
│   ├ .mni-say L1 + L2 (só quando a fase explica)  ├ .mni-actions primário + secundário + "…"
│   └ .mni-fuse (só em autolink; scaleX)
└ .mni-foot "Fora de conta hoje: 2 · R$ 38,00" (abre a lista com "Desfazer")
```

Lugar: `CashCenter.tsx`, dentro de `.cash-exceptions`, **antes** dos órfãos e das contas pendentes, com o seu `CashPanelBoundary`. Com conta do MP e zero itens: "Nada para vincular agora" (a vigia viva aparece). Larguras: `≥ 720 px` uma linha em 5 colunas; `480-719` duas linhas; `< 480` empilhado, ações a toda a largura. Tons por `data-mni-tone` com os apelidos `--maq-tone*` da espec §7.1; borda esquerda de 3 px no tom; texto pequeno em `-strong` sobre `-soft`, nunca `#fff`. Passar o dedo ou o foco num chip de dúvida acende a linha da conta correspondente (`data-mni-peer`, fundo `--ros-warning-soft`, sem movimento).

### 7.6 Mesa / PDV e Conta: a coluna `.paypanel-live`

Ordem fixa, dentro do orçamento de ~515 px da espec §4.4 (a prova é o teste do PK-14, "a coluna não volta a rolar"):
1. **Mini compacta** (só com sugestão para esta conta): linha de 56 px "Pago na Mini · Visa •••• 1234 · R$ 54,00" e **Usar**. "Usar" e o primário do bloco ocupam a mesma célula `.maq-slot` (troca em cross-fade, o polegar não se move).
2. **O bloco** `CardTerminalCharge`: `mode="send"` quando a rota aponta outra Smart ("Mandar R$ 184,90 para a Salão 1" + "Imprimir pré-conta na Salão 1"); fases da fila; cartão vivo dizendo onde está ("Na Salão 1 · com João").
3. **Conta na Mesa recolhida** (`.cm-lane`, 72 px): miniatura do QR, "Mostrar QR", "Gerar novo QR", "R$ 46,23 em Pix · 1 de 4"; o anel de quitação; a lista viva (até 4 linhas de 48 px) abre por disclosure. **"Mostrar QR"** abre o palco `.cm-stage` sobreposto (QR ≥ 60 % da menor dimensão, nome, mesa, total, "Aponte a câmera", tela clara forçada), que fecha sozinho quando a mesa quita.

Cabeçalho da mesa: chip "Garçom: João ▾". O botão "Pedir a conta" do modal (`TableOperationModal.tsx:2584-2593` [área]) vira **Pedir a conta e mandar** quando há rota, com "Só pedir a conta". Os quatro `toast.success` do fluxo de cobrança saem para retorno no próprio slot: pedir a conta (`:1349`, "Conta pedida"), retomar (`:1360`, "Conta reaberta"), encerrar o atendimento (`:1383`, "Mesa liberada") e fechar a conta (`:1394`, "Conta fechada · nota pedida"). Prova (PK-14, MOT/CMW): nenhuma chamada a `toast` no corpo de `requestBill`, `resumeBill`, `closeAttendance` e `closeBill` (as outras 18 do arquivo ficam como dívida anotada). Na Conta (`BillDetailPanel`), a folha "Receber" ganha a Mini compacta no topo de `.bil-pix`. No salão, o ladrilho da mesa (`StudioTableBadge.tsx` [área], encaixe NÃO MEDIDO) ganha o anel fino de quitação e o rótulo "R$ 46,23 · Pix" por 1400 ms.

### 7.7 Configurações > Recebimento (um pacote: PK-18)

| Bloco | Controles (cada um com texto de efeito em ≤ 2 linhas) |
| --- | --- |
| **Como o seu salão cobra** (no topo, seletor único, D-57) | Três opções, cada uma grava a combinação certa das chaves de baixo, e as chaves individuais ficam em **"Ajustes finos"**, recolhido: **"Garçom com a Smart (sem celular)"**; **"Garçom com a Mini e o celular"**; **"Tudo no caixa"**. A tabela abaixo diz o que cada uma grava. Mudar uma chave à mão mostra "Personalizado" no seletor |
| Pareamento (espec §5.1) | passo 3 ganha **Setor** (a pergunta principal: "Qual setor esta Point cobre?"); passo 6 ganha **Imprimir teste**, que sai como etiqueta para colar. Sem ritual de turno obrigatório (D-13) |
| Cobrança na mesa | "Mandar sozinho ao pedir a conta" (desligado); respiro 0, 10, 15, 30, 60 s (segmentado); "Imprimir a pré-conta na Point" (ligado); "Ficha antes de cada parte" (desligado); "Soltar as Points ao fechar o caixa" (ligado); "Cobrar pelo celular do garçom" (desligado, D-16) |
| Point Mini | "Vincular sozinho pagamentos da Mini" / "Só quando houver uma conta pedida com o mesmo valor" (desligado, D-2f) |
| Conta na Mesa | ligar (D-40, escondido sem `BILL_PAY_LINK`); "O cliente pode tirar o serviço da parte dele" (D-41); "Devolver sozinho o Pix que chegar depois" (D-45); prévia da pré-conta com o QR |
| Fechamento da mesa | "Fechar a conta sozinha quando for paga" / "A nota fiscal sai no fechamento" (ligado junto com a fila ou a Conta na Mesa, D-14); "Liberar a mesa N minutos depois de paga" / "O cliente costuma ficar para o café" (desligado; 5, 10, 15, 30 min) |
| Cobrança na mesa (mais) | "Próxima mesa só pelo caixa" / "A pré-conta sai; o valor espera você mandar" (desligado, D-56) |

**O que cada opção do seletor grava** (D-57):

| Chave | Garçom com a Smart | Garçom com a Mini e o celular | Tudo no caixa |
| --- | --- | --- | --- |
| `terminalAutoDispatchOnBillRequest` | ligado (só age com pedido do painel ou tablet) | desligado | desligado |
| `terminalPrintPreBill` | ligado | — | — |
| `terminalWaiterPhoneCharge` | desligado | desligado | desligado |
| `miniAutoLink` | desligado | desligado (D-2f) | desligado |
| `autoCloseBillOnPaid` | ligado | ligado se a Conta na Mesa estiver ligada | desligado |
| `autoReleaseTableAfterPaidMin` | nulo | nulo | nulo |
| `terminalNextTableManual` | desligado | — | — |
| Exigências | uma Smart pareada com setor; sem setor, o seletor pede o setor antes de gravar | conta do MP vinculada | — |

Combinações que quebram promessas não ficam ao alcance de um toque: a Conta na Mesa ligada sem impressora pede a resposta da T6 e mostra o caminho do "Mostrar QR" (S230); uma Smart sem setor numa filial com a fila ligada aparece com o aviso "Esta Point não cobre nenhum setor" no próprio cartão.

### 7.8 Keyframes novos

| Keyframe | Folha | Propriedades | Duração / curva | Iterações | Uso |
| --- | --- | --- | --- | --- | --- |
| `maq-print-feed` | `card-terminal.css` | papel do glifo `translateY(.5rem)` → `translateY(-.75rem)`, `opacity` 0 → 1 | `--ros-duration-story` / `--ros-ease-enter` | 1, `forwards` | a pré-conta sai da Smart |
| `maq-print-tear` | `card-terminal.css` | papel `translateY(-.75rem)` → `translateY(-1.25rem)`, `opacity` 1 → 0 | `--ros-duration-fast` / `--ros-ease-exit` | 1, `forwards` | impressão terminou |
| `tq-grace` | `terminal-queue.css` | `stroke-dashoffset` 0 → 1 no anel | `var(--tq-grace-ms)` linear, `animation-delay` negativo contra `serverNow` | 1, `forwards` | respiro (dado medido, como o `maq-fuse`) |
| `tq-dim` | `terminal-queue.css` | `opacity` 1 → .72 nas linhas | `--ros-duration-fast` / `--ros-ease-standard` | 1, `forwards` | raia pausada |
| `cm-breathe` | `conta.css` | `scale` e `opacity` do ponto | `--store-dur-hero` / `--store-ease`, `6 alternate` (3 respirações) | 6 | espera do Pix (Fôlego) |

A Mini e a equipe da Conta na Mesa usam só os keyframes da espec (`maq-rise`, `maq-ring`, `maq-breathe`, `maq-waves`, `maq-draw`, `maq-fuse`, `maq-recede`, `maq-next-in`, `maq-pill-in`, `maq-note-in`, `maq-dock-in`).

### 7.9 Coreografias (tempos a partir do evento)

**Fila (verbos de `data-tq-beat`: `enqueue`, `promote`, `print`, `skip`, `park`, `pause`, `move`, `hold`, `advance`, `leave`, `wait-pix`)**

**N. Entrar na fila**

| t (ms) | Elemento | Movimento |
| --- | --- | --- |
| 0 | CTA (barra, linha da conta ou painel) | Peso e Brasa; `readRecentPressOrigin()` no clique; `Button state="loading"` |
| resposta | `.maq-fly` | `flyTo(cta, lugar da linha na raia, { className: "maq-fly" })`, `--ros-duration-fly`: **a conta viaja até a Smart** |
| +520 | linha | `maq-rise` no lugar; `maq-ring` no número da posição |
| +520 | "3 na fila" | `RollingNumber` |
| +520 | anúncio | "Mesa 12 entrou na fila da Salão 1, em primeiro." |

Pedido automático (S85): sem voo (a origem não está na tela); só `maq-rise` + `data-operational-change`. Divisão: as N linhas entram em fila com `calc(var(--i) * var(--ros-stagger))`.

**O. Respiro:** o anel do número se apaga em `tq-grace`; nos últimos 3 s, `maq-breathe` **uma** vez (é contagem, não espera). "Segurar" leva a linha à bandeja (T).

**Q. A cabeça sobe (despacho)**

| t | Elemento | Movimento |
| --- | --- | --- |
| 0 | cabeça | FLIP da linha para o `.tq-lane-now` (`--ros-duration-context`, `--ros-ease-standard`); as outras sobem no mesmo FLIP (teto 8) e os números rolam |
| +360 | glifo | impressão: R; cobrança direta: a coreografia A **sem** o voo (a conta já viajou em N) |

**R. Imprimindo:** `maq-print-feed` no papel do glifo e "Imprimindo a pré-conta"; terminou: `maq-print-tear` e o valor entra na tela do glifo com `maq-ring`; falhou (S97, S98): o papel sai em âmbar e a frase troca por `playOperationalChange`.

**S. Pulada:** a coreografia E em âmbar no cartão da vez; a linha **reaparece** no fim da fila por FLIP a partir do `.tq-lane-now` (mesma `data-flip-id`), com o crachá "pulada 1×" em `maq-pop`; a próxima cabeça faz Q.

**T. Parar:** a linha voa por FLIP até a bandeja "Paradas"; o contador rola; o ponto âmbar faz `maq-breathe` 3× e fica aceso.

**U. Raia pausada / fora:** `maq-breathe` 3× no ponto do cabeçalho (âmbar ou perigo), linhas em `tq-dim`; ao voltar, opacidade 1 em `--ros-duration-fast`. Nada se move na fila.

**V. Trocar de maquininha:** FLIP da linha entre raias; se virar a da vez, a coreografia J no glifo.

**W. Vínculo de turno:** o chip "com João" entra com `maq-pill-in` e `maq-ring`; o antigo sai em opacidade (`--ros-duration-fast`).

**X. A fila anda sozinha:** depois do hold de 1400 ms da coreografia C, o cartão sai pelo `ExitPresence` (360 ms, `web/ui/exit-presence.tsx:32` [área]); a cabeça mostra "sai em 0:04" com o anel (O em 4 s) e faz Q.

**Y. Saiu sem cobrar:** a linha sai pelo `ExitPresence`; o recado da raia (`.tq-note`) entra com `maq-note-in` e fica 6 s (não pede decisão). Saídas que pedem decisão nunca somem: viram T.

**Esperando o Pix (S218):** ponto âmbar `maq-breathe` 3× e aceso; "esperando o Pix do cliente"; quando o Pix entra, a linha faz CE-B (o valor da conta rola) e depois Q.

**Mini (verbos de `data-mni-beat`: `arrive`, `match`, `link`, `doubt`, `auto`, `dismiss`, `paid-pill`)**

**MI-A. Chegou** (só ao vivo, uma vez por item): irmãs FLIP para baixo (`--ros-duration-spring` / `--ros-ease-spring`); a linha nova `maq-rise`; +36 ms ondas da Mini **uma** vez (chegada, não espera); +72 ms `.mni-count` rola e `maq-ring` em `brand`; `role="status"` "Novo pagamento da Mini: R$ 54,00."

**MI-B. A sugestão encaixa:** `.mni-target` com `maq-next-in`; +36 ms um traço SVG do valor até o chip com `maq-draw` (`--ros-duration-context`; direção **aparelho → conta**); +300 ms o primário arma.

**MI-C. Vincular:**

| t | Elemento | Movimento |
| --- | --- | --- |
| 0 | primário | Peso + Brasa; `Button state="loading"` |
| resposta | `.mni-glyph` | ✓ com `maq-draw`; tela do glifo para `--ros-success-soft` |
| +120 | `.maq-fly` | `flyTo(.mni-amount, restante da linha da conta em "Contas pendentes")`, `--ros-duration-fly` |
| +640 | linha da conta | `RollingNumber` até R$ 0,00 (`--ros-duration-story`); quitada: sai por `ExitPresence` depois de `--ros-duration-hold` |
| +300 | `.mni-row` | "Vinculado à Mesa 7" no lugar do primário; segura `--ros-duration-hold`; depois `ExitPresence` e FLIP das irmãs |
| 0 | anúncio | "Vinculado à Mesa 7." |

Sem a linha da conta visível, o voo pousa no `.mni-count`.

**MI-D. Dúvida:** chips em fila (`--ros-stagger`); `maq-breathe` âmbar 3× no ícone e depois aceso; foco ou ponteiro num chip põe `data-mni-peer` na linha da conta (transição de cor `--ros-duration-fast`, sem movimento). Escolher um chip roda MI-C.

**MI-E. Vínculo automático:** `.mni-fuse` com `maq-fuse` (`var(--mni-fuse-ms)` = `MINI_AUTO_LINK_QUIET_MS`, `animation-delay` negativo contra `serverNow`); "Em 0:20" é `<time>` a 1 Hz; no fim, MI-C sem o toque. "Não vincular" troca a fase e o pavio sai com `maq-recede`.

**MI-F. Fora de conta:** a linha sai com `translateX(1.5rem)` e opacidade 0 (`--ros-duration-fast` / `--ros-ease-exit`), FLIP das irmãs; `.mni-foot` rola o total e faz `maq-ring` neutro uma vez.

**MI-G. Pílula paga do garçom:** `maq-ring` em `--ros-success`, ✓ `maq-draw`, nenhuma háptica (não foi ele quem causou); sai em 2 min com `maq-recede`.

**Conta na Mesa, página (verbos de `data-cm-beat`)**

| Letra | Quando | Coreografia |
| --- | --- | --- |
| **CP-A** Entrada | primeira carga | esqueleto da mesma altura some em `--store-dur-standard`; cabeça, total e barra sobem `translateY(.5rem)` → 0 em fila (36 ms, teto 6) com `--store-dur-enter`; a barra cresce de `scaleX(0)` até o pago em `--store-dur-hero` |
| **CP-B** Escolha → composição | toque num cartão | Peso (`scale(.97)`, `--store-dur-micro`); a composição entra pela direita `translateX(1.5rem)` → 0 em mola; as escolhas saem mais rápido (`--store-ease-exit`) |
| **CP-C** Valor rolante | a parte muda | dígitos em colunas `translateY` (`--store-dur-enter`), largura em `ch` travada; serviço desmarcado risca com `scaleX(0)` → 1 |
| **CP-D** O Pix nasce | 201 | o primário em carregamento no lugar; o cartão do Pix sai da "fenda" (`translateY(-100%)` → 0 dentro de `overflow: clip`, `--store-dur-hero`); o relógio por último; "Copiar código Pix" arma 300 ms depois |
| **CP-E** Copiar / vencer | copiar; prazo | copiar: Peso e "Copiado ✓" por 1350 ms; vencer: valor risca, cartão recua a `scale(.98)` e opacidade .72 |
| **CP-F** Espera | Pix vivo, conferindo, corte | ponto ao lado de "Esperando o banco" com `cm-breathe` (3 respirações) e aceso; relógio em texto a 1 Hz; nada gira além do anel do botão em carregamento |
| **CP-G** Pago (ao vivo, uma vez) | meu Pix SETTLED | t0 selo ✓ (`stroke-dashoffset`, molde `shop-approval-motion.css` [área]) e cartão assenta `scale(.92)` → 1; t+160 um ponto do valor voa do cartão à ponta do segmento novo (Trânsito: celular → conta); t+610 o segmento cresce em mola; "faltam" rola; `navigator.vibrate(18)` onde existir; `role=status` "Pago. R$ 55,00." |
| **CP-H** Alguém pagou | revisão nova sem ser meu | o segmento novo cresce de `scaleX(0)` em mola; "+R$ 46,23 Pix" nasce **dentro** da barra, fica 1350 ms e se recolhe; sem som, sem vibração |
| **CP-I** Mesa paga | conta PAID/CLOSED | a barra inteira em `--store-success`, o selo grande assenta, "Mesa paga. Obrigado!" sobe; nenhum confete |
| **CP-J** Recusa / aviso | 4xx com motivo | sem tremor: o recado entra `translateY(-.25rem)` → 0; o campo culpado ganha borda `--store-danger`; o primário desarma 300 ms |
| **CP-K** Retomada | F5, voltar | estado final pronto, kicker estático "Retomado" por 6 s |
| **CP-L** Sumiu | 404 | tela calma com o glifo de link quebrado; sem animação |

**Conta na Mesa, equipe (`data-maq-beat`)**

| Letra | Quando | Movimento |
| --- | --- | --- |
| **CE-A** QR novo | emitir ou girar | a miniatura antiga sai `scale(.96)` + opacidade (`--ros-duration-fast`); a nova entra com `maq-ring` em marca; "Novo QR gerado" no `.maq-note` |
| **CE-B** Pix do QR caiu | `payment.bill_link.updated` com pagamento novo, ao vivo | Trânsito: `.maq-fly` do glifo do QR (linha, ladrilho ou bandeja "Pelo QR") até o "Pago" da conta; `maq-ring` em `--ros-success`; `RollingNumber` em Pago e Faltam; o anel de quitação avança uma vez; a linha segura `--ros-duration-hold`. Nenhuma háptica: nem no computador, nem no celular do garçom (não foi ele quem causou, §1.1); a pílula dele muda só em cor e ✓ |
| **CE-C** Mesa quitada pelo QR | conta PAID | o anel fecha; com `autoCloseBillOnPaid`, depois de 20 s o slot troca "Fechar conta" por "Conta fechada · nota pedida" (`maq-note-in`) e o ladrilho ganha o selo "Paga" (a mesa **não** fica livre); "Liberar mesa" arma em +300 ms |
| **CE-D** Atenção | LATE, HELD, devolução travada | glifo do QR com "!" (`maq-draw`), `maq-breathe` em `--ros-warning` 3× e parado; `role="alert"`; o cartão sobe à bandeja "Pelo QR" por T |
| **CE-E** Tela cheia | "Mostrar QR" | FLIP da miniatura até o palco (`--ros-duration-context` / `--ros-ease-enter`), véu em opacidade; fechar mais rápido |

### 7.10 Movimento reduzido, modo leve e desempenho

| Coreografia | Com `prefers-reduced-motion: reduce` |
| --- | --- |
| N, O, Q-Y | sem voo, sem FLIP (`flipMotionAllowed`), linhas no lugar final; respiro, pavio, espera entre mesas e "Desfazer" viram texto ("sai em 0:12", "valor em 0:25", "Desfazer · 0:05"); o papel do glifo aparece parado; pausa sem `tq-dim` animado (a opacidade final fica) |
| MI-A a MI-G | estado final sem caminho; o pavio vira "vincula sozinho em 0:18"; o hold de 1400 ms de MI-C **continua** (tempo de leitura) |
| CP-A a CP-L | o bloco invariante da loja (`menu/src/shop-accessibility.css:333` [área], importado por último) zera tudo; voo some; celebração vira o selo pronto |
| CE-A a CE-E | estado final sem caminho |

Modo leve (`html[data-ros-power="lite"]`, Mac do dono): nenhuma regra com `backdrop-filter`; o Trânsito continua (um nó). Desempenho: com a fila e a caixa de entrada paradas, zero quadros (só o `<time>` a 1 Hz num nó por linha, relógio compartilhado); bench `pnpm bench:web:mac-intel` com 4 raias × 12 linhas e 10 linhas na caixa de entrada; bench da página em Chrome móvel (zero quadros depois de CP-F).

### 7.11 Texto (pt-BR e en-US)

Parte `cardTerminal` (`web/i18n/locales/parts/pt-BR.cardTerminal.ts`, `en-US.cardTerminal.ts`), grupos novos:

| Grupo | Chaves |
| --- | --- |
| Quadro | `cardTerminal.board.{title, empty, parked, unrouted, qr, more, resumed, live.*}` |
| Raia | `cardTerminal.lane.{idle, printing, charging, paused_review, busy_external, offline, waiting, count, holder, area, menu.*}` |
| Linha | `cardTerminal.queue.{position, grace, undo, cooldown, waitingPix, tableGap, ready, next, age, part, equalPart, actions.{sendNow, move, skip, remove, resend, park, split, seeInQueue, undo, openBill, wrongTable}}` |
| Paradas | `cardTerminal.parked.{HELD, SKIPPED_TWICE, DECLINED_3X, EXPIRED, UNCONFIRMED, STALE, REVIEW_RELEASED, DEVICE_LOST, PARTIAL_LEFT, MONEY_HELD}.{title, line}` |
| Saídas | `cardTerminal.queueEnd.{PAID_ELSEWHERE, REMOVED, BILL_REOPENED, SPLIT_REPLACED, BILL_CLOSED}.{title, line}` |
| Rota | `cardTerminal.why.{TABLE_WAITER, TABLE_AREA, BRANCH_DEFAULT, NONE}` (somam-se às da espec) |
| Pedir a conta (Caixa **e** garçom) | `cardTerminal.request.{table, placeholder, whole, parts, partsOf, more, print, cta, ctaSend, onlyRequest, sheetTitle, sheetLine, errors.*}` |
| Turno | `cardTerminal.shift.{title, with, nobody, area, anyArea, slipQueued, movedFrom, endTurn, endTurnConfirm}` |
| Impressão | `cardTerminal.print.{printing, skipped, disabled, reprint, test}` |
| Caixa de entrada | `cardTerminal.inbox.{title, empty, synced, stale, revoked, count, footOutside, kind.*, action.*, autolink.*, dismissReason.*}.{title, line}` |
| Pílula e selos | `cardTerminal.pill.{line, open, queued, sent, review, paid}`; `cardTerminal.waiter.badge.{requested, onDevice, paid}` |
| Bloqueio | `cardTerminal.blocked.{PAY_LINK_RESERVED, QUEUE_IN_FLIGHT, SURFACE_DISABLED}.{title, line}` |
| Fechamento e liberação | `cardTerminal.release.{autoClosed, paidOccupied, autoReleased, aborted.{DRAFT, PRODUCTION, CHANGED}}.{title, line}` |
| Configuração | `settings.receiving.mode.{smartNoPhone, miniPhone, cashOnly, custom}.{title, line}`, `settings.receiving.fineTuning` (parte `settings`, PK-18) |
| Caixa de entrada (mais) | `cardTerminal.inbox.kind.TERMINAL_SUSPECT.{title, line}`; `contaNaMesa.miniHint`, `contaNaMesa.staffRelease.{cta, done}` |

Parte nova `contaNaMesa` (pt-BR e en-US, em `LOCALE_PARTS`, `web/i18n/index.ts:33` [espec], e em `I18N_NAMESPACES`) para a linha da mesa, o palco, a bandeja "Pelo QR" e o salão. A página pública tem `menu/src/conta/strings.ts` próprio. O texto **impresso** (Smart e ESC/POS) é montado no servidor em pt-BR (a língua do papel pela regionalização da filial: NÃO MEDIDO). Custo em bytes da parte `cardTerminal` crescida: NÃO MEDIDO (`pnpm check:web:bundle` no PK-17 e no PK-32; se passar do teto da parte, `inbox.*` vira parte própria `cardTerminalInbox`).

---

## 8. Pacotes de trabalho (lista completa e ordenada)

### 8.1 Regras para todos

- Ramo `feat/nota-fiscal-maquininha` (PR draft #447); **nada mescla** até o PK-21 e as autorizações do dono (§9). No máximo **2 pacotes de código em paralelo**, em arquivos disjuntos; nunca `git add -A` com agente de escrita vivo; cada pacote termina com a prova do próprio escopo **e** um verificador independente.
- **Catraca sem arquivo compartilhado.** Os três arquivos da catraca não existem no disco hoje e nascem no PK-07: `docs/design/maquininha/cenarios.json` (já com **todos** os ids S01-S236 e os donos; nenhum outro pacote o edita), a pasta `docs/design/maquininha/pacotes-concluidos/` e `apps/web/src/lib/card-terminal-scenario-coverage.contract.test.mjs`. Cada pacote, ao fechar, **cria** o próprio `pacotes-concluidos/PK-xx.json` (um arquivo por pacote), e a catraca passa a cobrar os `Sxx` dele. Assim dois pacotes em paralelo nunca escrevem no mesmo arquivo da catraca. Se um cenário precisar de correção no `cenarios.json`, ela vai num commit de integração serial, depois dos dois do par.
- Comandos-base (espec §8): **UNIT** = `pnpm --filter api exec jest --config ./test/jest-unit.json <specs>`; **INT** = `$env:TEST_DATABASE_URL="postgresql://restaurant:restaurant@127.0.0.1:5432/restaurant_os"; pnpm --filter api test:integration --runTestsByPath <spec>` + `pnpm check:integration-registration`; **INV** = `pnpm --filter api exec jest --config ./test/jest-unit.json src/auth/route-authority-inventory src/auth/route-authentication-contract src/domain-events/http-idempotency-route-inventory src/domain-events/financial-http-command-proof src/auth/role-negative-authority`; **WEB** = `cd apps/web; node --test <arquivos>` + `pnpm --filter web typecheck` + `pnpm --filter web lint`; **CATRACAS-WEB** = `pnpm check:web:i18n; pnpm check:web:tokens; pnpm check:web:design; pnpm check:web:a11y; pnpm check:web:bundle`. Novos: **MIG** = `pnpm --filter api db:generate; node scripts/check-tenant-isolation.mjs; node scripts/check-tenant-query-scoping.mjs; node --test scripts/tests/migration-corpus.test.mjs scripts/tests/migration-review-local.test.mjs`; **MENU** = `pnpm --filter @restaurant-os/menu test; pnpm --filter @restaurant-os/menu typecheck`; **MENU-BUILD** = `pnpm --filter @restaurant-os/menu build; $env:MENU_ARTIFACT_REQUIRED="1"; node --test apps/menu/performance-budget.test.mjs apps/menu/courier-bundle.test.mjs apps/menu/conta-bundle.test.mjs`; **FREEZE** = `pnpm --filter api exec jest --config ./test/jest-unit.json --runInBand src/public-store/payment-rail-freeze; node --test apps/menu/payment-rail-freeze.test.mjs`. **GETS** (novo) = o espião de Prisma que prova que nenhum `GET` das rotas novas escreve (`PaymentCharge`, `ExternalPaymentRecord`, `TerminalQueueEntry`, `CardMachineInboxItem`, `CardMachineInboxCursor`), no spec de integração de cada pacote dono.
- **O congelamento:** todo pacote que mexe em `services/api/src/payments/**` faz o FREEZE reprovar até o PK-28. Isso é esperado no ramo e já acontece hoje (§1.2). Nenhum pacote "conserta" o FREEZE por conta própria. O mesmo vale para o `performance-budget.test.mjs` da loja depois do PK-47, até a D-46 (§3.12).

### 8.2 Em andamento (git status de 15/10) e o que muda neles

| Pacote | O que está no disco | Precisa mudar? |
| --- | --- | --- |
| **PK-02** Mockup v1 | `docs/design/maquininha/mockup.html` e `README.md`, fora do git | **Fecha como está** (é a lei visual da v1, D-1). A gravação das coreografias A, C, D e K (aceite em aberto no README) e as 5 divergências de altura passam ao **PK-27**, que edita o mesmo arquivo depois |
| **PK-03** Adaptador Orders | `point-orders.money.ts` (+ spec), `point-orders.port.ts`, `mercadopago-point-orders.client.ts` (+ spec), `mercadopago-point-orders.registry.ts`, `testing/fake-mercadopago-orders.transport.ts`, `test/fixtures/providers/mercadopago-orders/` (16 arquivos), `payments.module.ts`, manifesto dos goldens | **Sim, pouco, antes de commitar:** `buildPointOrderBody` (`:334`) recebe `expiration` (padrão `POINT_ORDER_EXPIRATION`, `:93`) e `kind: 'debit' \| 'credit' \| 'any'` (`any` omite `default_type`, hoje sempre em `:359`); ADP ganha os dois prazos e o corpo sem `default_type`, byte a byte. A espec §6.1 passa a citar `mercadopago-orders/`. As ações de impressão ficam para o PK-24 (o porto ganha métodos lá) |
| **PK-04** Migração Orders | `migrations/20261016120000_maquininha_orders_retomada/`, `schema.prisma`, `tenant-isolation.contract.json`, `terminal-order-indexes.integration.spec.ts`, `jest-integration.json` | **Sim, antes do primeiro commit da pasta** (`git log` vazio para ela): `terminalProtocol IN ('orders','sdk')` (`:41`); `terminalSurface` + `'QUEUE'`, `'TERMINAL_APP'` (`:48`); `apiVersion IN ('LEGACY','ORDERS','SMARTAPP')`; índices de `:63-65`, `:80-84` e `:88-89` com `"terminalProtocol" IN ('orders','sdk')`. Caso novo no spec de índices: duas `sdk` PENDING no mesmo aparelho → P2002. Nada da fila entra aqui (migração própria). **Antes do INT:** se o Postgres local de teste já aplicou a versão atual desta migração, a emenda muda o checksum e o `prisma migrate deploy` local reprova; apagar a linha `20261016120000_maquininha_orders_retomada` de `_prisma_migrations` no banco de **teste** local (ou recriar o banco) antes de rodar. Se o banco local já a aplicou: NÃO MEDIDO (ninguém consultou a `_prisma_migrations`). Produção não tem a migração |

O FREEZE do PK-03 e do PK-04 reprova (58 arquivos no disco contra 50 no manifesto): não é defeito do pacote, é o PK-28.

### 8.3 Migrações (ordem dos nomes = ordem dos pacotes)

| Migração | Pacote | Conteúdo |
| --- | --- | --- |
| `20261016120000_maquininha_orders_retomada` | PK-04 (emendada) | espec §6.3 + vocabulário do §8.2 |
| `20261016130000_mini_caixa_de_entrada` | PK-30 | §4.10 |
| `20261016140000_maquininha_fila_da_point` | PK-22 | §2.16 (inclui as regras da mesa, do celular do garçom, `autoCloseBillOnPaid`, `autoReleaseTableAfterPaidMin`, `terminalNextTableManual`, `holdKind` e a chave composta de `PaymentTerminal`) |
| `20261017120000_conta_na_mesa` | PK-42 | §3.14 |

Quatro migrações novas mudam a contagem do GO (o 298 fixo em oito lugares, plano fiscal §1.3): o PK-21 e o GO W2 recontam; nada aqui edita migração antiga.

### 8.4 A lista

| Ordem | # | Pacote | Situação | Arquivos tocados | Aceite (comandos exatos) | Paralelo com |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | **PK-01** | Sondagem Orders no simulador | revisto | `scripts/probe-point-orders-sandbox.mjs`, `docs/releases/evidence/point-orders-sandbox-2026-10-XX.md` | Recibo da espec §8 **mais**: ação de impressão (criar, consultar, cancelar em `created`, repetir a chave, 409 com order viva, order com impressão pendente); order nova com a anterior em `action_required`; `expiration_time` `PT15M`; `/events` de cancelamento no aparelho (o motivo que chega); se o simulador imprime; o que a order mostra sem `default_type`; **com** `default_type = debit_card`, se a Smart deixa o cliente trocar para crédito; se dá para excluir o vale-refeição (`default_type` com lista ou equivalente); se o pagamento da order herda o `external_reference` (fecha a S197 e o passo 0 do §4.2); `GET` da order em `created` × `at_terminal` e o cancelamento **sem** `x-allow-cancelable-status` em `at_terminal` (o corte, §3.3); **P14** (o que a tela mostra: com a `description` visível, a D-56 pode encurtar a espera entre mesas). **Sem credencial (D-3): BLOQUEADO**; os demais seguem com os goldens | PK-40 |
| 1 | **PK-40** | Sondagem do Pix | novo | `scripts/probe-pix-pay-link-sandbox.mjs`, `docs/releases/evidence/pix-pay-link-sandbox-2026-10-XX.md` | Recibo: menor `date_of_expiration` aceito; `PUT /v1/payments/{id}` com `status: cancelled` em Pix pendente e depois de pago; campos do pagador na consulta; mínimo de valor; estorno parcial e total. Sem credencial: BLOQUEADO (prazo 30 min e sem "Desistir") | PK-01 |
| 2 | **PK-02** | Mockup v1 | **em andamento** | `docs/design/maquininha/mockup.html`, `README.md` | O da espec; fecha como está (§8.2) | (docs) |
| 3 | **PK-03** | Dinheiro puro e adaptador Orders | **em andamento**, revisto | §8.2 | UNIT `src/payments/point-orders.money.spec.ts src/payments/mercadopago-point-orders.client.spec.ts` (ADP com `PT15M` e `any`); `node services/api/scripts/check-provider-goldens.mjs` | PK-04 |
| 3 | **PK-04** | Migração Orders | **em andamento**, revisto | §8.2 | MIG; UNIT `src/data-retention/retention-policy.spec.ts`; INT `src/payments/terminal-order-indexes.integration.spec.ts` (duas `orders` PENDING no mesmo aparelho → P2002; duas `sdk` → P2002; em `action_required`/`processed` passa; mesmo `terminalIntentId` → P2002) | PK-03 |
| 4 | **PK-05** | Chave `TERMINAL_ORDERS` | igual | espec §8 | espec §8 | PK-06 |
| 4 | **PK-06** | Mini endurecida | igual | espec §8 | espec §8 (MINI [S71, S73-S76]) | PK-05 |
| 5 | **PK-07** | Núcleo Orders | revisto | espec §8 + `terminal-protocol-reader.ts` (porta por protocolo, `orders` agora), `terminalDescription(charge)` em `card-terminal-orders.service.ts`, ponto de chamada `onChargeFinal` (sem efeito até o PK-22), `lancamentoDoTrilho` com `terminalSurface = 'QUEUE'`, `qr`/`account_money` → `PIX_ONLINE` e `voucher_card` → `VOUCHER` (atrás da D-20); `docs/design/maquininha/cenarios.json` (S01-S236), `docs/design/maquininha/pacotes-concluidos/PK-07.json`, `apps/web/src/lib/card-terminal-scenario-coverage.contract.test.mjs` | espec §8 + MAQ [S60] com o modo fila; `cd apps/web; node --test src/lib/card-terminal-scenario-coverage.contract.test.mjs` | PK-08 |
| 5 | **PK-08** | Brasa v2 | igual | espec §8 | espec §8 | PK-07 |
| 6 | **PK-30** | Caixa de entrada da Mini (servidor) | novo | migração `20261016130000_mini_caixa_de_entrada/migration.sql`, `prisma/schema.prisma`, `prisma/tenant-isolation.contract.json`, `api/data-retention/retention-policy.ts`, `api/payments/card-machine-inbox-match.ts` (+ spec INB), `api/bills/bill-payment-targets.ts` (+ spec), `api/payments/card-machine-inbox.service.ts`, `api/payments/card-machine-payments.service.ts` (baixa do item, `attachReceiptWithin`, `listInbox`), `api/payments/mercadopago-card-machine.client.ts` (+ spec: paginação, `description` → `tableHint` sem guardar o texto), `api/background-jobs/background-jobs.types.ts` + agendamento (`card-machine-inbox.sync`), `api/payments/payments.controller.ts` + DTOs (§4.9), `api/domain-events/money-command-scopes.ts`, os 5 inventários, `card-machine-inbox.integration.spec.ts` (+ `test/jest-integration.json`), `web/lib/api.ts` + `api-routes-exist-contract.test.mjs` | MIG; UNIT `src/payments/card-machine-inbox-match.spec.ts src/bills/bill-payment-targets.spec.ts src/payments/mercadopago-card-machine.client.spec.ts src/data-retention/retention-policy.spec.ts`; INT `src/payments/card-machine-inbox.integration.spec.ts` [S177, S181-S185, S187, S188, S190, S192-S194, S196-S198, S201-S205, S223, S233] (com GETS: o `GET` da caixa de entrada não escreve) e `src/payments/card-machine-payment.integration.spec.ts`; INV; WEB `src/lib/api-routes-exist-contract.test.mjs` | PK-27 |
| 6 | **PK-27** | Mockup v2 | novo | `docs/design/maquininha/mockup.html`, `README.md`, `docs/design/maquininha/medir-mockup.mjs` (medida em Chrome sem janela, fora do build) | `node docs/design/maquininha/medir-mockup.mjs --todas`: superfícies novas (quadro do Caixa em todas as fases de raia e de linha, bandejas Paradas/Sem maquininha/Pelo QR, barra "Pedir a conta", folha do turno; pré-conta nas 3 saídas a 58 e 80 mm; página pública em todas as fases do §3.10; caixa de entrada em todas as fases de linha; Mesa com `mode="send"`, Mini compacta, Conta na Mesa recolhida e palco; pílula nos 4 estados e folha "Em quantas partes?"; Recebimento) a 360/390/768/1280 px, claro e escuro, reduzido e normal: zero erro de script, zero rolagem lateral, todas as frases de S84-S222 com tela em ≤ 2 linhas a 360 e 390 px, alturas das células fixas medidas (`--tq-now-h`, `.mni-row`, `.cm-slot`, as 5 divergências do PK-02 resolvidas com número); gravação das coreografias A, C, D, K, N, Q, S, MI-C, CP-D, CP-G, CE-B; **carga do caixa**: o roteiro "aviso de voz → Smart imprimindo" para uma conta inteira, uma dividida em 3 e uma comanda de papel lançada, contado em toques e segundos no protótipo (meta ≤ 3 toques por conta; a medida real é do PK-21); o seletor "Como o seu salão cobra" nas três opções. O dono confere no fim (D-1b) | PK-30 |
| 7 | **PK-09** | Avisos e retomada | igual | espec §8 | espec §8 | — |
| 8 | **PK-31** | Vínculo automático da Mini | novo | `api/payments/card-machine-auto-link.ts`, `card-machine-inbox.service.ts`, `api/payments/payment-charges.service.ts` (só o ramo da caixa de entrada em `reconcileStuckCharges`), `api/payments/payment-attention.query.ts` (+ `CARD_MACHINE_UNLINKED`), `api/operational-alerts/alert.constants.ts` + `operational-alerts.service.ts`, espelhos (`scripts/lib/payment-live-evidence.mjs`, `web/lib/api.ts`, `GatewayPanel.tsx` + `parts/*.reports.ts`), `api/settings/dto/update-branch-settings.dto.ts` (`miniAutoLink`), `card-machine-auto-link.integration.spec.ts` (+ `test/jest-integration.json`) | INT `src/payments/card-machine-auto-link.integration.spec.ts` [S178-S180, S189, S195, S200, S233] (o executor é só job; GETS); UNIT `src/payments/payment-attention src/operational-alerts src/settings`; `node --test scripts/tests/payment-live-evidence.test.mjs`; WEB `src/lib/gateway-statement-reachability-contract.test.mjs` | — |
| 9 | **PK-10** | Rotas de operação | revisto | espec §8 + `CardTerminalContext.miniInbox` e `surfacePolicy` (`route`/`queue` vêm no PK-23) + **a saída humana da conta trocada sem dinheiro visto (D-59)**: "Liberar" por gerente com step-up, só depois de `terminalProviderExpiresAt` + 90 s, fecha a linha PENDING com `TERMINAL_ACCOUNT_CHANGED` com vigia de 24 h (solta a mesa e a Smart; o gerente afirma ter conferido o extrato da conta antiga; se o vínculo voltar a ela, a vigia lê a order e um pagamento tardio cai em LATE_PAYMENT, que nunca lança sozinho), com auditoria e a frase de tela da S62 | espec §8 + CTX [S199] + [S62] (liberar antes do prazo recusa; depois do prazo, só com step-up; a vigia arma) | — |
| 10 | **PK-11** | Pareamento Orders | igual | espec §8 | espec §8 | PK-35 |
| 10 | **PK-35** | Contrato do SmartApp (documento) | novo | `docs/design/maquininha/smartapp-contrato.md` (o §5 com os DTOs em TypeScript e os erros, **inclusive** `GET /terminal-app/v1/queue`, `device-payments` com `queueEntryId` e o fechamento por `onChargeFinal`, e a regra de posse: a sessão de operador grava `holdKind = TERMINAL_APP` e o Caixa só muda a posse de aparelho sem sessão viva). Os S212-S216 já estão no `cenarios.json` do PK-07 com dono `PK-SA`: este pacote não o edita | `cd apps/web; node --test src/lib/card-terminal-scenario-coverage.contract.test.mjs` verde (PK-SA não concluído); verificador independente | PK-11 |
| 11 | **PK-22** | Fila por maquininha (servidor) | novo | migração `20261016140000_maquininha_fila_da_point/migration.sql`, `prisma/schema.prisma`, `prisma/tenant-isolation.contract.json`, `api/payments/terminal-queue/{terminal-queue-machine.ts (+ spec QM), terminal-queue.constants.ts, terminal-queue.writer.ts, terminal-queue.service.ts, terminal-queue.view.ts}` (Q1-Q38, com Q5b, Q9a, Q10b, Q37 e o desvio `SMARTAPP` da Q38 sem POST), `api/payments/card-terminal-orders.service.ts` (`onChargeFinal`), `api/payments/payment-charges.service.ts` (reserva com `terminalQueueEntryId`, TTL da fila, `busy.kind`), `api/background-jobs/background-jobs.types.ts` + agendamento (`terminal-queue.tick`), `api/database/tenant-context.service.ts` (allowlist), `terminal-queue-indexes.integration.spec.ts`, `terminal-queue-lifecycle.integration.spec.ts` (+ `test/jest-integration.json`) | MIG; UNIT `src/payments/terminal-queue/terminal-queue-machine.spec.ts src/data-retention/retention-policy.spec.ts src/background-jobs`; INT `src/payments/terminal-queue/terminal-queue-indexes.integration.spec.ts` (duas abertas no mesmo alvo → P2002; duas em curso na mesma Smart → P2002; `PRINT_ONLY` não colide; entrada com `terminalId` ou `pendingTerminalId` da Smart de outra filial → violação de FK; `currentChargeId` de outra filial → violação; cobrança com `terminalQueueEntryId` de entrada de outra conta → violação) e TQL [S92, S95, S100-S110, S112-S117, S129, S135, S218, S224, S225, S229] (com GETS: o `GET /payments/terminal-queue` não despacha; QM: PARKED + `split` → Q25; Q9a com o caixa recebendo durante a impressão; Smart `SMARTAPP` → `APP_READY` e nenhum POST) | — |
| 12 | **PK-23** | Roteamento, turno e gatilho | novo | `api/payments/terminal-device-resolution.ts` (+ spec RES: modo `route`), `api/payments/payment-terminals.service.ts` + `.controller.ts` (`holder`, `release-holds`, `floorAreaId`), `api/payments/payments.controller.ts` + DTOs (rotas da fila, `live?mine=1`, contexto com `route` e `queue`), `api/bills/bills.service.ts` (ganchos em `requestPayment`, `split`, `resume`, registro e `closeBillWithin`; guardas S123 e S125), `api/table-sessions/` (rota e DTO `waiter`; o padrão `waiterId = user.sub` só para quem tem o papel de garçom, §1.4), `api/payments/payment-terminals.service.ts` (`holdKind`; `hold` de si mesmo grava `SELF`), `api/settings/dto/update-branch-settings.dto.ts` + serviço (regras da fila), `api/core-ai/chat-actions/settings-catalog.ts`, `api/cash-registers/cash-registers.service.ts` (fechamento solta posses), os 5 inventários (com `request-and-queue` separado de `terminal-queue`), `role-negative-authority.spec.ts`, `terminal-queue-routing.integration.spec.ts` (+ `test/jest-integration.json`), `web/lib/api.ts` + `api-routes-exist-contract.test.mjs` | UNIT `src/payments/terminal-device-resolution.spec.ts src/settings src/cash-registers src/bills/bills.service.spec.ts src/table-sessions`; INV; INT TQR [S84-S91, S93, S94, S111, S118, S120-S125, S127, S131, S231] e CTX [S119]; WEB `src/lib/api-routes-exist-contract.test.mjs` | — |
| 13 | **PK-24** | Impressão na Smart | novo | `api/payments/point-orders.port.ts` (`createPrintAction`, `getPrintAction`, `cancelPrintAction`), `mercadopago-point-orders.client.ts` (+ ADP), `api/payments/terminal-queue/point-print-prebill.ts` (+ spec PRN), `testing/fake-mercadopago-orders.transport.ts` (`imprimir`, `consultarImpressao`, `cancelarImpressao`), `test/fixtures/providers/mercadopago-orders/print-*.json` + manifesto, `terminal-queue.service.ts` (PRINTING, `printDue`: `PRE_BILL`, `TABLE_SLIP`, `TRIM_SLIP`, `PART_SLIP`), `payment-terminals.service.ts` + `.controller.ts` (`print-test` com a etiqueta), `terminal-queue-print.integration.spec.ts` (+ `test/jest-integration.json`) | UNIT `src/payments/terminal-queue/point-print-prebill.spec.ts src/payments/mercadopago-point-orders.client.spec.ts`; `node services/api/scripts/check-provider-goldens.mjs`; INT TQP [S96-S99, S126, S130, S136, S225] (S126 compara `Bill.totalCents`, nunca o valor da order; Q9a: dinheiro durante a impressão → nada vai à Smart) | PK-29 |
| 13 | **PK-29** | QR no ESC/POS (pré-conta e DANFE) | novo | `api/printing/escpos-encoder.ts` (`GS ( k`, modelo 2, correção M), `api/printing/escpos-documents.ts` (pré-conta com `qr?`), `api/printing/escpos.spec.ts` | UNIT `src/printing/escpos.spec.ts` (bytes exatos do `GS ( k` para um texto conhecido; texto acima do limite recusa; pré-conta com e sem QR byte a byte) e ESC [S222]. O F4 do plano fiscal usa o mesmo comando | PK-24 |
| 14 | **PK-25** | Fechar a conta sozinha ao quitar; liberar a mesa depois | novo | `api/bills/table-auto-release.service.ts` (passo 1: `BillsService.close` com o ator de sistema; passo 2, separado: `TableSessionsService.close` com o ator de sistema), `api/bills/bills.service.ts` (chamada depois do commit do registro; `close` aceita o ator de sistema), `api/table-sessions/table-sessions.service.ts` (ator de sistema; as recusas de `:698-738` viram desistência com motivo), `api/background-jobs/background-jobs.types.ts` + agendamento (`table.auto-release`), `api/database/tenant-context.service.ts` (allowlist), `api/settings/dto/update-branch-settings.dto.ts` (`autoCloseBillOnPaid`, `autoReleaseTableAfterPaidMin`), `table-auto-release.integration.spec.ts` (+ `test/jest-integration.json`) | UNIT `src/bills src/table-sessions src/background-jobs src/settings`; INT `src/bills/table-auto-release.integration.spec.ts` [S219, S220, S235] (inclui: `bill.closed` emitido uma vez; a sessão segue `OPEN` depois do passo 1; nada com cobrança viva ou fila aberta; uma conta paga real fecha pelo caminho de `BillsService.close`, e o fechamento de sessão sozinho recusa, `table-sessions.service.ts:617-627`; rascunho e produção pendente desistem com o texto de cada um; o status da mesa e um pedido novo depois do fechamento, lidos e provados) | — |
| 15 | **PK-41** | Dinheiro puro da Conta na Mesa | novo | `api/bill-pay-link/pay-link-money.ts` (+ spec) | UNIT `src/bill-pay-link/pay-link-money.spec.ts`: os 5 modos; soma das partes = total em 1…10.000 contas aleatórias; **as partes iguais do QR iguais às do `allocateCents` da equipe** para o mesmo total e N (o centavo nas primeiras); as cobranças da fila com `payLinkMode = EQUAL` contam em `left`; dispensa ≤ F; `left = 1` leva o resto; desconto pro rata; mínimo; `livreDoAlvo` com e sem `BillSplit`; CMM [S140, S142, S143, S146, S147, S170, S217] | PK-42 |
| 15 | **PK-42** | Migração da Conta na Mesa | novo | `migrations/20261017120000_conta_na_mesa/migration.sql`, `prisma/schema.prisma`, `prisma/tenant-isolation.contract.json`, `api/data-retention/retention-policy.ts` (+ spec), `api/bill-pay-link/bill-pay-link-indexes.integration.spec.ts` (+ `test/jest-integration.json`) | MIG; UNIT `src/data-retention/retention-policy.spec.ts`; INT do spec de índices (dois links ACTIVE na mesma conta → P2002; duas vivas do mesmo pagador → P2002; vencida + nova passa; `tokenHash` repetido → P2002; dois cortes vivos no link → P2002; cobrança da conta A com o `payLinkId` do link da conta B → violação de FK; corte com a entrada de outra conta → violação; `payLinkMode = EQUAL` sem link e sem entrada de fila → CHECK); `retention-policy.spec`: as duas colunas de hash sobrescritas com 64 zeros, nenhum CHECK reprova | PK-41 |
| 16 | **PK-43** | Núcleo da Conta na Mesa | novo | `api/bill-pay-link/{bill-pay-link.service.ts, bill-pay-link-token.ts, pay-link-view.ts, bill-pay-link.module.ts}`; ganchos em `api/payments/payment-charges.service.ts` (identidade "uma viva", reserva do QR, liquidação com W e itens, guarda QR7), `api/payments/payment-target-reservations.ts` (`excludeTarget` nunca tira cobrança do QR), `api/bills/bill-payment-targets.ts` (`livreDoAlvo` no registro), `api/bills/bills.service.ts` (`recalculateBill` com W e o teto W ≤ F; `:1709-1742` ignora QR; `:1921-1932` passa a `livreDoAlvo`; estorno total devolve W; guardas S172; `split()` recusa `BILL_LINK_DIVISION_ACTIVE`; `closeBillWithin` fecha o link), "Liberar o Pix do cliente" (QR5b), `api/documents/documents.service.ts` (`payLink` e `parts` no envelope), `api/settings/dto/update-branch-settings.dto.ts` (`billPayLink*`); `bill-pay-link.integration.spec.ts`, `bill-pay-link-race.integration.spec.ts` (+ `test/jest-integration.json`) | UNIT `src/bill-pay-link src/bills/bills.service.spec.ts`; INT CMI [S138, S139, S141, S144, S148, S153, S154, S156, S162, S164, S171, S222] (S162 com o estorno que devolve W: T volta a S + F − D; o teto W ≤ F na retomada; o `billItemId` da reserva conferido contra a conta do link) e CMR [S145, S155, S158, S172, S173, S175, S228] (S173 com `BillSplit` por alvo; Smart viva na mão no alvo inteiro + "Pagar tudo" → 409 e nenhum Pix emitido; Pix tardio com a Smart reservando o resto → devolução); `pnpm --filter api exec jest --config ./test/jest-unit.json src/payments/pix` (os specs do Pix da equipe passam sem edição) | — |
| 17 | **PK-44** | Rotas públicas, guarda e tetos | novo | `api/bill-pay-link/{bill-pay-link-public.controller.ts, bill-pay-link.guard.ts, bill-pay-link-not-found.filter.ts, bill-pay-link-throttle.guard.ts}`, `api/database/tenant-context.service.ts` (allowlist + `bindBillPayLinkTenant`), `api/config/release-capabilities.ts` (`BILL_PAY_LINK`) e os pontos que listam capacidades (espec §6.13), `api/config/env.schema.ts` (`BILL_LINK_TOKEN_SECRET[_PREVIOUS]`), inventários (+ `EXPECTED_PUBLIC_ROUTES`) | INV; UNIT `src/bill-pay-link/bill-pay-link.guard.spec.ts src/bill-pay-link/bill-pay-link-public.controller.spec.ts src/config`; CMG [S137, S165] (tempo constante em 200 chamadas, corpos iguais; reimpressão depois de girar o segredo: mesmo token pelo `_PREVIOUS`; girado duas vezes: token novo e o antigo dá 404); CMC [S167, S169]; `node scripts/check-release-capability-inventory.mjs` | — |
| 18 | **PK-45** | Rotas da equipe, evento e atenção | novo | `api/bill-pay-link/bill-pay-link.controller.ts`, `api/payments/payment-attention.query.ts` + espelhos, `api/operational-alerts/alert.constants.ts`, `operational-alerts.service.ts`, `web/lib/api.ts` + `api-routes-exist-contract.test.mjs` | INV; UNIT `src/payments/payment-attention src/operational-alerts`; INT CMI [S161, S163, S166] e a rota `release` (QR5b) com `bill.payment.register`; WEB `src/lib/api-routes-exist-contract.test.mjs` | — |
| 19 | **PK-46** | Corte da Smart pela fila | novo | `api/bill-pay-link/bill-pay-link-trim.service.ts`, `api/payments/terminal-queue/terminal-queue.service.ts` (Q34-Q36), `card-terminal-orders.service.ts` (o desfecho chama o corte; a consulta da order antes de cortar), `bill-pay-link-trim.integration.spec.ts` (+ `test/jest-integration.json`) | INT CMT [S149-S152, S221, S226, S227, S232, S234] com o dublê (consulta `created` → cancel sem `at_terminal` 202 → `canceled` → Q34 → ficha do corte → nova order com o livre; `at_terminal` → nenhum cancelamento; `processed` antes do corte; Pro 409; 45 s; cancelamento tardio; QR1 recusado → `ABORTED_RESERVE`; 3º corte recusado; Pix abandonado → Q37 → `PARTIAL_LEFT`; cobrança na mão); TQL [S217, S226]; o índice "uma viva por aparelho" nunca viola | — |
| 20 | **PK-12** | Componente único com motion | revisto | espec §8 + `mode="send"`, fases `in_queue`, `in_queue_grace`, `waiting_pix`, `printing`, `parked`, `.maq-glyph-paper`, keyframes `maq-print-*`, `link_suggested` com `origin: 'inbox'` (`CardTerminalMini.tsx`, `card-terminal-phase.js`) | WEB da espec + `src/lib/card-terminal-mini.behavior.test.mjs` [S199]; MOT com os keyframes novos atrás de `[data-maq-beat]`; CATRACAS-WEB; o componente bate com o PK-27 | — |
| 21 | **PK-33** | App do garçom enxuto (substitui o PK-13) | novo | `web/waiter/routes/WaiterCheckout.tsx` (bloco só com a regra ou com sugestão; sai `wt-terminal`), `WaiterTableDetail.tsx` ("Em quantas partes?"), `WaiterTables.tsx` (selos), `web/waiter/WaiterShell.tsx` (pílula das minhas mesas e da fila), `web/app/App.tsx` (partes), `web/waiter/waiter-v3.css` (só `--maq-dock-reserve`, ponto do azulejo, selo), `api/payments/payments.controller.ts` + `payment-charges.service.ts` (recusa `surface = WAITER` sem a regra), o "Falta R$ X · cobre só isto na Mini" no topo do checkout (D-55) e o "Mostrar QR" só de exibir (D-58), `terminal-surface-policy.integration.spec.ts` (+ `test/jest-integration.json`), `waiter-live-pill.behavior.test.mjs`, os testes do PK-13 | WEB `src/lib/waiter-checkout-journey.behavior.test.mjs src/lib/waiter-checkout-receipt.behavior.test.mjs src/lib/point-terminal-contract.test.mjs src/lib/haptics-contract.test.mjs src/lib/card-terminal-surfaces.behavior.test.mjs src/lib/waiter-live-pill.behavior.test.mjs` (com a regra ligada **e** desligada); INT `src/payments/terminal-surface-policy.integration.spec.ts` [S207]; SURF [S132, S208]; WPILL [S209, S210]; WTR [S186, S211, S230]; nenhuma háptica na pílula por Pix do QR (CE-B); INV; CATRACAS-WEB | — |
| 22 | **PK-14** | Mesa / PDV | revisto | espec §8 + `mode="send"`, "Pedir a conta e mandar" (rota `request-and-queue`), chip do garçom, os quatro `toast` do fluxo de cobrança (`TableOperationModal.tsx:1349`, `:1360`, `:1383`, `:1394`) trocados por retorno no slot | espec §8 + SURF [S88, S119]; nenhuma chamada a `toast` em `requestBill`, `resumeBill`, `closeAttendance` e `closeBill` (MOT/CMW); `table-operation-design.test.mjs` (coluna ≤ 515 px com bloco + linha da Mini simulada + linha da Conta na Mesa simulada) | — |
| 23 | **PK-15** | Conta | igual | espec §8 | espec §8 | PK-16 |
| 23 | **PK-16** | Vender | igual | espec §8 (+ `busy.kind = 'PRINTING'`) | espec §8 | PK-15 |
| 24 | **PK-17** | Caixa: o quadro | revisto | `web/components/cash/terminal-queue/TerminalQueueBoard.tsx`, `terminal-queue.css`, `web/lib/terminal-queue-board.js` (+ QB), `web/components/cash/PendingBillsPanel.tsx`, `CashCenter.tsx` (montagem; sai a faixa), `parts/{pt-BR,en-US}.cardTerminal.ts` (`board`, `lane`, `queue`, `parked`, `queueEnd`), `scripts/check-web-design-contract.mjs` | WEB `src/lib/terminal-queue-board.test.mjs src/lib/cash-terminal-queue.behavior.test.mjs src/lib/cash-payment-targets.behavior.test.mjs src/lib/caixa-avisos.behavior.test.mjs`; CQ [S100, S101, S109, S128, S129, S133-S135, S225] (fases `table_gap`, `ready`, `undo`; Paradas com `PARTIAL_LEFT` e `MONEY_HELD`); medida da fase mais alta do `.tq-lane-now`; CATRACAS-WEB | — |
| 25 | **PK-17B** | Caixa: pedir a conta e turno | novo | `CashTableRequestBar.tsx`, `ShiftTerminalsSheet.tsx`, `terminal-queue.css`, `parts/*.cardTerminal.ts` (`request`, `shift`, `print`) | WEB `src/lib/cash-terminal-queue.behavior.test.mjs src/lib/card-terminal-copy-lines.test.mjs`; CQ [S84, S85, S87, S89, S90, S92, S94, S236] (Enter só com o código exato; "Desfazer" de 5 s); CATRACAS-WEB | PK-47 |
| 25 | **PK-47** | Página pública da Conta na Mesa | novo | `apps/menu/conta.html`, `vite.conta.config.ts`, `vite.config.ts` (documento `'conta'`, fora dos blocos congelados), `package.json` (terceiro build), `serve.mjs` (`CONTA_PATH`, cabeçalhos, 404 do nome), `apps/menu/src/conta/{main,app,api,phase,view,render,motion,strings}.ts`, `conta.css`, CNP, CNV, CNM, `copy-lines.test.ts`, `apps/menu/conta-bundle.test.mjs` (o teto proposto, `contaJs ≤ 20 KiB` Brotli, desde já), `apps/menu/scripts/measure-conta-lines.mjs`; a edição de `apps/menu/performance-budget.test.mjs` fica para um commit separado no fim, depois da D-46 (até lá ele reprova no ramo, como o FREEZE) | MENU; MENU-BUILD; FREEZE (o lado da loja igual byte a byte); `node apps/menu/scripts/measure-conta-lines.mjs` (2 linhas a 360 e 390 px, claro e escuro, pt-BR e en-US, S137-S176); CNP [S138, S139, S146, S148, S149, S153, S156, S159, S168, S176]; CNV [S137, S141, S144, S157, S169, S170]; a faixa "Falta R$ X: cobre só isto na maquininha" (D-55) e a fase `staff_released` (S228) | PK-17B |
| 26 | **PK-32** | Caixa de entrada na tela | novo | `web/components/billing/card-terminal/{MiniInbox.tsx, MiniInboxRow.tsx, MiniInboxTargetPicker.tsx, use-card-machine-inbox.ts, mini-inbox.css}`, `web/lib/card-machine-inbox.js` (+ `.d.ts`), `CashCenter.tsx` (seção em `.cash-exceptions`), `PendingBillsPanel.tsx` (âncora do voo, `data-mni-peer`), `PaymentPanel.tsx` e `BillDetailPanel.tsx` (variante `compact`), `parts/*.cardTerminal.ts` (`inbox`), `scripts/check-web-design-contract.mjs` | WEB `src/lib/card-machine-inbox.test.mjs src/lib/mini-inbox.behavior.test.mjs src/lib/card-terminal-mini.behavior.test.mjs src/lib/card-terminal-motion-contract.test.mjs src/lib/card-terminal-copy-lines.test.mjs src/lib/cash-payment-targets.behavior.test.mjs src/lib/caixa-avisos.behavior.test.mjs`; INBB [S177, S178, S182, S187, S190-S192, S201, S202]; MOT para `mini-inbox.css`; CATRACAS-WEB | — |
| 27 | **PK-48** | Telas da equipe da Conta na Mesa | novo | `web/components/billing/conta-na-mesa/{ContaNaMesaLane.tsx, ContaNaMesaStage.tsx, use-pay-link.ts, conta-na-mesa.css}`, `web/lib/conta-na-mesa-phase.js`, `PaymentPanel.tsx`, `PendingBillsPanel.tsx` (chip "QR · n de N"), `TerminalQueueBoard.tsx` (bandeja "Pelo QR"), `floor-map/StudioTableBadge.tsx`, `documents/PreBillDocument.tsx`, `parts/{pt-BR,en-US}.contaNaMesa.ts`, `web/i18n/index.ts`, `scripts/lib/journey-smoke-contract.mjs`, `scripts/check-web-design-contract.mjs`, CMW, `conta-na-mesa-copy-lines.test.mjs` | WEB `src/lib/conta-na-mesa-surfaces.behavior.test.mjs src/lib/conta-na-mesa-copy-lines.test.mjs src/lib/table-operation-design.test.mjs src/lib/motion-language-contract.test.mjs`; CMW [S160, S166, S174, S230] ("Liberar o Pix do cliente" na linha recolhida e na bandeja "Pelo QR"; o pé da pré-conta com o aviso da Mini); nenhum `toast` importado; CATRACAS-WEB | — |
| 28 | **PK-18** | Configurações > Recebimento | revisto (absorve o PK-34) | `web/components/settings/PointTerminalPanel.tsx` (seletor "Como o seu salão cobra" no topo, com "Ajustes finos" recolhido; assistente + Setor + Imprimir teste/etiqueta + blocos do §7.7), `parts/{pt-BR,en-US}.settings.ts`, `point-terminal-panel.behavior.test.mjs`, `point-terminal-unpair.behavior.test.mjs`, `point-terminal-contract.test.mjs:476-598` | WEB nos 3 arquivos (várias em serviço, reinício pendente, 412, `store_pos_not_found`, setor, `printCapability`, cada regra com o texto de efeito, Conta na Mesa escondida sem a capacidade; cada opção do seletor grava exatamente a tabela do §7.7; mexer numa chave mostra "Personalizado"; a Conta na Mesa sem impressora mostra o caminho do S230); `pnpm check:web:i18n`; CATRACAS-WEB | PK-19 |
| 28 | **PK-19** | Caixa, D+1, nota | revisto | espec §8 + bloco "Mini sem conta" no fechamento | espec §8 + `cash-registers.service.spec` [S206] | PK-18 |
| 29 | **PK-20** | Liberação por filial | igual | espec §8 | espec §8 | — |
| 30 | **PK-28** | Repino do congelamento (uma vez) | novo | `services/api/src/public-store/payment-rail-freeze.spec.ts` (`PAYMENTS_MANIFEST` + cabeçalho com a data e a frase do dono da D-47 e a lista de arquivos de `payments/**` mudados com o porquê); `apps/menu/payment-rail-freeze.test.mjs` só se algum bloco da loja mudou (o desenho diz que não) | **Só depois da D-47 por escrito.** FREEZE verde; `git diff --stat main -- services/api/src/payments` igual à lista do cabeçalho; os specs de Pix, cartão online e estorno passam sem edição (`pnpm --filter api exec jest --config ./test/jest-unit.json src/payments src/public-store`); verificador independente de pagamento | — |
| 31 | **PK-49** | Bateria e medidas da Conta na Mesa | novo | `scripts/drill-pay-link-sandbox.mjs` (dois "celulares" + Smart virtual `NEWLAND_N950__SBX0000001` pela fila: divisão em 3, um sem serviço, corte em `created` e recusa em `at_terminal`, quitação com o fechamento automático da conta, "Liberar o Pix do cliente", Pix tardio com devolução), `docs/releases/evidence/pay-link-drill-<data>.md` | `node scripts/drill-pay-link-sandbox.mjs` verde (credencial de teste); bench da página em Chrome móvel (zero quadros depois de CP-F); contraste nos dois temas; QR impresso a 58 mm lido por 3 celulares; vídeo de CP-D, CP-G, CP-H, CE-B | — |
| 32 | **PK-21** | Bateria, medidas e verificação final | revisto | espec §8 + a bateria da fila e da Mini | `node scripts/drill-point-orders-sandbox.mjs --fila` (duas mesas, divisão em 3, pular, recusar 3×, vencer, imprimir); `cd apps/web; node scripts/measure-terminal-card-lines.mjs` (S01-S136, S177-S211 e S217-S236 a 360 e 390 px); **carga do caixa no pico** (simulação de 20 contas em 30 min com 3 Smarts, uma delas de setor com 3 mesas: toques e segundos do caixa por conta, meta ≤ 3 toques e ≤ 10 s do aviso à Smart imprimindo; toques por pedido lançado da comanda de papel, D-17; **pulos por conta** com 3 mesas na mesma Smart); os specs GETS; `pnpm bench:web:mac-intel` (cartão em `on_device`, 4 raias × 12 linhas, 10 linhas na caixa de entrada: zero quadros parados); contraste; `pnpm --filter api build; pnpm --filter api lint; pnpm --filter api test:unit; pnpm --filter web test; pnpm --filter @restaurant-os/menu test`; por fim `pnpm gate:local` com `TEST_DATABASE_URL` (~45 min, nada em paralelo); verificador independente | — |

**Fora desta lista:** PK-13 (substituído pelo PK-33); PK-26 (pedir a conta pelo QR da mesa, reverte `public-order.service.ts:777-797`, depende da D-15); PK-34 (absorvido: tela no PK-18, DTO no PK-31); PK-SA (o SmartApp, só com o "sim" do MP).

**Dependências que a ordem respeita:** PK-30 depois de PK-04 e PK-06; PK-22 depois de PK-07 e PK-30 (`bill-payment-targets.ts`); PK-46 depois de PK-22 e PK-43; PK-12 depois de PK-10, PK-22 e PK-30 (tipos); PK-33 depois de PK-12, PK-22 e PK-30; PK-32 e PK-48 depois de PK-17; PK-47 depois de PK-44 (a D-46 só destrava, no fim, a edição do `performance-budget.test.mjs`); PK-18 depois das três migrações (as colunas existem); PK-28 depois do último pacote que toca `payments/**` (PK-20); PK-27 antes de toda tela nova (PK-12 em diante).

---

## 9. Decisões do dono (no fim, com a proposta padrão) e o que segue NÃO MEDIDO

### 9.1 Decisões

**As que mudam o que dá para mesclar (primeiro):**

| # | Decisão | Proposta padrão |
| --- | --- | --- |
| **D-6** | Comprar (ou pegar emprestada) uma Point Smart 2 | **Sim, uma, antes do PK-21.** É a única que recebe valor, imprime a pré-conta e roda SmartApp; sem ela a fila só é provada no simulador e no dublê |
| **D-47** (ampliada) | Aprovar por escrito a mudança em `services/api/src/payments/**`, hoje congelado | **Sim, uma vez, no fim**, cobrindo a P1 da Mini já commitada (`891d09d2`), a maquininha, a fila, a caixa de entrada e a Conta na Mesa; o PK-28 repina citando a frase. Sem ela, nenhum pacote de dinheiro mescla |
| **D-46** | Teto de bytes da página do QR | **Teto próprio de 20 KiB Brotli** para `conta-*.js`, fora da soma da loja; a loja continua em 246.246 B. O PK-47 **não espera**: nasce com o teto num teste próprio; só a edição do `performance-budget.test.mjs` fica para depois deste "sim" |
| D-3, D-4, D-5, D-7, D-9, D-10, D-11 | (espec §9) | continuam; D-11 ampliada: o contador confere também o Pix pago na Smart (`tPag` 17 integrado) e o serviço dispensado na nota |
| T9 / D-18 | Mensagem ao time de Negócios do MP | **Mandar as 16 perguntas do §5.6**, P1, P3, P4, P14, P2 primeiro |
| T5 (ampliado) | Pagamento real pequeno na Mini, com estorno | Medir também: a descrição digitada chega em `description`? `point_of_interaction.type` distingue a Mini? há serial da Mini no pagamento? |
| **T6** (agora visível) | A loja tem impressora? (térmica no caixa, ou só a Smart, ou nenhuma) | **Responder antes de ligar a Conta na Mesa (D-40)**: sem impressora e sem Smart, o QR só aparece em "Mostrar QR" (tablet do caixa ou celular do garçom, D-58, S230); a contingência da nota fiscal também depende dela |
| **D-20** (revê D-2e só na fila; **reverte o plano**) | Pix e vale-refeição na tela da Smart, pela fila (sem `default_type`) | O plano escrito deixou "Pix na maquininha" **fora** (`nota-fiscal-e-maquininha-decisao-do-dono-2026-10-15.md:275`). **Proposta: sim**, com o "sim" por escrito, porque o cliente escolhe na Smart sem o garçom ter celular: Pix na Smart entra como `PIX_ONLINE` (fora da gaveta, grupo de pagamento do Pix na nota) e o vale-refeição como `VOUCHER` (código fiscal 11, migração `20260818010000_vale_refeicao_no_link`; o contador confere, D-11). **Até o "sim":** a fila manda `debit_card`, o §0 diz "débito ou crédito" e um meio sem lançamento vai para Paradas (S229). Se o PK-01 mostrar que dá para excluir o vale-refeição, a filial que não aceita o exclui. Ao aprovar, o plano tira "Pix na maquininha" de "Fora deste plano" (§1.9) |

**Visual:**

| # | Decisão | Proposta padrão |
| --- | --- | --- |
| D-1 | (aprovada em 15/10) | continua: a v1 é lei visual |
| **D-1b** | O desenho desta v2 (§0, §2, §3, §4, §7) vale como lei visual das superfícies novas? | **Sim, a mesma regra do D-1**: o código de tela segue esta especificação; o dono confere o mockup do PK-27 no fim, junto da bateria |

**Fila e Smart:**

| # | Decisão | Proposta padrão |
| --- | --- | --- |
| D-12 | Gatilho: só o botão, ou também o envio automático ao pedir a conta | Botão sempre; automático por filial, **desligado**, com respiro de 15 s |
| D-13 | Smart por garçom ou por setor | **Setor** como base, configurado uma vez no pareamento (a etiqueta com o apelido sai para colar no aparelho); o garçom como camada do turno, **opcional**, feita no Caixa, sem ritual diário obrigatório. A rota "do garçom" só vale com posse gravada pelo turno e garçom com o papel de garçom (§1.4) |
| D-14 (funde a D-51; **revista**) | O que acontece no último centavo | **Duas coisas separadas.** (1) **Fechar a conta sozinha** (a nota sai): ligado sempre que a fila ou a Conta na Mesa estiverem ligadas; é o que a regra 8 pede ("fecha quando o último centavo entra"). (2) **Liberar a mesa no mapa:** não; a mesa fica "Paga · ocupada" até alguém tocar "Liberar mesa", porque o cliente costuma ficar para o café; regra opcional "liberar N minutos depois de paga" (desligada) |
| D-15 | Pedir a conta pelo QR da mesa (reverte uma decisão escrita no código) | **Depois** (PK-26 fora desta onda), **mas é a peça que tira o caixa do laço**: sem celular, todo pedido de conta passa pelo caixa (§0). Se a medida do PK-21 mostrar o caixa acima da meta no pico, a proposta muda para **antecipar o PK-26** para logo depois do PK-21. Você pode antecipar já |
| D-16 | O CTA "Cobrar na Salão 1" no celular do garçom | **Sai por padrão**; volta com a regra "Cobrar pelo celular do garçom"; a pílula fica |
| D-17 | Como o garçom lança pedido sem celular | **Hoje:** comanda de papel + o caixa lança no painel da mesa que já existe, ou um tablet fixo no salão com o app do garçom. O PK-21 mede os toques por pedido lançado; acima da meta, abre-se um pacote de tela de lançamento rápido antes da piloto. **Depois:** SmartApp |
| D-19 | Respiro do envio automático | 15 s (0 a 120) |
| D-20 | (subiu para "As que mudam o que dá para mesclar": reverte o plano escrito) | — |
| D-21 | O que é "pular" na Smart | Fim da fila e 90 s de espera; na 2ª vez a mesa para no Caixa |
| D-22 | Recusa na fila | A Smart cobra de novo em 1,5 s; na 3ª recusa seguida a mesa para |
| D-23 | Prazo da order da fila | 15 min (na mão continua 5 min) |
| D-24 | Ficha impressa antes de cada parte | Desligada. A **ficha da mesa** ("MESA 12" grande) sai sempre que a mesa muda depois de a pré-conta já ter saído e quando a mesa volta depois de pulada ou parada; ela não depende desta decisão |
| D-25 | Soltar as Points ao fechar o caixa | Sim |
| D-26 | Escolher o garçom da mesa no painel | Chip opcional "Garçom: João ▾"; vazio = setor |
| D-27 | Ficha do turno a cada troca de posse | Sim, se a Smart imprime |
| D-2g | Via do vendedor na Smart (`printOnTerminal`) | Desligada (mais rápido; a pré-conta já é papel) |
| **D-56** | Espera entre **mesas** na mesma Smart | **25 s** entre o papel da próxima mesa e o valor dela (20 a 30 s; a D-8 ajusta no aparelho; se o PK-01 provar que a `description` aparece na tela, pode cair). Entre partes da **mesma** mesa, 4 s. Regra opcional "Próxima mesa só pelo caixa" (desligada) |
| **D-59** | Conta do Mercado Pago trocada com a cobrança acesa na Smart e sem dinheiro visto (S62: a order em `created`/`at_terminal`/`action_required`). Hoje a linha fica aberta com atenção e o aviso de dinheiro preso, segurando a mesa e a Smart; só o vínculo voltar à conta antiga a destrava | **O gerente libera com step-up depois de `terminalProviderExpiresAt` + 90 s, com vigia de 24 h** (PK-10). Antes do prazo o cliente ainda pode pagar na conta antiga, e liberar abriria a segunda cobrança da mesa; depois dele a order já venceu no provedor. A credencial nova não enxerga a conta antiga, então a vigia só lê um pagamento tardio se o vínculo voltar a ela (e ele nunca lança sozinho): por isso a liberação pede ao gerente que confira o extrato da conta antiga. Alternativa: exigir o vínculo antigo de volta (mais seguro, pode prender a mesa por horas) |
| **D-57** | Configuração em um toque: "Como o seu salão cobra" | **Sim**: três opções no topo de Recebimento ("Garçom com a Smart (sem celular)", "Garçom com a Mini e o celular", "Tudo no caixa"), cada uma gravando a combinação certa; as chaves individuais em "Ajustes finos", recolhido (§7.7). Cumpre a regra 4 ("começar em horas") sem 12 chaves soltas |

**Mini e garçom:**

| # | Decisão | Proposta padrão |
| --- | --- | --- |
| D-2f (revista) | Vínculo automático da Mini quando inequívoco | **Desligado.** Ligado: só "conta pedida, valor único em toda a filial, nenhum gêmeo em 15 min", 20 s à vista com "Não vincular", nunca para soma, parcial ou dica |
| D-30 | Quem marca "Não é de conta" | Só quem tem `cash_register.manage` (some da lista, nunca do fechamento) |
| D-31 | Mini sem conta trava o fechamento? | **Não trava, avisa** com total e lista |
| D-32 | Gorjeta na Mini acima da conta (e `tipAmount` no SmartApp) | Não aceita no vínculo até existir gorjeta no cartão no MaWall |
| D-33 (**revista**) | Ensinar o garçom a escrever a mesa na descrição do app do MP | **Não ensinar** (seria um passo a mais no aparelho do garçom, contra "Mini sem nada a mais"). Se a descrição vier por acaso com o número da mesa, o MaWall aproveita como dica; nunca libera o automático |
| D-34 | Reservar agora `sdk`, `TERMINAL_APP` e `SMARTAPP` (e `QUEUE`) na migração do PK-04, ainda fora do git | **Sim** (custa quatro valores hoje; depois exigiria `DROP CONSTRAINT`, bloqueante) |
| D-35 | Login do garçom no SmartApp | PIN de 4 a 6 dígitos por usuário, com bloqueio por tentativas; aparelho preso à filial por código de pareamento |
| D-36 | "Anexar comprovante" a um cartão anotado à mão | Sim, por quem tem `bill.payment.register`; não mexe no dinheiro |
| **D-55** | Com a Mini e a Conta na Mesa, como o garçom sabe quanto falta | **Avisar, sem prometer proteção:** a pré-conta imprime "Pagou parte pelo QR? Mostre ao garçom o que falta"; a página do QR mostra em destaque "Falta R$ X: cobre só isto na maquininha"; o app do garçom (se usado) mostra o mesmo. Cobrança a mais vira `OVER` na caixa de entrada e aparece no fechamento (S223). Com a Mini, a Conta na Mesa **detecta**; só a Smart pela fila **protege** |
| **D-58** | Sem impressora, onde o cliente vê o QR | **"Mostrar QR"** no tablet do caixa virado para a mesa e, opcional, no app do garçom, no celular que já existe por causa da Mini (só exibe, não cobra; não contraria "Mini sem nada a mais" porque é opcional). O QR da mesa apontando para a conta pedida depende da D-15 |

**Conta na Mesa:**

| # | Decisão | Proposta padrão |
| --- | --- | --- |
| D-40 | Ligar por filial | **Desligado** até a bateria do PK-49; liga primeiro na piloto |
| D-41 | O cliente pode desmarcar os 10 % da parte dele | **Sim, só ligar/desligar**, a filial pode desligar; confirmar a leitura jurídica com o contador |
| D-42 | Aumentar o serviço pelo QR | Não nesta versão |
| D-43 | O QR pode tirar a parte do cliente de uma cobrança viva na Smart | **Sim, só em cobrança da fila na Smart e só com a order em `created`** (ninguém começou a pagar nela), com a ficha do corte impressa antes do valor novo; nunca com o cliente na tela (`at_terminal`), nunca na Pro nem na mão; no máximo 2 cortes por entrada |
| D-44 | Prazo da reserva do Pix do cliente | O menor que o MP aceitar, alvo 10 min, com cancelamento no provedor quando o pagador desiste; senão 30 min e sem "Desistir". **Em qualquer caso**, a equipe tem "Liberar o Pix do cliente" já, só no MaWall (QR5b, §3.9): se o cliente pagar mesmo assim, o valor entra se couber ou volta para ele |
| D-45 | Devolver sozinho o Pix que chega depois | Sim, com alerta ao gerente |
| D-48 | Cartão online na página | Não; só Pix |
| D-49 | Nomes das partes da divisão da equipe | Não: "Parte 2 de 3" |
| D-50 | Papel na Smart quando a mesa quita pelo QR | Não. **Exceção:** quando o QR corta a cobrança que está na Smart, sai uma ficha curta antes do valor novo ("MESA 12 · Pix do cliente R$ 46,23 · Falta R$ 138,67"), para o papel não mentir |
| D-52 | Inglês automático pela língua do celular | Sim, com troca PT · EN |
| D-53 | CPF na nota pela página | Não nesta versão |
| D-54 | Pedir avaliação depois de pagar | Não nesta versão |

As decisões da espec §9 que não aparecem aqui (D-2a, D-2b, D-2c, D-2d, D-8) continuam como estão; a D-8 (bateria real) ganha os itens do PK-01 revisto (o que a tela mostra numa order, tempo da impressão, intervalo até aceitar a próxima, motivo do cancelamento no aparelho, order depois de `action_required`, impressão liberada pelo Suporte), e os números entram nas constantes do §2.9 antes de liberar a filial, inclusive `TERMINAL_QUEUE_NEXT_TABLE_GAP_MS` (D-56), medida com o garçom saindo de uma mesa para a outra.

### 9.2 O que segue NÃO MEDIDO (só o provedor, o aparelho ou uma execução respondem)

- **Smart e Orders:** o que a tela mostra numa order além do valor (P14, decide a espera entre mesas, D-56); se o pagamento da order herda o `external_reference` (decide a S197 e o passo 0 do §4.2); se a Smart deixa trocar para crédito com `default_type = debit_card`; se dá para excluir o vale-refeição; se o cancelamento **sem** `x-allow-cancelable-status` é recusado em `at_terminal` (o corte, §3.3); quanto tempo a impressão ocupa a fila e quanto depois de `processed` a Smart aceita a próxima (`TERMINAL_QUEUE_NEXT_GAP_MS`); se o cancelamento no aparelho chega sempre como `canceled_on_terminal`; order nova depois de `action_required`; a sintaxe exata das tags de impressão e a largura em colunas; repetir a chave de uma ação de impressão; se a impressão por API exige liberação do Suporte; se o simulador imprime; Pix pelo QR presencial na Smart sem `default_type`; tudo o que a espec §9 já lista.
- **Pix da Conta na Mesa:** o mínimo de `date_of_expiration`; o cancelamento de Pix pendente; os dados do pagador na consulta; o mínimo de valor; o nome do recebedor que o banco mostra; se o webhook `payment` do Pix do QR chega com a mesma assinatura do Pix da equipe (esperado).
- **Mini:** o limite de chamadas de `/v1/payments/search`; se a descrição digitada no app chega; `point_of_interaction.type` da Mini; serial do leitor no pagamento; duas filiais com a mesma conta do MP (a unicidade de `externalAccountRef` não foi lida até o fim); onde o webhook de pagamento estornado da Mini cai hoje (S200).
- **Código que ninguém leu até o fim:** se `BillsService.close` e o fechamento de sessão aceitam ator de sistema sem permissão extra (PK-25); o que `closeBillWithin` faz com o status da mesa e o que acontece com um pedido novo numa sessão de conta fechada (o café depois de pagar, PK-25); o critério exato de "papel de garçom" para a rota `TABLE_WAITER` (só a chave `waiter` de `rbac-catalog.ts:602` foi lida, PK-23); se o registro da Mini aceita o ator de sistema (PK-31); o ponto exato do cancelamento de conta para a guarda S172; o componente exato do ladrilho do salão; a língua do papel pela regionalização da filial.
- **Execução:** o FREEZE reprova hoje (deduzido do código e da contagem, não rodado); se o Postgres local de teste já aplicou a migração do PK-04 (o checksum da emenda, §8.2); a carga real do caixa no pico (PK-21); a carga do relógio de 5 s; os bytes do chunk `conta-*.js` e da parte `cardTerminal` crescida; o teto efetivo por IP com a mesa inteira no Wi-Fi da casa; a legibilidade do QR de ~85 caracteres a 58 mm; a altura real das células fixas novas (PK-27 mede).
- **SmartApp:** tudo do §5.6.

---

## 10. Achados recusados

As duas revisões independentes de 15/10 trouxeram 43 achados (3 bloqueantes, 21 importantes, 19 menores). Os fatos de código em que eles se apoiam foram relidos nesta correção (§1.2: `bills.service.ts:1709-1742`, `:1921-1932`, `:2508-2598`, `:3272-3287`; `payment-target-reservations.ts`; `payment-charges.service.ts:1389`, `:1519-1528`, `:1553-1610`, `:214-223`; `table-sessions.service.ts:365`, `:448`, `:617-738`, `:770-781`; `TableOperationModal.tsx:1340-1396`; `card-machine-payments.service.ts:218-224`, `:435-460`; `schema.prisma:4486`, `:4889`, `:8825`, `:8832`; `test/jest-integration.json`; a decisão escrita, `:37`, `:142`, `:275`) e conferem.

**Nenhum achado foi recusado.** Quatro foram aceitos numa forma diferente da sugerida, com o motivo:

| Achado | Sugestão | O que entrou | Por quê |
| --- | --- | --- | --- |
| W maior que F depois da retomada | recusar (409) a mudança, ou limitar W a F | limitar W a F no `recalculateBill`, com auditoria (§3.7) | recusar travaria o novo pedido de conta da mesa (o F é recalculado ao pedir a conta), que é pior do que perder a dispensa de um serviço que deixou de existir |
| Caixa como gargalo: "desenhar ou referenciar a tela de lançamento rápido da comanda de papel" | desenhar ou referenciar | referenciar o painel da mesa que já existe, medir os toques no PK-21 e abrir o pacote da tela só se passar da meta (§1.7, D-17) | desenhar uma tela nova sem a medida do pico seria adivinhar; a medida e o gatilho do pacote ficaram escritos |
| Ficha da mesa ao trocar de mesa ou voltar depois de pulada | ligar o `PART_SLIP` (D-24) por padrão nesses casos | ficha própria `TABLE_SLIP`, sempre ligada, independente da D-24 (§2.4) | a D-24 é sobre partes da mesma mesa; misturar as duas faria quem desliga a ficha de partes perder também a da mesa |
| Mesa aberta pelo caixa | deixar `waiterId` vazio ao abrir pelo Caixa ou pelo painel | o padrão `user.sub` só vale para quem tem o papel de garçom; quem não é garçom abre com `waiterId` vazio; e a rota `TABLE_WAITER` ainda exige posse de turno (§1.4) | "pelo painel" também é usado pelo garçom num tablet fixo; o critério certo é quem abre, não onde |

Uma citação foi ajustada: a chave composta de `PaymentTerminal` está em `schema.prisma:8825` (a revisão citou `:8824`).
