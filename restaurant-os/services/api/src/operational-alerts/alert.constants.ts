import { AlertSeverity, OrderStatus } from '@prisma/client';
import {
  governingClock,
  overdueOffsetMinutes,
  type LiveTicketClock,
  type ReadyOverdueAlert,
} from '../kitchen/ready-clock';
import { PARTNER_CLOSED_EXTERNAL_STATUSES } from '../orders/order-queue-view';
import {
  ORDER_READY_OVERDUE,
  readyOverdueOpensAt,
} from './ready-overdue-alert';

/**
 * PASSOU DO PRAZO SEM CONFIRMAR O PRONTO (pronto pelo tempo, 15/11/2026).
 *
 * O nome mora em `ready-overdue-alert.ts`, junto das funcoes puras do aviso
 * (gravidade, alvo, mensagem), e e repetido aqui para quem le o mapa de
 * modulos. Quem ABRE o aviso e o vigia (`kitchen/ready-overdue-watch.service.ts`,
 * job `kitchen.ready-overdue.scan`); quem o FECHA na hora e o nucleo do pronto
 * da cozinha. O aviso so avisa: nenhum dos dois lados muda status de pedido,
 * comanda ou item por causa dele.
 */
export { ORDER_READY_OVERDUE };

/**
 * Pedido de ENTREGA do link publico que virou comida e nao virou corrida (A1).
 *
 * A condicao nasce de uma escolha correta: ticket de entrega sem coordenada nao
 * materializa `DeliveryOrder`, porque inventar latitude mandaria o entregador
 * para o meio do Atlantico. O que faltava era o AVISO — ate aqui isso
 * acontecia em silencio, e quem descobria era o cliente ligando.
 */
export const PUBLIC_LINK_DELIVERY_WITHOUT_RUN =
  'PUBLIC_LINK_DELIVERY_WITHOUT_RUN';

/**
 * Pedido do link publico esperando decisao humana ha tempo demais (A3).
 *
 * O canal do parceiro tem prazo de aceite e cancela sozinho; o link NAO tem.
 * Um ticket sem decisao nao dispara nada, nao vence contrato nenhum e so morre
 * quando o `expiresAt` chega — horas depois. Do outro lado, o cliente ve
 * "aguardando" e nada mais: nao ha contagem regressiva, nao ha telefone
 * tocando, nao ha segunda campainha (a da tela pode ser silenciada de uma vez
 * pelo proprio operador). Era a unica fila do sistema onde ficar parado nao
 * acendia nada em lugar nenhum.
 */
export const PUBLIC_LINK_ORDER_WAITING_DECISION =
  'PUBLIC_LINK_ORDER_WAITING_DECISION';

/**
 * A integracao esta violando a politica de uso indevido da API do iFood
 * (medida nas ultimas 24 h). O parceiro pune a INTEGRACAO — bloqueio de
 * minutos por strikes de ack, descredenciamento por taxa de erro — e nada
 * disso aparece como erro numa tela: a loja simplesmente para de receber.
 */
export const CHANNEL_API_MISUSE = 'CHANNEL_API_MISUSE';

/**
 * A FAIXA DE AVISO da mesma politica — 29/08/2026.
 *
 * Ate aqui o unico limiar era o da punicao: o alerta nascia quando o numero JA
 * tinha cruzado o corte do iFood, ou seja, chegava junto com o bloqueio e nao
 * na frente dele. Este tipo cobre os 70% do caminho (0,7% onde o parceiro
 * corta em 1%, 1,4% onde corta em 2%, ack em 97% para um minimo de 95%) e os
 * 60 dias de inatividade num prazo de desativacao de 90.
 *
 * Tipo SEPARADO, e nao severidade menor do mesmo tipo: quando a taxa piora e
 * vira violacao, o alerta de aviso precisa se resolver e o de violacao nascer
 * — no mesmo tipo, o operador que ja tinha lido o aviso nunca mais veria o
 * cartao mudar de cara.
 */
export const CHANNEL_API_MISUSE_WARNING = 'CHANNEL_API_MISUSE_WARNING';

/**
 * POLLING FALHANDO SEGUIDO — criterio do modulo Shipping da homologacao
 * ("Alertas para: falhas consecutivas de polling (> 5)").
 *
 * O mais proximo que existia era o disjuntor do transporte, com limiar 5: ele
 * mora na memoria de UM processo, conta por HOST e nao emite alerta nenhum —
 * abre o circuito em silencio. Sequencia de falhas nao era medida em lugar
 * nenhum, e enquanto ela dura a loja simplesmente nao recebe pedido: nada
 * quebra, nada fica vermelho, o operador descobre pelo cliente.
 */
export const CHANNEL_POLLING_FAILING = 'CHANNEL_POLLING_FAILING';

/**
 * LOJA QUE PAROU DE SER LIDA SEM DAR ERRO (04/11/2026).
 *
 * `CHANNEL_POLLING_FAILING` precisa de uma resposta ruim para existir. Se o
 * worker para, fica sem vaga ou a execucao nunca e pega, nao ha resposta nenhuma:
 * nada falha, os pedidos so param de chegar e o iFood fecha a loja. Com uma loja
 * por marca, isso pode acontecer com uma so, e o dono nao veria nas outras.
 */
export const CHANNEL_POLLING_SILENT = 'CHANNEL_POLLING_SILENT';

/**
 * TOKEN QUE PAROU DE RENOVAR — o quarto alerta que o Shipping exige
 * ("falta de renovacao de token").
 *
 * Os erros ja eram tipados no adapter (`IFOOD_AUTH_FAILED`,
 * `IFOOD_AUTH_INVALID`, `IFOOD_CREDENTIALS_DISABLED`) e colapsavam num alerta
 * generico de degradacao cuja mensagem nem citava a causa — quem lesse
 * "integracao degradada" iria olhar rede, fila e adapter antes de desconfiar
 * da credencial. E sem token nao ha UMA chamada: toda a integracao para, e o
 * proprio uso indevido acende junto (401 e infracao nomeada na politica).
 */
export const CHANNEL_TOKEN_REFRESH_FAILING = 'CHANNEL_TOKEN_REFRESH_FAILING';

/**
 * PEDIDO DO IFOOD RETIDO POR ITEM SEM PRODUTO (25/09/2026).
 *
 * O pedido do canal so vira venda quando TODOS os itens apontam para um
 * produto daqui. Faltando um, ele fica em espelho (`MAPPING_REQUIRED`), fora
 * da fila de aceite, e o iFood cancela o pedido nao confirmado em 8 minutos.
 * A pendencia aparecia so no cartao da conexao, em Integracoes, e quem opera o
 * turno esta na tela de pedidos. Um alerta por conexao, critico, com o nome do
 * item; some sozinho quando o item e vinculado.
 */
export const CHANNEL_ORDER_HELD = 'CHANNEL_ORDER_HELD';

/**
 * PEDIDO DO IFOOD SEM COMANDA, COM A FILIAL SEM PRACA ATIVA (04/11/2026).
 *
 * O pedido entra (ja existe no parceiro), mas `KitchenTicket` exige praca: com
 * todas desligadas a cozinha nao fica sabendo. Um alerta por conexao, critico, com
 * o nome do item. Ligar uma praca abre a comanda sozinho (varredura em
 * `channel-scheduled-orders`), e o alerta sai no ciclo seguinte.
 */
export const CHANNEL_ORDER_NO_KITCHEN = 'CHANNEL_ORDER_NO_KITCHEN';

/**
 * AUTORIZACAO DE PRODUCAO DO IFOOD VENCENDO (26/09/2026).
 *
 * O grant (`IntegrationProductionGrant`) vale no maximo 30 dias e, vencido, o
 * agendador do polling apenas pula a conexao: nao ha erro, nao ha falha para
 * `CHANNEL_POLLING_FAILING` contar, e o unico aviso era o "Vence em breve" do
 * console da plataforma — visto so por quem abre a tela. A loja saia do ar no
 * iFood em silencio. Esta e a FAIXA DE AVISO: grant valido que vence em ate
 * `IFOOD_GRANT_WARNING_DAYS` (5, a mesma conta do console).
 *
 * Tipo separado do vencido, pela mesma razao de `CHANNEL_API_MISUSE_WARNING`:
 * quando o aviso vira vencimento o cartao precisa trocar de cara.
 */
export const CHANNEL_GRANT_EXPIRING = 'CHANNEL_GRANT_EXPIRING';

/**
 * AUTORIZACAO DE PRODUCAO DO IFOOD VENCIDA — conexao ACTIVE/DEGRADED de
 * iFood, em producao, sem grant vigente (vencido, ou revogado sem substituto).
 * A partir daqui o polling nao roda e nenhum pedido chega; a saida e renovar
 * em Pedidos do iFood, no console da plataforma.
 *
 * O MESMO tipo cobre o grant vivo que ja nao vale (26/09/2026): o agendador
 * exige que o grant repita a fonte (aplicativo, loja, credencial, versao do
 * adapter, revisao) e ignora em silencio o que nao bate — o `stale` do
 * console. `metadata.reason` distingue: `EXPIRED`/`REVOKED`/`MISSING` (o
 * calendario), `STALE` (com `changed`: os campos que divergem) e `BLOCKED`
 * (com `identityError`: credencial ou loja ilegivel). O efeito operacional e
 * um so — polling parado — e a acao mora na mesma tela: emitir grant novo.
 */
export const CHANNEL_GRANT_EXPIRED = 'CHANNEL_GRANT_EXPIRED';

/**
 * LOJA FECHADA NO PARCEIRO NO HORARIO DE ABRIR (app do dono, S2, 20/11/2026).
 *
 * "iFood da Dom Vitorio fechou": a conexao esta viva (ACTIVE/DEGRADED), o
 * parceiro diz que a loja esta FECHADA — ou PAUSADA por alguem fora do MaWall,
 * no app do parceiro —, e pelo horario da filial (`decideStoreOpen`, o mesmo da
 * loja publica) ela deveria estar vendendo. Nada disso produzia erro em lugar
 * nenhum: o pedido simplesmente parava de chegar, e o dono descobria pelo
 * movimento do dia. CRITICAL de proposito: e venda perdida agora, e o push do
 * celular so sai para CRITICAL na politica padrao da filial.
 *
 * Um por CONEXAO (`entity` = `IntegrationConnection`), entao duas lojas da
 * mesma marca sao dois alertas. Quem le o estado e o vigia registrado pelo
 * `ChannelMerchantService` (`partner-store-watch.ts`); sem resposta do parceiro
 * (`UNKNOWN`) o alerta nao abre nem fecha. Fecha sozinho quando a loja reabre,
 * quando o horario acaba ou quando a pausa passa a ser nossa.
 */
export const PARTNER_STORE_CLOSED = 'PARTNER_STORE_CLOSED';

/**
 * Comanda chegando e NENHUM navegador consumindo o feed de impressao.
 *
 * Quem imprime a comanda automatica e o navegador ligado na impressora — a
 * decisao e do dono e nao esta em discussao. O que faltava era o aviso: quando
 * a aba cai (fechada, aparelho reiniciado, sessao expirada), o pedido continua
 * entrando e a comanda simplesmente nao sai. Nao ha erro, nao ha fila
 * crescendo em lugar nenhum e nenhuma tela fica vermelha; quem descobre e a
 * cozinha, tarde, pelo cliente perguntando do pedido.
 *
 * O navegador que caiu nao consegue avisar que caiu: por isso o sinal e a
 * AUSENCIA de batimento, medida pelo servidor, e nao um evento do cliente.
 */
export const PRINT_FEED_UNATTENDED = 'PRINT_FEED_UNATTENDED';

/**
 * A DEVOLUCAO QUE ESGOTOU AS OITO TENTATIVAS — dinheiro do cliente sem caminho
 * de volta automatico.
 *
 * Quem escreve este alerta e `RefundIntentService.recordFailure`; quem o LE e
 * `inspect`, para decidir se a causa continua ativa. Ate 29/08/2026 os dois
 * lados nao compartilhavam nada: o escritor tinha a string a mao e o leitor nao
 * tinha ramo nenhum, entao `conditionActive` ficava no default `true` e
 * "Marcar resolvida" respondia 200 sem resolver. Uma constante em um lugar so
 * nao impede escrever o ramo errado, mas impede o proximo tipo de alerta
 * nascer com escritor e leitor falando de strings diferentes.
 */
export const PAYMENT_REFUND_DEAD_LETTER = 'PAYMENT_REFUND_DEAD_LETTER';
export const PAYMENT_CHARGE_STUCK = 'PAYMENT_CHARGE_STUCK';

/**
 * DISPUTA OU CHARGEBACK SOBRE DINHEIRO QUE JA TINHA ENTRADO (02/09/2026).
 *
 * Um tipo so para as tres formas (`in_mediation`, `charged_back` e `refunded`
 * feito no provedor sem estorno nosso), pela mesma razao de
 * `PAYMENT_CHARGE_STUCK`: `createOrUpdate` reconhece o alerta ativo pelo trio
 * (tipo, entidade, id), e a MESMA cobranca costuma atravessar as tres formas
 * em sequencia — disputa aberta, depois consumada. Com um tipo por forma, cada
 * passo abriria um segundo cartao sobre o mesmo dinheiro e o primeiro ficaria
 * apontando um estado que ja nao existe. A forma vai em `metadata.dispute`.
 *
 * Quem escreve e `PaymentChargesService.avisarDisputa`; quem le e `inspect`,
 * que confere a linha REAL da cobranca. E o tipo entra no atalho de
 * "encerrar como revisado" (ao lado de `CASH_REGISTER_DIFFERENCE`), porque um
 * chargeback consumado e causa PERMANENTE: nenhum clique aqui dentro traz o
 * dinheiro de volta, e um alerta que nao pode ser encerrado ensina a ignorar.
 */
export const PAYMENT_CHARGE_DISPUTED = 'PAYMENT_CHARGE_DISPUTED';

/**
 * ENTREGA QUE ACONTECEU E NAO CONCLUIU POR DENTRO (V3, 27/09/2026).
 *
 * Desde a V3 o "Entreguei" do motoboy conclui pedido, itens e comanda e baixa o
 * estoque `ON_ITEM_DELIVERED` no MESMO commit do fato. Duas coisas ainda deixam
 * a entrega sem esse efeito, e as duas acendem este alerta por entrega:
 *
 *   - a regra de estoque RECUSOU a baixa depois de o fato ser aceito (piso da
 *     filial ligado sem saldo, insumo inexistente). O fato fica — nao se
 *     inventa que o cliente nao recebeu — e a pendencia e gravada no mesmo
 *     commit, com evento e este alerta;
 *   - linha LEGADA, de antes da V3, que o detector do motor encontra e o
 *     reparo (`delivery:physical-repair`) resolve.
 *
 * Modulo INVENTORY: quem resolve e quem registra a entrada do insumo e
 * reaplica. CRITICAL porque o estoque do sistema esta mentindo sobre o que ja
 * saiu da cozinha. Sem dado pessoal: codigo da entrega e ids, nunca nome,
 * telefone ou endereco do cliente. Resolve sozinho quando a pendencia some.
 */
export const DELIVERY_PHYSICAL_EFFECT_PENDING =
  'DELIVERY_PHYSICAL_EFFECT_PENDING';

/**
 * PAGAMENTO DE ENTREGA PENDENTE COM O FINANCEIRO (Entregas V3 4.4/4.5).
 *
 * Um por OCORRENCIA de pagamento ativa (`DeliveryIncident`): o conflito
 * `PAYMENT_CONFLICT` (dinheiro na porta + pagamento online — custodia ou
 * cobranca presa) desde que nasce, e o "nao recebido" e o "recebido em parte"
 * depois do recolhimento. Modulo BILLS: quem resolve e quem tem a permissao da
 * conta e do estorno, no endpoint do dono — a entrega so encaminha (§2.5).
 * Sem dado pessoal: codigo da entrega, tipo e ids. Resolve sozinho quando a
 * ocorrencia encerra.
 */
export const DELIVERY_PAYMENT_PENDING = 'DELIVERY_PAYMENT_PENDING';

/**
 * OCORRENCIA DA ENTREGA QUE NINGUEM ABRIU (Entregas V3 4.5, D6): ativa e sem
 * `seenAt` ha 2 minutos. Modulo SYSTEM, como os de canal: quem abre a
 * ocorrencia e qualquer pessoa com a Central aberta, nao um cargo. Resolve
 * sozinho quando alguem abre ou a ocorrencia encerra.
 */
export const DELIVERY_INCIDENT_UNATTENDED = 'DELIVERY_INCIDENT_UNATTENDED';

/**
 * OCORRENCIA ENCAMINHADA AO DONO (Entregas V3 4.5, §2.5, INC06): o alerta
 * nasce NO MODULO de quem age — o caixa/conta (estorno, pagamento), o
 * estoque (perda, avaria) —, com o tipo dizendo o destino, porque o modulo e
 * por tipo. Pedido e canal caem em SYSTEM. A entrega so encaminha: nenhum
 * estorno ou ajuste sai dela.
 */
export const DELIVERY_INCIDENT_ROUTED_BILLS = 'DELIVERY_INCIDENT_ROUTED_BILLS';
export const DELIVERY_INCIDENT_ROUTED_INVENTORY =
  'DELIVERY_INCIDENT_ROUTED_INVENTORY';
export const DELIVERY_INCIDENT_ROUTED = 'DELIVERY_INCIDENT_ROUTED';

export type AlertModule =
  | 'KITCHEN'
  | 'BAR'
  | 'TABLES'
  | 'BILLS'
  | 'CASH'
  | 'INVENTORY'
  | 'RESERVATIONS'
  | 'WAITLIST'
  | 'SYSTEM';

/** Cada tipo de alerta pertence a um módulo (para filtros, badges e permissões). */
export const ALERT_MODULE_BY_TYPE: Record<string, AlertModule> = {
  KITCHEN_TICKET_LATE: 'KITCHEN',
  KITCHEN_TICKET_CRITICAL: 'KITCHEN',
  BAR_TICKET_LATE: 'BAR',
  BAR_TICKET_CRITICAL: 'BAR',
  // O pronto que passou do prazo: quem confirma e quem cuida da producao, e
  // o pedido e governado pela cozinha (o bar so governa sem cozinha viva).
  // O alvo e proprio (Tela de Tudo, ou cozinha fora da janela de 24 h), ver
  // `targetFor`.
  [ORDER_READY_OVERDUE]: 'KITCHEN',
  TABLE_OCCUPIED_TOO_LONG: 'TABLES',
  TABLE_DIRTY_TOO_LONG: 'TABLES',
  TABLE_WAITING_PAYMENT_TOO_LONG: 'BILLS',
  LOW_STOCK: 'INVENTORY',
  OUT_OF_STOCK: 'INVENTORY',
  // A baixa que a entrega deveria ter feito e nao fez: quem age e quem cuida
  // do estoque (entrada do insumo e reaplicacao), nao a Central.
  [DELIVERY_PHYSICAL_EFFECT_PENDING]: 'INVENTORY',
  // Dinheiro de entrega pendente (conflito, nao recebido, parcial): quem age
  // e quem cuida da conta e do estorno, nao a Central (Entregas V3 4.4).
  [DELIVERY_PAYMENT_PENDING]: 'BILLS',
  // A ocorrencia encaminhada vai para o modulo do dono (Entregas V3 4.5).
  [DELIVERY_INCIDENT_ROUTED_BILLS]: 'BILLS',
  [DELIVERY_INCIDENT_ROUTED_INVENTORY]: 'INVENTORY',
  [DELIVERY_INCIDENT_ROUTED]: 'SYSTEM',
  [DELIVERY_INCIDENT_UNATTENDED]: 'SYSTEM',
  RESERVATION_UPCOMING: 'RESERVATIONS',
  RESERVATION_ARRIVAL_DELAYED: 'RESERVATIONS',
  RESERVATION_NO_SHOW_SUGGESTED: 'RESERVATIONS',
  WAITLIST_WAITING_TOO_LONG: 'WAITLIST',
  CASH_REGISTER_DIFFERENCE: 'CASH',
  // Canal (iFood e afins) em 'SYSTEM' de proposito. Nao e onde eles doem
  // menos — e que criar um modulo novo quebraria o front: `MODULE_IMPACT` e um
  // Record exaustivo de `AlertModule`, duplicado no cliente. 'SYSTEM' cai no
  // default de `targetFor` e fica visivel a todo usuario autenticado, que e o
  // certo aqui: pedido do marketplace expirando nao e assunto de um cargo so.
  CHANNEL_INTEGRATION_DEGRADED: 'SYSTEM',
  CHANNEL_COMMAND_STUCK: 'SYSTEM',
  // Politica de uso indevido da API do iFood (taxa de erro, ack, releitura
  // de pedido, cadencia do polling). 'SYSTEM' pelos mesmos motivos dos de
  // canal: o bloqueio do parceiro tira a loja do ar inteira, e nao e assunto
  // de um cargo so.
  [CHANNEL_API_MISUSE]: 'SYSTEM',
  // A faixa de aviso e os dois alertas do criterio Shipping (polling falhando
  // seguido, token sem renovar) moram em 'SYSTEM' pela mesma razao do vizinho
  // de cima: o que esta em jogo e o aplicativo inteiro, e nao um cargo.
  [CHANNEL_API_MISUSE_WARNING]: 'SYSTEM',
  [CHANNEL_POLLING_FAILING]: 'SYSTEM',
  [CHANNEL_POLLING_SILENT]: 'SYSTEM',
  [CHANNEL_TOKEN_REFRESH_FAILING]: 'SYSTEM',
  // Pedido retido por item sem produto: 'SYSTEM' pela mesma razao dos outros
  // de canal — pedido do marketplace expirando nao e assunto de um cargo so.
  // O destino da acao e proprio (Integracoes), ver `targetFor`.
  [CHANNEL_ORDER_HELD]: 'SYSTEM',
  [CHANNEL_ORDER_NO_KITCHEN]: 'SYSTEM',
  // Grant de producao vencendo ou vencido: 'SYSTEM' como os outros de canal
  // (a loja inteira sai do ar no iFood) e com o mesmo escopo de permissao —
  // visivel a todo usuario autenticado; a acao mora no console da plataforma.
  [CHANNEL_GRANT_EXPIRING]: 'SYSTEM',
  [CHANNEL_GRANT_EXPIRED]: 'SYSTEM',
  // Loja fechada (ou pausada por fora) no parceiro no horario de abrir:
  // 'SYSTEM' como os outros de canal — venda parando nao e assunto de um cargo
  // so, e quem pode reabrir (dono, gerente) precisa ver de qualquer tela.
  [PARTNER_STORE_CLOSED]: 'SYSTEM',
  // Pressao de comandos ambiguos e 'SYSTEM' pela mesma razao dos de canal: o
  // teto e da CONTA, nao de um cargo. E quando ele fecha, quem descobre e o
  // caixa — entao o aviso nao pode ficar visivel so para quem cuida de
  // integracao.
  IDEMPOTENCY_PRESSURE: 'SYSTEM',
  // Enxurrada no link publico em 'SYSTEM' pelo mesmo motivo dos de canal: nao
  // e assunto de um cargo so. Quando o link comeca a recusar, quem perde venda
  // e a loja inteira, e quem tem o botao para apertar ou afrouxar o teto e o
  // dono — nao quem cuida de cozinha, de mesa ou de estoque. 'SYSTEM' cai no
  // default de `targetFor` e fica visivel a todo usuario autenticado.
  PUBLIC_STOREFRONT_FLOOD: 'SYSTEM',
  // Teste de cartao tambem em 'SYSTEM', e por um motivo mais forte que o dos
  // vizinhos: nao existe cargo no restaurante responsavel por fraude de cartao.
  // Quem precisa ver isto e quem responde pela CONTA — e 'SYSTEM' cai no
  // default de `targetFor`, ficando visivel a todo usuario autenticado. Um
  // modulo novo tambem nao seria opcao: `AlertModule` e um Record EXAUSTIVO
  // duplicado no front (`MODULE_IMPACT`), entao criar um valor aqui quebraria a
  // tela antes de o primeiro alerta chegar nela.
  PUBLIC_STOREFRONT_CARD_TESTING: 'SYSTEM',
  // Comida sem corrida tambem cai em 'SYSTEM', e nao num modulo novo de
  // entregas: `AlertModule` e um Record EXAUSTIVO duplicado no front
  // (`MODULE_IMPACT`), entao criar um valor aqui quebra a tela antes de
  // qualquer alerta aparecer nela. 'SYSTEM' cai no default de `targetFor` e
  // fica visivel a todo usuario autenticado — que e o certo: um pedido pago
  // sem ninguem para entregar nao e assunto de um cargo so.
  [PUBLIC_LINK_DELIVERY_WITHOUT_RUN]: 'SYSTEM',
  // Pedido do link esperando decisao cai em 'SYSTEM' pelo mesmo motivo do
  // vizinho de cima, e nao porque combine com o modulo: quem decide a fila do
  // link e quem estiver na frente do balcao — as vezes o caixa, as vezes o
  // gerente —, e nao existe permissao que descreva esse cargo. 'SYSTEM' cai no
  // default de `targetFor` e fica visivel a todo usuario autenticado, que aqui
  // e o certo: cliente esperando sem resposta e prejuizo da loja inteira.
  [PUBLIC_LINK_ORDER_WAITING_DECISION]: 'SYSTEM',
  // Impressao parada tambem cai em 'SYSTEM', e nao em KITCHEN/BAR: a comanda
  // que nao saiu pode ser das duas pracas, e quem consegue AGIR (voltar na aba
  // do painel de pedidos, religar o interruptor do aparelho) e quem esta no
  // balcao. Restringir a visibilidade a `kitchen.queue.view` esconderia o aviso
  // exatamente de quem tem a mao no computador ligado na impressora.
  [PRINT_FEED_UNATTENDED]: 'SYSTEM',
};

/** Permissões que liberam ver alertas de cada módulo (qualquer uma basta). */
export const ALERT_MODULE_PERMISSIONS: Record<AlertModule, string[]> = {
  KITCHEN: ['kitchen.queue.view'],
  BAR: ['bar.queue.view'],
  TABLES: ['table.view', 'floor_map.view'],
  BILLS: ['bill.view'],
  CASH: ['cash_register.view'],
  INVENTORY: ['inventory.view', 'ingredient.view'],
  RESERVATIONS: ['reservation.manage', 'reservation.view'],
  WAITLIST: ['waitlist.manage'],
  SYSTEM: [],
};

export function moduleOfType(type: string): AlertModule {
  return ALERT_MODULE_BY_TYPE[type] ?? 'SYSTEM';
}

export const SEVERITY_ORDER: Record<AlertSeverity, number> = {
  CRITICAL: 0,
  WARNING: 1,
  INFO: 2,
};

export const MODULES: AlertModule[] = [
  'KITCHEN',
  'BAR',
  'TABLES',
  'BILLS',
  'CASH',
  'INVENTORY',
  'RESERVATIONS',
  'WAITLIST',
  'SYSTEM',
];

/**
 * Status do pedido em que a producao ja acabou (ou nunca vai acabar): nada a
 * avisar. O pedido READY com comanda de substituicao viva tambem fica fora: o
 * pedido ja foi chamado de pronto, e a comanda nova e outra conversa.
 */
export const READY_OVERDUE_FINISHED_ORDER_STATUSES: readonly OrderStatus[] = [
  OrderStatus.READY,
  OrderStatus.DELIVERED,
  OrderStatus.CANCELLED,
];

/** Por que um pedido NAO esta vencido agora (o aviso, se houver, fecha). */
export type ReadyOverdueQuietReason =
  /** A filial desligou os alertas operacionais. */
  | 'ALERTS_DISABLED'
  /** "Avisar o gerente" em "Nao avisar". */
  | 'ALERT_OFF'
  /** Pedido pronto, entregue ou cancelado. */
  | 'ORDER_FINISHED'
  /** O parceiro concluiu ou cancelou o pedido (CON, CAN). */
  | 'PARTNER_CLOSED'
  /** Nenhuma comanda viva. */
  | 'NO_LIVE_TICKET'
  /** Alguma comanda viva fora do relogio (mesa, balcao, acrescimo sem prazo). */
  | 'OFF_CLOCK'
  /** O prazo mais a folga escolhida ainda nao chegou. */
  | 'NOT_YET';

export type ReadyOverdueVerdict =
  | { overdue: true; deadlineAt: Date; opensAt: Date }
  | {
      overdue: false;
      reason: ReadyOverdueQuietReason;
      deadlineAt: Date | null;
    };

/**
 * O PEDIDO PASSOU DO PRAZO SEM CONFIRMAR O PRONTO? A regra UNICA dos dois
 * lados do aviso: o vigia (quem escreve) e o `inspect` da Central (quem diz se
 * a causa continua ativa). Mora aqui, e nao no vigia, porque o servico de
 * alertas nao pode importar o vigia (que injeta o servico de alertas) sem
 * ciclo de modulo; e mora junto do mapa de tipos pela mesma razao das
 * constantes acima: escritor e leitor nao podem falar de regras diferentes.
 *
 * Pura: quem chama le o pedido, as comandas VIVAS (OPEN e IN_PREPARATION) com
 * a praca e a configuracao da filial, e passa o instante. A eleicao em SQL do
 * vigia e so uma pre-selecao; o que decide e esta funcao, sobre a releitura.
 *
 * Quem governa e `governingClock`: a cozinha; o bar so sem cozinha viva. Uma
 * comanda viva sem prazo tira o pedido inteiro do relogio.
 */
export function readyOverdueVerdict(input: {
  /** `Order.status` (OrderStatus). */
  orderStatus: string;
  /** `ChannelOrderLink.externalStatus`, ou nulo sem vinculo de canal. */
  partnerStatus: string | null | undefined;
  live: ReadonlyArray<LiveTicketClock>;
  alert: ReadyOverdueAlert;
  alertsEnabled: boolean;
  now: Date;
}): ReadyOverdueVerdict {
  const quiet = (
    reason: ReadyOverdueQuietReason,
    deadlineAt: Date | null = null,
  ): ReadyOverdueVerdict => ({ overdue: false, reason, deadlineAt });

  if (!input.alertsEnabled) return quiet('ALERTS_DISABLED');
  if (overdueOffsetMinutes(input.alert) === null) return quiet('ALERT_OFF');
  if (
    (READY_OVERDUE_FINISHED_ORDER_STATUSES as readonly string[]).includes(
      input.orderStatus,
    )
  ) {
    return quiet('ORDER_FINISHED');
  }
  if (
    input.partnerStatus &&
    PARTNER_CLOSED_EXTERNAL_STATUSES.includes(input.partnerStatus)
  ) {
    return quiet('PARTNER_CLOSED');
  }
  if (input.live.length === 0) return quiet('NO_LIVE_TICKET');
  const governing = governingClock(input.live);
  if (!governing) return quiet('OFF_CLOCK');
  const opensAt = readyOverdueOpensAt(governing.deadlineAt, input.alert);
  if (!opensAt) return quiet('ALERT_OFF', governing.deadlineAt);
  if (input.now.getTime() < opensAt.getTime()) {
    return quiet('NOT_YET', governing.deadlineAt);
  }
  return { overdue: true, deadlineAt: governing.deadlineAt, opensAt };
}
