# Onda 3 — aceite de produção

> **HISTÓRICO** — baseline declarado: aceite de 15/07/2026. Superado, como fonte de ESTADO do programa, por [`docs/program/README.md`](program/README.md). Continua válido como contexto e evidência. Índice completo: [`docs/archive/README.md`](archive/README.md).

Data do aceite: **15/07/2026 (BRT)**.

Este registro contém somente identificadores e resultados operacionais. Não
contém credenciais, certificados privados, tenant IDs nem payloads de domínio.

## Topologia promovida

- API `intelligent-charm`: producer BullMQ, topologia `lanes`, sem consumer
  Kafka embutido;
- worker `critical`: jobs transacionais e drenagem controlada do legado;
- worker `outbound`: lane `background-outbound-v1`, publisher Kafka e relay do
  Outbox;
- worker `analytics`: lane analítica isolada;
- `restaurant-os-kafka-consumer`: grupo `restaurant-os.realtime-v1`, Inbox
  PostgreSQL e invalidação Redis;
- `restaurant-os-kafka`: Redpanda privado, single-node, volume persistente,
  TLS e SCRAM-SHA-512.

O endpoint operacional da API confirmou quatro workers ativos: legado,
critical, outbound e analytics. O legado permanece apenas para drenagem; os
novos schedulers pertencem às lanes versionadas.

## Gates de deploy

- commit de ativação `dc8baf7`: CI `#25` e Security `#10` aprovados;
- commit de retenção `4e73e05`: reduz o teto dos nove tópicos para caber com
  margem no volume de 5 GB do plano atual;
- commit de estabilização `0086698`: Security `#12` aprovado; o CI `#27` expôs
  uma prova de lease não determinística e, por isso, não foi aceito como gate;
- commit `f04957c`: prova de lease durável corrigida e reproduzida localmente com
  três execuções consecutivas da matriz de integração; CI `#28` e Security `#13`
  aprovados;
- broker deployment `c95010d8-0277-41a6-9426-f35caa9564bc`: `Active` e
  `BROKER_READY:tls=true,sasl=SCRAM-SHA-512,topics=9,replicas=1`;
- consumer deployment `40e6422c-f23f-4635-a404-a3c1c079ad40`: `Active`;
- outbound deployment `c57b1b3d-a81b-4d1b-adf2-510b5e6e42a0`: `Active`.

## Saúde operacional

- `GET /api/health/ready`: HTTP 200, banco conectado;
- `GET /api/health/background-jobs`: HTTP 200, `ready=true`, `mode=queue`,
  `role=api`, `topology=lanes`, quatro workers ativos e lag do scheduler
  `outbox.relay` igual a zero durante o aceite;
- `GET /api/health/operations/outbox`: HTTP 200, `outbox=operational`;
- publisher outbound conectado com TLS e relay habilitado;
- consumer group `restaurant-os.realtime-v1`: `Stable`, um membro.

## Canários ponta a ponta

### Caminho nominal

Evento `8ea20365-7f2b-496f-9dfa-6b75fc6bf8e1`, Outbox
`a39495e2-bd44-41c1-8e94-f3aad3c45f87`:

- Outbox chegou a `PUBLISHED` em `realtime.v1` na primeira tentativa;
- `publishedAt` preenchido, locks limpos e `lastError` ausente;
- exatamente um Inbox foi persistido;
- `processedAt` e `envelopeHash` presentes.

Evento de observação Redis `65ef9de4-4223-40cb-a357-50eb301a14bf`, Outbox
`33fd8846-187b-4045-9d9f-48d146f2d1fe`:

- exatamente um Inbox;
- publicação observada no namespace `/realtime`;
- a mensagem continha o `eventId` e não continha o marcador do payload.

### Poison pill e DLQ

Uma entrega deliberadamente inválida em `realtime.v1` comprovou:

- classificação `invalid-delivery`;
- tópico, partição, offset, tamanhos e SHA-256 coerentes;
- key do DLQ igual ao `deliveryFingerprint`;
- key e value originais ausentes da mensagem de quarentena;
- commit do offset somente após publicação na DLQ;
- nenhum `KafkaInboxAttempt` criado para a posição inválida;
- consumer permaneceu `Stable` com um membro.

### Restart e deduplicação

- restart manual do consumer preservou todos os 24 offsets observados;
- durante o handover houve rebalance transitório e o grupo convergiu para
  `Stable` com um membro;
- a redelivery do mesmo envelope manteve um único Inbox, com o mesmo ID,
  `processedAt` e `envelopeHash`;
- a invalidação Redis foi republicada sem payload de domínio;
- a DLQ não avançou.

### Persistência do broker

O deploy do commit `4e73e05` reiniciou o broker. Antes e depois do restart:

- catálogo preservado: nove tópicos;
- 27 partições preservadas;
- high-watermarks e low-watermarks não regrediram;
- offsets do grupo permaneceram preservados;
- consumer reconectou como `Stable`, um membro.

Configuração conferida ao vivo pelo `rpk` administrativo local:

- tópicos de domínio: `retention.bytes=67108864` por partição,
  `retention.ms=604800000` e `segment.ms=86400000`;
- DLQ: `retention.bytes=134217728` por partição,
  `retention.ms=2592000000` e `segment.ms=86400000`.

O teto nominal é aproximadamente 1,875 GiB: oito tópicos de domínio com três
partições e 64 MiB por partição, mais a DLQ com três partições e 128 MiB por
partição. Isso deixa margem no volume de 5 GB para tópicos internos, segmentos
e recuperação.

## Rollback validado por desenho

1. desligar `KAFKA_ENABLED` e `OUTBOX_RELAY_ENABLED` na API para parar novos
   schedulers;
2. drenar e desligar o relay no outbound;
3. desligar o consumer por último;
4. preservar Outbox, Inbox, tópicos, offsets e volume;
5. manter critical drenando a fila legada se a topologia da API voltar para
   `legacy`.

## Riscos residuais explícitos

- broker single-node: existe persistência, mas não alta disponibilidade;
- o plano atual limita o volume a 5 GB e não oferece os alertas desejados; após
  upgrade, redimensionar para 20 GB e alertar antes de 70%;
- pentest externo, OTel gerenciado, integração fiscal brasileira e piloto em
  restaurantes reais pertencem às próximas ondas e não são cobertos por este
  aceite.

A matriz requisito por requisito e a fronteira entre capacidade técnica e
validação externa estão registradas em
`docs/archive/2026-07/onda3-completion-audit-2026-07-15.md`. O aceite final continua condicionado
aos workflows `CI` e `Security` verdes no SHA que contém a correção adversarial
do consumer e este conjunto de documentos.
