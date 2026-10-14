# Sinapse: evidências, memória e orçamento de execução

Implementação local da evolução Agency de 2026-10-13. Recibos: `artifacts/agency-evolution/ia/implementation.json` na pasta `restaurant-os`. Não equivale a certificação de provedor real, navegador autenticado ou produção.

## Autoridade e proveniência

`ChatEvidenceLedger` acumula permissões e referências por origem durante a resposta, incluindo contexto pré-carregado. O recibo salvo no decision log contém origem, referências, permissões e horário, sem copiar o conteúdo da fonte. Cálculos herdam o conjunto conservador de permissões já exigidas. A persistência final continua revalidando as permissões atuais do usuário.

Anexos exigem `report.view` e `settings.manage`, mesmo quando o modelo não chama `get_attachment`. A reserva reforça a conversa antes da extração. A migration `20261013210000_chat_attachment_permission_repair` repara conversas históricas por sequência, linha de anexo ou digest da mensagem. Um trigger cobre inserções de versões antigas durante implantação gradual. Compartilhamentos antigos continuam armazenados, mas leitores sem as novas permissões deixam de acessá-los. Não há compartilhamento público de dados de anexo.

O conteúdo extraído dos documentos entra como mensagem `user`, em envelope JSON com `trust: untrusted_data`. Não é incluído em instruções `system`/`developer`. Os testes verificam os pedidos concretos montados pelos adaptadores OpenAI e Anthropic. Essa separação reduz a promoção indevida de autoridade; não afirma imunidade empírica a todo ataque de prompt injection.

Ajuda revisada transporta referências versionadas e permissões efetivamente concedidas; notas de memória carregam as permissões herdadas da origem. A análise financeira usa cálculo determinístico com referências a operandos e unidades; contribuição parcial nunca autoriza chamar o resultado de lucro.

## Memória aprovada e validade

Notas continuam sendo declarações aprovadas por uma pessoa, não observações atuais da operação. O texto de contexto explicita essa distinção e inclui data de aprovação, validade e tipo de origem. A criação exige ação explícita e chave de idempotência. O padrão de validade é 90 dias; a API aceita prazo futuro de até 365 dias. Notas expiradas continuam visíveis para revisão/exclusão, mas não entram no contexto do modelo.

Uma nota derivada de conversa permanece na filial de origem e herda suas permissões. A criação captura a última mensagem do assistente aprovada e sua versão (`updatedAt`). Novas perguntas na conversa não invalidam essa mensagem. Exclusão ou alteração da mensagem, ausência da conversa, alteração da pegada de permissões, revogação ou expiração impedem nova injeção. Quando não existe mensagem do assistente, a versão da conversa serve de fallback conservador.

A migration `20261013211000_restaurant_memory_validity` dá às notas históricas prazo contado da criação original; não renova sua idade no deploy. Notas históricas com origem e sem versão capturada exigem revisão. Nenhum texto é copiado para o recibo de idempotência. A exclusão permanece definitiva no modelo operacional.

Após a execução do provedor, `assertCurrent` revalida as notas usadas antes da persistência. Uma mudança detectada encerra a resposta com `AI_MEMORY_CONTEXT_CHANGED` e limpa o stream provisório. A verificação de origem e a persistência não usam bloqueio distribuído sobre todas as fontes; uma alteração no intervalo final entre as duas operações permanece um limite de concorrência. A autorização final da conversa é revalidada transacionalmente.

## Lease e cancelamento

O lease distribuído dura 30 segundos. A renovação só aceita o proprietário atual antes da expiração; um token expirado não ressuscita. Renovação negativa, erro ou ausência de confirmação até o limite conservador dispara `AI_CHAT_LEASE_LOST`, cancela o sinal e impede continuidade no fluxo de ferramentas. O watchdog usa a expiração confirmada; não depende de uma promessa de renovação responder.

O cancelamento é cooperativo para SDKs/provedores. Uma chamada que ignore `AbortSignal` pode continuar fora do controle local, embora a resposta/ferramentas não sejam aceitas como execução autorizada. Para cancelamentos normais, o slot permanece ocupado enquanto a promessa órfã não encerra. O teste PostgreSQL usa duas conexões e prova que o proprietário antigo não renova nem libera o lease tomado pela segunda réplica.

## PDF: admissão e recursos

A admissão local/distribuída precede a validação pesada. Antes do hash, o serviço valida quantidade, tipo de buffer e bytes: até 3 arquivos, 10 MiB por arquivo. PDFs seguem limitados a 30 páginas. O parser usa worker dedicado com 5 segundos, no máximo dois workers ativos por processo e nenhuma fila interna; excesso recebe `AI_CHAT_PDF_BUSY`. Cancelamento e timeout terminam o worker e liberam a vaga após sua conclusão.

O heap V8 do worker é limitado a 64 MiB na geração antiga, 16 MiB na jovem e stack de 4 MiB. Isso **não é um limite rígido de RSS do sistema operacional**, memória nativa ou ArrayBuffers, nem um sandbox de processo. O limite de bytes de entrada, o isolamento do event loop e o teto de concorrência complementam esse orçamento. O worker acrescenta custo de inicialização; o corpus não demonstra redução de latência.

`pdf-budget.cli.ts` compara o parser anterior em processo e o worker com corpus sintético benigno (30 páginas comprimidas, 4.000 referências indiretas, 10.000 vetores, arquivo truncado). Os hashes tornam as entradas reproduzíveis. Uma amostra por entrada/estratégia mede wall time, CPU, atraso do event loop e RSS amostrado do processo inteiro; não estima p50/p95 nem máximo de memória adversarial. Logs operacionais contêm somente bytes, duração e resultado, sem nome ou texto do arquivo.

## Tempo percebido e validação

`ai_chat_delivery_timing` mede do início da requisição até a primeira claim validada que sobrevive à resposta final e até a resposta útil concluída. Claims removidas por reset não contam como primeiro conteúdo útil; a ausência de conteúdo útil produz `null`, não zero artificial. Os tempos são do servidor e incluem admissão e PDF, mas não medem flush de rede, renderização ou leitura pelo usuário. A jornada SSE autenticada com provedor real continua sendo uma evidência separada.

Comandos na pasta `restaurant-os/services/api`:

```powershell
pnpm test --runTestsByPath src/core-ai/chat/chat-lease-loss.spec.ts src/core-ai/chat/chat-evidence-policy.spec.ts src/core-ai/chat/chat-pdf-budget.spec.ts src/core-ai/chat/chat-pdf-deadline.spec.ts src/core-ai/memory/restaurant-memory.service.spec.ts src/core-ai/chat/assistant-chat.security.spec.ts src/core-ai/chat/assistant-chat.streaming.spec.ts src/core-ai/chat/assistant-chat.deterministic.spec.ts
pnpm exec tsx src/core-ai/evals/pdf-budget.cli.ts --output ../../artifacts/agency-evolution/ia/pdf-corpus.json
pnpm test:integration --runInBand --runTestsByPath src/core-ai/chat/chat-conversation.integration.spec.ts src/core-ai/chat/chat-attachments.integration.spec.ts src/core-ai/memory/restaurant-memory.integration.spec.ts
```

O último comando requer `TEST_DATABASE_URL` de administrador **descartável** e usa o runner de criação/migração/remoção do banco de testes. Não apontar para produção. Nenhum comando deste runbook envia pedidos a provedores pagos.
