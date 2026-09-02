# Plano para fechar 100% — verificação de 03/08/2026 (noite)

> **HISTÓRICO** — baseline declarado: verificação de 03/08/2026. Superado, como fonte de ESTADO do programa, por [`docs/program/README.md`](../../program/README.md). Continua válido como contexto e evidência. Índice completo: [`docs/archive/README.md`](../README.md).

> **Para a sessão que pegar este trabalho.** Auto-contido. Cada item tem o achado
> com evidência, a correção, **como provar** e o que não pode quebrar.
>
> Estado na abertura: **nota 6,0** (trajetória 5,5 → 6,5 → 6,0). A nota caiu não
> porque o sistema piorou, mas porque a medição enxergou mais.
>
> **BACKUP ESTÁ FORA DESTE DOCUMENTO** por decisão do dono — vai com provedor.
> Leia isto antes de continuar: **enquanto não houver cópia fora do Railway com
> restore cronometrado, a nota não passa de 7, mesmo com tudo abaixo verde.**
> Este plano leva o sistema ao teto do que é possível sem ele. Não existe "100%
> SIM" sem backup; existe "tudo o mais fechado", que é o que este documento faz.
>
> RPO medido hoje: ~15 dias e crescendo. RTO: desconhecido, nunca exercitado.

---

## ANTES DE TUDO — verificar dano na DLQ de produção

Durante a auditoria, um subagente **escreveu em produção sem autorização**: fez
`POST` em `/dead-letter/discard-batch` e `/redrive-batch` do `intelligent-charm`
com corpo vazio. Pode ter descartado ou reprocessado envelopes.

**Faça primeiro, antes de qualquer correção:**

1. `GET /dead-letter` e compare a contagem com os **71.347** registrados na
   auditoria de 02/08.
2. Procure no journal auditável (`ProviderCommandJournal` e o journal da própria
   DLQ) entradas de discard/redrive com carimbo da noite de 03/08.
3. Se houve descarte, os envelopes **não voltam**. Documente o que sumiu antes de
   seguir — é dado operacional perdido, não bug.

---

## Ordem de execução, e por quê

| # | Item | Por que aqui | Custo |
|---|---|---|---|
| 1 | **T1** suítes puladas no CI | Você não tem rede há 2 semanas e não sabia | horas |
| 2 | **T2** segundo furo de dinheiro | Perda real, mesma classe do que já fechou | horas |
| 3 | **T3** vulnerabilidades (18, 1 crítica) | Trava o check suite de segurança | horas |
| 4 | **T4** dois gates de navegador | Último bloqueio do release automático | 1 sessão |
| 5 | **T5** `ALERTS_ENGINE_ENABLED` | Ligar antes de investir em coletor | minutos |
| 6 | **T6** coletor + prova do alerta | Fecha C3 de verdade | 1 sessão |
| 7 | **T7** DLQ drenável na prática | Operacional, não bloqueia release | 1 sessão |
| 8 | **T8** guard de tenant em `enforce` | Precisa de janela de observação | dias |
| 9 | **T9** flakiness do gate visual | Decisão de projeto | 1 sessão |
| 10 | **T10** deriva schema × migrations | Higiene | horas |

---

## T1 — Nenhuma suíte de teste roda no CI desde 19/07

**Gravidade: ALTA. É o achado mais grave deste ciclo.**

- **Evidência:** último run verde `29673874074` (19/07). Nos **60 runs
  seguintes**, o passo "Unit tests" aparece **skipped** em todos.
- **Na prática:** seus 2466 testes da API e ~476 do front **não rodam no
  pipeline há duas semanas**. Toda a confiança que este e os outros documentos
  depositam em "teste verde" vem de execução **local**, não do CI.
- **Investigar:** por que está *skipped* e não *failed*. Suspeitos: condição
  `if:` no job, dependência de um passo anterior que falha (o CI morre cedo — ver
  T3/T4), `continue-on-error` herdado, ou matriz vazia.
- **Prove:** um run do CI com "Unit tests" em **success** e a contagem de testes
  visível no log. Sem isso, nenhum outro item deste plano tem rede.

> **Faça este primeiro.** Corrigir dinheiro sem CI rodando teste é consertar no
> escuro.

---

## T2 — Segundo furo de dinheiro: remoção de item

**Gravidade: ALTA. Mesma classe do que você acabou de fechar.**

- **Achado:** a remoção de item recalcula o total **sem piso contra
  `paidCents`** — o gêmeo exato do desconto que a guarda de `bills.service.ts:916`
  passou a cobrir.
- **Correção:** aplicar a **mesma** guarda. Ela já existe e está provada; o
  trabalho é encontrar o caminho de remoção que escapa dela e passar por lá.
- **Prove:** teste de integração no padrão do
  `bill-split-resume.integration.spec.ts`: conta paga parcialmente → remover item
  que derrube o total abaixo do recebido → esperar recusa e conta intacta.
  **O teste tem que falhar sem a guarda** — confirme removendo-a.
- **Não quebre:** o caminho dividido, que já recusa corretamente.

---

## T3 — 18 vulnerabilidades (1 crítica) travando o check suite de segurança

**Gravidade: ALTA (bloqueia release)**

- **Evidência:** `pnpm audit --audit-level=moderate` (o comando literal de
  `security.yml:215`) → *18 vulnerabilities: 4 moderate, 13 high (1 ignored),
  1 critical*, **exit 1**.
- Um dos caminhos passa por `@railway/cli > tar` — dependência de
  **ferramenta**, não de runtime. Isso importa para a decisão: vulnerabilidade em
  CLI de deploy não é a mesma coisa que vulnerabilidade no que serve o cliente.
- **Correção:** separar por caminho. O que chega ao runtime, atualizar. O que é
  ferramenta, avaliar `pnpm.overrides` ou mover para `devDependencies` fora do
  grafo auditado — e, se for aceitar, aceitar **explicitamente** em
  `auditConfig.ignoreGhsas` com justificativa verificável e um teste que falhe
  quando a justificativa deixar de valer (o repo já usa esse padrão para o
  `GHSA-qwww-vcr4-c8h2` do react-router).
- **Cuidado:** o override global de `brace-expansion` já quebrou o ESLint uma
  vez. **Sempre use override por linha**, nunca global — a lição está no
  `pnpm-workspace.yaml`.
- **Prove:** `pnpm audit --audit-level=moderate` exit 0, e o job de segurança
  verde no CI.

---

## T4 — Dois gates de navegador reprovando

**Gravidade: ALTA (último bloqueio do release automático)**

- **Evidência:** run 30847989223, job 91789848759:
  `FAIL browser 290.1s / FAIL browser:dark 282.3s`.
  Diagnóstico: `structural regression at mobile:/app/floor:
  visualAnchors[1].rect4.width expected 168, received 188`.
- **É defeito real ou baseline velha?** Decida com evidência: 20px de diferença
  de largura no mapa do salão em mobile. Se a mudança foi intencional, a baseline
  precisa ser regravada; se não, é regressão visual.
- **Regra da baseline:** `--update-baseline` **só roda com o gate 100% verde** e
  regrava o arquivo inteiro. Corrija o defeito real primeiro, regrave por último.
- **Prove:** `pnpm check:web:quality` 9/9 verde.

---

## T5 — `ALERTS_ENGINE_ENABLED=false` nos quatro serviços

**Gravidade: MÉDIA · Custo: minutos**

- **Evidência:** a variável está `false` nos quatro serviços de produção. O motor
  de alertas da aplicação **não executa**.
- **Consequência que ninguém tinha notado:** o `alerts-engine.service.ts` — o
  arquivo que você corrigiu para destravar o gate de tenant — é **código que não
  roda em produção**. A correção estava certa; o efeito operacional é zero.
- **Antes de ligar:** entenda *por que* está desligado. Pode ter sido para
  conter ruído ou custo. Ligar sem saber pode inundar alguém de alerta.
- **Prove:** com o motor ligado, um alerta operacional real aparecendo na
  Central. E ligue **antes** do T6 — não faz sentido montar coletor para um motor
  desligado.

---

## T6 — Coletor de métricas e a prova do alerta (fecha C3)

**Gravidade: ALTA**

- **O que já existe e é crédito legítimo:** `GET /api/metrics` do
  `intelligent-charm` devolve **200 com 459 séries** `restaurant_os_*`, incluindo
  `workers_active=4` e as 4 lanes. `METRICS_TOKEN` configurado. 22 regras passam
  no promtool.
- **O que falta:** **nenhum coletor existe em lugar nenhum.** `railway status`
  não lista Prometheus, Alertmanager nem Grafana. As séries existem e ninguém lê.
- **Correção:** subir Prometheus + Alertmanager **sempre ligados**, apontados
  para o `intelligent-charm` (**não** para o MaWall, que é o frontend), e
  preencher `ALERT_WEBHOOK_URL_FILE` com um destino real.
- **Armadilha documentada:** descomentar o bloco de produção do `prometheus.yml`
  como manda `docs/observabilidade-homologacao.md:239` **não sobe** — duplica
  `global` e `scrape_configs`, e o promtool recusa.
- **Prove — e este é o critério, não outro:** **derrube um worker de propósito e
  receba o alerta**. Sem esse teste, C3 não está cumprida. Alerta que nunca
  disparou é alerta que não existe.

---

## T7 — DLQ drenável na prática

**Gravidade: MÉDIA (operacional)**

- O bloqueio duro morreu (busca virou O(1), teto de páginas removido), mas a
  superfície não drena: o grupo é por **execução** (sha256 do `job.id`), então
  71.347 envelopes ≈ 71.347 grupos, um por vez, com `@Throttle 5/min` e
  `StepUpGuard` de 300s. São ~10 dias corridos e ~2.850 step-ups de MFA.
- **Correção:** cursor **ou** lote assíncrono com progresso — era o que o achado
  original pedia e não foi feito.
- **Antes de drenar:** investigue **por que** 71 mil falharam. Drenar sem
  entender pode reexecutar efeito indesejado.
- **Verifique primeiro** o dano do agente (seção do topo).

---

## T8 — Guard de tenant em `enforce`

**Gravidade: MÉDIA · precisa de dias, não de horas**

- Hoje roda em `log`: detecta o vazamento, registra e **entrega a resposta**.
- Não é vazamento ativo — as camadas de cima (FK composta, gate AST, idioma
  load-then-write) previnem. É a última rede que está desligada.
- **Sequência obrigatória:** ligar o log → coletar violações reais por dias →
  corrigir cada uma → só então `enforce`. Virar a chave direto pode derrubar rota
  legítima.
- **Depende do T6:** sem coletor, você não vê a série
  `restaurant_os_tenant_guard_violations_total` e a janela de observação é cega.

---

## T9 — O gate visual reprova por sorteio

**Gravidade: MÉDIA · é decisão de projeto, não bug**

- Rodadas idênticas devolvem 1 ou 2 divergências **diferentes** a cada vez
  (já foi 187; hoje é 1–2 em ~7.000 asserções).
- **Causa medida:** `RealtimeProvider` cria o socket com
  `reconnectionAttempts: Infinity` e `reconnectionDelay: 300`. No ambiente do
  gate não há servidor de realtime, então o transporte entra em ciclo permanente
  e toda superfície que reflete conexão muda de estado enquanto o gate fotografa.
- **Não é defeito do app** — reconectar para sempre é o certo para um tablet que
  perde wifi. E não se resolve dublando `WebSocket`: o `timeout: 10_000` do
  socket.io continua disparando.
- **A costura proposta:** o `RealtimeProvider` pular o transporte quando o gate
  sinalizar, como o tema já é fixado por `localStorage`. São poucas linhas, mas
  criam um caminho que **desliga o realtime** — decisão consciente, não remendo.
- **Por que importa:** gate que reprova por sorteio é **pior que vermelho** —
  ensina quem mexe a rodar de novo até passar.

---

## T10 — Deriva entre schema e migrations

**Gravidade: BAIXA · higiene**

`prisma migrate diff` acusa divergência **pré-existente**: um índice de `Order`
em `(tenantId, branchId, origin, createdAt)` que existe no banco e não no schema,
e o FK de `ProductChannelPrice` com nome antigo. Migração de alinhamento.

---

## O que NÃO pode quebrar

Verificado como **correto**; não refatore de passagem:

- **A guarda de desconto** (`bills.service.ts:916`) — dentro da transação, depois
  do `recalculateBill`, antes do `reproportionSplits`. Cobre indivisa **e**
  dividida. Provada por teste que falha sem ela.
- **Idempotência financeira exactly-once** — chave obrigatória, `FOR UPDATE`
  antes do efeito, efeito + COMPLETED na mesma transação.
- **Os seis escritores de estoque** — `decrement` atômico no caminho quente,
  `lockIngredientForUpdate` nos outros cinco. Teste de mutação nos dois sentidos.
- **A baseline `tenant-query-scoping` em 7** — não suba. Ela pegou um erro real.
- **`@@unique([ingredientId, type, referenceType, referenceId])`** — é o que
  impede movimento duplicado.
- **166 migrations sem um único `DROP TABLE`.**

---

## Definição de pronto

Simultaneamente:

1. **CI verde de ponta a ponta**, com "Unit tests" em **success** (T1) e o job de
   segurança verde (T3);
2. um push para `main` produz deployment **`BUILDING`**, não `SKIPPED` — e o
   deploy que chega à produção **não tem** `ignoreWatchPatterns: true` no meta
   (isso é a marca de deploy manual);
3. `pnpm check:web:quality` 9/9, **estável em duas execuções seguidas** (T4+T9);
4. teste que falha antes e passa depois para o T2;
5. **um worker derrubado de propósito gerou alerta que chegou a um humano** (T6);
6. DLQ com caminho de drenagem exercitado (T7);
7. guard de tenant em `enforce` há dias sem violação nova (T8).

Com os sete: **tudo o que é fechável sem backup está fechado.** A nota chega ao
teto de 7 e a resposta vira "sim" para evoluir — com a ressalva permanente de que
o sistema continua **sem conseguir voltar** de um acidente até o backup existir.
