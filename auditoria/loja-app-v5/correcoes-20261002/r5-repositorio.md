# R5, parte de repositório (03/10/2026)

Agente de repositório da R5, na branch `fix/loja-v5-r5-fechamento` (base `c5dbbc63`). Esta parte não
toca `apps/menu` nem os `scripts/check-menu-*`, que são do agente da loja. Ninguém fez commit, push ou
`pnpm install`, e nada foi escrito em produção. O que a verificação final pediu
([FECHAMENTO-2026-10-03.md](../FECHAMENTO-2026-10-03.md) §1.3 e §3) está fechado, com prova local:

| Item | Estado | Prova |
| --- | --- | --- |
| m13: recibos de #401–#409 fora do repositório | **Feito.** 1.313 arquivos (16,8 MB) em [recibos-codex-401-409/](../recibos-codex-401-409/README.md), com um PR por linha | Varredura de segredos e dados pessoais; `manifesto.json` com o SHA-256 de cada arquivo |
| `package-mac.mjs` instalava sem lockfile | **Feito.** `npm ci` a partir de `apps/desktop/build/mac-builder/` | Testes do desktop: 116/116. No contêiner, `npm ci` dá a mesma árvore de 283 pacotes do comando antigo |
| CONTINUAR dizia que a galeria DoD20 não estava feita | **Corrigido.** O topo também mostra a R5 em andamento | Checagem de links |
| Linha 1i do índice dizia que o "desfazer" saiu na R3 | **Corrigido** para #408 (01/10, decisão S31), na fonte do índice | Gerador refeito: só mudam a nota e o SHA do manifesto |
| ~200 chaves `storefrontV5` "com cara de mortas" | **25 removidas** nos dois idiomas, com prova estática. As outras 2.489 ficam | Testes do painel, catraca de i18n, typecheck e ESLint |

## 1. Recibos dos PRs #401–#409 (m13)

A cópia está em [../recibos-codex-401-409/](../recibos-codex-401-409/README.md). Ela veio de
`C:/Users/Luiz/Documents/Codex/2026-09-30`, uma pasta de 2,76 GB e 52.745 arquivos.

- **Como foi feita.** Por um script, em duas passadas: primeiro um ensaio que só listava, depois a cópia.
  - `work/` é a pasta `use-the-claude-design-mcp-https/work/` do Codex. Entraram os arquivos soltos
    de 30/09 18:00 a 01/10 12:10 (Brasília), entre o merge do #400 e o fim do #409, e as pastas
    `repair-p0-release/`, `repair-final-release/` e `repair-public-proof/`.
  - De `repair-admin-preview-20260930/` e de `verify-required-local-*` entraram só os arquivos soltos.
  - `task/` é a auditoria de código que orientou o #404.
- **Caminhos.** Os nomes e caminhos são os originais. Os 17 caminhos `work/…` citados em `ondas/repair-*.md`
  e `analise-20261001/` abrem dentro da cópia.
- **O que ficou de fora**, com o motivo listado no README da pasta:
  - a cópia do código que o Semgrep leu (54,6 MB, já está no git);
  - o binário do TruffleHog (68 MB);
  - os recibos do #399/#400;
  - as pastas de dados do Postgres de teste e os perfis de navegador;
  - `node_modules` e `.vite`;
  - 61 capturas que nenhum texto cita;
  - os QR das mesas da loja Design (cada QR carrega o token da mesa);
  - uma foto de produto;
  - uma captura de produção com CEP e número digitados.
- **Segredos e dados pessoais.** A varredura procurou:
  - chaves privadas, JWT e tokens do GitHub, do Mercado Pago, da AWS, do Slack e de APIs;
  - `Bearer`, senha em URL de banco e valores ao lado de nomes de segredo;
  - CPF, telefone e e-mail.

  Nenhum segredo real apareceu: o Codex já gravava os recibos de configuração com
  `secretsPrinted: false`. Mesmo assim, em 29 arquivos foram redigidos 81 telefones de teste e 28
  valores de fixture com nome de segredo. A lista com amostra mascarada está no `manifesto.json`.
- **Capturas abertas a olho.** Conferi as de conta, login, carteira, endereço e configuração em
  produção. Não há dado pessoal, fora a do CEP, que ficou de fora.
- **Exceção no `.gitignore`.** A raiz ignora `*.log`. A exceção
  `!auditoria/loja-app-v5/recibos-codex-401-409/**/*.log` deixa os 350 logs entrarem com o nome
  original. `git check-ignore` confirma: nenhum arquivo da pasta fica ignorado, e os outros `.log`
  continuam ignorados.

## 2. Lockfile das ferramentas do build do Mac

**Antes,** o `package-mac.mjs` rodava `npm install --no-save electron-builder@26.16.1 electron@44.4.4`
dentro do contêiner. Cada build resolvia de novo as ~280 dependências.

**Agora:**

- `restaurant-os/apps/desktop/build/mac-builder/package.json` declara só as duas ferramentas, nas
  versões do `package.json` do app. Fica fora do workspace do pnpm (`apps/*` só pega a primeira
  pasta), porque o build roda com npm, no Linux do contêiner.
- `package-lock.json` (lockfileVersion 3) fixa 283 pacotes, todos com `resolved` em
  `registry.npmjs.org` e integridade sha512. Foi gerado na mesma imagem do build
  (`node:22-bookworm@sha256:363e1587…`, npm 10.9.9) com
  `npm install --package-lock-only --prefer-offline`. O `--prefer-offline` reaproveita os metadados
  que o build do beta.4 deixou no volume `mawall-desktop-mac-cache`.
- `package-mac.mjs` mudou em três pontos:
  - copia o par para `/build/tools`, roda `npm ci --include=dev` e move a árvore para o lado do app;
  - antes de subir o Docker, `checkBuilderTools` confere que o manifesto e o lockfile fixam as mesmas
    versões do app. Se alguém subir o Electron e esquecer o lockfile, o build para na hora, com a
    mensagem certa;
  - o `macos-build.json` ganha o SHA-256 do lockfile, calculado com LF.
- `.gitignore`: a raiz ignora `build/`. A exceção `!restaurant-os/apps/desktop/build/` deixa a pasta
  entrar. O app não gera nada ali: a saída do electron-builder vai para `dist/` e o `buildResources`
  é `assets/`.
- README do desktop: a seção "Ferramentas fixadas" explica o par e traz o comando para gerar o
  lockfile de novo.
- Teste novo em `package.test.cjs`. Ele cobra:
  - as versões iguais às do app;
  - registro e integridade de cada pacote;
  - `npm ci` no script, sem nenhum `npm install` solto;
  - a conferência antes do Docker.

**Provas:**

- **Testes do desktop: 116/116** ([r5-repositorio-desktop-tests.txt](r5-repositorio-desktop-tests.txt)).
  Os negativos foram rodados numa cópia de rascunho:
  - com o lockfile fixando `electron 44.4.3`, o teste reprova;
  - com `npm install` no lugar de `npm ci`, o teste reprova;
  - o `package-mac.mjs` real para antes do Docker com "fixa electron 44.4.3, e o app usa 44.4.4".
- **No contêiner fixado**, segurando a trava ([r5-repositorio-mac-builder-npm-ci.txt](r5-repositorio-mac-builder-npm-ci.txt)):
  - o passo novo instalou 283 pacotes, `electron` 44.4.4 e `electron-builder` 26.16.1, sem o binário
    Linux do Electron;
  - `electron-builder --version` respondeu 26.16.1;
  - `npm ls --omit=dev` na cópia do app saiu com 0, que é o que o coletor do electron-builder roda;
  - o comando antigo, no mesmo contêiner, gerou uma árvore **idêntica** pacote a pacote (caminho,
    nome e versão).
- **Os zips do beta.4 não foram refeitos nem republicados.**

## 3. Documentação

- **[CONTINUAR](../CONTINUAR-LOJA-APP-V5.md).**
  - "Em uma frase" e a seção nova "R5 — fechamento (EM ANDAMENTO)" dizem que a R5 está aberta. O
    orquestrador atualiza depois do merge.
  - "Pendências técnicas": a galeria DoD20 está feita (com A1–A5), os recibos e o lockfile foram
    feitos na R5, e as chaves têm números novos.
  - "Onde está tudo" ganhou o fechamento, a galeria e os recibos.
  - O bloco "Cole isto" avisa da R5.
- **Índice da release** (`restaurant-os/docs/releases/evidence/loja-app-v5-screens/README.md`),
  linha 1i: agora diz "O "desfazer" da sacola saiu no #408 (01/10, decisão S31 do dono)".
  - O índice é gerado, então a correção foi feita na fonte: `galeria-indice.mjs`,
    `galeria-manifesto.mjs`, `manifesto-galeria.json` (o campo `limit` da 1i), `RELATORIO.md` (linha
    da sonda S2) e um comentário de `galeria-S2.mjs`.
  - Antes de mexer, conferi que o gerador reproduz o índice atual byte a byte.
  - Depois de refazer, o diff tem só três linhas: a nota da 1i no README, o `limit` no
    `manifest.json` e o SHA-256 do manifesto da galeria. Nenhum outro arquivo citava esse SHA.
- **[Índice da campanha](README.md):** seção "Fechamento e R5", a família `r5-repositorio-*` e a pasta
  dos recibos.

## 4. Chaves `storefrontV5` do painel

**O "~200" não se sustenta.** Uma busca que não trata o acesso por template, como
`` t(`storefrontV5.admin.${k}`) ``, lê `storefrontV5.admin.$` como se fosse um nome de chave. A primeira
passada deste script cometeu esse erro e achou 202 chaves "mortas", o mesmo número de antes. Com o caso
tratado, a prova estrita achou 13 chaves sem uso, e a revisão manual achou mais 12.

**Método** (script [r5-repositorio-i18n-chaves.cjs](r5-repositorio-i18n-chaves.cjs), resultado em
[r5-repositorio-i18n-chaves.json](r5-repositorio-i18n-chaves.json)):

- **Corpus:** o `restaurant-os` inteiro, fora `node_modules` e `dist`, com 9.022 arquivos de código,
  testes, scripts, gates, JSON e Markdown, inclusive `apps/menu`.
- **O dicionário:** os 10 arquivos de origem foram avaliados com o compilador TypeScript e montados
  como o i18next os vê, com 2.514 chaves por idioma. Nenhuma chave fica sombreada pelos spreads das
  partes.
- **Uma chave conta como usada se aparecer de qualquer uma destas formas:**
  - o caminho completo;
  - um caminho pai citado, que cobre a subárvore;
  - o começo de um template ou de uma concatenação, comparado por caractere;
  - acesso por propriedade nos dois testes que carregam o dicionário;
  - um literal relativo;
  - estar na raiz: há dois `` t(`storefrontV5.${estado}`) ``, em `storefront-v5-fields.tsx` e
    `NoticeStrip.tsx`;
  - ter o nome dela como palavra num dos 6 testes que leem o texto do dicionário.

**Removidas: 25 por idioma, 50 entradas.**

- **Pela prova estrita, sem nenhuma evidência (13):**
  - `preview.hint`, `follow`, `freeDelivery`, `noBanner`, `noProducts`, `imageFallback`, `qr`,
    `publicHint`, `noSlug`, `show`, `hide`;
  - `variantHints.PROMO`;
  - `shell.loading`.
- **Pela revisão manual (12).** Só a regra mais fraca as segurava: uma palavra comum num teste que lê
  o texto do dicionário.
  - `preview.title`, `saved`, `phone`, `status`, `minutes`, `pickup`, `delivery`, `table`, `menu`,
    `open`;
  - `variantHints.CAPA`;
  - `shell.stage.back`.

  Para cada uma, conferi que o caminho e o valor (pt-BR e en-US) não aparecem fora dos dicionários.
  "CAPA" só aparece como valor de `homeVariant`. Quem lia essas chaves era a prévia antiga e o bloco
  da vitrine: `git log -S` mostra que o último leitor saiu no #411 (`8a4c7355`).

**Ficam por dúvida: 18.** Elas também só se seguram pela regra mais fraca, mas há motivo concreto para
deixar:

- `sections.identity`, `vitrine`, `tracking` e `sectionHints.*`: um teste lê `v5.sections.schedule`.
  Sem o objeto pai, esse teste quebraria.
- `ops.labels.*` (12): o contrato de DTO cobra no texto do catálogo um rótulo `campo:` para cada
  campo das telas.

**Depois da remoção:** 2.489 chaves por idioma, pt-BR igual a en-US, 0 sem uso pela regra estrita e
0 sombreada. Cada bloco removido levou um comentário em pt-BR que explica o porquê e aponta para este
relatório.

## 5. Provas

| Prova | Resultado | Recibo |
| --- | --- | --- |
| `node --test test/*.test.cjs` em `apps/desktop` | 116/116 | [r5-repositorio-desktop-tests.txt](r5-repositorio-desktop-tests.txt) |
| `npm ci` do lockfile × `npm install` antigo, no contêiner fixado | 283 = 283 pacotes, árvores idênticas | [r5-repositorio-mac-builder-npm-ci.txt](r5-repositorio-mac-builder-npm-ci.txt) |
| `node --test ./src/lib/*.test.mjs` em `apps/web` (todos os testes do painel) | 3.943 de 3.944 passam (ver abaixo) | [r5-repositorio-web-tests.txt](r5-repositorio-web-tests.txt) |
| Pino de CSS da loja com as folhas do HEAD | passa | [r5-repositorio-css-head.txt](r5-repositorio-css-head.txt) |
| `node ./scripts/check-i18n-adoption.mjs` | OK, nenhuma regressão | [r5-repositorio-i18n-adoption.txt](r5-repositorio-i18n-adoption.txt) |
| `tsc --noEmit -p apps/web`, ESLint dos 4 dicionários e o teste da loja que lê o dicionário do painel (`pub03-contract`, "texto padrão do Clube") | 0 erro, 0 aviso, 1/1 | [r5-repositorio-web-typecheck-lint.txt](r5-repositorio-web-typecheck-lint.txt) |
| `check-fixture-credentials` | exit 0 | — |
| Checagem de links dos 7 documentos mexidos | 233 links, 0 quebrado | [r5-repositorio-links.txt](r5-repositorio-links.txt) |
| `git diff --check` dos arquivos mexidos | limpo; todos em LF | — |

**A única falha dos testes do painel não vem desta parte.** O teste que falhou é "the storefront CSS
at the measured places is the one the table was measured from", em
`storefront-phone-lines.contract.test.mjs:250`.

- Ele lê só `apps/menu/src/*.css`, e esta parte não toca `apps/menu`.
- Na árvore de trabalho, o agente da loja da R5 está mudando 5 dessas folhas (`shop-checkout-v5`,
  `shop-coupons`, `shop-loyalty-account`, `shop-order` e `shop-paridade`).
- Rodei o mesmo teste com as 32 folhas do HEAD, e ele passa.

O pino precisa ser refeito pelo dono das folhas, com
`node apps/web/scripts/measure-storefront-phone-lines.mjs`, segurando a trava. É o próprio teste que
manda fazer isso.

## 6. Checagem de links

Os links relativos foram conferidos com o script de checagem do rascunho da sessão. Ele ignora os
blocos de código. Entraram nesta conta 7 documentos:

- este relatório;
- o CONTINUAR;
- o índice da campanha;
- o README dos recibos;
- o índice da release;
- o RELATORIO da galeria;
- o README do desktop.

Resultado: 233 links e 0 quebrado ([r5-repositorio-links.txt](r5-repositorio-links.txt)). Os alvos
novos (recibos, galeria, fechamento e os `r5-repositorio-*`) existem, mas só funcionam no GitHub se
entrarem no mesmo commit (ver §7).

## 7. Para o orquestrador

- **Entram no commit (por caminho, nunca `git add -A`):**
  - `.gitignore`;
  - `restaurant-os/apps/desktop/{README.md,scripts/package-mac.mjs,test/package.test.cjs,build/mac-builder/}`;
  - os 4 dicionários de `apps/web/src/i18n/locales/parts/`;
  - `restaurant-os/docs/releases/evidence/loja-app-v5-screens/{README.md,manifest.json}`;
  - em `auditoria/loja-app-v5/`: `CONTINUAR-LOJA-APP-V5.md`, `correcoes-20261002/README.md`, os
    `correcoes-20261002/r5-repositorio*`, a pasta `recibos-codex-401-409/`, a pasta `galeria-final/`
    inteira e `FECHAMENTO-2026-10-03.md` com `fechamento-20261003/`. As duas últimas já estavam fora
    do git antes desta parte.
- **Efeito na Railway.** Os dicionários estão em `apps/web`, então o painel (`MaWall`) vai ser
  reconstruído. `apps/desktop`, `auditoria` e `docs` não disparam nenhum serviço.
- **Pino de CSS.** O `storefront-phone-lines.contract.test.mjs` fica vermelho até o agente da loja
  refazer o pino (§5).
- **CONTINUAR.** Depois do merge, a seção "R5 — fechamento" precisa do SHA, do PR e do estado de
  produção.

## Limites

- **Os recibos do Codex são copiados, não refeitos.** Um número deles vale o que valia em 01/10.
- **O lockfile prova que as ferramentas ficaram fixas.** Não prova que o próximo zip sai idêntico ao
  beta.4: os zips não são reprodutíveis byte a byte (datas) e não foram refeitos.
- **A prova das chaves é estática.** Uma chave montada de um jeito que nenhuma das regras vê, como um
  nome vindo do servidor, escaparia. Por isso a regra da raiz e as 18 de dúvida ficaram.
