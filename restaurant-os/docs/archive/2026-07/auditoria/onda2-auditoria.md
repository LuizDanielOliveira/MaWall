# Auditoria — Mapbox, geocoding, coordenadas e rota (somente leitura)

## 1. Provedores em uso hoje

| Provedor | Onde entra | Arquivo:linha |
|---|---|---|
| **Nominatim (OSM)** | ÚNICO geocoder do sistema. Endereço → lat/lng. | `services/api/src/delivery/geocoding-provider.ts:21` (base), `:32` (query) |
| **Mapbox Directions `driving-traffic`** | 1ª opção de roteamento de rua, com trânsito ao vivo | `services/api/src/delivery/routing-provider.ts:179` |
| **Mapbox Isochrone** | Polígonos de alcance 10/20/30 min | `routing-provider.ts:94` |
| **OSRM público** | 2ª opção de roteamento (fluxo livre, sem trânsito) | `routing-provider.ts:62`, `:223` |
| **Haversine (linha reta)** | 3ª opção + **base de TODAS as taxas/distâncias/otimização multiparada** | `services/api/src/core-ai/routing/route-optimizer.ts:51` |
| **Mapbox GL JS v3 (CDN, sem npm)** | Motor de mapa do frontend, estilo `mapbox/standard` | `apps/web/src/lib/mapbox-gl-loader.ts:144`, `apps/web/src/components/delivery/MapboxDeliveryMap.tsx:105` |
| **Leaflet 1.9 + tiles CartoDB Voyager** | Fallback quando não há token público | `apps/web/package.json:27`, `RoutesDeliveries.tsx:439-449` |

Consumo do geocoder: `delivery.service.ts:1445` (origem da filial), `:1492` (criar entrega), `:1616` (cotação). Consumo do roteador: `delivery.service.ts:1049` (dispatch), `:1123` (opções de rota), `:1606` (isochrone).

**Duas ausências que importam:**
- `services/api/src/public-store/` **não tem uma única linha de endereço/coordenada** (grep vazio no diretório inteiro). `PublicOrderTicket` já tem as colunas `addressLabel/addressNumber/addressComplement/latitude/longitude/distanceMeters` (`schema.prisma:659-664`), mas `public-order.service.ts:157-173` grava o ticket com `channel: OrderChannel.TAKEAWAY` fixo e nunca preenche nenhuma delas. A decisão nº 1 do dono (entrega com localização exata na v1) hoje tem esquema e zero implementação.
- **Não existe GPS real de entregador em lugar nenhum.** Grep por `geolocation|watchPosition|getCurrentPosition|courierLat|lastKnown` em `apps/web/src` e `services/api/src` retorna vazio. `Courier` (`schema.prisma:1326-1347`) não tem lat/lng nem `lastSeenAt`. A moto que anda no mapa é **simulação por relógio**: posição = tempo decorrido ÷ ETA (`apps/web/src/components/delivery/geo-sim.ts:165-186`, loop em `MapboxDeliveryMap.tsx:757-773`).

---

## 2. Onde a precisão se perde

**(a) O geocoder não sabe se acertou o número da casa.**
`geocoding-provider.ts:32` pede `limit=1&addressdetails=0` e `:52-56` pega `data[0]` cegamente. Sem `addressdetails`, `place_rank`, `type`/`class` ou `importance`, é **impossível distinguir** um match de porta (rooftop) de um centroide de rua, de bairro ou de cidade. "Rua X, 500, São Paulo" que só bate na cidade volta como coordenada válida, a taxa é calculada dela, o entregador é mandado para lá. **Este é literalmente o "fallback silencioso para um ponto genérico"** — e ele é o caminho normal, não o de exceção.

**(b) O número da casa é jogado fora.**
`delivery.service.ts:1545` grava `addressLine: geo.label`, ou seja, o `display_name` do OSM — e `:1546` grava `neighborhood: null` fixo. O que o operador digitou (número, apto, bloco, ponto de referência) **desaparece**. Um match a nível de rua produz um `display_name` sem número nenhum, e é isso que chega ao entregador. `DeliveryOrder` (`schema.prisma:1357-1358`) só tem `addressLine` e `neighborhood`: não há `addressNumber`, `addressComplement`, `reference` nem `postalCode`.

**(c) Taxa e raio cobrados em linha reta, com o roteador de rua disponível ao lado.**
`delivery.service.ts:1508-1520` (criar) e `:1633-1641` (cotar) usam `haversineMeters` para decidir faixa de taxa e `outOfRange`. `overview` também (`:183-187`). Um cliente a 2,9 km em linha reta pode estar a 5,5 km de rua (rio, mão única, acesso). Cobra-se a faixa errada e promete-se um prazo impossível — com o `RoutingProvider` injetado no mesmo construtor (`:138`).

**(d) Três velocidades médias diferentes para a mesma cidade.**
`route-optimizer.ts:16` `AVG_SPEED_KMH = 18`; `routing-provider.ts:18` `AVG_KMH = 18`; `delivery.service.ts:208` `Math.round(distanceFromStore / 420)` — 420 m/min ≡ **25,2 km/h**. A mesma entrega recebe ETA diferente conforme o caminho de código que a calculou.

**(e) Degradação silenciosa do Mapbox — o pior item da superfície.**
`routing-provider.ts:252`: `if (!res.ok) return null;` — **nenhum log**. Um 401/403 (token errado, token restrito por URL, escopo faltando) ou 429 (cota estourada) cai calado para OSRM. E `hasLiveTraffic` (`:66-68`) só verifica se a *string* do token existe, não se ela funciona. Resultado: a UI anuncia "trânsito ao vivo" enquanto serve número de fluxo livre do OSRM. `getJson` só loga em `catch` (`:255-256`), e em `debug`.

**(f) Cache de rota colapsa destinos a ~11 m.**
Chave em `toFixed(4)` (`routing-provider.ts:108`, `:123`, `:90`). 0,0001° ≈ 11,1 m em latitude, ~10,2 m em longitude na latitude do Brasil. Dois endereços distintos no mesmo quarteirão denso compartilham geometria e ETA por 3 min (`:60`).

**(g) Simplificação de geometria por índice, três vezes.**
`delivery.service.ts:1697-1709` (`thinGeometry`, teto 800), `:1133` (teto 600 nas opções de rota), `geo-sim.ts:148-155` (`capRoutePoints`, teto 350). Todos amostram **a cada N-ésimo vértice**, não por erro geométrico. Em polilinha de rua, os vértices densos são exatamente as curvas — amostrar por índice corta as esquinas e desenha a linha atravessando quadras. Douglas-Peucker preserva a forma no mesmo orçamento de pontos.

**(h) Cache negativo permanente.**
`geocoding-provider.ts:43-46`: qualquer resposta não-OK (inclusive **429 do Nominatim** e 403) grava `null` no cache **para sempre**. Um pico de sexta-feira envenena aquele endereço até o restart do processo — e toda tentativa futura devolve `BadRequestException('Endereço não encontrado')` (`:1494-1496`) para um endereço perfeitamente válido. Timeout/abort não cacheiam (`:64-67`), o que está correto e mostra que a assimetria foi um descuido, não uma decisão.

**(i) Sem trava de sanidade na origem da filial.**
`delivery.service.ts:1444-1455` grava `latitude/longitude` da filial com o primeiro hit do Nominatim, **sem nenhuma validação**. Origem errada → todas as zonas, taxas, rotas e ETAs do sistema inteiro ficam errados, silenciosamente. Não há confirmação em mapa, não há bounding box, não há comparação com o endereço cadastrado.

**(j) Sem viewbox nem CEP.**
`geocoding-provider.ts:32` só restringe `countrycodes=br`. Não há `viewbox`+`bounded` ao redor da filial, não há query estruturada (`street`/`city`/`postalcode`), não há consulta de CEP — que é *a* chave de endereço no Brasil. "Rua das Flores, 100" pode resolver em outro estado; em `create` o `outOfRange` (`:1515`) barra por acaso, mas `quote` (`:1642-1649`) devolve o ponto errado sem barrar e `setLocation` aceita qualquer coisa.

**(k) Sem rate limit de saída para o Nominatim.**
A política do serviço é 1 req/s. O `ThrottlerGuard` global (`app.module.ts:131`) limita o cliente, não o agregado de saída. `quote` no `onBlur` (`NewDeliveryModal.tsx:122`) + `create` (`:66`) = **duas chamadas por pedido**, e com múltiplas réplicas da API cada uma tem seu próprio cache → N× o tráfego. Ban de IP = todos os pedidos param.

**(l) Otimização multiparada 100% em linha reta.**
`optimizeCourierRoute` (`delivery.service.ts:1395-1397`) chama `optimizeRoute`, que é nearest-neighbor + 2-opt sobre haversine (`route-optimizer.ts:145-179`). Nunca toca o `RoutingProvider`. Com um rio ou via expressa entre duas paradas "próximas", a ordem sai visivelmente errada. Mapbox tem Matrix e Optimization API exatamente para isso.

**(m) Câmera puxa o operador de volta.**
`MapboxDeliveryMap.tsx:670-683`: a `fitSignature` muda a cada entrega nova, e `fitBounds` reenquadra — sem guard de "usuário interagiu". O operador que deu zoom para conferir a portaria é arremessado para longe quando entra um pedido. Agravado pelo `maxZoom: 16` (`:679`), que é nível de quarteirão, não de porta.

**(n) Fricção quote → create.**
`NewDeliveryModal.tsx:121-122` limpa a cotação a cada tecla e recota no blur; `create` (`delivery.service.ts:1492`) **geocodifica de novo**. Se o operador acrescentar "apto 32" depois de cotar, a chave de cache muda, o ponto pode mudar e a taxa cobrada difere da exibida. Não há reconciliação nem confirmação.

---

## 3. O cache de geocoding é um Map sem teto?

Sim — e há **quatro**, não um:

| Cache | Linha | Teto | TTL | Evicção |
|---|---|---|---|---|
| `GeocodingProvider.cache` | `geocoding-provider.ts:19` | nenhum | **nenhum** | nunca |
| `RoutingProvider.cache` | `routing-provider.ts:55` | nenhum | 3 min *lógico* | **nunca deleta** |
| `RoutingProvider.alternativesCache` | `routing-provider.ts:56` | nenhum | 3 min *lógico* | **nunca deleta** |
| `RoutingProvider.isoCache` | `routing-provider.ts:102` | nenhum | 10 min *lógico* | **nunca deleta** |

O detalhe que transforma isso em vazamento real: os três do routing **checam o timestamp para decidir se usam** (`:110`, `:125`, `:92`) mas nunca removem a entrada. Uma entrada vencida ocupa memória para sempre e ainda é reescrita por cima na próxima chamada.

**Risco real, do maior para o menor:**
1. **`alternativesCache` é o mais pesado.** Guarda até 3 rotas por par origem→destino, cada uma com geometria `overview=full` em GeoJSON (`:179`) — uma travessia de cidade tem milhares de pares de coordenadas, ~100 KB+ como arrays JS. Uma filial com 200 destinos distintos por dia acumula dezenas de MB/dia que nunca são liberados. O processo da API cresce até OOM.
2. **Cache negativo permanente do geocoding** (item 2h): não é memória, é **correção**. Um 429 transitório inutiliza um endereço até o restart.
3. **Crescimento não limitado do geocoding**: chave é o endereço inteiro em minúsculas, até 300 chars (`delivery.dto.ts:25`). Um usuário autenticado com `delivery.create` pode enfileirar endereços distintos indefinidamente via `POST /delivery/quote`; cada miss grava entrada **e** dispara chamada externa.
4. **Cache é por processo**: com réplicas, nenhuma compartilha nada — multiplica o tráfego externo e faz o ban do Nominatim chegar mais rápido.

Não há teste nenhum cobrindo isso: `services/api/src/delivery/` só tem `delivery-zones.spec.ts`, `delivery.controller.spec.ts` e `delivery.dto.spec.ts`. **`geocoding-provider.ts` e `routing-provider.ts` não têm um único teste.**

---

## 4. Dados de localização gravados e sua precisão — Float vs Decimal

| Campo | Linha | Tipo Prisma | Tipo Postgres |
|---|---|---|---|
| `Branch.latitude/longitude` | `schema.prisma:556-557` | `Float?` | `DOUBLE PRECISION` |
| `Branch.addressLabel` | `schema.prisma:558` | `String?` | `TEXT` |
| `Branch.deliveryConfig` | `schema.prisma:560` | `Json?` | `JSONB` |
| `DeliveryOrder.latitude/longitude` | `schema.prisma:1359-1360` | `Float` (NOT NULL) | `DOUBLE PRECISION` |
| `DeliveryOrder.distanceMeters` | `schema.prisma:1366` | `Int?` | 1 m |
| `DeliveryOrder.routeGeometry` | `schema.prisma:1368` | `Json?` | `[[lng,lat],…]` já desbastado |
| `PublicOrderTicket.latitude/longitude` | `schema.prisma:662-663` | `Float?` | `DOUBLE PRECISION` (confirmado em `prisma/migrations/20260728021200_public_order_ticket_table/migration.sql`) |

**Float vs Decimal aqui: Float está certo, e migrar para Decimal seria um erro.** `double precision` tem ~15-17 dígitos significativos; com no máximo 3 dígitos inteiros numa coordenada, sobram ≥12 casas decimais — precisão sub-micrométrica, ordens de grandeza melhor do que qualquer GPS civil (~3-5 m) e do que qualquer geocoder. `Decimal(9,6)` daria 11 cm e seria mais lento em cada haversine. **Não há perda de precisão nas colunas.** O valor completo do Nominatim é preservado (`geocoding-provider.ts:58-59` faz `Number(first.lat)` sem arredondar).

A perda está no que **não existe** no esquema:
1. **Nenhuma coluna de qualidade/proveniência.** Não há `geocodePrecision` (rooftop / número interpolado / centroide de rua / centroide de bairro / cidade), `geocodeSource`, `geocodeConfidence` nem `geocodedAt`. Sem isso é **impossível**, olhando o banco, distinguir um ponto de porta de um chute — e é impossível reprocessar pontos ruins depois.
2. **Sem `addressNumber`/`addressComplement`/`reference`/`postalCode` em `DeliveryOrder`** (`schema.prisma:1357-1358`) — o `PublicOrderTicket` tem `addressNumber` e `addressComplement` (`:660-661`), o `DeliveryOrder` não. Os dois modelos divergem no exato campo que decide se o entregador acha a porta.
3. **Sem PostGIS.** Nenhum tipo `geography`/`geometry`, nenhum índice GiST. Os índices de `DeliveryOrder` (`schema.prisma:1401-1408`) são todos escalares. Qualquer pergunta espacial ("quais entregas dentro do raio", "qual zona") é varredura completa em JS (`delivery.service.ts:315-318`).
4. **Sem coordenada de entregador** (`Courier`, `schema.prisma:1326-1347`) e sem tabela de trilha de posição.

---

## 5. O mapa do frontend

**O que está bom, e é bom de verdade:**
- Mapbox GL v3 carregado por injeção de `<script>` do CDN oficial, **fora do bundle**, com Promise cacheada e limpeza do cache em falha (`mapbox-gl-loader.ts:165-201`). Tipagem estrutural mínima, sem `@types` novo.
- Animação do veículo **paint-only**: um `addSource` com `lineMetrics: true` (`MapboxDeliveryMap.tsx:597-601`), geometria escrita **uma vez**, e o avanço anima por `line-trim-offset` na GPU (`:768-771`). Elemento do veículo cacheado na criação (`:219`, `:262`) — o frame **nunca** consulta o DOM. É o jeito certo; o contrato `apps/web/src/lib/delivery-map-performance.test.mjs` protege isso.
- Reconciliação por assinatura em zonas/pins/veículos (`:483`, `:530-540`, `:573-583`) — refetch com os mesmos dados não recria nada.
- Troca de tema sem recriar o Map: `MutationObserver` em `data-theme` → só `setConfigProperty('basemap','lightPreset',…)` (`:390-397`, `:169-181`).
- `style.load` purga registros próprios ao trocar de estilo (`:424-430`) — captura a armadilha clássica do `setStyle`.
- Tipos de mapa funcionais, não cosméticos: `focus` usa `theme: 'faded'` + POI/trânsito off (`:169-181`).
- Markup via `Range.createContextualFragment` em vez de `innerHTML` (`:188-192`).
- CSP coerente: `script-src`/`style-src` liberam só `api.mapbox.com`, `worker-src 'self' blob:`, `img-src` com `blob:` (`apps/web/vite.config.ts:37-46`).

**O que está impreciso ou lento:**
- **Zonas são círculos geométricos, não alcance real.** `circleRing` (`:145-155`) desenha anel em graus com correção por `cos(lat)` do centro. Ele desenha exatamente a mesma mentira que a taxa cobra (haversine). **O endpoint de isochrone existe e não é usado por ninguém**: grep por `isochrone` em `apps/web/src` retorna **vazio**. `GET /delivery/isochrone` (`delivery.controller.ts:71-74`) é código morto.
- Reenquadramento agressivo e `maxZoom: 16` (`:670-683`, `:801`) — item 2m.
- `fitBounds` filtra entregas por `distanceMeters` (`:523`), que é a distância **haversine** — o critério de enquadramento herda o erro do item 2c.
- **Duas implementações de mapa em produção.** Leaflet + tiles CartoDB permanecem inteiros (`RoutesDeliveries.tsx:395-750`, ~350 linhas guardadas por `if (mapboxToken) return;`) e o `leaflet` continua no bundle (`apps/web/package.json:27`). O caminho sem token tem menos fidelidade (raster, sem trânsito, sem 3D) e o dobro de superfície para manter.
- `simSpeed` (`RoutesDeliveries.tsx:202`, controle em `:1112-1113`) acelera o trajeto simulado. Com GPS real isso vira contradição direta e precisa sair.
- Polling de 20-30 s (`RoutesDeliveries.tsx:226`) como fonte de verdade da posição — irrelevante hoje (a posição é interpolada localmente), mas é o teto de frescor no dia em que houver GPS real.

---

## 6. Onde vive o token Mapbox, e a exposição é aceitável?

**Uma única variável para dois papéis incompatíveis:**
- Definida em `services/api/src/config/env.schema.ts:673` (`MAPBOX_TOKEN: z.string().optional()` — sem validação de formato) e documentada em `services/api/.env.example:256-261`.
- Lida em `routing-provider.ts:63` e usada **server-side** em Directions (`:179`) e Isochrone (`:94`), com o token na **query string** da URL.
- Devolvida ao **navegador** em `delivery.service.ts:340` (`mapboxToken: this.routing.publicMapboxToken`), consumida em `RoutesDeliveries.tsx:239` e passada ao loader em `MapboxDeliveryMap.tsx:374`.

**A exposição ao cliente é aceitável?** Sim, com ressalva: `routing-provider.ts:70-73` só emite o token se começar com `pk.`, então um `sk.*` nunca vaza — o guard está certo. E o endpoint que o entrega, `GET /delivery/overview`, exige JWT + `delivery.view` (`delivery.controller.ts:38`, `:43-47`), então o token nem fica na internet aberta. Um `pk.*` no navegador é o modelo do próprio Mapbox; não existe outro jeito de o GL JS funcionar.

**O problema não é a exposição, é a ambivalência.** O `.env.example:257` instrui o operador a restringir o token por URL no dashboard. Restrição de URL é aplicada por `Referer` — que o servidor NestJS **não envia**. Então a configuração recomendada pela própria documentação do repo faz as chamadas server-side de Directions/Isochrone tomarem 403, que `routing-provider.ts:252` engole em silêncio, e o sistema serve OSRM sem trânsito enquanto `hasLiveTraffic` (`:66`) continua respondendo `true`. **A configuração "correta" quebra o produto de forma invisível.** Vale registrar também que um `sk.*` colado ali faz o roteamento funcionar e o mapa do frontend cair para Leaflet — sem nenhuma mensagem explicando por quê.

---

## 7. Lista priorizada para precisão máxima

**P0 — sem isto, "localização exata" não existe**

1. **Precisão de geocoding explícita e ponto confirmável.** Pedir `addressdetails=1&limit=5`, classificar por `place_rank`/`type`/`class` em `ROOFTOP | INTERPOLATED | STREET | DISTRICT | CITY`, e **recusar** qualquer coisa abaixo de `STREET` para entrega. Devolver candidatos ao operador em vez de escolher sozinho.
 *Muda:* `services/api/src/delivery/geocoding-provider.ts:23-71`, `delivery.service.ts:1492-1497`, `:1614-1650`.
 *Prova:* novo `geocoding-provider.spec.ts` (não existe) com `fetch` fake: fixture de centroide de cidade → rejeitado; fixture rooftop → aceito com `precision: 'ROOFTOP'`.

2. **Colunas de proveniência + endereço estruturado.** `geocodePrecision`, `geocodeSource`, `geocodedAt`, `addressNumber`, `addressComplement`, `reference`, `postalCode` em `DeliveryOrder`; parear com `PublicOrderTicket`, que já tem número e complemento. Coordenada continua `Float` — **não migrar para Decimal**.
 *Muda:* `services/api/prisma/schema.prisma:1349-1409`, `:556-560`, migração nova, `delivery.service.ts:1537-1566`.
 *Prova:* `services/api/test/run-db-suite.mjs` — entrega gravada preserva o número digitado e a precisão; `addressLine` deixa de ser o `display_name` cru.

3. **Pin arrastável com confirmação humana.** O operador (e o cliente no link) vê o ponto no mapa e confirma ou arrasta. Ponto arrastado grava `geocodePrecision: 'MANUAL'`. É o único mecanismo que corrige um geocoder errado.
 *Muda:* `apps/web/src/components/delivery/NewDeliveryModal.tsx:117-141`, `MapboxDeliveryMap.tsx` (marcador `draggable`), `apps/menu/` (tela de endereço na v1 de entrega).
 *Prova:* contrato `.mjs` no padrão de `apps/web/src/lib/delivery-map-performance.test.mjs` — submit bloqueado enquanto o ponto não for confirmado.

4. **Taxa e raio pela distância de RUA, não haversine.** Trocar `haversineMeters` por `routing.route(...).distanceMeters` em cotação, criação e `outOfRange`, com o valor haversine só como fallback **rotulado** quando o roteador falha.
 *Muda:* `delivery.service.ts:1508-1520`, `:1633-1641`, `:183-187`.
 *Prova:* `delivery-zones.spec.ts` estendido + spec de serviço com roteador fake: 2,9 km reta / 5,5 km rua → cai na faixa de 5,5 km.

5. **Separar os dois tokens e fazer o silêncio virar alarme.** `MAPBOX_PUBLIC_TOKEN` (pk, restrito por URL, só navegador) e `MAPBOX_SECRET_TOKEN` (sk, só servidor, nunca retornado por endpoint). `if (!res.ok)` passa a logar `warn` com status e endpoint; `hasLiveTraffic` passa a refletir uma sonda real, não a mera presença da string.
 *Muda:* `services/api/src/config/env.schema.ts:673`, `.env.example:256-261`, `routing-provider.ts:63`, `:66-73`, `:247-261`.
 *Prova:* novo `routing-provider.spec.ts` — 403 do Mapbox produz log `warn` e `hasLiveTraffic === false`; nenhuma URL com token aparece no log.

**P1 — corrige degradação e vazamento**

6. **Cache com teto, TTL e evicção, nos quatro.** LRU com limite de entradas; TTL real que **remove**; e **parar de cachear negativo em 429/403/5xx** (só cachear `null` em 404/zero-resultados, com TTL curto).
 *Muda:* `geocoding-provider.ts:19`, `:43-46`, `:54-56`; `routing-provider.ts:55`, `:56`, `:102`, `:110`, `:125`.
 *Prova:* spec — N+1 inserções mantêm tamanho ≤ N; um 429 seguido de retry chama o provedor de novo em vez de devolver `null` cacheado.

7. **Fila de saída de 1 req/s para o Nominatim + CEP.** Semáforo/fila no provider e consulta de CEP (ViaCEP) antes do texto livre, com `viewbox`+`bounded` ao redor da filial e query estruturada.
 *Muda:* `geocoding-provider.ts:23-71`; opcionalmente novo `cep-provider.ts`.
 *Prova:* spec com relógio falso — 5 chamadas concorrentes produzem no máximo 1 requisição por segundo.

8. **Simplificação por Douglas-Peucker, uma vez só.** Substituir a amostragem por índice nos três pontos e passar a pedir `geometries=polyline6` em vez de GeoJSON completo (payload muito menor, mesma precisão).
 *Muda:* `delivery.service.ts:1697-1709`, `:1133`, `apps/web/src/components/delivery/geo-sim.ts:148-155`, `routing-provider.ts:179`, `:223`.
 *Prova:* spec puro — desvio máximo do polígono simplificado vs. original ≤ 5 m para a mesma contagem de pontos (a amostragem atual falha).

9. **Uma única velocidade média.** Eliminar o `/ 420` mágico e importar `AVG_SPEED_KMH` de `route-optimizer.ts`.
 *Muda:* `delivery.service.ts:204-208`, `routing-provider.ts:18`.
 *Prova:* spec — mesma distância produz o mesmo ETA pelos três caminhos de código.

10. **Isochrone na tela, no lugar dos círculos.** Ligar `GET /delivery/isochrone` (hoje morto) como camada `fill` do Mapbox e usá-la como a representação primária da área atendida; o círculo vira fallback sem token.
 *Muda:* `MapboxDeliveryMap.tsx:145-155`, `:824-842`, `RoutesDeliveries.tsx`, `apps/web/src/lib/api.ts`.
 *Prova:* contrato `.mjs` — a fonte de zonas consome o GeoJSON do endpoint e `circleRing` só é chamado no caminho sem token.

**P2 — fidelidade operacional**

11. **GPS real do entregador substituindo a simulação.** `CourierPosition` (lat/lng/`accuracy`/`heading`/`speed`/`recordedAt`) + ingestão pelo PWA do entregador + map-matching do Mapbox para colar na rua; `simSpeed` sai.
 *Muda:* `schema.prisma` (modelo novo), `delivery.service.ts`, `apps/web/src/components/delivery/geo-sim.ts:165-186`, `MapboxDeliveryMap.tsx:757-773`, `RoutesDeliveries.tsx:202`, `:1112-1113`.
 *Prova:* `run-db-suite.mjs` — posições ingeridas são isoladas por tenant/filial; contrato `.mjs` garante que a interpolação por relógio não é mais a fonte da posição.

12. **Sequência multiparada por Matrix/Optimization API.** Alimentar `optimizeRoute` com uma matriz de distância de rua em vez de haversine.
 *Muda:* `services/api/src/core-ai/routing/route-optimizer.ts:145-179` (aceitar matriz injetada), `delivery.service.ts:1395-1397`, `routing-provider.ts` (método `matrix`).
 *Prova:* `route-optimizer.spec.ts:1-90` estendido — com matriz onde A→B é caro apesar de próximo em linha reta, a ordem escolhida muda.

13. **Origem da filial com trava e confirmação.** `setLocation` exige precisão ≥ `STREET`, mostra o ponto no mapa e pede confirmação antes de gravar.
 *Muda:* `delivery.service.ts:1444-1456`, `apps/web/src/components/delivery/DeliveryLocationCard.tsx:90-109`.
 *Prova:* spec de serviço — geocode de centroide de cidade lança `BadRequestException` em vez de gravar.

14. **Câmera respeita o operador.** Suprimir `fitBounds` após interação manual; elevar `maxZoom` para 18-19.
 *Muda:* `MapboxDeliveryMap.tsx:670-683`, `:801`.
 *Prova:* contrato `.mjs` — existe guard de interação antes de `fitBounds`.

15. **PostGIS + índice GiST** para consultas espaciais em vez de varredura em JS.
 *Muda:* `schema.prisma:1349-1409`, migração `CREATE EXTENSION postgis` + coluna `geography(Point,4326)` + índice, `delivery.service.ts:308-318`.
 *Prova:* `run-db-suite.mjs` — consulta por raio usa índice e casa com o resultado do cálculo em JS.

16. **Aposentar o Leaflet.** Com token público obrigatório, remover `leaflet`/`@types/leaflet` (`apps/web/package.json:27`, `:39`) e as ~350 linhas de fallback (`RoutesDeliveries.tsx:395-750`).
 *Prova:* contrato `.mjs` — `RoutesDeliveries.tsx` não importa `leaflet`; bundle da rota encolhe.

**Ponto de atenção para a frente do link público:** quando a v1 ganhar entrega, `public-order.service.ts` vai precisar geocodificar em rota anônima. O gate `scripts/check-public-store-isolation.mjs` exige `tenantId` e `branchId` **literais** em toda query do módulo e proíbe `include` — e o `GeocodingProvider` atual é um singleton com cache global compartilhado entre tenants. Cache de geocoding é dado público (endereço → coordenada), então compartilhar é defensável, mas a decisão precisa ser explícita: a superfície anônima passa a poder **encher** um cache que serve todos os tenants, e o item 6 (teto + evicção) deixa de ser higiene e vira contenção de abuso.