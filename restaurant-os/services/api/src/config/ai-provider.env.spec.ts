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

  it('requires an explicit Anthropic rollback switch and credential', () => {
    expect(() => validateEnv({ ...base, AI_PROVIDER: 'anthropic' })).toThrow(
      'AI_ANTHROPIC_ROLLBACK_ENABLED',
    );
    expect(() =>
      validateEnv({
        ...base,
        AI_PROVIDER: 'anthropic',
        AI_ANTHROPIC_ROLLBACK_ENABLED: 'true',
      }),
    ).toThrow('ANTHROPIC_API_KEY');

    expect(
      validateEnv({
        ...base,
        AI_PROVIDER: 'anthropic',
        AI_ANTHROPIC_ROLLBACK_ENABLED: 'true',
        ANTHROPIC_API_KEY: `rollback-${'x'.repeat(24)}`,
        AI_DAILY_COST_CAP_CENTS: 5_000,
      }).AI_PROVIDER,
    ).toBe('anthropic');
  });

  it('requires a positive local cost cap for every network provider', () => {
    const openai = {
      ...base,
      AI_PROVIDER: 'openai',
      OPENAI_API_KEY: `sk-${'x'.repeat(32)}`,
      AI_SAFETY_IDENTIFIER_SECRET: 's'.repeat(32),
    } as const;
    expect(() => validateEnv(openai)).toThrow('AI_DAILY_COST_CAP_CENTS');
    expect(() =>
      validateEnv({ ...openai, AI_DAILY_COST_CAP_CENTS: 0 }),
    ).toThrow('AI_DAILY_COST_CAP_CENTS');
  });
});
