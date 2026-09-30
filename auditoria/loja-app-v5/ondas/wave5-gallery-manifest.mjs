/** Index the real final photographs by the canvas IDs. No product state mutation. */
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const inputs = ['wave2-S1-captures', 'wave2-S2-probe', 'wave2-S3a-probe', 'wave2-S5-probe', 'wave2-captcha-App-isolated-policy-probe', 'wave2-S3a-3ds-probe', 'wave3-final-order-app-probe', 'wave2-table-tracking-browser-probe'];
const documents = new Map();
for (const name of inputs) documents.set(name, JSON.parse(await readFile(new URL(`./${name}.json`, import.meta.url), 'utf8')));
const identity = documents.get(inputs[0]);
for (const [name, doc] of documents) {
  if (doc.artifactKind !== 'built-dist' || doc.htmlSha256 !== identity.htmlSha256 || doc.receipt?.artifactHash !== identity.receipt?.artifactHash || doc.receipt?.sourceHash !== identity.receipt?.sourceHash) throw Error(`STALE_GALLERY_INPUT:${name}`);
  if (doc.error || doc.cleanupErrors?.length || doc.runtimeErrors?.length || (doc.status && !['passed','PASS'].includes(doc.status))) throw Error(`INCOMPLETE_GALLERY_EVIDENCE:${name}`);
  for (const row of [...(doc.results ?? []), ...(doc.cases ?? [])]) if (row.status !== 'passed') throw Error(`FAILED_GALLERY_CASE:${name}:${row.id ?? row.kind}`);
}
const pixProof = documents.get('wave2-captcha-App-isolated-policy-probe').cases?.find(row => row.kind === 'PIX');
if (!pixProof?.checks?.includes('published PIX QR image decodes and matches exactly the declared copy-and-paste payload')) throw Error('PIX_QR_IMAGE_NOT_ATTESTED');
const specs = [
  ['1a', 'Home · Capa da filial', 'S1-capa-390', 'wave2-S1-captures', { desktop:'S1-desktop-1280.png', text200:'S1-capa-390-text200.png', forcedColors:'S1-capa-390-forced-colors.png' }],
  ['1b', 'Home · Promo primeiro, grade', 'S1-promo-390', 'wave2-S1-captures', { text200:'S1-promo-390-text200.png', forcedColors:'S1-promo-390-forced-colors.png' }],
  ['1c', 'Pop-up de cupom na entrada', 'S1-welcome-390', 'wave2-S1-captures', { text200:'S1-welcome-390-text200.png', forcedColors:'S1-welcome-390-forced-colors.png' }],
  ['1d', 'Trocar filial', 'S1-branches-390', 'wave2-S1-captures'],
  ['1e', 'Filial fechada · pedir para depois', 'S1-closed-390', 'wave2-S1-captures'],
  ['1f', 'Produto · página cheia', 'S2-product-page-clean-390', 'wave2-S2-probe', { desktop:'S2-product-page-clean-390-desktop-1280.png' }],
  ['1g', 'Produto · gaveta sobre o cardápio', 'S2-product-sheet-clean-390', 'wave2-S2-probe'],
  ['1h', 'Monte sua travessa · meio a meio', 'S2-builder-390', 'wave2-S2-probe'],
  ['1i', 'Sacola · cupom + peça também', 'S2-cart-coupon-390', 'wave2-S2-probe'],
  ['1j', 'Checkout · página única', 'S3a-checkout-single-mobile-checkout-awaiting-consent', 'wave2-S3a-probe', { desktop:'S3a-checkout-single-mobile-checkout-awaiting-consent-desktop-1280.png', text200:'S3a-checkout-single-mobile-checkout-awaiting-consent-text200.png', forcedColors:'S3a-checkout-single-mobile-checkout-awaiting-consent-forced-colors.png' }],
  ['1k', 'Checkout · na mesa', '1k-TABLE-checkout', 'wave2-table-tracking-browser-probe', {}, 'Contrato D26: TABLE não aceita agendamento; a combinação original "na mesa, agendado" foi adaptada explicitamente.'],
  ['1l', 'Checkout · etapas 1/3', 'S3a-checkout-steps-mobile-receive', 'wave2-S3a-probe'],
  ['1m', 'Etapas 2/3 · cartão confirmado', 'S3a-checkout-steps-mobile-payment-confirmed', 'wave2-S3a-probe', {}, 'A confirmação visual não prepara/tokeniza/cobra. Campos seguros permanecem montados e visíveis para preservar a sessãoPSP; não se afirma recolhimento integral do formulário conforme o mock.'],
  ['1n', 'Etapas 3/3 · revisão', 'S3a-checkout-steps-mobile-review-awaiting-consent', 'wave2-S3a-probe', {}, 'Desvio intencional documentado no handoff S3a: campos seguros CARD_ONLINE continuam montados e visíveis durante a revisão para preservar a sessão PSP. Resumo e Alterar são alcançáveis por controles reais; a fotografia enquadra a região de revisão por scroll e não declara o colapso integral do mock.'],
  ['1o', 'Pix · código para pagamento', 'CAP-PIX-isolated-recovered', 'wave2-captcha-App-isolated-policy-probe', {}, 'API/PSP declarados; imagem QR gerada na fixture a partir do mesmo payload Pix não pagável. A prova confere imagem carregada e cópia desse payload, sem alegar homologação do PSP.'],
  ['1p', 'Pedido em andamento + aviso', '1p-tracking-390', 'wave3-final-order-app-probe', { desktop:'1p-tracking-390-desktop-1280.png', text200:'1p-tracking-390-text200.png', forcedColors:'1p-tracking-390-forced-colors.png' }],
  ['1q', 'Avaliar pedido', '1q-rating-390', 'wave3-final-order-app-probe'],
  ['1r', 'Meus pedidos', '1r-orders-390', 'wave3-final-order-app-probe'],
  ['1s', 'Cupons e ofertas', '1s-coupons-390', 'wave3-final-order-app-probe'],
  ['1t', 'Conta e perfil deste aparelho', 'S5-local-phone-consent-change-f5-390', 'wave2-S5-probe', {}, 'Entrada somente por telefone é perfil local do aparelho, conforme decisão do dono. Não autentica contas privadas, clube remoto nem autoriza recuperar dados pelo número.'],
  ['1u', 'Entrar com telefone neste aparelho', 'S5-phone-entry-clean-390', 'wave2-S5-probe', {}, 'Substitui WhatsApp do mock pela decisão vigente do dono: telefone sem SMS enquanto o provedor está em trial. Sem autenticação privada fictícia.'],
  ['1v', 'Tela do cartão · frente', 'S3a-checkout-single-mobile-card-front-clean', 'wave2-S3a-probe', {}, 'Cartão decorativo exibe placeholders; PAN/validade/CVV reais pertencem somente aos campos seguros do PSP.'],
  ['1w', 'Cartão vira no CVV', 'S3a-checkout-single-mobile-card-back-clean', 'wave2-S3a-probe', {}, 'Captura limpa com controles reais de virar. Foco trusted no iframe CVV e retorno ao número foram verificados separadamente sem ler conteúdo cross-origin.'],
  ['1x', 'Banco pede confirmação', 'S3a-bank-action-390', 'wave2-S3a-3ds-probe', {}, 'Fotografia do estado real do App que oferece a confirmação do banco; a interface do emissor é externa e não é replicada pelo mock da loja. O desafio foi exercitado separadamente com ACS/PSP declarados, POST creq real em TLS loopback e documento3DS do produto. Não é homologação do emissor.'],
  ['1y', 'Cartão aprovado', 'S3a-card-approved-390', 'wave2-S3a-3ds-probe', {}, 'Selo apenas após projeção PAID do servidor declarado e F5; não é inferido do clique ou da confirmação visual.'],
];
function photographs(value, list = []) {
  if (!value || typeof value !== 'object') return list;
  if (typeof value.screenshot === 'string' && value.geometry && value.mode) list.push(value);
  for (const child of Object.values(value)) if (typeof child === 'object') photographs(child, list);
  return list;
}
const screens = [];
for (const [id,title,base,report,extra={},limit=null] of specs) {
  const photos = photographs(documents.get(report));
  const names = {light:`${base}.png`,dark:`${base}-dark.png`,...extra};
  const files = {}, measurements = {}, sha256 = {};
  for (const [mode, name] of Object.entries(names)) {
    const path = `evidence/${name}`;
    const photo = photos.find(row => row.screenshot === path);
    if (!photo) throw Error(`PHOTO_NOT_ATTESTED:${id}:${path}`);
    if (photo.geometry.selectedText) throw Error(`SELECTED_TEXT_IN_REFERENCE:${id}:${mode}`);
    if (mode === 'dark' && !photo.geometry.dark) throw Error(`DARK_MEDIA_NOT_ACTIVE:${id}`);
    files[mode] = path; measurements[mode] = photo.geometry;
    sha256[mode] = createHash('sha256').update(await readFile(new URL(`./${path}`,import.meta.url))).digest('hex');
  }
  if (sha256.light === sha256.dark || measurements.light.background === measurements.dark.background) throw Error(`THEMES_NOT_DISTINCT:${id}`);
  screens.push({id,title,files,sha256,measurements,evidence:`${report}.json`,limit});
}
const result = {schema:1,kind:'Local fixture reference gallery, not production/external homologation',canvas:'docs/mockups/loja-app-v5/Loja App - Telas.dc.html',artifact:{...identity.receipt,htmlSha256:identity.htmlSha256},screens,totalStates:screens.length,themePairs:screens.length,limits:['Photographs use declared store/catalog/PSP/API fixtures and real built App, trusted controls and isolated browser profiles. Data and imagery differ from the illustrative MaWall canvas.','Images document state and layout; financial assertions and canonical accessibility/performance results remain in their own reports.','Dark/media/text200/forced-colors are Chromium/Edge on Windows; external PSP/SMS/maps/production validation remain separate.']};
await writeFile(new URL('./wave5-gallery-manifest.json',import.meta.url),JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({states:screens.length,pairs:screens.length,artifact:result.artifact},null,2));
