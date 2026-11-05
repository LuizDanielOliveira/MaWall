-- "Em quais lojas": a loja principal entra na escolha.
-- `false` em toda linha existente: nenhuma categoria sai de loja nenhuma.
ALTER TABLE "Category" ADD COLUMN "mainStoreHidden" BOOLEAN NOT NULL DEFAULT false;
