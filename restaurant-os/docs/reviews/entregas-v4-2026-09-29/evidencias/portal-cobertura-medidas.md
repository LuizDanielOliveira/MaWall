# Cobertura temporal do portal — UX §18, linha 565

Leitura em 29/09/2026, durante a etapa 52 original. Esta matriz separa medidas
repetidas de contratos e verificações funcionais. Preparação de roteiro não é
resultado aprovado. Todos os testes abaixo usam serviços locais sintéticos; os
ensaios de navegador não certificam Maps/Waze, sistema móvel físico ou INP de campo.

| Jornada solicitada | Evidência existente válida | Limite temporal / complemento |
|---|---|---|
| Abrir tarefa | Capturas, qualidade e ciclos de retenção montam o portal e alternam Agora | Falta medir início da navegação → tarefa pronta, distinguindo espera da API de resposta → DOM; medir também Corridas → Agora já carregada |
| Digitar código | Código digitado antes dos 15 comandos; testes montados cobrem edição, IME e ausência de autoenvio | A digitação não tem amostra própria. Complemento: seis teclas nativas, campo/seleção preservados, zero POST antes do gesto de concluir |
| Mudar meio | Contratos de declaração e qualidade funcional; trace dos formulários | Trace histórico alterna modos parcial/dividido/integral, não demonstra temporização específica CASH → DEBIT_MACHINE. Complemento: chip real e declaração visível atualizada |
| Dividir valor | Trace de uma rodada contém cinco ciclos dos formulários e zero comandos | Sem percentis por gesto/célula. Complemento: modo dividido, dois meios e valor editado; soma visível de centavos preservada |
| Concluir | `portal-comandos-depois/resultados.json`: 5 × 0/800/3000, feedback DOM, Event Timing e duração até próxima tarefa | Válido para conclusão normal com API sintética; root renovará 1 aquecimento + 5 por célula no artefato final |
| Abrir problema | Primeiras superfícies: smoke revisado; matriz 1+5 × 3 latências preparada | Smoke não é a matriz temporal formal. Manter abertura local separada de envio da ocorrência |
| Receber instrução | Fixture/capturas de ocorrência com instrução, contratos montados de sincronização | Ajuda estática não equivale à instrução nova da loja. Complemento: revisão nova via changes → snapshot → texto/seq exatos no DOM, sem ack automático |
| Passar A → B | O mesmo comando medido termina apenas ao observar B ativa e seu endereço | Cobertura conjunta válida; `completionMs` inclui rede e polling do runner. Não inventar uma segunda ação humana |
| Retorno | Capturas e contratos de retorno físico/custódia | Complemento: Voltei → relato aceito, ainda aguardando confirmação da loja; medir busy local separado da rede e comprovar um único POST |
| Recibo | Histórico de 10 mil, 3 páginas de 50, 20 aberturas/fechamentos reais | Válido para paginação e recursos, sem durações por recibo ou células de rede. Complemento: botão da corrida → conteúdo exato do recibo/estado financeiro, uma leitura |
| Voltar de navegação | Uma retomada após 300 s de freeze e volta real de histórico com pageshow.persisted | Válido para lifecycle/BFCache local, não amostra temporal repetida. Complemento curto: navegação local away/back, registrar BFCache real ou recarga, nova revisão/endereço e zero POST |
| Falha / perda após commit | Testes montados, concorrência PostgreSQL e consumidores cobrem protocolo e efeitos | Bench de comandos normal só responde 200. Complemento compilado separado: falha antes do efeito e resposta perdida depois do efeito; conferir envio, mesmos bytes/chave, efeito único e B correta |

O complemento preparado em `.tmp/bench-portal-journeys.mjs` terá uma rodada de
aquecimento excluída e cinco retidas para cada uma das oito lacunas, em rede
0/800/3000 ms. Os cenários de falha serão explicitamente separados, sem usar sua
latência para aprovar o caminho normal. Event Timing ausente continua `null`;
MutationObserver e rAF/MessageChannel não são chamados de pintura. A observação
de um estado esperado deve falhar por timeout se o estado não chegar.

Não se infere cobertura física nem temporal a partir de screenshots, JSDOM ou
uma passagem funcional. A matriz não rebaixa as provas funcionais, financeiras,
de retenção e concorrência já obtidas.
