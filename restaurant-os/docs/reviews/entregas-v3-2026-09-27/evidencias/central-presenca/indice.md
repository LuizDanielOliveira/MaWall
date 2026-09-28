# Evidencias visuais da Central de Entregas

Capturas do build de producao do painel num Chromium headless real, geradas por `scripts/capture-delivery-evidence.mjs` com o instantaneo sintetico de `apps/web/src/lib/testing/delivery-fixtures.mjs` (semente 1, sem dados de clientes). Cada estado foi alcancado por gestos (clique, tecla); o que o estado pede do servidor vem do duble e esta dito em cada linha.

## Ambiente

- **Commit**: ff35f436eb5af83135d80e341cf3b4c5adc74def (arvore com mudancas nao commitadas)
- **Node**: v22.23.2
- **Sistema**: linux 6.18.44-fc-v37 x64
- **CPU**: Intel(R) Xeon(R) Processor @ 2.80GHz × 4
- **Memoria**: 16095.7 MiB
- **Chromium**: Chrome/141.0.7390.37 (/opt/pw-browsers/chromium-1194/chrome-linux/chrome)
- **Build (dist/index.html)**: 2026-09-28T02:08:28.948Z
- **Modo do mapa**: leaflet (sem token Mapbox; tiles indisponiveis sem rede — o fundo do mapa aparece vazio)
- **Capturado em**: 2026-09-28T02:11:04.902Z

## Capturas

| # | arquivo | estado | perfil | viewport | fatos lidos na pagina | o que prova / o que nao prova |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | [22-despacho-confirmar-presenca.jpg](22-despacho-confirmar-presenca.jpg) | Despacho recusado: o entregador ainda esta VOLTANDO (409), confirmar presenca no planejador | operacao | 1440x900 | cartoes 0, linhas 14, leaflet 1, planejador, recusa presence ("Entregador 001 já voltou para a loja?Confirmar registra só que a pessoa está aqui na loja, e nenhum dinheiro é recebido. O acerto da corrida anterior continua no Recolher.Agora não Confirmar presença e despachar"), foco na recusa sim, elementos cortados 0, modo full, tema light, etapas em 1 fileira(s), linha de contexto em 1 linha(s), rolagem horizontal 0 px, erros de runtime 0 | O duble recusa com 409 DELIVERY_COURIER_PRESENCE_REQUIRED o despacho do entregador da primeira linha (e so dele). A pergunta toma o lugar do rodape do planejador, sem modal sobre o mapa: '<Nome> ja voltou para a loja?', a frase de que nenhum dinheiro e recebido (o acerto segue no Recolher), 'Agora nao' e 'Confirmar presenca e despachar'. O reenvio com courierPresent e coberto pelos testes de comportamento; aqui e so a tela. |
| 2 | [23-despacho-confirmar-presenca-escuro.jpg](23-despacho-confirmar-presenca-escuro.jpg) | Despacho recusado (entregador voltando), tema escuro | operacao | 1440x900 | cartoes 0, linhas 14, leaflet 1, planejador, recusa presence ("Entregador 001 já voltou para a loja?Confirmar registra só que a pessoa está aqui na loja, e nenhum dinheiro é recebido. O acerto da corrida anterior continua no Recolher.Agora não Confirmar presença e despachar"), foco na recusa sim, elementos cortados 0, modo full, tema dark, etapas em 1 fileira(s), linha de contexto em 1 linha(s), rolagem horizontal 0 px, erros de runtime 0 | Mesma pergunta no tema escuro (tokens V2). |
| 3 | [24-despacho-confirmar-presenca-notebook.jpg](24-despacho-confirmar-presenca-notebook.jpg) | Despacho recusado (entregador voltando), notebook 1366x768 | operacao | 1366x768 | cartoes 0, linhas 14, leaflet 1, planejador, recusa presence ("Entregador 001 já voltou para a loja?Confirmar registra só que a pessoa está aqui na loja, e nenhum dinheiro é recebido. O acerto da corrida anterior continua no Recolher.Agora não Confirmar presença e despachar"), foco na recusa sim, elementos cortados 0, modo full, tema light, etapas em 1 fileira(s), linha de contexto em 1 linha(s), rolagem horizontal 0 px, erros de runtime 0 | A janela mais baixa de uso real: a pergunta ocupa mais altura que o rodape de sempre e o corpo do planejador cede (rola), sem cortar a pergunta nem os botoes. |
| 4 | [25-despacho-corrida-ativa.jpg](25-despacho-corrida-ativa.jpg) | Despacho recusado: o entregador ainda esta NA RUA (409), sem atalho | operacao | 1440x900 | cartoes 0, linhas 14, leaflet 1, planejador, recusa run-active ("Entregador 001 ainda está na rua com 2 paradas abertas. Conclua ou cancele essas paradas antes de despachar de novo.Entendi"), foco na recusa sim, elementos cortados 0, modo full, tema light, etapas em 1 fileira(s), linha de contexto em 1 linha(s), rolagem horizontal 0 px, erros de runtime 0 | 409 DELIVERY_COURIER_RUN_ACTIVE com duas paradas abertas: a recusa diz o nome e o numero de paradas, em tom de atencao, e so oferece 'Entendi' — nenhum botao de confirmar. |

## Fora destas capturas

- Portal do entregador (`apps/menu`) e KDS com a dica de saida: cobertos pelos testes de comportamento do portal e do KDS, nao capturados aqui.
- Mapbox real, tiles, GPU e aparelho de loja: pendentes de validacao em aparelho (ver `procedimentos-de-validacao-externa.md`).
- Servidor real: os comandos sao respondidos pelo duble; o instantaneo nao muda depois deles.
