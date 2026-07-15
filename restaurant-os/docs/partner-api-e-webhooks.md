# Partner API e webhooks v1

## Contrato público

A Partner API é read-only, escopada por tenant/aplicação e, quando aplicável,
por filial. O contrato OpenAPI é gerado em runtime a partir dos controllers e
DTOs reais:

- interface: `/api/openapi/v1`;
- JSON: `/api/openapi/v1.json`;
- base dos recursos: `/api/v1`;
- autenticação: `X-API-Key`;
- erros: `application/problem+json`;
- paginação: cursor opaco, assinado, com expiração e vínculo ao principal,
  recurso e filtros da consulta.

O SDK TypeScript inicial está em `packages/api-client`. `PartnerOsClient` exige
HTTPS (salvo localhost explicitamente habilitado), omite cookies, rejeita
redirects e impede headers capazes de substituir a credencial ou vazar sessão.
As credenciais completas são devolvidas uma única vez, com `Cache-Control:
no-store`; o banco guarda somente prefixo pesquisável e digest com pepper.

Scopes disponíveis em v1:

- `branches:read`;
- `products:read`;
- `orders:read`;
- `payments:read`.

## Webhooks de saída

Endpoints aceitam somente HTTPS público na porta 443, sem credenciais, query ou
fragmento. O alvo DNS é validado contra redes privadas/reservadas e fixado na
conexão para impedir DNS rebinding. Cada tenant possui limite de concorrência,
além do limite global, deadline absoluto e limite de resposta.

Eventos públicos v1:

- `order.created`;
- `order.sent`;
- `order.cancelled`;
- `bill.payment_registered`;
- `bill.closed`;
- `table_session.opened`;
- `table_session.closed`.

O catálogo é allowlist: eventos internos, payloads não versionados e campos não
declarados não são publicados. O envelope tem `id`, `type`, `version`,
`occurredAt` e `data`.

Headers de entrega:

- `x-restaurant-os-delivery-id`;
- `x-restaurant-os-event`;
- `x-restaurant-os-key-id`;
- `x-restaurant-os-timestamp`;
- `x-restaurant-os-signature: v1=<hex>`.

A assinatura é `HMAC-SHA256(secret, timestamp + "." + rawBody)`. O consumidor
deve validar o timestamp dentro da tolerância configurada, calcular a assinatura
sobre os bytes recebidos e comparar em tempo constante antes de processar o
evento. O `delivery-id` deve ser usado como chave idempotente.

## Rotação e recuperação

Criar endpoint e rotacionar segredo exige step-up MFA e devolve o segredo uma
única vez, sem cache HTTP. A rotação informa `previousSigningKeyId` e
`previousKeyValidUntil`. Ela agenda o novo par `secret/key-id`, mas mantém o par
atual como autoridade de assinatura até esse instante. Antes de cada envio o
worker relê o estado sob lock; a primeira tentativa de envio no ou após o prazo
promove o par pendente e limpa os campos de transição na mesma transação, antes
de assinar. Assim, segredo e header `x-restaurant-os-key-id` sempre pertencem ao
mesmo par, inclusive em retries e entregas reclamadas antes da rotação.

O consumidor deve instalar a chave nova assim que a resposta de rotação for
recebida e aceitar a anterior durante a janela (e pelo tempo de trânsito máximo
que sua borda admitir). Uma segunda rotação enquanto existe troca futura é
rejeitada com `WEBHOOK_SECRET_ROTATION_PENDING`; ela nunca substitui o segredo
pendente. Nem `secretRef` nem `nextSecretRef` são retornados por endpoints,
auditoria ou journal: somente o segredo em texto claro exibido uma vez e os key
ids públicos atravessam o contrato.

O portal/API de gestão permite listar entregas sem retornar payload, pausar,
reativar ou desabilitar endpoint, rotacionar a chave e reenfileirar uma entrega.
Replay e mudanças de estado usam comparação otimista; rotação usa lock de linha,
estado `current + next` e auditoria na mesma transação. Retry usa backoff com
jitter; falhas terminais vão para
`DEAD_LETTER`. Supressão comercial por quota não copia o payload e gera uma
entrada de auditoria idempotente para investigação.

O claim do worker é round-robin por tenant. Cada tenant contribui apenas com um
conjunto candidato limitado e indexado, com oversampling para workers
concorrentes e `statement_timeout` dedicado; um backlog antigo de uma conta não
impede que outra seja atendida.
