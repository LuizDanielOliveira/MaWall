import {
  apportionCents,
  centsToDecimal,
  issuedAtForState,
  nfceText,
  quantityToDecimal,
  unitPriceToDecimal,
} from './nfce-format';

/** Le "33.3333333333" de volta como fracao exata de reais, em BigInt. */
function decimalTimesQuantityInCents(unit: string, quantity: number) {
  const [integer, fraction = ''] = unit.split('.');
  const scale = 10n ** BigInt(fraction.length);
  const scaled = BigInt(integer) * scale + BigInt(fraction || '0');
  // (unitario * quantidade) em centavos, como fracao: numerador / escala.
  return { numerator: scaled * BigInt(quantity) * 100n, scale };
}

describe('formato da NFC-e (reais em texto, rateio e fuso)', () => {
  it('converte centavo em reais com duas casas por aritmetica de texto', () => {
    expect(centsToDecimal(0)).toBe('0.00');
    expect(centsToDecimal(7)).toBe('0.07');
    expect(centsToDecimal(1129)).toBe('11.29');
    expect(centsToDecimal(100_000_000)).toBe('1000000.00');
    expect(() => centsToDecimal(-1)).toThrow(RangeError);
    expect(() => centsToDecimal(10.5)).toThrow(RangeError);
  });

  it('escreve a quantidade com as quatro casas do leiaute', () => {
    expect(quantityToDecimal(3)).toBe('3.0000');
    expect(() => quantityToDecimal(0)).toThrow(RangeError);
  });

  it('deriva o unitario do total e fica na tolerancia de 1 centavo da SEFAZ (rejeicao 629)', () => {
    expect(unitPriceToDecimal(5000, 2)).toBe('25.00');
    expect(unitPriceToDecimal(7990, 1)).toBe('79.90');
    expect(unitPriceToDecimal(10000, 3)).toBe('33.3333333333');
    expect(unitPriceToDecimal(20000, 3)).toBe('66.6666666667');
    for (const [total, quantity] of [
      [10000, 3],
      [20000, 3],
      [1, 7],
      [99_999_999, 13],
      [12345, 99],
    ]) {
      const unit = unitPriceToDecimal(total, quantity);
      const { numerator, scale } = decimalTimesQuantityInCents(unit, quantity);
      const diff = numerator - BigInt(total) * scale;
      const abs = diff < 0n ? -diff : diff;
      // |quantidade x unitario - total| < 1 centavo.
      expect(abs < scale).toBe(true);
    }
  });

  it('rateia por maior resto: a soma fecha, nenhuma parte passa do peso e o empate vai para o primeiro', () => {
    expect(apportionCents(500, [5000, 1000])).toEqual([417, 83]);
    expect(apportionCents(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(apportionCents(0, [10, 20])).toEqual([0, 0]);
    const weights = [333, 1, 7_000_000, 42];
    const shares = apportionCents(7_000_376, weights);
    expect(shares.reduce((a, b) => a + b, 0)).toBe(7_000_376);
    shares.forEach((share, index) =>
      expect(share).toBeLessThanOrEqual(weights[index]),
    );
    expect(() => apportionCents(10, [0, 0])).toThrow(RangeError);
  });

  it('escreve a hora local da UF com o fuso: -03:00, -04:00 no MT e -05:00 no AC', () => {
    const at = new Date('2026-10-17T01:30:05.000Z');
    expect(issuedAtForState(at, 'SP')).toBe('2026-10-16T22:30:05-03:00');
    expect(issuedAtForState(at, 'MT')).toBe('2026-10-16T21:30:05-04:00');
    expect(issuedAtForState(at, 'AC')).toBe('2026-10-16T20:30:05-05:00');
    expect(() => issuedAtForState(new Date('x'), 'SP')).toThrow(RangeError);
  });

  it('limpa o texto livre: controle vira espaco, espaco simples e corte no limite', () => {
    expect(nfceText('  X\u0000-Burger\n duplo ', 120)).toBe('X -Burger duplo');
    expect(nfceText('abcdef', 3)).toBe('abc');
    expect(nfceText('   ', 10)).toBeNull();
    expect(nfceText(42, 10)).toBeNull();
  });

  it('so Latin-1 chega a nota: troca aspas curvas, travessao e reticencias, tira emoji e o resto', () => {
    expect(
      nfceText('Pizza \u{1f355} \u201cespecial\u201d \u2013 grande\u2026', 120),
    ).toBe('Pizza "especial" - grande...');
    // Acento do portugues e Latin-1 e fica; a forma decomposta e recomposta.
    expect(nfceText('A\u00e7a\u00ed com pa\u00e7oca', 60)).toBe(
      'A\u00e7a\u00ed com pa\u00e7oca',
    );
    expect(nfceText('Cafe\u0301', 60)).toBe('Caf\u00e9');
    // Letra de outra lingua perde a marca (L com barra vira L); ligadura se
    // desfaz; TM sai.
    expect(
      nfceText('Pierogi \u0141\u00f3d\u017a \ufb01no Cola\u2122', 60),
    ).toBe('Pierogi L\u00f3dz fino Cola');
    expect(nfceText('\u{1f355}\u{1f525}\ufe0f \u200d', 60)).toBeNull();
    for (const sample of [
      'Combo \u{1f525} \u2018top\u2019 \u2014 2\u00d7',
      '\u{1f468}\u200d\u{1f373} Chef',
    ]) {
      expect(/^[ -\u00ff]*$/u.test(nfceText(sample, 120) ?? '')).toBe(true);
    }
  });
});
