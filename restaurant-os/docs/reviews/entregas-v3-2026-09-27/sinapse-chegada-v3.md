# Sinapse Chegada — V3 (observar, assistir e despachar pelo gesto)

Este documento descreve o que **está** no repositório em 28/09/2026, depois dos
subpassos 8.1 a 8.8 do incremento 8 da V3. Ele **substitui** os limites
conhecidos do documento da V2
([`entregas-v2-2026-09-26/sinapse-chegada.md`](../entregas-v2-2026-09-26/sinapse-chegada.md),
§8; referência R10 do roteiro). O documento da V2 continua valendo como
registro do que existia em 26/09. A §9 abaixo diz, limite a limite, onde cada
um está agora.

O detalhe de cada subpasso (o que mudou, o vermelho antes do verde, a
validação e os desvios) está em [`execucao.md`](execucao.md). O projeto está
em [`projetos/inc8-sinapse.md`](projetos/inc8-sinapse.md).

## 1. O que não mudou desde a V2

- **Nunca automático.** Nenhum modo despacha, atribui ou muda uma entrega
  sozinho. A Sinapse calcula, registra e sugere. O despacho de uma corrida
  sugerida só acontece pelo gesto humano "Despachar esta corrida", em ASSIST,
  pelo mesmo comando canônico do despacho manual (§5).
- **Nunca sai por previsão.** `DEPART_NOW` exige pronto **observado** (8.1).
  Previsão vencida não é pedido pronto, e volta prevista vencida não é
  entregador presente (8.2).
- **O núcleo puro continua puro.** `core-ai/routing/*` e os arquivos puros de
  `core-ai/arrival/*` não leem relógio nem banco. A leitura do Prisma continua
  só em `arrival-data.service.ts`; o que é novo na V3 (modo, capacidade,
  qualidade, matriz, aplicação e resultado) entrou como módulos puros novos
  mais a fiação.
- **Só ids, horas e números no registro.** Nenhum nome, telefone, endereço ou
  coordenada vai para o `AiDecisionLog`, para a corrida ou para a tabela de
  resultado.
- **Fronteira** (`arrival-boundaries.spec.ts`): nenhum arquivo de
  `core-ai/arrival` ou `core-ai/routing` importa pagamento, cobrança, caixa,
  canal, integração ou loja pública. A exceção é a leitura pura da política de
  agendamento do canal, que já existia. Nenhum arquivo de `delivery/` importa
  o adaptador da matriz.

## 2. O modo, em três camadas (8.3, AI09)

O modo efetivo é o **menor** entre:

1. o teto do ambiente, `SINAPSE_ARRIVAL_MODE` (`OFF`, `OBSERVE` ou `ASSIST`;
   ausente vale OBSERVE; qualquer outro valor **recusa o boot**);
2. a chave do tenant `SINAPSE_ARRIVAL_ASSIST_ENABLED` (padrão desligada; só
   pode ser ligada com o teto em ASSIST);
3. o modo da filial, `SinapseArrivalBranchConfig.mode` (padrão OBSERVE).

| Modo | O que acontece |
| --- | --- |
| OFF | Não lê nem grava. `departures` devolve `mode: 'OFF'` e `missing: ['sinapse:off']`; as dicas da cozinha voltam vazias; `/action` e `/dispatch` recusam. |
| OBSERVE | Calcula e **registra** a decisão, com a sugestão que não foi mostrada. A doca não monta o cartão, e a cozinha não vê dica. |
| ASSIST | A doca mostra o cartão e a cozinha as dicas. O operador responde, ou despacha a corrida sugerida pelo gesto. |

`resolveArrivalMode` (puro, `arrival-mode.ts`) diz também qual camada segura
(`limitedBy`). **Aviso de implantação (PD6):** um ambiente que tinha
`SINAPSE_ARRIVAL_MODE=ASSIST` caiu para OBSERVE até a chave do tenant e o modo
da filial serem ligados.

## 3. O dado que entra (o que mudou desde a V2)

A tabela da V2 (§2 do documento de 26/09) continua valendo, com estas
mudanças:

| Campo | V3 |
| --- | --- |
| Pronto observado | Pelo predicado único `departureEligibility` (8.2), o mesmo do despacho: parceiro, agenda e pedido PRONTO, nessa ordem. Pronto observado exige o pedido PRONTO **e** a hora das comandas. Pronto sem hora fica desconhecido; nunca vira "agora". |
| Previsão de preparo | Continua a mediana, agora com `forecastExpired` vindo dos dados e a faixa alta `readyAtP80` no retrato (8.8). As amostras são rotuladas `ticket-duration-approx`: a duração do ticket atribuída a cada categoria é aproximação (20.3). |
| Presença do entregador | Base `returned` (8.2): quem está ON_ROUTE com a última corrida recolhida e nenhuma parada DISPATCHED está na loja. A volta prevista vem da corrida fisicamente ativa (`activeRunOf`, 5.1). |
| Capacidade e paradas | Cadastro por entregador, padrão da filial, padrão do sistema, nessa ordem, com a fonte de cada número (8.4). A unidade é `ITEMS_APPROX`, "itens (aprox.)": soma das quantidades, **não** volume nem peso. |
| Qualidade | Embalagens e regras por categoria ou produto, com herança simples (8.5). O `riskIndicator` recebe perfis de verdade; sem regra, o nível é `UNKNOWN`. A política padrão é WARN (anota); ENFORCE e SEPARATE são opt-in. |
| Matriz de tempos | Com o roteirizador ligado na filial, as células do Mapbox Matrix (cache por célula dirigida) entram por `mergeProviderBlocks`, as pernas gravadas entram por baixo e o resto é estimativa rotulada (8.6). Célula sem rota fica `null` e rotulada `unreachable`; nunca vira zero nem linha reta. Desligado (o padrão), a matriz é a de sempre. |
| Regras de espera | As seis regras da filial (espera na loja, atendimento, folga de coleta, volta, paralelismo, fallback de preparo) e a velocidade da estimativa são editáveis nas Configurações e entram no digest (8.3). |

## 4. A sugestão

- **`DEPART_NOW`** só com toda parada da corrida pronta **observada** e o
  entregador presente. Previsão vencida vira `WAIT_FOR_READY` com o bloqueio
  `KITCHEN_FORECAST_EXPIRED` (8.1).
- **Da primeira perna sem rota em diante**, chegada, partida, atraso e volta
  ficam `null` (`ARC_MISSING`). Antes, uma perna faltante valia 0 s.
- **`applicable` e `blockers`**: a saída só é aplicável quando o servidor
  diz. `QUEUE_OUTSIDE_RUN` a torna não aplicável quando o entregador tem
  parada atribuída fora da corrida sugerida (PD5, 8.7).
- **O planejador respeita o pino** (PD5): a parada atribuída a um entregador
  nunca vai para a corrida de outro.
- **Dica da cozinha** com `blockedBy` (`KITCHEN`, `COURIER` ou `UNKNOWN`), para
  o KDS dizer quando é o entregador quem segura (8.2).
- **O registro da decisão** está na versão v5 das entradas
  (`sinapse.arrival.run-plan.v5`): cada parada leva id, estado, versão, pino,
  prontidão (com a base e, quando é previsão, a faixa P80) e itens. O digest
  inclui versão, pino, regras, perfis de qualidade, células da matriz e o
  estado do roteirizador.

## 5. Da sugestão ao despacho (8.7, AI07 e AI08)

`POST /delivery/sinapse/decisions/:decisionId/dispatch` (`delivery.assign` +
`delivery.dispatch`, PD12), com recibo de idempotência de domínio. É o único
caminho da sugestão até a rua, e ele passa pelo **mesmo** comando do despacho
manual:

1. **Fase A**, sem trava: modo ASSIST, decisão `DEPART_NOW` gravada como
   aplicável, mostrada em ASSIST e dentro da validade (120 s); o pedido tem de
   ser **igual** ao aprovado (plano, entregador, paradas e ordem). As pernas
   são medidas para exatamente essa ordem pelo roteirizador de sempre, com a
   fonte dita (PD13). Nenhuma geometria de prévia é gravada.
2. **Fase B**, na transação do kernel, sob a trava da filial e as travas das
   entregas (por id) e do entregador: tudo ou nada (PD3). Versão, dono e
   estado de cada parada; prontidão pelo predicado único; agenda e parceiro;
   capacidade e máximo de paradas; entregador ativo e presente (a regra do
   5.1, PD4); composição (PD2: parada a mais atribuída ao entregador é 409
   `COMPOSITION_CHANGED`). Se passa, `assignWithin` e `dispatchRunWithin` com a
   ordem aprovada (nunca o otimizador).
3. **Fase C**, depois do commit: os avisos de sempre.

A corrida guarda `planSource = 'SINAPSE'`, a decisão, o plano, a ordem aprovada
e o digest (uma corrida por decisão, por índice único). O despacho manual grava
`planSource = 'MANUAL'`. O despacho aplicado **não baixa estoque nem cria
consumo**: o teste AI08 fotografa movimentos, saldo e `stockConsumedAt` antes e
depois. Conta, pagamento, caixa e fundo continuam nos caminhos de sempre.

Na doca, o botão "Despachar esta corrida" só aparece com `applicable`; a
confirmação chega por `import()` no toque. Na recusa, "Nada foi despachado" e
cada conflito nomeado; nunca a queda para atribuir parada a parada. O
`ACCEPTED` antigo continua para clientes antigos e nunca despacha.

## 6. O resultado (8.8, AI10)

O avaliador roda como quarto subciclo do job `SinapseOutcomeEvaluate` (lease e
cadência de 5 min que já existiam): não depende de ninguém abrir uma tela.

- **Escopo** (PD11): decisões de 2 min a 48 h atrás que foram respondidas,
  aplicadas, ou estavam **em vigor** num despacho (a última da filial antes da
  saída, dentro da validade do plano). Esta última é a contrafactual do
  OBSERVE. Lote de 200 por ciclo; linha FINAL só é revista até 7 dias.
- **Fatos com base**: pronto pela hora das comandas; saída pela corrida;
  chegada só com relato do entregador; **entrega pela conclusão física
  canônica do incremento 2** (o "Entreguei", base `courier_report`). A baixa
  legada sem relato é `PHYSICAL_TIME_UNKNOWN`: nunca `settledAt`, nunca o
  Recolher. Cancelada é ausência, não visita. A volta tem duas bases: o relato
  (`reported`) e o Recolher (`collect_upper_bound`, um teto).
- **Seguida?** `APPLIED`, `MANUAL_SAME`, `MANUAL_DIFFERENT`, `NOT_DISPATCHED`
  ou `UNKNOWN` (saída legada sem identidade de corrida).
- **FINAL** quando tudo é terminal e a corrida voltou, quando tudo foi
  cancelado antes de sair, ou depois de 6 h.
- **Idempotente**: o digest é só dos fatos; fatos iguais não escrevem. Dois
  avaliadores ao mesmo tempo dão uma linha e uma escrita (única por decisão,
  CAS por revisão e digest). Ao escrever, um espelho curto vai para
  `decisionData.outcome`.
- **Leitura**: `GET /delivery/sinapse/outcomes/summary?from&to`
  (`delivery.view`), janela padrão de 7 dias e no máximo 31. Só agregados: o
  que foi seguido, erro da previsão (mediana e p90, em segundos) por base da
  prontidão e por fonte da matriz, erro da saída, a faixa P80 como "N de M" e
  as ausências. **Nenhuma afirmação de economia ou de causa**, nenhum
  percentual na tela. O instantâneo do mapa nunca lê resultados.
- **Tela**: seção "Resultados" no painel da Sinapse das Configurações, buscada
  por `import()` no toque em "Ver os resultados".

Sem amostra de produção, o que esta etapa entrega é infraestrutura funcional e
piloto preparado, **não** um modelo calibrado.

## 7. Rotas

Guards: `JwtAuthGuard` + `PermissionGuard` + `ReleaseCapabilityGuard`
(`DELIVERY_ENABLED`).

| Rota | Permissão | Idempotência |
| --- | --- | --- |
| `GET /delivery/sinapse/departures` | `delivery.view` | — |
| `GET /kitchen/departure-hints` | `kitchen.queue.view` | — |
| `POST /delivery/sinapse/decisions/:decisionId/action` | `delivery.dispatch` | REQUIRED, `http` |
| `POST /delivery/sinapse/decisions/:decisionId/dispatch` | `delivery.assign` + `delivery.dispatch` | REQUIRED, `domain` |
| `GET` / `PUT /delivery/sinapse/config` | `delivery.view` / `delivery.config.manage` | PUT: REQUIRED, com `If-Match` |
| `GET /delivery/sinapse/quality`; `POST`, `PUT /:id` de `packaging` e `rules` | `delivery.view` / `delivery.config.manage` | escritas: REQUIRED, PUT com `If-Match` |
| `POST /delivery/couriers` e `PATCH /delivery/couriers/:id` (capacidade) | `delivery.courier.manage` | como antes |
| `GET /delivery/sinapse/outcomes/summary` | `delivery.view` | — |

## 8. Como desligar

1. **Tudo**: `SINAPSE_ARRIVAL_MODE=OFF`. Nada é lido nem gravado.
2. **Só a sugestão**: o teto em OBSERVE, a chave do tenant desligada ou a
   filial em OBSERVE. O registro continua (é observabilidade), e o despacho
   pela sugestão é recusado.
3. **O roteirizador**: `matrixProvider = OFF` na filial (o padrão), ou
   `SINAPSE_MATRIX_MAX_ELEMENTS_PER_MINUTE=0` (o padrão) no ambiente. Nenhuma
   chamada paga.
4. **Migrações**: todas são aditivas, com rollback derivado em cada arquivo
   (`20260928120000`, `…120100`, `…130000`, `…140000`, `…150000`, `…160000` e
   `…170000`, com `_sinapse_chegada_` no nome). A do resultado só perde a
   avaliação, que o job refaz a partir dos fatos.

## 9. Os limites da V2, um a um

| Limite na V2 (26/09) | Onde está na V3 |
| --- | --- |
| Matriz por estimativa geodésica, simétrica; sem API de matriz | **Resolvido no código** (8.6): Mapbox Matrix dirigida, com orçamento, cache e circuito, desligada por padrão. A conferência com o provedor real está **bloqueada** (§10). |
| Sem perfis de qualidade: `quality` sempre `UNKNOWN` | **Resolvido** (8.5): embalagens e regras entram no plano. Sem regra, continua `UNKNOWN`, agora por falta de cadastro e não de fiação. A observação de ocorrências continua desligada (PD10): a taxa observada é nula. |
| Paralelismo, capacidade e paradas por corrida constantes | **Resolvido** (8.3 e 8.4): regras da filial e capacidade por entregador, com a fonte de cada número. A unidade é aproximada e rotulada (PD8). |
| Amostras por ticket, não por item | **Continua**, agora rotulado `ticket-duration-approx` (20.3). |
| Modo por ambiente, não por filial | **Resolvido** (8.3): três camadas, com OFF. |
| Cache e computação compartilhada por processo | **Continua** para a computação e para o cache de células da matriz. O orçamento da matriz é compartilhado (Redis). |
| Reserva do `ACCEPTED` rígida demais | **Deixou de importar para a aplicação**: o despacho pela sugestão não passa pelo `ACCEPTED`; a reserva vale só para clientes antigos. |
| `decisionId` do registro anterior em dedupe | **Continua**, e é o comportamento correto: o registro reaproveitado é a resposta. O digest agora inclui o estado do roteirizador (8.6). |
| Entrega sem pedido de cozinha nunca tem prontidão | **Continua**: a Sinapse não afirma pronto sem ter visto, embora o despacho manual a libere. |
| "Nunca automático"; aceitar não despachava | **Mantido**, e agora há o caminho do gesto (§5). |

## 10. O que não foi verificado, e por quê

- **Mapbox Matrix de verdade: BLOQUEADA.** Não há credencial nesta execução,
  e nenhum teste finge o provedor como se fosse ele. Ficam sem conferência, na
  conta que for de fato usada: o perfil (`driving` contra `driving-traffic`),
  o limite de coordenadas por pedido (documentado como 25), a taxa de
  requisições, a cobrança por elemento e os termos de cache e armazenamento.
  O que o 8.6 prova é contra o transporte roteirizado, na fronteira HTTP do
  adaptador. Para desbloquear:
  1. token de desenvolvimento no ambiente de teste,
     `SINAPSE_MATRIX_MAX_ELEMENTS_PER_MINUTE` maior que zero e a filial de
     teste em `MAPBOX` com orçamento diário;
  2. abrir `/app/delivery` em ASSIST com três ou mais paradas e ler, no
     registro da decisão, `dataQuality.matrixProvider` e `providerArcs`;
  3. conferir no painel do Mapbox os elementos cobrados contra "Usados hoje"
     da seção Roteirizador;
  4. anotar o resultado com o vocabulário do roteiro (executada, aprovada,
     reprovada ou bloqueada), o SHA, o ambiente e o comando.
- **Ganho em produção.** Não há amostra: os resultados do 8.8 medem erro de
  previsão e o que foi seguido, e não economia. A comparação exige piloto
  autorizado.
- **Aparelho real, trânsito e perfil de moto**: o provedor oferece perfil de
  carro; para a moto, o cartão diz que é estimativa.

## 11. Adiado, com o motivo

- **20.6, capacidade na cotação e no aceite (PD15): adiado.** O núcleo puro
  `capacity-evaluator.ts` existe desde a V2 e responde "a loja consegue
  prometer a este endereço, agora?" (com `null` quando falta dado e a
  promessa pela faixa alta). Ele **não** foi ligado à cotação nem ao aceite,
  pelos motivos:
  - a ligação toca preço, raio e promessa de pedido pago ou aceito, e a regra
    é nunca mudá-los em silêncio. A cotação e o aceite moram na loja pública
    e no canal, que a fronteira da Sinapse proíbe importar;
  - duas aceitações simultâneas precisam de reserva coerente, e o contrato de
    "próxima reserva" ainda não existe (é dos incrementos 3 e 5, o mesmo que
    adiou o "Preparar saída" do PD1);
  - pedidos do parceiro seguem a janela externa; uma estimativa local não
    pode virar comando para o iFood.

  Quando for feito, o primeiro passo é só registro em OBSERVE: avaliar e
  gravar ao lado da cotação, sem mudar preço, raio ou promessa, e comparar
  depois com o resultado do 8.8.
- **"Preparar saída" (PD1)**: atribuição antecipada com reserva, adiada até o
  contrato de "próxima reserva".
- **Cenário ASSIST no gate de navegador (PD14)**: ver `execucao.md`, 8.9.
- **Cache de células da matriz no Redis**: passo seguinte do 8.6; hoje o cache
  é por processo.
