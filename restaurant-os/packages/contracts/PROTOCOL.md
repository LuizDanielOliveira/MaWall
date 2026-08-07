# Protocolo edge-print v1

Contrato entre o **spool server-side** (`services/api/src/edge-print/`) e o
**agente de impressão de borda** (hoje o fake device de teste; o agente físico
fica fora desta fundação). A fonte executável deste documento é
`packages/contracts/src/edge-print.ts` — os dois andam juntos: mudou um, muda o
outro.

## Por que existe

A impressão atual é fire-and-forget do browser (WebSerial): se a aba fecha, a
porta trava ou a impressora está sem papel, o pedido "impresso" nunca saiu — e
ninguém sabe. Este protocolo inverte o ônus: **nada é considerado impresso sem
um ack do dispositivo**, e todo o caminho (fila, entrega, confirmação) é
idempotente para sobreviver a restart, reconexão e replay.

## Papéis

- **Spool (servidor):** guarda os jobs, controla estados, leases e tentativas.
  É a única fonte de verdade sobre o que está pendente/impresso/falho.
- **Dispositivo (agente de borda):** puxa jobs, valida checksum, imprime,
  confirma. Mantém um livro-razão local de `jobId` já impressos para deduplicar
  reentregas (é isso que transforma at-least-once do transporte em
  exactly-once no papel).

## Identidade e pareamento

1. Um operador autenticado pede ao servidor um **pairing token** (uso único,
   com validade curta), amarrado a `tenantId` + `branchId`.
2. O dispositivo envia `EdgePrintPairingClaim { pairingToken, deviceName }`.
3. O servidor responde `EdgePrintPairingGrant { deviceId, deviceSecret, ... }`.
   O `deviceSecret` aparece **uma única vez**; o servidor guarda apenas o hash
   (SHA-256) e compara em tempo constante.
4. Token usado, expirado ou desconhecido → recusa com `PAIRING_TOKEN_INVALID`
   (sem distinguir os casos: fail-closed).

**Revogação:** `revokeDevice(tenantId, deviceId)` muda a credencial para
`REVOKED`. A partir daí todo `pull`/`ack` do dispositivo é recusado com
`DEVICE_REVOKED` — o dispositivo deve parar e re-parear. Segredo errado ou
device desconhecido respondem `DEVICE_AUTH_FAILED`.

## O job e seus estados

```
enqueue            pull                    ack PRINTED
  │                 │                          │
  ▼                 ▼                          ▼
QUEUED ────────► DISPATCHED ─────────────► ACKED (terminal)
  ▲                 │
  │   lease expira  │  ack REJECTED permanente,
  └─────────────────┤  ou tentativas esgotadas
      ou REJECTED   │
      retryável     ▼
                 FAILED (terminal)
```

Há uma transição adicional, `QUEUED -> FAILED`: a rejeição **permanente** que
chega tarde — o lease expirou, o job já voltou para a fila, e só então o
`REJECTED` da entrega anterior chega. Reentregar não mudaria nada, então o job
morre ali.

- `QUEUED` — aguardando um `pull` do dispositivo alvo.
- `DISPATCHED` — entregue sob **lease**; sem ack até `leaseExpiresAt`, o
  servidor devolve o job para `QUEUED` (tentativa consumida).
- `ACKED` — dispositivo confirmou impressão com checksum válido. Terminal.
- `FAILED` — rejeição permanente ou tentativas esgotadas. Terminal.

As transições válidas estão em `EDGE_PRINT_JOB_TRANSITIONS`; qualquer outra é
bug do spool, não condição de corrida aceitável.

## Idempotência (as três camadas)

1. **Enfileiramento:** `idempotencyKey` (escopo do tenant). Reenfileirar a
   mesma chave retorna o MESMO job, em qualquer estado — nunca cria segundo
   job, nunca reimprime um job já `ACKED`.
2. **Entrega:** o transporte é at-least-once (lease + reentrega). O dispositivo
   deduplica por `jobId`: se já imprimiu, **não imprime de novo** e responde o
   mesmo ack `PRINTED`.
3. **Confirmação:** `ack` é idempotente por `jobId`. Replay de um ack já
   aplicado responde o estado atual com `replay: true` e não muda nada. Acks
   `REJECTED` de tentativas anteriores à corrente são cercados pelo fencing
   por tentativa (ver "Retry e esgotamento").

## Integridade (checksum)

- `checksumSha256` = SHA-256 (hex minúsculo) dos bytes **decodificados** de
  `payloadBase64`, calculado pelo servidor no enqueue.
- O dispositivo recalcula sobre o que recebeu **antes** de imprimir:
  - divergiu → não imprime; responde `REJECTED` + `CHECKSUM_MISMATCH` com o
    checksum que ELE computou (evidência da corrupção). O servidor reenfileira
    (corrupção de transporte é transitória) até esgotar tentativas.
  - bateu → imprime e ecoa o checksum no ack `PRINTED`. O servidor só aceita
    `ACKED` se o eco bater com o do job (`ACK_CHECKSUM_MISMATCH` caso
    contrário — o job continua `DISPATCHED`).

## Retry e esgotamento

- Cada entrega incrementa `attempt` (1-based no envelope).
- Voltam para a fila: lease expirado, `CHECKSUM_MISMATCH`, `PRINTER_ERROR`.
- Vão direto para `FAILED`: `UNSUPPORTED_ENCODING`,
  `UNSUPPORTED_PROTOCOL_VERSION` (reentregar os mesmos bytes nunca muda o
  resultado).
- `attempts >= maxAttempts` (padrão 5) → `FAILED`.
- **Ack tardio é aceito:** se o lease expirou e o job voltou para `QUEUED`,
  mas o ack `PRINTED` da entrega anterior chega antes da reentrega, o servidor
  aplica `ACKED` — isso evita reimpressão por lentidão de rede.
- **Fencing por tentativa:** o ack ecoa o `attempt` do envelope que o gerou, e
  o servidor o usa como cerca contra reordenação da rede. Um `REJECTED` cuja
  `attempt` é **menor** que a tentativa corrente do job é obsoleto e vira
  no-op (`replay: true, stale: true`): ele não reenfileira, não derruba o
  lease vivo da entrega em voo e não falha o job por esgotamento — aplicado,
  ele marcaria `FAILED` um job cuja via mais nova já saiu no papel (e o
  `PRINTED` genuíno em trânsito seria engolido como replay terminal), ou
  causaria uma entrega extra sob lease vivo. Só o ack da tentativa corrente
  decide o destino do job. `PRINTED` é aceito em **qualquer** tentativa
  (inclusive anterior à corrente): imprimir é sucesso, e recusá-lo é que
  criaria reimpressão.

## Mensagens

Ver tipos e parsers em `src/edge-print.ts`:

| Mensagem                | Direção                | Parser                       |
| ----------------------- | ---------------------- | ---------------------------- |
| `EdgePrintJobEnvelope`  | servidor → dispositivo | `parseEdgePrintJobEnvelope`  |
| `EdgePrintAck`          | dispositivo → servidor | `parseEdgePrintAck`          |
| `EdgePrintPairingClaim` | dispositivo → servidor | `parseEdgePrintPairingClaim` |
| `EdgePrintPairingGrant` | servidor → dispositivo | `parseEdgePrintPairingGrant` |

Regras de forma que o parser aplica (fail-closed, `EdgePrintContractError`):
`protocolVersion` exato, base64 estrito, checksum `[0-9a-f]{64}`, datas ISO
estritas (`toISOString()` roundtrip), `attempt >= 1`, `rejectCode` obrigatório
em `REJECTED` e proibido em `PRINTED`.

## Escopo do tenant

Todo job carrega `tenantId` + `branchId` e só pode ser entregue ao dispositivo
para o qual foi enfileirado; o enqueue valida que o dispositivo pertence ao
tenant/filial do job (`DEVICE_TENANT_MISMATCH`). Credenciais são do tenant que
emitiu o pairing token.

## Fora desta fundação (followups registrados)

- **Transporte real** (HTTP long-poll ou WS) com autenticação de credencial de
  dispositivo + entrada no contrato de inventário de rotas. Hoje o fake device
  fala com o spool in-process.
- **Persistência durável** do spool (models `EdgeDevice`,
  `EdgeDeviceCredential`, `PrintJob`, `PrintAttempt`) — exige migração de
  schema, proibida nesta frente; o spool atual é em memória.
- **Agente físico** (spool local em disco, driver ESC/POS real, release
  assinada, diagnóstico) e certificação em impressora real
  (BLK-HARDWARE-LAB-001).
- **Enfileiramento a partir dos endpoints de documentos** existentes
  (`documents.controller.ts`) atrás de flag por filial, mantendo WebSerial como
  fallback/kill-switch.
