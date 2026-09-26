# Entregas V2 — revisão transversal (26/09/2026)

Três revisões adversariais, somente leitura, sobre a árvore integrada em `a6d27a1` (lote 1 + lote 2),
cada uma com um foco: (R1) caminho do dinheiro na API; (R2) doca, Sinapse no painel e KDS;
(R3) `geo-sim`, motores de mapa, medidor de qualidade e Sinapse na API. Regra dos revisores: só
"CONFIRMADO" quando o caminho foi lido no código (vários achados foram reproduzidos com sondas
sobre o `geo-sim.ts` transpilado); "PLAUSÍVEL" quando a lógica foi confirmada mas o efeito não foi
executado. **Nenhum achado CRÍTICO.** Nenhuma dupla contabilização, escrita com versão velha,
cruzamento de filial nem "voltou/acertado" inferido foi encontrado no caminho do dinheiro.

A coluna "Destino" é preenchida à medida que as correções entram (commit) ou são registradas
como follow-up com motivo.

## R1 — caminho do dinheiro (API)

| # | Sev. | Onde | Cenário | Destino |
| --- | --- | --- | --- | --- |
| R1-1 | MÉDIA | `delivery.service.ts` (`readRunSnapshots`/`readMapDeliveries`) | Caixa fechado → collect → 200 PENDING: as paradas ganham `returnedAt` e a corrida some de `runs[]`/`deliveries` no próximo snapshot; o contador diz "acerto pendente" sem linha para "Acertar agora" | em correção: corridas `closedAt: null` entram no snapshot; paradas DELIVERED com `settledAt: null` ficam |
| R1-2 | MÉDIA (desenho) | `delivery-run.service.ts` (re-collect) | Segundo recolhimento sem `receivedCashCents` assume o esperado e reescreve `collectedAt`/resumo: a falta contada no primeiro só sobrevive no audit | em correção: `collectedAt` first-write; default = contado antes; `previousCollections[]` |
| R1-3 | MÉDIA | `courier-stop-payment.ts`, `courier-link.service.ts`, `delivery-run-collect.ts` | Intenção online não confirmada com saldo: portal diz "pago" e proíbe declarar; recolhimento diz UNKNOWN e só aceita uma forma → operador inventa recebimento ou a corrida não fecha | em correção: `paid` só com conta sem saldo; declaração permitida; resolução explícita "não recebido" sem pagamento inventado |
| R1-4 | MÉDIA (plausível) | consumo de estoque por parada dentro do collect | Duas corridas recolhidas ao mesmo tempo com ingredientes cruzados → possível 40P01 (deadlock); sem dupla contagem (retry seguro), mas o clique único vira erro | follow-up: consumir estoque uma vez por corrida (ordem global) — muda a API do estoque |
| R1-5 | BAIXA | `delivery-run.service.ts` (`delivery.run.returned`) | Km da volta por parada (dinheiro do entregador) não vai à auditoria no recolhimento | em correção: metadata por parada |
| R1-6 | BAIXA | `delivery-run-return.ts`, `receipt` | Corrida PENDING fechada pelo caminho unitário: recibo continua `PENDING`/`closed: false` | em correção: recibo deriva da linha |
| R1-7 | BAIXA | `changeFundReturnedCents` | Com contagem curta o campo afirma o fundo inteiro | em correção: devolvido = clamp(contado − vendas, 0, fundo), falta na custódia |
| R1-8 | BAIXA | `delivery-run-collect.ts` (declaração) | Nota declarada menor que o devido é elevada ao saldo em silêncio | em correção: `UNDERPAID_DECLARED` exige resolução explícita |
| R1-9 | BAIXA | ordem das checagens do collect | Chave nova depois de recolhido devolve `VERSION_CONFLICT` à tela velha em vez de `ALREADY_COLLECTED` | em correção: estado terminal checado antes da versão |

Observações de R1 (não bugs): trava de admissão do journal por tenant fica presa pela duração do
recolhimento (padrão pré-existente, ampliado); timeout do kernel HTTP (30 s) para N paradas sob
contenção (retry seguro); `COURIER_REPORT_ACCEPTED` existe e nada o escreve; em PENDING o
entregador é liberado com dinheiro não acertado (coerente com "presença ≠ dinheiro"; a tela diz).

## R2 — doca, Sinapse no painel e KDS

| # | Sev. | Onde | Cenário | Destino |
| --- | --- | --- | --- | --- |
| R2-A1 | ALTA | `KdsTicketCard.tsx`, `kds-departure-hints.ts` | Dica com `departAt`/`readyBy` não parseável → `RangeError` em render derruba o quadro | em correção: dica inválida descartada; formatação segura |
| R2-M1 | MÉDIA | `RoutesDeliveries.tsx` (`confirmRunAfterUncertainty`), `run-collect.ts` | Após timeout, a mesma chave com base nova → 409 `IDEMPOTENCY_FINGERPRINT_MISMATCH` traduzido como recusa genérica | em correção: base mudou = conflito (nova chave); código mapeado |
| R2-M2 | MÉDIA | `run-collect.ts` | 502/503/504 sem `code` rodam a chave e mostram "falhou" sem releitura | em correção: `unavailable` sem código = incerteza; `COMMAND_PENDING`/`OUTCOME_UNKNOWN` idem |
| R2-M3 | MÉDIA | `useAnchoredOrder` | Com pino selecionado, filtrar rotula o resultado como "N novas" | em correção: base reinicia quando o filtro muda |
| R2-M4 | MÉDIA | `sinapse-departures.ts` | `expiresAt` inválido vira plano "atual" sem prazo | em correção: prazo inválido = vencido |
| R2-B1 | BAIXA | `collectRun` | Dois `mutate` no mesmo tick (só programático) | coberto por M2 (códigos não finais não rodam a chave) |
| R2-B2 | BAIXA | `RunCard.tsx` | "Ver recibo" com `receiptId: ""` | em correção |
| R2-B3 | BAIXA | `SinapseDepartureCard.tsx` | Escape no seletor de motivos grava IGNORED; foco cai no body após responder | em correção (Escape só fecha; foco devolvido) |
| R2-B4 | BAIXA | `RunInspector.tsx` | Trocar de corrida com o inspetor aberto devolve o foco ao gatilho anterior | em correção |
| R2-B5 | BAIXA | `RunLine`/`RunCard` | Plurais ausentes ("1 paradas") | em correção |
| R2-B6 | BAIXA | `SinapseDepartureCard`, `RunCard` | Frases do servidor (`reasons`, `blocker.message`) cruas na tela; em en-US aparecem em português | follow-up: códigos + catálogo para `reasons` |
| R2-B7 | BAIXA (pré-existente) | `RoutesDeliveries.tsx` | `common.close` não existe nos catálogos | em correção |
| R2-B8 | BAIXA (plausível) | `SinapseDepartureCard.tsx` | `setTimeout` sem teto | em correção |
| R2-B9 | BAIXA (perf) | `KdsBoard.tsx`, `KdsTicketCard.tsx` | Map recriado a cada tique → todo cartão re-renderiza; `role="status"` por ticket | em correção |
| R2-B10 | BAIXA (borda) | `RunCard.tsx` | "Acertar agora" ignora `cta.kind` com `summary === null` | follow-up (teórico após um 200) |

Observação de R2: após o 409 a doca aplica `current` ao cache **e** invalida (U07 consagra); com
réplica atrasada o refetch pode reverter `current` — decisão explícita pendente.

## R3 — geo-sim, motores, qualidade e Sinapse na API

| # | Sev. | Onde | Cenário | Destino |
| --- | --- | --- | --- | --- |
| R3-M1 | MÉDIA | `arrival-data.service.ts`, `arrival.service.ts` | Entregador ON_ROUTE com `returnDueAt` vencido vira "disponível agora" → `DEPART_NOW` com quem ainda está na rua (previsão virou fato) | em correção: DEPART_NOW só com disponibilidade observada; vencido = WAIT com motivo |
| R3-M2 | MÉDIA | `run-planner.ts` (`hhmm` UTC) | Motivos com hora UTC exibidos ao operador ("15:30" para 12:30 local) | em correção: `PlanConfig.timeZone` com o fuso da filial |
| R3-M3 | MÉDIA | `arrival.service.ts` | `blocking` não considera parada sem prontidão conhecida; KDS não vê quem segura a saída | em correção: mesmo conjunto de `waitingForStopIds` |
| R3-M4 | MÉDIA (plausível) | `map-quality.ts` + motores | Pausa de câmera (arraste) medida como passo lento → `lite` indevido | em correção: `markGap` ao suspender/acordar |
| R3-M5 | MÉDIA (plausível) | `map-quality.ts` | Limiar relativo ao passo tentado → oscilação full↔lite a cada ~26 s | em correção: recuperação julgada contra o alvo de `full` |
| R3-M6 | MÉDIA | `geo-sim.ts` | Entrega fora de ordem: volta entra no traço com a moto ainda entregando; volta animada nasce da conclusão errada | em correção: volta só com todas concluídas; âncora no maior `completionStamp` |
| R3-M7 | MÉDIA (plausível) | `arrival-data.service.ts` | Custo por chamada (1.500 comandas + relações a cada poll; dois endpoints recomputam; sem teto de paradas) | follow-up: cache por filial (60 s), computação compartilhada, `take` defensivo |
| R3-B1 | BAIXA | `geo-sim.ts` | Fato anterior à saída desloca o cronômetro da promessa | em correção: clamp em `departedAt` |
| R3-B2 | BAIXA | `geo-sim.ts`, Leaflet | Carimbo ilegível → NaN → `setLatLng` lança e mata o laço | em correção |
| R3-B3 | BAIXA | `geo-sim.ts` | Assinatura não inclui lat/lng da parada (perna reta) | em correção |
| R3-B4 | BAIXA | `arrival.service.ts` | `readyBy` no passado | em correção |
| R3-B5 | BAIXA (plausível) | `arrival.service.ts` | Dedupe devolve plano novo com `decisionId` antigo | em correção: resposta = o que ficou registrado |
| R3-B6 | BAIXA | `geo-sim.ts` | `surviving` pode descartar o último vértice com teto pequeno | em correção |
| R3-B7 | BAIXA | Leaflet | Laço vivo com `simSpeed <= 0` (inalcançável hoje) | em correção |
| R3-B8 | BAIXA | `arrival-data.service.ts` | `readyAt` observado de comanda DELIVERED sem `readyAt` usa `deliveredAt` sem nota | em correção: nota |

Observações de R3: em OBSERVE a resposta ainda traz `plan.runs` (decisão pendente: omitir ou manter
para diagnóstico); `overrideReason` é texto livre do operador (pode conter nome por escolha dele);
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
