-- PIX E CARTAO NO LINK PASSAM A NASCER LIGADOS.
--
-- O QUE MUDA, E POR QUE ISSO E SEGURO AGORA E NAO ERA ANTES.
--
-- A regra da casa e "toda forma nasce desligada e e ligada por politica da
-- filial", e ela existe por um motivo concreto: uma loja nao pode prometer uma
-- forma de pagamento que nao tem como cumprir. Nascer ligado so e defensavel se
-- houver uma trava depois — alguma coisa que, na filial que NAO combinou nada
-- com o provedor, feche a forma sozinha.
--
-- Para o cartao essa trava sempre existiu: `resolveOnlineCardPolicy` exige
-- CONTA VINCULADA com chave publica e devolve `disabled` sem ela. Ligar a
-- coluna numa filial sem conta nao muda nada — o payload continua sem cartao.
--
-- Para o Pix ela NAO existia, e este e o ponto. O payload decidia com duas
-- entradas (capability e coluna) enquanto o cartao decidia com tres. A
-- assimetria ficava escondida atras do proprio default: como a coluna nascia
-- `DISABLED`, para uma loja anunciar Pix alguem tinha de liga-lo a mao, e quem
-- ligava normalmente acabara de vincular a conta. Mudar o default sem fechar
-- isso faria TODA filial do sistema anunciar "pague por Pix" — inclusive as que
-- nunca autorizaram o Mercado Pago —, e o cliente descobriria no fim da sacola
-- que nao ha QR nenhum.
--
-- A trava foi escrita junto (`online-pix-policy.ts`, consumindo o
-- `availableFor` que o registry ja oferecia e ninguem chamava). So por isso
-- estas duas linhas podem existir.
ALTER TABLE "BranchSettings" ALTER COLUMN "publicOrderOnlinePixMode" SET DEFAULT 'OFFERED';
ALTER TABLE "BranchSettings" ALTER COLUMN "publicOrderAcceptsOnlineCard" SET DEFAULT true;

-- ---------------------------------------------------------------------------
-- E AS FILIAIS QUE JA EXISTEM.
-- ---------------------------------------------------------------------------
--
-- Mudar o default so alcanca linha NOVA. Sem estas duas consultas, toda filial
-- ja cadastrada continuaria com Pix e cartao desligados, e a mudanca valeria
-- apenas para restaurantes que ainda nao existem — que e o oposto do pedido.
--
-- A CONDICAO E O CUIDADO: so alcanca quem esta EXATAMENTE no valor antigo de
-- fabrica. Quem ja escolheu `REQUIRED` mantem `REQUIRED`; quem ja tinha o
-- cartao ligado nao e tocado. O que nao da para distinguir e "nunca abri essa
-- tela" de "abri e desliguei de proposito" — e vale registrar que essa
-- ambiguidade existe. Ela e aceitavel aqui por duas razoes: o valor antigo era
-- o de fabrica desde sempre (entao a esmagadora maioria nunca foi tocada), e a
-- trava da conta vinculada garante que ligar a coluna numa filial sem provedor
-- nao muda absolutamente nada no que o cliente ve.
UPDATE "BranchSettings"
   SET "publicOrderOnlinePixMode" = 'OFFERED'
 WHERE "publicOrderOnlinePixMode" = 'DISABLED';

UPDATE "BranchSettings"
   SET "publicOrderAcceptsOnlineCard" = true
 WHERE "publicOrderAcceptsOnlineCard" = false;
