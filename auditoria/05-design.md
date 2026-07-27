# Fase 5 — Design e UX em todas as telas

> Somente leitura. Percorri as **69 superfícies** do inventário da Fase 0, em 7 lotes.
> Toda medição é reprodutível: contagens de AST/CSS, execução real dos gates de CI, e leitura do
> `dist` construído.

## Nota metodológica — o que já é garantido por CI, e o que não é

Antes de apontar qualquer coisa, mapeei o que os gates existentes **já** cobrem, para não reportar
problema resolvido como se fosse achado. O resultado é relevante por si:

**`pnpm check:web:browser` é um gate real e bom.** Roda Chromium de verdade contra
**24 rotas × 5 viewports × 2 temas** e verifica 24 propriedades, entre elas:
`landmarks and heading hierarchy`, `accessible controls and images`, `duplicate ids and ARIA focus
traps`, `keyboard focus visibility`, **`WCAG AA text contrast`**, `horizontal overflow at mobile and
desktop widths`, contenção e restauração de foco em diálogos legados, e detecção de erro fatal de
runtime ([check-web-browser-quality.mjs:275-303](restaurant-os/scripts/check-web-browser-quality.mjs)).

Portanto **não** reporto como achado, nas 24 rotas cobertas: contraste de texto, transbordo
horizontal, foco visível, hierarquia de headings, ids duplicados, armadilha de foco, alt/label
ausentes. Isso está gated e passa.

O que os gates **não** cobrem — e é onde esta fase trabalha:

| Lacuna | Consequência |
|---|---|
| **45 das 69 superfícies não estão nas 24 rotas auditadas** | `/app/ai` (Sinapse — 4.670 LOC), `/app/reports/*` exceto `impact`, `/kds*`, `/waiter/tables/:id`, `/waiter/.../order`, `/waiter/.../checkout`, `/auth/set-password`, códigos de recuperação, e todos os modais/drawers |
| **Estados** | O gate carrega um seed de demonstração: exercita o caminho feliz. Carregando, vazio, erro, sucesso e offline não são verificados |
| **Escala tipográfica e de espaçamento** | Nenhum gate mede quantos valores distintos existem |
| **Divergência de componente** | Nenhum gate mede adoção do design system |
| **Usabilidade** | Ação primária, qualidade da mensagem de erro, microcópia, confirmação destrutiva |
| **Alvo de toque de 44px e `prefers-reduced-motion`** | Não estão na lista de 24 checagens |

---

## Sumário executivo desta fase

| ID | Severidade | Título |
|---|---|---|
| **D1** | 🔴 Crítico | **O design system existe e não é usado**: 26 imports em 69 telas; `<button>` cru 816× vs `<Button>` 34× |
| **D2** | 🔴 Crítico | **Escala inexistente**: 189 valores distintos de `font-size`, 632 de espaçamento; 0,5% do espaçamento usa token |
| **D3** | 🟠 Alto | **1.105 declarações de texto abaixo de 12px**, 367 abaixo de 10px — em produto operado em pé, sob pressão |
| **D4** | 🟠 Alto | **O gate de i18n está FALHANDO em `main`**: 1.440 caracteres acentuados em 41 arquivos. O idioma inglês não traduz KDS, Sinapse nem o mapa do salão |
| **D5** | 🟠 Alto | 3 padrões de confirmação coexistem, incluindo `window.confirm` no módulo que o proibiu por escrito |
| **D6** | 🟠 Alto | Estado **offline** existe em 12 de 69 telas — e o produto é operado em Wi-Fi de restaurante |
| **D7** | 🟡 Médio | Estado de **sucesso** ausente em 43 de 69 telas |
| **D8** | 🟡 Médio | 45 superfícies fora do gate de browser, incluindo as duas maiores do app |
| **D9** | 🟡 Médio | Alvos de toque inconsistentes: 24px a 88px; o app do garçom tem 6 controles de 34px |
| **D10** | 🟡 Médio | `brain-legacy.css`: 33 animações sem `prefers-reduced-motion` |
| **D11** | 🟡 Médio | `aria-live`/`role=status` ausente em 20 telas que fazem atualização assíncrona |
| **D12** | 🔵 Baixo | 67.389 linhas de CSS em 51 arquivos e ao menos 4 camadas de tema coexistindo |

---

# Problemas sistêmicos

> A prompt pede esta seção no fim. Trago-a **primeiro** porque, medido, é aqui que está todo o
> retorno: **D1 e D2 explicam a maior parte de tudo que se veria varrendo as 69 telas uma a uma.**

## D1 — O design system existe, está bem feito, e não é usado

**Evidência** [apps/web/src/ui/components/](restaurant-os/apps/web/src/ui/components) tem 14
componentes: `Badge`, `Button`, `ConfirmDialog`, `CurrencyInput`, `DataTable`, `EmptyState`, `Input`,
`MetricCard`, `Modal`, `PageHeader`, `RealtimeStatus`, `Skeleton`, `Tabs`, `Toast`, `Toggle`.

Contei os imports nomeados a partir de `ui/components` em **todo** `apps/web/src`:

| Componente | Arquivos que importam |
|---|---:|
| `Modal` | 7 |
| `useToast` | 5 |
| `Skeleton` (+`SkeletonText`) | 4 |
| `Button` | **3** |
| `Input` | **2** |
| `Toggle`, `ToastProvider`, `Select`, `ConfirmDialog` | 1 cada |
| `Tabs`, `DataTable`, `EmptyState`, `CurrencyInput`, `MetricCard`, `PageHeader`, `Badge` | **0** |
| **Total de imports em 69 telas / 109.277 LOC** | **≈26** |

E o uso direto de elementos crus:

```
<button …>   816 ocorrências        <Button …>   34
<input …>    212 ocorrências        <Input …>     9
```

**Adoção de 4%.** Sete dos 14 componentes têm **zero** consumidores — são código morto.

**Por que isto é a raiz de quase tudo**
Cada uma das 816 ocorrências de `<button>` carrega sua própria classe CSS, seu próprio `padding`, seu
próprio `font-size`, seu próprio `border-radius`, seu próprio estado de foco e hover. Não existe um
lugar onde "botão" seja definido. Consequências que se manifestam como "parece amador":
- o mesmo botão primário tem tamanhos diferentes em telas diferentes;
- estado desabilitado, foco e hover não são consistentes;
- corrigir um problema de acessibilidade em botões exige 816 edições, não uma;
- e o produto não pode evoluir visualmente — cada re-skin é uma varredura completa (o que a Fase 0
  já detectou como sintoma: `styles.css` é o arquivo com mais commits do repositório, **70**).

Exemplo concreto e documentado da divergência: o KDS construiu os próprios estados vazios
([KdsEmpty.tsx](restaurant-os/apps/web/src/kds/KdsEmpty.tsx)) — e são **bons**: vazio compacto no modo
integrado, "LINHA LIVRE" centralizado no modo cozinha, redução de brilho após 30 s para poupar o
painel. Ao mesmo tempo, `EmptyState` do design system, que faz ícone + título + descrição + ações, tem
**zero** imports. Duas soluções boas, nenhuma compartilhada.

**Correção sugerida** Não reescrever nada. Estrangular:
1. Fazer `Button` e `Input` cobrirem os casos reais (variantes, tamanhos, ícone, estado de carregando).
2. Gate de CI com catraca de baseline — exatamente o mecanismo que `check-tenant-query-scoping.mjs` e
   `check-token-adoption.mjs` já usam: conta `<button>` cru por arquivo, o número **nunca pode
   crescer**. Isso trava a dívida hoje e a converte conforme os arquivos são tocados.
3. Deletar os 7 componentes sem consumidor, ou adotá-los. Manter DS morto é pior que não ter DS.

## D2 — Não existe escala: 189 tamanhos de fonte, 632 valores de espaçamento

**Evidência** Medição direta em todo o CSS de `apps/web/src` (51 arquivos, 67.389 linhas):

| Métrica | Valor |
|---|---:|
| Tokens definidos em [tokens.css](restaurant-os/apps/web/src/design-system/v2/tokens.css) | **327** |
| Valores **distintos** de `font-size` | **189** |
| Declarações de `font-size` usando `var(--…)` | **157** |
| Declarações de `font-size` com literal | **2.434** → **adoção de 6%** |
| Valores **distintos** de `padding`/`gap`/`margin` | **632** |
| Declarações de espaçamento usando `var(--…)` | **24** |
| Declarações de espaçamento com literal | **4.741** → **adoção de 0,5%** |

Os 10 tamanhos de fonte mais frequentes mostram o problema em si:
```
287× 11px   274× 10px   249× 12px   190× 9px    147× 13px
132× 12.5px 101× 8px     93× 11.5px  84× 10.5px  57× 14px
```
`12px`, `12.5px`, `13px`, `13.5px` coexistem — quatro degraus onde deveria haver um. `11px` e
`11.5px` idem. Isso não é escolha tipográfica; é acúmulo.

**Por que os gates não pegam** `check:web:tokens` passa e reporta apenas 3 áreas com dívida
(72 literais hex em TSX, em `components/brain`, `pages`, `components/delivery`) e **zero** referências
a variáveis legadas — resultado legitimamente bom. Mas ele mede **cor**, não **escala**: conta
`legacyVarRefs` e `tsxHexLiterals`. A escala tipográfica e de espaçamento — que é o que produz ritmo
visual — está fora do contrato. O gate dá luz verde sobre um substrato com 189 tamanhos de fonte.

**Correção sugerida**
1. Fixar uma escala de 7-8 degraus de tipo e 6-7 de espaçamento (os tokens já existem em `tokens.css`).
2. Estender `check-token-adoption.mjs` para contar `font-size`/`padding`/`gap`/`margin` literais, com
   catraca. O script já faz varredura por área e tem baseline — é extensão, não obra nova.
3. Converter por arquivo, começando pelos de maior churn: `styles.css` (70 commits),
   `platform-accounts.css` (16), `operations-shell-v2.css`.

## D3 — 1.105 declarações de texto abaixo de 12px

**Evidência**

| Faixa | Declarações |
|---|---:|
| `< 12px` | **1.105** |
| `< 10px` | **367** |
| `8px` | 101 |
| `9px` | 190 |
| `7px` | 20 |

Presente em 18 arquivos, incluindo os de operação em pé:
`kds/kds.css`, `waiter/waiter.css`, `features/floor/floor-v2.css`,
`components/table-action/table-operation-v2.css`, `features/shell/operations-shell-v2.css`,
`components/floor-map/salon.css`, `login.css`.

No app do garçom e no KDS especificamente: **13 declarações a 8px** e **11 a 9px**.

**Impacto concreto**
Isto não viola um critério WCAG numérico (não há mínimo de tamanho de fonte em AA), e o gate de
contraste passa. Mas o contexto de uso decide: o KDS é lido **a um metro de distância**, de pé, em
cozinha com vapor e iluminação irregular; o app do garçom é usado **em movimento**, com uma mão,
segurando pratos. Texto de 8-9px nesse contexto não é lido — é adivinhado. E o custo do erro é
concreto: item errado enviado, mesa errada, valor errado.

É também o sintoma mais visível de D2: quando não há escala, o caminho de menor resistência para
"caber mais informação" é diminuir a fonte, um passo de 0,5px por vez.

**Correção sugerida** Piso de **12px** para qualquer texto lido pelo operador e **14px** no KDS e no
app do garçom. Quando não couber, o problema é densidade de informação, não tamanho de fonte —
resolver removendo, não encolhendo. Adicionar ao gate: nenhuma nova declaração abaixo de 11px.

## D4 — O gate de i18n está falhando em `main`

**Evidência** Executei o gate no estado atual e no `HEAD` commitado (via `git stash` do
`apps/web/src`, revertido depois — confirmado com `git stash list` vazio):

```
working tree:  [i18n] 1979 caracteres acentuados hardcoded em 43 arquivos TSX.
               [i18n] FALHA — texto hardcoded cresceu

HEAD (main):   [i18n] 1440 caracteres acentuados hardcoded em 41 arquivos TSX.
               [i18n] FALHA — texto hardcoded cresceu
```

A baseline registra **131 caracteres em 3 arquivos** (só de plataforma:
[i18n-adoption.json](restaurant-os/scripts/baselines/i18n-adoption.json)). O real é **41 arquivos**.

Como `check:web:i18n` faz parte de `check:web:quality`, e o CI executa
`pnpm check:web:quality` ("Enforce frontend bundle, security and accessibility budgets" em
[.github/workflows/ci.yml](.github/workflows/ci.yml)), **o workflow `restaurant-os-ci` está vermelho
em `main`** — não por causa do trabalho não commitado.

Onde a tradução não existe (top ofensores, em caracteres acentuados hardcoded):

| Arquivo | Chars |
|---|---:|
| `components/brain/universe-model.ts` | 306 |
| `components/brain/CerebroImersivo.tsx` | 277 |
| `components/brain/BrainDashboard.tsx` | 253 |
| `components/floor-map/FloorMapCanvas.tsx` | 115 |
| `components/floor-map/SalonView.tsx` | 93 |
| `components/alerts/AlertsCenter.tsx` | 75 |
| `components/layout/AppShell.tsx` | 70 |
| `kds/KdsBoard.tsx` | 66 |
| `kds/kds-model.ts` | 65 |
| `kds/kds-demo.ts` | 63 |
| `components/floor-map/SalonLiveScene.tsx` | 63 |
| `components/table-action/PaymentPanel.tsx` | 56 |
| `components/layout/LiveShiftChip.tsx` | 46 |
| … + 28 arquivos | |

**Impacto concreto** Um cliente que configura a filial em `en-US`
([SettingsCenter](restaurant-os/apps/web/src/components/settings/SettingsCenter.tsx) → regionalização)
recebe uma interface **misturada**: a navegação, os relatórios e as configurações traduzem; o KDS
inteiro, a Sinapse inteira, o mapa do salão, o painel de pagamento e a barra de turno continuam em
português. Não é degradação graciosa — é uma tela bilíngue. E o catálogo `en-US` tem 7.784 linhas e
63 KiB gz de trabalho já feito, que fica parcialmente inútil.

**Correção sugerida**
1. Decidir e registrar: ou a baseline é atualizada (aceitando a dívida explicitamente, com um plano) ou
   os arquivos são convertidos. O estado atual — gate vermelho ignorado — é o pior dos três, porque
   apaga o sinal de todos os outros gates no mesmo comando.
2. Converter por valor de negócio: **KDS e app do garçom primeiro** (são as telas que um cliente
   internacional colocaria na mão de funcionários), depois `AppShell`/`LiveShiftChip` (navegação),
   depois Sinapse.
3. `universe-model.ts`, `kds-model.ts`, `kds-demo.ts`, `alerts-control.ts` são **arquivos de dados** —
   rótulos em constantes. Esses pedem chave de i18n na constante, não `t()` no componente.

## D5 — Três padrões de confirmação, e o módulo que proibiu `window.confirm` usa `window.confirm`

**Evidência**
1. **`ConfirmDialog`** existe no design system — **1** arquivo o importa.
2. **`FloorModal`** foi construído especificamente para substituí-lo, com a justificativa escrita no
   código: *"Modal do módulo Mapa do Salão — substitui window.confirm/alert/prompt"*
   ([FloorModal.tsx:6](restaurant-os/apps/web/src/components/floor-map/FloorModal.tsx)), reforçada em
   dois comentários: *"Confirmação em modal próprio (window.confirm é proibido pela spec)"*
   ([FloorMapCanvas.tsx:1588](restaurant-os/apps/web/src/components/floor-map/FloorMapCanvas.tsx)) e
   *"Modal próprio com as três saídas da spec (nada de window.confirm)"*
   ([:1752](restaurant-os/apps/web/src/components/floor-map/FloorMapCanvas.tsx)).
3. **`window.confirm` nativo** — 9 ocorrências, incluindo **uma dentro do próprio módulo do salão**:

| Local | Observação |
|---|---|
| [SalonView.tsx:2829](restaurant-os/apps/web/src/components/floor-map/SalonView.tsx) | **no módulo que declarou o padrão proibido** |
| [IntegrationCenter.tsx:661](restaurant-os/apps/web/src/components/integrations/IntegrationCenter.tsx) | |
| [PartnerApplicationManager.tsx:185](restaurant-os/apps/web/src/components/integrations/PartnerApplicationManager.tsx) | |
| [WebhookDeliveryPortal.tsx:211,230,253](restaurant-os/apps/web/src/components/integrations/WebhookDeliveryPortal.tsx) | 3× |
| [PlatformTenantPanels.tsx:162,184,198](restaurant-os/apps/web/src/components/platform/PlatformTenantPanels.tsx) | 3× — **atribuição de plano, mudança de status e concessão de override de capacidade** |

**Impacto concreto** `window.confirm` é modal do navegador: não respeita tema, não respeita a
tipografia, mostra a origem da URL no mobile (`localhost:5173 diz:`), bloqueia a thread, não é
estilizável, e no iOS Safari pode ser suprimido pelo usuário ("impedir diálogos adicionais"). As três
ocorrências em `PlatformTenantPanels` protegem as ações comerciais mais sensíveis do produto — mudar
o plano de um cliente e conceder override de capacidade — com a caixa de diálogo menos confiável
disponível.

**Correção sugerida** Adotar `ConfirmDialog` do DS nas 9 ocorrências e nos usos de `FloorModal` que
sejam confirmação simples; manter `FloorModal` só onde há três saídas (que `ConfirmDialog` não cobre —
ou estender `ConfirmDialog` para suportar). Adicionar `window.confirm|alert|prompt` à regra de lint.

## D6 — Estado offline em 12 de 69 telas

**Evidência** Varri as 69 superfícies por indício de tratamento offline
(`offline|onLine|navigator.onLine|queued`). Presente em **12**; ausente em **57**.

Onde **existe** e é bem feito: `waiter/mesa`, `waiter/pedido`, `waiter/shell` (fila offline real —
[offline-queue.ts](restaurant-os/apps/web/src/waiter/offline-queue.ts), com contrato de teste em
`waiter-offline-contract.test.mjs`), `floor/SalonView`, `kds/board`, `alerts`,
`delivery/entregador`, `mesa/workspace`.

Onde **não existe** e deveria: `billing`, `billing/detalhe`, `billing/divisao`, `cash`,
`cash/dialogos`, `orders`, `orders/novo`, `mesa/pagamento`, `mesa/comanda`, `waiter/checkout`.

**Impacto concreto** O produto opera em Wi-Fi de restaurante — o cenário de rede mais hostil que
existe em ambiente comercial (metal, vapor, forno de micro-ondas, muitos dispositivos). O sistema
**sabe** disso: construiu fila offline no app do garçom, e o dashboard tem fallback de polling para
quando o WebSocket cai. Mas a fila offline cobre lançar pedido, e **não** cobre `checkout` nem
`PaymentPanel`.

Cenário: o garçom fecha a conta de uma mesa, a rede oscila no meio do registro de pagamento. Não há
fila, não há indicação de "offline", e há proteção contra duplo envio (`busy`) — então o botão
permanece travado enquanto a requisição pende, e o resultado depende de o `fetch` resolver ou não.
Se falhar, o operador não sabe se o pagamento entrou. Ele vai perguntar ao caixa, ou tentar de novo.
A idempotência HTTP protege contra retry da **mesma** chave, mas o frontend gera chave nova a cada
chamada (**C8** da Fase 4) — então tentar de novo cria um segundo pagamento.

**Correção sugerida** Estender a fila offline do garçom para os fluxos de dinheiro, ou — mais simples
e suficiente — um indicador global de conectividade persistente (o `LiveShiftChip` já mostra estado de
conexão!) mais bloqueio explícito de ações financeiras quando offline, com mensagem que diga o que
fazer. E reusar a mesma `Idempotency-Key` no retry manual.

## D7 — Estado de sucesso ausente em 43 de 69 telas
Sonda por `toast|success|feedback`: presente em 26, ausente em **43**. Inclui fluxos onde o operador
precisa saber que deu certo: `orders` (lançar pedido), `menu/produto-form` (salvar produto),
`cash/dialogos` (movimento de caixa), `mesa/pagamento`, `inventory/dialogos`, `kds/board`,
`customers`, `settings`, `onboarding`, `integrations` (as 3 telas), `platform/*`.

`useToast` existe no design system e é importado por **5** arquivos. Nas outras 64 telas, "deu certo"
é comunicado implicitamente: a lista recarrega, o modal fecha. Isso funciona quando a mudança é
visível; falha quando não é (salvar configuração, ajustar permissão, alterar preço) — o operador clica,
nada muda visivelmente, e ele clica de novo.

## D8 — 45 superfícies fora do gate de browser
As 24 rotas auditadas cobrem bem a operação diária. Fora ficam, por ordem de risco:

| Superfície | LOC | Por que importa |
|---|---:|---|
| `/app/ai` → `BrainDashboard` + `CerebroImersivo` | **4.670** | As duas maiores telas do app; nenhuma verificação de contraste, foco, overflow ou heading |
| `/kds` (kiosk, passe, histórico) | ~2.000 | Roda em monitor dedicado, resolução que não está nos 5 viewports testados |
| `/waiter/tables/:id`, `/order`, `/checkout` | **3.786** | O fluxo completo do garçom; só `/waiter/tables` e `/waiter/orders` são testados |
| `/app/reports/*` (11 das 12 abas) | — | Só `impact` é testada |
| `TableOperationModal` + `PaymentPanel` + `OrderComposer` | **3.905** | O PDV real |
| `/auth/set-password`, códigos de recuperação | 273 | Primeira experiência do usuário |

O gate **já sabe** navegar rotas do dashboard e do garçom e já testa modais (há checagens específicas
de "table primary action opens its operational modal"). Adicionar rotas é configuração, não obra.

## D9 — Alvos de toque inconsistentes
Distribuição de `min-height` em todo o CSS:
```
44px:38   34px:26   38px:25   40px:19   48px:17   42px:15
36px:15   58px:14   32px:14   30px:14   46px:11   50px:10   54px:9   24px:9
```
Catorze valores distintos. WCAG 2.2 AA (2.5.8) exige 24×24px, então o piso legal é atendido; mas o
recomendado para uso com dedo é 44px, e **o app do garçom — mobile-first, usado com uma mão — tem 6
controles a 34px** contra apenas 3 a 44px
([waiter.css](restaurant-os/apps/web/src/waiter/waiter.css), `kds.css`). Em serviço, alvo de 34px com
o polegar em movimento erra.

## D10 — `brain-legacy.css`: 33 animações sem `prefers-reduced-motion`
`prefers-reduced-motion` está **bem** coberto: 38 de 51 arquivos CSS o declaram, e dos 13 sem, 12 têm
entre 1 e 5 transições (irrelevante). A exceção é
[components/brain/brain-legacy.css](restaurant-os/apps/web/src/components/brain/brain-legacy.css):
**33 declarações de `animation`/`transition` e nenhuma guarda**. O nome "legacy" sugere camada
residual — e reforça **D12**.

## D11 — `aria-live` ausente em 20 telas com atualização assíncrona
Ausente em: `floor`, `tables`, `kitchen+bar`, `kds kiosk`, `kds/historico`, `orders/detalhe`,
`cash/dialogos`, `menu/produto-form`, `menu/produto-detalhe`, `menu/receita`, `menu/operacoes`,
`menu/pracas`, `menu/modificadores`, `inventory/dialogos`, `delivery`, `ai`, `ai/chat`,
`settings/personalizacao`, `platform/universo`, `waiter/modificadores`.

`kitchen+bar` e `kds kiosk` são os mais relevantes: são telas cujo **conteúdo inteiro** muda por push
de WebSocket. Sem região `aria-live`, um operador com leitor de tela não é informado de que um pedido
novo chegou — a informação central do KDS. `ReportsCenter` faz isso corretamente
(`role="status"`, `role="alert"`, `aria-live="polite"` — e o gate de a11y verifica); o padrão existe e
não foi propagado.

## D12 — 67.389 linhas de CSS e ao menos 4 camadas de tema coexistindo
Confirma **Z9** da Fase 0 com medição: 51 arquivos, 67.389 linhas de CSS para 109.277 de TS/TSX
(razão 0,62), gerando 430 KiB raw / 73 KiB gz de CSS global bloqueante (**P16** da Fase 3).

Camadas identificáveis pelos nomes: `design-system/v2/tokens.css` + `foundations.css` +
`design-100.css` (v2), `design-system.css` (v1?), `theme-ember.css`, `theme-command.css`,
`brain-legacy.css`, `*-v2.css` (7 arquivos de feature), mais 10 arquivos por página no nível raiz
(`admin.css`, `alerts.css`, `customers.css`, `reports.css`, `settings.css`, `login.css`, `mfa.css`,
`styles.css`, …).

Não afirmo que haja regra morta — não medi cobertura de CSS em runtime, e o `check:web:design`
verifica que arquivos específicos existem e contêm o esperado, o que sugere que são todos vivos. O
achado é o **custo de manutenção**: `styles.css` é o arquivo mais editado do repositório inteiro (70
commits) porque não há um lugar canônico onde uma mudança visual se aplique.

**Como medir antes de agir**: rodar o Coverage do DevTools (ou `--enable-blink-features` com
`CSS.startRuleUsageTracking`) nas 24 rotas do gate e listar seletores nunca aplicados. O harness
Chromium já existe.

---

# Lote 1 — Autenticação e primeira experiência (5 telas)

| # | Tela | Estados presentes | Achados |
|---|---|---|---|
| 1 | **Login** ([LoginPage.tsx](restaurant-os/apps/web/src/auth/LoginPage.tsx), 621 LOC) | carregando ✅, erro ✅, sucesso ✅, live ✅ | Coberta pelo gate (`/login`, 5 viewports, 2 temas). Sem estado vazio (não se aplica). **Sem `disabled` durante submit** — a proteção contra duplo envio depende do estado interno; verificar. `login.css` tem fontes < 10px |
| 2 | **Definir senha** ([SetPasswordPage.tsx](restaurant-os/apps/web/src/auth/SetPasswordPage.tsx), 167) | erro ✅, live ✅ | **Fora do gate.** Sem estado de carregando e **sem sucesso**: o usuário define a senha e não recebe confirmação explícita. É a primeira interação de todo funcionário novo com o produto |
| 3 | **Códigos de recuperação** ([RecoveryCodesPage.tsx](restaurant-os/apps/web/src/auth/RecoveryCodesPage.tsx), 106) | erro ✅, live ✅ | **Fora do gate.** Sem sucesso, sem confirmação. Tela que exibe segredos de uso único e não confirma que foram salvos — pede um "confirmo que guardei" antes de permitir sair |
| 4 | **Step-up MFA** ([MfaStepUpProvider.tsx](restaurant-os/apps/web/src/auth/MfaStepUpProvider.tsx), 273) | erro ✅, live ✅, confirm ✅, submit travado ✅ | O gate verifica "MFA fits every viewport without global page scrolling" — bom. Sem estado de sucesso: após confirmar o fator, a ação original retoma sem feedback |
| 5 | **Boot screen** ([RestaurantBootScreen](restaurant-os/apps/web/src/components/boot/RestaurantBootScreen.tsx)) | — | Bem resolvido: esqueleto estático em [index.html:126-132](restaurant-os/apps/web/index.html) pinta antes do JS, `role="status"` + `aria-live="polite"`, `prefers-reduced-motion` tratado no CSS inline. FCP bom; o LCP é atrasado por **P10** da Fase 3 |

# Lote 2 — Operação ao vivo: overview, salão, produção (9 superfícies)

| # | Tela | LOC | Achados |
|---|---|---:|---|
| 6 | `overview` | 1.225 | Coberta. Estados de fonte por permissão bem modelados (`unavailable`/`loading`/`error`/`ready` por fonte — [OperationalDashboard.tsx:740-771](restaurant-os/apps/web/src/pages/OperationalDashboard.tsx)); é o melhor tratamento de estado do app. **Sem sucesso** |
| 7 | `floor` (FloorSection) | 192 | Coberta. **Sem `aria-live`** numa tela cujo conteúdo muda por push |
| 8 | `floor/SalonView` | **3.928** | Coberta, com 4 checagens dedicadas no gate (seleção visível, locator, radar em modo Flow, rail sem zoom). **Única tela com todos os 10 estados da sonda** — é a referência do app. Ressalvas: `window.confirm` em :2829 (**D5**), 93 chars hardcoded (**D4**) |
| 9 | `floor/editor` (FloorMapCanvas) | **5.451** | O maior arquivo do frontend. **Sem sucesso** ao salvar o mapa. 115 chars hardcoded. Tem `FloorModal` próprio |
| 10 | `tables` | 413 | Coberta. **Sem carregando, sem erro, sem `aria-live`, sem confirmação, sem sucesso** — 5 dos 10. É a tela com menor cobertura de estado entre as auditadas pelo gate. Muda status de mesa (ação com efeito operacional) sem confirmar nem confirmar-se |
| 11 | `kitchen` + `bar` (KdsSection) | 147 | Coberta (`/app/kitchen`, `/app/bar`). **Sem carregando, sem vazio, sem `aria-live`** no wrapper — os estados vivem no `KdsBoard` |
| 12 | `kds/board` | 1.547 | **Fora do gate.** Vazio ✅ (bem feito, ver **D1**), offline ✅, live ✅. Sem carregando, sem sucesso. 66 chars hardcoded |
| 13 | `kds kiosk` | 186 | **Fora do gate** — e roda em monitor dedicado, resolução não testada. Sem carregando, sem vazio, **sem `aria-live`** |
| 14 | `kds/passe`, `kds/historico` | 276 | **Fora do gate.** `passe` sem erro; `historico` sem erro e sem `aria-live` |

# Lote 3 — Comanda, conta e caixa (9 superfícies)

| # | Tela | LOC | Achados |
|---|---|---:|---|
| 15 | `orders` | 323 | Coberta. **Sem vazio, sem sucesso, sem confirmação.** Lançar pedido é a ação mais frequente do sistema e não confirma |
| 16 | `orders/detalhe` | 284 | **Sem carregando, sem erro, sem `aria-live`, sem sucesso** |
| 17 | `orders/novo` (NewOrderIntakeModal) | 346 | Estados razoáveis; **sem confirmação e sem sucesso** |
| 18 | `billing` | 391 | Coberta. **Sem vazio, sem offline** (**D6**) |
| 19 | `billing/detalhe` | 449 | **Sem erro.** Tem `confirmAction()` próprio (nem DS, nem FloorModal — quarta variante de confirmação) |
| 20 | `billing/divisao` | 337 | **Sem carregando, sem vazio, sem confirmação.** Divisão de conta entre pagantes sem confirmação de fechamento |
| 21 | `cash` | 1.507 | Coberta. Cobertura de estado boa (7/10). **Sem offline** — e é a tela do dinheiro |
| 22 | `cash/dialogos` | 594 | **Sem carregando, sem vazio, sem `aria-live`, sem sucesso.** Movimento de caixa (sangria, suprimento) sem confirmação de que entrou |
| 23 | `mesa/workspace` + `drawer` + `pagamento` + `comanda` | **5.452** | **Fora do gate** (embora o gate teste a abertura do modal). `PaymentPanel` protege duplo clique corretamente (`busy` — [:42,148,202](restaurant-os/apps/web/src/components/table-action/PaymentPanel.tsx)) mas **sem offline** e **sem sucesso**. 56 + 11 chars hardcoded |

# Lote 4 — Cardápio e estoque (10 superfícies)

| # | Tela | LOC | Achados |
|---|---|---:|---|
| 24 | `menu` | 502 | Coberta. **Sem vazio, sem confirmação** |
| 25 | `menu/produto-form` | 334 | **Sem carregando, sem vazio, sem `aria-live`, sem sucesso.** Formulário principal de cadastro: salva e não diz que salvou |
| 26 | `menu/produto-detalhe` | 255 | **Sem `t()` — tela inteira sem i18n** (**D4**). Sem carregando, sem erro |
| 27 | `menu/receita` | 337 | **Sem `aria-live`, sem confirmação, sem sucesso** |
| 28 | `menu/operacoes` | 331 | **Sem carregando, sem erro, sem `aria-live`, sem confirmação, sem sucesso, sem submit travado** — 6 dos 10 ausentes |
| 29 | `menu/pracas` (StationsCenter) | 230 | **Sem `t()`** (**D4**). Sem `aria-live`, sem confirmação |
| 30 | `menu/modificadores` | 388 | Melhor do lote (6/10). Sem `aria-live`, sem confirmação |
| 31 | `inventory` | 1.494 | Coberta. Boa cobertura (7/10). **Sem confirmação** em ajuste de estoque — operação que altera valor patrimonial |
| 32 | `inventory/dialogos` | 775 | **Sem carregando, sem vazio, sem `aria-live`, sem sucesso** |
| 33 | `customers` | 691 | Coberta. **Sem confirmação, sem sucesso.** Trata dados pessoais (ver **B1** da Fase 2 — sem caminho de anonimização na UI) |

# Lote 5 — Relacionamento, alertas e entregas (8 superfícies)

| # | Tela | LOC | Achados |
|---|---|---:|---|
| 34 | `reservations` | 1.947 | Coberta. 8/10 — bom. Sem offline |
| 35 | `alerts` | 1.202 | Coberta. **9/10 — a segunda melhor tela do app** (só falta `reducedMotion` no TSX, que está no CSS). Referência de qualidade |
| 36 | `alerts/sino` | 422 | Gate tem checagem dedicada ("alert bell badge and dropdown stay inside their composition"). Sem carregando, sem erro, sem confirmação |
| 37 | `delivery` | 1.893 | Coberta, com 2 checagens dedicadas (marcadores vetoriais sem emoji, modal acessível). **Sem `aria-live`** numa tela de rastreamento em tempo real. 16 literais hex em TSX |
| 38 | `delivery/entregador` | 870 | Boa cobertura (7/10). Sem sucesso |
| 39 | `delivery/mapa` (Mapbox) | 852 | **Fora do gate.** Sem carregando (o mapa carrega de CDN — ver **B6** da Fase 2), sem confirmação, sem submit travado |
| 40 | `reports` | 1.407 | Coberta em 1 de 12 abas. É a **referência de acessibilidade** do app: `role="tablist"`, `role="tab"`, `aria-selected`, foco itinerante (`tabIndex` -1/0), navegação por seta, `aria-labelledby` no painel, `role="status"`, `role="alert"`, `aria-live="polite"` — tudo verificado pelo gate. **Sem sucesso** (exportar relatório não confirma) |
| 41 | `reports/impact` | 328 | Coberta. **Sem carregando, sem vazio, sem erro** — 3 ausentes numa tela que faz agregação pesada (**P13** da Fase 3). Usa `<details>/<summary>` para drilldown nativo de teclado — boa escolha |

# Lote 6 — Sinapse / IA (4 superfícies, 4.670 LOC)

**A área com maior desproporção entre investimento e verificação do app.**

| # | Tela | LOC | Achados |
|---|---|---:|---|
| 42 | `ai` (BrainCenter) | 546 | **Fora do gate.** **Sem vazio, sem `aria-live`, sem confirmação, sem submit travado.** 26 `useQuery` (**P6** da Fase 3) |
| 43 | `ai/dashboard` (BrainDashboard) | **2.622** | **Fora do gate.** Cobertura de estado boa (7/10). **253 chars hardcoded** |
| 44 | `ai/imersivo` (CerebroImersivo) | **2.048** | **Fora do gate.** **Sem `t()` — tela inteira sem i18n.** Sem carregando, sem erro. **277 chars hardcoded**, mais 306 em `universe-model.ts` |
| 45 | `ai/chat` (BrainChat) | 400 | **Fora do gate.** Sem `aria-live` — num **chat**, onde a resposta chega assíncrona e é exatamente o caso de uso de região viva. Sem confirmação, sem sucesso |

Somados, `components/brain` concentra **836 caracteres hardcoded** (o maior bloco do **D4**) e **32
literais hex em TSX** (o maior bloco da dívida de token). São 4.670 LOC de interface sofisticada
(órbitas determinísticas, núcleo, lentes) **sem uma única verificação automatizada de contraste,
foco, overflow ou hierarquia de heading**, e sem tradução.

# Lote 7 — Sistema, plataforma e app do garçom (12 superfícies)

| # | Tela | LOC | Achados |
|---|---|---:|---|
| 46 | `integrations` | 1.552 | Coberta, com checagens de a11y dedicadas. **`window.confirm`** (**D5**). Sem sucesso |
| 47 | `integrations/webhooks` | 648 | Coberta. **3× `window.confirm`** (**D5**). Sem sucesso |
| 48 | `integrations/parceiros` | 594 | Coberta. **`window.confirm`** em revogação de credencial (**D5**) |
| 49 | `onboarding` | 499 | Coberta. **Sem confirmação, sem sucesso** — num checklist, cujo propósito é dar sensação de progresso |
| 50 | `settings` | 419 | Coberta. **Sem confirmação, sem sucesso.** Salvar configuração sem feedback é o caso mais grave de **D7** |
| 51 | `settings/mfa` | 419 | **Sem vazio, sem sucesso** |
| 52 | `settings/personalizacao` | 273 | **Sem vazio, sem `aria-live`, sem confirmação, sem sucesso.** Muda o accent de toda a filial |
| 53 | `settings/assinatura` | 255 | Coberta (`/app/settings/subscription`). **Sem sucesso, sem submit travado** |
| 54 | `settings/usuarios` (AdminCenter) | 829 | **Sem sucesso.** Criar usuário e atribuir papel sem confirmação visível |
| 55 | `platform/contas` | 1.520 | Coberta. **63 chars hardcoded** (na baseline de i18n) |
| 56 | `platform/universo` | 539 | **Fora do gate.** **Sem carregando, sem vazio, sem erro, sem `aria-live`, sem confirmação, sem sucesso** — 6 ausentes. É 3D (Three.js, 248 KiB gz) |
| 57 | `platform/dlq` + `platform/tenant` | 898 | `tenant` tem **3× `window.confirm`** em ações comerciais críticas (**D5**) |
| 58-62 | **App do garçom** (`mesas`, `mesa`, `pedido`, `checkout`, `pedidos`) | **4.358** | Só `/waiter/tables` e `/waiter/orders` cobertas; **`mesa`, `pedido` e `checkout` (3.786 LOC) fora do gate**. `mesa` e `pedido` têm 8/10 — bem feitos, com offline real. **`checkout` sem offline** (**D6** — é onde entra dinheiro). `mesas` e `pedidos` sem sucesso e sem submit travado. 6 controles a 34px (**D9**), 13 declarações a 8px (**D3**) |
| 63 | `waiter/shell` | 385 | Sem carregando, vazio, erro nem submit travado (é shell — parcialmente esperado) |
| 64 | `waiter/modificadores` (ModifierSheet) | 158 | **Sem carregando, vazio, erro, sucesso, `aria-live` nem confirmação** — 6 ausentes. É onde o garçom escolhe "sem cebola" |
| 65-69 | Modais globais: `CommandPalette` (601), `ImpactCockpit`, `SubscriptionPanel`, `AdminCenter`, `BackgroundJobsDeadLetterPanel` | — | `CommandPalette` sem erro, sem confirmação, sem submit travado. O gate verifica contenção e restauração de foco em diálogos legados |

---

# Consolidado de estados: as 69 superfícies

| Estado | Presente | Ausente | Observação |
|---|---:|---:|---|
| Carregando | 45 | **24** | Vários ausentes são diálogos (aceitável) |
| Vazio | 49 | **20** | Ausências relevantes: `orders`, `billing`, `menu`, `ai` |
| Erro | 55 | **14** | Melhor coberto |
| **Sucesso** | 26 | **43** | **Pior indicador** (**D7**) |
| **Offline** | 12 | **57** | Crítico nos fluxos de dinheiro (**D6**) |
| `aria-live`/`role=status` | 49 | **20** | Crítico no KDS e no chat (**D11**) |
| Confirmação | 37 | **32** | E onde existe, em 4 padrões diferentes (**D5**) |
| Submit travado | 40 | **29** | Fluxos de dinheiro **estão** protegidos |
| `t()` (i18n) | 66 | **3** | Mas 41 arquivos com texto hardcoded (**D4**) |

**Telas de referência** (a copiar, não a corrigir): `floor/SalonView` (10/10), `alerts` (9/10),
`reservations` (8/10), `waiter/mesa` e `waiter/pedido` (8/10), `reports` (padrão de a11y de abas),
`overview` (modelagem de estado por fonte e permissão).

---

## O que não pude verificar

| Item | Por que | Como verificar |
|---|---|---|
| Aparência real das 45 superfícies fora do gate | Screenshots via Browser pane travam nesta máquina (limitação conhecida) | Adicionar as rotas a `check-web-browser-quality.mjs` — o harness existe e já faz captura determinística |
| Se algum CSS é regra morta (**D12**) | Não medi cobertura em runtime | DevTools Coverage / `CSS.startRuleUsageTracking` nas 24 rotas do gate |
| Legibilidade real das fontes < 10px no ambiente (**D3**) | Depende de distância, luz e tela física | Teste com 2 operadores em serviço real, KDS a 1 m e tablet em movimento |
| Qualidade da microcópia e das mensagens de erro | Exige leitura de todas as strings em contexto, não varredura | Revisão de conteúdo sobre os catálogos i18n (7.805 chaves) com um redator |
| Se os operadores entendem a ação primária de cada tela | Nenhuma análise estática responde | 5 sessões de teste com usuário, tarefas reais (abrir mesa, lançar pedido, dividir conta, fechar caixa) |
| Comportamento com teclado virtual cobrindo campo no mobile | Precisa de dispositivo real | iOS Safari e Android Chrome no `/waiter/checkout` e no login |
| Se o gate de i18n vermelho é conhecido e aceito (**D4**) | Decisão de equipe, não fato técnico | Perguntar; e verificar o último run verde do workflow no GitHub Actions |

---

*Próxima fase: `06-codigo.md` — qualidade de código e entrega.*
