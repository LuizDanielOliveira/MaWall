import {
  commercialPhoneSearch,
  foldCommercialSearch,
} from './commercial-search';

describe('Portuguese commercial query normalization', () => {
  it('folds composed/decomposed accents, preserves SKU symbols and does not rank', () => {
    expect(foldCommercialSearch('CAFÉ AÇAÍ PÃO')).toBe('cafe acai pao');
    expect(foldCommercialSearch('Cafe\u0301')).toBe('cafe');
    expect(foldCommercialSearch('PZ-004')).toBe('pz-004');
  });
  it('normalizes only phone-shaped queries, never names with incidental digits', () => {
    expect(commercialPhoneSearch('+55 (11) 99876-5432')).toBe('5511998765432');
    expect(commercialPhoneSearch('Maria11')).toBeNull();
    expect(commercialPhoneSearch('( ) -')).toBeNull();
  });
});
