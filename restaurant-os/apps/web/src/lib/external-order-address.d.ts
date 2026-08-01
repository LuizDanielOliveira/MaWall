import type { ChannelExternalOrderDraft } from "./api";

/** O formulario da tela: string vazia = campo em branco (nunca `null`). */
export type ExternalOrderForm = {
  street: string;
  number: string;
  complement: string;
  district: string;
  city: string;
  state: string;
  postalCode: string;
  phone: string;
};

export function extractPostalCode(addressLine: string): string | null;
export function extractState(addressLine: string): string | null;
export function extractStreetAndNumber(addressLine: string): {
  street: string | null;
  number: string | null;
};
export function extractCity(addressLine: string): string | null;
/** Sugestao a partir da linha livre — o rascunho ja gravado vence sempre. */
export function suggestExternalOrderAddress(
  addressLine: string,
  draft?: Partial<ChannelExternalOrderDraft> | null,
): ExternalOrderForm;
export function formatBrazilPhone(value: string | null | undefined): string;
