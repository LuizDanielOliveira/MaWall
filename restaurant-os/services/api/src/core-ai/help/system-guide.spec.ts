import { execFileSync } from 'node:child_process';
import type { HelpPage } from '@restaurant-os/help-catalog';
import { buildSystemGuide, SYSTEM_SCREENS } from './system-guide';

/**
 * O catalogo e ESM e o Jest daqui e CommonJS; a API carrega o catalogo com
 * `import()` nativo, e o teste faz o mesmo num processo Node a parte, contra o
 * catalogo REAL (um catalogo de mentira nao pegaria tela nova sem descricao).
 */
function loadCatalogPages(): HelpPage[] {
  const json = execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      "const { HELP_CATALOG } = await import('@restaurant-os/help-catalog'); process.stdout.write(JSON.stringify(HELP_CATALOG.pages));",
    ],
    { cwd: __dirname, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
  );
  return JSON.parse(json) as HelpPage[];
}

describe('mapa do sistema da Sinapse', () => {
  let pages: HelpPage[];

  beforeAll(() => {
    pages = loadCatalogPages();
  });

  it('toda tela do catalogo que o gestor ou a equipe usa tem nome e proposito', () => {
    const screens = pages
      .filter((page) =>
        page.audiences.some((audience) =>
          ['authenticated', 'waiter', 'kds'].includes(audience),
        ),
      )
      .map((page) => page.pageId)
      .sort();
    // Tela nova no catalogo sem entrada aqui faria a Sinapse explica-la so
    // pelo identificador; tela removida deixaria texto orfao.
    expect(Object.keys(SYSTEM_SCREENS).sort()).toEqual(screens);
  });

  it('detalha a tela da duvida, com acoes e permissao de quem pergunta', () => {
    const guide = buildSystemGuide({
      pages,
      permissions: ['cash_register.view'],
      query: 'como fecho o caixa no fim do dia?',
    });
    const cash = guide.telas.find(
      (screen) => screen.ref === 'help:screen:dashboard.cash',
    );
    expect(cash).toMatchObject({
      tela: 'Caixa',
      caminho: '/app/cash',
      paraQueServe: 'Turnos e conferência',
      voceTemAcesso: true,
    });
    expect(cash).toHaveProperty('acoes');
    const acoes = (cash as { acoes: Array<Record<string, unknown>> }).acoes;
    expect(acoes).toContainEqual({
      acao: 'Encerrar turno',
      voceTemPermissao: false,
      permissaoNecessaria: 'shift.manage',
    });
  });

  it('nao entrega o passo a passo que ainda nao foi revisado', () => {
    const guide = buildSystemGuide({
      pages,
      permissions: [],
      query: 'caixa',
    });
    expect(JSON.stringify(guide)).not.toMatch(/"steps"|"whenToUse"/);
    expect(guide.observacao).toContain('não foi revisado');
  });

  it('sem assunto reconhecido devolve o mapa curto de todas as telas', () => {
    const guide = buildSystemGuide({ pages, permissions: [], query: 'xyz' });
    expect(guide.telas.length).toBe(Object.keys(SYSTEM_SCREENS).length);
    expect(guide.telas.every((screen) => !('acoes' in screen))).toBe(true);
    expect(guide.telas.map((screen) => screen.tela)).toContain(
      'Comando do turno',
    );
  });
});
