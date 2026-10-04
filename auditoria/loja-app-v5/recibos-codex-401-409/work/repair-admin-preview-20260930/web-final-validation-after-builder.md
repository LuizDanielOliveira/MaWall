# Validação final do painel após montador e conta por senha

Checkout compartilhado: `C:/Users/Luiz/Documents/GitHub/MaWall`, branch `feat/loja-app-v5`, HEAD observado `736d2c87`. Provas locais de 30/09/2026; não são CI remota, publicação ou compra real.

| Verificação | Resultado | Evidência |
|---|---|---|
| Suíte completa web | 3.838/3.839 passaram; uma falha de seletor antigo no teste foi corrigida e repetida abaixo | `web-final-after-builder-tests.log` |
| Suíte admin afetada | 21/21 PASS; MAX com max1 recusa, max2 salva e preserva papel STANDARD | `web-final-storefront-admin-rerun.log` |
| Capability de conta por senha | 22/22 PASS; mapa fechado/normalizador/tipo incluem PUBLIC_CUSTOMER_PASSWORD_LOGIN, somente true literal liga, SMS permanece independente | `web-password-capability-tests.log` |
| Paridade API/web de capabilities | 2/2 PASS | `../repair-final-release/password-capability-catalog-rerun.log` |
| Typecheck inicial + build completo | PASS; build executou dependências, tsc-b e Vite | `web-final-after-builder-build.log` |
| Lint | PASS, react-hooks/exhaustive-deps37/39; nenhum teto alterado | Resultado exec do lint-budget.mjs |
| i18n | PASS, sem regressão; copy do Clube alinhada ao login por telefone+senha em pt/en | check-i18n-adoption.mjs |
| Tokens | PASS, nenhuma referência legada nova | check-token-adoption.mjs |
| Design | 19 contratos PASS,26 superfícies CSS | check-web-design-contract.mjs |
| Acessibilidade estática | 68 contratos PASS | check-web-accessibility-contract.mjs |

O teste antigo usava `querySelector('select')` para escolher MAX. O novo campo de papel do grupo veio antes na tela; o teste acionava esse campo com um valor inválido e não exercitava a regra de preço. A correção seleciona o elemento que contém a opção MAX; não altera nem relaxa a validação de produção. Não houve atualização de baseline/teto.

O rebuild final com a capability de senha e a copy atual terminou com **typecheck e Vite PASS** (`web-password-capability-typecheck.log` e `web-password-capability-build.log`). O artefato foi conferido: contém PUBLIC_CUSTOMER_PASSWORD_LOGIN e o texto atualizado de telefone+senha.

Gates do artefato final: **bundle PASS** com entry163,29KiB/165KiB e rota Entregas399,77KiB/400KiB; **segredos PASS** nos artefatos admin/menu, sem token secreto/temporário ou source map. Recibos: `final-password-check-web-bundle-budget.mjs.log` e `final-password-check-frontend-secret-exposure.mjs.log`. Nenhum teto foi alterado. Diff-check dos seis arquivos desta correção final PASS.

As capturas CUA e configurações reais da Design são responsabilidade do coordenador. Este agente não alterou produção, SMS ou variáveis nem gerou cobrança.
