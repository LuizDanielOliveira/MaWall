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

type Acao = {
  acao: string;
  area?: string;
  voceTemPermissao: boolean;
  permissaoNecessaria: string | null;
};
type Tela = { ref: string; tela: string; acoes?: Acao[]; areas?: string[] };

describe('mapa do sistema da ALI', () => {
  let pages: HelpPage[];

  beforeAll(() => {
    pages = loadCatalogPages();
  });

  const screenOf = (
    guide: ReturnType<typeof buildSystemGuide>,
    pageId: string,
  ) =>
    guide.telas.find((screen) => screen.ref === `help:screen:${pageId}`) as
      Tela | undefined;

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
    const cash = screenOf(guide, 'dashboard.cash');
    expect(cash).toMatchObject({
      tela: 'Caixa',
      caminho: '/app/cash',
      paraQueServe: 'Turnos e conferência',
      voceTemAcesso: true,
    });
    // O botao real da tela e "Fechar turno" (era "Encerrar turno" no
    // catalogo, que nao existia na interface).
    expect(cash?.acoes).toContainEqual({
      acao: 'Fechar turno',
      voceTemPermissao: false,
      permissaoNecessaria: 'shift.manage',
    });
    expect(cash?.acoes?.map((acao) => acao.acao)).toEqual(
      expect.arrayContaining([
        'Abrir caixa',
        'Entrada',
        'Saída',
        'Sangria',
        'Ajuste',
        'Fechar caixa',
        'Abrir turno',
      ]),
    );
  });

  it('"crie um prato novo, uma lasanha" detalha o Cardapio com o cadastro e a ficha', () => {
    const guide = buildSystemGuide({
      pages,
      permissions: ['product.view', 'product.manage', 'inventory.view'],
      query: 'crie um prato novo, uma lasanha',
    });
    const menu = screenOf(guide, 'dashboard.menu');
    expect(menu?.areas).toEqual(
      expect.arrayContaining([
        'Produtos',
        'Ficha técnica',
        'Modificadores',
        'Produção',
        'Vitrine do cliente',
      ]),
    );
    expect(menu?.acoes).toEqual(
      expect.arrayContaining([
        {
          acao: 'Novo produto',
          area: 'Produtos',
          voceTemPermissao: true,
          permissaoNecessaria: 'product.manage',
        },
        {
          acao: 'Salvar ficha',
          area: 'Ficha técnica',
          voceTemPermissao: false,
          permissaoNecessaria: 'inventory.manage',
        },
        expect.objectContaining({ acao: 'Nova categoria' }),
        expect.objectContaining({ acao: 'Pausar' }),
        expect.objectContaining({ acao: 'Disponibilizar' }),
      ]),
    );
  });

  it.each(['divulgação', 'campanha'])(
    'encontra %s no caminho real, com modelos locais e sem prometer publicacao',
    (query) => {
      const guide = buildSystemGuide({
        pages,
        permissions: ['branch.manage', 'product.view'],
        query,
      });
      const marketing = screenOf(guide, 'dashboard.marketing');
      expect(marketing).toMatchObject({
        tela: 'Divulgação',
        caminho: '/app/marketing',
        paraQueServe: 'Do cardápio à sua próxima campanha',
        voceTemAcesso: true,
        permissaoParaAbrir: 'branch.manage e product.view',
      });
      expect(marketing?.acoes).toContainEqual(
        expect.objectContaining({ acao: 'Baixar PNG', voceTemPermissao: true }),
      );
      expect(marketing?.acoes).toContainEqual(
        expect.objectContaining({
          acao: 'Salvar e ver arte',
          voceTemPermissao: true,
        }),
      );
      const detail = SYSTEM_SCREENS['dashboard.marketing'].detalhe;
      expect(detail).toContain('funcionam sem créditos da Sinapse');
      expect(detail).toContain(
        'não publica nem envia mensagens automaticamente',
      );
      expect(detail).toContain('pedidos associados ao link');
      expect(detail).toContain('sem afirmar vendas incrementais');
      expect(detail).toContain('exigem report.view');
    },
  );

  it.each([
    { permissions: [], canOpen: false, canImport: false },
    { permissions: ['branch.manage'], canOpen: false, canImport: false },
    { permissions: ['product.view'], canOpen: false, canImport: false },
    {
      permissions: ['branch.manage', 'product.view'],
      canOpen: true,
      canImport: false,
    },
    {
      permissions: ['branch.manage', 'product.view', 'product.manage'],
      canOpen: true,
      canImport: true,
    },
  ])(
    'Divulgacao respeita acesso e cadastro separados ($permissions)',
    ({ permissions, canOpen, canImport }) => {
      const guide = buildSystemGuide({
        pages,
        permissions,
        query: '',
        screen: 'Divulgação',
      });
      const marketing = screenOf(guide, 'dashboard.marketing');
      expect(marketing).toMatchObject({ voceTemAcesso: canOpen });
      expect(marketing?.acoes).toContainEqual(
        expect.objectContaining({
          acao: 'Baixar PNG',
          voceTemPermissao: canOpen,
          permissaoNecessaria: 'branch.manage e product.view',
        }),
      );
      expect(marketing?.acoes).toContainEqual(
        expect.objectContaining({
          acao: 'Importar cardápio',
          voceTemPermissao: canImport,
          permissaoNecessaria: 'branch.manage e product.view e product.manage',
        }),
      );
    },
  );

  it('a tela pedida pelo nome sai sempre com os botoes, mesmo com outro assunto', () => {
    const guide = buildSystemGuide({
      pages,
      permissions: ['inventory.view'],
      query: 'xyz',
      screen: 'estoque',
    });
    const inventory = screenOf(guide, 'dashboard.inventory');
    expect(inventory?.acoes?.map((acao) => acao.acao)).toEqual(
      expect.arrayContaining([
        'Novo ingrediente',
        'Entrada',
        'Saída',
        'Ajustar',
        'Perda',
        'Novo fornecedor',
        'Novo pedido',
        'Receber compra',
        'Cadastrar ficha',
      ]),
    );
    expect(
      inventory?.acoes?.find((acao) => acao.acao === 'Novo fornecedor'),
    ).toMatchObject({
      area: 'Fornecedores',
      permissaoNecessaria: 'supplier.manage',
    });
  });

  it.each([
    [
      'dashboard.kitchen',
      'Cozinha',
      ['Iniciar preparo', 'Marcar pronto', 'Entregue ao salão'],
    ],
    [
      'dashboard.bar',
      'Bar',
      ['Iniciar preparo', 'Marcar pronto', 'Entregue ao salão'],
    ],
    [
      'dashboard.delivery',
      'Rotas & Entregas',
      ['Atribuir', 'Saiu', 'Otimizar', 'Cadastrar'],
    ],
    [
      'dashboard.customers',
      'Clientes',
      ['Novo cliente', 'Editar', 'Exportar dados'],
    ],
    [
      'dashboard.reservations',
      'Reservas',
      ['Nova reserva', 'Confirmar', 'No-show', 'Chamar cliente'],
    ],
    [
      'dashboard.orders',
      'Pedidos',
      ['Novo pedido', 'Aceitar pedido', 'Cancelar pedido'],
    ],
    [
      'dashboard.floor',
      'Mapa do salão',
      [
        'Abrir mesa',
        'Fechar conta',
        'Registrar pagamento',
        'Marcar como limpa',
      ],
    ],
    [
      'dashboard.settings',
      'Configurações',
      ['Criar usuário', 'Criar cargo', 'Salvar permissões'],
    ],
  ])('%s (%s) traz os botoes reais', (pageId, tela, acoes) => {
    const guide = buildSystemGuide({
      pages,
      permissions: [],
      query: '',
      screen: tela,
    });
    const screen = screenOf(guide, pageId);
    expect(screen?.tela).toBe(tela);
    expect(screen?.acoes?.map((acao) => acao.acao)).toEqual(
      expect.arrayContaining(acoes),
    );
  });

  it('nao entrega o passo a passo que ainda nao foi revisado', () => {
    const guide = buildSystemGuide({
      pages,
      permissions: [],
      query: 'caixa',
    });
    expect(JSON.stringify(guide)).not.toMatch(/"steps"|"whenToUse"/);
    expect(guide.observacao).toContain('não foi revisado');
    // A observacao diz o que o mapa e; nao fala em dado faltando.
    expect(guide.observacao).not.toMatch(/incomplet|estrutural/i);
  });

  it('sem assunto reconhecido devolve o mapa curto de todas as telas', () => {
    const guide = buildSystemGuide({ pages, permissions: [], query: 'xyz' });
    expect(guide.telas.length).toBe(Object.keys(SYSTEM_SCREENS).length);
    expect(guide.telas.every((screen) => !('acoes' in screen))).toBe(true);
    // O guia acompanha o nome atual da assistente no menu.
    expect(guide.telas.map((screen) => screen.tela)).toContain('ALI');
    expect(guide.telas.map((screen) => screen.tela)).not.toContain(
      'Comando do turno',
    );
  });

  it('a tela da ALI explica a conversa e a aba Turno', () => {
    const guide = buildSystemGuide({ pages, permissions: [], query: 'xyz' });
    expect(screenOf(guide, 'dashboard.ai')).toMatchObject({
      tela: 'ALI',
      paraQueServe: 'Pergunte, decida e acompanhe o turno',
      detalhe: expect.stringContaining('aba Turno') as unknown,
    });
  });

  it.each([false, true])(
    'a conta do garçom mantém leitura e separa a permissão de envio ao caixa (%s)',
    (canRequestBill) => {
      const guide = buildSystemGuide({
        pages,
        permissions: [
          'bill.view',
          ...(canRequestBill ? ['bill.request_payment'] : []),
        ],
        query: '',
        screen: 'Conta para o caixa',
      });
      const checkout = screenOf(guide, 'waiter.checkout');
      expect(checkout).toMatchObject({
        tela: 'Conta para o caixa',
        caminho: '/waiter/tables/:tableId/checkout',
        voceTemAcesso: true,
        permissaoParaAbrir: 'bill.view',
        detalhe: expect.stringContaining('sem registrar pagamento') as unknown,
      });
      expect(checkout?.acoes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            permissaoNecessaria: expect.stringContaining(
              'bill.request_payment',
            ) as unknown,
            voceTemPermissao: canRequestBill,
          }),
        ]),
      );
      expect(
        checkout?.acoes?.map((action) => action.acao).join(' '),
      ).not.toMatch(/registrar pagamento|estornar|quitar/i);
      expect(checkout?.acoes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            acao: 'Informar recebimento',
            voceTemPermissao: canRequestBill,
          }),
        ]),
      );
      expect(SYSTEM_SCREENS['waiter.checkout'].detalhe).toContain(
        'declaração pendente de conferência',
      );
      expect(SYSTEM_SCREENS['waiter.checkout'].detalhe).toContain(
        'o saldo oficial só muda após a confirmação do caixa',
      );
      expect(SYSTEM_SCREENS['waiter.checkout'].detalhe).toContain(
        '/app/billing',
      );
      expect(SYSTEM_SCREENS['waiter.checkout'].detalhe).toContain(
        'Depois da conclusão pelo caixa',
      );
    },
  );
});
