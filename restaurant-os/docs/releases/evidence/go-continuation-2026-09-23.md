# Continuação operacional e cadastro iFood — 23/09/2026

Este documento registra a preparação da branch `codex/go-operacao-20260923`,
base `f9e80fbe77dd9d130b3da9cb2f81cbfe31ba8e39`. As provas locais abaixo não
representam deploy desta branch nem promoção comercial. O manifesto mantém
`NO_GO` e `promotionEligible:false`. GitHub Actions permanece pendente por
decisão de orçamento; o plano Railway Hobby foi preservado.

## Cadastro que faltava no painel produtivo

O gate genérico de escrita escondia também o cadastro da conexão. Agora um
operador com `settings.view` e `settings.manage` acessa Nova conexão, edição e
verificação de acesso, sem abrir os hooks de operação, catálogo ou financeiro.
O segredo é selado no mecanismo existente; nenhuma credencial real foi
preenchida pela validação. Edição envia somente campos alterados; campo secreto
vazio preserva a credencial; falha de criação limpa o segredo da tela. Conexão
pausada pode voltar a rascunho explicitamente; desconectada permanece terminal.

A checagem de acesso produtiva autentica e verifica o merchant, sem polling ou
ACK. Operação exige a capacidade específica de Orders/Events e autorização
auditável por tenant, filial, conexão, identidade efetiva e revisão. A revisão
independente encontrou e corrigiu a perda de continuidade na renovação de
autorização vigente e o bloqueio indevido de comandos legados na homologação.
As instruções de ativação estão no
[runbook](../../integrations/ifood-orders-production-activation.md).

Verificação local do painel: build, TypeScript e lint passaram; 71 testes
focados passaram antes dos dois cenários adicionais de pausa/edição sem
alterações, e a suite final do cadastro passou 6/6. Conferência visual real
na prévia de tablet 768×1024, nos temas claro e escuro. O painel administrativo
mantém a fronteira existente que exige tablet/computador; isto não é prova de
checkout público em iPhone/Android físicos.

API: build passou. Gates de isolamento (164 modelos, 61 relações compostas e
117 constraints), escopo de consultas, registro das 707 specs e exposição de
segredos no frontend passaram. O inventário registra 351 queries históricas
sem tenantId explícito; o gate não encontrou novas, e não declarou esse débito
histórico inexistente. A suite do runtime iFood e sua revisão são adicionais
aos testes do painel.

## Avanços da auditoria

- [Histórico operacional](operational-storage-local-2026-09-23.md): checkpoint
  durável evita repetir registros idênticos e conserva mudanças/heartbeat.
  55 unitários, 14 cenários PostgreSQL e oito testes do gate passaram. Reduzir
  crescimento não libera espaço antigo. Remover o índice curto permanece uma
  proposta com regressão de retenção medida, sem DDL produtivo executado.
- [Migrations](migration-terminal-enum-review-2026-09-23.md): oito dos 28
  findings históricos foram encerrados com provas específicas; restam 20 em
  13 migrations. As duas novas migrations levam o candidato a 256. O
  [grant](migration-ifood-grant-review-2026-09-23.md) teve prova de rollback
  integral da migration e compatibilidade com o writer anterior; exceções
  vinculam instrução e arquivo SQL inteiro, sem reescrever SQL aplicado.
- [Financeiro](financial-recovery-local-2026-09-23.md): 23 cenários PostgreSQL
  passaram para replay, conciliação, Pix e chargeback. Provedores simulados;
  nenhuma nova compra, cobrança, devolução ou disputa externa foi executada.
- A leitura autenticada do watchdog da base f9e80fbe, encerrada às 05:24:33 UTC,
  encontrou oito estados saudáveis e identidades correspondentes após a
  tolerância. Nem todos os timestamps persistidos eram posteriores à
  tolerância; não há reconhecimento humano comprovado. O novo deploy exige
  sua própria observação.

## Pendências que não são resolvidas por salvar a conexão

A última leitura autenticada do iFood ainda mostrava **Em revisão**, embora
o relatório automático de Orders/Events tenha 60/60. Não há nesta frente
comprovação de autorização de merchant real, grant emitido ou pedido real
operado pelo novo runtime. Nenhuma disponibilidade de Catalog, Financial,
Shipping ou outros módulos foi inferida.

O GO continua dependendo de revisão das migrations restantes, evidência da
frota e recuperação completas no candidato final, espaço livre suficiente,
cenários financeiros externos restantes, aparelhos físicos e gates oficiais
de segurança/CI. As restaurações e o estorno real comprovados anteriormente
continuam válidos em seus próprios SHAs; não foram repetidos nem atribuídos
automaticamente a esta nova versão.
