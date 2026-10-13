import { CHAT_STRUCTURED_OUTPUT } from '../chat/chat-claims';
import {
  CLAUDE_STRICT_LIMITS,
  claudeStrictCost,
  claudeSchemaPropertyCount,
  claudeTools,
  hasNestedUnion,
  toClaudeJsonSchema,
} from '../providers/anthropic/anthropic-messages.adapter';
import {
  AI_CHAT_TOOL_CATALOG,
  aiChatToolsForPermissions,
  aiChatToolsForQuestion,
} from './ai-tool.registry';

const ALL_PERMISSIONS = [
  ...new Set(AI_CHAT_TOOL_CATALOG.flatMap((tool) => tool.permissions)),
];

const names = (tools: ReadonlyArray<{ name: string }>) =>
  tools.map((tool) => tool.name);

describe('AI tool registry', () => {
  it('publishes closed schemas with one explicit locally validated UI exception', () => {
    expect(
      AI_CHAT_TOOL_CATALOG.filter(
        (tool) => tool.definition.strict !== true,
      ).map((tool) => tool.definition.name),
    ).toEqual(['request_clarification']);
    for (const tool of AI_CHAT_TOOL_CATALOG) {
      expect(tool.definition.strict).toBe(
        tool.definition.name !== 'request_clarification',
      );
      expect(tool.definition.parameters.additionalProperties).toBe(false);
      expect(new Set(tool.definition.parameters.required ?? [])).toEqual(
        new Set(Object.keys(tool.definition.parameters.properties ?? {})),
      );
      expect(tool.owner).toBe('core-ai');
    }
  });

  it('so ferramentas prepare_* preparam acao, e nenhuma escreve sozinha', () => {
    // A unica escrita que o chat conhece e o rascunho de acao; o efeito e da
    // rota de confirmacao, com o clique e a permissao de uma pessoa.
    for (const tool of AI_CHAT_TOOL_CATALOG) {
      expect(tool.risk).toBe(
        tool.definition.name.startsWith('prepare_')
          ? 'prepares_write'
          : 'read_only',
      );
    }
    expect(
      AI_CHAT_TOOL_CATALOG.filter((tool) => tool.risk === 'prepares_write')
        .map((tool) => [tool.definition.name, tool.permissions])
        .sort(),
    ).toEqual([
      ['prepare_create_dish', ['product.manage']],
      ['prepare_settings_change', ['settings.manage']],
      ['prepare_update_dish', ['product.manage']],
    ]);
  });

  it('requires every declared permission before advertising a tool', () => {
    expect(
      aiChatToolsForPermissions(['report.view']).map((tool) => tool.name),
    ).not.toContain('get_sales');
    expect(
      aiChatToolsForPermissions(['report.view', 'product.view']).map(
        (tool) => tool.name,
      ),
    ).toContain('get_sales');
  });

  it('a pergunta recebe a lista do modo: previa no so leitura, rascunho no confirmar', () => {
    const readOnly = names(
      aiChatToolsForQuestion({
        permissions: ALL_PERMISSIONS,
        actionsEnabled: false,
        webSearchOn: false,
      }),
    );
    expect(readOnly).toContain('plan_dish');
    expect(readOnly).not.toContain('search_web');
    expect(readOnly.filter((name) => name.startsWith('prepare_'))).toEqual([]);

    const confirm = names(
      aiChatToolsForQuestion({
        permissions: ALL_PERMISSIONS,
        actionsEnabled: true,
        webSearchOn: true,
      }),
    );
    expect(confirm).toContain('search_web');
    expect(confirm).toContain('prepare_create_dish');
    expect(confirm).not.toContain('plan_dish');
  });
});

/*
 * O TETO DO MODO ESTRITO (11/10/2026). A Anthropic recusa com 400 o pedido
 * inteiro que passa de 20 ferramentas estritas, 16 parametros com uniao
 * (`['string', 'null']` vira `anyOf`) ou 24 opcionais, somando as ferramentas
 * e o formato da resposta. No chat isso derrubaria TODA pergunta para a
 * resposta deterministica, sem erro visivel. Aqui roda a lista real de cada
 * modo, com todas as permissoes, contra o formato real da resposta.
 */
describe('o pedido do chat cabe no teto do modo estrito da Anthropic', () => {
  const scenarios = [
    {
      mode: 'so leitura, web ligada',
      actionsEnabled: false,
      webSearchOn: true,
    },
    {
      mode: 'so leitura, web desligada',
      actionsEnabled: false,
      webSearchOn: false,
    },
    { mode: 'confirmar, web ligada', actionsEnabled: true, webSearchOn: true },
    {
      mode: 'confirmar, lista estavel com web removida',
      actionsEnabled: true,
      webSearchOn: false,
      stableTools: true,
    },
  ];

  it.each(scenarios)('$mode', ({ actionsEnabled, webSearchOn, ...options }) => {
    const tools = aiChatToolsForQuestion({
      permissions: ALL_PERMISSIONS,
      actionsEnabled,
      webSearchOn,
      ...options,
    });
    const output = toClaudeJsonSchema(CHAT_STRUCTURED_OUTPUT.schema);
    const sent = claudeTools(tools, output);
    const strict = sent.filter((tool) => tool.strict === true);
    const total = [output, ...strict.map((tool) => tool.input_schema)]
      .map((schema) => claudeStrictCost(schema))
      .reduce((sum, cost) => ({
        unions: sum.unions + cost.unions,
        optional: sum.optional + cost.optional,
      }));

    expect(strict.length).toBeLessThanOrEqual(CLAUDE_STRICT_LIMITS.tools);
    expect(total.unions).toBeLessThanOrEqual(
      CLAUDE_STRICT_LIMITS.unionParameters,
    );
    expect(total.optional).toBeLessThanOrEqual(
      CLAUDE_STRICT_LIMITS.optionalParameters,
    );
    expect(
      [output, ...strict.map((tool) => tool.input_schema)].reduce(
        (sum, schema) => sum + claudeSchemaPropertyCount(schema),
        0,
      ),
    ).toBeLessThanOrEqual(CLAUDE_STRICT_LIMITS.properties);
    // Provider allocation must never remove a tool or weaken its input schema.
    expect(names(sent)).toEqual(names(tools));
    sent.forEach((tool, index) => {
      expect(tool.input_schema).toEqual(
        toClaudeJsonSchema(tools[index].parameters),
      );
    });
    // O que tem parametro e ficou de fora do estrito. Os limites publicados
    // nao bastam: a ficha tecnica do prato (uniao dentro de objeto anulavel
    // dentro de lista) cabia neles e mesmo assim a API recusava TODA pergunta
    // do dono com 400 "Schema is too complex for compilation". Ela vai sem
    // strict e o servidor valida a entrada (`readCreateDishInput`).
    const withParameters = sent.filter(
      (tool) => Object.keys(tool.input_schema.properties ?? {}).length > 0,
    );
    const left = names(withParameters.filter((tool) => tool.strict !== true));
    expect(left).toEqual(
      expect.arrayContaining([
        'request_clarification',
        actionsEnabled ? 'prepare_create_dish' : 'plan_dish',
      ]),
    );
    expect(strict.some((tool) => hasNestedUnion(tool.input_schema))).toBe(
      false,
    );
  });
});

describe('stable per-conversation tool definitions', () => {
  it('keeps the same definitions when web is toggled so removal is represented in input', () => {
    const common = {
      permissions: ALL_PERMISSIONS,
      actionsEnabled: true,
      stableTools: true,
    };
    const on = aiChatToolsForQuestion({ ...common, webSearchOn: true });
    const off = aiChatToolsForQuestion({ ...common, webSearchOn: false });
    expect(off).toEqual(on);
    expect(names(on)).toEqual(
      expect.arrayContaining([
        'search_web',
        'calculate',
        'request_clarification',
        'propose_memory',
        'get_attachment',
      ]),
    );
  });
  it('never advertises attachment access without its managing permission', () => {
    const tools = aiChatToolsForQuestion({
      permissions: ['report.view'],
      actionsEnabled: false,
      webSearchOn: true,
      stableTools: true,
    });
    expect(names(tools)).not.toContain('get_attachment');
    expect(names(tools)).toEqual(
      expect.arrayContaining(['calculate', 'request_clarification']),
    );
  });
});
