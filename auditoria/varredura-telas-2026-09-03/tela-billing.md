# /app/billing — Contas e fechamento de comanda

Auditada por mim, no laço principal, em 03/09/2026 (os agentes morreram de 529).

## Arquivos lidos

- `apps/web/src/components/billing/BillingCenter.tsx` (535)
- `apps/web/src/components/billing/billing.utils.ts`
- `apps/web/src/components/billing/BillingMetrics.tsx`
- `apps/web/src/components/billing/BillSplitPanel.tsx` (336)
- `services/api/src/bills/bills.service.ts` (divisão e alocação de centavos)
- `services/api/src/bills/dto/bill-query.dto.ts`

## Veredito

A matemática do dinheiro está certa e bem feita — a alocação de centavos usa
método do maior resto, sem centavo perdido nem inventado, e a divisão mora no
servidor, não no cliente. O problema desta tela não é cálculo: é **escopo**. O
número "Em aberto", que é o que o dono lê para saber quanto lhe devem,
sistematicamente mostra menos do que a realidade, e nada na tela avisa.

## Achados

### "Em aberto" mostra menos dinheiro do que o cliente deve
- tipo: bug
- gravidade: serio
- onde: `BillingMetrics.tsx:36-44` · `BillingCenter.tsx:29` (período padrão) · `BillingCenter.tsx:107-116` (`limit: 200`) · `billing.utils.ts:126-140`
- o que acontece: o período padrão é `today`. A consulta de métricas pede só
  o que caiu na janela do dia, com teto de 200 contas (`@Max(200)` no DTO). O
  `BillingMetrics` então soma o restante das contas `OPEN`,
  `PAYMENT_REQUESTED` e `PARTIALLY_PAID` **dessa lista**. Uma comanda aberta
  anteontem e ainda não paga não está na janela — então não entra na soma. O
  dono lê "Em aberto R$ 340,00" e o valor real devido é maior, sem nenhuma
  marca na tela dizendo que a conta é do dia.
- sugestão: "Em aberto" é um saldo, não um recorte de período — ele precisa vir
  de uma consulta própria sem janela e sem teto (uma soma no servidor), ou o
  rótulo precisa dizer "em aberto hoje". Hoje ele afirma mais do que mediu.

### Três definições de "hoje" no mesmo produto, e nenhuma delas é o turno
- tipo: bug
- gravidade: serio
- onde: `billing.utils.ts:129` · `BillingMetrics.tsx:7-8` · `CashCenter.tsx` (conta por `shift.openedAt`)
- o que acontece: o faturamento define o dia com `setHours(0,0,0,0)` no fuso do
  APARELHO, em dois lugares independentes que repetem a mesma fórmula. O caixa
  conta pela janela do turno (`openedAt` → `closedAt`). Num restaurante que
  fecha depois da meia-noite, uma venda de 1h da manhã pertence ao turno que
  abriu às 18h de ontem, mas o faturamento a joga no dia novo. As duas telas
  reportam dinheiro diferente para as mesmas vendas, cada uma correta pela sua
  própria definição, e nenhuma diz qual usa. Somando o fuso do aparelho: dois
  operadores no mesmo turno, com tablets em fusos diferentes, veem "hoje"
  diferente.
- sugestão: uma definição só, vinda do servidor e ancorada no turno (ou no dia
  comercial da filial, se existir), e o rótulo dizendo qual é.

### Erro do servidor chega cru na tela do operador
- tipo: estado-faltando
- gravidade: menor
- onde: `billing.utils.ts:265-290`
- o que acontece: `getBillErrorMessage` decide o que mostrar procurando
  substring em português na mensagem do servidor (`producao`, `maior que o
  valor restante`, `ja fechada`...). Se nenhuma casar, ele devolve
  `return message` — a mensagem técnica do backend, direto na tela de quem está
  fechando uma conta. Qualquer mudança de texto no servidor faz o caminho cair
  no cru, sem aviso.
- sugestão: o servidor devolver `code` tipado e a tela mapear por código.
  Curiosidade que vale registrar: `apps/web/src/lib/auth-error-message.js`
  NUNCA lê a mensagem remota, por política escrita. São duas políticas opostas
  para o mesmo problema, no mesmo produto.

### Pagamento acima do total ficaria invisível
- tipo: melhoria
- gravidade: melhoria
- onde: `billing.utils.ts:64-66`
- o que acontece: `getRemainingCents` é `Math.max(0, total - pago)`. O servidor
  recusa pagamento maior que o restante, então na prática não acontece — mas se
  acontecer por outro caminho (estorno mal aplicado, correção manual no banco),
  o excesso não aparece em lugar nenhum: o restante vira zero e pronto.
- sugestão: quando `pago > total`, mostrar a diferença como "a devolver" em vez
  de zerar.

## O que está certo e merece registro

- `allocateCents` (`bills.service.ts:2915-2942`): floor mais distribuição do
  resto por parte fracionária decrescente, empate resolvido por índice. R$10,00
  em três partes dá 334/333/333 — soma exata, resultado determinístico.
- A divisão mora no servidor; o cliente só escolhe modo e quantidade. É o lado
  certo da fronteira para dinheiro.
- `paymentMethodKey` cobre os 11 métodos do enum — ao contrário da Visão geral,
  que usa 7 e por isso esconde três do faturamento.

## Não consegui

- Não medi a tela em navegador (o gate de navegador derruba esta máquina, e é
  regra da varredura não rodar).
- Não confirmei o comportamento com mais de 200 contas num dia; o teto está no
  DTO, o efeito é dedutível, mas não foi observado rodando.
