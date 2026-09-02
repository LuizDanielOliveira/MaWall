# Plano — Sinapse Viva (Fase 9): memória que recorda, metabolismo, iniciativa e metacognição

> **HISTÓRICO** — baseline declarado: Fase 9, sem SHA declarado. Superado, como fonte de ESTADO do programa, por [`docs/program/README.md`](../../program/README.md). Continua válido como contexto e evidência. Índice completo: [`docs/archive/README.md`](../README.md).

> Continuação direta do **Gerente Invisível (Fase 8)**, que já entregou o arco
> `percebe → prevê → recomenda → age (com guard) → observa → aprende`.
>
> A Fase 8 deu à Sinapse um **reflexo** excelente, mas ela ainda vive só no
> tick presente. Esta fase a torna **viva**: uma mente que **recorda** episódios,
> tem um **metabolismo** que nunca para (consolidação/"sono"), toma **iniciativa**
> (procura o gestor antes de ser chamada) e tem **metacognição** (sabe o que não
> sabe). Escrito 2026-07-04 a partir da análise do código real.

---

## Princípios inegociáveis (herdados + novos)

1. **Guard intacto.** Toda frase do Claude passa pelo `truth-guard`; toda ação
   vem do `ACTION_CATALOG`. **Memórias e hipóteses também viram refs** (`episode:`,
   `hypothesis:`) — o Claude só pode citar uma memória que o recall REALMENTE
   trouxe. A IA nunca inventa um passado.
2. **Sem migração.** Só código. Episódios em `AiInsight.data` (`type: GENERAL`,
   `data.kind: 'episode'`), hipóteses em `AiInsight` (`data.kind: 'hypothesis'`),
   config de iniciativa/calibração em `AiInsight` (`data.kind: '…-config'`),
   nudges no `OperationalAlert` que já existe. Zero `prisma migrate`.
3. **Determinístico por padrão, Claude onde vale.** Recall, similaridade,
   consolidação, mineração de hipóteses, calibração e política de iniciativa são
   **cálculo puro** (custo zero, testável). O Claude entra só no briefing (já
   existe, cacheado) e em **1 chamada/noite** para redigir o "diário". Tudo em
   `AiPromptLog`.
4. **Metacognição honesta.** Quando a amostra é pequena ou a calibração ruim, a
   IA **admite**. Isso combina com o guard: preferimos "não sei ainda" a um chute.
5. **Iniciativa não é spam.** Toda proatividade passa por governança (limite por
   hora, horário de silêncio, limiar de prioridade, opt-in por categoria) e
   **aprende com o descarte** (se você sempre ignora um tipo de aviso, ela recua).
6. **Cada salto entrega valor sozinho**, com **specs obrigatórios** (padrão da
   casa) e **verificação ponta a ponta no preview** antes do próximo.

---

## Estado de partida (o que já existe e será reusado)

| Peça | Onde | Uso nesta fase |
| --- | --- | --- |
| Evidência com refs + guard | `core-ai/retrieval/evidence.service.ts`, `core-ai/guard/truth-guard.ts` | ganha refs `episode:` e `hypothesis:` |
| Composer Claude (cache + AiPromptLog) | `core-ai/reasoning/anthropic-composer.ts` | prompt recebe bloco de memória episódica + confiança calibrada |
| Conselho multi-agente | `core-ai/council/council.service.ts` | Cronista passa a **recordar de verdade**; Auditor usa calibração |
| Perfil operacional ("normal da casa") | `core-ai/patterns/pattern.service.ts` + `pattern.monitor.ts` | vira a base de features + é recomputado na consolidação |
| Forecast + acurácia (MAE backtest) | `core-ai/patterns/forecast*.service.ts` | generalizado pela CalibrationService (Salto 4) |
| Desfecho observado | `core-ai/outcomes/outcome.service.ts` + `outcome.monitor.ts` | **gatilho de captura de episódio** + preenche `outcome` |
| Feedback humano/implícito | `core-ai/feedback`, `TableOperationModal.recordAiResolution` | sinal de saliência + verdict do episódio |
| Ações + autopilot (catálogo, gate) | `core-ai/actions/*` | ação executada vira episódio; iniciativa respeita o gate |
| Padrão de monitor (`setInterval`+`unref`+OnModuleInit/Destroy) | `pattern.monitor.ts`, `outcome.monitor.ts` | copiar p/ ConsolidationMonitor e InitiativeMonitor |
| Alertas operacionais | `OperationalAlert` (schema) + central de alertas | canal de entrega da **iniciativa** |
| Launcher global "Pergunte à Sinapse" | `AppShell.tsx` (`.sinapse-fab`) | ganha **badge de nudge** (a IA te chamando) |
| Organismo 3D | `CerebroImersivo.tsx` | passa a refletir **estados cognitivos reais** |
| Modelos `AiInsight`/`AiDecisionLog`/`AiForecast`/`OperationalAlert` (JSON) | schema | destino de episódios, hipóteses, self-assessment, nudges |

---

# SALTO 1 — Memória Episódica + Recall  ⭐ fundação

**Meta:** a Sinapse deixa de saber só "a média" e passa a **lembrar de casos**
— "isso lembra a sexta 20/06: naquele dia você abriu a mesa 12 e resolveu em 8min".

### 1.0 O que é um episódio
Uma situação operacional **notável** + o que foi decidido + como terminou.
Guardado em `AiInsight` (`type: GENERAL`, `data.kind: 'episode'`, `data.version: 1`):

```ts
type Episode = {
  kind: 'episode'; version: 1;
  at: string;                    // ISO — quando a situação ocorreu
  trigger: 'recommendation_outcome' | 'risk_transition' | 'peak'
         | 'autopilot' | 'anomaly' | 'daily_diary';
  signature: {                   // vetor de features p/ recall (tudo discreto/banda)
    weekday: 0|1|2|3|4|5|6;
    daypart: 'lunch'|'afternoon'|'dinner'|'late';
    occupancyBand: 'empty'|'low'|'mid'|'high'|'full';   // de ocupacaoSalaoPct
    kitchenLoadBand: 'idle'|'busy'|'slammed';
    riskLevel: 'NORMAL'|'ATTENTION'|'OVERLOAD'|'CRITICAL';
    weather?: 'clear'|'rain'|'cold'|'hot';               // opcional (Salto 3)
  };
  context: {                     // snapshot legível + refs vivas naquele instante
    activeTables: number; freeTables: number; guests: number;
    prepQueue: number; overdue: number; waitingPayment: number;
    revenueCents: number; evidenceRefs: string[];
    note: string;                // 1 frase determinística ("salão cheio, cozinha estourando")
  };
  action: {                      // o que se fez (nullable)
    kind: string;                // ACTION_KEY | 'recommendation' | 'none'
    ref?: string; title?: string; by: 'human'|'autopilot'|'none';
  } | null;
  outcome: {                     // preenchido depois pela OutcomeService
    resolved: boolean; minutesToResolve?: number;
    delta?: Record<string, number>;             // antes→depois (mesas livres, atraso…)
    verdict: 'good'|'bad'|'neutral'|'pending';
  };
  salience: number;              // 0..1 — quão memorável (retenção + peso no recall)
  recalledCount: number;         // quantas vezes já ajudou (sobe na consolidação)
  tags: string[];
};
```

### 1.1 Captura — `core-ai/memory/episode.service.ts`
- `capture(tenantId, branchId, draft): Promise<Episode>` — monta `signature` a
  partir do snapshot atual (reusa `evidence.gather` + `vitals` do dashboard),
  calcula `salience` (ver 1.2), grava em `AiInsight`.
- **Gatilhos** (sem novo cron; pendura nos monitores que já rodam):
  - `outcome.monitor.ts`: quando um desfecho é observado → episódio
    `recommendation_outcome` (a situação + a ação + o resultado real). **Principal
    fonte** — é aqui que "ação → consequência" vira memória.
  - Transição de risco (novo hook barato no `pattern.monitor` ou no load-monitor):
    `NORMAL→OVERLOAD/CRITICAL` e a volta → episódio `risk_transition`.
  - Pico/vale de ocupação do dia → `peak` (1x por daypart, deduplicado).
  - Autopilot executou → `autopilot`.
  - Consolidação noturna → `daily_diary` (Salto 2).
- **Saliência** (`core-ai/memory/episode.salience.ts`, puro/testável): soma
  ponderada de → extremo (ocupação/risco alto), surpresa (erro de previsão grande),
  ação com verdict claro (good/bad pesa mais que neutral), raridade da assinatura,
  feedback humano explícito. Normaliza p/ [0,1]. **Só captura se `salience ≥ 0.35`**
  (não guardamos o trivial — a mente esquece o mundano).

### 1.2 Recall — `core-ai/memory/episode-recall.service.ts` (+ `episode.recall.ts` puro)
- `recall(tenantId, branchId, currentSignature, k=3): RecalledEpisode[]`.
- **Similaridade determinística** `similarity(a, b) ∈ [0,1]` (peso configurável):
  - `daypart` igual: peso 0.30; adjacente: 0.15.
  - `occupancyBand`: 0.25 × (1 − |Δbanda|/4).
  - `kitchenLoadBand`: 0.15 × proximidade.
  - `riskLevel` igual: 0.15.
  - `weekday` igual: 0.10; mesmo tipo (útil/fim-de-semana): 0.05.
  - `weather` igual (se ambos têm): 0.05.
- **Ranking** = `similarity × salience × recencyDecay(at)` (meia-vida ~90 dias).
  Retorna top-k com `similarity ≥ 0.55` (senão "não tenho caso parecido" — honesto).
- Escala: carrega os últimos N (ex.: 500) episódios da filial e pontua em memória
  (custo desprezível; sem índice vetorial, sem migração). Consolidação mantém N
  enxuto via poda/protótipos (Salto 2).

### 1.3 Injeção (onde a memória "acende")
- **Evidência/guard:** o recall vira refs `episode:<id>` com um `summary`
  ("Sit. parecida 20/06 → abriu mesa 12 → resolveu 8min"). Entram no
  `evidence`/`sourceRefs`, então o `truth-guard` **valida** qualquer citação de
  memória feita pelo Claude.
- **Briefing (composer):** novo bloco no prompt — *"Memória episódica relevante"* —
  com os top-k. O Claude passa a raciocinar por analogia, mas preso às refs.
- **Conselho:** o **Cronista** (agente Memória) ganha um passo de recall real:
  *"Já vi isso — 20/06, fizemos X, resolveu em Y min"* (hoje ele só olha o perfil).
  Vira colaboração de verdade: o Cronista **traz o precedente** que o Estrategista usa.
- **Chat:** nova tool `recall_similar_situations` no `assistant-chat.service.ts`.

### 1.4 Endpoints & UI
- `GET /brain/episodes` — timeline paginada (para a aba IA / debug).
- `GET /brain/memory/recall?at=…` — debug do recall (o que ela lembraria agora).
- **UI:** selo *"isso lembra…"* no briefing do salão (`SalonView`) e no modal do
  Conselho; timeline de episódios dentro do painel **Memória de aprendizado**.

### 1.5 Fases do Salto 1
- **1a** — modelo + `EpisodeService.capture` + gatilho no `outcome.monitor` +
  `episode.salience.ts` + spec. (grava episódios reais; sem UI)
- **1b** — `EpisodeRecallService` + `episode.recall.ts` + refs `episode:` no guard
  + bloco no composer + spec + **verificar o Claude citando um episódio real**.
- **1c** — passo de recall do Cronista no Conselho + tool no chat + UI (timeline +
  selo "isso lembra") + verificação ponta a ponta.

---

# SALTO 2 — Metabolismo / Consolidação ("sono")

**Meta:** um cérebro que nunca para. Uma passada **offline periódica** (noturna
ou a cada N horas) que revê o turno, atualiza o modelo da casa, **detecta padrões
observacionais**, fortalece/poda memórias e escreve o "diário".

### 2.1 `core-ai/consolidation/consolidation.service.ts` + `consolidation.monitor.ts`
Monitor no padrão da casa (intervalo grande, `unref`). Cada rodada, por filial:
1. **Revê a janela** (últimas 24h): sessões, tickets, contas, decisões, desfechos.
2. **Recomputa o perfil** (`PatternService`) + agrega o dia (giro, ticket, picos).
3. **Minera padrões** (`hypothesis.mining.ts`, puro): associações observadas por
   *bucket*. Ex.: prep-band × tempo-de-giro → *"quando preparo > 18min,
   o giro cai ~22%"*. Guarda em `AiInsight` (`data.kind: 'hypothesis'`) com
   `signalStrength`, `sample`, `status: 'detected'|'recurring'`. A cada rodada
   recalcula os sinais. Padrão sem amostra mínima nunca é exibido, e recorrência
   nunca é descrita como confirmação causal.
4. **Consolida memória:** decai saliência, **poda** episódios de baixa saliência
   antigos, funde parecidos num **protótipo** ("sextas de jantar cheias") — mantém
   a memória rica sem inchar.
5. **Escreve o diário:** episódio `daily_diary` (alto nível). **Única** chamada
   Claude do salto (opcional, 1/noite, cacheada, em AiPromptLog) só para redigir
   bonito; se sem chave, versão determinística.
6. **Dispara self-assessment** (Salto 4) e marca `CognitiveState = 'consolidating'`.

### 2.2 Fases
- **2a** — ConsolidationService + monitor + recompute + diário determinístico + spec.
- **2b** — `hypothesis.mining.ts` + padrões em AiInsight + recorrência + ref
  `hypothesis:` no guard + entrada no Conselho com linguagem observacional + spec.
- **2c** — poda/protótipos de episódio + verificação (memória estável no tempo).

---

# SALTO 3 — Iniciativa / Proatividade (ela te procura)

**Meta:** a Sinapse deixa de esperar o tick e **te avisa antes**: *"vai lotar em
~40min e a cozinha já está no talo — segura os couvert"*.

### 3.1 `core-ai/initiative/initiative.service.ts` + `initiative.monitor.ts`
- A cada N min, monta o estado (evidência + forecast + recall + hipóteses +
  calibração) e roda `initiative.policy.ts` (puro): decide **se** vale interromper.
- **Gatilhos:** forecast de lotação com preparo/escala descasados; recall de um
  episódio ruim parecido ("naquele dia deu ruim, aja antes"); hipótese cruzando
  limiar; **drift** ("30% abaixo do normal para este horário").
- **Entrega:** cria `OperationalAlert` (canal que já existe) + **badge no
  `.sinapse-fab`** (a IA chamando de qualquer tela) + push opcional.
- **Governança "não incomodar"** (`AiInsight` `data.kind: 'initiative-config'`):
  limite por hora, horário de silêncio, limiar de prioridade, opt-in por categoria,
  e **aprende com o descarte** (dismiss recorrente de uma categoria → recua o limiar).
  Nunca nudga em domínio de baixa confiança (Salto 4).

### 3.2 Fases
- **3a** — InitiativeService + policy + OperationalAlert + spec (sem push).
- **3b** — badge de nudge no launcher global + painel de governança (opt-in/silêncio)
  + aprende-com-descarte + spec.
- **3c** — push notification (infra existente) + verificação ponta a ponta.

---

# SALTO 4 — Metacognição / Autoconsciência

**Meta:** inteligência de verdade é **calibração**. A Sinapse mede a própria
precisão por domínio, **admite lacunas** e corre atrás do que falta.

### 4.1 `core-ai/metacognition/calibration.service.ts` (+ `calibration.ts` puro)
- Generaliza o `ForecastAccuracyService` (MAE backtest, que já existe) para
  **todos** os domínios: forecast, cada *kind* de recomendação, cada hipótese.
- Por `(domínio × bucket)`: amostra, taxa de acerto, MAE, **calibração** (confiança
  prevista vs. realizada).
- **Incerteza honesta:** amostra < limiar ou calibração ruim → a IA diz
  ("terça-almoço: pouca amostra, não confie ainda"). Injeta no prompt do Claude,
  no **Auditor** do Conselho e **bloqueia** iniciativa de baixa confiança.
- **Detecção de lacuna + preenchimento ativo:** acha `(bucket)` fraco → cria uma
  "curiosidade" (insight de baixa prioridade "preciso de mais dados de terça-almoço")
  e, onde seguro, propõe um **experimento A/B** numa recomendação p/ aprender.
- **Auto-nota:** *"recomendei X 12×; funcionou 9; estou 75% confiante"* — visível
  no Auditor/Zelador e no painel Memória.

### 4.2 Fases
- **4a** — CalibrationService generalizada + injeção no composer + Auditor usando
  confiança real + spec.
- **4b** — detecção de lacuna → curiosidades + gating da iniciativa + UI
  ("o que a IA ainda não sabe") + spec.
- **4c** — experimento A/B mínimo (opt-in) + verificação.

---

# O ORGANISMO VIVO (3D dirigido por estados reais)

Novo `CognitiveState` derivado dos serviços reais (endpoint `GET /brain/state`
estendido) → `CerebroImersivo` deixa de decorar e passa a **mostrar a mente**:

| Estado | Origem real | No 3D |
| --- | --- | --- |
| `recalling` | recall trouxe match forte | memória viaja do núcleo → região "Percebe" |
| `consolidating` | ConsolidationMonitor rodando | o organismo "dorme": esmaece, pulso lento, memórias se reorganizam |
| `worried` | risco alto ou episódio ruim recordado | vira a cor, nervos aceleram |
| `curious` | lacuna de conhecimento ativa | uma região pisca com "?" |
| `initiative` | nudge disparado | um pulso dispara p/ o nó "Você" |

Tudo com dado real por trás — igual você exigiu dos agentes.

---

## Ordem de rollout & dependências
1. **Salto 1 (memória)** — fundação de tudo.
2. **Salto 4 (metacognição)** — barato, usa a acurácia existente, deixa tudo
   honesto; pode andar em paralelo ao 1.
3. **Salto 2 (consolidação)** — precisa de 1 (episódios p/ consolidar) + 4.
4. **Salto 3 (iniciativa)** — precisa de 1 (recall), 4 (gating) e do canal de alertas.
5. **Organismo vivo** — por último, lê os estados de 1–4.

## Custo & performance
- Determinístico por padrão. Claude só no briefing (existente, cacheado) + 1
  diário/noite. Recall é in-memory sobre janela limitada. Consolidação é batch
  noturno. Tudo em `AiPromptLog` (custo/latência auditáveis).

## Riscos & mitigações
- **Memória incha** → poda por saliência + protótipos (2c).
- **IA vira spam** → governança de iniciativa + aprende-com-descarte (3b).
- **Hipótese overfit** → amostra mínima + status `refuted` na revalidação.
- **Memória inventada** → refs `episode:`/`hypothesis:` passam pelo truth-guard.

## Definição de pronto (por salto)
- Spec do núcleo puro de cada serviço novo (padrão da casa).
- Verificação ponta a ponta no preview (o comportamento real, não só o tipo).
- **Sem migração** (JSON nos modelos `Ai*`/`OperationalAlert` existentes).
