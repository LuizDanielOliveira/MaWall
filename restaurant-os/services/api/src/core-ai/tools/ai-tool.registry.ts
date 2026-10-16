import { CLARIFICATION_TOOL } from '../chat/chat-clarification';
import { CALCULATE_TOOL } from '../chat/chat-calculate';
import { FINANCIAL_ANALYSIS_TOOL } from '../chat/financial-analysis';
import type {
  AiJsonSchema,
  AiToolDefinition,
} from '../providers/ai-provider.port';
import { FINANCE_PERIODS } from '../chat/business-read-model';
import { CHART_GROUPINGS, CHART_METRICS } from '../chat/chart-read-model';
import { RECIPE_UNITS } from '../chat-actions/chat-action-drafts';
import { AI_EDITABLE_SETTINGS } from '../chat-actions/settings-catalog';

export interface AiToolPolicy {
  definition: AiToolDefinition;
  permissions: readonly string[];
  owner: 'core-ai';
  timeoutMs: number;
  /**
   * `prepares_write`: a ferramenta so GRAVA UM RASCUNHO de acao; o efeito so
   * acontece quando uma pessoa confirma (AI_MODE=confirm). Nenhuma ferramenta
   * do chat escreve no restaurante.
   */
  risk: 'read_only' | 'prepares_write';
}

const emptyParameters = () => ({
  type: 'object' as const,
  properties: {},
  required: [],
  additionalProperties: false,
});

/**
 * O cadastro de prato novo com a ficha tecnica: o MESMO formato serve para
 * preparar a acao (`prepare_create_dish`) e para a previa que nao grava nada
 * (`plan_dish`), e o servidor valida os dois pelo mesmo motor.
 */
const CREATE_DISH_PARAMETERS: AiJsonSchema = {
  type: 'object',
  properties: {
    name: { type: 'string', description: 'Nome do prato.' },
    priceReais: {
      type: ['number', 'null'],
      description:
        'Preço de venda em reais (ex.: 49.9); null se a pessoa ainda não disse.',
    },
    category: {
      type: ['string', 'null'],
      description: 'Nome da categoria do cardápio.',
    },
    createCategoryIfMissing: {
      type: 'boolean',
      description: 'true só se a pessoa pediu uma categoria nova.',
    },
    station: {
      type: ['string', 'null'],
      description:
        'Praça de produção (ex.: Cozinha); null deixa o servidor escolher se houver só uma.',
    },
    description: { type: ['string', 'null'] },
    preparationTimeMinutes: { type: ['number', 'null'] },
    ingredients: {
      type: 'array',
      description:
        'Ficha técnica por UMA porção vendida. Insumo que já está no estoque vai pelo nome, com newIngredient null; insumo que não existe vai com newIngredient preenchido com o que a pessoa disse.',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          quantity: {
            type: 'number',
            description: 'Quanto vai em uma porção, na unidade abaixo.',
          },
          unit: { type: 'string', enum: [...RECIPE_UNITS] },
          newIngredient: {
            type: ['object', 'null'],
            description:
              'Só para insumo que NÃO existe no estoque: o cadastro dele. Não invente custo nem estoque; pergunte.',
            properties: {
              unit: {
                type: 'string',
                enum: [...RECIPE_UNITS],
                description:
                  'Unidade em que o estoque controla o insumo (como ele é comprado).',
              },
              costPerUnitReais: {
                type: ['number', 'null'],
                description: 'Custo por unidade de controle, em reais.',
              },
              packageQuantity: {
                type: ['number', 'null'],
                description:
                  'Se a pessoa deu o preço do pacote: o tamanho do pacote.',
              },
              packageUnit: {
                type: ['string', 'null'],
                enum: [...RECIPE_UNITS],
              },
              packagePriceReais: { type: ['number', 'null'] },
              currentStock: {
                type: ['number', 'null'],
                description:
                  'Quanto há agora, na unidade de controle; null se a pessoa não disse.',
              },
              minimumStock: {
                type: ['number', 'null'],
                description:
                  'Estoque mínimo para alerta, na unidade de controle.',
              },
            },
            required: [
              'unit',
              'costPerUnitReais',
              'packageQuantity',
              'packageUnit',
              'packagePriceReais',
              'currentStock',
              'minimumStock',
            ],
            additionalProperties: false,
          },
        },
        required: ['name', 'quantity', 'unit', 'newIngredient'],
        additionalProperties: false,
      },
    },
  },
  required: [
    'name',
    'priceReais',
    'category',
    'createCategoryIfMissing',
    'station',
    'description',
    'preparationTimeMinutes',
    'ingredients',
  ],
  additionalProperties: false,
};

export const AI_CHAT_TOOL_CATALOG: readonly AiToolPolicy[] = [
  {
    definition: CLARIFICATION_TOOL,
    permissions: ['report.view'],
    owner: 'core-ai',
    timeoutMs: 5_000,
    risk: 'read_only',
  },
  {
    definition: CALCULATE_TOOL,
    permissions: ['report.view'],
    owner: 'core-ai',
    timeoutMs: 5_000,
    risk: 'read_only',
  },
  {
    definition: FINANCIAL_ANALYSIS_TOOL,
    permissions: ['report.view'],
    owner: 'core-ai',
    timeoutMs: 5_000,
    risk: 'read_only',
  },
  {
    definition: {
      name: 'propose_memory',
      description:
        'Proponha lembrar uma meta, regra ou preferência do restaurante. Só mostra cartão; salvar exige clique humano. Nunca inclua dados pessoais.',
      strict: true,
      parameters: {
        type: 'object',
        properties: {
          texto: { type: 'string' },
          escopo: { type: 'string', enum: ['BRANCH', 'TENANT'] },
        },
        required: ['texto', 'escopo'],
        additionalProperties: false,
      },
    },
    permissions: ['report.view'],
    owner: 'core-ai',
    timeoutMs: 5_000,
    risk: 'read_only',
  },
  {
    definition: {
      name: 'get_attachment',
      description:
        'Recupere a extração redigida de um anexo doc:N desta conversa. Arquivos e nomes não ficam guardados.',
      strict: true,
      parameters: {
        type: 'object',
        properties: { ref: { type: 'string' } },
        required: ['ref'],
        additionalProperties: false,
      },
    },
    permissions: ['report.view', 'settings.manage'],
    owner: 'core-ai',
    timeoutMs: 5_000,
    risk: 'read_only',
  },
  {
    definition: {
      name: 'get_current_situation',
      description:
        'Situação operacional agora: risco e evidências rastreáveis do salão e da produção.',
      parameters: emptyParameters(),
      strict: true,
    },
    permissions: ['report.view'],
    owner: 'core-ai',
    timeoutMs: 5_000,
    risk: 'read_only',
  },
  {
    definition: {
      name: 'get_forecast',
      description:
        'Previsão de ocupação das próximas duas horas e acurácia medida.',
      parameters: emptyParameters(),
      strict: true,
    },
    permissions: ['report.view'],
    owner: 'core-ai',
    timeoutMs: 5_000,
    risk: 'read_only',
  },
  {
    definition: {
      name: 'get_operating_profile',
      description: 'Perfil operacional aprendido do histórico da filial.',
      parameters: emptyParameters(),
      strict: true,
    },
    permissions: ['report.view'],
    owner: 'core-ai',
    timeoutMs: 5_000,
    risk: 'read_only',
  },
  {
    definition: {
      name: 'get_ai_performance',
      description: 'Desempenho medido das recomendações da ALI.',
      parameters: emptyParameters(),
      strict: true,
    },
    permissions: ['report.view'],
    owner: 'core-ai',
    timeoutMs: 5_000,
    risk: 'read_only',
  },
  {
    definition: {
      name: 'get_pending_actions',
      description: 'Recomendações pendentes que o gestor pode confirmar.',
      parameters: emptyParameters(),
      strict: true,
    },
    permissions: ['report.view'],
    owner: 'core-ai',
    timeoutMs: 5_000,
    risk: 'read_only',
  },
  {
    definition: {
      name: 'get_reviewed_help',
      description:
        'Procedimentos operacionais revisados, filtrados por permissao e feature flag.',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Tarefa ou duvida operacional.',
          },
        },
        required: ['query'],
        additionalProperties: false,
      },
      strict: true,
    },
    permissions: ['report.view'],
    owner: 'core-ai',
    timeoutMs: 5_000,
    risk: 'read_only',
  },
  {
    definition: {
      name: 'get_menu',
      description:
        'Cardápio ativo: preço, custo, margem e engenharia de menu, com o total real de pratos. Com "produto", traz os pratos com esse nome e a ficha técnica de cada um (insumo, quantidade por porção e custo; só para quem vê o estoque).',
      parameters: {
        type: 'object',
        properties: {
          produto: {
            type: 'string',
            description:
              'Parte do nome do prato (ex.: "lasanha"), sem acento ou caixa; vazio ("") traz o cardápio inteiro.',
          },
        },
        required: ['produto'],
        additionalProperties: false,
      },
      strict: true,
    },
    permissions: ['product.view'],
    owner: 'core-ai',
    timeoutMs: 8_000,
    risk: 'read_only',
  },
  {
    definition: {
      name: 'get_sales',
      description:
        'Vendas por produto (quantidade e valor, o que mais vende e o que não vendeu nada): nos últimos N dias (até 90) ou num intervalo por data (até 366 dias).',
      parameters: {
        type: 'object',
        properties: {
          days: {
            type: ['number', 'null'],
            description:
              'Janela em dias até hoje; null usa trinta dias. Ignorado quando "de" vem preenchido.',
          },
          de: {
            type: 'string',
            description:
              'Início do intervalo, AAAA-MM-DD no fuso da filial; vazio ("") usa "days".',
          },
          ate: {
            type: 'string',
            description:
              'Fim do intervalo, AAAA-MM-DD, inclusive; vazio ("") é hoje.',
          },
        },
        required: ['days', 'de', 'ate'],
        additionalProperties: false,
      },
      strict: true,
    },
    permissions: ['report.view', 'product.view'],
    owner: 'core-ai',
    timeoutMs: 8_000,
    risk: 'read_only',
  },
  {
    definition: {
      name: 'get_inventory',
      description:
        'Estoque: saldo, mínimo, custo médio e valor parado de cada insumo, o valor total em estoque, o risco de ruptura e o resumo das compras (pedidos em aberto, próxima entrega, recebidas nos últimos 30 dias).',
      parameters: emptyParameters(),
      strict: true,
    },
    permissions: ['inventory.view'],
    owner: 'core-ai',
    timeoutMs: 8_000,
    risk: 'read_only',
  },
  {
    definition: {
      name: 'get_learned_patterns',
      description: 'Associações observacionais encontradas no histórico.',
      parameters: emptyParameters(),
      strict: true,
    },
    permissions: ['report.view'],
    owner: 'core-ai',
    timeoutMs: 5_000,
    risk: 'read_only',
  },
  {
    definition: {
      name: 'get_ai_impact',
      description: 'Impacto realizado e medido da ALI.',
      parameters: emptyParameters(),
      strict: true,
    },
    permissions: ['report.view'],
    owner: 'core-ai',
    timeoutMs: 5_000,
    risk: 'read_only',
  },
  {
    definition: {
      name: 'get_what_works',
      description: 'Crédito medido por tipo e contexto de recomendação.',
      parameters: emptyParameters(),
      strict: true,
    },
    permissions: ['report.view'],
    owner: 'core-ai',
    timeoutMs: 5_000,
    risk: 'read_only',
  },
  {
    definition: {
      name: 'get_delivery_ops',
      description:
        'Estado atual, atrasos, taxas, zonas e entregadores do delivery.',
      parameters: emptyParameters(),
      strict: true,
    },
    permissions: ['delivery.view'],
    owner: 'core-ai',
    timeoutMs: 8_000,
    risk: 'read_only',
  },
  {
    definition: {
      name: 'get_reservations',
      description:
        'Reservas em números, sem nome nem telefone: quantas e quantas pessoas por dia e por horário, por status, o tamanho dos grupos, o não comparecimento e as próximas (com a mesa). Sem datas: hoje e os próximos 6 dias.',
      parameters: {
        type: 'object',
        properties: {
          de: {
            type: 'string',
            description:
              'Primeiro dia, AAAA-MM-DD no fuso da filial (pode ser no futuro); vazio ("") usa hoje.',
          },
          ate: {
            type: 'string',
            description:
              'Último dia, inclusive (até 62 dias de agenda); vazio ("") cobre uma semana a partir de "de".',
          },
        },
        required: ['de', 'ate'],
        additionalProperties: false,
      },
      strict: true,
    },
    permissions: ['reservation.manage'],
    owner: 'core-ai',
    timeoutMs: 8_000,
    risk: 'read_only',
  },
  {
    definition: {
      name: 'get_finance',
      description:
        'Dinheiro: faturamento, ticket médio, contas, formas de pagamento, descontos, estornos, cancelamentos, CMV e margem, com comparação já calculada; hoje, este mês e intervalos que chegam a hoje trazem também o caixa aberto e o valor em aberto.',
      parameters: {
        type: 'object',
        properties: {
          period: {
            type: 'string',
            enum: [...FINANCE_PERIODS],
            description:
              'today (hoje até agora, contra o mesmo dia da semana passada até o mesmo horário), yesterday, last_7_days, last_30_days, this_month ou last_month. Ignorado quando "de" vem preenchido.',
          },
          de: {
            type: 'string',
            description:
              'Início de um intervalo por data, AAAA-MM-DD no fuso da filial (até 366 dias); compara com o mesmo número de dias logo antes. Vazio ("") usa "period".',
          },
          ate: {
            type: 'string',
            description:
              'Fim do intervalo, AAAA-MM-DD, inclusive; vazio ("") é hoje.',
          },
        },
        required: ['period', 'de', 'ate'],
        additionalProperties: false,
      },
      strict: true,
    },
    permissions: ['report.view'],
    owner: 'core-ai',
    timeoutMs: 8_000,
    risk: 'read_only',
  },
  {
    definition: {
      name: 'get_movement',
      description:
        'Movimento: faturamento e contas por dia da semana e por hora, pico, canais (salão, balcão, retirada, delivery), clientes, permanência e giro de mesa; e hoje até agora contra a média do mesmo dia, com projeção do fechamento e das próximas horas.',
      parameters: {
        type: 'object',
        properties: {
          days: {
            type: ['number', 'null'],
            description:
              'Janela de dias completos para as médias, de 7 a 90; null usa 28 (quatro semanas).',
          },
        },
        required: ['days'],
        additionalProperties: false,
      },
      strict: true,
    },
    permissions: ['report.view'],
    owner: 'core-ai',
    timeoutMs: 8_000,
    risk: 'read_only',
  },
  {
    definition: {
      name: 'get_chart_data',
      description:
        'Série pronta para GRÁFICO, tirada do sistema: faturamento, pedidos, ticket médio ou contas fechadas, agrupados por mês, semana, dia, dia da semana, hora, canal, forma de pagamento (só faturamento) ou produto (faturamento ou itens vendidos). Períodos sem venda valem zero. Sem datas, "mes" vai da primeira venda (ou da criação da unidade) até hoje, "semana" cobre 12 semanas e o resto os últimos 30 dias. Para MOSTRAR o gráfico na conversa, ponha a ref do resultado em charts.',
      parameters: {
        type: 'object',
        properties: {
          metrica: { type: 'string', enum: [...CHART_METRICS] },
          agrupar: { type: 'string', enum: [...CHART_GROUPINGS] },
          de: {
            type: 'string',
            description:
              'Início AAAA-MM-DD no fuso da filial; vazio ("") usa o padrão do agrupamento.',
          },
          ate: {
            type: 'string',
            description: 'Fim AAAA-MM-DD, inclusive; vazio ("") é hoje.',
          },
        },
        required: ['metrica', 'agrupar', 'de', 'ate'],
        additionalProperties: false,
      },
      strict: true,
    },
    // Por produto o servidor confere tambem product.view (e a pegada da
    // conversa passa a exigi-la).
    permissions: ['report.view'],
    owner: 'core-ai',
    timeoutMs: 8_000,
    risk: 'read_only',
  },
  {
    definition: {
      name: 'get_system_guide',
      description:
        'Mapa do sistema: cada tela, o caminho, para que serve, as áreas (abas e painéis) e os botões de cada uma, com a área onde o botão fica, a permissão de cada um e se esta pessoa tem acesso. Para "onde fica", "como faço" e "como funciona", e para dar o passo a passo do que a pessoa vai fazer na tela.',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'O assunto da dúvida, ex.: "fechar o caixa".',
          },
          tela: {
            type: 'string',
            description:
              'Nome da tela, se você já sabe qual é (ex.: "Cardápio", "Estoque", "Caixa"): ela sai sempre com os botões. Vazio ("") deixa o guia escolher pelo assunto.',
          },
        },
        required: ['query', 'tela'],
        additionalProperties: false,
      },
      strict: true,
    },
    permissions: ['report.view'],
    owner: 'core-ai',
    timeoutMs: 5_000,
    risk: 'read_only',
  },
  {
    definition: {
      name: 'get_account',
      description:
        'A conta: nome público do restaurante, unidades, o cargo da pessoa, o que ela pode alterar pelas telas e se as ações da ALI estão ligadas, plano e uso da ALI, equipe por cargo, integrações (iFood, nota fiscal, Mercado Pago), implantação e o tamanho do cadastro. Seções que a pessoa não pode ver voltam em "ocultas".',
      parameters: emptyParameters(),
      strict: true,
    },
    permissions: ['report.view'],
    owner: 'core-ai',
    timeoutMs: 5_000,
    risk: 'read_only',
  },
  {
    definition: {
      name: 'search_web',
      description:
        'Pesquisa na INTERNET o que está fora do restaurante: concorrentes e restaurantes da região (Instagram, iFood, Google Maps, TripAdvisor, cardápios), preço de mercado de insumo e de pratos, tendência, lei e regra (vigilância sanitária, nota fiscal, trabalhista), receita e técnica, fornecedor, notícia. Cada chamada é um pesquisador que faz até 3 buscas sobre UM ângulo e pode ler páginas; para cobrir vários ângulos, chame várias vezes na mesma rodada, cada uma com uma consulta diferente (ex.: "restaurantes Nova Sorocaba Sorocaba instagram", "restaurantes Nova Sorocaba ifood cardápio preço"). Devolve fontes com o trecho literal de cada página e, em soResultado, as páginas achadas só pelo título (com o @ do perfil quando houver). Nunca use para dados do próprio restaurante e nunca ponha na consulta nome, telefone, documento ou dado de cliente.',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description:
              'Consulta curta e específica em português, como num buscador (ex.: "preço shitake atacado kg outubro 2026").',
          },
        },
        required: ['query'],
        additionalProperties: false,
      },
      strict: true,
    },
    permissions: ['report.view'],
    owner: 'core-ai',
    // A busca roda do lado do provedor e le paginas: leva mais que uma leitura
    // do banco. So entra na lista quando a pessoa liga a pesquisa na web.
    // Cobre o prazo da pesquisa com leitura de pagina (45 s) e a folga.
    timeoutMs: 50_000,
    risk: 'read_only',
  },
  {
    definition: {
      name: 'get_settings',
      description:
        'Configurações da filial que a ALI pode ler e preparar para mudar: chave, nome e valor atual.',
      parameters: emptyParameters(),
      strict: true,
    },
    permissions: ['settings.view'],
    owner: 'core-ai',
    timeoutMs: 5_000,
    risk: 'read_only',
  },
  {
    definition: {
      name: 'prepare_create_dish',
      description:
        'Prepara um prato novo no cardápio com a ficha técnica; insumos que não existem entram no estoque junto. NÃO cria nada: o servidor valida, calcula custo, CMV e porções, e devolve o que falta perguntar ou um cartão que a pessoa confirma.',
      parameters: CREATE_DISH_PARAMETERS,
      strict: true,
    },
    permissions: ['product.manage'],
    owner: 'core-ai',
    timeoutMs: 8_000,
    risk: 'prepares_write',
  },
  {
    definition: {
      name: 'plan_dish',
      description:
        'PRÉVIA de prato novo, sem criar nada: com o que a pessoa disse (nome, preço, categoria, praça, insumos e quantidade por porção), o servidor confere o estoque e calcula a ficha técnica, o custo, o CMV e as porções que o estoque permite, e mostra a prévia num cartão (sem botão de confirmar). Devolve o que falta perguntar ou a prévia pronta. Use quando não houver prepare_create_dish (modo só leitura ou sem permissão de confirmar).',
      parameters: CREATE_DISH_PARAMETERS,
      strict: true,
    },
    // So le cardapio e estoque (nomes, custo, saldo): a previa nao grava.
    permissions: ['product.view', 'inventory.view'],
    owner: 'core-ai',
    timeoutMs: 8_000,
    risk: 'read_only',
  },
  {
    definition: {
      name: 'compare_dishes',
      description:
        'Compara 2 a 3 variantes de prato (ingredientes, porção ou preço) usando um único retrato de insumos e estoque. Somente prévia: custo, CMV e contribuição parcial de insumos (nunca lucro líquido). A pessoa escolhe uma variante para preparar um rascunho; cadastrar exige confirmação separada. Não invente custos ausentes.',
      parameters: {
        type: 'object',
        properties: {
          variantes: {
            type: 'array',
            minItems: 2,
            maxItems: 3,
            items: CREATE_DISH_PARAMETERS,
          },
        },
        required: ['variantes'],
        additionalProperties: false,
      },
      strict: true,
    },
    permissions: ['report.view', 'product.view', 'inventory.view'],
    owner: 'core-ai',
    timeoutMs: 8_000,
    risk: 'read_only',
  },
  {
    definition: {
      name: 'prepare_update_dish',
      description:
        'Prepara uma mudança num prato existente (nome, preço, descrição, disponível, categoria, praça). NÃO muda nada: devolve um cartão que a pessoa confirma. Campos que não mudam vão null.',
      parameters: {
        type: 'object',
        properties: {
          dish: { type: 'string', description: 'Nome atual do prato.' },
          newName: { type: ['string', 'null'] },
          priceReais: { type: ['number', 'null'] },
          description: { type: ['string', 'null'] },
          available: { type: ['boolean', 'null'] },
          category: { type: ['string', 'null'] },
          station: { type: ['string', 'null'] },
        },
        required: [
          'dish',
          'newName',
          'priceReais',
          'description',
          'available',
          'category',
          'station',
        ],
        additionalProperties: false,
      },
      strict: true,
    },
    permissions: ['product.manage'],
    owner: 'core-ai',
    timeoutMs: 8_000,
    risk: 'prepares_write',
  },
  {
    definition: {
      name: 'prepare_settings_change',
      description:
        'Prepara mudanças nas configurações da filial. NÃO muda nada: devolve o antes e depois num cartão que a pessoa confirma.',
      parameters: {
        type: 'object',
        properties: {
          changes: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                setting: {
                  type: 'string',
                  enum: Object.keys(AI_EDITABLE_SETTINGS),
                },
                value: {
                  type: 'string',
                  description:
                    'O valor novo como texto: "sim"/"não", número ("12"), opção ou cor "#rrggbb".',
                },
              },
              required: ['setting', 'value'],
              additionalProperties: false,
            },
          },
        },
        required: ['changes'],
        additionalProperties: false,
      },
      strict: true,
    },
    permissions: ['settings.manage'],
    owner: 'core-ai',
    timeoutMs: 5_000,
    risk: 'prepares_write',
  },
] as const;

/** Ferramentas que gravam rascunho de acao; somem quando o modo nao permite. */
export function isPreparingTool(toolName: string): boolean {
  return (
    AI_CHAT_TOOL_CATALOG.find(
      (candidate) => candidate.definition.name === toolName,
    )?.risk === 'prepares_write'
  );
}

export function canUseAiChatTool(
  toolName: string,
  permissions: readonly string[],
): boolean {
  const policy = AI_CHAT_TOOL_CATALOG.find(
    (candidate) => candidate.definition.name === toolName,
  );
  if (!policy) return false;
  const available = new Set(permissions);
  return policy.permissions.every((permission) => available.has(permission));
}

export function aiChatToolsForPermissions(
  permissions: readonly string[],
): AiToolDefinition[] {
  return AI_CHAT_TOOL_CATALOG.filter((policy) =>
    canUseAiChatTool(policy.definition.name, permissions),
  ).map((policy) => policy.definition);
}

/**
 * A lista que uma pergunta do chat recebe: o que as permissoes liberam, sem
 * as ferramentas que preparam acao quando o modo nao confirma, sem a busca na
 * web desligada e sem a previa de prato quando o rascunho de verdade esta na
 * lista (a previa e para quem nao pode, ou nao tem como, confirmar).
 */
export function aiChatToolsForQuestion(input: {
  permissions: readonly string[];
  actionsEnabled: boolean;
  webSearchOn: boolean;
  stableTools?: boolean;
}): AiToolDefinition[] {
  const preparesDishes =
    input.actionsEnabled &&
    canUseAiChatTool('prepare_create_dish', input.permissions);
  return aiChatToolsForPermissions(input.permissions).filter(
    (tool) =>
      (input.actionsEnabled || !isPreparingTool(tool.name)) &&
      (input.stableTools || input.webSearchOn || tool.name !== 'search_web') &&
      !(preparesDishes && tool.name === 'plan_dish'),
  );
}

export function aiChatRequiredPermissions(toolName: string): readonly string[] {
  return (
    AI_CHAT_TOOL_CATALOG.find(
      (candidate) => candidate.definition.name === toolName,
    )?.permissions ?? []
  );
}

export function aiChatToolTimeoutMs(
  toolName: string,
  catalog: readonly AiToolPolicy[] = AI_CHAT_TOOL_CATALOG,
): number | undefined {
  return catalog.find((candidate) => candidate.definition.name === toolName)
    ?.timeoutMs;
}
