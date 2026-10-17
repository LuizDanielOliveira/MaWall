import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  canTransitionFiscalDocument,
  DEFAULT_FISCAL_ISSUER_PROVIDER,
  FISCAL_ATTEMPT_KINDS,
  FISCAL_ATTEMPT_STATUSES,
  FISCAL_DOCUMENT_EVENT_TYPES,
  FISCAL_DOCUMENT_STATUSES,
  FISCAL_DOCUMENT_TRANSITIONS,
  FISCAL_ISSUER_PROVIDERS,
  FISCAL_PRESENCE_INDICATORS,
  FISCAL_SEFAZ_ENVIRONMENTS,
  isFiscalDocumentStatus,
  isFiscalIssuerProvider,
  isLiveFiscalDocumentStatus,
  isOpenFiscalDocumentStatus,
  LIVE_FISCAL_ATTEMPT_STATUSES,
  OPEN_FISCAL_DOCUMENT_STATUSES,
  type FiscalDocumentStatus,
} from './fiscal-document.vocabulary';

/**
 * O vocabulario em TypeScript contra o vocabulario que o BANCO aceita: as
 * listas sao lidas da migracao, nao copiadas. Uma situacao nova escrita so
 * num dos lados reprova aqui, antes de virar uma CHECK que recusa o que o
 * servico grava (ou um servico que nao sabe ler o que o banco aceita).
 */
const MIGRATIONS = join(__dirname, '../../../prisma/migrations');
const MIGRATION = readdirSync(MIGRATIONS).find((name) =>
  name.endsWith('_documento_fiscal'),
);
const SQL = readFileSync(
  join(MIGRATIONS, MIGRATION ?? 'ausente', 'migration.sql'),
  'utf8',
);

/** Os valores de `<coluna> IN (...)` dentro do trecho que comeca em `marco`. */
function listaNaMigracao(marco: string, coluna: string): string[] {
  const inicio = SQL.indexOf(marco);
  if (inicio < 0) throw new Error(`Trecho ausente na migracao: ${marco}`);
  const trecho = SQL.slice(inicio);
  const match = new RegExp(`"${coluna}" IN \\(([^)]*)\\)`).exec(trecho);
  if (!match) throw new Error(`Lista de ${coluna} ausente apos ${marco}`);
  return match[1]
    .split(',')
    .map((valor) => valor.trim().replace(/^'|'$/g, ''))
    .filter((valor) => valor !== '');
}

describe('vocabulario do documento fiscal (F2)', () => {
  it('a migracao do documento fiscal existe e e uma so', () => {
    expect(
      readdirSync(MIGRATIONS).filter((name) =>
        name.endsWith('_documento_fiscal'),
      ),
    ).toHaveLength(1);
  });

  it('as situacoes da nota sao as da CHECK, e as abertas as do indice parcial', () => {
    expect(
      listaNaMigracao('"FiscalDocument_status_check" CHECK', 'status'),
    ).toEqual([...FISCAL_DOCUMENT_STATUSES]);
    expect(
      listaNaMigracao('"FiscalDocument_one_open_per_bill"', 'status'),
    ).toEqual([...OPEN_FISCAL_DOCUMENT_STATUSES]);
    // Aberta = viva + a rejeitada a reenviar; nada mais.
    expect(
      OPEN_FISCAL_DOCUMENT_STATUSES.filter(
        (status) => !isLiveFiscalDocumentStatus(status),
      ),
    ).toEqual(['REJECTED']);
    // O diario aceita exatamente as mesmas situacoes nas duas pontas.
    expect(
      listaNaMigracao('"FiscalDocumentEvent_shape_check" CHECK', 'fromStatus'),
    ).toEqual([...FISCAL_DOCUMENT_STATUSES]);
    expect(
      listaNaMigracao('"FiscalDocumentEvent_shape_check" CHECK', 'toStatus'),
    ).toEqual([...FISCAL_DOCUMENT_STATUSES]);
  });

  it('a tentativa, o diario, o ambiente e o indPres sao os do banco', () => {
    expect(
      listaNaMigracao('"FiscalDocumentAttempt_shape_check" CHECK', 'kind'),
    ).toEqual([...FISCAL_ATTEMPT_KINDS]);
    expect(
      listaNaMigracao('"FiscalDocumentAttempt_shape_check" CHECK', 'status'),
    ).toEqual([...FISCAL_ATTEMPT_STATUSES]);
    expect(
      listaNaMigracao('"FiscalDocumentAttempt_one_live_per_bill"', 'status'),
    ).toEqual([...LIVE_FISCAL_ATTEMPT_STATUSES]);
    expect(
      listaNaMigracao('"FiscalDocumentEvent_shape_check" CHECK', 'type'),
    ).toEqual([...FISCAL_DOCUMENT_EVENT_TYPES]);
    expect(
      listaNaMigracao('"FiscalDocument_shape_check" CHECK', 'sefazEnvironment'),
    ).toEqual([...FISCAL_SEFAZ_ENVIRONMENTS]);
    expect(
      listaNaMigracao(
        '"FiscalDocument_shape_check" CHECK',
        'presenceIndicator',
      ).map(Number),
    ).toEqual([...FISCAL_PRESENCE_INDICATORS]);
  });

  it('a maquina de estados so aponta para situacoes que existem', () => {
    for (const [de, paras] of Object.entries(FISCAL_DOCUMENT_TRANSITIONS)) {
      expect(isFiscalDocumentStatus(de)).toBe(true);
      for (const para of paras) {
        expect({ de, para, valida: isFiscalDocumentStatus(para) }).toEqual({
          de,
          para,
          valida: true,
        });
        expect(para).not.toBe(de);
      }
    }
    expect(Object.keys(FISCAL_DOCUMENT_TRANSITIONS).sort()).toEqual(
      [...FISCAL_DOCUMENT_STATUSES].sort(),
    );
  });

  it('cancelada e denegada nao voltam; so a autorizada e cancelada', () => {
    const todas = [...FISCAL_DOCUMENT_STATUSES];
    for (const para of todas) {
      expect(canTransitionFiscalDocument('CANCELLED', para)).toBe(false);
      expect(canTransitionFiscalDocument('DENIED', para)).toBe(false);
    }
    const chegamACancelada = todas.filter((de) =>
      canTransitionFiscalDocument(de, 'CANCELLED'),
    );
    expect(chegamACancelada).toEqual(['AUTHORIZED']);
    // A autorizada nao vira rejeitada nem volta a ser enviada.
    expect(canTransitionFiscalDocument('AUTHORIZED', 'REJECTED')).toBe(false);
    expect(canTransitionFiscalDocument('AUTHORIZED', 'PROCESSING')).toBe(false);
    // A rejeitada so e reenviada (mesmo `ref`) ou descartada.
    expect(FISCAL_DOCUMENT_TRANSITIONS.REJECTED).toEqual([
      'PROCESSING',
      'DISCARDED',
    ]);
  });

  it('um modelo so de reemissao: a rejeitada segura a conta e e reenviada; so denegada, cancelada e descartada liberam', () => {
    const abertas = (lista: readonly FiscalDocumentStatus[]) =>
      lista.filter(isOpenFiscalDocumentStatus);
    // A rejeitada segura a conta (o indice a conta): o reenvio e da MESMA
    // nota, e REJECTED -> PROCESSING nunca colide com outra aberta.
    expect(abertas(['REJECTED', 'DENIED', 'CANCELLED', 'DISCARDED'])).toEqual([
      'REJECTED',
    ]);
    expect(isLiveFiscalDocumentStatus('REJECTED')).toBe(false);
    expect(canTransitionFiscalDocument('REJECTED', 'PROCESSING')).toBe(true);
    // A rejeitada nao vira denegada nem cancelada sem antes ser reenviada:
    // a conta nunca fica com uma recusa "solta" ao lado de uma nota nova.
    expect(canTransitionFiscalDocument('REJECTED', 'DENIED')).toBe(false);
    expect(canTransitionFiscalDocument('REJECTED', 'CANCELLED')).toBe(false);
    // O que libera a conta e terminal: nao volta.
    const liberam = FISCAL_DOCUMENT_STATUSES.filter(
      (status) => !isOpenFiscalDocumentStatus(status),
    );
    expect(liberam).toEqual(['DENIED', 'CANCELLED', 'DISCARDED']);
    for (const de of liberam) {
      expect(FISCAL_DOCUMENT_TRANSITIONS[de]).toEqual([]);
    }
  });

  it('a descartada e a saida da rejeitada abandonada, e de nenhuma outra situacao', () => {
    // So a recusa nao gasta o numero: a nota viva, a autorizada, a denegada e
    // a cancelada nunca sao descartadas.
    const chegamADescartada = FISCAL_DOCUMENT_STATUSES.filter((de) =>
      canTransitionFiscalDocument(de, 'DISCARDED'),
    );
    expect(chegamADescartada).toEqual(['REJECTED']);
    expect(isOpenFiscalDocumentStatus('DISCARDED')).toBe(false);
    expect(isLiveFiscalDocumentStatus('DISCARDED')).toBe(false);
    // O diario tem o evento do descarte (o motivo vai em `detail`).
    expect(FISCAL_DOCUMENT_EVENT_TYPES).toContain('DISCARDED');
  });

  it('o emissor: o banco confere a forma, a lista fechada e so a Focus', () => {
    expect([...FISCAL_ISSUER_PROVIDERS]).toEqual(['FOCUS_NFE']);
    expect(isFiscalIssuerProvider(DEFAULT_FISCAL_ISSUER_PROVIDER)).toBe(true);
    // O provedor morto (31/07/2026) nao e emissor, nem em minusculas.
    expect(isFiscalIssuerProvider('NUVEM_FISCAL')).toBe(false);
    expect(isFiscalIssuerProvider('focus_nfe')).toBe(false);
    // O DEFAULT da coluna e o padrao do servico, e todo emissor da lista
    // passa na forma que a CHECK exige.
    expect(SQL).toContain(
      `"issuerProvider" TEXT NOT NULL DEFAULT '${DEFAULT_FISCAL_ISSUER_PROVIDER}'`,
    );
    const forma = /"issuerProvider" ~ '([^']+)'/.exec(SQL);
    expect(forma?.[1]).toBe('^[A-Z][A-Z0-9_]{2,31}$');
    const regra = new RegExp(forma?.[1] ?? '^$');
    for (const emissor of FISCAL_ISSUER_PROVIDERS) {
      expect({ emissor, aceito: regra.test(emissor) }).toEqual({
        emissor,
        aceito: true,
      });
    }
  });
});
