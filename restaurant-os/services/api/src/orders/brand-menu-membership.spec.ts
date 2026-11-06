import {
  brandMenuRefusal,
  productsOutsideBrandMenu,
} from './brand-menu-membership';

describe('o produto entra na marca pela categoria', () => {
  const pizzas = 'cat-pizzas';
  const soDaDom = 'cat-so-da-dom';
  const calabresa = { id: 'p1', name: 'Calabresa', categoryId: pizzas };
  const daDom = { id: 'p2', name: 'Pizza da Dom', categoryId: soDaDom };
  const semCategoria = { id: 'p3', name: 'Brinde', categoryId: null };

  it('aceita o produto cuja categoria esta ligada a marca', () => {
    expect(
      productsOutsideBrandMenu([calabresa], new Set([pizzas, soDaDom])),
    ).toEqual([]);
  });

  it('recusa categoria sem vinculo e produto sem categoria, na ordem dada', () => {
    expect(
      productsOutsideBrandMenu(
        [calabresa, daDom, semCategoria],
        new Set([pizzas]),
      ).map((product) => product.id),
    ).toEqual(['p2', 'p3']);
  });

  it('a frase nomeia o produto e diz o que fazer, em duas linhas de celular', () => {
    const uma = brandMenuRefusal([daDom]);
    expect(uma).toBe(
      '“Pizza da Dom” não é desta marca: troque de loja ou ligue a categoria.',
    );
    expect(uma.length).toBeLessThanOrEqual(90);
    const duas = brandMenuRefusal([daDom, semCategoria]);
    expect(duas).toBe(
      '“Pizza da Dom” e mais 1 não são desta marca: troque de loja.',
    );
    expect(brandMenuRefusal([daDom, semCategoria, calabresa])).toContain(
      'e mais 2 não são desta marca',
    );
  });

  it('nome longo ou com sinais tecnicos nao estoura nem vira diagnostico', () => {
    const longo = {
      id: 'p4',
      name: 'Pizza 1/2 calabresa [promo] <quente> {grande} gigante',
      categoryId: null,
    };
    const frase = brandMenuRefusal([longo]);
    // Sem colchetes/chaves/sinais, barra com espaco, e no maximo 24 letras.
    expect(frase).toBe(
      '“Pizza 1 / 2 calabresa p…” não é desta marca: troque de loja ou ligue a categoria.',
    );
    expect(frase).not.toMatch(/[{}[\]<>]|\/[a-z0-9-]+\/[a-z0-9-]/i);
    expect(frase.length).toBeLessThanOrEqual(90);
  });
});
