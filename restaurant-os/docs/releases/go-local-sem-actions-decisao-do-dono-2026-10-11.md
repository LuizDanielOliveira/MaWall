# GO formal sem GitHub Actions: promoção local assinada pelo dono — decisão do dono (11/10/2026)

## A decisão

Em 09/10/2026 o dono decidiu que o projeto funciona sem GitHub Actions para o
**merge** ([decisão](./ci-local-decisao-do-dono-2026-10-09.md)). Aquela
decisão deixou escrito que a **promoção GO** continuava `NO_GO` por construção
e que "uma promoção sem Actions precisa de decisão própria do dono, com um novo
executor e uma nova raiz de assinatura desenhados para isso".

Esta é essa decisão. Em 11/10/2026, na sessão da nuvem, o dono disse:

> "faça o melhor para o sistema! precisa ser inteligente!"
>
> "fazer ficar GO formal"
>
> "github actions nao sera liberado agora, só daqui 1 mes, mas precisa ficar go
> SEM ELE!"
>
> "nao pode depender dele!"

O GO formal passa a ser a **promoção local assinada pelo dono**:

- **executor:** `pnpm release:promote`
  ([`scripts/release-promote.mjs`](../../scripts/release-promote.mjs)), que
  recusa enquanto qualquer condição falhar no candidato exato;
- **raiz de assinatura:** a chave SSH ed25519 do dono, listada em
  [`go-local-allowed-signers`](./go-local-allowed-signers) (versionado no
  próprio candidato), assinando com `ssh-keygen -Y sign` (namespace
  `mawall-go-local`) um recibo JSON canônico;
- **verificador:** `pnpm release:verify-go <sha>`
  ([`scripts/release-verify-go.mjs`](../../scripts/release-verify-go.mjs)),
  que qualquer pessoa com um clone roda, sem rede e sem credencial;
- **escopo:** o W1, versionado em [`release-scope-w1.json`](./release-scope-w1.json)
  ([decisão do escopo](./escopo-go-w1-decisao-do-dono-2026-10-11.md));
- **autoridade do Program Truth:** o repositório versionado mais este recibo
  (`REPO_VERSIONED_OWNER_SIGNED` em `program-truth.source.json`), no lugar da
  "atestação externa do control plane v4", que nunca existiu versionado.

Os workflows (`.github/workflows/*`) **não mudam**.

## O que a promoção local exige (todas, no mesmo candidato)

O "mesmo candidato" é o **sujeito GO**: sha256 de `git ls-tree -r -z
--full-tree` sem os diretórios `docs/releases/evidence/gate/` (atestações) e
`docs/releases/evidence/go/` (recibos). Qualquer byte fora deles — código,
escopo, manifesto, inventário, provas de produção, chave do dono — muda o
sujeito e invalida o recibo.

| # | Condição | Comando ou prova |
| --- | --- | --- |
| 1 | manifesto versionado válido, **zero bloqueios**, `PENDING_FINAL_GATES` | fase `versioned-candidate-manifest` |
| 2 | todo gate aplicável do escopo W1 (G-1, G0, G1, G2 e, desde as decisões de 11/10, G5) em PASS, com as 19 provas de produção versionadas e válidas em `docs/releases/evidence/go-w1/`, e as suítes do gate que o escopo nomeia presentes no candidato | `release-scope.mjs` |
| 3 | autoridade do Program Truth no repositório; findings do inventário com explicação mecânica | idem |
| 4 | inventário autenticado vinculado ao manifesto, capturado há no máximo 24 h na hora da promoção | `release:railway-inventory` |
| 5 | convergência de migrations com o alvo de rollback | fase do manifesto |
| 6 | Program Truth PASS | `check-program-truth.mjs` |
| 7 | atestação PASS do gate local (53/53 e faixas) | `gate:attest`, `gate:verify-attestation` |
| 8 | `security:local -- --todas`: Semgrep, segredo, auditoria de dependência e Program Truth PASS; **CodeQL `SEM_EQUIVALENTE_LOCAL`** | `security:local` |
| 9 | `release:preflight` PASS e `release:verify` PASS (a bateria inteira) | os dois |
| 10 | navegador da loja com delivery, pagamento online e link público | `check:menu:browser` com os três `--include-conditional-*` |
| 11 | o que cada serviço roda foi construído das mesmas entradas do candidato | `git diff` nos `watchPatterns` |
| 12 | uma chave do dono em `go-local-allowed-signers` e a assinatura dela | `ssh-keygen -Y sign` |

As 19 provas de produção, o que cada uma prova e a etapa que a produz estão em
[`auditoria/go-formal-2026-10-11/falta-para-go.md`](../../../auditoria/go-formal-2026-10-11/falta-para-go.md).

## O que o caminho local prova

- **Quem declarou e o quê:** a assinatura SSHSIG prende a chave do dono aos
  bytes exatos do recibo; o verificador confere em Node (ed25519 do
  `node:crypto`) **e**, quando instalado, pelo `ssh-keygen -Y verify` — os dois
  têm de concordar.
- **Sobre qual código:** o sujeito GO; mudar qualquer byte depois invalida.
- **Que tudo foi refeito, não copiado:** o verificador refaz a avaliação inteira
  com o relógio parado no instante do recibo e exige que o recibo diga
  exatamente o que ela recalcula (gates, sha256 das provas, manifesto,
  inventário, atestação, preflight, verify, segurança, navegador, implantação).
  Um recibo assinado que afirma um gate a mais não verifica.
- **Que a produção está dentro do escopo:** a prova `escopo-producao` lê as
  capacidades resolvidas, a frota, as flags por conta, os grants e as variáveis.

## O que ele NÃO prova (riscos residuais, escritos no recibo)

| Risco | O que falta | Controles compensatórios |
| --- | --- | --- |
| `CODEQL_SEM_EQUIVALENTE_LOCAL` | análise de fluxo de dados do CodeQL (exige GitHub Code Security) | Semgrep com as regras versionadas em todo commit e em todo o repositório na promoção; TruffleHog no intervalo; `pnpm audit` do lockfile inteiro; varredura de segredo do frontend e das fixtures no verify; contratos de isolamento de tenant, de consulta e da loja pública; paredes do preflight de produção. **Quando o Actions voltar, a primeira coisa é rodar CodeQL no SHA promovido.** |
| `PROVENIENCIA_SEM_OIDC` | executor de terceiro em runner efêmero | assinatura do dono; toolchain exata conferida; árvore limpa antes e depois; log do gate com sha256 na atestação; verificação reproduzível por qualquer clone |
| `PROTECAO_DE_BRANCH_NO_CLIENTE` | servidor recusando push sem atestação | hook `pre-push` (`pnpm hooks:install`) e `pnpm gate:audit-main`, que acusa depois |
| `SEM_PENTEST`, `LGPD_NAO_CERTIFICADA`, `RTO_RECUPERACAO_INTEGRAL_DESCONHECIDO`, `DLQ_NAO_FINANCEIRA`, `3DS_E_CHARGEBACK` | certificação de lançamento amplo | fora do W1; ver a decisão do escopo |

Também não prova: que a máquina do dono estava limpa; que uma leitura de
produção não foi forjada antes de ser registrada (o validador recalcula o
veredito da leitura crua, mas não impede forjar a leitura inteira); SBOM; ZAP;
`dependency-review`. É a mesma confiança que o dono já deposita na atestação
local, agora com assinatura e com verificação refeita.

## Passos do dono para assinar

1. **Uma vez: a chave.** No PowerShell ou no Git Bash:

   ```bash
   ssh-keygen -t ed25519 -C "luiz go mawall" -f ~/.ssh/mawall_go_ed25519
   ```

   Use senha. Guarde a chave privada fora do repositório.

2. **Uma vez: registrar a chave pública** numa linha de
   `restaurant-os/docs/releases/go-local-allowed-signers`:

   ```text
   luiz@mawall namespaces="mawall-go-local" ssh-ed25519 AAAA...  luiz
   ```

   (o meio é o conteúdo de `~/.ssh/mawall_go_ed25519.pub`). Commite **antes**
   das provas e da atestação: a chave faz parte do sujeito.

3. **As provas e o candidato:** siga
   [`falta-para-go.md`](../../../auditoria/go-formal-2026-10-11/falta-para-go.md)
   (roteiro `scripts/sessao-local-go.mjs`, fases A a F).

4. **Conferir o que falta**, quantas vezes quiser, sem escrever nada:

   ```bash
   pnpm release:promote -- --status
   ```

5. **Promover e assinar** (a senha da chave é pedida no terminal):

   ```bash
   pnpm release:promote -- --principal=luiz@mawall --assinar=$HOME/.ssh/mawall_go_ed25519
   ```

   Sem `--assinar`, o comando imprime o `ssh-keygen -Y sign` exato para você
   rodar à mão.

6. **Versionar e conferir:**

   ```bash
   git add docs/releases/evidence/go
   git commit -m "release: GO W1 assinado pelo dono"
   pnpm gate:attest -- --commit      # o commit do recibo também passa pelo gate (protocolo de 09/10)
   pnpm release:verify-go HEAD
   ```

7. Publicar pela PR, como qualquer outra mudança. O recibo só mexe em
   `docs/`; nenhum serviço é reconstruído por ele.

## Como os dois caminhos convivem quando o Actions voltar

- **Nada aqui substitui o executor do Actions; ele continua sendo a raiz mais
  forte.** Quando o Actions voltar, rode `ci.yml` e `security.yml` no SHA
  promovido localmente — CodeQL primeiro — e registre os resultados como
  evidência. Um achado do CodeQL é motivo de nova promoção, não de editar o
  recibo.
- **O caminho do Actions continua conservador:** o ensaio REL-01
  (`release-rehearsal.mjs`) e o `go-promotion-gate.mjs` não carregam o escopo;
  para eles o manifesto continua exigindo o ensaio integral e as 26 categorias
  de evidência. Promover o W1 pelo Actions exigiria levar o escopo a esses dois
  — mudança própria, com decisão própria.
- **O caminho local continua válido como reserva:** um recibo assinado não
  vence com a volta do Actions; ele vale para o sujeito que assina. Release
  novo, recibo novo.
- **Conflito entre os dois:** vale o mais conservador. Um NO_GO do Actions num
  SHA com recibo local suspende o GO até a causa ser entendida.
