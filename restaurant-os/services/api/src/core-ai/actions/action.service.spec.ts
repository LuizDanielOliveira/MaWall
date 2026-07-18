import {
  ACTION_CATALOG,
  actionKeyForKind,
  RECOMMENDATION_TTL_MIN,
} from './action.service';

describe('action catalog (Fase 8-C)', () => {
  it('mapeamento determinístico: kind da evidência → ação do catálogo', () => {
    expect(actionKeyForKind('table_payment')).toBe('table.request_bill');
    expect(actionKeyForKind('table_dirty')).toBe('table.mark_clean');
    expect(actionKeyForKind('deadline_breach')).toBe(
      'kitchen.prioritize_ticket',
    );
    expect(actionKeyForKind('menu')).toBe('menu.pause_item');
    expect(actionKeyForKind('stock')).toBe('inventory.create_purchase_draft');
    // Sem ação segura mapeável → null (atender mesa é ato físico do garçom;
    // financeiro fica fora do catálogo).
    expect(actionKeyForKind('table_service')).toBeNull();
    expect(actionKeyForKind('salon')).toBeNull();
    expect(actionKeyForKind('forecast')).toBeNull();
    expect(actionKeyForKind(undefined)).toBeNull();
  });

  it('toda ação do catálogo declara rótulo e permissão (whitelist completa)', () => {
    // Domínios permitidos do catálogo v2 — fechado por construção.
    const allowed = /^(table|kitchen|menu|inventory)\./;
    for (const [key, entry] of Object.entries(ACTION_CATALOG)) {
      expect(key).toMatch(allowed);
      expect(entry.label.length).toBeGreaterThan(0);
      expect(entry.permission.length).toBeGreaterThan(0);
    }
  });

  it('nenhuma ação financeira no catálogo', () => {
    const keys = Object.keys(ACTION_CATALOG).join(' ');
    expect(keys).not.toContain('payment.register');
    expect(keys).not.toContain('cash');
    expect(keys).not.toContain('close_bill');
  });

  it('compra 1-clique nasce como RASCUNHO (nunca compromete dinheiro sozinha)', () => {
    expect(ACTION_CATALOG['inventory.create_purchase_draft'].label).toContain(
      'rascunho',
    );
    expect(ACTION_CATALOG['inventory.create_purchase_draft'].permission).toBe(
      'inventory.manage',
    );
  });

  it('TTL curto: recomendação expira antes de virar ordem velha', () => {
    expect(RECOMMENDATION_TTL_MIN).toBeLessThanOrEqual(20);
  });
});
