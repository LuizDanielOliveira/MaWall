/**
 * Piso de ambiente da suite unitaria.
 *
 * Por que isto existe: specs unitarios montam o `AppModule` inteiro (hoje so
 * `grafo-de-injecao`, em tres casos; `api-entrypoint` e `worker-bootstrap`
 * passaram a injetar modulos falsos), e o `AppModule` roda
 * `ConfigModule.forRoot({ envFilePath: '.env', validate: validateEnv })`. Na maquina de quem desenvolve existe um `.env` — que e
 * ignorado pelo git — e o `validateEnv` passava com ele. No CI nao existe
 * `.env`, entao `JWT_ACCESS_SECRET` e `JWT_REFRESH_SECRET` chegavam
 * `undefined`, o `validateEnv` lancava e o processo do jest MORRIA no meio da
 * suite: nao aparecia como teste vermelho, aparecia como "exit code 1" cru,
 * sem nome de arquivo. Foi assim por semanas, escondido atras de etapas
 * anteriores que quebravam antes.
 *
 * Nao substitui variavel ja definida (`??=`): o `.env` local continua mandando
 * na maquina de quem desenvolve, e o `DATABASE_URL` do job do CI continua
 * mandando no CI. Isto so garante que a suite unitaria nao dependa de um
 * arquivo que o repositorio nao versiona.
 *
 * O `DATABASE_URL` daqui e proposital e inutilizavel: teste unitario nao toca
 * banco, e se algum dia tocar, a conexao falha alto em vez de encostar num
 * banco de verdade por acidente.
 */
process.env.JWT_ACCESS_SECRET ??= 'unit-test-only-access-secret-32-chars';
process.env.JWT_REFRESH_SECRET ??= 'unit-test-only-refresh-secret-32-chars';
process.env.DATABASE_URL ??=
  'postgresql://unit-tests@127.0.0.1:5432/unit_tests_never_connect';
/*
 * Chave de pseudonimizacao PERSISTIDA — a que transforma endereco IP em
 * referencia antes de ele encostar no banco (`persisted-pseudonym.ts`).
 *
 * Sem ela a suite exercitaria apenas o caminho de ausencia, em que a coluna
 * fica `null`. Producao tera a chave, e e o caminho COM chave que precisa de
 * prova: e ele que decide se dois acessos do mesmo endereco continuam
 * correlacionaveis depois de o endereco ter sido descartado.
 *
 * O caminho sem chave continua provado, explicitamente, em
 * `persisted-pseudonym.spec.ts`.
 */
process.env.LOG_PSEUDONYM_KEY ??=
  'unit-test-only-pseudonym-key-32-chars-minimum';

export {};
