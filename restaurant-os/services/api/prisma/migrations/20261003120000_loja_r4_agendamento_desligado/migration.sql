-- O AGENDAMENTO SAI DA LOJA PUBLICA (decisao do dono de 02/10/2026; onda R4,
-- 03/10/2026, fechando o achado E2 da revisao de engenharia da R3).
--
-- O QUE ACONTECIA. Na R3 a loja e a aba Loja publica deixaram de oferecer
-- "agendar", mas o SERVIDOR continuava aceitando `scheduledFor` (inclusive com
-- a loja fechada) em toda filial com `publicScheduleEnabled = true` — e a
-- coluna nasceu `NOT NULL DEFAULT true` (migration 20260929100000), entao era
-- `true` em quase todas. Um pedido agendado montado a mao, ou vindo de uma aba
-- antiga aberta antes do deploy, entrava numa loja que nao tem mais tela para
-- mostrar, conferir nem cumprir a hora marcada.
--
-- O QUE MUDA: o padrao da coluna vira `false` (filial nova nasce sem
-- agendamento) e toda filial existente passa a `false`. Com o interruptor
-- desligado o servidor RECUSA a data com 400 `PUBLIC_ORDER_SCHEDULE_REFUSED` e
-- nada e criado — provado por `public-order-agendamento-v5.spec.ts` ("a filial
-- que DESLIGOU o agendamento recusa a data com 400"). Pedido para agora nao
-- muda em nada.
--
-- SO DADO E PADRAO: nenhuma coluna, tipo, indice ou constraint muda, e o client
-- Prisma antigo continua lendo a mesma coluna (por isso esta migration nao
-- entra na barreira de `onda3-schema-preflight.ts`, como a `loja_r1_optin_legado`).
--
-- A AMBIGUIDADE FICA ESCRITA, como nas migrations irmas que trocaram padrao: nao
-- da para distinguir "nunca mexi" de "liguei de proposito". Aqui ela nao pesa,
-- porque a decisao do dono e desligar para TODOS — a loja nem tem mais o
-- caminho de agendar.
--
-- COMO VOLTAR ATRAS (reversivel, sem perda): a aba Loja publica nao tem mais o
-- interruptor, entao religar e um ato deliberado de quem opera —
--   ALTER TABLE "BranchSettings" ALTER COLUMN "publicScheduleEnabled" SET DEFAULT true;
--   UPDATE "BranchSettings" SET "publicScheduleEnabled" = true WHERE <filiais escolhidas>;
-- ou, por filial, o campo `scheduleEnabled` do PATCH da vitrine (o DTO continua
-- aceitando). Nenhum outro dado e tocado: janela, antecedencia e teto de cada
-- filial (`publicSchedule*`) ficam como estavam e voltam a valer se religar.
ALTER TABLE "BranchSettings" ALTER COLUMN "publicScheduleEnabled" SET DEFAULT false;

-- So quem esta ligado: rodar duas vezes nao muda nada.
UPDATE "BranchSettings"
   SET "publicScheduleEnabled" = false
 WHERE "publicScheduleEnabled" = true;
