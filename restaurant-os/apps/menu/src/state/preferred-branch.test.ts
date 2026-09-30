import assert from 'node:assert/strict';
import test from 'node:test';
import { forgetPreferredBranch, readPreferredBranch, writePreferredBranch } from './preferred-branch.ts';
test('a preferencia e isolada por rede e so persiste com consentimento, sem trocar URL', () => {
  const data = new Map<string,string>();
  const store = { getItem: (key:string) => data.get(key) ?? null, setItem: (key:string,value:string) => { data.set(key,value); }, removeItem: (key:string) => { data.delete(key); } };
  const branch = { slug: 'filial-centro', label: 'Centro' };
  assert.equal(writePreferredBranch('network-a', branch, false, store, 100), true);
  assert.equal(data.size, 0);
  assert.deepEqual(readPreferredBranch('network-a', store, 101), branch);
  assert.equal(readPreferredBranch('network-b', store, 101), null);
  assert.equal(writePreferredBranch('network-a', branch, true, store, 200), true);
  assert.equal(data.size, 1);
  assert.equal(writePreferredBranch('network-a', {slug:'../../secret',label:'X'}, true, store), false);
  assert.deepEqual(readPreferredBranch('network-a', store, 201), branch);
  assert.equal(readPreferredBranch('network-a', store, 200+30*86400000), null);
  assert.equal(data.size, 0);
});
test('armazenamento bloqueado ainda conserva preferencia da aba e esquecer a remove', () => {
  const denied = { getItem: () => {throw Error('blocked');}, setItem: () => {throw Error('blocked');}, removeItem: () => {throw Error('blocked');} };
  const branch = {slug:'filial-praia',label:'Praia'};
  assert.equal(writePreferredBranch('blocked-network', branch, true, denied), true);
  assert.deepEqual(readPreferredBranch('blocked-network', denied), branch);
  forgetPreferredBranch('blocked-network', denied);
  assert.equal(readPreferredBranch('blocked-network', denied), null);
});
