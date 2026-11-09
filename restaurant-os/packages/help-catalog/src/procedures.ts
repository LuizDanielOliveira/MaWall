import type { HelpProcedure, LocalizedText } from "./types.js";
import { MARKETING_HELP_PROCEDURES } from './marketing-procedures.js';

const text = (ptBR: string, enUS: string): LocalizedText => ({
  "pt-BR": ptBR,
  "en-US": enUS,
});

const step = (
  acaoPt: string,
  acaoEn: string,
  esperaPt: string,
  esperaEn: string,
) => ({ action: text(acaoPt, acaoEn), expect: text(esperaPt, esperaEn) });

const problema = (
  sintomaPt: string,
  sintomaEn: string,
  saidaPt: string,
  saidaEn: string,
) => ({ symptom: text(sintomaPt, sintomaEn), resolution: text(saidaPt, saidaEn) });

/**
 * PROCEDIMENTOS DA CENTRAL DE AJUDA — como se faz, não o que existe.
 *
 * O catálogo nasceu descrevendo ESTRUTURA: quais telas existem, quais botões
 * elas têm, qual permissão cada um exige. Isso serve para auditar cobertura e
 * não serve para nada quando o salão está cheio e alguém precisa saber como
 * transferir uma mesa. Todas as páginas exibiam a mesma frase — "o procedimento
 * detalhado aguarda validação humana" — porque nem campo para guardar o
 * procedimento existia.
 *
 * O QUE ESTÁ ESCRITO AQUI segue a operação real do restaurante, na ordem em que
 * ela acontece num dia: abrir o caixa, receber o cliente, mandar para a
 * cozinha, cobrar, fechar. Cada passo diz o que fazer E como confirmar que
 * funcionou, porque instrução sem confirmação deixa quem segue sem saber se
 * pode avançar.
 *
 * CADA PROCEDIMENTO CARREGA `troubleshooting` junto, e não numa seção separada:
 * a dúvida aparece no instante em que o passo falha, e mandar a pessoa procurar
 * noutro lugar é exatamente onde a ajuda se perde.
 *
 * `contentStatus: "REVIEWED"` só é honesto depois que alguém da operação leu e
 * confirmou. Os que estão aqui foram escritos a partir do comportamento do
 * código; ficam como `STRUCTURAL_ONLY` até esse aceite, e a tela diz isso.
 */

const abrirTurno: HelpProcedure = {
  procedureId: "cash.open-shift",
  title: text("Abrir o caixa e começar o dia", "Open the register and start the day"),
  whenToUse: text(
    "Antes do primeiro pedido do dia. Sem turno aberto o sistema recusa cobranças e pagamentos — é proteção, não travamento.",
    "Before the first order of the day. With no open shift the system refuses charges and payments — that is protection, not a malfunction.",
  ),
  preconditions: [
    text(
      "Você precisa da permissão de operar o caixa (cash_register.manage).",
      "You need the register operation permission (cash_register.manage).",
    ),
    text(
      "Tenha em mãos o valor em dinheiro que fica na gaveta como troco inicial.",
      "Have at hand the cash amount left in the drawer as the opening float.",
    ),
  ],
  steps: [
    step(
      "Abra Caixa no menu lateral.",
      "Open Register from the side menu.",
      "A tela mostra “nenhum turno aberto” e um botão de abertura.",
      "The screen shows “no open shift” and an opening button.",
    ),
    step(
      "Clique em Abrir turno e informe o valor inicial da gaveta.",
      "Click Open shift and enter the drawer's opening amount.",
      "O turno passa a aparecer no topo com a hora de abertura e o seu nome.",
      "The shift appears at the top with its opening time and your name.",
    ),
    step(
      "Confira o valor lançado contra o dinheiro físico antes de sair da tela.",
      "Check the entered amount against the physical cash before leaving the screen.",
      "O saldo esperado do caixa começa igual ao que você contou.",
      "The register's expected balance starts equal to what you counted.",
    ),
  ],
  outcome: text(
    "O turno fica aberto, o restaurante aceita pedidos e cobranças, e todo movimento passa a ser atribuído a este turno na conferência do fim do dia.",
    "The shift is open, the restaurant accepts orders and charges, and every movement is attributed to this shift in the end-of-day reconciliation.",
  ),
  troubleshooting: [
    problema(
      "O botão de abrir turno não aparece.",
      "The open shift button does not appear.",
      "Já existe um turno aberto — possivelmente de outro operador ou do dia anterior. Feche-o antes de abrir um novo.",
      "A shift is already open — possibly from another operator or the previous day. Close it before opening a new one.",
    ),
    problema(
      "O sistema recusa uma cobrança dizendo que não há turno.",
      "The system refuses a charge saying there is no shift.",
      "O turno foi fechado no meio do serviço. Abra um novo turno; os pedidos em aberto continuam válidos.",
      "The shift was closed mid-service. Open a new shift; open orders remain valid.",
    ),
  ],
  requiredPermissions: ["cash_register.manage"],
  permissionMode: "all",
  surfaceIds: ["dashboard.cash.main"],
  contentStatus: "STRUCTURAL_ONLY",
};

const atenderMesa: HelpProcedure = {
  procedureId: "floor.serve-table",
  title: text("Receber o cliente e abrir a mesa", "Seat the guest and open the table"),
  whenToUse: text(
    "Quando o cliente senta. Abrir a mesa é o que cria a comanda onde todos os pedidos daquele grupo se acumulam.",
    "When the guest sits down. Opening the table is what creates the tab where all of that group's orders accumulate.",
  ),
  preconditions: [
    text("O turno precisa estar aberto.", "The shift must be open."),
    text(
      "A mesa precisa estar livre no mapa do salão — se estiver suja, limpe-a primeiro.",
      "The table must be free on the floor map — if it is dirty, clear it first.",
    ),
  ],
  steps: [
    step(
      "No Mapa do salão, toque na mesa que o cliente ocupou.",
      "On the Floor map, tap the table the guest took.",
      "Abre o painel da mesa com o estado atual e as ações disponíveis.",
      "The table panel opens with the current state and available actions.",
    ),
    step(
      "Escolha Abrir mesa e informe quantas pessoas sentaram.",
      "Choose Open table and enter how many people are seated.",
      "A mesa muda de cor no mapa e passa a contar o tempo de permanência.",
      "The table changes colour on the map and starts counting dwell time.",
    ),
    step(
      "Confira o número de pessoas: é ele que divide a conta depois.",
      "Check the guest count: it is what splits the bill later.",
      "O painel mostra o número informado ao lado do nome da mesa.",
      "The panel shows the entered count beside the table name.",
    ),
  ],
  outcome: text(
    "A mesa fica ocupada, com comanda aberta e cronômetro rodando. A partir daqui todo pedido lançado nela entra na mesma conta.",
    "The table is occupied, with an open tab and a running timer. From here on, every order placed on it joins the same bill.",
  ),
  troubleshooting: [
    problema(
      "A mesa aparece como suja e não deixa abrir.",
      "The table shows as dirty and will not open.",
      "Use Liberar mesa no painel para marcá-la como limpa; o registro de quem liberou fica na trilha.",
      "Use Clear table in the panel to mark it clean; who cleared it is kept in the audit trail.",
    ),
    problema(
      "Abriu a mesa errada.",
      "You opened the wrong table.",
      "Se ainda não houver pedido, cancele a abertura no próprio painel. Com pedido lançado, use Transferir mesa.",
      "With no order yet, cancel the opening in the panel. With an order placed, use Transfer table.",
    ),
  ],
  requiredPermissions: ["table.view"],
  permissionMode: "all",
  surfaceIds: ["dashboard.floor.main"],
  contentStatus: "STRUCTURAL_ONLY",
};

const enviarPedido: HelpProcedure = {
  procedureId: "floor.send-order",
  title: text("Lançar o pedido e mandar para a cozinha", "Place the order and send it to the kitchen"),
  whenToUse: text(
    "Assim que o cliente pede. O pedido só chega à cozinha quando é enviado — enquanto estiver em rascunho, ninguém do outro lado o vê.",
    "As soon as the guest orders. The order only reaches the kitchen once sent — while it is a draft, nobody on the other side sees it.",
  ),
  preconditions: [
    text("A mesa precisa estar aberta.", "The table must be open."),
    text(
      "Os produtos precisam estar disponíveis; itens em falta aparecem esmaecidos no cardápio.",
      "Products must be available; out-of-stock items appear dimmed in the menu.",
    ),
  ],
  steps: [
    step(
      "No painel da mesa, escolha Novo pedido.",
      "In the table panel, choose New order.",
      "Abre o cardápio dividido por categoria, com busca no topo.",
      "The menu opens split by category, with search at the top.",
    ),
    step(
      "Toque nos produtos; ajuste quantidade e observações antes de confirmar cada um.",
      "Tap the products; adjust quantity and notes before confirming each one.",
      "Cada item entra na comanda ao lado, com o total somando na hora.",
      "Each item joins the tab on the side, with the total adding up live.",
    ),
    step(
      "Revise a comanda e toque em Enviar.",
      "Review the tab and tap Send.",
      "Os itens mudam para Em preparo e aparecem na tela da cozinha ou do bar, conforme a categoria.",
      "Items switch to In preparation and appear on the kitchen or bar screen, per category.",
    ),
  ],
  outcome: text(
    "A cozinha e o bar recebem cada item na fila certa, com o prazo começando a contar. A conta da mesa passa a incluir o que foi enviado.",
    "Kitchen and bar receive each item in the right queue, with its deadline starting. The table bill now includes what was sent.",
  ),
  troubleshooting: [
    problema(
      "O item não apareceu na cozinha.",
      "The item did not show up in the kitchen.",
      "Confira se ele é de bar: bebidas vão para a fila do bar. Se estiver na fila errada, a categoria do produto é o que decide — corrija no cardápio.",
      "Check whether it is a bar item: drinks go to the bar queue. If it is in the wrong queue, the product's category decides — fix it in the menu.",
    ),
    // O painel da mesa do Salao nao tem fila local (so o app do garcom e o KDS
    // tem): cada item sobe ao tocar, e o que nao subiu fica na comanda com
    // Repetir e Descartar, travando o envio da rodada.
    problema(
      "A conexão caiu durante o envio.",
      "The connection dropped during sending.",
      "O painel da mesa não tem fila: o item que não subiu fica na comanda com Repetir e Descartar, e a rodada só é enviada depois que você repete ou descarta. Quando a rede voltar, toque em Repetir na linha; não lance o produto de novo, ou ele entra duas vezes.",
      "The table panel has no queue: the item that did not upload stays on the tab with Retry and Discard, and the round is only sent after you retry or discard it. When the network returns, tap Retry on that line; do not place the product again, or it goes in twice.",
    ),
  ],
  requiredPermissions: ["order.create"],
  permissionMode: "all",
  surfaceIds: ["dashboard.floor.main"],
  contentStatus: "STRUCTURAL_ONLY",
};

/*
 * Pedidos e a Tela de Tudo lancam pelo modal "Novo pedido" (Balcao, Retirada,
 * Entrega e Mesa no mesmo lugar), e nao pelo painel da mesa do Salao. O envio que cai no
 * meio NAO se refaz a mao: "Tentar de novo" repete com a mesma chave e nao
 * duplica — o contrario do "nao lance de novo" que valia para o painel antigo.
 */
const lancarNovoPedido: HelpProcedure = {
  procedureId: "orders.new-order",
  title: text("Lançar um pedido pelo Novo pedido", "Place an order with New order"),
  whenToUse: text(
    "Quando o cliente pede no balcão, por telefone para retirar ou entregar, ou na mesa. É um pedido só: o canal se escolhe dentro dele.",
    "When the guest orders at the counter, by phone for pickup or delivery, or at the table. It is a single order: you pick the channel inside it.",
  ),
  preconditions: [
    text(
      "Seu acesso precisa permitir criar pedidos e ver os produtos.",
      "Your access must allow creating orders and viewing products.",
    ),
    text(
      "Na mesa, a conta pedida precisa ser reaberta antes de lançar, salvo se a filial deixa lançar depois da conta pedida.",
      "At a table, a requested bill must be reopened before placing items, unless the branch allows ordering after the bill is requested.",
    ),
  ],
  steps: [
    step(
      "Em Pedidos ou na Tela de Tudo, toque em Novo pedido (ou aperte N) e escolha o canal: Balcão, Retirada, Entrega ou Mesa.",
      "In Orders or on the Everything screen, tap New order (or press N) and pick the channel: Counter, Pickup, Delivery or Table.",
      "O pedido abre na mesma janela. Na Mesa, aparece a grade de mesas, e a escolhida mostra o que já está na conta.",
      "The order opens in the same window. On Table, the table grid appears, and the chosen table shows what is already on the bill.",
    ),
    step(
      "Escolha a mesa (ou diga para quem é) e toque em Ir para os itens.",
      "Pick the table (or say who it is for) and tap Go to items.",
      "O cardápio aparece com a sacola ao lado.",
      "The menu appears with the bag on the side.",
    ),
    step(
      "Toque nos produtos; ajuste quantidade e observações.",
      "Tap the products; adjust quantity and notes.",
      "Cada item entra na sacola, com o total somando na hora.",
      "Each item joins the bag, with the total adding up live.",
    ),
    step(
      "Confira e toque no botão principal: Lançar na mesa, Criar e produzir, Criar retirada ou Criar entrega.",
      "Review and tap the main button: Send to a table, Create and cook, Create pickup or Create delivery.",
      "Os itens vão para a cozinha ou o bar, conforme a categoria, e o pedido aparece em Pedidos.",
      "Items go to the kitchen or bar, per category, and the order appears in Orders.",
    ),
  ],
  outcome: text(
    "A cozinha e o bar recebem cada item na fila certa. Na mesa, a conta passa a incluir o que foi lançado.",
    "Kitchen and bar receive each item in the right queue. At a table, the bill now includes what was placed.",
  ),
  troubleshooting: [
    problema(
      "A conexão caiu durante o envio.",
      "The connection dropped during sending.",
      "O pedido avisa que não deu para confirmar o envio. Toque em Tentar de novo: o envio se repete sem duplicar o item. Se fechar, o pedido fica Em espera, e Retomar continua de onde parou.",
      "The order warns that the sending could not be confirmed. Tap Try again: the sending repeats without duplicating the item. If you close it, the order stays On hold, and Resume continues where it stopped.",
    ),
    problema(
      "A mesa mostra itens de outra pessoa que não foram enviados.",
      "The table shows unsent items from someone else.",
      "São itens que outra pessoa lançou e não enviou. Confira e toque em Enviar junto: eles vão para a cozinha com este pedido.",
      "These are items someone else placed and did not send. Review them and tap Send together: they go to the kitchen with this order.",
    ),
  ],
  requiredPermissions: ["order.create", "product.view"],
  permissionMode: "all",
  surfaceIds: ["dashboard.orders.main", "dashboard.tudo.main"],
  contentStatus: "STRUCTURAL_ONLY",
};

const cobrarEFechar: HelpProcedure = {
  procedureId: "floor.charge-and-close",
  title: text("Cobrar e fechar a mesa", "Charge and close the table"),
  whenToUse: text(
    "Quando o cliente pede a conta. Fechar a mesa sem receber deixa o dinheiro em aberto na conferência do turno.",
    "When the guest asks for the bill. Closing the table without collecting leaves money open in the shift reconciliation.",
  ),
  preconditions: [
    text(
      "Todos os itens já devem ter sido enviados — o que ficou em rascunho não entra na conta.",
      "Every item must already have been sent — anything left as a draft is not on the bill.",
    ),
    text(
      "Seu acesso ao caixa precisa permitir registrar pagamentos e concluir contas.",
      "Your cashier access must allow recording payments and completing bills.",
    ),
  ],
  steps: [
    step(
      "No painel da mesa, escolha Conta.",
      "In the table panel, choose Bill.",
      "Aparece o resumo com itens, taxa de serviço e total.",
      "A summary appears with items, service charge and total.",
    ),
    step(
      "Se for dividir, escolha como: por pessoa, por item ou valor livre.",
      "If splitting, choose how: per person, per item or free amount.",
      "Cada quinhão aparece separado, e a soma dos quinhões precisa fechar com o total.",
      "Each share appears separately, and the shares must add up to the total.",
    ),
    step(
      "Registre cada pagamento com a forma usada — dinheiro, cartão ou Pix.",
      "Record each payment with the method used — cash, card or Pix.",
      "O valor restante diminui a cada pagamento até chegar a zero.",
      "The remaining amount decreases with each payment until it reaches zero.",
    ),
    step(
      "Com o restante zerado, confirme o encerramento da mesa.",
      "With the remainder at zero, confirm closing the table.",
      "A mesa volta ao mapa como suja, pronta para ser liberada.",
      "The table returns to the map as dirty, ready to be cleared.",
    ),
  ],
  outcome: text(
    "A conta fica paga e atribuída ao turno, a mesa libera o espaço e o valor entra no fechamento do caixa pela forma de pagamento correta.",
    "The bill is paid and attributed to the shift, the table frees the space, and the amount enters the register closing under the correct payment method.",
  ),
  troubleshooting: [
    problema(
      "O sistema não deixa encerrar a mesa.",
      "The system will not let you close the table.",
      "Ainda há valor em aberto ou item pendente na cozinha. A tela indica qual dos dois — resolva antes de encerrar.",
      "There is still an open amount or a pending kitchen item. The screen says which — resolve it before closing.",
    ),
    problema(
      "Registrou pagamento a mais.",
      "You recorded too much payment.",
      "Estorne o pagamento na própria conta. O estorno fica registrado com autor e motivo; ele não apaga o lançamento original.",
      "Reverse the payment on the bill itself. The reversal is recorded with author and reason; it does not erase the original entry.",
    ),
  ],
  requiredPermissions: ["bill.view", "bill.payment.register", "bill.close"],
  permissionMode: "all",
  surfaceIds: ["dashboard.floor.main", "dashboard.billing.main"],
  contentStatus: "STRUCTURAL_ONLY",
};

const fecharCaixa: HelpProcedure = {
  procedureId: "cash.close-shift",
  title: text("Fechar o caixa e conferir o dia", "Close the register and reconcile the day"),
  whenToUse: text(
    "No fim do serviço, depois que a última mesa foi paga. É o momento em que a diferença entre o esperado e o contado aparece.",
    "At the end of service, after the last table has paid. This is when the difference between expected and counted shows up.",
  ),
  preconditions: [
    text(
      "Nenhuma mesa pode continuar com valor em aberto.",
      "No table may still have an open amount.",
    ),
    text(
      "Conte o dinheiro da gaveta antes de começar, e não durante.",
      "Count the drawer cash before you start, not during.",
    ),
  ],
  steps: [
    step(
      "Abra Caixa e escolha Fechar turno.",
      "Open Register and choose Close shift.",
      "A tela mostra o esperado por forma de pagamento, separando dinheiro do resto.",
      "The screen shows the expected amount per payment method, separating cash from the rest.",
    ),
    step(
      "Informe o valor contado em dinheiro.",
      "Enter the counted cash amount.",
      "A diferença aparece na hora, com sinal — sobra ou falta.",
      "The difference appears immediately, signed — over or short.",
    ),
    step(
      "Se houver diferença, escreva o motivo antes de confirmar.",
      "If there is a difference, write the reason before confirming.",
      "O motivo fica anexado ao fechamento e aparece no relatório do dia.",
      "The reason is attached to the closing and appears in the daily report.",
    ),
  ],
  outcome: text(
    "O turno fecha com o resultado registrado e conferível: quem abriu, quem fechou, quanto era esperado, quanto foi contado e por quê diferiu.",
    "The shift closes with a recorded, auditable result: who opened it, who closed it, how much was expected, how much was counted and why it differed.",
  ),
  troubleshooting: [
    problema(
      "A diferença é grande e não se explica.",
      "The difference is large and unexplained.",
      "Feche mesmo assim, com o motivo real escrito. Fechar com valor falso destrói a única evidência que permitiria achar o erro depois.",
      "Close anyway, with the real reason written down. Closing with a false amount destroys the only evidence that would let you find the error later.",
    ),
    problema(
      "O fechamento é recusado por mesa em aberto.",
      "Closing is refused because a table is open.",
      "A tela lista quais mesas seguram o fechamento. Receba ou cancele cada uma antes de repetir.",
      "The screen lists which tables are holding the closing. Collect or cancel each one before retrying.",
    ),
  ],
  requiredPermissions: ["cash_register.manage"],
  permissionMode: "all",
  surfaceIds: ["dashboard.cash.main"],
  contentStatus: "STRUCTURAL_ONLY",
};

const controlarUsuario: HelpProcedure = {
  procedureId: "admin.control-user",
  title: text("Liberar, bloquear e encerrar sessão de alguém", "Grant, block and end someone's session"),
  whenToUse: text(
    "Ao contratar, demitir ou quando um acesso precisa ser cortado agora — celular perdido, desligamento no meio do turno.",
    "When hiring, terminating, or when an access must be cut right now — lost phone, dismissal mid-shift.",
  ),
  preconditions: [
    text(
      "Só quem gerencia a empresa alcança esta tela.",
      "Only whoever manages the company reaches this screen.",
    ),
  ],
  steps: [
    step(
      "Abra Administração e a aba Usuários.",
      "Open Administration and the Users tab.",
      "A lista mostra cada pessoa com o cargo e o estado do acesso.",
      "The list shows each person with their role and access state.",
    ),
    step(
      "Para dar ou tirar poder, troque o cargo — as permissões vêm dele, não da pessoa.",
      "To grant or remove power, change the role — permissions come from it, not from the person.",
      "As permissões efetivas aparecem ao lado do cargo escolhido.",
      "The effective permissions appear beside the chosen role.",
    ),
    step(
      "Para cortar o acesso agora, use Encerrar sessões.",
      "To cut access right now, use End sessions.",
      "Quem estiver logado cai no próximo pedido ao servidor, sem esperar o fim do prazo do token.",
      "Anyone signed in is dropped on their next server request, without waiting for the token to expire.",
    ),
  ],
  outcome: text(
    "O acesso reflete a decisão imediatamente, e cada mudança fica na trilha de auditoria com autor, horário e estado anterior.",
    "Access reflects the decision immediately, and every change stays in the audit trail with author, time and previous state.",
  ),
  troubleshooting: [
    problema(
      "Trocar o cargo não bastou: a pessoa continua com o poder antigo.",
      "Changing the role was not enough: the person still has the old power.",
      "O acesso já emitido carrega as permissões antigas até renovar. Use Encerrar sessões para forçar a releitura.",
      "An already-issued session carries the old permissions until it renews. Use End sessions to force a re-read.",
    ),
    problema(
      "Uma ação de usuário é recusada com pedido de verificação.",
      "A user action is refused asking for verification.",
      "Ações sobre pessoas exigem segundo fator. Configure-o no seu próprio perfil antes de repetir a ação.",
      "Actions on people require a second factor. Set it up in your own profile before retrying.",
    ),
  ],
  requiredPermissions: ["user.manage"],
  permissionMode: "all",
  surfaceIds: ["dashboard.settings.main"],
  contentStatus: "STRUCTURAL_ONLY",
};

const ligarRecurso: HelpProcedure = {
  procedureId: "admin.toggle-feature",
  title: text("Ligar ou desligar um recurso do sistema", "Turn a system feature on or off"),
  whenToUse: text(
    "Quando quiser habilitar a IA com modelo de linguagem, a Central de Ajuda ou outro recurso da conta — ou desligá-los por custo.",
    "When enabling the language-model AI, the Help Center or another account feature — or turning them off for cost.",
  ),
  preconditions: [
    text(
      "Só quem gerencia a empresa liga e desliga recursos.",
      "Only whoever manages the company turns features on and off.",
    ),
  ],
  steps: [
    step(
      "Abra Administração e a aba Recursos.",
      "Open Administration and the Features tab.",
      "Cada recurso aparece com o que muda na operação e o que custa dinheiro.",
      "Each feature appears with what changes in operations and what costs money.",
    ),
    step(
      "Acione a chave do recurso; os que custam pedem confirmação.",
      "Flip the feature switch; the ones that cost money ask for confirmation.",
      "O estado muda na hora e a decisão fica registrada com autor e motivo.",
      "The state changes immediately and the decision is recorded with author and reason.",
    ),
  ],
  outcome: text(
    "O recurso passa a valer para a conta inteira. Recursos com provedor configurado no servidor já vêm ligados por padrão; a decisão tomada aqui vence esse padrão nos dois sentidos.",
    "The feature applies to the whole account. Features with a provider configured on the server come on by default; the decision made here overrides that default in both directions.",
  ),
  troubleshooting: [
    problema(
      "A IA continua respondendo sem o modelo de linguagem.",
      "The AI still answers without the language model.",
      "A própria resposta diz o motivo: chave ausente no servidor, recurso desligado aqui, falha ao autorizar ou registrar a chamada e provedor fora do ar são causas diferentes com saídas diferentes. A IA não tem franquia de gasto por conta.",
      "The answer itself states the reason: missing server key, feature off here, failure to authorize or record the call and provider outage are different causes with different fixes. AI has no per-account spending allowance.",
    ),
  ],
  requiredPermissions: ["settings.manage"],
  permissionMode: "all",
  surfaceIds: ["dashboard.settings.main"],
  contentStatus: "STRUCTURAL_ONLY",
};

const prepararNaCozinha: HelpProcedure = {
  procedureId: "kds.prepare-item",
  title: text("Preparar e passar um item na cozinha", "Prepare and pass an item in the kitchen"),
  whenToUse: text(
    "Durante o serviço, a cada item que chega na fila.",
    "During service, for each item arriving in the queue.",
  ),
  preconditions: [
    text(
      "A tela precisa estar na fila certa — cozinha e bar têm filas separadas.",
      "The screen must be on the right queue — kitchen and bar have separate queues.",
    ),
  ],
  steps: [
    step(
      "Toque no item para iniciar o preparo.",
      "Tap the item to start preparation.",
      "O cartão muda de coluna e o prazo passa a correr visivelmente.",
      "The card moves column and the deadline visibly starts running.",
    ),
    step(
      "Ao terminar, toque em Pronto.",
      "When finished, tap Ready.",
      "O item sai da fila de preparo e entra na de passe, avisando o salão.",
      "The item leaves the preparation queue and enters the pass queue, alerting the floor.",
    ),
  ],
  outcome: text(
    "O salão sabe que o prato está pronto sem precisar perguntar, e o tempo real de preparo fica registrado para a previsão dos próximos dias.",
    "The floor knows the dish is ready without asking, and the real preparation time is recorded for the coming days' forecast.",
  ),
  troubleshooting: [
    problema(
      "Marcou pronto por engano.",
      "You marked ready by mistake.",
      "Há alguns segundos para desfazer logo após a ação; depois disso, o item volta pela tela de passe.",
      "There are a few seconds to undo right after the action; after that, bring the item back from the pass screen.",
    ),
    problema(
      "A tela ficou sem rede.",
      "The screen lost the network.",
      "As marcações ficam guardadas e sobem quando a rede volta. Continue trabalhando normalmente.",
      "Marks are stored and uploaded when the network returns. Keep working normally.",
    ),
  ],
  requiredPermissions: ["kitchen.queue.view"],
  permissionMode: "any",
  surfaceIds: ["dashboard.kitchen.main"],
  contentStatus: "STRUCTURAL_ONLY",
};

const entrarNoTurno: HelpProcedure = {
  procedureId: "auth.sign-in",
  title: text("Entrar no seu turno", "Sign in to your shift"),
  whenToUse: text(
    "No começo do expediente, ou quando a sessão expira no meio do serviço.",
    "At the start of the shift, or when the session expires mid-service.",
  ),
  preconditions: [
    text(
      "Sua conta precisa ter sido criada por quem administra a empresa.",
      "Your account must have been created by whoever administers the company.",
    ),
  ],
  steps: [
    step(
      "Informe o e-mail e a senha da sua conta.",
      "Enter your account's e-mail and password.",
      "O botão Entrar libera assim que os dois campos estiverem válidos.",
      "The Sign in button unlocks once both fields are valid.",
    ),
    step(
      "Marque “Manter conectado neste dispositivo” se o aparelho fica no restaurante.",
      "Tick “Keep me signed in on this device” if the device stays at the restaurant.",
      "Sem essa marcação a sessão acaba ao fechar o navegador — que é o certo em aparelho compartilhado com terceiros.",
      "Without it the session ends when the browser closes — which is right on a device shared with outsiders.",
    ),
    step(
      "Se a sua conta exigir segundo fator, digite o código do aplicativo autenticador.",
      "If your account requires a second factor, type the code from the authenticator app.",
      "O acesso conclui e o sistema abre na tela do seu perfil de trabalho.",
      "Access completes and the system opens on your work profile's screen.",
    ),
  ],
  outcome: text(
    "A sessão fica aberta com as permissões do seu cargo, e cada ação passa a ser registrada com o seu nome.",
    "The session is open with your role's permissions, and every action is recorded under your name.",
  ),
  troubleshooting: [
    problema(
      "A senha está certa e o acesso é recusado.",
      "The password is right and access is refused.",
      "Depois de várias tentativas erradas a conta trava por um tempo, de propósito. Espere o prazo indicado ou peça a quem administra para destravar.",
      "After several wrong attempts the account locks for a while, by design. Wait the stated time or ask an administrator to unlock it.",
    ),
    problema(
      "“O acesso foi aceito, mas este navegador não conseguiu manter a sessão.”",
      "“Access was accepted, but this browser could not keep the session.”",
      "O navegador está bloqueando cookies do site. Libere cookies para este endereço — sem eles não há como manter você conectado.",
      "The browser is blocking the site's cookies. Allow cookies for this address — without them there is no way to keep you signed in.",
    ),
    problema(
      "Esqueceu a senha.",
      "You forgot the password.",
      "Use “Esqueci a senha” com o e-mail da conta. Por segurança a tela responde a mesma coisa exista ou não a conta; se ela existir, o e-mail chega.",
      "Use “I forgot my password” with the account e-mail. For safety the screen answers the same whether or not the account exists; if it does, the e-mail arrives.",
    ),
  ],
  requiredPermissions: [],
  permissionMode: "all",
  surfaceIds: ["auth.login", "auth.mfa", "auth.forgot-password"],
  contentStatus: "STRUCTURAL_ONLY",
};

const definirSenha: HelpProcedure = {
  procedureId: "auth.set-own-password",
  title: text("Ativar seu acesso e definir a senha", "Activate your access and set your password"),
  whenToUse: text(
    "Ao receber o convite de acesso, ou depois de pedir recuperação de senha.",
    "When you receive the access invitation, or after requesting a password reset.",
  ),
  preconditions: [
    text(
      "Abra o link do próprio e-mail: ele é de uso único e tem validade.",
      "Open the link from the e-mail itself: it is single-use and time-limited.",
    ),
  ],
  steps: [
    step(
      "Escolha uma senha que atenda aos requisitos mostrados na tela.",
      "Choose a password meeting the requirements shown on screen.",
      "Os requisitos que faltam ficam marcados enquanto você digita.",
      "Missing requirements stay flagged as you type.",
    ),
    step(
      "Confirme para concluir.",
      "Confirm to finish.",
      "Você entra direto, já autenticado, sem precisar digitar de novo.",
      "You are signed straight in, already authenticated, with no need to type again.",
    ),
  ],
  outcome: text(
    "A senha passa a ser sua e de mais ninguém: nem quem administra a plataforma consegue vê-la.",
    "The password becomes yours and nobody else's: not even the platform administrator can see it.",
  ),
  troubleshooting: [
    problema(
      "O link diz que está inválido ou ausente.",
      "The link says it is invalid or missing.",
      "Ele já foi usado ou passou da validade. Peça um novo convite, ou use “Esqueci a senha” na tela de acesso.",
      "It was already used or has expired. Ask for a new invitation, or use “I forgot my password” on the sign-in screen.",
    ),
  ],
  requiredPermissions: [],
  permissionMode: "all",
  surfaceIds: ["auth.set-password"],
  contentStatus: "STRUCTURAL_ONLY",
};

const venderNoBalcao: HelpProcedure = {
  procedureId: "sell.counter-sale",
  title: text("Vender no balcão, sem abrir mesa", "Sell at the counter, with no table"),
  whenToUse: text(
    "Venda avulsa que não ocupa mesa: retirada, viagem, balcão. É paga na hora.",
    "A standalone sale that occupies no table: pickup, takeaway, counter. It is paid on the spot.",
  ),
  preconditions: [
    text("O turno de caixa precisa estar aberto.", "The register shift must be open."),
  ],
  steps: [
    step(
      "Abra Vender e busque o produto pelo nome.",
      "Open Sell and search the product by name.",
      "A lista filtra enquanto você digita; produtos inativos não aparecem.",
      "The list filters as you type; inactive products do not show.",
    ),
    step(
      "Toque no produto para somar ao carrinho e ajuste a quantidade.",
      "Tap the product to add it to the cart and adjust the quantity.",
      "O total da venda soma ao lado, item por item.",
      "The sale total adds up on the side, item by item.",
    ),
    step(
      "Se quiser vincular a um cliente, informe o nome no campo de cliente.",
      "To tie it to a customer, enter the name in the customer field.",
      "O campo é opcional; preenchido, a venda entra no histórico daquela pessoa.",
      "The field is optional; filled in, the sale joins that person's history.",
    ),
    step(
      "Confirme em Registrar venda.",
      "Confirm with Register sale.",
      "A tela devolve o código da venda registrada, e o valor entra no turno.",
      "The screen returns the registered sale code, and the amount enters the shift.",
    ),
  ],
  outcome: text(
    "A venda fica registrada no turno, com produto, quantidade e valor — sem passar por mesa nem por comanda.",
    "The sale is recorded in the shift, with product, quantity and amount — with no table and no tab involved.",
  ),
  troubleshooting: [
    problema(
      "O produto não aparece na busca.",
      "The product does not show up in search.",
      "Ele está inativo ou bloqueado no cardápio. Abra Cardápio: a tela diz qual pendência impede a venda.",
      "It is inactive or blocked in the menu. Open Menu: the screen states which pending issue blocks selling.",
    ),
    problema(
      "A venda é recusada.",
      "The sale is refused.",
      "Quase sempre é turno fechado. Abra o caixa e repita — a venda não se perde, o carrinho continua montado.",
      "It is almost always a closed shift. Open the register and retry — the sale is not lost, the cart stays assembled.",
    ),
  ],
  requiredPermissions: ["order.create"],
  permissionMode: "all",
  surfaceIds: ["dashboard.sell.main"],
  contentStatus: "STRUCTURAL_ONLY",
};

const aceitarPedidoDeCanal: HelpProcedure = {
  procedureId: "orders.accept-channel-order",
  title: text("Aceitar ou recusar um pedido que chegou de fora", "Accept or refuse an order that arrived from outside"),
  whenToUse: text(
    "Quando entra pedido do iFood ou do link público. Enquanto ninguém decide, a cozinha não vê o pedido.",
    "When an order arrives from iFood or the public link. Until someone decides, the kitchen does not see it.",
  ),
  preconditions: [
    text(
      "O canal precisa estar conectado em Integrações.",
      "The channel must be connected under Integrations.",
    ),
  ],
  steps: [
    step(
      "Abra Pedidos: o que chegou de fora aparece com a origem marcada.",
      "Open Orders: what arrived from outside appears with its origin marked.",
      "O cartão mostra itens, valor e a origem — iFood ou Link público.",
      "The card shows items, amount and origin — iFood or Public link.",
    ),
    step(
      "Confira se dá para produzir tudo antes de decidir.",
      "Check whether everything can be produced before deciding.",
      "Aceitar confirma no aplicativo do parceiro e abre a comanda na cozinha no mesmo movimento.",
      "Accepting confirms in the partner app and opens the tab in the kitchen in one move.",
    ),
    step(
      "Para recusar, escolha o motivo na lista que o parceiro aceita.",
      "To refuse, choose the reason from the list the partner accepts.",
      "O iFood só aceita recusa com motivo da lista dele; a lista é buscada na hora.",
      "iFood only accepts a refusal with a reason from its own list; the list is fetched on the spot.",
    ),
  ],
  outcome: text(
    "Aceito, o pedido entra na produção como qualquer outro. Recusado, o cliente é avisado pelo canal e o motivo fica registrado.",
    "Accepted, the order enters production like any other. Refused, the customer is notified through the channel and the reason is recorded.",
  ),
  troubleshooting: [
    problema(
      "A lista de motivos do iFood não carrega.",
      "The iFood reason list does not load.",
      "É o parceiro fora do ar naquele instante. Use Tentar de novo — recusar sem motivo da lista dele não é aceito, e forçar deixaria o pedido preso.",
      "That is the partner being unreachable at that moment. Use Retry — refusing without a reason from their list is not accepted, and forcing it would leave the order stuck.",
    ),
    problema(
      "O pedido some da tela antes de alguém decidir.",
      "The order disappears before anyone decides.",
      "O cliente cancelou do lado dele. O registro continua no histórico do canal com o cancelamento anotado.",
      "The customer cancelled on their side. The record stays in the channel history with the cancellation noted.",
    ),
  ],
  requiredPermissions: ["order.view"],
  permissionMode: "all",
  surfaceIds: ["dashboard.orders.main"],
  contentStatus: "STRUCTURAL_ONLY",
};

const destravarProduto: HelpProcedure = {
  procedureId: "menu.unblock-product",
  title: text("Destravar um produto que não vende", "Unblock a product that will not sell"),
  whenToUse: text(
    "Quando um item não aparece para lançar, ou aparece marcado como Bloqueado no cardápio.",
    "When an item does not show up to be ordered, or appears marked Blocked in the menu.",
  ),
  preconditions: [
    text(
      "Você precisa de permissão para editar o cardápio.",
      "You need permission to edit the menu.",
    ),
  ],
  steps: [
    step(
      "Abra Cardápio e localize o produto.",
      "Open Menu and find the product.",
      "Cada produto mostra um selo: Pode vender, Pausado ou Bloqueado.",
      "Each product shows a badge: Sellable, Paused or Blocked.",
    ),
    step(
      "Leia a pendência escrita ao lado do selo, em vez de sair mexendo.",
      "Read the pending issue written beside the badge instead of changing things at random.",
      "A tela nomeia a causa exata: produto inativo, categoria inativa, filial sem estação ativa, estação inativa, ou grupo obrigatório sem opção ativa.",
      "The screen names the exact cause: inactive product, inactive category, branch with no active station, inactive station, or a required group with no active option.",
    ),
    step(
      "Corrija a causa apontada e volte ao cardápio.",
      "Fix the stated cause and return to the menu.",
      "O selo muda para Pode vender assim que o último bloqueio sai.",
      "The badge switches to Sellable as soon as the last blocker is gone.",
    ),
  ],
  outcome: text(
    "O produto volta a aparecer no lançamento e no link público, e cai na praça certa quando for enviado.",
    "The product shows up again when ordering and on the public link, and lands in the right station when sent.",
  ),
  troubleshooting: [
    problema(
      "O produto está ativo e continua bloqueado.",
      "The product is active and still blocked.",
      "O bloqueio costuma vir de fora dele: categoria inativa ou estação de preparo desligada bloqueiam todos os produtos que dependem delas.",
      "The block usually comes from outside it: an inactive category or a disabled preparation station blocks every product depending on them.",
    ),
    problema(
      "Item acabou no meio do serviço.",
      "An item ran out mid-service.",
      "Pause o produto em vez de apagar. Pausado ele some do lançamento e volta com um clique; apagado leva junto o histórico de vendas.",
      "Pause the product instead of deleting it. Paused, it leaves the ordering screen and returns with one click; deleted, it takes the sales history with it.",
    ),
  ],
  requiredPermissions: ["product.view"],
  permissionMode: "any",
  surfaceIds: ["dashboard.menu.main"],
  contentStatus: "STRUCTURAL_ONLY",
};

const movimentarEstoque: HelpProcedure = {
  procedureId: "inventory.record-movement",
  title: text("Lançar entrada, perda e ajuste no estoque", "Record stock in, waste and adjustment"),
  whenToUse: text(
    "Quando chega mercadoria, quando algo se perde, e quando a contagem física não bate com o sistema.",
    "When goods arrive, when something is lost, and when the physical count does not match the system.",
  ),
  preconditions: [
    text(
      "O ingrediente precisa estar cadastrado, com a unidade certa.",
      "The ingredient must be registered, with the correct unit.",
    ),
    text(
      "Perda pede motivo: vencimento, danificado, erro de produção, devolução, derramamento ou outro.",
      "Waste requires a reason: expiry, damaged, production error, return, spillage or other.",
    ),
  ],
  steps: [
    step(
      "Abra Estoque e escolha o ingrediente.",
      "Open Inventory and choose the ingredient.",
      "A ficha mostra saldo atual, estoque mínimo e custo médio.",
      "The card shows current balance, minimum stock and average cost.",
    ),
    step(
      "Escolha o tipo de movimento: compra, entrada manual, saída manual, perda ou ajuste.",
      "Choose the movement type: purchase, manual in, manual out, waste or adjustment.",
      "Cada tipo entra no relatório de um jeito diferente — perda não é a mesma coisa que ajuste.",
      "Each type enters the report differently — waste is not the same thing as adjustment.",
    ),
    step(
      "Informe a quantidade na unidade cadastrada e confirme.",
      "Enter the quantity in the registered unit and confirm.",
      "O saldo muda na hora, e o movimento fica na ficha com autor e horário.",
      "The balance changes immediately, and the movement stays on the card with author and time.",
    ),
  ],
  outcome: text(
    "O saldo passa a refletir o mundo real, o custo médio é recalculado nas entradas, e a perda vira número que dá para cobrar depois.",
    "The balance reflects the real world, average cost is recalculated on inbound movements, and waste becomes a number you can act on later.",
  ),
  troubleshooting: [
    problema(
      "O consumo por venda não baixou o estoque.",
      "Sale consumption did not reduce stock.",
      "Só baixa o que tem receita ligada ao produto. Sem receita, o sistema não tem como saber quanto sai por prato.",
      "Only items with a recipe linked to the product are reduced. With no recipe, the system cannot know how much leaves per dish.",
    ),
    problema(
      "A contagem física não bate.",
      "The physical count does not match.",
      "Lance um ajuste com a quantidade real, não uma entrada. Entrada mente sobre a compra e contamina o custo médio.",
      "Record an adjustment with the real quantity, not an inbound movement. An inbound movement lies about the purchase and pollutes the average cost.",
    ),
  ],
  requiredPermissions: ["inventory.view"],
  permissionMode: "any",
  surfaceIds: ["dashboard.inventory.main"],
  contentStatus: "STRUCTURAL_ONLY",
};

const tratarAlerta: HelpProcedure = {
  procedureId: "alerts.handle",
  title: text("Assumir e resolver uma ocorrência da central", "Take on and resolve a case in the operations centre"),
  whenToUse: text(
    "Durante o serviço, sempre que a Central operacional acusa algo. Ela só interrompe quando há motivo verificável.",
    "During service, whenever the operations centre flags something. It only interrupts when there is a verifiable reason.",
  ),
  preconditions: [
    text(
      "Um turno precisa estar aberto — sem turno a central fica em espera.",
      "A shift must be open — with no shift the centre stays on standby.",
    ),
  ],
  steps: [
    step(
      "Abra Central operacional e comece pelos Críticos.",
      "Open the operations centre and start with the Critical ones.",
      "O topo separa críticos, ação requerida, em acompanhamento e resolvidos hoje.",
      "The top separates critical, action required, being followed and resolved today.",
    ),
    step(
      "Abra a ocorrência e leia o contexto antes de agir.",
      "Open the case and read the context before acting.",
      "O painel mostra o que foi observado e de onde o dado veio.",
      "The panel shows what was observed and where the data came from.",
    ),
    step(
      "Assuma com um responsável, ou adie com prazo se não é para agora.",
      "Assign an owner, or snooze with a deadline if it is not for now.",
      "Assumida, ela sai da fila dos outros. Adiada, ela volta sozinha no prazo escolhido.",
      "Assigned, it leaves everyone else's queue. Snoozed, it comes back by itself at the chosen time.",
    ),
    step(
      "Se for ignorar, escreva o motivo.",
      "If you are dismissing it, write the reason.",
      "O motivo fica anexado; é o que permite descobrir depois que um alerta acusa demais e precisa ser calibrado.",
      "The reason is attached; it is what later reveals that an alert over-fires and needs calibrating.",
    ),
  ],
  outcome: text(
    "Cada ocorrência termina com dono, desfecho e horário. O que se resolveu sozinho fecha automaticamente, com o motivo registrado.",
    "Every case ends with an owner, an outcome and a time. Anything that resolved itself closes automatically, with the reason recorded.",
  ),
  troubleshooting: [
    problema(
      "A central diz que está offline.",
      "The centre says it is offline.",
      "Ela está com dados limitados por falta de conexão. O que aparecer ali continua verdadeiro, mas pode estar atrasado.",
      "It is running on limited data because of the connection. What appears is still true, but may be stale.",
    ),
    problema(
      "O mesmo alerta volta o tempo todo.",
      "The same alert keeps coming back.",
      "Ignorar com motivo é o registro que sustenta mudar o limite depois. Ignorar sem motivo apaga a evidência de que ele incomoda.",
      "Dismissing with a reason is the record that supports changing the threshold later. Dismissing without one erases the evidence that it is a nuisance.",
    ),
  ],
  requiredPermissions: ["alert.view"],
  permissionMode: "all",
  surfaceIds: ["dashboard.alerts.main"],
  contentStatus: "STRUCTURAL_ONLY",
};

const conversarComSinapse: HelpProcedure = {
  procedureId: "ai.guided-chat-and-memory",
  title: text("Completar pedidos e retomar conversas com a ALI", "Complete requests and resume ALI conversations"),
  whenToUse: text("Quando faltam detalhes de um pedido ou você quer retomar o contexto depois.", "When a request needs details or you want to resume its context later."),
  preconditions: [text("Alterações no restaurante continuam exigindo a confirmação no cartão da ação.", "Restaurant changes still require confirmation on the action card.")],
  steps: [
    step("Complete as opções e os campos no cartão de respostas.", "Fill in the choices and fields in the answer card.", "Use Outra resposta para escrever livremente. Envie tudo junto em Continuar com essas respostas; isso prepara a próxima etapa, sem executar mudanças.", "Use Another answer to write freely. Send everything with Continue with these answers; this prepares the next step without executing changes."),
    step("Abra Histórico para retomar uma conversa.", "Open History to resume a conversation.", "Busque pelo título ou trecho e escolha a conversa no dia correspondente.", "Search by title or excerpt and choose the conversation under its date."),
    step("Consulte a memória pelo menu de opções da conversa.", "Review memory in the conversation options menu.", "O resumo desta conversa mantém decisões e pontos em aberto. Memória da ALI mostra as notas salvas para outras conversas. Salvar memória e Apagar exigem acesso às configurações; a IA só propõe a nota.", "The conversation summary keeps decisions and open questions. ALI memory shows notes saved for other conversations. Saving and deleting memories require settings access; AI only proposes the note."),
  ],
  outcome: text("Os detalhes chegam juntos à ALI, e você controla o que fica lembrado entre conversas.", "ALI receives the details together, and you control what is remembered between conversations."),
  troubleshooting: [problema("O clipe de anexos não aparece.", "The attachment button is not visible.", "Anexos exigem acesso às configurações e o recurso habilitado. Quando disponível, confira o aviso antes de enviar uma foto ou PDF.", "Attachments require settings access and the feature enabled. When available, review the notice before sending a photo or PDF.")],
  requiredPermissions: ["report.view"],
  permissionMode: "all",
  surfaceIds: ["dashboard.ai.chat", "dashboard.ai.clarification", "dashboard.ai.restaurant-memory", "dashboard.ai.conversation-memory", "dashboard.ai.attachments"],
  contentStatus: "STRUCTURAL_ONLY",
};

const lerASinapse: HelpProcedure = {
  procedureId: "ai.read-and-decide",
  title: text("Usar a ALI e saber quando ela está limitada", "Use ALI and know when it is limited"),
  whenToUse: text(
    "Quando quiser saber o que está pressionando a operação agora, e o que fazer a respeito.",
    "When you want to know what is pressuring operations right now, and what to do about it.",
  ),
  preconditions: [
    text(
      "A ALI só afirma o que a evidência sustenta: sem sinal operacional, ela diz que não há.",
      "ALI only states what the evidence supports: with no operational signal, it says so.",
    ),
  ],
  steps: [
    step(
      "Abra IA operacional e leia o estado no topo.",
      "Open Operational AI and read the state at the top.",
      "O chip diz se o motor de linguagem está conectado ou se a leitura está saindo por regras determinísticas.",
      "The chip says whether the language engine is connected or the reading is coming from deterministic rules.",
    ),
    step(
      "Percorra o fluxo de decisões: observado, inferido, proposto, executado.",
      "Walk the decision flow: observed, inferred, proposed, executed.",
      "Cada item traz as evidências que o sustentam; abrir a evidência mostra de onde veio o número.",
      "Each item carries the evidence supporting it; opening the evidence shows where the figure came from.",
    ),
    step(
      "Aceite ou rejeite a recomendação — e é isso que a ensina.",
      "Accept or reject the recommendation — that is what teaches it.",
      "O veredito humano entra no aprendizado e muda a ordem das próximas recomendações.",
      "The human verdict enters the learning loop and changes the order of future recommendations.",
    ),
  ],
  outcome: text(
    "As decisões ficam auditáveis de ponta a ponta: evento, evidência, proposta, quem decidiu e o que aconteceu depois.",
    "Decisions become auditable end to end: event, evidence, proposal, who decided and what happened next.",
  ),
  troubleshooting: [
    problema(
      "O estado aparece como degradado.",
      "The state shows as degraded.",
      "O próprio aviso diz a causa e para onde ir. As causas são diferentes entre si: recurso desligado nesta conta, servidor sem provedor configurado, falha ao autorizar ou registrar a chamada, provedor congestionado, ou conta do provedor sem crédito — esta última só se resolve adicionando saldo no provedor, fora do sistema. A IA não tem franquia de gasto por conta.",
      "The warning itself states the cause and where to go. The causes differ: feature off for this account, server with no provider configured, failure to authorize or record the call, congested provider, or a provider account with no credit — the last one is only fixed by adding funds at the provider, outside this system. AI has no per-account spending allowance.",
    ),
    problema(
      "Degradada, mas a operação segue.",
      "Degraded, yet operations continue.",
      "É o desenho: sem o modelo de linguagem a ALI continua lendo os dados e recomendando por regras. Perde-se a redação, não a vigilância.",
      "That is by design: without the language model ALI keeps reading the data and recommending by rules. What is lost is the wording, not the watch.",
    ),
  ],
  requiredPermissions: ["report.view"],
  permissionMode: "all",
  surfaceIds: ["dashboard.ai.main"],
  contentStatus: "STRUCTURAL_ONLY",
};

const cadastrarCliente: HelpProcedure = {
  procedureId: "customers.register-and-use",
  title: text("Cadastrar o cliente e usar o histórico dele", "Register the customer and use their history"),
  whenToUse: text(
    "Quando o cliente é frequente, tem preferência ou restrição, ou quando você quer medir quem volta.",
    "When the guest is a regular, has a preference or restriction, or when you want to measure who returns.",
  ),
  preconditions: [
    text(
      "Nome basta; telefone e e-mail são opcionais.",
      "A name is enough; phone and e-mail are optional.",
    ),
  ],
  steps: [
    step(
      "Abra Clientes e busque antes de criar — por nome, telefone ou e-mail.",
      "Open Customers and search before creating — by name, phone or e-mail.",
      "Se já houver alguém parecido, a tela avisa da possível duplicidade antes de salvar.",
      "If someone similar already exists, the screen warns of a possible duplicate before saving.",
    ),
    step(
      "Registre preferências e restrições em Notas.",
      "Record preferences and restrictions under Notes.",
      "Notas marcadas como importantes aparecem em destaque para quem atender depois.",
      "Notes flagged as important stand out for whoever serves next.",
    ),
    step(
      "Ao abrir a mesa, vincule o atendimento ao cliente.",
      "When opening the table, link the service to the customer.",
      "A visita entra no histórico com mesa, pedidos e valor.",
      "The visit joins the history with table, orders and amount.",
    ),
  ],
  outcome: text(
    "A ficha passa a mostrar visitas, total gasto, última visita e mesa preferida — dados que vêm do consumo real, não de cadastro manual.",
    "The record shows visits, total spent, last visit and favourite table — figures that come from real consumption, not manual entry.",
  ),
  troubleshooting: [
    problema(
      "Cliente duplicado.",
      "Duplicate customer.",
      "A tela avisa antes de salvar. Se ainda assim criar, prefira manter o cadastro com histórico e apagar o vazio.",
      "The screen warns before saving. If you create it anyway, keep the record that has history and delete the empty one.",
    ),
  ],
  requiredPermissions: ["customer.view"],
  permissionMode: "all",
  surfaceIds: ["dashboard.customers.main"],
  contentStatus: "STRUCTURAL_ONLY",
};

const receberComReserva: HelpProcedure = {
  procedureId: "reservations.book-and-seat",
  title: text("Reservar, chamar e sentar", "Book, call and seat"),
  whenToUse: text(
    "Quando alguém reserva com antecedência, ou quando a casa lota e entra fila de espera.",
    "When someone books ahead, or when the house fills up and a waitlist forms.",
  ),
  preconditions: [
    text(
      "Nome e tamanho do grupo; o telefone é o que permite chamar depois.",
      "Name and party size; the phone is what lets you call them later.",
    ),
  ],
  steps: [
    step(
      "Abra Reservas e registre horário, tamanho do grupo e mesa sugerida.",
      "Open Reservations and record time, party size and suggested table.",
      "A tela oferece as mesas compatíveis com o número de pessoas.",
      "The screen offers tables that fit the party size.",
    ),
    step(
      "Sem mesa livre no horário, coloque o grupo na fila de espera com previsão.",
      "With no free table at that time, put the party on the waitlist with an estimate.",
      "A fila guarda contato e previsão, e é de lá que sai o próximo a ser chamado.",
      "The waitlist keeps contact and estimate, and it is where the next call comes from.",
    ),
    step(
      "Na chegada, use Sentar direto no mapa do salão.",
      "On arrival, use Seat straight from the floor map.",
      "A mesa abre já com o nome e o número de pessoas da reserva.",
      "The table opens already carrying the booking's name and party size.",
    ),
  ],
  outcome: text(
    "O atendimento começa com o cliente identificado e o grupo do tamanho certo, sem redigitar nada.",
    "Service starts with the guest identified and the party sized right, with nothing retyped.",
  ),
  troubleshooting: [
    problema(
      "“Esta mesa não comporta o grupo.”",
      "“This table does not fit the party.”",
      "A capacidade da mesa é menor que o grupo. Junte mesas pelo mapa, ou escolha outra — o sistema recusa por proteção, não por capricho.",
      "The table's capacity is smaller than the party. Join tables on the map, or pick another — the system refuses as protection, not on a whim.",
    ),
  ],
  requiredPermissions: ["reservation.view"],
  permissionMode: "any",
  surfaceIds: ["dashboard.reservations.main"],
  contentStatus: "STRUCTURAL_ONLY",
};

const despacharEntrega: HelpProcedure = {
  procedureId: "delivery.dispatch",
  title: text("Despachar uma entrega", "Dispatch a delivery"),
  whenToUse: text(
    "Quando o pedido de entrega fica pronto e precisa sair com alguém.",
    "When a delivery order is ready and needs to leave with someone.",
  ),
  preconditions: [
    text(
      "O entregador precisa estar cadastrado e disponível.",
      "The courier must be registered and available.",
    ),
  ],
  steps: [
    step(
      "Abra Rotas e entregas e veja as pendentes.",
      "Open Routes and delivery and look at the pending ones.",
      "O painel separa pendentes, em rota e entregues hoje.",
      "The panel separates pending, on route and delivered today.",
    ),
    step(
      "Atribua a entrega a um entregador disponível.",
      "Assign the delivery to an available courier.",
      "A entrega passa para em rota e o mapa passa a acompanhá-la.",
      "The delivery moves to on route and the map starts following it.",
    ),
    step(
      "Confirme a entrega quando ela se concluir.",
      "Confirm the delivery once it is completed.",
      "O tempo real de rota fica registrado e alimenta a previsão das próximas.",
      "The real route time is recorded and feeds the estimate for the next ones.",
    ),
  ],
  outcome: text(
    "Cada entrega tem responsável, horário de saída e de chegada — e a remuneração do entregador sai da regra configurada para ele.",
    "Each delivery has an owner, a departure and an arrival time — and the courier's pay follows the rule configured for them.",
  ),
  troubleshooting: [
    problema(
      "Nenhum entregador aparece para atribuir.",
      "No courier shows up to assign.",
      "Todos estão em rota ou indisponíveis. A lista de entregadores mostra o estado de cada um.",
      "They are all on route or unavailable. The courier list shows each one's state.",
    ),
    problema(
      "O mapa não carrega.",
      "The map does not load.",
      "O mapa depende de conexão e do token de mapas configurado. A operação de entrega continua funcionando sem ele — só o desenho se perde.",
      "The map depends on the connection and the configured maps token. Delivery operations keep working without it — only the drawing is lost.",
    ),
  ],
  requiredPermissions: ["delivery.view"],
  permissionMode: "all",
  surfaceIds: ["dashboard.delivery.main"],
  contentStatus: "STRUCTURAL_ONLY",
};

const conferirODia: HelpProcedure = {
  procedureId: "reports.review-day",
  title: text("Conferir o dia depois que ele acaba", "Review the day after it ends"),
  whenToUse: text(
    "Depois do fechamento do caixa, quando as perguntas são quanto entrou, por onde, e o que não bate.",
    "After the register closes, when the questions are how much came in, through which channel, and what does not reconcile.",
  ),
  preconditions: [
    text(
      "O turno precisa estar fechado para o dia estar completo.",
      "The shift must be closed for the day to be complete.",
    ),
  ],
  steps: [
    step(
      "Abra Relatórios e comece pela visão geral.",
      "Open Reports and start with the overview.",
      "Ela mostra o resultado do período e aponta para o relatório específico de cada assunto.",
      "It shows the period result and points to the specific report for each subject.",
    ),
    step(
      "Para dinheiro, vá em pagamentos e caixa; para o que não bate, use reconciliação e consistência.",
      "For money, go to payments and cash; for what does not match, use reconciliation and consistency.",
      "Reconciliação compara o que o sistema registrou com o que o canal ou a maquininha informam.",
      "Reconciliation compares what the system recorded against what the channel or the card terminal report.",
    ),
    step(
      "Para decidir cardápio, use produtos; para pessoal, produção e mesas.",
      "To decide on the menu, use products; for staffing, production and tables.",
      "Produtos mostra o que vende e o que dá margem — são coisas diferentes.",
      "Products shows what sells and what yields margin — different things.",
    ),
  ],
  outcome: text(
    "As decisões da semana passam a sair de número apurado, e não de impressão de quem estava no salão.",
    "The week's decisions come from measured figures rather than the impression of whoever was on the floor.",
  ),
  troubleshooting: [
    problema(
      "O total do relatório não bate com o do caixa.",
      "The report total does not match the register total.",
      "Costuma ser recorte de período diferente, ou venda de canal que entrou fora do turno. O relatório de reconciliação aponta a diferença item a item.",
      "It is usually a different period window, or a channel sale that landed outside the shift. The reconciliation report points at the difference item by item.",
    ),
  ],
  requiredPermissions: ["report.view"],
  permissionMode: "all",
  surfaceIds: ["dashboard.reports.main"],
  contentStatus: "STRUCTURAL_ONLY",
};

const atenderNoCelular: HelpProcedure = {
  procedureId: "waiter.serve-from-phone",
  title: text("Atender pelo celular, no salão", "Serve from your phone, on the floor"),
  whenToUse: text(
    "Quando você atende andando entre as mesas, sem voltar ao terminal a cada pedido.",
    "When you serve while walking between tables, without returning to the terminal for every order.",
  ),
  preconditions: [
    text(
      "Entre com a sua conta: o pedido sai no seu nome.",
      "Sign in with your own account: the order goes out under your name.",
    ),
  ],
  steps: [
    step(
      "Abra a lista de mesas e toque na sua.",
      "Open the table list and tap yours.",
      "A mesa mostra tempo de atendimento, itens já enviados e o que falta.",
      "The table shows service time, items already sent and what is still missing.",
    ),
    step(
      "Lance os itens e envie.",
      "Place the items and send.",
      "Os itens somem do rascunho e aparecem na praça certa em segundos.",
      "Items leave the draft and appear at the right station within seconds.",
    ),
    step(
      "Use as prioridades para saber a quem ir primeiro.",
      "Use priorities to know who to go to first.",
      "A tela ordena por quem está esperando mais, não pela numeração da mesa.",
      "The screen sorts by who has waited longest, not by table number.",
    ),
  ],
  outcome: text(
    "O pedido chega à cozinha do lado da mesa, sem fila no terminal — e cada lançamento fica atribuído a quem atendeu.",
    "The order reaches the kitchen from beside the table, with no queue at the terminal — and each entry is attributed to whoever served.",
  ),
  troubleshooting: [
    problema(
      "O celular ficou sem sinal no meio do lançamento.",
      "The phone lost signal mid-order.",
      "O pedido fica na fila local e sobe sozinho quando a rede volta. Não lance de novo, ou o item sai duplicado.",
      "The order stays in the local queue and uploads by itself when the network returns. Do not place it again, or the item comes out duplicated.",
    ),
    problema(
      "O cliente quer pagar.",
      "The guest wants to pay.",
      "Confira a conta e envie ao caixa. Se você receber o dinheiro ou acompanhar o pagamento, use Informar recebimento para declarar o valor e a forma. A declaração aguarda conferência: só o caixa registra o pagamento definitivo e conclui a conta.",
      "Review the bill and send it to the cashier. If you collect cash or handle payment, use Declare receipt to report the amount and method. The declaration awaits review: only the cashier records the definitive payment and completes the bill.",
    ),
  ],
  requiredPermissions: ["order.create"],
  permissionMode: "all",
  surfaceIds: ["waiter.tables", "waiter.order", "waiter.priorities"],
  contentStatus: "STRUCTURAL_ONLY",
};

const acompanharConta: HelpProcedure = {
  procedureId: "waiter.follow-bill",
  title: text("Conferir e acompanhar a conta", "Review and follow the bill"),
  whenToUse: text("Para consultar o consumo ou acompanhar a conferência do caixa.", "To review consumption or follow the cashier's review."),
  preconditions: [text("Seu acesso precisa permitir consultar contas.", "Your access must allow viewing bills.")],
  steps: [
    step(
      "Abra a conta da mesa e confira itens, total e saldo restante.",
      "Open the table bill and review items, total and outstanding balance.",
      "Divisões e pagamentos anteriores continuam visíveis, incluindo estornos. Recebimentos informados pelo garçom aparecem separados dos pagamentos confirmados pelo caixa e não reduzem o saldo oficial enquanto aguardam conferência.",
      "Existing splits and previous payments remain visible, including reversals. Receipts reported by the waiter appear separately from payments confirmed by the cashier and do not reduce the official balance while awaiting review.",
    ),
    step(
      "Acompanhe o estado da conta e peça ao caixa qualquer ajuste financeiro.",
      "Follow the bill status and ask the cashier for any financial adjustment.",
      "Consultar a conta não registra pagamento nem conclui a conta ou o atendimento.",
      "Viewing the bill does not record payment or complete the bill or service.",
    ),
  ],
  outcome: text("Você confere o saldo confirmado sem alterar os recebimentos.", "You review the confirmed balance without changing payments."),
  troubleshooting: [
    problema(
      "O saldo está zerado, mas o atendimento continua aberto.",
      "The balance is zero, but service is still open.",
      "Se houve consumo, aguarde o caixa concluir a conta, inclusive em cortesias. Depois volte à mesa para encerrar o atendimento, se seu acesso permitir e não houver pendências. Sem consumo, siga a ação disponível na mesa.",
      "If there was consumption, wait for the cashier to complete the bill, including complimentary items. Then return to the table to end service if your access permits and there is no pending work. With no consumption, follow the available table action.",
    ),
  ],
  requiredPermissions: ["bill.view"],
  permissionMode: "all",
  surfaceIds: ["waiter.table-detail", "waiter.checkout"],
  contentStatus: "STRUCTURAL_ONLY",
};

const enviarContaAoCaixa: HelpProcedure = {
  procedureId: "waiter.send-bill-to-cashier",
  title: text("Enviar a conta ao caixa", "Send the bill to the cashier"),
  whenToUse: text("Quando o cliente encerra o consumo e pede a conta.", "When the guest ends consumption and asks for the bill."),
  preconditions: [
    text("Seu acesso precisa permitir consultar e solicitar contas. Resolva rascunhos e pendências indicadas na tela.", "Your access must allow viewing and requesting bills. Resolve drafts and any pending work shown on screen."),
  ],
  steps: [
    step(
      "Na mesa, escolha Conferir e enviar ao caixa; confira o resumo e acrescente uma observação, se necessário.",
      "On the table, choose Review and send to cashier; review the summary and add a note if needed.",
      "O resumo mantém os itens, as divisões, os pagamentos anteriores e o valor restante.",
      "The summary retains items, splits, previous payments and the outstanding amount.",
    ),
    step(
      "Toque em Encerrar consumo e enviar ao caixa e aguarde a confirmação.",
      "Tap Request bill and wait for confirmation.",
      "A tela passa a Aguardando o caixa; uma conta zerada mostra Sem saldo a receber. O envio não registra pagamento nem libera a mesa.",
      "The screen changes to Waiting for the cashier; a zero-value bill shows No outstanding balance. Sending does not record payment or release the table.",
    ),
  ],
  outcome: text("O caixa confere, registra o pagamento quando há valor a receber e conclui a conta. O garçom acompanha a confirmação.", "The cashier reviews, records payment when there is an amount to collect and completes the bill. The waiter follows confirmation."),
  troubleshooting: [
    problema(
      "O envio não foi confirmado.",
      "Sending was not confirmed.",
      "Confira a conexão, atualize o estado da conta e tente novamente se ela continuar aberta. Uma animação ou saldo zerado não confirma o encerramento.",
      "Check the connection, refresh the bill status and retry if it is still open. An animation or zero balance does not confirm completion.",
    ),
  ],
  requiredPermissions: ["bill.view", "bill.request_payment"],
  permissionMode: "all",
  surfaceIds: ["waiter.table-detail", "waiter.checkout"],
  contentStatus: "STRUCTURAL_ONLY",
};

const declararRecebimento: HelpProcedure = {
  procedureId: "waiter.declare-receipt",
  title: text("Informar um recebimento ao caixa", "Declare a receipt for cashier review"),
  whenToUse: text("Depois de receber um valor do cliente, com a conta já enviada ao caixa.", "After collecting an amount from the guest, with the bill already sent to the cashier."),
  preconditions: [text("Seu acesso precisa permitir consultar e solicitar contas. Confira a conta atualizada e os recebimentos já informados antes de cobrar.", "Your access must allow viewing and requesting bills. Review the current bill and previously reported receipts before charging.")],
  steps: [
    step(
      "Escolha a forma e informe o valor líquido recebido; selecione a parte da conta quando houver divisão.",
      "Choose the method and enter the net amount received; select the bill portion when it is split.",
      "Dinheiro, Pix externo, cartão na maquininha e vale são declarações para conferência. Não inclua o troco no valor. Se pagamentos parciais estiverem desativados, informe o valor integral permitido.",
      "Cash, external Pix, card-terminal payments and vouchers are declarations for review. Exclude change from the amount. If partial payments are disabled, report the allowed full amount.",
    ),
    step(
      "Acrescente a referência do comprovante e uma observação, se necessário; toque em Informar recebimento.",
      "Add the payment reference and a note if needed; tap Declare receipt.",
      "Aguarde Aguardando conferência do caixa. A declaração identifica quem informou, valor, forma e horário; não registra pagamento definitivo, não quita a conta nem libera a mesa.",
      "Wait for Awaiting cashier review. The declaration records who reported it, amount, method and time; it does not post a definitive payment, settle the bill or release the table.",
    ),
    step(
      "Entregue o dinheiro ou a referência ao caixa e acompanhe a conferência.",
      "Hand the cash or reference to the cashier and follow the review.",
      "O caixa confirma e registra o pagamento ou rejeita com motivo. Uma declaração rejeitada fica no histórico; confira a divergência antes de informar uma nova.",
      "The cashier confirms and records payment or rejects it with a reason. A rejected declaration remains in history; check the discrepancy before submitting another.",
    ),
  ],
  outcome: text("O recebimento fica pendente de conferência, separado do saldo quitado. Só a confirmação do caixa lança o pagamento definitivo.", "The receipt awaits review separately from the settled balance. Only cashier confirmation posts the definitive payment."),
  troubleshooting: [problema(
    "A resposta não chegou ou a conta mudou durante o envio.",
    "The response did not arrive or the bill changed while submitting.",
    "Atualize a conta para conferir o resultado. Se a tentativa continuar incerta, repita a mesma tentativa disponível na tela sem alterar valor, forma ou referência e sem cobrar o cliente novamente.",
    "Refresh the bill to check the outcome. If the attempt remains uncertain, repeat the same available attempt without changing its amount, method or reference, and do not charge the guest again.",
  )],
  requiredPermissions: ["bill.view", "bill.request_payment"],
  permissionMode: "all",
  surfaceIds: ["waiter.checkout"],
  contentStatus: "STRUCTURAL_ONLY",
};

const conferirRecebimento: HelpProcedure = {
  procedureId: "billing.review-receipt",
  title: text("Conferir recebimentos informados pelo garçom", "Review receipts reported by the waiter"),
  whenToUse: text("Quando a conta mostra recebimentos a conferir.", "When the bill shows receipts awaiting review."),
  preconditions: [text("Seu acesso precisa permitir consultar contas e registrar pagamentos. Confira os recebimentos pendentes antes de cobrar novamente ou encerrar a conta.", "Your access must allow viewing bills and recording payments. Review pending receipts before charging again or closing the bill.")],
  steps: [
    step(
      "Abra a conta na tela Conta e escolha Conferir recebimento em Recebimentos informados.",
      "Open the bill on the Bill screen and choose Review receipt under Reported receipts.",
      "Confira quem informou, horário, valor, forma, parte da conta, observação e referência do comprovante com o dinheiro ou a confirmação efetivamente recebida.",
      "Check who reported it, time, amount, method, bill portion, note and payment reference against the cash or actual payment confirmation received.",
    ),
    step(
      "Se estiver correto, marque a conferência e escolha Confirmar e registrar pagamento.",
      "If correct, mark the verification and choose Confirm and record payment.",
      "Aguarde a confirmação do servidor: ela registra o pagamento vinculado à declaração e atualiza o saldo. A conta só pode ser concluída quando não houver saldo nem recebimentos pendentes.",
      "Wait for server confirmation: it records the payment linked to the declaration and updates the balance. The bill can only be completed when no balance or pending receipts remain.",
    ),
    step(
      "Se houver divergência, escolha Rejeitar recebimento, explique o motivo e confirme a rejeição.",
      "If there is a discrepancy, choose Reject receipt, explain the reason and confirm rejection.",
      "A rejeição não registra pagamento nem apaga o histórico; o garçom vê o motivo para corrigir o recebimento.",
      "Rejection does not record payment or erase history; the waiter sees the reason to correct the receipt.",
    ),
  ],
  outcome: text("Cada decisão identifica o responsável e mantém o vínculo com a declaração. Só recebimentos confirmados alteram o financeiro.", "Each decision identifies the reviewer and retains its link to the declaration. Only confirmed receipts change financial records."),
  troubleshooting: [problema(
    "O resultado ficou incerto ou outra pessoa alterou a conta.",
    "The outcome is uncertain or someone else changed the bill.",
    "Atualize a conta e confira o histórico antes de decidir novamente. Não registre um pagamento manual para substituir uma confirmação sem resposta.",
    "Refresh the bill and review its history before deciding again. Do not record a manual payment to replace a confirmation with no response.",
  )],
  requiredPermissions: ["bill.view", "bill.payment.register"],
  permissionMode: "all",
  surfaceIds: ["dashboard.billing.main"],
  contentStatus: "STRUCTURAL_ONLY",
};

const provisionarConta: HelpProcedure = {
  procedureId: "platform.provision-account",
  title: text("Abrir uma conta nova na plataforma", "Provision a new account on the platform"),
  whenToUse: text(
    "Quando entra um cliente novo e ele precisa da própria operação, isolada das demais.",
    "When a new client arrives and needs their own operation, isolated from the others.",
  ),
  preconditions: [
    text(
      "Só quem opera a plataforma alcança esta tela.",
      "Only whoever operates the platform reaches this screen.",
    ),
  ],
  steps: [
    step(
      "Cadastre a conta com o responsável e o e-mail dele.",
      "Register the account with its owner and their e-mail.",
      "A conta nasce isolada: dados, usuários e configuração não cruzam com nenhuma outra.",
      "The account is born isolated: data, users and configuration never cross with any other.",
    ),
    step(
      "Envie o convite para o responsável definir a própria senha.",
      "Send the invitation for the owner to set their own password.",
      "Quem opera a plataforma nunca vê essa senha, por desenho.",
      "Whoever operates the platform never sees that password, by design.",
    ),
  ],
  outcome: text(
    "O cliente entra com acesso próprio e começa pela implantação, sem depender de ninguém para o primeiro acesso.",
    "The client signs in with their own access and starts from implementation, depending on nobody for the first sign-in.",
  ),
  troubleshooting: [
    problema(
      "O convite não chegou.",
      "The invitation did not arrive.",
      "Confira o endereço cadastrado e reenvie. O link tem validade — um antigo pode ter vencido antes de ser aberto.",
      "Check the registered address and resend. The link expires — an old one may have lapsed before being opened.",
    ),
  ],
  requiredPermissions: [],
  permissionMode: "all",
  surfaceIds: ["platform.accounts", "platform.tenant.summary"],
  contentStatus: "STRUCTURAL_ONLY",
};

/*
 * O VERBETE QUE FALTAVA. Em 29/08/2026 o dono olhou o painel da plataforma,
 * viu uma pilha de cartões dizendo "Slot fora do horizonte útil; slots
 * posteriores já cobriram o instante" e escreveu: "nem sei pra falar a verdade
 * o que isso faz". A tela nunca contou — e o que não se explica, não se opera.
 */
const entenderAFilaDeFalhas: HelpProcedure = {
  procedureId: "platform.dead-letter-queue",
  title: text(
    "Entender a fila de tarefas que falharam",
    "Understand the queue of failed tasks",
  ),
  whenToUse: text(
    "Quando o painel da plataforma mostrar alguma coisa nessa fila. Na maior parte do tempo ela deve estar vazia — e vazia é o estado saudável.",
    "When the platform panel shows anything in that queue. Most of the time it should be empty — and empty is the healthy state.",
  ),
  preconditions: [
    text(
      "Só quem opera a plataforma alcança esta tela.",
      "Only whoever operates the platform reaches this screen.",
    ),
  ],
  steps: [
    step(
      "Entenda primeiro o que é a fila: o sistema repete sozinho, o tempo todo, tarefas de manutenção — atualizar relatórios, tirar a foto do movimento, avisar um parceiro, conferir pagamentos. Quando uma dessas tentativas falha cinco vezes seguidas, fica guardado aqui um comprovante da falha.",
      "First understand what the queue is: the system repeats maintenance tasks on its own, all the time — refreshing reports, snapshotting activity, notifying a partner, checking payments. When one of those attempts fails five times in a row, a receipt of the failure is kept here.",
      "O comprovante NÃO é o trabalho. Para quase todas essas tarefas, a execução seguinte — minutos depois — já refez tudo a partir dos dados de agora.",
      "The receipt is NOT the work. For almost all of those tasks, the next run — minutes later — already redid everything from the current data.",
    ),
    step(
      "Não faça nada com o que estiver marcado como resolvido sozinho: o próprio sistema apaga esses comprovantes de tempos em tempos, e guarda registro permanente de cada um que apagou.",
      "Do nothing about anything marked as self-resolving: the system deletes those receipts on its own from time to time, and keeps a permanent record of each one it deleted.",
      "A fila fica em silêncio. Se ela voltou a ficar vazia, não sobrou decisão nenhuma para você.",
      "The queue goes quiet. If it went back to empty, no decision was left for you.",
    ),
    step(
      "Olhe o que sobrou. O que aparece depois da limpeza automática é, por desenho, o que precisa de gente: tarefa ligada a dinheiro (cobrança, estorno, pedido pago), envio a um parceiro de fora, ou comprovante que o sistema não consegue nem ler direito.",
      "Look at what is left. Whatever shows up after the automatic cleanup is, by design, what needs a person: money-related tasks (charges, refunds, paid orders), deliveries to an outside partner, or receipts the system cannot even read properly.",
      "Cada item diz de qual tarefa veio, há quanto tempo e por que ficou.",
      "Each item says which task it came from, how long ago, and why it stayed.",
    ),
    step(
      "Para esses, decida com alguém que conheça a tarefa: refazer (o sistema tenta de novo) ou descartar (o comprovante sai da fila).",
      "For those, decide together with someone who knows the task: retry (the system tries again) or discard (the receipt leaves the queue).",
      "Descartar nunca desfaz nem repete efeito nenhum; refazer, sim — por isso tarefa de dinheiro nunca é refeita sem conferência.",
      "Discarding never undoes nor repeats any effect; retrying does — which is why a money task is never retried without a check.",
    ),
  ],
  outcome: text(
    "A fila volta a ser um sinal: cheia significa que alguma coisa merece atenção, e vazia significa que está tudo em ordem.",
    "The queue becomes a signal again: full means something deserves attention, empty means all is well.",
  ),
  troubleshooting: [
    problema(
      "A lista mostra sempre o mesmo número e nunca diminui.",
      "The list always shows the same number and never goes down.",
      "A limpeza automática pode estar desligada no ambiente. Ela depende de duas chaves de configuração; peça a quem cuida do servidor para conferir se o descarte está habilitado.",
      "The automatic cleanup may be switched off in the environment. It depends on two configuration keys; ask whoever runs the server to check whether discarding is enabled.",
    ),
    problema(
      "Apareceu um item de cobrança, estorno ou pedido pago.",
      "An item about a charge, refund or paid order showed up.",
      "Esse é o caso que merece atenção de verdade: significa que uma rotina de dinheiro falhou cinco vezes. Não descarte antes de conferir os pagamentos do período.",
      "That is the case that truly deserves attention: it means a money routine failed five times. Do not discard before checking the payments for the period.",
    ),
  ],
  requiredPermissions: [],
  permissionMode: "all",
  surfaceIds: ["platform.accounts"],
  contentStatus: "STRUCTURAL_ONLY",
};

const conectarCanal: HelpProcedure = {
  procedureId: "integrations.connect-channel",
  title: text("Conectar um canal de vendas", "Connect a sales channel"),
  whenToUse: text(
    "Ao ligar o iFood, o link público de delivery ou outro parceiro à operação.",
    "When linking iFood, the public delivery link or another partner to operations.",
  ),
  preconditions: [
    text(
      "Tenha as credenciais do parceiro em mãos — elas vêm do painel dele, não daqui.",
      "Have the partner's credentials at hand — they come from their console, not from here.",
    ),
    text(
      "O cardápio precisa estar pronto: o canal publica o que existe aqui.",
      "The menu must be ready: the channel publishes what exists here.",
    ),
  ],
  steps: [
    step(
      "Abra Integrações e escolha o canal.",
      "Open Integrations and choose the channel.",
      "A ficha mostra o estado da conexão e o que ainda falta configurar.",
      "The card shows connection state and what still needs configuring.",
    ),
    step(
      "Informe as credenciais e salve.",
      "Enter the credentials and save.",
      "O estado muda para conectado; conectado sem evento entrando aparece como “não recebendo”.",
      "The state switches to connected; connected with no events arriving shows as “not receiving”.",
    ),
    step(
      "Publique o cardápio e confira o vínculo dos produtos.",
      "Publish the menu and check the product links.",
      "Produto sem vínculo não é vendido pelo canal — a tela lista quais faltam.",
      "An unlinked product is not sold through the channel — the screen lists which are missing.",
    ),
    step(
      "Faça um pedido de teste antes de abrir para o público.",
      "Place a test order before opening to the public.",
      "Ele precisa aparecer em Pedidos aguardando decisão, com a origem marcada.",
      "It must appear in Orders awaiting decision, with its origin marked.",
    ),
  ],
  outcome: text(
    "O canal entra na operação com pedidos caindo na mesma fila do salão, e o dinheiro dele aparece separado por origem no relatório.",
    "The channel joins operations with orders landing in the same queue as the dining room, and its money appears separated by origin in the report.",
  ),
  troubleshooting: [
    problema(
      "Conectado, mas nenhum pedido entra.",
      "Connected, but no order arrives.",
      "É o estado “conectado, mas não recebendo”: autenticou e o webhook não chega. Confirme a URL pública cadastrada no painel do parceiro.",
      "That is the “connected but not receiving” state: it authenticated and the webhook is not arriving. Confirm the public URL registered in the partner console.",
    ),
    problema(
      "O parceiro recusa a publicação do cardápio.",
      "The partner refuses the menu publication.",
      "Quase sempre é produto bloqueado no cardápio interno. Destrave lá primeiro; o canal só publica o que já pode vender aqui.",
      "It is almost always a product blocked in the internal menu. Unblock it there first; the channel only publishes what can already be sold here.",
    ),
  ],
  requiredPermissions: ["settings.manage"],
  permissionMode: "all",
  surfaceIds: ["dashboard.integrations.hub"],
  contentStatus: "STRUCTURAL_ONLY",
};

const implantar: HelpProcedure = {
  procedureId: "onboarding.go-live",
  title: text("Preparar a filial para o primeiro serviço", "Prepare the branch for its first service"),
  whenToUse: text(
    "Na implantação, antes de atender o primeiro cliente de verdade.",
    "During implementation, before serving the first real guest.",
  ),
  preconditions: [
    text(
      "Só quem administra a empresa conclui a implantação.",
      "Only whoever administers the company completes implementation.",
    ),
  ],
  steps: [
    step(
      "Abra Implantação e siga a lista na ordem em que ela aparece.",
      "Open Implementation and follow the list in the order shown.",
      "Cada etapa é conferida contra dado real: ela só fica verde quando existe de fato.",
      "Each step is checked against real data: it only turns green when it actually exists.",
    ),
    step(
      "Cadastre praças de preparo antes dos produtos.",
      "Register preparation stations before products.",
      "Produto sem praça cai na praça padrão da filial — a ordem inversa gera retrabalho.",
      "A product with no station falls into the default station of the branch — the reverse order creates rework.",
    ),
    step(
      "Monte o mapa do salão com as mesas reais e suas capacidades.",
      "Build the floor map with the real tables and their capacities.",
      "A capacidade é o que barra sentar grupo grande em mesa pequena depois.",
      "Capacity is what later blocks seating a large party at a small table.",
    ),
    step(
      "Crie os usuários com o cargo certo e envie os convites.",
      "Create users with the right role and send the invitations.",
      "Cada pessoa define a própria senha; ninguém compartilha acesso.",
      "Each person sets their own password; nobody shares access.",
    ),
  ],
  outcome: text(
    "A filial abre o primeiro turno com cardápio que vende, mesas que abrem e equipe com acesso próprio — sem descobrir o que falta com cliente na porta.",
    "The branch opens its first shift with a menu that sells, tables that open and a team with its own access — instead of discovering what is missing with a guest at the door.",
  ),
  troubleshooting: [
    problema(
      "Uma etapa não fica verde mesmo com tudo cadastrado.",
      "A step will not turn green even with everything registered.",
      "Ela mede a filial ATUAL. Se o cadastro foi feito em outra filial, troque de filial no topo e confira lá.",
      "It measures the CURRENT branch. If the data was entered on another branch, switch branch at the top and check there.",
    ),
  ],
  requiredPermissions: ["settings.manage"],
  permissionMode: "all",
  surfaceIds: ["dashboard.onboarding.main"],
  contentStatus: "STRUCTURAL_ONLY",
};

const usarAAjuda: HelpProcedure = {
  procedureId: "help.find-answer",
  title: text("Achar a resposta sem sair do serviço", "Find the answer without leaving service"),
  whenToUse: text(
    "No meio da operação, quando aparece uma tarefa que você faz pouco.",
    "Mid-operation, when a task you rarely perform comes up.",
  ),
  preconditions: [],
  steps: [
    step(
      "Use o “?” do topo: ele abre a ajuda DA TELA em que você está.",
      "Use the “?” at the top: it opens the help for the screen you are on.",
      "A gaveta abre já no assunto da tela, sem perder o que estava fazendo.",
      "The drawer opens already on that screen's topic, without losing what you were doing.",
    ),
    step(
      "Busque pelo que você quer fazer, não pelo nome do botão.",
      "Search for what you want to do, not for the button's name.",
      "A busca ignora acento e encontra pelo nome da tela, da ação ou do sinônimo.",
      "Search ignores accents and matches by screen name, action or synonym.",
    ),
    step(
      "Leia o passo a passo de cima para baixo: cada passo diz como conferir que deu certo.",
      "Read the step-by-step top to bottom: each step says how to confirm it worked.",
      "Se um passo não confirmar como está escrito, a seção “Se der errado” do mesmo procedimento trata o caso.",
      "If a step does not confirm as written, the “If it goes wrong” section of the same procedure covers it.",
    ),
  ],
  outcome: text(
    "A dúvida se resolve na própria tela, sem interromper quem está atendendo do lado.",
    "The question is resolved on the screen itself, without interrupting whoever is serving next to you.",
  ),
  troubleshooting: [
    problema(
      "A tela diz que ainda não tem passo a passo.",
      "The screen says there is no step-by-step yet.",
      "Aquela área só tem a referência de telas, ações e permissões — que é verdadeira e vem do próprio sistema. Use a busca para procurar a tarefa por outro nome.",
      "That area only has the reference of screens, actions and permissions — which is true and comes from the system itself. Use search to look for the task under another name.",
    ),
  ],
  requiredPermissions: [],
  permissionMode: "all",
  surfaceIds: ["dashboard.help.main"],
  contentStatus: "STRUCTURAL_ONLY",
};

/**
 * Procedimentos por página. A chave é o `pageId`; páginas ausentes daqui
 * simplesmente não têm procedimento escrito ainda, e a tela diz isso em vez de
 * apresentar a referência estrutural como se fosse um passo a passo.
 */
const trabalharComMarcas: HelpProcedure = {
  procedureId: "settings.work-with-brands",
  title: text(
    "Vender com mais de uma marca na mesma cozinha",
    "Sell under more than one brand from the same kitchen",
  ),
  whenToUse: text(
    "Quando a mesma operação vende com nomes diferentes: um login, uma cozinha, um estoque e um CNPJ, com uma loja pública e um iFood para cada marca.",
    "When the same operation sells under different names: one login, one kitchen, one stock and one tax ID, with a public store and an iFood for each brand.",
  ),
  preconditions: [
    text(
      "Marca não é filial: se a cozinha, o estoque, os entregadores ou o CNPJ forem outros, crie outra filial.",
      "A brand is not a branch: if the kitchen, stock, couriers or tax ID are different, create another branch.",
    ),
  ],
  steps: [
    step(
      "No topo da barra lateral, abra o seletor e escolha Nova marca. Responda nome, cardápio, operação e canais.",
      "At the top of the side bar, open the switcher and choose New brand. Answer name, menu, operation and channels.",
      "A marca nasce com link próprio. A tela final diz o que falta para ela vender.",
      "The brand is created with its own link. The last screen says what it still needs to sell.",
    ),
    step(
      "Escolha a marca no seletor para trabalhar dentro dela.",
      "Choose the brand in the switcher to work inside it.",
      "Pedidos, Cardápio, iFood e Loja pública mostram só o que é dela. A loja principal é a primeira da lista e inclui salão e balcão.",
      "Orders, Menu, iFood and Public store show only what is hers. The main store is first on the list and includes dine-in and counter.",
    ),
    step(
      "Em Loja pública, edite nome, logo, capa, cor, link e vitrine da marca. Cada painel avisa quando o que muda vale para todas.",
      "In Public store, edit the brand's name, logo, cover, color, link and showcase. Each panel warns when a change applies to all.",
      "Pausa, horários, entrega, tema, telefone e clube valem para todas as lojas. Cozinha, bar, caixa, estoque e entregas seguem sendo uma operação só.",
      "Pause, hours, delivery, theme, phone and club apply to all stores. Kitchen, bar, cash, stock and deliveries remain one operation.",
    ),
    step(
      "Dentro da marca, abra Integrações e ligue o iFood dela.",
      "Inside the brand, open Integrations and connect its iFood.",
      "Cada marca tem uma conexão. Com o iFood ligado, a marca da conexão não muda; para trocar, desligue e ligue de novo na marca certa.",
      "Each brand has one connection. With iFood connected, its brand cannot change; to change it, disconnect and connect again in the right brand.",
    ),
  ],
  outcome: text(
    "O cliente vê lojas separadas. Você vê uma operação só, e em Todas as marcas soma tudo.",
    "Customers see separate stores. You see one operation, and All brands adds everything up.",
  ),
  troubleshooting: [
    problema(
      "O item não aparece na loja da marca.",
      "The item does not appear in the brand's store.",
      "Produto entra na marca pela categoria. Coloque o item numa categoria ligada a essa marca, em Cardápio.",
      "A product enters a brand through its category. Put the item in a category linked to that brand, in Menu.",
    ),
    problema(
      "Não deixa tirar a marca do ar.",
      "It does not let me take the brand offline.",
      "Há pedidos abertos e o cliente acompanha pelo link dela. Pause os pedidos e tire do ar quando terminarem.",
      "There are open orders and the customer follows them through its link. Pause orders and take it offline when they finish.",
    ),
    problema(
      "O cupom de boas-vindas não aceita marca.",
      "The welcome coupon does not accept a brand.",
      "Ele tem uma vaga por filial e vale em todas as lojas. Para uma marca só, crie um cupom comum nela.",
      "It has one slot per branch and applies to all stores. For one brand only, create a regular coupon in it.",
    ),
  ],
  requiredPermissions: ["branch.manage"],
  permissionMode: "all",
  surfaceIds: ["dashboard.settings.main"],
  contentStatus: "STRUCTURAL_ONLY",
};

export const HELP_PROCEDURES: Readonly<Record<string, readonly HelpProcedure[]>> =
  Object.freeze({
    "dashboard.marketing": MARKETING_HELP_PROCEDURES,
    "dashboard.cash": [abrirTurno, fecharCaixa],
    "dashboard.floor": [atenderMesa, enviarPedido, cobrarEFechar],
    "dashboard.tables": [atenderMesa, enviarPedido, cobrarEFechar],
    "dashboard.billing": [conferirRecebimento, cobrarEFechar],
    "dashboard.kitchen": [prepararNaCozinha],
    "dashboard.bar": [prepararNaCozinha],
    "dashboard.settings": [controlarUsuario, ligarRecurso, trabalharComMarcas],
    "dashboard.overview": [atenderMesa, tratarAlerta],
    "dashboard.sell": [venderNoBalcao],
    "dashboard.orders": [aceitarPedidoDeCanal, lancarNovoPedido],
    "dashboard.tudo": [lancarNovoPedido],
    "dashboard.menu": [destravarProduto],
    "dashboard.inventory": [movimentarEstoque],
    "dashboard.customers": [cadastrarCliente],
    "dashboard.reservations": [receberComReserva],
    "dashboard.alerts": [tratarAlerta],
    "dashboard.delivery": [despacharEntrega],
    "dashboard.reports": [conferirODia],
    "dashboard.ai": [lerASinapse, conversarComSinapse],
    "auth.login": [entrarNoTurno],
    "auth.set-password": [definirSenha],
    "waiter.tables": [atenderNoCelular],
    "waiter.table-detail": [atenderNoCelular, acompanharConta, enviarContaAoCaixa],
    "waiter.order": [atenderNoCelular],
    "waiter.priorities": [atenderNoCelular],
    "waiter.checkout": [acompanharConta, enviarContaAoCaixa, declararRecebimento],
    "kds.board": [prepararNaCozinha],
    "platform.accounts": [provisionarConta, entenderAFilaDeFalhas],
    "dashboard.integrations": [conectarCanal],
    "dashboard.onboarding": [implantar],
    "dashboard.help": [usarAAjuda],
  });
