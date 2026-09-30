import { brazilPhoneDigits } from '../format.ts';
import type { CustomerMemory } from './customer.ts';

/** A valid local phone is data, never a verified server credential. */
export function deviceMobile(value: string): string | null {
  const raw = value.replace(/\D/g, '');
  const national = brazilPhoneDigits(value);
  if (raw.length !== national.length && !(raw.startsWith('55') && raw.length === 13)) return null;
  return /^[1-9]\d9\d{8}$/.test(national) ? national : null;
}
export function maskedDevicePhone(value: string): string {
  const phone = deviceMobile(value);
  return phone ? `(${phone.slice(0, 2)}) 9••••-${phone.slice(-4)}` : '';
}
export function deviceInitials(name: string): string {
  return name.trim().split(/\s+/u).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toLocaleUpperCase('pt-BR') || 'EU';
}
/** Changing phone cannot import another person's data or manufacture a bearer. */
export function phoneEntryPatch(memory: CustomerMemory, value: string, remembered: boolean): Partial<CustomerMemory> | null {
  const phone = deviceMobile(value);
  if (!phone) return null;
  return deviceMobile(memory.phone) === phone
    ? { phone, remembered }
    : { phone, name: '', address: null, addresses: [], remembered };
}
