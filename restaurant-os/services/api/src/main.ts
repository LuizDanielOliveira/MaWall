import { startApi } from './api-entrypoint';

void startApi().catch(() => {
  // Não serializa a exceção: mensagens de drivers podem conter SQL,
  // credenciais ou dados pessoais. O processo falha e a plataforma reinicia.
  console.error(JSON.stringify({ event: 'api.bootstrap.failed' }));
  process.exitCode = 1;
});
