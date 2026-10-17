import assert from 'node:assert/strict';
import test from 'node:test';
import { parseFiscalReceipt } from './api-fiscal.ts';

const receipt = () => ({ available: true, recipient: { kind: 'CPF', display: '***.456.789-**' }, document: { status: 'AUTHORIZED', environment: 'HOMOLOGACAO', number: 42, series: 1, danfeUrl: 'https://api.focusnfe.com.br/danfe/receipt.pdf', consultationUrl: 'http://nfce.fazenda.sp.gov.br/consulta?p=chave' } });
test('contrato fiscal publico aceita apenas projecao minimizada', () => {
  assert.deepEqual(parseFiscalReceipt(receipt()), receipt());
  assert.deepEqual(parseFiscalReceipt({ available: false, recipient: null, document: null }), { available: false, recipient: null, document: null });
  assert.throws(() => parseFiscalReceipt({ ...receipt(), trackingToken: 'private' }));
  assert.throws(() => parseFiscalReceipt({ ...receipt(), recipient: { kind: 'CPF', display: '12345678909' } }));
  assert.throws(() => parseFiscalReceipt({ ...receipt(), document: { ...receipt().document, xmlStorageKey: 'private' } }));
});
test('contrato fiscal recusa situacao nova e links executaveis/com credencial', () => {
  for (const status of ['ERROR', '', null]) assert.throws(() => parseFiscalReceipt({ ...receipt(), document: { ...receipt().document, status } }));
  for (const danfeUrl of ['javascript:alert(1)', 'data:text/html,bad', 'http://example.test/file', 'https://secret@example.test/file']) assert.throws(() => parseFiscalReceipt({ ...receipt(), document: { ...receipt().document, danfeUrl } }));
});
