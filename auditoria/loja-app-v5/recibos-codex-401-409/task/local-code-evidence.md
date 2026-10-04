# MaWall — evidência de código local (auditoria somente leitura)

Data da inspeção: 2026-10-01. Checkout: `C:\Users\Luiz\Documents\GitHub\MaWall`. Os caminhos abaixo são relativos a esse checkout e as linhas foram lidas do working tree atual. Nenhuma configuração, conta, pedido, cobrança, SMS ou e-mail foi alterado ou enviado.

## Base e limites

- `.git/HEAD` aponta `refs/heads/feat/loja-app-v5`; `git rev-parse HEAD` confirmou `f394796ffe875050ef45f6826f1adc2f8e7083e2`.
- Ref local `origin/main` = `f394796ffe875050ef45f6826f1adc2f8e7083e2`; ref `main` local = `df8bfda7c70db3a18a1f089b885421d70597cbf3`. A main remota foi revalidada separadamente pelo trabalhador GitHub; esta inspeção não fez fetch.
- `git status --short --branch --untracked-files=no`: nenhum tracked modificado; branch `feat/loja-app-v5...origin/feat/loja-app-v5 [ahead 1]`. Não se inferiu limpeza de arquivos não rastreados.
- Não houve AGENTS.md/SKILL.md rastreado na consulta `git ls-files '*AGENTS.md' '*SKILL.md'`; os caminhos ancestrais consultados e `.agents` de repo/restaurant-os não existiam. Não foram lidos `.env`, credenciais, configurações privadas ou logs de execução.
- O Git do usuário recusou inicialmente por ownership diferente. A consulta funcionou com o Git bundled e `-c safe.directory=C:/Users/Luiz/Documents/GitHub/MaWall` por chamada, sem modificar configuração global. `git status` avisou `unable to access C:\Users\Luiz/.config/git/ignore: Permission denied`; o arquivo não foi lido nem se contornou a restrição.
- Este trabalhador não controlou navegador e não viu pixels das referências ou produção. Todos os achados aqui são inspeção de código; a comparação de pixels e a navegação runtime ficam com o coordenador. Nenhum teste de compra foi executado.

## Achados e limitações de integração por código

| ID | Esperado / implicação | Observado no HEAD | Prioridade sugerida | Prova e origem provável |
|---|---|---|---|---|
| LC-01 | Prévia do painel representa o nome e fallback de marca vistos na filial pública. | A prévia escolhe `networkName || storeName`; a loja pública usa `store.name` no h1 e iniciais do logo. Redes cujo nome difere do nome da filial têm divergência entre prévia e loja. | P2 | `restaurant-os/apps/web/src/components/settings/StorefrontPreview.tsx:99` (nome), `:100` (iniciais), `:194` (h5); `restaurant-os/apps/menu/src/components/StoreIdentity.tsx:128` (iniciais), `:189` / `:203` (h1). Origem: dois renderizadores independentes com regras diferentes. |
| LC-02 | Atualizações de vitrine/aparência feitas no painel têm comportamento de propagação conhecido para um cliente com a aba já aberta. | Ao voltar/focar a aba, a loja revalida apenas menu. Status serial de 25s atualiza disponibilidade. Logo/capa/theme/banner/stories/variants/capabilities permanecem no snapshot inicial do Store até reload ou nova leitura antes do submit/recuperação. Não foi demonstrado um mecanismo de atualização desses campos em tempo real. | P2 / limite a verificar | `restaurant-os/apps/menu/src/App.tsx:1027` / `:1036` (store inicial), `:1140` (refresh só menu), `:1217` / `:1221` / `:1248` (status disponibilidade), `:1791` / `:1796` (releitura store antes do submit). Não é reprodução de perda de pedido: submit revalida. |
| LC-03 | Repetir pedido e avaliar mantêm uma experiência coerente ao entrar na conta. | Login troca toda a lista para AccountOrders. Essa lista usa apenas acompanhar/atualizar; não consome onReorder nem onRate. A lista do dispositivo tem Repetir e Avaliar. Portanto tais ações desaparecem da lista ao estar autenticado. | P2 | `restaurant-os/apps/menu/src/screens/OrdersScreen.tsx:29` (seleção por account), `:34` (props AccountOrders), `:44` / `:48` / `:51` (ações da conta), `:92` / `:93` (ações dispositivo). Não houve prova runtime. |
| LC-04 | Evidência automatizada atual tem cobertura e limites descritos corretamente. | Os comentários em journey/steps dizendo que a loja não tem gate por clique estão desatualizados: existe check-menu-browser-quality.mjs, que usa apps/menu/dist + servidor real + Chromium/CDP e toque. O backend é fixture e o script não captura screenshots; portanto não prova produção nem paridade pixel com estas oito referências. | P3 documentação / limite da certificação | `restaurant-os/scripts/check-menu-browser-quality.mjs:80`–`:105` (real/fixture/sem screenshot), `:399`–`:413` (390/1280 e PUB03 320/360/390/1280). Comentários stale: `restaurant-os/apps/menu/src/state/journey.ts:11`–`:15`; `restaurant-os/apps/menu/src/state/steps.ts:127`–`:129`. Nenhum gate foi executado nesta auditoria. |

Os achados de débito na entrega e concorrência de campanhas estão detalhados no apoio `api-tenant-evidence.md`; pertencem ao backend e não devem ser descritos como incidentes reproduzidos em produção.

## Configuração do painel e efeitos de cada gesto

| Superfície / gesto | Persistência e efeito | Prova |
|---|---|---|
| Identidade, descrição, telefone, networkName, branchLabel | Digitar cria draft local e status dirty; sair do campo (`onBlur`) faz onCommit. Campo vazio é enviado como null. networkName é removido do patch quando falta permissão de rede. | `restaurant-os/apps/web/src/components/settings/storefront-v5-fields.tsx:67`–`:73`; `restaurant-os/apps/web/src/lib/storefront-v5-state.ts:128`–`:135` |
| Toggles de configuração | `onChange` chama persistência imediatamente; um clique muda produção. | `restaurant-os/apps/web/src/components/settings/storefront-v5-fields.tsx:109` |
| Selects de configuração | `onChange` chama persistência imediatamente. | `restaurant-os/apps/web/src/components/settings/storefront-v5-fields.tsx:209`–`:215` |
| Números | Draft no onChange válido; valida inteiro/faixa no onBlur e persiste se válido. Erro aparece e não envia valor inválido. | `restaurant-os/apps/web/src/components/settings/storefront-v5-fields.tsx:151`–`:175` |
| CAPA/PROMO | Clique na variante persiste imediatamente. | `restaurant-os/apps/web/src/components/settings/StorefrontVitrineBlock.tsx:57` |
| Categoria destacada, upsells | Trocar select/checkbox persiste imediatamente. Até 6 upsells no UI. | `restaurant-os/apps/web/src/components/settings/StorefrontVitrineBlock.tsx:100`–`:104`, `:181`–`:187` |
| Mídia por arquivo | Escolher arquivo só cria preview/draft de crop. O gesto de enviar chama preparação, ticket POST /v1/media/uploads, upload e confirm POST, depois onChange faz commit. Não foi executado. | `restaurant-os/apps/web/src/ui/components/StoreMediaField.tsx:96`–`:125`; `restaurant-os/apps/web/src/lib/store-media-upload.ts:175`–`:195` |
| Mídia por URL | Blur chama saveUrl, que persiste onChange. Remoção confirmada também chama onChange(null). | `restaurant-os/apps/web/src/ui/components/StoreMediaField.tsx:149`, `:161`–`:175`, `:328` |
| Banner/story | Editor local até Save; valida fim > início e arte; Create/Update usa comando com UUID de idempotência e invalida leitura publicada após sucesso. Excluir e drag/reorder também são mutações. | `restaurant-os/apps/web/src/components/settings/StorefrontCampaignsBlock.tsx:148`–`:218`, `:220`–`:249` |
| Clube e recompensas | Editor local até Save; níveis exigem mínimos estritamente crescentes. Clube exige gestão de rede. | `restaurant-os/apps/web/src/components/settings/StorefrontLoyaltyBlock.tsx:61`–`:85`, `:87`–`:118` |
| Entrega grátis | Usa comando separado `api.storefront.setFreeDelivery`, não o patch geral; backend determina o cupom derivado. Não foi executado. | `restaurant-os/apps/web/src/components/settings/StorefrontScheduleBlock.tsx:52`–`:70` |

Não preencher campos, trocar variantes, arrastar campanhas, marcar opções ou testar upload durante auditoria read-only de produção: vários controles salvam sem um botão global de confirmação.

## Estado do salvamento, identidade e prévia

- Patch principal é serializado pelo scope `storefront-config:<branchId>`; token, branchKey e authorization identity são capturados antes de entrar na fila. Uma troca de sessão cancela comandos pendentes, limpa drafts/states/preview; resposta de outra identidade não é adotada. Isso protege a fila local da mesma tela e não implica controle de edição concorrente entre operadores. Prova: `restaurant-os/apps/web/src/components/settings/StorefrontPanel.tsx:169`, `:192`, `:322`–`:405`.
- Resposta bem-sucedida reconhece somente o draft cujo valor ainda coincide com o patch salvo; uma edição mais recente não é apagada por resposta lenta. Prova: `restaurant-os/apps/web/src/lib/storefront-v5-state.ts:138`–`:149`; `StorefrontPanel.tsx:354`–`:359`.
- Falha de leitura tem alerta + botão tentar novamente, separada de loading. Falha de patch preserva estado error e invalida a leitura. Prova: `StorefrontPanel.tsx:368`–`:385`, `:456`–`:489`.
- A prévia usa outro componente/CSS, não um iframe do bundle público. Seu tema dark é estado local inicialmente false; nome pode vir da rede; apresenta status estático de i18n; banner principal é o primeiro publicado ou draft. Logo/capa quebrados caem em iniciais. Não comprova frete, pagamento, login/SMS/e-mail, mapa ou jornada real. Prova: `StorefrontPreview.tsx:60`–`:118`, `:198`; `StorefrontReadinessBlock.tsx:4` declara que cadastro/projeção não provam fornecedores.
- Publicado/resolvido é lido anonimamente por slug; query staleTime 30s. Checklist é progresso de cadastro, não certificação operacional/pagamento. Prova: `StorefrontPanel.tsx:245`–`:251`; `storefront-v5-state.ts:29`.
- Janelas de banner/story/cupom usam `datetime-local`. Os helpers convertem pela timezone do navegador (`getTimezoneOffset` / `new Date(value).toISOString`), não por uma timezone explícita da filial. Se o operador trabalha de outro fuso, o horário digitado representa o fuso do computador. Esta é uma regra observada por código a validar antes de programar campanhas; não se reproduziu erro de campanha. Prova: `storefront-admin-command.ts:94`–`:103`; `StorefrontCampaignsBlock.tsx:535`–`:544`; `CouponsBlock.tsx:387`–`:396`.

## Limites de conteúdo/configuração do UI relevantes ao design

| Parâmetro | Limite UI atual | Fonte |
|---|---|---|
| Tagline / nome de rede / label filial / descrição / notice | 48 / 48 / 24 / 280 / 200 caracteres | IdentityBlock.tsx:34/87–96/74; VitrineBlock.tsx:73 |
| Home / produto / checkout | CAPA ou PROMO / PAGE ou SHEET / SINGLE ou STEPS | VitrineBlock.tsx:50/124–130 |
| Upsells | 6 produtos | VitrineBlock.tsx:181 |
| Reviews mínimo / selo novo | 1–1000 avaliações / 0–90 dias | VitrineBlock.tsx:135–145 |
| Atraso entrega / antecedência agendamento / dias / intervalo / capacidade | 0–120min / 10–240min / 1–14 dias / 15,30,60min / 0–500 (0 ilimitado no texto) | StorefrontScheduleBlock.tsx:92–120 |
| Cota mapa tracking | 0–100000 | StorefrontTrackingBlock.tsx:19–23 |
| Imagem de entrada | jpeg/png/webp/avif, até 20MiB, no máximo 50M pixels | store-media-upload.ts:11–20/82 |
| Imagem processada | logo até 512px dimensão maior / capa até 1600px; saída WebP qualidade 0.86; limite logo2MiB/capa6MiB | store-media-upload.ts:13–14/89–95/137–145 |

Os limites backend e o escopo tenant/branch devem ser considerados junto com `api-tenant-evidence.md`. Não se concluiu que arquivos/dados publicados hoje preencham esses limites.

## Efeitos entre telas da loja (inventário de código)

- Router próprio associa menu, produto, montar, sacola, checkout, endereço, pedidos, cupons, conta e entrar a segmentos sob `/pedir/:slug`; acompanhamento ocupa `/p/:token`. URL inválida degrada para menu; `/enviado` sem token após reload degrada para menu. `steps.ts:24`–`:53`, `:73`–`:101`, `:131`–`:134`.
- Caminho endereço impõe DELIVERY; se a loja não aceita entrega, boot desvia para checkout. `steps.ts:149`–`:174`.
- Cart é separado por slug; conta usa sessionStorage por tenantRef (rede), com fallback slug. Conta de outro scope não é exposta durante troca. `state/cart.ts:43`/`:292`/`:387`; `state/customer-session.ts:23`–`:49`.
- Troca de filial navega para caminho da filial e não transporta cart/token/location/account no handoff; sessionStorage só grava toast de troca. Sessão da rede pode ser restaurada pelo scope tenantRef. `components/BranchSwitcher.tsx:48`–`:53`; `state/customer-session.ts:23`–`:44`.
- Checkout draft é memória somente: note, payment choice, troco, agendamento, coupon draft, confirmação de contato e passo visual. Campos de cartão/tokens/consentimento não são persistidos nesse draft. `state/checkout-draft.ts:3`–`:20`.
- Variantes e capacidades vêm do Store. Campos novos opcionais ausentes significam recurso desligado ou fallback; portanto a mera existência da tela no bundle não prova recurso liberado/configurado no restaurante. `api.ts:201`–`:225`, `:258`–`:313`.

## Validação pendente segura

1. Comparar produção e referências com viewport consistente; confirmar origem de cada conteúdo antes de atribuir diferença a CSS.
2. Em ambiente seguro, validar propagation de mudança de tema/banner/capabilities com aba aberta, voltar/focus/reload e antes do submit.
3. Em ambiente seguro, validar a mesma lista pedidos com visitante e conta, incluindo repetir/avaliar.
4. Em ambiente seguro, validar somente débito e edições concorrentes de campanhas. Não executar toggles/Save em produção para comprovar os candidatos.
