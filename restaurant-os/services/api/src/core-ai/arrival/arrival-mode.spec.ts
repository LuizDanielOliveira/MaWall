import {
  arrivalModeCeiling,
  arrivalModeFromEnv,
  loadArrivalMode,
  resolveArrivalMode,
  type ArrivalMode,
  type ArrivalModeLimit,
} from './arrival-mode';

/**
 * O MODO EM TRES CAMADAS (Entregas V3 8.3, PD6): ambiente x chave do tenant
 * x filial, o efetivo e o menor. A tabela inteira, 3 x 2 x 3 = 18 linhas.
 */
describe('resolveArrivalMode — tabela-verdade das tres camadas', () => {
  const MODES: ArrivalMode[] = ['OFF', 'OBSERVE', 'ASSIST'];
  const expected: Record<string, [ArrivalMode, ArrivalModeLimit]> = {
    // env | tenant | filial -> efetivo, quem limita
    'OFF|false|OFF': ['OFF', 'ENV'],
    'OFF|false|OBSERVE': ['OFF', 'ENV'],
    'OFF|false|ASSIST': ['OFF', 'ENV'],
    'OFF|true|OFF': ['OFF', 'ENV'],
    'OFF|true|OBSERVE': ['OFF', 'ENV'],
    'OFF|true|ASSIST': ['OFF', 'ENV'],
    'OBSERVE|false|OFF': ['OFF', 'BRANCH'],
    'OBSERVE|false|OBSERVE': ['OBSERVE', 'ENV'],
    'OBSERVE|false|ASSIST': ['OBSERVE', 'ENV'],
    'OBSERVE|true|OFF': ['OFF', 'BRANCH'],
    'OBSERVE|true|OBSERVE': ['OBSERVE', 'ENV'],
    'OBSERVE|true|ASSIST': ['OBSERVE', 'ENV'],
    'ASSIST|false|OFF': ['OFF', 'BRANCH'],
    'ASSIST|false|OBSERVE': ['OBSERVE', 'TENANT'],
    'ASSIST|false|ASSIST': ['OBSERVE', 'TENANT'],
    'ASSIST|true|OFF': ['OFF', 'BRANCH'],
    'ASSIST|true|OBSERVE': ['OBSERVE', 'BRANCH'],
    'ASSIST|true|ASSIST': ['ASSIST', null],
  };

  it('as 18 combinacoes', () => {
    let rows = 0;
    for (const env of MODES) {
      for (const tenantAssist of [false, true]) {
        for (const branchMode of MODES) {
          const key = `${env}|${tenantAssist}|${branchMode}`;
          const [mode, limitedBy] = expected[key];
          expect({
            key,
            ...resolveArrivalMode({ env, tenantAssist, branchMode }),
          }).toEqual({ key, mode, limitedBy });
          rows += 1;
        }
      }
    }
    expect(rows).toBe(18);
  });

  it('o teto que a filial pode pedir: ambiente, depois tenant', () => {
    expect(arrivalModeCeiling({ env: 'ASSIST', tenantAssist: true })).toEqual({
      ceiling: 'ASSIST',
      limitedBy: null,
    });
    expect(arrivalModeCeiling({ env: 'ASSIST', tenantAssist: false })).toEqual({
      ceiling: 'OBSERVE',
      limitedBy: 'TENANT',
    });
    expect(arrivalModeCeiling({ env: 'OBSERVE', tenantAssist: true })).toEqual({
      ceiling: 'OBSERVE',
      limitedBy: 'ENV',
    });
    expect(arrivalModeCeiling({ env: 'OFF', tenantAssist: true })).toEqual({
      ceiling: 'OFF',
      limitedBy: 'ENV',
    });
  });

  it('o ambiente: sem caixa e sem espacos; ausente ou ilegivel vale OBSERVE (o comportamento de antes), nunca AUTO', () => {
    expect(arrivalModeFromEnv(undefined)).toBe('OBSERVE');
    expect(arrivalModeFromEnv('')).toBe('OBSERVE');
    expect(arrivalModeFromEnv('AUTO')).toBe('OBSERVE');
    expect(arrivalModeFromEnv(' assist ')).toBe('ASSIST');
    expect(arrivalModeFromEnv('off')).toBe('OFF');
  });

  it('carregador: com o ambiente em OFF nada e lido; senao chave e filial, escopadas', async () => {
    const reads: Array<Record<string, unknown>> = [];
    const prisma = {
      tenantFeatureFlagEvent: {
        findFirst: jest.fn((args: { where: Record<string, unknown> }) => {
          reads.push(args.where);
          return Promise.resolve({ afterEnabled: true });
        }),
      },
      sinapseArrivalBranchConfig: {
        findFirst: jest.fn((args: { where: Record<string, unknown> }) => {
          reads.push(args.where);
          return Promise.resolve({ mode: 'ASSIST' });
        }),
      },
    };
    const off = await loadArrivalMode(prisma as never, 't1', 'b1', 'OFF');
    expect(off).toMatchObject({ mode: 'OFF', limitedBy: 'ENV', config: null });
    expect(reads).toEqual([]);

    const on = await loadArrivalMode(prisma as never, 't1', 'b1', 'ASSIST');
    expect(on).toMatchObject({ mode: 'ASSIST', limitedBy: null });
    expect(reads).toEqual([
      { tenantId: 't1', key: 'SINAPSE_ARRIVAL_ASSIST_ENABLED' },
      { tenantId: 't1', branchId: 'b1' },
    ]);

    // PD6: o ambiente que ja estava em ASSIST cai para OBSERVE enquanto o
    // tenant nao decide (sem evento = false) e a filial nao tem linha.
    const rollout = {
      tenantFeatureFlagEvent: { findFirst: () => Promise.resolve(null) },
      sinapseArrivalBranchConfig: { findFirst: () => Promise.resolve(null) },
    };
    expect(
      await loadArrivalMode(rollout as never, 't1', 'b1', 'ASSIST'),
    ).toMatchObject({ mode: 'OBSERVE', limitedBy: 'TENANT' });
  });
});
