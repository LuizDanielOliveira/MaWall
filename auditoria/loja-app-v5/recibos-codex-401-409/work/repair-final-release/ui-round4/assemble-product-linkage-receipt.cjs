const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const cp = require('node:child_process');
const repo = 'C:/Users/Luiz/Documents/GitHub/MaWall';
const out = __dirname;
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(path.join(repo, file))).digest('hex');
const families = [
  ['peixe', 'Travessa de peixe meio a meio', 'Travessa premium de peixe'],
  ['petiscos', 'Dueto de petiscos', 'Festival de petiscos meio a meio'],
  ['moqueca', 'Moqueca meio a meio', 'Moqueca especial do mar'],
  ['pizza', 'Pizza meio a meio da casa', 'Pizza especial meio a meio'],
];
const products = families.flatMap(([family, ...names], familyIndex) => names.map((name, itemIndex) => ({
  name,
  sku: `DESIGN-TEST-${String(27 + familyIndex * 2 + itemIndex).padStart(3, '0')}`,
  builderKind: 'HALF_AND_HALF',
  categoryName: 'Meio a Meio',
  stationName: 'Cozinha',
  currentAvailability: 'PAUSED_UNTIL_ASSOCIATED',
  groupsInOrder: ['Design · Tamanho da montagem', `Design · Sabores de ${family}`],
  priceCents: null,
  priceEvidence: 'Capture the existing product price from the authorized admin UI; this file does not invent it.',
})));
const catalog = {
  status: 'CREATED_BY_PARENT_VIA_AUTHORIZED_UI_LINKAGE_PENDING_RELEASE',
  evidenceSource: 'Parent agent messages reporting real UI creation; this agent did not access production.',
  totalsReportedByParent: { existingProducts: 9, newCommonProducts: 26, newBuilderProducts: 8, totalProducts: 43 },
  products,
  expectedGroupContracts: [
    { name: 'Design · Tamanho da montagem', builderRole: 'SIZE', pricingMode: 'ADDITIVE', minSelected: 1, maxSelected: 1, isRequired: true,
      optionsReportedByParent: [
        { name: 'Individual', priceCents: 0, priceMultiplierBps: 10000 },
        { name: 'Compartilhar', priceCents: 2400, priceMultiplierBps: 15000 },
        { name: 'Família', priceCents: 4800, priceMultiplierBps: 20000 },
      ],
    },
    ...families.map(([family]) => ({ name: `Design · Sabores de ${family}`, builderRole: 'HALVES', pricingMode: 'MAX_OF_SELECTED', minSelected: 1, maxSelected: 2, isRequired: true, activeOptionCountReportedByParent: 6 })),
  ],
  productionVerificationNeeded: 'Read the actual role/required/min/max/active options, associate ordered IDs resolved by the UI, verify public price and available combinations, then make each builder available.',
  priceContract: 'product.baseCents + size.priceCents + round(max(selectedHalves.priceCents) * size.priceMultiplierBps / 10000) + optional STANDARD additive choices',
  adminProcedure: [
    'Cardápio → Produtos → select the existing SKU, rather than creating a duplicate.',
    'Personalização → Configurar → select Design · Tamanho da montagem and the matching Design · Sabores family.',
    'Order Tamanho first, Metades second, then Salvar grupos. Exactly one valid active Metades group is required.',
    'Check public product Individual/Compartilhar/Família, one flavor, two differently priced flavors, and edit/remove bag behavior.',
    'Make the product available only after the linked composition works.',
  ],
  tableConfigurationReportedByParent: { activeIndividualQrCount: 2, branchAcceptsTable: false, globalPublicTable: false, enablementPending: true },
};
fs.writeFileSync(path.join(out, 'catalog-plan.json'), JSON.stringify(catalog, null, 2) + '\n');
const files = [
  'restaurant-os/apps/web/src/components/menu/ProductInspector.tsx',
  'restaurant-os/apps/web/src/components/modifiers/ProductModifierGroupsPanel.tsx',
  'restaurant-os/apps/web/src/components/modifiers/product-builder-groups.ts',
  'restaurant-os/apps/web/src/components/modifiers/product-modifier-groups.css',
  'restaurant-os/apps/web/src/lib/api.ts',
  'restaurant-os/apps/web/src/i18n/locales/pt-BR.ts',
  'restaurant-os/apps/web/src/i18n/locales/en-US.ts',
  'restaurant-os/apps/web/src/lib/product-modifier-linkage.behavior.test.mjs',
];
const receipt = {
  status: 'PASS_LOCAL_PRODUCTION_LINKAGE_PENDING_RELEASE',
  atUtc: new Date().toISOString(),
  checkout: repo,
  head: cp.execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim(),
  ownPaths: files,
  sourceHashesAtReceipt: Object.fromEntries(files.map(file => [file, hash(file)])),
  sharedPaths: ['restaurant-os/apps/web/src/lib/api.ts'],
  tests: { selectedWebTests: { passed: 32, failed: 0, log: 'product-linkage-tests.log' }, lint: { exitCode: 0, log: 'product-linkage-lint.log' }, typecheck: { exitCode: 0, log: 'product-linkage-typecheck.log' } },
  contracts: ['Official existing GET/PUT product group routes; no new API endpoints.', 'product.view reads; product.manage writes; matching confirmed tenant/branch/identity.', 'Product and actor keys reset drafts; cookie transition and permission loss abort writes and discard late results.', 'Failed reads cannot replace links with an empty selection.', 'Exactly one HALVES required 1..2/MAX_OF_SELECTED; optional single SIZE required 1/ADDITIVE with valid multipliers and active choices.', 'Historical STANDARD builder associations remain visible, with explicit-role validation on configuration.'],
  productionMutationsByThisAgent: false,
  deferred: ['Deployed admin UI association of the eight paused builders, then public combination/price checks.', 'Global and branch TABLE enablement plus actual QR-to-salon/waiter smoke remain parent-owned.'],
};
fs.writeFileSync(path.join(out, 'product-linkage-receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
console.log(JSON.stringify({ status: receipt.status, productsPlanned: products.length, sourceFiles: files.length }));
