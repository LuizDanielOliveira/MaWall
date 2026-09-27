# Entregas V2 — revisão transversal (26/09/2026)

Três revisões adversariais, somente leitura, sobre a árvore integrada em `a6d27a1` (lote 1 + lote 2),
cada uma com um foco: (R1) caminho do dinheiro na API; (R2) doca, Sinapse no painel e KDS;
(R3) `geo-sim`, motores de mapa, medidor de qualidade e Sinapse na API. Regra dos revisores: só
"CONFIRMADO" quando o caminho foi lido no código (vários achados foram reproduzidos com sondas
sobre o `geo-sim.ts` transpilado); "PLAUSÍVEL" quando a lógica foi confirmada mas o efeito não foi
executado. **Nenhum achado CRÍTICO.** Nenhuma dupla contabilização, escrita com versão velha,
cruzamento de filial nem "voltou/acertado" inferido foi encontrado no caminho do dinheiro.

A coluna "Destino" diz o que foi feito com cada achado: **corrigido** (com o teste que prova a
correção) ou **follow-up** (com o motivo). Validação da árvore corrigida no fim deste documento.

## R1 — caminho do dinheiro (API)

| # | Sev. | Onde | Cenário | Destino |
| --- | --- | --- | --- | --- |
| R1-1 | MÉDIA | `delivery.service.ts` (`readRunSnapshots`/`readMapDeliveries`) | Caixa fechado → collect → 200 PENDING: as paradas ganham `returnedAt` e a corrida some de `runs[]`/`deliveries` no próximo snapshot; o contador diz "acerto pendente" sem linha para "Acertar agora" | **corrigido**: corridas `closedAt: null` e paradas DELIVERED sem `settledAt` ficam no snapshot — integração "caixa fechado: 200 PENDENTE… a segunda chamada… acerta e fecha" (painel e `overview` trazem a corrida) |
| R1-2 | MÉDIA (desenho) | `delivery-run.service.ts` (re-collect) | Segundo recolhimento sem `receivedCashCents` assume o esperado e reescreve `collectedAt`/resumo: a falta contada no primeiro só sobrevive no audit | **corrigido**: `collectedAt` first-write; sem valor novo vale o CONTADO antes; `previousCollections[]` — unit "o recolhimento repetido da corrida PENDENTE" (3) + integração "contagem curta no caixa fechado…" |
| R1-3 | MÉDIA | `courier-stop-payment.ts`, `courier-link.service.ts`, `delivery-run-collect.ts` | Intenção online não confirmada com saldo: portal diz "pago" e proíbe declarar; recolhimento diz UNKNOWN e só aceita uma forma → operador inventa recebimento ou a corrida não fecha | **corrigido**: pré-pago é o comprovado (conta sem saldo); declaração permitida com saldo; resolução `NOT_RECEIVED` deixa a parada devendo e a corrida PENDENTE (`STOP_NOT_RECEIVED`), sem pagamento inventado — courier-link (3) + unit "a parada NAO RECEBIDA" + integração "pix online nao confirmado…" |
| R1-4 | MÉDIA (plausível) | consumo de estoque por parada dentro do collect | Duas corridas recolhidas ao mesmo tempo com ingredientes cruzados → possível 40P01 (deadlock); sem dupla contagem (retry seguro), mas o clique único vira erro | **corrigido (27/09)**: o recolhimento pré-trava os ingredientes de todas as paradas na ordem global do estoque — reproduzido antes (40P01) e verde depois (`delivery-run-stock-lock.integration.spec.ts`) |
| R1-5 | BAIXA | `delivery-run.service.ts` (`delivery.run.returned`) | Km da volta por parada (dinheiro do entregador) não vai à auditoria no recolhimento | **corrigido**: `delivery.run.returned` traz volta e total por parada — unit "a trilha do retorno no recolhimento" |
| R1-6 | BAIXA | `delivery-run-return.ts`, `receipt` | Corrida PENDING fechada pelo caminho unitário: recibo continua `PENDING`/`closed: false` | **corrigido**: `closed`/`settlement` vêm da linha — unit "o recibo" + integração "pix online…" |
| R1-7 | BAIXA | `changeFundReturnedCents` | Com contagem curta o campo afirma o fundo inteiro | **corrigido**: devolvido = clamp(contado − vendas, 0, fundo) — unit "o fundo devolvido nunca passa do fundo…" |
| R1-8 | BAIXA | `delivery-run-collect.ts` (declaração) | Nota declarada menor que o devido é elevada ao saldo em silêncio | **corrigido**: `UNDERPAID_DECLARED` exige resolução e o recibo mostra a nota dita — unit "nota declarada pelo motoboy menor que o saldo…" |
| R1-9 | BAIXA | ordem das checagens do collect | Chave nova depois de recolhido devolve `VERSION_CONFLICT` à tela velha em vez de `ALREADY_COLLECTED` | **corrigido**: estado terminal antes da versão — unit "a TELA VELHA… tambem recebe ALREADY_COLLECTED" |

Observações de R1 (não bugs): trava de admissão do journal por tenant fica presa pela duração do
recolhimento (padrão pré-existente, ampliado); timeout do kernel HTTP (30 s) para N paradas sob
contenção (retry seguro); `COURIER_REPORT_ACCEPTED` existe e nada o escreve; em PENDING o
entregador é liberado com dinheiro não acertado (coerente com "presença ≠ dinheiro"; a tela diz).

## R2 — doca, Sinapse no painel e KDS

| # | Sev. | Onde | Cenário | Destino |
| --- | --- | --- | --- | --- |
| R2-A1 | ALTA | `KdsTicketCard.tsx`, `kds-departure-hints.ts` | Dica com `departAt`/`readyBy` não parseável → `RangeError` em render derruba o quadro | **corrigido**: dica com hora ilegível não entra; cartão não cai — `kds-departure-hints.test.mjs` (2 casos) |
| R2-M1 | MÉDIA | `RoutesDeliveries.tsx` (`confirmRunAfterUncertainty`), `run-collect.ts` | Após timeout, a mesma chave com base nova → 409 `IDEMPOTENCY_FINGERPRINT_MISMATCH` traduzido como recusa genérica | **corrigido**: releitura compara a base do gesto (versão e resumo) e fecha a chave; `FINGERPRINT_MISMATCH` = conflito — `run-collect.test.mjs` + U10c/U10d/U10f |
| R2-M2 | MÉDIA | `run-collect.ts` | 502/503/504 sem `code` rodam a chave e mostram "falhou" sem releitura | **corrigido**: 502/503/504 sem `code` = incerteza (mesma chave); `COMMAND_PENDING`/`OUTCOME_UNKNOWN` não rodam a chave — `run-collect.test.mjs` + U10e/U10f |
| R2-M3 | MÉDIA | `useAnchoredOrder` | Com pino selecionado, filtrar rotula o resultado como "N novas" | **corrigido**: o recorte novo reinicia a ancoragem — M06b |
| R2-M4 | MÉDIA | `sinapse-departures.ts` | `expiresAt` inválido vira plano "atual" sem prazo | **corrigido**: `expiresAt` ilegível = vencido — `sinapse-departures.test.mjs` + behavior do cartão |
| R2-B1 | BAIXA | `collectRun` | Dois `mutate` no mesmo tick (só programático) | **corrigido** por R2-M2 (códigos não finais não rodam a chave) — U10f |
| R2-B2 | BAIXA | `RunCard.tsx` | "Ver recibo" com `receiptId: ""` | **corrigido**: "Ver recibo" só com id do servidor — U10g/U10h |
| R2-B3 | BAIXA | `SinapseDepartureCard.tsx` | Escape no seletor de motivos grava IGNORED; foco cai no body após responder | **corrigido**: Escape só fecha; foco vai ao porto da doca e não é roubado — behavior do cartão (3 casos) |
| R2-B4 | BAIXA | `RunInspector.tsx` | Trocar de corrida com o inspetor aberto devolve o foco ao gatilho anterior | **corrigido**: refoca ao trocar de corrida e devolve ao gatilho mostrado — U03b |
| R2-B5 | BAIXA | `RunLine`/`RunCard` | Plurais ausentes ("1 paradas") | **corrigido**: `_one/_other` nos dois catálogos — U02b |
| R2-B6 | BAIXA | `SinapseDepartureCard`, `RunCard` | Frases do servidor (`reasons`, `blocker.message`) cruas na tela; em en-US aparecem em português | **corrigido (27/09)**: `reasonCodes` na API (12 códigos) e tradução no painel com queda para `reasons` (testes em pt-BR e en-US) |
| R2-B7 | BAIXA (pré-existente) | `RoutesDeliveries.tsx` | `common.close` não existe nos catálogos | **corrigido**: `common.close` nos dois catálogos |
| R2-B8 | BAIXA (plausível) | `SinapseDepartureCard.tsx` | `setTimeout` sem teto | **corrigido**: teto de 2^31−1 ms — behavior do cartão (2 casos) |
| R2-B9 | BAIXA (perf) | `KdsBoard.tsx`, `KdsTicketCard.tsx` | Map recriado a cada tique → todo cartão re-renderiza; `role="status"` por ticket | **corrigido**: índice memoizado por resposta e vencimento; selo sem região viva — `kds-departure-hints.test.mjs` |
| R2-B10 | BAIXA (borda) | `RunCard.tsx` | "Acertar agora" ignora `cta.kind` com `summary === null` | **corrigido (27/09)**: "Acertar agora" desativado sem resumo, com bloqueio ou forma pendente (R2-B10 na doca) |

Observação de R2: após o 409 a doca aplica `current` ao cache **e** invalida (U07 consagra); com
réplica atrasada o refetch pode reverter `current` — decisão explícita pendente.

## R3 — geo-sim, motores, qualidade e Sinapse na API

| # | Sev. | Onde | Cenário | Destino |
| --- | --- | --- | --- | --- |
| R3-M1 | MÉDIA | `arrival-data.service.ts`, `arrival.service.ts` | Entregador ON_ROUTE com `returnDueAt` vencido vira "disponível agora" → `DEPART_NOW` com quem ainda está na rua (previsão virou fato) | **corrigido**: `availableBasis`; retorno previsto vencido nunca é DEPART_NOW (WAIT com motivo) — planner + unit + integração |
| R3-M2 | MÉDIA | `run-planner.ts` (`hhmm` UTC) | Motivos com hora UTC exibidos ao operador ("15:30" para 12:30 local) | **corrigido**: `PlanConfig.timeZone` com o fuso da filial (sem fuso: UTC com nota) — planner + unit + integração |
| R3-M3 | MÉDIA | `arrival.service.ts` | `blocking` não considera parada sem prontidão conhecida; KDS não vê quem segura a saída | **corrigido**: `blocking` ⊂ `waitingForStopIds` — unit (2 casos M3) |
| R3-M4 | MÉDIA (plausível) | `map-quality.ts` + motores | Pausa de câmera (arraste) medida como passo lento → `lite` indevido | **corrigido**: `markGap()` ao suspender/acordar nos dois motores — `map-quality.test.mjs` M4 + `delivery-map-performance` |
| R3-M5 | MÉDIA (plausível) | `map-quality.ts` | Limiar relativo ao passo tentado → oscilação full↔lite a cada ~26 s | **corrigido**: recuperação mais exigente que a queda — `map-quality.test.mjs` M5 |
| R3-M6 | MÉDIA | `geo-sim.ts` | Entrega fora de ordem: volta entra no traço com a moto ainda entregando; volta animada nasce da conclusão errada | **corrigido**: volta só com todas concluídas, ancorada no maior carimbo (`runCompletedAt`) — `a-perna-seguinte-nasce-do-fato` (2 casos) |
| R3-M7 | MÉDIA (plausível) | `arrival-data.service.ts` | Custo por chamada (1.500 comandas + relações a cada poll; dois endpoints recomputam; sem teto de paradas) | **corrigido (27/09)**: cache por filial (60 s), computação compartilhada entre as duas rotas, teto de 300 paradas com `missing` |
| R3-B1 | BAIXA | `geo-sim.ts` | Fato anterior à saída desloca o cronômetro da promessa | **corrigido**: fato antes da saída parte da saída — `a-perna-seguinte-nasce-do-fato` |
| R3-B2 | BAIXA | `geo-sim.ts`, Leaflet | Carimbo ilegível → NaN → `setLatLng` lança e mata o laço | **corrigido**: carimbo ilegível → `null`; Leaflet pula fração NaN — `a-perna-seguinte-nasce-do-fato` + `delivery-map-performance` |
| R3-B3 | BAIXA | `geo-sim.ts` | Assinatura não inclui lat/lng da parada (perna reta) | **corrigido**: lat/lng da parada na assinatura — `a-assinatura-da-corrida-nao-mente` |
| R3-B4 | BAIXA | `arrival.service.ts` | `readyBy` no passado | **corrigido**: `readyBy` nunca no passado; sem dica para o que já está pronto — unit (2 casos) |
| R3-B5 | BAIXA (plausível) | `arrival.service.ts` | Dedupe devolve plano novo com `decisionId` antigo | **corrigido**: ao reutilizar o registro, a resposta é o plano e a sugestão gravados — unit B5 |
| R3-B6 | BAIXA | `geo-sim.ts` | `surviving` pode descartar o último vértice com teto pequeno | **corrigido**: primeiro e último vértice antes do corte — `geometria-progressiva` B6 |
| R3-B7 | BAIXA | Leaflet | Laço vivo com `simSpeed <= 0` (inalcançável hoje) | **corrigido**: `simSpeed` 0 para o laço do Leaflet — `leaflet-loop-obedece-a-velocidade.test.mjs` (novo); pinos de paridade atualizados |
| R3-B8 | BAIXA | `arrival-data.service.ts` | `readyAt` observado de comanda DELIVERED sem `readyAt` usa `deliveredAt` sem nota | **corrigido**: nota de teto inferido — unit B8 |

Observações de R3: em OBSERVE a resposta continua trazendo `plan` — **decidido** manter: a rota exige
`delivery.view`, a doca não monta cartão em OBSERVE, e o plano é exatamente o que a fase de observação
existe para medir; `overrideReason` é texto livre do operador (pode conter nome por escolha dele);
notas por parada são calculadas e descartadas; medidor só fecha janelas quando alimentado.

## Áreas verificadas sem achado

Idempotência e replay do collect (journal + efeitos + recibo no mesmo `tx`); releitura sob trava;
`summaryVersion` cobre todos os campos que mudam o valor; `changeFundCents` (DTO, CHECK, nulo ≠
zero); permissão `every` (`delivery.deliver` **e** `delivery.return`); tenant/filial em todas as
queries novas; núcleo único da baixa; ordem de travas; materialização legada única; hash da
assinatura (todos os vértices, ambos os eixos, −0/NaN/±∞, ida/volta separadas); `appendLeg` por
referência sem mutação por consumidores; Douglas-Peucker com âncoras; cache LRU; instância única e
cleanup dos motores; pinos leves = lista textual; escopo e privacidade da Sinapse (só ids/horas;
`inputs` apenas digerido); regras OBSERVE/ASSIST; chaves i18n novas presentes nos dois catálogos.

## Validação da árvore corrigida (26/09/2026)

As três frentes de correção pararam por limite do modelo durante a própria validação; o
orquestrador conferiu achado por achado no diff, corrigiu um teste com expectativa de ordem errada
(o plano sai na ordem da rua; o caso afirma o tipo de cada parada) e atualizou dois pinos de fonte
que procuravam a linha antiga do laço do Leaflet (mesma intenção, código novo). Um script de mutação
de uma frente deixou `RunCard.tsx` mutado no snapshot `cdc3a1d` (rotulado "não validado"); os
backups do script batem byte a byte com os arquivos atuais — a árvore validada não tem mutante.

| Frente | Prova |
| --- | --- |
| API | typecheck OK; unit `delivery` + `core-ai` + `integrations/channel-logistics` + inventários: 150 suítes / 1.340 testes; integração Postgres real (`delivery/`, `arrival`, `channel-logistics-reporter`, `journey`): 12 suítes / 113 testes; lint budget PASS; `check-tenant-query-scoping` OK; `check-tenant-isolation` OK; `check-scientific-language` PASS; `check-integration-specs-registered` OK |
| Portal | 227/227; typecheck OK |
| Web | typecheck OK; lint budget PASS; suíte completa (ver registro de execução); fixtures 7/7; build OK; `check-web-bundle-budget` PASS em todas as rotas (`/app/delivery` 399,57 / 400 KiB); i18n, design (19), acessibilidade (68) e tokens OK; gate de navegador `/app/delivery` PASS, 0 erros de runtime |

Os quatro follow-ups desta revisão (R1-4, R2-B6, R2-B10, R3-M7) foram corrigidos em 27/09, com
teste; ver a coluna "Destino". A folga da rota de entregas no orçamento caiu para
0,43 KiB. Tirar `delivery.*` do catálogo núcleo **não** a recupera — a rota passaria a baixar a
parte junto e o total dela não muda (só as outras rotas ganham; Configurações está a 1,12 KiB). O
próximo acréscimo à doca precisa de código sob demanda (como o cartão da Sinapse e o inspetor já
são); a separação do catálogo fica como follow-up para as demais rotas.

**Atualização de 27/09.** A separação do catálogo foi feita (`4d18b20`) e, como previsto acima, a
parte `delivery` sozinha deixava a própria rota em 400,86 KiB; o que a devolveu ao teto foi tirar
o texto do painel do iFood (já sob demanda) para uma parte própria e remover 21 chaves sem uso:
delivery 398,55, settings 389,95 KiB.

## R4 — desempenho dos comandos, medido (27/09/2026)

Achados por medição, não por leitura: o cenário `comandos` de `bench-delivery-scenarios.mjs`
(perfil pico) mediu 250–580 ms do toque ao quadro no Recolher e até 1.270 ms ao abrir o
planejador, contra 100 ms (resposta visual) e 200 ms (interação) do orçamento §23.2. As causas
saíram de perfil de CPU com sourcemaps, trace do Chromium com rastreamento de invalidação de
estilo e um comparador temporário de `memo` (não commitado).

| ID | Sev. | Achado | Destino |
| --- | --- | --- | --- |
| R4-1 | médio | `invalidate` recriada a cada render → `onConfirmAgain` novo em todo `RunCard` (era o aviso `exhaustive-deps` da própria linha) | corrigido (`c01b789`), `entregas-memo-estavel.contract.test.mjs` |
| R4-2 | médio | `collectRun` dependia de `collectStates` → todos os cartões a cada recolhimento | corrigido, idem |
| R4-3 | médio | `giveUp`/`waiveCode` dependiam do objeto do `useMutation` (novo a cada render no TanStack v5) → 76 `DeliveryRow` + 40 `ActiveRow` por toque | corrigido, idem |
| R4-4 | baixo | `onToggle` das fichas criado por ficha no render → 60 `CourierFiche` | corrigido, idem |
| R4-5 | baixo | `selectedStopId` global → todo `RunCard` a cada seleção | corrigido, idem |
| R4-6 | alto | `html:has([data-ui-version="2"] .rd-page)` → recálculo de estilo do documento inteiro (5.929 elementos, 264 ms) a cada nó inserido | corrigido: atributo `data-rd-page` posto pela Central; `delivery-map-performance.test.mjs` proíbe `:has()` no `html` |
| R4-7 | médio | `visibility: hidden` herdada na doca durante o planejamento → recálculo de ~1.500 nós | corrigido: `content-visibility` nas faixas com tamanho lembrado; rolagem devolvida (conferida igual à anterior) |
| R4-8 | médio | `busy` das mutações renderiza todas as linhas ao confirmar um despacho | **aberto**: próximo passo é o estado de ocupado por contexto nos botões folha; registrado como desvio de P04 |
| R4-9 | baixo | vidro (`backdrop-filter`) custa caro com renderização por software: o despacho mede mais rápido com o mapa em movimento, quando o vidro é desligado | **aberto**: hipótese a confirmar em aparelho com GPU |
| R4-10 | alto | chunk do motor do mapa fora do ar → a rejeição do `lazy` subia até a fronteira da aplicação e a Central inteira virava "modo seguro" (doca, fila e Recolher junto) — achado pela captura com o chunk bloqueado | corrigido: `MapEngineBoundary` (aviso no lugar do mapa, telemetria, nova tentativa e depois "Recarregar a tela", porque o Chromium guarda a falha do `import()` por endereço); `sem-mapa-a-central-continua.behavior.test.mjs` |
| R4-11 | médio | cartão de corrida com a linha das paradas por cima do cabeçalho: `.rd-panel .rd-row` (duas colunas) vencia a regra do cartão por especificidade — achado pelas capturas de "Na rua" e "Recolher" | corrigido em `delivery-workspace.css`; `cartao-de-corrida-uma-coluna.contract.test.mjs`; sobreposição medida em cada captura (0) |
| R4-12 | baixo | fora do escopo de Entregas: com zoom 200% num monitor de 1440 px (720 px CSS) o painel mostra o aviso de largura mínima, e o aviso tem título sobreposto ao cabeçalho nessa largura | **aberto**, registrado em U17 para decisão de produto |

Depois das sete correções (mediana, 36 toques, latência 0/800/3000 ms): recolher 108–135 ms,
confirmar despacho 85–229 ms, abrir o planejador 113–194 ms. A meta de 100 ms de resposta visual
continua **não cumprida**; a de 200 ms de interação fica no limite (máximos 203–247 ms).
