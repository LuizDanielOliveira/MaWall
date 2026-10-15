import { centsToReaisString, reaisStringToCents } from './point-orders.money';

/**
 * PROVA DO DINHEIRO DA API DE ORDERS — o risco 1 da especificacao.
 *
 * A API legada da maquininha fala centavos inteiros; a de Orders fala reais em
 * texto. Um adapter que reaproveitasse o mapeamento antigo cobraria 100 vezes a
 * mais ou a menos, sem excecao nenhuma. Estes casos fixam a unidade nos dois
 * sentidos e a ida e volta exata em toda a faixa que o CHECK
 * `PaymentCharge_amount_money01` admite (1 a 100.000.000 centavos).
 *
 * O oraculo da ida e volta e escrito com `BigInt`, por outro caminho que o da
 * implementacao: comparar a funcao com ela mesma seria prova tautologica.
 */

function oraculo(cents: number): string {
  const grande = BigInt(cents);
  const resto = (grande % 100n).toString().padStart(2, '0');
  return `${grande / 100n}.${resto}`;
}

describe('centsToReaisString — centavos viram reais em texto', () => {
  it('5400 centavos sao "54.00", e nao "5400" nem "0.54"', () => {
    expect(centsToReaisString(5400)).toBe('54.00');
    expect(centsToReaisString(5400)).not.toBe('5400');
    expect(centsToReaisString(5400)).not.toBe('0.54');
  });

  it.each([
    [1, '0.01'],
    [7, '0.07'],
    [10, '0.10'],
    [99, '0.99'],
    [100, '1.00'],
    [1129, '11.29'],
    [100_000_000, '1000000.00'],
  ])('%i centavos -> "%s"', (cents, reais) => {
    // 1129 e 7 sao os valores que quebram `x / 100` em ponto flutuante
    // (11.290000000000001 e 0.07000000000000001).
    expect(centsToReaisString(cents)).toBe(reais);
  });

  it.each([
    [0],
    [-1],
    [-5400],
    [54.5],
    [0.01],
    [Number.NaN],
    [Number.POSITIVE_INFINITY],
    [Number.MAX_SAFE_INTEGER + 1],
  ])('recusa %p, que nao e centavo de cobranca', (cents) => {
    expect(() => centsToReaisString(cents)).toThrow(RangeError);
  });

  it('recusa texto mesmo quando parece numero', () => {
    expect(() => centsToReaisString('5400' as unknown as number)).toThrow(
      RangeError,
    );
  });
});

describe('reaisStringToCents — reais em texto viram centavos', () => {
  it('"54.00" e "54" sao 5400', () => {
    expect(reaisStringToCents('54.00')).toBe(5400);
    expect(reaisStringToCents('54')).toBe(5400);
  });

  it.each([
    ['0.01', 1],
    ['0.07', 7],
    ['11.29', 1129],
    ['24.50', 2450],
    ['120', 12000],
    ['0.00', 0],
    ['1000000.00', 100_000_000],
  ])('"%s" -> %i', (reais, cents) => {
    expect(reaisStringToCents(reais)).toBe(cents);
  });

  it.each([
    ['54.0'],
    ['54.000'],
    ['54,00'],
    ['1e3'],
    ['-54.00'],
    ['+54.00'],
    [' 54.00'],
    ['54.00 '],
    ['054.00'],
    ['.50'],
    ['54.'],
    ['NaN'],
    ['Infinity'],
    [''],
    ['R$ 54,00'],
  ])('recusa "%s"', (reais) => {
    expect(reaisStringToCents(reais)).toBeNull();
  });

  it.each([[5400], [54.0], [Number.NaN], [null], [undefined], [{}]])(
    'recusa %p, que nao e texto',
    (valor) => {
      // Numero cru e a porta do ponto flutuante: nem 5400 nem 54 passam.
      expect(reaisStringToCents(valor)).toBeNull();
    },
  );

  it('recusa inteiro grande demais para centavo exato', () => {
    expect(reaisStringToCents('999999999999999.99')).toBeNull();
  });
});

describe('ida e volta — 1 a 100.000.000 centavos', () => {
  /*
   * A faixa inteira tem 10^8 valores; percorre-la custa uns 40 s, caro demais
   * para a suite unitaria (a varredura inteira foi rodada fora do jest, contra
   * este modulo, em 15/10/2026: zero falhas). Aqui ela e coberta em quatro
   * camadas que juntas pegam o defeito de unidade e o de arredondamento: os
   * primeiros 200 mil (todas as combinacoes de centavos e as dezenas de
   * reais), os ultimos 200 mil (os inteiros de seis e sete digitos ao lado do
   * teto), um passo primo que atravessa a faixa inteira sem cair sempre na
   * mesma casa, e as bordas de cada potencia de dez.
   */
  function confere(cents: number): void {
    const reais = centsToReaisString(cents);
    if (reais !== oraculo(cents)) {
      throw new Error(`ida errada para ${cents}: ${reais}`);
    }
    const volta = reaisStringToCents(reais);
    if (volta !== cents) {
      throw new Error(`volta errada para ${cents}: ${String(volta)}`);
    }
  }

  it('os primeiros 200.000 centavos voltam exatos', () => {
    for (let cents = 1; cents <= 200_000; cents += 1) confere(cents);
  });

  it('os ultimos 200.000 centavos, ate o teto, voltam exatos', () => {
    for (let cents = 99_800_001; cents <= 100_000_000; cents += 1) {
      confere(cents);
    }
  });

  it('um passo primo atravessa a faixa inteira', () => {
    let vistos = 0;
    for (let cents = 1; cents <= 100_000_000; cents += 9_973) {
      confere(cents);
      vistos += 1;
    }
    expect(vistos).toBeGreaterThan(10_000);
  });

  it('as bordas de cada potencia de dez voltam exatas', () => {
    for (let potencia = 1; potencia <= 100_000_000; potencia *= 10) {
      for (const cents of [potencia - 1, potencia, potencia + 1]) {
        if (cents >= 1 && cents <= 100_000_000) confere(cents);
      }
    }
    confere(100_000_000);
  });
});
