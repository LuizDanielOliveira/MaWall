import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { AuditLogService } from '../../audit/audit.service';
import type { JwtPayload } from '../../auth/auth.types';
import { PrismaService } from '../../database/prisma.service';
import { lockRestaurantTableForUpdate } from '../../database/transaction-locks';
import { hashTableToken } from '../public-branches.service';

/**
 * O QR DA MESA — lado do dono (Loja App v5, §2.6 / D5 / D28 / S-24).
 *
 * O token impresso no QR e uma CREDENCIAL DE LUGAR: quem o le esta (ou esteve)
 * sentado naquela mesa. Por isso ele segue as regras de senha, e nao de dado:
 *
 *   - nasce de `randomBytes(32)` em base64url (43 caracteres, dentro do
 *     alfabeto `TABLE_TOKEN_SHAPE` que a leitura publica aceita);
 *   - so o SHA-256 vai para o banco (`TableQrToken.tokenHash`), o mesmo hash
 *     que `PublicBranchesService.resolveTable` e a admissao do pedido procuram;
 *   - o texto em claro volta UMA vez, na resposta do `POST` que o emitiu, com
 *     `Cache-Control: no-store`; a folha de impressao e gerada no navegador a
 *     partir dessa resposta e o token nunca fica em estado da tela (S-24);
 *   - emitir de novo ROTACIONA: o QR anterior e desativado (`active: false`,
 *     `rotatedAt`) e para de abrir mesa. Uma foto antiga do QR vira 404.
 *
 * A auditoria (`storefront.table_qr_issued`) guarda o HASH e a mesa, nunca o
 * token — o log de auditoria e lido por mais gente do que a impressora.
 *
 * Toda consulta carrega `tenantId` E `branchId` literais: este arquivo vive em
 * `public-store/**` e responde ao gate de isolamento de baseline zero.
 */
@Injectable()
export class TableQrAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
  ) {}

  /**
   * EMITE (ou ROTACIONA) o QR de uma mesa. Devolve o token em claro — a unica
   * vez em que ele existe fora do navegador do dono.
   */
  async issue(user: JwtPayload, tableId: string) {
    const branchId = this.requireBranch(user);
    const table = await this.prisma.restaurantTable.findFirst({
      where: { tenantId: user.tenantId, branchId, id: tableId },
      select: { id: true, code: true, name: true },
    });
    if (!table) throw new NotFoundException('Mesa não encontrada');

    const token = randomBytes(32).toString('base64url');
    const tokenHash = hashTableToken(token);

    const resultado = await this.prisma.$transaction(async (tx) => {
      /*
       * A TRAVA DA MESA, antes de tudo (revisao da onda 1c, m1). Sem ela, duas
       * emissoes simultaneas (duplo clique: o `apiFetch` carimba uma
       * `Idempotency-Key` nova por chamada, e a rota nao tem recibo — ver o
       * controller) rodavam o `updateMany` sem enxergar o INSERT uma da outra
       * e a mesa ficava com DOIS QRs validos. Travada, a segunda espera a
       * primeira commitar e a desativa: sobra exatamente um. Mesa apagada no
       * meio do caminho e o mesmo 404 da leitura acima.
       */
      const travada = await lockRestaurantTableForUpdate(
        tx,
        user.tenantId,
        branchId,
        table.id,
      );
      if (!travada) throw new NotFoundException('Mesa não encontrada');

      // O QR anterior morre ANTES de o novo nascer, na mesma transacao: nao
      // existe instante em que a mesa tenha dois QRs validos, e uma falha no
      // insert nao deixa a mesa sem nenhum (a transacao reverte a rotacao).
      const rotacionados = await tx.tableQrToken.updateMany({
        where: {
          tenantId: user.tenantId,
          branchId,
          tableId: table.id,
          active: true,
        },
        data: { active: false, rotatedAt: new Date() },
      });
      const criado = await tx.tableQrToken.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          tableId: table.id,
          tokenHash,
          active: true,
          createdBy: user.sub,
        },
        select: { id: true, createdAt: true },
      });
      await this.audit.createWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        userId: user.sub,
        action: 'storefront.table_qr_issued',
        entity: 'TableQrToken',
        entityId: criado.id,
        metadata: {
          tableId: table.id,
          tokenHash,
          rotated: rotacionados.count > 0,
          rotatedCount: rotacionados.count,
        },
      });
      return { criado, rotated: rotacionados.count > 0 };
    });

    return {
      tableId: table.id,
      tableLabel: tableLabelOf(table),
      // O TOKEN EM CLARO, uma vez. Quem consome imprime e esquece.
      token,
      tokenHash,
      createdAt: resultado.criado.createdAt.toISOString(),
      rotated: resultado.rotated,
      // O fragmento que a folha de impressao anexa ao endereco da loja
      // (`https://<loja>/pedir/<slug>#mesa=<token>`, D28): fragmento e nao
      // query, porque fragmento nao chega ao servidor nem a log nenhum.
      fragment: `#mesa=${token}`,
    };
  }

  /**
   * TODAS as mesas da filial com o estado do QR de cada uma — so HASHES. O
   * token em claro nao e recuperavel: quem perdeu a folha emite de novo (e o
   * QR antigo deixa de valer, que e o comportamento desejado para uma folha
   * perdida).
   */
  async list(user: JwtPayload) {
    const branchId = this.requireBranch(user);
    const [tables, tokens] = await Promise.all([
      this.prisma.restaurantTable.findMany({
        where: { tenantId: user.tenantId, branchId },
        select: { id: true, code: true, name: true, sortOrder: true },
        orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
      }),
      this.prisma.tableQrToken.findMany({
        where: { tenantId: user.tenantId, branchId },
        select: {
          tableId: true,
          tokenHash: true,
          active: true,
          createdAt: true,
          rotatedAt: true,
        },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    // Cruzado em memoria, e nao por `include`: o gate de isolamento deste
    // modulo proibe relacao aninhada (a linha filha escaparia do guard).
    const porMesa = new Map<string, typeof tokens>();
    for (const token of tokens) {
      const lista = porMesa.get(token.tableId) ?? [];
      lista.push(token);
      porMesa.set(token.tableId, lista);
    }

    return {
      tables: tables.map((table) => {
        const historico = porMesa.get(table.id) ?? [];
        const ativo = historico.find((token) => token.active) ?? null;
        return {
          tableId: table.id,
          tableLabel: tableLabelOf(table),
          code: table.code,
          active: ativo
            ? {
                tokenHash: ativo.tokenHash,
                createdAt: ativo.createdAt.toISOString(),
              }
            : null,
          rotatedCount: historico.filter((token) => !token.active).length,
        };
      }),
      activeCount: tables.filter((table) =>
        (porMesa.get(table.id) ?? []).some((token) => token.active),
      ).length,
    };
  }

  private requireBranch(user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException('Selecione uma filial');
    }
    return user.branchId;
  }
}

/** O MESMO rotulo que a loja publica mostra (`resolveTable`). */
function tableLabelOf(table: { code: string; name: string | null }): string {
  return table.name?.trim() || `Mesa ${table.code}`;
}
