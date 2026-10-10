import type { AiToolDefinition } from '../providers/ai-provider.port';
import { FINANCE_PERIODS } from '../chat/business-read-model';

export interface AiToolPolicy {
  definition: AiToolDefinition;
  permissions: readonly string[];
  owner: 'core-ai';
  timeoutMs: number;
  risk: 'read_only';
}

const emptyParameters = () => ({
  type: 'object' as const,
  properties: {},
  required: [],
  additionalProperties: false,
});

export const AI_CHAT_TOOL_CATALOG: readonly AiToolPolicy[] = [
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
      description: 'Desempenho medido das recomendações da Sinapse.',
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
        'Cardápio ativo, preços, custos, margens e engenharia de menu.',
      parameters: emptyParameters(),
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
      description: 'Vendas por produto em uma janela de até noventa dias.',
      parameters: {
        type: 'object',
        properties: {
          days: {
            type: ['number', 'null'],
            description: 'Janela em dias; null usa trinta dias.',
          },
        },
        required: ['days'],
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
      description: 'Saldo, mínimo e risco de ruptura dos insumos ativos.',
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
      description: 'Impacto realizado e medido da Sinapse.',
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
      name: 'get_finance',
      description:
        'Dinheiro: faturamento, ticket médio, contas, formas de pagamento, descontos, estornos, cancelamentos, CMV e margem, com comparação já calculada; hoje e este mês trazem também o caixa aberto e o valor em aberto.',
      parameters: {
        type: 'object',
        properties: {
          period: {
            type: 'string',
            enum: [...FINANCE_PERIODS],
            description:
              'today (hoje até agora, contra o mesmo dia da semana passada até o mesmo horário), yesterday, last_7_days, last_30_days, this_month ou last_month.',
          },
        },
        required: ['period'],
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
      name: 'get_system_guide',
      description:
        'Mapa do sistema: cada tela, o caminho, para que serve, as áreas e ações, a permissão de cada uma e se esta pessoa tem acesso. Para "onde fica", "como faço" e "como funciona".',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'O assunto da dúvida, ex.: "fechar o caixa".',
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
] as const;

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
