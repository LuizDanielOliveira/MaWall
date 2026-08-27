-- O TETO DE VALOR DO LINK DEIXA DE SER R$ 500 DE FABRICA.
--
-- O QUE ERA, E POR QUE FOI ESCOLHIDO. `publicOrderMaxTotalCents` nascia em
-- 50000 (R$ 500) com esta justificativa na coluna: "um trote grande custa mais
-- caro ao restaurante do que muitos trotes pequenos". Era verdade, e o teto era
-- a unica defesa que existia contra um pedido anonimo enorme virar comida.
--
-- POR QUE O ARGUMENTO ENFRAQUECEU, e enfraqueceu por causa de uma mudanca desta
-- mesma semana. Com `publicOrderPaymentFirst` nascendo LIGADO, o pedido pago
-- online NAO CHEGA A COZINHA antes de o dinheiro entrar. Um trote de R$ 5.000
-- por Pix ou cartao agora custa exatamente o que custa um trote de R$ 5: nada.
-- A defesa deixou de ser o teto e passou a ser a retencao, que e uma defesa
-- melhor — ela nao precisa adivinhar qual valor e "grande demais".
--
-- E O DONO PEDIU: "nao tem que ter limite de valor, precisa passar qualquer
-- valor". Um restaurante que fecha uma encomenda de festa pelo link nao pode
-- ouvir "pedido acima do limite da loja" por causa de um numero que ninguem
-- escolheu.
--
-- O TETO NAO SOME, e isso e deliberado. Ele passa a valer 10000000 centavos —
-- R$ 100.000, que e `MAX_PUBLIC_ORDER_CENTS` em `packages/money-core`, o teto
-- da plataforma inteira e o mesmo que o painel ja aceitava como maximo. A
-- coluna continua existindo para o lojista que QUER limitar (e o campo segue
-- no painel), e continua sendo o guarda contra estouro aritmetico que
-- `money-core` exige. O que muda e o padrao: de "R$ 500 salvo decisao em
-- contrario" para "o que a plataforma aguenta, salvo decisao em contrario".
--
-- O QUE ISTO NAO ALCANCA: pedido pago NA PORTA. Ali nao ha retencao — dinheiro
-- e cartao na maquininha so acontecem na entrega —, entao o risco de trote
-- grande e o mesmo de sempre. O lojista que aceita entrega em dinheiro e quer
-- se proteger baixa o teto no painel, agora como escolha explicita e nao como
-- padrao herdado.
ALTER TABLE "BranchSettings"
  ALTER COLUMN "publicOrderMaxTotalCents" SET DEFAULT 10000000;

-- ---------------------------------------------------------------------------
-- E AS FILIAIS QUE JA EXISTEM.
-- ---------------------------------------------------------------------------
--
-- So alcanca quem esta EXATAMENTE no valor antigo de fabrica. Quem digitou um
-- teto proprio — qualquer numero diferente de 50000 — fez uma escolha, e essa
-- escolha nao e nossa para desfazer.
--
-- A ambiguidade de sempre fica registrada: nao da para distinguir "nunca abri
-- essa tela" de "abri e digitei 500 de proposito". Aceitavel porque 50000 e o
-- padrao de fabrica desde o primeiro dia e digitar exatamente o padrao e um
-- ato sem efeito — quem quis limitar quase certamente escolheu outro numero.
UPDATE "BranchSettings"
   SET "publicOrderMaxTotalCents" = 10000000
 WHERE "publicOrderMaxTotalCents" = 50000;
