# Central de Entregas antes do incremento 7

Capturas do build de producao do painel num Chromium headless real, pelo `scripts/capture-delivery-evidence.mjs`, com o instantaneo sintetico de `apps/web/src/lib/testing/delivery-fixtures.mjs` (semente 1, sem dados de clientes). O fundo do mapa aparece vazio porque o Leaflet roda sem tiles, ja que o ambiente nao tem rede.

## Duas rodadas

- **14 a 17**: build de `172dd0d8`, a base, capturado pelo script da base em 2026-09-28T17:54:12Z. O script da base ainda nao media a sobreposicao do aviso nem os controles encobertos.
- **67 e 68**: fontes da base (`172dd0d8`) restauradas sobre a arvore do `8257ab60`, capturadas pelo script do incremento 7 em 2026-09-28T19:18:10Z. As medidas sao as do script novo. A nota que o script poe em cada caso descreve o estado depois, entao a leitura abaixo foi escrita a mao.

Ambiente: Node v22.23.2, linux 6.18.44-fc-v37 x64, Intel Xeon @ 2.10GHz x 4, Chrome/141.0.7390.37.

## Capturas

| # | arquivo | estado | viewport | fatos lidos na pagina | leitura |
| --- | --- | --- | --- | --- | --- |
| 1 | [14-notebook-1366.jpg](14-notebook-1366.jpg) | Notebook | 1366x768 | cartoes 0, linhas 14, leaflet 1, etapas em 1 fileira, linha de contexto em 1 linha, rolagem horizontal 0 px, erros 0 | Doca, mapa e busca. A referencia do notebook. |
| 2 | [15-tablet-820.jpg](15-tablet-820.jpg) | Tablet em retrato | 820x1180 | cartoes 0, linhas 14, leaflet 1, etapas em 1 fileira, linha de contexto em 2 linhas, rolagem horizontal 0 px, erros 0 | Doca lateral e mapa. |
| 3 | [16-zoom-200.jpg](16-zoom-200.jpg) | Zoom de 200% (1440x900, fator 2) | 720x450 | cartoes 0, linhas 0, leaflet 0, rolagem horizontal 0 px, erros 0 | **O achado de V3-UX10.** A Central nao abre e mostra o aviso global de largura minima (768). O titulo "A operacao abre no tablet ou no computador" sobe por cima da marca, e o diagnostico "Largura atual 720px" desce por cima do ultimo cartao. |
| 4 | [17-celular-390.jpg](17-celular-390.jpg) | Celular em pe | 390x844 | cartoes 0, linhas 0, leaflet 0, rolagem horizontal 0 px, erros 0 | O aviso de largura minima, pela decisao de produto de que o celular em pe usa o modo garcom e o portal. |
| 5 | [67-zoom-200-pedidos.jpg](67-zoom-200-pedidos.jpg) | Pedidos com zoom de 200% | 720x450 | aviso na tela, **sobreposicoes: `.ros-screen-gate-brand` x `.ros-screen-gate-title`**, **rolagem horizontal do aviso 29 px**, controles encobertos 0, erros 0 | O mesmo defeito do aviso em qualquer rota, nao so na Central: o titulo cobre a marca, o diagnostico cai sobre "Relatorios" e aparece uma barra de rolagem horizontal, porque o "OS" fantasma vaza pela direita. |
| 6 | [68-celular-deitado.jpg](68-celular-deitado.jpg) | Celular deitado (toque) | 844x390 | doca lateral: pagina 400, painel 282, **fila 16 px**; **controles encobertos 1** (o botao "Menu da conta" sob um icone do rail) | A doca mostra so o titulo, as etapas, a linha de contexto e a equipe, e a fila fica com 16 px. No rail, os links descem por cima do avatar da conta, que deixa de receber o toque. |
