-- Exatamente UM comando SQL neste arquivo.
--
-- Reservados no BANCO e nao num array TypeScript: a reserva precisa valer para
-- qualquer processo que escreva na tabela, inclusive seed, importador e console
-- de suporte. Cobre prefixos de rota, subdominios comuns e as letras curtas que
-- o proprio storefront usa (/s, /p, /t).
INSERT INTO "StorefrontReservedSlug"("slug") VALUES
  ('api'),('app'),('pedir'),('admin'),('waiter'),('kds'),('platform'),
  ('auth'),('login'),('health'),('metrics'),('openapi'),('assets'),
  ('icons'),('static'),('public'),('www'),('mail'),('cdn'),('status'),
  ('s'),('p'),('t'),('v1');
