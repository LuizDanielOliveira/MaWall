import {
  canRunChatToolRound,
  chatEffortPolicy,
  chooseChatEffort,
  escalateEffort,
} from './chat-effort';

describe('chat reasoning effort', () => {
  it('keeps greetings and a single metric low even with web enabled', () => {
    expect(
      chooseChatEffort({ question: 'Olá, boa noite!', webSearch: true }),
    ).toBe('low');
    expect(
      chooseChatEffort({ question: 'Quanto faturamos hoje?', webSearch: true }),
    ).toBe('low');
  });

  it('uses medium for comparisons, periods, explanations, planning and charts', () => {
    for (const question of [
      'Compare o almoço e o jantar',
      'Por que o CMV subiu?',
      'Planeje a próxima campanha',
      'Gráfico de vendas da semana',
    ]) {
      expect(chooseChatEffort({ question })).toBe('medium');
    }
  });

  it('toggle and attachments select high, with an absolute high ceiling', () => {
    expect(chooseChatEffort({ question: 'Oi', deepThinking: true })).toBe(
      'high',
    );
    expect(chooseChatEffort({ question: 'Leia', hasAttachments: true })).toBe(
      'high',
    );
    expect(escalateEffort('high', { round: 3, truncated: true })).toBe('high');
  });

  it('web plus restaurant data selects high only when external research is requested', () => {
    expect(
      chooseChatEffort({
        question: 'Analise meu cardápio e pesquise fornecedores',
        webSearch: true,
      }),
    ).toBe('high');
    expect(
      chooseChatEffort({ question: 'Analise meu cardápio', webSearch: true }),
    ).toBe('medium');
    expect(
      chooseChatEffort({
        question: 'Pesquise fornecedores',
        webSearch: false,
        hasRestaurantData: true,
      }),
    ).toBe('low');
  });

  it('competitor and Instagram research with web on gets the deep budget', () => {
    for (const question of [
      'quais sao minhas concorrencias ?',
      'De uma pesquisa melhor, no padrao no instagram dos restaurantes',
      'Quanto cobram os restaurantes do meu bairro no iFood?',
    ]) {
      expect(chooseChatEffort({ question, webSearch: true })).toBe('high');
    }
    expect(
      chooseChatEffort({
        question: 'Procure fornecedores de queijo na região',
        webSearch: true,
      }),
    ).toBe('medium');
    expect(
      chooseChatEffort({ question: 'quais sao minhas concorrencias ?' }),
    ).toBe('low');
  });

  it('escalates one level on many tools, truncated data, errors or a third round', () => {
    expect(escalateEffort('low', { round: 1, toolCount: 4 })).toBe('medium');
    expect(escalateEffort('medium', { round: 2, truncated: true })).toBe(
      'high',
    );
    expect(escalateEffort('low', { round: 2, toolError: true })).toBe('medium');
    expect(escalateEffort('medium', { round: 3 })).toBe('high');
    expect(escalateEffort('low', { round: 2, toolCount: 6 })).toBe('low');
  });

  it('does not offer a round without enough time left to write the answer', () => {
    for (const effort of ['low', 'medium', 'high'] as const) {
      const policy = chatEffortPolicy(effort);
      const minimum = policy.minToolRoundMs + policy.writeReserveMs;
      expect(
        canRunChatToolRound({
          effort,
          completedRounds: 0,
          remainingMs: minimum - 1,
        }),
      ).toBe(false);
      expect(
        canRunChatToolRound({
          effort,
          completedRounds: 0,
          remainingMs: minimum,
        }),
      ).toBe(true);
      expect(
        canRunChatToolRound({
          effort,
          completedRounds: policy.maxToolRounds,
          remainingMs: 120_000,
        }),
      ).toBe(false);
    }
  });
});
