import type { HelpPage } from '@restaurant-os/help-catalog';

/**
 * O MAPA DO SISTEMA PARA A SINAPSE RESPONDER "ONDE FICA" E "COMO FUNCIONA".
 *
 * Usa so a ESTRUTURA do catalogo de ajuda: nome da tela, caminho, areas,
 * acoes e a permissao de cada uma. Tudo isso ja aparece na interface. O passo
 * a passo escrito dos procedimentos fica de fora enquanto nao for revisado por
 * uma pessoa (o mesmo bloqueio da Central de Ajuda, `HELP_CONTENT_OWNER_AND_
 * REVIEW_REQUIRED`); quando um procedimento e revisado, ele chega pela
 * ferramenta `get_reviewed_help`.
 *
 * O "para que serve" de cada tela e o texto do menu (`nav.*.desc` em
 * apps/web/src/i18n/locales/pt-BR.ts), com o nome que o menu mostra.
 */
export const SYSTEM_SCREENS: Readonly<
  Record<
    string,
    Readonly<{
      menu: string;
      paraQueServe: string;
      /** Como a tela se organiza, quando o nome das areas nao basta. */
      detalhe?: string;
    }>
  >
> = {
  'dashboard.overview': {
    menu: 'Visão geral',
    paraQueServe: 'Resumo da operação',
  },
  'dashboard.sell': { menu: 'Vender', paraQueServe: 'Venda rápida, sem mesa' },
  'dashboard.floor': {
    menu: 'Mapa do salão',
    paraQueServe: 'Mesas em tempo real',
  },
  'dashboard.tables': { menu: 'Mesas', paraQueServe: 'Atendimentos e sessões' },
  'dashboard.kitchen': { menu: 'Cozinha', paraQueServe: 'Fila de preparo' },
  'dashboard.bar': { menu: 'Bar', paraQueServe: 'Fila do bar' },
  'dashboard.orders': { menu: 'Pedidos', paraQueServe: 'Pedidos da filial' },
  'dashboard.tudo': {
    menu: 'Tela de Tudo',
    paraQueServe:
      'Pedidos novos, cozinha, prontos, motoboys e mesas numa tela só: aceitar, despachar, trocar motoboy, recolher e cancelar',
  },
  'dashboard.billing': { menu: 'Conta', paraQueServe: 'Fechamento externo' },
  'dashboard.cash': { menu: 'Caixa', paraQueServe: 'Turnos e conferência' },
  'dashboard.menu': {
    menu: 'Cardápio',
    paraQueServe: 'Produtos e disponibilidade',
  },
  'dashboard.inventory': {
    menu: 'Estoque',
    paraQueServe: 'Insumos, compras e custos',
  },
  'dashboard.customers': {
    menu: 'Clientes',
    paraQueServe: 'Histórico e preferências',
  },
  'dashboard.marketing': {
    menu: 'Divulgação',
    paraQueServe: 'Do cardápio à sua próxima campanha',
    detalhe:
      'Crie um kit a partir dos produtos e preços reais do cardápio, revise as condições e escolha textos e arte para baixar. Os modelos e sugestões de composição funcionam sem créditos da Sinapse; o refinamento com IA é opcional. A revisão libera o kit, mas não publica nem envia mensagens automaticamente. Resultados mostram pedidos associados ao link, sem afirmar vendas incrementais, e exigem report.view. Importar cardápio de imagem exige também product.manage e cria produtos inativos após conferência.',
  },
  'dashboard.reservations': {
    menu: 'Reservas',
    paraQueServe: 'Agenda e espera',
  },
  'dashboard.alerts': {
    menu: 'Central operacional',
    paraQueServe: 'Alertas e prioridades',
  },
  'dashboard.reports': {
    menu: 'Relatórios',
    paraQueServe: 'Vendas, caixa e desempenho',
  },
  'dashboard.integrations': {
    menu: 'Integrações',
    paraQueServe: 'PDV, fiscal e qualidade de dados',
  },
  'dashboard.onboarding': {
    menu: 'Implantação',
    paraQueServe: 'Checklist de go-live',
  },
  'dashboard.delivery': {
    menu: 'Rotas & Entregas',
    paraQueServe: 'Mapa vivo + rota da IA',
  },
  // A tela da ALI abre na conversa e oferece a aba "Turno" ao lado.
  'dashboard.ai': {
    menu: 'ALI',
    paraQueServe: 'Pergunte, decida e acompanhe o turno',
    detalhe:
      'Abre na conversa com a ALI. A aba Turno mostra o estado do turno, os próximos 90 minutos, a faixa ao vivo, a prioridade agora, a fila de decisões e os resultados recentes; o menu Painéis abre os demais painéis.',
  },
  'dashboard.settings': {
    menu: 'Configurações',
    paraQueServe: 'Filial e sistema',
  },
  'dashboard.help': {
    menu: 'Central de Ajuda',
    paraQueServe: 'Guias por tela e ação',
  },
  'kds.board': { menu: 'KDS', paraQueServe: 'Fila da cozinha em tela cheia' },
  'waiter.tables': {
    menu: 'Mesas do garçom',
    paraQueServe: 'App do garçom no celular',
  },
  'waiter.table-detail': {
    menu: 'Atendimento da mesa',
    paraQueServe: 'App do garçom no celular',
  },
  'waiter.order': { menu: 'Comanda', paraQueServe: 'App do garçom no celular' },
  'waiter.checkout': {
    menu: 'Conta para o caixa',
    paraQueServe: 'Conferir a conta e acompanhar o atendimento do caixa',
    detalhe:
      'O garçom consulta itens, saldo e pagamentos já registrados. Quem tem permissão para pedir a conta pode encerrar o consumo, enviá-la ao caixa e informar o valor recebido do cliente, com forma de pagamento, observação e referência. Informar recebimento cria uma declaração pendente de conferência, sem registrar pagamento definitivo, quitar a conta ou liberar a mesa; o saldo oficial só muda após a confirmação do caixa. Na tela Conta (/app/billing), o caixa confere o dinheiro ou comprovante, confirma e registra o pagamento vinculado à declaração ou rejeita com motivo. Depois da conclusão pelo caixa, o garçom pode voltar à mesa e encerrar o atendimento.',
  },
  'waiter.priorities': {
    menu: 'Prioridades',
    paraQueServe: 'App do garçom no celular',
  },
};

const GUIDE_AUDIENCES = new Set(['authenticated', 'waiter', 'kds']);
const MAX_DETAILED_SCREENS = 6;

function permits(
  required: readonly string[],
  mode: 'all' | 'any',
  available: ReadonlySet<string>,
): boolean {
  if (required.length === 0) return true;
  return mode === 'any'
    ? required.some((permission) => available.has(permission))
    : required.every((permission) => available.has(permission));
}

function normalize(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Prefixo de 5 letras casa "fecho" com "fechar" e "cadastro" com "cadastrar". */
function stem(token: string): string {
  return token.length > 5 ? token.slice(0, 5) : token;
}

function tokens(value: string): string[] {
  return normalize(value)
    .split(' ')
    .filter((token) => token.length >= 3)
    .map(stem);
}

function screenPath(page: HelpPage): string {
  return (
    page.routePatterns.find((route) => !route.includes(':')) ??
    page.routePatterns[0] ??
    ''
  );
}

export function buildSystemGuide(input: {
  pages: readonly HelpPage[];
  permissions: readonly string[];
  query: string;
  /** A tela que a Sinapse ja sabe que importa: sai sempre detalhada. */
  screen?: string | null;
}) {
  const available = new Set(input.permissions);
  const pages = input.pages.filter((page) =>
    page.audiences.some((audience) => GUIDE_AUDIENCES.has(audience)),
  );
  const queryTokens = new Set(tokens(input.query));
  const wantedScreen = input.screen ? normalize(input.screen) : '';

  const scored = pages.map((page) => {
    const screen = SYSTEM_SCREENS[page.pageId];
    const haystack = [
      page.title['pt-BR'],
      screen?.menu ?? '',
      screen?.paraQueServe ?? '',
      ...page.synonyms['pt-BR'],
      ...page.surfaces.flatMap((surface) => [
        surface.label['pt-BR'],
        ...surface.actions.map((action) => action.label['pt-BR']),
      ]),
    ].join(' ');
    const pageTokens = new Set(tokens(haystack));
    let score = 0;
    for (const token of queryTokens) if (pageTokens.has(token)) score += 1;
    // A tela pedida pelo nome vence qualquer pontuacao: "como crio um prato?"
    // nao tem a palavra "cardapio", e antes o Cardapio podia ficar sem botoes.
    const named =
      Boolean(wantedScreen) &&
      [screen?.menu ?? '', page.title['pt-BR']].some(
        (name) => name && normalize(name) === wantedScreen,
      );
    return { page, screen, score: named ? Number.MAX_SAFE_INTEGER : score };
  });

  const detailed = new Set(
    scored
      .filter((entry) => entry.score > 0)
      .sort(
        (a, b) =>
          b.score - a.score || a.page.pageId.localeCompare(b.page.pageId),
      )
      .slice(0, MAX_DETAILED_SCREENS)
      .map((entry) => entry.page.pageId),
  );

  return {
    ref: 'help:system-map',
    // A observacao NAO e aviso de dado faltando (nao vale "dados incompletos"):
    // diz o que o mapa e e como usar os nomes dele.
    observacao:
      'Mapa das telas como aparecem na interface: nome, caminho, áreas, botões e a permissão de cada um. Explique o caminho com estes nomes. O passo a passo escrito da Central de Ajuda ainda não foi revisado por uma pessoa e não está incluído.',
    telas: scored.map(({ page, screen }) => {
      const base = {
        ref: `help:screen:${page.pageId}`,
        tela: screen?.menu ?? page.title['pt-BR'],
        caminho: screenPath(page),
        paraQueServe: screen?.paraQueServe ?? null,
        ...(screen?.detalhe ? { detalhe: screen.detalhe } : {}),
        voceTemAcesso: permits(
          page.requiredPermissions,
          page.permissionMode,
          available,
        ),
      };
      if (!detailed.has(page.pageId)) return base;
      const isMain = (label: string) =>
        label === base.tela || label === page.title['pt-BR'];
      const areas = page.surfaces
        .map((surface) => surface.label['pt-BR'])
        .filter((label) => !isMain(label));
      return {
        ...base,
        areas,
        acoes: page.surfaces.flatMap((surface) =>
          surface.actions.map((action) => ({
            acao: action.label['pt-BR'],
            // Onde o botao fica (aba ou painel); ausente = na propria tela.
            ...(isMain(surface.label['pt-BR'])
              ? {}
              : { area: surface.label['pt-BR'] }),
            voceTemPermissao: permits(
              action.requiredPermissions,
              action.permissionMode,
              available,
            ),
            permissaoNecessaria:
              action.requiredPermissions.length > 0
                ? action.requiredPermissions.join(
                    action.permissionMode === 'any' ? ' ou ' : ' e ',
                  )
                : null,
          })),
        ),
        permissaoParaAbrir:
          page.requiredPermissions.length > 0
            ? page.requiredPermissions.join(
                page.permissionMode === 'any' ? ' ou ' : ' e ',
              )
            : null,
      };
    }),
  };
}
