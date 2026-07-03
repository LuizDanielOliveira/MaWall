# Plano — Gerente Invisível: fechar o ciclo do cérebro operacional

> Fase 8 do CoreAI. Transforma o assistente de comentarista em gerente:
> **percebe → lembra → prevê → recomenda → age (com guard-rails) → observa o resultado → aprende.**
>
> Escrito em 2026-07-03, a partir da análise do código real. Nenhuma fase exige
> migração de banco: os modelos `AiInsight`, `AiForecast`, `AiRecommendation` e
> `AiPromptLog` já existem no schema e estão sem uso — este plano dá vida a eles.

## Princípios inegociáveis

1. **Guard intacto.** Toda frase da IA continua passando pelo truth-guard; toda
   ação vem de um catálogo fechado. A IA nunca ganha um caminho sem validação.
2. **Humano decide.** Nada é executado sem clique. Auto-pilot fica FORA deste
   plano (roadmap futuro, opt-in por tipo de ação nas configurações da filial).
3. **Sem migração.** Só código. Perfis em `AiInsight.data`, previsões em
   `AiForecast.prediction`, ações em `AiRecommendation`, desfechos em
   `AiDecisionLog.decisionData.outcome` (JSON, auditável).
4. **Determinístico onde dá, Claude onde vale.** Padrões, previsão e outcome são
   cálculo puro (custo zero, testável). O Claude segue apenas no briefing —
   agora com memória e previsão no prompt.
5. **Cada fase entrega valor sozinha** e é verificada ponta a ponta no preview
   antes da próxima.
6. **Specs obrigatórios** em cada serviço novo do core-ai (padrão da casa:
   15/15 hoje).

## Estado de partida (o que já existe e será reusado)

| Peça | Onde | Uso no plano |
| --- | --- | --- |
| Evidência com refs + guard | `core-ai/retrieval`, `core-ai/guard` | ganha refs `pattern:` e `forecast:` |
| Briefing Claude/determinístico | `core-ai/reasoning` | recebe memória+previsão no prompt |
| Learning por kind + feedback | `core-ai/learning`, `core-ai/feedback` | passa a misturar desfecho observado |
| Feedback implícito do salão | `TableOperationModal.recordAiResolution` | vira uma das fontes de outcome |
| `TableSession` (openedAt/closedAt), `TableStatusHistory`, `TableSessionEvent`, `KitchenTicket` timestamps, `Bill`, `Reservation` | Prisma | matéria-prima dos padrões e do outcome |
| Padrão de monitor (`setInterval` + unref + OnModuleInit/Destroy) | `operational-load/load-monitor.ts`, `deadlines/deadline.monitor.ts` | copiar para PatternMonitor e OutcomeMonitor |
| `AiInsight` / `AiForecast` / `AiRecommendation` / `AiPromptLog` | schema (sem uso) | destino dos dados novos |
| Realtime router invalida `["brain"]`/`["assistant"]`/`["ai-learning"]` | `realtime-query-router.ts` | incluir as queryKeys novas |

---

## Fase A — Memória e Previsão ✅ ENTREGUE 2026-07-03

**Meta:** o cérebro conhece o "normal" da filial e antecipa a próxima hora.

> Status: implementada e verificada ponta a ponta (specs 26/26 no core-ai;
> perfil real "63min em 11 sessões" na filial demo, 7 filiais com perfil
> próprio, 42 AiForecast gravados, AiPromptLog registrando custo/latência do
> Claude, KPI "Liberando" do salão dirigido pelo perfil). T1/T2 incluídos.

### A1. `core-ai/patterns/pattern.service.ts` — perfil operacional da filial
- `computeProfile(tenantId, branchId, windowDays=60)` lê:
  - `TableSession` fechadas → **duração de permanência**: mediana + amostra por
    bucket `diaSemana(0-6) × faixaHorária(almoço/tarde/jantar/noite) ×
    faixaPartySize(1-2/3-4/5+)`. Outliers descartados (sessões >12h — o seed
    antigo não pode contaminar o perfil).
  - `TableStatusHistory` → tempo mediano `DIRTY→AVAILABLE` (limpeza) e
    `WAITING_PAYMENT→fechamento`.
  - `KitchenTicket` (createdAt→readyAt) → tempo de preparo mediano por
    estação × faixa horária.
  - `Bill` fechadas → ticket médio por daypart.
  - Curva de ocupação: nº de sessões simultâneas por hora × dia da semana
    (aproximação por sobreposição openedAt/closedAt).
- Persistência: **upsert em `AiInsight`** `type: GENERAL`,
  `title: 'branch-operating-profile'`, `data: { version, computedAt, windowDays,
  stayByBucket, cleaningMin, paymentMin, prepByStation, ticketByDaypart,
  occupancyCurve, sampleSizes }`. Leitura = `findFirst` mais recente.
- Regra de honestidade: bucket com amostra `< 5` não opina (fallback global da
  filial; sem dados → fallback 85min atual).

### A2. `core-ai/patterns/pattern.monitor.ts`
- Padrão LoadMonitor: `PATTERN_INTERVAL_MS` (default 30min), recompute por
  filial ativa; também on-demand se o perfil tiver >24h ao ser lido.

### A3. Perfil na percepção e no frontend
- `EvidenceService`: evidência `pattern:<branchId>` **apenas quando há desvio
  relevante** (ex.: ocupação ≥25% acima da curva, preparo ≥50% acima do normal)
  — o Claude passa a raciocinar contra o normal, não contra o vácuo.
- Endpoint `GET /brain/profile` (permissão `report.view`) → frontend.
- `floor-intel.tableTurnPrediction(table, meta, expectedStayMin?)`: o SalonView
  busca o perfil e passa a permanência esperada REAL do bucket atual
  (fallback: `EXPECTED_STAY_MIN`). O "libera em ~Nmin" e o KPI "Liberando"
  ficam aprendidos por filial/horário.

### A4. `core-ai/patterns/forecast.service.ts` — previsão de ocupação
- A cada tick do monitor: previsão dos próximos 120min em janelas de 30min =
  mesas ativas − saídas previstas (perfil por bucket) + reservas confirmadas
  chegando + walk-in mediano do horário (curva histórica).
- Grava `AiForecast` `{ targetType: 'occupancy', startsAt, endsAt, prediction:
  { windows: [{at, expectedActive, expectedFree, fillsAt?}] }, confidence }`.
- Evidência `forecast:<branchId>` quando lotação prevista na janela (ex.:
  "salão lota em ~40min") — vira frase do briefing com ref válida.
- Endpoint `GET /brain/forecast` → SalonView mostra faixa sob o header de
  ocupação: *"Lota em ~40min · N mesas liberam a tempo"* (some quando não há
  previsão de aperto). Realtime: incluir `['brain','forecast']` no router.

### A5. Specs
- `pattern.service.spec.ts`: buckets/medianas/outliers/amostra mínima com dados
  sintéticos; `forecast.service.spec.ts`: cenários (vazio, reservas, lotação).

**Aceite da Fase A:** perfil gravado e legível; "libera em ~" muda conforme
horário; faixa de forecast aparece com dados reais; briefing cita desvio de
padrão quando existir; specs verdes; verificação no preview (com
`preview_resize` antes — viewport nasce 0×0).

---

## Fase B — Aprendizado por Resultado ✅ ENTREGUE 2026-07-03

**Meta:** a realidade dá o veredito; a memória cresce sem cliques.

> Status: OutcomeService/Monitor vivos (desfechos gravados em
> decisionData.outcome, idempotente), learning com blend (promoção de mesa
> com ≥66% resolução observada + linhas de desfecho no prompt), eval expõe
> `resolution`, linha "X% resolvidas" no salão e no BrainDashboard.
> Specs 38/38 no core-ai.

### B1. `core-ai/outcomes/outcome.service.ts`
- Varre `AiDecisionLog` (`decisionType: 'operational_briefing'`) com idade entre
  10 e 45min e sem `decisionData.outcome`.
- Para cada statement `grounded` com ref `table:<id>`, verifica o desfecho na
  janela pós-decisão:
  - `table_service` → mesa fez pedido (Order não-DRAFT criado depois) ou status
    saiu de WAITING_SERVICE (via `TableStatusHistory`)?
  - `table_payment` → Bill fechada / sessão encerrada?
  - `table_dirty` → `DIRTY→AVAILABLE` no histórico?
- Grava `decisionData.outcome = { checkedAt, windowMin, perRef: [{ref, kind,
  resolved, minutes}], resolvedRate }` — update do JSON, um write por decisão,
  idempotente (nunca reprocessa quem já tem outcome).

### B2. `core-ai/outcomes/outcome.monitor.ts`
- Padrão LoadMonitor, tick 5min (`OUTCOME_INTERVAL_MS`).

### B3. Blend no aprendizado
- `LearningService.profile()` agrega também `outcome` das decisões da janela:
  `resolutionRate` por kind (resolvidas/total observadas).
- `promptContext()` ganha linhas: *"Recomendações de mesa desta filial são
  resolvidas em X% em <10min"*.
- `applyLearning()` ganha a regra simétrica: kind com `resolutionRate` alta e
  amostra ≥5 **sobe** (mantendo CRITICAL intocável e a despriorização atual).

### B4. Superfícies
- `GET /assistant/eval` passa a devolver `resolutionRate` e `avgResolutionMin`.
- Salão (linha de memória do hero) e BrainDashboard exibem:
  *"resolução X% em <10min"* — o KPI honesto que prova a diferença da IA.

### B5. Specs
- Janelas (não olhar cedo demais/tarde demais), idempotência, mapeamento
  kind→desfecho, blend do learning.

**Aceite da Fase B:** decisões antigas ganham `outcome` sozinhas; eval expõe
resolução; hero mostra o número; recomendar → operar no mapa → outcome
`resolved:true` visível na decisão (verificado no preview + banco).

---

## Fase C — Ação com um clique ✅ ENTREGUE 2026-07-03 (v1: 2 ações)

**Meta:** de conselheiro a copiloto. Usa `AiRecommendation` como foi desenhado
(`actionKey/actionData/status/appliedBy/expiresAt`).

> Status: catálogo v1 = `table.mark_clean` + `table.request_bill` (sem
> financeiro; `kitchen.prioritize_ticket` ficou para v2 por falta de API de
> boost no ranking). DECISÃO DE DESIGN registrada: a materialização parte da
> EVIDÊNCIA (estado real), não do texto do Claude — a frase do modelo vira a
> descrição quando cita a ref. Verificado ao vivo: mesa suja → card "Ações do
> cérebro" no salão → Aplicar → mesa LIVRE no mapa + AiRecommendation APPLIED
> + AuditLog `ai.recommendation.apply` + AiFeedback ACCEPTED alimentando o
> learning. Claim atômico PENDING→APPLIED contra duplo clique; execução falha
> → volta a PENDING.

### C1. `core-ai/actions/action-catalog.ts` — catálogo FECHADO
| actionKey | Pré-condição de estado | Permissão | Executor (serviço existente) |
| --- | --- | --- | --- |
| `table.request_bill` | bill OPEN + consumo + sem produção pendente | `bill.request_payment` | BillsService |
| `table.mark_clean` | status DIRTY | `table.manage` (ou regra atual do mapa) | TablesService.updateStatus |
| `table.release` | status BLOCKED sem sessão | `table.manage` | TablesService.updateStatus |
| `kitchen.prioritize_ticket` | ticket OPEN/IN_PREPARATION | `kitchen.queue.view`+start | KitchenService (ranking boost/nota) |
- O Claude **não** escolhe ações livremente: o compositor mapeia
  deterministicamente `statement.kind + estado atual → actionKey` do catálogo.
  O texto continua do Claude; a ação é do sistema.

### C2. Ciclo de vida
- Ao gerar briefing, `assistant.service` materializa `AiRecommendation`
  (status PENDING, `expiresAt = +15min`, `actionData = {tableId|ticketId, ref}`,
  `recommendationId` linkado no decisionLog) para statements com ação mapeável.
- `GET /assistant/recommendations` → PENDING não expiradas.
- `POST /assistant/recommendations/:id/apply`: revalida pré-condição NO MOMENTO
  do clique + permissão do usuário chamador (nunca "permissão da IA"), executa
  pelo serviço real, marca APPLIED (`appliedBy/appliedAt`), grava AuditLog.
- `POST /assistant/recommendations/:id/dismiss` → DISMISSED (`dismissedBy`) —
  vira veredito negativo granular (por recomendação, não por briefing).
- Monitor marca EXPIRED ao passar `expiresAt` (pode viver no OutcomeMonitor).
- Outcome (Fase B) passa a medir também reversões pós-apply.

### C3. Frontend
- Cards de recomendação (hero/trilho do salão e aba IA) ganham botão
  **"Aplicar"** quando há `actionKey` e o usuário tem a permissão; estados
  aplicado/descartado/expirado. QueryKey `['assistant','recommendations']`
  no realtime router.

### C4. Segurança
- Whitelist only; sem auto-execução; revalidação de estado no apply
  (idempotência via transição de status PENDING→APPLIED única); AuditLog em
  todo apply/dismiss; ação crítica financeira (registrar pagamento, fechar
  caixa) fica FORA do catálogo v1.

### C5. Specs
- Catálogo (pré-condições), apply feliz/negado por estado/negado por permissão,
  expiração, dupla-aplicação bloqueada.

**Aceite da Fase C:** recomendação com "Aplicar" no salão executa a ação real
com 1 clique, auditada; dismiss/apply alimentam o learning por recomendação;
verificação ponta a ponta no preview.

---

## Transversal (junto com a Fase A)

- **T1 — `AiPromptLog` ligado:** `AnthropicComposer.compose` grava provider,
  model, input (evidência+learning), output, `latencyMs`, `costCents` estimado
  pelos tokens de `response.usage`, e `error` nas falhas. Hoje o custo do
  Claude é invisível — passa a ser dado.
- **T2 — Cadência/custo:** monitores novos são 100% determinísticos (zero
  Claude). O briefing mantém a cadência atual compartilhada (BrainCenter 20s /
  Salão 60s, mesma queryKey). Se o custo aparecer no PromptLog, reduzir para
  60s/90s é uma linha.
- **T3 — Realtime:** adicionar `['brain','forecast']`, `['brain','profile']` e
  `['assistant','recommendations']` ao realtime-query-router.

## Ordem de execução e dependências

```
A1→A2→A3 (perfil vivo)  →  A4 (forecast usa perfil)  →  T1..T3
B1→B2 (outcome usa janelas do perfil p/ calibrar windowMin)  →  B3→B4
C1→C2 (usa refs+guard de sempre; dismiss/apply enriquecem o learning de B)
```
Cada fase: implementar → specs → build API (`nest start --watch` recompila;
se rodando `node dist/main`, rebuild + restart na 3333) → verificar no preview
(login admin@demo.com/admin123; `preview_resize` antes de validar layout).

## Riscos e gotchas conhecidos

- **Seed antigo distorce padrões** → outlier-cut (>12h) + amostra mínima por
  bucket; rodar `seed:floor-demo` para validar com dados vivos.
- **Multi-tenant:** toda query dos serviços novos escopada `tenantId+branchId`
  (padrão da casa; specs cobrem).
- **JSON como storage (sem migração)** é a troca consciente: versionar o shape
  (`data.version`) para evoluir sem quebrar leitores.
- **Preview:** viewport nasce 0×0 (100dvh colapsa) — `preview_resize` antes de
  qualquer validação visual.

## Métricas de sucesso (sem autoengano)

1. Taxa de resolução das recomendações em <10min (Fase B — o número-mãe).
2. Tempo mediano entre "mesa chamando/sem pedido" e primeiro pedido —
   antes/depois (dados do próprio histórico).
3. Erro médio do forecast de ocupação (previsto vs realizado por janela).
4. % de ações "Aplicar" não revertidas em 15min (Fase C).
5. Custo por briefing (PromptLog) — a inteligência tem que caber no bolso.
