# Loja App v5 — pré-ativação backend

Data: 30/09/2026. Checkout autoritativo: `C:\Users\Luiz\Documents\GitHub\MaWall`, branch `feat/loja-app-v5`, HEAD base `cbee8d2a8af438c54a8d1e6edd39c328ab1fcb67`. Alterações locais compartilhadas com os agentes de loja e integração; este checkpoint não fez commit, push ou alteração externa.

## Resultado e limite

Quatro pendências de pré-ativação receberam correção pequena no backend: exclusividade do OTP por tenant/telefone; teto global por destinatário; limite atômico de cinco endereços; autoridade de rede para `networkName`. Não houve migração nem alteração do contrato financeiro, provedor de pagamento, estado de cobrança ou hashes do congelamento. A integração SMS e o transporte autenticado/TABLE pertencem a checkpoints separados.

O modo temporário decidido pelo dono é **perfil local do aparelho com telefone informado**. Isso identifica o pedido/dispositivo; não prova posse do número e não emite sessão verificada nem abre histórico privado, endereços sincronizados ou saldo de uma conta existente. `PUBLIC_CUSTOMER_LOGIN` deve permanecer desligado. Twilio Programmable Messaging fica preparado para SMS real depois das condições comerciais/credenciais e da prova externa; nenhum SMS real foi enviado neste checkpoint. Não criar widget Turnstile ou alterar suas variáveis antes da prontidão combinada.

## Contratos corrigidos

### OTP: uma linha viva por tenant e telefone

`restaurant-os/services/api/src/public-store/customer/store-customer-otp.service.ts:272` obtém uma trava PostgreSQL transacional antes de substituir desafios e criar o novo: `pg_advisory_xact_lock(hashtextextended(..., 0))`. A chave tem namespace próprio, tenant e referência HMAC do telefone canônico, independentemente da filial. Assim, duas primeiras emissões que antes substituíam zero linhas não podem ambas deixar um desafio vivo. A trava se encerra no commit/rollback; nenhum lock de aplicação ou processo é usado.

O CAS final de consumo (`:460`) exige simultaneamente `consumedAt:null`, `supersededAt:null` e `expiresAt > consumeNow`, além de tenant, filial e challenge id. `consumeNow` é relido no consumo real; o relógio injetado continua disponível apenas para testes. Se reemissão ou expiração ocorrer depois da reserva da tentativa, a transação que emitiria conta/sessão é recusada. A quinta tentativa válida continua permitida; os códigos e respostas uniformes existentes são preservados.

Isso garante **um desafio vivo** e a recusa de desafio substituído; mensagens já encaminhadas pelo provedor podem chegar fora de ordem. O código de uma mensagem antiga continua inválido. Não há promessa de ordenação de entrega SMS.

### OTP: limite global sem PII na nova chave

O mesmo serviço (`:209`, helper `:585`) acrescenta três reservas por 10 minutos e dez por 24 horas, globais para o telefone brasileiro normalizado, além dos tetos anteriores por IP, tenant, filial e telefone na rede. Redis recebe `closed:otp:global-phone:<window>:v1:<HMAC>`, sem telefone ou tenant na referência global. A finalidade do HMAC é separada por `store-customer-otp-global-phone:v1:`.

O serviço recusa **qualquer** resultado `degraded=true`, mesmo quando o `QuoteQuotaStore` genérico admite fallback em memória para outras funcionalidades. Não se alterou esse store genérico. A requisição OTP continua respondendo o decoy uniforme sem criar desafio nem enviar código. A disponibilidade de Redis, sua URL compartilhada e o `PUBLIC_STORE_IP_HASH_SALT` estável e igual em todas as réplicas são pré-requisitos da garantia global. Rotação do sal exige um corte coordenado; não tratar divergência entre réplicas como configuração equivalente.

As reservas são conservadoras: uma tentativa que encontra um teto posterior ou falha na entrega pode consumir um orçamento anterior. Não devolver cotas à aplicação nem criar contador por instância para fazer SMS passar durante falha.

### Endereços: máximo cinco sob concorrência

`restaurant-os/services/api/src/public-store/customer/store-customer-address.service.ts:147` obtém trava transacional por tenant/conta antes de `count + create`. Duas inclusões com quatro endereços existentes resultam em um sucesso e uma recusa `ADDRESS_LIMIT`; a conta permanece com cinco. A cotação assinada, os dados copiados pelo servidor e o isolamento de conta/tenant permanecem existentes. Remoção simultânea pode provocar recusa conservadora; não aumenta a cardinalidade.

### NetworkName: permissão da rede no servidor

`restaurant-os/services/api/src/public-store/storefront-admin.controller.ts:59` continua exigindo `branch.manage` e passa `@CurrentPermissions()` à chamada do serviço. O contexto vem de `request.authUser` fixado pelos guards; não é uma lista recebida do corpo ou uma alegação de permissão do JWT (`auth/decorators/current-permissions.decorator.ts:25`, `auth/guards/permission.guard.ts:38`).

`storefront-admin.service.ts:666` usa permissões vazias por padrão e exige `tenant.manage` quando `networkName` estiver presente, incluindo `null` ou string vazia. A recusa ocorre antes de `requireBranch` e de qualquer leitura/escrita da atualização. Um payload misto com nome da rede e campos de filial é recusado integralmente com 403; `branch.manage` continua suficiente para campos apenas da filial. A rota de escrita do nome exige cumulativamente `branch.manage` e `tenant.manage`.

## Arquivos deste checkpoint

Todos os caminhos abaixo são relativos a `restaurant-os/services/api/src/public-store/`.

| Arquivo | Alteração |
| --- | --- |
| `customer/store-customer-otp.service.ts` | Cota global HMAC, trava de reemissão e CAS final revalidado. |
| `customer/store-customer-otp.service.spec.ts` | Provas de normalização/globalidade, janela diária, indisponibilidade e CAS. |
| `customer/store-customer-address.service.ts` | Trava de cardinalidade por conta. |
| `customer/store-customer-address.service.spec.ts` | Stub de transação compatível com a query de trava. |
| `customer/store-customer.integration.spec.ts` | Controles concorrentes reais em PG e regressões de consumo invalidado. |
| `quote-quota.redis.integration.spec.ts` | Agregação global em duas instâncias e falha dirigida ao contador global. |
| `storefront-admin.controller.ts` | Passagem da autoridade recarregada no servidor. |
| `storefront-admin.service.ts` | Rejeição antecipada e default deny do campo de rede. |
| `storefront-admin-v5.spec.ts` | Nome de rede autorizado, ausência de autoridade, null/vazio e mixed payload sem writes. |

## Provas locais

Runtime: Node `22.23.3`. Suites executadas em série, sem full build/gate de API em paralelo. Comandos a partir de `restaurant-os`, com a toolchain no PATH:

```powershell
pnpm --filter api exec jest --config ./test/jest-unit.json --runInBand src/public-store/customer/store-customer-otp.service src/public-store/customer/store-customer-address.service src/public-store/storefront-admin-v5 src/public-store/payment-rail-freeze src/auth/guards/permission.guard
pnpm --filter api test:integration -- src/public-store/customer/store-customer.integration
pnpm --filter api test:quote-quota:redis
pnpm check:public-store-isolation
pnpm check:tenant-query-scoping
pnpm check:integration-registration
```

`test/run-db-suite.mjs` foi lido antes da execução. Ele exige `TEST_DATABASE_URL`, cria database exclusiva `mawall_test_*`, aplica as 285 migrações e remove apenas essa database no encerramento. PG e Redis usados são containers locais (`127.0.0.1`); não houve limpeza do banco de desenvolvimento nem uso de produção. Redis recebeu namespace aleatório das fixtures e a limpeza remove somente suas chaves rastreadas.

- Unitários: **5 suites, 69 testes passaram**, incluindo `payment-rail-freeze` **23/23**, sem editar pins.
- PostgreSQL: **1 suite, 15 testes passaram**. Database `mawall_test_20260930102300321_69d313ed65b9` criada e descartada pelo runner.
- Redis: **1 suite, 5 testes passaram**. Database auxiliar `mawall_test_20260930102547843_376a601d4403` criada e descartada pelo runner; chaves Redis próprias rastreadas foram removidas. Uma rodada anterior revelou expectativa errada no teste sobre o fallback do store genérico; o teste foi corrigido para medir o fail-closed no serviço OTP e repetido. O código do store genérico permaneceu intacto.
- Isolamento público: 73 arquivos, 280 queries, zero violações; selftests 32 passaram.
- Scoping tenant: passou, sem nova query sem tenantId.
- Registro: 854 specs em sete suites vivas; as provas novas foram acrescentadas em specs já registradas.
- Prettier dos nove arquivos e `git diff --check` passaram. Revisão independente do agente de painel/release leu as travas, CAS e passagem de permissões; não identificou bypass ou bloqueador concreto, sem executar novos gates.

### O que foi reproduzido

Os dois controles PostgreSQL não dependem de sleeps. Cada transação faz a leitura/atualização do algoritmo anterior e espera uma barreira com dois participantes antes de inserir. O controle de OTP deixou **dois desafios vivos** em filiais da mesma rede; o serviço real concorrente deixou **um**. O controle de endereços deixou **seis linhas**, partindo de quatro; após remover exclusivamente as duas linhas de controle, o serviço real concorrente deixou **cinco**.

As duas regressões CAS suspendem o login depois da reserva da tentativa e antes da transação de emissão. Uma reemite o código e a outra expira a linha. Ao liberar, ambas retornam `OTP_INVALID`, mantêm consumo nulo e não persistem conta ou sessão. Estes são ensaios locais dirigidos; não são exploração de produção.

As travas protegem os writers cooperativos nesses serviços; futuras rotas/scripts que gravem esses modelos devem reutilizar a mesma chave e transação. `input.now` é costura interna de teste e não pode ser exposto em DTO público.

No Redis, vinte chamadas simultâneas entre vinte tenants e duas instâncias reservam o mesmo destinatário e fazem somente três chamadas ao messenger fake. A contagem Redis é três e o TTL existe. Outra prova usa Redis saudável nos limites anteriores e porta local indisponível especificamente no novo limite global: o serviço responde decoy e não lê settings, cria transação ou envia código.

## Pendências e fronteira de validação

Este checkpoint não ativa conta do cliente, Clube sincronizado, QR/TABLE ou SMS. O telefone informado no perfil do aparelho não autoriza acesso a recursos privados de conta. A integração Twilio, CAPTCHA, configuração de cofres/envs e prova SMS real continuam separadas. O perfil local da loja e seus testes de navegador pertencem ao agente de storefront.

O dispatcher autenticado/TABLE continua descrito em `wave2-transport-proposal.md` e sua revisão, com referências de conta/mesa sem segredos duráveis, Bearer explícito, D28/sessionStorage, retry unknown e reutilização das primitivas financeiras protegidas. Nenhum desses contratos novos foi implementado aqui.

O achado `thanksPoints` na resposta pública de avaliação, índices/custos de consulta, realtime TABLE após commit e as provas finais de navegador/produção não são cobertos por estas quatro correções. O build/gate amplo da API e a certificação final do link público pertencem ao fechamento coordenado; os testes focados não equivalem a publicação ou prova de todos os 25 estados do design.
