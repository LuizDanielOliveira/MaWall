import type { AiJsonSchema } from '../ai-provider.port';
import { AI_CHAT_TOOL_CATALOG } from '../../tools/ai-tool.registry';
import { validateToolArguments } from './anthropic-tool-arguments';

function toolSchema(name: string): AiJsonSchema {
  const definition = AI_CHAT_TOOL_CATALOG.find(
    (entry) => entry.definition.name === name,
  );
  if (!definition) throw new Error(`Missing production tool: ${name}`);
  return definition.definition.parameters;
}

describe('Anthropic local tool argument validation', () => {
  it('validates the complete production dish update without coercing or changing it', () => {
    const schema = toolSchema('prepare_update_dish');
    const valid = {
      dish: 'Risoto',
      newName: null,
      priceReais: 49.9,
      description: '',
      available: false,
      category: null,
      station: null,
    };
    const original = JSON.stringify(valid);
    expect(validateToolArguments(valid, schema)).toBe(true);
    expect(JSON.stringify(valid)).toBe(original);
    for (const invalid of [
      { ...valid, priceReais: '49.90' },
      { ...valid, priceReais: Infinity },
      { ...valid, available: 'false' },
      { ...valid, unsupported: 'value' },
      { dish: 'Risoto', priceReais: 49.9 },
      [],
      null,
    ])
      expect(validateToolArguments(invalid, schema)).toBe(false);
  });

  it('checks production settings enums and nested array members', () => {
    const schema = toolSchema('prepare_settings_change');
    expect(
      validateToolArguments(
        { changes: [{ setting: 'allowDiscounts', value: 'sim' }] },
        schema,
      ),
    ).toBe(true);
    for (const changes of [
      [{ setting: 'unknownSetting', value: 'sim' }],
      [{ setting: 'allowDiscounts', value: true }],
      [{ setting: 'allowDiscounts', value: 'sim', injected: true }],
      [{ setting: 'allowDiscounts' }],
      ['allowDiscounts'],
      null,
    ])
      expect(validateToolArguments({ changes }, schema)).toBe(false);
  });

  it('requires own properties and rejects undeclared prototype-shaped keys', () => {
    const schema: AiJsonSchema = {
      type: 'object',
      properties: { query: { type: 'string' } },
      required: ['query'],
    };
    expect(validateToolArguments({ query: 'ok' }, schema)).toBe(true);
    expect(
      validateToolArguments(Object.create({ query: 'hidden' }), schema),
    ).toBe(false);
    expect(
      validateToolArguments(
        JSON.parse('{"query":"ok","__proto__":{"query":"injected"}}'),
        schema,
      ),
    ).toBe(false);
    expect(
      validateToolArguments({ query: 'ok', constructor: 'x' }, schema),
    ).toBe(false);
    expect(validateToolArguments(new Date(), { type: 'object' })).toBe(false);
  });

  it('accepts optional fields only when present values match and always closes objects', () => {
    const schema: AiJsonSchema = {
      type: 'object',
      properties: { optional: { type: 'integer' } },
      additionalProperties: true,
    };
    expect(validateToolArguments({}, schema)).toBe(true);
    expect(validateToolArguments({ optional: 0 }, schema)).toBe(true);
    expect(validateToolArguments({ optional: undefined }, schema)).toBe(false);
    expect(validateToolArguments({ extra: 1 }, schema)).toBe(false);
  });

  it.each([NaN, Infinity, -Infinity, '1', true, null])(
    'rejects non-finite or non-number %s',
    (value) => {
      expect(validateToolArguments(value, { type: 'number' })).toBe(false);
    },
  );

  it('distinguishes numbers from integers and handles nullable enums like the wire schema', () => {
    expect(validateToolArguments(1.5, { type: 'number' })).toBe(true);
    expect(validateToolArguments(1.5, { type: 'integer' })).toBe(false);
    expect(validateToolArguments(-2, { type: 'integer' })).toBe(true);
    const schema: AiJsonSchema = {
      type: ['string', 'null'],
      enum: ['kitchen', 'bar'],
    };
    expect(validateToolArguments(null, schema)).toBe(true);
    expect(validateToolArguments('kitchen', schema)).toBe(true);
    expect(validateToolArguments('KITCHEN', schema)).toBe(false);
    expect(validateToolArguments(0, schema)).toBe(false);
    expect(
      validateToolArguments(false, { type: 'boolean', enum: [true] }),
    ).toBe(false);
    expect(validateToolArguments(2, { type: 'number', enum: [1, 2] })).toBe(
      true,
    );
    expect(validateToolArguments(3, { type: 'number', enum: [1, 2] })).toBe(
      false,
    );
  });

  it('checks nested nullable objects and arrays without mutating them', () => {
    const schema: AiJsonSchema = {
      type: 'array',
      items: {
        type: ['object', 'null'],
        properties: { amount: { type: ['number', 'null'] } },
        required: ['amount'],
      },
    };
    const value = Object.freeze([
      null,
      Object.freeze({ amount: null }),
      Object.freeze({ amount: 1.5 }),
    ]);
    expect(validateToolArguments(value, schema)).toBe(true);
    expect(validateToolArguments([{ amount: '1.5' }], schema)).toBe(false);
    expect(validateToolArguments([{}], schema)).toBe(false);
    expect(validateToolArguments([[1.5]], schema)).toBe(false);
  });
});
