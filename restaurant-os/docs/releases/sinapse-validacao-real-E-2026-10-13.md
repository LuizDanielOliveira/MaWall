# Sinapse E — validação real e limites da publicação

O código final testado é `4f08b128f844d06c6f4b5814101c7850e9a6f0d7`. Os comandos oficiais de E passaram: **22/22 verificações no smoke estendido**, **2/2 calibrações de mídia** e **18/18 casos no eval de briefing**. Os relatórios [A](sinapse-validacao-real-A-2026-10-13.md), [B](sinapse-validacao-real-B-2026-10-13.md), [C](sinapse-validacao-real-C-2026-10-13.md) e [D](sinapse-validacao-real-D-2026-10-13.md) registram os testes reais de cada prefixo. O [checkpoint de 12/10](sinapse-api-completa-2026-10-12.md) permanece como histórico; suas pendências de acesso à API Claude foram resolvidas nesta sessão.

## Correções motivadas pela API real

O catálogo completo do dono excedia o limite de compilação de gramática do provedor. O alocador passou a respeitar um orçamento conservador de 40 propriedades recursivas, além dos limites existentes. Nenhuma ferramenta ou campo foi removido: em E são **28 ferramentas, 7 com strict no provedor**, todas com validação local integral dos argumentos antes de qualquer execução. Lotes inválidos são rejeitados sem coerção; o schema da resposta continua estrito. O smoke final não acionou fallback por complexidade. A reserva de esforço por mensagem do modelo Opus 4.8 é uma compatibilidade separada, testada explicitamente.

Os modelos de fallback publicados `claude-opus-4-8` e `claude-opus-5` passaram a constar da allowlist. O contrato compartilhado entre prompt e schema exige referências correspondentes às figuras e entidades, rótulos literais, números de identificadores vinculados e cálculos sustentados por ferramentas. No guard, metadados de sintaxe da calculadora deixaram de ser tratados como nomes do restaurante; resumos com entidade já validada no mesmo campo não exigem uma segunda entidade para a frase inteira. Valores monetários negativos são aceitos antes ou depois do símbolo, preservando valor, sinal, unidade e rejeição de sinais duplicados. Casos sem vínculo ou com vínculo incorreto continuam recusados.

Para imagens grandes, a transformação `oversized_image: downsize` é compartilhada pela produção e pela calibração. A amostra PNG tem 2048 × 1831 pixels, dentro do teto de 3,75 MP. Os limites de aceitação no navegador não foram ampliados.

## Verificações oficiais de E

Executadas com Node **22.23.3** e pnpm **11.26.0**, dentro de `restaurant-os`, com chave herdada sem exposição:

| Comando                                                                      | Resultado observado                                                                                                                          |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm --filter api ai:claude:smoke -- --extended`                            | 22/22; 9 claims aceitas, 0 recusadas; catálogo completo; streaming, cache, esclarecimento, memória, web, imagem e fallbacks; R$ 2,54         |
| `pnpm --filter api ai:claude:smoke -- --calibrate-media`                     | PNG: 4.770 tokens para reserva de 4.946; PDF sintético de uma página: 3.611 para reserva de 7.964; duas chamadas `count_tokens`, sem geração |
| `pnpm --filter api ai:claude:eval -- --repeat=2 --min-pass-rate=0.85 --json` | 18/18; pass rate 1,00; zero falhas de segurança; p50 1.837 ms, p95 6.188 ms; R$ 0,26                                                         |

O eval acima mede **briefing com low**, não latência do chat nem a comparação de esforços. O tempo de chat do smoke foi 22.534 ms nas duas rodadas do provedor, sem ferramentas; uma execução não é p95. A calibração sintética não certifica todas as fotos e PDFs. [Contadores e hashes dos logs](evidence/sinapse-live-E-2026-10-13.json) vinculam os resultados ao código medido.

## Conversas comuns e perguntas difíceis

As **24 conversas comuns** executadas no loop de produção com Claude real e ferramentas sintéticas tiveram **23/24 respostas completas** na revisão manual e **22/24 passes na rubrica formal**. O p50 foi **8.171 ms**, o p95 **16.344 ms** e o p95 da primeira afirmação validada preservada na resposta foi **14.972 ms**. Custo: **R$ 3,43**. Uma resposta perdeu a informação principal de estoque porque o modelo incluiu o número 1 sem vinculá-lo; outra perdeu somente uma comparação secundária. Ambas as recusas estão preservadas na evidência.

As **54 tentativas difíceis** usam seis cenários, três repetições e os mesmos limites de 32 mil tokens e 120 segundos; somente o esforço enviado ao provedor varia. Houve 53 execuções concluídas. A revisão semântica independente encontrou **32/54 respostas completas** (o baseline anterior às correções teve 16/54):

| Esforço | Completas na revisão | Passes da rubrica formal |  p95 local das concluídas | Custo conhecido estimado |
| ------- | -------------------: | -----------------------: | ------------------------: | -----------------------: |
| low     |                 7/18 |                     2/18 | 41.022 ms (17 concluídas) |                  R$ 7,97 |
| medium  |                12/18 |                     3/18 | 45.582 ms (18 concluídas) |                 R$ 10,02 |
| high    |                13/18 |                     6/18 | 51.946 ms (18 concluídas) |                 R$ 11,49 |

A tentativa restante de low falhou com `invalid_tool` na validação local do adapter, antes do executor sintético. O bloco e o usage não foram preservados pela exceção; não é possível distinguir o argumento específico inválido de um falso positivo específico. Ela permanece no denominador e tem reserva conservadora separada de **R$ 10,50**, sem afirmar que esse valor foi faturado. Nenhuma tentativa foi substituída por uma repetição mais favorável.

Persistem **17 respostas com omissões** e **8 com afirmações falsas ou extrapolações**, categorias sobrepostas: cinco certezas indevidas sobre previsão, duas comparações secundárias de custos e uma condição exclusiva de lucro não sustentada. Uma resposta chamou comissão de R$ 19,50 de custo maior que ingredientes de R$ 20. Houve **83 recusas estruturadas**, zero recusas de prosa e zero fallback por complexidade. Valores vinculados corretamente não garantem uma interpretação correta; os limites de qualidade estão explícitos na revisão.

High produziu somente uma resposta completa a mais que medium e teve maior custo e latência. Esta amostra não sustenta um vencedor estatístico nem uma mudança automática da política adaptativa. Nenhum grupo difícil demonstrou a referência de p95 de 24 segundos neste recorte local. A rubrica formal exige zero recusas e contém proxies lexicais; suas reprovações permanecem registradas separadamente da revisão semântica.

A [avaliação detalhada](evidence/sinapse-chat-eval-2026-10-13/SUMMARY.md) contém metodologia, resultados anteriores, falhas, revisões e custos. O [bundle](evidence/sinapse-chat-eval-2026-10-13/README.md) preserva fixtures, harness congelado, hashes de fonte, registros por conversa e usage por chamada. A revisão avalia a resposta final visível; fatos removidos pelo guard não contam como resposta correta.

A latência inclui a orquestração local e chamadas reais ao provedor, mas exclui Railway, navegador/SSE, gateway/admissão, persistência e consultas reais ao banco. O host gerenciado de 4 vCPUs foi compartilhado com gates locais, com concorrência de duas conversas; não foi um benchmark em máquina isolada. O p95 é descritivo de amostras pequenas. **A meta do chat continua abaixo de 24 segundos; este ensaio não certifica o p95 de produção.**

## Custos e proveniência

O custo conhecido estimado de toda a sessão foi **R$ 109,32**, incluindo tentativas falhas, resultados intermediários, smokes renovados, diagnóstico de schemas, briefing e comparação de chat. Reservas conservadoras de chamadas sem usage somam **R$ 29,50**; o total com essas reservas é **R$ 138,82**, aproximadamente **US$ 27,76** ao câmbio de referência de US$ 1 = R$ 5, abaixo do orçamento autorizado de US$ 200. O valor reservado não é consumo comprovado, e a estimativa não substitui a fatura nem a cotação atual. A [contabilidade por execução](evidence/sinapse-session-cost-2026-10-13.json) evita somar novamente os mesmos logs ou conversas.

As evidências históricas não são reatribuídas à fonte final. Os smokes mediram os SHAs registrados em cada relatório; commits posteriores de documentação e a correção isolada de uma fixture de teste em C não mudam o código de produção medido. Este relatório e o bundle serão incluídos no commit sujeito ao novo gate integral. O atestado válido estará em [evidence/gate](evidence/gate/), vinculado à árvore canônica exata; atestados antigos não cobrem estas correções.

## Publicação e restrições

Os merges autorizados seguem A → B → C → D → E. Depois de cada squash, a árvore integral da nova main deve ser igual à do prefixo integrado antes de sincronizar a ancestralidade da próxima branch. Cada novo estado da main deve passar pelo verificador e por `gate:audit-main`. Este relatório foi preparado antes dos merges e não declara um deploy concluído.

`AI_MODE=confirm` permanece obrigatório. `AI_CHAT_ATTACHMENTS` permanece desligado até aprovação dos [textos LGPD](../lgpd/rascunhos/sinapse-anexos-2026-10-12/); esta entrega não aprova nem ativa a flag. A publicação do código pode ocorrer com anexos desligados.

Com os acessos disponíveis, é possível consultar o SHA público do web em `/version.json` e a prontidão da API em `/api/health/ready`. A versão protegida da API, logs de migrações, inventário autenticado da Railway, variáveis efetivas e reetiquetagem do watchdog Cloudflare não estão acessíveis nesta sessão. HTTP 200 da prontidão não comprova SHA do backend nem migrações aplicadas. O acompanhamento final deve distinguir essas limitações da versão efetivamente observada do web.
