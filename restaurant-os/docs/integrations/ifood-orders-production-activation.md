# Ativação restrita iFood Orders/Events

Este roteiro prepara uma ativação futura. Nenhuma variável Railway, credencial real, autorização ou pedido externo foi alterado por esta implementação. Testes locais e o placar 60/60 não comprovam liberação produtiva.

## Pré-requisitos verificáveis

1. Confirmar no iFood Developer que o aplicativo efetivo das credenciais concluiu a revisão e está liberado para produção em Orders/Events. Guardar referência e data da comprovação; **Em revisão não satisfaz esta etapa**.
2. Confirmar a autorização do merchant real para esse aplicativo. Identificar tenant, filial e merchant exatos. Não assumir autorização de Catalog, Financial, Review, Shipping, Logistics ou webhook.
3. Publicar o mesmo release validado na API e workers, aplicar a migration `20260923150000_ifood_orders_production_grants` pelo fluxo normal e confirmar saúde de banco, Redis e lane outbound. A migration preserva os comandos existentes com revisão NULL; não abandona nem autoriza a fila histórica.

## Cadastro e segredo

A central começa pela escolha do serviço: iFood, recebimento pelo Mercado Pago e, quando disponíveis para operação, outros provedores cadastrados. O diagnóstico técnico fica nos detalhes do iFood, recolhido. Cadastro e estado operacional são apresentados separadamente.

Um operador com `settings.manage` e step-up válido escolhe **iFood → Nova conexão** e informa somente nome e ID da loja. No modo padrão MaWall, o servidor pode selar a credencial do aplicativo da plataforma para o tenant/filial. A API lê `IFOOD_PLATFORM_CLIENT_ID` e `IFOOD_PLATFORM_CLIENT_SECRET` exclusivamente quando `NODE_ENV=production`. Esses dois valores devem ficar **somente no serviço API de produção**, pelo gerenciador de segredos Railway; nunca em web/menu, `VITE_*`, logs ou no corpo enviado pelo restaurante. Os workers usam a credencial selada da conexão e a configuração existente de `SECRETS_MASTER_KEY`. A chave de grant abaixo é outro segredo, com outro destino.

Se as credenciais da plataforma ainda não estiverem disponíveis, a loja pode salvar um rascunho e a tela informa que o MaWall precisa preparar o acesso. Essa implementação não transfere credenciais nem configura essas variáveis automaticamente. O administrador deve completar a fonte da conexão pelo caminho privilegiado já auditado; repetir o cadastro conserva o rascunho, sem alterar o segredo. A opção **Usar credenciais de um aplicativo próprio** (rótulo da tela) permite informar as credenciais da própria integração; não é necessária no caminho MaWall. A escolha entre os modos é feita na criação, sem troca silenciosa durante a edição.

O segredo é selado com escopo tenant/filial/provider e auditoria obrigatória; a listagem devolve somente `hasSecret` e configuração sanitizada. Ao editar uma conexão com credenciais de aplicativo próprio, segredo em branco preserva o existente. Duas tentativas de cadastro da mesma loja e filial são serializadas pelo lock comercial e retomam a conexão existente, conservando nome, fonte e pausa; uma conexão encerrada não é reaberta. Uma conexão nova permanece DRAFT e não recebe grant.

**Verificar acesso** em produção faz somente autenticação e listagem de merchants para conferir se o aplicativo tem acesso à loja informada. **Essa consulta, principalmente com aplicativo compartilhado, não prova que a loja pertence ao tenant solicitante.** A autorização operacional exige conferência independente do restaurante/filial e evidência auditável de autorização para o aplicativo. Não emitir grant automaticamente pelo resultado desta consulta. O teste não faz polling, heartbeat, ACK nem teste de catálogo. O resultado contém `details.executionRevision` e `details.productionAuthorized`; sucesso sem grant permanece DRAFT. PAUSED permite retomada explícita para DRAFT antes de testar. DISCONNECTED é terminal: exige cadastrar outra conexão e obter nova autorização.

**App só com Order e Events (26/09/2026).** O aplicativo aprovado não tem o módulo Merchant, então a listagem de merchants responde 403/404 e o Verificar acesso devolve **502 com `code: "IFOOD_MERCHANT_MODULE_REFUSED"`**; a conexão fica DRAFT com esse `lastErrorCode` e a sonda gravada (`merchantProbe: "MODULE_REFUSED"` no DTO). Isso é recusa **por módulo**, não por posse: o grant desse rascunho só é aceito com `merchantProbeWaiver` (dispensa auditada do dono) e a autorização da loja é confirmada pela primeira leitura de eventos (`merchantAuthorizationConfirmedAt`). Desenho, roteiro de 8 passos e provas em `ifood-so-order-e-events-2026-09-26.md`. `IFOOD_MERCHANT_NOT_OWNED` (2xx sem a loja) e `IFOOD_MERCHANT_PROBE_FAILED` (5xx/429) continuam como antes.

## Destinos Railway e autorização operacional

Gerar uma chave aleatória de **32 bytes**, codificada em Base64, em gerenciador de segredos. Nome exato: `IFOOD_PRODUCTION_GRANT_KEY`. Registrar como segredo compartilhado do ambiente de produção e referenciar a mesma versão nos serviços backend **API**, **worker**, **worker-outbound**, **worker-analytics** e **kafka-consumer**, conforme os manifests `deploy/railway/{api,worker,worker-outbound,worker-analytics,kafka-consumer}/railway.json`. O consumidor Kafka também participa do preflight e da identidade de capacidades da frota; manter as mesmas flags nesses cinco serviços. Não copiar a chave para web/menu, variáveis `VITE_*`, banco/config de conexão, logs ou este documento. A API calcula/valida a identidade; `worker-outbound` executa `integration.sync`. Manter também as referências existentes e consistentes de `SECRETS_MASTER_KEY` para decriptar a credencial selada.

### Ordem de ativação (corrigida em 25/09/2026)

A versão anterior deste roteiro emitia o grant antes de ligar a chave e antes da autoridade. O grant deixa a conexão ACTIVE, e o polling começa assim que a chave liga. Os pedidos chegariam antes da autoridade (a conexão só espelha, e nem o ACK sai) e antes do vínculo de itens (o pedido fica retido em `MAPPING_REQUIRED`, fora do grupo **Decidir agora** da Central de Pedidos, onde o cartão da lista mostra o cronômetro "Aceitar em …" e o painel de detalhe do pedido diz "Chegou do iFood. Aceitar confirma no aplicativo e abre a comanda." com o botão **Aceitar pedido**; o iFood cancela pedido não confirmado em 8 minutos). A ordem segura é:

1. **Segredos, com as chaves ainda desligadas.** `IFOOD_PLATFORM_CLIENT_ID` e `IFOOD_PLATFORM_CLIENT_SECRET` no serviço API; `IFOOD_PRODUCTION_GRANT_KEY`, o mesmo valor, nos cinco serviços acima. Publicar e conferir a saúde.
2. **Cadastro e diagnóstico.** **iFood → Nova conexão** e **Verificar acesso** (seção anterior). A conexão continua DRAFT. Com o app atual (sem o módulo Merchant) o esperado é `IFOOD_MERCHANT_MODULE_REFUSED`: a rota do grant repete o diagnóstico e, nesse estado, aceita o grant **com** `merchantProbeWaiver` (passo 5). `IFOOD_MERCHANT_PROBE_FAILED` (5xx/429) é instabilidade do parceiro: repetir. Antes do grant, a loja precisa aprovar o app no **Portal do Parceiro** (conta do restaurante); loja de teste não aprova app de produção.
3. **Chaves ligadas, nos mesmos cinco serviços:** `IFOOD_ORDERS_ENABLED=true` e `INTEGRATION_SYNC_ENABLED=true`. Manter `IFOOD_ENABLED=false`, `INTEGRATION_WRITES_ENABLED=false`, `IFOOD_WEBHOOK_ENABLED=false` e `WEBHOOKS_ENABLED=false`. O preflight exige a chave do grant e o sync quando Orders está habilitado. **Nada roda ainda:** sem grant, a conexão continua DRAFT e o scheduler não a seleciona.
4. **Preparar os pedidos reais**, no cartão da conexão (aparece com a chave ligada e `settings.manage`):
   - **Quem cuida do pedido:** “A venda é nossa”, com “Abrir o pedido aqui” e “Abrir comanda quando o pedido chega” ligados. “Emitir a nota fiscal” fica desligado no piloto. Estoque e caixa se decidem com o restaurante. É a mesma matriz de `GET/PUT /integrations/connections/:publicId/authority`, com justificativa e `expectedUpdatedAt`.
   - **Cardápio do iFood:** cada produto vendido no iFood aponta para o item como ele aparece no cardápio do iFood: pelo nome e, se a loja preencheu, pelo “Código PDV”. Rotas: `GET/PUT /integrations/connections/:publicId/product-links` e `POST …/product-links/:productId/unlink`, com `settings.manage`, MFA recente nas escritas e auditoria. Um produto responde por um item do iFood. Produto sem estação de cozinha entra no pedido, mas não sai comanda.
5. **Grant, por último.** Um super-admin listado em `SUPER_ADMIN_EMAILS`, autenticado com step-up e o contrato HTTP de idempotência vigente, solicita:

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
  "reason": "Motivo operacional desta ativacao restrita",
  "merchantProbeWaiver": {
    "reason": "So com a sonda recusada por modulo (IFOOD_MERCHANT_MODULE_REFUSED): motivo do dono, 20 a 2000 caracteres"
  }
}
```

`merchantProbeWaiver` é opcional e só vale com a sonda recusada por módulo — no rascunho ou na conexão viva que a rota acabou de sondar (fora disso: 400 `IFOOD_MERCHANT_WAIVER_NOT_APPLICABLE`); nesse estado e sem a dispensa, 400 `IFOOD_MERCHANT_WAIVER_REQUIRED`, exceto na renovação de uma conexão viva sob grant que já tem a dispensa. A dispensa fica no grant e na auditoria, e o quadro do console a mostra (`grant.merchantProbeWaiver`).

A rota repete o diagnóstico e exige a mesma revisão testada. O grant fica vinculado a tenant, filial, conexão, aplicativo efetivo decriptado, merchant, versão do adapter, revisão e HMAC da identidade da credencial. Configuração mutável e status ACTIVE isoladamente não autorizam execução. A emissão e a revogação têm auditoria transacional; o grant não é concedido por `settings.manage`. Com o grant, a conexão fica ACTIVE e o polling começa na cadência existente.

A seleção do scheduler, o escopo de pedidos e a validação imediatamente anterior ao HTTP restringem a execução a iFood Orders/Events com grant vigente. Outros módulos permanecem fechados, inclusive propagação de catálogo acionada por produto/estoque. Não conceder capacidades fiscais/catálogo por consequência. Cadastro, diagnóstico e grant não substituem a decisão de autoridade; sem autoridade para comandar o provedor, a fila fica retida mesmo com grant.

**Item retido depois de ativo.** Se um pedido chegar com item sem vínculo (item novo no cardápio do iFood, nome trocado), ele aparece em destaque em **Preparar os pedidos reais**, com o nome e o código do item. Escolher o produto daqui e **Vincular** resolve a pendência, e o pedido entra na fila na próxima leitura (até 30 segundos). Todas as pendências do mesmo item saem juntas.

## Verificação real e interrupção

Com autorização explícita para um pedido real controlado, conferir polling na cadência existente, entrada do pedido na filial correta, aceite manual (pedido no grupo **Decidir agora** da Central de Pedidos, dentro do cronômetro "Aceitar em …" do cartão da lista; no painel de detalhe do pedido, "Chegou do iFood. Aceitar confirma no aplicativo e abre a comanda." e o botão **Aceitar pedido**), preparo, pronto/despacho aplicável e estado no parceiro. Conferir o journal e ACK dos eventos após o commit. Em produção os ACKs têm recibos duráveis com merchant, revisão, IDs de eventos e grant; retentativa após reinício exige o mesmo vínculo. Crash antes do commit final pode depender da redelivery natural no próximo polling. Observar ausência de chamadas a outros módulos e de execução de comandos legados NULL. Registrar evidência de cada etapa, sem dados pessoais/segredos nos logs compartilhados.

O vencimento agora avisa fora do console: o motor de alertas operacionais abre `CHANNEL_GRANT_EXPIRING` (WARNING) quando o grant vigente vence em até 5 dias e `CHANNEL_GRANT_EXPIRED` (CRITICAL) quando uma conexão ACTIVE/DEGRADED fica sem grant vigente (vencido ou revogado sem substituto), um alerta por conexão e por faixa, só em produção e com `IFOOD_ORDERS_ENABLED` ligado (o mesmo par de condições que faz o scheduler chegar a olhar o grant: com o piloto desligado, renovar não devolveria o polling e o alerta não abre); o CRITICAL chega por Web Push aos usuários da filial com `alert.manage` que tenham um aparelho inscrito, inclusive no silêncio noturno, e os dois aparecem na Central de alertas do restaurante. `CHANNEL_GRANT_EXPIRED` também abre, com `metadata.reason: STALE`, quando o grant vivo não bate com a identidade efetiva da conexão (aplicativo, loja, credencial, versão do adapter ou revisão — o mesmo `stale` do console; `metadata.changed` lista o que divergiu), e com `metadata.reason: BLOCKED` quando a credencial selada ou a loja da conexão não é legível (`metadata.identityError`); nos dois casos a saída é emitir um grant novo pela rota do passo 5. A identidade é lida com a mesma função do console e fica em cache por conexão (chave: ref do segredo, configuração, revisão e adapter), então o cofre não é aberto a cada varredura; sem `IFOOD_PRODUCTION_GRANT_KEY` ou sem a chave-mestra no processo do motor, o alerta de identidade não abre (é erro de deploy, vai para o log) e só o calendário é avaliado. Antes de vencer, repetir a rota de grant com nova validade/evidência. O console da plataforma mostra "Vence em breve: {{date}}. Renove antes." a partir de 5 dias antes do fim, para quem abrir o console; e-mail de vencimento não existe. Renovação da **mesma identidade ainda vigente** preserva id e grantedAt para não interromper pedidos e ACKs em curso. Grant expirado/revogado ou fonte diferente exige nova autorização; não herda a fila anterior. Trocar client, merchant, credencial ou adapter altera a revisão e invalida a autorização antiga. Rewrap do mesmo segredo preserva sua identidade.

Para interrupção imediata por conexão, usar PAUSED na central. Para revogar a autorização, super-admin com step-up usa `POST /platform/tenants/:tenantId/integrations/branches/:branchId/ifood-production-grants/:grantId/revoke`, corpo `{"reason":"Motivo auditavel da revogacao"}`. Para interromper o piloto inteiro, desabilitar `IFOOD_ORDERS_ENABLED` nos serviços backend. Não apagar ou abandonar a fila para simular desligamento. Pausa/revogação impedem novas chamadas; uma chamada já despachada pode precisar de reconciliação com o parceiro.
