-- sentAt por item na projeção: medir atraso vs tempo de preparo (ranking).
ALTER TABLE "OrderItemStateView" ADD COLUMN "sentAt" TIMESTAMP(3);
