# Restauração: preflight local de 22/09/2026

**Resultado: fixture PostgreSQL 18.6 real PASS; Docker/S3 e restauração de produção ainda não comprovados.**

O fallback portátil executou o teste real de snapshot, dump, restore e reconciliação
em 22/09/2026, das 05:50:01 às 05:50:23 UTC. O ciclo completo, incluindo criação e
limpeza do cluster, levou 22,025 segundos; o teste levou 4,313 segundos. Isso não é
RTO de produção. O relatório `restore-pg18-fixture-2026-09-22-pass.json` registra
1 teste real aprovado, 0 skip, porta própria 56222 e cleanup
`STOPPED_AND_REMOVED`, com ownership verificado. Seu SHA256 original é
`ce2d87af4a2b40ec74ac86f01b0ca3e0eeaabf28432897045310bf3c7a0dfe7d`.

O runtime veio do [ZIP da EDB indicado pelo PostgreSQL](https://www.postgresql.org/download/windows/),
[versão 18.6](https://www.enterprisedb.com/download-postgresql-binaries), URL final
`https://get.enterprisedb.com/postgresql/postgresql-18.6-4-windows-x64-binaries.zip`.
Foram baixados 382.815.572 bytes; SHA256 medido
`1df55002afe95b945d934c078b13e82c1603fa546731e511d068aa983b4ead28`.
O executável não possui assinatura Authenticode; o hash é medido localmente, não
uma assinatura validada do fornecedor. Apenas bin/lib/share foram extraídos,
sem instalar serviço ou modificar o PostgreSQL de outro trabalho.

O primeiro relatório portátil, `restore-pg18-fixture-2026-09-22.json`, é uma
tentativa **FAILED**, mantida como diagnóstico. No Windows, o servidor herdou um
pipe após a saída de `pg_ctl`, prendendo a espera por `close`. O cluster dessa
tentativa foi parado por caminho e ownership conferidos. O harness corrigido
aguarda `exit` somente no start de `pg_ctl` e fecha pipes no timeout; a segunda
tentativa passou. Nenhum relatório foi sobrescrito.

O ensaio foi preparado no worktree `checkout-publico-20260922/MaWall`, branch
`codex/checkout-publico-20260922`, base `74339ecb89581eb70e0adce96af77026038d2d7c`.
O relatório adjacente `restore-fixture-preflight-2026-09-22.json` contém os hashes
dos bytes do harness e de todas as fontes/fixtures de `services/db-backup`, o
horário, duração e resultado do processo. O CLI terminou com código 1,
`phase=docker`, `errorCode=PROCESS_TIMEOUT`, após limitar a consulta ao daemon
local a 12 segundos. Nenhum container foi criado, reutilizado ou removido.

O preflight Docker permaneceu BLOCKED. Docker Desktop possui processos abertos, mas a consulta não respondeu. O serviço
`com.docker.service` estava parado; isso é uma observação, não uma causa comprovada
do timeout. Uma tentativa autorizada de `Start-Service` foi recusada por falta de
acesso ao serviço; a CLI instalada não oferece `docker desktop start/status`.
Não houve elevação, reinicialização ou parada de serviços compartilhados. Não
foram encontrados `psql`, `pg_dump`, `pg_restore`, `age` ou `aws` no PATH, nem uma
instalação PostgreSQL nos diretórios usuais de Program Files, `.mawall-toolchain`
ou `C:\tools`. Isso não equivale a uma busca exaustiva em todo o disco.

## O que foi validado

- Node 22.23.2: 149 testes herméticos (126 do serviço, 12 dos wrappers e 11 do harness) passaram,
  sem testes ignorados.
- O novo harness tem testes comportamentais de recusa de daemon remoto,
  ambiente sem credenciais herdadas, colisão de nome, identidade de container,
  cleanup parcial, timeout e proteção contra sobrescrita de evidência. Eles
  usam adapters locais; não contam como execução PostgreSQL.
- As guardas existentes recusam origem na sessão de restore, nomes vivos,
  host não autorizado, banco não vazio e espaço insuficiente; o restore exige
  checksums e reconciliação de migrations, sentinelas e fingerprint financeira.

## Como executar a fixture quando o runtime estiver disponível

O caminho portátil usa um cluster novo sob TEMP e uma porta livre de loopback,
sem registrar serviço. Um arquivo com marcador aleatório protege a limpeza:

```powershell
& $node scripts/drill-restore-postgres-local.mjs `
  --postgres-bin C:\caminho\postgresql-18.6\pgsql\bin `
  --report artifacts/restore-pg18-<identificador-novo>.json
```

Ele exige PostgreSQL 18, registra os hashes dos binários e não acessa S3 ou age.

Na raiz `restaurant-os`, use Node 22.23.2. O harness exige previamente a imagem
do serviço e as imagens PostgreSQL 18/MinIO pelos digests fixados no script. Não
faz pull, build ou mudança no Docker automaticamente. Uma preparação explícita
da imagem do serviço é `docker build -t mawall-db-backup:drill -f
deploy/railway/db-backup/Dockerfile .`; os outros dois digests são os já usados no
runbook de backup. Nenhuma credencial R2/Railway é necessária para esta fixture.

```powershell
$node = 'C:\Users\Luiz\.mawall-toolchain\node-v22.23.2-win-x64\node.exe'
& $node --test scripts/tests/drill-restore-fixture.test.mjs
& $node scripts/drill-restore-fixture.mjs `
  --image mawall-db-backup:drill `
  --report artifacts/restore-fixture-<identificador-novo>.json
```

Crie antes o diretório do relatório e escolha um nome novo; um arquivo existente
é recusado **antes** de qualquer comando Docker. No Windows, o endpoint padrão é
o pipe local `dockerDesktopLinuxEngine`; o outro pipe local `docker_engine` pode
ser informado com `--docker-host`. Hosts TCP, remotos e contextos salvos não são
aceitos. No Linux o socket permitido é `/var/run/docker.sock`.

O harness cria nomes com UUID e registra IDs imutáveis. O PostgreSQL tem
`--network none`, sem portas publicadas; MinIO e runner compartilham apenas esse
namespace de rede. Dados PG/MinIO usam tmpfs; código e testes são montados somente
para leitura. Não existe aplicação, worker ou integração externa nesse ambiente.
Somente credenciais fictícias são passadas aos containers, e um diretório Docker
vazio impede carregar credenciais de registry e contextos do usuário.

Os testes reais fazem, em sequência, snapshot exportada com escrita concorrente
e o ciclo PostgreSQL → age → S3 local → decrypt → pg_restore → reconciliação.
Um PASS exige os dois testes executados, sem skip, saída 0 do container e cleanup
confirmado de cada recurso criado. Falha de ownership impede remoção e reprova o
ensaio. Nomes existentes nunca são removidos. Em interrupção externa forçada do
processo ou do sistema, recursos podem permanecer; qualquer recuperação manual
deve conferir os IDs e a label `com.mawall.restore-fixture` da execução.

## Limites e próxima prova operacional

A fixture tem schema reduzido e relógio sintético em parte dos testes. Ela pode
provar o ferramental e a reconciliação local, mas não o schema completo atual,
frescor do backup de produção, R2 vivo, RPO/RTO de produção ou smoke da aplicação.

A evidência histórica mais recente encontrada no repositório foi o restore de
02/09/2026 sobre o backup de 01/09: PostgreSQL 18.6, 430 métricas conciliadas,
80,33 segundos de restauração e 92 segundos fim a fim. O backup extraordinário
posterior de 02/09 teve apenas verificação de manifesto. Esses registros não
certificam a recuperação nem o frescor em 22/09.

O próximo ensaio com dados reais requer escopo confirmado: um único backup R2
somente leitura, chave age local, PostgreSQL 18 novo e isolado, comparação exata,
relatório preservado por bytes e descarte do claro e dos recursos próprios. Não
foi consultado Railway/R2, lida chave privada, baixado backup ou tocado banco de
produção nesta etapa. O script legado `drill-restore-local.ps1` não foi executado:
ele remove um container de nome fixo preexistente e consulta Railway diretamente.
