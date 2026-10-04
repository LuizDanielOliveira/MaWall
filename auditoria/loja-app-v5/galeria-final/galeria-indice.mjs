/** Publish the DoD20 index for the final gallery without duplicating the photographs. */
/*
 * GALERIA FINAL (03/10/2026): adaptacao de `ondas/wave5-release-evidence-index.mjs`.
 * Le `manifesto-galeria.json`, confere o SHA256 de cada foto e escreve somente os
 * dois arquivos do indice em `restaurant-os/docs/releases/evidence/loja-app-v5-screens/`.
 *
 * ONDA R5 (03/10/2026, integrador): a galeria inteira foi refeita sobre a arvore
 * da R5 (`c5dbbc63` + as correcoes da R5 ainda sem commit). O recibo do build
 * continua dizendo `c5dbbc63` porque e o HEAD; quem diz que as fontes sao as da
 * R5 e o `sourceHash`, conferido antes e depois das fotos. As 70 fotos saem do
 * MESMO artefato porque o manifesto recusa relatorios de artefatos diferentes
 * (`STALE_GALLERY_INPUT`): refazer so as telas da R5 misturaria dois builds.
 * As fotos de antes das telas que a R5 mudou ficaram em `antes-r5/`.
 *
 * FIXER DA R5 (04/10/2026): a galeria inteira foi refeita de novo, agora com as
 * correcoes da revisao de UX da R5 (Cupons a 200%, a linha "Cartao pronto",
 * valores e selo de pago a 200%, a linha do cartao salvo). O "antes" continua
 * sendo `c5dbbc63` (producao): os defeitos que essas correcoes fecham ja
 * estavam la. So as notas e o texto da identidade mudaram aqui.
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const galleryDir = path.dirname(fileURLToPath(import.meta.url));
const repoDir = path.resolve(galleryDir, '../../..');
const targetDir = path.join(repoDir, 'restaurant-os/docs/releases/evidence/loja-app-v5-screens');
const canonicalFile = path.join(galleryDir, 'manifesto-galeria.json');
const canonicalBytes = await readFile(canonicalFile);
const canonical = JSON.parse(canonicalBytes.toString('utf8'));
if (canonical.canvasStates !== 25 || canonical.campaignStates !== 3 || canonical.themePairs !== canonical.totalStates) throw Error('DoD20 requires the 25 canvas pairs plus the 3 campaign pairs');
const findings = canonical.twoLineRule.violations;
const findingIds = [...new Set(findings.map(row => row.id))];
const relative = file => path.relative(targetDir, path.join(galleryDir, file)).split(path.sep).join('/');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const screens = [];
for (const screen of canonical.screens) {
  for (const [mode, file] of Object.entries(screen.files)) {
    if (sha256(await readFile(path.join(galleryDir, file))) !== screen.sha256[mode]) throw Error('Stale photograph: ' + file);
  }
  screens.push({ ...screen, files: Object.fromEntries(Object.entries(screen.files).map(([mode, file]) => [mode, relative(file)])), evidence: relative(screen.evidence) });
}
const historicalManifest = path.join(repoDir, 'auditoria/loja-app-v5/ondas/wave5-gallery-manifest.json');
const evidenceIndex = {
  ...canonical,
  kind: 'DoD20 release evidence index; photographs remain under auditoria/loja-app-v5/galeria-final/fotos.',
  canvas: '../../../mockups/loja-app-v5/Loja App - Telas.dc.html',
  canonicalManifest: { file: relative('manifesto-galeria.json'), sha256: sha256(canonicalBytes) },
  screens,
  buildIdentityPolicy: {
    method: 'DIRECT_REPLAY_OF_DECLARED_BUILT_ARTIFACT',
    binaryEquivalenceClaim: false,
    storefrontEquivalence: 'R5 tree: c5dbbc63 (HEAD; its storefront equals production 215a0044, #414 only touched apps/desktop) plus the uncommitted R5 storefront fixes (A1-A5, the 1j/1y quirks, the saved-card row label) and the R5 UX-review fixes applied by the R5 fixer (coupons at 200% text, the "Cartão pronto" line, money and the paid seal at 200%, the saved-card row width). The receipt commit is the HEAD; the sourceHash identifies the R5 sources and was checked before and after the photographs. The R5 merge commit carries these sources.',
    previousGallery: 'The c5dbbc63 photographs of the screens R5 changed (1p, 1j, 1s, 1t, 1y and the Club-failed extra) and the c5dbbc63 manifests are kept in auditoria/loja-app-v5/galeria-final/antes-r5/.',
    historicalCommit: '6ed5a6f84db184ff1bff6c9c0775bbbb0b89a7cd',
    historicalPacket: 'The prior 6ed5a6f8 index, its photographs (auditoria/loja-app-v5/ondas/evidence) and its manifest (auditoria/loja-app-v5/ondas/wave5-gallery-manifest.json, sha256 ' + sha256(await readFile(historicalManifest)) + ') were left untouched as history.',
    note: 'Compiled chunk names change with the build SHA. No filename normalization, binary equivalence assertion or relabeling of historical proof is used.',
  },
};
const labels = { light: 'Claro', dark: 'Escuro', desktop: 'Desktop', text200: 'Texto 200%', forcedColors: 'Cores forçadas' };
const shortNote = {
  '1e': 'Troca: o agendamento saiu (02/10); mostra a loja fechada com o aviso de 2 linhas.',
  '1i': 'O "desfazer" da sacola saiu no #408 (01/10, decisão S31 do dono).',
  '1j': 'Sem caixa de aceite desde a R3: o aviso de privacidade é um link. R5: a 200% de texto a página não rola mais para o lado (A2) e o "2 · Pagamento" do desktop fica numa linha. Revisão de UX da R5: o cartão confirmado diz "Cartão pronto" (2 linhas a 360 px; eram 3) e, a 200%, nenhum valor parte no meio.',
  '1m': 'Editor do cartão oculto no checkout depois de confirmar (fim do desvio antigo).',
  '1p': 'R5: o aviso "Saiu para entrega" tem 2 linhas (título e "A caminho do seu endereço."); eram 3 (A1).',
  '1s': 'R5: o código do cupom fica a 8 px da borda do botão; eram 4 (A4). Revisão de UX da R5: a 200% de texto o cupom empilha, o código fica inteiro e o "Aplicar" desce, sem rolar para o lado.',
  '1t': 'Troca: o perfil local por telefone saiu (02/10); mostra a conta entrada com senha. R5: a guarda mede a linha da lista contra o cartão com margem, 16 px (A5).',
  '1y': 'R5: o selo "Pagamento aprovado" fica numa linha, com o ícone ao lado, embaixo do título.',
  '1u': 'Troca: o SMS/código saiu (02/10); mostra a entrada por telefone e senha.',
  '1x': 'A ação do banco agora é a folha "Confirme com seu banco".',
  '2a': 'Novo na campanha (R3/R4).',
  '2b': 'Novo na R4 (contrato k2).',
  '2c': 'Novo na R4.',
};
const rows = screens.map(screen => '| ' + screen.id + ' | ' + screen.title.replaceAll('|', '\\|') + ' | ' + Object.entries(screen.files).map(([mode, file]) => '[' + labels[mode] + '](' + file + ')').join(' · ') + ' | [' + screen.evidence.split('/').at(-1) + '](' + screen.evidence + ') | ' + (shortNote[screen.id] ?? '') + ' |');
const reportNames = [...new Set(screens.map(screen => screen.evidence))];
const photoCount = screens.reduce((n, screen) => n + Object.keys(screen.files).length, 0);
const readme = [
  '# Loja App v5 — índice de evidências DoD20',
  '',
  `As 25 telas oficiais do desenho e os 3 estados novos da campanha de correções (R0 a R4) têm fotos em claro e escuro, ${photoCount} fotos ao todo, refeitas na onda R5. Home, produto, checkout e acompanhamento também têm desktop; Home, pop-up de boas-vindas, checkout e acompanhamento têm texto a 200% e cores forçadas. As imagens ficam na auditoria: este diretório contém só o índice e o manifesto, sem cópias das PNGs.`,
  '',
  '[Manifesto deste índice](manifest.json) · [Manifesto da galeria](' + relative('manifesto-galeria.json') + ') · [Relatório da galeria](' + relative('RELATORIO.md') + ') · [Desenho aprovado](../../../mockups/loja-app-v5/Loja%20App%20-%20Telas.dc.html)',
  '',
  '## Identidade testada',
  '',
  '- Commit: `' + canonical.artifact.commit + '`.',
  '- Fontes: `' + canonical.artifact.sourceHash + '`.',
  '- Artefato: `' + canonical.artifact.artifactHash + '`.',
  '- HTML: `' + canonical.artifact.htmlSha256 + '`.',
  '',
  'As fotos saem do App construído de forma hermética (`check-frontend-contracts --app=menu`) na árvore final da onda R5: o commit acima, que é o HEAD e tem a mesma loja de produção (215a0044), mais as correções da R5 ainda sem commit, inclusive as da revisão de UX aplicadas pelo fixer. O recibo do build guarda o HEAD; quem identifica as fontes da R5 é o hash de fontes, conferido antes e depois das fotos. O build foi copiado para uma pasta imutável e servido pelo `serve.mjs`.',
  '',
  'As 70 fotos saem desse mesmo artefato, porque o manifesto recusa relatórios de builds diferentes. As fotos de antes das telas que a R5 mudou (1p, 1j, 1s, 1t, 1y e o Clube fora do ar) e os manifestos de `c5dbbc63` ficaram em [`antes-r5/`](' + relative('antes-r5') + ').',
  '',
  'O índice anterior (`6ed5a6f84db184ff1bff6c9c0775bbbb0b89a7cd`, fotos em `auditoria/loja-app-v5/ondas/evidence`) ficou intacto como histórico. Nada foi renomeado nem reaproveitado: toda foto deste índice é nova.',
  '',
  '## Telas e variantes',
  '',
  '| ID | Tela | Fotografias | Relatório da execução | Nota |',
  '| --- | --- | --- | --- | --- |',
  ...rows,
  '',
  '## Provas e limites',
  '',
  `Os ${reportNames.length} relatórios abaixo têm a mesma identidade de fontes, artefato e HTML. Cada entrada do manifesto registra também o SHA256 de suas fotografias. Comportamentos financeiros, recuperação, acessibilidade e orçamento continuam avaliados nos relatórios próprios do gate; a fotografia não substitui essas asserções.`,
  '',
  ...reportNames.map(file => '- [' + file.split('/').at(-1) + '](' + file + ').'),
  '',
  `- Regra das duas linhas: medida em ${canonical.twoLineRule.photographsMeasured} fotos (claro e escuro, 390 px) com a mesma sonda do gate. ${findingIds.length ? `A sonda acusa ${findingIds.length} telas que nenhum percurso do gate visita: ${findingIds.map(id => '`' + id + '`').join(', ')}. Ficam registradas como achados abertos no manifesto e no [relatório da galeria](` + relative('RELATORIO.md') + '); as fotos mostram a tela como ela está.' : 'Nenhuma violação.'}`,
  `- Rolagem lateral: ${canonical.horizontalOverflow.length ? canonical.horizontalOverflow.map(row => '`' + row.id + '` ' + row.mode + ' (' + row.scrollWidth + ' px numa janela de ' + row.width + ')').join(', ') + '. Na galeria anterior a mesma variante não rolava; detalhe no relatório da galeria.' : 'nenhuma variante passa da largura da janela.'}`,
  '- As fotos usam dados declarados de loja, cardápio, conta, API e PSP em navegador isolado. Não certificam produção, Mapbox, login real ou homologação externa do emissor/PSP.',
  '- As fotos de checkout (1j a 1n, 1v a 1y, 2a) usam uma filial sem "exigir conta". A entrada da conta e a conta entrada estão em 1u e 1t.',
  '- `1o` usa uma imagem QR gerada na fixture a partir do mesmo payload declarado. Esse QR não é pagável; a sonda confere a imagem e o código copiado.',
  '- `1x` mostra a folha do App que oferece a confirmação do banco; o desafio externo é exercitado com ACS e PSP declarados na mesma sonda. `1y` depende da projeção PAID.',
  '- `2a`, `2b` e `2c` são estados que a campanha criou e que o desenho não tinha. `2b` e `2c` vêm dos estados da regra das duas linhas do gate (`MESSAGE_STATES`).',
  '',
  'Para reconstruir este índice: construa o App (`node scripts/check-frontend-contracts.mjs --app=menu --build-only` em `restaurant-os`), copie `apps/menu/dist` e `.tmp/frontend-contracts/menu.json` para uma pasta fora do repositório, rode `auditoria/loja-app-v5/galeria-final/rodar-galeria.ps1 -CandidateDirectory <pasta> -ExpectedCommit <sha>` no PowerShell e depois `node auditoria/loja-app-v5/galeria-final/galeria-manifesto.mjs` e `node auditoria/loja-app-v5/galeria-final/galeria-indice.mjs`. O gerador confere todos os hashes e escreve só estes dois arquivos.',
  '',
].join('\n');
await mkdir(targetDir, { recursive: true });
await writeFile(path.join(targetDir, 'manifest.json'), JSON.stringify(evidenceIndex, null, 2) + '\n');
await writeFile(path.join(targetDir, 'README.md'), readme);
for (const screen of screens) for (const file of Object.values(screen.files)) await readFile(path.resolve(targetDir, file));
console.log(JSON.stringify({ states: screens.length, pairs: canonical.themePairs, photographs: photoCount, directory: targetDir, artifact: canonical.artifact, identityPolicy: evidenceIndex.buildIdentityPolicy.method }, null, 2));
