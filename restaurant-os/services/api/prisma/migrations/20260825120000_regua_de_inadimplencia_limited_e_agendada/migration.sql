-- REGUA DE INADIMPLENCIA: os dois estados que faltavam, e a data que ninguem guardava.
--
-- A politica comercial aprovada em 25/08/2026 vai de D-7 a D+60 e precisa de dois
-- degraus que o enum nao tinha:
--
--   LIMITED (D+15)               bloqueia EXPANSAO administrativa — filial, usuario,
--                                integracao, upgrade — e a operacao continua INTEGRAL:
--                                PDV, caixa, mesas, pedidos, link publico, KDS,
--                                impressao, pagamentos e fiscal ja configurado.
--   SUSPENSION_SCHEDULED (D+25)  o restaurante recebeu data e hora. Operacao ainda
--                                integral; e um estado de AVISO, nao de corte.
--
-- Os dois sao estados VIVOS. Essa palavra decide tres coisas abaixo.

-- 1. OS VALORES. Aditivo e irreversivel: o PostgreSQL nao remove valor de enum, e
--    voltar exigiria recriar o tipo e reescrever toda coluna que o usa. Por isso
--    eles entram ANTES de qualquer escritor existir — o relogio do lifecycle nasce
--    desligado (`BILLING_LIFECYCLE_ENABLED=false`), entao nenhuma linha usa os
--    valores novos ate alguem ligar. E o que fecha a janela N-1 sem flag nova.
ALTER TYPE "SubscriptionStatus" ADD VALUE IF NOT EXISTS 'LIMITED';
ALTER TYPE "SubscriptionStatus" ADD VALUE IF NOT EXISTS 'SUSPENSION_SCHEDULED';
