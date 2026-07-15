# Broker Kafka da Onda 3 no Railway

## Limite de confiabilidade

O primeiro broker e um Redpanda **single-node** destinado ao piloto controlado.
Ele usa disco persistente, fsync, TLS, SASL SCRAM-SHA-512, ACLs e topicos
precriados, mas uma unica instancia e um unico volume nao oferecem alta
disponibilidade. Falha de regiao, host ou volume pode interromper a fila. Antes
de classificar a plataforma como HA, migre para tres brokers em zonas distintas
ou para um Kafka/Redpanda gerenciado com replicacao tres.

O container nao usa `--mode dev-container` nem `--unsafe-bypass-fsync`. Redpanda
e BusyBox estao fixados por tag e digest OCI. O PID 1 inicia como root somente
para validar, criar e atribuir o volume fixo do Railway; em seguida reexecuta
como uid/gid 101, sem capabilities e com `no-new-privileges`. A Admin API e o
RPC permanecem somente em `127.0.0.1`. O Railway enxerga apenas um health
server sem dados administrativos em `PORT=8080`.

## Servico e volume

Crie o servico com estes valores:

| Campo              | Valor                                                 |
| ------------------ | ----------------------------------------------------- |
| Nome               | `restaurant-os-kafka`                                 |
| Root Directory     | `/restaurant-os`                                      |
| Custom Config File | `/restaurant-os/deploy/railway/redpanda/railway.json` |
| Dominio publico    | desabilitado                                          |
| Volume             | um volume persistente exclusivo                       |
| Mount path         | `/var/lib/redpanda/data`                              |
| Tamanho inicial    | 5 GB no plano atual; 20 GB apos upgrade               |
| Limite inicial     | 2 vCPU e 4 GB de RAM                                  |

O manifesto exige exatamente o mount `/var/lib/redpanda/data`, fixa uma unica
replica e `overlapSeconds=0`. O entrypoint tambem recusa iniciar sem esse mount.
Duas instancias nunca podem montar e escrever no mesmo volume simultaneamente.
Alertas de uso e volumes acima de 5 GB dependem do plano Pro; apos o upgrade,
redimensione para 20 GB e configure alerta antes de 70%.
Para o limite acima, use `REDPANDA_SMP=2`, `REDPANDA_MEMORY_MB=3072` e
`REDPANDA_RESERVE_MEMORY_MB=512`. Reduza somente depois de medir CPU, memoria,
latencia de fsync e lag.

O DNS anunciado deve ser exatamente
`restaurant-os-kafka.railway.internal:9092`. Nao crie TCP proxy nem dominio
publico para Kafka ou para a Admin API.

## Identidades e segredos

Use duas identidades distintas:

- `broker_admin_v1`: bootstrap/superuser, disponivel somente no servico broker;
- `restaurant-os-app-v1`: usuario sem privilegio administrativo, compartilhado
  por API, outbound worker e consumer durante o primeiro piloto.

Gere as duas senhas com 32 bytes CSPRNG ou mais. Nao as imprima, nao use linha
de comando e nao salve em arquivo do repositorio. Guarde o bootstrap em cofre
externo antes da injecao. No Railway:

- `RP_BOOTSTRAP_USER=broker_admin_v1:<segredo>:SCRAM-SHA-512` e service-only;
- `REDPANDA_APP_USERNAME` referencia a shared variable
  `KAFKA_SASL_USERNAME=restaurant-os-app-v1`;
- `REDPANDA_APP_PASSWORD` referencia a shared variable
  `KAFKA_SASL_PASSWORD`;
- os clientes usam `KAFKA_SASL_MECHANISM=scram-sha-512`.

O entrypoint recusa usar a identidade administrativa como identidade da
aplicacao. Ele reconcilia um conjunto exato de ACLs: leitura, escrita e
descricao nos nove topicos; leitura/descricao nos grupos `restaurant-os.*`; e
`IDEMPOTENT_WRITE` no cluster, exigido pelo producer idempotente da DLQ.

Ao reiniciar com o mesmo username e nova senha, o entrypoint reconcilia tanto a
senha da aplicacao quanto a do bootstrap pela Admin API de loopback; as senhas
anteriores deixam de autenticar. Para trocar o username, crie e valide a nova
identidade durante uma janela controlada e revogue manualmente o usuario e as
ACLs do nome anterior depois que producer e consumer estiverem estaveis. Nao
presuma que renomear uma variavel remove o principal antigo do volume.

## TLS privado

Crie uma CA exclusiva para o ambiente e um certificado de servidor com SAN
`DNS:restaurant-os-kafka.railway.internal`. A chave privada da CA fica fora do
Railway, em custodia dupla. Injete no broker, em base64 sem quebras:

- `REDPANDA_TLS_CA_B64`;
- `REDPANDA_TLS_CERT_B64`;
- `REDPANDA_TLS_KEY_B64`.

Compartilhe apenas o PEM publico da CA com os clientes em `KAFKA_SSL_CA` e
configure `KAFKA_SSL=true`. Nao configure `KAFKA_SSL_CERT` ou
`KAFKA_SSL_KEY`: a autenticacao de cliente e SCRAM, nao mTLS. O entrypoint
verifica validade minima de 24 horas, cadeia, SAN e correspondencia entre
certificado e chave antes de iniciar.

Programe alerta de expiracao para 30, 14 e 7 dias. A rotacao do certificado de
servidor pode manter a mesma CA: injete novo certificado/chave, redeploy o
broker, valide TLS e depois descarte a chave anterior. A rotacao da CA exige
janela de dupla confianca nos clientes e nao deve ser improvisada no incidente.

## Topicos e retencao

O entrypoint cria, sem auto topic creation:

- `orders.v1`, `billing.v1`, `table-sessions.v1`, `production.v1`;
- `cash.v1`, `inventory.v1`, `platform.v1`, `realtime.v1`;
- `restaurant.consumer.dlq.v1`.

Todos usam tres particoes, uma replica, compressao LZ4 e segmentos de no maximo
24 horas. Como `retention.bytes` e aplicado por particao, cada topico de dominio
usa `67108864` bytes por particao (aproximadamente 192 MiB por topico) e retem
sete dias; a DLQ usa `134217728` bytes por particao (aproximadamente 384 MiB no
total) e retem 30 dias. O entrypoint reconcilia esses valores em todo restart,
inclusive para topicos preexistentes. No volume de 5 GB permitido pelo plano
atual, o teto nominal dos nove topicos e de aproximadamente 1,875 GiB,
preservando espaco para segmentos, topicos internos e margem de recuperacao. O
broker recusa operar com menos de 512 MiB livres.

Particoes preservam ordem somente por partition key. A aplicacao recalcula a
chave a partir do agregado e o consumer valida essa correspondencia antes de
persistir o Inbox.

## Ordem de promocao

1. Publique e valide o mesmo commit em CI.
2. Crie broker e volume, injete TLS/identidades e aguarde `/health/ready=200`.
3. Confira no log somente a evidencia sanitizada
   `BROKER_READY:tls=true,sasl=SCRAM-SHA-512,topics=9,replicas=1`.
4. Suba `kafka-consumer` com `KAFKA_CONSUMER_ENABLED=true`, mas mantenha os
   producers da aplicacao desligados.
5. Confirme TLS, SASL, group join, heartbeat e readiness do consumer.
6. Ative `KAFKA_ENABLED=true` e `OUTBOX_RELAY_ENABLED=true` primeiro no worker
   outbound e confirme que o publisher conecta com TLS/SASL; mantenha auto
   topic creation falsa.
7. Ative as mesmas duas flags e a configuracao Kafka na API. A API e o unico
   producer BullMQ e cria `outbox-relay-v1` na fila `background-outbound-v1`;
   ela nao publica diretamente. Mantenha Kafka/relay desligados nos workers
   critical e analytics. Flags apenas no outbound deixam o relay sem scheduler.
8. Publique um evento canario reversivel e confirme Outbox publicado, um Inbox,
   uma invalidacao Redis e offset confirmado depois dos efeitos.
9. Prove poison pill sanitizado na DLQ e falha transitoria sem commit de offset.
10. Observe lag, disco, memoria, restarts e DLQ antes de ampliar trafego.

Variaveis comuns dos clientes:

```text
KAFKA_BROKERS=restaurant-os-kafka.railway.internal:9092
KAFKA_SSL=true
KAFKA_SSL_CA=<PEM publico da CA>
KAFKA_SASL_MECHANISM=scram-sha-512
KAFKA_SASL_USERNAME=restaurant-os-app-v1
KAFKA_SASL_PASSWORD=<shared secret>
KAFKA_ALLOW_AUTO_TOPIC_CREATION=false
KAFKA_CONSUMER_DLQ_TOPIC=restaurant.consumer.dlq.v1
KAFKA_CONSUMER_UNKNOWN_FAILURE_LIMIT=3
```

O consumer diferencia três classes antes de avançar o offset: erro permanente
tipado vai ao DLQ imediatamente; infraestrutura/transação permanece sem commit;
erro desconhecido incrementa `KafkaInboxAttempt` e só vai ao DLQ no limite. A
posição Kafka é unique e o fingerprint é verificado, portanto uma posição com
bytes divergentes é conflito, não uma segunda tentativa. Em qualquer encerramento
durável, a ordem obrigatória é ack do DLQ, estado `QUARANTINED` e somente então
commit. O purge de 30 dias possui predicado explícito `status=QUARANTINED`.

## Rollback e recuperacao

Desativar Kafka nao remove eventos: desligue primeiro
`OUTBOX_RELAY_ENABLED=false` e `KAFKA_ENABLED=false` na API para remover o
scheduler; depois de drenar qualquer job ativo, desligue as mesmas flags no
outbound. O Outbox PostgreSQL continua duravel para replay futuro. Pare o
consumer depois de confirmar que nao ha processamento em curso. Nao apague
topicos, offsets ou volume durante rollback de aplicacao.

Se o broker reiniciar, o mesmo volume e as mesmas credenciais devem restaurar
o catalogo idempotentemente. Readiness so aparece depois de cluster health,
usuario, ACLs e topicos. Se a prova de acesso com a identidade da aplicacao
falhar, o deploy permanece fechado.

Backup do PostgreSQL nao inclui o Kafka. Para o piloto, Outbox e Inbox sao o
registro recuperavel e o broker e transporte. Um restore drill deve comprovar:

1. broker vazio ou substituto criado com o mesmo catalogo;
2. relay reprocessa Outbox nao publicado/explicitamente redirigido;
3. Inbox deduplica redelivery;
4. consumer nao confirma offset antes do efeito Redis/PostgreSQL;
5. DLQ e auditoria continuam sanitizadas.

Execute localmente a prova reproduzivel antes de mudar o manifesto:

```text
pnpm test:redpanda:deploy
```

Ela constroi a imagem pinada, gera PKI efemera, inicia volume/rede descartaveis,
prova TLS/SCRAM positivos e negativos, usuario nao-superadmin, ACLs exatas,
escrita idempotente, nove topicos, retencao, uid 101 sem capabilities,
read/write, readiness, shutdown, persistencia e rotacao de credenciais em dois
restarts; ao final confirma zero containers, redes, volumes e imagens temporarias.

O piloto continua single-node e sem HA. Redpanda pode alertar sobre filesystem
nao-XFS no volume Railway; trate isso como risco operacional mensurado, nao como
evidencia de alta disponibilidade. Dominio publico e TCP proxy permanecem
proibidos.
