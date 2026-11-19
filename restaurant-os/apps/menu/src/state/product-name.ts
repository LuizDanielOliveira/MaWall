/**
 * O NOME DO PRODUTO COMO A VITRINE LÊ (09/11/2026).
 *
 * O dono cadastra nomes longos e informativos — "Pizza Tradicional Grande (8
 * pedaços) - 1 ou 2 sabores" — e o cartão estreito do trilho partia a frase
 * em qualquer espaço: "(8" numa linha, "pedaços)" na outra, "2" sozinho no fim
 * de uma e "sabores" na seguinte. O cadastro não muda; muda só como ele é
 * mostrado:
 *
 * - o que vem depois do primeiro " - " é DETALHE, e o cartão o mostra numa
 *   linha própria, menor ("1 ou 2 sabores");
 * - parêntese CURTO nunca se parte ("(8 pedaços)"); o longo ("(promoção de
 *   terça)") continua quebrando entre palavras — preso inteiro, ele não
 *   caberia no cartão e o navegador o partiria no meio de uma palavra;
 * - número e a palavra seguinte andam juntos ("2 sabores", "350 ml").
 *
 * As junções usam espaço inquebrável (U+00A0): o texto continua o mesmo para
 * o leitor de tela e para a busca do navegador.
 */
const NBSP = '\u00a0';
/** Até aqui (sem os parênteses) a junção cabe no cartão mais estreito. */
const SHORT_GROUP = 12;

export type ProductNameParts = { main: string; detail: string | null };

export function productNameParts(name: string): ProductNameParts {
  // Um " - " solto no fim (detalhe apagado no cadastro) nao vira traco orfao.
  const [main, ...rest] = name
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/ -$/, '')
    // Prototipo v6 (18/11/2026): o preco que o cadastro escreve no fim do nome
    // ("... por R$69,90", "... por 84,90") sai — o cartao ja mostra o preco, com
    // o de antes riscado — e "1Pizza" ganha o espaco que faltou na digitacao.
    .replace(/\s+(?:por|a)\s+(?:apenas\s+|s[oó]\s+)?(?:R\$\s?)?\d[\d.]*(?:,\d{2})?\s*$/i, '')
    .replace(/(\d)(?=[A-ZÀ-Ú][a-zà-ú])/g, '$1 ')
    .split(' - ');
  const detail = rest.join(' - ');
  return { main: bindName(main), detail: detail ? bindName(detail) : null };
}

export function bindName(text: string): string {
  return text
    .replace(/\(([^()]*)\)/g, (group, inner: string) =>
      inner.length <= SHORT_GROUP ? group.replace(/ /g, NBSP) : group,
    )
    .replace(/(\d) (?=\S)/g, `$1${NBSP}`);
}
