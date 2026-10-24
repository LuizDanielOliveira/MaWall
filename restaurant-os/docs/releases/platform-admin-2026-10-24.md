# Plataforma de administração — 24/10/2026

O console passa a organizar o trabalho em páginas próprias. Consultar uma conta
não abre mais um diálogo que concentra toda a administração. A lista usa o
resumo comercial calculado pelo servidor, sem uma consulta adicional por conta.

## Navegação

| Área                    | Destino e função                                                                      |
| ----------------------- | ------------------------------------------------------------------------------------- |
| Operação                | `/platform`: assuntos para revisar e cobertura das consultas                          |
| Clientes                | `/platform/clients`: busca, condição, ordenação e retorno ao contexto da lista        |
| Atividade               | `/platform/activity`: eventos observados nesta sessão; visualização 3D sob demanda    |
| Novo cliente            | `/platform/new`: dados, acesso inicial, revisão, resultado e recuperação da tentativa |
| Revisão de notificações | `/platform/review/outbox`: lote explícito, provas, confirmação e recibo               |
| Revisão da fila         | `/platform/review/queue`: amostra, grupos e inspeção de cada origem                   |

As dez páginas de cada cliente usam `/platform/tenants/:tenantId/:tab`:
`summary`, `people`, `plan`, `billing`, `onboarding`, `integrations`,
`data-health`, `ifood-orders`, `impact` e `account`. As oito rotas anteriores
continuam válidas. Endereços desconhecidos oferecem recuperação explícita.

## Comandos e consultas

- Uma consulta indisponível não vira uma contagem zero. Leitura anterior,
  atualização em curso, ausência confirmada e acesso negado têm apresentações
  distintas. Após uma recusa de acesso, uma falha transitória não restaura dados
  ocultados.
- Uma tentativa administrativa conserva alvo, corpo e chaves de idempotência.
  Resposta perdida ou recibo inválido mantém resultado incerto. Repetição é
  manual e usa a mesma tentativa; consultar o estado não substitui o recibo.
- Trocas de sessão, autorização e cliente isolam o contexto. Senhas e links de
  uso único não vão para armazenamento, cache de consultas ou URL. O identificador
  não secreto da implantação permite consultar o journal sem repetir uma criação.
- Revisões de plano, exceções, autorizações iFood e estado da conta apresentam
  consequências e confirmação. Autorização, MFA, auditoria e invariantes continuam
  no servidor. Retomar a conta não recria uma assinatura cancelada.
- O backend da fila informa que descarte e reencaminhamento administrativos não
  estão disponíveis enquanto o contrato transacional HTTP não estiver implementado.
  A interface permite inspeção e explica a indisponibilidade, sem sugerir um comando
  que seria recusado. Isso é separado da revisão controlada de notificações Outbox.
- O fluxo Outbox preserva a prévia, a aprovação do lote exato, MFA, provas por
  evento e recibo. Navegar entre páginas mantém a tentativa em memória. Nenhum
  comando administrativo é disparado para demonstrar o layout em produção.

## Verificação reproduzível

Os testes de componentes em `apps/web/src/lib/platform-*.test.mjs` cobrem
isolamento, erros de leitura, recuperação, confirmação e recibos. Os contratos
Outbox têm testes próprios. A integração PostgreSQL
`subscription-reactivation.integration.spec.ts` verifica a separação entre
estado da conta e acesso comercial em banco descartável.

`scripts/check-platform-admin-browser.mjs` abre o aplicativo compilado em
contextos sintéticos isolados. O ensaio completo contém 88 combinações de tema,
tamanho e cenário; a navegação percorre as 16 rotas, incluindo recarga. A rede
externa, WebSocket e service workers são bloqueados. O relatório registra SHA,
estado das fontes, hashes do artefato, rotas executadas e imagens. Não modifica
baselines nem demonstra operações em contas reais.

Nesse ensaio, o documento inicial é entregue pelo interceptador com os bytes
exatos de `dist/index.html`, sem reescrita, e tem hash próprio no relatório. Isso
evita injeções locais de software do host no HTML. Assets continuam servidos pelo
preview local e as APIs usam fixtures. O ensaio não comprova o transporte HTTP
do documento em produção; essa verificação pertence à conferência da publicação.

A matriz geral de navegador contém 269 casos por tema, 538 no total. Filtros
desconhecidos são recusados. As baselines de geometria são produzidas e verificadas
no ambiente Linux do repositório; um ensaio filtrado não substitui a matriz inteira.

Os resultados executados e o SHA efetivamente publicado devem ser consultados na
atestação do commit e na evidência da entrega. Este documento descreve o contrato,
não certifica sozinho build, publicação, navegador físico ou acessibilidade por
tecnologia assistiva.

## Limites preservados

A entrega não ativa emissão fiscal, tráfego iFood, impersonação ou concessões por
filial. Não homologa um provedor e não altera cobrança de infraestrutura. A
Plataforma permanece limitada aos tamanhos de tela suportados, a partir de 768 px.
Atividade é um recorte observado na sessão, não um histórico completo de auditoria
nem confirmação da saúde de todos os serviços.
