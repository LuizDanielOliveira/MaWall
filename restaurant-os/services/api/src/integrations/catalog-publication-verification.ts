import type { PartnerCatalogSnapshot } from './catalog-publication';
import type { CatalogPublicationExpectation } from './contracts/integration-adapter';

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
function rows(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value))
    throw new Error('CATALOG_PUBLICATION_EXPECTATION_INVALID');
  return value.map(object);
}
function required(value: unknown): string {
  if (typeof value !== 'string' || !value)
    throw new Error('CATALOG_PUBLICATION_EXPECTATION_INVALID');
  return value;
}
function optionalText(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}
function number(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value))
    throw new Error('CATALOG_PUBLICATION_EXPECTATION_INVALID');
  return value;
}
function cents(value: unknown): number {
  const result = Math.round(number(object(value).value) * 100);
  if (!Number.isSafeInteger(result) || result < 0)
    throw new Error('CATALOG_PUBLICATION_EXPECTATION_INVALID');
  return result;
}

/** Snapshot proof is used when the batch endpoint does not enumerate subresources. */
export function catalogPublicationExpectation(
  payload: unknown,
): CatalogPublicationExpectation | undefined {
  try {
    const source = object(payload);
    const item = object(source.item);
    const products = rows(source.products);
    const main = products.find((product) => product.id === item.productId);
    if (!main) return undefined;
    const groups = rows(source.optionGroups);
    const options = rows(source.options);
    return {
      itemId: required(item.id),
      productId: required(item.productId),
      externalCode: required(item.externalCode),
      categoryId: required(item.categoryId),
      name: required(main.name),
      description: optionalText(main.description),
      imagePath: optionalText(main.imagePath),
      priceCents: cents(item.price),
      status: required(item.status),
      groups: rows(main.optionGroups ?? []).map((link) => {
        const group = groups.find((group) => group.id === link.id);
        return {
          id: required(link.id),
          min: number(link.min),
          max: number(link.max),
          sequence: number(link.sequence),
          ...(group
            ? {
                name: required(group.name),
                status: required(group.status),
                options: options
                  .filter((option) => option.groupId === group.id)
                  .map((option) => {
                    const product = products.find(
                      (product) => product.id === option.productId,
                    );
                    if (!product)
                      throw new Error(
                        'CATALOG_PUBLICATION_EXPECTATION_INVALID',
                      );
                    return {
                      id: required(option.id),
                      productId: required(option.productId),
                      name: required(product.name),
                      imagePath: optionalText(product.imagePath),
                      priceCents: cents(option.price),
                      status: required(option.status),
                      sequence: number(option.sequence),
                    };
                  }),
              }
            : {}),
        };
      }),
    };
  } catch {
    return undefined;
  }
}

function samePhoto(
  expected: string | null,
  observed: string | null | undefined,
): boolean {
  if (observed === undefined) return false;
  return (
    expected === observed || !!(expected && observed?.endsWith(`/${expected}`))
  );
}

/** Missing fields and ambiguous identities are not proof of an applied PUT. */
export function matchesCatalogPublication(
  expected: CatalogPublicationExpectation,
  snapshot: PartnerCatalogSnapshot,
): boolean {
  try {
    const matches = snapshot.items.filter(
      (item) => item.id === expected.itemId,
    );
    if (matches.length !== 1) return false;
    const item = matches[0];
    if (item.publicationEvidenceComplete === false) return false;
    if (
      item.productId !== expected.productId ||
      item.externalCode !== expected.externalCode ||
      item.categoryId !== expected.categoryId ||
      item.name !== expected.name ||
      // As leituras do iFood (listagem e `GET /items/{id}`) NAO devolvem
      // `description` (medido em 12/11/2026). Ausente = "o parceiro nao
      // contou", nunca divergencia; presente, tem de bater.
      (item.description !== undefined &&
        item.description !== expected.description) ||
      !samePhoto(expected.imagePath, item.imagePath) ||
      item.priceCents !== expected.priceCents ||
      item.status !== expected.status ||
      !Array.isArray(item.optionGroups) ||
      item.optionGroups.length !== expected.groups.length
    )
      return false;
    return expected.groups.every((group) => {
      const matches = item.optionGroups!.filter(
        (entry) => entry.id === group.id,
      );
      if (matches.length !== 1) return false;
      const actual = matches[0];
      if (actual.min !== group.min || actual.max !== group.max) return false;
      if (
        group.name !== undefined &&
        (actual.name !== group.name || actual.status !== group.status)
      )
        return false;
      if (!group.options) return true;
      if (!actual.options || actual.options.length !== group.options.length)
        return false;
      return group.options.every((option) => {
        const matches = actual.options!.filter(
          (entry) => entry.id === option.id,
        );
        return (
          matches.length === 1 &&
          matches[0].productId === option.productId &&
          matches[0].name === option.name &&
          matches[0].priceCents === option.priceCents &&
          matches[0].status === option.status &&
          // A listagem do iFood OMITE `imagePath` do complemento sem foto
          // (medido em 12/11/2026). Ausente so prova "sem foto"; quando uma
          // foto foi enviada, o campo tem de vir e bater.
          samePhoto(option.imagePath, matches[0].imagePath ?? null)
        );
      });
    });
  } catch {
    return false;
  }
}

/** Keep raw validity separate from the legacy display normalizer. */
export function catalogPublicationEvidence(
  raw: Record<string, unknown>,
  categoryId: unknown,
) {
  const status = (value: unknown) =>
    value === 'AVAILABLE' || value === 'UNAVAILABLE';
  const text = (value: unknown) =>
    typeof value === 'string' && value.length > 0;
  const nullableText = (value: unknown) =>
    value === null || typeof value === 'string';
  const integer = (value: unknown) =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
  const price = (value: unknown) => {
    const amount = object(value).value;
    return (
      typeof amount === 'number' &&
      Number.isFinite(amount) &&
      amount >= 0 &&
      Number.isSafeInteger(Math.round(amount * 100))
    );
  };
  const groups = Array.isArray(raw.optionGroups)
    ? raw.optionGroups.map(object)
    : null;
  const commercial =
    status(raw.status) &&
    price(raw.price) &&
    groups !== null &&
    groups.every(
      (group) =>
        status(group.status) &&
        Array.isArray(group.options) &&
        group.options
          .map(object)
          .every((option) => status(option.status) && price(option.price)),
    );
  const complete =
    commercial &&
    text(raw.id) &&
    text(raw.productId) &&
    text(raw.externalCode) &&
    text(raw.name) &&
    text(categoryId) &&
    (raw.description === undefined || nullableText(raw.description)) &&
    nullableText(raw.imagePath) &&
    groups !== null &&
    groups.every(
      (group) =>
        text(group.id) &&
        text(group.name) &&
        integer(group.min) &&
        integer(group.max) &&
        Array.isArray(group.options) &&
        group.options
          .map(object)
          .every(
            (option) =>
              text(option.id) &&
              text(option.productId) &&
              text(option.name) &&
              (option.imagePath === undefined ||
                nullableText(option.imagePath)),
          ),
    );
  return {
    publicationStateVerified: commercial,
    publicationEvidenceComplete: complete,
  };
}
