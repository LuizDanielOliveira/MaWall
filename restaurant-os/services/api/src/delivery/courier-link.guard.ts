import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Request } from 'express';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import {
  checkCourierRun,
  COURIER_LINK_TOKEN_PATTERN,
  hashRunToken,
  runTokenMatches,
} from './courier-run';

/**
 * O que o guard entrega ao handler: o link resolvido, nunca a URL.
 *
 * `linkId` e o id da `CourierRunToken` — a CREDENCIAL do entregador, que dura
 * mais que qualquer corrida. Ate 27/09/2026 o campo se chamava `runId`, o
 * mesmo nome de `DeliveryOrder.runId` (a `DeliveryRun`, a saida fisica): com a
 * identidade da corrida entrando na vista do portal (Entregas V3), o nome
 * antigo faria o id da credencial passar por id de corrida.
 */
export type CourierRunContext = {
  linkId: string;
  tenantId: string;
  branchId: string;
  courierId: string;
};

export type CourierRunRequest = Request & { courierRun?: CourierRunContext };

/**
 * Hash de forma valida que NAO corresponde a token nenhum. Existe para que a
 * conferencia em tempo constante rode mesmo quando a linha nao existe — sem
 * ela, "token inexistente" responderia mais rapido que "token errado", e
 * esse e o oraculo que a comparacao constante existe para fechar.
 */
const ABSENT_HASH = hashRunToken('courier-link:absent');

/**
 * A porta do portal do entregador. Faz tres coisas, nessa ordem, e responde o
 * MESMO 404 para tudo o que nao passa:
 *
 *   1. Le o token do CAMINHO (nunca de query nem de cabecalho) e recusa o que
 *      nao tem a forma de um token emitido aqui — antes de tocar no banco.
 *   2. Resolve o hash sob escopo de sistema allowlistado (o tenant ainda nao
 *      e conhecido), confere em tempo constante e exige a linha VIVA:
 *      inexistente, expirado e revogado sao indistinguiveis por fora. Um
 *      403 confirmaria que o link existiu; um 410 diria que foi revogado.
 *   3. VINCULA tenant+filial da linha ao contexto da requisicao. Sem
 *      `bindCourierRunTenant`, o guard de isolamento do Prisma ficaria inerte
 *      para tudo o que o handler consultar.
 *
 * A capacidade de release (`COURIER_LINK`) e conferida pelo
 * `ReleaseCapabilityGuard`, declarado ANTES deste no controller: desligada,
 * a rota some com o mesmo 404 antes de o token ser lido.
 */
@Injectable()
export class CourierLinkGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<CourierRunRequest>();
    // Express tipa parametro de rota como `string | string[]`; um array vira
    // string com virgula, que a forma canonica recusa.
    const token = String(request.params?.token ?? '');
    if (!COURIER_LINK_TOKEN_PATTERN.test(token)) throw notFound();

    const row = await this.tenantContext.runWithSystemScope(
      {
        name: 'courier-link-resolution',
        owner: 'CourierLinkGuard.canActivate',
        reason: 'Resolver o link do entregador pelo hash antes do tenant',
      },
      () =>
        this.prisma.courierRunToken.findUnique({
          where: { tokenHash: hashRunToken(token) },
          select: {
            id: true,
            tenantId: true,
            branchId: true,
            courierId: true,
            tokenHash: true,
            expiresAt: true,
            revokedAt: true,
          },
        }),
    );

    // A comparacao roda SEMPRE, com a linha ou com o hash ausente: e ela que
    // mantem o tempo de resposta igual entre "nao existe" e "existe mas nao
    // confere". So depois dela o resultado e olhado.
    const matches = runTokenMatches(token, row?.tokenHash ?? ABSENT_HASH);
    if (!row || !matches || !checkCourierRun(row).ok) throw notFound();

    request.courierRun = {
      linkId: row.id,
      tenantId: row.tenantId,
      branchId: row.branchId,
      courierId: row.courierId,
    };
    this.tenantContext.bindCourierRunTenant(row.tenantId, row.branchId);
    return true;
  }
}

/**
 * O UNICO texto que o portal do entregador diz quando nao abre.
 *
 * Exportado porque "nao abre" tem mais de uma causa e nenhuma delas pode ser
 * distinguida de fora: token inexistente, vencido, revogado, entregador
 * desativado — e a capacidade `COURIER_LINK` desligada, que ate 18/09/2026
 * respondia "Recurso indisponivel" e entregava, de graca, a diferenca entre
 * "este portal esta desligado" e "este token nao vale".
 */
export const COURIER_LINK_NOT_FOUND_MESSAGE = 'Link não encontrado';

/** Um 404 so, com o mesmo texto para todo motivo. */
function notFound() {
  return new NotFoundException(COURIER_LINK_NOT_FOUND_MESSAGE);
}
