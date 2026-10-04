# Recibos dos PRs #401 a #409 (trazidos do workspace do Codex)

Os PRs #401 a #409 foram feitos pelo Codex entre 30/09 e 01/10/2026. Os recibos deles ficaram
fora do repositório, em `C:/Users/Luiz/Documents/Codex/2026-09-30/`. A análise de 01/10 registrou
isso como o achado m13. Esta pasta é a cópia versionada desses recibos, feita em 03/10/2026, na
onda R5.

- **Como ler os caminhos.** `work/` aqui é a pasta `use-the-claude-design-mcp-https/work/` do Codex,
  e `task/` é a pasta `task/`. Por isso, um caminho citado nos relatórios do repositório, como
  `work/repair-final-release/review-bonus-final-unit.log` em
  [repair-20260930-review.md](../ondas/repair-20260930-review.md), abre aqui com o mesmo nome. Os 17
  caminhos citados em `ondas/repair-*.md` e `analise-20261001/` existem nesta pasta.
- **O que entrou.** 1.313 arquivos, 16,8 MB: 1.244 de texto (logs, JSON, Markdown, scripts e
  diffs dos recibos) e 69 capturas de tela.
- **[manifesto.json](manifesto.json).** Lista cada arquivo com o caminho, o tamanho, a data e o
  SHA-256 da origem e da cópia. Lista também cada trecho redigido e cada grupo de arquivos que ficou
  de fora, com o motivo.
- **Não é prova nova.** São os recibos do Codex, copiados como estavam. Ninguém rodou nada de novo
  para gerar esta pasta, e um número daqui vale o que valia em 01/10.

## Um PR por linha

| PR | Merge | O que fez | Recibos |
| --- | --- | --- | --- |
| #401 | `0afce5fb`, 30/09 19:07 | Pedido de visitante e cotação de entrega deixam de responder 503 (`orderProtocol` vazio no DTO) | `work/repair-p0-pr.md` (corpo do PR), `work/p0-protocol-dto-*.log` e `work/p0-protocol-final.log` (antes e depois, typecheck, build, lint), `work/repair-p0-release/` (pausa e promoção dos frontends, deployments e remarcação do vigia) |
| #402 | `0a7dcd07`, 30/09 22:22 | Conta do cliente por telefone e senha, carteira, Clube com resgate, montador meio a meio e a configuração em cinco etapas | `work/repair-final-release/pr-body.md` e `README.md`; `release-readiness-and-staging.md`, `design-functionality-audit.md`, `design-detail-audit.md`; os logs soltos de `work/` de 30/09 entre 19:10 e 22:20 (`verify-*`, `password-*`, `wallet-*`, `loyalty-*`, `preferences-club-*`, `review-bonus-erasure-*`, `backend-*-handoff.json`, `payment-3ds-readonly-audit.md`); `work/repair-admin-preview-20260930/` (build e testes do painel); `work/repair-public-proof/` (capturas antes e depois); `work/verify-required-local-*` (subida do Postgres e do Redis locais); `security-staged*/` (Semgrep e TruffleHog, já sanitizados); `backend-observation-*.json` e `backend-failure-diagnostics-readonly.json` (o deploy em `0a7dcd07` reiniciando em laço) |
| #403 | `f394796f`, 30/09 22:56 | Leitor do CAPTCHA aceita o tempo limite numérico (a API e os workers paravam ao ligar o Turnstile) e o foco dos campos com um contorno só | `focus-pr-body.md`, `pr403-published-body.md`, `release-403-independent-review.md`, `publication-403.md`, `design-final-proof-boundary.md`, `hotfix403-*.json` (observação da frota até o SHA novo), `security-staged-bootstrap-focus*/` |
| #404 | `658d0955`, 01/10 02:02 | Home, stories, cupons, sacola e checkout mais perto do desenho | `task/` (auditoria de código feita em `f394796f` que orientou a rodada), `ui-oct01-account-coupons-review.md`, `ui-round2/` (`pr-body.md`, `final-release-receipt.json`, `browser-final-receipt.json`, `production-browser-proof.json`, `pr404-watchdog-*.json`, capturas `production-*`) |
| #405 | `faa96e7b`, 01/10 03:49 | Conta persistente por telefone e senha, entrada antes do pagamento e checkout preparado | `ui-round3/` (`pr-body.md`, `release-blueprint-round3.md`, `round3-release-commands.md`, `release-final-draft.md`, `customer-api-final-receipt.json`, `commit-review-receipt.json`, `security-final*/review-summary.md`); os logs soltos `work/wallet-persistent-round3*` e `work/customer-persistent-round3*` |
| #406 | `35d1815f`, 01/10 07:56 | Configurações em cinco assuntos, banner do Clube e montador meio a meio pelo painel | `ui-round4/` (`round4-pr-body.md`, `release-blueprint-round4.md`, `round4-release-commands.md`, `table-flow-audit.md`, `catalog-final-production-receipt.json`, `product-linkage-receipt.json`, `peer-review-receipt.json`, `rollout-*.log`, `admin-fixture/`) |
| #407 | `7078515e`, 01/10 08:58 | Inspetor do cardápio deixa de ficar atrás do menu lateral entre 761 e 1023 px | `ui-round5/` (`pr-body.md`, `release-blueprint-round5-*.md`, `round5-release-commands.md`, `inspector-local-receipt.json`, `inspector-pointer-production-readback.json`, `rollout-*.log`, `inspector-fixture/`) |
| #408 | `93a5a9d9`, 01/10 10:07 | Sessão do painel restaurada só com o `/me` atual e o "Desfazer" sai da sacola (decisão S31) | `ui-round6/` (`PR408-body.md`, `release-blueprint-round6-*.md`, `round6-release-commands.md`, `auth-restore-local-receipt.json`, `auth-session-restore-peer-review.json`, `menu-removal-local-receipt*.json`, `menu-r6-peer-review-*.json`, `cart-removal-no-undo-production.png`) |
| #409 | `6a7196bd`, 01/10 11:14 | Senha do cliente com no mínimo cinco caracteres, na tela e na API | `ui-round7/` (`pr-body.md`, `release-blueprint-round7-*.md`, `round7-release-commands.md`, `backend-password-minimum-five-receipt.json`, `password-peer-review-final-receipt.json`, `public-password-frontend-receipt.json`, `customer-password-postgres-final*.json`, `commit-receipt.json`, `signup-minimum-five-production.png`) |

Os caminhos sem prefixo na tabela ficam em `work/repair-final-release/`. A atribuição por PR segue
o corpo de cada PR e o horário de cada arquivo. Os scripts de publicação (`wave5-*`, `retag-watchdog.cjs`
e os `round*-*.cjs`) foram usados em mais de um PR.

## O que ficou de fora, e por quê

| Motivo | Arquivos | Tamanho |
| --- | --- | --- |
| Cópia do código do repositório que o Semgrep leu (`security-staged*/source/`, `ui-round*/security*/source/`): o código está no git | 1.945 | 54,6 MB |
| Arquivos soltos de `work/` de antes do #401 (recibos do #399 e do #400), mais 35 pastas da mesma época (entre elas os perfis de navegador), `outputs/` (entrega do #399/#400) e a sessão vazia `realtime-voice-chat/` | 411 | 25,9 MB |
| Binário do TruffleHog (`security-tools/trufflehog*`); o `checksums.txt` e o `provenance.json` entraram | 2 | 67,9 MB |
| Capturas que nenhum recibo de texto nem relatório do repositório cita | 61 | 2,8 MB |
| QR das mesas da loja Design (PDF, GIFs e páginas renderizadas): cada QR carrega o token da mesa | 10 | 0,4 MB |
| Foto de produto usada como asset (`ui-round6/assets/`), não captura | 1 | 2,5 MB |
| Captura de produção com CEP e número digitados (`production-address-footer-390.png`) | 1 | 32 KB |
| Fixtures do scanner, que incluem um segredo falso de teste | 82 | 23 KB |
| Listas de caminhos separadas por NUL e arquivos `.pid` | 4 | 22 KB |
| Pastas de dados do Postgres de teste (`verify-pg-*`, 32), `node_modules` e `.vite` (2) e links simbólicos para `node_modules` (2) | 36 pastas | — |

## Varredura de segredos e dados pessoais

Cada arquivo de texto passou por uma varredura antes da cópia. Ela procura:

- chaves privadas, JWT e tokens do GitHub, do Mercado Pago, da AWS, do Slack e de APIs;
- `Bearer`, senha dentro de URL de banco fora do host local e valores ao lado de nomes como
  `TOKEN`, `SECRET`, `PASSWORD` e `senha` (em código, só o literal entre aspas);
- CPF, telefone e e-mail fora dos domínios de exemplo.

Nenhum segredo real apareceu. O Codex já gravava os recibos de configuração sem valores
(`secretsPrinted: false`). Mesmo assim, 29 arquivos tiveram trechos trocados por `[REDIGIDO:<tipo>]`:

- **81 telefones**, todos de testes e fixtures, como `+55 11 98888-…`;
- **28 valores de fixture** com nome de segredo, como `SECRET='do-not-print…'`.

A lista arquivo a arquivo, com uma amostra mascarada de cada trecho, está em
`manifesto.json` → `redactions`.

Também conferi:

- **Endereços IP:** só aparecem os de documentação (`203.0.113.x`) e números de versão.
- **E-mails:** todos em domínios reservados (`example.test`, `example.invalid`).
- **Capturas de produção e do painel:** abri as que mostram conta, login, carteira, endereço e
  configuração. Nenhuma tem dado pessoal, fora a do CEP, que ficou de fora.
- **Chave do Turnstile:** a que aparece em `account-config-readonly.cjs` é a chave pública do site,
  a mesma que vai na página da loja.

## Como foi feito

1. Selecionei, em `work/`, os arquivos soltos de 30/09 18:00 a 01/10 12:10 (horário de Brasília). A
   janela começa depois do merge do #400 e termina depois do #409. Entraram também as pastas
   `repair-p0-release/`, `repair-final-release/`, `repair-public-proof/` e os arquivos soltos de
   `repair-admin-preview-20260930/` e `verify-required-local-*`. Por último, a pasta `task/`.
2. Fiz a varredura acima e copiei o texto com LF. O SHA-256 da origem fica no manifesto, ao lado
   do da cópia.
3. Copiei uma captura só quando o nome dela aparece num recibo de texto copiado ou em
   `ondas/` ou `analise-20261001/`.
4. O `.gitignore` da raiz ignora `*.log`. Uma exceção só para esta pasta mantém os nomes originais.
