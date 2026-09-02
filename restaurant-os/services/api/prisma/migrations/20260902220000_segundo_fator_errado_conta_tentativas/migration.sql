-- O SEGUNDO FATOR ERRADO PASSA A CONTAR (AUTH-04, auditoria de 02/09/2026).
--
-- `MfaLoginChallenge` nasceu sem coluna de tentativas: um codigo TOTP errado
-- devolvia 401 e deixava o desafio intacto, sem encostar em
-- `User.failedLoginAttempts`. A senha errada sempre contou; o segundo fator,
-- com espaco de 10^6 codigos e replay ja fechado, so tinha o throttle por IP.
--
-- A coluna guarda quantos fatores errados foram apresentados contra ESTE
-- desafio. O servico apaga o desafio ao atingir o teto pequeno e, a cada
-- falha, incrementa o contador da conta pelo mesmo caminho da senha
-- (`account-lockout.ts`). Nao ha backfill: desafio vivo durante o deploy nasce
-- com zero, que e o valor correto para quem ainda nao errou.

ALTER TABLE "MfaLoginChallenge" ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "MfaLoginChallenge"
    ADD CONSTRAINT "MfaLoginChallenge_attempts_check" CHECK ("attempts" >= 0);
