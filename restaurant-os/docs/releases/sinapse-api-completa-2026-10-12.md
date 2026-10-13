# Sinapse — entrega A: streaming, contexto estável e conversa guiada

Esta entrega implementa a fundação de requisições e a resposta ao vivo do documento `codex-sinapse-api-completa.md`, junto das melhorias de interface solicitadas pelo dono. A Sinapse reúne os dados indispensáveis em um cartão interativo, com escolhas, campos e outra resposta, e mantém a confirmação das ações no cartão de execução.

## Escopo

- `AI_CHAT_STREAMING=on` habilita SSE. Com `off` ou um provedor sem streaming, a conversa usa o endpoint JSON.
- O sistema fixo, as ferramentas e as mensagens persistidas compõem o prefixo de cache. O contexto variável entra depois da pergunta, em `system_note`; diagnósticos registram somente tipos e contagens.
- O adaptador preserva os blocos assinados de thinking e descarta os blocos que antecedem uma fronteira de fallback quando não podem ser reproduzidos. O suporte ao esforço por mensagem inclui uma reserva testada para modelos que recusam esse formato; a política desta entrega continua baixa ou média, conforme o botão existente.
- O servidor emite somente claims completas, validadas e sustentadas pelas fontes disponíveis. Respostas interrompidas preservam até 12 claims válidas e informam a limitação; recusa e texto seguido de ferramenta reiniciam a apresentação.
- A reconexão mantém a mesma pergunta, o mesmo corpo e a mesma chave idempotente. Ela acompanha a execução persistida antes de recuperar sua resposta. O cancelamento continua explícito.
- O histórico mantém a resposta gravada inteira. O contexto recente usa até dez mensagens em pares completos, dentro de 12 mil caracteres; o par mais recente permanece inteiro mesmo quando supera esse orçamento.
- A interface reúne campos pendentes, conserva a preferência de pesquisa, melhora o histórico e anima os estados reais da conversa e da topbar. A mascote fica na sidebar e na área central. Movimento reduzido e o modo leve desativam os efeitos correspondentes.
- Os contratos de imagem/PDF e o repasse sem alterar base64 ficam disponíveis na camada de provedores; esta entrega não oferece upload ou extração de anexos.

Resumo automático, escolha adaptativa de esforço, leitura integral de páginas, calculadora, memória entre conversas e anexos pertencem às próximas entregas. Não há migração nem nova dependência nesta entrega.

## Verificação

TypeScript da API e da web, lint dos arquivos alterados, `git diff --check` e contratos do catálogo de ajuda passaram. A bateria direcionada passou em 38 suítes de backend (455 testes distintos, incluindo as reexecuções dos arquivos ajustados) e nove arquivos de testes da web. Ela cobre provedores, streaming, esclarecimento, histórico, limites, autoridades de rota, idempotência e recuperação da conexão. O resultado do gate completo deve constar na descrição da PR e no atestado correspondente.

A revisão final corrigiu dois casos de interrupção, cobertos por regressões: a primeira resposta já conserva o identificador da conversa recebido pelo streaming, permitindo continuar após parar; uma queda de conexão preserva as frases e fontes validadas durante a recuperação. Repetir mantém a chave e o payload originais, e uma invalidação enviada pelo servidor continua removendo os trechos descartados.

O Core AI foi validado com os relógios em 20/11/2026 e 01/06/2027: 119 suítes e 1.148 testes em cada data. A suíte do guia do sistema precisou de reexecução com a permissão do ambiente para abrir um processo Node; os 15 casos passaram, sem alteração de código.

O smoke aceita `--dry-run` sem chave, rede ou consumo de tokens. `--extended` adiciona probes ao vivo de streaming, cache, esclarecimento e modelos de fallback usando o mesmo adaptador de produção e o teto `AI_LIVE_MAX_COST_CENTS`.

Não foi executado teste pago contra a API do Claude: a chave está configurada no ambiente publicado do Codex, mas esta instância ainda não recebeu esse binding. A compatibilidade real dos betas, os formatos estritos e a lista de fallbacks precisam passar no smoke antes do merge. O atestado do gate local e o merge ainda não foram realizados.

## Operação

Para desabilitar apenas a apresentação por streaming, configure `AI_CHAT_STREAMING=off`. Os endpoints existentes e as conversas persistidas permanecem disponíveis. As chamadas continuam passando pelas quotas, autorização, orçamento de custo e telemetria da aplicação; conteúdo de prompts, assinaturas e mídia não é registrado nos diagnósticos.
