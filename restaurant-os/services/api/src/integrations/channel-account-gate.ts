import { ForbiddenException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  POS_CORE_BLOCKED_CODE,
  PosCoreGate,
} from '../commercial/pos-core.gate';
import {
  storeAccountBlock,
  type StoreAccountBlockAxis,
} from '../public-store/store-account-gate';
import type { TenantAccountState } from '../tenants/tenant-account-state';

/**
 * A METADE QUE FALTAVA DO BURACO QUE O REPOSITORIO CONFESSOU POR ESCRITO.
 *
 * `orders.controller.ts` fechou a venda de balcao com o `PosCoreGate` e deixou
 * a confissao no comentario: "FICA UM BURACO CONHECIDO (...) link publico,
 * delivery e canais (iFood) continuam abrindo pedido com a assinatura
 * bloqueada. O lugar certo de fecha-los e onde o cliente FAZ o pedido —
 * `public-store/` e `integrations/`". O `schema.prisma` diz o mesmo do eixo
 * administrativo: "um 'suspenso' que entra no sistema nao esta suspenso".
 *
 * A metade do `public-store/` virou `store-account-gate.ts`. Esta e a outra.
 *
 * O DEFEITO, MEDIDO E NAO SUPOSTO. Em 30/08/2026 a varredura
 * `grep -rn "lifecycleStatus|tenantAccountState" services/api/src/integrations
 * services/api/src/webhooks` devolvia ZERO linhas: o eixo administrativo nao
 * existia em canal nenhum. Uma conta cortada A MAO pela plataforma —
 * `SUSPENDED`, `INACTIVE` ou `ANONYMIZED`, com todos os usuarios em INACTIVE e
 * toda sessao derrubada — continuava com o polling do iFood vivo, continuava
 * materializando pedido novo, continuava abrindo comanda numa cozinha onde
 * ninguem mais consegue sequer fazer login e, com `autoAccept` ligado,
 * continuava CONFIRMANDO o pedido no parceiro
 * (`IntegrationSyncService.autoAcceptMaterializedOrders`). Confirmar e a pior
 * das saidas: o iFood promete ao consumidor final uma comida que nao vai sair,
 * e a loja ainda leva o cancelamento na propria reputacao.
 *
 * ---------------------------------------------------------------------------
 * DOIS EIXOS, ZERO REGRA NOVA — o mesmo desenho do portao do storefront.
 * ---------------------------------------------------------------------------
 *
 *   ADMINISTRATIVO  `storeAccountBlock`, IMPORTADO de
 *                   `public-store/store-account-gate.ts` e nao copiado. Ele
 *                   deriva a resposta de `tenantAccountState` filtrando por
 *                   `decidedBy === 'PLATFORM'`, e de proposito NAO reproduz o
 *                   mapa de degraus bloqueantes: um degrau novo no enum fecha
 *                   este caminho sozinho, sem ninguem lembrar de vir aqui.
 *
 *                   POR QUE IMPORTAR DE `public-store/` EM VEZ DE MOVER PARA
 *                   UM LUGAR COMPARTILHADO: a funcao e pura (recebe
 *                   `lifecycleStatus`, devolve o veredito) e nao arrasta nada
 *                   do storefront — nem Nest, nem Prisma, nem HTTP. Move-la
 *                   exigiria reescrever as duas chamadoras na mesma mudanca; o
 *                   ganho seria de arrumacao e o risco, de divergencia entre a
 *                   loja e o canal enquanto as duas metades nao pousassem
 *                   juntas. Uma copia aqui, essa sim, seria a segunda verdade
 *                   que `tenant-account-state.ts` existe para impedir.
 *
 *   COMERCIAL       O proprio `PosCoreGate`, CHAMADO. As falhas-abertas
 *                   deliberadas dele (plano sem a linha de `pos.core`; tenant
 *                   sem assinatura alguma) sao herdadas de graca — e elas
 *                   importam mais aqui do que em qualquer outro lugar, porque
 *                   um falso positivo neste ponto nao mostra mensagem de erro
 *                   para ninguem: ele simplesmente deixa de produzir o pedido
 *                   que o consumidor ja fez e ja pagou no marketplace.
 *
 * O QUE JA ESTAVA FECHADO, E POR ISSO NAO FOI REESCRITO. O eixo comercial
 * MAIS LARGO ja tinha dono: `IntegrationSyncService.assertEntitled` resolve
 * `integrations.connections.max` nas duas portas (corrida de polling e recibo
 * de webhook) e recusa a conexao inteira quando a assinatura deixa de ser
 * efetiva. O que ele NAO cobre — e o que esta chamada ao `PosCoreGate` cobre —
 * e a conta que tem integracao contratada e NAO tem o produto: `pos.core`
 * desligada por override do super-admin. Sem esta linha o canal aceitaria
 * exatamente o que o balcao recusa, que e a assimetria que a doutrina proibe.
 *
 * ---------------------------------------------------------------------------
 * O IFOOD E OUTRA EMPRESA FALANDO COM A NOSSA API POR MAQUINA.
 * ---------------------------------------------------------------------------
 *
 * Esta e a diferenca que muda o desenho em relacao ao storefront: la existe um
 * ser humano na tela para ler uma recusa; aqui a recusa vira METRICA no
 * parceiro. `ifood-misuse-metrics.ts` ja mede, do nosso lado, exatamente o que
 * a politica de uso indevido pune nas ultimas 24 h: taxa de erro acima de 2%
 * em `/orders/{id}`, `/confirm` e `/requestCancellation`; acima de 1% em
 * `/events:polling`; ACK de eventos abaixo de 95%, com 100 strikes de ack
 * valendo 5 minutos de bloqueio. E o arquivo diz qual e a UNIDADE punida:
 * "a politica de uso indevido pune o APLICATIVO (Client ID): o nivel III
 * bloqueia as APIs para TODOS os merchants integrados por aquele app".
 *
 * Ou seja: reagir com erro ao pedido de uma conta cortada e punicao COLETIVA.
 * Quem pagaria a conta seriam os outros clientes da plataforma, que nao devem
 * nada. Por isso este portao tem tres proibicoes, e as tres sao deliberadas:
 *
 *   1. ELE NAO LANCA EXCECAO NO CAMINHO DO PARCEIRO. O veredito volta como
 *      valor; quem chama deixa de materializar e segue. A transacao commita, a
 *      pagina e confirmada e o evento e ACKado como sempre. Um throw aqui
 *      derrubaria a sincronizacao inteira, o evento ficaria sem ack e a conta
 *      suspensa de UM cliente empurraria o aplicativo INTEIRO na direcao do
 *      bloqueio.
 *
 *   2. ELE NAO ENFILEIRA CANCELAMENTO NO PARCEIRO. `requestCancellation` e um
 *      dos endpoints medidos, cancelamento por iniciativa da loja e metrica de
 *      qualidade do merchant, e — o motivo que sozinho ja bastaria — cancelar
 *      seria DESTRUIR um pedido que ja existe com o dinheiro do consumidor
 *      dentro. O pedido nao confirmado expira no SLA de aceite do proprio
 *      parceiro, que e o caminho de devolucao que o consumidor ja tem.
 *
 *   3. ELE NAO DIZ NADA AO PARCEIRO SOBRE O ESTADO DA CONTA. O eixo e o estado
 *      viajam para o log do servidor e para a pendencia de conciliacao — as
 *      duas superficies NOSSAS. Nada disso entra em resposta HTTP alguma: a
 *      situacao comercial de um cliente nosso nao e assunto do marketplace.
 *
 * ---------------------------------------------------------------------------
 * RECUSA O NOVO, NUNCA ABANDONA O QUE JA EXISTE.
 * ---------------------------------------------------------------------------
 *
 * A frase e a mesma de `orders.controller.ts` ("recusar a materializacao ali
 * ficaria com o dinheiro sem nunca produzir o pedido") e do portao do
 * storefront, e aqui ela tem tres consequencias concretas, todas visiveis no
 * chamador (`linkChannelOrders`):
 *
 *   - O ESPELHO CONTINUA. O `ChannelOrderLink` e gravado com payload, status
 *     externo, financeiro e logistica. Nenhum byte se perde: o dia em que a
 *     conta for regularizada, a SEGUNDA PASSADA (`materializePendingLinks`)
 *     encontra o vinculo pendente e o materializa — o mesmo caminho que ja
 *     resgata pedido preso por falta de mapeamento de produto.
 *   - O PEDIDO JA MATERIALIZADO SEGUE VIVO. Status terminal, CAN do parceiro,
 *     liquidacao de conta, devolucao de estoque, disputa e conciliacao
 *     financeira continuam sendo aplicados. Terminar nunca passou por portao
 *     de assinatura, e nao passa por este.
 *   - NADA E CONFIRMADO NO PARCEIRO. Sem materializacao nao ha id no
 *     `materializedSink`, e sem id o `autoAcceptMaterializedOrders` nao tem o
 *     que aceitar. A promessa falsa ao consumidor deixa de ser emitida sem
 *     nenhuma linha de codigo nova no caminho de aceite.
 */

/**
 * Tipo da pendencia gravada quando um pedido novo e recusado.
 *
 * Vocabulario PROPRIO, e nao reaproveitado de `ORDER_DETAIL_UNAVAILABLE` nem
 * de mapeamento de produto: quem investigar precisa distinguir "o parceiro nao
 * entregou o detalhe" e "falta dizer qual produto e este" de "a plataforma
 * cortou esta conta". As tres pendencias pedem acoes completamente diferentes,
 * e so a ultima nao tem conserto dentro do restaurante.
 */
export const CHANNEL_ACCOUNT_BLOCKED_ISSUE = 'CHANNEL_ACCOUNT_BLOCKED';

/**
 * O veredito. `axis` e diagnostico interno — ver a proibicao (3) do cabecalho.
 */
export type ChannelAccountBlock = {
  axis: StoreAccountBlockAxis;
  /** `null` quando quem recusou foi o eixo comercial, ou nao ha linha de tenant. */
  accountState: TenantAccountState | null;
};

/** Cliente de banco: o portao le SEMPRE dentro da transacao de quem chama. */
type DbClient = Prisma.TransactionClient;

/**
 * `PosCoreGate` recusou por CONTRATO, e nao por outra falha qualquer?
 *
 * As cinco linhas abaixo decodificam a FORMA da excecao; a REGRA continua
 * inteira no `POS_CORE_BLOCKED_CODE` importado, que e o contrato de verdade —
 * um codigo novo la muda os dois lugares de uma vez. O irmao deste predicado
 * mora em `store-account-gate.ts` e nao e exportado de la; isto aqui e copia
 * de decodificacao, nunca de decisao.
 */
function bloqueioComercial(error: unknown): boolean {
  if (!(error instanceof ForbiddenException)) return false;
  const body: string | object = error.getResponse();
  if (typeof body !== 'object') return false;
  const code: unknown = (body as Record<string, unknown>).code;
  return code === POS_CORE_BLOCKED_CODE;
}

/**
 * Esta conta pode COMECAR pedido novo vindo de um canal externo?
 *
 * Devolve `null` quando pode. Nunca lanca por conta propria — ver a proibicao
 * (1) do cabecalho.
 *
 * A UNICA excecao que atravessa e a que NAO e bloqueio de contrato: erro de
 * banco, indisponibilidade, bug. Engoli-la como "conta bloqueada" pararia de
 * materializar pedido de cliente saudavel e o sintoma chegaria como "sumiram
 * os pedidos do iFood", longe da causa. E ela nao acrescenta modo de falha
 * nenhum: as duas leituras deste portao usam o MESMO `db` da transacao que ja
 * esta em curso, entao um banco que derruba esta chamada ja derrubou a
 * transacao inteira.
 */
export async function channelAccountBlock(
  db: DbClient,
  tenantId: string,
  posCoreGate: PosCoreGate,
  now: Date,
): Promise<ChannelAccountBlock | null> {
  /*
   * `Tenant` e modelo GLOBAL no contrato de isolamento (nao tem `tenantId`
   * proprio). O `id` vem da conexao de integracao, que ja nasceu escopada, e o
   * `select` traz UMA coluna escalar — nenhuma relacao para o guard de runtime
   * varrer. Uma leitura por ciclo de sincronizacao, nunca por pedido.
   */
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { lifecycleStatus: true },
  });

  const administrativo = storeAccountBlock(tenant?.lifecycleStatus ?? null);
  if (administrativo) {
    return {
      axis: administrativo.axis,
      accountState: administrativo.accountState,
    };
  }

  try {
    await posCoreGate.assertCanStartWithin(db, tenantId, 'ORDER_OPEN', now);
  } catch (error) {
    if (!bloqueioComercial(error)) throw error;
    return { axis: 'SUBSCRIPTION', accountState: null };
  }

  return null;
}
