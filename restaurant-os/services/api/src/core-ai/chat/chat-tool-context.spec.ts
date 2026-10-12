import {
  boundChatToolContext,
  MAX_PROVIDER_TOOL_OUTPUT_CHARS,
  wasTruncated,
} from './chat-tool-context';

const dish = (index: number, extra = '') => ({
  ref: `menu:prod-${index}`,
  name: `Prato ${index}${extra}`,
  category: 'Principais',
  priceCents: 4_000 + index,
  costCents: 1_200,
  available: true,
});

describe('o que a ferramenta devolve cabe no contexto sem cortar o que cabe', () => {
  it('um cardapio de 60 pratos abaixo do orcamento chega inteiro, sem aviso', () => {
    const menu = {
      totalActive: 60,
      products: Array.from({ length: 60 }, (_, index) => dish(index)),
    };
    expect(JSON.stringify(menu).length).toBeLessThan(
      MAX_PROVIDER_TOOL_OUTPUT_CHARS,
    );

    const bounded = boundChatToolContext(menu) as typeof menu;

    // Antes: 20 pratos, porque toda lista saia cortada na largura 20.
    expect(bounded.products).toHaveLength(60);
    expect(bounded).toEqual(menu);
    expect(wasTruncated(bounded)).toBe(false);
  });

  it('acima do orcamento encolhe so a lista que pesa, mantendo os primeiros e dizendo quantos', () => {
    const big = {
      ref: 'inventory:branch-1',
      resumo: { insumos: 400 },
      semanas: ['s1', 's2', 's3'],
      ingredients: Array.from({ length: 400 }, (_, index) =>
        dish(index, ` ${'x'.repeat(120)}`),
      ),
    };
    expect(JSON.stringify(big).length).toBeGreaterThan(
      MAX_PROVIDER_TOOL_OUTPUT_CHARS,
    );

    const bounded = boundChatToolContext(big) as typeof big & {
      truncado: {
        motivo: string;
        listas: Array<{ lista: string; mostrados: number; total: number }>;
      };
    };

    expect(JSON.stringify(bounded).length).toBeLessThanOrEqual(
      MAX_PROVIDER_TOOL_OUTPUT_CHARS,
    );
    // A lista pequena fica intacta; a grande guarda o comeco, na ordem.
    expect(bounded.semanas).toEqual(['s1', 's2', 's3']);
    expect(bounded.ingredients.length).toBeGreaterThan(20);
    expect(bounded.ingredients.length).toBeLessThan(400);
    expect(bounded.ingredients[0]).toEqual(big.ingredients[0]);
    expect(bounded.ingredients.at(-1)).toEqual(
      big.ingredients[bounded.ingredients.length - 1],
    );
    expect(bounded.truncado.listas).toEqual([
      {
        lista: '/ingredients',
        mostrados: bounded.ingredients.length,
        total: 400,
      },
    ]);
    expect(bounded.truncado.motivo).toContain('primeiros itens');
    expect(wasTruncated(bounded)).toBe(true);
  });

  it('listas aninhadas encolhem pelo formato e o aviso diz o maximo mostrado', () => {
    const menu = {
      products: Array.from({ length: 12 }, (_, index) => ({
        ref: `menu:${index}`,
        receita: Array.from({ length: 80 }, (__, item) => ({
          insumo: `Insumo ${item} ${'y'.repeat(30)}`,
          quantidade: item,
        })),
      })),
    };

    const bounded = boundChatToolContext(menu) as typeof menu & {
      truncado: { listas: Array<{ lista: string; mostrados: number }> };
    };

    expect(JSON.stringify(bounded).length).toBeLessThanOrEqual(
      MAX_PROVIDER_TOOL_OUTPUT_CHARS,
    );
    // Os doze pratos continuam la; o que encolheu foi a ficha de cada um.
    expect(bounded.products).toHaveLength(12);
    expect(bounded.truncado.listas.map((entry) => entry.lista)).toEqual([
      '/products/*/receita',
    ]);
    expect(bounded.products[0].receita[0]).toEqual(menu.products[0].receita[0]);
  });

  it('limita texto longo e profundidade como antes', () => {
    const bounded = boundChatToolContext({
      texto: 'z'.repeat(5_000),
      a: { b: { c: { d: { e: { f: { g: 1 } } } } } },
    }) as { texto: string; a: unknown };
    expect(bounded.texto).toHaveLength(1_000);
    expect(JSON.stringify(bounded.a)).toContain('[depth-limited]');
  });
});
