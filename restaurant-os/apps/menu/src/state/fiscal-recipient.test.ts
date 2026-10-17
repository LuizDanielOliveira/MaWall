import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeFiscalRecipient, validFiscalRecipient } from './fiscal-recipient.ts';
import { createOrderTransaction, markUnknown, readOrderTransaction, verifyOrderTransaction, writeOrderTransaction } from './public-order-transaction.ts';

test('CPF/CNPJ fiscal aceita formato e confere digitos, incluindo CNPJ alfanumerico', () => {
  for (const value of ['123.456.789-09', '11.222.333/0001-81', '12.ABC.345/01DE-35']) assert.equal(validFiscalRecipient(value), true, value);
  for (const value of ['', '00000000000', '11111111111111', '12345678900', '12ABC34501DE36']) assert.equal(validFiscalRecipient(value), false, value);
  assert.equal(normalizeFiscalRecipient('12.abc.345/01de-35'), '12ABC34501DE35');
});

test('CPF escolhido integra o comando congelado e sobrevive F5/recuperacao sem mudar dinheiro', async () => {
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } };
  const options = { id: '927d0d79-664d-4af2-b730-21c716f7246e', now: 1000 };
  const order = { paymentIntent: 'PIX_ONLINE', cashTenderedCents: null, quoteToken: 'signed-quote', items: [{ productId: 'product', quantity: 1 }] };
  const withCpf = await createOrderTransaction(clientRequestId => ({ ...order, clientRequestId, fiscalRecipientTaxId: '12345678909' }), options);
  const withoutCpf = await createOrderTransaction(clientRequestId => ({ ...order, clientRequestId }), options);
  const absent = await createOrderTransaction(clientRequestId => ({ ...order, clientRequestId, fiscalRecipientTaxId: undefined }), options);
  assert.equal(absent.snapshot, withoutCpf.snapshot);
  assert.notEqual(withCpf.payloadHash, withoutCpf.payloadHash);
  const pending = markUnknown(withCpf, 1100);
  assert.equal(writeOrderTransaction('cantina', pending, storage), true);
  const restored = readOrderTransaction('cantina', storage, 1200)!;
  assert.equal(restored.snapshot, withCpf.snapshot);
  assert.equal(await verifyOrderTransaction(restored), true);
  const { fiscalRecipientTaxId, ...rest } = JSON.parse(restored.snapshot);
  assert.equal(fiscalRecipientTaxId, '12345678909');
  assert.deepEqual(rest, JSON.parse(withoutCpf.snapshot));
});
