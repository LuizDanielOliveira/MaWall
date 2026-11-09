import { joinItemNotes } from './direct-order.service';

/**
 * A NOTA DO ITEM NA COMANDA: recado de quem pediu primeiro, aviso do sistema
 * depois, na mesma coluna (`OrderItem.notes`). A gravacao e a impressao estao
 * provadas contra o banco em `direct-order-item-notes.integration.spec.ts`.
 */
describe('joinItemNotes', () => {
  const DETOUR = 'Praça Bar desligada: veio para Cozinha.';

  it('keeps the operator note alone when there is no system notice', () => {
    expect(joinItemNotes('sem cebola', null)).toBe('sem cebola');
  });

  it('keeps the system notice alone when nobody wrote a note (as before)', () => {
    expect(joinItemNotes(undefined, DETOUR)).toBe(DETOUR);
  });

  it('puts the operator note first and the notice after it', () => {
    expect(joinItemNotes('sem gelo', DETOUR)).toBe(`sem gelo · ${DETOUR}`);
  });

  it('drops empty and blank parts without a dangling separator', () => {
    expect(joinItemNotes('   ', DETOUR)).toBe(DETOUR);
    expect(joinItemNotes('  sem cebola ', '')).toBe('sem cebola');
  });

  it('is null when nothing is left, so the comanda prints no empty "Obs:"', () => {
    expect(joinItemNotes(undefined, null)).toBeNull();
    expect(joinItemNotes('', '  ')).toBeNull();
  });
});
