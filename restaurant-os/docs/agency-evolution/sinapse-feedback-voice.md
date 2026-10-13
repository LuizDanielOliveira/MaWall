# Feedback revisável e ditado de rascunho

## Feedback (propostas 18 e 38)

O voto Útil/Não útil continua imediato. Depois de Não útil, uma explicação opcional pode trazer categoria (`INCORRECT`, `INCOMPLETE`, `IRRELEVANT`, `SLOW`, `UNCLEAR`, `OTHER`) e até 500 caracteres. Abrir o formulário novamente não cria outro voto; Salvar usa o mesmo `decisionLogId`. Uma falha mantém o comentário para nova tentativa. Continuar sem detalhes preserva o voto; votar Útil revisa a avaliação e limpa o formulário local.

O frontend não envia texto ao digitá-lo, nem inicia treinamento, coleta analítica externa ou promoção de modelo. O vínculo com a decisão existente preserva o caminho canônico de autorização. Deduplicação transacional, retenção, sanitização, fila de revisão humana e inclusão em evals pertencem à implementação da API e aos seus recibos, separados da prova de UI.

## Ditado (proposta 5)

O usuário abre Ditar pergunta, lê o aviso, marca consentimento e inicia o microfone. Pode parar, descartar ou fechar. A transcrição pode ser editada; Usar no rascunho acrescenta o texto ao campo existente e devolve foco. O envio da pergunta continua sendo outra ação explícita. Nenhuma transcrição executa comando, confirma pedido, altera estoque ou dispara envio por si própria.

O adaptador usa somente a API de reconhecimento já oferecida pelo navegador, em contexto seguro. Não instala modelo, grava arquivo, acessa `getUserMedia`, envia áudio a uma API do MaWall ou adiciona dependência de fornecedor. Essa API tem disponibilidade limitada e alguns navegadores processam áudio em serviço remoto; por isso o aviso precede a ativação e não há promessa de funcionamento offline. [Referência do SpeechRecognition](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition).

Parar pede o resultado final; descartar/desmontar aborta a sessão e ignora callbacks atrasados. O adaptador nunca reinicia sozinho. Há limites de 45 s para a sessão e 2 s para concluir a parada, com cancelamento ao ocultar a página/rota e ao ativar outra consulta. O efeito reconectado por React Activity exige nova ativação. [Semântica de stop](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition/stop), [abort](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition/abort) e [end](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition/end_event).

Somente a transcrição em memória local existe antes de ser inserida/enviada. Não persistimos áudio, métricas com conteúdo ou confiança numérica; a API do navegador não fornece uma medição de precisão física nem timestamps por palavra de forma portátil. O texto enviado manualmente segue o mesmo tratamento da conversa digitada. O serviço do navegador tem suas próprias políticas, fora da retenção desta aplicação.

## Evidência e homologação

`voice-draft.behavior.test.mjs` usa um reconhecimento simulado: consentimento, nenhuma captura ao abrir, prévia, revisão, parada, erro de permissão, timeout, descarte, callbacks atrasados, ocultação e teardown. `sinapse-feedback.behavior.test.mjs` cobre envio opcional, revisão do voto e retry sem perder comentário. A suíte existente de BrainChat verifica a integração da conversa.

Não foram usados microfone físico, conta de provedor, áudio real, dados de clientes ou serviços de ASR durante esses testes. WER e latência de fala real continuam não medidos. A homologação deve registrar navegador/OS/versão, Mac Intel/Apple Silicon ou dispositivo Windows/iOS/Android, microfone, ruído, idioma, permissão concedida/negada/revogada, offline e captura interrompida. O fallback é digitar; presença da API não certifica a disponibilidade do serviço.

Para o benchmark autorizado, usar falas consentidas ou sintéticas com transcrição de referência, incluindo nomes de pratos, valores monetários, unidades e quantidades em pt-BR. Separar erro de reconhecimento de erro do modelo de conversa; registrar taxa de palavras erradas, erro em entidade crítica, tempo até primeira/final transcrição e cancelamento. Nenhuma amostra de cliente entra automaticamente no corpus, e nenhum número de laboratório será descrito como resultado de salão.
