# Sinapse nova: conta, internet com fonte e tela nova — 11/10/2026

## O que muda para quem usa

- **A Sinapse conversa como uma parceira de confiança.** Ela responde direto,
  com o número e a fonte, sugere o próximo passo e devolve até 3 perguntas de
  continuação, que a tela mostra como atalhos.
- **Ela conhece a conta.** A ferramenta `get_account` lê:
  - o restaurante: nome, unidade atual, quantas unidades, fuso, moeda e idioma;
  - quem pergunta: cargos, permissões e o que a pessoa pode confirmar;
  - o tamanho da operação: pratos, insumos, mesas, entregadores e clientes;
  - com permissão de tela:
    - plano e uso da Sinapse no período (`settings.manage`);
    - equipe por cargo e convites pendentes (`role.view` ou `user.view`);
    - integrações e Mercado Pago (`settings.view` ou `settings.manage`);
    - implantação (`settings.manage`).

  A seção sem permissão vai para `ocultas` e não vira zero. Nome, e-mail e
  identificador externo de pessoa nunca entram.
- **Pesquisa na web, com fonte.** Quando a pessoa liga "Pesquisar na web" na
  pergunta, a ferramenta `search_web` faz a busca do Claude (`web_search`) e
  devolve as páginas citadas, cada uma com o trecho literal. Cada chamada faz
  uma busca, e a pergunta inteira faz no máximo 3, contando as chamadas em
  paralelo. A Sinapse só afirma um número da internet que esteja num trecho;
  o resumo do pesquisador orienta, mas não é evidência. A resposta mostra a
  fonte numerada com o link da página.
- **Pensar mais a fundo.** Um botão no compositor dá mais esforço de
  raciocínio para a pergunta difícil.
- **Os passos ao vivo.** Enquanto responde, a tela mostra o que a Sinapse
  está fazendo de verdade: pensando, lendo o cardápio, pesquisando na web,
  escrevendo. Cada passo é uma chamada real, gravada na linha da pergunta
  (`metadata.progress`) e lida por `GET /assistant/chat/requests/:id/progress`
  (`report.view`), então qualquer réplica responde.
- **Tela nova da IA** (`/app/ai`): a conversa vira o centro da tela, com o
  orbe da Sinapse, saudação, compositor e no máximo 3 sugestões vindas das
  prioridades do turno. O Comando do turno continua inteiro na aba "Turno".
  A resposta numera as fontes, destaca só os números que têm fonte e, quando
  há ação preparada, mostra o cartão (itens, CMV, porções e as etapas ao
  executar); nada muda sem "Confirmar". O movimento para depois de 60 s sem
  uso, com a aba escondida, no modo leve e com movimento reduzido.

## Prazos e custo

- Pergunta com web ou "pensar mais a fundo" tem prazo de 55 s (as outras
  seguem no prazo normal). A concessão da pergunta acompanha esse prazo.
- Cada pesquisa na web tem prazo próprio de 25 s. A que passa dele é cortada
  (para de gastar) e vira aviso para a Sinapse, que responde com o que já tem;
  a pergunta não cai no modo de reserva por causa dela.
- Busca na web: US$ 10 a cada 1.000 buscas, além dos tokens. Na conta da
  cota, cada busca reserva o custo de 40 mil tokens de entrada e custa
  R$ 0,05; a reserva cobre as duas chamadas que uma pesquisa pode fazer (a
  primeira e a retomada de um turno pausado). O uso real
  (`server_tool_use.web_search_requests`) vai para a telemetria do provedor.
- O que a resposta leu da conta (plano, equipe, integrações, implantação e as
  contagens do cadastro) entra na pegada de permissões da conversa: quem
  receber a conversa compartilhada precisa das mesmas permissões para lê-la.

## Como desligar

- `AI_WEB_SEARCH=off` tira a pesquisa na web de todo mundo: a ferramenta some
  do chat e o botão "Pesquisar na web" não aparece.
- `AI_WEB_SEARCH_MAX_SEARCHES` (1 a 5, padrão 3) limita as buscas por pergunta.
- Sem provedor que pesquise (motor determinístico), a ferramenta não aparece.

## Dados e LGPD

A consulta que sai para a busca é escrita pelo modelo a partir de dados já
minimizados e passa pela redação de PII antes de sair; a região vai só como
país e fuso. O texto das páginas volta como dado de terceiros, nunca como
instrução. Registro em [suboperadores.md](../lgpd/suboperadores.md). O aviso
de 15 dias aos clientes é do dono.
