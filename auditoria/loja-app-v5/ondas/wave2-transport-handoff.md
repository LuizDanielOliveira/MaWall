# Onda 2 — contrato de transporte e autoridade v5

Data: 30/09/2026. Checkout autoritativo: `C:\Users\Luiz\Documents\GitHub\MaWall`, branch `feat/loja-app-v5`. HEAD observado ao fechar as primeiras provas: `8a8bb7a03e9fc302acf3fad7bf74affd46ab74fe`; HEAD no PG final: `15cc097a4396b0b3fa9b3811c2c1a7ec41180b66` (commit S1 em caminhos disjuntos). Este checkpoint e trabalho local adicional, ainda sem commit/push/publicacao pelo writer de transporte. Outros writers editaram menu/web em caminhos disjuntos.

## Resultado e limite de ativacao

Backend aditivo preparado para conta autenticada e QR TABLE, com contexto duravel nao autorizante, revalidacao da sessao na execucao e recuperacao que so le recibo. As funcoes de pagamento, providers, idempotencia financeira e os 23 hashes do trilho foram preservados. O dono esclareceu nesta sessao que congelar significa manter o pagamento funcionando: alterar uma costura auxiliar pode ser legitimo, mas deve ter diff e provas; nenhum repin silencioso ocorreu nesta frente.

**Nao e certificacao de ativacao v5.** Nesta release o telefone identifica apenas um perfil local do aparelho. Nao prova posse, nao abre conta/historico privado/enderecos/saldo de um numero. `PUBLIC_CUSTOMER_LOGIN` e `PUBLIC_TABLE` continuam desligadas; nenhum ajuste Railway/CAPTCHA/SMS/credencial foi feito por esta frente. SMS/Twilio e CAPTCHA sao preparacao separada da root. O limite de bundle antigo descrito abaixo continua requisito de ativacao futura e nao interrompe S1/S5/checkout guest atual.

## Contrato para o dispatcher da UI

### Identidade do comando e credenciais

O corpo novo e marcado explicitamente com `orderProtocol: 'v5'`. O transporte envia `x-public-order-protocol: v5`. Header e marcador devem concordar. `Idempotency-Key` continua igual a `clientRequestId`, mantendo a mesma UUID e os mesmos bytes canonicos durante recovery.

Refs opcionais nao secretas e nao autorizantes:

- `customerContextRef: 'account:v1:<account UUID v4>'` identifica a conta original. O Bearer opaco autentica essa mesma conta no tenant da loja; token vencido/revogado/de outra conta/tenant recebe 401, nunca fallback anonimo.
- `tableContextRef: 'table:v1:<table UUID v4>:<tableSession UUID v4>'` identifica mesa e atendimento original. `tableToken` fornece a prova QR efemera no request, sem entrar no snapshot/journal canonico.

`POST /public/v1/s/:storeSlug/auth/otp/verify` devolve `account.customerContextRef`; `GET /public/v1/s/:storeSlug/me` devolve `customerContextRef` no topo do perfil. O ref e estavel entre rotacoes de token; nao substitui o token. Nao derivar historico pelo telefone.

`GET /public/v1/s/:storeSlug/table/:tableToken` recebe opcionalmente `x-public-order-protocol: v5` e responde:

```json
{ "tableLabel": "Mesa 12", "sessionOpen": true, "tableContextRef": "table:v1:<table>:<session>" }
```

Sem atendimento aberto, `tableContextRef` e `null`. Sem header opt-in, permanecem exatamente os dois campos legados `tableLabel` e `sessionOpen`.

`POST /quote` aceita marcador e `customerContextRef`; Bearer autentica a conta para beneficios. Contexto de conta incompatível recebe 401 antes de beneficio, sem fallback. `TABLE` usa sua propria capacidade global e cotacao sem endereco/rota, preservando a recusa de cupom na mesa. Ref/token TABLE sao necessarios no placement, nao na previa sem beneficio de conta.

### Placement

`POST /public/v1/s/:storeSlug/orders` continua sendo o endpoint atual, com o mesmo DTO financeiro e a mesma ordem de fases. Os tres novos campos sao metadata de admissao. A autoridade de conta e de recibo e conferida **antes do kernel**, incluindo requests que ja possuem receipt COMPLETED; execute-only sozinho nao bastaria, porque replay pula a precondition.

Conta nova executa so com capacidade/prerequisitos globais e setting da filial ligados. Dentro do handler transacional, a ordem e **Account FOR SHARE → Session FOR SHARE**; token, identidade, revogacao/validade, conta nao apagada e setting sao relidos. Essa ordem acompanha eliminacao/rotacao, que atualizam Account antes de Session. A eliminacao altera a chave unica phoneE164, enquanto o login comum atualiza campos nao chave; a diferenca de locks PG e provada separadamente. Logout/erasure que revogou antes da trava vence. Request admitido antes da revogacao pode concluir; nao ha cancelamento retroativo.

Na primeira admissao/quote, o touch normal de atividade pode ocorrer fora da transacao do kernel. Na leitura de receipt e na revalidacao sob trava, o resolver e usado sem touch: isso elimina writes na leitura e upgrade SHARE→UPDATE na execucao. Todos os predicados de validade continuam sendo verificados.

TABLE resolve a sessao OPEN na admissao e grava `PublicOrderTicket.tableSessionId`. Antes de criar o ticket, trava Bill→Table, relê a identidade/status da sessao e QR ativo. Fechar/reabrir a mesa ou rotacionar QR durante a espera recusa o novo comando. O aceite exige a mesma sessao persistida; tickets antigos com ref nulo mantem a comparacao temporal `openedAt <= ticket.createdAt`. O OrdersService continua sendo a unica primitiva que materializa pedido/conta/estoque.

Pagamento de TABLE continua na mesa com o garcom. A frente nao adiciona online payment, cupom na conta compartilhada ou novo provider. Os fences existentes de prepay, limites, reservas, valores, meio de pagamento e estado financeiro permanecem.

### Recovery somente leitura

Nova rota:

```http
POST /public/v1/s/:storeSlug/orders/receipt
x-public-order-protocol: v5
Authorization: Bearer <token atual da conta original, quando aplicavel>
Content-Type: application/json
```

```json
{
  "orderProtocol": "v5",
  "clientRequestId": "<UUID original>",
  "customerContextRef": "account:v1:<conta original>",
  "tableContextRef": "table:v1:<mesa original>:<atendimento original>",
  "tableToken": "<QR efemero, somente quando TABLE>"
}
```

Campos de conta/TABLE sao condicionais. Conta ligada a TABLE exige as duas autoridades. Uma UUID sozinha nao autoriza o recibo. Sem conta e sem TABLE, o novo endpoint recusa; guest legado continua com seu caminho atual de replay.

Respostas HTTP 200/no-store:

```json
{ "state": "COMPLETED", "receipt": { "trackingToken": "<token>", "status": "PENDING_REVIEW", "totalCents": 3000 } }
{ "state": "IN_PROGRESS" }
{ "state": "ABSENT" }
```

`scheduledFor` so aparece no receipt quando presente. Nao ha PAN/CVV, payload de provider, Pix, charge ou 3DS na resposta ou caminho deste endpoint. Ele nao chama create, executePrecondition, fases de pagamento ou replay financeiro.

`IN_PROGRESS` cobre a trava ocupada, journal pendente/failed ou visibilidade conservadora. `ABSENT` e apenas uma observacao autorizada neste instante; outra execucao pode comecar depois. **Nenhuma destas respostas autoriza descartar UUID ou criar outro pedido depois de unknown.** Uma recusa posterior (401/403/404/409/429/5xx) tambem nao prova que a tentativa anterior nao commitou.

Conta autentica toda consulta antes de revelar presenca do journal. Leitura ja autorizada pode concluir depois de logout, como linearizacao usual de guard; a chamada seguinte recusa antes da inspecao. Recuperacao de receipt valido nao depende de manter ligada a capacidade de nova admissao da conta.

QR original com hash igual ao ticket permite somente o receipt da UUID original naquele atendimento, mesmo apos rotacao/fechamento. QR novo ativo permite receipt somente da mesma mesa e **mesma sessao persistida ainda OPEN**. Novo atendimento da mesma mesa nao herda recibos do anterior. Ref de sessao, UUID do ticket ou mesa sem QR nao autenticam.

### Persistencia e segredo

Preservar D28: QR pode ficar em `sessionStorage` na chave aprovada `shop:table:v1:<slug>`, TTL 4h; fragmento lido uma vez e removido via replaceState. QR nao entra em snapshot/journal persistente de localStorage. Token de conta segue seu contrato tenantRef/S21; nao trocar tenant ou conta de um snapshot em recovery. Reautenticacao da **mesma** conta pode usar token novo, mantendo ref e UUID originais.

O tombstone confirmado legado nao conserva refs. O dispatcher deve copiar seu contexto nao secreto necessario para rastreamento TABLE antes de confirmar/descartar o snapshot, sem guardar QR em tombstone persistente. Essa costura ainda precisa prova de navegador/UI; este backend nao afirma que o dispatcher foi integrado.

## R01–R07 e limite concreto do bundle antigo

| Item | Backend preparado / limite |
| --- | --- |
| R01 | Endpoint atual aceita transporte explicitamente autenticado. UI precisa dispatcher explicito; nao existe callback oculto ou interceptacao global de fetch. |
| R02 | Primeiro APP_GUARD, limitado a handlers marcados orders/quote/receipt, confere caller antes CSRF/throttle/pipes. Marcador/header incompatíveis recebem 503 sem `code`, sem efeito/autoridade. Bundle antigo/upstream continua limite abaixo. |
| R03 | ABSENT/recusas nao sao prova retroativa. UI deve conservar unknown/UUID/contexto e nao reconstruir corpo por conta/QR novos. |
| R04 | Leitura autorizada antes kernel; execucao revalida sob trava. Receipt HTTP separado nao chama money replay. Logout concorrente tem limites de linearizacao documentados e testes PG. |
| R05 | Sessao TABLE duravel, releitura Bill→Table e aceite da identidade exata; fallback temporal apenas para ref legado nulo. |
| R06 | Receipt nao inicia Pix/3DS; UI ainda deve preservar contexto de tracking ao criar tombstone. |
| R07 | Conta/quote estritos em v5; legacy continua bearer opcional historico. UI precisa invalidar quote ao trocar conta/modalidade/atendimento. |

Ensaio executavel: `wave2-legacy-protocol-probe.mjs`, usando API/parser/journal congelados reais, servidor HTTP local e catch equivalente ao App congelado (predicados conferidos contra fonte).

| Resposta recebida pelo bundle antigo para active v5 unknown | UUID/snapshot conservados? |
| --- | --- |
| Guard de protocolo Nest, 503 sem code (`http_503`) | Sim |
| Upstream 403 sem code (`http_403`) | **Nao** |
| Upstream 429 sem code (`http_429`) | **Nao** |
| CSRF 403 `ORIGIN_REQUIRED_UNSIGNED_MUTATION` | **Nao** |
| Rate dependency 503 `RATE_LIMIT_DEPENDENCY_UNAVAILABLE` | **Nao** |

Primeiro APP_GUARD evita os guards Nest da tabela para caller incompatível dentro Nest. Proxy/WAF/middleware (inclusive body parser) podem responder antes dele. Um bundle ja carregado nao recebe correcoes do novo catch. Portanto esta frente **nao prova interoperabilidade universal com abas antigas** e nao autoriza ativacao v5 antes da matriz cross-tab/unknown/upstream. Antes do dispatcher v5, todas as instancias da API precisam reconhecer o novo contrato; uma instancia antiga pode recusar metadata em whitelist antes da fronteira nova. Nao criou journal paralelo: isolamento de namespace sem prova de exclusao mutua permitiria outro UUID da mesma sacola. O comportamento guest atual continua; root decidiu manter v5 placement off nesta release enquanto fecha esta matriz.

## Costuras alteradas e invariantes

- Novos arquivos `public-order-context.ts`, `public-order-context.service.ts`, `public-order-protocol.guard.ts`, `public-order-receipt.controller.ts`, `public-order-table-binding.ts`; unidades `public-order-context.spec.ts` e `public-order-protocol-http.spec.ts`.
- `public-store.controller.ts`: DTO/header/contexto antes kernel, execute-only no handler, TABLE capability propria na quote/admissao. Fases Cartao/Pix e calls originais mantidas.
- `public-order.service.ts`: compara ref de conta/destino, persiste sessao TABLE e trava/rele na admissao; nenhum policy/provider congelado alterado.
- `public-order-inbox.service.ts`: le sessao duravel no aceite; retain legacy temporal fallback.
- `customer/store-customer-account.service.ts`: refs no verify/perfil; `store-customer.guard.ts`: opcao interna sem touch (default legado continua true).
- DTOs `create-public-order.dto.ts`, `public-quote.dto.ts`; lookup opt-in `public-branches.service.ts`/`public-catalog.controller.ts`; wiring `public-store.module.ts` e primeiro guard em `app.module.ts`.
- Extensao **aditiva** em `domain-events/idempotency.service.ts`: `inspectTransactionalPresence` usa os helpers privados atuais de particionamento/chave/trylock. `runTransactional`, seus pins e sua politica permanecem intocados. Inspecao nao cria journal/efeito.
- Schema/migracao `20260930100000_contexto_duravel_do_pedido_na_mesa`: uma coluna nullable de atendimento, CHECK DINE_IN e FK tenant+branch+sessao RESTRICT. Nenhuma coluna financeira alterada; registros antigos continuam null. Migration deve anteceder API que seleciona esta coluna, mesmo com feature off; reaplicar so por processo de release autorizado.
- Inventarios auth/authority/HTTP-idempotency incluem a nova leitura; pin do inventario de rotas atualizou somente pela nova rota READ_ONLY_POST. Nao e pin do congelamento financeiro.
- D24 no gate `check-public-store-isolation.mjs`: unica nova permissao Account.findFirst tenant+id autenticado para revalidar erasedAt; nenhum telefone/historico/consulta sem tenant. Sem alteracao da catraca global.

## Provas locais e pendencias

Node 22.23.3. A bateria ampla dirigida passou **11 suites/181 unidades**, incluindo freeze **23/23**, controller real com equivalencia de guest para todos os seis paymentIntents (mesmos codecs/kernel/fases/resposta), HTTP Nest com CSRF real, DTO whitelist, incompatibilidade antes efeitos, 401/403 genuinos sem mascaramento, refs/QR/sessoes e inventarios. Apos adicionar Account→Session, a repeticao das quatro suites afetadas passou **87/87**, novamente com freeze 23/23.

PostgreSQL descartavel final: **3 suites/38 testes** (`idempotency-kernel`, `table-qr`, `store-customer`). Banco `mawall_test_20260930113556329_96a2523bacae` criado, 286 migrations aplicadas e removido pelo runner. Provas: trylock observa execucao ainda nao commitada; commit→COMPLETED e rollback→IN_PROGRESS, lookup nao modifica journal/audit; Bill→Table com close apos primeira leitura recusa antes de ticket; receipt nao chama Card/Pix; original/rotated QR obedecem sessao persistida; sessao SHARE impede UPDATE concorrente; revoke antes revalidacao recusa; leitura admitida antes de logout pode terminar, nova leitura recusa e lastSeenAt nao muda. Nenhum dado do banco dev foi apagado.

Barreiras reais adicionais: o controle Session-first reproduziu **deadlock P2034** contra `anonymizeStoreCustomerAccount` e INSERT Ticket/FK. UPDATE de login em lastLoginAt/privacyNoticeVersion admite KEY SHARE concorrente; a anonimização altera phoneE164 em chave unica e bloqueia KEY SHARE NOWAIT (**55P03** no driver). Com **Account→Session**, eliminacao que ganha a trava termina e a admissao recusa 401 sem ticket; execucao que ganha termina, depois a eliminacao real desvincula o ticket e revoga a sessao. O defeito deixou de ser inferencia: foi reproduzido no controle do algoritmo anterior, com as duas direcoes do novo algoritmo verdes.

CORS de socket Nest com a mesma ligacao BrowserOriginPolicy/callback/prefixo do bootstrap: OPTIONS orders, orders/receipt e quote refletem **Authorization, Content-Type, Idempotency-Key e x-public-order-protocol** para a origem publica permitida, sem credentials. Origem publica na rota administrativa e origem estranha na rota publica nao recebem allow-origin. Nenhuma mudanca em CORS de produto foi necessaria; esta prova nao simula regras adicionais de proxy/WAF.

Primeiros ensaios falharam por stubs/expectations que nao conheciam os campos/queries novos e por nomes errados de metodos/fixtures em testes novos; corrigidos antes dos resultados finais acima. A primeira repeticao das barreiras adicionais passou 37/38: o lock ocorreu, mas o teste buscava SQLSTATE em meta.code; Prisma 7 entrega esse codigo em meta.driverAdapterError.cause.originalCode. A assertion foi corrigida sem alterar produto, e a repeticao final passou 38/38. Os resultados nao sao certificacao de producao.

Gate publico: 78 arquivos/293 queries/zero violacoes +32 autotestes, repetidos depois da ordem Account→Session. Tenant scoping: 2815 queries, nenhuma nova sem tenant; uma melhoria detectada sem afrouxar catraca. Inventario de integracao: 857 specs registrados. API build focado passou no checkpoint anterior aos ultimos ajustes de touch/precondition e Account→Session; **typecheck final da API passou depois de todas as mudancas de produto**. A ordem final recebeu unidades, PostgreSQL real e lint acima. Lint focado nos cinco arquivos de costura/testes passou sem erros/avisos, pagando tambem um unsafe-return preexistente no proxy de testes, sem elevar teto. Diff-check passou. Fullgate e navegador real do dispatcher ainda pertencem ao fechamento da campanha.

Revisao independente estreita do writer A1: releu Account→Session, o resolver sem touch e `PrismaService` reutilizando a transacao ambiente, confirmando que as travas duram ate o commit externo do kernel. Nao encontrou bypass/race concreta nessa costura; nao executou uma segunda bateria PG, portanto a prova executada e a acima. A root tambem releu protocolo/autoridade/recibo/inspecao/locks TABLE e pediu a prova CORS, agora concluida.

Pendencias antes de ativar conta/TABLE: integracao UI/cross-tab/recovery completo e antiga aba/upstream; profile local nao vira server-auth por numero; SMS provider credenciais e CAPTCHA/CSP/action/hostname preparados/certificados separadamente; tracking D30/tombstone conforme contrato; prova de staging/producao/migration; ativacao deliberada dos flags. Demais gaps historicos de thanksPoints/privacy/realtime/admin estao no handoff de readiness e plano, sem declaracao falsa de concluido.
