/** Index the final gallery photographs by the canvas IDs. No product state mutation. */
/*
 * GALERIA FINAL (03/10/2026): adaptacao de `ondas/wave5-gallery-manifest.mjs`.
 * Mesmas travas (mesma identidade de artefato em todos os relatorios, nenhum caso
 * reprovado, foto atestada pela sonda, escuro realmente ativo, temas distintos,
 * QR do Pix conferido) e duas a mais: a regra das duas linhas medida em cada foto
 * a 390 px (claro e escuro) e as linhas novas da campanha (2a-2c).
 */
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const inputs = ['galeria-S1', 'galeria-S2', 'galeria-S3a', 'galeria-pix', 'galeria-3ds', 'galeria-pedido', 'galeria-mesa', 'galeria-conta', 'galeria-mensagens'];
const documents = new Map();
for (const name of inputs) documents.set(name, JSON.parse(await readFile(new URL(`./${name}.json`, import.meta.url), 'utf8')));
const identity = documents.get(inputs[0]);
for (const [name, doc] of documents) {
  if (doc.artifactKind !== 'built-dist' || doc.htmlSha256 !== identity.htmlSha256 || doc.receipt?.artifactHash !== identity.receipt?.artifactHash || doc.receipt?.sourceHash !== identity.receipt?.sourceHash || doc.receipt?.commit !== identity.receipt?.commit) throw Error(`STALE_GALLERY_INPUT:${name}`);
  if (doc.error || doc.cleanupErrors?.length || doc.runtimeErrors?.length || (doc.status && !['passed', 'PASS'].includes(doc.status))) throw Error(`INCOMPLETE_GALLERY_EVIDENCE:${name}`);
  for (const row of [...(doc.results ?? []), ...(doc.cases ?? [])]) if (row.status !== 'passed') throw Error(`FAILED_GALLERY_CASE:${name}:${row.id ?? row.kind ?? row.intent}`);
}
const before = JSON.parse(await readFile(new URL('./galeria-artefato-antes.json', import.meta.url), 'utf8'));
const after = JSON.parse(await readFile(new URL('./galeria-artefato-depois.json', import.meta.url), 'utf8'));
for (const check of [before, after]) if (check.measuredArtifactHash !== identity.receipt.artifactHash || check.measuredSourceHash !== identity.receipt.sourceHash || check.htmlSha256 !== identity.htmlSha256) throw Error('ARTIFACT_IDENTITY_DRIFT');
const pixProof = documents.get('galeria-pix').cases?.find(row => row.kind === 'PIX');
if (!pixProof?.checks?.includes('published PIX QR image decodes and matches exactly the declared copy-and-paste payload')) throw Error('PIX_QR_IMAGE_NOT_ATTESTED');
const s3a = name => `S3a-checkout-single-mobile-${name}`;
const specs = [
  ['1a', 'Home · Capa da filial', 'S1-capa-390', 'galeria-S1', { desktop: 'S1-desktop-1280.png', text200: 'S1-capa-390-text200.png', forcedColors: 'S1-capa-390-forced-colors.png' }],
  ['1b', 'Home · Promo primeiro, grade', 'S1-promo-390', 'galeria-S1', { text200: 'S1-promo-390-text200.png', forcedColors: 'S1-promo-390-forced-colors.png' }],
  ['1c', 'Pop-up de cupom na entrada', 'S1-welcome-390', 'galeria-S1', { text200: 'S1-welcome-390-text200.png', forcedColors: 'S1-welcome-390-forced-colors.png' }],
  ['1d', 'Trocar filial', 'S1-branches-390', 'galeria-S1'],
  ['1e', 'Filial fechada · aviso de duas linhas', 'S1-closed-390', 'galeria-S1', {}, 'Substitui "pedir para depois": o agendamento saiu por decisão do dono (02/10); a loja fechada mostra "Fechado · abre hoje às 18:00 / Veja o cardápio e peça quando abrir."'],
  ['1f', 'Produto · página cheia', 'S2-product-page-clean-390', 'galeria-S2', { desktop: 'S2-product-page-clean-390-desktop-1280.png' }],
  ['1g', 'Produto · gaveta sobre o cardápio', 'S2-product-sheet-clean-390', 'galeria-S2'],
  ['1h', 'Monte sua travessa · meio a meio', 'S2-builder-390', 'galeria-S2'],
  ['1i', 'Sacola · cupom + peça também', 'S2-cart-coupon-390', 'galeria-S2', {}, 'O "desfazer" da sacola saiu no #408 (01/10, decisão S31 do dono); a remoção de item só é anunciada. A foto é a sacola com o cupom aplicado.'],
  ['1j', 'Checkout · página única', s3a('checkout-ready'), 'galeria-S3a', { desktop: `${s3a('checkout-ready')}-desktop-1280.png`, text200: `${s3a('checkout-ready')}-text200.png`, forcedColors: `${s3a('checkout-ready')}-forced-colors.png` }, 'Sem caixa de aceite: desde a R3 o aviso de privacidade (2026-10-02) é um link que abre o texto. O cartão aparece resumido depois de confirmado na página própria.'],
  ['1k', 'Checkout · na mesa', '1k-TABLE-checkout', 'galeria-mesa', {}, 'Mesa não aceita agendamento (D26) e o agendamento saiu de vez em 02/10.'],
  ['1l', 'Checkout · etapas 1/3', 'S3a-checkout-steps-mobile-receive', 'galeria-S3a'],
  ['1m', 'Etapas 2/3 · cartão confirmado', 'S3a-checkout-steps-mobile-payment-confirmed', 'galeria-S3a', {}, 'A confirmação visual não tokeniza nem cobra. Desde a R3 o editor do cartão fica oculto no checkout depois de confirmar (o recolhimento do desenho); o desvio antigo, campos seguros visíveis, acabou.'],
  ['1n', 'Etapas 3/3 · revisão', 'S3a-checkout-steps-mobile-review-ready', 'galeria-S3a', {}, 'Revisão alcançada pelos controles reais; "Alterar" do pagamento volta à etapa 2 sem remontar os campos seguros.'],
  ['1o', 'Pix · código para pagamento', 'CAP-PIX-isolated-recovered', 'galeria-pix', {}, 'API/PSP declarados; imagem QR gerada na fixture a partir do mesmo payload Pix não pagável. A prova confere imagem carregada e cópia desse payload, sem alegar homologação do PSP.'],
  ['1p', 'Pedido em andamento + aviso', '1p-tracking-390', 'galeria-pedido', { desktop: '1p-tracking-390-desktop-1280.png', text200: '1p-tracking-390-text200.png', forcedColors: '1p-tracking-390-forced-colors.png' }],
  ['1q', 'Avaliar pedido', '1q-rating-390', 'galeria-pedido'],
  ['1r', 'Meus pedidos', '1r-orders-390', 'galeria-pedido'],
  ['1s', 'Cupons e ofertas', '1s-coupons-390', 'galeria-pedido'],
  ['1t', 'Minha conta (entrada com senha)', 'S5-account-390', 'galeria-conta', {}, 'Substitui o perfil local por telefone: a conta entra com telefone e senha (decisão do dono de 02/10). Conta, Clube e linhas vêm de servidor de contas declarado; nenhum login real.'],
  ['1u', 'Entrar com telefone e senha', 'S5-password-entry-390', 'galeria-conta', {}, 'Substitui "Entrar com telefone": o SMS/código saiu por decisão do dono (02/10); a entrada é telefone e senha.'],
  ['1v', 'Tela do cartão · frente', s3a('card-front-clean'), 'galeria-S3a', {}, 'Cartão decorativo exibe marcadores; PAN/validade/CVV reais pertencem somente aos campos seguros do PSP. Desde a R3 o toque em "Cartão de crédito" já abre esta página.'],
  ['1w', 'Cartão vira no CVV', s3a('card-back-clean'), 'galeria-S3a', {}, 'Captura limpa com o controle real de virar. O foco no CVV vira o cartão sozinho; conferido na mesma sonda.'],
  ['1x', 'Banco pede confirmação', 'S3a-bank-action-390', 'galeria-3ds', {}, 'A ação do banco é a folha "Confirme com seu banco". O desafio foi exercitado com ACS/PSP declarados, POST creq real em TLS loopback e o documento 3DS do produto. Não é homologação do emissor.'],
  ['1y', 'Cartão aprovado', 'S3a-card-approved-390', 'galeria-3ds', {}, 'Selo só depois da projeção PAID do servidor declarado e F5; não é inferido do clique.'],
  ['2a', 'Novo · Cartão recusado no checkout', 'S3a-checkout-card-refused-390', 'galeria-S3a', {}, 'Estado criado na campanha (R3/R4): recusa do emissor (percurso `card-online-declined` do gate), com o motivo do servidor e as saídas "Trocar para Pix" e "Digitar de novo". Nenhum acompanhamento nasce.'],
  ['2b', 'Novo · Cartão recusado no acompanhamento (k2)', 'R4-tracking-card-refused-390', 'galeria-mensagens', {}, 'Estado criado na R4 (contrato k2): "Cartão recusado" com uma frase e a saída "Pedir de novo"; total e código de um pedido de verdade. Estado `acompanhamento-cartao-recusado` do gate.'],
  ['2c', 'Novo · Boas-vindas com condições em 1 linha', 'R4-welcome-one-line-390', 'galeria-mensagens', {}, 'Estado criado na R4: as condições do cupom cabem numa linha a 390 px e o painel fica abaixo de 460 px. Estado `boas-vindas` do gate.'],
];
function photographs(value, list = []) {
  if (!value || typeof value !== 'object') return list;
  if (typeof value.screenshot === 'string' && value.geometry && value.mode) list.push(value);
  for (const child of Object.values(value)) if (typeof child === 'object') photographs(child, list);
  return list;
}
const screens = [];
const lineReport = [];
for (const [id, title, base, report, extra = {}, limit = null] of specs) {
  const photos = photographs(documents.get(report));
  const names = { light: `${base}.png`, dark: `${base}-dark.png`, ...extra };
  const files = {}, measurements = {}, sha256 = {};
  for (const [mode, name] of Object.entries(names)) {
    const path = `fotos/${name}`;
    const photo = photos.find(row => row.screenshot === path);
    if (!photo) throw Error(`PHOTO_NOT_ATTESTED:${id}:${path}`);
    if (photo.geometry.selectedText) throw Error(`SELECTED_TEXT_IN_REFERENCE:${id}:${mode}`);
    if (mode === 'dark' && !photo.geometry.dark) throw Error(`DARK_MEDIA_NOT_ACTIVE:${id}`);
    if (['light', 'dark'].includes(mode)) {
      if (!photo.messageLines) throw Error(`TWO_LINE_RULE_NOT_MEASURED:${id}:${mode}`);
      lineReport.push({ id, mode, messages: photo.messageLines.measured.length, maxLines: Math.max(0, ...photo.messageLines.measured.map(row => row.lines)), violations: photo.messageLines.violations });
    }
    files[mode] = path; measurements[mode] = photo.geometry;
    sha256[mode] = createHash('sha256').update(await readFile(new URL(`./${path}`, import.meta.url))).digest('hex');
  }
  if (sha256.light === sha256.dark || measurements.light.background === measurements.dark.background) throw Error(`THEMES_NOT_DISTINCT:${id}`);
  screens.push({ id, title, files, sha256, measurements, evidence: `${report}.json`, limit });
}
const violations = lineReport.filter(row => row.violations.length);
// Rolagem lateral: o documento mais largo que a janela em qualquer variante.
const horizontalOverflow = screens.flatMap(screen => Object.entries(screen.measurements).filter(([, g]) => g.scrollWidth > g.width).map(([mode, g]) => ({ id: screen.id, mode, width: g.width, scrollWidth: g.scrollWidth })));
const result = {
  schema: 1,
  kind: 'Local fixture reference gallery, not production/external homologation',
  canvas: 'docs/mockups/loja-app-v5/Loja App - Telas.dc.html',
  artifact: { ...identity.receipt, htmlSha256: identity.htmlSha256 },
  screens,
  totalStates: screens.length,
  canvasStates: screens.filter(screen => screen.id.startsWith('1')).length,
  campaignStates: screens.filter(screen => screen.id.startsWith('2')).length,
  themePairs: screens.length,
  // A galeria DOCUMENTA, nao esconde: o que a sonda do gate acusa numa tela que
  // nenhum percurso do gate visita fica registrado aqui como achado aberto.
  twoLineRule: { rule: 'Cada mensagem cabe em no máximo 2 linhas a 390 px; botão com rótulo de 1 linha, 8 px de folga e 44 px de altura (messageLinesProbe do gate), medido em cada foto clara e escura.', photographsMeasured: lineReport.length, maxLinesSeen: Math.max(...lineReport.map(row => row.maxLines)), photographsWithViolations: violations.length, violations },
  horizontalOverflow,
  limits: [
    'Photographs use declared store/catalog/PSP/API/account fixtures and the real built App, trusted controls and isolated browser profiles. Data and imagery differ from the illustrative MaWall canvas.',
    'Images document state and layout; financial assertions and canonical accessibility/performance results remain in their own reports.',
    'Dark/media/text200/forced-colors are Edge headless on Windows; external PSP/SMS/maps/production validation remain separate.',
    'Checkout photos (1j-1n, 1v-1y, 2a) use a branch fixture without "exigir conta"; the account entry and the signed-in account are 1u and 1t.',
  ],
};
await writeFile(new URL('./manifesto-galeria.json', import.meta.url), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({ states: screens.length, pairs: screens.length, photographs: screens.reduce((n, screen) => n + Object.keys(screen.files).length, 0), photographsWithTwoLineFindings: violations.map(row => `${row.id}:${row.mode}`), horizontalOverflow, maxLinesSeen: result.twoLineRule.maxLinesSeen, artifact: result.artifact }, null, 2));
