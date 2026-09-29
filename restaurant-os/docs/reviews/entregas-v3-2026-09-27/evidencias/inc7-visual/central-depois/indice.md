# Evidencias visuais da Central de Entregas

Capturas do build de producao do painel num Chromium headless real, geradas por `scripts/capture-delivery-evidence.mjs` com o instantaneo sintetico de `apps/web/src/lib/testing/delivery-fixtures.mjs` (semente 1, sem dados de clientes). Cada estado foi alcancado por gestos (clique, tecla); o que o estado pede do servidor vem do duble e esta dito em cada linha.

## Ambiente

- **Commit**: 8257ab605a2f5d508c759a6e7c035255da8b48cf
- **Node**: v22.23.2
- **Sistema**: linux 6.18.44-fc-v37 x64
- **CPU**: Intel(R) Xeon(R) Processor @ 2.10GHz × 4
- **Memoria**: 16095.7 MiB
- **Chromium**: Chrome/141.0.7390.37 (/opt/pw-browsers/chromium-1194/chrome-linux/chrome)
- **Build (dist/index.html)**: 2026-09-28T19:21:44.529Z
- **Modo do mapa**: leaflet (sem token Mapbox; tiles indisponiveis sem rede — o fundo do mapa aparece vazio)
- **Capturado em**: 2026-09-28T19:22:27.469Z

## Capturas

| # | arquivo | estado | perfil | viewport | fatos lidos na pagina | o que prova / o que nao prova |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | [14-notebook-1366.jpg](14-notebook-1366.jpg) | Notebook 1366x768 | operacao | 1366x768 | cartoes 0, linhas 14, leaflet 1, modo full, tema light, controles encobertos 0, etapas em 1 fileira(s), linha de contexto em 1 linha(s), rolagem horizontal 0 px, erros de runtime 0 | Largura de notebook: doca, mapa e ilha de busca sem sobreposicao. |
| 2 | [15-tablet-820.jpg](15-tablet-820.jpg) | Tablet 820x1180 (retrato) | operacao | 820x1180 | cartoes 0, linhas 14, leaflet 1, modo full, tema light, controles encobertos 0, etapas em 1 fileira(s), linha de contexto em 2 linha(s), rolagem horizontal 0 px, erros de runtime 0 | Tablet em retrato. |
| 3 | [16-zoom-200.jpg](16-zoom-200.jpg) | Zoom de 200% (1440x900 com fator 2) | operacao | 720x450 | cartoes 0, linhas 14, leaflet 1, modo full, tema light, controles encobertos 0, etapas em 1 fileira(s), linha de contexto em 2 linha(s), rolagem horizontal 0 px, erros de runtime 0 | Mesma janela de 1440x900 com zoom de 200% (720x450 px CSS, fator 2). Ate o incremento 7 o painel caia no aviso de largura minima (768 px, global) com o titulo sobre a marca (achado de U17/F02). Desde o 7 a Central tem piso proprio de 600 px (`ZOOMED_MIN_WIDTH`): abre com a doca em folha inferior fechada, as tres etapas contadas. |
| 4 | [17-celular-390.jpg](17-celular-390.jpg) | Celular 390x844: folha inferior | operacao | 390x844 | cartoes 0, linhas 0, leaflet 0, tema light, aviso de largura minima na tela (sobreposicoes: nenhuma; rolagem horizontal do aviso 0 px), controles encobertos 0, rolagem horizontal 0 px, erros de runtime 0 | No celular a operacao nao abre por decisao de produto anterior (largura minima do painel; o celular usa o modo garcom e o portal do entregador): a captura mostra o aviso que o operador ve. |
| 5 | [62-zoom-200-folha-aberta.jpg](62-zoom-200-folha-aberta.jpg) | Zoom de 200% (720x450): a folha da doca aberta em Saidas | operacao | 720x450 | cartoes 0, linhas 14, leaflet 1, modo full, tema light, controles encobertos 0, etapas em 1 fileira(s), linha de contexto em 1 linha(s), rolagem horizontal 0 px, erros de runtime 0 | A alca abre a folha: o titulo com Entregues, as tres etapas, a fila rolavel e a equipe. Nenhum controle textual encoberto (medido). |
| 6 | [63-zoom-200-na-rua.jpg](63-zoom-200-na-rua.jpg) | Zoom de 200% (720x450): Na rua, com a folha aberta | operacao | 720x450 | cartoes 6, linhas 6, leaflet 1, modo full, tema light, cartoes com a linha sobre o cabecalho 0, controles encobertos 0, etapas em 1 fileira(s), linha de contexto em 0 linha(s), rolagem horizontal 0 px, erros de runtime 0 | A etapa Na rua na folha aberta: o cartao da corrida com a linha das paradas. |
| 7 | [64-zoom-200-inspetor.jpg](64-zoom-200-inspetor.jpg) | Zoom de 200% (720x450): o inspetor da corrida | operacao | 720x450 | cartoes 6, linhas 10, leaflet 1, inspetor, modo full, tema light, cartoes com a linha sobre o cabecalho 0, controles encobertos 0, etapas em 1 fileira(s), linha de contexto em 0 linha(s), rolagem horizontal 0 px, erros de runtime 0 | 'Mais' no cartao da corrida abre o inspetor; o foco vai ao painel e o fechar fica a vista. |
| 8 | [65-zoom-200-escuro.jpg](65-zoom-200-escuro.jpg) | Zoom de 200% (720x450), tema escuro, folha aberta | operacao | 720x450 | cartoes 0, linhas 14, leaflet 1, modo full, tema dark, controles encobertos 0, etapas em 1 fileira(s), linha de contexto em 1 linha(s), rolagem horizontal 0 px, erros de runtime 0 | A mesma folha aberta no tema escuro. |
| 9 | [66-zoom-200-1280.jpg](66-zoom-200-1280.jpg) | Zoom de 200% numa janela de 1280x800 (640x400 px CSS) | operacao | 640x400 | cartoes 0, linhas 14, leaflet 1, modo full, tema light, controles encobertos 0, etapas em 1 fileira(s), linha de contexto em 1 linha(s), rolagem horizontal 0 px, erros de runtime 0 | A janela de notebook mais estreita que o piso de 600 px cobre com 200%: a folha aberta. |
| 10 | [67-zoom-200-pedidos.jpg](67-zoom-200-pedidos.jpg) | Zoom de 200% (720x450) em Pedidos: as outras rotas continuam no aviso, agora sem sobreposicao | operacao | 720x450 | cartoes 0, linhas 0, leaflet 0, tema light, aviso de largura minima na tela (sobreposicoes: nenhuma; rolagem horizontal do aviso 0 px), controles encobertos 0, rolagem horizontal 0 px, erros de runtime 0 | O piso de 600 px e so da Central: Pedidos, em 720 px, continua no aviso de largura minima (768). A grade do aviso deixou de espremer o palco: a marca, o titulo e o diagnostico nao se sobrepoem (medido) e a rolagem e so vertical. |
| 11 | [68-celular-deitado.jpg](68-celular-deitado.jpg) | Celular deitado 844x390 (toque) | operacao | 844x390 | cartoes 0, linhas 14, leaflet 1, modo full, tema light, controles encobertos 0, etapas em 1 fileira(s), linha de contexto em 2 linha(s), rolagem horizontal 0 px, erros de runtime 0 | Deitado o celular passa do limiar de 768: a doca lateral estreita e o mapa. |
| 12 | [69-celular-deitado-estreito.jpg](69-celular-deitado-estreito.jpg) | Celular deitado estreito 740x360 (toque): a folha aberta | operacao | 740x360 | cartoes 0, linhas 14, leaflet 1, modo full, tema light, controles encobertos 0, etapas em 1 fileira(s), linha de contexto em 1 linha(s), rolagem horizontal 0 px, erros de runtime 0 | Entre 600 e 767 px so a Central abre (piso da janela do zoom). A folha aberta cobre a pagina, a fila tem piso de 12rem e a folha rola; nenhum controle textual encoberto (medido). Capturada numa segunda rodada (19:27:09Z), sobre o mesmo build. |
| 13 | [70-zoom-200-navegar-pedidos.jpg](70-zoom-200-navegar-pedidos.jpg) | Zoom de 200% (720x450): da Central, o toque em Pedidos na barra de baixo | operacao | 720x450 | cartoes 0, linhas 0, leaflet 0, tema light, aviso de largura minima na tela (sobreposicoes: nenhuma; rolagem horizontal do aviso 0 px), controles encobertos 0, rolagem horizontal 0 px, erros de runtime 0 | A secao muda dentro do painel (pushState). Pedidos exige 768 px, entao o aviso de largura minima aparece, como na carga direta de /app/orders (caso 67). Esta imagem foi capturada sobre o build com a reavaliacao da trava na navegacao (2026-09-28T19:47:21Z). Sem essa reavaliacao, a mesma cena abria Pedidos espremido, com 3 controles encobertos pela barra de baixo e pelo launcher (a leitura esta em `../indice.md`). |

## Fora destas capturas

- Portal do entregador (`apps/menu`) e KDS com a dica de saida: cobertos pelos testes de comportamento do portal e do KDS, nao capturados aqui.
- Mapbox real, tiles, GPU e aparelho de loja: pendentes de validacao em aparelho (ver `procedimentos-de-validacao-externa.md`).
- Servidor real: os comandos sao respondidos pelo duble; o instantaneo nao muda depois deles.
