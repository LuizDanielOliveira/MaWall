# O que falta para o GO formal W1 (11/10/2026)

**Nada aqui declara GO.** O GO formal existe quando `pnpm release:verify-go
HEAD` responde `GO VERIFICADO`, e isso só acontece depois de as 15 provas de
produção existirem, o candidato passar em tudo e o dono assinar o recibo.
O desenho está em
[`go-local-sem-actions-decisao-do-dono-2026-10-11.md`](../../restaurant-os/docs/releases/go-local-sem-actions-decisao-do-dono-2026-10-11.md);
o escopo, em
[`escopo-go-w1-decisao-do-dono-2026-10-11.md`](../../restaurant-os/docs/releases/escopo-go-w1-decisao-do-dono-2026-10-11.md).

Todos os comandos são de `restaurant-os/`, na máquina do dono, com o roteiro
`node scripts/sessao-local-go.mjs` (que lista as etapas e o estado de cada
uma). `--registrar` grava a prova em `docs/releases/evidence/go-w1/` só se o
validador do escopo aceitar a leitura.

A qualquer momento, para saber o que ainda falta:

```bash
node scripts/sessao-local-go.mjs --etapa=status-go     # = pnpm release:promote -- --status
```

## Estado em 11/10/2026

| | Estado |
| --- | --- |
| Produção | API `d6a68ddf`, 298 migrations, frota coerente (00:22 UTC) |
| Manifesto | `NO_GO`: `PROGRAM_GATES_INCONCLUSIVE`, `RAILWAY_INVENTORY_AUTHENTICATED_PARTIAL`, `ROLLBACK_TARGETS_NOT_ALL_EXECUTABLE` (antes eram 5; os dois constantes saíram) |
| Gates W1 | G-1 PASS; G0, G1, G2 `INCONCLUSIVE` (nenhuma das 15 provas existe); G3–G6 não aplicáveis |
| Inventário | `AUTHENTICATED_PARTIAL` de 10/10 21:26, vencido; 2 dos 8 findings já se explicam (redpanda e synthetic-monitor com `DEPLOYMENT_SHA_DIVERGES` por entradas idênticas); os outros 6 pedem ação (synthetic-monitor não reimplantável, db-backup e watchdog com Dockerfile mudado e rollback não provado, volume retido sem dono) |
| Chave do dono | nenhuma em `go-local-allowed-signers` |

## A ordem

### 1. Decisões do dono (antes de qualquer leitura)

A prova `escopo-producao` reprova enquanto estas não forem resolvidas:

1. **`PUBLIC_TABLE` e `PUBLIC_CUSTOMER_PASSWORD_LOGIN`** estavam `true` nos
   cinco serviços em 10/10, contra o perfil beta (`false`). Recomendado:
   `false` nos cinco (`railway variable set`, projeto e ambiente de produção
   explícitos; cada troca republica o serviço). Ou decidir trazê-las para o
   escopo, o que pede mudar `BETA_PROFILE`, o escopo e acrescentar prova.
2. **Claude por conta (`AI_LLM_ENABLED`)**: zero contas no W1, ou trazer
   `BLK-AI-CLAUDE-001` para o escopo com a prova do canário.
3. **`AI_MODE`**: `read-only` nos cinco (não `confirm`).
4. **iFood**: nenhum grant de produção ativo durante o W1.
5. **Volume desanexado `postgres-volume-gYAq`**: apagar no painel (o finding
   some) ou mantê-lo com a decisão escrita em `docs/releases/` e uma entrada em
   `retainedVolumes` do escopo (`volumeId`, `name`, `decision`).

### 2. Mesclar na `main` o que está pronto

Na ordem, cada uma com a atestação do gate no HEAD da branch (protocolo de
09/10):

1. PR #428 (`relatorio/go-sessao-local-2026-10-10`): reancora o Program Truth e
   corrige `gate:attest --commit`.
2. `permis/great-pasteur-ktpk60`: decisão do super-admin e a etapa
   `super-admin`.
3. Esta branch.

**Isto republica a produção.** `services/api/scripts/` (super-admin) e
`restaurant-os/package.json` (esta branch) estão nos `watchPatterns` da API,
dos quatro workers, do painel e da loja: os sete serviços reconstroem, sem
mudança de código de aplicação nem de schema. Faça numa janela de pouco
movimento. Depois:

```bash
# re-etiquetar o vigia externo com o SHA novo (CONTRIBUTING.md, "Depois do merge")
node scripts/sessao-local-go.mjs --etapa=frota
```

Chame de **M** o SHA que a API passar a servir.

### 3. `PRODUCAO` = M

```bash
node scripts/sessao-local-go.mjs --etapa=producao-identidade   # reprova e mostra o commit servido
```

Troque `PRODUCAO.sha` em `scripts/sessao-local-go.mjs` por M (o schema
continua 298; se mudar, troque também head, contagem e fingerprint) e
commite com a leitura como recibo, como em
`docs/releases/evidence/producao-identidade-ledger-2026-10-10.md`. As provas
gravam `PRODUCAO.sha` e o avaliador exige que ele seja o SHA do inventário.

### 4. A chave do dono

```bash
ssh-keygen -t ed25519 -C "luiz go mawall" -f ~/.ssh/mawall_go_ed25519
```

Uma linha em `docs/releases/go-local-allowed-signers`:
`luiz@mawall namespaces="mawall-go-local" ssh-ed25519 AAAA... luiz`. Commite.

### 5. Estornos (fase C: escreve no banco de produção, com sua confirmação)

```bash
node scripts/sessao-local-go.mjs --etapa=estornos-leitura
node scripts/sessao-local-go.mjs --etapa=estornos-conciliar-psp --ator="Luiz"
node scripts/sessao-local-go.mjs --etapa=estornos-declaracao --declaracao=<arquivo.txt> --ator="Luiz"
node scripts/sessao-local-go.mjs --etapa=estornos-leitura --registrar     # prova estornos-disposicao: total 0
```

A declaração segue o modelo de `docs/runbooks/refund-dead-letter-disposition.md`;
o rascunho está em `artifacts/sessao-local/`.

### 6. Leituras que não dependem do calendário

```bash
node scripts/sessao-local-go.mjs --etapa=estornos-pix-real --registrar     # pix-estorno-real
node scripts/sessao-local-go.mjs --etapa=super-admin --registrar           # super-admin-seguro (SEGURO)
node scripts/sessao-local-go.mjs --etapa=liberacoes-previa --csv=<relatorio de liberacoes.csv> --registrar   # conciliacao-d1
```

O CSV é o relatório de liberações do Mercado Pago do período com os Pix e o
cartão reais (`docs/runbooks/conciliacao-d1-mercadopago.md`). Validade: 7 dias
antes da captura do inventário (passo 10); o Pix real não vence.

### 7. Ensaio de rollback (janela de 30 min, depois do passo 2)

O alvo é o release anterior ao GO, `00403de6` (mesmo schema 298, mesmo
lockfile, convergência 7/7 versionada). O ensaio também deixa esse deployment
como o "anterior bem-sucedido" da API, que é o que o manifesto aponta.

```bash
node scripts/sessao-local-go.mjs --etapa=rollback-medir --direcao=ida --sha=00403de6645bbcc22200baa092daf44e15596030
#   -> cronômetro ligado: clique Redeploy do deployment 00403de6 na API, nos 4 workers, no kafka-consumer, no painel e na loja
node scripts/sessao-local-go.mjs --etapa=rollback-medir --direcao=volta --sha=<M> --registrar
#   -> clique Redeploy do deployment M nos mesmos sete
```

Precisa acontecer **antes** das leituras ao vivo e da captura do inventário:
a volta cria o deployment atual que elas observam. Validade: 7 dias.

### 8. Calendário: três backups naturais no schema 298

O primeiro backup no 298 foi o de 11/10 06:15 UTC; **o terceiro sai em
13/10 ~06:16 UTC**. A partir de 13/10 06:20 UTC:

```bash
node scripts/sessao-local-go.mjs --etapa=backups-manifestos --registrar    # backups-tres-naturais
node scripts/sessao-local-go.mjs --etapa=backups-check --registrar         # backup-verify (Docker)
# restore de um dos três: docs/runbooks/blk-backup-001-fechamento.md §3 (chave do dono)
node scripts/sessao-local-go.mjs --etapa=backups-restore --relatorio=<mawall-restore-<id>.json> --registrar   # restore-producao
```

Validade: o backup mais novo com no máximo 30 h na captura; o restore, 7 dias.

### 9. Leituras ao vivo (depois da volta do ensaio, no dia da captura)

```bash
node scripts/sessao-local-go.mjs --etapa=producao-identidade --registrar   # identidade-api
node scripts/sessao-local-go.mjs --etapa=producao-migrations --registrar   # ledger-migrations (PROD_DATABASE_URL)
node scripts/sessao-local-go.mjs --etapa=frota --registrar                 # frota (enforce nos cinco)
node scripts/sessao-local-go.mjs --etapa=escopo-producao --registrar       # escopo-producao (METRICS_TOKEN, PROD_DATABASE_URL, railway login)
node scripts/sessao-local-go.mjs --etapa=smoke --registrar                 # smoke-producao
node scripts/sessao-local-go.mjs --etapa=canario --registrar               # canario-sintetico: 2 ciclos naturais depois da volta (~30 min)
node scripts/sessao-local-go.mjs --etapa=vigia --registrar                 # vigia-pos-release: depois da tolerância de 20 min
```

Commite `docs/releases/evidence/` (provas e as leituras que o canário e o
vigia gravam). Validade: 24 h da captura.

### 10. Inventário e manifesto

Antes da captura: no painel da Railway, **Redeploy do `synthetic-monitor`**
(o deployment atual dele é `canRedeploy=false`, o que deixa
`ROLLBACK_TARGETS_NOT_ALL_EXECUTABLE` e um finding sem explicação).

```bash
node scripts/sessao-local-go.mjs --etapa=inventario           # captura com o SHA esperado = PRODUCAO; religa o manifesto
```

Troque `migrationPolicy.baseSha` do manifesto por M (a fase do manifesto
confere contra o deployment atual da API no inventário) e rode de novo:

```bash
pnpm release:manifest inventory-binding --write
```

Esperado: `blockerCodes: []` e `decision: PENDING_FINAL_GATES`. Se não, a
saída (`releaseScope`) diz linha por linha o que falta. Commite.

### 11. Program Truth

```bash
node scripts/sessao-local-go.mjs --etapa=program-truth        # reprojeta no HEAD; commite
```

### 12. Gate, segurança, preflight, verify e navegador (no mesmo sujeito)

```bash
node scripts/sessao-local-go.mjs --etapa=gate --commitar-atestacao   # ~45 min
pnpm security:local -- --todas
node scripts/sessao-local-go.mjs --etapa=preflight                   # preflight + verify (horas, Docker)
pnpm --filter @restaurant-os/menu build                              # com VITE_MAPBOX_PUBLIC_TOKEN
node scripts/check-menu-browser-quality.mjs --include-conditional-delivery --include-conditional-online-payment --include-conditional-public-link --report=artifacts/menu-browser-quality/w1.json
```

Se os três `--include-conditional-*` não puderem rodar juntos, rode um por
vez com relatórios separados; a promoção aceita até três.

### 13. Promover, assinar, versionar, conferir

Tudo dentro de 24 h da captura do passo 10.

```bash
node scripts/sessao-local-go.mjs --etapa=status-go            # zero pendências
node scripts/sessao-local-go.mjs --etapa=promover-go --principal=luiz@mawall --assinar=$HOME/.ssh/mawall_go_ed25519
git add docs/releases/evidence/go && git commit -m "release: GO W1 assinado pelo dono"
node scripts/sessao-local-go.mjs --etapa=gate --commitar-atestacao   # o commit do recibo também passa pelo gate
node scripts/sessao-local-go.mjs --etapa=verificar-go         # GO VERIFICADO
```

PR e merge: o recibo só mexe em `docs/`; nenhum serviço é reconstruído.

## O veredito esperado

`pnpm release:verify-go HEAD`:

```text
[release:verify-go] GO VERIFICADO em <sha>
  escopo W1; producao <M>; promovido em <data> por luiz@mawall (SHA256:...)
  riscos residuais aceitos: CODEQL_SEM_EQUIVALENTE_LOCAL, PROVENIENCIA_SEM_OIDC, ...
```

Data mais cedo possível: **13/10/2026**, se os passos 1 a 7 forem feitos entre
11 e 12/10 e os passos 8 a 13 no dia 13 (a captura do inventário abre uma
janela de 24 h, e o `release:verify` sozinho leva horas). Realista: 14/10.

## O que ainda pode travar, e o que fazer

| Risco | Sintoma | Saída |
| --- | --- | --- |
| `synthetic-monitor` continua `canRedeploy=false` depois do redeploy | `ROLLBACK_TARGETS_NOT_ALL_EXECUTABLE` e finding sem explicação | causa não conhecida (talvez o deployment ativo de um cron); se persistir, é uma decisão nova, com motivo — nenhum relaxamento foi feito aqui |
| `release:verify` nunca rodou nesta linha | uma das 46 fases reprova | corrigir e reatestar; é exatamente o que ela existe para pegar |
| CLS intermitente de `/app/billing` (0,1925, 1 em 12) | matriz de navegador do painel | repetir; investigar a causa |
| merge com mudança de schema ou lockfile antes do GO | `MIGRATION_ROLLBACK_SCHEMA_OR_DEPENDENCIES_CHANGED` | novo ensaio de convergência contra o alvo novo (`drill-migration-convergence-local.mjs`) e reancorar o alvo, como em 10/10 |
| o ensaio de rollback redeploya o SHA errado | convergência recusa (`OBSERVED_TARGET_MISMATCH`) | refazer o ensaio com o deployment `00403de6` |
| prova fora da janela | `observada a mais de N h da captura` | refazer a leitura e recapturar |
| algum finding novo no inventário | `RAILWAY_INVENTORY_AUTHENTICATED_PARTIAL` | só `DEPLOYMENT_SHA_DIVERGES` com entradas idênticas e volume com decisão têm explicação; o resto pede ação na Railway |
