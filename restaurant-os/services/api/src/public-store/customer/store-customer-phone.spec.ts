import {
  BRAZILIAN_MOBILE_E164,
  maskPhoneE164,
  normalizeBrazilianMobile,
} from './store-customer-phone';

describe('normalizeBrazilianMobile — tres grafias, uma chave (S-02 item 3)', () => {
  it('reduz as tres grafias do mesmo numero a UMA forma canonica', () => {
    const canonical = '+5598988770142';
    expect(normalizeBrazilianMobile('(98) 98877-0142')).toBe(canonical);
    expect(normalizeBrazilianMobile('5598988770142')).toBe(canonical);
    expect(normalizeBrazilianMobile('+55 98 98877 0142')).toBe(canonical);
    expect(normalizeBrazilianMobile('98988770142')).toBe(canonical);
    expect(normalizeBrazilianMobile('  +55 (98) 9.8877-0142  ')).toBe(
      canonical,
    );
  });

  it('a forma canonica casa com o CHECK do banco', () => {
    expect(BRAZILIAN_MOBILE_E164.test('+5598988770142')).toBe(true);
    expect(BRAZILIAN_MOBILE_E164.test('#0123456789abcde')).toBe(false);
  });

  it('recusa fixo, estrangeiro, DDD invalido, numero curto e lixo — sempre null', () => {
    // Fixo (sem o 9 depois do DDD).
    expect(normalizeBrazilianMobile('(11) 3333-4444')).toBeNull();
    expect(normalizeBrazilianMobile('551133334444')).toBeNull();
    // Estrangeiro.
    expect(normalizeBrazilianMobile('+1 415 555 0142')).toBeNull();
    expect(normalizeBrazilianMobile('+351912345678')).toBeNull();
    // DDD comecando por zero.
    expect(normalizeBrazilianMobile('+5508988770142')).toBeNull();
    // Curto e longo demais.
    expect(normalizeBrazilianMobile('988770142')).toBeNull();
    expect(normalizeBrazilianMobile('55559898877014200')).toBeNull();
    // `+` no meio, letras, vazio, nao-string.
    expect(normalizeBrazilianMobile('98+988770142')).toBeNull();
    expect(normalizeBrazilianMobile('98 98877 abcd')).toBeNull();
    expect(normalizeBrazilianMobile('')).toBeNull();
    expect(normalizeBrazilianMobile(undefined)).toBeNull();
    expect(normalizeBrazilianMobile(5598988770142)).toBeNull();
  });
});

describe('maskPhoneE164', () => {
  it('mostra so DDD e os 4 ultimos digitos', () => {
    expect(maskPhoneE164('+5598988770142')).toBe('+55 98 •••••-0142');
  });

  it('nao vaza nada de uma forma que nao reconhece (lapide inclusa)', () => {
    expect(maskPhoneE164('#0123456789abcde')).toBe('•••');
    expect(maskPhoneE164('')).toBe('•••');
  });
});
