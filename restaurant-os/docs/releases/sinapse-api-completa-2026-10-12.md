# Sinapse: páginas, cálculo e conversa — 12/10/2026

Esta revisão reúne as entregas A, B e C de `codex-sinapse-api-completa.md`,
a partir de `ce452ad0` (#436). As entregas D (memória do restaurante) e E
(anexos) serão acrescentadas nas revisões seguintes. Não houve publicação,
alteração de variáveis de produção ou atestação desta árvore.

## Experiência e processamento

- Respostas aparecem em trechos completos validados, com progresso real,
  interrupção, reconexão e recuperação pela mesma chave idempotente. Uma
  réplica diferente aguarda o andamento persistido antes de recuperar a
  resposta. Retentar uma resposta interrompida preserva pergunta e opções.
  Parar durante a recuperação mantém os trechos já validados e a conversa
  informada pelo servidor para a próxima pergunta.
- Dados indispensáveis são reunidos em um cartão com escolhas, “Outra
  resposta”, números e texto. Custos ou saldos desconhecidos ficam vazios.
- A personagem aparece na sidebar e no centro da experiência; topbar,
  cartões e etapas têm animações com suporte a movimento reduzido.
- O histórico oferece busca, grupos, prévia e acesso ao resumo da conversa.
  O resumo só é calculado depois de gravar a resposta, preserva os últimos
  oito turnos e nunca é tratado como evidência de fatos atuais.
- O esforço low/medium/high acompanha a pergunta e pode subir durante as
  rodadas. Diagnóstico de cache, ferramentas estáveis e contexto dinâmico
  separado mantêm a base reaproveitável entre perguntas.

## Entrega C

A pesquisa lateral oferece `web_fetch` para ler páginas dos resultados da
busca ou links públicos fornecidos pela pessoa. URLs inventadas pelo modelo
não viram autorização de leitura. Os limites são compartilhados pelas
chamadas da pergunta, inclusive paralelas; desligar fetch mantém a busca.
Os eventos de leitura só aparecem após observar uma chamada real ao
provedor e mostram o domínio, sem caminho ou parâmetros privados.

Citações de páginas são vinculadas aos documentos retornados pelo provedor.
Erros de leitura são informados; conteúdo de página não se torna instrução.
O prompt lateral é `web-research-v2-fetch`.

`calculate` opera localmente, sem executar código, com inteiros e frações
exatas. Os operandos apontam para evidências da própria pergunta. Acesso a
propriedades herdadas, getters e caminhos de protótipo é recusado; tamanho,
profundidade e quantidade de termos têm limites. Decimais exatos não sofrem
arredondamento binário; frações não terminantes permanecem frações.

Literais declarados e cálculos derivados deles são simulações. O portão de
claims permite usá-los somente em sugestões, sem transformá-los em fatos.
Fontes `calc:*` mostram a proveniência dos resultados.

## Configuração e banco

| Variável | Padrão |
| --- | --- |
| `AI_CHAT_STREAMING` | `on` |
| `AI_CHAT_HISTORY_TOKENS` | `40000` |
| `AI_CHAT_SUMMARY_MODEL` | `claude-haiku-5-5` |
| `AI_CHAT_DEEP_DEADLINE_MS` | `120000` |
| `AI_WEB_FETCH` | `on` |
| `AI_WEB_FETCH_MAX_FETCHES` | `2` |
| `AI_WEB_FETCH_BLOCKED_DOMAINS` | vazio |

A migration desta revisão é
`20261012130100_ai_chat_conversation_summary`. Os prazos comum e estendido
continuam em 40 e 75 segundos; o prazo profundo tem configuração própria.
O modo de confirmação e o teto diário de custo continuam sendo aplicados.

## Verificação

Instalação com lockfile congelado, geração do cliente Prisma e construção
dos pacotes internos foram executadas nesta árvore. Typechecks da API e do
web passaram, assim como o ESLint dos arquivos alterados na projeção.

As 17 suítes selecionadas da API passaram (279 testes), cobrindo cálculo
exato e simulações, origem dos URLs, citações, orçamento de fetch,
reconexão, isolamento de conversa e contratos das rotas. Quatro arquivos
de comportamento do frontend passaram: SSE, cartão interativo, histórico e
resumo da conversa. O catálogo de ajuda compila; a cobertura estrutural de
rotas, superfícies e ações é 100%, com revisão editorial ainda pendente.

As 124 suítes de `src/core-ai` passaram com 1.209 testes em cada execução
com relógio futuro: `2026-11-20T15:00:00Z` e `2027-06-01T15:00:00Z`.
Essas execuções usaram a revisão `5c73f41a` e o setup de relógio do Jest,
antes da correção exclusiva do frontend para interrupção e recuperação.
Após essa correção, os dois arquivos de comportamento de SSE e conversa
passaram com 24 testes, incluindo interrupção durante a reconexão e a
continuidade da conversa recebida em `ready`.

A credencial já publicada não foi injetada neste ambiente de execução.
Por isso, a validação real da Anthropic permanece pendente: compilação dos
schemas, cache, disponibilidade dos fallbacks, latência e consumo faturado. Também
é necessário conferir a ordem real de `document_index` nas citações. O
limite de conteúdo do fetch é uma estimativa do provedor, não um teto
absoluto de bytes ou tokens. Nenhuma medição simulada é apresentada como
latência real ou economia comprovada. O gate local ainda precisa atestar
a revisão exata antes de qualquer merge em `main`.
