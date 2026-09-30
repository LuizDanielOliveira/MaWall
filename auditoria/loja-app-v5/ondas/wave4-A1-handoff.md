# Onda 4 — A1: painel, configuração e prévia

Data: 2026-09-30. Checkout autoritativo `C:\Users\Luiz\Documents\GitHub\MaWall`, branch `feat/loja-app-v5`. Base da comparação financeira e checkpoint S1: `15cc097a4396b0b3fa9b3811c2c1a7ec41180b66`. Trabalho local desta frente; nenhum commit, push, alteração de produção, credencial, configuração de fornecedor ou ativação de capability realizado por A1. O root permanece integrador dos arquivos compartilhados.

## Resultado e limite

A1 reconstrói a aba existente Configurações → Loja pública: sete seções com conteúdo real, campos do contrato v5, checklist e prévia do rascunho. A prévia e o painel não constituem certificação de funcionamento do upload, do SMS, do tracking ou do pagamento. A2/A3 ainda devem acrescentar os editores de banners, stories, Clube, avaliações, contas, QR e catálogo; nenhuma aba vazia promete esses editores como prontos.

O futuro aplicativo nativo não adia recursos do link público. A entrada atual por telefone é somente perfil neste aparelho. Não há busca de conta privada, endereço, histórico ou saldo por mera informação de telefone. Conta sincronizada futura depende de SMS real e dos gates de autenticação; `PUBLIC_CUSTOMER_LOGIN` não bloqueia o perfil local. WhatsApp nesta UI permanece somente contato comercial da filial.

## Arquivos de A1

Todos os caminhos de código abaixo são relativos a `restaurant-os/`:

- Modificados: `apps/web/src/components/settings/SettingsCenter.tsx`, `StorefrontPanel.tsx`, `StorefrontIdentityBlock.tsx`, `StorefrontHoursBlock.tsx`; `apps/web/src/i18n/index.ts`; `apps/web/src/lib/api.ts`; `scripts/check-token-adoption.mjs`, `check-web-design-contract.mjs`, `check-web-bundle-budget.mjs`.
- Novos componentes em `apps/web/src/components/settings/`: `StorefrontVitrineBlock.tsx`, `StorefrontScheduleBlock.tsx`, `StorefrontTrackingBlock.tsx`, `StorefrontPreview.tsx`, `StorefrontChecklist.tsx`, `StorefrontReadinessBlock.tsx`, `storefront-v5-fields.tsx`, `storefront-v5-blocks.css`, `storefront-preview.css`.
- Novos módulos: `apps/web/src/ui/components/StoreMediaField.tsx`; `apps/web/src/lib/store-media-upload.ts`, `storefront-admin-api.ts`, `storefront-gradient-presets.ts`, `storefront-v5-state.ts`, `storefront-origin.ts`.
- Novos catálogos lazy: `apps/web/src/i18n/locales/parts/pt-BR.storefrontV5.ts` e `en-US.storefrontV5.ts`, chaves equivalentes.
- Novos contratos: `apps/web/src/lib/storefront-dto-contract.test.mjs`, `storefront-v5.behavior.test.mjs`, `store-media-upload.test.mjs`.

`storefront-panel.css` e os controles existentes de horário, pausa, defesa e cupons não foram reescritos. A revisão posterior ajustou somente identidade/cache/cancelamento do bloco de horários e pausa, conforme o adendo ao final. A1 não edita `services/api/**`, `apps/menu/**`, nenhum journal ou engine de pagamento e nenhum pin financeiro. Arquivos de outras frentes no status do checkout não pertencem a esta entrega.

## UX e persistência

1. Seções reais: Visão, Aparência, Vitrine, Atendimento, Acompanhamento, Pagamento e Capacidade. Nav com ícones, alvo de 44 px e pontos de cadastro. Checklist mede configuração, e desconhecido não vira sucesso. Seus botões levam à seção que contém o campo.
2. Desktop ≥1200 px: configuração à esquerda e coluna sticky da prévia à direita. Abaixo disso há uma coluna e expansão explícita da prévia. Não se aplica atributo HTML `hidden` a uma prévia que reaparece em desktop.
3. GET salvo e rascunho são separados. Digitar altera a prévia, blur/change envia o PUT; campo exibe Não salvo, Salvando, Salvo ou erro. PUTs são serializados por filial; uma resposta lenta não apaga uma edição posterior nem a marca como salva. Reverter um toggle enquanto o primeiro envio está pendente envia a escolha final, sem confundir igualdade com o GET antigo. Uma notificação por PUT concluído mantém o padrão existente.
4. Nome da rede exige `tenant.manage`: campo desabilitado para gestor de filial e chave removida de payload misto. Configuração da filial continua `branch.manage`. Consultas de produtos/categorias observam o manifesto `product.view`; falha e falta de permissão são estados explícitos, não catálogo vazio inventado.
5. A prévia recebe nome real da filial, rascunho de identidade, logo/capa, CAPA/PROMO, aviso, preparo, modalidades, rating real quando permitido, produtos reais quando disponíveis e projeção anônima de banner/story. Mostra chip de prévia, sem inventar loja aberta. CAPA/PROMO e claro/escuro na prévia não salvam configuração. Link e QR são do endereço público da loja; QR do link não é QR autenticador de mesa.
6. Presets de gradiente reproduzem as nove artes da fonte `docs/mockups/loja-app-v5/Loja App.dc.html`. Única exclusão de hex literal é o módulo dedicado dos presets/paletas. `storefront-v5-blocks.css` usa tokens `--ros-*`, é plano e entrou no contrato visual. Gradientes e cores específicas do renderizador ficam no módulo/pilha de prévia; nenhuma origem externa de fontes foi introduzida.

## Superfície de configuração

| Grupo | Campos e contratos atendidos |
| --- | --- |
| Identidade | networkName, branchLabel, tagline, description, contactPhone, contactWhatsApp, logoUrl, coverUrl, theme light/dark/auto; accentColor continua na personalização existente |
| Vitrine | homeVariant CAPA/PROMO, productVariant PAGE/SHEET, checkoutVariant SINGLE/STEPS, featuredCategoryId, showRating, ratingMinReviews, showDistance, showBranchSwitcher, newBadgeDays, notice e até seis upsellProductIds ativos |
| Atendimento | pickup/delivery e controles existentes preservados; acceptsTable condicionado à existência de QR ativo; deliveryExtraMinutes, scheduleEnabled, lead, dias, duração e capacidade do slot; frete grátis pelo endpoint próprio, null desliga e zero é uma escolha explícita |
| Acompanhamento | trackingShowsItems, trackingShowsCourier, trackingShowsMap e trackingMapMonthlyCap; zero desliga o mapa, não significa ilimitado; consentimento do entregador e serviço externo continuam pré-condições |
| Pagamento | todos os controles/handlers antigos preservados; novo acceptsDebitOnDelivery em bloco separado; nenhuma mudança de política, reserva, cobrança, SDK, 3DS ou recovery |
| Capacidade | controles anteriores e novos reviewsEnabled, reviewWindowDays, customerLoginEnabled, otpHourlyCap; tabela distingue cadastro salvo, capability resolvida e fornecedor não provado |

Configuração TABLE não garante admissão: política de pré-pagamento REQUIRED/piso existente pode tornar esse modo indisponível porque o endpoint TABLE recusa pagamento online. Não há bypass, mudança de política ou sugestão de alterar pagamento para contornar isso. Agenda e cupom TABLE continuam seguindo o contrato específico da API.

O checklist usa GET salvo; logo/capa/horários/modalidades/QR/avaliações/login são cadastro. Cupom de boas-vindas e Clube vistos na projeção comprovam que estão resolvidos naquele instante; a ausência não prova configuração desligada, porque release/capability também podem ocultar esses dados. Não se mede fornecedor operacional por esses booleans.

## Upload real e prontidão

`StoreMediaField` expõe seleção/drop, prévia, recorte X/Y, progresso, cancelamento, confirmação, erro e remoção inline. Seu contrato: `kind: STORE_LOGO | STORE_COVER`, `value: string | null`, `onChange(value): Promise<boolean>`, opcionais `onDraft`, `onPreview`, `aspect`, `hint`, `disabled`, e `storageConfigured`. Logo/capa não possuem focal point no DTO: recortam-se pixels de verdade em canvas antes de enviar. O blob fica somente na prévia local e não entra no PUT de configuração.

Pipeline: validar MIME e tamanho → decodificar/recortar/redimensionar/encode WebP → solicitar URL assinada de mídia → PUT ao storage sem cookies/Bearer da aplicação → confirmar storageKey+kind → associar a URL HTTPS confirmada pelo PUT do storefront. Logo até 512 px/2 MiB; capa até 1600 px/6 MiB; fonte limitada a 20 MiB e 50 milhões de pixels. Timeout/abort liberam object URL/canvas; callback tardio não revive envio cancelado. Falha de associação conserva o arquivo/erro para decisão do operador.

Sem armazenamento configurado, seleção e URL manual ficam indisponíveis e há explicação inline. Remover URL existente com null continua permitido, inclusive sem storage. URL manual ainda passa pela regra server-authoritative de origem; não há upload falsificado por salvar endereço arbitrário. R2 configurado não equivale a PUT/CORS/operação comprovados; os testes desta frente usam transporte hermético e não tocaram o bucket. A configuração Cloudflare/R2 permanece para quando a implementação estiver pronta, conforme o dono.

## Contratos para A2/A3

`api.ts` contém os tipos v5 de configuração, Banner, Story, Loyalty/Reward, Review/Summary, Account/Export/Erasure e TableQrList/Issue, mais os campos de cupom público/boas-vindas/firstOrder. O teste AST compara todas as chaves graváveis contra a whitelist real `UpdateStorefrontDto`; metadados GET-only não podem ser enviados como PATCH.

`api.storefront.publishedState(slug, signal)` usa a projeção pública com `credentials: omit`, sem CSRF/Bearer ou refresh de operador, e encaminha AbortSignal ao contrato HTTP. `api.storefront.setFreeDelivery(token, minSubtotalCents | null)` usa o helper próprio. Os demais helpers novos ficam em **`lib/storefront-admin-api.ts`**, export `storefrontAdminApi`, a importar somente nos blocos administrativos lazy que realmente os usam:

- banners/createBanner/updateBanner/deleteBanner/reorderBanners;
- stories/createStory/updateStory/deleteStory/**reorderStories**;
- loyalty/updateLoyalty, loyaltyRewards/createLoyaltyReward/updateLoyaltyReward/deleteLoyaltyReward;
- reviews/reviewsSummary;
- accounts com busca exata, accountPersonalData, eraseAccount e revokeAccountSessions;
- tableQrList e issueTableQr.

Eles reutilizam o mesmo `apiFetch` de cookies/CSRF/MFA/UUID por comando. Leitura de conta, exportação e lista QR usam `cache: no-store`. Nenhum helper novo financeiro. Não há import estático desses CRUDs no objeto api compartilhado: a primeira medição mostrou que isso fazia a rota delivery exceder 400 KiB, embora settings estivesse verde. O split corrige o custo no lugar que o criou, sem elevar teto.

A2/A3 devem manter listas/cache por filial, permissões server-authoritative e confirmação inline. Programa de Clube exige `tenant.manage`; dados de conta exigem `customer.manage`; QR GET exige `branch.manage`+`table.view`, emitir/rotacionar exige `branch.manage`+`table.manage`. Token QR de emissão é segredo retornado uma vez: não armazenar em React Query/localStorage/journal ou enviar para analytics; timeout não autoriza rotação cega. O cliente público tem a exceção D28 aprovada de `sessionStorage` 4h na chave `shop:table:v1:<slug>`, após fragmento/replaceState; QR não entra no snapshot durável.

`StorefrontBlockProps` oferece data mesclado, disabled, states, onDraft e onCommit Promise<boolean>. `StorefrontPreview` recebe data, storeName, publicLink, publicState, products, draft e accentColor. Banners/stories editados em A2 precisarão de estado de rascunho próprio para alimentar essa prévia; não modificar otimisticamente GET salvo para fingir sucesso. A2/A3 acrescentam seções reais e traduções no catálogo lazy existente; o root integra nav/checklist/props em arquivos compartilhados.

## Verificação local

Node 22.23.3, dependências existentes, sem instalação. Resultados abaixo não substituem revisão browser, fullgate, staging ou produção.

| Verificação | Resultado |
| --- | --- |
| 7 suites existentes de horários/settings/autorização/estado honesto/image weight/cupons/public-config-fingerprint | repetição final 77/77 passou, sem alterar expectativas; a primeira bateria sem fingerprint tinha 59/59 |
| 3 suites novas de DTO, comportamento React e mídia | 17/17 passaram; recorte, abort, confirmação, permissões, rascunho/erro, autosave concorrente, toggle revertido, null e frete vazio |
| ESLint focado nos 20 arquivos TS/TSX de A1 | passou, nenhum erro/aviso; orçamento não elevado |
| Typecheck web | passou; repetição final no build |
| Build web | primeiro e repetição final após split passaram; tsc -b incluído |
| Design | 19 contratos/26 CSS planos passaram |
| Tokens | 100%, sem regressão legacy |
| i18n | sem regressão; chaves pt-BR/en-US novas equivalentes |
| a11y determinística | 68 contratos passaram |
| exposição de segredo frontend | passou |
| Security baseline | passou: contrato do repo, não medição de headers publicados |
| Help catalog | 100% rotas/superfícies/ações, 13 arquivos UI passaram; conteúdo global continua STRUCTURALLY_COMPLETE_CONTENT_BLOCKED, reviewed=0% |
| Diff-check de fontes A1 | passou |
| Preservação financeira por AST | dois blocos financeiros antigos semanticamente iguais ao HEAD-base |

Hashes AST dos dois blocos anteriores e atuais: `cdf0636703360b78b1670022ac814ce1cd67042066465eaa3cf7000fe386a260` e `16088e3b3b2d7e2fce2f0d553f70ddd5e5a4050b8b822f919d3d3d4c76feca36`. A comparação ignora apenas indentação de JSXText, mantendo props, handlers e tokens de controles.

Primeiro bundle: entry 163,68/165 KiB, CSS 64,11/70, settings 381,41/400; delivery 400,12/400 **falhou**. Lazy-only do StorefrontPanel e dos dois catálogos passou. Essa falha foi tratada pelo split descrito; repetir build/gate é necessário para prova atual, sem aceitar apenas a explicação.

Logs de build locais ficam no workspace da conversa `work/wave4-A1-web-build.log` e `work/wave4-A1-web-build-final.log`. Tentativas iniciais corrigidas: key GET-only defensiveMode no campo genérico, fixtures/path do teste DTO, GC do QueryClient no harness e a falsa declaração de Salvo em resposta lenta. Esses erros não são resultados verdes.

## Pendências antes do fechamento Onda 4/Onda 5

- A2/A3 e integração compartilhada ainda pendentes. Não se entregaram todos os editores por existir helper HTTP tipado.
- Browser do admin com GET v5 verdadeiro/fixture equivalente, catálogo permitido/negado, falhas/slow-save, preview mobile/desktop, claro/escuro, 200%, teclado, uploads sucesso/abort/erro/remove e null. O harness global histórico ainda precisa representar os metadados v5 de config/projeção; não usar ausência de campos como fake operational success.
- Nenhuma captura visual própria de A1 ou baseline novo. A própria prévia estática ainda exige comparação visual com a fonte; ela não implementa os fluxos de checkout/cartão.
- Full suite web, lint global, gate hermético frontend e comparador/browser baseline ficam com o integrador após parar os writers concorrentes; gates focados não os substituem. Mesma PR deve conter baseline legítimo se houver diferença intencional.
- R2/Cloudflare/SMS/Mapbox, consentimento do entregador, caps reais, migração/produção e readiness externa continuam com provas separadas. Nenhuma ativação por A1. Publicação depende da revisão final e do protocolo local sem Actions, com SHA estável e provas de recuperação/pagamento.

### Medição final do split

Fonte estabilizada; segundo build final passou, Vite 3,77 s, PWA 424 entradas/6533,84 KiB. O agregador `node scripts/check-web-quality.mjs --only=bundle,security,secrets,a11y,design,tokens,i18n` passou **7/7**, sem gates pulados. Esta seleção não inclui browser ou full frontend contracts.

```text
PASS entry JS               163.38 KiB / 165.00 KiB
PASS global CSS              64.11 KiB /  70.00 KiB
PASS delivery               399.88 KiB / 400.00 KiB
PASS settings               381.18 KiB / 400.00 KiB
PASS settings StorefrontPanel-*             lazy-only
PASS settings pt-BR.storefrontV5-*          lazy-only
PASS settings en-US.storefrontV5-*          lazy-only
PASS web quality: 7 gate(s) verde(s), nenhum pulado.
```

Os **94 testes focados** finais somam 77 existentes + 17 novos, sem alterar baseline. ESLint focado foi repetido após as correções de autosave e split e passou sem diagnóstico. Log do agregador: workspace da conversa `work/wave4-A1-quality-final.log`. A margem delivery continua pequena (0,12 KiB); novos helpers administrativos devem permanecer nos módulos lazy e o integrador precisa repetir o gate ao acrescentar A2/A3.

Fontes A1 livres para revisão/integração do root. O resultado é checkpoint local A1; browser, fidelidade, A2/A3 e release completo permanecem pendentes.

### Adendo — revisão independente do root: troca de filial durante PUT

Base desta revisão: `67ed3686e81dbe67a4284722bd699535493a13ba`. O root apontou a possibilidade de callbacks TanStack atualizados pelo render da filial nova tratarem resposta da filial anterior. Foi reproduzida com o componente React e TanStack reais: PUT pendente da primeira filial + troca `user.branchId` + rascunho igual na segunda filial apagava esse rascunho e declarava Salvo. Outro teste confirmou a chave global de horários. Os dois testes foram executados vermelhos antes da correção.

Correção: as variáveis de mutation capturam patch, filial, identidade de autorização/sessão, token de sinalização e AbortController antes da fila. A mutation verifica a identidade antes de entrar no cliente HTTP. Mudança de identidade/desmontagem aborta os controllers; callback tardio não modifica cache, rascunho, status, erro ou toast de outro contexto. O wrapper conserva todas as chamadas existentes `update.mutate(patch)`/`mutateAsync(patch)`, inclusive JSX/handlers financeiros. Slug e frete grátis também encaminham cancelamento e descartam resposta após desmontagem. A árvore de editores remonta por identidade para não transportar um arquivo selecionado, rascunho monetário ou frete digitado entre filiais.

Config GET e horários consomem o signal do TanStack. Horários, exceções e pausa usam chave `['storefront-opening-hours', branchId]`; seus writes recebem signal, e callbacks de componentes desmontados não recolocam dado privado no cache limpo. A vida útil do controller de horários suporta o replay de efeitos do StrictMode. Os endpoints, verbos, corpos, limites e campos financeiros continuam iguais. O contrato de horários existente foi atualizado somente para exigir o novo parâmetro opcional signal fora do corpo e `branchId` na montagem; não foi reduzida a verificação de rota/DTO.

Provas atuais: **99/99** testes focados (77 anteriores + 22 novos), typecheck e lint das quatro fontes afetadas passaram. Cinco regressões adicionais cobrem resposta tardia/rascunho, chave por filial, abort em voo e fila antiga sem segundo HTTP, bloco real de pausa após troca e StrictMode. Os dois hashes AST financeiros permanecem iguais também contra esta base. Build e bundle posteriores ao adendo são registrados no fechamento abaixo.

**Limite de servidor:** abort no navegador não desfaz uma gravação que o servidor já recebeu. O `token` do admin é a sentinela `cookie`; não representa uma credencial imutável da filial. `AuthProvider` limpa/cancela consultas quando a identidade muda, mas essa limpeza não aborta mutations por si só. A costura `stopSupportSession` remove/troca cookie antes de resolver `/me`; há uma janela que a proteção por identidade React não consegue autenticar sozinha. Para eliminar desvio de destino em request/retry com cookie substituído antes de o React observar a troca, o servidor precisaria conferir uma identidade esperada de filial/sessão antes de qualquer write, ou a transição de sessão deve bloquear/abortar essas mutations antes de trocar cookie. A1 não modificou AuthProvider/API global nem inventou um header que o servidor ignora. Portanto a correção comprova isolamento local de fila/cache/resposta; não comprova rollback ou binding HTTP server-side durante toda transição de sessão.

Fechamento posterior ao adendo: build passou, `tsc -b` incluído, Vite 2,49 s; bundle e agregador 7/7 passaram novamente. Valores atuais: entrada **163,40/165 KiB**, CSS **64,11/70**, delivery **399,86/400**, settings **381,15/400**. Isolamento lazy dos três prefixos de A1 continua verde. Não houve repin nem alteração de teto. Logs no workspace da conversa: `work/wave4-A1-branch-regression.log`, `wave4-A1-branch-build.log`, `wave4-A1-branch-budget.log`, `wave4-A1-branch-quality.log`. Esta é a medição que prevalece sobre os números anteriores desta página; fonte livre para revisão/commit do root.
