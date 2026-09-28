# Evidencias visuais da Central de Entregas

Capturas do build de producao do painel num Chromium headless real, geradas por `scripts/capture-delivery-evidence.mjs` com o instantaneo sintetico de `apps/web/src/lib/testing/delivery-fixtures.mjs` (semente 1, sem dados de clientes). Cada estado foi alcancado por gestos (clique, tecla); o que o estado pede do servidor vem do duble e esta dito em cada linha.

## Ambiente

- **Commit**: 0421374c622bd012107364a1fcb03d11bbe27eba (arvore com mudancas nao commitadas)
- **Node**: v22.23.2
- **Sistema**: linux 6.18.44-fc-v37 x64
- **CPU**: Intel(R) Xeon(R) Processor @ 2.80GHz × 4
- **Memoria**: 16095.7 MiB
- **Chromium**: Chrome/141.0.7390.37 (/opt/pw-browsers/chromium-1194/chrome-linux/chrome)
- **Build (dist/index.html)**: 2026-09-28T09:06:48.060Z
- **Modo do mapa**: leaflet (sem token Mapbox; tiles indisponiveis sem rede — o fundo do mapa aparece vazio)
- **Capturado em**: 2026-09-28T10:06:14.228Z

## Capturas

| # | arquivo | estado | perfil | viewport | fatos lidos na pagina | o que prova / o que nao prova |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | [35-corrida-revisar.jpg](35-corrida-revisar.jpg) | Na rua: 'Rota a revisar' e 'Revisar a corrida' (parada cancelada na rua) | operacao | 1440x900 | cartoes 6, linhas 6, leaflet 1, replanejamento: chip "Rota a revisar · Uma parada saiu da corrida", movimento reduzido, modo full, tema light, cartoes com a linha sobre o cabecalho 0, etapas em 1 fileira(s), linha de contexto em 0 linha(s), rolagem horizontal 0 px, erros de runtime 0 | Corrida persistida: A entregue, B cancelada pela loja na rua, C e D pela frente. O servidor acusou (`progress.needsReview`, `STOP_REMOVED`): o chip diz o motivo e o botao so aparece para quem despacha. Instantaneo reescrito pelo caso (`replanScene`). |
| 2 | [36-replan-previa.jpg](36-replan-previa.jpg) | Previa do replanejamento no inspetor | operacao | 1440x900 | cartoes 6, linhas 6, leaflet 1, inspetor, replanejamento: chip "Rota a revisar · Uma parada saiu da corrida", painel previa, enviado preview, movimento reduzido, modo full, tema light, cartoes com a linha sobre o cabecalho 0, etapas em 1 fileira(s), linha de contexto em 0 linha(s), rolagem horizontal 0 px, erros de runtime 0 | De onde a rota parte (a entrega de A, posicao incerta), as proximas paradas com a chegada, a cancelada com 'nao va ate la. Traga o pedido de volta.', a volta, 'Preco e repasse nao mudam.' e o aviso de que o Maps/Waze do motoboy nao muda sozinho. A previa vem do duble na forma do servidor (5.5). |
| 3 | [37-replan-conflito.jpg](37-replan-conflito.jpg) | Publicar recusado: a corrida mudou depois da previa (409 STALE) | operacao | 1440x900 | cartoes 6, linhas 6, leaflet 1, inspetor, replanejamento: chip "Rota a revisar · Uma parada saiu da corrida", painel stale, enviado preview -> apply If-Match "1" -> preview, movimento reduzido, modo full, tema light, cartoes com a linha sobre o cabecalho 0, etapas em 1 fileira(s), linha de contexto em 0 linha(s), rolagem horizontal 0 px, erros de runtime 0 | O duble responde 409 DELIVERY_RUN_REPLAN_STALE com a frase do servidor ('<C> foi entregue.'): o painel mostra o que mudou, pede OUTRA previa e espera outro toque — nada e publicado sozinho. O If-Match enviado aparece nos fatos. |
| 4 | [38-replan-sem-roteador.jpg](38-replan-sem-roteador.jpg) | Previa sem roteador: a ordem vale, sem horarios inventados | operacao | 1440x900 | cartoes 6, linhas 6, leaflet 1, inspetor, replanejamento: chip "Rota a revisar · Uma parada saiu da corrida", painel previa, enviado preview, movimento reduzido, modo full, tema light, cartoes com a linha sobre o cabecalho 0, etapas em 1 fileira(s), linha de contexto em 0 linha(s), rolagem horizontal 0 px, erros de runtime 0 | `routerAvailable: false` e `ROUTER_UNAVAILABLE`: a previa aplica a ordem e diz a limitacao; sem chegada nem volta calculadas. |
| 5 | [39-volta-fora-de-ordem.jpg](39-volta-fora-de-ordem.jpg) | B relatada antes de A: 'Rota a revisar' pela ordem da rua | operacao | 1440x900 | cartoes 6, linhas 6, leaflet 1, inspetor, replanejamento: chip "Rota a revisar · A ordem da rua mudou", painel previa, enviado preview, movimento reduzido, modo full, tema light, cartoes com a linha sobre o cabecalho 0, etapas em 1 fileira(s), linha de contexto em 0 linha(s), rolagem horizontal 0 px, erros de runtime 0 | V3-RUN05 na central: a proxima continua A (ordem do plano), e o servidor acusa `ORDER_DIFFERS`. A previa parte do ultimo fato (B). |
| 6 | [40-corrida-toda-cancelada.jpg](40-corrida-toda-cancelada.jpg) | Todas as paradas restantes canceladas: so a volta | operacao | 1440x900 | cartoes 6, linhas 6, leaflet 1, inspetor, replanejamento: chip "Rota a revisar · Uma parada saiu da corrida", painel previa, enviado preview, movimento reduzido, modo full, tema light, cartoes com a linha sobre o cabecalho 0, etapas em 1 fileira(s), linha de contexto em 0 linha(s), rolagem horizontal 0 px, erros de runtime 0 | V3-RUN07 na central: A entregue, B, C e D canceladas na rua. A previa nao mantem parada nenhuma, lista as tres com a sacola voltando e a volta a loja a partir de A — sem afirmar visita as canceladas. |
| 7 | [41-corrida-publicada.jpg](41-corrida-publicada.jpg) | Depois de publicar: 'Rota publicada · recebida no celular · ciencia pendente' | operacao | 1440x900 | cartoes 6, linhas 6, leaflet 1, replanejamento: linha "Rota publicada 07:04 · recebida no celular 07:04 · ciência pendente", movimento reduzido, modo full, tema light, cartoes com a linha sobre o cabecalho 0, etapas em 1 fileira(s), linha de contexto em 0 linha(s), rolagem horizontal 0 px, erros de runtime 0 | Revisao 2 publicada, o portal carimbou o recebido (5.7) e a ciencia ainda nao veio: a linha do plano diz os tres fatos, com destaque na ciencia pendente (sacola a bordo). O titulo lembra que o Maps/Waze do motoboy nao e atualizado sozinho. |

## Fora destas capturas

- Portal do entregador (`apps/menu`) e KDS com a dica de saida: cobertos pelos testes de comportamento do portal e do KDS, nao capturados aqui.
- Mapbox real, tiles, GPU e aparelho de loja: pendentes de validacao em aparelho (ver `procedimentos-de-validacao-externa.md`).
- Servidor real: os comandos sao respondidos pelo duble; o instantaneo nao muda depois deles.
