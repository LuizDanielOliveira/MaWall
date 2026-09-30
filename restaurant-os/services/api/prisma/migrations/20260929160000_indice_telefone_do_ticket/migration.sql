-- LOJA APP V5 — O INDICE POR TELEFONE DO TICKET (29/09/2026, §3.1, pasta 7 de 7).
--
-- Migration de UM proposito, fora de transacao: o PostgreSQL exige que
-- CREATE INDEX CONCURRENTLY rode fora de qualquer bloco de transacao, e por
-- isso esta pasta NAO tem BEGIN/COMMIT (o mesmo precedente de
-- 20260714003100_ai_insight_state_unique_index e das quatro irmas dela).
--
-- POR QUE CONCURRENTLY: `PublicOrderTicket` e a tabela QUENTE do link publico
-- (todo pedido, toda cotacao paga, todo poll de acompanhamento). Um CREATE
-- INDEX comum segura as escritas pelo tempo da construcao; CONCURRENTLY deixa
-- a loja vendendo enquanto o indice nasce. O timeout de 15 min e o do
-- precedente: o indice e pequeno, mas o CONCURRENTLY espera transacoes em voo.
--
-- PARA QUE SERVE: `Coupon.firstOrderOnly` ("so vale se este telefone nunca
-- teve pedido aceito nesta filial") e o historico por telefone do visitante
-- sem conta. Sem o indice cada cotacao com cupom varreria os tickets da filial.
--
-- Rollback derivado: DROP INDEX. Nenhuma linha muda.
SET lock_timeout = '5s';
SET statement_timeout = '15min';

CREATE INDEX CONCURRENTLY
  "PublicOrderTicket_tenantId_branchId_customerPhone_status_idx"
  ON "PublicOrderTicket"("tenantId", "branchId", "customerPhone", "status");

-- Sem transacao nao existe SET LOCAL: os dois SET acima ficam na SESSAO do
-- `migrate deploy`, e uma pasta seguinte no mesmo run que nao fizer o proprio
-- SET LOCAL herdaria 15 min/5 s. RESET devolve os padroes do servidor.
RESET statement_timeout;
RESET lock_timeout;
