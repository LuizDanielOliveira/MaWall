-- O PEDIDO PAGO ONLINE SO CHEGA A LOJA DEPOIS QUE O DINHEIRO ENTRA — POR PADRAO.
--
-- POR QUE O DEFAULT MUDA, E POR QUE O ARGUMENTO ANTIGO CAIU.
--
-- A coluna nasceu em 26/08 com `DEFAULT false`, e o comentario dela dizia:
-- "NASCE DESLIGADO: ligar por default mudaria em silencio o comportamento de
-- toda loja que hoje aceita primeiro e cobra depois." O argumento e da familia
-- certa — nao se muda comportamento de loja alheia sem aviso — e mesmo assim
-- estava errado aqui, por duas razoes que so ficaram visiveis com o recurso no
-- ar.
--
-- A PRIMEIRA: nao existe "loja que hoje aceita primeiro e cobra depois" no
-- caminho que esta chave governa. Ela so alcanca pedido pago ONLINE pelo link
-- (Pix ou cartao), e esse trilho nasceu nesta mesma semana. O default `false`
-- nao estava preservando um habito de ninguem — estava entregando comida de
-- graca para quem clicasse em "Pix" e fechasse a aba.
--
-- A SEGUNDA: o dono pediu o oposto, duas vezes, com todas as letras. "precisa
-- pagar primeiro confirmar o pagamento para o pedido chegar" e, depois de ver
-- o pedido aparecer na loja antes de pagar, "e apenas para aparecer o pedido
-- quando o pagamento for devidamente pago". Um default que obriga cada filial
-- a descobrir uma tela para ligar a unica configuracao que o dono considera
-- obvia nao e prudencia: e a decisao errada com uma justificativa educada.
--
-- O QUE ESTA CHAVE NAO FAZ, e vale repetir porque a leitura apressada assusta:
-- ela NAO segura pedido pago na porta. `retidoAtePagar` e
-- `publicOrderPaymentFirst && pagaAntes`, e `pagaAntes` e exatamente
-- PIX_ONLINE ou CARD_ONLINE. Dinheiro, cartao na maquininha e Pix na entrega
-- continuam chegando a loja no instante do envio, como sempre chegaram —
-- segura-los seria esperar para sempre um pagamento que so acontece na entrega.
ALTER TABLE "BranchSettings" ALTER COLUMN "publicOrderPaymentFirst" SET DEFAULT true;

-- ---------------------------------------------------------------------------
-- E AS FILIAIS QUE JA EXISTEM.
-- ---------------------------------------------------------------------------
--
-- Mudar o default so alcanca linha NOVA, e a filial do dono ja existe — foi
-- nela que o pedido apareceu antes de pagar. Sem este UPDATE a correcao valeria
-- so para restaurantes que ainda nao foram cadastrados, que e o oposto do
-- pedido.
--
-- A AMBIGUIDADE EXISTE E FICA REGISTRADA: nao da para distinguir "nunca abri
-- essa tela" de "abri e desliguei de proposito". Ela e aceitavel aqui porque a
-- coluna tem UM DIA de vida, nasceu no valor de fabrica que este arquivo esta
-- corrigindo, e a tela que a expoe subiu junto — o conjunto de lojistas que
-- deliberadamente escolheram `false` neste intervalo e, com folga, vazio.
UPDATE "BranchSettings"
   SET "publicOrderPaymentFirst" = true
 WHERE "publicOrderPaymentFirst" = false;
