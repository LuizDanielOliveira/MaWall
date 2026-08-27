-- PAGAR PRIMEIRO, DEPOIS A LOJA VE O PEDIDO.
--
-- O QUE ESTAVA ERRADO. O pre-pagamento Pix ja funcionava de ponta a ponta —
-- o QR nascia, o provedor liquidava, o razao registrava —, mas o ticket ia
-- para a caixa de entrada NO MESMO INSTANTE em que era gravado. Com aceite
-- automatico ligado ele virava comanda, conta e baixa de estoque antes de
-- qualquer centavo entrar. O dono via "PEDIDO NOVO PELO LINK" e um botao de
-- aceitar; o cliente via "em preparo" com um QR que ele ainda nao tinha lido.
-- Um trote com Pix online custava exatamente o mesmo que um trote sem: comida
-- feita.
--
-- POR QUE UMA COLUNA DE INSTANTE E NAO UM VALOR NOVO DE `PublicOrderTicketStatus`.
-- Sao DUAS perguntas diferentes e juntar as duas num enum so faria uma delas
-- mentir. `status` responde "alguem da loja ja decidiu sobre este pedido?" —
-- e a resposta continua sendo NAO enquanto o cliente nao paga. A pergunta nova
-- e outra: "este pedido ja foi ENTREGUE a loja?". Um ticket retido e
-- `PENDING_REVIEW` e nao revisado; ele so nao esta na mesa de ninguem ainda.
--
-- E ha a razao operacional, que decidiu: acrescentar valor a um enum do Prisma
-- quebra o cliente N-1. Durante um deploy em ondas — que e o que esta
-- instalacao faz, com api e quatro workers — um processo antigo que lesse uma
-- linha com o valor novo morreria ao desserializar, e morreria na leitura de
-- QUALQUER ticket da mesma consulta. Uma coluna anulavel nova e invisivel para
-- o cliente antigo: ele nao a seleciona e nao a conhece.
--
-- O BACKFILL E O PONTO DA MIGRATION, e nao um detalhe. Sem ele todo ticket ja
-- existente ficaria com o instante nulo, e a fila do operador — que a partir
-- de agora exige o instante preenchido — amanheceria VAZIA numa loja que tem
-- pedidos esperando decisao. `createdAt` e o valor certo porque e a verdade
-- historica: ate hoje, o pedido chegava a loja no instante em que era gravado.
ALTER TABLE "PublicOrderTicket" ADD COLUMN "releasedToStoreAt" TIMESTAMP(3);

UPDATE "PublicOrderTicket" SET "releasedToStoreAt" = "createdAt" WHERE "releasedToStoreAt" IS NULL;

-- E SO AGORA O PADRAO, nesta ordem e nao na criacao da coluna.
--
-- Criar a coluna ja com padrao teria preenchido toda linha existente com o
-- INSTANTE DA MIGRATION, e nao com o instante em que aquele pedido de fato
-- chegou a loja. O historico passaria a dizer que os pedidos da semana passada
-- foram entregues a loja no dia do deploy — e a consulta acima, que corrige
-- isso, nao casaria linha nenhuma.
--
-- O PADRAO EXISTE PARA A COLUNA FALHAR PARA O LADO CERTO. Quem grava um ticket
-- sem mencionar este campo — um seed, uma fixture, uma rota futura — recebe
-- "ja chegou a loja", que e o comportamento de sempre. O contrario seria pior
-- de um jeito silencioso: o pedido nasceria retido, invisivel na fila, e
-- ninguem descobriria pelo sintoma. Reter e uma decisao EXPLICITA, e quem a
-- toma grava nulo de proposito.
ALTER TABLE "PublicOrderTicket" ALTER COLUMN "releasedToStoreAt" SET DEFAULT CURRENT_TIMESTAMP;

-- A fila le por (tenant, filial, status, criacao) e agora tambem exige o
-- instante preenchido. O indice existente continua servindo o prefixo; a
-- condicao nova e um filtro barato sobre um conjunto ja pequeno (a fila de uma
-- filial nao passa de dezenas de linhas), entao um indice novo custaria
-- escrita em todo pedido para poupar nada na leitura.

-- ---------------------------------------------------------------------------
-- AS QUATRO CHAVES DE POLITICA DA FILIAL.
-- ---------------------------------------------------------------------------
--
-- `publicOrderPaymentFirst` liga a retencao acima. NASCE DESLIGADA porque
-- ligar por default mudaria, em silencio e no dia do deploy, o comportamento de
-- toda loja que hoje aceita pedido e cobra depois — inclusive as que usam Pix
-- online como conveniencia e nao como exigencia.
ALTER TABLE "BranchSettings" ADD COLUMN "publicOrderPaymentFirst" BOOLEAN NOT NULL DEFAULT false;

-- AS TRES FORMAS DA PORTA GANHAM INTERRUPTOR — e nascem LIGADAS.
--
-- Isto contraria a regra da casa ("toda forma nasce desligada e e ligada por
-- politica da filial"), e contraria de proposito. Aquela regra existe para
-- formas NOVAS: uma loja nao pode passar a prometer vale-refeicao sem ter
-- combinado com a operadora. Estas tres NAO sao novas — elas sao o padrao do
-- delivery brasileiro e ja estao vendendo em toda filial que usa o link. Nascer
-- desligadas fecharia todas as lojas do sistema no `preDeployCommand`, e o
-- primeiro sintoma seria um cliente sem nenhuma forma de pagamento na tela.
--
-- Quem quer o link so-online desliga as tres e liga o Pix (e/ou o cartao). E
-- uma decisao de quem vende, tomada uma vez, no painel — nao um default nosso.
ALTER TABLE "BranchSettings" ADD COLUMN "publicOrderAcceptsCashOnDelivery" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "BranchSettings" ADD COLUMN "publicOrderAcceptsCardOnDelivery" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "BranchSettings" ADD COLUMN "publicOrderAcceptsPixOnDelivery" BOOLEAN NOT NULL DEFAULT true;
