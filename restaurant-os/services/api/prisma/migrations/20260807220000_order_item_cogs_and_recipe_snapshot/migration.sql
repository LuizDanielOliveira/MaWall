-- CONGELAMENTO DE RECEITA, MOMENTO DA BAIXA E CUSTO NO ITEM DO PEDIDO.
--
-- Problema fechado aqui (P0-05 da auditoria, itens 8 e 9):
--
--   (9) A baixa de estoque lia "item.product.recipe" e
--       "BranchSettings.stockConsumptionTiming" VIVOS. Trocar a receita ou o
--       momento da baixa no meio do turno reescrevia o passado: um item JA
--       ENVIADO passava a baixar os ingredientes da receita NOVA -- ou, se o
--       timing mudasse de ON_ORDER_SENT para ON_BILL_CLOSED (ou vice-versa),
--       nunca baixava, porque o evento que ele ja atravessou nao volta.
--       Modificadores ja eram congelados ("OrderItemModifier.nameSnapshot");
--       receita e timing nao eram.
--
--   (8) O mesmo prato tinha TRES custos divergentes (media do movimento de
--       estoque, "Product"."costCents" manual e o custo derivado da receita),
--       dois deles no MESMO relatorio. "unitCostSnapshotCents" e o degrau mais
--       alto da precedencia unica implementada em src/costing/cogs.ts.
--
--       O QUE ISSO GARANTE: a mesma BASE DE CUSTO POR UNIDADE em todo ponto de
--       leitura. O que NAO garante: que a soma de products[].costCents seja
--       igual a overview.inventory.cmvCents -- os agregados seguem diferindo
--       por ESCOPO (products() recorta por "Bill"."closedAt" e so ve venda com
--       sessao de mesa; o CMV recorta por "StockMovement"."createdAt" e inclui
--       balcao e delivery) e por COBERTURA (prato sem receita nao gera
--       movimento nenhum). Provado em src/costing/cogs-authority.spec.ts.
--
--       "costSourceSnapshot" NUNCA grava 'RECIPE' com custo zero: receita cuja
--       lista de ingredientes ainda nao tem preco cai para 'MANUAL' ou
--       'UNKNOWN'. Como FROZEN e autoridade permanente, um zero gravado aqui
--       seria a verdade eterna daquela venda.
--
-- ADITIVA POR CONTRATO: cinco colunas NULAS, nenhum default de escrita,
-- nenhuma coluna removida. "Product"."costCents" continua existindo (marcado
-- como DEPRECIADO no schema) -- ele virou o ULTIMO degrau da precedencia, nao
-- uma fonte independente.
--
-- Item anterior a esta migracao tem os cinco campos NULL e continua lido pelo
-- caminho antigo (receita viva > custo manual). Nao ha backfill possivel e
-- honesto: ninguem sabe qual era a receita de ontem.
--
-- Prova: src/inventory/order-item-cost-snapshot.integration.spec.ts
-- (red -> green: envia, troca receita/timing, fecha a conta) e
-- src/costing/cogs-authority.spec.ts (um custo em todos os pontos de leitura).

ALTER TABLE "OrderItem"
  ADD COLUMN IF NOT EXISTS "recipeSnapshot" JSONB,
  ADD COLUMN IF NOT EXISTS "stockTimingSnapshot" TEXT,
  ADD COLUMN IF NOT EXISTS "unitCostSnapshotCents" INTEGER,
  ADD COLUMN IF NOT EXISTS "costSourceSnapshot" TEXT,
  ADD COLUMN IF NOT EXISTS "costFrozenAt" TIMESTAMP(3);

-- O custo congelado e dinheiro: negativo nao existe. Constraint NOMEADA em
-- duas etapas (NOT VALID + VALIDATE) para nao travar a tabela de itens de
-- pedido -- a maior tabela quente do sistema -- durante o deploy.
ALTER TABLE "OrderItem"
  ADD CONSTRAINT "OrderItem_unitCostSnapshotCents_nonnegative"
  CHECK ("unitCostSnapshotCents" IS NULL OR "unitCostSnapshotCents" >= 0)
  NOT VALID;

ALTER TABLE "OrderItem"
  VALIDATE CONSTRAINT "OrderItem_unitCostSnapshotCents_nonnegative";

-- Origem do custo congelado e um conjunto fechado. TEXT + CHECK (e nao enum)
-- porque "stockConsumptionTiming" ja e TEXT no mesmo dominio e um enum novo
-- exigiria migracao nao aditiva no dia em que um degrau for adicionado.
ALTER TABLE "OrderItem"
  ADD CONSTRAINT "OrderItem_costSourceSnapshot_known"
  CHECK ("costSourceSnapshot" IS NULL OR "costSourceSnapshot" IN ('RECIPE', 'MANUAL', 'UNKNOWN'))
  NOT VALID;

ALTER TABLE "OrderItem"
  VALIDATE CONSTRAINT "OrderItem_costSourceSnapshot_known";
