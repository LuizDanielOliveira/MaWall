import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  HttpException,
  HttpStatus,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  OrderChannel,
  Prisma,
  PublicOrderOnlinePixMode,
  PublicOrderPaymentIntent,
  PublicOrderTicketStatus,
} from '@prisma/client';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { composeAddressLine } from './brazilian-address';
import {
  DeliveryQuoteService,
  type QuoteTokenPayload,
} from './delivery-quote.service';
import type { CreatePublicOrderDto } from './dto/create-public-order.dto';
import { resolveModifiers } from '../orders/modifier-selection';
import { PublicMenuService } from './public-menu.service';
import { PublicOrderInboxService } from './public-order-inbox.service';
import { PublicStorefrontSignalsService } from '../observability/public-storefront-signals.service';
import { resolvePaymentIntent } from './payment-intent';
import type { ResolvedStore } from './public-store-resolver.service';
import {
  ITEM_NOTE_MAX,
  ORDER_NOTE_MAX,
  sanitizeName,
  sanitizePhone,
  sanitizeText,
} from './sanitize';

/** Tempo mínimo de preenchimento aceito. Ver `elapsedMs` no DTO. */
const MIN_FILL_MS = 3_000;
/**
 * Ticket não revisado neste prazo vira EXPIRED.
 *
 * Quem faz isso acontecer é `PublicOrderExpiryService`, registrado como o job
 * de fundo `public-order.expire`. A frase esteve aqui por meses descrevendo um
 * job que não existia em nenhum arquivo do repositório: `expiresAt` era gravado
 * e ninguém lia a coluna.
 */
const TICKET_TTL_HOURS = 6;

/**
 * A LOJA ESTA CHEIA, e a tela precisa saber DISSO — nao de um 503 qualquer.
 *
 * Os dois tetos agregados lancavam `ServiceUnavailableException` com frase
 * seca: sem codigo de erro e sem `retryAfterSeconds`, o cliente nao conseguia
 * distinguir "a loja recebeu muitos pedidos" de "o servidor caiu", e a tela
 * so podia oferecer "tente de novo" sem dizer quando. A cota de cotacao ja
 * fazia certo ao lado; o pedido nao.
 *
 * A janela e de UMA hora, e por isso o numero importa: mandar voltar "em
 * alguns minutos" contra uma janela horaria faz o cliente voltar, levar a
 * mesma recusa e desistir da loja achando que o site quebrou.
 */
export const PUBLIC_ORDER_CAPACITY_EXCEEDED = 'PUBLIC_ORDER_CAPACITY_EXCEEDED';

export class PublicOrderCapacityExceededException extends HttpException {
  constructor(readonly retryAfterSeconds: number) {
    super(
      {
        statusCode: HttpStatus.SERVICE_UNAVAILABLE,
        code: PUBLIC_ORDER_CAPACITY_EXCEEDED,
        message:
          'A loja recebeu muitos pedidos agora. Tente de novo em ' +
          `${Math.max(1, Math.ceil(retryAfterSeconds / 60))} min ` +
          'ou peca para retirar no balcao.',
        retryAfterSeconds,
      },
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }
}

export type PublicOrderAccepted = {
  trackingToken: string;
  status: PublicOrderTicketStatus;
  totalCents: number;
};

type SnapshotLine = {
  productId: string;
  name: string;
  quantity: number;
  /** Já com os complementos somados: é o preço da linha como o cliente a viu. */
  unitPriceCents: number;
  note: string | null;
  /**
   * O que foi escolhido, com nome e preço CONGELADOS. O aceite materializa
   * daqui; se o restaurante renomear a opção amanhã, o ticket continua dizendo
   * o que o cliente pediu.
   */
  modifiers: Array<{
    modifierId: string;
    groupName: string;
    name: string;
    priceCents: number;
    quantity: number;
  }>;
};

/**
 * Recepção do pedido anônimo.
 *
 * O ponto central deste serviço é o que ele NÃO faz: não cria `Order`, não cria
 * `KitchenTicket`, não abre `Bill`, não move estoque, não imprime.
 *
 * `DirectOrderService.create` faz todas essas coisas numa transação e o pedido
 * nasce `IN_PREPARATION`. Com `autoMarkProductUnavailableWithoutStock` ligado,
 * um trote anônimo marcaria produto como esgotado para o SALÃO INTEIRO — o
 * cliente sentado na mesa 4 deixaria de conseguir pedir por causa de um robô.
 * Então o anônimo grava intenção numa única linha, e o aceite autenticado do
 * operador é quem materializa o pedido.
 */
@Injectable()
export class PublicOrderService {
  private readonly logger = new Logger(PublicOrderService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly menu: PublicMenuService,
    private readonly realtime: RealtimeService,
    private readonly config: ConfigService,
    private readonly quotes: DeliveryQuoteService,
    /* Aceite automático chama o MESMO caminho do aceite humano — ver
       `PublicOrderInboxService.aceitarAutomaticamente`. */
    private readonly inbox: PublicOrderInboxService,
    /*
     * A PORTA DE OBSERVABILIDADE do link publico.
     *
     * Sem estas chamadas os contadores existem e ficam em ZERO para sempre — e
     * um painel que mostra zero e indistinguivel de um painel que nao mede.
     * O ataque so seria percebido pela cozinha, quando a comida ja foi feita.
     */
    private readonly signals: PublicStorefrontSignalsService,
  ) {}

  async create(
    store: ResolvedStore,
    dto: CreatePublicOrderDto,
    sourceIp: string,
  ): Promise<PublicOrderAccepted> {
    if (this.looksAutomated(dto)) {
      // Resposta indistinguível de sucesso, com token que não resolve em lugar
      // nenhum. Recusar explicitamente ensinaria o autor do robô a contornar.
      return {
        trackingToken: newTrackingToken().token,
        status: PublicOrderTicketStatus.PENDING_REVIEW,
        totalCents: 0,
      };
    }

    const customerName = sanitizeName(dto.customerName);
    const customerPhone = sanitizePhone(dto.customerPhone);
    if (!customerName || !customerPhone) {
      throw new BadRequestException('Confira o nome e o telefone');
    }

    const settings = await this.prisma.branchSettings.findFirst({
      where: { tenantId: store.tenantId, branchId: store.branchId },
      select: {
        publicOrderMaxItems: true,
        publicOrderMinTotalCents: true,
        publicOrderMaxTotalCents: true,
        publicOrderAcceptsPickup: true,
        publicOrderAcceptsDelivery: true,
        publicOrderHourlyCap: true,
        publicOrderMaxChangeCents: true,
        publicOrderChangeHourlyCapCents: true,
        publicOrderHourlyValueCapCents: true,
        publicOrderOnlinePixMode: true,
        publicOrderPrepayAboveCents: true,
      },
    });
    if (!settings) {
      throw new ConflictException('A loja nao esta recebendo pedidos agora');
    }

    // A modalidade escolhida precisa estar LIGADA nesta filial. Antes daqui o
    // `channel` era `TAKEAWAY` fixo: um pedido de entrega virava retirada em
    // silêncio, e o cliente descobria esperando em casa por comida que ficou no
    // balcão.
    const wantsDelivery = dto.fulfillment === 'DELIVERY';
    const modeEnabled = wantsDelivery
      ? settings.publicOrderAcceptsDelivery
      : settings.publicOrderAcceptsPickup;

    if (!modeEnabled) {
      throw new ConflictException(
        wantsDelivery
          ? 'Esta loja nao esta entregando agora'
          : 'Esta loja nao esta aceitando retirada agora',
      );
    }

    // A cotacao e conferida ANTES de qualquer escrita e antes do cardapio: um
    // pedido que nao tem para onde ir nao deve deixar rastro nem custar uma
    // leitura do menu.
    const quote = wantsDelivery ? this.requireQuote(store, dto) : null;

    const open = await this.isOpen(store);
    if (!open) {
      throw new ConflictException('A loja esta fechada no momento');
    }

    /*
     * O TETO HORARIO SAIU DAQUI e foi para dentro da transacao de escrita.
     *
     * Aqui ele era `count` numa linha e `create` sessenta linhas depois, sem
     * transacao e sem trava: um check-then-act de manual. Trinta requisicoes
     * simultaneas liam todas o mesmo contador e passavam todas — o excedente ja
     * estava gravado quando a primeira terminava. Ver `admitirEEscrever`.
     */

    // O cardápio é a fonte de verdade do PREÇO. O corpo da requisição nunca
    // informa valor: se informasse, o cliente escolheria quanto pagar.
    const menu = await this.menu.build(store);
    const catalog = new Map(
      menu.categories
        .flatMap((category) => category.items)
        .map((item) => [item.id, item]),
    );

    const lines: SnapshotLine[] = [];
    let totalQuantity = 0;
    for (const item of dto.items) {
      const product = catalog.get(item.productId);
      // Produto de outra filial, inativo, esgotado ou fora do link cai aqui
      // com a MESMA mensagem: o endpoint não confirma quais ids existem.
      if (!product || !product.available) {
        throw new BadRequestException('Um item do pedido nao esta disponivel');
      }
      /**
       * COMPLEMENTOS revalidados contra o MESMO cardápio que precifica o
       * produto. O cliente manda ids; o mínimo, o máximo e o preço saem daqui.
       *
       * Reusa `resolveModifiers`, a função que o aceite do operador também
       * usa: duas validações separadas divergiriam, e a divergência apareceria
       * como um pedido aceito na loja que o pedido interno recusa.
       */
      const resolution = resolveModifiers({
        productName: product.name,
        groups: product.modifierGroups.map((group) => ({
          id: group.id,
          name: group.name,
          minSelected: group.minSelected,
          maxSelected: group.maxSelected,
          isRequired: group.required,
          isActive: true,
        })),
        options: product.modifierGroups.flatMap((group) =>
          group.options.map((option) => ({
            id: option.id,
            modifierGroupId: group.id,
            name: option.name,
            priceCents: option.priceCents,
            isActive: option.available,
          })),
        ),
        selections: item.modifiers ?? [],
      });
      if (!resolution.ok) throw new BadRequestException(resolution.error);

      totalQuantity += item.quantity;
      lines.push({
        productId: product.id,
        name: product.name,
        quantity: item.quantity,
        // O complemento entra no preço UNITÁRIO: dois hambúrgueres com bacon
        // custam dois bacons.
        unitPriceCents: product.priceCents + resolution.extraCents,
        note: sanitizeText(item.note, ITEM_NOTE_MAX) || null,
        // Vai para o `itemsSnapshot`: é o que o operador confere no aceite e o
        // que a cozinha lê. Sem isto o ticket teria o preço certo e ninguém
        // saberia por quê.
        modifiers: resolution.modifiers.map((modifier) => ({
          modifierId: modifier.modifierId,
          groupName: modifier.groupName,
          name: modifier.name,
          priceCents: modifier.priceCents,
          quantity: modifier.quantity,
        })),
      });
    }

    if (totalQuantity > settings.publicOrderMaxItems) {
      throw new BadRequestException(
        `Pedido acima do limite de ${settings.publicOrderMaxItems} itens`,
      );
    }

    const subtotalCents = lines.reduce(
      (total, line) => total + line.unitPriceCents * line.quantity,
      0,
    );

    // O mínimo e o teto olham o SUBTOTAL, não o total: a taxa de entrega é
    // custo de logística, não valor de comida. Somá-la faria um pedido de
    // R$ 18 "atingir" um mínimo de R$ 20 sem que a cozinha vendesse mais nada.
    if (subtotalCents < settings.publicOrderMinTotalCents) {
      throw new BadRequestException('Pedido abaixo do minimo da loja');
    }
    if (subtotalCents > settings.publicOrderMaxTotalCents) {
      // Teto de valor: um trote grande custa mais caro ao restaurante do que
      // muitos trotes pequenos.
      throw new BadRequestException('Pedido acima do limite da loja');
    }

    // A taxa vem do TOKEN VERIFICADO, nunca do corpo.
    const deliveryFeeCents = quote?.feeCents ?? 0;
    const totalCents = subtotalCents + deliveryFeeCents;

    // Depois do total, porque o troco depende dele — e o cliente paga a comida
    // MAIS a entrega. Calcular o troco sobre o subtotal mandaria o entregador
    // com a taxa a menos no bolso. E ANTES de qualquer escrita: um pedido com
    // pagamento impossível não deve deixar rastro.
    /*
     * PRE-PAGAMENTO PIX: politica da filial, e nao mais uma constante literal.
     *
     * `onlinePixEnabled: false` estava cravado no call site, entao a decisao
     * mais consequente do fluxo — se o pedido pode nascer pago — nao tinha dono
     * e nao tinha tela. Agora e `publicOrderOnlinePixMode`, com tres estados
     * que sao operacionalmente diferentes (ver o enum no schema).
     *
     * `DISABLED` e o default e mantem exatamente o comportamento anterior.
     */
    const payment = resolvePaymentIntent(dto, totalCents, {
      maxChangeCents: settings.publicOrderMaxChangeCents,
      onlinePixEnabled:
        settings.publicOrderOnlinePixMode !== PublicOrderOnlinePixMode.DISABLED,
    });

    /*
     * QUANDO A REGRA EXIGE PAGAR ANTES.
     *
     * Exigir de todo mundo troca fraude por faturamento, e a perda e
     * silenciosa: o pedido que nao aconteceu nao aparece em relatorio nenhum.
     * Por isso a exigencia e SELETIVA — vale acima de um valor declarado pela
     * filial, que e onde o prejuizo de um trote deixa de ser suportavel.
     */
    const exigePrePagamento =
      settings.publicOrderOnlinePixMode === PublicOrderOnlinePixMode.REQUIRED &&
      totalCents > settings.publicOrderPrepayAboveCents;
    if (
      exigePrePagamento &&
      payment.paymentIntent !== PublicOrderPaymentIntent.PIX_ONLINE
    ) {
      throw new BadRequestException(
        'Pedidos deste valor precisam ser pagos por Pix na hora do pedido.',
      );
    }

    if (payment.cashChangeCents !== null && payment.cashChangeCents > 0) {
      await this.assertWithinChangeCap(
        store,
        payment.cashChangeCents,
        settings.publicOrderChangeHourlyCapCents,
      );
    }

    const { token, hash } = newTrackingToken();
    const expiresAt = new Date(Date.now() + TICKET_TTL_HOURS * 3_600_000);

    const sourceIpHash = this.hashIp(sourceIp, store.branchId);

    try {
      const ticket = await this.admitirEEscrever(store, settings, totalCents, {
        tenantId: store.tenantId,
        branchId: store.branchId,
        clientRequestId: dto.clientRequestId,
        trackingTokenHash: hash,
        channel: wantsDelivery ? OrderChannel.DELIVERY : OrderChannel.TAKEAWAY,
        customerName,
        customerPhone,
        customerNote: sanitizeText(dto.note, ORDER_NOTE_MAX) || null,
        paymentIntent: payment.paymentIntent,
        cashTenderedCents: payment.cashTenderedCents,
        cashChangeCents: payment.cashChangeCents,
        paymentIntentNote:
          sanitizeText(dto.paymentIntentNote, ITEM_NOTE_MAX) || null,
        ...addressColumns(quote),
        itemsSnapshot: lines,
        subtotalCents,
        totalCents,
        menuEtag: menu.etag,
        expiresAt,
        sourceIpHash,
      });

      // A caixa de entrada precisa acender NA HORA. Um pedido que fica
      // esperando alguém apertar F5 é um cliente esperando sem saber.
      this.signals.ticketCreated();
      this.realtime.emitToBranch(
        store.tenantId,
        store.branchId,
        'public_order.received',
        { ticketId: ticket.id, totalCents: ticket.totalCents },
      );

      /*
       * ACEITE AUTOMÁTICO, quando a loja pediu por ele.
       *
       * Roda DEPOIS do aviso em tempo real, e não antes: se o aceite demorar ou
       * falhar, a caixa de entrada já acendeu e o operador vê o pedido de
       * qualquer jeito. A ordem inversa deixaria o pedido invisível durante a
       * tentativa.
       *
       * A resposta ao cliente NÃO espera por isto e não muda por causa disto:
       * `status` continua sendo o do ticket recém-criado. Prometer "aceito" na
       * resposta e o aceite falhar depois seria mentir para quem está com o
       * celular na mão; o acompanhamento pelo link mostra o estado real logo em
       * seguida.
       */
      void this.inbox
        .aceitarAutomaticamente(store.tenantId, store.branchId, ticket.id)
        .catch(() => undefined);

      return {
        trackingToken: token,
        status: ticket.status,
        totalCents: ticket.totalCents,
      };
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        // Duplo-toque ou reenvio: devolve o pedido que já existe em vez de
        // criar um segundo.
        return this.resumeExistingTicket(store, dto, hash, token, totalCents);
      }
      throw error;
    }
  }

  /**
   * O retry devolve um token VIVO — não um token de aparência perfeita.
   *
   * O defeito que isto corrige: a colisão da unique abortava a transação, então
   * o hash do token recém-sorteado nunca chegava ao banco; mesmo assim a
   * resposta devolvia esse token. O cliente recebia 202 e um 404 garantido em
   * `GET /t/:token`, e o comentário desta linha afirmava "o token não é
   * reemitido" — descrevendo uma intenção que o código não implementava.
   *
   * O token original NÃO é recuperável: a coluna guarda o SHA-256, de propósito.
   * Então a saída honesta é REEMITIR: a linha passa a guardar o hash do token
   * que está sendo devolvido agora. Consequência declarada: a coluna é única, um
   * ticket tem UM token vivo, e o último envio bem-sucedido é quem fica com o
   * link. Numa dupla submissão simultânea do mesmo aparelho, quem perder a
   * corrida fica com um token morto — situação estritamente melhor que a
   * anterior, em que TODO retry saía com um.
   *
   * Duas condições antes de reemitir:
   *
   *   - o ticket alvo é o do MESMO tenant e da MESMA filial (o `where` carrega
   *     os dois, como todo acesso deste módulo);
   *   - o total recalculado bate com o total gravado. `clientRequestId` vem do
   *     navegador do cliente e a tela sorteia um novo a cada envio concluído,
   *     então um retry legítimo reproduz a mesma sacola. Quem chegar com o id de
   *     outra pessoa e uma sacola diferente não gira o token dela: recebe 409.
   */
  private async resumeExistingTicket(
    store: ResolvedStore,
    dto: CreatePublicOrderDto,
    hash: string,
    token: string,
    totalCents: number,
  ): Promise<PublicOrderAccepted> {
    const existing = await this.prisma.publicOrderTicket.findFirst({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        clientRequestId: dto.clientRequestId,
      },
      select: { id: true, status: true, totalCents: true },
    });

    // A unique disparou e a linha não está lá: só acontece se algo a removeu
    // entre o INSERT e esta leitura. Não há caminho que remova, e inventar uma
    // resposta de sucesso aqui devolveria de novo um token morto.
    if (!existing) {
      throw new ConflictException(
        'Nao foi possivel confirmar este pedido. Tente novamente.',
      );
    }

    if (existing.totalCents !== totalCents) {
      throw new ConflictException(
        'Este pedido ja foi enviado com outro conteudo',
      );
    }

    const rotated = await this.prisma.publicOrderTicket.updateMany({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        clientRequestId: dto.clientRequestId,
        id: existing.id,
      },
      data: { trackingTokenHash: hash },
    });

    if (rotated.count === 0) {
      throw new ConflictException(
        'Nao foi possivel confirmar este pedido. Tente novamente.',
      );
    }

    return {
      trackingToken: token,
      status: existing.status,
      totalCents: existing.totalCents,
    };
  }

  /**
   * Exige e verifica a cotação de entrega.
   *
   * Três recusas distintas, com mensagens que dizem O QUE FAZER:
   *
   *   - sem token: o cliente pulou a etapa do endereço (ou uma tela antiga
   *     ainda não a conhece);
   *   - token inválido/expirado/de outra loja: `verifyQuoteToken` devolve
   *     `null` para os três, de propósito — distinguir só ajudaria quem tenta
   *     forjar;
   *   - fora da área: a cotação é legítima e diz que a loja não vai até lá.
   *     Aceitar seria prometer uma entrega que ninguém faz.
   *
   * As três saem como 422, e não como 400, porque a tela precisa mandar o
   * cliente para lugares DIFERENTES. O 400 deste endpoint já significa "a
   * sacola está errada" (item esgotado, abaixo do mínimo, acima do teto) e a
   * tela responde a ele pedindo para revisar a sacola. Uma cotação vencida é um
   * problema de ENDEREÇO: o cliente ficaria relendo uma sacola correta enquanto
   * o botão continua recusando. O corpo está sintaticamente válido — o que não
   * se sustenta é o token, que é exatamente o que 422 nomeia.
   */
  private requireQuote(
    store: ResolvedStore,
    dto: CreatePublicOrderDto,
  ): QuoteTokenPayload {
    if (!dto.quoteToken) {
      throw new UnprocessableEntityException(
        'Confirme o endereco de entrega antes de finalizar o pedido',
      );
    }

    const quote = this.quotes.verifyQuoteToken(dto.quoteToken, store);
    if (!quote) {
      throw new UnprocessableEntityException(
        'A cotacao de entrega expirou. Confira o endereco novamente.',
      );
    }

    if (!quote.withinRange) {
      throw new UnprocessableEntityException(
        'Este endereco esta fora da area de entrega desta loja',
      );
    }

    return quote;
  }

  /**
   * Teto AGREGADO por filial na última hora.
   *
   * O limite por IP do controller não segura sozinho: CGNAT compartilha
   * endereço entre milhares de assinantes (e pune vizinho inocente), enquanto
   * um /64 IPv6 dá 18 quintilhões de endereços para quem quiser trocar. Este
   * teto olha a LOJA, não quem pede, e é a única defesa que continua valendo
   * quando o atacante troca de IP a cada requisição.
   *
   * Conta tickets, não pedidos aceitos: o custo que interessa conter é o de
   * encher a caixa de entrada do gerente, que acontece antes de qualquer
   * aceite.
   */
  /**
   * ADMISSAO ATOMICA — os tetos passam a ser decididos e escritos juntos.
   *
   * O DEFEITO QUE ISTO FECHA. O teto horario rodava numa linha e o `create`
   * sessenta linhas depois, fora de transacao e sem trava nenhuma. Uma salva de
   * ~30 IPs simultaneos lia todas o mesmo contador — todas viam "119 de 120" —
   * e todas passavam. O teto nao era um teto: era uma sugestao que so
   * funcionava contra script sequencial.
   *
   * POR QUE TRAVA NO POSTGRES E NAO CONTADOR NO REDIS. O plano sugeria reusar o
   * script Lua da cota de cotacao. Isso resolveria a atomicidade e QUEBRARIA a
   * correcao irma: um contador incrementado na admissao nao sabe "descontar" o
   * ticket que o operador recusou depois, entao o trote barrado voltaria a
   * ocupar a cota ate a virada da hora — exatamente o defeito que o filtro de
   * status acabou de fechar. Manteria-se com um `release()` na recusa e na
   * expiracao, e ai o teto passaria a depender de DOIS sistemas concordarem:
   * uma falha de rede no release deixa a loja fechada em silencio.
   *
   * A trava consultiva mantem UMA fonte de verdade — as proprias linhas, com o
   * filtro de status — e serializa so a admissao daquela filial. A 120 tickets
   * por hora o custo e irrelevante; a 120 por SEGUNDO, o que a loja precisa nao
   * e um teto melhor.
   *
   * O ESCOPO DA TRAVA E (tenant, filial). Travar global faria uma loja sob
   * ataque enfileirar os pedidos de todas as outras.
   */
  /**
   * Quanto falta para a janela de uma hora liberar espaco.
   *
   * A janela e DESLIZANTE (`createdAt >= agora - 1h`), entao o que libera vaga
   * e o ticket mais antigo ainda dentro dela envelhecer. Sem nenhum ticket na
   * janela — que so acontece quando o teto e de valor e a soma estourou com
   * poucos pedidos — cai numa hora cheia, que e o pior caso honesto.
   */
  private async segundosAteAJanelaAbrir(
    store: ResolvedStore,
    desde: Date,
  ): Promise<number> {
    const maisAntigo = await this.prisma.publicOrderTicket.findFirst({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        createdAt: { gte: desde },
      },
      orderBy: { createdAt: 'asc' },
      select: { createdAt: true },
    });
    const liberaEm = maisAntigo
      ? maisAntigo.createdAt.getTime() + 3_600_000
      : Date.now() + 3_600_000;
    return Math.max(1, Math.ceil((liberaEm - Date.now()) / 1000));
  }

  private async admitirEEscrever(
    store: ResolvedStore,
    settings: {
      publicOrderHourlyCap: number;
      publicOrderHourlyValueCapCents: number;
    },
    totalCents: number,
    data: Prisma.PublicOrderTicketUncheckedCreateInput,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`public-order-admission:${store.tenantId}:${store.branchId}`}, 0)) IS NULL AS "locked"`;

      /*
       * O ESCOPO E REPETIDO EM CADA QUERY, e nao extraido para uma variavel.
       *
       * A primeira versao deste metodo montava um `where` compartilhado — mais
       * curto de ler e, por isso mesmo, invisivel para as duas catracas que
       * varrem este modulo (`check-tenant-query-scoping` e
       * `check-public-store-isolation`). Elas conferem ESTATICAMENTE que
       * `tenantId` e `branchId` estao dentro do container que decide a linha,
       * e um objeto montado dez linhas acima passa por elas sem ser lido.
       *
       * A repeticao e o preco de manter a rede: numa superficie anonima, uma
       * query que esqueceu o escopo devolve dado de OUTRA loja e nao quebra
       * nada — ninguem descobre pelo sintoma. Duplicar quatro linhas e barato
       * perto disso.
       *
       * A JANELA E CONGELADA ANTES das duas leituras: calcular `Date.now()`
       * duas vezes deixaria o teto de quantidade e o de valor medindo janelas
       * levemente diferentes, e a divergencia so apareceria sob carga.
       */
      const desde = new Date(Date.now() - 3_600_000);
      // Ticket recusado ou expirado nao ocupa fila de ninguem — o MESMO filtro
      // do teto de troco, e pelo mesmo motivo: sem ele a defesa vira negacao
      // de venda.
      const ocupandoFila = [
        PublicOrderTicketStatus.PENDING_REVIEW,
        PublicOrderTicketStatus.ACCEPTED,
      ];

      if (settings.publicOrderHourlyCap > 0) {
        const naHora = await tx.publicOrderTicket.count({
          where: {
            tenantId: store.tenantId,
            branchId: store.branchId,
            createdAt: { gte: desde },
            status: { in: ocupandoFila },
          },
        });
        if (naHora >= settings.publicOrderHourlyCap) {
          this.signals.orderRefusedByCap(store, 'hourly_cap');
          // 503 e nao 429: o problema nao e a taxa DESTE cliente — ele pode
          // estar pedindo pela primeira vez. A loja e que esta sem capacidade.
          throw new PublicOrderCapacityExceededException(
            await this.segundosAteAJanelaAbrir(store, desde),
          );
        }
      }

      /*
       * TETO DE VALOR POR HORA — o teto que fala a lingua do dono.
       *
       * O teto por pedido e o de quantidade conviviam sem um teto de DINHEIRO:
       * 120 x R$ 500 = R$ 60.000 de comida em uma hora respeitando todos os
       * limites individuais. Ninguem raciocina em "tickets por hora"; raciocina
       * em quanto pode perder numa hora ruim.
       */
      if (settings.publicOrderHourlyValueCapCents > 0) {
        const soma = await tx.publicOrderTicket.aggregate({
          where: {
            tenantId: store.tenantId,
            branchId: store.branchId,
            createdAt: { gte: desde },
            status: { in: ocupandoFila },
          },
          _sum: { totalCents: true },
        });
        const jaComprometido = soma._sum.totalCents ?? 0;
        if (
          jaComprometido + totalCents >
          settings.publicOrderHourlyValueCapCents
        ) {
          this.signals.orderRefusedByCap(store, 'value_cap');
          throw new PublicOrderCapacityExceededException(
            await this.segundosAteAJanelaAbrir(store, desde),
          );
        }
      }

      return tx.publicOrderTicket.create({
        // O escopo entra AQUI, no `data`, e nao so no objeto que o chamador
        // montou: a catraca exige que a filial dona da linha seja legivel no
        // container que a cria. Repetir e redundante com o que o chamador ja
        // passou — e e essa redundancia que a torna verificavel.
        data: {
          ...data,
          tenantId: store.tenantId,
          branchId: store.branchId,
        },
        select: { id: true, status: true, totalCents: true },
      });
    });
  }

  /**
   * Teto AGREGADO de troco por hora na filial.
   *
   * O teto por pedido sozinho não impede o mesmo ataque distribuído: dez
   * pedidos de R$ 30 declarando pagamento com R$ 130 cada um respeitam o limite
   * individual e ainda colocam R$ 1.000 em espécie na rua. Isto olha a soma.
   */
  private async assertWithinChangeCap(
    store: ResolvedStore,
    changeCents: number,
    cap: number,
  ) {
    if (cap <= 0) return;

    const lastHour = await this.prisma.publicOrderTicket.aggregate({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        createdAt: { gte: new Date(Date.now() - 3_600_000) },
        status: {
          // Ticket recusado ou expirado não tirou dinheiro de lugar nenhum:
          // contá-lo puniria o restaurante pelos próprios trotes que ele barrou.
          in: [
            PublicOrderTicketStatus.PENDING_REVIEW,
            PublicOrderTicketStatus.ACCEPTED,
          ],
        },
      },
      _sum: { cashChangeCents: true },
    });

    const already = lastHour._sum.cashChangeCents ?? 0;
    if (already + changeCents > cap) {
      // 400 e nao 503, entao ele nao aparecia em metrica nenhuma — e o teto de
      // troco e o unico que protege dinheiro em ESPECIE indo para a rua.
      this.signals.orderRefusedByCap(store, 'change_cap');
      throw new BadRequestException(
        'Nao conseguimos garantir troco agora. Pague com o valor exato ou escolha cartao.',
      );
    }
  }

  /**
   * "Aberto" = a filial habilitou o link E existe turno aberto.
   *
   * Não existe modelo de horário de funcionamento no schema, e inventar um
   * seria pior que usar o sinal verdadeiro: turno aberto significa que tem
   * gente na cozinha agora. Um cardápio que aceita pedido às 23h de uma loja
   * que fechou às 22h produz comida que ninguém prepara.
   */
  private async isOpen(store: ResolvedStore) {
    const openShifts = await this.prisma.shift.count({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        status: 'OPEN',
      },
    });
    return openShifts > 0;
  }

  /**
   * A BARREIRA DEIXOU DE SER OPCIONAL PARA QUEM ENVIA.
   *
   * O QUE ESTAVA ERRADO. As duas condicoes so rodavam se o campo VIESSE:
   * `elapsedMs` ausente nao era "sem tempo medido", era `false` — a checagem
   * inteira pulava. Omitir dois campos do JSON desligava a isca e a barreira de
   * tres segundos de uma vez. Ou seja, ela pegava exatamente quem NAO estava
   * atacando (o robo de formulario generico, que preenche todo o HTML) e
   * passava batido por quem leu a requisicao uma vez.
   *
   * AGORA AUSENTE E SUSPEITO. O cliente vivo sempre manda `elapsedMs`: a
   * chamada em `App.tsx` e incondicional, calculada da abertura da tela. Quem
   * nao manda ou e uma tela velha em cache, ou nao e o cliente.
   *
   * A RESPOSTA CONTINUA OPACA — 202 com token que nao resolve, nada gravado. E
   * de proposito: responder "voce foi barrado" ensina o autor do robo qual
   * campo forjar. Ver o comentario do `website` no DTO.
   */
  private looksAutomated(dto: CreatePublicOrderDto) {
    if (typeof dto.website === 'string' && dto.website.length > 0) return true;
    if (typeof dto.elapsedMs !== 'number') return true;
    return dto.elapsedMs < MIN_FILL_MS;
  }

  /**
   * IP é dado pessoal sob a LGPD. O hash com sal por filial permite reconhecer
   * um repetidor sem guardar o endereço de ninguém.
   */
  private hashIp(ip: string, branchId: string) {
    const secret =
      this.config.get<string>('PUBLIC_STORE_TOKEN_SECRET') ?? 'dev-only';
    return createHash('sha256')
      .update(`${secret}:${branchId}:${ip}`)
      .digest('hex');
  }
}

/**
 * Colunas de endereço da comanda, todas derivadas do TOKEN VERIFICADO.
 *
 * Retirada não escreve nenhuma delas: gravar um endereço num pedido que o
 * cliente vem buscar produziria uma comanda que parece entrega e um pedido que
 * o entregador poderia pegar por engano.
 */
function addressColumns(quote: QuoteTokenPayload | null) {
  if (!quote) return {};

  const address = quote.address;
  return {
    // A linha única é montada aqui e não no cliente: é o que sai na impressora
    // térmica e no aplicativo do entregador, e precisa ser a mesma frase nos
    // dois lugares.
    addressLabel: composeAddressLine({
      street: address.street,
      number: address.number,
      complement: address.complement,
      district: address.district,
      city: address.city,
      state: address.state,
      reference: address.reference,
    }),
    addressStreet: address.street || null,
    addressNumber: address.number || null,
    addressComplement: address.complement,
    addressDistrict: address.district || null,
    addressCity: address.city || null,
    addressState: address.state || null,
    addressPostalCode: address.postalCode || null,
    addressReference: address.reference,
    latitude: quote.latitude,
    longitude: quote.longitude,
    precisionSource: quote.precisionSource,
    precisionMeters: quote.precisionMeters,
    distanceMeters: quote.distanceMeters,
    deliveryFeeCents: quote.feeCents,
    // Vem do token ASSINADO: o cliente nao consegue esconder que a taxa dele
    // foi estimada em linha reta.
    deliveryFeeEstimated: quote.estimated,
  };
}

/**
 * O token cru só existe na resposta e na URL do cliente; o banco guarda o
 * SHA-256. Um dump não vira acesso a todos os pedidos em acompanhamento.
 */
export function newTrackingToken() {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashTrackingToken(token) };
}

export function hashTrackingToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

/** Comparação em tempo constante, mesmo padrão do `METRICS_TOKEN`. */
export function trackingTokenMatches(candidate: string, storedHash: string) {
  const a = Buffer.from(hashTrackingToken(candidate), 'hex');
  const b = Buffer.from(storedHash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}
