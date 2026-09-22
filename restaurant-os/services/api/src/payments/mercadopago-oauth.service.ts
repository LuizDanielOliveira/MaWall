/**
 * O "UM CLIQUE" DO RESTAURANTE.
 *
 * O lojista clica em vincular, cai na tela do Mercado Pago — que e do Mercado
 * Pago, com a marca do Mercado Pago —, autoriza, e volta. Ele nao digita token,
 * nao copia chave, nao cria conta em lugar nenhum e nao entrega ao MaWall nada
 * que ele possa perder. Se um dia quiser sair, revoga no painel dele, sem nos
 * pedir licenca.
 *
 * O contraste com a alternativa e o argumento inteiro: pedir a chave de API da
 * conta do lojista funcionaria tecnicamente e significaria pedir a senha do
 * cofre dele — com o MaWall virando fiel depositario de credencial de terceiro,
 * sem revogacao do lado de la e sem nenhuma forma de provar, depois, que nao
 * usou aquilo para nada alem do combinado.
 *
 * Medido em producao em 25/08/2026 antes de escrever: a aplicacao aceita o
 * fluxo, `/oauth/token` responde, e a resposta da troca ja traz `user_id` — o
 * `collector_id` da conta que vai receber. Nao e preciso uma segunda chamada
 * para saber de quem e a conta.
 */

import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import {
  MASTER_KEY_PROVIDER,
  type MasterKeyProvider,
} from '../secrets/master-key.provider';
import { SecretResolverService } from '../secrets/secret-resolver.service';
import { resolveReleaseCapabilitiesFrom } from '../config/release-capabilities';
import { resolveOnlineCardPolicy } from '../public-store/online-card-policy';
import {
  resolveOnlinePixMode,
  type PublicOnlinePixMode,
} from '../public-store/online-pix-policy';
import {
  INTEGRATION_HTTP_TRANSPORT,
  type IntegrationHttpTransport,
} from '../integrations/contracts/integration-adapter';
import {
  MERCADOPAGO_PROVIDER,
  ambienteDoToken,
  ambienteDaChavePublica,
  parseTokenPair,
  type MercadoPagoTokenPair,
  type MercadoPagoTokenRefresher,
  type ContaDoMercadoPago,
} from './mercadopago-provider.registry';
import {
  deriveStateKey,
  signOAuthState,
  verifyOAuthState,
  type MercadoPagoOAuthEnvironment,
} from './mercadopago-oauth-state';

const OAUTH_BASE = 'https://api.mercadopago.com';

/**
 * O nome que o painel mostra ao lado do numero da conta, a partir do corpo de
 * `GET /users/me`. Apelido primeiro (e o que aparece no app do Mercado Pago),
 * nome e sobrenome depois; nada dos dois, nulo. Cortado em 80 para caber na
 * coluna, e nunca um objeto ou numero — o corpo e do provedor.
 */
export function apelidoDoUsuario(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const corpo = body as Record<string, unknown>;
  const texto = (valor: unknown) =>
    typeof valor === 'string' && valor.trim().length > 0 ? valor.trim() : null;
  const apelido = texto(corpo.nickname);
  if (apelido) return apelido.slice(0, 80);
  const nome = [texto(corpo.first_name), texto(corpo.last_name)]
    .filter(Boolean)
    .join(' ');
  return nome.length > 0 ? nome.slice(0, 80) : null;
}
const AUTHORIZATION_BASE = 'https://auth.mercadopago.com.br/authorization';

/**
 * Renova com folga, e nao no vencimento.
 *
 * O provedor devolve ~180 dias. Renovar no ultimo dia significa que qualquer
 * indisponibilidade dele naquela janela vira Pix parado; renovar com 7 dias de
 * folga da 7 dias de tentativas antes de o vinculo de fato morrer.
 */
const MARGEM_DE_RENOVACAO_MS = 7 * 24 * 60 * 60 * 1000;

export type LinkFailureReason =
  | 'OAUTH_NOT_CONFIGURED'
  | 'STATE_INVALID'
  | 'ACCOUNT_NOT_PENDING'
  | 'EXCHANGE_REFUSED'
  | 'ACCOUNT_ALREADY_LINKED_ELSEWHERE'
  | 'ENVIRONMENT_MISMATCH'
  | 'STATE_STALE'
  | 'ACCOUNT_SUSPENDED';

export class MercadoPagoLinkError extends Error {
  readonly name = 'MercadoPagoLinkError';
  constructor(
    readonly reason: LinkFailureReason,
    message: string,
  ) {
    super(message);
  }
}

interface RespostaDeToken {
  accessToken: string;
  refreshToken: string;
  collectorId: string;
  expiresInSeconds: number;
  liveMode: boolean | null;
  /**
   * A chave publica DA CONTA DO LOJISTA — a que o navegador do cliente dele vai
   * usar para tokenizar cartao.
   *
   * ANULAVEL, e nao obrigatoria como as outras quatro. A diferenca e
   * deliberada: `access_token`, `refresh_token`, `user_id` e `expires_in` sao o
   * que faz o vinculo EXISTIR, e sem qualquer um deles nao ha o que gravar. A
   * chave publica so habilita uma forma de pagamento a mais. Exigi-la aqui
   * faria uma resposta sem ela derrubar o vinculo inteiro — o lojista perderia
   * tambem o Pix, que funcionava perfeitamente, por causa de um campo que so o
   * cartao usa.
   */
  publicKey: string | null;
}

/**
 * O RETRATO DO VINCULO PARA QUEM DESENHA TELA.
 *
 * Deliberadamente sem `credentialRef`: um DTO e um contrato, e um campo de
 * segredo declarado num contrato acaba serializado por alguem, algum dia, sem
 * ma intencao nenhuma. O que nao existe no tipo nao vaza por descuido.
 */
export interface MercadoPagoAccountStatus {
  /** O AMBIENTE tem OAuth configurado. Sem isso o botao nem deve aparecer. */
  configured: boolean;
  /** Cobra AGORA. Ver o comentario em `status()` para por que nao e so "existe". */
  linked: boolean;
  /**
   * Cobra AGORA NO CARTAO — que e uma pergunta diferente de `linked`.
   *
   * Uma filial vinculada antes de a chave publica passar a ser gravada tem Pix
   * funcionando e cartao nao. Sem um campo proprio, a tela mostraria "conta
   * conectada" e o lojista concluiria que tudo esta de pe, ate um cliente
   * reclamar que a loja nao oferece cartao. Com ele, a tela consegue dizer a
   * coisa util: refaca a autorizacao para habilitar cartao.
   *
   * A CHAVE EM SI NAO SOBE. Ela e publica, mas quem precisa dela e o navegador
   * do CLIENTE FINAL, servido pela loja publica — e nao o painel do lojista.
   * Um campo aqui so acrescentaria uma copia a mais para alguem manter em dia.
   */
  cardReady: boolean;
  state:
    | 'NEVER_LINKED'
    | 'PENDING_AUTHORIZATION'
    | 'ACTIVE'
    | 'REVOKED'
    | 'SUSPENDED';
  accountPublicId: string | null;
  /** `collector_id`. Endereco de recebimento, nao credencial. */
  accountRef: string | null;
  environment: string | null;
  displayName: string | null;
  authorizedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  lastErrorCode: string | null;
  /**
   * Dias ate o token vencer, para a tela avisar ANTES de parar de cobrar.
   *
   * Existe por causa dos 180 dias: sem aviso, a primeira quebra chega meio ano
   * depois do vinculo, e a mensagem que o lojista ve — "esta filial nunca
   * vinculou uma conta" — e o oposto da verdade. Negativo significa vencido.
   */
  renewalDueInDays: number | null;
  /**
   * O que a LOJA desta filial oferece de fato ao cliente, pela mesma regua
   * que a vitrine usa (`online-pix-policy`, `online-card-policy`): capability
   * global + politica da filial + conta pronta. Existe porque "conta
   * vinculada" e "Pix oferecido" sao perguntas diferentes, e o painel dizia a
   * primeira como se fosse a segunda. `null` so na sessao sem filial.
   */
  storefront: {
    pixMode: PublicOnlinePixMode;
    cardOffered: boolean;
  } | null;
}

function diasAte(quando: Date | null): number | null {
  if (!quando) return null;
  return Math.floor((quando.getTime() - Date.now()) / (24 * 60 * 60 * 1000));
}

@Injectable()
export class MercadoPagoOAuthService implements MercadoPagoTokenRefresher {
  private readonly logger = new Logger(MercadoPagoOAuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly secrets: SecretResolverService,
    @Inject(MASTER_KEY_PROVIDER)
    private readonly keys: MasterKeyProvider,
    @Inject(INTEGRATION_HTTP_TRANSPORT)
    private readonly http: IntegrationHttpTransport,
    /*
     * O ESCOPO DE TENANT ENTRA AQUI PORQUE A VOLTA DO PROVEDOR NAO TEM SESSAO.
     *
     * `completeLink` roda a partir de uma rota PUBLICA — quem volta da tela do
     * Mercado Pago nao carrega prova de identidade nossa, e e o `state`
     * assinado que autentica a volta. Sem sessao nao ha contexto de tenant, e
     * o guard em `enforce` recusa TODA consulta que chegue sem ele.
     */
    private readonly tenantContext: TenantContextService,
  ) {}

  configured(): boolean {
    return Boolean(
      this.config.get<string>('MERCADOPAGO_CLIENT_ID', '') &&
      this.config.get<string>('MERCADOPAGO_CLIENT_SECRET', '') &&
      this.config.get<string>('MERCADOPAGO_REDIRECT_URI', ''),
    );
  }

  /**
   * Passo 1: cria a linha PENDENTE e devolve a URL para onde mandar o lojista.
   *
   * A linha nasce ANTES da autorizacao de proposito. Sem ela, o `state` teria de
   * carregar tenant e filial vindos do cliente, e o callback teria de confiar
   * neles; com ela, o state carrega apenas o id de uma linha que NOS criamos,
   * para uma filial em que quem clicou ja estava autenticado.
   */
  async beginLink(input: {
    tenantId: string;
    branchId: string;
    userId: string;
    displayName?: string;
    environment?: MercadoPagoOAuthEnvironment;
  }): Promise<{ authorizationUrl: string; accountPublicId: string }> {
    if (!this.configured()) {
      throw new MercadoPagoLinkError(
        'OAUTH_NOT_CONFIGURED',
        'Vinculo de conta de recebimento nao esta configurado neste ambiente.',
      );
    }

    /*
     * SUSPENSA NAO SE REFAZ POR AQUI. O estado existe para o MaWall desligar
     * uma conta (inadimplencia, suspeita, pedido do dono), e a tela dizia
     * "fale com o suporte antes de refazer" — mas o botao de vincular
     * continuava la e o servidor deixava passar: o upsert mantinha `status`,
     * e o callback trocaria a credencial de uma linha suspensa. Agora a recusa
     * vem antes de qualquer escrita, com codigo que a tela traduz.
     */
    const existente = await this.prisma.paymentProviderAccount.findFirst({
      where: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        provider: MERCADOPAGO_PROVIDER,
      },
      select: { status: true },
    });
    if (existente?.status === 'SUSPENDED') {
      throw new MercadoPagoLinkError(
        'ACCOUNT_SUSPENDED',
        'O vinculo desta filial esta suspenso pelo MaWall. Fale com o suporte antes de refazer.',
      );
    }

    /*
     * `upsert` e nao `create`: ha um unique em (tenant, filial, provedor), e
     * um lojista que comeca o vinculo, desiste no meio e tenta de novo nao pode
     * receber um erro de chave duplicada por isso. Refazer o vinculo e o caminho
     * NORMAL de recuperacao — e o que a tela manda fazer quando o token vence ou
     * quando ele revogou no painel.
     */
    const conta = await this.prisma.paymentProviderAccount.upsert({
      where: {
        tenantId_branchId_provider: {
          tenantId: input.tenantId,
          branchId: input.branchId,
          provider: MERCADOPAGO_PROVIDER,
        },
      },
      create: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        provider: MERCADOPAGO_PROVIDER,
        status: 'PENDING_AUTHORIZATION',
        displayName: input.displayName ?? null,
        createdBy: input.userId,
      },
      /*
       * O update NAO toca em `credentialRef`, `externalAccountRef` nem `status`.
       *
       * Comecar um novo vinculo nao pode derrubar o que ja funciona: se o
       * lojista clica em "vincular" por curiosidade e fecha a aba do Mercado
       * Pago, a conta ATIVA dele tem de continuar cobrando. So a conclusao da
       * autorizacao — em `completeLink` — troca credencial.
       */
      update: { displayName: input.displayName ?? undefined },
      select: { id: true, publicId: true, updatedAt: true },
    });

    const { state } = signOAuthState(this.stateKey(), {
      accountId: conta.id,
      tenantId: input.tenantId,
      branchId: input.branchId,
      environment: input.environment ?? 'production',
      accountUpdatedAt: conta.updatedAt.toISOString(),
      now: Date.now(),
    });

    const url = new URL(AUTHORIZATION_BASE);
    url.searchParams.set(
      'client_id',
      this.config.get<string>('MERCADOPAGO_CLIENT_ID', ''),
    );
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('platform_id', 'mp');
    url.searchParams.set(
      'redirect_uri',
      this.config.get<string>('MERCADOPAGO_REDIRECT_URI', ''),
    );
    url.searchParams.set('state', state);

    return {
      authorizationUrl: url.toString(),
      accountPublicId: conta.publicId,
    };
  }

  /**
   * Passo 2: o lojista voltou. Troca o `code` por tokens e ativa a conta.
   */
  async completeLink(input: { code: string; state: string }): Promise<{
    tenantId: string;
    branchId: string;
    accountPublicId: string;
  }> {
    if (!this.configured()) {
      throw new MercadoPagoLinkError(
        'OAUTH_NOT_CONFIGURED',
        'Vinculo de conta de recebimento nao esta configurado neste ambiente.',
      );
    }

    const verdict = verifyOAuthState(this.stateKey(), input.state, Date.now());
    if (!verdict.ok) {
      this.logger.warn(
        JSON.stringify({
          event: 'mercadopago_oauth_state_rejected',
          reason: verdict.reason,
        }),
      );
      throw new MercadoPagoLinkError(
        'STATE_INVALID',
        'Autorizacao invalida ou expirada. Refaca o vinculo.',
      );
    }
    const { accountId, tenantId, branchId, environment, accountUpdatedAt } =
      verdict.payload;

    /*
     * O `state` ASSINADO E A AUTORIZACAO **E** O ESCOPO.
     *
     * Daqui para baixo tudo toca o banco, e esta rota e PUBLICA: sem sessao,
     * nao ha contexto de tenant, e `tenant-guard.extension` em `enforce` recusa
     * qualquer consulta que chegue sem ele — com `TenantScopeRequiredError`,
     * que NAO e `MercadoPagoLinkError`. O catch do controller a convertia no
     * generico `?mercadopago=erro`, e o vinculo era impossivel de concluir: o
     * lojista autorizava no Mercado Pago, voltava, e a filial continuava sem
     * conta, sem nada dizendo por que.
     *
     * O dono nao precisa ser descoberto: ele ja veio DENTRO do state que nos
     * mesmos assinamos em `beginLink`, junto do id da conta. Entao a volta
     * roda inteira sob o escopo daquele tenant — e nao sob escopo de sistema,
     * que seria jogar fora a rede de protecao tendo o dono em maos.
     *
     * A unica consulta que fica de fora e a de conflito
     * (`assertAccountNotClaimedElsewhere`), que pergunta por OUTROS tenants por
     * definicao e por isso carrega escopo de sistema proprio.
     */
    return this.tenantContext.runWithTenant(tenantId, async () => {
      const conta = await this.prisma.paymentProviderAccount.findFirst({
        where: { id: accountId, tenantId, branchId },
        select: {
          id: true,
          publicId: true,
          updatedAt: true,
          status: true,
          credentialRef: true,
        },
      });
      if (!conta) {
        throw new MercadoPagoLinkError(
          'ACCOUNT_NOT_PENDING',
          'Vinculo nao encontrado. Refaca a operacao.',
        );
      }
      if (conta.status === 'SUSPENDED') {
        throw new MercadoPagoLinkError(
          'ACCOUNT_SUSPENDED',
          'O vinculo desta filial esta suspenso.',
        );
      }
      if (
        accountUpdatedAt &&
        conta.updatedAt.toISOString() !== accountUpdatedAt
      ) {
        throw new MercadoPagoLinkError(
          'STATE_STALE',
          'O vinculo mudou durante a autorizacao. Refaca a operacao.',
        );
      }

      const tokens = await this.exchange({
        grant_type: 'authorization_code',
        code: input.code,
        redirect_uri: this.config.get<string>('MERCADOPAGO_REDIRECT_URI', ''),
        test_token: environment === 'sandbox' ? 'true' : 'false',
      });
      this.assertTokenEnvironment(tokens, environment);

      await this.assertAccountNotClaimedElsewhere(tokens.collectorId, tenantId);

      /*
       * O NOME DA CONTA, para o painel deixar de mostrar so o numero.
       *
       * O painel ja renderizava `displayName` e o servidor ja o expunha — mas
       * nenhum caminho de produto o gravava: `beginLink` so o aceitava como
       * input opcional e o controller nunca o passava. E uma pergunta a mais
       * ao provedor, com o token que acabou de nascer; se ela falhar, o
       * vinculo continua valendo e o nome fica nulo, como era.
       */
      const displayName = await this.apelidoDaConta(tokens.accessToken);

      const credentialRef = this.secrets.sealScoped(
        JSON.stringify({
          accessToken: tokens.accessToken,
          refreshToken: tokens.refreshToken,
        } satisfies MercadoPagoTokenPair),
        { tenantId, branchId, provider: MERCADOPAGO_PROVIDER },
      );

      const activated = await this.prisma.paymentProviderAccount.updateMany({
        where: {
          id: conta.id,
          tenantId,
          branchId,
          updatedAt: conta.updatedAt,
          status: conta.status,
          credentialRef: conta.credentialRef,
        },
        data: {
          status: 'ACTIVE',
          credentialRef,
          externalAccountRef: tokens.collectorId,
          credentialExpiresAt: new Date(
            Date.now() + tokens.expiresInSeconds * 1000,
          ),
          environment: ambienteDoToken(tokens.accessToken),
          /*
           * A chave publica na MESMA escrita do token, e nao numa segunda.
           *
           * Separadas, existiria uma janela em que a linha teria a credencial de
           * uma conta e a chave publica de outra (a anterior, de um vinculo
           * refeito). O navegador tokenizaria contra uma conta e a API cobraria
           * de outra — recusa muda no ultimo toque, sem nada vermelho no caminho
           * para explicar. Ou as duas descrevem a mesma conta, ou o vinculo nao
           * aconteceu.
           */
          publicKey: tokens.publicKey,
          displayName,
          authorizedAt: new Date(),
          revokedAt: null,
          lastErrorCode: null,
        },
      });
      if (activated.count !== 1) {
        throw new MercadoPagoLinkError(
          'STATE_STALE',
          'O vinculo mudou durante a autorizacao. Refaca a operacao.',
        );
      }

      return { tenantId, branchId, accountPublicId: conta.publicId };
    });
  }

  /**
   * A MESMA CONTA DO PROVEDOR VINCULADA A DOIS DONOS DIFERENTES.
   *
   * Duas filiais do MESMO dono podem legitimamente compartilhar uma conta
   * Mercado Pago — e comum em rede pequena, e bloquear isso seria inventar uma
   * regra que o mundo real nao tem. Duas CONTAS DIFERENTES do MaWall
   * apontando para a mesma conta de recebimento e outra coisa: significa que as
   * vendas de um cliente estao creditando o banco de outro.
   *
   * Isso quase nunca e ataque; e quase sempre um lojista que autorizou logado na
   * conta Mercado Pago errada — a pessoal, ou a do socio. Recusar aqui devolve
   * um erro que ele entende no ato, em vez de um problema que so aparece na
   * conciliacao do mes seguinte, quando o dinheiro ja se misturou.
   */
  private async assertAccountNotClaimedElsewhere(
    collectorId: string,
    tenantId: string,
  ): Promise<void> {
    /*
     * A UNICA PERGUNTA DESTE ARQUIVO QUE OLHA PARA FORA DO PROPRIO TENANT.
     *
     * `tenantId: { not: tenantId }` e o oposto de escopo de tenant: ela existe
     * justamente para enxergar o vizinho. Sob o guard em `enforce` isso e uma
     * violacao — e corretamente, porque a intencao precisa ser DECLARADA em vez
     * de deduzida do `where`.
     *
     * O `select` devolve so `id`: a resposta e SE existe outro dono, nunca QUEM
     * e nem o que ele tem.
     */
    const conflito = await this.tenantContext.runWithSystemScope(
      {
        name: 'mercadopago-account-conflict-check',
        owner: 'MercadoPagoOAuthService.assertAccountNotClaimedElsewhere',
        reason:
          'Conferir se esta conta do Mercado Pago ja credita outro estabelecimento',
      },
      () =>
        this.prisma.paymentProviderAccount.findFirst({
          where: {
            provider: MERCADOPAGO_PROVIDER,
            externalAccountRef: collectorId,
            status: 'ACTIVE',
            tenantId: { not: tenantId },
          },
          select: { id: true },
        }),
    );
    if (conflito) {
      this.logger.warn(
        JSON.stringify({ event: 'mercadopago_account_claimed_elsewhere' }),
      );
      throw new MercadoPagoLinkError(
        'ACCOUNT_ALREADY_LINKED_ELSEWHERE',
        'Esta conta do Mercado Pago ja esta vinculada a outro estabelecimento. ' +
          'Confira se voce autorizou com a conta certa.',
      );
    }
  }

  /**
   * Renovacao. Implementa `MercadoPagoTokenRefresher`, chamada pelo registry
   * ANTES de cada cobranca.
   *
   * Devolve o par e o recebedor da mesma leitura. Se a renovacao falha, rele
   * a conta atual e so a utiliza enquanto ACTIVE e dentro da validade.
   * Credencial vencida ou revogada continua fechando a cobranca.
   */
  async freshAccount(input: {
    tenantId: string;
    branchId: string;
    accountId: string;
  }): Promise<ContaDoMercadoPago | null> {
    const conta = await this.prisma.paymentProviderAccount.findFirst({
      where: {
        id: input.accountId,
        tenantId: input.tenantId,
        branchId: input.branchId,
        status: 'ACTIVE',
      },
      select: {
        credentialRef: true,
        credentialExpiresAt: true,
        updatedAt: true,
        externalAccountRef: true,
        publicKey: true,
        environment: true,
      },
    });
    if (!conta?.credentialRef || !conta.externalAccountRef) return null;

    let par: MercadoPagoTokenPair | null;
    try {
      par = parseTokenPair(
        await this.secrets.resolve(conta.credentialRef, {
          tenantId: input.tenantId,
          branchId: input.branchId,
          provider: MERCADOPAGO_PROVIDER,
        }),
      );
    } catch {
      return null;
    }
    if (!par) return null;

    const account: ContaDoMercadoPago = {
      accountId: input.accountId,
      accessToken: par.accessToken,
      accountRef: conta.externalAccountRef,
      publicKey: conta.publicKey,
    };

    const vence = conta.credentialExpiresAt?.getTime() ?? 0;
    if (vence - Date.now() > MARGEM_DE_RENOVACAO_MS) return account;

    let novos: RespostaDeToken;
    try {
      novos = await this.exchange({
        grant_type: 'refresh_token',
        refresh_token: par.refreshToken,
      });
      this.assertTokenEnvironment(
        { ...novos, publicKey: novos.publicKey ?? conta.publicKey },
        ambienteDoToken(par.accessToken),
      );
      if (novos.collectorId !== conta.externalAccountRef) {
        throw new MercadoPagoLinkError(
          'EXCHANGE_REFUSED',
          'A renovacao alterou a conta recebedora.',
        );
      }
    } catch {
      /*
       * NAO derruba a conta para REVOKED aqui.
       *
       * A falha pode ser o provedor fora do ar, e marcar REVOKED por
       * indisponibilidade transformaria um soluco de minutos numa filial que
       * precisa refazer o vinculo a mao. Enquanto houver folga (a margem de 7
       * dias), o token atual ainda serve e a proxima cobranca tenta de novo.
       */
      this.logger.warn(
        JSON.stringify({ event: 'mercadopago_token_refresh_failed' }),
      );
      return this.currentAccountAfterRefresh(input);
    }

    const updated = await this.prisma.paymentProviderAccount.updateMany({
      where: {
        id: input.accountId,
        tenantId: input.tenantId,
        branchId: input.branchId,
        status: 'ACTIVE',
        credentialRef: conta.credentialRef,
        updatedAt: conta.updatedAt,
      },
      data: {
        credentialRef: this.secrets.sealScoped(
          JSON.stringify({
            accessToken: novos.accessToken,
            refreshToken: novos.refreshToken,
          } satisfies MercadoPagoTokenPair),
          {
            tenantId: input.tenantId,
            branchId: input.branchId,
            provider: MERCADOPAGO_PROVIDER,
          },
        ),
        credentialExpiresAt: new Date(
          Date.now() + novos.expiresInSeconds * 1000,
        ),
        /*
         * SO ESCREVE QUANDO VEIO. Um spread condicional, e nao
         * `publicKey: novos.publicKey`.
         *
         * A renovacao acontece a cada 180 dias, sozinha, sem ninguem olhando.
         * Se uma resposta de refresh omitir o campo — coisa que a troca inicial
         * pode perfeitamente nao omitir —, atribuir direto gravaria `null` por
         * cima de uma chave boa e o cartao daquela filial simplesmente
         * desapareceria da loja meio ano depois do vinculo, sem erro, sem log e
         * sem ninguem conseguir ligar o efeito a causa.
         */
        ...(novos.publicKey ? { publicKey: novos.publicKey } : {}),
      },
    });
    if (updated.count !== 1) return this.currentAccountAfterRefresh(input);
    return {
      ...account,
      accessToken: novos.accessToken,
      publicKey: novos.publicKey ?? conta.publicKey,
    };
  }

  /** Releitura apos falha/CAS perdido: nunca devolve a credencial que perdeu a corrida. */
  private async currentAccountAfterRefresh(input: {
    tenantId: string;
    branchId: string;
    accountId: string;
  }): Promise<ContaDoMercadoPago | null> {
    const current = await this.prisma.paymentProviderAccount.findFirst({
      where: {
        id: input.accountId,
        tenantId: input.tenantId,
        branchId: input.branchId,
        status: 'ACTIVE',
        credentialExpiresAt: { gt: new Date() },
      },
      select: {
        credentialRef: true,
        externalAccountRef: true,
        publicKey: true,
      },
    });
    if (!current?.credentialRef || !current.externalAccountRef) return null;
    try {
      const pair = parseTokenPair(
        await this.secrets.resolve(current.credentialRef, {
          tenantId: input.tenantId,
          branchId: input.branchId,
          provider: MERCADOPAGO_PROVIDER,
        }),
      );
      return pair
        ? {
            accountId: input.accountId,
            accessToken: pair.accessToken,
            accountRef: current.externalAccountRef,
            publicKey: current.publicKey,
          }
        : null;
    } catch {
      return null;
    }
  }

  private assertTokenEnvironment(
    tokens: RespostaDeToken,
    environment: MercadoPagoOAuthEnvironment,
  ): void {
    const sandbox = environment === 'sandbox';
    if (
      ambienteDoToken(tokens.accessToken) !== environment ||
      (tokens.liveMode !== null && tokens.liveMode !== !sandbox) ||
      (sandbox && (tokens.liveMode !== false || !tokens.publicKey)) ||
      (tokens.publicKey !== null &&
        ambienteDaChavePublica(tokens.publicKey) !== environment)
    ) {
      const credentialKind = (
        value: string | null,
      ): 'TEST' | 'APP_USR' | 'OTHER' | 'ABSENT' => {
        if (value === null) return 'ABSENT';
        if (value.startsWith('TEST-')) return 'TEST';
        if (value.startsWith('APP_USR-')) return 'APP_USR';
        return 'OTHER';
      };
      this.logger.warn(
        JSON.stringify({
          event: 'mercadopago_oauth_environment_mismatch',
          requestedEnvironment: environment,
          tokenKind: credentialKind(tokens.accessToken),
          publicKeyKind: credentialKind(tokens.publicKey),
          liveMode: tokens.liveMode,
        }),
      );
      throw new MercadoPagoLinkError(
        'ENVIRONMENT_MISMATCH',
        'O provedor nao devolveu credenciais compativeis com o ambiente escolhido. O vinculo anterior foi preservado.',
      );
    }
  }

  /**
   * O QUE A TELA PRECISA SABER, E SO ISSO.
   *
   * Este metodo existe porque o painel do lojista tem UMA pergunta — "esta
   * filial ja recebe pelo Mercado Pago?" — e a resposta honesta tem quatro
   * formas, nao duas. Devolver so um booleano obrigaria a tela a inventar o
   * texto de cada caso, e um vinculo REVOKED apareceria identico a um que
   * nunca existiu; sao situacoes diferentes com caminhos de volta diferentes.
   *
   * Nada aqui abre o cofre. `credentialRef` NAO sai deste metodo em nenhuma
   * forma — nem mascarado, nem em contagem de caracteres. O unico identificador
   * que atravessa e `externalAccountRef`, que e endereco de recebimento e nao
   * credencial (ver o comentario do campo no schema).
   */
  async status(input: {
    tenantId: string;
    branchId: string;
  }): Promise<MercadoPagoAccountStatus> {
    const conta = await this.prisma.paymentProviderAccount.findFirst({
      where: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        provider: MERCADOPAGO_PROVIDER,
      },
      select: {
        publicId: true,
        status: true,
        externalAccountRef: true,
        environment: true,
        displayName: true,
        authorizedAt: true,
        credentialExpiresAt: true,
        revokedAt: true,
        lastErrorCode: true,
        publicKey: true,
      },
    });

    const configured = this.configured();

    if (!conta) {
      return {
        configured,
        linked: false,
        cardReady: false,
        state: 'NEVER_LINKED',
        accountPublicId: null,
        accountRef: null,
        environment: null,
        displayName: null,
        authorizedAt: null,
        expiresAt: null,
        revokedAt: null,
        lastErrorCode: null,
        renewalDueInDays: null,
        storefront: await this.storefrontOffer(input, {
          linked: false,
          publicKey: null,
        }),
      };
    }

    /*
     * `linked` responde "COBRA AGORA?", e nao "existe uma linha?".
     *
     * A diferenca aparece em PENDING_AUTHORIZATION: a linha existe — foi criada
     * quando o lojista clicou — mas ele pode ter fechado a aba do Mercado Pago
     * sem autorizar. Tratar isso como vinculado mostraria "conta conectada" para
     * uma filial que devolve NO_ACCOUNT_LINKED na primeira venda.
     */
    const linked =
      conta.status === 'ACTIVE' && Boolean(conta.externalAccountRef);

    return {
      configured,
      linked,
      // Cartao exige as DUAS metades: a credencial que cobra e a chave que o
      // navegador do cliente usa para tokenizar. Uma sem a outra tokenizaria
      // contra uma conta e cobraria de outra.
      cardReady: linked && Boolean(conta.publicKey),
      state: conta.status,
      accountPublicId: conta.publicId,
      accountRef: conta.externalAccountRef,
      environment: conta.environment,
      displayName: conta.displayName,
      authorizedAt: conta.authorizedAt?.toISOString() ?? null,
      expiresAt: conta.credentialExpiresAt?.toISOString() ?? null,
      revokedAt: conta.revokedAt?.toISOString() ?? null,
      lastErrorCode: conta.lastErrorCode,
      renewalDueInDays: diasAte(conta.credentialExpiresAt),
      storefront: await this.storefrontOffer(input, {
        linked,
        publicKey: conta.publicKey,
      }),
    };
  }

  /**
   * A mesma regua da vitrine, nas mesmas tres pecas: capability global, a
   * politica da filial e a conta. O painel deixa de afirmar "o Pix credita a
   * conta abaixo" quando a filial desligou o Pix ou a capability esta fechada.
   */
  private async storefrontOffer(
    input: { tenantId: string; branchId: string },
    conta: { linked: boolean; publicKey: string | null },
  ): Promise<{ pixMode: PublicOnlinePixMode; cardOffered: boolean }> {
    const release = resolveReleaseCapabilitiesFrom((key) =>
      this.config.get(key),
    );
    const settings = await this.prisma.branchSettings.findFirst({
      where: { tenantId: input.tenantId, branchId: input.branchId },
      select: {
        publicOrderOnlinePixMode: true,
        publicOrderAcceptsOnlineCard: true,
        publicOrderCardMaxInstallments: true,
        publicOrderCardMinInstallmentCents: true,
      },
    });
    const pixMode = resolveOnlinePixMode({
      releaseEnabled: release.PUBLIC_PIX_ONLINE,
      branchMode: settings?.publicOrderOnlinePixMode ?? null,
      accountReady: conta.linked,
    });
    const card = resolveOnlineCardPolicy({
      releaseEnabled: release.PUBLIC_CARD_ONLINE,
      branch: settings
        ? {
            acceptsOnlineCard: settings.publicOrderAcceptsOnlineCard,
            maxInstallments: settings.publicOrderCardMaxInstallments,
            minInstallmentCents: settings.publicOrderCardMinInstallmentCents,
          }
        : null,
      account: conta.linked
        ? { provider: MERCADOPAGO_PROVIDER, publicKey: conta.publicKey }
        : null,
    });
    return { pixMode, cardOffered: card?.mode === 'offered' };
  }

  /**
   * Desvincula. NAO apaga a linha: o historico de qual conta recebeu o que
   * continua sendo parte do razao, e uma linha sumida transformaria uma pergunta
   * respondivel ("para onde foi o dinheiro daquela venda?") em arqueologia.
   */
  async revoke(input: {
    tenantId: string;
    branchId: string;
    reason: string;
  }): Promise<void> {
    /*
     * Uma autorizacao que NUNCA terminou nao e um vinculo revogado. O lojista
     * comecou, fechou a aba do Mercado Pago e clicou em desvincular para
     * limpar: gravar REVOKED com data faria a tela contar uma historia que nao
     * aconteceu ("o vinculo desta filial foi desfeito"). A linha pendente
     * nunca teve credencial nem conta — apaga-la devolve a filial a "sem
     * conta vinculada", que e a verdade.
     */
    const apagadas = await this.prisma.paymentProviderAccount.deleteMany({
      where: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        provider: MERCADOPAGO_PROVIDER,
        status: 'PENDING_AUTHORIZATION',
        authorizedAt: null,
        externalAccountRef: null,
      },
    });
    if (apagadas.count > 0) return;

    await this.prisma.paymentProviderAccount.updateMany({
      where: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        provider: MERCADOPAGO_PROVIDER,
      },
      data: {
        status: 'REVOKED',
        credentialRef: null,
        credentialExpiresAt: null,
        revokedAt: new Date(),
        lastErrorCode: input.reason.slice(0, 120),
      },
    });
  }

  /**
   * `GET /users/me` com o token da conta: o apelido que o lojista reconhece.
   * Nunca lanca — o nome e cortesia, o vinculo nao depende dele.
   */
  private async apelidoDaConta(accessToken: string): Promise<string | null> {
    try {
      const response = await this.http.request({
        method: 'GET',
        url: `${OAUTH_BASE}/users/me`,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
        },
      });
      if (response.status < 200 || response.status >= 300) return null;
      return apelidoDoUsuario(response.body);
    } catch {
      return null;
    }
  }

  /**
   * A troca propriamente dita. Um so metodo para os dois `grant_type` porque a
   * resposta e identica e duplicar a validacao criaria duas respostas para
   * "quantos segundos este token dura?".
   */
  private async exchange(
    extra: Record<string, string>,
  ): Promise<RespostaDeToken> {
    const response = await this.http.request({
      method: 'POST',
      url: `${OAUTH_BASE}/oauth/token`,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        client_id: this.config.get<string>('MERCADOPAGO_CLIENT_ID', ''),
        client_secret: this.config.get<string>('MERCADOPAGO_CLIENT_SECRET', ''),
        ...extra,
      }),
    });

    const corpo =
      response.body && typeof response.body === 'object'
        ? (response.body as Record<string, unknown>)
        : null;

    if (response.status < 200 || response.status >= 300 || !corpo) {
      /*
       * O corpo do erro NAO sobe e NAO e logado. Numa troca de OAuth ele ecoa o
       * `code`, e em algumas recusas o proprio `client_secret` enviado. Sobe o
       * status, que basta para operar.
       */
      throw new MercadoPagoLinkError(
        'EXCHANGE_REFUSED',
        `Provedor recusou a autorizacao (HTTP ${response.status}).`,
      );
    }

    const accessToken = corpo.access_token;
    const refreshToken = corpo.refresh_token;
    const userId = corpo.user_id;
    const expiresIn = corpo.expires_in;

    if (
      typeof accessToken !== 'string' ||
      !accessToken ||
      typeof refreshToken !== 'string' ||
      !refreshToken ||
      (typeof userId !== 'string' && typeof userId !== 'number') ||
      typeof expiresIn !== 'number' ||
      !Number.isFinite(expiresIn) ||
      expiresIn <= 0 ||
      (corpo.live_mode !== undefined && typeof corpo.live_mode !== 'boolean')
    ) {
      throw new MercadoPagoLinkError(
        'EXCHANGE_REFUSED',
        'Resposta de autorizacao do provedor fora do contrato.',
      );
    }

    /*
     * `public_key` entra por leitura TOLERANTE, ao contrario dos quatro campos
     * acima que passam por uma validacao que recusa a troca inteira.
     *
     * Nao e falta de rigor: e a consequencia de o campo nao ser essencial ao
     * vinculo. Um provedor que mudasse o nome dele, ou uma conta que nao o
     * devolvesse, tem de produzir "esta filial nao oferece cartao" — nunca
     * "esta filial nao consegue mais vincular conta nenhuma", que e o que a
     * validacao dura produziria, derrubando junto o Pix que estava de pe.
     */
    const publicKey = corpo.public_key;

    return {
      accessToken,
      refreshToken,
      collectorId: String(userId),
      expiresInSeconds: expiresIn,
      liveMode: typeof corpo.live_mode === 'boolean' ? corpo.live_mode : null,
      publicKey:
        typeof publicKey === 'string' && publicKey.trim()
          ? publicKey.trim()
          : null,
    };
  }

  private stateKey(): Buffer {
    return deriveStateKey(this.keys.keyFor(this.keys.currentVersion()));
  }
}
