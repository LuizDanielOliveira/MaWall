/** Provider metadata, not a measured GPS error radius. */
export type MapboxAddressProperties = {
  feature_type?: string;
  coordinates?: { accuracy?: string };
  match_code?: {
    confidence?: string;
    street?: string;
    address_number?: string;
  };
};

const ACCURACY_METERS: Record<string, number> = {
  rooftop: 15,
  point: 30,
  // A parcel may contain several addresses. Interpolation estimates even
  // whether the requested number exists; neither confirms the entrance.
  parcel: 150,
  interpolated: 150,
  intersection: 150,
  street: 150,
  block: 800,
  approximate: 800,
};

/**
 * O NUMERO QUE A MAPBOX PODE CASAR (28/09/2026).
 *
 * "Endereco sem numero" chega como "S/N" (a loja publica e a Central escrevem
 * assim, e o entregador le assim na comanda). Mandado a Mapbox como
 * `address_number=S/N`, ele nao casa casa nenhuma: a pergunta precisa volta
 * vazia, e a larga tambem, porque a entrada estruturada continua exigindo um
 * numero que nao existe. Sem coordenada, a cotacao da loja respondia 503
 * "Nao conseguimos localizar esse endereco agora" para todo endereco sem
 * numero. Aqui "S/N" e as grafias dele viram "sem numero para casar": quem
 * pergunta pula a busca de casa e vai direto a rua e ao CEP, com a precisao
 * de quem nao tem porta.
 */
const WITHOUT_NUMBER = /^(s\s*\/?\s*n\s*[º°o.]?|sem\s+n[uú]mero)$/i;

export function mapboxHouseNumber(number: string): string | null {
  const trimmed = number.trim();
  if (!trimmed || WITHOUT_NUMBER.test(trimmed)) return null;
  return trimmed;
}

/** Conservative application ranking; these values are NOT Mapbox guarantees. */
export function estimateMeters(accuracy?: string, confidence?: string): number {
  const base = ACCURACY_METERS[String(accuracy).toLowerCase()] ?? 800;
  const floor: Record<string, number> = {
    exact: 0,
    high: 0,
    medium: 150,
    low: 800,
  };
  return Math.max(base, floor[String(confidence).toLowerCase()] ?? 150);
}

export function mapboxAddressPrecision(
  properties: MapboxAddressProperties | undefined,
  mode: 'structured' | 'free-text',
  hasHouseNumber = true,
): number {
  const p = properties ?? {};
  // Free-text queries often omit locality components. Their global confidence
  // cannot replace matching the street and number that the user did supply.
  // Explicit low confidence still fails closed: the region may disagree.
  const base = estimateMeters(
    p.coordinates?.accuracy,
    mode === 'structured' || p.match_code?.confidence === 'low'
      ? p.match_code?.confidence
      : 'exact',
  );
  if (p.feature_type !== 'address') {
    return Math.max(base, p.feature_type === 'street' ? 150 : 800);
  }
  if (p.match_code?.street && p.match_code.street !== 'matched') {
    return Math.max(base, 800);
  }
  if (
    !hasHouseNumber ||
    p.match_code?.address_number !== 'matched' ||
    p.match_code?.street !== 'matched'
  ) {
    return Math.max(base, 150);
  }
  return base;
}

export function validAddressCoordinate(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180 &&
    (lat !== 0 || lng !== 0)
  );
}
