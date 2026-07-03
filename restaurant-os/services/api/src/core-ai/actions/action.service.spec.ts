import {
  ACTION_CATALOG,
  actionKeyForKind,
  RECOMMENDATION_TTL_MIN,
} from './action.service';

describe('action catalog (Fase 8-C)', () => {
  it('mapeamento determinístico: kind da evidência → ação do catálogo', () => {
    expect(actionKeyForKind('table_payment')).toBe('table.request_bill');
    expect(actionKeyForKind('table_dirty')).toBe('table.mark_clean');
    // Sem ação segura mapeável → null (atender mesa é ato físico do garçom;
    // financeiro fica fora do v1).
    expect(actionKeyForKind('table_service')).toBeNull();
    expect(actionKeyForKind('salon')).toBeNull();
    expect(actionKeyForKind('forecast')).toBeNull();
    expect(actionKeyForKind(undefined)).toBeNull();
  });

  it('toda ação do catálogo declara rótulo e permissão (whitelist completa)', () => {
    for (const [key, entry] of Object.entries(ACTION_CATALOG)) {
      expect(key).toMatch(/^table\./);
      expect(entry.label.length).toBeGreaterThan(0);
      expect(entry.permission.length).toBeGreaterThan(0);
    }
  });

  it('nenhuma ação financeira no v1', () => {
    const keys = Object.keys(ACTION_CATALOG).join(' ');
    expect(keys).not.toContain('payment.register');
    expect(keys).not.toContain('cash');
    expect(keys).not.toContain('close_bill');
  });

  it('TTL curto: recomendação expira antes de virar ordem velha', () => {
    expect(RECOMMENDATION_TTL_MIN).toBeLessThanOrEqual(20);
  });
});
