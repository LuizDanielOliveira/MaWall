# Inventário Railway sanitizado

Este coletor é estritamente somente leitura. Ele consulta `status`, histórico de
deployments e variáveis da Railway, mas o artefato guarda apenas nomes de
variáveis. Valores literais, referências resolvidas e secrets nunca são
serializados nem incluídos em mensagens de erro.

## Pré-condições

- checkout autoritativo e toolchain do `package.json` (`Node 22.23.3` e
  `pnpm 11.26.0`);
- Railway CLI autenticada no projeto correto;
- SHA completo que a produção deveria servir, obtido do release aprovado, não
  inferido do deployment mais recente;
- nenhuma execução manual de `railway variable list --json` em terminal ou log:
  esse comando inclui valores crus. Somente o coletor pode chamá-lo, pois faz a
  projeção em memória para nomes antes de produzir qualquer saída.

## Captura

No diretório `restaurant-os`:

```powershell
pnpm release:railway-inventory `
  --expected-deployment-sha=<SHA_COMPLETO> `
  --retained-volume=fb3de47d-ff31-4bad-8906-c2912a402935 `
  --output=artifacts/railway-inventory/production-inventory.json
```

Atualizado em 09/10/2026. O projeto é identificado pelo UUID
`e479532f-934b-48c4-a03b-e4fb52b685e2` (default de `--project`) e o ambiente
`production` pelo UUID `462e1f50-6a07-4673-8e63-d3251d91eb78`; o antigo
`--project=zoological-energy` não é mais o nome do projeto
(`Mawall Tecnology Sistems`) e não deve ser usado. O `--` depois do nome do
script não é necessário; o pnpm 11 o repassa e o coletor o ignora.

`--retained-volume` só existe enquanto o volume desanexado
`postgres-volume-gYAq` (`fb3de47d-ff31-4bad-8906-c2912a402935`) existir. Sem
ele, um volume sem dono derruba a captura com
`RAILWAY_INVENTORY_PROJECTION_INVALID` (foi o que aconteceu em 26/09). Depois de
o volume ser apagado, a flag precisa sair: um id declarado que não existe
derruba a captura com `RAILWAY_RETAINED_VOLUME_NOT_FOUND`.

O `repositoryHead` é o `HEAD` local. `--captured-at=<ISO_UTC>` existe apenas
para prender a mesma hora usada por uma captura ao vivo e deve ficar dentro de
cinco minutos do relógio da verificação; ele não permite republicar um snapshot
antigo como se fosse novo. Para escolher outro commit versionado, informe
`--repository-head=<SHA_COMPLETO>`. O manifesto candidato e todos os manifests Railway
são lidos diretamente dos blobs desse commit por `git show`; mudanças locais
não commitadas nunca entram silenciosamente no snapshot. O coletor recusa
gravar sobre um arquivo existente; `--replace` deve ser uma escolha explícita.
Artefatos só podem ser gravados sob `artifacts/railway-inventory/`.

O único outro destino permitido é
`docs/releases/rel-00-railway-inventory-2026-08-20.json`. Ele nunca é alterado
por `--replace`: exige `--replace-versioned`, depois da revisão do schema e do
binding no mesmo commit. `package.json`, caminhos com traversal e diretórios
irmãos que diferem somente por maiúsculas/minúsculas são recusados. Antes e
depois da escrita, todos os componentes físicos também são verificados;
symlinks, junctions e outros redirecionamentos para fora do projeto abortam a
captura.

Os defaults de proveniência são o repositório `LuizDanielOliveira/MaWall`, a
branch `main` e o root directory `/restaurant-os`. Uma captura de outro alvo
precisa declará-lo com `--expected-repository`, `--expected-branch` e
`--expected-root-directory`; divergências ao vivo continuam gerando findings.

Sem `--output`, o JSON sanitizado vai para stdout. Nunca redirecione stderr da
Railway: o coletor já substitui falhas por códigos sem conteúdo cru.

## Contrato do snapshot

O schema v2 contém:

- IDs e nomes de projeto, ambiente, serviço e instância;
- deployment ativo e deployment bem-sucedido anterior, com timestamps ISO;
  a API GraphQL autenticada fornece `canRedeploy`/`canRollback`, o artefato
  projeta `canRedeploy`, e o anterior deve ser estritamente mais antigo;
- tentativa mais recente separada do deployment que continua servindo tráfego;
- repositório, branch, root directory e config path;
- status, réplicas, regiões, plano, runtime, health, restart, overlap, drain e
  cron;
- domínios públicos/customizados e volumes/mounts;
- nomes de variáveis, nomes obrigatórios e nomes ausentes, sempre com
  `valuesPersisted: false`;
- fingerprint do manifesto versionado, fingerprint do manifesto declarado e
  diffs do arquivo e dos campos operacionais efetivamente aplicados, sempre por
  caminho/classificação e sem serializar os valores divergentes;
- serviços gerenciados/orfãos, sem adivinhar qual PostgreSQL é autoritativo;
- autoridades PostgreSQL e Redis únicas, com IDs, deployment bem-sucedido,
  runtime, réplicas e volume `READY` não pendente de exclusão;
- findings ordenados e estado `AUTHENTICATED_PARTIAL` ou
  `AUTHENTICATED_COMPLETE`.

Os consumidores de release aceitam somente esse schema v2. O binding calcula o
SHA-256 dos bytes UTF-8 exatos, reabre o JSON e exige que eles sejam exatamente
a serialização canônica do objeto validado. BOM, whitespace adicional, chave
duplicada, campo oculto, reformatar, trocar um campo ou fornecer o antigo schema
v1 falham mesmo quando o hash declarado foi recalculado.

O verificador recalcula ainda o fingerprint de cada manifesto Railway a partir
dos blobs do `candidateSha`, usando a mesma normalização do coletor (inclusive a
remoção de `$schema`). Um `repositoryHead` ancestral só continua válido quando
todos esses fingerprints permanecem semanticamente idênticos. IDs de serviço,
instância e deployment também são globais entre serviços canônicos e de
plataforma; apenas `latestAttempt` e `currentDeployment` do mesmo serviço podem
projetar o mesmo deployment.

`currentDeployment` só é um alvo de rollback quando o inventário foi capturado
**antes** da promoção: `canRedeploy` precisa ser `true`, o status precisa ser
executável, `createdAt` precisa anteceder `capturedAt` e o SHA precisa diferir do
SHA candidato. `previousSuccessfulDeployment` não substitui automaticamente um
`currentDeployment` inválido; mudar o alvo exige reconciliar e revisar o
manifesto candidato. O Redpanda preserva `RETAIN` com `targetRef: null`: ele deve
estar presente e estável, com runtime material e exatamente um volume `READY` em
`/var/lib/redpanda/data`, sem executar um deployment de rollback.

O catálogo de nomes obrigatórios é por serviço e inclui dependências reais de
API, workers, consumer, backup, watchdog, synthetic, menu e web. Variáveis
injetadas pela própria Railway, como o SHA do deployment e o mount do volume,
não são tratadas como secret configurável: a primeira é provada pelo deployment
e a segunda pelo volume/mount estruturado. Nenhum valor dessas variáveis entra
no artefato.

Serviços contínuos exigem exatamente um deployment ativo bruto e a quantidade
de instâncias `RUNNING` deve coincidir com as réplicas; instâncias históricas
`REMOVED` são permitidas. Cron jobs usam o schedule canônico do manifesto e
podem estar idle com a última instância `EXITED`, mas nunca sem evidência de
execução. PostgreSQL/Redis são autoridades de plataforma sem SHA Git e por isso
usam identidade, deployment `SUCCESS`, runtime, instância `RUNNING` e volume,
sem fingir uma proveniência de repositório.

O inventário de produção só permanece fresco por 24 horas, com tolerância de
cinco minutos para clock skew futuro. O inventário `staging-before` usado no
ensaio tem janela mais curta de uma hora e deve anteceder o início do ensaio.

O mapeamento considera a união das correspondências pelo `configFile`
versionado e pelo nome canônico. Nome é o fallback para serviço ainda sem
deployment, mas duas identidades distintas na união fazem a captura falhar; o
coletor nunca escolhe silenciosamente.

## Interpretação fail-closed

`AUTHENTICATED_COMPLETE` significa somente que o inventário estrutural não
encontrou lacuna. Não prova release, health, schema, fila, restore ou jornada de
usuário. Para fechar P1.2 ainda é obrigatório:

1. resolver cada finding sem apagar evidência;
2. convergir os processos exigidos ao SHA/config/schema aprovados;
3. consultar `version`, `fleet` e `ready` protegidos;
4. retirar deliberadamente um consumer obrigatório e provar que readiness cai;
5. restaurar o consumer, esperar convergência e repetir a captura;
6. prender os bytes finais ao release manifest e ao evidence pack.

Não sobrescreva o inventário canônico de release até o binding correspondente
aceitar e validar o schema v2 no mesmo commit.

## Sequência do dono para um inventário novo (09/10/2026)

O inventário versionado (`docs/releases/rel-00-railway-inventory-2026-08-20.json`;
o nome do arquivo é fixo) foi capturado em 23/09 no SHA `6d720b20`, com 9
findings; a leitura de 26/09 (11 findings) ficou só como evidência. Em 09/10
o preflight e o verify do candidato (`c57769e2` e, depois do registro das
exceções da Loja App v5, `1c68e107`) param na fase
`versioned-candidate-manifest` com os mesmos 18 problemas, resolvidos só por
uma captura nova: inventário vencido (24 h); `railway.json` de sete serviços
mudou desde a captura; e, nos cinco serviços de backend, o catálogo de
variáveis ganhou `PUBLIC_CUSTOMER_LOGIN`, `PUBLIC_CUSTOMER_PASSWORD_LOGIN` e
`PUBLIC_TABLE` (Loja App v5), que o inventário antigo não lista
(`docs/releases/evidence/release-preflight-verify-2026-10-09.md`).

Pré-condições: Railway CLI autenticada (`railway whoami`), checkout limpo no
SHA da release, Node 22.23.3 e pnpm 11.26.0. Nunca rode
`railway variable list --json` à mão: imprime valores crus.

1. Publique o SHA da release em TODOS os serviços que vão entrar no
   inventário (os que não mudaram de arquivo ficam em SHAs antigos pelo
   `watchPatterns` e voltam como `DEPLOYMENT_SHA_DIVERGES`): na Railway,
   serviço → Deployments → deploy do commit da release, para `web` (MaWall),
   `menu` (storefront), `db-backup` (mawall-backup), `db-backup-watchdog` e
   `synthetic-monitor`. `redpanda` (restaurant-os-kafka) tem estratégia
   `RETAIN`: só redeploy em janela de manutenção; sem isso o finding dele
   continua e o inventário fica `AUTHENTICATED_PARTIAL`.
2. Decida o volume desanexado (próxima seção) antes de capturar.
3. Capture, no diretório `restaurant-os`:

   ```bash
   pnpm release:railway-inventory \
     --expected-deployment-sha=<SHA_DA_RELEASE> \
     [--retained-volume=fb3de47d-ff31-4bad-8906-c2912a402935] \
     --output=docs/releases/rel-00-railway-inventory-2026-08-20.json \
     --replace-versioned
   cp docs/releases/rel-00-railway-inventory-2026-08-20.json \
     docs/releases/evidence/railway-inventory-<sha8>-<AAAA-MM-DD>.json
   ```

   (`--retained-volume` só se o volume ainda existir.)

4. Religue o manifesto aos bytes novos pela regra do gate (nada à mão):

   ```bash
   pnpm release:manifest inventory-binding           # confere; sai 1 se defasado
   pnpm release:manifest inventory-binding --write   # grava sha256, estado e bloqueios derivados
   pnpm release:manifest schema-actual               # confere o schemaActual (296)
   ```

   Se o modo `inventory-binding` responder `INVENTORY_BINDING_INVALID`, a
   lista impressa diz o que falta no inventário (por exemplo, variável do
   catálogo ausente num serviço); não grave nada até ela sumir.

5. Commit, e então rode o preflight; o que ainda para depois do inventário
   está no fim desta seção:

   ```bash
   pnpm release:preflight --candidate-sha=<SHA> --candidate-branch=main
   ```

### Fechar cada finding da leitura de 26/09 (`railway-inventory-76f89a87-2026-09-26.json`)

| Finding                                | Serviço                                                     | Como fecha                                                                                                                                                    |
| -------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DEPLOYMENT_SHA_DIVERGES`              | db-backup, db-backup-watchdog, menu, synthetic-monitor, web | passo 1: deploy do SHA da release em cada um                                                                                                                  |
| `DEPLOYMENT_SHA_DIVERGES`              | redpanda                                                    | redeploy em janela de manutenção, ou fica como finding conhecido (estratégia `RETAIN`; o inventário segue parcial)                                            |
| `ROLLBACK_DEPLOYMENT_UNPROVEN`         | db-backup, db-backup-watchdog                               | o deploy do passo 1 cria um deployment atual; o de `4a38744e` passa a ser o anterior bem-sucedido                                                             |
| `CURRENT_DEPLOYMENT_NOT_REDEPLOYABLE`  | synthetic-monitor                                           | deploy novo no passo 1; se a Railway seguir devolvendo `canRedeploy: false` para o deployment novo, registre como propriedade do serviço e mantenha o finding |
| `ROLLBACK_DEPLOYMENT_NOT_REDEPLOYABLE` | synthetic-monitor                                           | o anterior (`7c892f88`) está `REMOVED`; com o deploy do passo 1 o anterior passa a ser `61bbf814` — mesma ressalva da linha de cima                           |
| `VOLUME_RETAINED_WITHOUT_OWNER`        | platform (`postgres-volume-gYAq`)                           | apagar o volume, ou justificativa escrita (próxima seção)                                                                                                     |

### Volume desanexado `postgres-volume-gYAq`

Fatos lidos em 26/09: id `fb3de47d-ff31-4bad-8906-c2912a402935`, sem serviço,
136 MB usados de 5.000 MB, `READY`, não é o volume do Postgres ativo
(`postgres-volume`, 3.832 MB) nem backup. O commit `99f1e225` (20/08) registra
que o dono decidiu guardá-lo "para o futuro" (era do antigo `Postgres-GuDM`);
o plano de recuperação de 23/09 manda preservá-lo até decisão específica, e o
relato de 26/09 pede apagar ou justificar por escrito. Nenhuma das duas coisas
foi feita; a decisão é do dono.

- **Apagar:** confirme na Railway (projeto → Volumes, ou `railway status`) que
  o volume não está montado em serviço nenhum; se quiser guardar o conteúdo,
  monte-o num Postgres temporário em ambiente separado, faça `pg_dumpall` e
  guarde o dump cifrado fora da Railway; então apague pelo painel (volume →
  Settings → Delete; a CLI 5.29.0 tem `railway volume`, confira a sintaxe com
  `railway volume --help`). Depois, capture SEM `--retained-volume`.
- **Manter:** escreva a justificativa (finalidade, dono, prazo de revisão) num
  arquivo em `docs/releases/` e continue capturando COM `--retained-volume`;
  o finding `VOLUME_RETAINED_WITHOUT_OWNER` permanece e o inventário fica
  `AUTHENTICATED_PARTIAL`.

### O que ainda para depois do inventário

O inventário novo fecha a parte de inventário da fase
`versioned-candidate-manifest`, mas não tudo:

1. **Convergência de migrations (ainda na fase 4).** O alvo de rollback
   revisado do manifesto (`migrationPolicy.rollbackTargetSha` = `6d720b20`,
   schema 256) não tem mais o schema do candidato (296), e
   `verifyMigrationConvergence` recusa com
   `MIGRATION_ROLLBACK_SCHEMA_OR_DEPENDENCIES_CHANGED`. Trocar o alvo é
   decisão do dono e exige constantes de convergência novas
   (`scripts/lib/migration-convergence.mjs`) e uma prova de coexistência nova.
2. **Política de migrations (fase 5).** Na janela `1dcb53ba..<SHA>`, sem
   convergência: 21 findings em 14 migrations — os 20 históricos e o
   `drop-index` de 25/09, todos sem decisão. As três escritas de dados da Loja
   App v5 foram registradas em 09/10/2026 por aprovação do dono
   (`docs/releases/evidence/migration-loja-v5-review-2026-10-09.md`).

## Alinhar as capacidades nos cinco serviços

Leitura de 26/09 (`docs/releases/evidence/owner-reports-2026-09-26-sessao-local.md`,
A6): `PUBLIC_DELIVERY`, `PUBLIC_ADDRESS_MAP`, `PUBLIC_CARD_ONLINE` e
`PUBLIC_PIX_ONLINE` em `true` na API e `false` nos quatro workers. O valor
decidido é `true` nas quatro (delivery público 27/08, Pix 18/08 e 25/08, cartão
26/08; ver `docs/releases/evidence/capacidades-publicas-divergencia-frota-2026-10-09.md`).
A API já está certa; mudam só os workers.

Antes de mudar, confira em CADA worker abaixo que `PUBLIC_STOREFRONT=true`,
`PUBLIC_STORE_ENABLED=true` e `DELIVERY_ENABLED=true` (sem as três o pré-deploy
recusa com `PUBLIC_DELIVERY_DEPENDENCY_REQUIRED` ou
`PUBLIC_STOREFRONT_LEGACY_GATE_REQUIRED` e o worker fica no deployment antigo),
e que `PUBLIC_CUSTOMER_LOGIN`, `PUBLIC_CUSTOMER_PASSWORD_LOGIN` e `PUBLIC_TABLE`
existem (valor `false`).

| Serviço Railway                  | Variável                                                                           | Valor novo |
| -------------------------------- | ---------------------------------------------------------------------------------- | ---------- |
| `restaurant-os-worker`           | `PUBLIC_DELIVERY`, `PUBLIC_ADDRESS_MAP`, `PUBLIC_CARD_ONLINE`, `PUBLIC_PIX_ONLINE` | `true`     |
| `restaurant-os-worker-analytics` | as mesmas quatro                                                                   | `true`     |
| `restaurant-os-worker-outbound`  | as mesmas quatro                                                                   | `true`     |
| `restaurant-os-kafka-consumer`   | as mesmas quatro                                                                   | `true`     |
| `intelligent-charm` (API)        | nenhuma                                                                            | —          |

As quatro de cada serviço entram na MESMA alteração (painel → serviço →
Variables → editar → Deploy): `PUBLIC_ADDRESS_MAP=true` sem
`PUBLIC_DELIVERY=true` é recusado pelo pré-deploy. Variável trocada sem deploy
fica no contêiner velho.

`COURIER_LINK` está `true` nos cinco e assim fica: o dono decidiu em
09/10/2026 manter o portal do entregador ligado
(`docs/releases/courier-link-decisao-do-dono-2026-10-09.md`), e o perfil beta
passou a declarar `"true"`, com `false` como freio. Nenhuma troca na Railway;
só confira que `DELIVERY_ENABLED=true` também está nos cinco.

Fecha quando, com o release que contém a checagem de frota (`c57769e2` ou
posterior) publicado, a leitura protegida mostrar a frota coerente:

```bash
curl -sS -H "Authorization: Bearer $METRICS_TOKEN" \
  "<ORIGEM_DA_API>/api/health/fleet" | jq '{ok, capabilityDrift, problems}'
```

`capabilityDrift` vazio e nenhum problema `capability-drift`. Enquanto houver
divergência, a rota responde 503 e o vigia externo avisa "discorda sobre quais
recursos estão ligados". Por isso, alinhe os workers na mesma janela em que
publicar `c57769e2` ou posterior: publicado com os workers ainda em `false`, o
aviso dispara até a troca. A checagem compara todas as capacidades do catálogo
e `PUBLIC_STORE_ENABLED`; qualquer outra diferença entre os cinco (por exemplo
`DELIVERY_ENABLED`) aparece do mesmo jeito.
