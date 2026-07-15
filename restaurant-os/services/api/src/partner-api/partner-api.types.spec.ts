import { normalizePartnerScopes } from './partner-api.types';

describe('partner API scopes', () => {
  it('aceita apenas scopes conhecidos e remove duplicados', () => {
    expect(
      normalizePartnerScopes(['orders:read', 'orders:read', 'admin:*', 123]),
    ).toEqual(['orders:read']);
  });
});
