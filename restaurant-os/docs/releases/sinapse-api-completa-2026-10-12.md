# Sinapse: API do Claude, conversa e design — 12/10/2026

Este relatório acompanha a implementação local das entregas A–E de
`codex-sinapse-api-completa.md` e dos ajustes de design solicitados pelo dono.
A base conferida é `ce452ad0` (#436), depois de #434 e #435. O trabalho está
na branch `codex/sinapse-anexos`, com as cinco entregas preparadas em
branches separadas. Não houve merge na `main`, publicação da aplicação ou
alteração de variáveis na Railway.

**Estado de prontidão:** as funcionalidades estão implementadas na árvore
de trabalho e em validação integrada. A tentativa do gate final não
concluiu; não há atestado PASS para esta árvore. As correções posteriores
incluem a preservação da ordem causal do histórico, regressões da citação
de memória e disponibilidade de anexos condicionada ao transporte SSE.
Smoke da Anthropic, medições ao vivo e atestação do gate continuam
pendentes. Este documento distingue implementação de provas de aceite.

A credencial foi publicada no ambiente gerenciado, mas o vínculo com esta
instância de execução ainda não está disponível. Portanto, não houve
validação ao vivo da Anthropic nesta instância; disponibilizar a credencial
no serviço de configuração não equivale a executar o smoke.

## O que muda na experiência

- A resposta pode aparecer durante a geração, em trechos já validados,
  acompanhada dos passos reais e do estado da personagem.
- Quando faltam informações para preparar uma ação, a Sinapse pode reunir
  as pendências em um cartão: alternativas, campo “Outra resposta”, números
  e texto livre. A pessoa revisa e envia o conjunto uma vez. Dados ausentes
  de custo e estoque continuam em branco, sem valores inventados.
- A personagem fica na sidebar e no centro da experiência. As cópias da
  topbar e da aba “Sinapse” foram removidas; respostas antigas deixam de
  repetir avatares. O estado central acompanha escuta, pesquisa e escrita.
- A topbar, os cartões e a troca de etapas ganharam movimento. As animações
  usam os controles existentes de modo leve, inatividade e movimento
  reduzido. A conferência visual nos dois temas consta do aceite abaixo.
- O histórico tem busca, agrupamento, prévia e indicação da conversa atual.
  Há acesso ao resumo da conversa e um painel de memória do restaurante.

## Cobertura do documento

| Entrega | Implementado | Prova externa ainda necessária |
| --- | --- | --- |
| A — pedido e streaming | Contexto dinâmico depois da pergunta; notas de sistema e mídia no porto do provedor; ferramentas estáveis; esforço por mensagem com fallback; diagnóstico de cache; SSE com progresso, claims validados, reset e resposta final; interrupção e retorno ao JSON idempotente | Compilação dos schemas na API real, modelos de fallback disponíveis, cache entre perguntas e streaming real |
| B — conversa e esforço | Histórico por orçamento de tokens; resumo redigido fora do caminho da resposta, depois do commit; cursor com atualização condicional; últimos oito turnos preservados; consulta ao resumo; esforço low/medium/high e escalada conforme ferramentas e prazo | Comparação de qualidade, custo e latência entre esforços; resumo com Haiku real |
| C — páginas e cálculo | `web_fetch` na pesquisa lateral, fontes limitadas a busca e links colados, citações e erros de leitura; limites por pergunta; calculadora local exata baseada nas evidências da pergunta | Ordem real de `document_index` nas citações, custo e teto efetivo de conteúdo retornado pelo fetch |
| D — memória do restaurante | Proposta sem gravação; salvar e excluir com clique, permissão e idempotência; isolamento; até 40 notas visíveis por filial; proteção de dados pessoais; fontes `memory:*`; painel e ajuda | Smoke da ferramenta junto ao catálogo completo do dono |
| E — fotos e PDFs | Multipart no stream; validação de formato, tamanho e páginas; extração redigida; somente extração persistida; quota diária; fontes `doc:*`; prévia, colar e arrastar; reserva de custo por mídia; rascunhos LGPD | Smoke do schema de extração, calibração `count_tokens`, aprovação dos textos LGPD; flag permanece desligada |

O prompt principal passou para `chat-v7-interactive-stream`; a pesquisa usa
`web-research-v2-fetch`. O catálogo de ajuda e os textos em português e
inglês acompanham as novas ações.

### Streaming e preservação das evidências

`POST /assistant/chat/stream` usa o mesmo comando idempotente de
`POST /assistant/chat`: `assistant.ask-chat`. Os eventos são `ready`,
`progress`, `claim`, `reset`, `done` e `error`. Isso permite retornar ao
transporte JSON com a mesma chave sem duplicar a pergunta ou suas ações.

O cliente recebe somente claims completos que passaram pela validação de
referências. Um fallback do provedor reinicia a prévia. O adaptador usa
`stream.finalMessage()` para preservar blocos completos e assinaturas de
thinking; não remonta esses blocos a partir de deltas. Respostas parciais
válidas podem ser mantidas com `PROVIDER_LIMITATION`.

A compressão foi excluída do caminho SSE no bootstrap e no Caddy. O proxy
usa `flush_interval -1` somente nessa rota. Os demais caminhos mantêm o
comportamento de transporte existente.

### Memórias, permissões e exclusão

A memória de conversa é um resumo para continuidade, não uma fonte nova de
fatos. O resumo só começa depois de a resposta estar gravada; uma falha não
atrasa a resposta nem avança o cursor. Uma atualização concorrente verifica
o cursor anterior e as permissões antes de gravar.

A memória do restaurante usa `AiRestaurantMemory`: notas de até 280
caracteres, escopo `BRANCH` por padrão ou `TENANT`, e tipos `META`, `REGRA`,
`PREFERENCIA` e `FATO`. As notas compartilhadas do restaurante contam no
limite de 40 de cada filial. Um lock transacional protege esse limite sob
concorrência e também coordena o encerramento do tenant.

`GET /assistant/memory` exige `report.view`. `POST /assistant/memory` e
`DELETE /assistant/memory/:id` exigem `settings.manage` e chave idempotente.
Salvar no modo de IA somente leitura continua permitido à pessoa com essa
permissão. `propose_memory` prepara o cartão, sem persistir nada.

A exclusão remove a nota de verdade. Auditoria e recibos idempotentes não
guardam seu texto; repetir uma criação já apagada não recria a nota. O
portão de privacidade recusa texto alterado pela redação de PII, rótulos de
pessoas e dados sensíveis detectados. Se a consulta de memória falhar, a
pergunta segue sem injetá-la.

### Anexos e dados pessoais

O envio aceita até três JPEG, PNG, WebP ou PDF, de até 10 MB cada. PDFs têm
teto de 30 páginas contado por `pdf-lib`, inclusive em documentos com
objetos comprimidos. No navegador, imagens são convertidas para JPEG com
lado máximo de 2048 px e teto de 3,75 MP, removendo EXIF/GPS.

O backend envia mídia inline e persiste somente a extração redigida. Não
guarda nome, bytes, URL pública ou arquivo na Files API. A extração tem
orçamento de 20 segundos. Valores não lidos têm caminhos registrados em
`naoLidos`; a tabela mostra “—” e esses campos não podem alimentar cálculos.
Claims usam `doc:N` e o aviso `ATTACHMENT_READ`.

A quota padrão é de 30 arquivos por dia por tenant, protegida sob
concorrência. Consultar a extração exige o escopo de tenant/filial, autoria
e permissões da conversa, além de `settings.manage` e `report.view` na rota
`GET /assistant/chat/conversations/:id/attachments/:ref`.

As propostas legais estão em
[rascunhos LGPD de anexos](../lgpd/rascunhos/sinapse-anexos-2026-10-12/).
Os textos vigentes não foram substituídos. **Anexos seguem desligados por
padrão até a aprovação do dono**, conforme o documento recebido.

## Configuração e banco

Os valores abaixo estão no schema, nos exemplos de ambiente e nos
contratos aplicáveis. Eles descrevem o código; não certificam a
configuração de uma instância publicada.

| Variável | Padrão | Função |
| --- | --- | --- |
| `AI_CHAT_STREAMING` | `on` | Habilita o transporte SSE; desligada mantém o caminho JSON |
| `AI_CHAT_HISTORY_TOKENS` | `40000` | Orçamento de contexto antes da redução por resumo |
| `AI_CHAT_SUMMARY_MODEL` | `claude-haiku-5-5` | Modelo de resumo |
| `AI_CHAT_DEEP_DEADLINE_MS` | `120000` | Prazo separado para perguntas profundas |
| `AI_CHAT_MEMORY` | `on` | Memória explícita do restaurante |
| `AI_CHAT_ATTACHMENTS` | `off` | Liberação de fotos e PDFs; exige também `AI_CHAT_STREAMING=on` e transporte disponível no provedor |
| `AI_CHAT_ATTACHMENTS_DAILY_LIMIT` | `30` | Quantidade de arquivos por tenant por dia |
| `AI_WEB_FETCH` | `on` | Leitura de páginas na pesquisa lateral |
| `AI_WEB_FETCH_MAX_FETCHES` | `2` | Leituras por pergunta |
| `AI_WEB_FETCH_BLOCKED_DOMAINS` | vazio | Bloqueio opcional de domínios, separados por vírgula |

O prazo comum continua em 40 segundos; o estendido, em 75 segundos. O
prazo profundo de 120 segundos é independente. O teto diário de custo e o
modo `confirm` permanecem os já definidos; `shadow` e `autonomous` não foram
liberados. Web ligada por padrão e uso somente de cidade/UF da filial na
pesquisa foram preservados.

Migrations, na ordem:

1. `20261012130100_ai_chat_conversation_summary`: campos de resumo e cursor
   em `AiChatConversation`.
2. `20261012133000_ai_restaurant_memory`: tabela, enums, índices e relações
   compostas da memória do restaurante.
3. `20261012193000_ai_chat_attachments`: extrações de anexos, relações e
   inclusão da classe `AI_ATTACHMENT` nas restrições de retenção.

Novos modelos estão no contrato de isolamento, no inventário de dados
pessoais, na retenção e no encerramento de tenant. A política de retenção
passou para `2026-10-12.v19` nesta entrega de anexos (a entrega D de memória
usa `2026-10-12.v18`): notas duram até exclusão explícita; extrações
de anexos têm exclusão em 180 dias. A classe separada `AI_ATTACHMENT` evita
que o comportamento de arquivamento dos demais dados `AI_RAW` impeça sua
purga. A integração usa bancos descartáveis com migrations completas.

## Custo, velocidade e diferenças da especificação

As mudanças priorizam começo de resposta visível, menos perguntas em
série e reaproveitamento do prefixo do prompt. **Ainda não há p95, taxa de
cache, economia ou custo real medidos na API da Anthropic.** A meta do
canário continua abaixo de 24 segundos em `CLAUDE_CHAT_P95_TARGET_MS`.
Perguntas profundas podem consumir mais saída e tempo; o novo prazo não
altera essa meta e requer medição por classe de pergunta.

O esforço máximo é `high`. Low/medium/high permitem, respectivamente,
16/24/32 mil tokens de saída e 3/4/5 rodadas, sempre reservando tempo para
escrever. Saudações não sobem de esforço só porque o botão de web está
ligado. Resumos rodam fora da espera da resposta atual, mas seu consumo
também passa pelo controle de custo do gateway.

Diferenças e limites conferidos nos tipos do SDK instalado (`0.127.0`):

- `max_content_tokens: 20000` do `web_fetch` é um limite **aproximado**, e
  a documentação do tipo diz que ele **não se aplica a conteúdo binário,
  como PDF**. A reserva usa 20 mil tokens por leitura conforme o documento,
  mas isso não prova um teto rígido de gasto para PDFs encontrados na web.
  Este risco precisa ser calibrado e tratado antes de certificar custos de
  produção. O limite de 30 páginas dos anexos enviados pela pessoa é
  independente.
- A lista de ferramentas fica estável. O beta de `tool_removal` não foi
  adotado: ferramentas indisponíveis retornam erro explicativo, alternativa
  prevista na seção 5 do documento. Isso reduz combinações de betas a
  validar sem mudar a intenção do botão de web.
- A memória usa controller próprio, preservando os mesmos caminhos REST.
  O cartão de memória está em `SinapseMemory.tsx`; o cartão de perguntas
  está em `ChatClarificationCard.tsx`, em componentes separados do cartão
  de confirmação de ações.
- A calculadora usa frações exatas com `BigInt` e validação de centavos por
  `money-core`. Frações sem representação decimal finita não recebem
  arredondamento escondido. Literais produzem simulações, utilizáveis
  apenas em sugestões; operandos precisam vir da evidência da pergunta.
- A reserva de imagens usa 4784 tokens, em vez de contar base64 como texto.
  A de PDF é conservadora: até 3000 tokens de texto mais 4784 de imagem por
  página. `count_tokens` com foto real ainda não foi executado. O comando
  `pnpm --filter api ai:claude:smoke -- --calibrate-media --dry-run` confere
  offline uma imagem sintética de 2048 × 1824 px e um PDF real de uma página
  com texto e imagem. Sem `--dry-run`, faz somente duas chamadas
  `count_tokens`, sem geração, com chave obrigatória, zero retries e prazo
  de 10 s por chamada. Compara a contagem com a reserva e falha se esta for
  insuficiente. Não emite bytes, chave ou erros brutos; fixtures sintéticas
  não certificam todas as fotos e PDFs reais.
- `output_config.task_budget` era opcional e não foi adicionado. Files API,
  memória em arquivos da API, execução de código e compactação no servidor
  continuam fora, conforme o documento.

## Verificação registrada

Os resultados anteriores abaixo são históricos de recortes locais, não
uma certificação do HEAD final. Execuções sobrepostas não devem ter suas
contagens somadas. O gate completo e as conferências finais da interface
precisam ser registrados novamente após as últimas alterações.

| Verificação | Resultado observado | Fechamento da árvore final |
| --- | --- | --- |
| API `src/core-ai` | 126 suítes / 1248 testes passaram | Atualizar após a última alteração |
| Relógio em 20/11/2026, `src/core-ai` | 128 suítes / 1294 testes passaram após os patches de ordem causal, memória e disponibilidade de anexos | PASS neste recorte backend; não substitui o gate completo |
| Relógio em 01/06/2027, `src/core-ai` | 128 suítes / 1294 testes passaram após os mesmos patches | PASS neste recorte backend; não substitui o gate completo |
| Memória, retenção, lifecycle e inventários de rotas | 8 suítes / 167 testes passaram com retenção v18 | Histórico da entrega D; E usa v19 |
| Memória, PostgreSQL real | 4/4 passaram: isolamento, compartilhamento, exclusão/recibos e concorrência no limite | PASS no recorte da memória |
| Anexos, PostgreSQL real | 4/4 passaram: quota concorrente, escopo, FK composta e referências não reutilizadas após expurgo | PASS no recorte dos anexos |
| Anexos, custo, calibração e retenção | 4 suítes / 71 testes passaram, incluindo 14 testes de anexos | Histórico do recorte E; não substitui o gate final |
| Anexos, comportamento web | 2 arquivos / 9 testes passaram | PASS no recorte dos anexos |
| API completa | Primeira execução: 775 suítes passaram; 1 falhou em `build-identity` (11340/11341 testes) | Contrato corrigido e 18/18 testes focais passaram; gate final pendente |
| Typecheck API | PASS no recorte integrado conferido | Atualizar após última alteração |
| Isolamento de tenant e consultas | PASS; inventário conferido com 195 modelos, 103 relações críticas e 197 constraints | Atualizar se o schema mudar |
| TypeScript e lint finais dos arquivos web alterados | PASS após as correções de interrupção e reconexão | O gate verifica também o orçamento global de lint |
| Suíte web completa, build e orçamento do pacote | 552/557 inicialmente; cinco falhas corrigidas ou reexecutadas com permissões de rede. Build e TypeScript passaram no recorte anterior | Medição anterior: entrada 164,61/165 KiB; CSS 64,74/70 KiB. Revalidar árvore final |
| Navegador `/app/ai`, claro e escuro | Recorte anterior: seis larguras por tema; fluxo cartão → envio agrupado → salvar memória → histórico validado com dados sintéticos | Conferência final pendente após ajustes; não mede latência da API |
| Goldens, avaliação offline, linguagem científica, ajuda e contratos web | 37 goldens; 9/9 cenários offline; linguagem, deploy e cobertura estrutural de ajuda PASS | Sem alegação de qualidade ao vivo com base na avaliação determinística |
| Reconexão SSE e histórico literal | 24 testes frontend passaram após a revisão final; 27 testes backend e 28 testes de conversa com resposta de aproximadamente 45 mil caracteres passaram nos recortes anteriores | Interromper preserva a conversa; reconectar conserva claims válidas; retry mantém corpo e chave originais |
| Caddy | `Valid configuration`, Caddy 2.11.7 | PASS local |
| Citação de memória e disponibilidade de anexos | 3 regressões de memória e 5 de disponibilidade do transporte incluídas nas duas execuções finais de `src/core-ai`, ambas PASS | O gate completo permanece uma verificação independente |
| Anthropic smoke/eval e calibração `count_tokens` | Não executados: credencial publicada, ainda sem vínculo disponível nesta instância | Obrigatórios antes do merge conforme o documento |
| `gate:attest`, `gate:verify-attestation`, `gate:audit-main` | Tentativa integrada não concluiu; execução final pendente após correções | Sem atestado PASS de release |

As duas execuções com relógio futuro usaram Node `22.23.3`, pnpm `11.26.0`,
o runner unitário do repositório e `/tmp/sinapse-future-clock.cjs`, com
`FUTURE_NOW` em `2026-11-20T15:00:00Z` e `2027-06-01T15:00:00Z`.
Somente a data foi simulada; os temporizadores de espera continuaram reais.
Os ajustes finais de interface não fazem parte dessas suítes backend.

O Caddy foi validado com a imagem `caddy:2-alpine`, digest
`sha256:d8542f48d34a9cf4e4c11a478865229840e87e4c96ea3f439101f31a5d35f75f`,
montando somente o Caddyfile em leitura e usando `--network none`. O
comando executado no container foi
`caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile`, com
upstream local ilustrativo. Nenhum servidor de produção foi iniciado.

## Entrega por PR e aceite pendente

As cinco projeções cumulativas estão preparadas em branches próprias,
sobre a base #436:

| Entrega | Branch preparada |
| --- | --- |
| A | `codex/sinapse-streaming` |
| B | `codex/sinapse-memoria-de-conversa` |
| C | `codex/sinapse-web-fetch-e-calculo` |
| D | `codex/sinapse-memoria-do-restaurante` |
| E | `codex/sinapse-anexos` |

A existência das branches não significa que os PRs estejam publicados ou
atestados. Cada projeção precisa dos próprios testes e da atualização com
a `main` quando as anteriores entrarem. Um atestado da árvore conjunta
não certifica árvores diferentes.

Antes de considerar a onda concluída para produção, faltam:

1. Fechar e registrar todos os testes integrados e o navegador nos dois
   temas, incluindo orçamento de entrada menor que 165 KiB.
2. Concluir o vínculo da credencial nesta instância e executar o smoke completo do dono,
   incluindo schemas rasos, extração, fallback e diagnósticos de cache;
   executar a avaliação de esforço e a calibração de mídia. Não registrar
   a chave em logs, commits ou descrições.
3. Medir latência e custo reais, confirmar citações de fetch e resolver o
   limite aproximado de conteúdo para PDFs da web antes de prometer um
   teto de consumo.
4. Publicar os cinco PRs preparados com árvore limpa e atestado PASS para
   cada resultado exato, conforme [CONTRIBUTING](../../../CONTRIBUTING.md).
5. Obter o OK explícito do dono em cada PR antes do merge. Para anexos,
   obter também a aprovação dos textos LGPD antes de ligar a flag.

Resultados de mocks e recortes locais não substituem o smoke real nem o
atestado de release. O vínculo da credencial e o fechamento do gate estão
registrados como pendências explícitas.
