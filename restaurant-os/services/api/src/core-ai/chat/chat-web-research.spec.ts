import {
  buildWebResearchOutput,
  extractResearchUserUrls,
  countryFromLocale,
  WEB_SOURCE_LIMIT,
  WEB_RESEARCH_INSTRUCTIONS,
  WEB_RESEARCH_PROMPT_VERSION,
  WEB_RESULT_LIMIT,
  socialHandleOf,
  webSiteOf,
} from './chat-web-research';

const research = (
  citations: Array<[string, string]>,
  results = [
    { url: 'https://www.exemplo.com.br/a', title: 'A', pageAge: '3 dias' },
  ],
) => ({
  text: 'Resumo do pesquisador com R$ 99 que nao esta em trecho nenhum.',
  citations: citations.map(([url, citedText]) => ({
    url,
    title: `Titulo ${webSiteOf(url)}`,
    citedText,
  })),
  results,
  searches: ['consulta'],
});

describe('buildWebResearchOutput: fontes da internet para a ALI', () => {
  it('identifica a assistente como ALI na pesquisa externa', () => {
    expect(WEB_RESEARCH_INSTRUCTIONS).toContain('para a ALI,');
    expect(WEB_RESEARCH_INSTRUCTIONS).not.toMatch(/\bsinapse\b/i);
    expect(WEB_RESEARCH_PROMPT_VERSION).toBe('web-research-v4-local-scout');
    // Concorrencia se procura onde ela aparece de verdade.
    for (const place of ['Instagram', 'iFood', 'Google Maps', 'TripAdvisor'])
      expect(WEB_RESEARCH_INSTRUCTIONS).toContain(place);
    expect(WEB_RESEARCH_INSTRUCTIONS).toContain('reformule e busque de novo');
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
    const first = buildWebResearchOutput(
      'a',
      research([['https://a.com/', 'Trecho A com 10%.']]),
      counter,
    );
    const second = buildWebResearchOutput(
      'b',
      research([['https://b.com/', 'Trecho B com 20%.']]),
      counter,
    );
    const refs = [...first.fontes, ...second.fontes].map((fonte) => fonte.ref);
    expect(new Set(refs).size).toBe(refs.length);
    expect(second.fontes[0].ref).toBe('web:3');
  });

  it('sem citacao nao ha fonte, e o teto de paginas vale', () => {
    const empty = buildWebResearchOutput('x', research([], []), { next: 0 });
    expect(empty.fontes).toEqual([]);
    expect(empty.semFontes).toBe(true);

    const many = buildWebResearchOutput(
      'x',
      research(
        Array.from({ length: WEB_SOURCE_LIMIT + 3 }, (_, index) => [
          `https://site${index}.com/`,
          `Trecho ${index}`,
        ]),
        [],
      ),
      { next: 0 },
    );
    expect(many.fontes).toHaveLength(WEB_SOURCE_LIMIT);
  });

  it('pagina achada pela busca e nao citada entra so com o titulo e o @ do perfil', () => {
    const output = buildWebResearchOutput(
      'restaurantes nova sorocaba instagram',
      research(
        [['https://guia.com/sorocaba', 'Cantina Bella fica na Nova Sorocaba.']],
        [
          {
            url: 'https://guia.com/sorocaba',
            title: 'Guia Sorocaba',
            pageAge: null,
          },
          {
            url: 'https://www.instagram.com/cantinabella/',
            title:
              'Cantina Bella (@cantinabella) • Instagram photos and videos',
            pageAge: null,
          },
          { url: 'https://semtitulo.com/', title: '  ', pageAge: null },
        ],
      ),
      { next: 0 },
    );
    expect(output.fontes).toHaveLength(2);
    expect(output.fontes[0]).not.toHaveProperty('soResultado');
    expect(output.fontes[1]).toEqual({
      ref: 'web:2',
      site: 'instagram.com',
      titulo: 'Cantina Bella (@cantinabella) • Instagram photos and videos',
      url: 'https://www.instagram.com/cantinabella/',
      trechos: [],
      idade: null,
      perfil: '@cantinabella',
      soResultado: true,
    });
    expect(output.semFontes).toBeUndefined();
    expect(output.aviso).toContain('soResultado');
  });

  it('o teto de resultados sem citacao vale', () => {
    const output = buildWebResearchOutput(
      'x',
      research(
        [],
        Array.from({ length: WEB_RESULT_LIMIT + 4 }, (_, index) => ({
          url: `https://r${index}.com/`,
          title: `Resultado ${index}`,
          pageAge: null,
        })),
      ),
      { next: 0 },
    );
    expect(output.fontes).toHaveLength(WEB_RESULT_LIMIT);
    expect(output.fontes.every((fonte) => fonte.soResultado)).toBe(true);
  });

  it('o @ sai so de perfil do Instagram ou TikTok, nunca de post ou busca', () => {
    expect(socialHandleOf('https://www.instagram.com/cantinabella/')).toBe(
      '@cantinabella',
    );
    expect(socialHandleOf('https://instagram.com/bar.do_ze?igsh=1')).toBe(
      '@bar.do_ze',
    );
    expect(socialHandleOf('https://www.tiktok.com/@pizzaria.sp')).toBe(
      '@pizzaria.sp',
    );
    expect(socialHandleOf('https://www.instagram.com/p/C123abc/')).toBeNull();
    expect(
      socialHandleOf('https://www.instagram.com/explore/tags/x'),
    ).toBeNull();
    expect(socialHandleOf('https://www.facebook.com/cantinabella')).toBeNull();
    expect(socialHandleOf('nao e url')).toBeNull();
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
