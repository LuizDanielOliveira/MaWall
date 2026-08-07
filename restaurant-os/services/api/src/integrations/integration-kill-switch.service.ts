import { ConflictException, Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import {
  loadKillSwitchInput,
  resolveKillSwitch,
  type IntegrationEffectCapability,
  type KillSwitchDecision,
  type KillSwitchReader,
  type KillSwitchScope,
} from './integration-kill-switch';

/**
 * O 409 tipado do kill switch, como funcao NOMEADA.
 *
 * Exportado porque nem todo caminho de requisicao injeta o service: servicos
 * com construtor ja pinado por harness (disputas, Sob Demanda) consultam as
 * funcoes puras com o proprio Prisma e precisam recusar com o MESMO corpo —
 * duas copias do shape divergiriam no primeiro campo novo e o suporte
 * perderia o codigo auditavel.
 */
export function integrationEffectBlocked(
  capability: IntegrationEffectCapability,
  reason: string,
): ConflictException {
  return new ConflictException({
    code: 'INTEGRATION_EFFECT_BLOCKED',
    capability,
    reason,
    message:
      'Esta acao esta bloqueada para a conexao: verifique o status da integracao e a matriz de autoridade (quem manda em que).',
  });
}

/**
 * Porta injetavel do kill switch para os caminhos de REQUISICAO.
 *
 * Os workers (drain de comandos, materializacao) usam as funcoes puras de
 * `integration-kill-switch.ts` direto, porque la a reacao a um bloqueio e
 * "nao fazer nada e preservar o diario". Aqui a reacao e um 409 tipado: um
 * humano clicou "pausar loja" numa conexao que a matriz nao deixa comandar, e
 * ele precisa ouvir o motivo — nao um sucesso de mentira nem um 500.
 */
@Injectable()
export class IntegrationKillSwitchService {
  constructor(private readonly prisma: PrismaService) {}

  /** A decisao, sem julgamento — para quem degrada em vez de recusar. */
  async check(
    scope: KillSwitchScope,
    capability: IntegrationEffectCapability,
    db: KillSwitchReader = this.prisma,
  ): Promise<KillSwitchDecision> {
    return resolveKillSwitch(await loadKillSwitchInput(db, scope), capability);
  }

  /**
   * Recusa com 409 quando a capability esta bloqueada.
   *
   * `reason` no corpo e o codigo auditavel (`kill_switch_connection_paused`,
   * `authority_control_plane_read`...): a tela mostra a mensagem, o suporte
   * investiga pelo codigo.
   */
  async assert(
    scope: KillSwitchScope,
    capability: IntegrationEffectCapability,
    db: KillSwitchReader = this.prisma,
  ): Promise<KillSwitchDecision> {
    const decision = await this.check(scope, capability, db);
    if (!decision.allowed) {
      throw integrationEffectBlocked(capability, decision.reason);
    }
    return decision;
  }
}
