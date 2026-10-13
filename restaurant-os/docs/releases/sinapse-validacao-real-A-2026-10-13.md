# Sinapse A — validação real e correções de compatibilidade

O smoke final executou `pnpm --filter api ai:claude:smoke -- --extended` sobre **`b47a1c3841eba277372a7cc37e80eabc3c8b3628`**, com saída zero: **18/18 verificações**, custo estimado **R$ 2,53**. O catálogo completo manteve **25 ferramentas, 9 com strict no provedor e 40 propriedades na gramática**, com validação local completa para todas e sem reserva por complexidade.

Esse commit esclarece no prompt e nas descrições do esquema o contrato já aplicado pelo validador: `refs` da claim deve corresponder à união das referências das entidades e figuras vinculadas; os rótulos das entidades devem ser literais do catálogo; `proposedFigures` representa propostas reais. **O truth guard de produção não foi afrouxado.** A cobertura direcionada passou em 6 suítes / 140 testes, além de typecheck da API e estilo dos arquivos alterados.

No novo smoke, o chat preservou **9 claims e recusou 0**; o smoke anterior tinha preservado 5 e recusado 4. São respostas sintéticas separadas, sem inferência estatística. As duas rodadas do provedor somaram **23.259 ms**, excluindo ferramentas; a chamada com o catálogo completo levou 4.586 ms e o briefing 2.728 ms. Essas amostras não comprovam o p95 real do chat nem a comparação de esforço em perguntas difíceis. A meta de p95 segue abaixo de 24 segundos.

## Checkpoint inicial — fonte `5fb0d608`

A API real do Claude revelou dois problemas que os testes locais anteriores não mediram: a gramática conjunta das ferramentas excedia o limite do provedor e os modelos publicados de fallback não estavam admitidos na tabela de validação. As correções estão no commit `5fb0d608cbb9602dcb2b062290b5ff8921f857b4`, fonte do checkpoint inicial preservado abaixo. Este registro complementa o checkpoint de 12/10; não declara publicação em produção.

O catálogo completo do dono continua com **25 ferramentas**. O adaptador distribui um orçamento de gramática: **9 ferramentas usam strict no provedor, com 40 propriedades**. Todas as 25 preservam o esquema local completo e recebem validação antes de qualquer execução, sem coerção de tipos nem alteração dos argumentos. As demais ferramentas não são declaradas strict no provedor. A chamada real aceitou esse catálogo sem recorrer à reserva por complexidade.

- `pnpm --filter api ai:claude:smoke -- --extended`: **18/18 verificações**, custo estimado **R$ 2,37**. Incluiu catálogo completo, resposta estruturada, thinking reenviado, streaming, cache, cartão de esclarecimentos e os fallbacks publicados `claude-opus-4-8` e `claude-opus-5` pelo adaptador de produção.
- Core AI: **120 suítes / 1.171 testes distintos aprovados**. A primeira execução aprovou 119 suítes / 1.156 testes; os 15 casos de `system-guide.spec.ts` encontraram `spawnSync EPERM`. A reexecução desses 15 casos com a permissão necessária passou sem mudança de código.
- Dois probes pagos de preparação, `prepare_update_dish` e `prepare_settings_change`: **2/2**, **R$ 0,09**, argumentos locais válidos e **nenhuma ação operacional executada**. Ambos usam validação local sem strict no provedor.

As duas rodadas de provedor do chat somaram 18.264 ms, sem contar a execução das ferramentas; a chamada com o catálogo completo levou 15.823 ms e o briefing 2.640 ms. São observações deste smoke, **não uma medição de p95**. A meta do chat permanece abaixo de 24 segundos. Os valores de custo são estimativas em reais dos testes citados, não o total de todas as tentativas da sessão.

A evidência estruturada, os contadores e os hashes dos logs estão em [sinapse-live-A-2026-10-13.json](evidence/sinapse-live-A-2026-10-13.json). Este commit acrescenta apenas relatório e evidência ao conteúdo medido. O gate integral renovado deve executar sobre o commit que contém estes arquivos, com base fixa `ce452ad089dcde5d63f9d69bf42a153ef8e641e0`; a prova válida será o atestado posterior em `evidence/gate/`. A prova histórica não cobre as correções.

`AI_MODE=confirm` permanece obrigatório. Anexos continuam desligados até a aprovação dos textos LGPD.
