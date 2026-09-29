# Texto 200%: sobreposição financeira confirmada

Artefato central congelado 1b0f1c53, viewport1280×900, fonte raiz32px (ampliação do texto; não zoom de navegador). Os dois temas foram capturados com fixtures locais. Em Eletrônicos, a regra grid `minmax(0,1fr) auto` deixava o DT com19,906px para texto de154px; DD com656,094px e gap24px em linha700px. A interseção visual atingia o código do pedido. Overflow global zero não detectava essa colisão.

O probe temporário no DOM usou flex-wrap na linha, dt/dd com flex:0 1 auto e max-inline-size:100%, dt com overflow-wrap:anywhere. O DT ganhou153,813px e o DD manteve656,094px, passando para a linha seguinte. Não houve redução de fonte, truncamento de valores ou overflow horizontal. As imagens escuras antes/depois foram inspecionadas: rótulo Eletrônicos, código FX-000803, Crédito, R$143,33 e declaração permanecem legíveis. Espécie ganhou rótulo acima do valor quando necessário.

O CSS exato e as medidas estão em facts.json. É demonstração de correção local injetada, ainda depende da mesma regra compilada no produto e da verificação final de paginação. Nenhum arquivo de produto foi alterado por este runner. Navegador, preview e perfis temporários foram encerrados/removidos.
