# Plano Delivery Ápice — Central de Rotas & Entregas 2.0

> **HISTÓRICO** — baseline declarado: inventário de 18/07/2026. Superado, como fonte de ESTADO do programa, por [`docs/program/README.md`](../../program/README.md). Continua válido como contexto e evidência. Índice completo: [`docs/archive/README.md`](../README.md).

> **Missão:** a melhor experiência de despacho de entregas possível **sem GPS ao vivo do entregador** — prever, prometer e provar, em vez de rastrear. Quando (e se) o GPS vivo entrar um dia, ele encaixa numa fundação que já opera no ápice sem ele.
>
> Escrito em 2026-07-18 sobre inventário completo do módulo atual (delivery.service 1743 linhas, route-optimizer puro, routing-provider Mapbox→OSRM→reta, RoutesDeliveries.tsx 1247 linhas em Leaflet raster). Alinha com o redesign visual que vem aí: o mapa novo nasce TOKENIZADO nos 2 temas.

---

## 0. O que já é excelente (e fica)

- **Ciclo operacional completo**: criar → atribuir → escolher rota (3 alternativas com trânsito) → despachar → baixar com pagamento na porta → confirmar retorno. RBAC granular por etapa.
- **Simulação honesta** do veículo (posição = tempo decorrido sobre a rota real, com selo explícito) — é exatamente a filosofia certa sem GPS; o ápice ELEVA isso, não esconde.
- **Cascata de roteamento com degradação** (Mapbox trânsito vivo → OSRM → reta) e cache.
- **Conciliação por entregador** (courierSummary) com ledger e insight determinístico.
- **Núcleo puro testável** (route-optimizer nearest-neighbor + 2-opt, delivery-intel).

## 1. As 12 lacunas reais (do inventário)

1. Veículo é simulação (ok por decisão) — mas **sem página de acompanhamento para o cliente**.
2. **Prova de entrega fraca** (só nota de texto).
3. **Sem capacidade por entregador** (round-robin cego no batch).
4. **Zonas = anéis de raio** (linha reta), não áreas reais.
5. **Sequência multi-parada usa só haversine** (nunca matriz OSRM).
6. `neighborhood` gravado sempre `null` (campo morto exibido na UI).
7. `CANCELLED` existe no enum e **não tem fluxo**.
8. `promisedAt`/`promisedDeadlineAt` **nunca escritos** — não existe promessa, só ETA derivado.
9. Caches geo **in-memory por processo** (morrem no restart; Nominatim re-consultado).
10. **Sem notificação/URL pública** para o cliente final.
11. **Sem reatribuição/cancelamento em rota** e retorno com km digitado à mão.
12. Dependência de serviços públicos gratuitos sem tratamento de rate-limit.

---

## 2. Princípios do ápice (sem GPS vivo)

1. **Prometer > rastrear.** O cliente e o gerente não precisam do ponto azul; precisam de uma PROMESSA confiável ("chega 19h42–19h52") e de sinal quando ela está em risco. Promessa nasce na criação, é monitorada pelo deadline-monitor que JÁ existe e vira evidência da Sinapse quando estoura.
2. **Toda decisão com custo declarado.** Atribuir/agrupar/despachar mostram sempre o delta em minutos e km da alternativa (a fundação de route-options já faz isso para 1 entrega; o ápice faz para o LOTE).
3. **Simulação honesta como produto.** A posição simulada é rotulada, determinística e server-synced — vira também a página pública do cliente (mesma matemática, mesmo selo "estimado").
4. **Prova em vez de posição.** Sem GPS, a confiança vem de PROVA na baixa: foto + horário + quem recebeu (+ geotag do dispositivo que baixa, quando houver).
5. **Mapa é tema, não foto.** O mapa novo deriva do design system (tokens → estilo vetorial claro/escuro), igual ao resto do app — nada de raster genérico destoando do redesign.

---

## 3. O NOVO MAPA — avaliação e decisão

| Critério | Leaflet raster (hoje) | **MapLibre GL JS (recomendado)** |
|---|---|---|
| Tema claro/escuro | truque de trocar tile-set (5 estilos Mapbox OU CartoDB fixo) | **estilo vetorial próprio gerado dos tokens `--ros-*`** — flip instantâneo com o tema, alinhado ao redesign |
| Rotas/animação | polylines SVG imperativas | camadas GPU (line-gradient para percorrido/restante, 60fps, milhares de pontos sem cap de 350) |
| Rotação/pitch/fit inteligente | não | sim (cinemática de despacho: enquadrar lote, inclinar na visão de rota) |
| Zonas poligonais editáveis | plugin frágil | draw nativo sobre GeoJSON (fill+outline tokenizados) |
| Custo/lock-in | tiles Mapbox pagos OU Carto | **OpenFreeMap/Protomaps: vetorial GRATUITO e self-hostável** (um `.pmtiles` servido estático = zero rate-limit externo) |
| Offline/robustez | depende do provedor | tiles próprios cacheáveis; funciona atrás de firewall |
| Migração | — | mesma API mental (camadas/markers); reconciliação por assinatura que já existe é portável |

**DECISÃO FINAL (usuário, 2026-07-18): MAPBOX GL JS v3 — modo mais avançado.** O usuário testou Google e voltou ao Mapbox pedindo "o melhor mapa deles, o mais avançado e otimizado": **Mapbox GL JS v3 com o estilo Standard** (vetorial, prédios 3D, iluminação dinâmica que acompanha o tema claro/escuro via `lightPreset` day/night, projeção globo). Ativado por `MAPBOX_TOKEN` no servidor → o overview expõe o token público (pk.*) e a Central troca o motor para Mapbox GL; **sem token, o Leaflet/CartoDB atual permanece como fallback integral** — nunca quebra. O motor GL carrega do CDN do Mapbox (fora do bundle, respeitando o orçamento), reusa o módulo compartilhado `geo-sim.ts` (paleta/geometria/HTML dos marcadores/simulação honesta) e preserva o visual atual dos pins/veículo. Requisitos: conta Mapbox (grátis até 50k carregamentos de mapa/mês; token público restrito por URL no dashboard). O motor Google foi removido; a análise MapLibre fica como contingência de custo (a arquitetura de motor trocável serve a qualquer um). O Mapbox segue também opcional para o ROTEAMENTO com trânsito (driving-traffic) — o mesmo token liga as duas coisas.

---

## 4. Fases (cada uma entrega valor sozinha, na ordem)

### DA1 — Fundação de dados geo (destrava tudo)
- **Zonas poligonais**: model `DeliveryZone {id, tenant, branch, name, color, feeCents, etaBufferMin, polygon Json(GeoJSON), priority, isActive}` substituindo os anéis do `deliveryConfig` (migração lê os raios antigos e gera círculos-polígono equivalentes — zero quebra). Editor de desenho no mapa novo (DA5); até lá, mantém raios como polígonos gerados.
- **Geocoding persistido + endereço de verdade**: tabela `GeoAddress {query normalizada → lat/lng, neighborhood, source, confirmedByUser}` com cache-first (mata o problema 9 e o campo morto 6 — `neighborhood` passa a vir do geocoder/ajuste manual); UI de criação ganha **pin arrastável** ("confirme onde é a entrega") — precisão sem depender do Nominatim acertar de primeira.
- **Promessa**: `create`/quote passam a ESCREVER `promisedAt` (agora) e `promisedDeadlineAt` (= ETA de rua da cotação + `etaBufferMin` da zona + fila da cozinha via deadline-monitor). Registrar `OperationalDeadline` streamType `DeliveryOrder` — o monitor existente passa a vigiar entregas de graça, e `deadline_breach` de delivery entra no A2 (priorizar/realocar) sem código novo de vigilância.

### DA2 — Despacho ápice (o coração)
- **Capacidade e custo por entregador**: `Courier.capacity` (default 3) + carga atual no overview; atribuição recusa exceder e o batch da Sinapse respeita capacidade (mata o problema 3).
- **Sequenciamento multi-parada REAL**: `optimizeCourierRoute` passa a usar a **matriz OSRM `/table`** (durações de rua entre todas as paradas) alimentando o MESMO núcleo 2-opt puro (que já aceita matriz — só trocar a fonte haversine). Fallback: haversine atual. Ganho típico: 10–25% de km em lotes ≥3.
- **Lote de verdade**: "Atribuir lote" deixa de ser loop de assigns e vira `POST /delivery/batches` — cria o lote, sequencia via matriz, mostra ANTES o custo total (km/min/por parada) e só então confirma; o RoutePlannerPanel atual vira o painel do LOTE.
- **Cancelar e reatribuir**: fluxo `CANCELLED` completo (com motivo + reabre a conta se pré-paga) e **reatribuição em rota** (DISPATCHED → devolve a PENDING com histórico; o novo entregador re-sequencia). Mata 7 e 11.
- **Retorno medido**: `confirmReturn` calcula `returnDistanceMeters` pela rota de volta já persistida no dispatch (campo existe!) em vez de digitação manual.

### DA3 — Promessa & cliente (o que o iFood tem e a gente entrega SEM GPS)
- **Página pública de acompanhamento**: `GET /t/:trackingToken` (token curto por entrega, sem login): status da jornada (recebido → em preparo → saiu → entregue), **janela prometida**, e quando DISPATCHED a MESMA simulação honesta do mapa interno (rota + progresso por tempo, selo "trajeto estimado"). Rota pública read-only, rate-limited, sem PII além do primeiro nome.
- **WhatsApp 1-clique**: botão no despacho gera `wa.me/<phone>?text=` com a mensagem pronta (link de acompanhamento + janela) — zero integração paga, valor imediato.
- **Sinal de risco**: quando `promisedDeadlineAt − ETA restante < 0`, a entrega acende no painel E na página do cliente ("estamos um pouco atrasados") — honestidade que gera confiança.

### DA4 — Prova de entrega
- Baixa (`DeliverySettlementModal`) ganha: **foto** (câmera/upload, armazenada com retenção configurável), **nome de quem recebeu**, e **geotag do dispositivo que baixa** quando disponível (`navigator.geolocation` de quem opera — despachante ou o próprio entregador num celular emprestado; melhor-esforço, rotulado). `deliveryProofNote` continua como observação.
- Recibo térmico da entrega (M4 já entregou o encoder ESC/POS — só somar o envelope `DELIVERY_RECEIPT`).

### DA5 — O mapa novo (MapLibre, junto do redesign)
- `map-style.ts`: gera os DOIS estilos vetoriais a partir dos tokens (canvas, água, vias, rótulos — paleta `--ros-*`; dark flip automático via `data-theme`).
- Migração das 5 camadas atuais (zonas→fill polygons, origem, pins, rota percorrida/restante com line-gradient, veículo simulado) preservando a reconciliação por assinatura.
- **Heat de demanda por zona** (entregas/hora nos últimos 7d, dados que já existem) como camada opcional — o despachante VÊ onde a noite vai apertar.
- Isócronas persistidas por filial (hoje é fetch efêmero Mapbox): calcular 1×/dia, guardar GeoJSON, desenhar sempre — cobertura visível mesmo sem token.

### DA6 — Inteligência de despacho (Sinapse)
- **Forecast por zona/daypart** (mesma infra AiForecast/pattern do salão): "Centro pede 2 motoboys às 19h de sexta" → alimenta o labor-plan (A4) com função `courier`.
- **Kitchen-sync**: sugerir despacho quando o pedido estiver a X min do pronto (deadline-monitor + tickets já expõem isso) — menos comida esperando bancada, menos moto esperando comida.
- **Ações A2 novas**: `delivery.assign_batch` (1-clique na sugestão da Sinapse, com escada de autonomia/mérito já construída) e `delivery.notify_delay` (dispara a mensagem de atraso do DA3).
- Evidências existentes (`delivery_late`, `delivery_backlog`) continuam; ganham o irmão `delivery_promise_risk` (promessa em risco ANTES de estourar — derivada do DA1).

### DA7 — (fora do escopo atual, desenhado para encaixar) GPS vivo
- Quando decidirem: PWA mínima do entregador (login por convite, Web Geolocation, WakeLock) publicando posição no realtime existente. O mapa (DA5) já anima uma fonte de posição — trocar "simulada" por "real" é substituir a FONTE, não o produto. Nada nas fases DA1–DA6 é jogado fora.

---

## 5. Sequência, dependências e provas

| Ordem | Fase | Depende de | Prova (gates) |
|---|---|---|---|
| 1 | DA1 dados geo | — | migrações + specs puros (zona/promessa) + db-suites CI |
| 2 | DA2 despacho | DA1 (capacidade usa zona/promessa) | specs do otimizador com matriz; browser gate rota delivery ×2 temas |
| 3 | DA3 cliente | DA1 (promessa) | e2e da rota pública + rate-limit; contrato de PII |
| 4 | DA4 prova | — (paralelo a DA3) | spec de upload/retention; térmica reusa M4 |
| 5 | DA5 mapa novo | redesign visual (tokens novos) | baselines novas ×2 temas; bundle budget (MapLibre ~70KB gzip — cabe no lazy da rota) |
| 6 | DA6 inteligência | DA1–DA3 | specs puros + escada de autonomia existente |

**Regra de ouro:** DA5 (mapa novo) espera o redesign definir os tokens finais — todo o resto NÃO espera e já melhora a operação com o mapa atual.

## 6. Métricas de sucesso (medíveis com dados que já existem)

- **On-time rate da PROMESSA** (novo, DA1) — a métrica-mãe; meta ≥ 90%.
- Tempo médio criar→despachar e despachar→entregar (colunas já existem).
- km por entrega (total/entregas) — deve CAIR com matriz OSRM + lotes (DA2).
- % entregas com prova completa (DA4).
- Cliques até despachar um lote (hoje ~3×N; meta: 2 no total).
