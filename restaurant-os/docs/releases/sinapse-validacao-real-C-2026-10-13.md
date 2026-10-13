# Sinapse C — validação real do contrato de claims

O smoke final executou `pnpm --filter api ai:claude:smoke -- --extended` sobre **`b1ce45e1e8c0f5b8ed442de0999a236d18dfecce`**, com saída zero: **21/21 verificações**, custo estimado **R$ 2,81**. O catálogo completo manteve **26 ferramentas, 6 com strict no provedor e 40 propriedades na gramática**. Todas preservam validação local completa antes da execução; não houve reserva por complexidade. As ferramentas sem strict no provedor estão enumeradas na evidência estruturada.

O prompt usa `chat-v7-interactive-stream-claim-contract`, com referências por claim exatamente iguais à união das figuras e entidades vinculadas, rótulos literais e números propostos limitados a propostas hipotéticas. O truth guard de produção não foi afrouxado. O smoke cobriu thinking reenviado, streaming, cache, esclarecimentos, memória estruturada com `claude-haiku-5-5` e os fallbacks publicados `claude-opus-4-8` e `claude-opus-5`. A leitura web também ocorreu e a citação apontou para a página consultada.

O chat preservou **8 claims e recusou 1**. As duas rodadas do provedor somaram **19.399 ms**, excluindo ferramentas; o catálogo completo levou 3.564 ms e o briefing 2.530 ms. São amostras sintéticas desta execução, **não uma medição de p95**. A meta permanece abaixo de 24 segundos. O custo informado cobre somente este smoke.

Contadores, verificações e hashes dos logs estão em [sinapse-live-C-2026-10-13.json](evidence/sinapse-live-C-2026-10-13.json). O gate integral renovado deverá atestar o commit posterior que contém este relatório, com base fixa `ce452ad089dcde5d63f9d69bf42a153ef8e641e0`; a prova válida será o atestado em `evidence/gate/`. Este registro não declara publicação em produção.

Após o smoke, o teste de uniões rasas e aninhadas passou a isolar as quatro ferramentas que compara, mantendo suas quatro asserções. O catálogo maior consumia o orçamento de propriedades antes desse teste chegar à ferramenta esperada; o teste separado do catálogo completo e o smoke continuam cobrindo todas as ferramentas. A suíte do adaptador passou com 55 testes. Essa correção altera somente a fixture do teste, sem mudar o código executado no smoke; o gate renovado cobre a nova árvore integralmente.

`AI_MODE=confirm` permanece obrigatório. Anexos continuam desligados até a aprovação dos textos LGPD.
