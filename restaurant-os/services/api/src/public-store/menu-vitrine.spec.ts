/**
 * O QUE O CARDAPIO PUBLICO PASSOU A SABER DIZER.
 *
 * Ate aqui cada item da vitrine era `{ id, name, description, priceCents,
 * imageUrl, available, modifierGroups }` — o suficiente para listar, e pouco
 * demais para montar uma loja. Faltavam tres coisas, e cada uma tinha um custo
 * visivel para quem compra:
 *
 *  - PRECO HONESTO. Uma pizza cujo tamanho e grupo obrigatorio anunciava o
 *    preco-base no card. O cliente escolhia pelo numero errado e descobria o
 *    valor real dentro do modal — a mentira de preco classica de cardapio
 *    online. `priceFromCents` e o "a partir de".
 *
 *  - MAIS PEDIDOS. Nenhum sinal de popularidade chegava a vitrine, entao a
 *    colecao que toda loja de delivery tem no topo era impossivel de montar.
 *
 *  - PRONTOS MAIS RAPIDO. `Product.preparationTimeMinutes` existia no banco e
 *    era deliberadamente deixado de fora da projecao.
 *
 * Este arquivo fixa as REGRAS desses tres campos, e nao a fiacao do Nest: os
 * nucleos sao funcoes puras (`priceFromCentsOf`, `rankPopularity`) exatamente
 * para que a regra possa ser fixada com uma chamada, sem Prisma no caminho. O
 * que sobra — escopo da consulta nova, janela, cache — e verificado no texto do
 * servico, que e onde essas decisoes moram.
 */
/*
 * `describe`/`it`/`expect` vem dos GLOBAIS tipados de `@types/jest`, e nao de
 * um import de `@jest/globals`: o pacote nao e dependencia direta e o
 * node_modules estrito do pnpm nao o resolve, entao o import virava tipo
 * irresoluvel e toda chamada de teste era `any` para o lint type-aware. Em
 * runtime nada muda — o Jest injeta exatamente os mesmos objetos.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  etagOf,
  priceFromCentsOf,
  rankPopularity,
  requiredUnitsOf,
  type PublicModifierGroup,
  type PublicModifierOption,
} from './public-menu.service';

/** ts-jest roda em CommonJS neste projeto: `__dirname`, nunca `import.meta`. */
const read = (relative: string) =>
  readFileSync(join(__dirname, relative), 'utf8');

const option = (
  name: string,
  priceCents: number,
  available = true,
): PublicModifierOption => ({ id: `opt-${name}`, name, priceCents, available });

/**
 * `required` e `minSelected` chegam ja colapsados na projecao publica: o
 * servico grava `required = isRequired || minSelected > 0`. As fixtures usam o
 * MESMO vocabulario da fronteira, senao o teste estaria provando uma regra que
 * o payload nao fala.
 */
const group = (input: {
  name: string;
  required: boolean;
  minSelected: number;
  maxSelected?: number;
  options: PublicModifierOption[];
}): PublicModifierGroup => ({
  id: `grp-${input.name}`,
  name: input.name,
  description: null,
  minSelected: input.minSelected,
  maxSelected: input.maxSelected ?? 1,
  required: input.required,
  rule: 'irrelevante para o preco',
  options: input.options,
});

describe('priceFromCents: o "a partir de" do card', () => {
  it('produto SEM grupo nenhum vale o proprio preco', () => {
    // O caso mais comum do cardapio inteiro. Se este numero divergisse de
    // `priceCents`, todo refrigerante da loja passaria a exibir "a partir de".
    expect(priceFromCentsOf(1_290, [])).toBe(1_290);
  });

  it('grupo OBRIGATORIO soma a opcao mais barata', () => {
    // A pizza. Base R$ 30, tamanhos a partir de R$ 20 -> o card diz R$ 50, que e
    // o menor valor que alguem consegue efetivamente pagar.
    const tamanho = group({
      name: 'Tamanho',
      required: true,
      minSelected: 1,
      options: [
        option('Grande', 4_000),
        option('Pequena', 2_000),
        option('Media', 3_000),
      ],
    });

    expect(priceFromCentsOf(3_000, [tamanho])).toBe(5_000);
  });

  it('grupo OPCIONAL nao entra na conta', () => {
    // Quem nao quer bacon nao paga bacon. Somar o opcional mais barato seria
    // inventar um piso que ninguem e obrigado a pagar.
    const adicionais = group({
      name: 'Adicionais',
      required: false,
      minSelected: 0,
      maxSelected: 5,
      options: [option('Bacon', 700), option('Cheddar', 500)],
    });

    expect(priceFromCentsOf(2_500, [adicionais])).toBe(2_500);
  });

  it('mistura de obrigatorio e opcional soma SO o obrigatorio', () => {
    const tamanho = group({
      name: 'Tamanho',
      required: true,
      minSelected: 1,
      options: [option('P', 1_000), option('G', 1_800)],
    });
    const adicionais = group({
      name: 'Adicionais',
      required: false,
      minSelected: 0,
      maxSelected: 3,
      options: [option('Bacon', 100)],
    });

    expect(priceFromCentsOf(2_000, [tamanho, adicionais])).toBe(3_000);
  });

  it('dois grupos obrigatorios somam os dois minimos', () => {
    const tamanho = group({
      name: 'Tamanho',
      required: true,
      minSelected: 1,
      options: [option('P', 1_000), option('G', 2_000)],
    });
    const massa = group({
      name: 'Massa',
      required: true,
      minSelected: 1,
      options: [option('Fina', 0), option('Recheada', 900)],
    });

    // A borda mais barata custa zero: um grupo obrigatorio de graca nao pode
    // levantar o piso, e tambem nao pode ser ignorado por ser zero.
    expect(priceFromCentsOf(3_000, [tamanho, massa])).toBe(4_000);
  });

  it('minimo maior que 1 MULTIPLICA a mais barata', () => {
    /*
     * "Escolha 2 sabores" custa dois sabores. E pode ser o MESMO sabor duas
     * vezes: `resolveModifiers` conta unidades por grupo, somando linhas
     * repetidas da mesma opcao, e nao opcoes distintas. Entao o piso real e
     * `minimo x mais barata`, e nao `mais barata + segunda mais barata`.
     */
    const sabores = group({
      name: 'Sabores',
      required: true,
      minSelected: 2,
      maxSelected: 2,
      options: [option('Calabresa', 1_500), option('Camarao', 4_000)],
    });

    expect(priceFromCentsOf(0, [sabores])).toBe(3_000);
  });

  it('grupo nao marcado como obrigatorio, mas com minSelected > 0, CONTA', () => {
    // Os dois campos dizem "obrigatorio" por caminhos diferentes no cadastro, e
    // e por isso que a projecao publica ja os colapsa em `required`. Tratar so
    // `isRequired` deixaria passar produto que o admin considera obrigatorio.
    const escolha = group({
      name: 'Ponto da carne',
      required: true,
      minSelected: 1,
      options: [option('Ao ponto', 300)],
    });

    expect(requiredUnitsOf(escolha)).toBe(1);
    expect(priceFromCentsOf(2_000, [escolha])).toBe(2_300);
  });

  it('required com minSelected 0 ainda obriga UMA unidade', () => {
    // `resolveModifiers` usa `max(1, minSelected)` quando o grupo e obrigatorio.
    // Cadastro com `isRequired` e `minSelected: 0` existe, e o cliente e
    // obrigado a escolher 1.
    expect(requiredUnitsOf({ required: true, minSelected: 0 })).toBe(1);
  });

  it('opcao ESGOTADA nao pode formar o preco', () => {
    /*
     * Anunciar "a partir de R$ 40" pela pizza pequena que acabou e prometer um
     * preco que o servidor recusa no envio — `resolveModifiers` rejeita opcao
     * inativa antes de precificar. O piso e a mais barata que ainda da para
     * escolher: R$ 30 + R$ 30 = R$ 60.
     */
    const tamanho = group({
      name: 'Tamanho',
      required: true,
      minSelected: 1,
      options: [
        option('Pequena', 1_000, false),
        option('Media', 3_000),
        option('Grande', 4_000),
      ],
    });

    expect(priceFromCentsOf(3_000, [tamanho])).toBe(6_000);
  });

  it('grupo obrigatorio com TUDO esgotado cai no preco-base', () => {
    // Nao ha escolha valida para precificar. Este produto ja sai com
    // `available: false` pela mesma razao, entao o numero nunca e oferecido —
    // o que ele nao pode e virar `NaN` ou `Infinity` no meio do payload.
    const tamanho = group({
      name: 'Tamanho',
      required: true,
      minSelected: 1,
      options: [option('P', 1_000, false), option('G', 2_000, false)],
    });

    expect(priceFromCentsOf(3_000, [tamanho])).toBe(3_000);
  });

  it('grupo obrigatorio SEM opcao alguma nao quebra a conta', () => {
    const vazio = group({
      name: 'Tamanho',
      required: true,
      minSelected: 1,
      options: [],
    });

    expect(priceFromCentsOf(3_000, [vazio])).toBe(3_000);
  });

  it('o piso nunca fica abaixo do preco de tabela', () => {
    // Propriedade, e nao exemplo: `priceFromCents` e um piso, entao so pode
    // crescer. Um dia em que ele ficasse menor que `priceCents` seria o dia em
    // que o card anuncia menos do que o item custa.
    const combinacoes: PublicModifierGroup[][] = [
      [],
      [
        group({
          name: 'A',
          required: false,
          minSelected: 0,
          options: [option('x', 900)],
        }),
      ],
      [
        group({
          name: 'B',
          required: true,
          minSelected: 1,
          options: [option('y', 0)],
        }),
      ],
      [
        group({
          name: 'C',
          required: true,
          minSelected: 3,
          maxSelected: 3,
          options: [option('z', 250)],
        }),
      ],
    ];

    for (const grupos of combinacoes) {
      expect(priceFromCentsOf(1_990, grupos)).toBeGreaterThanOrEqual(1_990);
    }
  });
});

describe('popularity: posicao no "mais pedidos", nao contagem', () => {
  const visiveis = (...ids: string[]) => new Set(ids);

  it('ordena por quantidade e comeca em 1', () => {
    const ranking = rankPopularity(
      [
        { productId: 'coxinha', quantity: 12 },
        { productId: 'pizza', quantity: 90 },
        { productId: 'refri', quantity: 40 },
      ],
      visiveis('coxinha', 'pizza', 'refri'),
    );

    expect(ranking.get('pizza')).toBe(1);
    expect(ranking.get('refri')).toBe(2);
    expect(ranking.get('coxinha')).toBe(3);
  });

  it('NAO devolve a contagem — o volume de vendas nao e do visitante', () => {
    // A rota e anonima. Publicar "90 unidades em 30 dias" entregaria a qualquer
    // concorrente o faturamento por produto da loja; a posicao entrega a vitrine
    // exatamente o que ela precisa e nada alem.
    const ranking = rankPopularity(
      [{ productId: 'pizza', quantity: 9_431 }],
      visiveis('pizza'),
    );

    expect(ranking.get('pizza')).toBe(1);
    expect([...ranking.values()]).not.toContain(9_431);
  });

  it('so pontua o que a vitrine MOSTRA', () => {
    /*
     * O produto desativado ontem continua sendo o campeao dos ultimos 30 dias.
     * Se ele ocupasse o primeiro lugar, o item mais vendido AINDA A VENDA sairia
     * em segundo e o selo "mais pedido" nunca apareceria na loja.
     */
    const ranking = rankPopularity(
      [
        { productId: 'aposentado', quantity: 900 },
        { productId: 'pizza', quantity: 90 },
        { productId: 'refri', quantity: 40 },
      ],
      visiveis('pizza', 'refri'),
    );

    expect(ranking.has('aposentado')).toBe(false);
    expect(ranking.get('pizza')).toBe(1);
    expect(ranking.get('refri')).toBe(2);
  });

  it('empate desempata pelo id, e a apuracao repetida da a MESMA resposta', () => {
    // Sem desempate estavel, duas apuracoes do mesmo empate produzem ordens
    // diferentes, o ETag muda sozinho e todo cliente rebaixa o cache sem
    // nenhuma mudanca real no cardapio.
    const sold = [
      { productId: 'b', quantity: 10 },
      { productId: 'a', quantity: 10 },
      { productId: 'c', quantity: 10 },
    ];
    const alvo = visiveis('a', 'b', 'c');

    const primeira = rankPopularity(sold, alvo);
    const segunda = rankPopularity([...sold].reverse(), alvo);

    expect([...primeira]).toEqual([
      ['a', 1],
      ['b', 2],
      ['c', 3],
    ]);
    expect([...segunda]).toEqual([...primeira]);
  });

  it('quem nao vendeu nada fica FORA, e nao em ultimo', () => {
    // `popularity: null` significa "sem posicao". Dar a ultima colocacao a quem
    // vendeu zero afirmaria um ranking onde nao houve venda.
    const ranking = rankPopularity(
      [
        { productId: 'pizza', quantity: 5 },
        { productId: 'encalhado', quantity: 0 },
      ],
      visiveis('pizza', 'encalhado'),
    );

    expect(ranking.get('pizza')).toBe(1);
    expect(ranking.has('encalhado')).toBe(false);
  });

  it('o ranking tem TETO: o 21o mais vendido sai sem posicao', () => {
    const sold = Array.from({ length: 30 }, (_, index) => ({
      productId: `p${String(index).padStart(2, '0')}`,
      quantity: 1_000 - index,
    }));
    const ranking = rankPopularity(
      sold,
      new Set(sold.map((row) => row.productId)),
    );

    expect(ranking.size).toBe(20);
    expect(ranking.get('p19')).toBe(20);
    expect(ranking.has('p20')).toBe(false);
  });

  it('filial sem historico nenhum devolve ranking vazio, e nao erro', () => {
    // E o estado de toda loja no primeiro dia. O cardapio abre com todo item em
    // `popularity: null`.
    expect(rankPopularity([], visiveis('pizza')).size).toBe(0);
  });
});

describe('a consulta nova nao pode custar por visita nem vazar filial', () => {
  const service = read('./public-menu.service.ts');

  it('o groupBy de OrderItem tem tenantId E branchId no where', () => {
    // Mesma exigencia que o gate `check:public-store-isolation` faz em baseline
    // zero. Repetida aqui porque uma consulta sem escopo neste modulo nao e
    // divida tecnica: e o que a filial vizinha vendeu, entregue a um estranho.
    expect(service).toMatch(
      /orderItem[\s\S]{0,80}groupBy\(\{[\s\S]{0,200}where:\s*\{[\s\S]{0,120}tenantId:\s*store\.tenantId,[\s\S]{0,60}branchId:\s*store\.branchId,/,
    );
  });

  it('a janela e limitada, e nao o historico inteiro', () => {
    expect(service).toMatch(/POPULARITY_WINDOW_DAYS\s*=\s*30/);
    expect(service).toMatch(/createdAt:\s*\{\s*gte:\s*since\s*\}/);
  });

  it('a apuracao e cacheada por filial, com validade', () => {
    // Sem isto, cada abertura da loja dispararia uma agregacao sobre a tabela
    // mais quente do sistema, numa rota anonima que aceita 120 req/min.
    expect(service).toMatch(/POPULARITY_TTL_MS\s*=\s*10\s*\*\s*60_000/);
    expect(service).toMatch(
      /if \(cached && cached\.expiresAt > now\) return cached\.rows;/,
    );
    // A PROMESSA e guardada, e nao o resultado: cem visitantes simultaneos no
    // minuto seguinte ao vencimento compartilham uma agregacao.
    expect(service).toMatch(/rows: Promise<SoldRow\[\]>/);
  });

  it('falha na apuracao NAO derruba o cardapio', () => {
    expect(service).toMatch(
      /\.catch\(\(\) => \{[\s\S]{0,900}return \[\] as SoldRow\[\];/,
    );
  });

  it('nenhum include atravessa relacao neste servico', () => {
    // O guard de runtime do Prisma so inspeciona linhas de TOPO: um registro
    // trazido por `include` viaja como filho e passa sem verificacao de tenant.
    expect(service).not.toMatch(/\binclude:/);
  });

  it('a praca de producao continua FORA do payload', () => {
    // `kitchenStationId` e topologia interna da cozinha. Nao responde nenhuma
    // pergunta do cliente e conta a um estranho como a operacao se organiza.
    expect(service).not.toMatch(/kitchenStationId:\s*true/);
  });
});

describe('featured: a colecao precisou de coluna, e ela nasce falsa', () => {
  it('a migracao e aditiva e o default e false', () => {
    /*
     * `Category` nao tinha NENHUMA forma de dizer "esta secao e uma colecao" —
     * so `sortOrder`, que ordena e nao destaca. Derivar destaque de "a primeira
     * categoria" seria afirmar em nome do dono uma curadoria que ele nunca
     * declarou, entao a coluna precisou existir.
     */
    const migration = read(
      '../../prisma/migrations/20260817200000_categoria_em_destaque/migration.sql',
    );
    expect(migration).toMatch(
      /ADD COLUMN "isFeatured" BOOLEAN NOT NULL DEFAULT false/,
    );
    expect(migration).not.toMatch(/DROP\s+(COLUMN|TABLE)/i);

    const schema = read('../../prisma/schema.prisma');
    // `\s+` e nao espaco literal: o alinhamento das colunas do schema pertence
    // ao `prisma format`, e ele reescreve o model inteiro quando um campo de
    // nome mais longo entra. O que este contrato afirma e o DEFAULT da coluna,
    // nao a largura da tabulacao — e um teste que quebra por formatacao ensina
    // a nao formatar o schema, que e pior do que o teste protege.
    expect(schema).toMatch(/isFeatured\s+Boolean\s+@default\(false\)/);
  });

  it('o destaque decide a ORDEM do array, que e o contrato deste payload', () => {
    // A bandeira sozinha obrigaria a vitrine a reordenar por conta propria, e
    // este cardapio inteiro e construido sobre "a ordem do array e o contrato".
    const service = read('./public-menu.service.ts');
    expect(service).toMatch(
      /orderBy:\s*\[\s*\{\s*isFeatured:\s*'desc'\s*\},\s*\{\s*sortOrder:\s*'asc'\s*\},\s*\{\s*name:\s*'asc'\s*\}/,
    );
  });

  it('existe caminho de escrita: campo gravavel que volta na leitura', () => {
    // Coluna sem caminho de escrita e um contrato que nunca pode ser verdadeiro.
    const categories = read('../categories/categories.service.ts');
    expect(categories).toMatch(/isFeatured:\s*dto\.isFeatured \?\? false/);
    expect(categories).toMatch(
      /if \(dto\.isFeatured !== undefined\) data\.isFeatured = dto\.isFeatured;/,
    );
    expect(categories).toMatch(/isFeatured:\s*true,/);
    for (const dto of ['create-category.dto.ts', 'update-category.dto.ts']) {
      expect(read(`../categories/dto/${dto}`)).toMatch(
        /isFeatured\?: boolean;/,
      );
    }
  });

  it('a secao dos SEM CATEGORIA nunca e destaque', () => {
    const service = read('./public-menu.service.ts');
    expect(service).toMatch(/featured: false,\s*\n\s*items: loose,/);
  });
});

describe('o ETag continua sendo do CONTEUDO servido', () => {
  const item = (over: Record<string, unknown> = {}) => [
    {
      id: 'cat',
      name: 'Pizzas',
      featured: false,
      items: [
        {
          id: 'p1',
          name: 'Margherita',
          description: null,
          priceCents: 3_000,
          priceFromCents: 5_000,
          imageUrl: null,
          available: true,
          prepMinutes: 25,
          popularity: 1,
          modifierGroups: [],
          ...over,
        },
      ],
    },
  ];

  it('payload identico produz o mesmo etag', () => {
    expect(etagOf(item())).toBe(etagOf(item()));
  });

  it('cada campo NOVO invalida o cache ao mudar', () => {
    /*
     * E o comportamento que se quer, e nao um efeito colateral: o etag e o hash
     * do payload, entao o dia em que a pizza sobe para o primeiro lugar, ou em
     * que o tamanho mais barato esgota e o "a partir de" sobe, e o dia em que o
     * cliente PRECISA receber a versao nova. Um carimbo por `updatedAt` do
     * produto nao captaria nenhum dos dois.
     */
    const base = etagOf(item());
    expect(etagOf(item({ priceFromCents: 5_500 }))).not.toBe(base);
    expect(etagOf(item({ popularity: 2 }))).not.toBe(base);
    expect(etagOf(item({ prepMinutes: 40 }))).not.toBe(base);
    expect(etagOf(item({ popularity: null }))).not.toBe(base);
  });

  it('o etag continua cabendo no header, com ou sem campos novos', () => {
    expect(etagOf(item())).toHaveLength(27);
    expect(etagOf(item())).toMatch(/^[A-Za-z0-9_-]+$/);
  });
});

describe('os nomes sao exatamente os que o cliente aceita', () => {
  /**
   * `apps/menu/src/public-response-schemas.ts` e uma ALLOWLIST: o cliente valida
   * campo a campo e um nome divergente e um campo que a vitrine simplesmente
   * nunca le. Estes quatro nomes sao contrato entre dois repositorios de app
   * diferentes, e o unico lugar onde isso pode ser afirmado do lado do servidor
   * e aqui.
   */
  const service = read('./public-menu.service.ts');

  it('item carrega prepMinutes, priceFromCents e popularity', () => {
    expect(service).toMatch(/prepMinutes: number \| null;/);
    expect(service).toMatch(/priceFromCents: number;/);
    expect(service).toMatch(/popularity: number \| null;/);
  });

  it('categoria carrega featured', () => {
    expect(service).toMatch(/featured: boolean;/);
  });

  it('nenhum apelido concorrente entrou junto', () => {
    // Um `prepTimeMinutes` ou um `priceFrom` conviveriam com o nome certo sem
    // erro de compilacao e sem erro no cliente — apenas nao apareceriam na tela.
    for (const apelido of [
      'prepTimeMinutes',
      'preparationMinutes',
      'priceFrom:',
      'minPriceCents',
      'popularityRank',
      'isFeatured: boolean;',
    ]) {
      expect(service).not.toContain(apelido);
    }
  });
});
