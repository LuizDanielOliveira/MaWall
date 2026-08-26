-- IP E DADO PESSOAL (LGPD), e tres colunas guardavam o endereco em texto claro.
--
-- `PublicOrderTicket.sourceIpHash` ja fazia o certo desde o primeiro dia, com um
-- comentario no schema dizendo exatamente isso: "IP e dado pessoal (LGPD). Hash
-- com sal permite bloquear repetidor sem guardar o endereco." As tres colunas
-- abaixo nasceram depois, no mesmo banco, sem herdar a regra.
--
-- POR QUE O `DROP` E A ACAO CERTA, e nao uma conversao.
--
-- Converter o historico exigiria o HMAC dentro do SQL, com a chave de
-- pseudonimizacao viajando para dentro de uma migration — material de chave num
-- arquivo versionado, aplicado por qualquer um que rode `migrate deploy`. O
-- ganho seria correlacionar tentativas antigas de recuperacao de senha; o custo
-- e transformar a chave em conteudo de repositorio.
--
-- O `DROP` e destrutivo DE PROPOSITO: apagar o dado pessoal e a acao pedida,
-- nao um efeito colateral dela. O que se perde e a capacidade de dizer de qual
-- endereco veio uma tentativa antiga; o que se ganha e nao guardar isso.
--
-- A partir daqui as colunas `...Ref` recebem HMAC com dominio separado por
-- superficie (ver `persisted-pseudonym.ts`), e `null` nelas significa NAO
-- REGISTRADO — nunca "veio sem endereco".

ALTER TABLE "AccountActionToken" ADD COLUMN "requestedIpRef" VARCHAR(64);

ALTER TABLE "MfaLoginChallenge" ADD COLUMN "ipRef" VARCHAR(64);

ALTER TABLE "SignupAttempt" ADD COLUMN "requestIpRef" VARCHAR(64);

ALTER TABLE "AccountActionToken" DROP COLUMN "requestedIp";

ALTER TABLE "MfaLoginChallenge" DROP COLUMN "ip";

ALTER TABLE "SignupAttempt" DROP COLUMN "requestIp";
