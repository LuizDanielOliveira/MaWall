/** Publish the DoD20 index without duplicating the canonical photographs. */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const auditDir = path.dirname(fileURLToPath(import.meta.url));
const repoDir = path.resolve(auditDir, '../../..');
const targetDir = path.join(repoDir, 'restaurant-os/docs/releases/evidence/loja-app-v5-screens');
const canonicalFile = path.join(auditDir, 'wave5-gallery-manifest.json');
const canonicalBytes = await readFile(canonicalFile);
const canonical = JSON.parse(canonicalBytes.toString('utf8'));
if (canonical.totalStates !== 25 || canonical.themePairs !== 25) throw Error('DoD20 requires all 25 theme pairs');
const relative = file => path.relative(targetDir, path.join(auditDir, file)).split(path.sep).join('/');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const screens = [];
for (const screen of canonical.screens) {
  for (const [mode, file] of Object.entries(screen.files)) {
    if (sha256(await readFile(path.join(auditDir, file))) !== screen.sha256[mode]) throw Error('Stale photograph: ' + file);
  }
  screens.push({ ...screen, files: Object.fromEntries(Object.entries(screen.files).map(([mode, file]) => [mode, relative(file)])), evidence: relative(screen.evidence) });
}
const evidenceIndex = {
  ...canonical,
  kind: 'DoD20 release evidence index; canonical photographs remain under auditoria/loja-app-v5/ondas/evidence.',
  canvas: '../../../mockups/loja-app-v5/Loja App - Telas.dc.html',
  canonicalManifest: { file: relative('wave5-gallery-manifest.json'), sha256: sha256(canonicalBytes) },
  screens,
  buildIdentityPolicy: {
    method: 'DIRECT_REPLAY_OF_DECLARED_BUILT_ARTIFACT',
    binaryEquivalenceClaim: false,
    historicalCommit: '6cf3c0c43d0252134ea2d0e7255a5df6ea271711',
    historicalPacket: 'The prior 6cf packet, including its original photographs, reports, hashes and receipt, was preserved locally before this replay.',
    note: 'Compiled chunk names change with the build SHA. No filename normalization, binary equivalence assertion or relabeling of historical proof is used.'
  }
};
const labels = { light: 'Claro', dark: 'Escuro', desktop: 'Desktop', text200: 'Texto 200%', forcedColors: 'Cores forçadas' };
const rows = screens.map(screen => '| ' + screen.id + ' | ' + screen.title.replaceAll('|', '\\|') + ' | ' + Object.entries(screen.files).map(([mode, file]) => '[' + labels[mode] + '](' + file + ')').join(' · ') + ' | [' + screen.evidence.split('/').at(-1) + '](' + screen.evidence + ') |');
const reportNames = [...new Set(screens.map(screen => screen.evidence))];
const readme = [
  '# Loja App v5 — índice de evidências DoD20',
  '',
  'As 25 telas oficiais do desenho têm referências em claro e escuro. Home, produto, checkout e acompanhamento também têm desktop; Home, checkout e acompanhamento têm texto a 200% e cores forçadas. As imagens permanecem na auditoria canônica: este diretório contém somente o índice e o manifesto, sem cópias das PNGs.',
  '',
  '[Manifesto deste índice](manifest.json) · [Manifesto canônico](' + relative('wave5-gallery-manifest.json') + ') · [Desenho aprovado](../../../mockups/loja-app-v5/Loja%20App%20-%20Telas.dc.html)',
  '',
  '## Identidade testada',
  '',
  '- Commit: `' + canonical.artifact.commit + '`.',
  '- Fontes: `' + canonical.artifact.sourceHash + '`.',
  '- Artefato: `' + canonical.artifact.artifactHash + '`.',
  '- HTML: `' + canonical.artifact.htmlSha256 + '`.',
  '',
  'Este índice usa execução direta do App construído na identidade acima. O pacote anterior `6cf3c0c43d0252134ea2d0e7255a5df6ea271711`, com suas próprias imagens, relatórios e hashes, foi preservado antes da nova execução. O SHA do build muda nomes de chunks; não houve normalização desses nomes, alegação de equivalência binária ou rebatismo de provas históricas. A mudança de EOL foi uma linha de metadados, mas o novo pacote foi comprovado novamente no seu próprio artefato.',
  '',
  '## Telas e variantes',
  '',
  '| ID | Tela | Fotografias | Relatório da execução |',
  '| --- | --- | --- | --- |',
  ...rows,
  '',
  '## Provas e limites',
  '',
  'Os oito relatórios abaixo têm a mesma identidade de fontes, artefato e HTML. Cada entrada do manifesto registra também o SHA256 de suas fotografias. Os comportamentos financeiros, recuperação, acessibilidade e orçamento são avaliados em relatórios próprios; a fotografia não substitui essas asserções.',
  '',
  ...reportNames.map(file => '- [' + file.split('/').at(-1) + '](' + file + ').'),
  '',
  '- [Dois perfis canônicos Linux](' + relative('wave5-menu-browser-linux-run.json') + ') e [recuperação canônica Windows com Git real](' + relative('wave5-menu-payment-recovery-windows.json') + ').',
  '- [Revisão visual da frente S2/S3a/S5](' + relative('wave5-storefront-browser-review.json') + '), com proveniência direta e reaproveitamento somente por SHA256 idêntico da fotografia; a revisão da Home e a revisão do acompanhamento estão em seus respectivos relatórios de auditoria.',
  '- As fotos usam dados declarados de loja, catálogo, API e PSP em navegador isolado. Não certificam produção, SMS, Mapbox ou homologação externa do emissor/PSP.',
  '- `1k` é checkout na mesa, sem agendamento conforme D26. `1t` e `1u` mostram o perfil local por telefone; ele não abre uma conta privada remota sem autenticação.',
  '- `1m` e `1n` mantêm os campos seguros montados e visíveis no cartão online para preservar a sessão do PSP. O resumo é alcançado por rolagem real; o recolhimento integral do mock é um desvio intencional documentado.',
  '- `1v` e `1w` usam apenas marcadores decorativos fixos, sem PAN, validade ou CVV projetados. `1x` mostra o estado do App que oferece a confirmação do banco; o desafio externo é exercitado por fixture separada. `1y` depende da projeção PAID.',
  '- `1o` usa uma imagem QR carregada e derivada do mesmo payload declarado na fixture. Esse QR não é pagável; sua proveniência está registrada no relatório e no manifesto.',
  '- Obrigado pela avaliação é um estado extra. Os IDs oficiais são `1r` Pedidos, `1s` Cupons, `1t` Conta e `1u` Entrada por telefone.',
  '',
  'Para reconstruir este índice: execute `node auditoria/loja-app-v5/ondas/wave5-release-evidence-index.mjs` na raiz do repositório, depois de gerar e validar o manifesto canônico. O gerador verifica todos os hashes e escreve somente estes dois arquivos de índice.',
  ''
].join('\n');
await mkdir(targetDir, { recursive: true });
await writeFile(path.join(targetDir, 'manifest.json'), JSON.stringify(evidenceIndex, null, 2) + '\n');
await writeFile(path.join(targetDir, 'README.md'), readme);
for (const screen of screens) for (const file of Object.values(screen.files)) await readFile(path.resolve(targetDir, file));
console.log(JSON.stringify({ states: screens.length, pairs: canonical.themePairs, photographs: screens.reduce((n, screen) => n + Object.keys(screen.files).length, 0), directory: targetDir, artifact: canonical.artifact, identityPolicy: evidenceIndex.buildIdentityPolicy.method }, null, 2));
