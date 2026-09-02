# Onda 3 — Comercial, Integrações e Onboarding

## Superfícies entregues

| URL                                  | Público                      | Contrato principal                                                  |
| ------------------------------------ | ---------------------------- | ------------------------------------------------------------------- |
| `/app/integrations`                  | gestor com `settings.manage` | providers, connections, data health, runs e reconciliation issues   |
| `/app/settings/subscription`         | gestor com `settings.manage` | assinatura, entitlements e uso agregado do tenant                   |
| `/app/onboarding`                    | gestor com `settings.manage` | onboarding persistido, etapas, bloqueios e conclusão                |
| `/platform/tenants/:id/summary`      | superadmin                   | detalhe do tenant e ações administrativas existentes                |
| `/platform/tenants/:id/plan`         | superadmin                   | assinatura, uso e administração comercial protegida por step-up MFA |
| `/platform/tenants/:id/onboarding`   | superadmin                   | jornadas por tenant/filial, somente leitura                         |
| `/platform/tenants/:id/integrations` | superadmin                   | conexões e saúde por filial, somente leitura                        |
| `/platform/tenants/:id/data-health`  | superadmin                   | registros, pendências, sync e staleness por filial                  |
| `/platform/tenants/:id/impact`       | superadmin                   | estado seguro sem agregação cross-tenant; orienta impersonação      |

As URLs são refresh-safe e respondem a voltar/avançar do navegador. O drawer do superadmin expõe semântica de diálogo, fecha com `Escape` e mantém cada aba como link real.

## Centro de integrações

O wizard cria apenas conexões `SHADOW_READ_ONLY`. A criação, as alterações sensíveis e o teste que pode ativar/degradar uma conexão continuam sujeitos ao step-up MFA da API; a interface usa o fluxo global já existente quando recebe a exigência do backend. Testes nunca reativam conexões pausadas ou desconectadas e descartam o resultado se o estado mudar durante a chamada externa.

- `fixture-br-pos`: dataset determinístico de validação. Não é apresentado como integração produtiva.
- `csv-br-pos`: aceita somente `sourceRef` gerenciado pelo servidor. Não existe upload local implícito.
- `nuvem-fiscal`: fixa `environment: sandbox`, consulta apenas documentos fiscais e não é descrita como emissor ou substituto fiscal.

Para Nuvem Fiscal, a credencial é digitada em campo `password`, enviada uma única vez por TLS ao endpoint protegido por step-up e removida do estado do wizard em `finally`, inclusive em erro. O backend devolve um handle `scoped:v*` ligado ao tenant, filial e provider; somente esse handle segue para a criação da conexão. O texto puro nunca entra no `config`, na revisão visual ou em logs do frontend. `clientId` permanece configuração não secreta. A interface também mostra teste, enqueue de sync manual no worker (`202 PENDING`), reconciliação, timeline das últimas execuções, registros, erros, pendências e indicação de leitura desatualizada.

Cada conexão, execução e registro ingerido carrega a versão do contrato do
adapter. Uma execução com versão diferente da conexão ou do binário atual falha
fechado; registros ligados a um run possuem FK composta de versão, e triggers
de banco impedem criar run/webhook novo com versão divergente sem apagar o
histórico de versões antigas após um upgrade.

O replay integral exige step-up, confirmação exata do `publicId` e justificativa
de 12–500 caracteres. Cursor, watermark, run marcado `replayFromStart` e auditoria
são atualizados na mesma transação sob advisory lock. O worker entrega `cursor:
null` ao primeiro pull e nunca reutiliza silenciosamente o cursor anterior.

A reconciliação escolhe deterministicamente o estado mais recente de cada
identidade, exclui identidades cujo estado atual é `DELETE`, verifica mappings e
o checksum exato do espelho fiscal e materializa pendências recuperáveis. O gate
só aprova amostra não vazia com cobertura `≥ 95%`; ausência, drift fiscal ou
drift da versão do adapter impedem aprovação.

O fluxo de mapping também oferece sugestões em lote somente para identidades
exatas e não ambíguas. O backend recalcula as sugestões dentro da transação,
exige step-up, confirmação do `publicId` e justificativa auditável, e rejeita o
lote inteiro se a origem, o alvo ou a revisão tiverem mudado. Mappings removidos
são arquivados em vez de apagados; tombstones de snapshot, alterações no alvo
local e divergências de valor invalidam a reconciliação.

Webhooks recebidos do provider usam segredo e revisão próprios. A rotação do
HMAC não reinicia o cursor de leitura nem altera a identidade semântica da
fonte; ela cerca receipts em processamento, incrementa somente a revisão do
segredo e permite que o mesmo `providerEventId` seja recebido com segurança na
nova revisão. A persistência do receipt e dos registros externos permanece
atômica e vinculada à versão do adapter e à revisão de execução verificadas.

## Contrato público e SDK

A Partner API v1 já existe no código como superfície read-only, escopada por
tenant, aplicação e, quando aplicável, filial. O OpenAPI é servido em
`/api/openapi/v1` e `/api/openapi/v1.json`; os recursos versionados ficam sob
`/api/v1`, usam `X-API-Key`, erros `application/problem+json` e cursor opaco
assinado. O SDK TypeScript inicial fica em `packages/api-client`.

Isso comprova a existência do contrato e do cliente, não a estabilidade eterna
da versão nem a homologação com parceiros externos. A matriz final da Onda 3
deve recompilar o pacote de contratos e o SDK, executar o E2E HTTP completo e
confirmar o artefato OpenAPI antes da promoção.

## Portal de webhooks e entregas

O Centro de Integrações inclui o journal visual de webhooks. Ele lista endpoints, assinaturas públicas e somente os metadados allowlisted de entrega: evento, versão, estado, tentativas, HTTP, código de erro e tempos. O payload não é solicitado pelo endpoint, projetado pelo helper de UI ou renderizado.

- A gestão explícita de `PartnerApplication` permite criar a primeira aplicação, escolher tenant/filial, ambiente, validade e escopos mínimos; também emite credenciais adicionais e revoga cada chave separadamente.
- A chave da Partner API é retornada com `Cache-Control: no-store`, não passa pelo cache de mutations e usa o mesmo diálogo efêmero com cópia segura e confirmação de guarda. Um tenant vazio consegue completar todo o bootstrap pela interface.
- Prefixos listados usam a mesma representação pública entregue na criação; o marcador interno de ambiente nunca é exposto como parte da credencial.
- A criação de endpoint continua exigindo a seleção de uma `PartnerApplication` ativa; não há criação implícita ou vínculo oculto.
- Apenas o catálogo público versionado pode ser selecionado. A validação local antecipa a política do servidor: HTTPS sem credenciais, query, fragmento ou porta alternativa; DNS e faixas privadas continuam validados pelo backend.
- Criar, pausar/ativar/desabilitar, rotacionar e reenfileirar usam os endpoints sujeitos ao step-up MFA global.
- O segredo de assinatura de criação/rotação não passa pelo cache do React Query, storage ou logs. Ele vive somente no diálogo efêmero, usa Clipboard API, exige confirmação de guarda e é apagado ao concluir.
- Na rotação, a interface mostra a nova chave, a anterior e `previousKeyValidUntil`, tornando explícito o cutover agendado. O backend continua assinando com a chave anterior até o prazo e promove a pendente atomicamente, antes de assinar a primeira tentativa de envio posterior; uma nova rotação concorrente é recusada sem sobrescrever o segredo já exibido.
- Replay é oferecido nos estados aceitos pelo contrato (`PENDING`, `DELIVERED`, `FAILED` e `DEAD_LETTER`) e bloqueado durante `PROCESSING`, sempre com confirmação de possível redelivery; o backend continua sendo a autoridade do CAS e da auditoria.

## Comercial e implantação

O painel comercial não cria limites no cliente. Ele exibe exatamente o plano efetivo, capacidades, overrides, consumo confirmado e reservas ativas retornados pela API. Uso e quotas são do tenant inteiro, não da filial ativa.

No superadmin, a aba de plano também permite atribuir uma versão publicada, mudar o estado da assinatura, conceder um override temporário ou revogá-lo. Todas as mutações sensíveis mostram o tenant e a mudança antes da confirmação, usam os endpoints administrativos sujeitos a step-up MFA e permanecem auditadas no backend. A chave idempotente de atribuição/override é mantida durante retentativas da mesma operação para impedir duplicação quando a resposta de rede for perdida.

O onboarding cria as etapas canônicas no backend, persiste estados `PENDING`, `IN_PROGRESS`, `BLOCKED`, `COMPLETED` e `SKIPPED`, exige motivo de bloqueio e registra evidência mínima do operador. A conclusão só aparece quando o backend declara o run `READY`.

## Estados e responsividade

Todas as superfícies possuem loading, erro recuperável, vazio e atualização em segundo plano sem apagar a última leitura. Integrações, onboarding e comercial são carregados em chunks separados. Há layouts específicos até 390 px, navegação por teclado e regiões de status/alerta anunciáveis.

Toda transição de identidade — restauração, login, MFA, logout, expiração e reautenticação — cancela requisições do React Query e limpa, de forma síncrona, queries e mutations antes da próxima sessão. Assim, chaves fixas de consulta não podem reapresentar dados de um tenant anterior durante a troca de conta.

## Limites intencionais

1. `csv-br-pos` falha fechado com `CSV_SOURCE_LOADER_DISABLED` até um `CSV_SOURCE_LOADER` seguro ser registrado no módulo de integrações.
2. Nuvem Fiscal usa handles `scoped:v*` do `INTEGRATION_SECRET_RESOLVER`, além de credencial válida e transporte de rede do ambiente. O escopo atual é sandbox, somente leitura.
3. Não há endpoint de impacto cross-tenant. O superadmin não recebe totais inventados; deve entrar no contexto do tenant/filial.
4. Pausar/desconectar existe no contrato atual; reativação exige nova configuração porque a API não expõe transição de retomada. A interface remove Testar e Sincronizar nesses dois estados e explica o bloqueio; o backend também rejeita essas operações.
5. Os checks de acessibilidade combinam contratos estáticos e navegação real em
   Chrome/Edge headless, nos viewports desktop e mobile. Eles não substituem
   auditoria WCAG manual com leitor de tela e tecnologia assistiva real.
6. O consumer Kafka e as lanes `critical`, `outbound` e `analytics` foram
   promovidos como processos separados no Railway. Broker privado, TLS/SCRAM,
   tópicos/DLQ, Inbox e canários de restart/deduplicação estão registrados em
   `docs/onda3-production-acceptance-2026-07-15.md`.
7. Desabilitar o segundo fator de uma conta não desabilita o `StepUpGuard`.
   Canários que criam, rotacionam, aplicam mappings, fazem replay ou alteram
   assinatura exigem uma sessão MFA válida no momento da operação.

## Evidência de qualidade

- 38 contratos determinísticos de acessibilidade: aprovados no checkpoint atual;
- baseline estático de segurança web: aprovado no checkpoint atual;
- budgets gzip na última execução registrada: entry 156.61/165 KiB, CSS global
  94.57/100 KiB, maior rota lazy 63.11/70 KiB e caminho inicial do dashboard
  277.44/300 KiB;
- build TypeScript/Vite, lint imutável, testes web, orçamento do bundle e browser
  dinâmico fazem parte do workflow obrigatório do SHA de fechamento;
- a auditoria final cobre login, impacto, integrações, onboarding, assinatura e
  superfícies comerciais nos viewports desktop e mobile. O aceite continua
  condicionado ao workflow `CI` e ao workflow `Security` verdes no mesmo SHA;
- a promoção, os canários e os limites externos estão consolidados em
  `docs/archive/2026-07/onda3-completion-audit-2026-07-15.md`.
