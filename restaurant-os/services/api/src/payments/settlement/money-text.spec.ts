import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decimalTextToCents } from './money-text';

/**
 * A COPIA E MEDIDA, nao confiada.
 *
 * `decimalTextToCents` e uma copia de `decimalToCents` do financeiro do iFood
 * (`integrations/channel-finance.service.ts`). Este spec le o CORPO daquela
 * funcao como texto e exige que seja identico ao daqui, alem de rodar um corpus
 * pelas duas. O dia em que uma mudar sem a outra, o commit reprova — a
 * alternativa (importar de la) arrastaria Nest e HTTP para dentro de um parser
 * que precisa ser puro.
 */
const CHANNEL_FINANCE = join(
  __dirname,
  '../../integrations/channel-finance.service.ts',
);

function bodyOf(source: string, name: string): string {
  const start = source.indexOf(`export function ${name}(`);
  expect(start).toBeGreaterThan(-1);
  const open = source.indexOf('{', start);
  const close = source.indexOf('\n}', open);
  return source.slice(open, close).replace(/\s+/gu, ' ').trim();
}

describe('decimalTextToCents', () => {
  it('tem o mesmo corpo de decimalToCents em channel-finance.service.ts', () => {
    const theirs = readFileSync(CHANNEL_FINANCE, 'utf8');
    const ours = readFileSync(join(__dirname, 'money-text.ts'), 'utf8');
    expect(bodyOf(ours, 'decimalTextToCents')).toBe(
      bodyOf(theirs, 'decimalToCents'),
    );
  });

  it('pina os mesmos resultados do original sobre um corpus com sinal, virgula e lixo', () => {
    const cases: Array<[string | number | null | undefined, number | null]> = [
      ['0.96', 96],
      ['-0.02', -2],
      ['1.00', 100],
      ['0,96', 96],
      ['-1,00', -100],
      [' 0.32 ', 32],
      ['', null],
      ['   ', null],
      [null, null],
      [undefined, null],
      ['abc', null],
      ['2.5', 250],
      ['-7.18', -718],
      [12.34, 1234],
      ['1e2', 10_000],
    ];
    for (const [input, expected] of cases) {
      expect(decimalTextToCents(input)).toBe(expected);
    }
  });
});
