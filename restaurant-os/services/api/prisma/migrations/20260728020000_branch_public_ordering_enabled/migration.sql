-- Exatamente UM comando SQL neste arquivo.
--
-- O DADO e o portao do link publico. Default false: nenhuma loja existente fica
-- exposta pela migracao, e o resolvedor devolve 404 antes de tocar qualquer
-- query de negocio. Sobrevive a alguem esquecer um decorator.
ALTER TABLE "Branch" ADD COLUMN "publicOrderingEnabled" BOOLEAN NOT NULL DEFAULT false;
