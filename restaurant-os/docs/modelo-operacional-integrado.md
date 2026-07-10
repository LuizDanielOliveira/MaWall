# Restaurant OS — modelo operacional integrado

> Versão de referência: 10/07/2026. Este documento separa a regra-alvo do que já está implementado, para impedir que uma tela “pareça pronta” sem fechar o ciclo operacional.

## 1. Princípio central

O Restaurant OS não é um conjunto de módulos isolados. É um fluxo único:

**demanda → pedido → produção → atendimento/logística → pagamento → caixa → indicadores → aprendizado da Sinapse**.

Cada fato deve nascer uma vez e ser reutilizado. Entrega não pode manter uma cópia paralela do pedido; relatório não pode calcular uma venda que o caixa não reconhece; a IA não pode recomendar algo sem evidência e sem observar o desfecho.

### Invariantes globais

1. Todo registro operacional pertence a um `tenantId` e, quando aplicável, a um `branchId`.
2. Nenhuma consulta ou mutação atravessa tenant ou filial.
3. Toda venda tem exatamente um canal de origem: `DINE_IN`, `COUNTER`, `TAKEAWAY` ou `DELIVERY`.
4. Mesa é contexto de atendimento, não requisito universal de um pedido.
5. Um item vendido tem preço congelado, produto identificado e estado de produção rastreável.
6. Um pedido enviado gera os tickets das praças corretas e baixa estoque no momento configurado.
7. Todo valor recebido referencia uma conta/venda, um método e o caixa aberto quando a filial exigir.
8. Operações críticas são idempotentes, auditadas e emitidas em tempo real.
9. A IA só age sobre evidência recuperável, passa pelo guard de regras e registra ação e desfecho.
10. Dados anômalos reduzem confiança; nunca devem ser tratados como verdade silenciosamente.

## 2. Atores e acesso

| Ator | Objetivo | Limites obrigatórios |
| --- | --- | --- |
| Plataforma | criar e administrar contas/tenants | não opera a filial por padrão; impersonação auditada |
| Proprietário/administrador | configuração, pessoas, indicadores e IA | ações financeiras e de acesso sempre auditadas |
| Gerente | supervisionar operação e exceções | autonomia conforme permissões da filial |
| Garçom | mesa, cliente e pedido de salão | apenas mesas/sessões da filial ativa |
| Produção | iniciar, aprontar e entregar tickets | sem acesso a preço, caixa ou dados desnecessários |
| Caixa | solicitar, receber, conferir e fechar | caixa aberto e idempotência em pagamentos |
| Expedição/entregador | separar, atribuir, despachar e concluir | só dados necessários à rota e ao cliente |
| Sinapse | perceber, sugerir, agir e aprender | guard, escada de autonomia, auditoria e rollback |

O login deve comunicar contexto operacional, usar controles nativos acessíveis, expor erros sem apagar credenciais, respeitar gerenciadores de senha e abrir somente as ferramentas autorizadas para o perfil.

## 3. Planos comerciais da plataforma

### Diagnóstico

Não existe atualmente um agregado de assinatura/plano no domínio. Permissões controlam pessoas, mas não há contrato comercial controlando recursos, limites, trial, inadimplência ou upgrade. Isso permite divergência entre o que foi vendido e o que a conta usa.

### Regra-alvo

Criar `Subscription` com:

- plano, status (`TRIAL`, `ACTIVE`, `PAST_DUE`, `SUSPENDED`, `CANCELLED`), início, renovação e carência;
- limites por filial, usuário, praça, armazenamento e volume de IA;
- recursos por capacidade, nunca por botão visual: delivery, Cérebro, autopilot, relatórios avançados, API e multi-filial;
- uso medido e histórico de mudanças;
- downgrade seguro: dados preservados, criação bloqueada acima do limite, leitura mantida;
- suspensão gradual: aviso → bloqueio de configuração → modo somente leitura; nunca interromper produção já em andamento;
- super-admin com override temporário, motivo e auditoria.

O frontend apenas explica o limite. A API é a autoridade que aplica `entitlement + permission + tenant status`.

## 4. Entrada omnicanal de pedidos

### Regra comum

`Order` é o agregado comercial comum. O canal muda o fulfillment, não a verdade do item, da produção ou do estoque.

| Canal | Identidade obrigatória | Contexto | Destino após produção |
| --- | --- | --- | --- |
| Mesa | sessão aberta e mesa | `tableSessionId` | entrega à mesa e conta da sessão |
| Balcão | código sequencial | cliente opcional | chamada/entrega no balcão |
| Retirada | código + nome do cliente | telefone e horário recomendados | prateleira/expedição de retirada |
| Entrega | código + cliente + endereço válido | cotação, zona e taxa | expedição, entregador e rota |

### Validações na entrada

- Entre 1 e 50 linhas; quantidade entre 1 e 100.
- Produto ativo, disponível e pertencente à filial.
- Categoria e praça ativas.
- Produto comum exige praça; serviço pode concluir sem produção.
- Grupos de modificadores obrigatórios devem ser preenchidos antes do envio.
- Se `blockSaleWithoutStock` estiver ativo, receita insuficiente bloqueia a venda.
- Preço é lido no servidor e congelado no item; o cliente não informa valores.
- Taxa de entrega vem da zona/cotação do servidor.
- Criação, itens e envio ocorrem na mesma transação.

### Estado do pedido

```text
DRAFT → SENT/IN_PREPARATION → PARTIALLY_READY → READY → DELIVERED
   └────────────────────────────────────────────────────→ CANCELLED
```

- Mesa pode usar `DRAFT` como comanda antes do envio.
- Balcão, retirada e entrega são criados e enviados atomicamente.
- `PARTIALLY_READY` existe quando parte das linhas está pronta/entregue.
- Pedido só fica `DELIVERED` quando todos os itens ativos foram entregues.
- Cancelamento após produção depende da política da filial e nunca apaga histórico.

### Situação implementada

- `OrderChannel`, pedido sem mesa, códigos, cliente e totais foram adicionados.
- Balcão/retirada usam `POST /orders/direct`.
- Entrega cria `Order` e `DeliveryOrder` vinculados na mesma transação.
- Todos os canais geram praça, tickets, estoque, eventos, outbox, auditoria e realtime.
- Central e produção mostram canal/código em vez de “Sem mesa”.

## 5. Produção e expedição

1. Itens são agrupados por `kitchenStationId`; cada praça recebe seu ticket.
2. O cronômetro parte do `startedAt` e usa o maior tempo de preparo relevante.
3. A fila é determinística: prazo, espera, quantidade, prioridade e breach são explicáveis.
4. Marcar um item pronto atualiza item, ticket, pedido, prazo e realtime na mesma operação lógica.
5. Efeitos de mesa — status, histórico da mesa e conta da sessão — só ocorrem em `DINE_IN`.
6. Balcão/retirada/entrega progridem sem sessão falsa.
7. Produção nunca inventa destino: mostra Mesa, Balcão, Retirada ou Entrega e o código comercial.

### Expedição-alvo

Adicionar uma fila única de fulfillment após `READY`:

- mesa: “levar à mesa”;
- balcão: “chamar código”;
- retirada: “embalado / aguardando cliente / retirado”;
- entrega: “embalado / atribuído / despachado / entregue”.

O ticket de produção e o status logístico são relacionados, mas não equivalentes: comida pronta não significa entrega concluída.

## 6. Delivery

### Estados

```text
PENDING → ASSIGNED → DISPATCHED → DELIVERED
    └───────────────→ CANCELLED
```

- Endereço é geocodificado e validado contra raio/zona.
- Taxa e distância são persistidas como snapshot da cotação.
- Atribuição considera capacidade do entregador, proximidade, pedidos já ativos e promessa.
- Otimização registra sequência, distância, duração, fonte e geometria.
- `DISPATCHED` exige entregador; `DELIVERED` exige despacho prévio, salvo override gerencial auditado.
- Atraso é calculado contra `deadlineAt`, não contra um número solto na tela.
- A Sinapse pode sugerir agrupamento; despacho autônomo requer alto mérito e política explícita.

## 7. Conta, pagamento e caixa

### Falha estrutural ainda aberta — P0

`Bill.tableSessionId` ainda é obrigatório. Assim, os novos canais já produzem e movimentam estoque, mas não fecham o ciclo financeiro no mesmo agregado de conta. Até a generalização abaixo, totais de canais sem mesa não devem ser anunciados como faturamento conciliado.

### Regra-alvo

Generalizar `Bill` para ter exatamente uma origem:

- `tableSessionId` para mesa; ou
- `orderId` para balcão, retirada e entrega.

Adicionar `channel`, relação com pedido e constraint de exclusividade. A conta direta nasce `PAYMENT_REQUESTED`; a conta de mesa continua `OPEN` até solicitação.

Itens da conta são snapshots das linhas. Taxa de entrega vira item financeiro separado. Taxa de serviço só se aplica aos canais configurados; por padrão, apenas mesa.

### Pagamento

- Métodos: dinheiro, crédito, débito, Pix externo, voucher, cortesia e pendente.
- Pagamento é idempotente por chave de requisição.
- Valor maior/parcial segue configuração da filial.
- Cortesia exige permissão e motivo quando configurado.
- Caixa aberto é obrigatório quando a filial exigir.
- `paidCents` é soma dos registros válidos; `PAID` quando cobre o total; `CLOSED` só após conferência.
- Delivery pode usar pagamento antecipado, na entrega ou pendente, mas a modalidade é explícita.

### Reconciliação

Relatórios de venda usam contas fechadas. Relatórios de recebimento usam pagamentos. A diferença entre ambos é exibida, nunca mascarada. Caixa compara esperado, contado, sangrias, entradas e saídas.

## 8. Estoque, receita e compras

- Receita define consumo por unidade vendida.
- Momento de baixa é uma política única: envio, item pronto ou conta fechada.
- Idempotência impede dupla baixa entre canais e reprocessamentos.
- Cancelamento só estorna o que foi efetivamente consumido e permitido pela política.
- Estoque atual, mínimo, cobertura em dias e desperdício alimentam alertas e Sinapse.
- Sugestão de compra informa evidência: consumo, cobertura, quantidade, custo e fornecedor.
- Recebimento de compra atualiza custo e saldo com auditoria; não reescreve custos históricos.

## 9. Salão, reservas, espera e CRM

- Mesa física tem estado; atendimento é `TableSession`.
- Uma mesa possui no máximo uma sessão ativa.
- Sessão aberta cria conta de mesa; sessão não fecha com conta pendente.
- Transferência move contexto sem duplicar pedidos ou pagamentos.
- Reserva bloqueia capacidade no intervalo configurado e sugere mesa compatível.
- Fila de espera registra chegada, promessa, chamada, assento, cancelamento e no-show.
- Cliente é opcional no salão e recomendado na retirada; obrigatório na entrega.
- Preferências e histórico só derivam de fatos da filial e respeitam acesso mínimo.

## 10. Relatórios e dashboard

Dashboard operacional deve responder “o que exige ação agora”, não apenas exibir números.

Ordem recomendada:

1. riscos de integridade e operação;
2. produção e fulfillment atrasados;
3. contas/pagamentos pendentes;
4. capacidade do salão e próximas reservas;
5. estoque crítico;
6. impacto e recomendações da Sinapse.

Todo indicador precisa de definição, período, fonte, atualização e drill-down. Métricas financeiras só incluem o canal quando o ciclo de conta/pagamento estiver conciliado.

## 11. Sinapse: IA visível, útil e segura

### Pipeline obrigatório

```text
eventos reais → evidência → agentes especializados → estratégia
→ guard de regras → sugestão/ação → auditor → desfecho → memória
```

### O que a interface deve mostrar

- entrada usada: eventos, janela e entidades;
- motor: regras, modelo ou combinação;
- hipótese/recomendação e confiança;
- guard aplicado e bloqueios;
- ação proposta/executada, ator e reversibilidade;
- resultado observado no mundo real;
- impacto em tempo, receita protegida ou risco;
- aprendizado: aceito, rejeitado, resolveu sozinho ou falhou.

O Cérebro imersivo é uma visualização do organismo, não uma prova isolada de IA. O console agora explicita **Entrada → Decisão → Saída**. Em telas pequenas, rótulos 3D sobrepostos são removidos e o raciocínio auditável permanece legível.

### Escada de autonomia

`OBSERVE → SUGGEST → ASSIST → CONFIRM → AUTONOMOUS`.

Cada ação sobe por mérito medido e pode regredir. Dinheiro, acesso, cancelamento, despacho e alteração de preço possuem teto de autonomia próprio. Falta de evidência, anomalia ou queda de acerto bloqueia execução.

## 12. UX, responsividade e acessibilidade

- Fluxos começam pela intenção do usuário, não pelo nome da tabela no banco.
- A ação “Novo pedido” pergunta o canal e explica o efeito operacional.
- Mobile usa alvos de toque mínimos, rodapé de ação estável e modais em formato de sheet.
- Foco visível, labels reais, nomes acessíveis, `aria-live` para resultado e `role=alert` para erro.
- Teclado, leitor de tela, `prefers-reduced-motion` e `forced-colors` são requisitos de aceite.
- Cores nunca são a única indicação de estado.
- Login informa contexto, Caps Lock, carregamento e proteção sem jargão vazio.
- Telas densas priorizam ação; detalhes e explicações ficam progressivamente disponíveis.

## 13. Observabilidade e consistência

- Evento de domínio e outbox nascem na mesma transação da mudança.
- Realtime é notificação; a API/consulta continua sendo a verdade.
- Projeções são reconstruíveis e possuem verificação contra o CRUD.
- Deadlines possuem abertura, breach e resolução explícitos.
- Logs carregam tenant, filial, entidade, correlação, latência e resultado, sem segredo.
- Auditoria registra antes/depois, usuário, origem, motivo e metadata relevante.
- Health verifica banco, filas/projeções e dependências críticas.

## 14. Sequência de entrega

### P0 — fechar a verdade comercial

1. Generalizar `Bill` para mesa ou pedido direto.
2. Criar conta e itens financeiros junto com pedido direto/delivery.
3. Expor pagamento/fechamento por canal e ajustar caixa/documentos.
4. Incluir todos os canais na reconciliação e relatórios.
5. Adicionar testes de contrato cobrindo pedido → produção → pagamento → relatório.

### P1 — fulfillment completo

1. Fila de expedição por canal.
2. Estados de embalagem, aguardando, chamado, retirado e despacho.
3. Promessa/ETA e alertas unificados.
4. Compositor de modificadores reutilizado no pedido direto.

### P1 — planos da plataforma

1. Subscription, entitlements, limites e uso.
2. Estados de trial/inadimplência/suspensão.
3. Administração e comunicação de upgrade/downgrade.

### P2 — inteligência avançada

1. Evidência de canais no council e forecast.
2. Mérito separado por ação e canal.
3. Avaliação causal com grupos e contexto suficientes.
4. Orçamento/custo de modelo e fallback operacional explícito.

## 15. Critérios de aceite sistêmicos

Um canal só é considerado pronto quando um cenário automatizado comprovar:

1. criação com preço confiável;
2. geração correta das praças;
3. baixa de estoque única;
4. progressão até fulfillment;
5. conta e pagamento conciliáveis;
6. aparição correta em caixa e relatório;
7. evento, projeção, realtime e auditoria consistentes;
8. evidência disponível para a Sinapse;
9. experiência funcional em 390 px, teclado e redução de movimento;
10. nenhuma regressão no fluxo de mesa.

Sem os dez itens, a funcionalidade é parcial e deve ser apresentada como tal.
