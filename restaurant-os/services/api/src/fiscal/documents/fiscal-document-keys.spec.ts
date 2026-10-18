import { randomUUID } from 'node:crypto';
import {
  fiscalAttemptKey,
  FiscalKeyError,
  focusRefForDocument,
  isFocusRef,
  parseFiscalAttemptKey,
} from './fiscal-document-keys';

describe('chaves do documento fiscal (F2)', () => {
  const conta = '3f2a8c1e-5b7d-4e9f-8a6b-1c2d3e4f5a6b';

  it('a chave da tentativa e por conta, por tipo e por numero', () => {
    expect(
      fiscalAttemptKey({ kind: 'ISSUE', billId: conta, sequence: 1 }),
    ).toBe(`nfce-issue:${conta}:1`);
    expect(
      fiscalAttemptKey({ kind: 'CANCEL', billId: conta, sequence: 12 }),
    ).toBe(`nfce-cancel:${conta}:12`);

    // Mesma entrada, mesma chave (e isso que junta o fechamento e o
    // despacho); qualquer coordenada diferente, chave diferente.
    const outraConta = randomUUID();
    const chaves = new Set([
      fiscalAttemptKey({ kind: 'ISSUE', billId: conta, sequence: 1 }),
      fiscalAttemptKey({ kind: 'ISSUE', billId: conta, sequence: 1 }),
      fiscalAttemptKey({ kind: 'ISSUE', billId: conta, sequence: 2 }),
      fiscalAttemptKey({ kind: 'CANCEL', billId: conta, sequence: 1 }),
      fiscalAttemptKey({ kind: 'ISSUE', billId: outraConta, sequence: 1 }),
    ]);
    expect(chaves.size).toBe(4);
  });

  it('le de volta a chave que escreveu, e recusa a que nao e da casa', () => {
    for (const entrada of [
      { kind: 'ISSUE' as const, billId: conta, sequence: 1 },
      { kind: 'CANCEL' as const, billId: conta, sequence: 100 },
    ]) {
      expect(parseFiscalAttemptKey(fiscalAttemptKey(entrada))).toEqual(entrada);
    }
    for (const estranha of [
      `nfce-issue:${conta}:0`,
      `nfce-issue:${conta}:101`,
      `nfce-issue:${conta}:01`,
      `nfce-refund:${conta}:1`,
      `NFCE-ISSUE:${conta}:1`,
      `nfce-issue:${conta.toUpperCase()}:1`,
      `nfce-issue:conta-qualquer:1`,
      `nfce-issue:${conta}:1:extra`,
    ]) {
      expect({ estranha, lida: parseFiscalAttemptKey(estranha) }).toEqual({
        estranha,
        lida: null,
      });
    }
  });

  it('recusa conta que nao e uuid e numero fora de 1..100', () => {
    expect(() =>
      fiscalAttemptKey({ kind: 'ISSUE', billId: '../conta', sequence: 1 }),
    ).toThrow(FiscalKeyError);
    for (const sequence of [0, 101, 1.5, Number.NaN]) {
      expect(() =>
        fiscalAttemptKey({ kind: 'ISSUE', billId: conta, sequence }),
      ).toThrow(FiscalKeyError);
    }
  });

  it('o ref da Focus nasce do id do documento e cabe na CHECK do banco', () => {
    const id = randomUUID();
    const ref = focusRefForDocument(id);
    expect(ref).toBe(`mw${id.replaceAll('-', '')}`);
    expect(ref).toHaveLength(34);
    expect(isFocusRef(ref)).toBe(true);
    // O formato que `FiscalDocument_shape_check` aceita.
    expect(ref).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    // Dois documentos, dois refs: o ref e unico na conta Focus inteira.
    expect(focusRefForDocument(randomUUID())).not.toBe(ref);
    expect(() => focusRefForDocument('nao-e-uuid')).toThrow(FiscalKeyError);
  });
});
