import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  OrderChannel,
  OrderOrigin,
  PublicOrderTicketStatus,
} from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { DirectOrderService } from '../orders/direct-order.service';
import { RealtimeService } from '../realtime/realtime.service';

/**
 * Quem consta como revisor quando ninguem clicou.
 *
 * `reviewedBy` e texto livre e opcional, entao gravar o robo aqui nao inventa
 * um usuario que nao existe. Quem auditar depois ve que o aceite foi
 * automatico, em vez de encontrar um campo vazio e ter de adivinhar.
 */
const AUTOR_AUTOMATICO = 'auto-accept';

type SnapshotLine = {
  productId: string;
  name: string;
  quantity: number;
  unitPriceCents: number;
  note: string | null;
  /**
   * Opcional porque tickets gravados ANTES dos complementos existirem não têm
   * o campo. Um `?? []` na leitura mantém esses tickets aceitáveis em vez de
   * quebrar a caixa de entrada com um erro de tipo em runtime.
   */
  modifiers?: Array<{
    modifierId: string;
    groupName: string;
    name: string;
    priceCents: number;
    quantity: number;
  }>;
};

/**
 * O outro lado do link: onde o pedido anônimo vira pedido de verdade.
 *
 * Este serviço é a fronteira entre "alguém digitou" e "a cozinha vai preparar".
 * Só aqui `DirectOrderService.create` é chamado, e ele roda com a identidade do
 * OPERADOR que aceitou — não com um usuário de sistema. Assim a auditoria, o
 * caixa e o relatório respondem "quem aceitou este pedido" com um nome.
 */
@Injectable()
export class PublicOrderInboxService {
  private readonly logger = new Logger(PublicOrderInboxService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly directOrders: DirectOrderService,
    private readonly realtime: RealtimeService,
    private readonly audit: AuditLogService,
  ) {}

  async list(user: JwtPayload, status?: PublicOrderTicketStatus) {
    const branchId = this.requireBranch(user);
    const tickets = await this.prisma.publicOrderTicket.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        status: status ?? PublicOrderTicketStatus.PENDING_REVIEW,
      },
      orderBy: [{ createdAt: 'asc' }],
      // Fila: o mais antigo primeiro. Quem está esperando há mais tempo é quem
      // corre mais risco de desistir.
      take: 100,
      select: {
        id: true,
        status: true,
        // O remetente hasheado sai daqui para virar contagem de reincidência
        // logo abaixo — e NUNCA para a resposta. Ver `marcarReincidencia`.
        sourceIpHash: true,
        // Sem o canal, entrega e retirada chegam na fila com a mesma cara e o
        // operador só descobre a diferença depois de aceitar.
        channel: true,
        customerName: true,
        customerPhone: true,
        customerNote: true,
        itemsSnapshot: true,
        subtotalCents: true,
        totalCents: true,
        // Entrega: para onde, por quanto e com que confiança. `precisionMeters`
        // alto é o sinal de "ligue para confirmar antes de despachar" — 12 m é
        // a porta, 800 m é o bairro.
        addressLabel: true,
        addressReference: true,
        deliveryFeeCents: true,
        deliveryFeeEstimated: true,
        distanceMeters: true,
        precisionSource: true,
        precisionMeters: true,
        // Sem isto o entregador sai sem saber do troco — o dado existe e nao
        // chegaria em ninguem.
        paymentIntent: true,
        cashTenderedCents: true,
        cashChangeCents: true,
        paymentIntentNote: true,
        createdAt: true,
        expiresAt: true,
      },
    });

    return this.marcarReincidencia(tickets);
  }

  /**
   * O SINAL DE REINCIDENCIA QUE O BANCO JA GUARDAVA E NINGUEM LIA.
   *
   * `sourceIpHash` era escrito em todo ticket desde o primeiro dia, e as unicas
   * outras ocorrencias dele no repositorio eram a coluna no schema e um
   * fixture de teste. O comentario do schema prometia "permite bloquear
   * repetidor sem guardar o endereco" — e nao havia bloqueio, contagem nem
   * aviso. O unico sinal de reincidencia que o sistema coleta morria no banco.
   *
   * O QUE ISTO MUDA NA MESA DO OPERADOR. Ele recebe a fila ordenada por tempo e
   * nao tem NADA para separar trote de pedido real: telefone nao e verificado,
   * nao ha historico, nao ha score. Duas contagens — quantos vieram do mesmo
   * remetente e quantos do mesmo telefone na ultima hora — sao a maior melhora
   * de decisao por menor esforco do plano inteiro, e nao recusam nada sozinhas.
   *
   * MARCA, NAO BARRA. Familia que pede duas vezes, escritorio e wi-fi
   * compartilhado caem no mesmo balde; recusa automatica aqui puniria cliente
   * honesto de forma invisivel. Quem decide continua sendo quem esta olhando.
   *
   * O HASH NAO SAI NA RESPOSTA. Ele entra so como numero: devolve-lo daria a
   * qualquer operador um identificador estavel de dispositivo, que e
   * exatamente o dado que hashear existiu para nao expor.
   */
  private marcarReincidencia<
    T extends {
      sourceIpHash: string | null;
      customerPhone: string | null;
      createdAt: Date;
    },
  >(tickets: readonly T[]) {
    const umaHoraAtras = Date.now() - 3_600_000;
    const recentes = tickets.filter(
      (ticket) => ticket.createdAt.getTime() >= umaHoraAtras,
    );
    const porRemetente = new Map<string, number>();
    const porTelefone = new Map<string, number>();
    for (const ticket of recentes) {
      if (ticket.sourceIpHash) {
        porRemetente.set(
          ticket.sourceIpHash,
          (porRemetente.get(ticket.sourceIpHash) ?? 0) + 1,
        );
      }
      if (ticket.customerPhone) {
        porTelefone.set(
          ticket.customerPhone,
          (porTelefone.get(ticket.customerPhone) ?? 0) + 1,
        );
      }
    }

    return tickets.map(({ sourceIpHash, ...resto }) => ({
      ...resto,
      /** Quantos pedidos vieram do mesmo remetente na ultima hora, este incluso. */
      repeatFromSender: sourceIpHash
        ? (porRemetente.get(sourceIpHash) ?? 0)
        : 0,
      /** O mesmo, pelo telefone informado — pega quem troca de rede. */
      repeatFromPhone: resto.customerPhone
        ? (porTelefone.get(resto.customerPhone) ?? 0)
        : 0,
    }));
  }

  /**
   * Aceita o ticket e materializa o pedido.
   *
   * O preço é RECONFERIDO contra o cardápio vigente. O snapshot registra o que
   * o cliente viu; entre aquele instante e o aceite o gerente pode ter mudado o
   * preço ou esgotado o item. Cobrar o valor antigo seria prejuízo silencioso;
   * cobrar o novo sem avisar seria surpresa para o cliente. Então divergência
   * bloqueia e devolve a diferença para o operador decidir.
   */
  async accept(user: JwtPayload, ticketId: string) {
    return this.aceitarTicket(
      user.tenantId,
      this.requireBranch(user),
      ticketId,
      user.sub,
    );
  }

  /**
   * ACEITE AUTOMÁTICO — o que o sistema faz sozinho quando a loja pediu.
   *
   * Faz EXATAMENTE o que o clique humano faz, chamando o mesmo caminho. Não há
   * estado novo, não há atalho: as mesmas travas de preço divergente, de item
   * esgotado e de prazo vencido continuam valendo. Aceite automático que pulasse
   * validação seria uma segunda porta para o pedido entrar, e duas portas para
   * a mesma coisa divergem na primeira correção feita só numa delas.
   *
   * Falha aqui NÃO derruba o pedido: o ticket fica na fila esperando revisão
   * humana, que é o comportamento de sempre. O motivo vai para o log com o
   * ticket nomeado — se o preço mudou no meio do caminho, alguém precisa
   * decidir, e decidir não é trabalho de rotina automática.
   */
  async aceitarAutomaticamente(
    tenantId: string,
    branchId: string,
    ticketId: string,
  ): Promise<boolean> {
    const settings = await this.prisma.branchSettings.findFirst({
      where: { tenantId, branchId },
      select: { publicOrderAutoAccept: true },
    });
    if (!settings?.publicOrderAutoAccept) return false;

    try {
      await this.aceitarTicket(tenantId, branchId, ticketId, AUTOR_AUTOMATICO);
      return true;
    } catch (erro) {
      this.logger.warn(
        JSON.stringify({
          event: 'public_order_auto_accept_failed',
          ticketRef: ticketId,
          motivo: erro instanceof Error ? erro.message : 'desconhecido',
          consequencia: 'o pedido segue na fila aguardando aceite manual',
        }),
      );
      return false;
    }
  }

  private async aceitarTicket(
    tenantId: string,
    branchId: string,
    ticketId: string,
    revisorId: string,
  ) {
    /*
     * O ator sintetizado precisa carregar a FILIAL, e nao so o tenant: o
     * caminho adiante (`DirectOrderService`, auditoria) chama `requireBranch`, e
     * um payload sem `branchId` derruba o aceite com "usuario sem filial ativa"
     * — inclusive o aceite humano, que passa por aqui agora. Foi o que a suite
     * de integracao pegou no primeiro minuto.
     */
    const user = { tenantId, branchId, sub: revisorId } as JwtPayload;
    const ticket = await this.prisma.publicOrderTicket.findFirst({
      where: { tenantId: user.tenantId, branchId, id: ticketId },
      select: {
        id: true,
        status: true,
        // O prazo entra na LEITURA porque ele é condição de aceite, não
        // decoração da fila: sem esta coluna aqui, a única coisa entre um
        // ticket de seis dias e a cozinha seria um job assíncrono.
        expiresAt: true,
        channel: true,
        customerName: true,
        customerPhone: true,
        customerNote: true,
        itemsSnapshot: true,
        totalCents: true,
        addressLabel: true,
        addressDistrict: true,
        latitude: true,
        longitude: true,
        distanceMeters: true,
        deliveryFeeCents: true,
      },
    });

    if (!ticket) throw new NotFoundException('Pedido nao encontrado');
    if (ticket.status !== PublicOrderTicketStatus.PENDING_REVIEW) {
      // Atalho barato para o caso comum (duplo-clique, F5, ticket já revisado
      // ontem): evita abrir transação para nada. NÃO é a garantia — esta
      // leitura é advisory e fica a um instante de distância da escrita. Quem
      // decide quem venceu é o CAS lá embaixo, dentro da transação.
      throw new ConflictException('Este pedido ja foi revisado');
    }
    if (ticket.expiresAt.getTime() <= Date.now()) {
      // Mensagem própria, e não "já foi revisado": ninguém revisou nada. O
      // operador precisa entender que o pedido venceu para poder ligar de
      // volta ou pedir um novo envio, em vez de procurar quem mexeu.
      //
      // Também advisory, pela mesma razão do atalho acima. A garantia está no
      // CAS.
      throw new ConflictException('Este pedido expirou');
    }

    const lines = ticket.itemsSnapshot as unknown as SnapshotLine[];
    await this.assertPricesUnchanged(user.tenantId, branchId, lines);

    // Entrega precisa de destino. Um ticket de entrega sem coordenada só existe
    // se foi criado antes de a cotação assinada passar a ser obrigatória —
    // materializar um `DeliveryOrder` com latitude fabricada mandaria o
    // entregador para o meio do Atlântico, então o pedido nasce sem corrida e o
    // operador resolve pela Central.
    const routable =
      ticket.channel === OrderChannel.DELIVERY &&
      ticket.latitude != null &&
      ticket.longitude != null;

    // `create` devolve o agregado completo (`{ order, extension }`), nao um id
    // solto: o mesmo objeto que ja foi emitido para o KDS e para o salao.
    const created = await this.directOrders.create(
      user,
      {
        // O canal vem do TICKET. Fixar TAKEAWAY aqui faria o pedido de entrega
        // nascer como retirada e sumir da Central de Rotas.
        channel: ticket.channel as Exclude<OrderChannel, 'DINE_IN'>,
        // O pedido nasceu no cardapio publico, nao no balcao. Sem marcar a
        // origem, o relatorio conta a venda do link como venda da casa e a
        // comparacao entre canais perde o sentido.
        origin: OrderOrigin.PUBLIC_LINK,
        customerName: ticket.customerName,
        customerPhone: ticket.customerPhone,
        fulfillmentNote:
          ticket.addressLabel ?? ticket.customerNote ?? undefined,
        // A taxa vira uma linha "Taxa de entrega" na conta. Sem ela o `Bill`
        // nasceria com o valor da comida e o caixa fecharia com diferença
        // exatamente do tamanho das entregas do dia.
        extraFeeCents: routable ? ticket.deliveryFeeCents : 0,
        items: lines.map((line) => ({
          productId: line.productId,
          quantity: line.quantity,
          // Os complementos escolhidos pelo cliente atravessam para o pedido
          // interno. Sem isto o aceite criaria um hambúrguer sem ponto da carne
          // e a cozinha receberia uma ficha que o cliente não reconhece —
          // e o `DirectOrderService` recusaria por falta do grupo obrigatório.
          modifiers: (line.modifiers ?? []).map((modifier) => ({
            modifierId: modifier.modifierId,
            quantity: modifier.quantity,
          })),
        })),
      },
      // MESMA transação do `Order`. Duas coisas moram aqui:
      //
      // 1. A CONQUISTA DO TICKET. `updateMany` com o status esperado no `where`:
      //    quem casa 1 linha venceu, quem casa 0 perdeu. O defeito antigo era o
      //    CAS morar FORA da transação de materialização: o agregado do
      //    perdedor ficava commitado e órfão — comida sendo preparada e conta em
      //    PAYMENT_REQUESTED sem ticket nenhum apontando para elas, com a
      //    cozinha já avisada por realtime (que é pós-commit e irreversível).
      //
      //    SEJA PRECISO SOBRE O MECANISMO: este callback é a última fase da
      //    transação de `DirectOrderService.create`, não a primeira. O perdedor
      //    AINDA materializa tudo antes de descobrir que perdeu; o que o salva
      //    é ATOMICIDADE, não ordenação — o `throw` reverte pedido, comanda,
      //    conta, baixa de estoque e os appends de evento no mesmo rollback, e o
      //    realtime do perdedor nunca chega a ser emitido porque só dispara
      //    depois do commit. Sob READ COMMITTED o perdedor bloqueia na trava da
      //    linha do vencedor, reavalia o predicado depois do commit dele e casa
      //    zero.
      //
      //    O custo dessa ordem é real e conhecido: sob contenção o perdedor
      //    gasta o orçamento inteiro da transação antes de conflitar, e com a
      //    trava de piso de estoque ligada ele pode falhar antes, por falta de
      //    lastro, em vez de conflitar. Mover o CAS para antes da materialização
      //    exigiria um hook `before` em `DirectOrderService` — mudança de
      //    contrato fora do escopo desta correção, registrada como risco
      //    residual.
      //
      // 2. A CORRIDA da Central de Rotas: se ela falhar, o pedido inteiro
      //    desfaz. O caso ruim do contrário é o pior possível — comida na
      //    cozinha e nada na Central, que ninguém descobre até o cliente ligar.
      async (tx, order) => {
        const claimed = await tx.publicOrderTicket.updateMany({
          where: {
            tenantId: user.tenantId,
            branchId,
            id: ticket.id,
            status: PublicOrderTicketStatus.PENDING_REVIEW,
            // O PRAZO É PARTE DO CAS, e não só da leitura lá em cima.
            //
            // O job de expiração roda de 5 em 5 minutos, tem kill switch
            // (`PUBLIC_ORDER_EXPIRY_ENABLED`), obedece a
            // `BackgroundJobsStatus.mode` e some se o worker cair ou o job for
            // para a DLQ. Em qualquer um desses estados o ticket de seis dias
            // volta ao topo da fila e o botão Aceitar volta a funcionar — com a
            // condição aqui, ele deixa de funcionar mesmo assim. O job passa a
            // ser o que LIMPA a fila, não o que impede o dano.
            //
            // `new Date()` fresco de propósito: materializar pedido, comanda e
            // conta leva tempo, e um prazo que vence no meio disso não pode ser
            // aprovado pelo relógio de antes da transação.
            expiresAt: { gt: new Date() },
          },
          data: {
            status: PublicOrderTicketStatus.ACCEPTED,
            // `order.orderId` e não `created.order!.id`: o refetch do agregado
            // só existe depois do commit, e aqui ainda estamos dentro dele.
            orderId: order.orderId,
            reviewedBy: user.sub,
            reviewedAt: new Date(),
          },
        });

        if (claimed.count === 0) {
          // Uma leitura a mais só no caminho de falha, para dizer ao operador
          // QUAL das duas condições o derrubou. A transação vai reverter de
          // qualquer forma; um "já foi revisado" para um pedido que na verdade
          // venceu manda o operador procurar um culpado que não existe.
          const current = await tx.publicOrderTicket.findFirst({
            where: { tenantId: user.tenantId, branchId, id: ticket.id },
            select: { status: true },
          });
          throw new ConflictException(
            current?.status === PublicOrderTicketStatus.PENDING_REVIEW
              ? 'Este pedido expirou'
              : 'Este pedido ja foi revisado',
          );
        }

        if (!routable) return;

        await tx.deliveryOrder.create({
          data: {
            tenantId: user.tenantId,
            branchId,
            orderId: order.orderId,
            code: order.code,
            customerName: ticket.customerName,
            phone: ticket.customerPhone,
            addressLine: ticket.addressLabel ?? '',
            neighborhood: ticket.addressDistrict,
            latitude: ticket.latitude as number,
            longitude: ticket.longitude as number,
            items: order.lines.map((line) => ({
              name: line.name,
              qty: line.quantity,
            })),
            totalCents: order.totalCents,
            deliveryFeeCents: ticket.deliveryFeeCents,
            /*
             * SEMENTE, NAO REGISTRO DO QUE FOI COBRADO.
             *
             * O comentario anterior dizia "este numero e o que foi COBRADO", e
             * isso e falso: `DeliveryOrder.distanceMeters` e SOBRESCRITO na
             * primeira atribuicao de rota — `optimizeCourierRoute` grava
             * `leg.legMeters` (haversine) em `delivery.service.ts`, e o
             * despacho grava a distancia do provedor de rota. Depois disso o
             * campo e distancia de PLANEJAMENTO, e e assim que o resumo do
             * entregador o soma.
             *
             * A distancia que sustentou o preco continua guardada, e nao aqui:
             * ela vive em `PublicOrderTicket.distanceMeters`, ao lado do
             * `deliveryFeeCents` que ela gerou — os dois imutaveis, porque o
             * ticket e o registro do que o cliente aceitou.
             *
             * QUEM FOR CONFERIR TAXA no futuro precisa ler o TICKET. Ler este
             * campo daria a distancia que o entregador percorreu no plano, e a
             * conferencia acusaria diferenca em toda entrega otimizada. Ha
             * teste amarrando essa separacao.
             */
            distanceMeters: ticket.distanceMeters,
            status: 'PENDING',
          },
          select: { id: true },
        });
      },
    );

    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'public_order.accepted',
      entity: 'PublicOrderTicket',
      entityId: ticket.id,
      metadata: { orderId: created.order!.id, totalCents: ticket.totalCents },
    });

    this.realtime.emitToBranch(
      user.tenantId,
      branchId,
      'public_order.accepted',
      { ticketId: ticket.id, orderId: created.order!.id },
    );

    return { ticketId: ticket.id, orderId: created.order!.id };
  }

  async reject(user: JwtPayload, ticketId: string, reason: string) {
    const branchId = this.requireBranch(user);

    const trimmed = reason?.trim() ?? '';

    // Motivo obrigatório: recusar é uma decisão que o cliente sente, e o
    // restaurante precisa conseguir explicar depois.
    if (trimmed.length < 3) {
      throw new BadRequestException('Informe o motivo da recusa');
    }

    const rejected = await this.prisma.publicOrderTicket.updateMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        id: ticketId,
        status: PublicOrderTicketStatus.PENDING_REVIEW,
      },
      data: {
        status: PublicOrderTicketStatus.REJECTED,
        rejectReason: trimmed.slice(0, 280),
        reviewedBy: user.sub,
        reviewedAt: new Date(),
      },
    });

    if (rejected.count === 0) {
      throw new ConflictException('Este pedido ja foi revisado');
    }

    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'public_order.rejected',
      entity: 'PublicOrderTicket',
      entityId: ticketId,
      metadata: { reason: trimmed.slice(0, 280) },
    });

    this.realtime.emitToBranch(
      user.tenantId,
      branchId,
      'public_order.rejected',
      { ticketId },
    );

    return { ticketId };
  }

  private async assertPricesUnchanged(
    tenantId: string,
    branchId: string,
    lines: SnapshotLine[],
  ) {
    const products = await this.prisma.product.findMany({
      where: {
        tenantId,
        branchId,
        id: { in: lines.map((line) => line.productId) },
      },
      select: { id: true, priceCents: true, isActive: true, isAvailable: true },
    });
    const current = new Map(products.map((product) => [product.id, product]));

    const changed = lines.filter((line) => {
      const product = current.get(line.productId);
      if (!product?.isActive || !product.isAvailable) return true;
      // Compara o preço BASE, não o da linha: `unitPriceCents` passou a incluir
      // os complementos, e comparar o total contra o preço do produto marcaria
      // como "cardápio mudou" todo pedido que tem qualquer adicional.
      return product.priceCents !== basePriceOf(line);
    });

    if (changed.length > 0) {
      throw new ConflictException({
        message: 'O cardapio mudou desde que o cliente montou este pedido',
        items: changed.map((line) => ({
          name: line.name,
          pedidoCents: basePriceOf(line),
          atualCents: current.get(line.productId)?.priceCents ?? null,
        })),
      });
    }
  }

  private requireBranch(user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException('Selecione uma filial');
    }
    return user.branchId;
  }
}

/**
 * O preço do PRODUTO dentro de uma linha que já soma complementos.
 *
 * A conferência de preço no aceite pergunta "o produto mudou de valor desde que
 * o cliente montou o pedido?". Com os complementos embutidos em
 * `unitPriceCents`, comparar direto acusaria mudança em todo pedido com
 * adicional — e o operador veria um alarme falso a cada aceite.
 */
function basePriceOf(line: SnapshotLine): number {
  const extras = (line.modifiers ?? []).reduce(
    (total, modifier) => total + modifier.priceCents * modifier.quantity,
    0,
  );
  return line.unitPriceCents - extras;
}
