# Lacuna específica do seletor de espera do retorno

A rodada original preserva quinze `null` em `visibleLoadingDomMs` para retorno: o observador procurava `role=status` com “Carregando”, mas a interface existente altera o próprio botão para **Enviando…**. As medidas de `aria-busy` não foram reclassificadas como feedback visual. O complemento conjunto usa o mesmo observador original e mantém essa limitação.

Antes da nova amostragem foi fixada uma única matriz específica: informar retorno, uma preparação excluída e cinco rodadas em cada latência 0/800/3000 ms. São 18 contextos, sem retries seletivos. Mesmo pin 73, navegador/viewport/fixtures e guardas originais; uma intenção, um efeito, estado informado pelo entregador e `returnedAt` da loja ainda nulo.

O novo observador exige o botão `[data-action=return]` com texto exato “Enviando…”, retângulo dentro do viewport, dimensões positivas, display/visibility visíveis e opacidade positiva. Registra o DOM antes do corpo da resposta. O atributo ARIA é um campo separado. O trace é capturado no mesmo gesto e usa o helper congelado de identidade exata, sem mudar os runners anteriores.

Quando o instante de apresentação exato do click sucede o texto observado e precede o corpo da resposta, registra `visible-sending-before-response`. Se a resposta é tão rápida que o estado terminal já foi observado antes dessa apresentação, registra `terminal-return-acknowledgment`. Esses dois casos não são confundidos: o segundo não afirma que o texto transitório foi pintado. Se nenhuma ordem ficar provada, a apresentação permanece desconhecida. A conversão é explícita entre timestamps da página e o relógio do trace.

Saída: `portal-retorno-feedback-final`; traces brutos preservados em `.tmp/portal-v4-return-feedback-traces-final`, com hashes nos dados. Supervisor próprio oculto, deadline técnico de cinco minutos, sem aumentar orçamentos de interação. Execução somente após encerramento e limpeza do complemento conjunto. Falhas funcionais são fatais; lacunas de medição ficam registradas e impedem cobertura integral, sem eliminar amostras. Preparações também são preservadas.
