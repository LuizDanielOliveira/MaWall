## FRENTE MAPBOX — ESTADO DA ARTE PARA ENDEREÇO E ENTREGA (pesquisa web, 2026-07-27)

**ACHADO QUE MUDA A ARQUITETURA, LOGO DE CARA:** os dois produtos que a Mapbox vende como "captura de endereço" (**Search Box API** e **Address Autofill**) **NÃO COBREM O BRASIL**. Só o **Geocoding v6** cobre — e com qualidade de endereço declarada como *básica*, não *premium*. Detalhe abaixo em §3.

---

## 0. QUEM USA O QUÊ (verificado)

Fonte primária: página de clientes da Mapbox e o blog de logística on-demand.

| Empresa | Produtos Mapbox | Para quê (citado) |
|---|---|---|
| **BMW** | Navigation SDK, Base Maps | navegação embarcada; foi *launch partner* do Navigation SDK for Automotive (dez/2020) |
| **Toyota** | Studio, Base Maps | "next-generation navigation" |
| **General Motors** | Dash, Navigation SDK | ecossistema de navegação in-car |
| **Hyundai AutoEver** | Mobile Maps SDK, Studio, Base Maps | apps companheiros (myHyundai, MY GENESIS, Kia) |
| **Instacart** | Geocoding, Directions, **Map Matching**, **Isochrone**, Search | geocoding preciso p/ loja + endereço de entrega; Directions alimenta modelo de ML de ETA; Map Matching mede distância *real* rodada; Isochrone descobre qual shopper está mais perto (dispatch) |
| **Picnic** (mercado por delivery, NL) | Navigation SDK, Directions API, **Search Box API**, **Geocoding API** | "precise navigation, custom routing, and highly accurate address resolution" |
| **Wolt** | **Matrix API** + dados de tráfego | atribuição de entregador e ETA em várias cidades/países |
| **Kraken Technologies** | Matrix, Isochrone, Directions, Search, GL JS | roteirização de campo, zonas de exclusão |
| **Flybuy** | Directions, GL JS | ETA dinâmico de retirada + dashboard |
| **DennoKotsu** (táxi, JP) | Navigation SDK, **Optimization API**, Directions | despacho de táxi |
| **Snap / Snap Map** | Studio + Mapbox Outdoors + Mapbox Satellite | o Snap Map foi desenhado no Studio sobre dados Mapbox |
| **Strava** | dados de localização Mapbox | mapas de atividade |

**Honestidade sobre os que o dono citou e eu NÃO consegui confirmar:**
- **Rappi e iFood** — zero evidência de uso de Mapbox. Não achei case, blog, nem menção. Não use como argumento.
- **DoorDash** — aparece em blog da Mapbox como usuária de "high-performance navigation", mas **não está na página oficial de clientes**. Evidência fraca.
- **Shopify** — a única ligação real é um *app de terceiros* da Shopify App Store ("Snap Locator") que usa Mapbox+Google. A Shopify em si não é cliente documentado.
- **Rivian** — citada só em fontes secundárias (não-Mapbox). Não confirmada na página de clientes.

**O padrão que emerge dos casos reais de delivery:** ninguém usa "um produto". O stack é sempre **Geocoding (captura) → Matrix (despacho) → Directions driving-traffic (rota/ETA) → Map Matching (rastro real) → Isochrone (zona de serviço)**. É exatamente esse o desenho recomendado no fecho.

Sources: [mapbox.com/customers](https://www.mapbox.com/customers) · [showcase/instacart](https://www.mapbox.com/showcase/instacart) · [blog on-demand logistics](https://www.mapbox.com/blog/how-mapbox-helps-on-demand-logistics-leaders-scale) · [Snap Map](https://blog.mapbox.com/mapbox-helps-power-snap-map-4ced4fb3176a) · [BMW launch partner](https://www.businesswire.com/news/home/20201214005607/en/Mapbox-Launches-Navigation-SDK-for-Automotive-BMW-Group-Launch-Partner)

---

## 1. SEARCH BOX API vs GEOCODING v6 vs ADDRESS AUTOFILL

### O que cada um é

| | **Search Box API** | **Geocoding v6** | **Address Autofill** |
|---|---|---|---|
| Formato | typeahead interativo: `/suggest` → `/retrieve` (+ `/forward`, `/reverse`, `/category`) | `/forward` e `/reverse`, one-shot | SDK de formulário (Search JS), monta em cima de sessão |
| Retorna POI? | **Sim** (330M POIs) | **Não** — POIs foram *removidos* do Geocoding em 21/nov/2024 | endereço apenas |
| Billing | **por sessão** | **por request** | **por sessão** |
| Rate limit | **10 req/s** (padrão, todos os endpoints) | **1000 req/min** | herda do Search Box |
| Cobertura | **"The Search Box API supports United States, Canada and Europe."** | global, com qualidade variável por país | US, CA, AU, ES, FR, UK, IT, DE, DK, NO, SE |
| Preço | grátis 500 sessões/mês; **US$3,00/1k** (intro) — tabela padrão vai a US$11,50/1k | temporário: grátis 100k/mês, depois **US$0,75/1k**; **permanente: US$5,00/1k, sem tier grátis** | mesma lógica de sessão |
| Peculiar | `routable_points`, `eta_type=navigation`, `navigation_profile`, `poi_category`, `brand` | `match_code` + `confidence` (Smart Address Match), structured input, batch, `permanent` | Minimap incluso no preço da sessão |

### Como funciona o session token e por que ele muda o custo

O `session_token` (UUIDv4) **agrupa vários requests em uma única unidade cobrável**. Sem ele, você pagaria por tecla digitada.

**Regras exatas de encerramento de sessão (Search Box API):**
1. um `/retrieve` com o mesmo token encerra a sessão, **ou**
2. **180 segundos** sem atividade, **ou**
3. **50 chamadas `/suggest` sucessivas** com o mesmo token.

O que dispara primeiro fecha a sessão, e a sessão fechada = **1 unidade cobrada**. A doc é explícita: *"10 sequential calls to /suggest with the same session_token and one call to /retrieve are 11 requests per the rate limit, but are billed as belonging to a single session."*

**Address Autofill tem números diferentes:** sessão criada "every time a form uses autofill", com até **30 chamadas suggest ou 3 minutos**.

**A pegadinha de custo que quase todo mundo erra:** o session token **não protege o rate limit**. As 11 chamadas continuam contando contra os 10 req/s. Ou seja, você **ainda precisa de debounce** (250–350 ms) — não por dinheiro, mas para não tomar 429 com 3 usuários digitando ao mesmo tempo.

**A outra pegadinha:** `/forward`, `/reverse` e `/category` do Search Box são **cobrados por request**, não por sessão. Se você "otimizar" trocando suggest/retrieve por forward, você sai do modelo de sessão e volta a pagar por chamada.

### Qual serve para captura de endereço de entrega

- **Search Box** seria o ideal em UX (typeahead + POI + `routable_points` + ETA embutido) — **mas não cobre o Brasil**.
- **Address Autofill** é o produto desenhado exatamente para checkout ("10 toques em vez de 35") — **mas não cobre o Brasil**.
- **Geocoding v6** é o único aplicável ao Brasil. Perde o typeahead nativo, mas ganha `match_code`/`confidence` e structured input, que são justamente o que você precisa para *auditar* a qualidade de um endereço brasileiro ruim.

Sources: [Search Box API docs](https://docs.mapbox.com/api/search/search-box/) · [Geocoding API docs](https://docs.mapbox.com/api/search/geocoding/) · [Search JS pricing](https://docs.mapbox.com/mapbox-search-js/guides/pricing/) · [Address Autofill](https://www.mapbox.com/address-autofill) · [pricing](https://www.mapbox.com/pricing) · [search changelog](https://docs.mapbox.com/api/search/changelog/)

---

## 2. PRECISÃO — O QUE CADA `accuracy` REALMENTE SIGNIFICA

Valores de `properties.coordinates.accuracy` (features de endereço), verbatim da doc:

| Valor | Significado | É a PORTA? |
|---|---|---|
| **`rooftop`** | "Result intersects a known building/entrance" | **SIM** — é o telhado/entrada conhecida |
| **`parcel`** | "Result is associated with one or more address within a specified polygonal boundary" | **Quase** — é o lote, não a porta. Bom o bastante para entrega |
| **`point`** | endereço verificado, mas sem interseção com telhado/lote | **Provável** — ponto real de um dado de endereço |
| **`interpolated`** | "Result position **and existence** are estimated based on nearby known addresses" | **NÃO** — é matemática ao longo do eixo da rua |
| **`approximate`** | "Result position is approximated by a **9-digit zipcode centroid**" | **NÃO** — e no Brasil isso é semanticamente inútil |
| **`intersection`** | só para features de rua; cruzamento de 2 ruas | não |
| **`street`** | nível de via | **NÃO** — é o meio da rua |

**Como saber se o ponto é a porta ou o meio da rua:** três sinais combinados, não um.

1. **`accuracy ∈ {rooftop, parcel, point}`** → ponto de endereço real.
2. **`match_code.confidence`** — o *Smart Address Match* do v6:
   - `exact` = nenhum componente sem match (até 2 inferidos permitidos), nenhum token estranho
   - `high` = 1 correção permitida (exceto `house_number` e `region`)
   - `medium` = 2 mudanças, correções ortográficas leves
   - `low` = `house_number`, `region`, **ou 3+ componentes corrigidos**
3. **`match_code.house_number`** — valores possíveis: `matched`, `unmatched`, `not_applicable`, `inferred`, **`plausible`**. **`plausible` significa literalmente "address number interpolated"** — ou seja, o número que você pediu foi *inventado* por interpolação. É o sinal mais direto de "isso não é a porta".

**A regra de decisão que eu recomendo codificar:**

```
porta_confiavel = accuracy in {rooftop, parcel, point}
                  AND confidence in {exact, high}
                  AND house_number == "matched"
```

Qualquer coisa fora disso → **força confirmação de pino pelo cliente**. Não aceite silenciosamente.

**O que fazer quando só vem `interpolated`:**
- **nunca** salvar o ponto como definitivo;
- exibir o mini-mapa com o pino e a frase "confirme onde é a entrada";
- oferecer o **GPS** como atalho (§4);
- persistir uma coluna `precision_source` (`gps` | `pin_confirmado` | `geocode`) e o `accuracy`/`confidence` originais, para o entregador ver na tela dele *"endereço aproximado — ligue ao chegar"*;
- **exigir o campo "ponto de referência"** (prática obrigatória no Brasil) quando a precisão for baixa.

**Ponto adicional que quase ninguém usa:** o `/retrieve` do Search Box devolve `routable_points` — *"an array of objects containing information about the feature's routable points"* com `name`, `latitude`, `longitude` e um `note` opcional. É o ponto de **acesso viário**, diferente do ponto de exibição. Não existe no Geocoding v6, então no Brasil você tem que aproximar isso com `approaches=curb` na Directions (§5).

Sources: [Geocoding API — accuracy & match_code](https://docs.mapbox.com/api/search/geocoding/) · [Geocoding v6 GA](https://www.mapbox.com/blog/mapbox-geocoding-v6-now-generally-available) · [Search Box API — routable_points](https://docs.mapbox.com/api/search/search-box/)

---

## 3. BRASIL — ONDE A MAPBOX É FRACA (sem maquiagem)

### A tabela oficial de cobertura da Mapbox

Legenda verbatim: **●** = *"Service is available within this geography with premium data quality"*; **○** = *"basic data quality"*; **—** = *"not available, or has low data quality"*.

| Camada | **Brasil** | **EUA** |
|---|---|---|
| Region | ● | ● |
| District | **—** | ● |
| Postcode (CEP) | ● | ● |
| Place | ● | ● |
| Locality | ● | ● |
| Neighborhood (bairro) | ● | ● |
| **Address** | **○ (básico)** | **● (premium)** |

Na América do Sul inteira, **só Argentina e Brasil têm qualquer cobertura de endereço** — as duas em nível básico. O resto é `—`.

### Traduzindo para a operação

**O que é BOM no Brasil:** CEP, cidade, e **bairro em qualidade premium**. Bairro é operacionalmente crítico no Brasil (define zona de entrega e taxa) e a Mapbox entrega bem.

**O que é RUIM:** **número de porta**. Qualidade básica significa, na prática:
- muito resultado `interpolated` / `street` fora dos eixos centrais de capitais;
- números faltando em loteamentos novos, condomínios fechados, comunidades, zona rural;
- `district` não existe no Brasil na base deles.

**CEP:** o CEP brasileiro não é um ponto. Em área densa ele identifica um lado de quadra ou até um prédio ("CEP único"); em cidade pequena um único CEP terminado em `-000` cobre o município inteiro. **Um CEP nunca deve virar coordenada de entrega sozinho.** A Mapbox aceita `postcode` no structured input, mas ela geocodifica CEP como centroide de área — o mesmo problema conceitual do `approximate`.

**"Sem número" (S/N):** legal e comum no Brasil, e o Geocoding v6 não tem tratamento nativo. Você precisa de um checkbox explícito no formulário e, quando marcado, **pular o gate de `house_number == matched`** e ir direto para confirmação de pino obrigatória.

**Complemento (apto/bloco/fundos):** a Mapbox tem `secondary_address` / unit-level, mas a cobertura de unidade anunciada é **US** (5M prédios multi-unidade, 20M unidades nos EUA) e o Japão. Nada de Brasil. **Trate complemento como texto livre seu, nunca como algo a geocodificar.**

**Padrão de endereço brasileiro** (`Logradouro, Número - Complemento, Bairro, Cidade - UF, CEP`) tem o número **depois** da rua — inverso do padrão anglo. Isso quebra parsing de string livre. **Solução: sempre usar `structured input`** (`address_number` + `street` + `place` + `region` + `postcode` + `country=br`) com `autocomplete=false`. A própria doc recomenda: *"For best results, each element of the query must be assigned a feature type, and set autocomplete to false."*

### Comparação honesta

| | **Mapbox Geocoding v6** | **Google Places / Address Validation** | **ViaCEP / BrasilAPI / OpenCEP** |
|---|---|---|---|
| Cobertura de endereço BR | ○ básico | melhor densidade em BR; Address Validation API **tem cobertura BR oficial** | N/A — só resolve CEP → logradouro/bairro/cidade/UF |
| Semântica BR nativa (bairro, S/N, complemento) | parcial | boa | **nativa e correta** |
| Coordenada | sim | sim | BrasilAPI v2 devolve lat/lng **quando disponível**; ViaCEP não devolve |
| Custo | US$0,75/1k temp, US$5/1k permanente | mais caro por request | **grátis** |
| SLA | sim | sim | **nenhum** — infra comunitária, instabilidade e rate limit informal |
| Armazenar resultado | só com `permanent=true` | ToS próprio, restritivo | livre |

**Veredito honesto:** no Brasil, a Mapbox é excelente para **mapa, rota, matriz, isócrona e rastreamento** — e apenas *adequada* para geocodificar número de porta. O Google tem endereço brasileiro melhor. **A arquitetura certa não é escolher um; é usar CEP nativo brasileiro para a estrutura, Mapbox para a coordenada, e confirmação humana de pino como rede de segurança.** Isso neutraliza a fraqueza da Mapbox sem trocar de fornecedor de mapa.

Sources: [Data coverage and quality](https://docs.mapbox.com/help/dive-deeper/mapbox-data/) · [Geocoding v6 GA](https://www.mapbox.com/blog/mapbox-geocoding-v6-now-generally-available) · [Google Address Validation coverage](https://developers.google.com/maps/documentation/address-validation/coverage) · [comparativo APIs CEP 2026](https://blog.hubdodesenvolvedor.com.br/melhores-apis-cep-comparativo-2026/) · [BrasilAPI cep-promise](https://github.com/BrasilAPI/cep-promise)

---

## 4. GPS DO NAVEGADOR

**`coords.accuracy` é o raio, em metros, do círculo de 95% de confiança** em torno da coordenada. Menor = melhor. **Não é erro médio, é raio.**

Faixas práticas:
- **5–20 m** → GPS real, céu aberto. Serve para entrega.
- **20–70 m** → GPS urbano com multipath, ou Wi-Fi denso. Aceitável **com confirmação de pino**.
- **100–1000+ m** → torre de celular ou geolocalização por IP. **Inútil para entrega** — não centralize o pino nisso, só use para o `proximity` do geocoder.

**`enableHighAccuracy: true`** liga o GPS de verdade — mas *"can result in slower response times or increased power consumption"*, e o default é `false`. Requer **HTTPS** e permissão explícita.

**Padrão correto (não use `getCurrentPosition` puro):** use `watchPosition` com um alvo de precisão. O primeiro fix quase sempre vem ruim (cache/Wi-Fi) e melhora em 3–10 s.

```js
// padrão "getAccurateCurrentPosition": aceita quando a precisão for boa o bastante
const ALVO_M = 50, TETO_MS = 12000;
const id = navigator.geolocation.watchPosition(
  p => { if (p.coords.accuracy <= ALVO_M) { navigator.geolocation.clearWatch(id); aceitar(p); } else { mostrarMelhorAteAgora(p); } },
  err => degradarParaDigitacao(err),
  { enableHighAccuracy: true, maximumAge: 0, timeout: TETO_MS }
);
```

**Como combinar GPS com endereço digitado — a regra de ouro:** são **duas coisas diferentes que não devem se sobrescrever**.
- O **texto do endereço** é o dado *legal/humano* (nota, comprovante, o que o cliente reconhece).
- A **coordenada** é o dado *de roteirização*.

Nunca deixe um reverse-geocode do GPS reescrever o que o cliente digitou. Use o reverse **só para pré-preencher um formulário vazio**, e sempre deixando editável. E use o GPS como `proximity` no forward geocode — isso melhora muito o ranking em cidade com nomes de rua repetidos (endêmico no Brasil).

**Padrão "arraste o pino para ajustar" (é o padrão de mercado — iFood, Rappi, Uber Eats todos fazem):**
1. Mini-mapa, zoom **≥ 17** (senão o arraste não tem resolução para significar nada).
2. Pino **fixo no centro da tela**, o *mapa* é que se move. Muito melhor no mobile que arrastar o marcador com o dedo (o dedo tapa o alvo).
3. Desenhe o **círculo de `accuracy`** quando a origem for GPS — comunica incerteza honestamente.
4. Botão de **satélite** — no Brasil, imagem de satélite é o que resolve condomínio, vila e comunidade, onde o vetor não tem número. O repo já tem esse estilo: `mapbox://styles/mapbox/standard-satellite` em `C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os\apps\web\src\components\delivery\MapboxDeliveryMap.tsx:106`.
5. Ao soltar, grave `lat/lng` + `precision_source='pin_confirmado'`. **O pino confirmado vence tudo, sempre.**
6. Salve o pino por cliente. Cliente recorrente não deve refazer isso nunca.

Sources: [MDN getCurrentPosition](https://developer.mozilla.org/en-US/docs/Web/API/Geolocation/getCurrentPosition) · [W3C Geolocation spec](https://www.w3.org/TR/geolocation/) · [getAccurateCurrentPosition](https://github.com/gregsramblings/getAccurateCurrentPosition)

---

## 5. ROTA E ENTREGA — QUAL API RESOLVE O QUÊ

| API | Limites duros | Rate limit | O que resolve numa operação de restaurante |
|---|---|---|---|
| **Directions** | **25 coordenadas**/request; perfis `driving-traffic`, `driving`, `walking`, `cycling` | não declarado na página | **A rota e o ETA do entregador.** `driving-traffic` usa *"current and historic traffic conditions to avoid slowdowns"*. `depart_at` (ISO 8601) calcula com dados históricos — serve para prometer horário de pedido agendado. **`approaches=curb`**: *"the route will arrive at the waypoint on the driving_side of the region"* — no Brasil, mão direita; evita o entregador parar do lado errado da avenida. `exclude` tira ferry/pedágio/não-pavimentado. `annotations=duration,distance` dá o custo por trecho. |
| **Matrix** | **25 coordenadas**, **625 elementos** (25×25) por request | — | **Despacho.** N entregadores × M pedidos → matriz de tempo. É o que a **Wolt** usa para escolher courier e ETA. Cobrado **por elemento** (grátis 100k/mês). |
| **Isochrone** | **4 contornos**, máx **60 min** ou **100 km** | **300/min** | **Zona de entrega e taxa.** Polígono de "até onde eu entrego em 20/30/40 min". Substitui o raio-em-linha-reta, que mente em cidade com rio/morro/via expressa. É o que a **Instacart** usa para agrupar entregas e achar shopper próximo. `denoise=1.0` devolve só o maior contorno (limpa ilhas). |
| **Optimization v1** | **12 coordenadas** (TSP simples) | — | roteirinho de 1 entregador com poucas paradas |
| **Optimization v2** | **1000 locations**/problema; assíncrono (POST → 202 com `id` → GET polling) | **300 problemas/min**, 60 status/min | **Batching de vários pedidos.** Janelas de tempo, capacidade multi-dimensional, turnos e pausas do motoboy, pickup/dropoff, políticas FIFO/LIFO, requisitos de veículo (ex.: bag térmica). **Está em Beta pública, exige inscrição de early access.** |
| **Map Matching** | **100 coordenadas** (50 com OpenLR) | **300/min** | **Rastro real.** Cola as migalhas de GPS do celular do motoboy na malha viária. `radiuses` 20–50 m para traço ruidoso, `timestamps` melhora o match, `tidy=true` remove os clusters de quando ele fica parado. É o que a **Instacart** usa para medir distância *efetivamente* rodada (base de pagamento por km). |

**Para o MaWall v1, a ordem de valor é:** Directions (`driving-traffic` + `approaches=curb`) → Isochrone (zona/taxa) → Matrix (quando houver >1 entregador) → Map Matching (rastreio bonito) → Optimization v2 (só quando houver fila de pedidos simultâneos; e lembre que é beta).

Sources: [Directions](https://docs.mapbox.com/api/navigation/directions/) · [Matrix](https://docs.mapbox.com/api/navigation/matrix/) · [Isochrone](https://docs.mapbox.com/api/navigation/isochrone/) · [Optimization v2](https://docs.mapbox.com/api/navigation/optimization/) · [Optimization v1](https://docs.mapbox.com/api/navigation/optimization-v1/) · [Map Matching](https://docs.mapbox.com/api/navigation/map-matching/)

---

## 6. MAPBOX GL JS v3

O repo **já está certo aqui**: `MAPBOX_GL_VERSION = "3.9.0"` carregado por injeção de `<script>` do CDN, fora do bundle, em `C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os\apps\web\src\lib\mapbox-gl-loader.ts:143`, e só importável do chunk lazy de delivery.

**O que o v3 traz:**
- **Mapbox Standard** — *"a highly performant and elegant 3D mapping experience with powerful dynamic lighting capabilities, landmark 3D buildings"*. Quatro presets de luz: **Day, Night, Dusk, Dawn**, com sombras que se movem conforme a hora/local. O repo já mapeia isso: `lightPresetFor(theme)` + `setConfigProperty("basemap", "lightPreset", …)` (`MapboxDeliveryMap.tsx:162,171`).
- **Style imports / config properties** — `setConfigProperty` sobre o import `basemap` permite ligar/desligar POI, 3D etc. **sem re-estilizar**, e o basemap *"evolves alongside custom layers… without a manual style update"*.
- **WebGL2 obrigatório** — habilita a iluminação e o 3D. Descarta navegadores muito antigos.
- **Performance:** *"loads parts of the library dynamically and only when needed, avoiding the performance costs of features that aren't being used"* — um mapa 2D não paga o custo do 3D. Sources com cluster: **20% mais rápido para carregar, 40–60% menos memória**.
- Novas APIs `AmbientLight`/`DirectionalLight`, flood lighting em paredes de prédios extrudados.

**Mobile — o que realmente muda:**
- 3D + sombras + landmarks custam GPU. Em Android de entrada isso derruba o frame rate. Para o **mini-mapa de confirmação de pino** (que é um caso 2D, de 200px de altura), **desligue 3D e POI** via `setConfigProperty` e mantenha `pitch: 0`. Você quer nitidez de quadra, não beleza.
- O padrão do repo — trocar só `paint property` por frame em vez de reescrever geometria, e animar com `line-trim-offset` sobre `lineMetrics: true` (`mapbox-gl-loader.ts:86-90`) — é exatamente a técnica certa e deve ser preservada.
- `cooperativeGestures: true` já está tipado nas opções; **use no mini-mapa dentro de página com scroll**, senão o dedo do cliente sequestra o scroll da página no checkout.

**Billing do GL JS:** grátis **50.000 map loads/mês**, depois US$5,00/1k (50k–100k). **Um map load = uma inicialização de `new mapboxgl.Map()`.** Num cardápio público anônimo, isso é o item que mais pode surpreender — veja §7.

Sources: [Setting the Standard for 3D Maps](https://www.mapbox.com/blog/standard-core-style) · [Explore GL JS v3](https://www.mapbox.com/blog/maps-sdks-new-versions) · [GL JS v3.0.0 release](https://github.com/mapbox/mapbox-gl-js/releases/tag/v3.0.0) · [pricing](https://www.mapbox.com/pricing)

---

## 7. LIMITES E CUSTO — COMO NÃO EXPLODIR A CONTA COM TRÁFEGO ANÔNIMO

### Rate limits (defaults)

| Endpoint | Limite |
|---|---|
| Search Box (todos) | **10 req/s** |
| Geocoding v6 | **1000 req/min** — e **cada query dentro de um batch conta como 1 request** |
| Isochrone | 300/min |
| Map Matching | 300/min |
| Optimization v2 | 300 problemas/min, 60 status/min, 60 list/min |
| Directions | não declarado na página que li — assumir a mesma ordem (300/min) e medir |

Estourou → **HTTP 429**. Aumento só falando com vendas.

**Discrepância honesta na doc:** a página do Geocoding diz *"request up to 1000 forward or reverse geocoding queries in a single request"* no texto do batch, mas a tabela de erros da mesma página diz *"Batch queries must include 50 queries or less"*. **Não confie em 1000 sem testar** — projete para 50 por lote.

### O que conta como request cobrável

- `/suggest` + `/retrieve` → **1 sessão**, mas **N requests** para o rate limit.
- `/forward`, `/reverse`, `/category` do Search Box → **por request**.
- Geocoding v6 → **por request**, cada query do batch inclusive.
- Matrix → **por elemento** (origem × destino), não por request.
- GL JS → **por map load**.

### O buraco de segurança que ninguém te conta

A Mapbox admite textualmente: *"Any public access tokens you include in a webpage will be visible to anyone who makes an effort to look for it."*

A única defesa client-side são as **URL restrictions** (até 100 URLs por token; origem não autorizada → 403). **E elas falham em todos estes casos:**
- requisições **sem header `Referer`**;
- páginas com `referrer-policy: no-referrer` ou `same-origin`;
- extensões de privacidade (**Brave Shields, Ghostery**);
- **Mobile SDKs ignoram a checagem por completo**;
- **não aceitam wildcard nem faixa de IP**;
- o **token público default da conta não pode receber restrição nenhuma** — só tokens `pk` criados manualmente.

Traduzindo: num app de cardápio público, com PWA, com WebView de Instagram, com gente usando Brave — **uma fatia real do seu tráfego legítimo não manda Referer**. Ou você deixa passar (e o token vira grátis para qualquer um copiar), ou você bloqueia (e quebra clientes reais). **Não existe configuração que resolva isso. Só arquitetura.**

### A arquitetura de custo correta para o endpoint público

**Regra 1 — dois tokens, papéis separados.**
- `pk` **A**: só `styles:read` + `fonts:read`, com URL restrictions, embarcado no `apps/menu`. Serve tiles/estilo. Se vazar, o dano é limitado a map loads.
- `sk` (secret) **B**: escopo de geocoding, **nunca sai do servidor**.

**Regra 2 — proxy obrigatório de geocoding.** O `apps/menu` **nunca** chama `api.mapbox.com/search/*` direto. Ele chama um endpoint seu, atrás do `PublicStoreGuard` que já existe em `C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os\services\api\src\public-store\public-store.guard.ts`. Lá você aplica:
- rate limit **por IP e por slug de loja** (o `ThrottlerGuard` do Nest já resolve);
- cache de resultado;
- comprimento mínimo de query (não geocodifique 2 caracteres);
- exigência de que a loja esteja **aberta e com delivery ativo** — sem isso, um bot geocodifica de madrugada em cima da sua conta.

**Lembrete do contrato do repo:** essa rota nova precisa de `@PublicRoute(motivo)` **e** de entrada em `EXPECTED_PUBLIC_ROUTES` em `services/api/src/auth/route-authentication-contract.spec.ts`, senão o CI quebra na comparação de conjunto. E a query do módulo público precisa de `tenantId`/`branchId` **literais** e **zero `include`**, por causa de `scripts/check-public-store-isolation.mjs`.

**Regra 3 — `permanent=true` não é opcional, é obrigação legal.** Geocoding **temporário** proíbe explicitamente armazenar: *"Storage restricted: You cannot store the coordinate results for future use"*, resultados são *"for use during the current user session only"*. **Se você grava `lat/lng` no `PublicOrderTicket`, você precisa de `permanent=true`.** Isso custa **US$5,00/1k, sem tier gratuito, e exige cartão em arquivo ou contrato enterprise**. É 6,7× o preço do temporário.

**Regra 4 — cache é o que torna isso barato.** `permanent=true` **te dá o direito de cachear indefinidamente** — use-o. Chave de cache: `(cep_normalizado, numero_normalizado)`. Numa pizzaria de bairro, os endereços se repetem brutalmente. Com cache próprio você paga a Mapbox **uma vez por endereço único na história da loja**, não uma vez por pedido. Custo marginal de um cliente recorrente: **zero**.

**Regra 5 — o map load é o custo escondido.** 50k grátis/mês parece muito, mas se você montar o mini-mapa em **toda** abertura de checkout, cada abandono de carrinho custa um map load. **Monte o mapa sob demanda** (só quando a precisão for baixa, ou quando o cliente clicar "ajustar no mapa"), nunca no mount da tela.

**Ordem de grandeza (1.000 pedidos/mês, 60% endereços novos):** ~600 geocodes permanentes = **US$3,00**; ~400 map loads = **grátis**; Directions/Matrix/Isochrone dentro do tier gratuito de 100k. **Custo real da frente Mapbox: alguns dólares/mês.** O risco não é o volume legítimo — é o token exposto. Por isso o proxy.

Sources: [Token management](https://docs.mapbox.com/accounts/guides/tokens/) · [How to use Mapbox securely](https://docs.mapbox.com/help/troubleshooting/how-to-use-mapbox-securely/) · [Temporary vs Permanent Geocoding](https://docs.mapbox.com/help/dive-deeper/understand-temporary-vs-permanent-geocoding/) · [Geocoding API](https://docs.mapbox.com/api/search/geocoding/) · [pricing](https://www.mapbox.com/pricing)

---

## FECHO — ARQUITETURA RECOMENDADA DE CAPTURA DE ENDEREÇO PARA DELIVERY NO BRASIL

Princípio orientador: **no Brasil, nenhum geocoder é confiável no número da porta. Portanto o desenho não deve tentar acertar de primeira — ele deve MEDIR a própria incerteza e escalar para o humano quando merecer.** É isso que separa o estado da arte do "coloquei um autocomplete".

**Passo 0 — Proxy.** Todo tráfego Mapbox do `apps/menu` passa por rota própria no `public-store`, atrás do `PublicStoreGuard`, com throttle por IP+slug e cache. *Por quê:* URL restriction não protege tráfego anônimo real (§7), e o token de geocoding não pode existir no cliente.

**Passo 1 — CEP primeiro. API: ViaCEP → BrasilAPI → OpenCEP (cascata), não Mapbox.** O cliente digita 8 dígitos e você devolve logradouro, bairro, cidade, UF já preenchidos. *Por quê:* é grátis, é instantâneo, é o gesto que o brasileiro já conhece, tem semântica brasileira nativa (bairro!), e **elimina 100% do custo de typeahead** — que é justamente o produto Mapbox que não cobre o Brasil. Cacheie em tabela própria para sempre; o CEP muda raríssimo.

**Passo 2 — Número + complemento + checkbox "sem número".** Campos seus, sem API. *Por quê:* a Mapbox não tem unit-level no Brasil (§3); complemento é texto livre seu e ponto final.

**Passo 3 — Geocoding v6, structured input, no servidor.** `address_number` + `street` + `place` + `region` + `postcode` + `country=br`, `autocomplete=false`, `language=pt`, **`permanent=true`**, e `proximity` = centroide da filial (ou o GPS do cliente, se já houver). *Por quê:* structured input é a recomendação explícita da doc para máxima precisão e é a única forma de não quebrar com a ordem invertida rua/número do padrão brasileiro; `permanent=true` é o que te dá o direito legal de salvar a coordenada no pedido.

**Passo 4 — Gate de qualidade (o coração do desenho).** Leia `accuracy` + `match_code.confidence` + `match_code.house_number`:
- **verde** (`rooftop|parcel|point` **e** `exact|high` **e** `house_number=matched`) → aceita, mostra o pino só para conferência visual.
- **amarelo/vermelho** (`interpolated|street|approximate`, ou `medium|low`, ou `house_number ∈ {unmatched, plausible}`, ou "sem número" marcado) → **confirmação de pino obrigatória**, não dá para prosseguir sem.
*Por quê:* `plausible` significa literalmente número interpolado (§2). Aceitar isso calado é como o motoboy vai parar 300m errado.

**Passo 5 — GPS como atalho, não como verdade. API: `navigator.geolocation.watchPosition`.** Só oferecido, nunca automático. Aceita quando `accuracy ≤ 50 m`; desenha o círculo de precisão. *Por quê:* `accuracy` é raio de 95% (§4); fix por IP/torre vem com centenas de metros e centralizaria o pino num lugar errado com aparência de certeza. O GPS também vira `proximity` do Passo 3.

**Passo 6 — Confirmação de pino. API: Mapbox GL JS v3.** Mini-mapa sob demanda, `zoom ≥ 17`, pino fixo no centro com o mapa se movendo, `cooperativeGestures: true`, **3D e POI desligados** via `setConfigProperty`, e **botão de satélite** (`standard-satellite`, já no repo). Persistir `lat`, `lng`, `precision_source`, `accuracy_original`, `match_confidence`. *Por quê:* satélite é o que resolve condomínio/vila/comunidade onde o vetor brasileiro não tem número; pino-fixo-mapa-move é o padrão mobile porque o dedo não tapa o alvo.

**Passo 7 — "Ponto de referência" obrigatório quando o gate for amarelo/vermelho.** Campo de texto, sem API. *Por quê:* é o mecanismo cultural brasileiro de correção de endereço ruim, e é grátis. Vai direto para a tela do entregador.

**Passo 8 — Serviceabilidade e taxa. API: Isochrone (polígono pré-computado e cacheado por filial).** Verificar no **servidor** se o ponto cai dentro da isócrona antes de aceitar o pedido; a banda da isócrona define a faixa de taxa. *Por quê:* raio em linha reta mente em cidade brasileira (rio, morro, marginal); e o cliente não pode ser quem decide se está na área.

**Passo 9 — Despacho e rota. APIs: Matrix → Directions.** Matrix (por elemento) para escolher entregador quando houver mais de um — é o padrão Wolt. Directions `profile=driving-traffic` + **`approaches=curb`** + `annotations=duration,distance` para a rota e o ETA. `depart_at` para pedido agendado. *Por quê:* `curb` faz o destino cair no lado correto da via, que é o análogo do `routable_points` que o Geocoding v6 não fornece.

**Passo 10 — Rastreio. API: Map Matching (`radiuses` 20–50, `timestamps`, `tidy=true`) + GL JS `line-trim-offset`.** *Por quê:* GPS de celular de motoboy é ruidoso; Map Matching dá a linha limpa e a distância real. O `line-trim-offset` sobre `lineMetrics` (já implementado no repo) anima o trajeto a 60fps **sem reescrever geometria por frame**.

**Passo 11 — Cache de endereço por cliente + por `(cep, numero)`.** *Por quê:* torna o custo Mapbox assintoticamente zero para clientela recorrente, e — mais importante — **cliente recorrente nunca mais arrasta pino**, o que é a diferença entre um checkout de 40 segundos e um de 8.

---

### Os três erros que esse desenho evita, e que eu vi como armadilha real

1. **Escolher Search Box ou Address Autofill.** São os produtos "óbvios" de captura de endereço, aparecem primeiro no marketing da Mapbox — e **nenhum dos dois cobre o Brasil**. Adotar qualquer um seria descobrir isso em produção.
2. **Usar geocoding temporário e salvar a coordenada.** Viola o ToS explicitamente e, quando você for corrigir, o preço multiplica por 6,7. Melhor nascer com `permanent=true` + cache do que migrar depois.
3. **Confiar no token público com URL restriction num endpoint anônimo.** A própria Mapbox documenta que a proteção não funciona para requisições sem Referer — que num cardápio público aberto por link de WhatsApp/Instagram é uma fatia enorme do tráfego real.

### Arquivos do repo relevantes (leitura, nada editado)

- `C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os\apps\web\src\lib\mapbox-gl-loader.ts:143` — GL JS v3.9.0 pinado, carregado por CDN fora do bundle, `setConfigProperty` já tipado (linha 110), `lineMetrics` já previsto (linha 89).
- `C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os\apps\web\src\components\delivery\MapboxDeliveryMap.tsx:105-106,162,171` — Standard e Standard Satellite, `lightPreset` por tema. O mini-mapa de confirmação de pino deve **reusar** esse loader, mas com 3D/POI desligados.
- `C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os\services\api\src\public-store\public-store.guard.ts` — onde o proxy de geocoding tem de morar.
- `C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os\services\api\src\public-store\dto\create-public-order.dto.ts` — o DTO que precisará carregar `lat`, `lng`, `precision_source`, `accuracy`, `match_confidence` e `ponto_referencia` além de forma de pagamento e troco.

## Sources

- [Mapbox Search Box API docs](https://docs.mapbox.com/api/search/search-box/)
- [Mapbox Geocoding API (v6) docs](https://docs.mapbox.com/api/search/geocoding/)
- [Mapbox Search JS pricing guide](https://docs.mapbox.com/mapbox-search-js/guides/pricing/)
- [Mapbox Address Autofill](https://www.mapbox.com/address-autofill)
- [Mapbox pricing](https://www.mapbox.com/pricing)
- [Pricing by products](https://docs.mapbox.com/accounts/guides/pricing/)
- [Search service changelog](https://docs.mapbox.com/api/search/changelog/)
- [Data coverage and quality](https://docs.mapbox.com/help/dive-deeper/mapbox-data/)
- [Understand Temporary vs Permanent Geocoding](https://docs.mapbox.com/help/dive-deeper/understand-temporary-vs-permanent-geocoding/)
- [Token management](https://docs.mapbox.com/accounts/guides/tokens/)
- [How to use Mapbox securely](https://docs.mapbox.com/help/troubleshooting/how-to-use-mapbox-securely/)
- [Directions API](https://docs.mapbox.com/api/navigation/directions/)
- [Matrix API](https://docs.mapbox.com/api/navigation/matrix/)
- [Isochrone API](https://docs.mapbox.com/api/navigation/isochrone/)
- [Optimization API v2](https://docs.mapbox.com/api/navigation/optimization/)
- [Optimization API v1](https://docs.mapbox.com/api/navigation/optimization-v1/)
- [Map Matching API](https://docs.mapbox.com/api/navigation/map-matching/)
- [Setting the Standard for 3D Maps](https://www.mapbox.com/blog/standard-core-style)
- [Explore GL JS v3 & Mobile Maps v11](https://www.mapbox.com/blog/maps-sdks-new-versions)
- [GL JS v3.0.0 release notes](https://github.com/mapbox/mapbox-gl-js/releases/tag/v3.0.0)
- [Mapbox Geocoding v6 now generally available](https://www.mapbox.com/blog/mapbox-geocoding-v6-now-generally-available)
- [Smarter global search with Search Box API](https://www.mapbox.com/blog/mapbox-search-box-api-expanded-poi-coverage-smarter-search)
- [Mapbox customers](https://www.mapbox.com/customers)
- [Instacart showcase](https://www.mapbox.com/showcase/instacart)
- [How Mapbox helps on-demand logistics leaders scale](https://www.mapbox.com/blog/how-mapbox-helps-on-demand-logistics-leaders-scale)
- [Mapbox helps power Snap Map](https://blog.mapbox.com/mapbox-helps-power-snap-map-4ced4fb3176a)
- [Mapbox Launches Navigation SDK for Automotive — BMW Group Launch Partner](https://www.businesswire.com/news/home/20201214005607/en/Mapbox-Launches-Navigation-SDK-for-Automotive-BMW-Group-Launch-Partner)
- [MDN — Geolocation.getCurrentPosition()](https://developer.mozilla.org/en-US/docs/Web/API/Geolocation/getCurrentPosition)
- [W3C Geolocation API spec](https://www.w3.org/TR/geolocation/)
- [getAccurateCurrentPosition](https://github.com/gregsramblings/getAccurateCurrentPosition)
- [Google Address Validation API coverage](https://developers.google.com/maps/documentation/address-validation/coverage)
- [Melhores APIs de CEP gratuitas em 2026](https://blog.hubdodesenvolvedor.com.br/melhores-apis-cep-comparativo-2026/)
- [BrasilAPI cep-promise](https://github.com/BrasilAPI/cep-promise)
- [Exploiting Mapbox API Tokens: Unauthorized Usage & Billing Abuse](https://blogs.jsmon.sh/mapbox-tokens/)