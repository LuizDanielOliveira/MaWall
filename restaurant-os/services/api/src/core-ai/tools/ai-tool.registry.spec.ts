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
      expect(tool.risk).toBe('read_only');
      expect(tool.owner).toBe('core-ai');
    }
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
