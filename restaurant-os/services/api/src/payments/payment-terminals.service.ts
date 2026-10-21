/**
 * O PAREAMENTO DA MAQUININHA COM A FILIAL.
 *
 * Este servico responde uma pergunta que `MercadoPagoOAuthService` nao responde:
 * a conta diz PARA ONDE o dinheiro vai; a maquininha diz POR ONDE ele entra. As
 * duas sao independentes — uma filial pode ter conta e nenhuma maquininha (so
 * cobra online), ou trocar de aparelho sem tocar na conta.
 *
 * NENHUMA CREDENCIAL PASSA POR AQUI. O aparelho e alcancado com o mesmo token
 * OAuth da conta da filial, aberto pelo registry; o que este servico guarda e um
 * numero de serie, que vem impresso na etiqueta de tras do aparelho e nao abre
 * nada.
 */

import {
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import {
  POINT_TERMINAL_REGISTRY,
  PointTerminalUnavailableError,
  pointUnavailable,
  type PointDevice,
  type PointTerminalRegistry,
} from './point-terminal.port';
import { IntegrationAdapterError } from '../integrations/contracts/integration-adapter';
import { MERCADOPAGO_PROVIDER } from './mercadopago-provider.registry';
import { TenantContextService } from '../database/tenant-context.service';

/** O retrato de um aparelho pareado, como a tela o le. */
export interface PairedTerminal {
  publicId: string;
  label: string;
  /**
   * O numero de serie. NAO e segredo — esta impresso na etiqueta do aparelho —
   * e a tela precisa dele: uma casa com tres maquininhas iguais so distingue
   * qual e qual por ele.
   */
  deviceId: string;
  acceptsRemoteOrders: boolean;
  active: boolean;
  lastSeenAt: string | null;
}

export interface TerminalPanel {
  /**
   * Sem conta vinculada nao adianta procurar aparelho — nao ha com que
   * perguntar. A tela usa isto para mandar o lojista vincular a conta PRIMEIRO,
   * em vez de mostrar um botao de busca que so pode falhar.
   */
  accountLinked: boolean;
  terminals: PairedTerminal[];
}

/**
 * O que aconteceu com o APARELHO ao desparear — nao so com a linha.
 *
 * `restored`: o provedor aceitou o PATCH e a maquininha voltou a aceitar valor
 * digitado. `failed`: a linha foi apagada mesmo assim (a saida nunca tranca),
 * mas o aparelho continua no modo integrado e a tela precisa dizer isso, com
 * o motivo — porque quem resolve e alguem no menu do proprio aparelho.
 */
export interface UnpairedTerminal {
  deviceId: string;
  label: string;
  modeRestored: 'restored' | 'failed';
  reason: string | null;
}

@Injectable()
export class PaymentTerminalsService {
  private readonly logger = new Logger(PaymentTerminalsService.name);

  constructor(
    private readonly prisma: PrismaService,
    /*
     * Por SIMBOLO e nao por classe: `PointTerminalRegistry` e uma interface, e
     * o Nest nao injeta interface. Amarrar pela classe concreta tambem
     * funcionaria e custaria a propriedade que a porta existe para dar — este
     * servico passaria a depender, em tempo de compilacao, do adapter de um
     * provedor especifico.
     */
    @Inject(POINT_TERMINAL_REGISTRY)
    private readonly registry: PointTerminalRegistry,
    /*
     * POR ULTIMO, pela regra que vale nos outros construtores deste
     * repositorio: spec monta por POSICAO, e uma dependencia nova no meio
     * desloca em silencio todas as seguintes. Ela existe por causa de UMA
     * pergunta que atravessa tenants — ver `pair`.
     */
    private readonly tenantContext: TenantContextService,
  ) {}

  async panel(user: JwtPayload): Promise<TerminalPanel> {
    const branchId = this.requireBranch(user);
    const [conta, linhas] = await Promise.all([
      this.prisma.paymentProviderAccount.findFirst({
        where: {
          tenantId: user.tenantId,
          branchId,
          provider: MERCADOPAGO_PROVIDER,
          status: 'ACTIVE',
        },
        select: { credentialRef: true, externalAccountRef: true },
      }),
      this.prisma.paymentTerminal.findMany({
        where: { tenantId: user.tenantId, branchId, apiVersion: 'LEGACY' },
        orderBy: [{ active: 'desc' }, { createdAt: 'asc' }],
      }),
    ]);

    return {
      accountLinked: Boolean(conta?.credentialRef && conta.externalAccountRef),
      terminals: linhas.map((linha) => ({
        publicId: linha.publicId,
        label: linha.label,
        deviceId: linha.deviceId,
        acceptsRemoteOrders: linha.acceptsRemoteOrders,
        active: linha.active,
        lastSeenAt: linha.lastSeenAt?.toISOString() ?? null,
      })),
    };
  }

  /**
   * PERGUNTA AO PROVEDOR quais aparelhos existem nesta conta.
   *
   * Rota separada de `panel` de proposito: esta custa uma ida a rede e abre
   * credencial, e a tela de configuracoes e carregada muitas vezes por dia. Uma
   * busca automatica em cada carregamento gastaria uma renovacao de token para
   * responder uma pergunta que so importa no dia em que alguem compra uma
   * maquininha nova.
   */
  async discover(
    user: JwtPayload,
  ): Promise<{ devices: PointDevice[]; panel: TerminalPanel }> {
    const branchId = this.requireBranch(user);
    const provedor = await this.provedor(user.tenantId, branchId);
    const devices = await this.noProvedor(() => provedor.listDevices());

    /*
     * A UNICA HORA EM QUE O PROVEDOR DIZ O MODO REAL DO APARELHO.
     *
     * `acceptsRemoteOrders` so era escrito como `true`, no parear e no
     * reativar: o retrato do painel era o do dia do pareamento, e "Pronta
     * para cobrar" nunca mais era conferido. Se alguem trocasse o modo na
     * propria maquininha, o painel ficava verde para sempre e o estado que
     * ele existe para gritar (MODO_AUTONOMO) era inalcancavel por dado nosso.
     *
     * A lista que acabou de chegar carrega o modo de cada aparelho; os que
     * ja estao pareados nesta filial sao reconciliados aqui, e `lastSeenAt`
     * passa a dizer o que o rotulo promete — quando o provedor confirmou o
     * aparelho pela ultima vez.
     */
    const agora = new Date();
    for (const device of devices) {
      await this.prisma.paymentTerminal.updateMany({
        where: {
          tenantId: user.tenantId,
          branchId,
          provider: MERCADOPAGO_PROVIDER,
          deviceId: device.id,
          apiVersion: 'LEGACY',
        },
        data: {
          acceptsRemoteOrders: device.acceptsRemoteOrders,
          lastSeenAt: agora,
        },
      });
    }

    return { devices, panel: await this.panel(user) };
  }

  /**
   * PAREIA E ATIVA — e a ordem dentro da transacao nao e negociavel.
   *
   * Ha um indice unico PARCIAL no banco garantindo uma so linha ativa por
   * filial. Ativar antes de desativar as outras viola o indice e a transacao
   * inteira aborta; o lojista veria um erro de banco de dados ao trocar de
   * maquininha no meio do turno. Desativar primeiro e o unico caminho.
   */
  async pair(
    user: JwtPayload,
    input: { deviceId: string; label: string },
  ): Promise<TerminalPanel> {
    const branchId = this.requireBranch(user);

    const protocol = await this.prisma.paymentTerminal.findFirst({
      where: { tenantId: user.tenantId, deviceId: input.deviceId },
      select: { apiVersion: true },
    });
    if (protocol && protocol.apiVersion !== 'LEGACY') {
      throw new NotFoundException(
        'Use a configuracao Orders desta maquininha.',
      );
    }

    /*
     * O MODO INTEGRADO E LIGADO ANTES DE ESCREVER a linha ativa.
     *
     * Se ele falhar, a filial fica com uma maquininha pareada que ignora
     * cobrancas em silencio — o pior estado deste trilho, porque o garcom toca
     * "Debito" e nada acende, sem erro em lugar nenhum. Ligando antes, a falha
     * chega a quem esta na tela de configuracoes, que e quem pode resolver.
     */
    const provedor = await this.provedor(user.tenantId, branchId);
    await this.noProvedor(() => provedor.enableRemoteOrders(input.deviceId));

    await this.prisma.$transaction(async (tx) => {
      await tx.paymentTerminal.updateMany({
        where: { tenantId: user.tenantId, branchId, active: true },
        data: { active: false },
      });
      /*
       * A UNICA PERGUNTA DESTE ARQUIVO QUE ATRAVESSA TENANTS — e ela precisava
       * dizer isso, em vez de contar com um `where` sem dono.
       *
       * O QUE ACONTECIA. A consulta omitia `tenantId` de proposito: a pergunta e
       * "este aparelho pertence a ALGUEM?", e um filtro por tenant a responderia
       * sempre "nao". So que o guarda de tenant INJETA `tenantId` no `where`
       * (`withTenantScopedWhere`), entao a omissao nao sobrevivia: a consulta
       * voltava escopada na filial atual, `existente` nunca era de outro dono, e
       * a recusa logo abaixo era codigo morto.
       *
       * O indice unico ainda barrava o pareamento duplo — a seguranca nunca
       * dependeu deste ramo. O que se perdia era a FRASE: em vez de "esta
       * maquininha ja esta pareada com outro estabelecimento", o lojista via um
       * erro de banco. E esse caso nao e exotico; o comentario abaixo descreve o
       * cenario comum, um aparelho devolvido e realocado sem ninguem desparear.
       *
       * Escopo de SISTEMA e a forma honesta de fazer a pergunta: ela e
       * legitimamente anterior a qualquer tenant, e o escopo e auditado — o
       * nome, o dono e o motivo saem no log de producao. O `select` carrega
       * apenas `id` e `tenantId`: nenhum dado de outro cliente atravessa daqui.
       */
      const existente = await this.tenantContext.runWithSystemScope(
        {
          name: 'terminal-pairing',
          owner: 'PaymentTerminalsService.pair',
          reason:
            'Descobrir se a maquininha ja esta pareada em outro estabelecimento',
        },
        () =>
          tx.paymentTerminal.findFirst({
            where: { provider: MERCADOPAGO_PROVIDER, deviceId: input.deviceId },
            select: { id: true, tenantId: true },
          }),
      );
      if (existente && existente.tenantId !== user.tenantId) {
        /*
         * O MESMO APARELHO EM DOIS DONOS. O indice unico ja recusaria, mas o
         * erro seria de banco; aqui o lojista le uma frase que explica.
         *
         * Nao e ataque: e quase sempre um aparelho devolvido e realocado sem
         * ninguem desparear. Recusar agora evita que a cobranca de um cliente
         * acenda a maquininha que esta na loja de outro.
         */
        throw new ServiceUnavailableException({
          code: 'TERMINAL_CLAIMED_ELSEWHERE',
          message:
            'Esta maquininha ja esta pareada com outro estabelecimento. ' +
            'Desvincule-a la antes de parear aqui.',
        });
      }
      if (existente) {
        await tx.paymentTerminal.updateMany({
          where: { id: existente.id, tenantId: user.tenantId },
          data: {
            branchId,
            label: input.label,
            acceptsRemoteOrders: true,
            active: true,
            lastSeenAt: new Date(),
          },
        });
        return;
      }
      await tx.paymentTerminal.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          provider: MERCADOPAGO_PROVIDER,
          deviceId: input.deviceId,
          label: input.label,
          acceptsRemoteOrders: true,
          active: true,
          lastSeenAt: new Date(),
          createdBy: user.sub,
        },
      });
    });

    return this.panel(user);
  }

  async activate(user: JwtPayload, publicId: string): Promise<TerminalPanel> {
    const branchId = this.requireBranch(user);
    const alvo = await this.prisma.paymentTerminal.findFirst({
      where: {
        publicId,
        tenantId: user.tenantId,
        branchId,
        apiVersion: 'LEGACY',
      },
      select: { id: true, deviceId: true },
    });
    if (!alvo) throw new NotFoundException('Maquininha nao encontrada.');

    // Mesma ordem do pareamento, e pela mesma razao: o indice parcial recusa
    // duas ativas, entao a antiga sai antes de a nova entrar.
    const provedor = await this.provedor(user.tenantId, branchId);
    await this.noProvedor(() => provedor.enableRemoteOrders(alvo.deviceId));

    await this.prisma.$transaction(async (tx) => {
      await tx.paymentTerminal.updateMany({
        where: { tenantId: user.tenantId, branchId, active: true },
        data: { active: false },
      });
      await tx.paymentTerminal.updateMany({
        where: { id: alvo.id, tenantId: user.tenantId },
        data: {
          active: true,
          acceptsRemoteOrders: true,
          lastSeenAt: new Date(),
        },
      });
    });
    return this.panel(user);
  }

  /**
   * DESPAREIA — e apaga a linha, ao contrario do que o vinculo da CONTA faz.
   *
   * A conta nao pode ser apagada porque "qual conta recebeu esta venda" e parte
   * do razao. A maquininha nao: a cobranca ja guarda `terminalDeviceId` na
   * propria linha, entao o historico sobrevive sem esta tabela. Manter a linha
   * so acumularia aparelhos devolvidos numa tela que o lojista usa para
   * escolher qual esta na mao dele agora.
   */
  async unpair(
    user: JwtPayload,
    publicId: string,
  ): Promise<TerminalPanel & { unpaired: UnpairedTerminal }> {
    const branchId = this.requireBranch(user);
    const alvo = await this.prisma.paymentTerminal.findFirst({
      where: {
        publicId,
        tenantId: user.tenantId,
        branchId,
        apiVersion: 'LEGACY',
      },
      select: { id: true, deviceId: true, label: true },
    });
    if (!alvo) throw new NotFoundException('Maquininha nao encontrada.');

    /*
     * O APARELHO VOLTA AO MODO AUTONOMO ANTES DE A LINHA SUMIR.
     *
     * Parear ligou o modo integrado num aparelho fisico; apagar so a linha
     * deixava a maquininha num modo em que ela nem recebe ordem do sistema
     * (a linha sumiu) nem aceita valor digitado (o modo ficou). O garcom
     * descobria no salao. A ordem e esta porque, se a linha sumisse primeiro
     * e o PATCH falhasse, nao haveria mais como saber qual aparelho devolver.
     *
     * E a saida NUNCA tranca: se o provedor recusar (conta revogada, rede), a
     * linha e apagada assim mesmo e o resultado diz que o modo NAO voltou —
     * uma parede que tranca a porta de saida cria um estado do qual ninguem
     * sai, e quem resolve o modo e alguem no menu do proprio aparelho.
     */
    const modo = await this.devolverAoModoAutonomo(
      user.tenantId,
      branchId,
      alvo.deviceId,
    );

    const removidas = await this.prisma.paymentTerminal.deleteMany({
      where: { id: alvo.id, tenantId: user.tenantId, branchId },
    });
    if (removidas.count === 0) {
      throw new NotFoundException('Maquininha nao encontrada.');
    }
    return {
      ...(await this.panel(user)),
      unpaired: { deviceId: alvo.deviceId, label: alvo.label, ...modo },
    };
  }

  private async devolverAoModoAutonomo(
    tenantId: string,
    branchId: string,
    deviceId: string,
  ): Promise<Pick<UnpairedTerminal, 'modeRestored' | 'reason'>> {
    try {
      const provedor = await this.registry.for({ tenantId, branchId });
      await provedor.disableRemoteOrders(deviceId);
      return { modeRestored: 'restored', reason: null };
    } catch (error) {
      const reason =
        error instanceof PointTerminalUnavailableError
          ? error.reason
          : typeof (error as { code?: unknown })?.code === 'string'
            ? ((error as { code: string }).code ?? 'PROVIDER_UNREACHABLE')
            : 'PROVIDER_UNREACHABLE';
      this.logger.warn({
        event: 'terminal_unpair_mode_restore_failed',
        reason,
        errorType: error instanceof Error ? error.name : typeof error,
      });
      return { modeRestored: 'failed', reason };
    }
  }

  private async provedor(tenantId: string, branchId: string) {
    try {
      return await this.registry.for({ tenantId, branchId });
    } catch (error) {
      throw this.traduzida(error);
    }
  }

  /**
   * UMA CHAMADA AO APARELHO, com a recusa traduzida para a taxonomia da tela.
   *
   * `provedor()` traduzia so a abertura da credencial; o que o aparelho
   * respondia depois (`listDevices`, `enableRemoteOrders`) escapava como
   * `Error` puro — 500 e "Internal server error" em ingles —, inclusive a
   * conta revogada no momento do pareamento, que ja tinha frase pronta no
   * catalogo e nunca chegava a ela.
   */
  private async noProvedor<T>(chamada: () => Promise<T>): Promise<T> {
    try {
      return await chamada();
    } catch (error) {
      throw this.traduzida(error);
    }
  }

  private traduzida(error: unknown): unknown {
    if (error instanceof PointTerminalUnavailableError) {
      return new ServiceUnavailableException({
        code: error.code,
        reason: error.reason,
        message: error.message,
      });
    }
    if (error instanceof IntegrationAdapterError) {
      const motivo = pointUnavailable('PROVIDER_UNREACHABLE');
      return new ServiceUnavailableException({
        code: motivo.code,
        reason: motivo.reason,
        message: motivo.message,
        providerCode: error.code,
      });
    }
    return error;
  }

  /**
   * SESSAO SEM FILIAL NAO PAREIA MAQUININHA.
   *
   * Mesma recusa do vinculo da conta, e pelo mesmo motivo: escolher uma filial
   * por uma sessao de escopo de conta — "a primeira", "a unica" — colocaria o
   * sistema decidindo em qual sala fica o aparelho a partir de uma heuristica.
   */
  private requireBranch(user: JwtPayload): string {
    if (!user.branchId) {
      throw new ServiceUnavailableException({
        code: 'TERMINAL_BRANCH_REQUIRED',
        message:
          'Entre na filial que vai usar a maquininha para parear ou trocar o aparelho.',
      });
    }
    return user.branchId;
  }
}
