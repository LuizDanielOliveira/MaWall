# Feedback visível do retorno

Cobertura: **complete-visible-feedback-measurements**. Uma preparação excluída e cinco medidas por latência. Originais preservados, sem preencher seus nulos.

O DOM comprova o texto Enviando… visível antes da resposta. O proxy rAF/canal não é paint. A apresentação vem do trace do mesmo gesto: espera antes da resposta ou confirmação terminal já observada, conforme a ordem real registrada. Com n=5, p95=maior medida.

| API ms | DOM visível p95 | Proxy p95 | Apresentação p95 (n) | Tipos apresentados |
|---:|---:|---:|---:|---|
| 0 | 10.600 | 17.300 | 19.933 (5) | visible-sending-before-response, visible-sending-before-response, visible-sending-before-response, visible-sending-before-response, visible-sending-before-response |
| 800 | 11.200 | 18.700 | 20.545 (5) | visible-sending-before-response, visible-sending-before-response, visible-sending-before-response, visible-sending-before-response, visible-sending-before-response |
| 3000 | 12.000 | 18.400 | 21.085 (5) | visible-sending-before-response, visible-sending-before-response, visible-sending-before-response, visible-sending-before-response, visible-sending-before-response |

18 traces, 35526162 bytes, preservados em .tmp com hash por arquivo. Limpeza: [{"name":"browser","status":"passed"},{"name":"fixture-server","status":"passed"},{"name":"owned-workspace","status":"passed"}].
Uma intenção/um efeito por rodada; retorno confirmado pela loja permanece ausente. Tempos do terminal após a rede não são comparados ao orçamento de feedback local.
