const fs = require('node:fs');
const path = require('node:path');
const previous = path.join(__dirname, '../ui-round3/scan-round3.cjs');
const additions = [
 'restaurant-os/apps/menu/src/banner-carousel.behavior.test.ts',
 'restaurant-os/apps/menu/src/components/CheckoutPrivacyNotice.tsx',
 'restaurant-os/apps/menu/src/loyalty-teaser.test.ts',
 'restaurant-os/apps/menu/src/loyalty-teaser.ts',
 'restaurant-os/apps/menu/src/shop-approval-motion.css',
 'restaurant-os/apps/menu/src/shop-checkout-privacy.css',
 'restaurant-os/apps/menu/src/shop-loyalty-teaser.css',
 'restaurant-os/apps/menu/src/table-checkout.behavior.test.ts',
 'restaurant-os/apps/web/src/components/modifiers/product-builder-groups.ts',
 'restaurant-os/apps/web/src/components/modifiers/product-modifier-groups.css',
 'restaurant-os/apps/web/src/components/settings/StorefrontClubTeaserEditor.tsx',
 'restaurant-os/apps/web/src/components/settings/StorefrontWorkspace.tsx',
 'restaurant-os/apps/web/src/components/settings/storefront-club-teaser.css',
 'restaurant-os/apps/web/src/components/settings/storefront-workspace-layout.ts',
 'restaurant-os/apps/web/src/components/settings/storefront-workspace.css',
 'restaurant-os/apps/web/src/lib/product-modifier-linkage.behavior.test.mjs',
 'restaurant-os/apps/web/src/lib/storefront-workspace.behavior.test.mjs',
 'restaurant-os/apps/web/src/lib/storefront-club-teaser.behavior.test.mjs',
 'restaurant-os/apps/web/public/assets/club-rewards-v1.webp',
 'restaurant-os/services/api/prisma/migrations/20261001010000_loyalty_teaser_presentation/migration.sql',
 'restaurant-os/services/api/src/public-store/dto/loyalty-teaser.dto.ts',
 'restaurant-os/services/api/src/public-store/storefront-loyalty-teaser.spec.ts',
 'restaurant-os/services/api/src/public-store/storefront-loyalty-teaser.ts',
];
const source = fs.readFileSync(previous, 'utf8')
 .replace(/const allowedNew = new Set\(\[[\s\S]*?\]\);/, `const allowedNew = new Set(${JSON.stringify(additions, null, 2)});`)
 .replaceAll('ROUND3_SECURITY_OUTPUT', 'ROUND4_SECURITY_OUTPUT')
 .replaceAll('round3', 'round4');
fs.writeFileSync(path.join(__dirname, 'scan-round4.cjs'), source);
console.log(JSON.stringify({ prepared: true, allowedNew: additions.length, previousScanner: previous }));
