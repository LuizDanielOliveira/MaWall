-- Homologacao iFood (Order): o pedido de cancelamento do CLIENTE
-- (CONSUMER_CANCELLATION_REQUESTED) precisa de resposta da loja —
-- POST /orders/{id}/acceptCancellation ou /denyCancellation. Comandos de
-- ciclo (REQUIRES_CONFIRMATION no diario): o 409 do parceiro e "ja decidido".
ALTER TYPE "ProviderCommandType" ADD VALUE 'ACCEPT_CONSUMER_CANCELLATION';
ALTER TYPE "ProviderCommandType" ADD VALUE 'DENY_CONSUMER_CANCELLATION';
