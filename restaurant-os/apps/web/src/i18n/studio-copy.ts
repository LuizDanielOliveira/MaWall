import i18n from 'i18next';

/** The 3D lazy boundary loads this namespace before rendering its consumers. */
export function studioT(key: string, values: Record<string, unknown> = {}): string {
  return String(i18n.t(`salonStudio.${key}`, values));
}
