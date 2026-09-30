import assert from 'node:assert/strict';import test from 'node:test';import{restoredTableSelection}from'./table-navigation.ts';
test('address imposes guest delivery except when an unresolved original TABLE must recover',()=>{
  const base={activeTable:false,step:'address' as const,historic:true,available:true,proofLive:true,sessionOpen:true};
  assert.equal(restoredTableSelection(base),false);assert.equal(restoredTableSelection({...base,activeTable:true,available:false,proofLive:false,sessionOpen:false}),true);
});
test('history TABLE boolean requires current capability, live tab proof and resolved open session',()=>{
  const base={activeTable:false,step:'checkout' as const,historic:true,available:true,proofLive:true,sessionOpen:true};
  assert.equal(restoredTableSelection(base),true);
  for(const patch of[{historic:'true'},{available:false},{proofLive:false},{sessionOpen:false},{historic:false}])assert.equal(restoredTableSelection({...base,...patch}),false);
});
