# SINAPSE — Plano de Evolução Significativa (2026-07)

> **HISTÓRICO** — baseline declarado: avaliação externa de 07/2026. Superado, como fonte de ESTADO do programa, por [`docs/program/README.md`](../../program/README.md). Continua válido como contexto e evidência. Índice completo: [`docs/archive/README.md`](../README.md).

> Escrito depois de uma avaliação externa honesta (Sistema 7.6 · IA 8.2 · Produção
> 6.4 · UX 7.4 · Potencial 8.5). Este doc é a resposta técnica e estratégica: como
> sair de "inteligência operacional baseada em regras + Claude como compositor"
> para um **cérebro operacional que aprende de verdade, prova resultado em dinheiro
> e ganha autonomia por mérito** — sem virar brinquedo e sem alucinar.

---

## 0. A tese (o que muda tudo)

O sistema hoje gera muito **sinal de atividade** (briefings, decisões, agentes,
telas) e ainda pouco **sinal de desfecho com atribuição de causa**. "Vivo" de
verdade não é ter linguagem e agentes — é **fechar o ciclo**: recomendar → agir →
medir o efeito real → atribuir o crédito à recomendação certa → mudar o
comportamento futuro → provar em minutos/R$.

Três verdades que guiam tudo abaixo:

1. **O LLM nunca decide.** Ele narra e raciocina sobre evidência. Decisão
   operacional mora em ferramentas determinísticas. (Isso já está certo — manter.)
2. **A cognição tem que ser dirigida por eventos, não por relógio.** Poll de 20s é
   a raiz de três problemas de uma vez (custo, log inflado, aprendizado enviesado).
3. **O moat não é o POS.** É o **loop de aprendizado que muda desfecho e comprova**.
   POS é commodity; cérebro operacional com prova de resultado, não.

---

## 1. Diagnóstico — concordo, e vou além

A crítica externa acertou. Onde eu aprofundo:

| Ponto levantado | Verdade | O que está por baixo (mais fundo) |
| --- | --- | --- |
| Poll 20s grava `AiDecisionLog` a cada briefing | Real | Não é só custo/log: **envenena o aprendizado** — o mesmo contexto é registrado dezenas de vezes, criando falso peso amostral. O sinal de aceite fica diluído. |
| Guard é lexical (overlap de token) | Real | Mas o guard é a **costura certa** — trocá-lo é um swap, não um rebuild. Falta: contrato de claims estruturado + checagem numérica + entailment barato. |
| Feedback granular salvo, aprendizado distribui por briefing | Real | É o **desalinhamento mais caro**: sem atribuição de crédito a nível de recomendação × contexto, o "aprendizado" é um re-ranker heurístico, não um aprendiz. |
| `setInterval` em múltiplas réplicas duplica | Real | Latente hoje (1 réplica), fatal ao escalar. Precisa de **leader election** (advisory lock do Postgres) antes de qualquer scale-out. |
| Chunks > 500 kB (three.js) | Real | O 3D imersivo deve ser **lazy-loaded** só ao "Entrar no Cérebro". Ganho fácil de performance. |

**O que eu acrescento que não estava na lista:**

- **Evidência é snapshot, não stream.** O cérebro reage a uma foto a cada 20s. Um
  cérebro reage a **transições** (pedido enviado, prazo estourado, mesa aberta).
  Fundir o CoreAI com a espinha event-sourced resolve custo E dá a sensação de
  vida real (reação no momento do evento).
- **Não existe camada econômica.** Nenhuma recomendação carrega **valor esperado**
  (minutos salvos / R$ protegidos). Sem isso, não dá para medir a IA por
  resultado nem para vender por resultado.
- **A confiança não governa a autonomia de forma dinâmica.** O autopilot tem gate
  por ação, mas a autonomia deveria **subir e descer sozinha** conforme a acurácia
  medida do desfecho — uma escada de confiança que se auto-governa.
- **Cold-start por restaurante.** Cada filial aprende do zero. Um sistema desenhado
  para **priores federados entre restaurantes** (o Benchmark já cheira isso) vira
  um moat que incumbente com dado siloado não copia.

---

## 2. As três fundações que faltam

### Fundação A — Cognição dirigida por evento + economia de decisão
Mata o poll de 20s e o log inflado, e é o que faz parecer (e ser) viva.

- CoreAI **assina o outbox/stream de eventos** (a espinha event-sourced já existe:
  `EventStoreEntry`/outbox/`globalSequence`/`ProjectionCheckpoint`). Mantém uma
  **working memory** (projeção de estado do salão/cozinha/caixa).
- Rebrief só em **transição relevante**, com **debounce** e **hash de evidência**:
  se o hash não mudou, reusa o `decisionId` — não cria decisão nova.
- `AiDecisionLog` passa a registrar **um caso por situação distinta**, não por tick.
  O aprendizado deixa de ter viés de repetição.
- Frontend: WebSocket empurra o briefing; o poll vira fallback de reconexão.

### Fundação B — Aprendizado com atribuição de crédito (virar aprendiz de verdade)
Isto é o que tira o "regras + Claude" e coloca "aprende".

- Log estruturado por **tupla decisão-desfecho**: `(features do contexto, recomendação
  mostrada, ação tomada, desfecho observado, Δ métrica, propensão)`.
- **Avaliação offline de política** sobre esses logs (inverse-propensity /
  doubly-robust) para estimar "essa recomendação, neste contexto, melhora o
  desfecho?" sem experimento arriscado.
- **Bandit contextual** (começar simples: Thompson por `ação × bucket de contexto`)
  decide **qual recomendação surfacar** e com que confiança — substituindo o
  re-ranker heurístico atual, mantendo o guard e o humano no comando.
- `statementFeedback` (já salvo, hoje subaproveitado) vira **o** sinal de crédito.

### Fundação C — Camada econômica + Guard v2 (medir/vender por resultado + verdade dura)
- Cada recomendação carrega **valor esperado** (min salvos, R$ protegidos, ruptura
  evitada). O `OutcomeService` já observa resolução — estende para **valor
  realizado**. Painel: "A Sinapse te poupou X min / R$ Y esta semana; acertou Z%."
- **Guard v2 — contrato de claims:** o LLM devolve `{claim, refs, numbers}`
  estruturado. Validação por claim: (a) ref existe; (b) todo número do claim
  aparece na evidência citada; (c) entailment barato (embeddings/modelo pequeno)
  claim⊆evidência. Sem isso, recusa. Sai do lexical para o verificável.

---

## 3. Roadmap por fases (cada fase sobe uma nota real)

### FASE E — Endurecer (produção 6.4 → 8+). Fundação A + ops.
Objetivo: confiável sob carga real, custo previsível, sem log-lixo.
1. **Cognição por evento + hash de decisão** (mata poll/log inflado). *(Fundação A)*
2. **Leader election** por advisory lock do Postgres para todos os monitores
   (`pattern`/`outcome`/`consolidation`/`initiative`) — idempotência sob N réplicas.
3. **Circuit breaker de custo** por tenant (teto diário de gasto Claude; ao
   estourar, cai no determinístico e avisa — o Zelador já tem a narrativa "modo
   local").
4. **Lazy-load do 3D** (three.js só no "Entrar no Cérebro") + split de chunks.
5. **Observabilidade**: SLOs (latência de briefing, taxa de recusa do guard, custo
   por dia por filial), alertas de saúde da própria IA.

### FASE A — Aprender de verdade (IA 8.2 → 9). Fundação B + C.
1. **Atribuição de crédito**: log decisão-desfecho + `statementFeedback` como sinal. *(B)*
2. **Bandit contextual** por ação×contexto substitui o re-ranker. *(B)*
3. **Camada econômica**: valor esperado × realizado em cada recomendação. *(C)*
4. **Guard v2**: contrato de claims + checagem numérica + entailment. *(C)*
5. **Escada de autonomia**: autopilot generalizado — cada ação ganha/perde
   autonomia sozinha conforme a acurácia medida cruza limiares, com veto humano.

### FASE F — Frota + Produto (potencial 8.5 → realizar). Moat + mercado.
1. **Priores federados** entre filiais/restaurantes: nova casa herda o aprendizado
   da rede e personaliza (mata cold-start; vira moat).
2. **Brain-OS POS-agnóstico**: conectores para ingerir stream de POS existentes
   (Toast/Square/Lightspeed) e ser a inteligência por cima — desvia da guerra de
   hardware/pagamento/offline que hoje se perde.
3. **Precificação por resultado**: cobrar sobre o valor comprovado (min/R$
   economizados), não por feature. A camada econômica (Fase A) é a prova.
4. **Ações operacionais mais fundas** (catálogo fechado, sempre auditável):
   cozinha (repriorizar fila), estoque (alerta/sugestão de compra), pausar item,
   remanejar mesa — cada uma com valor esperado e escada de autonomia.

---

## 4. Norte de produto

Não ser "mais um POS". Ser **o gerente operacional que nunca dorme** — POS próprio
ou plugável. A Sinapse é o diferencial: vende o **desfecho** (menos atraso de
cozinha, giro de mesa mais rápido, menos ruptura, menos furo de caixa), não a
lista de telas. O incumbente tem pagamento e hardware; ele **não tem** um cérebro
que aprende com atribuição de crédito e prova resultado em dinheiro. Esse é o
espaço.

---

## 5. Primeiros três passos (ordem sugerida, PR-sized)

1. **Hash de evidência + reuso de `decisionId`** no `assistant.service` e poll →
   evento no `BrainCenter`. Barato, alto impacto: corta custo, log-lixo e viés de
   aprendizado de uma vez. (Fundação A, incremento seguro.)
2. **`statementFeedback` alimentando o aprendizado** (alinhar
   `learning.service` ao feedback granular) + começar a logar a tupla decisão-desfecho.
   (Fundação B, primeiro degrau.)
3. **Valor esperado por recomendação** no catálogo de ações + realizado no
   `OutcomeService` → primeiro painel "quanto a Sinapse te poupou". (Fundação C,
   é o que abre a conversa de vender por resultado.)

Cada passo é determinístico, testável (spec por serviço), zero-migração onde
possível (JSON nos `Ai*`) e mantém guard + humano no comando. Nada cosmético.

---

## Princípios inegociáveis (herdados)
Guard intacto; humano decide (autonomia só por mérito medido e opt-in); sem
migração desnecessária (JSON versionado nos modelos `Ai*`); spec por serviço;
determinístico por padrão, Claude só onde vale; toda afirmação rastreável a `ref`.

Relacionado: `plano-gerente-invisivel.md`, `plano-sinapse-viva.md`,
[[event-sourcing-spine]], [[gerente-invisivel-plan]].
