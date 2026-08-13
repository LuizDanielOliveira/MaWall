-- MONEY-01 money constraints expand phase.
-- NOT VALID avoids rejecting a deploy because of historical rows that must be
-- reconciled, while PostgreSQL immediately enforces every constraint for new
-- and changed rows. The disposable DB proof validates this complete set.

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '10min';

ALTER TABLE "Product"
  ADD CONSTRAINT "Product_priceCents_money01_check"
    CHECK ("priceCents" BETWEEN 0 AND 100000000) NOT VALID,
  ADD CONSTRAINT "Product_costCents_money01_check"
    CHECK ("costCents" BETWEEN 0 AND 100000000) NOT VALID;

ALTER TABLE "Modifier"
  ADD CONSTRAINT "Modifier_priceCents_money01_check"
    CHECK ("priceCents" BETWEEN 0 AND 100000000) NOT VALID;

ALTER TABLE "Ingredient"
  ADD CONSTRAINT "Ingredient_averageCostCents_money01_check"
    CHECK ("averageCostCents" BETWEEN 0 AND 100000000) NOT VALID;

ALTER TABLE "Bill"
  ADD CONSTRAINT "Bill_cents_nonnegative_money01_check"
    CHECK (
      "subtotalCents" BETWEEN 0 AND 100000000
      AND "serviceFeeCents" BETWEEN 0 AND 100000000
      AND "discountCents" BETWEEN 0 AND 100000000
      AND "totalCents" BETWEEN 0 AND 100000000
      AND "paidCents" BETWEEN 0 AND 100000000
    ) NOT VALID;

ALTER TABLE "BillItem"
  ADD CONSTRAINT "BillItem_cents_money01_check"
    CHECK (
      "quantity" > 0
      AND "unitPriceCents" BETWEEN 0 AND 100000000
      AND "totalCents" BETWEEN 0 AND 100000000
    ) NOT VALID;

ALTER TABLE "BillSplit"
  ADD CONSTRAINT "BillSplit_totalCents_money01_check"
    CHECK ("totalCents" BETWEEN 0 AND 100000000) NOT VALID;

ALTER TABLE "BillSplitItem"
  ADD CONSTRAINT "BillSplitItem_cents_money01_check"
    CHECK ("quantity" > 0 AND "totalCents" BETWEEN 0 AND 100000000) NOT VALID;

ALTER TABLE "PublicOrderTicket"
  ADD CONSTRAINT "PublicOrderTicket_amounts_money01_check"
    CHECK (
      "subtotalCents" BETWEEN 0 AND 10000000
      AND "discountCents" BETWEEN 0 AND ("subtotalCents" + "deliveryFeeCents")
      AND "deliveryFeeCents" BETWEEN 0 AND 10000000
      AND "totalCents" BETWEEN 0 AND 10000000
      AND "totalCents" = "subtotalCents" + "deliveryFeeCents" - "discountCents"
      AND (
        ("cashTenderedCents" IS NULL AND "cashChangeCents" IS NULL)
        OR (
          "cashTenderedCents" BETWEEN "totalCents" AND 100000000
          AND "cashChangeCents" BETWEEN 0 AND 10000000
          AND "cashChangeCents" = "cashTenderedCents" - "totalCents"
        )
      )
    ) NOT VALID;

ALTER TABLE "Coupon"
  ADD CONSTRAINT "Coupon_amounts_money01_check"
    CHECK (
      ("amountOffCents" IS NULL OR "amountOffCents" BETWEEN 1 AND 10000000)
      AND "minSubtotalCents" BETWEEN 0 AND 10000000
    ) NOT VALID;

ALTER TABLE "BranchSettings"
  ADD CONSTRAINT "BranchSettings_public_money_money01_check"
    CHECK (
      "publicOrderMinTotalCents" BETWEEN 0 AND 10000000
      AND "publicOrderMaxTotalCents" BETWEEN 1 AND 10000000
      AND "publicOrderMinTotalCents" <= "publicOrderMaxTotalCents"
      AND "publicOrderMaxChangeCents" BETWEEN 0 AND 1000000
      AND "publicOrderChangeHourlyCapCents" BETWEEN 0 AND 10000000
      AND "publicOrderHourlyValueCapCents" BETWEEN 0 AND 100000000
      AND "publicOrderPrepayAboveCents" BETWEEN 0 AND 10000000
    ) NOT VALID;

ALTER TABLE "Courier"
  ADD CONSTRAINT "Courier_pay_money01_check"
    CHECK (
      ("payFixedCents" IS NULL OR "payFixedCents" BETWEEN 0 AND 100000000)
      AND ("payPerKmCents" IS NULL OR "payPerKmCents" BETWEEN 0 AND 100000000)
      AND 0 <= ALL("payZoneCents")
      AND 100000000 >= ALL("payZoneCents")
    ) NOT VALID;

ALTER TABLE "Order"
  ADD CONSTRAINT "Order_amounts_money01_check"
    CHECK (
      "subtotalCents" BETWEEN 0 AND 100000000
      AND "totalCents" BETWEEN 0 AND 100000000
    ) NOT VALID;

ALTER TABLE "OrderItem"
  ADD CONSTRAINT "OrderItem_amounts_money01_check"
    CHECK (
      "quantity" > 0
      AND "unitPriceCents" BETWEEN 0 AND 100000000
      AND ("unitCostSnapshotCents" IS NULL OR "unitCostSnapshotCents" BETWEEN 0 AND 100000000)
    ) NOT VALID;

ALTER TABLE "OrderItemModifier"
  ADD CONSTRAINT "OrderItemModifier_amounts_money01_check"
    CHECK (
      "quantity" > 0
      AND "priceCents" BETWEEN 0 AND 100000000
    ) NOT VALID;

ALTER TABLE "MenuVersionProduct"
  ADD CONSTRAINT "MenuVersionProduct_price_money01_check"
    CHECK ("priceCents" IS NULL OR "priceCents" BETWEEN 0 AND 100000000) NOT VALID;

ALTER TABLE "ProductChannelPrice"
  ADD CONSTRAINT "ProductChannelPrice_price_money01_check"
    CHECK ("priceCents" BETWEEN 0 AND 100000000) NOT VALID;

ALTER TABLE "PaymentCharge"
  ADD CONSTRAINT "PaymentCharge_amount_money01_check"
    CHECK ("amountCents" BETWEEN 1 AND 100000000) NOT VALID;

ALTER TABLE "WasteRecord"
  ADD CONSTRAINT "WasteRecord_cost_money01_check"
    CHECK ("costCents" BETWEEN 0 AND 100000000) NOT VALID;

ALTER TABLE "AiPromptLog"
  ADD CONSTRAINT "AiPromptLog_cost_money01_check"
    CHECK ("costCents" IS NULL OR "costCents" BETWEEN 0 AND 100000000) NOT VALID;

ALTER TABLE "ExternalPaymentRecord"
  ADD CONSTRAINT "ExternalPaymentRecord_amount_money01_check"
    CHECK ("amountCents" BETWEEN 1 AND 100000000) NOT VALID,
  ADD CONSTRAINT "ExternalPaymentRecord_tendered_money01_check"
    CHECK ("tenderedCents" BETWEEN "amountCents" AND 100000000) NOT VALID,
  ADD CONSTRAINT "ExternalPaymentRecord_change_money01_check"
    CHECK ("changeCents" = "tenderedCents" - "amountCents") NOT VALID;

ALTER TABLE "PaymentReversal"
  ADD CONSTRAINT "PaymentReversal_amount_money01_check"
    CHECK ("amountCents" BETWEEN 1 AND 100000000) NOT VALID;

ALTER TABLE "CashRegister"
  ADD CONSTRAINT "CashRegister_amounts_money01_check"
    CHECK (
      "openingAmountCents" BETWEEN 0 AND 100000000
      AND "closingAmountCents" BETWEEN 0 AND 100000000
      AND ("expectedCashCents" IS NULL OR "expectedCashCents" BETWEEN 0 AND 100000000)
      AND ("differenceCents" IS NULL OR "differenceCents" BETWEEN -100000000 AND 100000000)
    ) NOT VALID;

ALTER TABLE "CashWalletEntry"
  ADD CONSTRAINT "CashWalletEntry_amount_money01_check"
    CHECK ("amountCents" BETWEEN 1 AND 100000000) NOT VALID;

ALTER TABLE "CashMethodReconciliation"
  ADD CONSTRAINT "CashMethodReconciliation_amounts_money01_check"
    CHECK (
      "systemAmountCents" BETWEEN 0 AND 100000000
      AND "confirmedAmountCents" BETWEEN 0 AND 100000000
      AND "differenceCents" BETWEEN -100000000 AND 100000000
    ) NOT VALID;

ALTER TABLE "CashMovement"
  ADD CONSTRAINT "CashMovement_amount_money01_check"
    CHECK ("amountCents" BETWEEN 1 AND 100000000) NOT VALID;

ALTER TABLE "DeliveryOrder"
  ADD CONSTRAINT "DeliveryOrder_amounts_money01_check"
    CHECK (
      "totalCents" BETWEEN 0 AND 100000000
      AND ("deliveryFeeCents" IS NULL OR "deliveryFeeCents" BETWEEN 0 AND 100000000)
      AND ("amountReceivedCents" IS NULL OR "amountReceivedCents" BETWEEN 0 AND 100000000)
      AND "changeCents" BETWEEN 0 AND 100000000
    ) NOT VALID;

ALTER TABLE "StockMovement"
  ADD CONSTRAINT "StockMovement_costs_money01_check"
    CHECK (
      ("unitCostCents" IS NULL OR "unitCostCents" BETWEEN 0 AND 100000000)
      AND ("totalCostCents" IS NULL OR "totalCostCents" BETWEEN 0 AND 100000000)
    ) NOT VALID;

ALTER TABLE "PurchaseOrder"
  ADD CONSTRAINT "PurchaseOrder_total_money01_check"
    CHECK ("totalCents" BETWEEN 0 AND 100000000) NOT VALID;

ALTER TABLE "PurchaseOrderItem"
  ADD CONSTRAINT "PurchaseOrderItem_costs_money01_check"
    CHECK (
      "unitCostCents" BETWEEN 0 AND 100000000
      AND "totalCents" BETWEEN 0 AND 100000000
    ) NOT VALID;

COMMIT;
