# Conclusão, sincronização e privacidade — evidência local

Implementação validada no commit `80a1660b717f7d611231b312ea6d11943582553b`, Node 22.23.2. O arquivo `courier-final.tap` registra 384 testes aprovados, incluindo 28 cenários novos de conclusão. O checkpoint focado tem 133 testes aprovados em `comandos-133.tap`. A verificação TypeScript do menu também passou. Esses testes montam a aplicação real em JSDOM e controlam respostas concorrentes; não são expressões regulares sobre a implementação.

Depois desse checkpoint, `comando-sem-frame.tap` acrescenta um teste aprovado: mantém `requestAnimationFrame` retido, cancela a animação durante a verificação e confirma os dois comandos e resultado sem liberar frame algum. É um teste adicional, não parte da contagem histórica de 384.

O commit `45eb428e` elimina a construção duplicada do HTML em cada atualização: um builder local produz o texto uma vez, permite compará-lo com `lastHtml` e cria o fragmento somente quando mudou. O fragmento fecha sobre esse texto e não aceita HTML externo. `render-unico.tap` registra seis testes aprovados: três novos verificam equivalência nas seis telas-base, uma única leitura do estado e escape de conteúdo; três regressões montadas verificam composição, cursor e foco durante atualização assíncrona. O TypeScript do menu passou novamente. Essa rodada não é uma nova execução dos 384 testes completos nem uma medição de latência.

## O que foi exercitado

- Uma submissão captura dois comandos distintos, seus corpos serializados, geração, corrida, tentativa, contexto e declaração financeira. O sexto dígito não envia nada. Código errado permite uma intenção nova; timeout repete os mesmos bytes e identidade. Código já confirmado por leitura não é reenviado. A conclusão só continua com a autoridade atual do servidor.
- Alterações de saldo, métodos permitidos, tentativa, corrida, cancelamento e replanejamento entre as duas etapas interrompem a continuação. Cancelar, trocar de aba, sair da página ou desmontar também impede a segunda etapa tardia.
- Pointerdown ou Enter captura a tentativa original antes da ativação. Redispatch com o mesmo deliveryId entre os eventos não entrega a tentativa nova. Respostas tardias conservam o alvo original e não roubam o foco de outra edição.
- `journey-app.test.ts` e `state.test.ts` cobrem GET anterior e réplica atrasada, leitura durante comando, perda de resposta depois do efeito, recuperação por observação e recibo, nova tentativa e revogação. `sync.test.ts` cobre cursor, falha/recuo e um único canal; `position-lifecycle.test.ts` cobre callbacks de GPS de geração antiga.
- Duas regressões reais foram corrigidas: atualizar preferência durante a ativação de um link removia a âncora antes da navegação nativa; uma resposta de histórico depois de `destroy()` podia repintar a superfície reutilizada. Há testes montados para ambos. A desmontagem agora apaga view, comandos, código, declaração e histórico, e só remove o DOM que ainda pertence àquela montagem.
- A preferência de navegador é um valor permitido (`google`/`waze`), funciona sem armazenamento disponível, e nunca inclui token/destino. O contexto da conclusão não contém código. O código só fica em memória enquanto sua tentativa precisa ser reconciliada e sai quando aceito ou a sessão termina.

## Prova integrada existente reexecutada

`consumidores-e2e.txt` registra sete testes aprovados em PostgreSQL descartável, com migrações e limpeza confirmadas. As suítes `delivery-v3-consumers.e2e-spec.ts` e `delivery-v3-rollout.e2e-spec.ts` verificam consumidores com permissões distintas, perda/retorno de socket e worker, tenant/filial, efeitos de Recolher, tentativa nova no mesmo link e compatibilidade do cliente antigo. Isso não equivale a teste em produção nem substitui a concorrência de dois dispositivos no fluxo completo de código/conclusão.

## Limites de aceitação

### Concorrência completa V4 em PostgreSQL

O passe focado `gate-database-cmd-v4-focused/52.log` registra **7/7 testes aprovados** em 29/09/2026, com manifesto, fingerprint estável e remoção confirmada do banco descartável. O cenário novo de `courier-portal-commands.integration.spec.ts:477` chama controller/guard e serviços reais por dois pools independentes de PostgreSQL. Cada cliente conserva suas chaves separadas de código e conclusão; ambos verificam o código simultaneamente e concluem com `intentId`, base financeira e declaração CASH explícitos.

A trava de estoque mantém a segunda transação aguardando. A primeira não expõe entrega ou declaração antes do commit; depois, os dois clientes observam a mesma tentativa/alvo, um resultado aplicado e outro já aplicado. O banco contém uma declaração e um consumo de estoque por item, sem liquidação financeira antes de Recolher. Quatro replays preservam os efeitos e o journal não contém o código. Isso fecha as duas linhas de concorrência **redesign-performance:V4-CMD07** e **ux-fluidez:V4-CMD12**, junto dos testes montados de duplo clique/Enter e atribuição da resposta. Não é ensaio com dois navegadores/aparelhos físicos nem aprovação da etapa 52 inteira ou do gate global.

Os números V4-CMD se repetem com significados diferentes nos dois documentos; o cadastro preserva o prefixo de origem. Um teste cujo título cita o documento UX não aprova automaticamente a linha com o mesmo número do documento de redesign.

Os testes locais não comprovam aplicação externa Maps/Waze, sistema operacional físico, Safari, leitor de tela, GPS real ou rollout publicado. A memória e retomada em Chromium são medidas separadamente no diretório `portal-history-lifecycle-80a1660b`, identificando explicitamente quando `pageshow.persisted` comprova bfcache. Critérios compostos que ainda precisam de prova permanecem pendentes, mesmo quando sua parte de cliente passou.

A rodada formal em Chromium 154 congelou a página por 300004 ms: zero snapshots durante a suspensão, destino atualizado após retomada e `pageshow.persisted=true` na navegação real de volta. Pico observado: um canal. A massa de histórico tem 10 mil linhas no serviço sintético; a interface requisitou três páginas de 50 e abriu/fechou 20 recibos, conservando 150 linhas no DOM. Isso comprova paginação do portal e lifecycle do Chromium; não mede consulta real de banco nem renderiza 10 mil linhas de uma vez. O runner copia o dist para diretório temporário e registra hashes de HTML, JS e CSS no início, portanto rebuilds simultâneos não alteram a rodada.

Nenhuma alteração deste grupo modifica política financeira, estoque, autenticação, salas de eventos ou ativação de integrações. Os comandos usam os contratos existentes e continuam sujeitos à autorização do servidor. Não houve deploy ou ativação de capacidade externa por este agente.
