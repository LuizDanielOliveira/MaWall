# Reativação de Pedidos e Cozinha: prova local

Base: `codex/otimizacao-20261004`, merge `731c10fa6668695e074358f9838ed5ff7a5be7d2`, no checkout principal. O desktop é idêntico à main beta.7 já publicada; estas mudanças são do painel e ainda não estão em produção.

- Pedidos atualiza seu relógio no layout commit de retorno, sem adicionar timer nem mudar os intervalos existentes de 1/30 segundos. Os recortes hoje/24h/7d passam a acompanhar a visita atual; dados reais em cache continuam imediatos, e placeholder de outra visita não é apresentado como resposta atual.
- Cozinha mantém as decisões do quadro a cada render e estabiliza somente permissões/callbacks das cartas já memoizadas. Não foi aplicado o candidato antigo que memoizava a seção inteira e atrasava a expiração do silêncio.
- A primeira execução real revelou um defeito adicional no relógio compartilhado da Cozinha: a reconexão podia conservar o snapshot antigo até o próximo intervalo. Notificar cada assinante ao reconectar corrige esse caso, mantendo um único timer de 1 segundo.

`orders-kds-candidates-tests-run1.log`: 15/16; falhou a atualização imediata do relógio na Activity, sem alterar o assert. Após a correção revisada independentemente, `orders-kds-candidates-tests-run2.log`: **20/20 PASS**, incluindo os 11 casos de Pedidos, cinco de propriedades/autoridade/silêncio da Cozinha e quatro do relógio real.

Controles negativos com a fonte antiga preservada confirmaram as regressões: `orders-reactivation-negative-controls-run1.log` falha em quatro asserts de tempo antigo e três de recorte antigo; `kds-clock-negative-control-run1.log` falha nos dois casos de reconexão com timestamp atrasado. As falhas são nos resultados de comportamento, não em importação ou montagem da fixture.

`orders-kds-related-checks-run1.log`: **279/279 PASS** e typecheck PASS sobre os candidatos Pedidos/propriedades da Cozinha, antes da adição final da notificação do relógio. Esse último delta tem a prova focada real de 20/20 acima; typecheck/gate finais do candidato completo continuam necessários.

Revisões: `orders-reactivation-independent-review.md`, `kds-card-props-independent-review.md`, `kds-clock-reconnect-independent-review.md`. Não mudaram auth-context, regras financeiras, servidor, permissões ou pins congelados. Estes testes comprovam comportamento local; ganho de navegação, pixels e Mac físico dependem das respectivas medições.
