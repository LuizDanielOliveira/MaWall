-- ACEITE AUTOMATICO NA ENTREGA, COMO OPCAO DA LOJA (pedido do dono em 22/11/2026: "bom seria como
-- opcao; pedidos em cartao, dinheiro, tudo na entrega poderia ter tambem").
--
-- O QUE E. Uma coluna nova em "BranchSettings", "publicOrderAutoAcceptDelivery", com tres niveis:
--   'OFF'          a entrega do link sempre espera alguem aceitar (como sempre foi);
--   'PAID_ONLINE'  aceita sozinho so a entrega ja paga pelo link (Pix ou cartao online);
--   'ALL'          aceita sozinho toda entrega, inclusive a que paga na porta.
--
-- So vale com o aceite automatico ligado ("publicOrderAutoAccept"). A retirada nao muda.
--
-- O QUE NAO FAZ. Nao muda nenhuma filial: toda linha nasce em 'OFF', que e o comportamento de
-- antes. Ate aqui o servidor recusava aceite automatico e entrega ligados juntos, entao nenhuma
-- filial com entrega tinha o automatico; quem quiser, escolhe o nivel no painel.
--
-- CUSTO. ADD COLUMN com DEFAULT constante e so catalogo no PostgreSQL 11+: nao reescreve a tabela.
ALTER TABLE "BranchSettings" ADD COLUMN "publicOrderAutoAcceptDelivery" TEXT NOT NULL DEFAULT 'OFF';
ALTER TABLE "BranchSettings" ADD CONSTRAINT "BranchSettings_publicOrderAutoAcceptDelivery_check"
  CHECK ("publicOrderAutoAcceptDelivery" IN ('OFF', 'PAID_ONLINE', 'ALL'));
