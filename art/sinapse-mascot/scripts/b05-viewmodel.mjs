// Stage 5: the application <-> animation contract (View Model), its initial values and the artboard binding.
// Creates objects: run once per document.
import { readFileSync, writeFileSync } from 'node:fs';
import { call, cmd } from './rive-client.mjs';
const ids = JSON.parse(readFileSync('rive/ids.json', 'utf8'));
const save = () => writeFileSync('rive/ids.json', JSON.stringify(ids, null, 2));
if (ids.vm) throw new Error('view model already created (rive/ids.json)');

const enums = await cmd('viewmodel_editor', 'createDataEnums', { dataEnums: [
  { name: 'SinapseStatus', values: ['idle', 'focused', 'thinking', 'responding', 'success', 'error'] },
  { name: 'SinapseVariant', values: ['hero', 'sidebar'] },
] });
const created = await cmd('viewmodel_editor', 'createViewModels', { viewModels: [{ name: 'SinapseMascot', viewModelProperties: [
  { name: 'status', propertyType: 'enum', enumName: 'SinapseStatus' },
  { name: 'variant', propertyType: 'enum', enumName: 'SinapseVariant' },
  { name: 'lookX', propertyType: 'number' }, { name: 'lookY', propertyType: 'number' },
  { name: 'hovered', propertyType: 'boolean' }, { name: 'pressed', propertyType: 'boolean' },
  { name: 'motionIntensity', propertyType: 'number' }, { name: 'reducedMotion', propertyType: 'boolean' },
  { name: 'greet', propertyType: 'trigger' }, { name: 'blink', propertyType: 'trigger' }, { name: 'tap', propertyType: 'trigger' }, { name: 'celebrate', propertyType: 'trigger' },
] }] });
const vm = created.viewModels[0];
const enumOf = (name) => enums.dataEnums.find((e) => e.name === name);
ids.vm = { id: vm.id, props: Object.fromEntries(vm.viewModelProperties.map((p) => [p.name, p.id])), enums: { SinapseStatus: enumOf('SinapseStatus').id, SinapseVariant: enumOf('SinapseVariant').id } };
save();

// the editor creates a default instance ("Instance"); give it the initial values of the contract
const inst = (await cmd('viewmodel_editor', 'listViewModelInstances', { viewModelId: vm.id })).instances[0];
ids.vm.instanceId = inst.id; save();
const value = (name) => inst.viewModelProperties.find((p) => p.name === name).id;
const enumValue = (enumName, key) => enumOf(enumName).values.find((v) => v.key === key).id;
// property keys on instance values: 575 = number value, 560 = enum value id
await call('set_property_values', { propertyValues: {
  [value('motionIntensity')]: { 575: 1 },
  [value('status')]: { 560: enumValue('SinapseStatus', 'idle') },
  [value('variant')]: { 560: enumValue('SinapseVariant', 'hero') },
} });
console.log(JSON.stringify(await cmd('viewmodel_editor', 'bindViewModelToArtboard', { artboardId: '0-2', viewModelId: vm.id, viewModelInstanceId: inst.id })));
// Note: right after creation the editor may not list the view model yet (formulas that reference
// {{SinapseMascot/...}} fail until it does). Clicking anywhere in the editor refreshes it.
