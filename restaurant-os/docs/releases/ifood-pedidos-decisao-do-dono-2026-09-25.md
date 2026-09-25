# Pedidos do iFood em produção (Order e Events por polling): decisão do dono

**25/09/2026.** O dono, nesta data: *"tenho homologado apenas order e events, os
outros serão depois mas já dá para colocar em produção certo?"* e *"faça tudo
que você pode fazer"*.

A decisão é preparar a operação real **só no escopo aprovado**: pedidos e
eventos, por polling, pela chave `IFOOD_ORDERS_ENABLED`. `IFOOD_ENABLED` e
`INTEGRATION_WRITES_ENABLED` continuam `"false"` e atrás de
`INT_01_NOT_CERTIFIED`. Catálogo, financeiro, avaliações, logística, entregas e
webhook ficam fechados até o iFood homologar esses módulos.

**Nenhuma variável foi ligada em ambiente nenhum.** Este preparo não tocou a
Railway, segredo nenhum nem dado de produção.

**Isto não é um certificado e não fecha `BLK-IFOOD-001`.** A autorização da
loja real, a operação publicada e a evidência de um pedido real controlado
continuam pendentes. E há código a fazer antes do primeiro pedido real (seção
"O que ainda impede o primeiro pedido real").

---

## O que o iFood disse

| Data | Fato | Fonte |
| --- | --- | --- |
| 22/09/2026 | Relatório de homologação CONCLUDED, 60/60, Orders/Events via polling | relato do dono; `docs/program/blockers.md`, observação de 22/09 |
| 23/09/2026 | Aplicativo IN_REVIEW, zero lojas autorizadas | `docs/releases/evidence/ifood-activation-observation-2026-09-23.json` |
| 25/09/2026 | O dono recebeu a confirmação de aplicativo aprovado e homologado; o Portal mostra o aplicativo como "Parcialmente homologado" | capturas de tela do dono nesta sessão (não versionadas); hashes em `docs/releases/evidence/ifood-portal-observation-2026-09-25.json` |

- "Parcialmente homologado" bate com o que o dono disse: Order e Events
  aprovados, o resto depois. Na captura, o módulo Merchant aparecia com um
  ícone de alerta. Às 13:27 UTC, a dica desse ícone mostrou **"Módulo não
  homologado"**. Isso
  importa porque **Verificar acesso** lista as lojas pela API Merchant
  (`GET /merchant/v1.0/merchants`): se a listagem responder 403, a conexão não
  sai de DRAFT, e a resposta vem do iFood, não do MaWall.
- **O `clientId` certo é o do aplicativo aprovado.** Em 23/09 ele foi
  registrado como `a448a87e-…` no arquivo de observação acima. O `clientId`
  que começa com `983445` é o do aplicativo de **teste**
  (`docs/releases/rel-00-ifood-homologacao-2026-09-17.json`) e não serve para
  produção.
- O `clientSecret` do aplicativo aprovado apareceu numa captura enviada na
  sessão de 25/09. O dono diz que já gerou um novo. O valor novo vai **só** em
  `IFOOD_PLATFORM_CLIENT_SECRET`, no serviço da API de produção.
- Webhook: continua desligado no Portal. O caminho restrito é polling.

---

## Por que o perfil precisava mudar

`IFOOD_ORDERS_ENABLED` nunca esteve em `BETA_BLOCKED_CONDITIONAL_CAPABILITIES`.
A execução real já depende de um grant por loja, emitido por super-admin, e o
preflight de boot (`production-deploy-preflight.ts`) exige
`INTEGRATION_SYNC_ENABLED=true` e uma `IFOOD_PRODUCTION_GRANT_KEY` de 32 bytes
em base64 quando ela está ligada.

O que faltava era o perfil beta (`scripts/lib/release-candidate.mjs`), que
exigia `"false"`. O ensaio de release compara o ambiente REAL com o perfil por
igualdade (`validateFeatureFlags`, `scripts/lib/release-rehearsal.mjs`). Então
ligar a chave, o último passo do roteiro de ativação, daria
`RELEASE_FEATURE_FLAG_MISMATCH:IFOOD_ORDERS_ENABLED` sem nada de errado no
sistema.

O tratamento é o mesmo de Pix (25/08), cartão (26/08), cupom e vale (24/09):

- o perfil declara `"true"`, que é a intenção;
- `BETA_PROFILE_CANARY_REVERSIBLE` aceita `"false"` no ambiente. Isso cobre
  "publicado, ainda sem loja autorizada" e também o freio, que continua não
  custando evidência.

---

## O que NÃO relaxa

Conferido no código, e com teste:

- chave ausente ou sobrando continua reprovando (`exactKeys`);
- um terceiro valor (`"on"`, `"TRUE"`, vazio) reprova com
  `RELEASE_FEATURE_FLAG_MISMATCH:IFOOD_ORDERS_ENABLED` e
  `RELEASE_CANDIDATE_MANIFEST_FLAGS_MISMATCH`. Há teste novo para isso;
- ligar `IFOOD_ENABLED` ou `INTEGRATION_WRITES_ENABLED` continua reprovando. O
  mesmo teste novo prende as duas;
- o **manifesto** continua exato. `candidateManifestProblems` compara
  `betaProfile` com `BETA_PROFILE` por igualdade, e um manifesto com `"false"`
  reprova (o laço de exatidão agora inclui a chave);
- o **preflight de boot** não lê o mapa: com a chave ligada e sem sync ou sem
  a chave de grant, a API não sobe;
- a **execução** não lê o mapa. Cada chamada HTTP ao iFood exige, antes de
  sair, grant vigente, conexão ACTIVE/DEGRADED, identidade da credencial e a
  lista de endpoints de Orders/Events;
- `scripts/lib/go-promotion-*` não lê o mapa e não foi tocado;
- o valor no mapa é o **desligado**. O caso "mapa reversível só aceita o
  desligado" agora lista as cinco chaves.

---

## O que ainda impede o primeiro pedido real

Conferido no código em 25/09 (`main` em `72113d9f`):

1. **Não há como vincular os itens do iFood aos produtos do MaWall em
   produção.** As rotas que criam o vínculo (`…/reconciliation/issues/:issueId/map`
   e `…/mapping-suggestions/apply`, em
   `services/api/src/integrations/integrations.controller.ts`) exigem
   `INTEGRATION_WRITES_ENABLED`. Importar o cardápio exige o módulo Catalog, que
   o aplicativo não tem, e publicar o cardápio exige a mesma chave de escrita.
   Um pedido com item sem vínculo fica só espelhado (`MAPPING_REQUIRED`). Ele não
   entra na fila de aceite, e o iFood cancela pedido não confirmado em 8
   minutos.
2. **A política de autoridade não tem tela em produção.** A tela que a contém
   (`IntegrationManagementCenter`) só abre com a ação `integration-manage`, que
   exige `INTEGRATION_WRITES_ENABLED` (`apps/web/src/lib/section-access.js`).
   Sem política, a conexão só espelha, e nem o ACK sai.
3. **O grant só existe por API** (super-admin, step-up de MFA,
   `Idempotency-Key` e CSRF). Nenhuma tela ou script chama a rota. O grant vale
   no máximo 30 dias, não há rota que liste os grants e nada avisa antes de
   vencer. Vencido, o polling para e a loja fica offline no iFood.
4. **A ordem do roteiro de ativação deixa uma janela ruim.** Ele manda emitir o
   grant e só depois ligar a chave e gravar a autoridade. O grant deixa a
   conexão ACTIVE, e o polling começa assim que a chave liga. Os pedidos
   chegariam antes da autoridade e antes dos vínculos. A ordem segura é: chave
   ligada, com nada rodando porque não há grant; depois autoridade; depois
   vínculos; por último o grant.

Os itens 1 a 3 são código. O item 4 é o roteiro
(`docs/integrations/ifood-orders-production-activation.md`). Todos ficam para
os PRs seguintes. Este PR só tira do caminho o reprovado do ensaio.

---

## O que muda neste PR

| Arquivo | Mudança |
| --- | --- |
| `scripts/lib/release-candidate.mjs` | `BETA_PROFILE.IFOOD_ORDERS_ENABLED` → `"true"`; a chave entra em `BETA_PROFILE_CANARY_REVERSIBLE` com `"false"`; o comentário do mapa diz por quê |
| `docs/releases/rel-00-beta-candidate.json` | `IFOOD_ORDERS_ENABLED` → `"true"` |
| `docs/releases/rel-01-rehearsal.template.json` | `IFOOD_ORDERS_ENABLED` → `"true"` |
| `scripts/tests/release-candidate.test.mjs` | o perfil prende `"true"` para pedidos e `"false"` para as duas vizinhas; um manifesto com `"false"` reprova; o mapa lista cinco chaves |
| `scripts/tests/release-rehearsal.test.mjs` | ligado e desligado passam; terceiro valor e as duas vizinhas ligadas reprovam |
| `docs/runbooks/rel-01-field-01.md` | o operador sabe que os dois valores são aceitos |

Nenhum comportamento de runtime mudou.

---

## Reversão

- **Freio imediato:** `IFOOD_ORDERS_ENABLED=false` nos cinco serviços de
  backend. Não custa evidência.
- **Por loja:** PAUSED na central, ou revogar o grant.
- **Definitiva:** voltar `BETA_PROFILE.IFOOD_ORDERS_ENABLED` para `"false"` e
  tirar a chave do mapa, nos mesmos arquivos deste PR.

---

## Aceite do dono

Pedido na sessão de 25/09/2026, com as frases citadas no topo. O aceite deste
PR é o merge, que só acontece quando o dono disser "pode".
