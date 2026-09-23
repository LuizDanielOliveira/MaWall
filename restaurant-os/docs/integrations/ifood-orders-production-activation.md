# Ativação restrita iFood Orders/Events

Este roteiro prepara uma ativação futura. Nenhuma variável Railway, credencial real, autorização ou pedido externo foi alterado por esta implementação. Testes locais e o placar 60/60 não comprovam liberação produtiva.

## Pré-requisitos verificáveis

1. Confirmar no iFood Developer que o aplicativo efetivo das credenciais concluiu a revisão e está liberado para produção em Orders/Events. Guardar referência e data da comprovação; **Em revisão não satisfaz esta etapa**.
2. Confirmar a autorização do merchant real para esse aplicativo. Identificar tenant, filial e merchant exatos. Não assumir autorização de Catalog, Financial, Review, Shipping, Logistics ou webhook.
3. Publicar o mesmo release validado na API e workers, aplicar a migration `20260923150000_ifood_orders_production_grants` pelo fluxo normal e confirmar saúde de banco, Redis e lane outbound. A migration preserva os comandos existentes com revisão NULL; não abandona nem autoriza a fila histórica.

## Cadastro e segredo

Um operador com `settings.manage` e step-up válido usa **Nova conexão** na central de integrações, informa merchantId/clientId públicos e cadastra a credencial. O segredo é selado no servidor com o mecanismo existente; a listagem devolve somente `hasSecret` e configuração sanitizada. Ao editar, segredo em branco preserva o existente. Uma conexão nova permanece DRAFT.

**Testar conexão** em produção faz somente autenticação e listagem de merchants para verificar a loja informada. Não faz polling, heartbeat, ACK nem teste de catálogo. O resultado contém `details.executionRevision` e `details.productionAuthorized`; sucesso sem grant permanece DRAFT. PAUSED permite retomada explícita para DRAFT antes de testar. DISCONNECTED é terminal: exige cadastrar outra conexão e obter nova autorização.

## Destinos Railway e autorização operacional

Gerar uma chave aleatória de **32 bytes**, codificada em Base64, em gerenciador de segredos. Nome exato: `IFOOD_PRODUCTION_GRANT_KEY`. Registrar como segredo compartilhado do ambiente de produção e referenciar a mesma versão nos serviços backend **API**, **worker**, **worker-outbound**, **worker-analytics** e **kafka-consumer**, conforme os manifests `deploy/railway/{api,worker,worker-outbound,worker-analytics,kafka-consumer}/railway.json`. O consumidor Kafka também participa do preflight e da identidade de capacidades da frota; manter as mesmas flags nesses cinco serviços. Não copiar a chave para web/menu, variáveis `VITE_*`, banco/config de conexão, logs ou este documento. A API calcula/valida a identidade; `worker-outbound` executa `integration.sync`. Manter também as referências existentes e consistentes de `SECRETS_MASTER_KEY` para decriptar a credencial selada.

Inicialmente manter `IFOOD_ORDERS_ENABLED=false`. Um super-admin listado em `SUPER_ADMIN_EMAILS`, autenticado com step-up e o contrato HTTP de idempotência vigente, solicita:

`POST /platform/tenants/:tenantId/integrations/branches/:branchId/connections/:publicId/ifood-production-grants`

Corpo, sem segredo:

```json
{
  "expectedExecutionRevision": 3,
  "clientId": "ID_EFETIVO_DA_CREDENCIAL",
  "merchantId": "MERCHANT_REAL_AUTORIZADO",
  "expiresAt": "DATA_ISO_FUTURA_ATE_30_DIAS",
  "applicationApprovalEvidence": "Referencia auditavel da liberacao final de Orders/Events",
  "merchantAuthorizationEvidence": "Referencia auditavel da autorizacao desta loja para este aplicativo",
  "reason": "Motivo operacional desta ativacao restrita"
}
```

A rota repete o diagnóstico e exige a mesma revisão testada. O grant fica vinculado a tenant, filial, conexão, aplicativo efetivo decriptado, merchant, versão do adapter, revisão e HMAC da identidade da credencial. Configuração mutável e status ACTIVE isoladamente não autorizam execução. A emissão e a revogação têm auditoria transacional; o grant não é concedido por `settings.manage`.

Somente após conferir a autorização, habilitar nos mesmos serviços backend `IFOOD_ORDERS_ENABLED=true` e `INTEGRATION_SYNC_ENABLED=true`. Manter `IFOOD_ENABLED=false`, `INTEGRATION_WRITES_ENABLED=false`, `IFOOD_WEBHOOK_ENABLED=false` e `WEBHOOKS_ENABLED=false`. O preflight exige a chave e o sync quando Orders está habilitado. A seleção do scheduler, o escopo de pedidos e a validação imediatamente anterior ao HTTP restringem a execução a iFood Orders/Events com grant vigente. Outros módulos permanecem fechados, inclusive propagação de catálogo acionada por produto/estoque.

Com a capacidade habilitada, consultar `GET /integrations/connections/:publicId/authority` com `settings.view` e configurar a política **ORDER** em `PUT /integrations/connections/:publicId/authority` com `settings.manage`, justificativa e idempotência. A rota exige a capacidade acima; executar esta etapa antes do pedido real controlado. Definir a operação combinada (espelho ou operação assistida/dona do ciclo), com permissões específicas de estoque, cozinha e cobrança conforme o restaurante. Conferir a política devolvida pelo servidor e seu `updatedAt` antes de gravar com `expectedUpdatedAt`. Não conceder capacidades fiscais/catalogo por consequência. Cadastro, diagnóstico e grant não substituem essa decisão de autoridade; sem autoridade para comandar o provedor, a fila fica retida mesmo com grant.

## Verificação real e interrupção

Com autorização explícita para um pedido real controlado, conferir polling na cadência existente, entrada do pedido na filial correta, aceite manual, preparo, pronto/despacho aplicável e estado no parceiro. Conferir o journal e ACK dos eventos após o commit. Em produção os ACKs têm recibos duráveis com merchant, revisão, IDs de eventos e grant; retentativa após reinício exige o mesmo vínculo. Crash antes do commit final pode depender da redelivery natural no próximo polling. Observar ausência de chamadas a outros módulos e de execução de comandos legados NULL. Registrar evidência de cada etapa, sem dados pessoais/segredos nos logs compartilhados.

Antes de vencer, repetir a rota de grant com nova validade/evidência. Renovação da **mesma identidade ainda vigente** preserva id e grantedAt para não interromper pedidos e ACKs em curso. Grant expirado/revogado ou fonte diferente exige nova autorização; não herda a fila anterior. Trocar client, merchant, credencial ou adapter altera a revisão e invalida a autorização antiga. Rewrap do mesmo segredo preserva sua identidade.

Para interrupção imediata por conexão, usar PAUSED na central. Para revogar a autorização, super-admin com step-up usa `POST /platform/tenants/:tenantId/integrations/branches/:branchId/ifood-production-grants/:grantId/revoke`, corpo `{"reason":"Motivo auditavel da revogacao"}`. Para interromper o piloto inteiro, desabilitar `IFOOD_ORDERS_ENABLED` nos serviços backend. Não apagar ou abandonar a fila para simular desligamento. Pausa/revogação impedem novas chamadas; uma chamada já despachada pode precisar de reconciliação com o parceiro.
