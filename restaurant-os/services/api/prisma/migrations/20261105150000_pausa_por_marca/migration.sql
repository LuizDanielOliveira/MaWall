-- Pausa por marca: "estamos lotados, volto em 40 min" so numa loja, por cima da
-- pausa da filial. Nula por padrao: nenhuma marca nasce pausada.
ALTER TABLE "Brand" ADD COLUMN "publicPausedUntil" TIMESTAMP(3);
ALTER TABLE "Brand" ADD COLUMN "publicPauseReason" TEXT;
-- Pausa so da loja principal (o link sem marca), separada da pausa da filial
-- inteira: pausar a principal nao pode fechar o link das marcas.
ALTER TABLE "BranchSettings" ADD COLUMN "mainStorePausedUntil" TIMESTAMP(3);
ALTER TABLE "BranchSettings" ADD COLUMN "mainStorePauseReason" TEXT;
