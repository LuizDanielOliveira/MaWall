import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/**
 * O INVARIANTE, ESCRITO COMO TESTE.
 *
 * `closeBillWithin` é o único lugar do sistema onde uma Bill vira CLOSED. Isso
 * é uma alegação sobre o REPOSITÓRIO INTEIRO, e nenhum teste de comportamento
 * consegue prová-la: cada um exercita o caminho que conhece, e o defeito é
 * justamente o caminho que ninguém lembrou. Foi assim que o salão manteve um
 * `tx.bill.update({ status: CLOSED })` cru para a conta zerada por muito tempo
 * depois de a entrega ter sido consertada — a alegação estava escrita no
 * comentário do primitivo e era falsa.
 *
 * Fechar não é escrever o status: é o gatilho de estoque `ON_BILL_CLOSED` e o
 * evento `bill.closed` que alimenta outbox e projeção. Quem escreve CLOSED por
 * fora leva o status e deixa os dois para trás — e o buraco só aparece no
 * inventário do fim do mês, longe demais da causa.
 *
 * Este teste lê o código-fonte porque é o código-fonte que faz a alegação.
 */
const SOURCE_ROOT = join(__dirname, '..');
/** O único ponto de fechamento, relativo a `src/`. */
const CANONICAL_WRITER = join('bills', 'bills.service.ts');
const WRITE_CALL = /\.bill\.(update|updateMany|upsert)\(/g;
const CLOSED_WRITE = /status:\s*(BillStatus\.CLOSED|['"]CLOSED['"])/;

describe('Bill close single writer', () => {
  it('nenhum módulo além de closeBillWithin escreve BillStatus.CLOSED', () => {
    const offenders = sourceFiles().flatMap((file) => {
      const source = readFileSync(file, 'utf8');
      const relativePath = relative(SOURCE_ROOT, file);
      return closedWrites(source).map((snippet) => ({
        file: relativePath,
        snippet,
      }));
    });

    // A falha carrega o TRECHO ofensor: quem quebrar o invariante precisa ver
    // o que escreveu CLOSED, não só que "o teste do invariante caiu".
    const strays = offenders.filter(
      (offender) => offender.file !== CANONICAL_WRITER,
    );
    if (strays.length > 0) {
      throw new Error(
        `Bill vira CLOSED fora de closeBillWithin:\n${strays
          .map((stray) => `${stray.file}\n${stray.snippet}`)
          .join('\n---\n')}`,
      );
    }
    // E o primitivo escreve CLOSED UMA vez: duas seriam duas portas dentro da
    // única porta.
    expect(offenders.map((offender) => offender.file)).toEqual([
      CANONICAL_WRITER,
    ]);
  });
});

/** Todo `.ts` de produção sob `src/` — specs são o observador, não o objeto. */
function sourceFiles(): string[] {
  return readdirSync(SOURCE_ROOT, { recursive: true, encoding: 'utf8' })
    .filter((entry) => entry.endsWith('.ts') && !entry.endsWith('.spec.ts'))
    .map((entry) => join(SOURCE_ROOT, entry.split('/').join(sep)));
}

/**
 * Cada chamada de escrita na Bill, com o argumento inteiro (parênteses
 * balanceados) — o `status: CLOSED` pode estar em qualquer linha do objeto, e
 * um filtro por linha o perderia.
 */
function closedWrites(source: string): string[] {
  const found: string[] = [];
  for (const match of source.matchAll(WRITE_CALL)) {
    const start = match.index + match[0].length - 1;
    const call = balancedArgument(source, start);
    if (CLOSED_WRITE.test(call)) found.push(call);
  }
  return found;
}

function balancedArgument(source: string, openParenIndex: number): string {
  let depth = 0;
  for (let index = openParenIndex; index < source.length; index += 1) {
    const char = source[index];
    if (char === '(') depth += 1;
    if (char === ')') {
      depth -= 1;
      if (depth === 0) return source.slice(openParenIndex, index + 1);
    }
  }
  return source.slice(openParenIndex);
}
