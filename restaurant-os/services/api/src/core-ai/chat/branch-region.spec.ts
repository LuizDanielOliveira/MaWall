import { branchRegionFromAddress, branchRegionLabel } from './branch-region';

describe('branchRegionFromAddress (so a cidade e a UF saem do endereco)', () => {
  it.each([
    ['Avenida Paulista, Sao Paulo', 'Sao Paulo', null],
    ['Rua das Flores, 111, Curitiba - PR', 'Curitiba', 'PR'],
    [
      'Rua X, 111 - Centro, Belo Horizonte - MG, 30130-000, Brasil',
      'Belo Horizonte',
      'MG',
    ],
    ['Rua das Flores, 111, Recife, PE', 'Recife', 'PE'],
    ['Av. Beira Mar, 500, Fortaleza/ce', 'Fortaleza', 'CE'],
    ['Rua Augusta, 1200, Vila Velha', 'Vila Velha', null],
  ])('%s -> %s (%s)', (label, city, state) => {
    expect(branchRegionFromAddress(label)).toEqual(
      expect.objectContaining({ city, state }),
    );
  });

  it.each([
    [null],
    [undefined],
    [''],
    // uma linha so: nao da para saber qual parte e a cidade
    ['Avenida Paulista 1000 Sao Paulo'],
    // termina no numero
    ['Rua das Flores, 111'],
    // termina no bairro
    ['Rua A, 10, Centro'],
    ['Rua B, 20, Zona Sul'],
    // termina em outra rua
    ['Esquina da Rua A, Avenida B'],
  ])('%s -> sem regiao (nunca a regiao errada)', (label) => {
    expect(branchRegionFromAddress(label)).toBeNull();
  });

  it('nunca devolve rua, numero, bairro nem CEP', () => {
    const region = branchRegionFromAddress(
      'Rua X, 111 - Bela Vista, Sao Paulo - SP, 01310-100',
    );
    expect(region).toEqual({
      city: 'Sao Paulo',
      state: 'SP',
      stateName: 'São Paulo',
    });
    expect(JSON.stringify(region)).not.toMatch(/Rua|111|Bela Vista|01310/);
  });

  it('rotulo para a IA e a busca: cidade e UF', () => {
    expect(
      branchRegionLabel({ city: 'Curitiba', state: 'PR', stateName: 'Paraná' }),
    ).toBe('Curitiba - PR');
    expect(
      branchRegionLabel({ city: 'Sao Paulo', state: null, stateName: null }),
    ).toBe('Sao Paulo');
  });
});
