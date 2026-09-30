import assert from 'node:assert/strict';
import test from 'node:test';
import { EMPTY_CUSTOMER, type CustomerMemory } from './customer.ts';
import { deviceInitials, deviceMobile, maskedDevicePhone, phoneEntryPatch } from './device-profile.ts';

test('a entrada local aceita celular nacional e +55 sem truncar numero estrangeiro ou incompleto', () => {
  for (const value of ['11987654321', '(11) 98765-4321', '+55 (11) 98765-4321']) assert.equal(deviceMobile(value), '11987654321');
  for (const value of ['', '1187654321', '01987654321', '+1 11987654321', '119876543211', '55119876543211']) assert.equal(deviceMobile(value), null, value);
  assert.equal(maskedDevicePhone('+55 (11) 98765-4321'), '(11) 9••••-4321');
  assert.equal(maskedDevicePhone('123'), '');
});
test('o mesmo numero formatado preserva perfil e enderecos, nunca cria credencial', () => {
  const memory: CustomerMemory = { ...EMPTY_CUSTOMER, phone: '(11) 98765-4321', name: 'Luiz', remembered: true,
    address: { postalCode: '12345678', number: '10', complement: '', reference: '' },
    addresses: [{ id: 'local-a', label: 'Casa', postalCode: '12345678', number: '10', complement: '', reference: '' }],
  };
  assert.deepEqual(phoneEntryPatch(memory, '+5511987654321', false), { phone: '11987654321', remembered: false });
  const changed = phoneEntryPatch(memory, '21999998888', true);
  assert.deepEqual(changed, { phone: '21999998888', name: '', address: null, addresses: [], remembered: true });
  assert.deepEqual(Object.keys(changed!).sort(), ['address', 'addresses', 'name', 'phone', 'remembered']);
  assert.equal(phoneEntryPatch(memory, '123', true), null);
  assert.equal(memory.name, 'Luiz');
  assert.equal(memory.addresses.length, 1);
});
test('avatar local nao revela numero nem inventa identificacao de conta', () => {
  assert.equal(deviceInitials('  Luiz Daniel Oliveira  '), 'LD');
  assert.equal(deviceInitials(''), 'EU');
  assert.equal(deviceInitials('Ana'), 'A');
});
