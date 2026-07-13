import {
  canReuseDecision,
  evidenceSignatureHash,
  DECISION_REUSE_TTL_MS,
} from './decision-economy';
import type { Evidence } from '../guard/truth-guard';

const ev = (kind: string, ref: string, summary: string): Evidence => ({
  kind,
  ref,
  summary,
});

describe('decision-economy (núcleo puro)', () => {
  it('mesma situação (risco + conjunto de refs) → mesmo hash, mesmo que o texto mude', () => {
    const a = [
      ev('table_service', 'table:1', 'chamando há 8min'),
      ev('load', 'load:b', 'Risco NORMAL: 3 em preparo'),
    ];
    const b = [
      ev('load', 'load:b', 'Risco NORMAL: 4 em preparo'),
      ev('table_service', 'table:1', 'chamando há 12min'),
    ];
    // ordem diferente + minutos/contagens diferentes, mesma estrutura
    expect(evidenceSignatureHash('NORMAL', a)).toBe(
      evidenceSignatureHash('NORMAL', b),
    );
  });

  it('conjunto de sinais diferente → hash diferente', () => {
    const a = [ev('table_service', 'table:1', 'x')];
    const b = [
      ev('table_service', 'table:1', 'x'),
      ev('table_dirty', 'table:2', 'y'),
    ];
    expect(evidenceSignatureHash('NORMAL', a)).not.toBe(
      evidenceSignatureHash('NORMAL', b),
    );
  });

  it('mudança de nível de risco → hash diferente (é outra decisão)', () => {
    const a = [ev('load', 'load:b', 'x')];
    expect(evidenceSignatureHash('NORMAL', a)).not.toBe(
      evidenceSignatureHash('OVERLOAD', a),
    );
  });

  it('reusa decisão anterior com mesmo hash dentro da janela', () => {
    const now = new Date('2026-07-07T20:00:00Z');
    const prev = {
      id: 'd1',
      evidenceHash: 'abc',
      createdAt: new Date(now.getTime() - 60_000),
    };
    expect(canReuseDecision(prev, 'abc', now)).toBe(true);
  });

  it('NÃO reusa se hash mudou, se expirou, ou se não há anterior', () => {
    const now = new Date('2026-07-07T20:00:00Z');
    const same = {
      id: 'd1',
      evidenceHash: 'abc',
      createdAt: new Date(now.getTime() - 60_000),
    };
    expect(canReuseDecision(same, 'xyz', now)).toBe(false); // hash diferente
    const old = {
      id: 'd1',
      evidenceHash: 'abc',
      createdAt: new Date(now.getTime() - DECISION_REUSE_TTL_MS - 1),
    };
    expect(canReuseDecision(old, 'abc', now)).toBe(false); // expirou
    expect(canReuseDecision(null, 'abc', now)).toBe(false); // sem anterior
    expect(canReuseDecision({ id: 'd', createdAt: now }, 'abc', now)).toBe(
      false,
    ); // sem hash gravado
  });
});
