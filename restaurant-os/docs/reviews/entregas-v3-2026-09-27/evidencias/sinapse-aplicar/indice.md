# Evidencias visuais da Central de Entregas

Capturas do build de producao do painel num Chromium headless real, geradas por `scripts/capture-delivery-evidence.mjs` com o instantaneo sintetico de `apps/web/src/lib/testing/delivery-fixtures.mjs` (semente 1, sem dados de clientes). Cada estado foi alcancado por gestos (clique, tecla); o que o estado pede do servidor vem do duble e esta dito em cada linha.

## Ambiente

- **Commit**: e0346149c66eab762dd7f08b56dd55a80f53e79d (arvore com mudancas nao commitadas)
- **Node**: v22.23.2
- **Sistema**: linux 6.18.44-fc-v37 x64
- **CPU**: Intel(R) Xeon(R) Processor @ 2.10GHz × 4
- **Memoria**: 16095.7 MiB
- **Chromium**: Chrome/141.0.7390.37 (/opt/pw-browsers/chromium-1194/chrome-linux/chrome)
- **Build (dist/index.html)**: 2026-09-28T17:17:54.724Z
- **Modo do mapa**: leaflet (sem token Mapbox; tiles indisponiveis sem rede — o fundo do mapa aparece vazio)
- **Capturado em**: 2026-09-28T17:18:07.820Z

## Capturas

| # | arquivo | estado | perfil | viewport | fatos lidos na pagina | o que prova / o que nao prova |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | [10-sinapse-sair-agora.jpg](10-sinapse-sair-agora.jpg) | Sinapse em ASSIST: cartao 'Sair agora' | operacao | 1440x900 | cartoes 0, linhas 14, leaflet 1, modo full, tema light, etapas em 1 fileira(s), linha de contexto em 1 linha(s), rolagem horizontal 0 px, erros de runtime 0 | Resposta ASSIST montada pelo duble a partir do instantaneo (2 pedidos da fila, motivo DEPART_NOW traduzido). Nao prova a conta do planejador — essa e das suites da API. |
| 2 | [44-sinapse-despachar-cartao.jpg](44-sinapse-despachar-cartao.jpg) | Sinapse: cartao com 'Despachar esta corrida' (saida aplicavel) | operacao | 1440x900 | cartoes 0, linhas 14, leaflet 1, modo full, tema light, etapas em 1 fileira(s), linha de contexto em 1 linha(s), rolagem horizontal 0 px, erros de runtime 0 | Com `applicable: true` o cartao oferece 'Despachar esta corrida' e 'Agora nao'; nada foi enviado. O chunk da confirmacao ainda nao foi buscado. |
| 3 | [45-sinapse-despachar-confirmar.jpg](45-sinapse-despachar-confirmar.jpg) | Sinapse: a confirmacao aberta no toque (entregador, ordem aprovada, carga, fundo) | operacao | 1440x900 | cartoes 0, linhas 14, leaflet 1, confirmacao da Sinapse: fase confirm, "Despachar esta corrida com Entregador 001", foco no painel sim, cortados 0, envios 0, modo full, tema light, etapas em 1 fileira(s), linha de contexto em 1 linha(s), rolagem horizontal 0 px, erros de runtime 0 | O painel chega por import() no toque, dentro do cartao, sem cobrir o mapa: o entregador, as paradas na ordem aprovada, 'Sai tudo ou nada' e o fundo de troco opcional. Nada foi enviado ainda. |
| 4 | [46-sinapse-despachar-feito.jpg](46-sinapse-despachar-feito.jpg) | Sinapse: corrida despachada — a fonte de cada perna | operacao | 1440x900 | cartoes 0, linhas 14, leaflet 1, confirmacao da Sinapse: fase done, "Corrida despachada com Entregador 001", pernas rota de rua / linha reta (estimativa), foco no painel sim, cortados 0, envios 1 (2 paradas, chave sim), modo full, tema light, etapas em 1 fileira(s), linha de contexto em 1 linha(s), rolagem horizontal 0 px, erros de runtime 0 | Um envio com a chave do gesto; a resposta (duble) diz a fonte de cada perna: rua para a primeira, linha reta (estimativa) para a segunda. O instantaneo do duble nao muda depois do comando. |
| 5 | [47-sinapse-despachar-recusa.jpg](47-sinapse-despachar-recusa.jpg) | Sinapse: recusa sob a trava — cada parada nomeada, nada despachado | operacao | 1440x900 | cartoes 0, linhas 14, leaflet 1, confirmacao da Sinapse: fase refused, "Despachar esta corrida com Entregador 001", recusa "FX-000013 ainda não está pronta para sair / o entregador ganhou outra parada atribuída: FX-000058", foco no painel sim, cortados 0, envios 1 (2 paradas, chave sim), modo full, tema light, etapas em 1 fileira(s), linha de contexto em 1 linha(s), rolagem horizontal 0 px, erros de runtime 0 | 409 SINAPSE_APPLY_CONFLICT do duble (a forma do servidor): a primeira parada deixou de estar pronta e o entregador ganhou outra parada atribuida. 'Nada foi despachado', uma linha por conflito e 'Ver a sugestao nova'; nunca a queda para atribuir parada a parada. |
| 6 | [48-sinapse-despachar-confirmar-escuro.jpg](48-sinapse-despachar-confirmar-escuro.jpg) | Sinapse: a confirmacao, tema escuro | operacao | 1440x900 | cartoes 0, linhas 14, leaflet 1, confirmacao da Sinapse: fase confirm, "Despachar esta corrida com Entregador 001", foco no painel sim, cortados 0, envios 0, modo full, tema dark, etapas em 1 fileira(s), linha de contexto em 1 linha(s), rolagem horizontal 0 px, erros de runtime 0 | Mesmo estado no tema escuro. |
| 7 | [49-sinapse-resultados.jpg](49-sinapse-resultados.jpg) | Configuracoes > Sinapse Chegada: a secao Resultados aberta no toque | operacao | 1440x900 | cartoes 0, linhas 0, leaflet 0, resultados: "42 sugestões avaliadas (38 fechadas, 4 em aberto)", P80 "19 de 24 ficaram prontos dentro da faixa", percentual nenhum, pedidos ao resumo 1, tema light, rolagem horizontal 0 px, erros de runtime 0 | Resumo do duble na forma do servidor (so agregados): o que foi feito com a sugestao, o erro da previsao em minutos com sinal por base e por fonte da matriz, a faixa P80 como 'N de M' e as paradas, com a entrega pela hora do 'Entreguei'. Nenhum percentual, nenhuma economia. Os numeros sao do duble; a conta e das suites da API. |
| 8 | [50-sinapse-resultados-escuro.jpg](50-sinapse-resultados-escuro.jpg) | Configuracoes > Sinapse Chegada: Resultados, tema escuro | operacao | 1440x900 | cartoes 0, linhas 0, leaflet 0, resultados: "42 sugestões avaliadas (38 fechadas, 4 em aberto)", P80 "19 de 24 ficaram prontos dentro da faixa", percentual nenhum, pedidos ao resumo 1, tema dark, rolagem horizontal 0 px, erros de runtime 0 | Mesmo estado no tema escuro. |

## Fora destas capturas

- Portal do entregador (`apps/menu`) e KDS com a dica de saida: cobertos pelos testes de comportamento do portal e do KDS, nao capturados aqui.
- Mapbox real, tiles, GPU e aparelho de loja: pendentes de validacao em aparelho (ver `procedimentos-de-validacao-externa.md`).
- Servidor real: os comandos sao respondidos pelo duble; o instantaneo nao muda depois deles.
