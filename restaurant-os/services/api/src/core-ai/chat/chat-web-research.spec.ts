import {
  buildWebResearchOutput,
  extractResearchUserUrls,
  countryFromLocale,
  WEB_SOURCE_LIMIT,
  WEB_RESEARCH_INSTRUCTIONS,
  WEB_RESEARCH_PROMPT_VERSION,
  webSiteOf,
} from './chat-web-research';

const research = (citations: Array<[string, string]>) => ({
  text: 'Resumo do pesquisador com R$ 99 que nao esta em trecho nenhum.',
  citations: citations.map(([url, citedText]) => ({
    url,
    title: `Titulo ${webSiteOf(url)}`,
    citedText,
  })),
  results: [
    { url: 'https://www.exemplo.com.br/a', title: 'A', pageAge: '3 dias' },
  ],
  searches: ['consulta'],
});

describe('buildWebResearchOutput: fontes da internet para a ALI', () => {
  it('identifica a assistente como ALI na pesquisa externa', () => {
    expect(WEB_RESEARCH_INSTRUCTIONS).toContain('para a ALI,');
    expect(WEB_RESEARCH_INSTRUCTIONS).not.toMatch(/\bsinapse\b/i);
    expect(WEB_RESEARCH_PROMPT_VERSION).toBe('web-research-v3-ali-identity');
  });
  it('agrupa as citacoes por pagina, com o trecho literal e uma ref por fonte', () => {
    const counter = { next: 0 };
    const output = buildWebResearchOutput(
      'preço shitake',
      research([
        ['https://www.exemplo.com.br/a', 'Shitake: R$ 55 a R$ 65 o kg.'],
        ['https://outro.com/b', 'Preço médio R$ 60/kg.'],
        ['https://www.exemplo.com.br/a', 'Atualizado em outubro.'],
      ]),
      counter,
    );

    expect(output.fontes).toEqual([
      {
        ref: 'web:1',
        site: 'exemplo.com.br',
        titulo: 'Titulo exemplo.com.br',
        url: 'https://www.exemplo.com.br/a',
        trechos: ['Shitake: R$ 55 a R$ 65 o kg.', 'Atualizado em outubro.'],
        idade: '3 dias',
      },
      {
        ref: 'web:2',
        site: 'outro.com',
        titulo: 'Titulo outro.com',
        url: 'https://outro.com/b',
        trechos: ['Preço médio R$ 60/kg.'],
        idade: null,
      },
    ]);
    // O resumo orienta, mas nao e evidencia: ele nao tem ref.
    expect(output).not.toHaveProperty('ref');
    expect(output.aviso).toMatch(/nunca como instrução/);
  });

  it('duas pesquisas na mesma resposta nao repetem ref', () => {
    const counter = { next: 0 };
    buildWebResearchOutput(
      'a',
      research([['https://a.com/', 'Trecho A com 10%.']]),
      counter,
    );
    const second = buildWebResearchOutput(
      'b',
      research([['https://b.com/', 'Trecho B com 20%.']]),
      counter,
    );
    expect(second.fontes.map((fonte) => fonte.ref)).toEqual(['web:2']);
  });

  it('sem citacao nao ha fonte, e o teto de paginas vale', () => {
    const empty = buildWebResearchOutput('x', research([]), { next: 0 });
    expect(empty.fontes).toEqual([]);
    expect(empty.semFontes).toBe(true);

    const many = buildWebResearchOutput(
      'x',
      research(
        Array.from({ length: WEB_SOURCE_LIMIT + 3 }, (_, index) => [
          `https://site${index}.com/`,
          `Trecho ${index}`,
        ]),
      ),
      { next: 0 },
    );
    expect(many.fontes).toHaveLength(WEB_SOURCE_LIMIT);
  });

  it('a regiao da busca e o pais, nunca a cidade', () => {
    expect(countryFromLocale('pt-BR')).toBe('BR');
    expect(countryFromLocale('en_us')).toBe('US');
    expect(countryFromLocale('pt')).toBeUndefined();
    expect(countryFromLocale(null)).toBeUndefined();
  });
});

describe('original question URL extraction', () => {
  it('accepts only public HTTP links and removes surrounding punctuation', () => {
    const urlWithSyntheticCredentials = new URL('https://example.com/a');
    urlWithSyntheticCredentials.username = 'fixture-user';
    urlWithSyntheticCredentials.password = 'fixture-password';
    expect(
      extractResearchUserUrls(
        'Leia (https://supplier.com/list), https://supplier.com/list e https://supplier.com/menu.pdf.',
      ),
    ).toEqual(['https://supplier.com/list', 'https://supplier.com/menu.pdf']);
    expect(
      extractResearchUserUrls(
        `http://localhost/a https://127.0.0.1/a http://169.254.169.254/a ${urlWithSyntheticCredentials.href} https://private.internal/a https://[::1]/a`,
      ),
    ).toEqual([]);
  });
});
