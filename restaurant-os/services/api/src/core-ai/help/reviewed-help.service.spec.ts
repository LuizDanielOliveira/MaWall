import type { HelpPage } from '@restaurant-os/help-catalog';
import { selectReviewedHelp } from './reviewed-help.service';

function page(overrides: Partial<HelpPage> = {}): HelpPage {
  return {
    pageId: 'cash',
    routePatterns: ['/cash'],
    title: { 'pt-BR': 'Caixa', 'en-US': 'Register' },
    summary: { 'pt-BR': 'Operar caixa', 'en-US': 'Operate register' },
    audiences: ['authenticated'],
    requiredPermissions: ['cash_register.manage'],
    permissionMode: 'all',
    requiredFlags: ['HELP_CENTER_ENABLED'],
    surfaces: [],
    procedures: [
      {
        procedureId: 'cash.open-shift',
        title: { 'pt-BR': 'Abrir caixa', 'en-US': 'Open register' },
        whenToUse: { 'pt-BR': 'Inicio do turno', 'en-US': 'Shift start' },
        preconditions: [],
        steps: [
          {
            action: { 'pt-BR': 'Clique em abrir', 'en-US': 'Click open' },
            expect: { 'pt-BR': 'Turno aberto', 'en-US': 'Shift open' },
          },
        ],
        outcome: { 'pt-BR': 'Aberto', 'en-US': 'Open' },
        troubleshooting: [],
        requiredPermissions: ['cash_register.manage'],
        permissionMode: 'all',
        surfaceIds: ['cash.main'],
        contentStatus: 'REVIEWED',
      },
    ],
    states: [],
    synonyms: { 'pt-BR': [], 'en-US': [] },
    relatedPageIds: [],
    contentStatus: 'REVIEWED',
    owner: 'operations',
    reviewedAt: '2026-08-13',
    releaseSha: 'release-1',
    ...overrides,
  };
}

describe('reviewed help retrieval', () => {
  it('returns only reviewed content with permission and stable step refs', () => {
    const unreviewed = page({
      pageId: 'draft',
      contentStatus: 'STRUCTURAL_ONLY',
    });
    const result = selectReviewedHelp({
      query: 'abrir caixa',
      permissions: ['cash_register.manage'],
      releaseSha: 'release-1',
      pages: [unreviewed, page()],
    });

    expect(result).toHaveLength(1);
    expect(result[0].steps[0].ref).toMatch(
      /^help:release-1:[a-f0-9]{16}:cash.open-shift:1$/,
    );
    expect(result[0].requiredPermissions).toEqual(['cash_register.manage']);
    expect(result[0].provenance).toMatchObject({
      kind: 'product_help',
      releaseSha: 'release-1',
      reviewedAt: '2026-08-13',
    });
  });

  it('fails closed without the procedure permission', () => {
    const pageWithStricterProcedure = page({
      requiredPermissions: ['report.view'],
    });
    expect(
      selectReviewedHelp({
        query: 'abrir caixa',
        permissions: ['report.view'],
        releaseSha: 'release-1',
        pages: [pageWithStricterProcedure],
      }),
    ).toEqual([]);
  });

  it.each([
    '',
    'como eu faço isso',
    'a',
    'satélite orbital',
    'abrir satélite',
    'aix',
  ])('abstains from unsupported query %s', (query) => {
    expect(
      selectReviewedHelp({
        query,
        permissions: ['cash_register.manage'],
        releaseSha: 'release-1',
        pages: [page()],
      }),
    ).toEqual([]);
  });

  it.each([
    'Como faço para abrir o caixa?',
    'abrir CAIXÁ',
    'abri caix',
    'início do turno',
  ])('retrieves meaningful Portuguese query %s', (query) => {
    expect(
      selectReviewedHelp({
        query,
        permissions: ['cash_register.manage'],
        releaseSha: 'release-1',
        pages: [page()],
      }),
    ).toHaveLength(1);
  });

  it('retains granted any-of witnesses and changes refs when content changes without a release update', () => {
    const source = page({
      requiredPermissions: ['report.view', 'cash_register.manage'],
      permissionMode: 'any',
    });
    const input = {
      query: 'abrir caixa',
      permissions: ['cash_register.manage'],
      releaseSha: 'release-1',
      pages: [source],
    };
    const original = selectReviewedHelp(input)[0];
    expect(original.requiredPermissions).toEqual(['cash_register.manage']);
    const changed = {
      ...source,
      procedures: source.procedures.map((procedure) => ({
        ...procedure,
        steps: [
          {
            ...procedure.steps[0],
            action: {
              'pt-BR': 'Abra pelo novo menu',
              'en-US': 'Open via the new menu',
            },
          },
        ],
      })),
    };
    expect(
      selectReviewedHelp({ ...input, pages: [changed] })[0].steps[0].ref,
    ).not.toEqual(original.steps[0].ref);
    expect(
      selectReviewedHelp({ ...input, pages: [page({ reviewedAt: null })] }),
    ).toEqual([]);
  });
});
