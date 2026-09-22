# Backup restaurado, upgrade para 254 migrations e leitura pela API

O backup produtivo de **22/09/2026 às 06:15:51 UTC** foi restaurado em PostgreSQL
18.6 descartável, atualizado de **251 para 254 migrations** e utilizado pela API
real para servir um cardápio com **4 categorias e 8 itens**. Cada ID e preço-base
retornado foi reconciliado com o banco restaurado. Os **439 indicadores
financeiros** e as sentinelas de dados permaneceram iguais após o upgrade.

Resultado final: `RESTORE_UPGRADE_AND_ISOLATED_API_READ_SMOKE_VERIFIED`, limitado
à recuperação local e às leituras descritas abaixo.

## Evidência principal

| Artefato | Conteúdo |
| --- | --- |
| [Resumo final](restore-schema254-local-2026-09-22-175144-summary.json) | Origem, alvo, upgrade, resultado da aplicação e cleanup |
| [Restore profundo](restore-schema254-local-2026-09-22-175144-restore.json) | SHA-256 do ciphertext e do dump claro, decriptação, catálogo, sentinelas e fingerprint financeira |
| [API sobre a cópia recuperada](restore-schema254-local-2026-09-22-175144-app-attempt-1.json) | Isolamento, privilégios somente leitura e seis verificações HTTP |
| [Identidade da compilação](restore-api-read-smoke-build-2026-09-22.json) | SHA dos fontes, archives, contrato tenant, módulos críticos e digest de 835 arquivos JavaScript compilados |

O SHA-256 do relatório de restore é
`a17ac9f31c13a844417e2718f9c87278eb552e28fef2ee591c94e7171fcd24f6`.
O SHA-256 do relatório da aplicação é
`6e567608858e714db7866bb689d11bd61e39ac679901fcb4e2dcfffcb458deca`.

## Origem, schema e tempos medidos

- Backup: `00d5a3bf-89c5-491d-a796-d95243f8dc6b`, ciphertext de 203.782.113 bytes.
- Manifesto: SHA-256 `ba3215afb2a6ffb259939619e44d27dfe6deae7a638416810ef95c9055f9fd25`, idêntico à conferência somente leitura anterior.
- Schema contido no backup: 251 migrations, head `20260919170000_a_volta_tem_tracado_proprio`.
- Schema após `prisma migrate deploy`: 254 migrations, head `20260922121000_retention_personal_classes`.
- Migrations aplicadas: `20260915010000_product_media_upload`, `20260922120000_courier_observed_journey` e `20260922121000_retention_personal_classes`. Checksums dos registros das 251 migrations anteriores preservados.
- Fingerprint financeira antes/depois: `bbd3e9eb04648d3a74058331733101f6e5094e354c320bd7c1f186ddfb668e91`.
- RPO observado pelo motor: **11,60 horas**, idade do backup selecionado no começo do restore.
- RTO do motor de restore: **115,77 segundos**. Upgrade e reconciliação posterior: **3,80 segundos**.
- Execução final: **17:51:45.045–17:54:12.098 UTC**, incluindo preparação local, restore, upgrade, leitura HTTP e cleanup. O intervalo não inclui compilação, preparação do ferramental ou correção do harness.

Essas durações descrevem a máquina local e o backup escolhido. O RTO de desastre
Railway, com troca de banco, recuperação de serviços e retomada da operação, ainda
precisa de ensaio próprio. O backup original contém 251 migrations; esta prova
mostra sua recuperação e atualização até 254.

## Identidade e isolamento da aplicação

O código executado foi exportado com `git archive` do SHA publicado
`41105334d072e3f3671e5a11da38c18ed55b7c49` e compilado em diretório temporário,
sem trocar checkout ou criar worktree. O HEAD do trabalho paralelo no momento
da prova era `ff60d02508b82d7a13f953c3e8d1bf688fd9a113`; o smoke recupera a
versão publicada 411, enquanto a alteração de mapas tem validações próprias.

Foi utilizado o `bootstrapApi` e o `AppModule` reais. A adaptação do harness
restringe o bind a `127.0.0.1`. A aplicação recebeu ambiente construído por
allowlist, chaves aleatórias locais, `DB_SUITE_RUN_ID` para não carregar `.env`,
modo de jobs `off`, integrações e schedulers desabilitados. A role PostgreSQL da
API tinha somente `SELECT`, `default_transaction_read_only=on` e ausência de
privilégios de INSERT em `PaymentCharge` e UPDATE em `Order`, verificados por
consulta ao próprio PostgreSQL.

Antes de importar a aplicação, foram comprovados 11 bloqueios: TCP externo, TLS,
DNS externo, UDP, HTTP externo, HTTPS, HTTP/2, fetch externo, subprocessos,
worker threads e bind fora do loopback. O controle positivo abriu e fechou um
listener em `127.0.0.1`, inclusive com porta numérica textual. A resolução do
endereço literal de loopback foi respondida em memória, sem consulta DNS.
Durante o smoke final não houve tentativa bloqueada de egress da aplicação.

Essas barreiras operam no processo Node sobre código confiável. Não equivalem a
firewall do sistema operacional ou isolamento por container. O cliente Prisma
usa o adapter PostgreSQL em JavaScript, submetido à mesma barreira TCP. Nenhum
worker externo, chave de integração real ou telemetria de rede foi iniciado.

## Leituras verificadas

| Consulta | Resultado |
| --- | --- |
| Liveness | HTTP 200 |
| Readiness com jobs deliberadamente desligados | HTTP 503; banco `up`, jobs `off`, nenhum produtor ou consumidor |
| Cardápio publicado recuperado | HTTP 200; 4 categorias, 8 itens; IDs e preços reconciliados |
| Revalidação com ETag | HTTP 304 |
| Loja inexistente | HTTP 404 |
| Rota protegida sem autenticação | HTTP 401 |

O HTTP 503 da readiness é esperado nesse ambiente de isolamento: o banco está
acessível e os jobs foram desligados de propósito. A evidência não descreve uma
frota operacional de produção saudável. Nenhuma requisição POST foi executada
pela aplicação recuperada.

## Tentativas preservadas

As cinco execuções de restore usam o mesmo backup. Todas restauraram e
reconciliaram os dados e aplicaram as três migrations; as anteriores à execução
final documentam ajustes do harness:

- `173011`: o empacotamento temporário não continha o contrato tenant. O guard recusou o boot. O arquivo foi posteriormente exportado do mesmo SHA.
- `173847`: o probe de privilégios referenciava `Payment` em vez de `PaymentCharge`; falhou antes de iniciar a API.
- `174205`: a barreira local recusou a chamada de bind do bootstrap.
- `174523`: o bind foi restringido ao loopback e a resolução literal feita em memória. A API leu corretamente o cardápio; uma expectativa de ETag usando `fetch` impediu PASS completo. Um exemplo Express sem dados reais reproduziu `fetch` com HTTP 200 e `node:http` explícito com HTTP 304. O cliente do harness foi corrigido.
- `175144`: restore, upgrade e todas as leituras HTTP passaram com o cliente explícito.

Os JSONs anteriores permanecem anexados com seus resultados originais. Esses
ajustes não exigiram alteração do código da aplicação ou da configuração em
produção.

## Cleanup e limites restantes

Todos os clusters privados foram parados e removidos; dumps claros e
ciphertexts temporários foram apagados. O diretório temporário de compilação
contém somente código e dependências locais, sem dados restaurados. A chave age
preexistente permaneceu no local do operador; não foi copiada, publicada ou
enviada a um serviço. As credenciais de leitura existentes do watchdog ficaram
somente em memória; nenhum token novo foi criado ou serviço produtivo alterado.

Continuam fora desta prova: restauração de volume Railway, retomada de filas e
workers, recuperação das chaves produtivas, escrita financeira após desastre,
pagamento/estorno externo, navegação em dispositivos, rollback de tráfego e
atestado independente. A aprovação integral de BKP-01/release também depende
das demais exigências do runbook, incluindo as execuções automáticas distintas
e provas de alerta. Esta evidência fecha a recuperação local, atualização do
schema e leitura funcional da API que estavam sem demonstração.
