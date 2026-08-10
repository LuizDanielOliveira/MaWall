import type { HelpProcedure, LocalizedText } from "./types.js";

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
    problema(
      "A conexão caiu durante o envio.",
      "The connection dropped during sending.",
      "O pedido fica na fila local e é enviado sozinho quando a rede volta. Não lance de novo, ou o item sai duplicado.",
      "The order stays in the local queue and is sent by itself when the network returns. Do not place it again, or the item comes out duplicated.",
    ),
  ],
  requiredPermissions: ["order.create"],
  permissionMode: "all",
  surfaceIds: ["dashboard.floor.main", "dashboard.orders.main"],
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
      "Você precisa de permissão para registrar pagamento (payment.create).",
      "You need permission to record payment (payment.create).",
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
  requiredPermissions: ["bill.view"],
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
      "A própria resposta diz o motivo: chave ausente no servidor, recurso desligado aqui, orçamento esgotado ou provedor fora do ar são causas diferentes com saídas diferentes.",
      "The answer itself states the reason: missing server key, feature off here, exhausted budget or provider outage are different causes with different fixes.",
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

/**
 * Procedimentos por página. A chave é o `pageId`; páginas ausentes daqui
 * simplesmente não têm procedimento escrito ainda, e a tela diz isso em vez de
 * apresentar a referência estrutural como se fosse um passo a passo.
 */
export const HELP_PROCEDURES: Readonly<Record<string, readonly HelpProcedure[]>> =
  Object.freeze({
    "dashboard.cash": [abrirTurno, fecharCaixa],
    "dashboard.floor": [atenderMesa, enviarPedido, cobrarEFechar],
    "dashboard.tables": [atenderMesa, enviarPedido, cobrarEFechar],
    "dashboard.billing": [cobrarEFechar],
    "dashboard.kitchen": [prepararNaCozinha],
    "dashboard.bar": [prepararNaCozinha],
    "dashboard.settings": [controlarUsuario, ligarRecurso],
  });
