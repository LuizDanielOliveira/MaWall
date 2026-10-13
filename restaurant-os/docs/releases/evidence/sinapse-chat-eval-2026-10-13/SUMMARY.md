# Sinapse — avaliação real de Claude e latência local

Fonte final imutável: `4f08b128f844d06c6f4b5814101c7850e9a6f0d7`.

As 24 conversas comuns finais tiveram **p95 de 16,344 s**, abaixo da referência de 24 s, com **23/24 respostas completas** na revisão manual. Uma resposta de estoque perdeu a frase principal porque o modelo escreveu “1 insumo” sem vincular o número 1 a uma fonte. A avaliação mede o loop local de produção com chamadas reais à Anthropic e ferramentas de leitura sintéticas; **não mede o caminho completo em Railway**.

| Conversas comuns | Código intermediário 14656c8 | Código final 4f08b12 |
|---|---:|---:|
| Respostas completas, revisão manual | 18/24 | 23/24 |
| Passes da rubrica formal, que exige zero recusas | 16/24 | 22/24 |
| p50 total | 8,847 s | 8,171 s |
| p95 total | 14,090 s | 16,344 s |
| Custo estimado | R$ 3,46 | R$ 3,43 |

No conjunto final comum, a primeira afirmação validada que permanece na resposta teve p95 de 14,972 s (24 amostras). Houve 50 chamadas a `claude-opus-5-5`, duas recusas de afirmações estruturadas, nenhuma recusa de prosa, falha de provedor, fallback de schema ou espera por orçamento. A segunda recusa removeu somente uma comparação secundária de vendas; o vencedor com 120 unidades permaneceu correto.

A comparação difícil final terminou com **54 tentativas e 53 respostas completas do provedor**. Uma tentativa low de caixa foi rejeitada pelo validador local de argumentos (`invalid_tool`) antes da execução de ferramentas. Ela permanece no denominador, sem repetição ou substituição. A revisão manual independente de todas as 54 respostas aprovou **32/54** (59,3%); o baseline anterior às correções tinha 16/54 (29,6%). Por esforço, a completude observada foi de 4→7 low, 7→12 medium e 5→13 high, em 18 tentativas por grupo.

| Esforço difícil | Tentativas / completas | Completude manual | Rubrica formal | p95 completo | Custo conhecido | Reserva desconhecida |
|---|---:|---:|---:|---:|---:|---:|
| low | 18 / 17 | 7/18 | 2/18 | 41,022 s | R$ 7,97 | R$ 10,50 |
| medium | 18 / 18 | 12/18 | 3/18 | 45,582 s | R$ 10,02 | R$ 0,00 |
| high | 18 / 18 | 13/18 | 6/18 | 51,946 s | R$ 11,49 | R$ 0,00 |

A revisão encontrou 17 respostas com omissões e 8 com afirmações falsas ou extrapolações (categorias sobrepostas): cinco trataram previsões como cenário otimista, melhor caso ou risco unilateral sem suporte; duas compararam custos incorretamente; uma disse que apenas alta de custos fixos poderia impedir que a contribuição maior virasse lucro. Exemplos preservados: medium/canais, repetição 2, chamou a comissão de maior custo, embora R$ 19,50 seja menor que R$ 20 de ingredientes; medium/canais, repetição 3, disse que a comissão consome “quase todo” o aumento de preço, embora R$ 19,50 exceda o aumento de R$ 5. Os totais corretos não tornam essas interpretações corretas.

High teve uma resposta completa a mais que medium, com maior latência e custo conhecido. Esta amostra pequena não estabelece superioridade estatística nem justifica trocar automaticamente a política adaptativa por high. O objetivo de fidelidade não está integralmente resolvido: a latência comum passou na referência local, mas existem omissões e erros semânticos difíceis.

Foram 83 recusas estruturadas (34/27/22 por esforço), nenhuma recusa de prosa, fallback de schema ou espera por orçamento. Os p95 acima são condicionados às respostas completas; low tem uma falha e apenas 17 amostras. A reserva de R$ 10,50 é um teto conservador, **não consumo confirmado**. O adapter preservou apenas o código do erro; o nome/argumentos rejeitados e usage não estão disponíveis, portanto não é possível atribuir esse evento a um campo específico nem afirmar um falso positivo do validador.

Todo o trabalho desta avaliação — baseline, checkpoints, probes e lotes finais — consumiu **R$ 68,47 estimados com usage conhecido**, mais **R$ 10,50 de reserva desconhecida**, total debitado **R$ 78,97**, dentro do teto combinado de R$ 200. Somando os smokes e outras avaliações informados pelo coordenador, a sessão completa totaliza R$ 109,32 conhecidos + R$ 29,50 de reservas = **R$ 138,82** (US$ 27,764 ao câmbio de referência), abaixo do limite do usuário de US$ 200.

## Desenho e limites

- Seis decisões difíceis de restaurante, três repetições e três esforços (`low`, `medium`, `high`): 18 tentativas por esforço. Mesmo teto de 32 mil tokens e loop profundo de 120 s para todos; somente o esforço enviado ao modelo varia. Esta comparação isola esforço do provedor, não políticas inteiras de produto.
- Seis perguntas comuns, quatro repetições: 24 respostas sob a política normal adaptativa de 40 s. Catálogo completo de 28 ferramentas do proprietário, modo confirmar, habilitação web e concorrência 2 nos dois conjuntos completos.
- Reuso de `AssistantChatService.runLlm`, coletor exato de evidências, calculadora, aliases, validação de afirmações estruturadas, validação final de prosa e reconciliação do stream. O coletor privado é exposto somente durante compilação em memória, sem edição do código do produto.
- Fixtures sintéticas estáveis; ferramentas sem fixture devolvem indisponibilidade. Nenhuma leitura de dados de produção, ação externa ou gravação no banco. Não inclui Railway, navegador, transporte SSE, gateway/admissão, persistência, consultas reais ou snapshot ambiente real.
- Host gerenciado compartilhado de 4 vCPU, com gates locais executados na mesma sessão e concorrência 2 no harness. Latências refletem o loop e a rede observados; não são benchmark de host isolado.
- p95 por posto mais próximo: com 24 amostras é a segunda maior latência; com 18 por esforço é a máxima. Estatística descritiva de amostra pequena, não certificação de SLO.
- A rubrica formal foi fixada antes das chamadas e contém proxies lexicais. Revisões manuais independentes avaliam a resposta final visível, sem dar crédito a fatos corretos removidos pelo guard. Recusas formais, omissões e erros matemáticos são relatados separadamente.
- Custos estimados em centavos de real, tabela do repositório de 2026-10-09 e câmbio de referência US$ 1 = R$ 5; não são fatura da Anthropic nem cotação cambial atual. Usage de entrada, saída e cache é preservado quando fornecido pelo adapter; a falha sem usage tem reserva identificada. O ledger reserva custo máximo antes de admitir chamadas e separa eventual usage desconhecido.

## Evidências

As evidências finais contêm `metadata.json`, `scenarios.json`, `runs.jsonl`, `report.json`, `provider-ledger.jsonl` e revisões manuais. O bundle compartilha um único `harness-frozen.ts`, byte a byte igual aos dois originais finais; checkpoints anteriores são preservados como relatórios e revisões. Metadados registram hashes de 12 arquivos de produção e do harness. Respostas usam apenas fixtures, sem segredos.

- Final comum: `final/ordinary/`
- Revisão comum: `final/ordinary/manual-review.json`
- Final difícil: `final/hard/`
- Revisão difícil: `final/hard/manual-review.json`
- Baseline difícil anterior às correções: `checkpoints/hard-baseline-3c86fa8/`
- Revisão do baseline: `checkpoints/hard-baseline-3c86fa8/manual-review.json`
- Ledger global desta avaliação: `budget-ledger.json`
- Totais recalculados: `comparison-aggregate.json`
- Instruções de reprodução: `README.md`
