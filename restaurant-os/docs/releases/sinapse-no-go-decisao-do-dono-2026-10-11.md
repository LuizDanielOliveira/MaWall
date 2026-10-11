# A Sinapse nova sobe como está, antes do GO: decisão do dono (11/10/2026)

## A decisão

Em 11/10/2026 o dono decidiu, na sessão da nuvem, sobre a PR #430 (a Sinapse
nova: conhece a conta, pesquisa na web com fonte, mostra os passos ao vivo e
tem tela nova):

- **Quando:** "Antes, hoje". A Sinapse entra na `main` antes do GO W1, e as
  provas de produção são lidas com ela no ar.
- **A pesquisa na web:** "Ligada". `AI_WEB_SEARCH` fica `on` (ou ausente, que
  vale `on`). Cada pessoa liga a pesquisa por pergunta, com até 3 buscas por
  pergunta (`AI_WEB_SEARCH_MAX_SEARCHES`, padrão 3). Cada busca custa US$ 10
  a cada 1.000, além dos tokens.
- **Os achados da revisão:** "vou deixar como está a 430, vou subir como está,
  não com esses 10 ajustes". O código da Sinapse entra sem mudança, e os
  achados ficam para depois do GO.

O conteúdo entrou num commit só em cima da `main`, com os 61 arquivos
idênticos aos do topo `b4c92d47` da #430. A razão é a mesma da #431: a
atestação lê cada commit do intervalo.

## O que a revisão confirmou

A revisão foi feita na sessão da nuvem, só leitura, em 11/10/2026.

- **Testes:** 123 de 123 suítes e 1.340 testes de `core-ai`, `config` e
  `auth` passam.
- **Somente leitura intacta:** com `AI_MODE=read-only`, as ferramentas
  `prepare_*` saem da lista (`assistant-chat.service.ts`), uma segunda trava
  barra a execução, e as rotas de confirmar e cancelar exigem `AI_MODE`
  (`ai.controller.ts`). Nada na Sinapse nova escreve sem a confirmação
  humana, e em read-only nem a confirmação existe.
- **A pesquisa na web não vira ação.** O texto das páginas volta marcado como
  dado de terceiros. Só a primeira rodada tem ferramentas; a última é
  `toolChoice: 'none'`. O teto de buscas por pergunta é do servidor.
- **`get_account`:** só lê. Cada seção tem a própria permissão, toda consulta
  filtra o tenant, e nome, e-mail, telefone e id externo de pessoa nunca
  entram.
- **O progresso da pergunta:** `report.view`, preso a tenant, filial, pessoa e
  pedido.
- **O gate de navegador fora de `/app/ai`:** intacto. Só as 6 entradas de
  `/app/ai` por tema mudaram, e nenhum limiar mudou.

## O que fica aberto (risco residual `SINAPSE_AJUSTES_PENDENTES`)

São os dez achados que o dono deixou para depois. Os primeiros cinco podem
aparecer nas provas do GO.

1. **Teto diário com buscas em paralelo.** Até 3 `search_web` da mesma
   pergunta passam juntas pelo `CostGuard`, que confere antes de gravar. Cada
   falha grava a reserva cheia, e a conta pode passar do
   `AI_DAILY_COST_CAP_CENTS`. A prova `ia-claude-producao` reprova dia de
   conta acima do teto.
2. **Reserva alta por busca.** Pelo cálculo da revisão, a reserva é de 552
   centavos com o Opus 5.5, 288 com o Sonnet 5.5 e 18 com o Haiku 5.5, e é
   cobrada inteira em timeout. Com um teto baixo, a pesquisa nunca roda
   (`budget_exceeded`, que não é falha do canário). Com um teto alto, poucos
   timeouts esgotam o dia da conta.
3. **Pesquisa cortada vira `invalid_response`.** O corte em 25 s
   (`APIUserAbortError`) é gravado como resposta inválida, e o canário conta
   isso como falha do provedor.
4. **A consulta da pesquisa fica sem redação** no progresso da pergunta
   (`metadata.progress`), e o endpoint de progresso a devolve.
5. **A redação de PII é por regex:** e-mail, telefone, CPF/CNPJ, endereço e
   nome com rótulo. Um nome solto na pergunta chega ao provedor de busca da
   Anthropic. A documentação da Sinapse promete mais do que isso.
6. **Permissões do `get_account`:** a seção `integracoes` abre com
   `settings.view`, mas a tela exige `settings.manage`. A seção `equipe` abre
   com `role.view`. Nenhum dado pessoal está envolvido.
7. **Falta um teste** que prenda o filtro do endpoint de progresso.
8. **Pesquisa que falha sem necessidade:** um `pause_turn` com uma busca só, ou
   o teto de 3.000 tokens de saída, faz a pesquisa falhar e cobrar a reserva.
9. **Modelo:** confirmar que o `ANTHROPIC_DEFAULT_MODEL` de produção aceita
   `web_search_20260209`. Se não aceitar, toda pesquisa dá 400.
10. **Gate de navegador:**
    - a aba Turno de `/app/ai` saiu da varredura genérica de acessibilidade
      (contraste, nome acessível e alvo de toque);
    - não há prova de que as 12 entradas novas de baseline foram gravadas pela
      ferramenta oficial no container.

    O `release:verify` do GO roda essa matriz. Se `/app/ai` reprovar lá, a
    saída é regravar com `pnpm check:web:browser:rebaseline` no container,
    nunca afrouxar.

## O que o GO passou a medir

Os ajustes estão em `scripts/sessao-local-go.mjs` e
`scripts/lib/release-scope.mjs`. Nada disso republica a produção.

- **Contrato do registro de prompts:** a telemetria da Sinapse grava
  `webSearchRequests` em toda chamada. A chave entrou no contrato. Sem isso, a
  primeira resposta do Claude depois do deploy já reprovaria `ia-claude` (campo
  fora do contrato) por 30 dias.
- **O contrato vale nos dois sentidos.** Antes, o teste só conferia que cada
  chave do contrato existia na telemetria. Agora uma chave nova gravada pela
  telemetria sem entrar no contrato reprova no gate.
- **Canário:**
  - as chamadas de pesquisa (`promptVersion = 'web-research-v1'`) saem da
    contagem de conversas e do p95 do chat (24 s);
  - elas são medidas contra o prazo próprio, `WEB_RESEARCH_BUDGET_MS` = 25 s;
  - falhas, incidentes e custo continuam contando todas as chamadas.

  As constantes estão presas às da API por teste.

- **Variáveis:** a leitura da API passou a guardar `AI_WEB_SEARCH` e
  `AI_WEB_SEARCH_MAX_SEARCHES`. O validador recusa valor fora de on/off e mais
  de 3 buscas por pergunta com a pesquisa ligada.
- **As suítes da Sinapse** (`chat-web-research`, `account-read-model`,
  `assistant-chat.security`) entraram nas suítes do gate de
  `BLK-AI-CLAUDE-001`.

## O que o dono faz na janela do canário

O canário cobre os 7 dias antes da leitura `ia-claude`.

- **Conferir o teto.** O valor de `AI_DAILY_COST_CAP_CENTS` aparece na
  leitura. Ele precisa caber várias reservas de busca do modelo de produção.
- **Usar o chat de verdade,** pelo menos 10 conversas.
- **Usar a pesquisa na web e o "pensar mais a fundo" com moderação:**
  - toda pesquisa cortada conta como falha, e o canário aceita até 5%;
  - "pensar mais a fundo" não tem marca no registro e entra no p95 de 24 s do
    chat.
- **Se a leitura reprovar por um desses dois motivos,** a saída é repetir a
  leitura com uso normal, ou corrigir o achado 3 da lista acima. Afrouxar a
  medida não é saída.
