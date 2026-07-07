import { buildDeliberation, type DeliberationInput } from './council.service';

const base: DeliberationInput = {
  riskLevel: 'NORMAL',
  topSignals: [],
  deviationPct: null,
  forecast: null,
  proposals: [],
  resolutionByKind: {},
  acceptanceRate: null,
  autopilotEnabled: [],
  anomalies: [],
};

describe('buildDeliberation (Conselho da Sinapse — deliberação pura)', () => {
  it('sempre tem os agentes deliberando em ordem: observa→...→decide', () => {
    const d = buildDeliberation(base);
    const acts = d.steps.map((s) => s.act);
    expect(acts[0]).toBe('observa');
    expect(acts).toContain('contextualiza');
    expect(acts).toContain('antecipa');
    expect(acts).toContain('protege');
    expect(acts[acts.length - 1]).toBe('decide');
  });

  it('o AUDITOR questiona o Estrategista com dados reais e REORDENA as propostas', () => {
    const d = buildDeliberation({
      ...base,
      topSignals: [
        { ref: 'table:a', kind: 'table_dirty', summary: 'Mesa 1 suja' },
        { ref: 'table:b', kind: 'table_service', summary: 'Mesa 2 chamando' },
      ],
      proposals: [
        // serviço (mal resolvido) proposto primeiro
        {
          text: 'Atenda a Mesa 2',
          refs: ['table:b'],
          kind: 'table',
          severity: 'warning',
        },
        // limpeza (bem resolvida) proposta depois
        {
          text: 'Libere a Mesa 1',
          refs: ['table:a'],
          kind: 'table',
          severity: 'warning',
        },
      ],
      resolutionByKind: { table: { rate: 0.9, observed: 10 } },
      acceptanceRate: 0.8,
    });
    const auditor = d.steps.find((s) => s.agentKey === 'auditor');
    expect(auditor).toBeDefined();
    expect(auditor!.addressed).toBe('estrategista');
    // com alta resolução de 'table', o Auditor apoia e a conclusão sai fundamentada
    expect(auditor!.text.toLowerCase()).toContain('apoio');
    expect(d.conclusion).toContain('Decisão do conselho');
  });

  it('o GUARDIÃO sinaliza anomalia de dado (não inventa, protege)', () => {
    const d = buildDeliberation({
      ...base,
      anomalies: ['Mesa 8 aguardando há mais de 8 dias'],
      topSignals: [
        {
          ref: 'table:x',
          kind: 'table_payment',
          summary: 'Mesa 8 aguardando há mais de 8 dias',
        },
      ],
      proposals: [
        {
          text: 'Feche a Mesa 8',
          refs: ['table:x'],
          kind: 'table',
          severity: 'warning',
        },
      ],
    });
    const guard = d.steps.find((s) => s.agentKey === 'guardiao');
    expect(guard!.text.toLowerCase()).toContain('anomalia');
  });

  it('o ORÁCULO antecipa lotação quando há previsão de aperto', () => {
    const d = buildDeliberation({
      ...base,
      forecast: { fillsInMin: 40, freeingBeforeFill: 3 },
    });
    const oraculo = d.steps.find((s) => s.agentKey === 'oraculo');
    expect(oraculo!.text).toContain('40min');
  });

  it('o PILOTO só oferece auto-execução do que o gestor liberou', () => {
    const withTable = {
      ...base,
      topSignals: [
        { ref: 'table:a', kind: 'table_dirty', summary: 'Mesa 1 suja' },
      ],
      proposals: [
        {
          text: 'Libere a Mesa 1',
          refs: ['table:a'],
          kind: 'table',
          severity: 'info' as const,
        },
      ],
    };
    const off = buildDeliberation(withTable);
    const on = buildDeliberation({
      ...withTable,
      autopilotEnabled: ['table.mark_clean'],
    });
    const pilotoOff = off.steps.find((s) => s.agentKey === 'piloto')!;
    const pilotoOn = on.steps.find((s) => s.agentKey === 'piloto')!;
    expect(pilotoOff.text.toLowerCase()).toContain('me libere');
    expect(pilotoOn.text.toLowerCase()).toContain('sozinho');
  });
});
