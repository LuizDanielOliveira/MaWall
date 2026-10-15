import { validateEnv } from './env.schema';

const base = {
  NODE_ENV: 'development' as const,
  DATABASE_URL: 'postgresql://app@localhost:5432/db',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
};

describe('CoreAI provider environment contract', () => {
  it('is deterministic and network-free by default', () => {
    const parsed = validateEnv(base);
    expect(parsed.AI_PROVIDER).toBe('deterministic');
    expect(parsed.OPENAI_STORE_RESPONSES).toBe('false');
    expect(parsed.OPENAI_DEFAULT_MODEL).toBe('gpt-5.6-terra');
    expect(parsed.OPENAI_FAST_MODEL).toBe('gpt-5.6-luna');
  });

  it('fails boot when OpenAI is selected without both required secrets', () => {
    expect(() => validateEnv({ ...base, AI_PROVIDER: 'openai' })).toThrow(
      'OPENAI_API_KEY',
    );
    expect(() =>
      validateEnv({
        ...base,
        AI_PROVIDER: 'openai',
        OPENAI_API_KEY: `sk-${'x'.repeat(32)}`,
      }),
    ).toThrow('AI_SAFETY_IDENTIFIER_SECRET');

    expect(
      validateEnv({
        ...base,
        AI_PROVIDER: 'openai',
        OPENAI_API_KEY: `sk-${'x'.repeat(32)}`,
        AI_SAFETY_IDENTIFIER_SECRET: 's'.repeat(32),
        AI_DAILY_COST_CAP_CENTS: 5_000,
      }).AI_PROVIDER,
    ).toBe('openai');
  });

  it('rejects response storage in this privacy stripe', () => {
    expect(() =>
      validateEnv({ ...base, OPENAI_STORE_RESPONSES: 'true' }),
    ).toThrow('OPENAI_STORE_RESPONSES');
  });

  it('selects Claude with its credential', () => {
    expect(() => validateEnv({ ...base, AI_PROVIDER: 'anthropic' })).toThrow(
      'ANTHROPIC_API_KEY',
    );

    const parsed = validateEnv({
      ...base,
      AI_PROVIDER: 'anthropic',
      ANTHROPIC_API_KEY: `sk-ant-${'x'.repeat(32)}`,
      AI_DAILY_COST_CAP_CENTS: 5_000,
    });
    expect(parsed.AI_PROVIDER).toBe('anthropic');
    expect(parsed.ANTHROPIC_DEFAULT_MODEL).toBe('claude-opus-5-5');
    expect(parsed.ANTHROPIC_COMPLEX_MODEL).toBe('claude-opus-5-5');
    expect(parsed.ANTHROPIC_FAST_MODEL).toBe('claude-opus-5-5');
    expect(parsed.ANTHROPIC_DEFAULT_EFFORT).toBe('medium');
    expect(parsed.ANTHROPIC_REFUSAL_FALLBACK).toBe('default');
  });

  it('accepts only Claude models with a reviewed price', () => {
    const claude = {
      ...base,
      AI_PROVIDER: 'anthropic',
      ANTHROPIC_API_KEY: `sk-ant-${'x'.repeat(32)}`,
      AI_DAILY_COST_CAP_CENTS: 5_000,
    } as const;
    expect(
      validateEnv({ ...claude, ANTHROPIC_FAST_MODEL: 'claude-haiku-5-5' })
        .ANTHROPIC_FAST_MODEL,
    ).toBe('claude-haiku-5-5');
    expect(() =>
      validateEnv({ ...claude, ANTHROPIC_DEFAULT_MODEL: 'claude-sonnet-4-6' }),
    ).toThrow('ANTHROPIC_DEFAULT_MODEL');
    expect(() =>
      validateEnv({ ...claude, ANTHROPIC_DEFAULT_EFFORT: 'none' }),
    ).toThrow('ANTHROPIC_DEFAULT_EFFORT');
  });

  it('allows network providers without a per-account cost cap', () => {
    const openai = {
      ...base,
      AI_PROVIDER: 'openai',
      OPENAI_API_KEY: `sk-${'x'.repeat(32)}`,
      AI_SAFETY_IDENTIFIER_SECRET: 's'.repeat(32),
    } as const;
    expect(validateEnv(openai).AI_DAILY_COST_CAP_CENTS).toBe(0);
    expect(() =>
      validateEnv({ ...openai, AI_DAILY_COST_CAP_CENTS: 0 }),
    ).not.toThrow();
    const claude = {
      ...base,
      AI_PROVIDER: 'anthropic',
      ANTHROPIC_API_KEY: `sk-ant-${'x'.repeat(32)}`,
    } as const;
    expect(() => validateEnv(claude)).not.toThrow();
    expect(() =>
      validateEnv({ ...claude, AI_DAILY_COST_CAP_CENTS: 5_000 }),
    ).not.toThrow();
  });
});
