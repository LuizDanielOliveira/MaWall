# Paredes externas — 30 blockers: 23 abertos, 7 `RESOLVED_PROVEN`

```yaml
baseline_sha: 0f26a9a8e77bcd3763fa17296578453a9b95780b
generated_at: 2026-10-20
blockers_total: 30
source: legacy imported-state + conservative Git reanchor
source_snapshot_sha: 2864e6a8d1e93f0aad27672c94d3366317cbda55
source_snapshot_drift: 1301
```

> **Projeção, não fonte.** Os 30 registros vieram do snapshot v3 e foram
> preservados aqui como legado. Não há fonte v4 disponível ou versionada. O v3
> externo existe sem Git, e seu `MANIFEST.sha256` cobre 105 dos 1.422 arquivos
> observados; por isso, nenhuma resolução histórica é promovida automaticamente.
> O snapshot está 1301 commits atrás de `0f26a9a8`.

As descrições de evaluator e `RESOLVED_PROVEN` abaixo registram a releitura
histórica de 29/08/2026. Nesta reancoragem elas são contexto, não prova same-SHA
do candidato. O lançamento continua `NO_GO` até cada parede relevante ganhar
evidência atual.

**O que mudou desde 21/08.** A projeção anterior dizia “todos os 25 têm
`resolution_state: OPEN`”. Isso deixou de ser verdade: na releitura de
29/08/2026 a fonte declara **18 `OPEN` e 7 `RESOLVED_PROVEN`**, e o evaluator
executado contra `fb55cc9a` confirma os mesmos 18 em
`program_complete.active_blocker_ids` e devolve `trusted_cleared: true` para os
7 restantes. Sete paredes caíram de verdade entre 21 e 25/08; copiar o número
velho teria escondido isso.

Nenhum blocker fecha apenas com código. O scheduler bloqueia somente dependentes
e preserva `independent_work`; portanto, uma parede externa não autoriza
promover a capability, mas também não proíbe trabalho local default-off que não
produza efeito externo. Simetricamente, uma parede derrubada **não** promove a
capability que ela travava: as capabilities com prova legada continuam
`UNPROVEN` neste candidato porque a prova é de outro SHA (ver `current-state.md`
§3).

Atualização de 23/09: as observações datadas desta rodada acrescentam provas
para a base publicada 6d720b20 e identificam separadamente o working tree em
continuação. Não mudam o snapshot/evaluator legado, seus estados RESOLVED_PROVEN
ou os candidateState UNPROVEN. Convergência de migrations, recuperação local,
monitoramento e onboarding têm limites e gates próprios.

23/09, cinco frentes: reconhecimento humano e responsabilidade dos alertas foram
confirmados; ensaios locais de processo, restore e rollback atuais passaram.
Evidência local, controle/sandbox e leitura produtiva continuam separados.
Estados legados do evaluator não são reescritos como nova atestação GO.

| Grupo editorial                       |  Total | Abertos | `RESOLVED_PROVEN` |
| ------------------------------------- | -----: | ------: | ----------------: |
| Governança e release scope            |      4 |       2 |                 2 |
| Operação e infraestrutura             |      4 |       1 |                 3 |
| Plataforma e integrações              |      6 |       4 |                 2 |
| Pagamentos e regulação                |      5 |       5 |                 0 |
| IA, Help e privacidade                |      6 |       6 |                 0 |
| Negócio, hardware e segurança externa |      5 |       5 |                 0 |
| **Total**                             | **30** |  **23** |             **7** |

## Escopo W1

O [escopo W1](../releases/release-scope-w1.json) é o que está ligado em
produção, e nada além (decisão delegada pelo dono em 11/10/2026:
[decisão](../releases/escopo-go-w1-decisao-do-dono-2026-10-11.md)). Cada parede
abaixo diz se conta para ele: `IN_SCOPE` exige a prova nomeada para o GO;
`OUT_OF_SCOPE` não bloqueia o W1 porque a capacidade dela está desligada e a
trava nomeada a segura — e a leitura `escopo-producao` prova isso antes da
promoção. Classificar não fecha parede: as `OUT_OF_SCOPE` continuam abertas para
qualquer escopo que as ligue.

| Classificação  | Paredes | Abertas |
| -------------- | ------: | ------: |
| `IN_SCOPE`     |      14 |       7 |
| `OUT_OF_SCOPE` |      16 |      16 |

---

## A — Governança e release scope

### `BLK-GITHUB-GOV-001` · Proteção de branch e checks obrigatórios

- **Resolução:** `RESOLVED_PROVEN` — `trusted_cleared: true` no evaluator de
  29/08.
- **Escopo W1:** `IN_SCOPE` — Governança do merge vale para tudo que vai para
  produção. Na promoção: `gate-attestation`, `assinatura-do-dono`.
- **Estado/dono:** `BLOCKED_AUTHORITY` · Repository Administrator
- **Destrava:** `CI-COVERAGE-001`, `PGM-GIT-GOV-001`, `REL-SHA-001`; gates
  G-1/G1.
- **Evidência de resolução:** `EV-20260821-PGM-GIT-GOV-001-001`.
- **Evidência que fecha:** export/screenshot sanitizado do ruleset e PR de teste
  efetivamente bloqueado.
- **Trabalho independente:** manter CODEOWNERS, release policy e workflows
  alinhados.
- **Estado observado no repositório:** PR #61 e o merge `e9597e2e` passaram os
  contextos `Static checks and test suites` e `Portable Semgrep SAST`; o ruleset
  ativo `main-required-gates` (`21083236`) exige ambos com `strict=true`,
  `integration_id=15368` e sem bypass. PR obrigatório, resolução de threads,
  `deletion` e `non_fast_forward` também estão ativos. Em 21/08 o dono decidiu
  formalmente que não haverá segunda identidade revisora — risco aceito
  declarado. A fonte lavrou essa decisão e o blocker saiu de `OPEN`.
- **O que isto NÃO fecha:** `PGM-GIT-GOV-001` continua `UNPROVEN` no candidato.
  A parede caiu; a prova same-SHA da capability, não.
- **Observação de 22/09/2026:** A resolução acima é histórica. A consulta da
  main anterior à #311 retornou protected=false e as PRs #304/#306/#307 estavam
  sem status checks. O titular autorizou merge; isso não restabelece proteção de
  branch nem equivale a CI verde.
- **Observação 09/10/2026 (decisão do dono):** Sem GitHub Actions
  ([decisão](../releases/ci-local-decisao-do-dono-2026-10-09.md)), uma ruleset
  que exija `Static checks and test suites` e `Portable Semgrep SAST` prenderia
  todo merge. A ação do dono passa a ser a ruleset `main-sem-actions` descrita
  em `CONTRIBUTING.md` (PR obrigatório, sem force-push, sem exclusão, sem status
  check); em repositório privado de conta pessoal ela só é aplicada em plano
  pago. Até lá, a barreira é o `pre-push` do cliente (`pnpm hooks:install`) e a
  auditoria `pnpm gate:audit-main`. Não muda o estado deste blocker nem de
  `PGM-GIT-GOV-001`.

### `BLK-RELEASE-SCOPE-001` · Escopo W1 ainda é TEMPLATE

- **Resolução:** `RESOLVED_PROVEN` — `trusted_cleared: true` no evaluator de
  29/08.
- **Escopo W1:** `IN_SCOPE` — É este arquivo: o escopo W1 versionado, carregado
  pelo avaliador do release. Provas de produção: `escopo-producao`. Na promoção:
  `programa-verdade`.
- **Estado/dono:** `BLOCKED_DECISION` · Founder/Business
- **Destrava:** nove capabilities W1; gate G2.
- **Evidência de resolução:** `EV-20260825-PGM-GIT-GOV-001-002`.
- **Evidência que fecha:** evaluator carrega o scope LIVE sem erro de
  `record_kind`.
- **Trabalho independente:** corrigir tipos de prova, capturar artefatos
  vermelhos e reexecutar no candidato.
- **CONTRADIÇÃO MEDIDA, ainda aberta.** A fonte declara este blocker resolvido,
  mas o evaluator executado contra `fb55cc9a` devolve `release_scope_id: null` e
  reprova seis capabilities com
  `scoped capability requires a loaded LIVE release scope` (`INT-KERNEL-001`,
  `SEC-VAULT-001`, `QA-PROVIDER-001`, `OFF-SYNC-001`, `INT-CURSOR-001`,
  `INT-PROVIDER-MANIFEST-001`). Ou seja: o scope LIVE não é observável na
  avaliação deste candidato. Enquanto isso não for reconciliado no control
  plane, trate a resolução como **declarada, não observada** — a evidência que
  este documento tem contradiz a que a fonte declara.
- **Observação 29/09 (leitura da sessão local):** Por
  [leitura de código da faixa 6dfcae92 → 9373a79c](../releases/evidence/analise-faixa-6dfcae92-9373a79c-2026-09-29.md):
  o manifesto beta
  [`rel-00-beta-candidate.json`](../releases/rel-00-beta-candidate.json) em
  `main` diz head `20260923150000_ifood_orders_production_grants` e
  `migrationCount` 256 (linhas 14 e 17), enquanto
  `services/api/prisma/migrations` tem 276 diretórios e o último por nome é
  `20260928170000_sinapse_chegada_resultado`;
  `scripts/lib/release-candidate.mjs:1040-1046` só valida o formato do head por
  regex, sem comparar com a pasta. A PR #368 recalcula o `schemaActual` pelo
  tooling do gate, mas grava `20260926120000`/258, já obsoleto: precisa ser
  re-medida sobre a main final e mesclada por último. Nenhum blocker trata do
  manifesto especificamente; a observação fica aqui, no grupo de release scope.
  Leitura de código, sem produção; a resolução declarada acima não muda.
- **Observação 11/10/2026 (escopo versionado):** A contradição acima tem
  resposta por artefato, não por declaração: o escopo W1 existe versionado em
  [`release-scope-w1.json`](../releases/release-scope-w1.json), com estado
  `LIVE`, decidido por delegação do dono
  ([decisão](../releases/escopo-go-w1-decisao-do-dono-2026-10-11.md)). O
  avaliador do release (`scripts/lib/release-scope.mjs`, chamado pela fase
  `versioned-candidate-manifest` do preflight e do verify) carrega o escopo da
  árvore do candidato, recusa o escopo que deixe de classificar qualquer parede,
  P0 ou capacidade, e avalia os gates G-1 a G6 sobre ele com as provas de
  `docs/releases/evidence/go-w1/`. Cada parede abaixo traz a classificação
  `Escopo W1`. A resolução declarada continua histórica; o que muda é que o
  escopo passou a ser observável no candidato.
- **Decisões do dono 11/10/2026 (escopo W1):** Respondendo aos achados da
  primeira versão do escopo
  ([decisão](../releases/escopo-go-w1-decisao-do-dono-2026-10-11.md)): mesa pelo
  QR e conta do cliente por senha, "Incluir no GO" (o perfil beta passou a
  declarar `true` nas duas, com o freio `false` reversível; provas `mesa-qr` e
  `conta-cliente-senha` e as suítes do gate que o escopo nomeia); IA com o
  Claude, "Só leitura no GO" (`BLK-AI-CLAUDE-001` e `BLK-PRIVACY-001` passaram a
  `IN_SCOPE`, G5 passou a aplicável só pela IA com provedor, provas
  `ia-claude-producao` e `ia-claude-avaliacao`); volume desanexado
  `postgres-volume-gYAq`, "Cópia e apagar" (inventário, não escopo). O escopo
  ficou com 14 paredes dentro e 16 fora, e 19 provas de produção. A resolução
  declarada acima não muda.
- **Decisão do dono 12/10/2026 (escopo W1):** "tudo ativado": `AI_MODE=confirm`
  entrou no escopo W1 no lugar do `read-only` de 11/10
  ([decisão](../releases/escopo-go-w1-decisao-do-dono-2026-10-11.md)). O perfil
  beta passou a declarar `confirm`; a capacidade `AI_MODE` passou a carregar as
  provas `ia-claude-producao` e `escopo-producao` e as suítes do gate das ações
  confirmadas; a variável lida nos cinco serviços passou a aceitar só `confirm`.
  `shadow` e `autonomous` continuam fora, na parede de código. O escopo continua
  com 14 paredes dentro e 16 fora, e 19 provas de produção. A resolução
  declarada acima não muda.

### `BLK-SUPPORT-ACCESS-001` · Acesso de suporte agindo como o cliente

- **Escopo W1:** `OUT_OF_SCOPE` — IMPERSONATION_ENABLED fica false por parede de
  código (SUP_01_NOT_CERTIFIED). Trava: `WALL_CODE:SUP_01_NOT_CERTIFIED`,
  `READING:escopo-producao`.
- **Estado/dono:** `BLOCKED_DECISION` · Founder/Security/Legal — **dono a
  nomear**
- **Destrava:** `IMPERSONATION_ENABLED`.
- **Ação humana:** aprovar a política de quem pode agir em nome de um usuário do
  cliente, com consentimento, escopo, prazo e registro auditável — e a base
  legal disso perante a LGPD.
- **Evidência que fecha:** **não definida.** Proposta a aprovar: política
  escrita e aprovada, trilha de auditoria provada same-SHA (quem agiu, quem
  autorizou, o que fez, por quanto tempo) e revisão independente.
- **Estado medido:** trava `SUP_01_NOT_CERTIFIED` em `release-capabilities.ts`,
  sem registro aqui até 03/09/2026. Agir como outra pessoa dentro do sistema de
  um cliente é decisão de política e de base legal, não de código.
- **Observação 26/09 (leitura da sessão local):** Na
  [leitura de 26/09](../releases/evidence/owner-reports-2026-09-26-sessao-local.md),
  `SUPER_ADMIN_EMAILS=admin@demo.com` na API de produção (valor de flag lido por
  script que mascara segredos; já registrado por relato na #365) e
  `IMPERSONATION_ENABLED=false` nos cinco serviços de backend. A lista de
  super-admin é uma identidade de demonstração e é quem pode emitir o grant do
  iFood. Em 11/10/2026 o dono decidiu mantê-la
  ([decisão](../releases/super-admin-decisao-do-dono-2026-10-11.md)); a
  pendência passa a ser o veredito `SEGURO` (senha que não é de semente e MFA
  ativo), não a troca do e-mail. Não muda o estado deste blocker, que é de
  política: a impersonação continua desligada.

### `BLK-ACTIONS-DISABLED-001` · GitHub Actions sem execução de jobs — causa administrativa ainda não comprovada

- **Escopo W1:** `IN_SCOPE` — O CI do release é a atestação local (decisão de
  09/10) e a promoção é a local assinada (decisão de 11/10). Na promoção:
  `gate-attestation`, `security-local-todas`, `release-preflight`,
  `release-verify`.
- **Estado/dono:** `BLOCKED_AUTHORITY` · Repository Administrator/Owner. O
  identificador histórico foi preservado, mas a leitura de 21/09 confirma
  enabled=true e workflows active; não se afirma desligamento atual.
- **Destrava:** `CI-COVERAGE-001`, `REL-SHA-001`, `PGM-GIT-GOV-001` e prova do
  SHA exigida pelo merge; gates G-1/G1. Run criado sem jobs não certifica os
  testes.
- **Ação humana:** conferir a mensagem administrativa da execução,
  uso/faturamento e políticas da conta; solicitar suporte ao GitHub se
  necessário. Não afrouxar o ruleset nem atribuir a falha ao budget antigo sem
  evidência atual.
- **Evidência que fecha:** um run de `ci.yml` e um de `security.yml` com jobs e
  checks concluídos no SHA do candidato. Qualquer substituição de autoridade de
  release exige decisão separada; não é realizada por esta auditoria.
- **Trabalho independente:** preparar e validar o candidato localmente,
  preservando resultados, falhas e identidade do artefato. Os testes locais não
  autorizam sozinhos merge, alteração do ruleset ou publicação do vigia.
- **Estado medido:** API GitHub em 21/09/2026: enabled=true,
  sha_pinning_required=true, cinco workflows active e referências uses fixadas
  em SHA. Run 35609745643, evento schedule, SHA e86a777b, path BuildFailed,
  conclusion startup_failure; total_count de jobs=0 e nenhum check-run na suíte.
  Isso não revela o motivo administrativo exato. A hipótese de vigia com roster
  antigo exige leitura do Worker instalado; SHAs diferentes entre API, web e
  menu são esperados quando os watchPatterns diferem. Em 23/09, os runs
  35813345691, 35813346476 e 35813341776 do merge cea8e2c8 também terminaram em
  startup_failure. O titular decidiu manter Actions sem pagamento por enquanto;
  os testes locais não substituem os gates oficiais.
- **Observação 26/09 (leitura da sessão local):** Leitura de 26/09 (revisor do
  item A3, API do GitHub): o commit 6dfcae92 (#365) tem 0 check-runs; nenhum run
  de `ci.yml` ou `security.yml` com jobs concluídos no SHA. O portão local
  `pnpm gate:local -- --required` na mesma main fechou 51/53 em Windows em 36,8
  min
  ([registro da sessão local](../releases/evidence/owner-reports-2026-09-26-sessao-local.md));
  as duas vermelhas são do ambiente (deadlock do pipe de 4 KiB entre actionlint
  1.7.12 e shellcheck 0.11.0 no passo de 6.209 bytes de `security.yml`, e
  `ENOTEMPTY` na limpeza da pasta temporária dos testes do desktop, corrigido na
  #370). Não muda o estado: testes locais não substituem os gates oficiais.
- **Observação 09/10/2026 (decisão do dono):** Esta é a decisão separada que o
  item "Evidência que fecha" exigia, restrita ao gate de merge: o dono decidiu
  operar sem GitHub Actions
  ([decisão](../releases/ci-local-decisao-do-dono-2026-10-09.md)). Para o merge,
  a evidência deixa de ser um run de `ci.yml`/`security.yml` e passa a ser a
  atestação local versionada em `docs/releases/evidence/gate/`, conferida por
  `pnpm gate:verify-attestation`. Não muda o estado deste blocker nem das
  capabilities que ele trava: a promoção GO continua exigindo executor
  protegido, OIDC e CodeQL, sem equivalente local, e as lacunas listadas na
  decisão não viram waiver.
- **Observação 11/10/2026 (decisão do dono):** O dono decidiu que o GO formal
  também fica sem o Actions
  ([decisão](../releases/go-local-sem-actions-decisao-do-dono-2026-10-11.md)):
  "github actions nao sera liberado agora, só daqui 1 mes, mas precisa ficar go
  SEM ELE!". A promoção passa a ser local e assinada pelo dono
  (`pnpm release:promote`, conferida por `pnpm release:verify-go`), exigindo
  atestação do gate, faixas de segurança locais, preflight e verify PASS e as
  provas de produção do escopo W1 no mesmo sujeito. CodeQL, proveniência OIDC e
  proteção de branch imposta pelo servidor continuam sem equivalente e ficam
  escritos como risco residual no recibo. Os workflows não mudam; quando o
  Actions voltar, os dois caminhos coexistem. Não muda o estado deste blocker.

## B — Operação e infraestrutura

### `BLK-ALERT-OWNER-001` · Destino humano e escala on-call

- **Resolução:** `RESOLVED_PROVEN` — `trusted_cleared: true` no evaluator de
  29/08.
- **Escopo W1:** `IN_SCOPE` — O dono precisa saber quando a produção quebra.
  Provas de produção: `vigia-pos-release`, `canario-sintetico`.
- **Estado/dono:** Responsável confirmado: Luiz. Recebimento humano comprovado
  por resposta direta; SLA de incidente ainda não medido.
- **Destrava:** `OPS-ALERT-001`, `COM-SUPPORT-001`, `INT-RUNTIME-OBS-001`; gates
  G1/G2/G3.
- **Evidência de resolução:** `EV-20260823-OPS-ALERT-001-001`,
  `EV-20260824-OPS-ALERT-001-003`, `EV-20260825-OPS-ALERT-001-005`.
- **Evidência que fecha:** alerta sintético recebido, reconhecido e encerrado no
  SLA; dead-man switch validado.
- **O que isto NÃO fecha:** OPS-ALERT-001 continua sem atestação integral do
  candidato: falta encerramento cronometrado e observação da próxima publicação.
  Recebimento humano já não é pendência.
- **Observação 22/09:** O sintético passou em dois ciclos naturais 7be9f5b2 em
  22/09; o watchdog 3cfcb5cb teve after-grace comprovado às 03:01 UTC de 23/09.
  O novo roster cea8e2c8 recuperou api-fleet naturalmente às 03:40:09, mas a
  [última leitura às 03:42:18](../releases/evidence/watchdog-cea8e2c8-observe-2026-09-23T03-41-47-113Z.json)
  ainda contém dois estados antigos failing do painel e precede a tolerância de
  03:55:09. Identidades correspondem; after-grace e reconhecimento humano
  continuam pendentes.
- **Observação 23/09:**
  [Watchdog às 08:26–08:27](../releases/evidence/watchdog-recovery-after-grace-2026-09-23T08-26-41-097Z.json):
  8/8 checks saudáveis, identidade correta e estados after-grace para API/painel
  6d720b20, menu 3cfcb5cb.
  [Sintético às 09:00](../releases/evidence/synthetic-recovery-natural-2026-09-23T09-00-38-631Z.json):
  oito ciclos naturais HEALTHY, últimos 08:45:59 e 09:00:33; executável 7be9f5b.
  Recibo Discord técnico DELIVERED sem reconhecimento humano. Não certifica
  próximo SHA nem pagamentos online.
- **Fechamento das cinco frentes:**
  [Reconhecimento humano](../releases/evidence/monitor-human-acknowledgement-2026-09-23.json),
  watchdog8/8 e sintético 8 jornadas naturais comprovados no 276921da;
  [escopo](../releases/evidence/recovery-monitor-close-five-2026-09-23.md).

### `BLK-TENANT-ENFORCE-001` · Sair de `TENANT_GUARD_MODE=log`

- **Resolução:** `RESOLVED_PROVEN` — `trusted_cleared: true` no evaluator de
  29/08.
- **Escopo W1:** `IN_SCOPE` — Isolamento entre contas vale para toda produção.
  Provas de produção: `frota`. Na promoção: `release-verify`.
- **Estado/dono:** `BLOCKED_AUTHORITY` · Security/SRE/Owner
- **Destrava:** `TEN-GUARD-001`; gate G1.
- **Evidência de resolução:** `EV-20260823-TEN-GUARD-001-003`,
  `EV-20260824-TEN-GUARD-001-005`, `EV-20260825-TEN-GUARD-001-007`.
- **Evidência que fecha:** zero leaks, falso positivo sob limite, enforce em
  coorte e rollback exercitado.
- **O que isto NÃO fecha:** `TEN-GUARD-001` continua `UNPROVEN` no candidato.
- **Observação 22/09:** Histórico de 22/09: API e workers d003aede com
  TENANT_GUARD_MODE=enforce. Em 23/09 às 03:38:28 UTC, a
  [leitura da frota](../releases/evidence/fleet-readonly-diagnostic-2026-09-23T03-38-28-353Z.json)
  retornou 200, cinco membros cea8e2c8 e enforce em todos, com
  schema/head/fingerprint alinhados. Isso não substitui a matriz negativa de
  isolamento same-SHA.
- **Observação 26/09 (relato):** No
  [relato de 26/09](../releases/evidence/owner-reports-2026-09-26.md),
  `TENANT_GUARD_MODE=enforce` nos cinco serviços de backend, coerente com a
  leitura da frota de 23/09. É relato, não leitura; não muda o estado. Para
  fechar: leitura da frota no release publicado (8010f61a, relatado SUCCESS) com
  enforce nos cinco e a matriz negativa de isolamento same-SHA.
- **Observação 26/09 (leitura da sessão local):** No
  [registro da sessão local de 26/09](../releases/evidence/owner-reports-2026-09-26-sessao-local.md),
  `TENANT_GUARD_MODE=enforce` nos cinco serviços de backend por leitura das
  variáveis (script que mascara valores; só o valor da flag foi lido), e o
  [inventário sanitizado](../releases/evidence/railway-inventory-76f89a87-2026-09-26.json)
  lista o nome nos cinco com deployment SUCCESS em 76f89a87. Confirma por
  leitura o relato do mesmo dia; não muda o estado. Para fechar: leitura da
  frota (`/health/fleet`) no release publicado com enforce nos cinco e a matriz
  negativa de isolamento same-SHA.

### `BLK-DLQ-AUTH-001` · Drenagem autorizada da DLQ produtiva

- **Escopo W1:** `IN_SCOPE` — Estorno parado é dinheiro de cliente; a classe
  financeira da fila morta precisa de disposição fechada. Os 71.042 envelopes
  não financeiros de 23/09 (ticks que se substituem) não entram: ver a decisão.
  Provas de produção: `estornos-disposicao`.
- **Estado/dono:** `BLOCKED_AUTHORITY` · Incident Commander/Owner
- **Destrava:** `OPS-DLQ-001`; gate G1.
- **Ação humana:** aprovar change record por classe/lote após diagnóstico
  read-only.
- **Evidência que fecha:** disposition por classe, canary reconciliado,
  `critical aged=0` e 24 h sob SLO.
- **Trabalho independente:** inventário read-only, fake de replay e
  reconciliação.

### `BLK-BACKUP-001` · Backup externo/PITR e janela de restore

- **Resolução:** `RESOLVED_PROVEN` — `trusted_cleared: true` no evaluator de
  29/08.
- **Escopo W1:** `IN_SCOPE` — Recuperação de dados da produção viva. Provas de
  produção: `backups-tres-naturais`, `backup-verify`, `restore-producao`,
  `ensaio-rollback`. Na promoção: `release-preflight`.
- **Estado/dono:** `BLOCKED_BACKUP_OWNER` · Owner/Infrastructure Provider
- **Destrava:** `OPS-BACKUP-001`, `REL-ROLLBACK-001`, `PILOT-JOURNEY-001`,
  `CERT-RELIABILITY-001`; gates G1/G2/G6.
- **Evidência de resolução:** `EV-20260823-OPS-BACKUP-001-001`,
  `EV-20260824-OPS-BACKUP-001-003`, `EV-20260824-OPS-BACKUP-001-004`,
  `EV-20260825-OPS-BACKUP-001-006`.
- **Evidência que fecha:** backup identificado, restore íntegro, RPO/RTO medidos
  e reconciliação assinada.
- **O que isto NÃO fecha:** `OPS-BACKUP-001`, `REL-ROLLBACK-001`,
  `PILOT-JOURNEY-001` e `CERT-RELIABILITY-001` seguem `UNPROVEN` no candidato.
- **Observação 22/09:** Em 22/09, o
  [backup produtivo nativo 254](../releases/evidence/backup-native254-and-api-d003aede-2026-09-22.md)
  passou no restore/API d003aede local, com 439 indicadores e seis GET. Em
  23/09, o
  [rollback sintético local](../releases/evidence/artifact-rollback-local-2026-09-23.json)
  passou em 18 GET/189 indicadores. Os
  [três backups diários históricos de 20–22/09](../releases/evidence/restore-three-natural-2026-09-23.md)
  também passaram em restores separados: schema original 251 e 433/433/439
  indicadores, sem iniciar aplicação ou provar cron/freshness. Hashes e cleanup
  conferidos. Essas provas não incluem imagem/roteamento Railway,
  infraestrutura/chaves, workers, permissões produtivas ou RTO/RPO integrais.
- **Observação 23/09:** [Restore nativo
  256](../releases/evidence/recovery-schema
  256-2026-09-23T08-59-56-380Z-summary.json) VERIFIED: backup existente
  concluído às 06:20, API/três workers exportados de 6d720b20, reload Redis AOF
  local, checkpoint 15/15 deduplicado após reinício e 444 métricas financeiras
  intactas. Restore 89,52 s; preparação→smoke 189,03 s; cleanup em 191,31 s;
  idade do backup 2,67 h. Os
  [limites](../releases/evidence/recovery-observability-2026-09-23.md) excluem
  imagem/roteamento/volumes Railway, segredos, Kafka/Redis produtivos, failover
  e RTO/RPO integral. Origem do disparo não é atestada pelo manifesto; não são
  três novos crons 256.
- **Fechamento das cinco frentes:**
  [Restore atual e rollbacklocal](../releases/evidence/recovery-monitor-close-five-2026-09-23.md)
  passaram.
  [Plano cloud](../releases/evidence/cloud-recovery-execution-plan-2026-09-23.md)
  preparado mas sem canal de imagem/isolamento demonstrado; não autoriza gasto.
  Três backups atuais naturais pendentes.
- **Observação 26/09 (relato):** No
  [relato de 26/09](../releases/evidence/owner-reports-2026-09-26.md), backup
  diário COMMITTED em 23, 24 e 25/09 por volta de 06:15 UTC, watchdog HEALTHY às
  01:46 UTC de 26/09 e dump de 2,56 GB. Os "três backups atuais naturais
  pendentes" passam a **relatados**, não lidos; o estado não muda. O volume
  `postgres-volume-gYAq` desanexado (4,9 GB), também relatado, não é backup nem
  o volume ativo. Para fechar: IDs e hashes dos três backups (manifesto/log do
  serviço `db-backup`), a leitura do watchdog com data e um restore de um deles,
  como os
  [três de 20–22/09](../releases/evidence/restore-three-natural-2026-09-23.md).
- **Observação 26/09 (leitura da sessão local):** A
  [leitura de 26/09](../releases/evidence/recovery-backups-readonly-2026-09-26T05-43-27-559Z.json)
  (`verify-recovery-backups-readonly.mjs`, credencial do watchdog, zero escrita,
  zero restore) devolveu `VERIFIED_THREE_MANIFESTS_AND_HEAD_ONLY`: backups
  diários de 23, 24 e 25/09 (IDs b753ce24, 4a3869bf e 9c823354; produtor
  4a38744e; ~208 MB cifrados cada), o último com 23,45 h, os três no schema 256
  (head 20260923150000, anterior ao #360). Os logs da Railway mostram COMMITTED
  nos três dias e `watchdog_healthy` às 01:46 UTC de 26/09 (2,56 GB). Os "três
  backups atuais naturais" passam de relatados a lidos por manifesto e HEAD
  ([registro da sessão local](../releases/evidence/owner-reports-2026-09-26-sessao-local.md)).
  `pnpm backup:check --latest daily` não rodou na sessão: exige credencial R2
  somente leitura (a tentativa com as variáveis do container falhou com
  `STORAGE_LIST_FAILED`/`ENOENT`). Não muda o estado. Para fechar: restore de um
  deles no schema atual, `backup:check` com credencial própria e atestação do
  cron.
- **Observação 09–10/10 (ensaio LOCAL, sem produção):** Produção no schema 296.
  O
  [ensaio local no 296](../releases/evidence/recovery-schema296-local-2026-10-10.md)
  (`drill-recovery-schema-local.mjs`, PostgreSQL 16 de desenvolvimento, seed
  demo com contas e lançamentos do clube, destino de objetos em disco) passou
  backup, watchdog, verify raso e profundo, restore `VERIFIED`, API atual e
  anterior (93533cfd) sobre o restaurado e rollback da migration 296 por restore +
  forward. A fingerprint financeira do backup ganhou catálogo VERSIONADO: o v2
  cobre os pontos do clube, a nota pública e as demais colunas que valem
  dinheiro sem sufixo `Cents`; manifesto sem versão é v1 e continua verificando
  (o ensaio restaurou um backup v1 tirado pelo motor anterior e um v2 pelo
  atual). `pnpm db:drill:audit` passou a ler `docs/releases/evidence/`, onde o
  roteiro manda gravar, e hoje mede o restore de produção de 23/09 (256 de 296
  migrations). Não é R2, Railway nem RTO/RPO de produção; o estado não muda. O
  `ENOENT` de 26/09 é o `aws` ausente na estação: o `backup:check` roda de
  dentro da imagem. Para fechar:
  [roteiro do dono](../runbooks/blk-backup-001-fechamento.md) — deploy do
  watchdog antes do `mawall-backup`, três backups do cron no 296 com IDs/hashes,
  `backup:check --latest daily` com credencial somente leitura, restore de um
  deles e rollback na Railway com RTO medido.
- **Decisão 11/10/2026 (volume desanexado):** O dono decidiu "Cópia e apagar"
  para o `postgres-volume-gYAq`: a sessão local faz um dump cifrado com `age`
  fora da Railway (etapa `volume-copia` do roteiro, recibo sem segredo em
  `docs/releases/evidence/`), o dono apaga o volume no painel e o inventário
  passa a ser capturado sem `--retained-volume`. Passos em
  [railway-inventory.md](../runbooks/railway-inventory.md) ("Volume
  desanexado"). O volume não é backup; a resolução desta parede não muda.

## C — Plataforma e integrações

### `BLK-IFOOD-001` · Homologação e merchant real do iFood

- **Escopo W1:** `OUT_OF_SCOPE` — Sem loja autorizada e sem grant de produção;
  integração genérica atrás de INT-01. Trava: `WALL_CODE:INT_01_NOT_CERTIFIED`,
  `PRODUCTION_GRANT:IntegrationProductionGrant`, `READING:escopo-producao`.
- **O dono confere:** IFOOD_ORDERS_ENABLED continua true. Durante o W1 não emita
  grant de produção; se quiser a parede por variável, desligue a flag (o freio
  está em BETA_PROFILE_CANARY_REVERSIBLE e não custa evidência).
- **Estado/dono:** `BLOCKED_EXTERNAL_HOMOLOGATION` · Integrations/Business Owner
  · readiness `D3_PARTIAL`
- **Destrava:** dez capabilities, incluindo Integration Hub/QA de escala; gates
  G2/G5.
- **Ação humana:** aplicativo aprovado em 25/09 para Order e Events. Falta
  autorizar uma loja piloto real (pedido no Portal do Desenvolvedor, aprovação
  da loja no Portal do Parceiro) e passar o Verificar acesso; se o módulo
  Merchant, não homologado, recusar a verificação, homologá-lo ou provar a
  autorização da loja por outro caminho. Logistics/Financial só são necessários
  quando fizerem parte do escopo a ativar. Login e cadastro Profissional foram
  concluídos.
- **Evidência que fecha:** capability matrix por módulo, autorização do merchant
  e operação publicada comprovada no escopo aprovado. A definição histórica
  ampla também requer write-back e settlement reconciliados; o resultado
  Order/Events sozinho não fecha todos os módulos do pacote.
- **Trabalho independente:** Onboarding gerenciado na continuação
  go-ifood-onboarding pede nome/merchant e usa credencial somente no backend
  production; cadastro DRAFT sob quota/lock, sem grant automático. Dez testes de
  banco e 23 de autoridade passaram, sem chamada iFood. Confirmar posse do
  merchant pelo tenant, autorização externa e publicação antes de ativação
  auditada; a leitura de merchants do app não prova posse pelo tenant.
- **Observação 22/09:** Relatório do titular em 22/09: CONCLUDED, 60/60
  Orders/Events via polling, SHA ensaiado desconhecido. A
  [consulta autenticada de 23/09](../releases/evidence/ifood-portal-observation-2026-09-23.json)
  confirmou perfil Profissional após o cadastro pelo titular, app IN_REVIEW e
  zero merchants autorizados. Nenhuma credencial foi transferida ou flag aberta;
  homologação e perfil profissional não demonstram operação real no MaWall.
- **Observação 23/09:** Na
  [última observação externa às 03:58 UTC](../releases/evidence/ifood-activation-observation-2026-09-23.json),
  app IN_REVIEW, zero merchants autorizados e solicitação 33516836 em análise.
  Homologação 60/60 não equivale a app liberado nem conexão produtiva ativa. O
  [cadastro concorrente local](../releases/evidence/ifood-managed-onboarding-pg-2026-09-23.json)
  criou um DRAFT e uma selagem sob quota um, sem grant/comando/sync. Nenhuma
  credencial real foi configurada nem flag aberta nesta prova.
- **Observação 25/09:**
  [Capturas do titular](../releases/evidence/ifood-portal-observation-2026-09-25.json):
  e-mail "Homologação aprovada" do app a448a87e, aprovado em 22/09 e liberado
  para uso em produção, e Portal "Parcialmente homologado", com Order e Events
  homologados e Merchant, Catalog, Review, Analytics e Shipping não. Webhook
  desligado e app não listado. O titular ainda não tem loja de produção, e a
  prontidão em produção mostrou 3 de 19, com os três sinais produtivos em false.
  A [decisão do dono](../releases/ifood-pedidos-decisao-do-dono-2026-09-25.md)
  limita a operação a Order/Events por polling. Nenhuma loja autorizada,
  Verificar acesso, grant ou pedido real.
- **Observação 26/09 (relato):** No
  [relato de 26/09](../releases/evidence/owner-reports-2026-09-26.md):
  `IFOOD_PLATFORM_CLIENT_ID` (prefixo a448a87e, o app aprovado) e
  `IFOOD_PLATFORM_CLIENT_SECRET` só na API; `IFOOD_PRODUCTION_GRANT_KEY`
  idêntica nos cinco serviços de backend; `IFOOD_ORDERS_ENABLED=true` e
  `INTEGRATION_SYNC_ENABLED=true` nos cinco. São os passos 1 e 3 do roteiro de
  ativação, por relato. Achado: `SUPER_ADMIN_EMAILS=admin@demo.com` na API de
  produção, e é essa lista que pode emitir o grant (passo 5). Em 11/10/2026 o
  dono decidiu manter o e-mail
  ([decisão](../releases/super-admin-decisao-do-dono-2026-10-11.md)); antes de
  qualquer grant, o veredito `SEGURO` (senha própria e MFA). Nenhuma loja
  autorizada, Verificar acesso, grant ou pedido real.
- **Observação 26/09 (leitura da sessão local):** Na
  [leitura de 26/09](../releases/evidence/release-76f89a87-smoke-2026-09-26.json),
  a API de produção serve 76f89a87 com head
  `20260926120000_ifood_merchant_probe_waiver`: a migration da dispensa do
  Merchant (#360) já está publicada, e o
  [inventário](../releases/evidence/railway-inventory-76f89a87-2026-09-26.json)
  mostra API e quatro workers SUCCESS nesse SHA. Por leitura das variáveis
  ([registro da sessão local](../releases/evidence/owner-reports-2026-09-26-sessao-local.md)):
  `IFOOD_ORDERS_ENABLED=true` e `INTEGRATION_SYNC_ENABLED=true` nos cinco,
  `IFOOD_ENABLED=false`, `INTEGRATION_WRITES_ENABLED=false`,
  `IFOOD_WEBHOOK_ENABLED=false`; `IFOOD_PLATFORM_CLIENT_*` só na API e
  `IFOOD_PRODUCTION_GRANT_KEY` idêntica nos cinco (booleanos calculados, valor
  não lido). Continua sem loja autorizada, Verificar acesso, grant ou pedido
  real. D3 (grant stale vira alerta), D4 (sequência do diário) e D5 (painel de
  autoridade em chunk próprio, #369) estão em PR ou revisão, sem merge. O estado
  não muda.
- **Observação 29/09 (leitura da sessão local):** Por
  [leitura de código da faixa 6dfcae92 → 9373a79c](../releases/evidence/analise-faixa-6dfcae92-9373a79c-2026-09-29.md),
  sem produção. Polling e drain (`integration-sync.service.ts`) ficaram
  intocados nos 19 commits. A #377 mudou as três varreduras de progresso do
  canal (`services/api/src/integrations/channel-order-progress.service.ts`):
  eleição justa por conexão, erro por item e recuo exponencial de 1 a 30 min em
  memória (`SWEEP_RETRY_BASE_MS`/`SWEEP_RETRY_MAX_MS`, :98-99) para o vínculo
  recusado por `mayProcessOrder` (:523, só em produção) — depois de corrigir o
  grant, pedidos já recusados podem levar até 30 min para reportar, sem métrica
  de `deferred`. O motor de alertas passou a escrever negócio de entregas
  (`alerts-engine.service.ts:2595` e `:2605`, seis módulos de `../delivery/`
  importados) na mesma varredura por filial em que roda `checkIfoodGrantExpiry`
  (:517, antes dos detectores novos em :540-542); o `catch` por filial
  (:545-563) marca `failed` e abandona o claim se qualquer detector novo lançar,
  e D3 (#373) entra exatamente nesse motor (o conflito no construtor foi
  resolvido no merge `c0ce0eef` de 29/09, mantendo `realtime` e `secrets`; a
  prova de que um detector novo lançando não abandona o claim depois do grant
  continua por fazer). Gatilhos adiados em `Bill`
  (`20260927180100_courier_portal_revision_triggers/migration.sql:346-348`)
  entram no commit de todo pedido iFood (`channel-bill.ts:232-233`); a própria
  migration admite (:34-41) um deadlock 40P01 residual, sem retry provado. As 18
  migrations da faixa (uma irreversível, uma com `CREATE INDEX CONCURRENTLY` sem
  `IF NOT EXISTS`) vão no auto-deploy da API: conferir na Railway se a API
  convergiu em 9373a79c antes de qualquer merge novo. Continua sem loja
  autorizada, Verificar acesso, grant ou pedido real; estado inalterado.

### `BLK-MAPBOX-001` · Tokens restritos e política de geocoding

- **Resolução:** `RESOLVED_PROVEN` — `trusted_cleared: true` no evaluator de
  29/08.
- **Escopo W1:** `IN_SCOPE` — Mapa e endereço estão na loja pública. Provas de
  produção: `smoke-producao`. Na promoção: `release-verify`.
- **Estado/dono:** `BLOCKED_EXTERNAL_TOKEN` · Owner/Platform
- **Destrava:** `SEC-MAPBOX-001`, `DEL-DISPATCH-001`, `DEL-GPS-001`; gates
  G1/G2.
- **Evidência de resolução:** `EV-20260823-SEC-MAPBOX-001-001`,
  `EV-20260824-SEC-MAPBOX-001-003`, `EV-20260825-SEC-MAPBOX-001-005`.
- **Evidência que fecha:** nenhum `sk.*` em bundle/log, mapas/fallbacks 200 e
  billing aprovado.
- **O que isto NÃO fecha:** `SEC-MAPBOX-001` continua `UNPROVEN` no candidato.
- **Observação de 22/09/2026:** A restrição que omitia pedir.mawall.com.br foi
  corrigida no fluxo oficial após autenticação do titular; mapa e ajuste do pino
  foram conferidos no domínio público. A #311 validou Mapbox real nas origens
  locais já permitidas, sem ampliar restrições. Permanece a conciliação da
  política de armazenamento permanente do geocoding com a conta/contrato; não se
  declara licença ou billing aprovados.
- **Observação 26/09 (leitura da sessão local):** No
  [inventário sanitizado de 26/09](../releases/evidence/railway-inventory-76f89a87-2026-09-26.json),
  `MAPBOX_TOKEN` e `MAPBOX_PUBLIC_TOKEN` estão na API e
  `VITE_MAPBOX_PUBLIC_TOKEN` no painel e na loja (só nomes; nenhum valor lido).
  Confirma por leitura a presença relatada em 26/09
  ([registro da sessão local](../releases/evidence/owner-reports-2026-09-26-sessao-local.md)).
  A política de restrição de origem de cada token, a ausência de `sk.*` no
  bundle e o billing/política de geocoding continuam decisão e prova pendentes;
  o estado não muda.

### `BLK-EMAIL-001` · Provider de e-mail e DNS

- **Resolução:** `RESOLVED_PROVEN` — `trusted_cleared: true` no evaluator de
  29/08.
- **Escopo W1:** `IN_SCOPE` — E-mail transacional ligado em produção
  (MAIL_ENABLED=true, resend). Provas de produção: `escopo-producao`.
- **O dono confere:** Parede RESOLVED_PROVEN pela fonte legada, mas a evidência
  EV-20260825-MAIL-001-005 não está no repositório e o W1 não exige envio real
  novo.
- **Estado/dono:** `BLOCKED_EXTERNAL_CONTRACT` · Owner/Platform
- **Destrava:** `MAIL-001`; gates G2/G3.
- **Evidência de resolução:** `EV-20260825-MAIL-001-005`.
- **Evidência que fecha:** SPF/DKIM/DMARC, bounce, complaint e suppression
  testados.
- **Nota:** `MAIL-001` é a única capability do registry com maturidade declarada
  `PRODUCTION_PROVEN`. Isso é o **baseline declarado** pela fonte, não o
  resultado do evaluator, que a devolve `UNPROVEN` neste candidato.
- **Observação 25/09, noite:** Só observação, sem mudar o estado: a evidência
  `EV-20260825-MAIL-001-005` citada acima não está no repositório (nenhum
  arquivo em docs/ a contém fora deste registro). Em 25/09 o titular disse não
  ter visto `MAIL_ENABLED` na Railway; o inventário de 23/09 lista o nome no
  serviço api e o valor não foi lido; o default do código é `false`/`noop`
  (env.schema.ts:860-861). Tratado como desligado: convite e reset saem por link
  copiado no painel e a fatura por e-mail fica SKIPPED_DISABLED
  ([registro da noite](../releases/evidence/owner-reports-evening-2026-09-25.md)).
- **Observação 26/09 (relato):** Muda o estado observado, não o estado do
  blocker: no
  [relato de 26/09](../releases/evidence/owner-reports-2026-09-26.md) (sessão
  local do dono lendo a Railway; sem captura, sem hash) a API tem
  `MAIL_ENABLED=true` e `MAIL_PROVIDER=resend`. O registro da noite de 25/09 e a
  observação acima tratavam o e-mail como desligado; passa a **ligado por
  relato**, e convite, reset de senha e fatura por e-mail deixam de ser
  assumidos como `SKIPPED_DISABLED`. A evidência `EV-20260825-MAIL-001-005`
  citada em "Evidência de resolução" continua sem arquivo no repositório. Para
  fechar: valor lido com data, `MAIL_PROVIDER_SECRET_REF` e `MAIL_FROM_ADDRESS`
  presentes (o preflight exige os dois com `resend`), um envio real com desfecho
  `SENT` e SPF/DKIM/DMARC testados.
- **Observação 26/09 (leitura da sessão local):** No
  [registro da sessão local de 26/09](../releases/evidence/owner-reports-2026-09-26-sessao-local.md),
  `MAIL_ENABLED=true` e `MAIL_PROVIDER=resend` na API por leitura das variáveis
  (valores de flag; nenhum segredo), e o
  [inventário sanitizado](../releases/evidence/railway-inventory-76f89a87-2026-09-26.json)
  lista `MAIL_ENABLED`, `MAIL_PROVIDER`, `MAIL_PROVIDER_SECRET_REF`,
  `MAIL_FROM_ADDRESS` e `MAIL_FROM_NAME` no serviço api. A evidência
  `EV-20260825-MAIL-001-005` citada em "Evidência de resolução" não existe no
  repositório; este inventário passa a ser a referência do que está configurado.
  Não muda o estado. Para fechar: um envio real com desfecho `SENT` no log e
  SPF/DKIM/DMARC, bounce, complaint e suppression testados.

### `BLK-META-001` · WhatsApp oficial

- **Escopo W1:** `OUT_OF_SCOPE` — Sem WhatsApp oficial; a conta do cliente por
  código resolve false sem canal real. Trava:
  `RUNTIME_PREREQUISITE:PUBLIC_CUSTOMER_LOGIN`, `READING:escopo-producao`.
- **Estado/dono:** `BLOCKED_EXTERNAL_HOMOLOGATION` · Owner/Marketing/Privacy ·
  readiness `D0_UNKNOWN`
- **Destrava:** `WA-OFFICIAL-001`, `WA-AI-001`, `GROW-META-001`; gates G3/G5.
- **Ação humana:** escolher Cloud API/BSP, iniciar verificação e aprovar
  finalidade/consentimento.
- **Evidência que fecha:** webhook/template homologados, opt-out funcional e
  DPA.
- **Trabalho independente:** domain, fake, handoff e testes de consentimento.

### `BLK-MARKETPLACE-002` · Segundo marketplace

- **Escopo W1:** `OUT_OF_SCOPE` — Não existe segundo marketplace no código
  publicado; escrita externa atrás de INT-01. Trava:
  `WALL_CODE:INT_01_NOT_CERTIFIED`.
- **Estado/dono:** `BLOCKED_EXTERNAL_CONTRACT` · Business/Integrations
- **Destrava:** `MKT-SELECT-001`, `MKT-SECOND-001`, `MKT-PORTFOLIO-001`; gate
  G5.
- **Ação humana:** somente após iFood estável, escolher provider e obter
  readiness D3.
- **Evidência que fecha:** capability matrix, homologação e piloto individual.
- **Trabalho independente:** SDK neutro e harness de contrato.

### `BLK-PUBLIC-LINK-001` · Revalidação do link público para cupom e vale

- **Escopo W1:** `IN_SCOPE` — Cupom e vale na porta estão ligados nos cinco
  serviços. Provas de produção: `smoke-producao`. Na promoção:
  `navegador-loja-w1`, `release-verify`.
- **Estado/dono:** `AWAITING_PUBLICATION_VALIDATION` · Luiz / responsável pela
  integração. Merge autorizado em 22/09; capacidade habilitável em código, com
  ativação e prova publicada ainda pendentes. CI remoto indisponível não foi
  marcado como aprovado.
- **Destrava:** `PUBLIC_COUPON`, `PUBLIC_VOUCHER_ON_DELIVERY`.
- **Ação humana:** Autorização registrada em 14/09/2026 a partir do pedido do
  usuário nesta conversa: implementar descontos e mais formas de pagamento e
  concluir PR, merge e produção. A autorização cobre o escopo e sua publicação;
  não declara credenciamento de operadora de vale, pagamento real nem criação de
  campanhas comerciais. Defaults globais false e adesão explícita da filial
  permanecem.
- **Evidência que fecha:** Gate de navegador same-SHA com
  `--include-conditional-public-link`: `coupon-applied`, `coupon-refused` e
  `voucher-on-delivery` verdes nos dois viewports, registrados em
  `capabilityProfiles.publicLink`. O CI executa esse perfil junto de
  `--include-conditional-online-payment`, com `sourceSha` e artifact vinculados
  ao candidato. Acrescentar os resultados das integrações PostgreSQL de cupom e
  vale, dos contratos de produção global/filial e da publicação antes de
  encerrar a pendência. A execução com HTTP controlado não prova liquidação de
  pagamento externo.
- **Estado medido:** Nesta entrega o hard-off de `PUBLIC_COUPON` e
  `PUBLIC_VOUCHER_ON_DELIVERY` foi retirado, preservando safeDefault false,
  dependência de storefront e política local de vale. Isso permite o opt-in; na
  entrega de 22/09 não ativava Railway nem filiais (em 26/09 o dono relatou as
  duas chaves `true` nos cinco serviços, ver a observação abaixo). Aguardando
  provas do SHA final, CI e publicação; não é `RESOLVED_PROVEN`. O bloqueio
  original foi instalado em `a4867302` (20/08/2026) e registrado em 03/09/2026.
  Nenhuma outra pendência é promovida por esta alteração.
- **Observação 26/09 (relato):** No
  [relato de 26/09](../releases/evidence/owner-reports-2026-09-26.md),
  `PUBLIC_COUPON=true` e `PUBLIC_VOUCHER_ON_DELIVERY=true` nos cinco serviços de
  backend, coerente com o manifesto beta (`true` nas duas). Muda o estado
  observado (a frase "não ativa Railway" descrevia a entrega de 22/09), não o
  estado do blocker: continua `AWAITING_PUBLICATION_VALIDATION`. Para fechar:
  leitura dos valores com data, gate de navegador same-SHA com
  `--include-conditional-public-link` (`coupon-applied`, `coupon-refused`,
  `voucher-on-delivery`) e as integrações PostgreSQL de cupom e vale no SHA
  publicado; a adesão explícita de filial continua obrigatória.
- **Observação 26/09 (leitura da sessão local):** Na
  [leitura de 26/09](../releases/evidence/owner-reports-2026-09-26-sessao-local.md),
  `PUBLIC_COUPON=true` e `PUBLIC_VOUCHER_ON_DELIVERY=true` nos cinco serviços de
  backend (valores de flag lidos; o
  [inventário](../releases/evidence/railway-inventory-76f89a87-2026-09-26.json)
  lista os nomes nos cinco). Confirma por leitura o relato do mesmo dia; a
  validação publicada continua pendente e o estado segue
  `AWAITING_PUBLICATION_VALIDATION`. Para fechar: gate de navegador same-SHA com
  `--include-conditional-public-link` (`coupon-applied`, `coupon-refused`,
  `voucher-on-delivery`) e as integrações PostgreSQL de cupom e vale no SHA
  publicado; a adesão explícita de filial continua obrigatória.

## D — Pagamentos e regulação

### `BLK-PIX-001` · Provider Pix, merchant e KYC

- **Escopo W1:** `IN_SCOPE` — Pix online recebe dinheiro real. Provas de
  produção: `pix-estorno-real`, `conciliacao-d1`, `estornos-disposicao`. Na
  promoção: `navegador-loja-w1`, `release-verify`.
- **Estado/dono:** `BLOCKED_EXTERNAL_TOKEN` · Owner/Finance/Payments
- **Destrava:** `PAY-PIX-PILOT-001`, `CHK-PIX-001`, `PAY-PIX-PROD-001`; gates
  G2/G5.
- **Ação humana:** para novos restaurantes, validar KYC e vínculo da conta
  recebedora; na filial Design já há pagamentos produtivos comprovados.
  Completar callback perdido, refund Pix e reconciliação D+1 no escopo aprovado.
- **Evidência que fecha:** charge limitada, callback perdido, refund e
  reconciliação D+1.
- **Trabalho independente:** fake/contract/fault e PaymentIntent
  server-authoritative.
- **Observação de 22/09/2026:** A #305 registra Pix reais existentes. Em
  [23/09](../releases/evidence/payment-provider-readonly-2026-09-23T02-33-06-109Z.json),
  quatro Pix de R$ 6, R$ 51, R$ 12 e R$ 13 foram novamente consultados: PSP
  approved/accredited, live_mode=true, identidade/recebedor/BRL/valor
  correspondentes e MaWall SETTLED. São pagamentos existentes, sem nova compra
  nessa inspeção. Callback perdido, refund Pix e reconciliação D+1 permanecem
  sem certificação integral.
- **Observação 23/09:**
  [Leitura do PSP às 08:25 UTC](../releases/evidence/payment-provider-readonly-2026-09-23T08-25-15-565Z.json)
  reconfirmou os quatro Pix reais históricos de R$ 6, R$ 51, R$ 12 e R$ 13, com
  identidade/recebedor/BRL/valor alinhados. Contratos privados e recuperação
  Chromium com provedores simulados passaram; refund Pix e conciliação D+1
  externos continuam pendentes. Nenhuma nova compra ocorreu nesta leitura.
- **Observação 25/09:** O titular relatou às 14:35 UTC um estorno Pix real
  confirmado
  ([registro](../releases/evidence/publication-and-owner-reports-2026-09-25.md)).
  Sem o ID do pagamento não houve GET ao PSP nem leitura do banco, e o refund
  Pix segue sem certificação até essa leitura. Callback perdido e conciliação
  D+1 continuam pendentes.
- **Observação 25/09, noite:** Capturas do titular (~23:18 UTC) mostram o
  estorno no painel do PSP: ID 180817615060, Pix "Transferência bancária", R$
  1,00, devolução R$ 0,99 mais cancelamento de taxa, total R$ 0,00
  ([observação documental](../releases/evidence/mercadopago-pix-refund-owner-observation-2026-09-25.json)).
  O
  [relatório de liberações de setembro](../releases/evidence/mercadopago-released-money-report-transcription-2026-09-25.json)
  confirma payment 11:32:40 e refund 11:34:47 (-03:00) e casa 180264030918 com a
  leitura do estorno de cartão de 23/09. Continua sem GET ao PSP, RefundIntent
  lida ou compensação; o ID agora permite a leitura que fecha. Conciliação D+1
  segue sem importador.
- **Observação 26/09 (leitura da sessão local):** 26/09
  ([registro da sessão local](../releases/evidence/owner-reports-2026-09-26-sessao-local.md)):
  o importador do relatório de liberações e a conciliação D+1 por dia (D1,
  branch `claude/mp-conciliacao-d1`, PR #374 em rascunho) estão corrigido após
  revisão adversarial (8cc29c76) e verificado com integração em Postgres real;
  sem PR, sem merge. A leitura B4 (GET READ ONLY ao Pix 180817615060 e ao cartão 180561088968)
  não rodou: o script de 23/09 é privado e depende de o dono autorizar um
  `scripts/psp-payment-readonly.mjs` versionado e o uso em memória de
  `DATABASE_URL` e `SECRETS_MASTER_KEY*` do serviço api. Estado inalterado.
- **Observação 29/09 (leitura da sessão local):** Por
  [leitura de código da faixa 6dfcae92 → 9373a79c](../releases/evidence/analise-faixa-6dfcae92-9373a79c-2026-09-29.md):
  nenhum dos 19 commits toca o trilho Pix ou Mercado Pago. O que muda é o custo
  de D1 (#374, importador do relatório de liberações e conciliação D+1): na
  leitura de 28/09 às 23:56 a PR estava CONFLICTING em três arquivos
  (`SettingsCenter.tsx`, `check-web-design-contract.mjs` e
  `http-idempotency-route-inventory.spec.ts`) e a migration `20260926180000`
  precisava de carimbo acima de `20260928170000`; às 00:02 de 29/09 a branch
  mesclou a main em `85e3b9d7`, com a migration renumerada para
  `20260929020000_payment_settlement_reconciliation`, e o GitHub voltou a
  MERGEABLE. O lint-budget da API desceu sete tetos na #377, e as provas de D1
  (drill de migration, integração Postgres, `gate:local`) precisam repetir sobre
  a ponta; esta análise não as rodou. A leitura B4 (GET READ ONLY aos pagamentos
  180817615060 e 180561088968) continua não feita. Estado inalterado.
- **Observação 09–10/10 (prova LOCAL da conciliação D+1):** O importador (#374)
  nunca recebeu relatório real. A revisão ponta a ponta corrigiu, com testes que
  reprovam no código anterior: "cobrança sem liberação" usava o dia do pagamento
  (agora `money_release_date`); `DATE` sem offset era lida no fuso do servidor;
  valor ilegível virava 0 com aviso (agora reprova o arquivo, com linha e
  coluna); o líquido não era conferido contra a cobrança (bruto − taxa);
  chargeback e saque não entravam no saldo do dia; reimportar o mesmo arquivo
  não recasava com o ledger atual (agora recasa sem inserir linha); e duas
  filiais na mesma conta do Mercado Pago acusavam os pagamentos uma da outra
  (agora o casamento é pela conta do relatório, dentro do tenant). A
  [prova local em PostgreSQL 16](../releases/evidence/mercadopago-settlement-reconciliation-local-2026-10-10.json)
  importou setembro (casa com a leitura manual) e acusou cada divergência
  injetada em outubro. Sem Mercado Pago nem produção; o estado não muda. Para
  fechar: [roteiro do dono](../runbooks/conciliacao-d1-mercadopago.md).

### `BLK-BILLING-001` · Packaging e cobrança SaaS

- **Escopo W1:** `OUT_OF_SCOPE` — Sem cobrança SaaS automática:
  BILLING_LIFECYCLE_ENABLED desligado. Trava: `ENV:BILLING_LIFECYCLE_ENABLED`,
  `READING:escopo-producao`.
- **Estado/dono:** `BLOCKED_DECISION` · Business/Finance
- **Destrava:** `BILL-SAAS-001`, `ONB-SELF-001`; gates G2/G3.
- **Ação humana:** aprovar provider, planos, limites, dunning, nota e suspensão
  com Finance/Legal.
- **Evidência que fecha:** subscription, invoice, webhook e reconciliação em
  sandbox/piloto.
- **Trabalho independente:** adapter/fake e separação do ledger do restaurante.

### `BLK-FISCAL-001` · Provider fiscal, UF e regime

- **Escopo W1:** `OUT_OF_SCOPE` — Sem NFC-e: emissão desligada e o schema recusa
  produção sem certificação. Trava: `ENV:NFCE_ISSUANCE_ENABLED`,
  `ENV:NUVEM_FISCAL_ENABLED`, `READING:escopo-producao`.
- **Estado/dono:** `BLOCKED_EXTERNAL_CONTRACT` · Owner/Accountant/Fiscal
  Specialist
- **Destrava:** cinco capabilities fiscais; gate G6.
- **Ação humana:** selecionar provider/especialista, UF/regime e ambiente de
  homologação.
- **Evidência que fecha:** matriz assinada, rejeições/contingência/numeração
  homologadas e XML reconciliado.
- **Trabalho independente:** modelo, fake, schemas e state machine.

### `BLK-TEF-001` · Rail e kit físico de TEF

- **Escopo W1:** `OUT_OF_SCOPE` — TERMINAL_PAYMENTS resolve false em produção
  por parede. Trava: `WALL_CODE:BLK_TEF_001_NOT_CERTIFIED`, `ENV:TEF_ENABLED`,
  `READING:escopo-producao`.
- **Adiamento em 17/10/2026:** Mini continua adiada e bloqueia busca, sync,
  vinculo e anexo. Smart/Orders tem grants vivos por filial/conta, revogacao
  auditada, configuracao de terminal e lease implementados em 21/10/2026; o
  fluxo manual PK09/PK10/PK11 e interface esta implementado e revisado, com
  SOFTWARE_READY=true. Producao permanece bloqueada por
  TERMINAL_ORDERS_CERTIFICATION_REQUIRED sem provas externas e configuracao
  administrativa, alem de exigir grant vivo da filial/conta. PK22 e fila
  compartilhada pertencem ao escopo futuro. Nenhuma chave foi ativada.
  Historico, expiracao e tratamento de cobrancas existentes preservados.
  SmartApp e prova fisica pendentes. Continuidade:
  docs/design/maquininha/continuidade-software-20261021.md.
- **Estado/dono:** `BLOCKED_HARDWARE` · Owner/Payments/Hardware Partner
- **Destrava:** `PAY-TEF-001`, `KIOSK-001`; gate G6.
- **Ação humana:** selecionar rail/provider e disponibilizar device/lab.
- **Evidência que fecha:** venda, cancelamento, queda, retomada e settlement em
  hardware real.
- **Trabalho independente:** protocolo tipado e terminal fake.

### `BLK-CARD-001` · Provider de cartão e escopo PCI

- **Escopo W1:** `IN_SCOPE` — Cartão online recebe dinheiro real. Provas de
  produção: `conciliacao-d1`, `estornos-disposicao`. Na promoção:
  `navegador-loja-w1`, `release-verify`.
- **O dono confere:** 3DS produtivo e chargeback não se fabricam: o W1 não os
  certifica. A parede continua aberta para eles.
- **Estado/dono:** `BLOCKED_EXTERNAL_CONTRACT` · Owner/Payments/Legal
- **Destrava:** `PAY-CARD-001`, `CHK-CARD-001`; gate G6.
- **Ação humana:** aprovar provider/modelo, KYC, 3DS, antifraude e escopo PCI.
- **Evidência que fecha:** auth/capture/3DS/refund/chargeback/settlement
  homologados.
- **Trabalho independente:** adapter token-only e fake.
- **Observação de 22/09/2026:** A #305 comprovou cartão real de R$ 1,00
  capturado e liquidado; o refund sandbox de 22/09 permanece histórico. Em
  [23/09 às 02:54:47 UTC](../releases/evidence/refund-live-confirmation-2026-09-23T02-56-39-717Z.json),
  o estorno real desse cartão passou pela UI/API/worker d003aede: intent
  SUCCEEDED/REFUNDED, uma tentativa e uma compensação; GET posterior confirmou
  PSP live_mode=true/refunded e 100 centavos devolvidos. Não prova 3DS,
  chargeback, replay produtivo ou crédito final na fatura do emissor; não é
  prova do novo SHA cea8e2c8.
- **Observação 23/09:**
  [Reconfirmação às 08:30 UTC](../releases/evidence/refund-live-confirmation-2026-09-23T08-30-51-736Z.json):
  refund real anterior de R$ 1,00 SUCCEEDED/REFUNDED, uma tentativa/uma
  compensação de 100 centavos, PSP refunded. A
  [correção local de disputa](../releases/evidence/financial-recovery-go-2026-09-23.md)
  passou 28 testes de banco e 85 unitários com provedor simulado, incluindo
  callback final perdido. Não certifica publicação da correção, 3DS, disputa
  real, replay PSP, D+1 ou crédito final na fatura.
- **Fechamento das cinco frentes:**
  [Proteção SEM_CAPTURA e censo](../releases/evidence/financial-exceptions-closure-2026-09-23.md)
  com 72 unitários/22 PostgreSQL. Provas de 3DS conforme sandbox/provedor;
  nenhum chargeback ou nova cobrança real fabricado. Pendências externas
  preservadas.

## E — IA, Help e privacidade

### `BLK-PRIVACY-001` · Matriz de tratamento e responsável

- **Escopo W1:** `IN_SCOPE` — Com o Claude no W1 (decisão do dono de
  11/10/2026), conversa e provedor de IA estão ligados, e a conta do cliente por
  senha também. A parede entra pelo que o sistema prova: redação de PII antes do
  provedor, eval sem vazamento, registro de prompts só com metadados e dentro da
  retenção de 30 dias, purga ligada nos cinco serviços, anonimização e
  eliminação da conta do cliente testadas. A central de ajuda continua fora
  (HELP_CENTER_ENABLED em zero contas). Provas de produção: `escopo-producao`,
  `ia-claude-producao`, `ia-claude-avaliacao`. Na promoção: `gate-attestation`.
  Suítes que a atestação do gate precisa rodar: 5 (lista no escopo).
- **O dono confere:** O GO W1 NÃO é declaração de conformidade LGPD: revisão
  jurídica do DPA e do aviso, endereço da sede, região no painel e tabletop de
  incidente continuam com você (risco residual LGPD_NAO_CERTIFICADA). O aviso de
  15 dias aos clientes sobre a Anthropic como suboperador (cláusula 6 de
  docs/lgpd/suboperadores.md) também é seu: confirme a data em que avisou.
- **Estado/dono:** `BLOCKED_DECISION` · Owner/Legal/Privacy
- **Destrava:** 21 capabilities, agora incluindo conversas, provider/tools de IA
  e Help; gates G3/G5/G6.
- **Ação humana:** aprovar finalidade/base legal, retenção, DPA/suboperadores,
  direitos e responsável.
- **Evidência que fecha:** delete/export/retention testados e documentos
  aprovados.
- **Trabalho independente:** inventário, consent ledger e enforcement tests.
- **Observação 25/09, noite:** O dono informou razão social (Mawall Tecnologia
  LTDA), CNPJ (68.980.106/0001-32) e o canal de privacidade (gmail lido por ele;
  migração futura para privacidade@mawall.com.br). Os quatro documentos de
  [docs/lgpd](../lgpd/README.md) foram preenchidos; IA conferida como read-only
  sem provedor externo. Pendentes: endereço da sede, revisão jurídica do DPA e
  do aviso, purga de retenção ligada em produção (RETENTION_SWEEP/PURGE), valor
  de MAIL_ENABLED, região no painel e tabletop de incidente. Estado inalterado.
- **Observação 26/09 (leitura da sessão local):** Na
  [leitura de 26/09](../releases/evidence/owner-reports-2026-09-26-sessao-local.md),
  `RETENTION_SWEEP_ENABLED=true` e `RETENTION_PURGE_ENABLED=true` nos cinco
  serviços de backend, `AI_MODE=read-only` nos cinco sem `AI_PROVIDER`,
  `OPENAI_API_KEY` ou `ANTHROPIC_API_KEY`, e `MAIL_ENABLED=true` na API (valores
  de flag; nenhum segredo). Das pendências da observação de 25/09, retenção e
  e-mail passam a lidos como ligados; o efeito da varredura/purga (contagens por
  classe no log e no volume) não foi lido. Continuam: endereço da sede, revisão
  jurídica do DPA e do aviso, região no painel e tabletop de incidente. Estado
  inalterado.
- **Observação 29/09 (leitura da sessão local):** Por
  [leitura de código da faixa 6dfcae92 → 9373a79c](../releases/evidence/analise-faixa-6dfcae92-9373a79c-2026-09-29.md),
  sem produção: a #394 passou a enviar o CEP digitado na loja pública a um
  segundo terceiro, `brasilapi.com.br`
  (`services/api/src/public-store/brazilian-address.ts:193`; o ViaCEP está em
  :159), e o [inventário LGPD](../lgpd-inventario-dados-pessoais.md) lista só a
  Mapbox entre os destinos de endereço (seção 6, linha 324), sem mencionar
  ViaCEP nem BrasilAPI — falta inventariar os dois subprocessadores de CEP. Dado
  pessoal novo em texto livre da V3, já inventariado (linhas 216–219):
  `DeliveryIncident.note`/`.instruction` e `DeliveryIncidentEntry.body` (90 dias
  depois de encerrada; a correção de destino grava o endereço antigo e o novo no
  fio) e `DeliveryRunReceiptRevision.countReason` (`schema.prisma:3633`) em
  tabela append-only (gatilho `DeliveryRunReceiptRevision_append_only` BEFORE
  UPDATE/DELETE/TRUNCATE em
  `20260927200000_recibo_da_corrida/migration.sql:201-202`, RESTRICT em
  `tenant-lifecycle.service.ts:241`, `ARCHIVE_ONLY` por 1.825 dias em
  `retention-policy.ts:347-353`) — cabe aceite do dono por escrito ou redação na
  escrita. Estado inalterado.
- **Observação 11/10/2026 (escopo W1):** Com o Claude somente leitura no GO W1
  (decisão do dono de 11/10) e a conta do cliente por senha ligada, conversa,
  provedor de IA e conta do cliente estão no escopo; a parede passou a
  `IN_SCOPE` pelo que o sistema prova: redação de PII antes do provedor e eval
  sem vazamento (`ia-claude-avaliacao`), registro de prompts só com metadados e
  dentro dos 30 dias de retenção, purga de retenção ligada nos cinco serviços
  (`ia-claude-producao`, `escopo-producao`) e as suítes de privacidade do gate
  ([decisão](../releases/escopo-go-w1-decisao-do-dono-2026-10-11.md)). A central
  de ajuda continua fora. Isto **não** fecha a parede: revisão jurídica do DPA e
  do aviso, endereço da sede, região no painel, tabletop e o aviso de 15 dias
  sobre a Anthropic (cláusula 6 de `docs/lgpd/suboperadores.md`) continuam com o
  dono; o GO W1 carrega o risco residual `LGPD_NAO_CERTIFICADA`. Estado
  inalterado.

### `BLK-AI-CLAUDE-001` · Contrato, segredo, custo e canary do Claude

- **Escopo W1:** `IN_SCOPE` — Decisão do dono de 11/10/2026: "Só leitura no GO"
  (AI_MODE=read-only, nenhuma ação preparada). Decisão do dono de 12/10/2026:
  "tudo ativado". O Claude responde, sugere e prepara ações nas contas com
  AI_LLM_ENABLED, com AI_MODE=confirm nos cinco serviços: nenhuma ação acontece
  sem a confirmação de uma pessoa com a permissão dela. shadow e autonomous
  ficam fora (BLK-AI-MODES-001). Provas de produção: `ia-claude-producao`,
  `ia-claude-avaliacao`, `escopo-producao`. Na promoção: `gate-attestation`.
  Suítes que a atestação do gate precisa rodar: 6 (lista no escopo).
- **O dono confere:** O canário precisa de pelo menos 10 conversas de chat com o
  Claude em 7 dias numa conta com AI_LLM_ENABLED (use a sua), custo diário por
  conta dentro de AI_DAILY_COST_CAP_CENTS e o eval ao vivo rodado com a sua
  chave no código de produção (custo de centavos).
- **Estado/dono:** `BLOCKED_DECISION` · Owner/AI Platform/Privacy/FinOps ·
  readiness `D2_DISCOVERED`
- **Destrava:** `AI_PRODUCTION_APPROVED_PROVIDER=anthropic` junto de
  `AI_PROVIDER=anthropic`, `ANTHROPIC_API_KEY` e `AI_DAILY_COST_CAP_CENTS` no
  serviço `intelligent-charm`; sem o aceite o preflight recusa com
  `AI_CLAUDE_PRODUCTION_NOT_APPROVED`; gates G5/G6.
- **Ação humana:** avisar os clientes da troca de suboperador com 15 dias
  (cláusula 6, `docs/lgpd/suboperadores.md`); aplicar as variáveis acima no
  `intelligent-charm`; ligar `AI_LLM_ENABLED` conta a conta (canary) e
  acompanhar custo e latência.
- **Evidência que fecha:** canary tenant-scoped com o Claude em produção sem
  incidente, custo diário dentro do teto e latência do chat abaixo de 24 s,
  medidos sob scope LIVE.
- **Trabalho independente:** feito em 09/10/2026: adapter Claude (saída
  estruturada, ferramentas strict, thinking adaptativo, fallback de recusa),
  preços por modelo, flag neutra por tenant, teste ao vivo e eval com teto de
  custo.
- **Observação 09/10:** teste ao vivo com a chave do dono (Claude Opus 5.5):
  `ai:claude:smoke` 8/8 — briefing em 3,4 s, chat em 18,7 s nas duas rodadas com
  6/6 claims verificadas, narração do dia sem nota extra — e `ai:claude:eval`
  18/18 (duas rodadas do dataset, zero falha de segurança, p95 4,9 s); custo R$
  0,27 e R$ 0,30. Falta abrir a parede de produção com aceite explícito e o
  aviso LGPD.
- **Decisão 09/10:** o dono autorizou a produção depois do teste ao vivo verde;
  o código passou a aceitar o Claude com o aceite explícito e o dono aplicou as
  variáveis no `intelligent-charm` no mesmo dia. O blocker fica aberto até a
  evidência do canary.
- **Decisão 11/10/2026 (escopo W1):** O dono decidiu "Só leitura no GO": o
  Claude fica ligado conta a conta para responder e sugerir, com
  `AI_MODE=read-only` nos cinco serviços (nenhuma ação preparada nem executada
  pela IA); `confirm`, `shadow` e `autonomous` ficam fora. A parede passou a
  `IN_SCOPE` no escopo W1
  ([decisão](../releases/escopo-go-w1-decisao-do-dono-2026-10-11.md)), com duas
  provas versionadas: `ia-claude-producao` (variáveis da API pela allowlist e
  chaves só por presença; canário de 7 dias com no mínimo 10 conversas de chat,
  p95 do chat abaixo de 24 s, nenhum dia de conta acima de
  `AI_DAILY_COST_CAP_CENTS`, até 5% de falha do provedor, nenhum erro de
  configuração ou saldo; registro de prompts só com metadados e dentro da
  retenção) e `ia-claude-avaliacao` (eval e teste ao vivo com a chave do dono
  num código de IA idêntico ao de produção). O blocker continua aberto até essa
  evidência existir.
- **Nota 12/10/2026 (PR #433):** o prazo de corte do chat na API passou de 24 s
  para 40 s (75 s com pesquisa na web ou pensamento mais fundo), para caber até
  três rodadas de ferramentas. A meta do canário não mudou: p95 do chat abaixo
  de 24 s. A prova agora separa a meta (`CLAUDE_CHAT_P95_TARGET_MS`) do prazo
  (`CLAUDE_CHAT_DEADLINE_MS`, copiado da API). Com mais rodadas a meta pode
  ficar apertada no canário; mudar a meta é decisão do dono.
- **Decisão 12/10/2026 (escopo W1):** O dono decidiu "tudo ativado" e aplicou
  `AI_MODE=confirm` na Railway nos cinco serviços de backend (`api`, `worker`,
  `worker-analytics`, `worker-outbound`, `kafka-consumer`), no lugar do
  `read-only` de 11/10. O Claude passa a preparar ações — prato novo com ficha
  técnica e insumos novos no estoque (`menu.create_dish`), mudança de prato
  (`menu.update_dish`) e configurações da filial (`settings.update`) — que só
  acontecem quando uma pessoa com a permissão da ação confirma no botão; a
  confirmação executa pelos mesmos serviços das telas, na transação idempotente,
  e fica na auditoria (`ai.chat_action.executed`). A prova `ia-claude-producao`
  e a leitura `escopo-producao` passam a exigir `confirm`
  ([decisão](../releases/escopo-go-w1-decisao-do-dono-2026-10-11.md)). `shadow`
  e `autonomous` continuam fora (`BLK-AI-MODES-001`). O blocker continua aberto
  até a evidência do canário.

### `BLK-AI-RETIRE-001` · Retirada controlada da OpenAI

- **Escopo W1:** `OUT_OF_SCOPE` — OpenAI recusada pelo preflight de produção;
  retirada é limpeza, não capacidade. Trava:
  `WALL_CODE:AI_EXTERNAL_PROVIDER_NOT_CERTIFIED`,
  `WALL_CODE:AI_EXTERNAL_PROVIDER_KEY_NOT_CERTIFIED`.
- **Estado/dono:** `BLOCKED_DECISION` · Owner/AI Platform/Security/Release
- **Destrava:** remoção de `core-ai/providers/openai/*`, das variáveis
  `OPENAI_*` e da dependência `openai`; gate G6.
- **Ação humana:** depois de uma janela do Claude em produção sem incidente,
  assinar a remoção e nomear o observer do rollback por artefato.
- **Evidência que fecha:** janela sem incidente com o Claude, rollback por
  digest ensaiado e aprovação independente.
- **Trabalho independente:** scan de imports e runbook de rollback. Até lá o
  preflight de produção recusa `AI_PROVIDER=openai` e `OPENAI_API_KEY`.

### `BLK-HELP-CONTENT-001` · Conteúdo da ajuda sem revisão de domínio

- **Escopo W1:** `OUT_OF_SCOPE` — Central de ajuda desligada por conta. Trava:
  `TENANT_FLAG:HELP_CENTER_ENABLED`, `READING:escopo-producao`.
- **Estado/dono:** `BLOCKED_DECISION` · Product/Customer Operations/Domain
  Owners
- **Destrava:** `HELP-CATALOG-001`, `HELP-CENTER-001`, `AI-HELP-TOOLS-001`; gate
  G5.
- **Ação humana:** nomear owners e revisar conteúdo/risco por domínio.
- **Evidência que fecha:** artifact same-SHA com 100% de cobertura e aprovações
  independentes.
- **Estado medido:** catálogo estrutural existe, mas conteúdo revisado permanece
  0/30.

### `BLK-HELP-SCOPE-001` · Scope LIVE próprio para Help/AI

- **Escopo W1:** `OUT_OF_SCOPE` — Central de ajuda desligada por conta; precisa
  de escopo próprio, não o W1. Trava: `TENANT_FLAG:HELP_CENTER_ENABLED`,
  `READING:escopo-producao`.
- **Estado/dono:** `BLOCKED_DECISION` · Founder/Product/Business/Security
- **Destrava:** `HELP-CATALOG-001`, `HELP-CENTER-001`, `AI-HELP-TOOLS-001`; gate
  G5.
- **Ação humana:** criar/aprovar scope LIVE específico; não reutilizar o
  TEMPLATE W1.
- **Evidência que fecha:** evaluator carrega scope same-SHA contendo exatamente
  Help/AI e público aprovado.
- **Trabalho independente:** implementação/testes locais sob flags desligadas e
  conteúdo sanitizado.

### `BLK-AI-MODES-001` · Modos shadow e autonomous da IA

- **Escopo W1:** `OUT_OF_SCOPE` — shadow e autonomous (agir sem a confirmação de
  uma pessoa) resolvem off em produção por parede. confirm (ações preparadas no
  chat, #425) ficou fora do W1 pela decisão do dono de 11/10/2026 ("Só leitura
  no GO") e entrou pela de 12/10/2026 ("tudo ativado"); a leitura exige confirm
  nos cinco serviços. Trava: `WALL_CODE:AI_01_AI_02_NOT_CERTIFIED`,
  `ENV:AI_MODE`, `READING:escopo-producao`.
- **O dono confere:** AI_MODE=confirm não tem parede de código: é a sua decisão
  de 12/10/2026, aplicada nos cinco serviços. O W1 exige confirm nos cinco;
  shadow e autonomous continuam na parede. Voltar para read-only desliga as
  ações na hora, mas é mudança de escopo: reprova escopo-producao e
  ia-claude-producao até o escopo e o perfil beta voltarem junto.
- **Estado/dono:** `BLOCKED_DECISION` · Owner/AI Platform/Security — **dono a
  nomear**
- **Destrava:** `AI_MODE=shadow`, `AI_MODE=autonomous` (teto atual em produção:
  `confirm`, pela decisão do dono de 12/10/2026; até 11/10, `read-only`).
- **Ação humana:** aprovar AI-01 completo com provedor real e AI-02 — é o que a
  própria trava declara esperar.
- **Evidência que fecha:** **não definida.** Depende de `BLK-AI-CLAUDE-001`: sem
  provedor real não existe AI-01 completo. `read-only` foi certificado em
  14/08/2026 somente sobre o adapter determinístico
  (`docs/releases/ai01-readonly-certification-2026-08-14.md`).
- **Estado medido:** trava `AI_01_AI_02_NOT_CERTIFIED` em
  `release-capabilities.ts:306-310`. É um mecanismo separado do mapa condicional
  (`BETA_BLOCKED_AI_MODES`), por isso escapou da primeira varredura de
  03/09/2026 — sem registro aqui até a reanálise do mesmo dia.
- **Observação 25/09, noite:** Captura do titular mostra `AI_MODE=read-only` na
  Railway; sem `AI_PROVIDER`/`OPENAI_API_KEY` no inventário de 23/09, a IA roda
  sobre o motor determinístico e o preflight recusa provedor externo
  (production-deploy-preflight.ts:394-412). Nenhum dado sai para provedor
  externo. Isso confirma o teto atual; não avança shadow/autonomous nem muda o
  estado
  ([registro da noite](../releases/evidence/owner-reports-evening-2026-09-25.md)).
- **Observação 11/10/2026 (escopo W1):** A #425 (`51edf937`) acrescentou
  `AI_MODE=confirm` (ações preparadas no chat que só acontecem com a confirmação
  de uma pessoa). Pela decisão do dono de 11/10 ("Só leitura no GO"), `confirm`
  fica fora do W1: a leitura `escopo-producao` exige `read-only` nos cinco
  serviços e `ia-claude-producao` exige `read-only` na API
  ([decisão](../releases/escopo-go-w1-decisao-do-dono-2026-10-11.md)). Shadow e
  autonomous seguem sem evidência que fecha. Estado inalterado.
- **Decisão 12/10/2026 (escopo W1):** O dono decidiu "tudo ativado":
  `AI_MODE=confirm` entrou no W1 e foi aplicado por ele na Railway nos cinco
  serviços de backend. A IA prepara ações e uma pessoa com a permissão da ação
  confirma cada uma; a leitura `escopo-producao` passa a exigir `confirm` nos
  cinco serviços e `ia-claude-producao` exige `confirm` na API
  ([decisão](../releases/escopo-go-w1-decisao-do-dono-2026-10-11.md)). `shadow`
  e `autonomous`, que agem sem a confirmação de uma pessoa, continuam na parede
  `AI_01_AI_02_NOT_CERTIFIED` e fora do W1; a evidência que fecha esta parede
  continua não definida. Estado inalterado.

## F — Negócio, hardware e segurança externa

### `BLK-DESIGN-PARTNERS-001` · Restaurantes e unidade piloto

- **Escopo W1:** `OUT_OF_SCOPE` — Piloto medido com restaurantes parceiros é
  G2/G3/G4; o W1 não promete piloto nem métrica antes/depois. Trava:
  `NO_CAPABILITY`.
- **O dono confere:** Não há flag: o W1 não pode ser vendido como piloto medido.
- **Estado/dono:** `BLOCKED_DECISION` · Founder/Product/Sales
- **Destrava:** 15 capabilities e gates G2/G3/G4.
- **Ação humana:** recrutar 3–5 restaurantes, uma unidade e sponsor; assinar
  desenho de piloto/medição.
- **Evidência que fecha:** baseline, piloto pago/assistido, métricas
  antes/depois e revisão.
- **Trabalho independente:** scripts de piloto e demo tenant.
- **Observação 25/09, noite:** O
  [rascunho dos termos do piloto](../releases/termos-do-piloto-decisao-do-dono-PENDENTE-2026-09-25.md)
  define partes (operador, restaurante controlador, sponsor, encarregado), 90
  dias em três blocos de 30 com revisão, compromissos das duas partes, saída com
  15 dias de aviso e pré-requisitos para assinar (DPA revisado, aviso publicado,
  confirmações de MAIL/região/retenção, tabletop). Aceite do dono PENDENTE;
  nenhum restaurante nomeado; estado inalterado.

### `BLK-PRICING-001` · Oferta, limites e suporte

- **Escopo W1:** `OUT_OF_SCOPE` — Sem oferta paga nem cobrança automática no W1.
  Trava: `ENV:BILLING_LIFECYCLE_ENABLED`, `READING:escopo-producao`.
- **Estado/dono:** `BLOCKED_DECISION` · Founder/Business
- **Destrava:** 11 capabilities; gates G3/G4.
- **Ação humana:** aprovar packaging versionado, preço, limites, pass-through e
  suporte.
- **Evidência que fecha:** propostas/pilotos, CAC/payback, margem e suporte
  medidos.
- **Trabalho independente:** entitlement model e metering fake.
- **Observação 25/09, noite:** O dono pediu "veja o que é melhor" para os termos
  do piloto. O
  [rascunho](../releases/termos-do-piloto-decisao-do-dono-PENDENTE-2026-09-25.md)
  propõe R$ 0 no piloto sem cobrança automática
  (BILLING_LIFECYCLE_ENABLED=false), limites FOUNDATION_TRIAL v1 sem override,
  suporte por severidade sem SLA comercial e lista fechada do que fica fora; a
  oferta de R$ 490/filial/mês + R$ 1.500 permanece referência não aprovada.
  Aceite do dono PENDENTE; estado inalterado.

### `BLK-HARDWARE-LAB-001` · Matriz mínima de dispositivos

- **Escopo W1:** `OUT_OF_SCOPE` — O W1 não certifica aparelho: impressão do
  Desktop, offline, kiosk e TEF ficam fora; garçom e KDS rodam no navegador.
  Trava: `NO_PUBLIC_DISTRIBUTION:desktop-windows`,
  `WALL_CODE:BLK_TEF_001_NOT_CERTIFIED`.
- **O dono confere:** O teste físico no celular (GPS, teclado, perda de conexão)
  continua pendente; o W1 não o substitui.
- **Estado/dono:** `BLOCKED_HARDWARE` · Owner/Customer Operations
- **Destrava:** sete capabilities de print/offline/waiter/kiosk/TEF; gates
  G5/G6.
- **Ação humana:** definir matriz com design partners e montar lab inventariado.
- **Evidência que fecha:** certificação física por modelo, OS e conexão.
- **Trabalho independente:** profiles, parsers, fakes e diagnostics.

### `BLK-PENTEST-001` · Pentest autenticado independente

- **Escopo W1:** `OUT_OF_SCOPE` — Pentest independente é certificação G6
  (CERT-SECURITY-001), não condição do W1. Trava: `NO_CAPABILITY`.
- **O dono confere:** Risco residual explícito: produção sem pentest autenticado
  independente.
- **Estado/dono:** `BLOCKED_EXTERNAL_CONTRACT` · Owner/Security
- **Destrava:** `CERT-SECURITY-001`; gate G6.
- **Ação humana:** contratar auditor e aprovar ambiente, escopo, janela e
  budget.
- **Evidência que fecha:** relatório, reteste e zero crítico/alto não aceito.
- **Trabalho independente:** threat models e scans automatizados.

### `BLK-SELF-SERVICE-001` · Entrada por autoatendimento

- **Escopo W1:** `OUT_OF_SCOPE` — SELF_SERVICE_ONBOARDING resolve false por
  parede e SELF_SIGNUP_ENABLED é recusado em produção. Trava:
  `WALL_CODE:SELF_SERVICE_ONBOARDING_NOT_CERTIFIED`, `ENV:SELF_SIGNUP_ENABLED`,
  `READING:escopo-producao`.
- **Estado/dono:** `BLOCKED_DECISION` · Founder/Business — **dono a nomear**
- **Destrava:** `SELF_SERVICE_ONBOARDING`.
- **Ação humana:** decidir se um restaurante entra sozinho, sem contato humano,
  e com qual oferta, limite, suporte e verificação de identidade.
- **Evidência que fecha:** **não definida.** Depende de `BLK-PRICING-001`
  (oferta e limites) e de uma decisão de risco sobre entrada sem verificação;
  sem as duas não há o que provar.
- **Estado medido:** trava `SELF_SERVICE_ONBOARDING_NOT_CERTIFIED` em
  `release-capabilities.ts`, sem registro aqui até 03/09/2026.

---

## Como regenerar esta projeção

```bash
node scripts/project-program-truth.mjs
node scripts/check-program-truth.mjs
```

Os blocos acima vêm de `program-truth.source.json`: edite ids, estados, donos,
capabilities e gates lá, nunca aqui. `source_snapshot_sha` continua
identificando o legado; uma evidência nova deve ser acrescentada a uma fonte
append-only disponível e versionada, nunca sobrescrever o snapshot.
