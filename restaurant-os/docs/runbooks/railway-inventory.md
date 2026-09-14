# Inventário Railway sanitizado

Este coletor é estritamente somente leitura. Ele consulta `status`, histórico de
deployments e variáveis da Railway, mas o artefato guarda apenas nomes de
variáveis. Valores literais, referências resolvidas e secrets nunca são
serializados nem incluídos em mensagens de erro.

## Pré-condições

- checkout autoritativo e toolchain do `package.json` (`Node 22.23.2` e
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
pnpm release:railway-inventory -- `
  --project=zoological-energy `
  --environment=production `
  --expected-deployment-sha=<SHA_COMPLETO> `
  --output=artifacts/railway-inventory/production-inventory.json
```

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
