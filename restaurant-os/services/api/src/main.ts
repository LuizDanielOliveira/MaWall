import { loadRuntimeEnvironment } from './config/runtime-environment';

loadRuntimeEnvironment('api');

void import('./api-entrypoint.js')
  .then(({ startApi }) => startApi())
  .catch(() => {
    // Não serializa a exceção: mensagens de drivers podem conter SQL,
    // credenciais ou dados pessoais. O processo falha e a plataforma reinicia.
    console.error(JSON.stringify({ event: 'api.bootstrap.failed' }));
    process.exitCode = 1;
  });
