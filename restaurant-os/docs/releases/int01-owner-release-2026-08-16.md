# INT-01 — Liberação por decisão do dono, SEM certificação (2026-08-16)

> **Este documento não é uma certificação.** Os dois vizinhos nesta pasta
> (`dl01-certification-2026-08-14.md` e `ai01-readonly-certification-2026-08-14.md`)
> mapeiam aceite → teste, item por item. Aqui não existe esse mapa, porque a
> auditoria INT-01 **não foi feita**. O que existe é o registro de uma decisão
> tomada com o risco escrito na frente, e a lista honesta do que continua sem
> prova.

## O que foi liberado

Duas capacidades saíram de `BETA_BLOCKED_CONDITIONAL_CAPABILITIES` em
`services/api/src/config/release-capabilities.ts`:

| Capacidade | Código da parede removida | O que ela abre |
| --- | --- | --- |
| `IFOOD_ENABLED` | `INT_01_NOT_CERTIFIED` | O canal iFood: polling de pedidos, comandos ao parceiro, webhook do parceiro |
| `INTEGRATION_WRITES_ENABLED` | `INT_01_NOT_CERTIFIED` | Escritas em provider externo em geral; é a capability que a seção **Integrações** do admin exige (`apps/web/src/lib/section-access.js`) |

As outras quatro entradas continuam bloqueadas e **não foram tocadas**:
`PUBLIC_DELIVERY` (`DL_01_NOT_CERTIFIED`), `PUBLIC_PIX_ONLINE`
(`PX_01_PX_02_NOT_CERTIFIED`), `IMPERSONATION_ENABLED` (`SUP_01_NOT_CERTIFIED`)
e `SELF_SERVICE_ONBOARDING` (`SELF_SERVICE_ONBOARDING_NOT_CERTIFIED`).
`BETA_BLOCKED_AI_MODES` também segue inteiro.

## Quem decidiu, e sabendo de quê

O dono (Luiz) recebeu três opções nomeadas, com o risco escrito dentro de cada
opção, e escolheu textualmente **"destravar tudo, inclusive escrever no
iFood"**. O aviso que ele leu antes de escolher:

- mandar comando de produção para uma loja **não homologada** pode queimar o
  cadastro dele com o iFood;
- as tentativas de homologação são limitadas: **Order**, 1 tentativa a cada 4
  horas; **reprovar Logistics custa 15 dias** de espera para a próxima.

A execução desta decisão é esta mudança. Ela não partiu de iniciativa técnica e
não afirma que o pacote ficou pronto.

## O que o preflight deixou de recusar

`services/api/src/config/production-deploy-preflight.ts` recusava o **boot da
API** em **cinco** pontos: quatro carregavam o código `INT_01_NOT_CERTIFIED` e o
quinto era a parede de durabilidade `PROVIDER_IDEMPOTENCY_REQUIRED`, que não é
INT-01 mas recusava o boot exatamente com a env que esta liberação precisa
ligar. Os cinco saíram:

| Recusa removida | O que ela impedia |
| --- | --- |
| `INT_01_NOT_CERTIFIED` / `IFOOD_ENABLED` (via a lista de capacidades) | Subir a API com o canal iFood pedido ligado |
| `INT_01_NOT_CERTIFIED` / `INTEGRATION_WRITES_ENABLED` (idem) | Subir a API com escritas de integração pedidas ligadas |
| `INT_01_NOT_CERTIFIED` / `IFOOD_WEBHOOK_ENABLED` | Subir a API com a porta do webhook do parceiro habilitada |
| `INT_01_NOT_CERTIFIED` / `WEBHOOKS_ENABLED` | Subir a API com o fan-out de webhooks de saída habilitado |
| `PROVIDER_IDEMPOTENCY_REQUIRED` / `INTEGRATION_WRITES_ENABLED` | Subir a API sem journal/receipt durável anterior à chamada externa |

**As outras paredes de durabilidade continuam de pé** e o preflight continua
recusando o boot por elas: `PAGSEGURO_IDEMPOTENCY_REQUIRED`,
`PUBLIC_PIX_REFUND_DURABILITY_REQUIRED`, `AI_EXTERNAL_PROVIDER_NOT_CERTIFIED`,
`AI_EXTERNAL_PROVIDER_KEY_NOT_CERTIFIED`, `AUTOPILOT_ROLLOUT_PAUSED`,
`INITIATIVE_ROLLOUT_PAUSED`, além de todo o contrato de proxy, isolamento de
tenant, canal de alerta, métricas e Redis.

## O que CONTINUA sem prova (leia antes de ligar)

1. **Nenhuma das três homologações do iFood foi feita.** `Order`, `Logistics` e
   `Financial` seguem pendentes no Portal do Desenvolvedor. O checklist da tela
   as marca `ACTION_REQUIRED` **por desenho** — nada no nosso banco pode provar
   uma aprovação que vive lá fora
   (`services/api/src/integrations/integration-production-readiness.ts`,
   `homologationItems()`).
2. **Idempotência de escrita no provider.** O comando externo ainda não tem
   `RefundIntent`-equivalente: um timeout de rede depois do parceiro aceitar o
   comando pode ser reexecutado sem que nada prove que a primeira tentativa não
   valeu. Era exatamente isto que `PROVIDER_IDEMPOTENCY_REQUIRED` guardava.
3. **Conciliação financeira é ESTIMATIVA.** Sem a homologação Financial, o
   custo do pedido vem da comissão configurada à mão na conexão, não dos
   repasses reais do parceiro (`financeItem()`, mesmo arquivo).
4. **Nenhum teste roda contra a API real do iFood.** As suites de
   `services/api/src/integrations` e `services/api/src/webhooks` exercitam
   adapters com stub e Postgres real — nunca tráfego com o parceiro.
5. **URL pública de webhook não existe — e o preflight parou de avisar.**
   Enquanto `IFOOD_WEBHOOK_ENABLED` estiver `false`, o recebimento depende de
   polling; ligar a flag sem URL HTTPS pública registrada e allowlist de IP faz
   o parceiro receber erro e marcar a loja como offline. **Medido em
   16/08/2026:** com um contrato de produção válido, `IFOOD_WEBHOOK_ENABLED=true`
   **sozinho** agora resulta em `{ok: true, issues: []}` — antes desta liberação
   o preflight recusava o boot com `INT_01_NOT_CERTIFIED`. Ou seja, um typo ou
   uma variável ligada por engano **não é mais barrada no deploy**. O que ainda
   fecha a porta é só o runtime, e ele fecha de verdade: `assertEnabled()` exige
   `IFOOD_ENABLED` **e** `INTEGRATION_WRITES_ENABLED` **e**
   `IFOOD_WEBHOOK_ENABLED` juntos, adapter sem verificador é recusado, e sem
   `clientSecret` legível a assinatura resolve `false`
   (`ifood-partner-webhook.service.ts`, `ifood.adapter.ts`). A defesa que se
   perdeu foi a de profundidade, não a última.
6. **A auditoria §28 de INT-01 não foi executada.** Não há mapa aceite → teste
   para este pacote, e não deve ser inventado um.

## Estado medido de produção (16/08/2026)

Produção **não tem nenhuma credencial do iFood**. As únicas variáveis `IFOOD_*`
no serviço são `IFOOD_ENABLED=false` e `IFOOD_WEBHOOK_ENABLED=false` — não há
`clientId`, `clientSecret`, `merchantId` nem token.

Consequência prática: **esta mudança entrega a TELA, não a conexão.** Com o
código destravado e as variáveis ainda em `false`, nada muda em produção. A
ligação real com o iFood só passa a existir quando houver credencial — e
credencial vem junto da homologação.

## O que o dono precisa fazer, na ordem

1. **Conta com CNPJ no Portal do Desenvolvedor do iFood** e a aplicação criada
   (é ela que gera `clientId` e `clientSecret`).
2. **Homologação Order** — self-service: confirmar, cancelar, despachar e
   concluir um pedido de teste. *1 tentativa a cada 4 horas.*
3. **Homologação Logistics** — sessão agendada de 45 a 60 minutos com acesso
   remoto; o código de entrega (`verifyDeliveryCode`) é obrigatório na
   demonstração. *Reprovar custa 15 dias.*
4. **Homologação Financial** — CNPJ + formulário no Portal. Até ela, a
   conciliação continua por estimativa.
5. **URL pública HTTPS** para o webhook, registrada no Portal, com allowlist
   dos IPs do parceiro — só então `IFOOD_WEBHOOK_ENABLED=true` faz sentido.
6. **Ligar as variáveis** no serviço `intelligent-charm` da Railway:
   `INTEGRATION_WRITES_ENABLED=true`, `INTEGRATION_SYNC_ENABLED=true` e
   `IFOOD_ENABLED=true`. As três juntas — a resolução exige
   `INTEGRATION_SYNC_ENABLED` como dependência, e sem ela as duas capacidades
   continuam resolvendo desligadas.
7. **No MESMO change**, atualizar `BETA_PROFILE` em
   `scripts/lib/release-candidate.mjs` e `betaProfile` em
   `docs/releases/rel-00-beta-candidate.json` para `"true"`. O ensaio de release
   compara o perfil declarado com o que produção serve
   (`validateFeatureFlags`, `scripts/lib/release-rehearsal.mjs`): mexer em só um
   dos lados deixa o gate vermelho contra a realidade.
8. **Criar a conexão** em Integrações com `merchantId`, `clientId` e
   `clientSecret`. Sem os três a conexão não é criada, e sem conexão nenhum
   comando sai.

## O que continua fail-closed depois desta liberação

Nada aqui virou "sempre ligado". A ausência continua significando desligado:

- env ausente, `false`, vazia ou inválida → capacidade resolve **desligada**
  (`configuredBoolean`, `release-capabilities.ts`);
- `INTEGRATION_SYNC_ENABLED` ausente → `INTEGRATION_WRITES_ENABLED` e, por
  dependência, `IFOOD_ENABLED` resolvem **desligadas**;
- `ReleaseCapabilityGuard` continua respondendo **404** (recurso inexistente,
  não 403) para rota de capacidade desligada;
- a porta do webhook do parceiro exige `IFOOD_ENABLED` **e**
  `INTEGRATION_WRITES_ENABLED` **e** `IFOOD_WEBHOOK_ENABLED`, além de
  assinatura HMAC válida
  (`services/api/src/webhooks/ifood-partner-webhook.service.ts`);
- os jobs de fundo `IntegrationSync` e `WebhookDelivery` só rodam com a
  capacidade ligada (`background-job.processor.ts`, `isEnabled`).

## A tela passou a dizer a verdade

`apps/web/src/components/integrations/IntegrationCenter.tsx`:

- **aviso de liberação sem homologação abre a página**, antes das ações e dos
  KPIs — o badge verde do topo já enganou uma vez, em 06/08/2026, e custou
  horas. Ele afirma as três coisas: liberado sem certificação INT-01, loja
  **não homologada**, e sem credencial nada sai;
- **o checklist de prontidão passou a ser a primeira coisa útil da conexão**,
  acima dos botões de ação e do formulário de replay (antes vinha depois deles);
- **reconciliar** passou a obedecer a mesma trava de testar/sincronizar/replay
  (`canRunIntegrationOperations`): numa conexão `DRAFT`/`PAUSED`/`DISCONNECTED`
  não há espelho para comparar, e o clique produzia um resultado vazio com cara
  de veredito.

Textos nos DOIS catálogos (`pt-BR.integrations.ts` e `en-US.integrations.ts`,
bloco `integrations.center.uncertified`), com o contrato de paridade em
`apps/web/src/lib/integration-readiness-contract.test.mjs`.

## Prova executada (16/08/2026)

| Suite | Antes | Depois |
| --- | --- | --- |
| API — `src/integrations`, `src/webhooks`, adapters, `release-capabilities`, `release-capability.guard`, `production-deploy-preflight` | 63 suites / **1395** testes, verde | 63 suites / **1420** testes, verde |
| API — unit completo (`test/jest-unit.json`) | 405 suites / **4318** testes (1 vermelho já com a mudança aplicada, corrigido) | 405 suites / **4319** testes, verde |
| Web — `integration-readiness-contract.test.mjs` | **16** testes, verde | **20** testes, verde |
| Web — `apps/web/src/lib/*.test.mjs` (medido depois) | — | **1017** testes, verde |
| `scripts/check-deploy-contract.mjs` | verde | verde |
| `scripts/tests/release-candidate.test.mjs` | 13 testes, verde | 13 testes, verde |
| `pnpm --filter @restaurant-os/web build` (`tsc -b` + vite) | verde | verde |

A suíte completa do web só foi medida depois da mudança (1017 verdes); o recorte
que muda é o arquivo de prontidão, 16 → 20. No lado da API o `+25` do recorte e
o `+1` do total refletem a mesma coisa: os testes que afirmavam "some no beta de
produção" viraram pares que afirmam os DOIS sentidos, e um deles absorveu casos
que antes eram um teste só.

Testes novos que fixam o comportamento nos dois sentidos:

- `release-capabilities.spec.ts` → bloco *"INT-01 liberado por decisao do dono,
  sem certificacao"*: env ligada resolve **ligada**; env desligada, inválida,
  vazia ou ausente resolve **desligada**; sem `INTEGRATION_SYNC_ENABLED` nada
  liga; **as outras quatro paredes continuam bloqueadas**.
- `production-deploy-preflight.spec.ts` → *"aceita iFood e escritas de
  integracao ligadas no contrato de producao"* (boot não é mais recusado) e
  *"as outras quatro paredes condicionais continuam recusando o boot"*.
- `release-capability.guard.spec.ts` → a rota abre com a env e continua fechada
  sem a flag, sem a dependência e com valor inválido; as paredes de Pix,
  impersonação e onboarding seguem invisíveis.
- `ifood-partner-webhook.service.spec.ts`, `integration-provider-webhook.service.spec.ts`,
  `webhook-delivery.lifecycle.spec.ts`, `webhook-delivery.enqueue.spec.ts`,
  `background-job.processor.spec.ts` → mesma forma: liga com a env, fecha sem
  ela, e desligado continua sem consultar banco nem reservar cota.

## Como reverter

Uma linha de cada lado, e o estado anterior volta inteiro:

1. reintroduzir `IFOOD_ENABLED: 'INT_01_NOT_CERTIFIED'` e
   `INTEGRATION_WRITES_ENABLED: 'INT_01_NOT_CERTIFIED'` em
   `BETA_BLOCKED_CONDITIONAL_CAPABILITIES`;
2. reintroduzir as recusas do preflight (`IFOOD_WEBHOOK_ENABLED`,
   `WEBHOOKS_ENABLED` e `checkProviderIdempotency`), cujos comentários no
   arquivo dizem exatamente o que faziam e por quê.

Nada de banco muda nesta liberação: não há migração associada.
