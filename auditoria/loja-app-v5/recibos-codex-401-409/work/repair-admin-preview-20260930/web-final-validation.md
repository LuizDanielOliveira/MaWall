# Validação independente do painel — 30/09/2026

Checkout compartilhado: `C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os`, branch `feat/loja-app-v5`. Sem publicação, commit ou mudança de teto/baseline nesta validação. Runtime Node 22.23.3 fixado pelo repositório.

## Resultado

| Verificação | Resultado | Evidência |
|---|---|---|
| Testes focados de configuração/contratos | PASS, 76/76 | Execução independente de 8 suítes |
| Testes completos `apps/web/src/lib/*.test.mjs` | PASS, 3.837/3.837, sem skips, 260,27 s | `web-full-tests.log` |
| TypeScript completo do web | PASS | Execução após a navegação móvel |
| Lint dos arquivos alterados | PASS | Execução após a navegação móvel |
| Build Vite/PWA final | PASS | `web-final-build.log` |
| Adoção i18n | PASS | `web-gate-i18n.log` |
| Adoção de tokens | PASS | `web-gate-tokens.log` |
| Contratos de design | PASS, 19 contratos | `web-gate-design.log` |
| Contratos de acessibilidade | PASS, 68 contratos | `web-gate-a11y.log` |
| Budget do bundle | PASS | `web-gate-bundle.log` |
| Segurança do artefato web | PASS | `web-gate-security.log` |
| Exposição de segredos no frontend | PASS, menu e web | `web-gate-secrets.log` |

Bundle web: entrada 162,53/165 KiB gzip; CSS 64,14/70 KiB; fecho de Configurações 382,61/400 KiB no critério do gate. Esses números medem o artefato local, não os headers nem a transferência da origem publicada.

Nenhum P1 restante identificado nas configurações relidas. Os handlers, cercas de autorização e contratos financeiros foram preservados. SMS/conta verificada continuam opcionais e indisponíveis quando o provedor está desligado, sem impedir configuração básica da loja.

## Revisão cruzada do menu

Revisão somente de leitura registrada em `menu-independent-review.md`. Execução independente de 43 testes de conta/sessão/transportes/coordenador aprovada. Inclui restauração 503/401, decisão explícita sobre visitante após expiração, resposta 401 antiga sem apagar conta nova, troca durante CAPTCHA sem POST e repetição de endereço com a mesma UUID.

Não houve login SMS real, cobrança ou uso do navegador nesta validação. A inspeção manual CUA está com o coordenador e deve ser considerada evidência separada.
