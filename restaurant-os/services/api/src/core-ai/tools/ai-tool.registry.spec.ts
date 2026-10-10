import {
  AI_CHAT_TOOL_CATALOG,
  aiChatToolsForPermissions,
} from './ai-tool.registry';

describe('AI tool registry', () => {
  it('publishes only strict, closed JSON schemas', () => {
    for (const tool of AI_CHAT_TOOL_CATALOG) {
      expect(tool.definition.strict).toBe(true);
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
});
