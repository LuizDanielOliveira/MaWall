# CONTINUAR — Campanha Loja App v5

> **Comece por aqui.** Este topo foi reescrito em 03/10/2026, no fechamento da campanha de correções
> (ondas R0 a R4) e do app do Mac. Ele vale sobre tudo o que vem abaixo. O topo anterior, de 02/10, está
> logo depois, sob **[HISTÓRICO — superado em 03/10]**. Nada foi apagado.
> Horários em UTC (Brasília = UTC−3). O que não foi medido está escrito **NÃO VERIFICADO**.

## Estado medido em 03/10/2026

**Em uma frase (atualizado em 04/10, 07:05 UTC):** as ondas R0, R1+R2, R3, R4 e R5 e o app do Mac estão na
`main` (`ff3bbbf9`) e em produção. O que falta depende do dono (seção "Com o dono"). A frente seguinte é o
desempenho do app no Mac Intel (branch `perf/desktop-mac-intel`, relatórios em
`auditoria/desktop-mac-20261004-desempenho/`).

### R5 — fechamento (NA MAIN E EM PRODUÇÃO, 04/10)

> **Mesclada** como `ff3bbbf9` = PR [#415](https://github.com/LuizDanielOliveira/MaWall/pull/415), em 04/10 às 06:4x UTC.
> Deploy vigiado até o fim: `storefront` e o painel `MaWall` em **SUCCESS** no `ff3bbbf9` às 07:02:40 UTC; a API
> e os workers ficaram em `215a0044`, porque a R5 não mexeu neles (SKIPPED, como esperado). `pedir.mawall.com.br/version.json`
> e o `app-commit` do painel respondem `ff3bbbf9`. Vigia externo re-marcado para `ff3bbbf9` (roster: api `215a0044`,
> web e menu `ff3bbbf9`; versão `ce3187a2…`, raiz 404). Canário HEALTHY às 06:46 e 07:01.

A verificação final independente ([FECHAMENTO-2026-10-03.md](FECHAMENTO-2026-10-03.md)) deu VERMELHO só
por defeitos de tela que a galeria final achou. A R5 trata esses defeitos e fecha a dívida de repositório.
Branch: `fix/loja-v5-r5-fechamento`, a partir de `c5dbbc63`.

- **Loja (A1–A5 da galeria final):**
  - o aviso "Saiu para entrega" com 3 linhas;
  - o checkout a 200% de texto rolando para o lado;
  - o "Tentar novamente" do Clube sem estilo;
  - as folgas do botão do cupom e das linhas da Conta;
  - o gate da loja passando a visitar essas telas.
- **Repositório:** relatório em [r5-repositorio.md](correcoes-20261002/r5-repositorio.md).
  - os recibos de #401–#409 versionados (m13);
  - o lockfile das ferramentas do build do Mac;
  - as correções de documentação que o verificador listou;
  - a limpeza das chaves `storefrontV5` provadas sem uso.
- **Loja, relatório:** [r5-loja.md](correcoes-20261002/r5-loja.md) (A1–A5, 1j e 1y com antes e depois; JS total
  246.203 B, teto 246.246 sem mudança).
- **Integração e prova única (03/10, 22:10–23:23 de Brasília, sem commit):** [r5-gate.md](correcoes-20261002/r5-gate.md).
  Veredito **verde depois das correções**: `gate:local --required` 53/53; loja beta, online e link público PASS;
  37 estados de mensagem com 0 violação; painel inteiro no contêiner Linux 185/185 nos dois temas; revisão de
  pagamento do diff do cartão salvo aprovada. A galeria DoD20 foi refeita na árvore da R5, com 0 violação e
  0 rolagem lateral (fotos de antes em `galeria-final/antes-r5/`).
- **Revisões e fixer (04/10, 00:00–01:30 de Brasília, sem commit):** pagamento aprovou com notas
  ([r5-review-payment.md](correcoes-20261002/r5-review-payment.md)); UX aprovou com correções
  ([r5-review-ux.md](correcoes-20261002/r5-review-ux.md)): 2 maiores, os Cupons a 200% e a linha "Cartão
  pronto para confirmar" com 3 linhas a 360 px (os dois já no ar). O fixer
  ([r5-final.md](correcoes-20261002/r5-final.md)) consertou os 2 maiores e 3 menores seguros, deixou o título
  do expirado neutro ("O pedido expirou") e pôs guardas que reprovam a produção atual. Prova final **verde**
  numa árvore só: `gate:local --required` 53/53, loja PASS, 40 estados de mensagem com 0 violação, painel
  185/185 nos dois temas; JS total 246.188 B (teto 246.246). O [FECHAMENTO](FECHAMENTO-2026-10-03.md) ganhou a
  seção "Atualização R5". Novo com o dono: o corpo do expirado ("Nada foi cobrado") num ticket pago que expira.

### Produção

Leitura feita em 03/10, entre 21:53 e 22:04, sem nenhuma escrita: GET público, `railway deployment list`,
`railway variables` (só nomes e chaves públicas; nenhum segredo impresso), `railway logs` e `wrangler versions list`.

| Item | Estado | Prova |
| --- | --- | --- |
| `main` | **`c5dbbc63`** = PR [#414](https://github.com/LuizDanielOliveira/MaWall/pull/414) (app do Mac), squash às 21:51:30. Logo antes, **`215a0044`** = PR [#413](https://github.com/LuizDanielOliveira/MaWall/pull/413) (R4), às 21:47:08 | `gh pr view` |
| Código dos serviços | **`215a0044`** (R4). O #414 só mexeu em `apps/desktop`: os 8 serviços da Railway marcaram o deploy dele como SKIPPED | `railway deployment list` |
| Frota | Os 7 serviços (API `intelligent-charm`, `restaurant-os-worker`, `-worker-outbound`, `-worker-analytics`, `-kafka-consumer`, `storefront` e o painel `MaWall`) em **SUCCESS** no `215a0044`, lidos às 22:04. Às 21:54, o worker e o painel ainda estavam na fila e dois workers em build. O `synthetic-monitor` não teve deploy da R4 e segue no build anterior | `railway deployment list` em laço |
| Loja | `https://pedir.mawall.com.br/version.json` → `215a0044…`, `builtAt` 21:48:40 | GET 21:53 |
| Painel | `https://restaurant-os.up.railway.app/version.json` → `215a0044…`, `builtAt` 21:58:51 (às 21:53 ainda respondia `93533cfd`, da R3) | GET 21:59 |
| API | `GET /api/health/ready` → 200: banco conectado, filas e canal de alerta "up" | GET 21:54 |
| Migração da R4 | `20261003120000_loja_r4_agendamento_desligado` roda no pré-deploy da API (`db:migrate:deploy`, em `restaurant-os/deploy/railway/api/railway.json`), e o deploy da API em `215a0044` terminou SUCCESS. Efeito: agendamento desligado em todas as filiais | deploy list |
| Vigia externo | Re-marcado em `215a0044` às 22:03:34 (versão `bcda677c-26a2-4745-b018-468c41d031ae`, 100% do tráfego). A raiz responde 404 (etiqueta válida) às 22:04 | `wrangler versions list`; raiz do worker → 404 |
| Canário de pedido | **HEALTHY** em todos os 13 ciclos lidos, de 19:00 a 22:01. O de 22:01:05 já foi depois do deploy da R4 | `railway logs -s synthetic-monitor` |
| Login do cliente | Telefone + senha **ligado** (`PUBLIC_CUSTOMER_PASSWORD_LOGIN=true`). SMS/OTP **desligado** (`PUBLIC_CUSTOMER_LOGIN=false`) e fora da loja e da aba desde a R3 | `railway variables` da API, 21:55 |
| Captcha | `PUBLIC_CHECKOUT_CAPTCHA_PROVIDER=turnstile` | idem |
| Funções da loja | `PUBLIC_TABLE`, `PUBLIC_COUPON`, `PUBLIC_PIX_ONLINE`, `PUBLIC_CARD_ONLINE` e `CUSTOMER_SAVED_CARDS_ENABLED`: todas `true` | idem |
| IP real e canário | `TRUST_PROXY=100.64.0.0/10`. `SYNTHETIC_MONITOR_STORE_SLUG=monitorsintetico`. Presentes (valor não lido): `SYNTHETIC_MONITOR_ADMISSION_SECRET`, `STOREFRONT_CLIENT_IP_SECRET` | idem |
| "Redefinir acesso" (R1) | `CUSTOMER_ACCOUNT_PUBLIC_ORIGIN` e `PUBLIC_STORE_ORIGIN` presentes: a rota não responde mais 503 por falta de origem. Os tetos de cadastro por filial não estão definidos e usam o padrão (alerta 30/h, máximo 120/h) | idem |
| Pagamento real | Teste do dono em 02/10, ~17:40–17:50. **Pix de R$ 1,00: ok**, com 1 pedido e 1 cobrança liquidada (registro do orquestrador; não há recibo nesta pasta). **Cartão de R$ 0,10:** o Mercado Pago recusou (causa 4037, valor inválido) e o cliente ficou preso em "verificando". Isso virou o P0 da R3, corrigido na R3 e na R4. **Cartão real depois das correções: NÃO FEITO** (com o dono) | [r3-plan.md](correcoes-20261002/r3-plan.md), adendo |
| Loja `design` (piloto) | Reativação pendente desde 01/10 (Rel. D10). Estado da assinatura: **NÃO VERIFICADO** | — |

### O que cada onda entregou

**R0: PR #410, `1e567491`, 02/10 07:05.** O cupom de boas-vindas voltou a funcionar para o cliente novo. Ele
não some mais no cadastro nem no login dentro do checkout, e a recusa vem explicada, com saída. A API passou a
ver o IP real do cliente (ponte assinada mais `TRUST_PROXY`), o canário de pedido ganhou entrada própria e os
gates foram reparados. Relatório: [r0-final.md](correcoes-20261002/r0-final.md).

**R1+R2: PR #411, `8a4c7355`, 03/10 03:22.** Na R1, a conta do cliente ficou resiliente: recusa de senhas
fáceis; teto de cadastro por filial, que deixa o pedido entrar como visitante e avisa o dono quando bate;
"Redefinir acesso" e "Fale com a loja" pelo painel; aviso de privacidade `2026-10-02`; "Excluir minha conta";
e a loja que se recupera sozinha depois de um deploy. A R2 trouxe a nova aba **Configurações › Loja
pública**: sem rolagem, com 7 áreas, quadros de cartões e prévia de celular. As duas migrações foram
aplicadas à mão antes do merge. Relatórios: [r1r2-final.md](correcoes-20261002/r1r2-final.md) e
[r1r2-gate.md](correcoes-20261002/r1r2-gate.md).

**R3: PR #412, `93533cfd`, 03/10 10:39.** O cartão recusado ganhou resposta clara. A recusa do Mercado Pago
(o P0 do teste de R$ 0,10) agora diz "Nada foi cobrado" e oferece "Trocar para Pix", em vez de "verificando"
sem fim. A loja ficou mais fiel ao desenho (fotos de reserva, entrada, cupom). O checkout no celular ficou
rápido: o tempo de resposta ao toque caiu de 248–272 ms para 40 ms a 360 px. Toda mensagem passou a caber em
2 linhas, com guarda no gate. O login por SMS e o agendamento saíram da loja e da aba. O botão flutuante da
Sinapse foi desligado no painel. Relatórios: [r3-final.md](correcoes-20261002/r3-final.md),
[r3-polish.md](correcoes-20261002/r3-polish.md) (as 2 linhas) e
[admin-sinapse-off.md](correcoes-20261002/admin-sinapse-off.md).

**R4: PR #413, `215a0044`, 03/10 21:47.** A recusa do cartão agora vai até o acompanhamento. No checkout
aparecem o motivo e a saída certa: no valor, Pix; num dado errado, "Corrigir dados", sem perder o que foi
digitado. O acompanhamento diz "Cartão recusado / Nada foi cobrado" e oferece "Pedir de novo". Uma migração
desligou o agendamento em todas as filiais. O JS da loja voltou para baixo do teto aprovado: a loja mede
246.220 B, o teto agora é 246.246 B, e o aprovado era 246.525. A aba ganhou o contador "No celular: N linhas". A baseline do painel foi regravada depois
do "Aceito as 4", e o gate do painel ficou sem regressão. O texto padrão do Clube foi encurtado para 2
linhas. Revisão final de pagamento: aprovada, 0 bloqueador. Relatórios: [r4-final.md](correcoes-20261002/r4-final.md),
[r4-gate.md](correcoes-20261002/r4-gate.md), [r4-review-payment-final.md](correcoes-20261002/r4-review-payment-final.md)
e [r4-baseline-painel.md](correcoes-20261002/r4-baseline-painel.md).

**App do Mac: PR #414, `c5dbbc63`, 03/10 21:51.** O MaWall 0.1.0-beta.4 roda em Mac com chip Apple e com
Intel (macOS 13 ou mais novo). Não usa conta da Apple: tem assinatura ad-hoc e sai em `.zip`, guardado no R2.
A impressão térmica pelo CUPS está pronta, mas **não foi testada num Mac de verdade**. Por isso, no Mac, o
painel ainda imprime pelo navegador. Relatórios: [port.md](../desktop-mac-20261003/port.md),
[build.md](../desktop-mac-20261003/build.md) e [verify.md](../desktop-mac-20261003/verify.md) (verificador
independente: verde).

**Página /baixar: siteMaWall PR #2, 03/10 20:54.** `https://www.mawall.com.br/baixar` oferece o Windows
0.1.0-beta.3 e o Mac 0.1.0-beta.4. O Mac vem em dois arquivos: chip Apple (130.100.374 B) e Intel
(135.709.801 B). A página traz os 4 passos da primeira abertura no Mac e o SHA-256 de cada arquivo. O
`baixar.json` e o `macos/latest.json` foram relidos às 21:54. Relatório: [site.md](../desktop-mac-20261003/site.md).

### Decisões do dono que valem hoje

A tabela das decisões até 02/10 (S1–S47) fica no fim do [09-plan-v1.md](09-plan-v1.md), seção
"Decisões supervenientes". As que valem hoje, incluindo as de 02/10 à noite e de 03/10:
- **Pagamento:** "congelado" quer dizer **não pode parar de funcionar** (30/09). Visual e costuras
  auxiliares podem mudar, com diff, revisão de pagamento e re-pino explicado.
- **Login do cliente:** telefone + senha (mínimo de 5 caracteres) e e-mail para recuperação. O login por
  **SMS/OTP foi removido** da loja e da aba (02/10). O servidor mantém as rotas desligadas pela chave.
- **Conta exigida em todo pedido**, inclusive dinheiro e mesa (Rel. D3), mas com saída: se o login cair ou o
  teto de cadastro bater, o pedido entra como visitante e o dono recebe um alerta. A loja nunca fica sem pedido.
- **Cartão salvo continua ligado** (Rel. D1), com teste real feito pelo dono.
- **Agendamento removido** da loja e da aba (02/10) e **desligado em todas as filiais** pela migração da R4 (03/10).
- **Canário com entrada própria** (Rel. D6), sem captcha.
- **Aviso de privacidade versão 2026-10-02** (Rel. D2), redigido pelo Claude. Revisão jurídica recomendada.
- **Botão flutuante "Pergunte à Sinapse" desligado** no painel inteiro (03/10). A Sinapse continua na seção dela.
- **Toda mensagem em até 2 linhas** a 360 e 390 px, e botão nunca espremido (03/10). O gate da loja reprova
  quem passar, e a aba Loja pública mostra o contador.
- **As 4 mudanças estruturais do painel foram aceitas** em 03/10 ("Aceito as 4"): o menu ganhou "Sinapse
  Chegada"; Configurações no celular usa "Trocar seção"; Entregas V3; e a faixa de ícones do notebook baixo.
- **Mac sem conta da Apple** (03/10): assinatura ad-hoc, entrega em `.zip` e liberação em Ajustes ›
  Privacidade e Segurança.
- **Teto do JS da loja nunca sobe** (Rel. D7): hoje 246.246 B. Cada byte novo se paga com corte.
- **Processo:** squash sempre e redeploy só do serviço afetado (Rel. D11). Sem toast na tela de operação.
- **Loja:** mesa por QR ligada; Clube com arte 3D; sem avatar no topo; sem "Desfazer" na sacola; sem pausa
  nos banners. A aba Loja pública não rola, por desenho (Rel. D9).

### Com o dono (o que falta)

1. **Testar o cartão de verdade.** Fazer um pedido com cartão real de valor mínimo e depois estornar. Use
   R$ 5 ou mais: o Mercado Pago recusa R$ 0,10. Para testar o cartão salvo, ligue antes "Permitir cartões
   salvos nesta filial" no painel. Quem digita o cartão é sempre o dono.
2. **Testar o app num Mac de verdade**, inclusive a impressão na térmica pelo CUPS. Se imprimir certo, o
   próximo passo é aceitar `'darwin'` em `restaurant-os/apps/web/src/lib/desktop-bridge.ts` e no teste
   `desktop-bridge.test.mjs`. Só então o painel no Mac imprime direto, sem o navegador.
3. **Texto padrão do Clube: decidir.** O texto antigo ("Peça o que você gosta e troque seus pontos por
   recompensas.") dava 3 linhas a 360 px. A R4 trocou o padrão por "Peça e troque seus pontos por
   recompensas.", com 2 linhas. Falta decidir duas coisas. A frase nova fica, ou você prefere outra? E as
   lojas que já gravaram o texto antigo continuam com ele: trocamos no banco? Isso é escrita em produção;
   o SQL de contagem e de troca está em [r4-final.md](correcoes-20261002/r4-final.md) §5.
4. **Conta de desenvolvedor da Apple, mais tarde.** Com ela, o app do Mac sai assinado e notarizado, e some
   o passo "Abrir Mesmo Assim".
5. **Instalador do Windows beta.4, quando for conveniente.** O publicado é o beta.3. O código já está em
   beta.4, com o nome "MaWall para Windows e Mac". Falta gerar, publicar no R2 e atualizar a /baixar.

Decisões menores, já registradas, sem pressa:
- Reativar a loja `design` e escolher com quais produtos (Rel. D10).
- Revisão jurídica do aviso de privacidade, antes de muitas lojas usarem.
- Duas decisões de dinheiro, com revisão de pagamento: deixar de exigir pagamento online quando o Pix da
  plataforma cai (M-A) e o teto de estouro do cupom em pedido já pago (F5). Ver [r1r2-final.md](correcoes-20261002/r1r2-final.md) §6.
- Cartaz A4 da mesa: fazer numa onda própria ou tirar do SPEC da aba.
- O "Confirmar" da página do cartão fica abaixo da dobra com o teclado aberto. Mudar isso é decisão de desenho.
- A regra das 2 linhas no banner vale para o banner inteiro ou para cada texto?

### Pendências técnicas (não precisam do dono)

- **Galeria DoD20 (m14): feita** em `c5dbbc63`. São 70 fotos das 25 telas e dos 3 estados novos:
  [galeria-final/RELATORIO.md](galeria-final/RELATORIO.md), com o índice em
  `restaurant-os/docs/releases/evidence/loja-app-v5-screens/`. Ela achou A1–A5, que entram na R5:
  - A1: o aviso "Saiu para entrega" com 3 linhas a 390 px;
  - A2: o checkout de página única rola para o lado a 200% de texto;
  - A3: o "Tentar novamente" do Clube fica sem estilo e quase some no escuro;
  - A4: o código do cupom fica a 4 px da borda do botão;
  - A5: as linhas da Conta ficam sem folga interna.
- **Recibos de #401–#409 (m13): versionados na R5** em
  [recibos-codex-401-409/](recibos-codex-401-409/README.md), com 1.313 arquivos (16,8 MB). Segredos e
  dados pessoais foram varridos, e o que ficou de fora está listado com o motivo.
- **Lockfile do build do Mac: feito na R5.** O `package-mac.mjs` instala as ferramentas com `npm ci`, a
  partir de `restaurant-os/apps/desktop/build/mac-builder/`. Os zips do beta.4 não foram refeitos.
- **`delivery-pin-adjust`:** re-medir com um build que tenha `VITE_MAPBOX_PUBLIC_TOKEN`.
- **Chaves `storefrontV5`: 25 removidas na R5** (nos dois idiomas), com prova estática em
  [r5-repositorio.md](correcoes-20261002/r5-repositorio.md). O "~200" de antes vinha de uma busca que
  não via os modelos de chave dinâmicos. As outras 2.489 chaves ficam: são usadas, ou cobertas por
  modelo dinâmico, ou têm dúvida.
- **Cartão salvo com recusa por dado:** ao reabrir, o "Confirmar" não destrava (caso de borda).
- **"Pedir de novo"** só aparece com a memória do aparelho ligada. Sem ela, a saída é "Fazer outro pedido".

### Rotina de merge (sem GitHub Actions) — continua valendo

O repositório **não roda GitHub Actions** e não permite auto-merge: o PR não recebe check nenhum. A
produção auto-deploya da `main`. Por isso a prova local é a **única** barreira.

1. **Prova local**, pelo PowerShell, com o Node portátil na frente do PATH e
   `DATABASE_URL=TEST_DATABASE_URL=postgresql://restaurant:restaurant@127.0.0.1:5432/restaurant_os`,
   `REDIS_URL=redis://127.0.0.1:6379`:
   - `pnpm gate:local -- --required`, com `WORKFLOW_LINT_DOCKER=1`. São 53 etapas, ~33–38 min medidos. O
     gate não tem `--from`: se a energia cair na etapa 52 ou 53, rode as duas à parte, na mesma árvore
     (`pnpm --filter api --fail-if-no-match test:integration` e `pnpm test:fresh-account:gate`).
   - Se `apps/menu` mudou: `node ./scripts/check-menu-browser-quality.mjs` (beta), com
     `--include-conditional-online-payment`, com `--include-conditional-public-link` e com
     `--only-message-states` (as 2 linhas). Mais `check-menu-payment-recovery.mjs`,
     `check-menu-coupon-journey.mjs`, `check-menu-deploy-recovery.mjs` e `check-menu-mobile-operations.mjs`.
   - Se `apps/web` mudou: `check-web-browser-quality.mjs` claro e escuro, mais `--route=/app/settings`, e
     `node apps/web/scripts/measure-storefront-phone-lines.mjs`. A autoridade da baseline do painel é o
     contêiner Linux (`pnpm check:web:browser:rebaseline`); nunca regrave no Windows.
   - Se o portal do motoboy mudou: `check-courier-browser-quality.mjs`.
   - Navegador só pelo PowerShell e só segurando a trava `r3-browser.lock` (scratchpad da sessão).
   - Etapa que termina INDETERMINADA por timeout roda de novo sozinha, com a máquina quieta. Nunca suba o teto.
2. **Revisão de pagamento independente** antes do merge, sempre que a onda tocar em pagamento, em pinos de
   congelamento ou em `payments/**`.
3. **Recibos** em `auditoria/loja-app-v5/correcoes-20261002/` (LF), com os números no corpo do PR.
4. **Commit por caminho**, nunca `git add -A` com agente vivo e nunca o `pnpm-lock.yaml` vazio da raiz.
   `gh pr create` (às vezes trava mais de 100 s; nesse caso rode em segundo plano), depois
   **`gh pr merge <n> --squash`**: squash sempre (Rel. D11).
5. **Migração** que os workers precisam ao subir: aplicar antes do merge, à mão, com `prisma migrate deploy`
   (feito na R1+R2), porque os workers sobem antes do pré-deploy da API. Migração só de dados pode ir pelo
   pré-deploy (feito na R4).
6. **Vigiar a Railway** até o estado terminal dos 7 serviços no SHA novo:
   `railway deployment list -p e479532f-934b-48c4-a03b-e4fb52b685e2 -e production -s <serviço> --json` em laço.
   Use o CLI oficial `/c/Users/Luiz/AppData/Roaming/npm/railway`: `npx railway` resolve outro pacote.
   Se o `synthetic-monitor` não reconstruir, rode `railway redeploy --service synthetic-monitor --from-source`.
7. **Re-marcar o vigia à mão** depois que a frota convergir (o re-tag automático era do Actions). Em
   `restaurant-os/services/external-watchdog`:
   `GITHUB_OUTPUT=<arquivo> RELEASE_SHA=<sha> node ./scripts/emit-release-roster.mjs` e depois
   `pnpm exec wrangler deploy --tag <tag> --var "WATCHDOG_RELEASE_ROSTER:<roster>"`, com as linhas
   `roster=`/`tag=` do arquivo. Nunca use a tabela impressa. O roster lista só api, web e menu. Prova: a
   raiz do worker responde 404 (503 = etiqueta inválida) e `wrangler versions list` mostra a etiqueta nova.
8. **Sondas:** `version.json` da loja e do painel no SHA novo, `GET /api/health/ready` → 200, e o próximo
   ciclo do canário `HEALTHY`.
9. **Variável na Railway:** uma de cada vez, cada uma verificada até o estado terminal antes da próxima.
   O dono é avisado antes de ver qualquer vermelho. `TRUST_PROXY` é mudança de pagamento: refaça a sonda
   do XFF forjado sempre que mexer.

### Onde está tudo

| O quê | Onde |
| --- | --- |
| Índice da campanha (relatórios, recibos, design) | [correcoes-20261002/README.md](correcoes-20261002/README.md) |
| Análise de 01/10 (fonte dos X, m e Rel. D) | [analise-20261001/RELATORIO-ANALISE-MAIN-2026-10-01.md](analise-20261001/RELATORIO-ANALISE-MAIN-2026-10-01.md), com os anexos na mesma pasta |
| Verificação final de 03/10 e galeria DoD20 | [FECHAMENTO-2026-10-03.md](FECHAMENTO-2026-10-03.md) (saídas em `fechamento-20261003/`) e [galeria-final/RELATORIO.md](galeria-final/RELATORIO.md) |
| Recibos dos PRs #401–#409 (Codex) | [recibos-codex-401-409/README.md](recibos-codex-401-409/README.md), um PR por linha |
| Plano da campanha + decisões supervenientes | [09-plan-v1.md](09-plan-v1.md), seção final |
| Lei visual da aba Loja pública | [correcoes-20261002/design-aba/final/SPEC.md](correcoes-20261002/design-aba/final/SPEC.md) e [index.html](correcoes-20261002/design-aba/final/index.html) |
| Lei visual da loja | `restaurant-os/docs/mockups/loja-app-v5/Loja App.dc.html` ([README](../../restaurant-os/docs/mockups/loja-app-v5/README.md)) |
| Aviso de privacidade 2026-10-02 | [correcoes-20261002/aviso-privacidade-v2026-10-02.md](correcoes-20261002/aviso-privacidade-v2026-10-02.md) |
| Pacote das 4 mudanças do painel ("Aceito as 4") | [correcoes-20261002/r4-admin-regressoes/index.html](correcoes-20261002/r4-admin-regressoes/index.html) |
| App do Mac e /baixar | `auditoria/desktop-mac-20261003/`: [port.md](../desktop-mac-20261003/port.md), [build.md](../desktop-mac-20261003/build.md), [site.md](../desktop-mac-20261003/site.md) e [verify.md](../desktop-mac-20261003/verify.md). Código: `restaurant-os/apps/desktop` (o README tem o roteiro do Mac). Site: repositório `siteMaWall` (`baixar.html` + `baixar.json`) |

### Cole isto para começar a sessão nova

```
Leia o topo de C:\Users\Luiz\Documents\GitHub\MaWall\auditoria\loja-app-v5\CONTINUAR-LOJA-APP-V5.md
(estado medido em 03/10) e o índice correcoes-20261002\README.md. A campanha de correções (R0 a R4)
está na main e em produção: os serviços rodam 215a0044 e a main é c5dbbc63 (app do Mac). A onda R5
(branch fix/loja-v5-r5-fechamento) estava em andamento: confira se ela já entrou na main. O resto
está em "Com o dono" e em "Pendências técnicas". Antes de mexer, confira a
produção só lendo: version.json da loja e do painel, railway deployment list e o canário HEALTHY.
Sem GitHub Actions: siga a "Rotina de merge" deste arquivo. Pagamento não pode parar de funcionar.
Toda mensagem cabe em até 2 linhas a 360 e 390 px.
```

---

## [HISTÓRICO — superado em 03/10] Estado medido em 02/10/2026

> **[OBSOLETO 03/10]** Retrato de 02/10, ~17:25 UTC, preservado como estava. Depois dele, a R1+R2 (#411),
> a R3 (#412), a R4 (#413) e o app do Mac (#414) entraram na `main`. O estado vigente está no topo.
> Nos títulos que enganariam quem lê, há uma nota **[OBSOLETO 03/10]**.
>
> Nota original do topo de 02/10:
>
> **Comece por aqui.** Este topo foi reescrito em 02/10/2026, na onda R4 da campanha de
> correções, com o estado **medido**. Ele vale sobre tudo o que vem abaixo. O texto antigo
> foi preservado como histórico. O que ficou falso está marcado **[OBSOLETO 02/10]** no
> próprio lugar, e a lista completa está em "O que ficou obsoleto no texto antigo".
> Horários em UTC (Brasília = UTC−3). O que não foi medido está escrito **NÃO VERIFICADO**.

### Produção

> **[OBSOLETO 03/10]** Retrato de 02/10. A `main`, a frota, o vigia e as variáveis mudaram: veja "Produção" no topo.

| Item | Estado | Prova |
| --- | --- | --- |
| `main` | **`1e567491`** = PR [#410](https://github.com/LuizDanielOliveira/MaWall/pull/410) (onda R0), squash às **07:05** | `git log origin/main`; `gh pr merge 410 --squash` |
| Frota | Os 7 serviços (API `intelligent-charm`, `restaurant-os-worker`, `-worker-outbound`, `-worker-analytics`, `-kafka-consumer`, `storefront`, `MaWall`) em SUCCESS no `1e567491` às 07:22:01 | laço `railway status --json` até estado terminal |
| Loja no ar | `https://pedir.mawall.com.br/version.json` → commit `1e567491…`, `builtAt` 08:12:01 (rebuild causado pela variável da ponte) | relido em 02/10 17:10:45 |
| Vigia externo | **Re-marcado à mão** em `1e567491` às 07:22:59, versão `deafb652-e6c5-4e96-8b78-d51d231ddca1`; raiz responde 404 (etiqueta válida) | `emit-release-roster.mjs` + `wrangler deploy --tag` (receita em "Rotina de merge") |
| Canário de pedido (`synthetic-monitor`) | **HEALTHY desde 07:30:59** em todos os ciclos observados (07:46, 08:02, 08:16, 08:32, 08:46). Antes ficou **~29 h CRASHED**: de 01/10 02:17:50 até a última falha em 02/10 07:18:42, sempre `PUBLIC_CHECKOUT_CAPTCHA_REQUIRED` | log `synthetic_monitor_completed status=HEALTHY`; na API, `synthetic_monitor.admitted` com `sourceRefFingerprint`, sem IP |
| Admissão própria do canário (Rel. D6) | `SYNTHETIC_MONITOR_ADMISSION_SECRET` (64 hex, próprio) na API e no `synthetic-monitor`, mais `SYNTHETIC_MONITOR_STORE_SLUG=monitorsintetico` na API, gravados às 07:23. Só admite retirada + dinheiro na entrega + "para agora", sem cartão e sem mesa. A filial-sentinela não exige conta nem login (banco de produção, leitura só, 07:12). O monitor precisou de `railway redeploy --service synthetic-monitor --from-source` (07:28): as watchPatterns dele não o tinham reconstruído | `correcoes-20261002/r0-final.md` §2.1 e §7 |
| Ponte do IP real (X11) | `STOREFRONT_CLIENT_IP_SECRET` (64 hex, o mesmo valor) na API **e** no `storefront`, gravado às 08:10; os dois em SUCCESS às 08:10. Sonda sem credencial `POST /api/public/v1/s/design/auth/session/refresh` pela loja → 401 com `clientIpBridge=accepted` e `kind=public` | log `http.request.completed` de 08:15:20 |
| `TRUST_PROXY` | **`100.64.0.0/10`** na API desde 08:15:50 (era `127.0.0.1/32`). Antes da troca, o log mostrava `kind=private` com `peer=cgnat`: o X11 estava confirmado. **Sonda decisiva** às 08:46:17, com `X-Forwarded-For: 198.51.100.7` e `X-Real-IP: 198.51.100.8` escritos à mão → `kind=public`, `peer=cgnat`, `hops=2`, nunca `documentation`. O canário seguiu HEALTHY depois da troca | log da API, decodificado comparando os campos `*Fingerprint` com o sha256 de cada valor candidato |
| Rastreio v5 | `TRACKING_V5_KEYS_EMIT_AFTER=2026-10-02T00:00:00Z` já passou. Cada ciclo do canário faz um pedido, acompanha e cancela, então o acompanhamento depois da virada está provado | logs do canário |
| Captcha (Turnstile) | **LIGADO**: `PUBLIC_CHECKOUT_CAPTCHA_PROVIDER=turnstile` desde o #403 (01/10 ~02:00). Ativo em 02/10 07:18, provado pela recusa do canário antes da admissão própria | leitura da Railway de 01/10 14:07:59 + log do canário |
| Login do cliente | Por **telefone + senha**: **LIGADO** (`PUBLIC_CUSTOMER_PASSWORD_LOGIN=true`; essa capacidade só resolve `true` com captcha ativo). Por **SMS/OTP** (`PUBLIC_CUSTOMER_LOGIN`): **DESLIGADO**, por decisão do dono | leitura de 01/10 14:07:59; **não relida depois** |
| Mesa por QR | `PUBLIC_TABLE=true` nos 5 serviços desde 01/10 10:50 | idem |
| Cupom, Pix online, cartão online | `PUBLIC_COUPON=true`, `PUBLIC_PIX_ONLINE=true`, `PUBLIC_CARD_ONLINE=true` | idem |
| Cartão salvo (carteira) | `CUSTOMER_SAVED_CARDS_ENABLED=true` na API, **mantido por decisão do dono** (Rel. D1, 01/10 23:56). **Teste real PENDENTE**, feito pelo dono no celular, porque ele é quem digita o cartão. Antes do teste, ligar "Permitir cartões salvos nesta filial" no painel. O padrão é desligado e, sem ele, o pedido com `savedCardId` é recusado antes de gravar | leitura de 01/10 (relatório de análise, anexos A e V); não relida |
| Pagamento real | **Nenhum Pix nem cartão real provado depois do #404.** O Pix está provado por suíte + gates. O cartão está provado por gates com dublê do SDK (`tokenRequests = 1`). Com o SDK real do Mercado Pago: **NÃO VERIFICADO** | `correcoes-20261002/r0-final.md` §5 |
| Loja `design` (piloto) | Em 01/10 02:24, o dono mandou deixar a reativação **pendente** (assinatura vencida em 30/09). Estado atual da assinatura: **NÃO VERIFICADO** | — |

### O cupom do cliente novo: causas medidas e correção (R0)

- **O relato.** Em 02/10 00:31, o dono explicou que o cupom falhava em aparelhos **sem conta**, que nunca tinham pedido. A primeira leitura (a regra "só no 1º pedido" contra uma conta antiga) estava errada.
- **Causa A: o cupom sumia no cadastro ou no login dentro do checkout.** A linha do tempo de 01/10 18:23–18:25 foi reconstruída com o banco de produção (só leitura) e os logs:
  1. cotações anônimas com o cupom;
  2. conta criada;
  3. cotações seguintes sem o código;
  4. 1º pedido gravado **cheio, em silêncio**;
  5. nova tentativa recusada com `NOT_FIRST_ORDER`.

  O mesmo aconteceu às 23:28 num Android. Como a Design exige conta, todo cliente novo perdia o boas-vindas.
- **Causa B: a API via o IP do proxy da Railway (X11).** Com `TRUST_PROXY=127.0.0.1/32`, a regra de IP do 1º pedido recusava quem nunca tinha pedido. Os tetos por IP (pedido, login, cadastro) ficavam divididos entre clientes sem relação nenhuma.
- **Causa C: a tela prometia um desconto que o servidor ia recusar**, para a conta que já tinha pedido. A lista mostrava "Válido / Aplicar" e a sacola mostrava o cupom "aplicado". A recusa só aparecia no último toque, com frase genérica e sem saída.
- **Correção (PR #410):**
  - **Loja:** o cupom escolhido sobrevive a login, cadastro, troca de retirada e entrega, troca de endereço, cotações simultâneas e recarga da aba. A recusa sempre vem explicada, com a saída "Remover cupom e fazer o pedido", e o rodapé espelha a mesma ação.
  - **API:** o pedido leva `confirmedCouponCode`, anunciado em `capabilities.couponConfirmation`. Um token sem o cupom confirmado vira `422 QUOTE_STALE` **antes** de qualquer escrita, reserva ou cobrança.
  - **Conta que já pediu:** o motivo aparece na cotação, na lista de cupons (privada, `no-store`) e no 422, só para conta autenticada e cupom público. A frase é "Só no 1º pedido — esta conta ou este telefone já fez pedido aqui".
  - **IP do 1º pedido:** a regra conta só tickets que usaram cupom de 1º pedido e ignora endereços de proxy. Com a ponte e o `TRUST_PROXY` novos (08:15), passou a enxergar o IP real.
- **Prova:** `check-menu-coupon-journey.mjs` passa 8/8 no build final e falha 7/7 em `6a7196bd`. Um dos casos é `welcome-register-new-pix`: 1 pedido `PIX_ONLINE` e 1 cobrança de R$ 28,80, que é o total com desconto. Detalhes em `correcoes-20261002/r0-final.md` §1–§2.
- **Para testar como cliente novo:** a regra "só no 1º pedido" vale por **telefone**. Use um número que nunca pediu na loja.

### Ondas da campanha de correção

> **[OBSOLETO 03/10]** R1+R2 (#411), R3 (#412) e R4 (#413) foram mescladas e estão em produção. O estado de cada onda está em "O que cada onda entregou", no topo.

A campanha nasceu da análise de 01/10 (`RELATORIO-ANALISE-MAIN-2026-10-01.md`, scratchpad da sessão
`3af1ba94`, pasta `analise-20261001/`; **ainda não versionado**).

| Onda | O que cobre | Estado em 02/10, ~17:10 |
| --- | --- | --- |
| R0 | Cupom do cliente novo, IP real, admissão do canário. Reparo dos gates: congelamento repinado com revisão, 3 rotas nos inventários, `reflect-metadata`, cascata CSS, entrada da Home de volta ao teto, gates de cartão exigindo `tokenRequests ≥ 1`, i18n e tokens do admin, textos de pagamento do admin lidos do estado real | **MESCLADA** (#410, `1e567491`) e **em produção**, com as variáveis aplicadas e verificadas (tabela acima). Prova: `gate:local --required` 53/53 com o teto temporário. Navegador: beta 10/10, online 14/14, link público 16/16, com o X16 como único vermelho. Recuperação de pagamento PASS, monitor sintético 24/24 |
| R1 | Conta resiliente: lista de senhas proibidas (X7); teto de cadastro por filial com alerta (Rel. D4); opt-in de marketing inutilizável sem telefone verificado (Rel. D5); "Fale com a loja" e "Redefinir acesso" pelo painel (X9); trava do "exigir conta" (X8: o admin recusa ligar sem login, e com o login fora do ar o pedido entra como visitante + alerta). Aviso de privacidade `2026-10-02`, "Excluir minha conta" e retenção de 24 meses (X12/m7). Recuperação de chunk depois de deploy (X13). Miúdos de pagamento: recusa tipada da carteira (m2), saída do `validityChange` (m3), `security.js` do MP só onde precisa (m5), cupom de ticket já pago honrado no aceite (F5 da R0). Deploy só do serviço afetado (Rel. D11). Campos que a aba nova consome (contratos c1–c7) | **IMPLEMENTADA, NÃO COMMITADA, EM PROVA** na branch `fix/loja-v5-r1r2` (base `1e567491`). A coluna ao lado é o **pedido aos agentes**. O que de fato entrou, contrato por contrato, está no relatório do integrador `correcoes-20261002/r1r2-gate.md` (02/10, 14:20 de Brasília). O m2 (carteira) **continua aberto**: pede uma coluna nova em `payments/**`. Migração nova e aditiva: `20261002120000_loja_r1_conta_e_capa`. "Redefinir acesso" precisa de `CUSTOMER_ACCOUNT_PUBLIC_ORIGIN` ou `PUBLIC_STORE_ORIGIN` na API; sem nenhuma das duas, responde 503 |
| R2 | Nova aba Configurações › Loja pública pela lei `correcoes-20261002/design-aba/final/SPEC.md` (esqueleto do P2, linguagem do P3, prévia do P1): paginador apagado; 7 destinos + "Todas as configurações"; quadros de até 6 cartões; painel com abas nomeadas; prévia de celular com 15 telas; caso `settings-storefront` no gate de navegador do painel | **IMPLEMENTADA, NÃO COMMITADA, EM PROVA**, na mesma branch. Passagens: `r2-A-handoff.md`, `r2-A2-handoff.md`, `r2-B-handoff.md`, `r2-C-handoff.md`. Bancada contra o desenho: `r2-bench/` |
| R3 | Loja contra o design, mais dívidas: devolver o teto do JS para 246.525 B; X16 (INP do checkout no celular); X17; m26–m36; sobras da R0 (IPv6 /64, pop-up para quem já pediu, aviso das 6 h) | **PLANEJADA.** O plano pronto para executar fica em `correcoes-20261002/r3-plan.md`, escrito em paralelo a esta R4. Começa assim que a R1/R2 entrar na main |
| R4 | Documentação: este topo, as decisões supervenientes no fim do `09-plan-v1.md` e o índice `correcoes-20261002/README.md`. Depois: a galeria DoD20 das 25 telas no SHA final (m14) e o versionamento dos recibos de #401–#409 (hoje em `C:/Users/Luiz/Documents/Codex/2026-09-30/…/work/`) e do relatório de 01/10 | Documentação **FEITA** em 02/10. Galeria e recibos **PENDENTES** |

**Prova da R1+R2 pelo integrador** (02/10, 13:11–14:20 de Brasília; relatório `correcoes-20261002/r1r2-gate.md`,
recibos `r1r2-gate-*`). Veredito do integrador: **VERMELHO por um item desta onda**. Os outros dois vermelhos já existiam na `main`.
- **`gate:local --required`: 52/53** em 32,3 min. API 737 suítes / 10.507 testes; integração com Postgres 145 suítes / 1.184; front 3.937/3.937; vitrine 1.437/1.438; conta nova 40/40.
- **O vermelho desta onda é o teto do JS:** `JS TOTAL Brotli 253218 > 252425`, ou seja, 793 B acima do teto temporário. A integração já cortou 1.417 B (de 254.635) sem tirar nada da loja. A saída medida é antecipar da R3 a remoção do "render antigo" do `DoneScreen`, que nunca aparece em produção: −1.696 B, e o teto fica verde com ~900 B de folga. **Precisa da decisão do dono**, porque o teto não sobe sem ele (Rel. D7).
- **Navegador da loja (beta 10/10, online 14/14, link público 16/16):** o único vermelho é o X16 (INP de 248–272 ms contra o teto de 200 ms), pré-existente. Recuperação de pagamento PASS (1 pedido, 1 cobrança, mesma chave, `tokenRequests = 1`). Percurso do cupom 8/8, recuperação de deploy 3/3, portal do motoboy PASS, monitor sintético 24/24.
- **Gate de navegador do painel:** o caso novo `settings-storefront` passa com **0 falha** nos 8 tamanhos × 2 temas. O vermelho são 25 regressões estruturais em `/app/delivery`, `/app/settings` (aba Geral) e `/app/settings/subscription`. A base `1e567491` gera **as mesmas 25 linhas**, byte a byte, nos dois temas: isso já existia (baseline de 24/09). Regravar a baseline depende de alguém olhar as capturas e rodar `pnpm check:web:browser:update`.
- **Pagamento:** os pinos de congelamento estão verdes e nenhum bloco congelado mudou na integração. O `serve.mjs` foi repinado (`0bc6cb58…` → `c90f9f16…`, m5), com o CSP byte a byte igual. O F5 (cupom de pedido pago aceito acima do teto) **pede um segundo revisor de pagamento antes do merge**.
- **Falta:** as 4 revisões (segurança, pagamento, fidelidade da aba, UX da loja) e o corretor, que ainda estão no roteiro da onda. Só depois disso vem o merge, pela "Rotina de merge".

### Teto do JS da loja: dívida com prazo

> **[OBSOLETO 03/10]** Dívida paga: a R4 deixou o teto em 246.246 B, abaixo dos 246.525 aprovados. O teto temporário de 252.425 B acabou.

`apps/menu/performance-budget.test.mjs` está com `totalJs` **temporário** em `251_401 + 1024` = 252.425 B
(Brotli Q11). Isso foi decisão do **orquestrador** em 02/10 07:02, sob a autorização geral do dono, para não
segurar a correção do cupom; o dono foi avisado às 07:13. A D7 do relatório ("reapertar") continua valendo:
a R3 devolve o teto para `238_333 + 8 * 1024` = 246.525 B. A entrada (Home) continua com catraca de
93.715 B (93.263 B na R0; 93.208 B na R1+R2). **O teto não sobe de novo:** cada byte novo da R1/R2 se paga
com corte na mesma onda. Em 02/10 14:20 de Brasília, a R1+R2 estava em 253.218 B, ou seja, 793 B acima. A saída
proposta pelo integrador é antecipar o corte do render antigo do `DoneScreen` (−1.696 B), e ela espera a decisão do dono.

### Rotina de merge (sem GitHub Actions)

> **[OBSOLETO 03/10]** Substituída pela "Rotina de merge" do topo, que acrescenta os gates da R3/R4, a revisão de pagamento e a migração antes do merge.

O repositório **não roda GitHub Actions** e não permite auto-merge: o PR não recebe check nenhum. A
produção auto-deploya da `main`. Por isso a prova local é a **única** barreira.

1. **Prova local**, pelo PowerShell, com o Node portátil na frente do PATH e
   `DATABASE_URL=TEST_DATABASE_URL=postgresql://restaurant:restaurant@127.0.0.1:5432/restaurant_os`,
   `REDIS_URL=redis://127.0.0.1:6379`:
   - `pnpm gate:local -- --required`, com `WORKFLOW_LINT_DOCKER=1` (o `actionlint` nativo trava no
     Windows). São 53 etapas, ~32–34 min medidos.
   - Se `apps/menu` mudou: `node ./scripts/check-menu-browser-quality.mjs` (beta), com
     `--include-conditional-online-payment` e com `--include-conditional-public-link`, mais
     `check-menu-payment-recovery.mjs` e `check-menu-coupon-journey.mjs` (e `check-menu-deploy-recovery`,
     depois da R1).
   - Se `apps/web` mudou: `check-web-browser-quality.mjs` claro e escuro, comparando com a base da `main`.
   - Etapa que termina INDETERMINADA por timeout roda de novo sozinha, com a máquina livre.
2. **Recibos** em `auditoria/loja-app-v5/correcoes-20261002/` (LF), com os números no corpo do PR.
3. **Commit por caminho**, nunca `git add -A` com agente vivo e nunca o `pnpm-lock.yaml` vazio da raiz.
   `gh pr create`, depois **`gh pr merge <n> --squash`**: squash sempre (Rel. D11).
4. **Vigiar a Railway** até o estado terminal dos 7 serviços no SHA novo (`railway status --json` em laço).
   Use o CLI oficial `/c/Users/Luiz/AppData/Roaming/npm/railway`: `npx railway` resolve outro pacote.
   Se o `synthetic-monitor` não reconstruir, rode `railway redeploy --service synthetic-monitor --from-source`.
5. **Re-marcar o vigia à mão** depois que a frota convergir (o re-tag automático era do Actions). Em
   `restaurant-os/services/external-watchdog`:
   `GITHUB_OUTPUT=<arquivo> RELEASE_SHA=<sha> node ./scripts/emit-release-roster.mjs` e depois
   `pnpm exec wrangler deploy --tag <tag> --var "WATCHDOG_RELEASE_ROSTER:<roster>"`, com as linhas
   `roster=`/`tag=` do arquivo. Nunca use a tabela impressa. Prova: a raiz do worker responde 404 (503 = etiqueta inválida).
6. **Sondas:** `https://pedir.mawall.com.br/version.json` no SHA novo, `GET /api/public/v1/s/<slug>/status`
   → 200, e o próximo ciclo do canário `HEALTHY`.
7. **Variável na Railway:** uma de cada vez, cada uma verificada até o estado terminal antes da próxima.
   O dono é avisado antes de ver qualquer vermelho. `TRUST_PROXY` é mudança de pagamento: refaça a sonda
   do XFF forjado sempre que mexer.

### Decisões do dono que valem hoje

> **[OBSOLETO 03/10]** Desde então: SMS e agendamento removidos, Sinapse flutuante desligada, regra das 2 linhas, "Aceito as 4" e Mac sem conta da Apple. Os 793 B acima do teto foram pagos. A lista vigente está no topo.

A tabela completa, com data, fonte e efeito, fica no fim do `09-plan-v1.md`, na seção "Decisões
supervenientes (registradas em 02/10/2026)". "Rel. Dn" = decisão do relatório de 01/10; "Dn" sem prefixo = decisão do plano. O essencial:
- **Pagamento:** "congelado" quer dizer **não pode parar de funcionar** (30/09). O visual e as costuras
  auxiliares podem mudar, com diff, revisão e re-pino explicado.
- **Conta:** login por telefone + senha (mínimo de 5 caracteres, sem regra de complexidade); e-mail para
  recuperação; SMS desligado. "Exigir conta" vale para **todo** pedido, inclusive dinheiro e mesa (Rel. D3).
- **Funções:** cartão salvo ligado, com teste real pendente (Rel. D1). Mesa por QR ligada. Clube com arte 3D.
  Sem avatar no topo. Sem "Desfazer" na sacola. Sem pausa nos banners. Sem agendamento na loja.
- **Aba Loja pública:** "sem scroll", feito pelo desenho e não por paginador (Rel. D9, R2). Nome "Loja
  pública". Agendamento guardado em Avançado. Sinapse visível com o canto reservado.
- **Processo:** squash e redeploy só do serviço afetado (Rel. D11). Canário com entrada própria (Rel. D6).
  Teto do JS reapertado na R3 (Rel. D7).
- **Pendentes:** o teste real de Pix, cartão e cartão salvo, feito pelo dono. A reativação da loja
  `design` (Rel. D10). A revisão jurídica do aviso de privacidade (recomendada). Os 793 B acima do teto
  na R1+R2 (antecipar o corte do `DoneScreen` ou esperar a R3).

### Atribuição e história dos merges (m15)

- **#399–#409** saíram de uma sessão do **Codex Desktop**, com a identidade git do dono. Os trailers
  "Co-Authored-By: Claude" dos squashes **#399, #400 e #401** foram herdados de commits antigos e
  **não** indicam autoria do Claude nesses PRs.
- Do **#402** ao **#409** a estratégia mudou de squash para merge commit, cada PR com um commit só de
  63 a 226 arquivos, e a história da `main` ficou duplicada.
- Do **#410** em diante, a regra é **squash** (Rel. D11). O #410 foi escrito nesta campanha pelo Claude, e o
  trailer dele é correto.

### Onde está tudo

> **[OBSOLETO 03/10]** A análise de 01/10 agora está em `auditoria/loja-app-v5/analise-20261001/`. A tabela vigente está no topo.

| O quê | Onde |
| --- | --- |
| Recibos, revisões e design desta campanha | `auditoria/loja-app-v5/correcoes-20261002/`, com índice em `README.md` |
| Relatório final da R0 | `correcoes-20261002/r0-final.md` |
| Lei visual da aba nova | `correcoes-20261002/design-aba/final/` (`index.html`, `SPEC.md`, `shots/`) |
| Lei visual da loja | `restaurant-os/docs/mockups/loja-app-v5/Loja App.dc.html` |
| Aviso de privacidade 2026-10-02 | `correcoes-20261002/aviso-privacidade-v2026-10-02.md` |
| Plano da campanha + decisões supervenientes | `auditoria/loja-app-v5/09-plan-v1.md` (seção final) |
| Plano da R3 | `correcoes-20261002/r3-plan.md` |
| Análise de 01/10 (fonte dos X/m/D) | scratchpad da sessão `3af1ba94`: `analise-20261001/RELATORIO-ANALISE-MAIN-2026-10-01.md` (não versionado) |

### Cole isto para começar a sessão nova

> **[OBSOLETO 03/10]** Cita a R1+R2 não commitada. Use o bloco "Cole isto" do topo.

```
Leia o topo de C:\Users\Luiz\Documents\GitHub\MaWall\auditoria\loja-app-v5\CONTINUAR-LOJA-APP-V5.md
(estado medido em 02/10) e o índice correcoes-20261002\README.md. A main é 1e567491 (R0 em produção).
R1+R2 estão NÃO COMMITADAS na branch fix/loja-v5-r1r2 e em prova: leia correcoes-20261002\r1r2-gate.md
(veredito do integrador) e as revisões/correção que vierem depois dele; nada mescla antes de a prova
fechar. Depois, R3 por correcoes-20261002\r3-plan.md.
Sem GitHub Actions: siga a "Rotina de merge" deste arquivo. Pagamento não pode parar de funcionar.
```

### O que ficou obsoleto no texto antigo

Nada foi apagado. Cada item abaixo também está marcado **[OBSOLETO 02/10]** no lugar:
- **"Correções após uso real — 30/09/2026 (em andamento)":** a branch `feat/loja-app-v5`/HEAD `736d2c87`
  foi mesclada pelos PRs #402–#409. Também ficaram falsos: `PUBLIC_CUSTOMER_PASSWORD_LOGIN=false`
  (hoje `true`), "Carteira permanece OFF" (hoje ligada, Rel. D1) e "Compra visitante permanece disponível"
  (falso nas filiais que exigem conta, Rel. D3). Continua valendo: SMS desligado e "não autenticar pelo número digitado".
- **"Limites externos e decisões que continuam vigentes":** "LOGIN permanece OFF" (o login por senha
  está ligado), "CAPTCHA fica OFF" (está ligado) e "TABLE permanece OFF" (`PUBLIC_TABLE=true`).
- **"Escopo deste registro e continuidade"** e **"Estado vigente das ondas":** superados pela tabela de ondas acima.
- **§0 "Como começar a sessão nova":** cita o PR #399 aberto. Use o bloco "Cole isto" acima.
- **§4 "Próximo passo (exatamente isto)":** descreve o merge do #399, que já aconteceu.
- **§5 "Regras que não se negociam":** continua valendo. Mudaram dois pontos: o gate leva ~32–34 min com
  `WORKFLOW_LINT_DOCKER=1`, e os gates de navegador são os da "Rotina de merge" acima.
- **§7 "Paredes externas":** W3 (captcha) resolvida; W5 (`PUBLIC_COUPON=true`) e W6/W8
  (`PUBLIC_TABLE=true`) ligadas; W9 (aviso) entra na R1.
- **§8 "Decisões assumidas":** caíram "OTP de 6 dígitos" (o login é por senha) e "cartão salvo FORA"
  (está ligado). O D1 do plano (teto de bytes) está reaberto como dívida da R3 (Rel. D7).

---

## [HISTÓRICO — superado em 02/10] Correções após uso real — 30/09/2026

> **[OBSOLETO 02/10]** Retrato de 30/09. A branch, o HEAD, a senha `false`, a carteira OFF e
> "compra visitante" abaixo não descrevem mais a produção. Veja o topo.

**Decisões e escopo mais recentes:** o dono escolheu **telefone + senha, com
e-mail para recuperação**, mantendo SMS desligado. A conta deve ser persistente
no tenant, com endereços próprios selecionáveis no checkout, pedidos, avaliações
e Clube. O novo acesso não pode adotar dados antigos apenas pelo telefone.
Também exigiu montagem travessa/pizza conforme o cardápio, stories com gestos,
carteira real e fidelidade extrema aos estados do Claude Design. Essas ampliações
ainda estão locais; o estado abaixo de publicação é histórico.

Checkpoint técnico: branch `feat/loja-app-v5`, HEAD `736d2c87`, mudanças locais
ativas de três agentes e coordenação. Migrações aditivas novas: auth por senha,
papéis/multiplicador do montador, produto vinculado ao cupom de recompensa e
perfil de pagamento no PSP. O candidato possui 291 diretórios de migração;
esse número não é uma consulta ao ledger de produção. Carteira permanece OFF
até prova externa e reconciliação da criação de customer com resposta perdida.
`PUBLIC_CUSTOMER_PASSWORD_LOGIN=false` preparada nos cinco serviços Railway
com `--skip-deploys`; não ativou conta, SMS nem reiniciou os processos.
Consulta visual ao projeto autenticado confirmou checkout com cards de endereço,
escolha Agora/Agendar em cartões, cartão 3D/campos, Pix e recompensas. Medidas e
capturas em `work/repair-public-proof/`; divergências não são aceitas por ter
passado teste de código. Ver [revisão vigente](ondas/repair-20260930-review.md).

Este checkpoint prevalece sobre a avaliação anterior: o uso real pelo dono
revelou bloqueio 503 de cotação/pedido, desvios visuais e configuração difícil.
Os gates históricos abaixo não certificaram uma compra real.

- Correção urgente mesclada na [PR #401](https://github.com/LuizDanielOliveira/MaWall/pull/401),
  runtime `0afce5fb0b301ddf0a731dc534109e071f308241`: o DTO transformado criava
  `orderProtocol: undefined` e o guard o tratava como protocolo incompatível.
  Campo ausente/undefined agora permanece visitante; null/contexto incompatível
  continua recusado. Prova dirigida: 115 testes em cinco suítes.
- API SUCCESS e ready/version 200 no SHA alvo, observado em 22:18:46 UTC.
  No navegador real, a cotação de entrega da loja Design calculou R$ 5,00
  para o endereço público da própria loja; nenhum pedido ou pagamento foi enviado.
  Os sete deployments chegaram a SUCCESS nesse SHA. Loja e painel foram
  reconstruídos explicitamente para o mesmo alvo; autodeploy restaurado em
  22:19:40 UTC. O vigia foi remarcado em 22:27:03 UTC, versão
  `4eddb2a4-9890-4a6d-a4ad-353e5786a245`; first-seen e quatro sondas saudáveis
  pós-retag foram observados às 22:30:00 UTC, coletados em 22:33:36 UTC.
- Configuração real da loja Design: três banners, seis stories ligados a produtos,
  quatro sugestões na sacola, tema claro, pratos da casa em destaque, horários
  diários 11:00–23:00, avaliações habilitadas e nota somente após dez avaliações.
  BEMVINDO10 preserva 30% e mínimo R$ 20; agora público/boas-vindas/primeiro pedido,
  uma utilização por telefone, teto 200 e validade até 31/10/2026 23:59 local.
  O pop-up foi observado no link público. Regras de pagamento foram preservadas.
- **Última decisão explícita do dono: SMS DESATIVADO por enquanto.** Preparação
  de conta verificada e integração Twilio pode ser concluída/testada localmente;
  não configurar credenciais nem enviar SMS. Não autenticar pelo número digitado.
  Compra visitante permanece disponível, sem acesso a histórico privado alheio.
- Ajustes do menu, painel em cinco etapas e integração de conta ainda são
  alterações locais em revisão. Não chamar de publicados antes do novo merge,
  rollout e provas. Checkout autoritativo continua `C:\Users\Luiz\Documents\GitHub\MaWall`,
  branch `feat/loja-app-v5`; preservar os muitos artefatos históricos não rastreados.

Recibos desta correção estão, por enquanto, no workspace da conversa:
`work/repair-p0-release/`, `work/repair-public-proof/` e
`work/repair-admin-preview-20260930/`. A fonte visual continua sendo os HTMLs
originais e o projeto Claude Design autenticado; não houve importação via MCP
Claude Design nesta retomada.

## Histórico da publicação anterior — 30/09/2026

**Publicação anterior verificada no perímetro dos recibos abaixo.** Não descreve as alterações locais de conta por senha, montador, Clube e carteira registradas no início deste documento. As decisões e flags desse retrato histórico não substituem o checkpoint mais recente.

| Identidade | SHA/horário |
| --- | --- |
| Runtime publicado pela PR #399 | `0d60a20c9147c9fb24380073a712cc6f950fbd70` |
| Merge da PR [#399](https://github.com/LuizDanielOliveira/MaWall/pull/399) | 2026-09-30T19:53:33Z |
| Candidato do gate e navegador locais | `6ed5a6f84db184ff1bff6c9c0775bbbb0b89a7cd` |
| Commit das evidências antes do merge | `71779e3aa8c8fbbc54a23deb130d749d9bef7bbb` |

A prova de origem distingue código validado, evidências e publicação: a árvore do head de evidências e a do merge coincidiram; o delta após o candidato foi de auditoria/evidências. Não se afirma equivalência binária entre builds: o SHA publicado muda nomes de chunks. A normalização CRLF→LF de nove textos e os atributos EOL ficaram restritos às duas pastas de evidência; hashes/bytes do índice foram revistos, sem mudar produto.

- Sete deployments **SUCCESS** no runtime exato, observado em 2026-09-30T20:22:45.951Z: [deployments.json](ondas/release-publication/0d60a20c/deployments.json).
- Cinco processos com configuração/strict e frota alinhados, coleta concluída em 2026-09-30T20:17:15.095Z: [schema-fleet.json](ondas/release-publication/0d60a20c/schema-fleet.json). Migration `20260930100000_contexto_duravel_do_pedido_na_mesa`, checksum e coluna/FK/CHECK foram verificados pelos stricts da fonte publicada. **286 é a contagem de diretórios versionados, não um COUNT SQL**; a frota isolada não substituiu os logs.
- Autodeploy original dos dois frontends restaurado em 2026-09-30T20:18:12.563Z. O recibo registrou **BUILDING naquele momento**; SUCCESS veio da consulta posterior, com o mesmo serviceId/deploymentId/SHA. Não foi repetida a restauração para fabricar sucesso: [frontend-autodeploy.json](ondas/release-publication/0d60a20c/frontend-autodeploy.json).
- Health público e versões da API/loja/painel, mais GETs e negativas de Design: [public-health.json](ondas/release-publication/0d60a20c/public-health.json) e [public-design.json](ondas/release-publication/0d60a20c/public-design.json).
- Vigia retag pela coordenação em 20:23:35 UTC, versão 2aa42530; as quatro sondas e first-seen pós-retag foram confirmados em 2026-09-30T20:31:04.745Z: [watchdog.json](ondas/release-publication/0d60a20c/watchdog.json). Raiz404 ou somente API/fleet não foram usados como conclusão da vitrine.
- Smoke **da loja pública**, produção, sessão anônima, sem fixtures e sem mutações de pedido/configuração, em 2026-09-30T20:38:23.118Z: [public-storefront-smoke.json](ondas/release-publication/0d60a20c/public-storefront-smoke.json). Telemetria automática de terceiros é distinta de operações de negócio. Painel real tem prova de version GET; seu funcional administrativo continua local com fixtures, sem alegar administração autenticada em produção.
- Fechamento do perímetro: [publication.json](ondas/release-publication/0d60a20c/publication.json), [source-identity.json](ondas/release-publication/0d60a20c/source-identity.json) e manifest. Nenhum recibo certifica pedido/cobrança/OTP real.
- Limite do navegador de prova: 4 avisos de segurança foram preservados nos dois viewports. O filtro HTTP local do Kaspersky alterou a CSP antes dos scripts; HTTP direto do servidor tem política válida. Não se alterou a aplicação nem o antivírus e não se declarou console global sem avisos. A presença/formato do perfil antifraude foi projetada apenas como booleanos, sem registrar seu valor.

## Validação local preservada

Gate final **53/53** no candidato6ed,32,2min; API713suítes/9.961testes, web3.831, menu1.218, integração143/1.110 e fresh-account40/40,17Redis limpas. Linux default/conditional **2/2**, orçamento **3/3** e galeria **25/25** têm identidades uniformes. Provas TABLE25/order14 e22 PNG revisadas são App real contra HTTPfixtures explícitas; não viraram PSP, review de produção ou pedido real por terem sido publicadas.

## Limites externos e decisões que continuam vigentes

> **[OBSOLETO 02/10]** Título antigo. "LOGIN permanece OFF", "CAPTCHA fica OFF" e "TABLE permanece
> OFF" deixaram de valer: o login por senha, o Turnstile e `PUBLIC_TABLE` estão ligados (veja o topo).

- Telefone continua **perfil local do aparelho**, sem autenticar conta por número ou expor dados privados/saldo. SMS Twilio pago futuro foi adiado pelo dono; LOGIN permanece OFF e WhatsApp fica fora desta etapa.
- CAPTCHA fica OFF por decisão técnica de compatibilidade de abas/descriptor/403/429. Widget preparado não é siteverify homologado. A ativação exige revisão e rollout próprios.
- **Piloto Design selecionado; ativação TABLE pendente.** TABLE permanece OFF; não houve QR/mesa OPEN/aceite/F5 reais nem pedido/cobrança de piloto. COUNT de filiais permaneceu inconclusivo com TLS verificado; não inferir gating de outras filiais pelo default do schema.
- **GET review com tracking token real e pedido até inbox não foram executados.** Publicar a rota e passar contratos/fixtures não fecha essa parte do DoD28. Não criar pedido, cobrança ou OTP para completar a tabela sem rotina explicitamente autorizada.
- R2 existente não deve ser duplicado. O inventário/GET/CORS tem escopo próprio; upload/ACL real e restrições/quota/consentimento Mapbox não são inferidos da presença das chaves.
- Helpers versionados em `release-tools/README.md`: schema **29/29** e conjunto **56** (12+7+29+8). O parser Railway reconhece campos promovidos, message vazio e nanossegundos, com filtros @code/@event mais textos antigos. Preserva whitelist, identidade, perfil, timestamps e falha posterior; pre-migration não substitui strict. Os números21/48 preservados no histórico abaixo descrevem a versão antiga, não o helper atual.

## Escopo deste registro e continuidade

> **[OBSOLETO 02/10]** Registro de 30/09. A ativação de TABLE e CAPTCHA já aconteceu (01/10).

Esta atualização na mesma `feat/loja-app-v5` contém **somente documentação/evidências**, em cinco documentos, recibos sanitizados e auxiliares de coleta. A coordenação preserva históricos, normalização LF, hashes e a separação entre runtime0d60, candidato6ed e evidências71779. O SHA documental posterior não representa uma versão nova dos serviços. Não repetir merge, deploy ou retag do produto ao retomar este registro; observar o contrato de entradas dos manifests antes de qualquer publicação futura.
Ativação Design/TABLE, SMS, CAPTCHA e evidência de review/inbox ficam como trabalhos explícitos posteriores. Pagamento/provedor/quantias/PAN/CVV permanecem protegidos; nenhuma dessas pendências autoriza mudar o trilho financeiro.

## Estado vigente das ondas

> **[OBSOLETO 02/10]** Superado pela tabela "Ondas da campanha de correção" do topo.

| Onda | Situação |
| --- | --- |
| 0/1 | Base previamente publicada; histórico abaixo |
| 2/3 | Implementadas, validadas localmente e código publicado0d60; funcionalidades com flagsOFF seguem seus limites |
| 4 | Painel publicado0d60/versionGET; funcional administrativo validado localmente com fixtures, não sessão real de produção |
| 5 | Gate53, Linux2, budget3 e galeria25 verdes; publicação e monitoração aprovadas no perímetro dos recibos |

Retomar das seções vigentes acima. O próximo passo antigo da seção4 abaixo é histórico e não deve repetir merge, deploy, restauração ou retag já executados.

---

## Histórico pré-publicação preservado — não usar como estado ou roteiro atual

O conteúdo abaixo é o retrato anterior à publicação da PR399. Termos como “pendente”, “não executado”, HEAD6ed, produção1ed8 e próximo merge referem-se àquela data. As reprovações e limites locais foram preservados sem relabelar recibos. O helper atual tem29 casos (conjunto56), enquanto21/48 abaixo eram os números anteriores à correção do envelope Railway.

## Checkpoint atual — 30/09/2026, antes da publicação da PR #399

**Retomar deste checkpoint e da seção 4.** O histórico das ondas 0/1 e do
primeiro deploy foi preservado abaixo; seus próximos passos e limitações não
descrevem automaticamente o produto atual.

**HEAD atual: 6ed5a6f8; snapshot de navegador: 6ed5a6f8.** Os dois ajustes encontrados após7d
(estilo de botões auxiliares do checkout e aviso de upload persistente)
foram corrigidos e tiveram provas dirigidas. As evidências7d permanecem
históricas. Validação local concluída: gate53/53, Linux2/2, orçamento3/3 e
manifesto25/25 no6ed. **Publicação ainda não comprovada.**

- Checkout autoritativo: `C:\Users\Luiz\Documents\GitHub\MaWall`, branch
  `feat/loja-app-v5`; checkpoint remoto observado nesta atualização
  `6ed5a6f84db184ff1bff6c9c0775bbbb0b89a7cd` (HEAD e origin/feat iguais).
  O único delta após o snapshot 6cf é `scripts/baselines/token-adoption.json`,
  uma atualização padrão de baseline LF, sem mudança de produto.
  PR [#399](https://github.com/LuizDanielOliveira/MaWall/pull/399), ainda draft no
  último retrato. Código das ondas 2–4 implementado; onda 5 em validação e
  preparação do rollout. **Merge e novo deploy ainda NÃO comprovados aqui.**
- O dono esclareceu que congelar pagamento significa **preservar seu
  funcionamento real**. Costuras auxiliares necessárias foram revisadas,
  testadas e registradas em `ondas/wave2-payment-continuity-adjustment.md` e
  `ondas/wave2-payment-table-captcha-adjustment.md`. Não alterar política de
  quantias, provedor, liquidação, arredondamento ou segurança PAN/CVV. Pins não
  são atualizados silenciosamente: cada mudança tem diff, motivo e regressões.
- Entrada atual por telefone é **perfil local do aparelho**, com consentimento,
  endereço e histórico locais. Não autentica uma conta existente pelo número,
  nem libera dados privados ou saldo. O dono adiou SMS até o plano Twilio
  adequado; adapter real preparado permanece desligado. WhatsApp fica fora
  desta etapa. `PUBLIC_CUSTOMER_LOGIN=false` nos cinco processos.
- O dono autorizou as variáveis Railway necessárias quando prontas e o **merge
  após validação**. Isso não substitui gates, observação da publicação ou escolha
  da filial. Só a coordenação executa writes, commit/push e merge.
- CAPTCHA permanece OFF por **decisão técnica de compatibilidade**, e não por
  ordem explícita do dono para desligá-lo. Ele pediu configurar quando pronto.
  Widget Turnstile managed/no_clearance preparado nos dois hosts públicos;
  nenhuma variável CAPTCHA Railway instalada. Abas antigas/descriptor e
  recusas upstream 403/429 exigem rollout compatível antes da ativação global.
- Há **286 diretórios de migrations locais**, incluindo
  `20260930100000_contexto_duravel_do_pedido_na_mesa`. Migration, coluna, FK e
  CHECK TABLE devem existir antes de qualquer consumidor novo, mesmo com a
  flag OFF. API migra primeiro; quatro consumidores aguardam/validam strict.
- `PUBLIC_TABLE=false` permanece nos cinco. A contagem agregada das filiais de
  produção não pôde ser obtida: TLS verificado recusou
  `SELF_SIGNED_CERT_IN_CHAIN`; zero SELECTs executados. O canal autenticado de
  variáveis não expôs CA pública PEM; leitura SSH noninteractive do caminho
  público oficial também foi recusada sem retornar certificado. Não reduzir
  TLS nem inferir dados pelo
  default false. O dono selecionou a filial pública **`design` como piloto**;
  ela ainda não foi ativada nem comprovada. A seleção não autoriza criar
  pedido/cobrança real para completar a evidência. Uma allowlist de filiais
  foi analisada em `work/wave5-table-allowlist-analysis.md`, sem implementação
  ou mudança de flag neste retrato; não bloqueia o rollout atual com TABLE OFF.
- R2 já existe: driver `r2`, bucket `mawall-media-production`, base
  `https://mawall-media-public.tisoudrop.workers.dev`; chaves reais usam `MEDIA_*`.
  Não criar bucket duplicado. Mapbox público está presente; presença não prova
  restrições de URL, quota ou consentimento. Evidência CORS/ACL/upload separada.
- Control plane Railway HTTP503 recuperou em 15:14:35 UTC; preflight de ambiente
  dos **cinco processos PASS às 15:15**, com variáveis reais só em RAM e papel do
  manifesto. Isso não prova migration aplicada ou deployment novo. Últimos
  sete SUCCESS observados ainda eram a fundação `1ed8e8ad`.
  Leitura renovada **19:13:11 UTC**: cinco PASS, candidato6ed proposto em RAM,
  zero mutações; sem DB/migration/ativação. Report separado
  `work/production-preflight-readonly.json`.
- Primeira rodada passou API **9.961 unidades** e orçamento de lint **880/880**,
  mas falhou etapa37 em cinco contratos admin, corrigidos em `ed7b59fa`.
  **Rodada2 passou etapas1–46**, API9.961/painel3.828; etapa47 ficou
  1.213/1.214 por expectativa antiga de ProductCard, depois corrigida (28 testes
  focados PASS); rerun menu **1.214/1.214**, navegação320/390 e S1 final passaram.
  Rodada3 em eaf foi interrompida pela coordenação na31, depois de30/53 PASS,
  após identificar Notification texto200 ilegível. Foi corrigida sem mudar
  ação/timer; fonte dirigida12/12 e prova App final confirmam palavras inteiras
  e fechar alcançável. Rodada4 em6cf falhou22 por baselineLF404563 desatualizada
  frente404746 (183bytes de styles.css). Reparo padrão, sem allow-regression,
  EOL4/4 PASS e revisão independente. **Gate53 final6ed PASS53/53**,32,2min,
  HEAD antes/depois igual6ed. Summary `work/wave5-gate-final-5.json`, registrado
  19:39:28UTC; API713suítes/9.961testes, painel3.831, menu1.218,
  integração143 suítes/1.110 testes e conta nova40/40,17 chaves Redis limpas.
  Log SHA256 `0554ddef7b6e8ad3b99fa3a3345afe7b1caba4179ce30794aa3ee8a8519e8712`.
  Não somar rodadas nem
  confundir as fases da seção8 com todo o programa histórico REL00.
- Build/receipt atual **6ed5a6f8**: source
  `1bd05a8de0a8c987196daa01fd7e7460e392268afaa06e44148807ad94eb720f`,
  artifact `a5f2c11100ed5e49f62b911d9c30f54b78f4097ef506eaf79ea353f68cd2e98a`,
  HTML `cd4decbc604dd86593906e1aa35736a759501ff380ecfa77b047c5b20e0d9267`.
  Linux default/conditional6ed **PASS/EXIT0**, janela exclusiva
  19:39:57.594–19:43:18.764UTC, baselineMutationfalse/distRebuildfalse e receipt
  antes/depois idêntico. Orçamento final6ed
  **3/3 PASS** pelo runner requerido: entry93.265/startup112.636/JS215.646/CSS47.450
  bytes Brotli, fontes111.552bytes. Os passesLinux anteriores6cf são históricos.
  Snapshot imutável da conversa:
  `work/wave5-candidate-6ed5a6f8-final/{dist,menu.json}`.
  TABLE **25/25** (quatro intenções presenciais +F5 sem segundoPOST) e order
  **14/14**,16 capturas, zero runtime/cleanup, no mesmo receipt. Foram revisadas
  as22 imagens dessas duas provas; Notice200 App tem mensagem 270px/326px,
  nove palavras inteiras e fechar 88×88 visível. Pares claro/escuro realmente
  diferem; tracking inclui desktop, texto200, forced-colors e total sem itens.
  Manifesto **25/25 estados e pares**, com oito reports no receipt6ed,
  gerado em `ondas/wave5-gallery-manifest.json`; fixture não é homologação externa.
  Foram replays diretos6ed, sem equivalência binária ou relabeling: o build
  incorpora SHA e muda chunks. Reports e22 PNG6cf preservados com hashes em
  work/wave5-order-evidence-6cf3c0c4. Provas78ff/eaf/7d/6cf são históricas.
  Integração canônica PG (etapa52), iniciada em c408/mesma API, aplicou286
  migrations no banco **local descartável**: **143 suítes/1.110 testes PASS**,
  745,99s, teardown confirmado. Etapa53 sequencial: **40 invariantes em40
  chamadas HTTP PASS**, banco descartável removido e17 chaves Redis do namespace
  limpas. São provas locais antecipadas; não somar rodadas parciais para
  declarar o gate53 final PASS. Mapa oficial:
  **1p Acompanhamento, 1q Avaliar, 1r Pedidos, 1s Cupons, 1t Conta, 1u Login**;
  Obrigado é estado extra real. HTTP fixtures não certificam PSP/ledger ou
  ativação de produção.

Fontes de continuação: `ondas/wave5-release-readiness-plan.md`,
`ondas/wave5-dod-matrix.md`, `ondas/wave5-backend-final-handoff.md` e os handoffs
S1–S5/A1–A3. Campos a preencher pela coordenação após prova: **merge;
migração TABLE/strict comprovados; sete deployments;
health/versões/smoke; vigia reetiquetado; desvios aprovados**.
Não transformar os286 diretórios versionados em contagem SQL aplicada. Helper
read-only preparado `work/wave5-schema-postdeploy-readonly.cjs`,21/21 ensaios:
frota/build alinhados isoladamente não bastam; sem logs estritos permanece
INCOMPLETE. Não executado remotamente neste checkpoint.
As cópias versionadas dos helpers e testes estão em
`ondas/release-tools/README.md`; os caminhos Windows são fixos e os48 ensaios
registrados são históricos, sem comprovar execução do rollout.
Último retrato de controle19:44:16UTC: autodeploy dos dois frontends
enabled/canEnable true; API/menu/admin continuam1ed8. Nenhuma pausa, merge ou
promoção executada neste registro. A coordenação fará a rotina autorizada.

---

> Arquivo de passagem de bastão. Uma sessão nova do Claude Code que ler SÓ este
> arquivo consegue continuar a campanha sem a conversa que a originou.
> Escrito em 30/09/2026. Tudo que está aqui foi medido, não suposto — onde algo
> não foi verificado, está escrito "NÃO VERIFICADO".

---

## 0. Como começar a sessão nova (cole isto)

> **[OBSOLETO 02/10]** Cita o PR #399 aberto. Use o bloco "Cole isto para começar a sessão nova" do topo.

```
Leia C:\Users\Luiz\Documents\GitHub\MaWall\auditoria\loja-app-v5\CONTINUAR-LOJA-APP-V5.md
inteiro e continue pelo checkpoint atual e seção 4. Não recrie branch nem repita
as ondas já implementadas. Preserve o funcionamento do pagamento e revise as
evidências locais, de navegador e de produção separadamente. Há PR #399 aberta;
merge autorizado após validação, sem declarar deploy antes da prova externa.
```

---

## 1. O que o dono pediu (29/09/2026, palavras dele resumidas)

- A loja pública (`restaurant-os/apps/menu`, link `/pedir/:slug`) tem de ficar
  **exatamente como o design** do projeto Claude Design "Aplicativo mobile loja
  pública" (https://claude.ai/design/p/dbe2f226-3016-4c5c-8199-01bfb29220c2).
  Daqui a alguns meses vira app (iOS/Android).
- Tudo que o design mostra e o sistema ainda não tem deve ser **criado de verdade**
  no sistema (backend, dados, configuração), com cada entrada e saída analisada
  para nada quebrar.
- A aba **Configurações → Loja pública** do painel (`restaurant-os/apps/web`) é
  onde o dono configura TUDO da loja; vai crescer muito e pode ser **redesenhada
  por completo** para ficar MUITO fácil, com imagens.
- **Pagamento não pode mudar de modo algum.**
- Qualidade acima de velocidade ("tudo extremamente bem feito", "veja cada detalhe").

## 2. Onde está tudo

| O quê | Onde |
| --- | --- |
| Design aprovado (LEI) | `restaurant-os/docs/mockups/loja-app-v5/Loja App.dc.html` (template linhas 16-1036, script 1037-1408) |
| Índice das 25 telas (1a-1y) | `restaurant-os/docs/mockups/loja-app-v5/Loja App - Telas.dc.html` |
| README dos mockups | `restaurant-os/docs/mockups/loja-app-v5/README.md` |
| Plano revisado (A FONTE) | `auditoria/loja-app-v5/09-plan-v1.md` — §1 inventário design→sistema (127 linhas), §2 superfície de configuração, §3 modelo/rotas, §4 congelamento do pagamento, §5 decisões D1-D31, §6 ondas e posse de arquivos, §7 paredes externas, §8 definição de pronto |
| Relatórios de leitura | `auditoria/loja-app-v5/01..06-*.md` (loja, backend público, admin, domínio, gates/CI, trilho de pagamento) |
| Síntese e críticas | `auditoria/loja-app-v5/07-gap-analysis.md`, `08-critic-*.md` |
| Handoffs/verificações/revisões das ondas feitas | `auditoria/loja-app-v5/ondas/*.md` |
| Roteiros PRONTOS das próximas ondas | `auditoria/loja-app-v5/ondas/wave2-3.workflow.js`, `auditoria/loja-app-v5/ondas/wave4.workflow.js` |
| Memória da campanha | `C:\Users\Luiz\.claude\projects\C--Users-Luiz-Documents-GitHub-MaWall\memory\loja-app-v5-campanha.md` |

**Para reler o design no Claude Design** (se precisar de algo além do que está
versionado): o MCP `DesignSync` exige `/design-login` e não roda headless. A
receita que funcionou: abrir o projeto no navegador interno logado em claude.ai
e, com `javascript_tool` na aba do projeto, chamar
`POST /design/anthropic.omelette.api.v1alpha.OmeletteService/GetFile` com
`content-type: application/json` + `connect-protocol-version: 1` e corpo
`{"projectId":"dbe2f226-3016-4c5c-8199-01bfb29220c2","path":"Loja App.dc.html"}`
(`content` vem em base64). Arquivos do projeto: `Loja App.dc.html`,
`Loja App - Telas.dc.html`, `support.js` (runtime do editor, não é produto),
`Loja Atual.dc.html` (o "antes"), `AppLoja.dc.html` (protótipo superado).

## 3. Estado das ondas

> **[OBSOLETO 02/10]** As ondas 2–5 foram mescladas pelos PRs #399–#409 e corrigidas pela campanha
> R0–R4. O estado atual está no topo.

| Onda | Conteúdo | Estado |
| --- | --- | --- |
| 0 | Contratos do cliente (chaves opcionais v5 em `api.ts`/`public-response-schemas.ts`), `publicRequest`, `api-catalog.ts`, 3 folhas CSS vazias (`shop-app/catalog/account.css`), 3 dicionários (`ta`/`tp`/`tu`), `BagBar.tsx` extraído, `customer.ts` v3 (endereços), relógio de boot (S-10), teto de bytes D1 (128/256/96 KiB), allowlist `TENANT_WIDE_ALLOWLIST` no gate de isolamento, **prova de congelamento do pagamento** nos dois lados | FEITA · MESCLADA |
| 1a | 11 modelos novos + 9 estendidos, 7 migrations `20260929100000..160000`, contrato de isolamento v15, retenção LGPD com executores nomeados, capacidades `PUBLIC_CUSTOMER_LOGIN` e `PUBLIC_TABLE` | FEITA · MESCLADA |
| 1a-menores | offboarding revoga sessões; FK de `preferredBranchId`; `RESET` na migration CONCURRENTLY; índice renomeado; sandbox full com login `false` | FEITA · MESCLADA |
| 1b | B1 vitrine/catálogo/config/cupons/agendamento/banners/stories; B2 contas + OTP (WhatsApp/SMS por porta de mensageria), sessões, endereços, `me/orders`, LGPD admin; B3 avaliações, Clube (ganho só em sucesso terminal, resgate com CAS), enriquecimento do `/t/:token` (atrás de D30), mapa estático, consentimento do entregador | FEITA · MESCLADA |
| 1c | Mesa por QR: emissão/rotação do token (admin), admissão só com mesa ABERTA (409), aceite ligando à sessão da mesa, fora do aceite automático | FEITA · MESCLADA (ver §6 para o veredito da verificação) |
| 2 | Loja: S1 casca/navegação/home/overlays; S2 produto/travessa meio a meio/sacola; S3a checkout/cartão; S3b Pix/acompanhamento/avaliar/endereço; integrador I1 | **IMPLEMENTADA/VALIDADA LOCALMENTE** — gate/menu/Linux/galeria6ed verdes; publicação pendente |
| 3 | Loja: S4 pedidos/cupons; S5 conta/perfil local; transporte TABLE, integrador e revisão | **IMPLEMENTADA/VALIDADA LOCALMENTE** — telefone local; loginSMS futuro desligado; galeria6ed completa |
| 4 | Aba "Loja pública" redesenhada, preview/checklist, uploads, banners/stories, Clube, avaliações, cupons, QR, LGPD, campos do cardápio | **IMPLEMENTADA/VALIDADA LOCALMENTE** — handoffs A1–A3, web3.831/gate53PASS; publicação pendente |
| 5 | Gate obrigatório, fases de qualidade/orçamento, evidências, PR #399/desvios, deploy vigiado | **VALIDAÇÃO LOCAL CONCLUÍDA** — merge autorizado; publicação/7 serviços/vigia pendentes |

## 4. Próximo passo (exatamente isto)

> **[OBSOLETO 02/10]** Descreve o merge do #399, já feito em 30/09. O próximo passo vigente está no
> topo: terminar a prova da R1+R2, mesclar pela "Rotina de merge" e começar a R3.

1. Conferir checkout, branch, HEAD, worktrees e alterações. Permanecer no checkout
   autoritativo e na `feat/loja-app-v5`; preservar mudanças alheias e evidências.
   Não commitar o `pnpm-lock.yaml` vazio da raiz do Git.
2. Gate obrigatório6ed53/53, Linux2/2 e orçamento3/3 passaram, com PG/Redis
   descartáveis/cleanup e receipts conferidos. Não rerodar apenas pela escrita
   de evidência; produto permanece congelado.
3. TABLE/order6ed estão verdes por replay direto; manifesto25/25 foi gerado.
   Conferir a cópia final em `docs/releases/evidence/loja-app-v5-screens`.
   Preservar pares claro/escuro e variantes. Registrar
   fixture versus PG, PSP e produção. Fechar matriz `wave5-dod-matrix.md` com
   prova ou limite explícito em cada linha.
4. Coordenação revê desvios/pins/bundle, commita por caminho, atualiza PR #399 e
   torna reviewable. Merge já autorizado pelo dono após essa validação; observar
   o control plane antes de publicar. LOGIN/TABLE/CAPTCHA permanecem OFF neste
   corte, sem inferir autorização de uma filial pela flag global.
5. Antes do merge, pausar autodeploy dos dois frontends com baseline/readback
   pelo helper revisado; não presumir ordem automática. API aplica migration
   TABLE e strict antes de promover runtime; consumidores
   usam wait/strict. Acompanhar API + quatro consumidores + menu + painel até
   terminal/identidade esperada. Usar a prova schema/fleet sanitizada antes de
   promover frontends pelo SHA publicado. Registrar IDs, SHAs e timestamps.
6. Conferir health/versões dos dois frontends e API/frota, GETs públicos/negativos
   e pedido de retirada até inbox na rotina autorizada. Fixture não fecha smoke
   externo. Design está selecionada, sem autorização de pedido/cobrança real
   para fechar a evidência; registrar esse limite até rotina explícita.
   Não criar cobrança PSP ou envio SMS implicitamente.
7. Reetiquetar vigia manualmente depois da frota convergir, com roster provado
   pelo helper e tag SHA40 final. Receita PowerShell em
   `ondas/wave5-release-readiness-plan.md`; raiz 404 confirma configuração válida,
   sem substituir métricas/sondas. Fechar prova externa e preencher checkpoint.
8. Se falhar, interromper promoção, preservar logs/DB aditivo/UUIDs e usar rollback
   compatível. Mesa só será ativada após escolha e QR/OPEN/inbox/aceite/F5 reais;
   login SMS e CAPTCHA exigem revisão própria de pré-ativação.

### 4.1 Roteiro original preservado — histórico, não executar novamente

As instruções abaixo eram para o início das ondas 2–5, antes da implementação
atual. São registro da passagem inicial, não o plano de execução vigente.

1. Conferir a árvore: `git -C C:\Users\Luiz\Documents\GitHub\MaWall status`
   (deve estar limpa, só o `pnpm-lock.yaml` vazio de 114 bytes na raiz do git —
   **nunca commitar esse arquivo**). Criar a branch da onda a partir da main:
   `git checkout -b feat/loja-app-v5-ondas-2-3 origin/main`.
2. Conferir o Docker (Postgres/Redis/Kafka): `docker compose ps` em `restaurant-os`.
   Se caiu, pedir ao dono para reiniciar o Docker Desktop (exige elevação).
3. Rodar a onda 2+3 com a ferramenta Workflow:
   `Workflow({ scriptPath: "C:\\Users\\Luiz\\Documents\\GitHub\\MaWall\\auditoria\\loja-app-v5\\ondas\\wave2-3.workflow.js" })`.
   Estrutura: S1 sozinho → S2 ∥ S3a ∥ S3b → I1 → S4 ∥ S5 → I2 (gate + baseline +
   capturas) → revisão de fidelidade ∥ engenharia → fixer. Nunca mais de 3
   agentes pesados ao mesmo tempo.
4. Ao terminar: ler os relatórios (`ondas/wave2-*.md`, `wave3-*.md`), olhar as
   capturas em `restaurant-os/docs/releases/evidence/loja-app-v5-screens/`
   COMPARANDO com o design, commitar por caminho (nunca `git add -A`), abrir PR.
5. Depois, onda 4: `Workflow({ scriptPath: "...\\ondas\\wave4.workflow.js" })`.
6. Depois, onda 5 (ainda sem roteiro — escrever a partir do plano §6 "Wave 5" e §8).
7. **Cada merge na main termina com** (sem Actions, nada disso é automático):
   prova local (§5) → `gh pr merge <n> --squash` → vigiar os 7 serviços na
   Railway até SUCCESS no SHA novo (CLI oficial
   `/c/Users/Luiz/AppData/Roaming/npm/railway deployment list -p e479532f-934b-48c4-a03b-e4fb52b685e2 -e production -s <svc> --json`)
   → re-tag do vigia externo no mesmo SHA (receita na §9) → sondas de
   `version.json` da loja e do painel e `GET /api/health`.

Se a sessão for retomada no MEIO de um workflow, use `resumeFromRunId` (os
agentes concluídos voltam do cache).

## 5. Regras que não se negociam (valem para todo agente)

> **Atualização 02/10:** as regras continuam valendo. O gate mede ~32–34 min, com
> `WORKFLOW_LINT_DOCKER=1`. A lista de gates de navegador e o re-tag do vigia estão na
> "Rotina de merge" do topo.

- **Funcionamento do pagamento protegido e PROVADO.** A interpretação atual do
  dono e os ajustes auxiliares estão no checkpoint acima. `apps/menu/payment-rail-freeze.test.mjs` e
  `services/api/src/public-store/payment-rail-freeze.spec.ts` hasheiam os blocos
  marcados `[freeze:*]`, os arquivos inteiros do trilho e um manifesto de
  `services/api/src/payments/**`. Hash mudou = diff explícito, revisão e provas
  antes de atualizar o pin, sem repin silencioso; não mudar semântica financeira.
  O cartão pode ser RE-VESTIDO (plano §4.2), nunca ter comportamento mudado:
  `seal()` só em `CheckoutScreen.submit`; campos seguros do Mercado Pago nunca
  `display:none`; nenhum input novo com `cc-number/cc-exp/cc-csc`.
- **Isolamento:** toda query Prisma em `services/api/src/public-store/**` leva
  `tenantId` E `branchId` literais; leitura de tenant inteiro só pela
  `TENANT_WIDE_ALLOWLIST` (`scripts/check-public-store-isolation.mjs`).
- **Rotas anônimas novas** entram nos DOIS inventários
  (`route-authentication-contract.spec.ts`, `route-authority-inventory.spec.ts`)
  com `@PublicRoute` de ≥40 caracteres.
- **Loja:** toda folha dentro de UMA `@layer`; zero `!important` nas folhas
  novas; `font-size` só por token; gradiente NUNCA em ancestral de texto (o gate
  de navegador conta contraste não medível); nada de trocar classe por timer;
  toda tela menos a Home é chunk lazy nomeado em `performance-budget.test.mjs`;
  textos pelos dicionários (`t`, `ta`, `tp`, `tu`, `tc`) acessados como
  `dict.secao.chave`.
- **Painel:** zero texto cru em TSX (i18n pt-BR + en-US), só `var(--ros-*)`,
  zero hex em `.ts/.tsx`, rota de configurações < 400 KiB (o `StorefrontPanel`
  vira fronteira lazy).
- **Máquina:** Node portátil na frente do PATH —
  Bash: `export PATH="/c/Users/Luiz/.mawall-toolchain/node-v22.23.3-win-x64:$PATH"`;
  PowerShell: `$env:Path = "C:\Users\Luiz\.mawall-toolchain\node-v22.23.3-win-x64;" + $env:Path`.
  O gate recusa Node 24 (o do sistema). Banco/Redis locais:
  `DATABASE_URL=TEST_DATABASE_URL=postgresql://restaurant:restaurant@127.0.0.1:5432/restaurant_os`,
  `REDIS_URL=redis://127.0.0.1:6379`. Gate de navegador SÓ por PowerShell
  (Git Bash converte LF→CRLF). Nunca `pnpm install`.
- **Git:** agentes nunca fazem `git add`/`commit`; o orquestrador commita por
  caminho ao fim de cada onda. Nada de `git add -A` com agente vivo.
- **NÃO HÁ GITHUB ACTIONS** (dono, 30/09) e o repo não permite auto-merge: o PR
  não recebe check nenhum. Antes de mesclar QUALQUER onda, rodar pelo
  PowerShell `pnpm gate:local -- --required` (53 etapas, ~50 min, inclui os
  ORÇAMENTOS DE LINT da API e do painel — os verificadores da onda 1 não
  rodaram e o gate pegou +200 violações novas) e, se `apps/menu` mudou, os dois
  perfis do gate de navegador da loja (`node ./scripts/check-menu-browser-quality.mjs`
  e `... --include-conditional-online-payment --include-conditional-public-link`).
  Etapa que termina INDETERMINADA por timeout roda de novo sozinha, com a
  máquina livre. Depois: `gh pr merge <n> --squash`, e vigiar a Railway.
- **Railway:** toda mutação termina vigiada até estado terminal, e o dono é
  avisado antes de ver vermelho (memória `ficar-de-olho-no-railway`).

## 6. O que foi mesclado e em que estado a produção ficou

**Registro histórico da primeira publicação, ondas 0/1.** A branch foi retomada
para as ondas 2–5; não apagá-la nem recriar trabalho por uma recomendação antiga
abaixo. Consultar o checkpoint atual para a PR #399 e os estados posteriores.

- PR [LuizDanielOliveira/MaWall#397](https://github.com/LuizDanielOliveira/MaWall/pull/397)
  (branch `feat/loja-app-v5`, commits `350cb905` ondas 0+1a, `85036da2` ondas
  1a-menores+1b+1c e `b829f80f` dívida de lint paga), squash na main em
  **`1ed8e8ad`**; produção inteira nesse SHA desde 30/09 09:09 UTC (§9). A
  branch `feat/loja-app-v5` pode ser apagada; a próxima onda nasce da main.
- **Nada muda para o cliente com este merge.** Login, mesa, avaliações e Clube
  nascem desligados (capacidade de release + configuração da filial com default
  `false`); o payload público só ganhou chaves OPCIONAIS que a loja atual
  ignora; as chaves novas do acompanhamento só saem depois de
  `TRACKING_V5_KEYS_EMIT_AFTER`; as 7 migrations são aditivas.
- Provas do merge: API typecheck, 9.797 unit, 1.094 integração (banco limpo,
  285 migrations), isolamento 0 violações, congelamento 23/23; loja typecheck +
  1.071 testes + contratos de front-end com build hermético.

## 7. Paredes externas (só o dono resolve) e o que o produto faz enquanto isso

> **[OBSOLETO 02/10]** W3 (captcha) resolvida. W5 (`PUBLIC_COUPON=true`) e W6/W8 (`PUBLIC_TABLE=true`)
> ligadas. W2 trocada pelo login por senha (SMS segue desligado). W9 (aviso) entra na R1.

**Retrato histórico da fundação.** R2, capacidades, perfil local, SMS futuro e
CAPTCHA tiveram informações/decisões posteriores no checkpoint atual. Não
interpretar "NÃO VERIFICADO" abaixo como ausência atual de uma variável.

| # | Parede | Enquanto não resolve |
| --- | --- | --- |
| W1 | Hospedagem de imagens (R2 + `MEDIA_PUBLIC_BASE_URL` ativos em produção — NÃO VERIFICADO) | uploader desligado com aviso; campos de imagem recusam escrita (regra de origem); loja usa gradiente + iniciais |
| W2 | Provedor de WhatsApp Business (Meta Cloud API, `BLK-META-001`) ou SMS para o código de login | `PUBLIC_CUSTOMER_LOGIN` resolve `false`: sem login, sem Clube, aba "Conta" mostra a conta do aparelho |
| W3 | Captcha de produção (`PUBLIC_CHECKOUT_CAPTCHA_*`) — NÃO VERIFICADO | login continua desligado mesmo com W2 |
| W4 | `MAPBOX_PUBLIC_TOKEN` (pk.*) restrito por URL | sem mapa no acompanhamento; entregador aparece sem mapa |
| W5 | `PUBLIC_COUPON=true` | sem lista de cupons nem pop-up de boas-vindas |
| W6 | `PUBLIC_CUSTOMER_LOGIN` e `PUBLIC_TABLE` nos 5 serviços | FEITO em 30/09 com valor `false` (ver §9) — virar `true` só quando W2+W3 (login) / fluxo de mesa na loja (onda 2) + W8 existirem |
| W10 | (ver acima) | FEITO em 30/09: `PUBLIC_STORE_IP_HASH_SALT` aleatório de 64 hex na API |
| W7 | Consentimento de cada entregador (portal) | nome/veículo do entregador nunca aparecem |
| W8 | `PUBLIC_TABLE=true` + mesa aberta pelo garçom + QR impresso | pedido na mesa recusado (409) |
| W9 | Texto novo do aviso de privacidade (nomeia provedor de mensagens e Mapbox) | login não pode ser ligado |
| W10 | `PUBLIC_STORE_IP_HASH_SALT` | cai no segredo do keyring com aviso no boot |
| W11 | Aprovação escrita do dono: D1 (teto de bytes), D24 (allowlist), lista de desvios | onda 5 não fecha sem isso |
| W12 | Push (VAPID + service worker) | fora da campanha; banner dentro do app |
| D30 | `TRACKING_V5_KEYS_EMIT_AFTER` (data ISO ≥ 24 h após o deploy da loja que aceita as chaves novas) | acompanhamento sem as chaves novas (fail-closed) |

## 8. Decisões assumidas em nome do dono (a confirmar na PR final)

> **[OBSOLETO 02/10]** Caíram por decisão do dono: OTP de 6 dígitos (o login é por senha) e cartão
> salvo FORA (está ligado). As decisões vigentes estão na seção "Decisões supervenientes" do `09-plan-v1.md`.

D1 teto de bytes da loja 128/256/96 KiB durante a campanha (reaperta no fim);
OTP de 6 dígitos (o design mostra 4); cartão salvo, "Prefiro pagar com Pix",
toggles de notificação e PWA/manifest FORA (trilho congelado / sem provedor);
Clube só existe com login; mapa só com token Mapbox e só durante "saiu para
entrega", sem o ponto do cliente; token da mesa no fragmento `#mesa=`; chaves
novas do acompanhamento só após `TRACKING_V5_KEYS_EMIT_AFTER`; nomes de arquivo
da loja preservados (os testes de contrato leem por nome); a lista completa de
desvios visuais está no plano §5 "Open questions (4)".

## 9. Registro desta sessão (30/09)

**Sessão original, anterior à continuação atual.** A receita vigente do vigia
está em `ondas/wave5-release-readiness-plan.md`: o emitter imprime tabela,
enquanto a linha compacta é extraída pelo helper ou GITHUB_OUTPUT. Não usar a
tabela como valor de WATCHDOG_RELEASE_ROSTER.

**Variáveis criadas na Railway** (projeto `zoological-energy`
`e479532f-934b-48c4-a03b-e4fb52b685e2`, ambiente `production`), todas com
`--skip-deploys` (nenhum serviço reiniciou; o deploy do merge as carrega):

| Serviço | Variáveis |
| --- | --- |
| `intelligent-charm` (API) | `PUBLIC_CUSTOMER_LOGIN=false`, `PUBLIC_TABLE=false`, `TRACKING_V5_KEYS_EMIT_AFTER=2026-10-02T00:00:00Z`, `PUBLIC_STORE_IP_HASH_SALT` (64 hex aleatório, nunca exibido) |
| `restaurant-os-worker`, `restaurant-os-worker-outbound`, `restaurant-os-worker-analytics`, `restaurant-os-kafka-consumer` | `PUBLIC_CUSTOMER_LOGIN=false`, `PUBLIC_TABLE=false` |

`TRACKING_V5_KEYS_EMIT_AFTER` foi fixada ≥24 h depois do deploy da loja de
30/09 (regra D30). **Se algum deploy futuro da loja alargar de novo os
`allowedKeys` do `/t/:token`, empurre essa data para ≥24 h depois dele.**

**Prova do pré-deploy com as variáveis REAIS contra o código novo** (feita
antes do merge; nenhum valor impresso): `PRODUCTION_DEPLOY_PREFLIGHT_OK` em
api/worker×3/consumer; o controle SEM as duas variáveis reprova com
`RELEASE_CAPABILITY_REQUIRED`. Receita (Git Bash, na pasta `restaurant-os`):
leia as variáveis com o CLI OFICIAL
(`/c/Users/Luiz/AppData/Roaming/npm/railway variables -p <proj> -e production -s <svc> --kv`),
passe por stdin a um script Node que monta o `env` + as variáveis de papel do
`railway.json` + `RAILWAY_GIT_COMMIT_SHA=<sha>` e roda
`services/api/src/config/production-deploy-preflight.ts <perfil>` com o CLI real
do tsx (`node_modules/.pnpm/tsx@4.23.13/node_modules/tsx/dist/cli.mjs`).
**Armadilha medida:** com o Node portátil na frente do PATH, `npx railway`
resolve OUTRO pacote npm chamado `railway` (uma ferramenta de IaC) — o
`railway run` "vira" `plan` e o `railway variables` trava. Use sempre o
caminho do CLI oficial.

**Produção antes do merge:** os 7 serviços (API, 4 workers, `storefront`,
`MaWall`) em `df8bfda7`, todos SUCCESS.

**Prova local antes do merge** (sem Actions; árvore `b829f80f`): `gate:local --required`
50/53 de primeira; o orçamento de lint da API estava estourado pela dívida nova
das ondas 1b/1c (+~200) — pago sem `eslint-disable` e tetos apertados
(240→238, 294→285, 161→155); o teste irmão do gate de isolamento cobrava a
allowlist vazia da onda 0 — reescrito para o contrato de cada entrada; o lint
de workflows TRAVA nesta máquina com o shellcheck do WinGet (sem ele passa
em 0 s; nenhum workflow mudou). Depois: API 9.797/9.797, recovery 790/790,
gate de navegador da loja `passed` nos dois perfis do CI.

**Merge:** PR #397 mesclado por squash em **`1ed8e8ad`** (30/09 ~08:55 UTC).

**Deploy vigiado até o estado terminal (30/09):** os 7 serviços em SUCCESS no
`1ed8e8ad` às 09:09 UTC — `storefront` 08:58, `intelligent-charm` (API, com o
pré-deploy que roda `db:migrate:deploy` das 7 migrations novas),
`restaurant-os-worker`, `-worker-outbound`, `-worker-analytics`,
`-kafka-consumer` e `MaWall` (painel). Sondas: `GET /api/health` → `ok`;
`https://pedir.mawall.com.br/version.json` e
`https://restaurant-os.up.railway.app/version.json` → `commit 1ed8e8ad…`.
**Vigia re-marcado** em `1ed8e8ad` às 09:09:48 UTC (versão `26d4fee5`), raiz
responde `404` (sondando). O deploy da loja que alargou os `allowedKeys` saiu
às 08:58 UTC de 30/09; `TRACKING_V5_KEYS_EMIT_AFTER=2026-10-02T00:00:00Z` fica
~39 h depois (D30 cumprida).

**Vigia externo (worker Cloudflare `mawall-external-watchdog`) estava
DESALINHADO desde 23/09** (tag `5d627692`): o re-tag automático é o workflow
`watchdog-release-tag.yml`, que é do GitHub Actions — e o repo não roda
Actions. Todo merge agora exige o re-tag MANUAL (README do vigia,
"Re-sincronizacao manual"), depois que a frota convergir:
`cd restaurant-os/services/external-watchdog && RELEASE_SHA=<sha> node ./scripts/emit-release-roster.mjs`
e `pnpm exec wrangler deploy --tag <sha> --var "WATCHDOG_RELEASE_ROSTER:<linha impressa>"`
(o `wrangler.jsonc` tem `keep_vars: true`, as vars do R2 ficam); prova =
`curl https://mawall-external-watchdog.tisoudrop.workers.dev/` devolver `404`
(503 = etiqueta inválida). O `wrangler` já está logado (tisoudrop@gmail.com).

## 10. Pendências técnicas conhecidas (não bloqueiam a onda 2)

**Atualização:** a lista abaixo preserva achados históricos. Reemissão/CAS de OTP,
teto global HMAC/Redis, teto atômico de endereços e autoridade `tenant.manage`
foram corrigidos em `082d3d17` com testes reais PG/Redis, descritos em
`ondas/wave2-backend-readiness-handoff.md`. Demais itens só se encerram com a
respectiva prova; não tratar essa lista antiga como estado atual de todas as
costuras.

1. `TRACKING_V5_KEYS_EMIT_AFTER`, `MESSAGING_WHATSAPP_*`, `STORE_CUSTOMER_ANONYMIZE_*`
   são lidas com default, fora do `env.schema.ts` — declarar quando ligar cada uma.
2. Menores da revisão da 1b não tratados: teto global de OTP por telefone entre
   redes; trava do teto de 5 endereços sob PUT paralelo; índice
   `(tenantId, branchId, sourceIpHash, createdAt)` em `PublicOrderTicket` (exige
   migration nova CONCURRENTLY); `Tenant.publicNetworkName` gravável com
   `branch.manage` (deveria ser `tenant.manage`); `thanksPoints` revela vínculo
   com o Clube a quem tem o link encaminhado.
3. Alerta `PUBLIC_TRACKING_MAP_CAP_REACHED` sem cópia no painel (onda 4).
4. Tela do portal do entregador para o consentimento (onda 3 · S4 já prevê).
5. `scripts/report-storefront-image-origins.mjs` não rodado em produção (exige
   autorização do dono).
6. Aviso do `prisma generate` sobre `onDelete: SetNull` com `tenantId` obrigatório
   na relação composta de `preferredBranchId` — inofensivo (o SQL usa
   `ON DELETE SET NULL ("preferredBranchId")`), aceito.
