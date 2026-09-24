# Continuidade de abas durante publicação — 24/09/2026

## Defeito e causa

O relato mostrou `/app/settings/reservations` na versão `922a950700c8`, com recuperação esgotada. Na inspeção autenticada desta correção, a aba de Relatórios ainda executava `5d627692f1070cf783430702a5ad286675b68a93`, enquanto a publicação disponível era `3a411297b8818da6c76c08514ac1eabefdad14fe`.

A política anterior combinava ativação imediata e tomada de abas abertas com limpeza do precache e cache antecipado somente de parte do aplicativo. Uma aba continuava com JavaScript A, mas perdia os arquivos A necessários para abrir uma tela ainda não visitada. A navegação também devolvia o HTML antigo do precache. A recuperação automática podia perder formulários, e o limite de recarga persistia por toda a sessão.

O portão de geometria de telas existente desvia o service worker. Suas passagens não comprovavam o ciclo de atualização; este trabalho acrescenta um ensaio próprio com SW/cache ativos.

## Mudança

- O worker novo aguarda, sem assumir abas ativas. O precache inclui todos os JS/CSS do artefato, sem dados de API, clientes, pedidos ou pagamentos.
- Novos documentos online usam a rede; sem rede, o documento e os arquivos pertencem à mesma versão instalada. O fallback padrão do plugin é explicitamente desativado, para não sobrescrever esta política.
- Um controlador anterior da política nova pode consultar pelo hash exato os arquivos da versão em espera, preservando a navegação entre publicações.
- Falhas de módulo ou CSS oferecem recuperação explícita. Não há recarga automática por `vite:preloadError`, limpeza de armazenamento ou desregistro de notificações.
- A rota exata `GET/HEAD /api/app-recovery` serve o HTML atual, com `no-store`, inclusive para workers legados que excluem `/api`. Demais caminhos seguem no proxy; escritas nessa rota recebem 405.
- Antes de navegar, a recuperação verifica HTML e arquivo de entrada. Falha de rede permanece recuperável. Sair da tela cancela a tentativa pendente antes de qualquer navegação.
- O idioma português cobre a recuperação e seus estados, inclusive perda de conexão.

O código completo ocupa cerca de 7,34 MiB bruto / 2,01 MiB gzip no artefato medido; é baixado em segundo plano, sem executar as rotas. Versões podem coexistir enquanto houver abas antigas. A limpeza normal ocorre após o fim desses clientes; armazenamento de sessão, rascunhos e filas não é apagado.

## Reproduzir

Com Node 22.23.2 e dependências do projeto:

```text
pnpm check:web:deploy-recovery
node scripts/check-web-deploy-recovery.mjs --baseline-ref=3a411297b8818da6c76c08514ac1eabefdad14fe --report=.tmp/web-deploy-recovery-red.json
node scripts/check-web-deploy-recovery.mjs --legacy-ref=3a411297b8818da6c76c08514ac1eabefdad14fe --report=.tmp/web-deploy-recovery-green.json
```

O ensaio usa Chromium real, artefatos Vite A/B/C, política PWA real, hashes removidos do servidor, formulário, cookie, armazenamento local/de sessão e IndexedDB. É uma aplicação reduzida de teste com os módulos de recuperação reais. Não certifica backend, cobrança, jornada completa nem Safari físico.

## Limite da transição

JavaScript já carregado antes da correção não aprende a lógica nova retroativamente. Uma aba presa no HTML antigo pode precisar abrir explicitamente `/api/app-recovery?returnTo=%2Fapp%2Fsettings%2Freservations`. Não se força a atualização de outras abas que possam estar em operação. O worker antigo só deixa de controlar os clientes após seu encerramento; essa transição não deve ser apresentada como atualização automática já comprovada de qualquer aba legada.

A política segue o ciclo de atualização descrito na [documentação do Workbox](https://developer.chrome.com/docs/workbox/handling-service-worker-updates). A [documentação do Vite PWA](https://vite-pwa-org.netlify.app/guide/auto-update) também registra o risco de perda de formulários na recarga automática.

As verificações deste documento não alteram o veredito geral de lançamento nem substituem GitHub Actions ou provas financeiras/operacionais pendentes.

## Resultado local final

- Reprodução contra fonte real `3a411297`: 3/3 cenários reprovam, incluindo recarga automática e perda do texto não salvo.
- Correção em `bb49e387`, com hashes das fontes: 4/4 cenários de atualização e recuperação aprovados, incluindo múltiplas abas legadas e abertura de documento offline.
- Suite web: 3.028/3.028 aprovados; build completo (incluindo TypeScript), lint e i18n aprovados.
- Configurações no Chromium: 14/14 combinações de tema/tamanho; smoke Firefox: 8/8.
- Caddy 2.11.4 validado em container; GET/HEAD da ponte 200, POST 405, demais caminhos de API preservados, sem Set-Cookie.
- Revisão independente corrigiu cancelamento de recuperação lenta e classificação de CSS ausente antes do fechamento.

O recibo compacto está em `open-tab-deploy-recovery-2026-09-24.json`. Os artefatos locais completos são `.tmp/web-deploy-recovery-red-final.json` e `.tmp/web-deploy-recovery-final.json`, identificados por hash. O navegador de teste emitiu avisos CSP sobre `form-action`/`child-src`; eles permanecem registrados. Não se declara ausência de todos os avisos nem certificação de segurança a partir desse ensaio.

Estas são provas anteriores à publicação; disponibilidade do artefato publicado e navegação autenticada são verificadas separadamente após o merge.
