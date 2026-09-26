# Plano: posse da loja quando o app não tem o módulo Merchant (25/09/2026)

> **Estado: PLANO, não implementado.** Só vira código depois de observar a
> resposta **real** do `GET /merchant/v1.0/merchants` com o app de produção
> aprovado. Este documento fixa o desenho e os pontos de código para que a
> implementação, quando (e se) vier, seja curta e não reabra a decisão.

## 1. O problema, e por que ainda não é um defeito

O "Verificar acesso" (`POST /integrations/connections/:publicId/test`) é o
único caminho para uma conexão iFood sair de `DRAFT`. Ele autentica e faz
`GET /merchant/v1.0/merchants`; a loja escrita em `config.merchantId` precisa
estar na lista (`ifood.adapter.ts`, `testConnection`, INT-IFOOD-001). Sem
isso, `IFOOD_MERCHANT_NOT_OWNED`; se o `GET` não responder 2xx,
`IFOOD_MERCHANT_PROBE_FAILED`. Nos dois casos a conexão volta a `DRAFT`
(`integration-connections.service.ts`, `test()`,
`CONNECTION_UNPROVEN_OWNERSHIP_CODES`), e a partir da tarefa 356 (26/09) a rota
devolve **502 com `code`** em vez do 500 genérico (antes dessa tarefa ser
publicado, a API no ar ainda responde o 500).

A hipótese que motiva este plano: um app de produção pode ter Order e Events
liberados e **não** ter o módulo Merchant. Se o iFood responder 403 ou 404 ao
`GET /merchants` nesse caso, a sonda de posse falha por falta de **módulo**,
não por falta de **posse**, e a loja nunca fica viva — mesmo com a autorização
aprovada no Portal do Parceiro.

O que **não** sabemos, e é o que trava a implementação:

- qual status e qual corpo o parceiro devolve para um app sem o módulo
  Merchant (403? 404? 401 com corpo próprio? 200 com lista vazia?);
- se essa resposta muda entre app centralizado e distribuído;
- se, no app aprovado, o módulo Merchant simplesmente virá liberado (a rodada
  de 22/09 foi com o app de teste, cujos módulos são todos e travados — ver
  §0-bis do runbook).

Em 25/09 o Portal não mostrava nenhuma loja de produção autorizada
(`docs/releases/evidence/ifood-portal-observation-2026-09-25.json`); portanto
nenhuma dessas respostas foi observada. **Implementar antes de observar seria
codificar um palpite na única porta que decide de quem é o pedido.**

## 2. O desenho: tri-estado, e 204 nunca vira posse

A sonda de posse passa a ter **três** desfechos, e só o primeiro e o segundo
mudam estado:

| Desfecho                        | Quando                                                                                                                                                                                                                                   | Efeito                                                                                                                                                                                                                                                               |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **RECUSADO**                    | `GET /merchants` 2xx e a loja não está na lista (`IFOOD_MERCHANT_NOT_OWNED`); ou 401 (`IFOOD_AUTH_FAILED`); ou polling de diagnóstico 401/403                                                                                            | `DRAFT`, `lastErrorCode` com o código; 502 com `code` na rota. **Igual a hoje.**                                                                                                                                                                                     |
| **POSITIVO POR EVENTO PRÓPRIO** | `GET /merchants` recusado **por módulo** (§3) **e** um `GET /events/v1.0/events:polling` de diagnóstico, com `x-polling-merchants` = `config.merchantId`, respondeu 2xx com **ao menos um evento cujo `merchantId` é a loja da conexão** | `ok: true`, `details.merchantOwned: true`, `details.ownershipEvidence: 'EVENT'` (hoje só existe `'LISTED'`, implícito). Pode ativar/grant, com a evidência gravada.                                                                                                  |
| **INCONCLUSIVO**                | `GET /merchants` recusado por módulo e o polling de diagnóstico respondeu **204** (sem eventos), ou 2xx **sem** evento da loja, ou 5xx/429                                                                                               | `ok: false`, código novo `IFOOD_MERCHANT_OWNERSHIP_INCONCLUSIVE`; a conexão **fica em `DRAFT`** (o código entra em `CONNECTION_UNPROVEN_OWNERSHIP_CODES`). A tela diz o que fazer: gerar um pedido de teste na loja (ou esperar um pedido real) e verificar de novo. |

Regras que não se negociam:

1. **204 nunca vira `merchantOwned`.** Uma página vazia diz que a credencial
   pôde pedir eventos, não que a loja é dela: o `x-polling-merchants` é um
   filtro que o cliente manda, e a doc não afirma que o parceiro recuse um
   merchant não autorizado nesse header em vez de simplesmente não ter nada a
   devolver. Sem evento com o `merchantId` da conexão, a posse é
   **desconhecida**, e desconhecido é `DRAFT`.
2. **Evento de outro merchant não conta** — nem como positivo nem como
   negativo. Só o evento cujo `merchantId` (saneado por `normalizeIfoodEvent`)
   é exatamente `config.merchantId`.
3. **O polling de diagnóstico nunca confirma (`acknowledgment`).** Os eventos
   lidos voltam no polling normal, que é quem os consome. Ler sem confirmar é
   permitido pelo parceiro; confirmar no diagnóstico faria o pedido sumir do
   caminho que materializa.
4. **Uma leitura por verificação**, respeitando o piso de 30 s do polling
   (`IfoodMisuseMetrics`, cadência): a verificação é humana e o botão já
   exige step-up; se a conexão está viva e o poller rodou há menos de 30 s, o
   diagnóstico reaproveita a leitura recente em vez de bater de novo.
5. **A evidência fica gravada.** O grant de produção (`issue`) passa a guardar
   `ownershipEvidence` (`LISTED` | `EVENT`), e o quadro de grants mostra. Uma
   posse provada por evento é posse; mas quem lê o quadro precisa saber que
   não veio da lista de merchants.

## 3. A condição de gatilho: só recusa POR MÓDULO no `GET /merchants`

O fallback só é tentado quando a sonda de merchants falhou de um jeito que
signifique "este app não enxerga o módulo Merchant":

- **HTTP 403 ou 404** no `GET /merchant/v1.0/merchants`, **com** o corpo que
  for observado na resposta real (a condição exata — código de erro do corpo,
  se houver — só se escreve depois de ler a resposta; até lá o gatilho é
  apenas a hipótese "403/404 por módulo");
- **nunca** para 401 (credencial recusada: `IFOOD_AUTH_FAILED`), 5xx ou 429
  (instabilidade: `IFOOD_MERCHANT_PROBE_FAILED`, retryable — repetir resolve),
  nem para 2xx com a loja fora da lista (`IFOOD_MERCHANT_NOT_OWNED`: o módulo
  está lá e a resposta é definitiva).

Se a resposta real mostrar que o parceiro devolve **200 com lista vazia** para
um app sem o módulo, o gatilho passa a ser "lista vazia **e** módulo Merchant
não liberado no manifesto do app" — e o manifesto do app precisa ser um fato
gravado (prontidão, `integration-production-readiness.ts`), não uma flag de
ambiente.

## 4. Pontos de código (o que muda em cada um)

| Arquivo                                                                                                                  | Hoje                                                                                                                                                  | Mudança                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `services/api/src/integrations/ifood-production-policy.ts` — `assertIfoodOrdersRequest(request, merchantId, diagnostic)` | No diagnóstico só passa `POST /oauth/token` e `GET /merchant/v1.0/merchants`; o resto é `IFOOD_PRODUCTION_DIAGNOSTIC_ONLY`.                           | Aceitar também, **só no diagnóstico**, `GET /events/v1.0/events:polling` com `x-polling-merchants` igual à loja e sem query além de `categories`. `POST /events/v1.0/events/acknowledgment` continua **negado** no diagnóstico.                                                                                                                                     |
| `services/api/src/integrations/ifood-production-grants.service.ts` — `assertRequest`                                     | O ramo `diagnostic` (`context.ifoodConnectionTest === true`) volta antes de exigir grant e chave de produção; exige só `secretRef` igual.             | Mantém-se sem grant (a posse é o que o grant vai atestar), mas o polling de diagnóstico ganha a mesma regra de cadência do polling normal e é contado nas métricas de uso indevido com a etiqueta de diagnóstico.                                                                                                                                                   |
| `services/api/src/integrations/adapters/ifood.adapter.ts` — `testConnection`                                             | `GET /merchants` não-2xx → `IFOOD_MERCHANT_PROBE_FAILED`; 2xx sem a loja → `IFOOD_MERCHANT_NOT_OWNED`; sucesso devolve `details.merchantOwned: true`. | Após o não-2xx, se for recusa por módulo (§3): polling de diagnóstico (`poll(false)` já existe em `pollEvents`; extrair a leitura sem o filtro/ack) → tri-estado do §2. `details` ganha `ownershipEvidence: 'LISTED' \| 'EVENT'` e, no inconclusivo, `merchantsProbe: { status }` para a tela dizer por quê. **Nenhuma das três respostas ecoa corpo do parceiro.** |
| `services/api/src/integrations/integration-connections.service.ts` — `test()` e `CONNECTION_UNPROVEN_OWNERSHIP_CODES`    | `IFOOD_MERCHANT_NOT_OWNED` (e afins) mantém/volta `DRAFT`; `ok: false` de outro código deixa `DEGRADED` numa conexão viva.                            | `IFOOD_MERCHANT_OWNERSHIP_INCONCLUSIVE` entra no conjunto: inconclusivo é `DRAFT`, nunca `DEGRADED` (uma conexão viva que perde a prova de posse não pode continuar roteável). A resposta ao painel continua `502 {code}` na recusa e `{ok:false, code}` no inconclusivo.                                                                                           |
| `services/api/src/integrations/integrations-platform.controller.ts` — `grantIfoodOrders`                                 | Exige `health.ok` e `executionRevision` igual à esperada antes de `grants.issue`.                                                                     | Passa `health.details.ownershipEvidence` ao `issue`, que grava no grant. O quadro (`overview`) mostra a evidência. Inconclusivo (`ok: false`) continua sem grant, sem exceção.                                                                                                                                                                                      |
| `apps/web/src/lib/ifood-pilot-journey.js` e catálogos `parts/*.integrations.ts`                                          | `ACCESS_REFUSED` traduz `NOT_OWNED` e `PROBE_FAILED`; outro código cai em `journey.authorization.failed` com o código.                                | Texto próprio para `IFOOD_MERCHANT_OWNERSHIP_INCONCLUSIVE` ("gere um pedido de teste na loja e verifique de novo"), nos dois idiomas — atenção ao teto de 400 KiB da rota de Integrações (399,69 KiB em 25/09).                                                                                                                                                     |

Specs a escrever junto: `ifood-production-policy.spec.ts` (polling aceito só
no diagnóstico e só com a loja da conexão; ack negado),
`ifood.adapter.production.spec.ts` (os três desfechos, com 204 → inconclusivo
e evento alheio → inconclusivo), `integration-connections.service.spec.ts`
(inconclusivo mantém `DRAFT` e não vira `DEGRADED`),
`ifood-pilot-journey.test.mjs` (o passo diz o que fazer).

## 5. Como observar a resposta real (pré-requisito, sem código)

1. Com o app de produção aprovado e **uma** loja autorizada pelo responsável
   no Portal do Parceiro, cadastrar a conexão e clicar **Verificar acesso**.
2. Ler a resposta do painel (agora com `code`) e o `lastErrorCode` da
   conexão. Se for `IFOOD_MERCHANT_PROBE_FAILED`, ler nos **Logs da API › HTTP
   Requests** do Portal o status e o corpo do `GET /merchant/v1.0/merchants`
   daquele minuto — e guardar a captura em `docs/releases/evidence/`, sem
   credencial e sem dado do cliente.
3. Só então preencher o §3 com a condição exata e abrir a implementação.

Se a sonda passar (o módulo Merchant vier liberado no app aprovado), este
plano **fecha sem código** e a nota de encerramento vai no runbook.
