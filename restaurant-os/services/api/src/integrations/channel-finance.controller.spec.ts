import { NotFoundException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import {
  ReleaseCapabilityGuard,
  REQUIRED_RELEASE_CAPABILITY,
} from '../config/release-capability.guard';
import { handlerOf } from '../testing/controller-metadata';
import { ChannelFinanceController } from './channel-finance.controller';

/**
 * O DEFEITO QUE ESTE SPEC PRENDE (29/08/2026).
 *
 * `@RequireReleaseCapability('INTEGRATION_WRITES_ENABLED')` estava na CLASSE, e
 * a capability nasce `false` — ela exige `INTEGRATION_WRITES_ENABLED=true` E
 * `INTEGRATION_SYNC_ENABLED='true'` (`config/release-capabilities.ts`). Efeito:
 * os OITO GETs de relatorio financeiro respondiam 404 em qualquer ambiente sem
 * escrita de integracao ligada. Bloqueante da homologacao do modulo Financial,
 * que e demonstrada PELA TELA — e a tela e leitura.
 *
 * As provas abaixo sao de COMPORTAMENTO: rodam o guard de verdade contra o
 * handler de verdade, com um ConfigService que responde o ambiente. Um teste de
 * metadado ("o decorator esta no metodo X") passaria mesmo com o guard preso na
 * classe, que e exatamente o caso que produziu o 404.
 */

/** Ambiente onde a escrita de integracao esta DESLIGADA (o default do repo). */
const ESCRITA_DESLIGADA: Record<string, unknown> = {};

/** O unico par que liga `INTEGRATION_WRITES_ENABLED` (as duas chaves contam). */
const ESCRITA_LIGADA: Record<string, unknown> = {
  INTEGRATION_WRITES_ENABLED: 'true',
  INTEGRATION_SYNC_ENABLED: 'true',
};

function guardWith(env: Record<string, unknown>) {
  const config = { get: (key: string) => env[key] };
  return new ReleaseCapabilityGuard(config as never, new Reflector());
}

function contextFor(method: keyof ChannelFinanceController): ExecutionContext {
  return {
    getHandler: () => handlerOf(ChannelFinanceController.prototype, method),
    getClass: () => ChannelFinanceController,
  } as unknown as ExecutionContext;
}

/** Guards que o Nest aplicaria a esta rota: os da classe + os do metodo. */
function guardChain(method: keyof ChannelFinanceController): unknown[] {
  const classe =
    (Reflect.getMetadata(
      GUARDS_METADATA,
      ChannelFinanceController,
    ) as unknown[]) ?? [];
  const metodo =
    (Reflect.getMetadata(
      GUARDS_METADATA,
      handlerOf(ChannelFinanceController.prototype, method),
    ) as unknown[]) ?? [];
  return [...classe, ...metodo];
}

const LEITURAS = [
  'sales',
  'events',
  'settlements',
  'anticipations',
  'reconciliation',
  'listOnDemand',
  'onDemandStatus',
  'exportSales',
] as const;

describe('ChannelFinanceController — leitura financeira sem a trava de escrita', () => {
  it.each(LEITURAS)(
    '%s nao passa pelo ReleaseCapabilityGuard: a leitura existe com a escrita desligada',
    (method) => {
      expect(guardChain(method)).not.toContain(ReleaseCapabilityGuard);
      // E nao sobrou a exigencia orfa em lugar nenhum da rota: com metadado e
      // sem guard, uma reintroducao do guard na classe voltaria a 404.
      expect(
        new Reflector().getAllAndOverride(REQUIRED_RELEASE_CAPABILITY, [
          handlerOf(ChannelFinanceController.prototype, method),
          ChannelFinanceController,
        ]),
      ).toBeUndefined();
    },
  );

  it('sao OITO leituras — o painel inteiro, nao uma amostra', () => {
    expect(LEITURAS).toHaveLength(8);
  });
});

describe('ChannelFinanceController — a ESCRITA continua trancada', () => {
  const ESCRITA = 'requestOnDemand' as const;

  it('o POST de conciliacao sob demanda passa pelo guard', () => {
    expect(guardChain(ESCRITA)).toContain(ReleaseCapabilityGuard);
  });

  it('com a escrita DESLIGADA o POST e recusado (404, nao 403)', () => {
    // 404 de proposito: a resposta nao revela que o recurso existe e esta
    // apenas desligado neste candidato.
    expect(() =>
      guardWith(ESCRITA_DESLIGADA).canActivate(contextFor(ESCRITA)),
    ).toThrow(NotFoundException);
  });

  it('com a escrita LIGADA o POST passa', () => {
    expect(guardWith(ESCRITA_LIGADA).canActivate(contextFor(ESCRITA))).toBe(
      true,
    );
  });

  it('as DUAS chaves contam: writes sem sync nao liga a capability', () => {
    expect(() =>
      guardWith({ INTEGRATION_WRITES_ENABLED: 'true' }).canActivate(
        contextFor(ESCRITA),
      ),
    ).toThrow(NotFoundException);
  });
});

describe('a armadilha de mover SO o decorator', () => {
  it('o guard falha FECHADO: rota sob ele sem exigencia declarada vira 404', () => {
    // Por que o guard teve de sair da classe junto com o decorator. Se tivesse
    // ficado, os GETs cairiam aqui: `canActivate` sem requirement lanca
    // NotFoundException mesmo com a capability LIGADA — os relatorios teriam
    // trocado um 404 por outro, e o spec do POST continuaria verde.
    const semExigencia = {
      getHandler: () => handlerOf(ChannelFinanceController.prototype, 'sales'),
      getClass: () => ChannelFinanceController,
    } as unknown as ExecutionContext;
    expect(() => guardWith(ESCRITA_LIGADA).canActivate(semExigencia)).toThrow(
      NotFoundException,
    );
  });
});
