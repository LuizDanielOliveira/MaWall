# QR individual de mesa — rodada 4

Checkout: `C:\Users\Luiz\Documents\GitHub\MaWall`, branch `feat/loja-app-v5`, base `faa96e7b6be95e2564a6faa5773dfeb48b75cae5`. Nenhuma mudança em produção, Git, cobranças ou trilhos financeiros por este agente.

## Fluxo que já existe e foi verificado

1. `TableQrAdminService.issue` emite um token aleatório para a mesa da filial autenticada. O banco e a auditoria guardam SHA256. A resposta de emissão contém o token uma vez; uma nova emissão invalida a impressão antiga. A lista mostra o estado de cada mesa, sem recuperar o segredo.
2. A impressão usa `/pedir/<slug>#mesa=<token>`. O aplicativo remove o fragmento antes da navegação e mantém apenas uma cápsula de aba por até quatro horas. Ler o QR seleciona automaticamente a modalidade mesa.
3. A API resolve o token na filial do slug e devolve o rótulo e a identidade opaca da sessão aberta. Nenhum `tableId` digitado pode redirecionar um pedido. A mesa precisa ter atendimento aberto pelo salão/garçom.
4. O envio persiste a mesa, sessão e hash do QR no ticket. O servidor revalida sob a hierarquia Bill → Table. Sessão encerrada, contexto de outra mesa ou QR rotacionado são recusados sem desviar o pedido para outro atendimento.
5. O aceite humano usa `OrdersService.createSentForSession`, o mesmo caminho interno do salão: comanda, itens da conta existente, estoque, total e status da mesa em uma transação. A identidade de sessão precisa continuar a mesma. O pedido não cria conta avulsa nem entra na sessão seguinte após fechar/reabrir.
6. O link do garçom usa `useSessionDetail` e `useBillBySession`, com as rotas canônicas de sessão/conta. Os pedidos do QR passam a fazer parte dessa mesma sessão após aceite. Eventos de pedido/mesa mantêm a atualização operacional.

O ticket é ligado à mesa imediatamente; o lançamento na conta/cozinha segue o aceite humano já adotado pelo produto. Mesa mantém pagamento presencial com o garçom e não aceita cupom sobre a conta compartilhada. Nenhuma cobrança online foi adicionada.

## Correções desta rodada

- Telefone da conta usado no checkout da mesa, apresentado formatado e somente leitura. Conta sem telefone completo não herda número salvo no aparelho. Nome é opcional para conta autenticada, com fallback explícito no pedido.
- Aviso de privacidade compacto com detalhes em diálogo. Nenhum checkbox obrigatório ou consentimento afirmativo fabricado.
- O journal TABLE descartava `privacyNoticePresentedVersion`, embora o tipo já permitisse esse campo. Agora ele é validado e preservado no retrato e envio; recibos antigos continuam aceitos e o segredo QR continua transitório.
- Novo teste PostgreSQL para duas mesas da mesma filial: QRs diferentes, contexto cruzado recusado antes da escrita, pedidos nas duas sessões/contas corretas, comanda própria e totais separados.

## Evidência e limites

Menu TABLE: **30/30 PASS**. API: **51/51 PASS** em quatro suítes. PostgreSQL descartável 18.6: **6/6 PASS**, 292 migrações aplicadas, cluster parado ao terminar. Menu typecheck passou. A função congelada `App.submit` é idêntica à base; recibo contém o hash.

Receitas: `table-menu-final2.log`, `table-api-unit-final.log`, `table-qr-postgres.log/json` e `table-final-receipt.json`.

A configuração de produção pertence ao executor principal: `PUBLIC_TABLE` nos serviços, opção de mesa da Design, impressão de cada mesa e validação autenticada. Scanner/celular físico e apresentação no salão/garçom em produção ainda não foram certificados nesta evidência local.
