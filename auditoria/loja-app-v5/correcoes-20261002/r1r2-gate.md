# Ondas R1 + R2: integração e prova (02/10/2026)

Árvore medida: `fix/loja-v5-r1r2` sobre `1e567491` (= `origin/main`). O que está medido são as mudanças **não commitadas** da R1 (API e loja) e da R2 (aba Loja pública, agentes A, A2, B e C), mais as correções desta integração.

Ambiente: Windows 11, Node 22.23.3 portátil, Postgres e Redis locais (Docker). Os gates de navegador rodaram só pelo PowerShell.

Nada foi commitado, nada entrou no `git add` (o índice está vazio) e nada tocou a Railway. Todos os arquivos tocados estão em LF.

## Veredito: **VERMELHO** — um vermelho desta onda, com causa e saída medidas; os outros dois já existiam na `main`

| # | Vermelho | De quem é | Prova | Saída |
|---|---|---|---|---|
| 1 | **Teto do JS total da loja**: `JS TOTAL Brotli 253218 > 252425`. É a única etapa vermelha do `gate:local` (52/53). | Desta onda: as telas da R1 (aviso de privacidade 2026-10-02, redefinir acesso, excluir conta, recuperação depois do deploy, senha fraca). | `r1r2-gate-local.txt` (etapa 47); por pedaço em `r1r2-gate-menu-chunks-{antes,depois}.txt` | A integração **cortou 1.417 B** sem tirar nada da loja (§3.1). Faltam **793 B**. O caminho medido é a R3: o "render antigo" do `DoneScreen`, que nunca aparece em produção, vale **−1.696 B** (§8, item 1). Precisa da sua decisão, porque o teto não sobe sem você (D7). |
| 2 | **X16, INP no celular** (PUB-03 `mobile-360/390-light`: 248–272 ms contra 200 ms). | Já existia: medido na `main` em 01/10 e na R0. | `r1r2-gate-menu-browser-{beta,online,public-link}.txt` | Frente própria (§9, passo 20 da análise). Nenhum percurso falha: 10/10, 14/14 e 16/16. |
| 3 | **Baseline estrutural do gate do painel**: 25 regressões por tema em `/app/delivery`, `/app/settings` (aba Geral) e `/app/settings/subscription`, mais a âncora 3 do `short`. | Já existia: rodei o gate **da `1e567491`** (script, baseline e `dist` da base) e saem as **mesmas 25 linhas**, byte a byte, nos dois temas. A baseline é de 24/09, e Entregas e Configurações mudaram depois disso. | `r1r2-gate-web-browser-BASE-1e567491-{light,dark}.txt` × `r1r2-gate-web-browser-{light,dark}.txt` (diff vazio) | Uma pessoa revisa as capturas e roda `pnpm check:web:browser:update`. Não regravei a baseline de outras rotas, como manda a regra. |

**O caso novo `settings-storefront` passa com 0 falha** nos 8 tamanhos e nos 2 temas. A prova é que o gate só avalia a baseline estrutural quando **não há nenhuma falha de qualidade** (`check-web-browser-quality.mjs:481`). Ele chegou à baseline nos dois temas, então a aba nova ficou limpa em todas as asserções da bancada.

**Pagamento**: Pix e cartão seguem verdes.
- `payment-recovery` PASS: 1 pedido, 1 cobrança e a mesma chave em cada caso; o cartão fez `tokenRequests = 1`.
- `pix-online` e `card-online` passam no celular e no desktop, com 1 pedido e o cartão em `tokenRequests = 1`.
- Percurso do cupom: 8/8.
- Os pinos de congelamento estão verdes, e nenhum bloco congelado mudou nesta integração (§7).

---

## 1. Contrato API ↔ loja ↔ painel: o que conferi e o que estava errado

| Item | API (R1) | Loja (R1) | Painel (R2) | Resultado |
|---|---|---|---|---|
| **c1** redefinir acesso | `POST /v1/storefront/accounts/:id/reset-access` → `{resetUrl, expiresAt}`. O link `…/pedir/<slug>#redefinir=<43 chars>` dura 30 min e é de uso único. | Lê `#redefinir=` e tira o fragmento da URL antes de qualquer rede. Troca a senha pela rota que já existia, `POST …/auth/password/reset {token, password}` (`CustomerPasswordResetDto`, 204), e entra. | `storefrontAdminApi.resetAccountAccess` (C): nada vai para cache, e o token nunca entra na URL do WhatsApp. | ✔ Os nomes e o corpo batem. |
| **c2** excluir minha conta | `POST /public/v1/s/:slug/me/erase {confirmation:"EXCLUIR"}` → `{erasedAt}`. Bearer de cliente, **sem Idempotency-Key**. Códigos: `…CONFIRMATION_MISMATCH`, `…ORDER_IN_FLIGHT`, `…BLOCKED_BY_LEGAL_HOLD`, `CUSTOMER_ACCOUNT_ALREADY_ERASED`. | **Estava errado**: a loja chamava `DELETE /me` com Idempotency-Key. Em produção isso dava 404 e a tela respondia "não está disponível". | — | **Corrigido**. `apiCustomer.eraseAccount` agora faz `POST /me/erase`, sem chave. Cada código vira a frase certa. A conta já excluída conta como sucesso. Um 401 depois de resposta perdida não afirma "nada foi apagado". Teste reescrito: 8/8. |
| **c3** `coverFocal` | Vem no config, no PUT e no payload público (`store.coverFocal`), com CHECK 0..100. | `object-position` na capa. Valor ruim é ignorado. | `StoreMediaField` grava `coverFocal` em inteiros. | ✔ |
| **c3** `clientIpTrusted`, `avgTicketCents30d`, `requireAccountBlockedReason` | No config. | — | A dica de IP só aparece com `clientIpTrusted === true`. O ticket médio aparece no Início e no Presente. O motivo do bloqueio aparece em Conta do cliente, Na entrega e Diagnóstico. | ✔ |
| **c4** recusas | `GET /v1/storefront/coupons/:id/refusals?days=1..7` → `{since, days, total, byReason(10)}`. | — | `couponRefusals` (C), nas abas Uso e "Por que não ganhou". | ✔ |
| **c5** novidades | `marketingOptInUsable` e `phoneVerified` em `/me`, nas linhas da busca, no CRM e na exportação. | Conta → Privacidade explica D5. | Privacidade (C). | ✔ |
| **c6** exigir conta | 409 `STOREFRONT_REQUIRE_ACCOUNT_NEEDS_LOGIN`. O payload público traz o valor **efetivo**. O envio aceita visitante e alerta quando a plataforma está sem login. | Espelha na borda: sem login utilizável, a conta não é exigida. | O 409 aparece no selo do campo. | ✔ Resíduo documentado no §8: a loja só sabe entrar com Turnstile; com `CAPTCHA_PROVIDER=recaptcha`, a API ainda consideraria o login disponível. Produção usa Turnstile. |
| **c7** quanto falta | `quote.coupon.minSubtotalCents` só com `MIN_SUBTOTAL`, e também no 422. | "Faltam R$ X em itens…" | — | ✔ |
| **X7** senha fraca | 400 `PASSWORD_TOO_COMMON` com `reason` e a frase do motivo. | O espelho barato roda no cadastro e na senha nova, com uma frase geral. | — | ✔ Coerente: o espelho pega os três casos baratos **antes** do envio; o servidor só recusa o resto, e a tela mostra a frase dele. O comentário que dizia "a frase é a mesma da API" foi corrigido. |
| **Fixtures** | `storefront-admin-r1.fixture.json`, presa ao serviço real. | — | O gate lê **outra** fixture, a da loja Design (`storefront-design-quality.fixture.json`), que nada prendia. | **Presa agora**. O spec da API exige as mesmas chaves do config (inclusive as aninhadas), o mesmo formato das recusas, `published.coverFocal` e etiquetas de avaliação válidas. Achei uma etiqueta inventada, `ENTREGA`, que virava chave crua no cartão: trocada por `RAPIDEZ`. |
| **Migração** | `20261002120000_loja_r1_conta_e_capa`, aditiva. | — | — | ✔ Aplicada no banco descartável da etapa 52 do `gate:local`: 145 suítes / 1.184 testes. |

## 2. O que mudei na integração (com o porquê)

**Loja (`apps/menu`)**
- `src/api-customer.ts` e `src/screens/VerifiedAccountScreen.tsx`: c2 (acima). Teste em `src/account-privacy.behavior.test.ts`: 8/8.
- `vite.config.ts`, fora dos blocos congelados:
  - o **build** da loja lê o Money Core pela fonte ESM, porque o `dist` é CommonJS e não permite tree-shaking (−1.330 B);
  - o portal do motoboy usa o mesmo Terser seguro (−204 B);
  - o Terser passou de 2 para 3 passadas (−46 B).
  - Contrato novo em `money-core-build-contract.test.mjs`. Os percursos do portal foram provados em `check-courier-browser-quality` (PASS).
- `src/state/password-rules.ts`: o espelho ficou menor e equivalente. Comparei a versão nova com a antiga em **1.013.665 casos**, com 0 diferenças, e o teste original passa 6/6. O comentário não cita mais o nome do pacote de contratos, porque o vigia D11 lia esse texto como dependência e reprovava a etapa 22.
- `src/home-presentation.behavior.test.ts`: **bomba-relógio da `main`**. A data fixa `2026-10-02T14:00Z` deixou o teste vermelho sozinho às 11:00 de hoje. Agora a data é o próximo 11:00 de São Paulo a partir do relógio real.

**API**
- `storefront-admin-fixture.contract.spec.ts`: prende a fixture que o gate de fato usa. 5/5, lint limpo.
- `public-store.controller.ts`: só comentários. Dois cabeçalhos de método estavam trocados.

**Gates e scripts**
- `scripts/lib/frontend-contract-artifact.mjs`: **`check-frontend-contracts` morria com ENOENT** porque fazia hash de arquivos apagados que ainda estavam no índice. Agora o hash é o da árvore presente. Teste novo com repositório git temporário (5/5). Com isso, `--app=web` e `--app=menu` voltam a rodar sem `git add`.
- `scripts/fixtures/storefront-design-quality.fixture.json`: `published.coverFocal` e a etiqueta real.
- `scripts/check-web-design-contract.mjs`: tirei `storefront-v5-blocks.css`, que foi apagada.

**Painel (`apps/web`)**: a Onda 2 (§4) e as correções da bancada (§5). Por arquivo:
- `StorefrontShell.tsx`: abrir um painel fecha a prévia do celular.
- `storefront-shell.css`:
  - a prévia não reserva mais o canto da Sinapse duas vezes (estado 03);
  - a seção sobe acima das barras do app enquanto uma folha cheia está aberta no celular, ou a prévia cheia no desktop (77, 78, 80).
- `index/SettingsIndex.tsx`: o índice cede o canto da Sinapse no celular, pelo mesmo `sinapseLauncherYieldRef` das outras folhas.
- `storefront-cards.css`: a grade de Proteção e o slug do Avançado não se sobrepõem mais no cartão estreito (17).
- `storefront-store.css`: véu sólido no pop-up da prévia, sem `backdrop-filter`, que dentro do celular escalado espelhava a loja (20).
- `welcome/WelcomeWhy.tsx` e `storefront-panels.css`:
  - o resumo de recusas não repete o que já está na linha;
  - classe `is-calm`;
  - densidade por altura (23, 23b, 23c);
  - a régua da linha do tempo fica até 800 px (35).
- `StorefrontClubTeaserEditor.tsx` e `storefront-club-teaser.css`: prévia do banner na altura do desenho (46).
- `clients.{pt-BR,en-US}.ts`: rótulos mais curtos das recusas.

Todas essas mudanças são de apresentação, e nenhuma muda o que é gravado.

## 3. O teto do JS da loja, em números (Brotli Q11, `dist` hermético)

| | Total |
|---|---|
| Teto temporário (`251_401 + 1024`) | **252.425** |
| R1 da loja, antes da integração (medida do agente) | 254.635 |
| **Depois da integração** (`gate:local`, etapa 47) | **253.218** (−1.417) |
| Entrada (Home), com teto de 93.715 | 93.208 ✔ |

### 3.1 O que tentei e não entrou
- **Agrupar pedaços pequenos** (`OrderHeader` + `OrderFreshness`): o Rolldown arrasta as dependências para dentro do grupo, `order-presentation` foi parar na **entrada** e o total subiu. Desfeito.
- **Rodar o Terser sem o Oxc depois**: o total piorou (+700 B).
- **Cortar os rótulos de erro dos schemas** (mensagens que a loja descarta): uns 400–500 B, mas exigiria um transform de build sobre arquivos com blocos congelados. Não fiz.
- **Tirar a tela de entrar por código (OTP)**: −1.192 B, mas o OTP ainda pode ser configurado. Isso é decisão sua.

## 4. Onda 2 do SPEC §13 (feita)
- **Apagados**:
  - `storefront-panel.css` (1.430 linhas) e `storefront-v5-blocks.css` (680 linhas);
  - `StorefrontReadinessBlock.tsx` (SPEC §6.4);
  - `storefront-admin-editor.tsx`, que nenhum arquivo importava mais;
  - `LegacyFrame`, `PanelNumberField` e `PanelMoneyField` do `panel-kit.tsx`, sem consumidor;
  - a regra `.sfx-legacy`;
  - as chaves i18n mortas `storefrontV5.readiness.*` e as `setup.*` sem uso (as `setup.publication*`, que o painel Situação lê, ficaram).
- **Mantido**: o aviso de peso da imagem. Ele vinha da folha antiga e agora mora em `storefront-panels.css`, com o campo de cor nos níveis pesado e cru. `image-weight.test.mjs` passou a ler a folha nova.
- **Testes presos ao DOM antigo, reescritos sem afrouxar** (os 4 vermelhos que os agentes deixaram):
  - rascunho de campanha no celular (selo "Rascunho", cache publicado intacto, descarte, troca de filial);
  - guarda de saída da gaveta: pergunta no rodapé; "Continuar editando" mantém, "Descartar" não publica (SPEC §8);
  - SMS e Exigir conta pelo `SwitchRow`;
  - o teste de prontidão virou teste dos sinais + motor: uma leitura que falhou nunca reaproveita o cache.
- Resultado: `storefront-v5.behavior` 30/30, e a suíte web inteira **3.937/3.937**.

## 5. Bancada: desenho × real

Montei o painel **real** (`apps/web/dist` do build hermético, a casca inteira do app) sobre a mesma infraestrutura do gate de navegador (preview comprimido, Chrome headless e as fixtures da loja Design). O script é `r2-bench/capture-real.mjs`.

Capturei os 32 estados pedidos, no mesmo tamanho e tema do desenho, pelo caminho do dono, e mais dois extras: `23b` a 1280×800 e `23c` no celular.

Cada estado também sai **medido** em `r2-bench/capture-real.txt`, com a mesma regra da bancada do gate:
- `corpo+N`: transbordo do corpo do painel aberto;
- `indice+N`: transbordo do índice;
- `pagina LxA`: rolagem da página.

O SPEC exige 0 nos três.

Diferenças que **não** são defeito:
- logo, capa, endereço e alguns contadores vêm da fixture do gate (imagens `data:`);
- a barra de cima do app real não tem o botão "Protótipo · estados".

| # | Desenho (`design-aba/final/shots/`) | Real (`r2-bench/`) | Veredito | O que difere / o que foi feito |
|---|---|---|---|---|
| 01 | `01-inicio-1440-claro.png` | `real-01-inicio-1440-claro.png` | PRÓXIMO | Mesma composição. A diferença maior é o **ticket médio de 30 dias** real (c3), no lugar de "exige servidor". Os perfis da prévia usam rótulos curtos. A dica "clique no celular" fica só no rodapé da prévia. |
| 02 | `02-inicio-1440-escuro.png` | `real-02-inicio-1440-escuro.png` | PRÓXIMO | O mesmo do 01, no tema escuro. |
| 03 | `03-inicio-1280-claro.png` | `real-03-inicio-1280-claro.png` | PRÓXIMO (corrigido) | O celular da prévia saía ~50 px menor porque o corpo da prévia reservava o canto da Sinapse duas vezes. **Corrigido** (`storefront-shell.css`). |
| 05 | `05-primeira-vez-1440.png` | `real-05-primeira-vez-1440.png` | IGUAL | A jornada de 8 passos é a mesma; só os números vêm da fixture. |
| 09 | `09-tirar-do-ar-confirmacao-1440.png` | `real-09-…png` | IGUAL | A pergunta aparece no próprio herói. |
| 12 | `12-aparencia-quadro-1440.png` | `real-12-…png` | PRÓXIMO | A linha de endereço do cartão Sobre falta porque a fixture não tem endereço. |
| 13 | `13-cardapio-quadro-1280.png` | `real-13-…png` | PRÓXIMO | No cartão estreito, o ícone do título sai (container query). Destaques e Meio a meio aparecem vazios porque a fixture não tem produtos. |
| 14 | `14-pedidos-quadro-1440.png` | `real-14-…png` | PRÓXIMO | "Mesas e QR" mostra 0 porque a fixture não tem mesas. |
| 15 | `15-pagamentos-quadro-1280.png` | `real-15-…png` | PRÓXIMO | "Conta que recebe: não conseguimos ler", porque a fixture não responde a conta do MP. É o comportamento certo: a tela nunca diz "não vinculada" sem ter lido. |
| 16 | `16-clientes-quadro-1440.png` | `real-16-…png` | PRÓXIMO | O cartão ganhou **"Redefinir acesso"** (c1). |
| 17 | `17-avancado-quadro-1280.png` | `real-17-…png` | DIFERENTE → **corrigido** | Endereço: "Trocar é para sempre…" subia por cima do slug. Proteção: o valor passava por cima do rótulo. O gate não mede este quadro. **Corrigido** (`storefront-cards.css`). |
| 20 | `20-boasvindas-presente-1440.png` | `real-20-…png` | PRÓXIMO (corrigido) | Usa o ticket médio real. O pop-up da prévia tinha um **reflexo invertido** da loja (`backdrop-filter` dentro do celular escalado, a 1x). **Corrigido**: véu sólido (`storefront-store.css`). |
| 21 | `21-boasvindas-quem-ganha-1440.png` | `real-21-…png` | PRÓXIMO | Cita a frase da recusa que está **em produção** desde a R0. O cartão "não vale hoje" está menos esmaecido. |
| 22 | `22-…-sem-exigir-conta-1280.png` | `real-22-…png` | PRÓXIMO | "Cliente com conta: vale para quem entra na conta". É decisão de C, pela regra real. |
| 23 | `23-boasvindas-por-que-nao-ganhou-1440.png` | `real-23-…png`, mais os extras `real-23b-…-1280.png` e `real-23c-…-celular.png` | DIFERENTE → **corrigido** (PRÓXIMO) | Com as recusas reais (c4), o corpo do painel **transbordava**: +25 px a 1440×900, **+104 px a 1280×800** e **+94 px no celular**. O SPEC exige 0 nas três medidas, e a dica sumia. **Corrigido**, e medido em `capture-real.txt` (`corpo+0` nas três):<br>• o resumo mostra só os grupos que não têm linha própria;<br>• títulos e selos mais curtos;<br>• a frase da dica segue a entrelinha certa;<br>• o link de 44 px não estica mais a linha da frase.<br>Até 860 px de altura:<br>• somem só textos secundários: a frase de abertura e a explicação dos motivos que não valem hoje ou que estão calmos (valem, não acenderam e não têm recusa);<br>• as linhas ficam mais justas (piso de 38 px; elas não são alvo de toque).<br>A diferença que fica é o resumo de recusas reais, no lugar do selo "exige servidor" do desenho. |
| 30 | `30-marca-fotos-1440.png` | `real-30-…png` | PRÓXIMO | O alvo do ponto focal da capa (c3) ocupa o lugar do "Recortar". A prévia do WhatsApp começa recolhida. |
| 35 | `35-horarios-linha-do-tempo-1280.png` | `real-35-…png` | IGUAL (corrigido) | A régua 0–24 h sumia em 1280×800 exatos (a faixa era ≤ 800 e o SPEC diz 700–799). **Corrigido**. |
| 37 | `37-como-recebe-1440.png` | `real-37-…png` | IGUAL | — |
| 40 | `40-pix-1280.png` | `real-40-…png` | IGUAL | — |
| 43 | `43-cupons-lista-1440.png` | `real-43-…png` | PRÓXIMO | "+ Novo" desce uma linha. |
| 44 | `44-cupom-editor-1280.png` | `real-44-…png` | PRÓXIMO | As mesmas 4 abas e "Salvar cupom". Entrou a nota da regra do 1º pedido (SPEC §4.5). |
| 45 | `45-clube-programa-frase-1440.png` | `real-45-…png` | IGUAL | — |
| 46 | `46-clube-banner-editor-1440.png` | `real-46-…png` | PRÓXIMO (corrigido) | A prévia do banner ficava 60 px mais alta, com a taxa e o botão em linhas separadas, e o corpo do painel transbordava 1 px, o que bastava para a barra de rolagem aparecer. **Corrigido**: taxa e botão na mesma linha, respiro e altura mínima da prévia como no desenho (148 px contra 138), `corpo+0`. O interruptor "Mostrar o banner" fica num cartão, porque é o `SwitchRow` da casa. |
| 48 | `48-conta-do-cliente-1440.png` | `real-48-…png` | PRÓXIMO | As linhas não têm ícone. "Permitir conta" fica travado enquanto "Exigir conta" estiver ligado. Aparece a nota de D5. |
| 52 | `52-todas-as-configuracoes-1440.png` | `real-52-…png` | IGUAL | — |
| 54 | `54-clique-no-celular-1440.png` | `real-54-…png` | IGUAL | "✎ Capa" ao passar o mouse. |
| 55 | `55-simular-fechada-1280.png` | `real-55-…png` | IGUAL | — |
| 70 | `70-celular-inicio-claro.png` | `real-70-…png` | IGUAL | A mais, o selo "Tudo salvo". |
| 71 | `71-celular-inicio-escuro.png` | `real-71-…png` | IGUAL | — |
| 77 | `77-celular-horarios.png` | `real-77-…png` | DIFERENTE → **corrigido** | **Defeito real no celular.** A folha cheia ficava ATRÁS do cabeçalho e da barra do app: o título, o X e "Salvar semana" sumiam. A causa é `.app-section-swap { isolation: isolate }` abaixo das barras, medido pela sonda `r2-bench/probe-stack.mjs`. **Corrigido**: enquanto uma folha cheia está aberta, a seção sobe acima das barras (`storefront-shell.css`). |
| 78 | `78-celular-como-recebe-confirmacao.png` | `real-78-…png` | PRÓXIMO (corrigido) | A mesma correção do 77. "Manter ligado" vem primeiro, com o foco. |
| 80 | `80-celular-todas-as-configuracoes.png` | `real-80-…png` | DIFERENTE → **corrigido** | O mesmo defeito do 77, e a Sinapse cobria o "›" da paginação. **Corrigido**: o índice cede o canto no celular. |

**A medida final da bancada** (`r2-bench/capture-real.txt`, 15:17, sobre o mesmo `dist` que os gates mediram):
- em todos os 34 estados, a página não rola: a altura rolável é igual à janela, e a largura também, descontada a barra;
- nos 17 estados com painel aberto, o corpo do painel tem transbordo 0 (`corpo+0`);
- nos 2 estados com índice aberto, o índice tem transbordo 0 (`indice+0`).

Tudo o que a bancada corrigiu passou pelos gates **depois** da correção:
- build hermético mais os testes do web (3.937/3.937);
- design, tokens, i18n, a11y e bundle;
- o gate do painel, claro e escuro, de novo (§6).

## 6. Gates (comando → cauda). Recibos brutos ao lado

Ordem no tempo, porque importa:
- o `gate:local` rodou das 13:11 às 13:44, e todo arquivo de código tocado antes disso entrou nele;
- depois disso, só mudou o painel, por causa da bancada:
  - `storefront-panels.css` (14:13 e 14:50);
  - `welcome/WelcomeWhy.tsx` (14:50, classe `is-calm`);
  - `storefront-club-teaser.css` (14:58);
- tudo o que lê esses arquivos rodou **de novo, depois da última mudança**:
  - typecheck e lint do web, 14:51–14:53 (só o `.tsx` pesa para eles, e ele é de 14:50);
  - `check-frontend-contracts --app=web`, 15:00–15:03 (build hermético + 3.937 testes);
  - `check-web-quality`, 15:03;
  - o gate de navegador do painel: claro 15:03–15:09, escuro 15:09–15:15;
  - a bancada inteira, até 15:17.

  Os horários estão nos recibos.

| Comando | Resultado | Cauda | Recibo |
|---|---|---|---|
| `pnpm gate:local -- --required` (PowerShell; `WORKFLOW_LINT_DOCKER=1`; DB e Redis locais) | **52/53** | `[gate:local] FALHA em 1 etapa(s) (32.3 min): x contratos da vitrine publica` → `JS TOTAL Brotli 253218 > 252425`. API: 737 suítes, **10.507/10.507**. Integração: **145 suítes / 1.184**. Front: 3.937/3.937. Vitrine: 1.437/1.438. Conta nova: 40/40. | `r1r2-gate-local.txt`; 1ª rodada em `r1r2-gate-local-run1.txt`: 3 falhas, duas corrigidas aqui (D11 e um lint do spec) |
| `node scripts/check-frontend-contracts.mjs --app=web` (depois da última correção) | PASS | `# tests 3937 # pass 3937 # fail 0`, `exit=0` | `r1r2-gate-web-frontend-contracts.txt` |
| `node scripts/check-web-quality.mjs --only=bundle,security,secrets,a11y,design,tokens,i18n` | PASS 7/7 | Entregas 399,91/400 KiB (111 respostas); Configurações 384,49 KiB (122 respostas) | `r1r2-gate-web-quality.txt` |
| `pnpm --filter @restaurant-os/web typecheck` e `lint` | PASS | `exhaustive-deps: 35/39`, `status: PASS` | `r1r2-gate-web-typecheck-lint.txt` |
| `node scripts/check-web-browser-quality.mjs` (claro) | **0 falha de qualidade** (o caso `settings-storefront` inteiro limpo); 25 regressões estruturais **iguais às da base** | `WEB_BROWSER_QUALITY_FAILED` só com `structural regression…` | `r1r2-gate-web-browser-light.txt` × `…-BASE-1e567491-light.txt` |
| `node scripts/check-web-browser-quality.mjs --theme=dark` | Idem | Idem | `r1r2-gate-web-browser-dark.txt` × `…-BASE-1e567491-dark.txt` |
| `node scripts/check-menu-browser-quality.mjs` (beta) | 10/10 percursos | Só X16: 248 / 264 ms | `r1r2-gate-menu-browser-beta.{txt,json}` |
| `… --include-conditional-online-payment` | 14/14 | `pix-online` e `card-online` no celular e no desktop: 1 pedido cada, cartão `tokenRequests=1`. Só X16. | `r1r2-gate-menu-browser-online.{txt,json}` |
| `… --include-conditional-public-link` | 16/16 | `coupon-applied`, `coupon-refused` e `voucher-on-delivery` passam. Só X16. | `r1r2-gate-menu-browser-public-link.{txt,json}` |
| `node scripts/check-menu-payment-recovery.mjs` | **PASS** | `"ordersCreated": 1, "chargesCreated": 1, "sameKey": true, "tokenRequests": 1` | `r1r2-gate-menu-payment-recovery.txt` |
| `node scripts/check-menu-coupon-journey.mjs` | **PASS** | `menu-coupon-journey: PASS (8 caso(s))` | `r1r2-gate-menu-coupon-journey.txt` |
| `node scripts/check-menu-deploy-recovery.mjs` | **PASS** | `menu-deploy-recovery: PASS (3 caso(s))` | `r1r2-gate-menu-deploy-recovery.txt` |
| `node scripts/check-courier-browser-quality.mjs` (o portal mudou de minificador) | **PASS** | `exit=0` | `r1r2-gate-courier-browser.{txt,json}` |
| `pnpm test:synthetic-monitor` | **PASS** | `# tests 24 # pass 24 # fail 0` | `r1r2-gate-synthetic-monitor.txt` |

## 7. Pagamento: o que um revisor de pagamento deve ler

1. **F5** (`coupons.service.ts`, `redeemOnAccept`, feito pela API). Li o diff:
   - o pedido com cobrança `PAID/SETTLED` debita o cupom **acima** do teto e é aceito;
   - o pedido sem pagamento continua recusado;
   - a consulta só roda no ramo do estouro, dentro da transação do aceite.

   Não achei defeito. Ele decide se um pedido pago é aceito, então precisa de um segundo par de olhos antes do merge.
2. **`serve.mjs`** (R1 da loja, m5): repinado de `0bc6cb58…` para `c90f9f16…`, com o motivo escrito ao lado do pino. O CSP saiu byte a byte igual, e o cartão segue cobrando com `deviceId` (gate online).
3. **Nesta integração**:
   - nenhum bloco `[freeze:…]` mudou;
   - `vite.config.ts` mudou fora dos blocos;
   - o Money Core que entra no bundle é o **mesmo código** do `dist`, porque o `dist` é compilado do `src` pelo `build:packages`, que roda antes de todo gate;
   - `payment-rail-freeze` (loja 6/6 e API) está verde dentro do `gate:local`.
4. **m2** (falha da carteira depois da reserva) **continua aberto**, como a API documentou (`docs/runbooks/loja-conta-do-cliente.md` §7.2). Pede a coluna `providerAttemptedAt`, que mexe em `payments/**`.

## 8. O que fica aberto (e de quem é)

1. **Você: o teto do JS da loja.** Recomendo antecipar da R3 a remoção do render antigo do `DoneScreen`: medidos −1.696 B, o teto fica verde com ~900 B de folga.
   - Achado lateral: os 7 casos de recibo do `receipt-progress` (PUB-03) e o `aria-current` do `pub03-contract` testam **esse render morto**. O render que o cliente vê de fato (`TrackingScreen`) não tem esses testes.
   - Migrá-los é a parte cara, e pede revisão de pagamento (3DS, Pix). Leem o texto do `DoneScreen.tsx`:
     - `receipt-progress`, `paid-seal`, `refund-pending` e `scheduled-order` (`*.behavior.test.ts`);
     - `3ds-challenge-origin`, `pix-resume-contract`, `pub03-contract` e `payment-rail-freeze` (`*.test.mjs`).

     Cada asserção precisa ser conferida contra o render que sobra. Por isso não fiz isso nesta integração.
   - Os estados `doorCode` e `rejectReason` só aparecem no render morto. Vale conferir se o acompanhamento novo perdeu a recusa com motivo.
2. **Você/alguém: revisar e regravar a baseline estrutural** das 25 regressões que já existiam (`pnpm check:web:browser:update`), depois de olhar as capturas.
3. **X16 (INP no celular)**: frente própria.
4. **Exigir conta com reCAPTCHA**: a loja só sabe entrar com Turnstile. Se um dia o `CAPTCHA_PROVIDER` virar `recaptcha`, a API precisa tratar o login como indisponível para a loja. Produção usa Turnstile.
5. **Proteção › Um pedido a 1024×768**: transborda 29 px (resíduo de B, fora dos estados do gate, decisão de manter os três tetos sempre visíveis).
6. **Fixture do gate**: não tem a conta do MP nem as mesas. A bancada mostra "não conseguimos ler" e "0 mesas", que é o comportamento certo, não o do desenho.
7. **Ordem de deploy** (da API): a migração `20261002120000_loja_r1_conta_e_capa` entra pelo serviço `api` antes dos workers. Nenhuma variável nova é obrigatória. Reset-access precisa de `CUSTOMER_ACCOUNT_PUBLIC_ORIGIN` ou `PUBLIC_STORE_ORIGIN`; sem nenhuma das duas, responde 503.
8. **Para o commit**: as deleções (`git rm`) precisam entrar no índice junto com o resto. O gate já não depende disso.
