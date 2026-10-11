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
derruba a captura com `RAILWAY_RETAINED_VOLUME_NOT_FOUND`. O dono decidiu em
11/10/2026 copiar e apagar este volume (passos na seção "Volume desanexado"
abaixo); a captura que vale para o GO é a de depois, sem a flag, e a etapa
`inventario` do roteiro recusa a flag com o id dele.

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
(`docs/releases/evidence/release-preflight-verify-2026-10-09.md`). Em 10/10, em
`d5e8f2c6` (alvo de rollback e base da política em `d7063263`), param no mesmo
ponto com esses 18 e mais 2 da trava da base, que também só a captura nova
resolve (`docs/releases/evidence/release-preflight-verify-2026-10-10.md`).

Pré-condições: Railway CLI autenticada (`railway whoami`), checkout limpo no
SHA do candidato, Node 22.23.3 e pnpm 11.26.0. Nunca rode
`railway variable list --json` à mão: imprime valores crus.

**A coleta é ANTES de promover o candidato.** Desde 10/10/2026 o gate exige
que `migrationPolicy.baseSha` e `migrationPolicy.rollbackTargetSha` (os dois
`d706326356b77591fa6f98be336cec7a7c2583ff`, o SHA que a produção serve desde
04/10) sejam o deployment atual `SUCCESS` da API — e, para o alvo de rollback,
também do kafka-consumer — no inventário vinculado. Um inventário capturado
depois de publicar o candidato reprova a fase 4.

1. Rode as duas verificações nomeadas de produção abaixo e guarde o resultado
   com data em `docs/releases/evidence/` (o gate não alcança a produção; elas
   não são suposição, são leitura):
   - **`CHECK-PROD-API-IDENTITY`** — o código que a API serve:

     ```bash
     curl -sS -H "Authorization: Bearer $METRICS_TOKEN" \
       https://intelligent-charm-production-277c.up.railway.app/api/health/version \
       | jq '{commit, migrationHead, schemaFingerprint}'
     ```

     Esperado: os valores de `PRODUCAO` em `scripts/sessao-local-go.mjs`. Na
     leitura de 10/10/2026: `commit`
     `51edf937fc3ef7bb50b05825ec472b9d32baf768`, `migrationHead`
     `20261010120000_ia_acoes_confirmadas_no_chat`, `schemaFingerprint`
     `sha256:798d1f8f9c824760`
     (`docs/releases/evidence/producao-identidade-ledger-2026-10-10.md`). Até
     essa leitura este runbook supunha `d7063263`, de 04/10. Isto é a
     identidade do build, não o banco.

   - **`CHECK-PROD-LEDGER`** — o que o banco de produção aplicou. Abra uma
     sessão somente leitura (`railway connect Postgres`, que não imprime a URL)
     e rode:

     ```sql
     SELECT count(*) AS aplicadas, max(migration_name) AS head
       FROM "_prisma_migrations"
      WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL;
     SELECT count(*) FILTER (WHERE finished_at IS NULL AND rolled_back_at IS NULL)
              AS falhadas_sem_resolucao,
            count(DISTINCT migration_name)
              - count(DISTINCT migration_name)
                  FILTER (WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL)
              AS nomes_sem_aplicacao,
            count(*) FILTER (WHERE rolled_back_at IS NOT NULL) AS revertidas_historico
       FROM "_prisma_migrations";
     ```

     Esperado, na leitura de 10/10/2026: `298` e
     `20261010120000_ia_acoes_confirmadas_no_chat`; `0` falhadas sem
     resolução e `0` nomes sem aplicação. Qualquer outro número: PARE — a
     base e o alvo de rollback não descrevem a produção. As linhas revertidas
     são histórico e não reprovam: a produção tem duas, de julho e agosto de
     2026, reaplicadas com sucesso (a primeira versão desta checagem as
     contava como pendência e nunca passaria).

2. Decida o volume desanexado (subseção abaixo) antes de capturar.
3. Capture, no diretório `restaurant-os`, com o SHA que a produção serve:

   ```bash
   pnpm release:railway-inventory \
     --expected-deployment-sha=d706326356b77591fa6f98be336cec7a7c2583ff \
     [--retained-volume=fb3de47d-ff31-4bad-8906-c2912a402935] \
     --output=docs/releases/rel-00-railway-inventory-2026-08-20.json \
     --replace-versioned
   cp docs/releases/rel-00-railway-inventory-2026-08-20.json \
     docs/releases/evidence/railway-inventory-d7063263-<AAAA-MM-DD>.json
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

5. Commit, e então rode o preflight:

   ```bash
   pnpm release:preflight --candidate-sha=<SHA> --candidate-branch=main
   ```

   Com o inventário válido, a fase 4 confere a base e a convergência com
   `d7063263`, e a fase 5 julga a janela `d7063263..<SHA>` (0 migrations neste
   candidato). A próxima parada conhecida é `program-truth` (projeção de
   29/09 vencida; o dono a regenera).

6. Para o inventário chegar a `AUTHENTICATED_COMPLETE` (o que tira o bloqueio
   `RAILWAY_INVENTORY_AUTHENTICATED_PARTIAL` da promoção, mas não é exigido
   pela fase 4), os serviços que o `watchPatterns` deixou para trás precisam
   servir `d7063263` também: `db-backup` (mawall-backup),
   `db-backup-watchdog` e `synthetic-monitor` (serviço → Deployments → deploy
   do commit `d7063263`). Isso publica neles o código desse commit; decida
   antes. `redpanda` (restaurant-os-kafka) tem estratégia `RETAIN`: só em
   janela de manutenção. Depois, repita os passos 3 e 4.

### Fechar cada finding da leitura de 26/09 (`railway-inventory-76f89a87-2026-09-26.json`)

| Finding                                | Serviço                                                     | Como fecha                                                                                                                                                    |
| -------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DEPLOYMENT_SHA_DIVERGES`              | db-backup, db-backup-watchdog, menu, synthetic-monitor, web | passo 6: deploy de `d7063263` nos que ainda não o servem (painel e loja já serviam em 04/10)                                                                  |
| `DEPLOYMENT_SHA_DIVERGES`              | redpanda                                                    | redeploy em janela de manutenção, ou fica como finding conhecido (estratégia `RETAIN`; o inventário segue parcial)                                            |
| `ROLLBACK_DEPLOYMENT_UNPROVEN`         | db-backup, db-backup-watchdog                               | o deploy do passo 6 cria um deployment atual; o de `4a38744e` passa a ser o anterior bem-sucedido                                                             |
| `CURRENT_DEPLOYMENT_NOT_REDEPLOYABLE`  | synthetic-monitor                                           | deploy novo no passo 6; se a Railway seguir devolvendo `canRedeploy: false` para o deployment novo, registre como propriedade do serviço e mantenha o finding |
| `ROLLBACK_DEPLOYMENT_NOT_REDEPLOYABLE` | synthetic-monitor                                           | o anterior (`7c892f88`) está `REMOVED`; com o deploy do passo 6 o anterior passa a ser `61bbf814` — mesma ressalva da linha de cima                           |
| `VOLUME_RETAINED_WITHOUT_OWNER`        | platform (`postgres-volume-gYAq`)                           | apagar o volume, ou justificativa escrita (próxima seção)                                                                                                     |

### Volume desanexado `postgres-volume-gYAq`

Fatos lidos em 26/09: id `fb3de47d-ff31-4bad-8906-c2912a402935`, sem serviço,
136 MB usados de 5.000 MB, `READY`, não é o volume do Postgres ativo
(`postgres-volume`, 3.832 MB) nem backup. O commit `99f1e225` (20/08) registra
que o dono decidiu guardá-lo "para o futuro" (era do antigo `Postgres-GuDM`);
o plano de recuperação de 23/09 manda preservá-lo até decisão específica, e o
relato de 26/09 pede apagar ou justificar por escrito.

**Decisão do dono de 11/10/2026: "Cópia e apagar".** A sessão local faz um
dump cifrado fora da Railway; o dono apaga o volume no painel; o inventário
passa a ser capturado SEM `--retained-volume`. O roteiro
(`scripts/sessao-local-go.mjs`) guia e confere: `volume-copia` faz e confere
a cópia, `volume-desanexado` confere o recibo antes e diz o que provar
depois, e `inventario` recusa `--volume-retido` com o id deste volume.
Apagar continua manual. Não capture inventário entre os passos 1 e 9: o
serviço temporário apareceria nele.

0. **Na sua máquina:** instale o `age` e gere uma chave só para cópias, fora
   do repositório (a linha `# public key: age1...` é o destinatário; pode
   também ser a sua chave pública `ssh-ed25519`). Guarde a identidade num
   segundo lugar: sem ela a cópia não abre.

   ```bash
   mkdir -p ~/.config/mawall
   age-keygen -o ~/.config/mawall/copias.age
   ```

1. **Railway (projeto `Mawall Tecnology Sistems`, ambiente `production`):**
   `+ New` → `Empty Service`, nome `copia-volume-gyaq`; em Settings → Source,
   imagem Docker `alpine:3.20` com Start Command `sleep infinity`. Sem
   variável nenhuma de produção.
2. **Anexe o volume** `postgres-volume-gYAq` (`fb3de47d-…`) a esse serviço,
   mount path `/var/lib/postgresql/data` (no canvas, arraste o volume até o
   serviço, ou volume → Settings). Se a Railway não deixar anexar um volume
   desanexado, pare aqui e registre: a cópia não sai por este caminho, e a
   decisão volta para você (apagar sem cópia, ou suporte da Railway).
3. **Descubra a versão e o diretório** (o template da Railway usa o
   subdiretório `pgdata`; se o `PG_VERSION` estiver direto em `data`, é ele):

   ```bash
   railway ssh --service copia-volume-gyaq
   ls /var/lib/postgresql/data
   cat /var/lib/postgresql/data/pgdata/PG_VERSION
   ```

4. **Suba o Postgres sobre o volume:** troque a imagem para `postgres:<versão>`
   (a do `PG_VERSION`), apague o Start Command e crie a variável `PGDATA` com o
   diretório do `PG_VERSION`. O log precisa dizer que o diretório já tem banco
   ("Skipping initialization") e "ready to accept connections"; se ele
   inicializar um banco novo, o `PGDATA` está errado: pare e corrija.
5. **Senha nova** (a do `Postgres-GuDM` antigo não existe mais). Se o socket
   local pedir senha, pare: o `pg_hba.conf` do volume não é o do template, e o
   caminho é outro.

   ```bash
   railway ssh --service copia-volume-gyaq
   su postgres -c "psql -c '\password postgres'"
   ```

6. **TCP Proxy:** Settings → Networking → TCP Proxy na porta 5432. A URL fica
   no SEU terminal, nunca no chat nem num arquivo:

   ```bash
   export VOLUME_COPIA_DATABASE_URL='postgresql://postgres:<senha nova>@<host do proxy>:<porta>/postgres'
   ```

7. **Cópia.** A etapa lê pela sessão somente leitura, passa `pg_dumpall` (sem
   as senhas dos papéis) por `gzip` e `age` sem gravar o texto em disco, grava
   a cópia em `~/mawall-copias/`, decifra com a sua identidade para conferir e
   só então grava o recibo (sem segredo: tamanhos, sha256, bancos,
   destinatário) em `docs/releases/evidence/`. Cópia incompleta é apagada e
   nada é registrado. Copie o `.age` para um segundo lugar fora da Railway e
   commite o recibo.

   ```bash
   node scripts/sessao-local-go.mjs --etapa=volume-copia \
     --destinatario=age1... \
     --identidade=$HOME/.config/mawall/copias.age \
     --registrar
   ```

8. **Confira antes de apagar** (precisa responder "copia conferida"):

   ```bash
   node scripts/sessao-local-go.mjs --etapa=volume-desanexado
   ```

9. **Apague no painel** o serviço `copia-volume-gyaq` (com o TCP Proxy) e o
   volume `postgres-volume-gYAq` (volume → Settings → Delete; se a Railway
   oferecer apagar o volume junto com o serviço, é o mesmo volume). Depois:

   ```bash
   node scripts/sessao-local-go.mjs --etapa=volume-desanexado --apagado
   ```

10. **Prove:** `--etapa=inventario` SEM `--volume-retido`. Se o volume ainda
    existir, a captura recusa com `RAILWAY_INVENTORY_PROJECTION_INVALID`; se
    passar, o finding `VOLUME_RETAINED_WITHOUT_OWNER` sumiu.

### Base e alvo de rollback (10/10/2026)

A convergência com o alvo antigo (`6d720b20`, schema 256) recusava com
`MIGRATION_ROLLBACK_SCHEMA_OR_DEPENDENCIES_CHANGED`, e a política tinha 21
findings em migrations que a produção já aplicou. Os dois foram fechados sem
registrar exceção: alvo de rollback e base passaram a `d7063263`, com prova de
convergência nova
(`docs/releases/evidence/migration-convergence-d7063263-2026-10-10.md`) e a
base amarrada ao inventário pela fase 4. O raciocínio está em
`docs/releases/evidence/migration-loja-v5-review-2026-10-09.md` ("Base da
política e alvo de rollback"). Se a produção mudar de SHA antes da coleta, a
base, o alvo, as constantes de convergência e a prova precisam acompanhar.

Foi o que aconteceu no mesmo dia: a `main` publicou duas migrations da
Sinapse e, à noite, as correções de dependência (#427). Base e alvo passaram a
`00403de6`, o SHA lido em produção às 21:25 UTC, com prova nova
(`docs/releases/evidence/migration-convergence-00403de6-2026-10-10.md`). Onde
este runbook cita `d7063263` como o SHA da coleta, leia o valor de `PRODUCAO`
em `scripts/sessao-local-go.mjs`.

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
