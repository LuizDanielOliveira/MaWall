import {
  mapboxAddressPrecision,
  validAddressCoordinate,
} from './mapbox-address-precision';

const matched = {
  street: 'matched',
  address_number: 'matched',
  confidence: 'exact',
};

describe('Mapbox address precision does not invent an entrance', () => {
  it.each(['interpolated', 'parcel', 'approximate', 'new-provider-value'])(
    '%s requires review even with an exact textual match',
    (accuracy) => {
      expect(
        mapboxAddressPrecision(
          {
            feature_type: 'address',
            coordinates: { accuracy },
            match_code: matched,
          },
          'structured',
        ),
      ).toBeGreaterThan(120);
    },
  );

  it.each(['unmatched', 'plausible', 'not_applicable', undefined])(
    'number match %s cannot pass as a rooftop confirmation',
    (address_number) => {
      expect(
        mapboxAddressPrecision(
          {
            feature_type: 'address',
            coordinates: { accuracy: 'rooftop' },
            match_code: { ...matched, address_number },
          },
          'structured',
        ),
      ).toBeGreaterThan(120);
    },
  );

  it.each(['street', 'postcode', 'place', undefined])(
    'feature %s stays approximate despite rooftop metadata',
    (feature_type) => {
      expect(
        mapboxAddressPrecision(
          {
            feature_type,
            coordinates: { accuracy: 'rooftop' },
            match_code: matched,
          },
          'structured',
        ),
      ).toBeGreaterThan(120);
    },
  );

  it('requires a supplied number, known confidence and matching components for structured input', () => {
    const properties = {
      feature_type: 'address',
      coordinates: { accuracy: 'rooftop' },
      match_code: matched,
    };
    expect(mapboxAddressPrecision(properties, 'structured')).toBe(15);
    expect(
      mapboxAddressPrecision(properties, 'structured', false),
    ).toBeGreaterThan(120);
    expect(
      mapboxAddressPrecision(
        { ...properties, match_code: { ...matched, confidence: undefined } },
        'structured',
      ),
    ).toBeGreaterThan(120);
    expect(
      mapboxAddressPrecision(
        { ...properties, match_code: { ...matched, street: 'unmatched' } },
        'structured',
      ),
    ).toBe(800);
  });

  it('explicit low confidence never passes as a precise house even when number matches', () => {
    expect(
      mapboxAddressPrecision(
        {
          feature_type: 'address',
          coordinates: { accuracy: 'rooftop' },
          match_code: { ...matched, confidence: 'low' },
        },
        'free-text',
      ),
    ).toBe(800);
  });

  it.each([
    [NaN, -47],
    [-23, Infinity],
    [91, -47],
    [-23, -181],
    [0, 0],
  ])('rejects unusable coordinates %s,%s', (lat, lng) => {
    expect(validAddressCoordinate(lat, lng)).toBe(false);
  });
});
