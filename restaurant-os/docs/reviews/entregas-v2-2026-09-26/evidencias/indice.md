# Evidencias visuais da Central de Entregas

Capturas do build de producao do painel num Chromium headless real, geradas por `scripts/capture-delivery-evidence.mjs` com o instantaneo sintetico de `apps/web/src/lib/testing/delivery-fixtures.mjs` (semente 1, sem dados de clientes). Cada estado foi alcancado por gestos (clique, tecla); o que o estado pede do servidor vem do duble e esta dito em cada linha.

## Ambiente

- **Commit**: bd159c0a1ac23b996e58a5abf2d6eac627e76b37 (arvore com mudancas nao commitadas)
- **Node**: v22.22.2
- **Sistema**: linux 6.18.44-fc-v37 x64
- **CPU**: Intel(R) Xeon(R) Processor @ 2.80GHz × 4
- **Memoria**: 16095.7 MiB
- **Chromium**: Chrome/141.0.7390.37 (/opt/pw-browsers/chromium-1194/chrome-linux/chrome)
- **Build (dist/index.html)**: 2026-09-27T09:17:32.696Z
- **Modo do mapa**: leaflet (sem token Mapbox; tiles indisponiveis sem rede — o fundo do mapa aparece vazio)
- **Capturado em**: 2026-09-27T09:17:37.713Z

## Capturas

| # | arquivo | estado | perfil | viewport | fatos lidos na pagina | o que prova / o que nao prova |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | [01-saidas-desktop-claro.jpg](01-saidas-desktop-claro.jpg) | Saidas (fila de despacho), desktop, tema claro | operacao | 1440x900 | cartoes 0, linhas 14, leaflet 1, modo full, tema light, rolagem horizontal 0 px, erros de runtime 0 | Fila de Saidas com o motivo curto por pedido (U04), fichas dos entregadores e o mapa. Leaflet sem tiles (sem rede). |
| 2 | [02-saidas-desktop-escuro.jpg](02-saidas-desktop-escuro.jpg) | Saidas, desktop, tema escuro | operacao | 1440x900 | cartoes 0, linhas 14, leaflet 1, modo full, tema dark, rolagem horizontal 0 px, erros de runtime 0 | Mesma tela no tema escuro (tokens V2). Nao prova contraste medido; o gate de acessibilidade cobre os contratos deterministas. |
| 3 | [03-na-rua-corridas.jpg](03-na-rua-corridas.jpg) | Na rua: cartoes de corrida com a linha A -> B -> volta | operacao | 1440x900 | cartoes 6, linhas 6, leaflet 1, modo full, tema light, cartoes com a linha sobre o cabecalho 0, rolagem horizontal 0 px, erros de runtime 0 | Cartoes por CORRIDA com as paradas na ordem da rua (2-3 paradas), fase e relogio do servidor. |
| 4 | [04-inspetor-corrida.jpg](04-inspetor-corrida.jpg) | Inspetor da corrida aberto sobre o mapa | operacao | 1440x900 | cartoes 6, linhas 10, leaflet 1, inspetor, modo full, tema light, cartoes com a linha sobre o cabecalho 0, rolagem horizontal 0 px, erros de runtime 0 | Inspetor sobreposto ao mapa (M12), paradas com relato e posicao. O foco vai ao painel; Escape fecha e devolve o foco (P21 no bench). |
| 5 | [05-recolher-lista.jpg](05-recolher-lista.jpg) | Recolher: corridas na loja esperando o balcao | operacao | 1440x900 | cartoes 11, linhas 11, leaflet 1, modo full, tema light, cartoes com a linha sobre o cabecalho 0, rolagem horizontal 0 px, erros de runtime 0 | Aba Recolher com o resumo do que o motoboy deve (dinheiro esperado, eletronico, ja acertado) e o botao unico Recolher. |
| 6 | [06-recolher-sucesso.jpg](06-recolher-sucesso.jpg) | Recolher concluido (servidor simulado: SETTLED) | operacao | 1440x900 | cartoes 11, linhas 11, leaflet 1, recolhido 1, modo full, tema light, status: "Corrida recolhidaVer recibo", cartoes com a linha sobre o cabecalho 0, rolagem horizontal 0 px, erros de runtime 0 | Depois do toque: 'Recolhido' no cartao e o recibo da sessao. O servidor e o duble (200 SETTLED); o instantaneo nao muda. |
| 7 | [07-recolher-pendente.jpg](07-recolher-pendente.jpg) | Recolher com acerto pendente (caixa fechado) | operacao | 1440x900 | cartoes 11, linhas 11, leaflet 1, modo full, tema light, status: "Retorno registrado · acerto pendente: caixa fechado", cartoes com a linha sobre o cabecalho 0, rolagem horizontal 0 px, erros de runtime 0 | 200 com settlement PENDING e motivo CASH_REGISTER_CLOSED: a tela diz retorno registrado e acerto adiado — nunca 'recolhido'. |
| 8 | [08-recolher-erro.jpg](08-recolher-erro.jpg) | Recolher recusado: o resumo mudou (409) | operacao | 1440x900 | cartoes 11, linhas 11, leaflet 1, modo full, tema light, status: "O resumo mudou: confira o novo valor.", cartoes com a linha sobre o cabecalho 0, rolagem horizontal 0 px, erros de runtime 0 | 409 DELIVERY_RUN_SUMMARY_CHANGED: a tela explica que a base mudou e pede conferir de novo; nada e dado como recolhido. |
| 9 | [09-planejador-rota.jpg](09-planejador-rota.jpg) | Planejador de rota aberto (despachar) | operacao | 1440x900 | cartoes 0, linhas 14, leaflet 1, planejador, modo full, tema light, rolagem horizontal 0 px, erros de runtime 0 | Do toque em 'Saiu' na linha: a doca da lugar ao planejador com a rota sintetica do duble e o confirmar habilitado. |
| 10 | [10-sinapse-sair-agora.jpg](10-sinapse-sair-agora.jpg) | Sinapse em ASSIST: cartao 'Sair agora' | operacao | 1440x900 | cartoes 0, linhas 14, leaflet 1, modo full, tema light, rolagem horizontal 0 px, erros de runtime 0 | Resposta ASSIST montada pelo duble a partir do instantaneo (2 pedidos da fila, motivo DEPART_NOW traduzido). Nao prova a conta do planejador — essa e das suites da API. |
| 11 | [11-modo-leve-pico.jpg](11-modo-leve-pico.jpg) | Modo leve fixado, perfil pico (250 entregas) | pico | 1440x900 | cartoes 0, linhas 58, leaflet 1, modo lite, tema light, rolagem horizontal 0 px, erros de runtime 0 | rd-map-quality=lite: marcadores leves e o selo do modo. Mesmos comandos na doca (P28 no bench). |
| 12 | [12-mapa-indisponivel.jpg](12-mapa-indisponivel.jpg) | Motor do mapa fora do ar (chunk do Leaflet bloqueado) | operacao | 1440x900 | cartoes 0, linhas 14, leaflet 0, tema light, mapa indisponivel com a doca na tela, rolagem horizontal 0 px, erros de runtime 0 | Network.setBlockedURLs no chunk do motor: a doca, a fila e os comandos continuam; o lugar do mapa diz que ele esta indisponivel e oferece 'Tentar carregar o mapa' (P40). Antes da correcao de 27/09 a Central inteira caia no 'modo seguro'. Nao prova falha do SDK do Mapbox real. |
| 13 | [13-mapa-recuperado.jpg](13-mapa-recuperado.jpg) | Mapa de volta: chunk desbloqueado + 'Tentar carregar o mapa' | operacao | 1440x900 | cartoes 0, linhas 14, leaflet 1, modo full, tema light, rolagem horizontal 0 px, erros de runtime 0 | Mesmo bloqueio do caso anterior; o bloqueio sai e o operador toca 'Tentar carregar o mapa'. No Chromium a falha do import() fica guardada por endereco e a tentativa falha de novo: o aviso passa a 'Recarregar a tela' e, tocado, o mapa volta. A captura e o estado DEPOIS da recarga. |
| 14 | [14-notebook-1366.jpg](14-notebook-1366.jpg) | Notebook 1366x768 | operacao | 1366x768 | cartoes 0, linhas 14, leaflet 1, modo full, tema light, rolagem horizontal 0 px, erros de runtime 0 | Largura de notebook: doca, mapa e ilha de busca sem sobreposicao. |
| 15 | [15-tablet-820.jpg](15-tablet-820.jpg) | Tablet 820x1180 (retrato) | operacao | 820x1180 | cartoes 0, linhas 14, leaflet 1, modo full, tema light, rolagem horizontal 0 px, erros de runtime 0 | Tablet em retrato. |
| 16 | [16-zoom-200.jpg](16-zoom-200.jpg) | Zoom de 200% (1440x900 com fator 2) | operacao | 720x450 | cartoes 0, linhas 0, leaflet 0, tema light, rolagem horizontal 0 px, erros de runtime 0 | Mesma janela de 1440x900 com zoom de 200% (720x450 px CSS, fator 2). O painel operacional tem largura minima (aviso 'A operacao abre no tablet ou no computador', anterior a este trabalho): com zoom de 200% o operador ve o aviso, nao a Central. Registrado como achado de U17. |
| 17 | [17-celular-390.jpg](17-celular-390.jpg) | Celular 390x844: folha inferior | operacao | 390x844 | cartoes 0, linhas 0, leaflet 0, tema light, rolagem horizontal 0 px, erros de runtime 0 | No celular a operacao nao abre por decisao de produto anterior (largura minima do painel; o celular usa o modo garcom e o portal do entregador): a captura mostra o aviso que o operador ve. |

## Fora destas capturas

- Portal do entregador (`apps/menu`) e KDS com a dica de saida: cobertos pelos testes de comportamento do portal e do KDS, nao capturados aqui.
- Mapbox real, tiles, GPU e aparelho de loja: pendentes de validacao em aparelho (ver `procedimentos-de-validacao-externa.md`).
- Servidor real: os comandos sao respondidos pelo duble; o instantaneo nao muda depois deles.
