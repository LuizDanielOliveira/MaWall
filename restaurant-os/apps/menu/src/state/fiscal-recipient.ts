export function normalizeFiscalRecipient(value: string): string {
  return value.replace(/[^0-9A-Za-z]/g, '').toUpperCase();
}

/** CPF and numeric/alphanumeric CNPJ; the server validates independently. */
export function validFiscalRecipient(raw: string): boolean {
  const value = normalizeFiscalRecipient(raw);
  if (/^[0-9]{11}$/.test(value)) {
    if (/^(\d)\1{10}$/.test(value)) return false;
    const digit = (length: number) => {
      let sum = 0;
      for (let index = 0; index < length; index += 1) sum += Number(value[index]) * (length + 1 - index);
      return (sum * 10) % 11 % 10;
    };
    return digit(9) === Number(value[9]) && digit(10) === Number(value[10]);
  }
  if (!/^[0-9A-Z]{12}[0-9]{2}$/.test(value) || /^(\d)\1{13}$/.test(value)) return false;
  const digit = (length: number) => {
    const weights = length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const rest = weights.reduce((sum, weight, index) => sum + (value.charCodeAt(index) - 48) * weight, 0) % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  return digit(12) === Number(value[12]) && digit(13) === Number(value[13]);
}
