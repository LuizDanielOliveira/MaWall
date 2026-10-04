# E — A aba "Loja pública" em Configurações (apps/web): por que está ruim e como refazer

Analista E · somente leitura · worktree limpo `MaWall-analise-20261001` em `origin/main` 93a5a9d9 · 01/10/2026

> Siglas de caminho: `S/` = `restaurant-os/apps/web/src/`; `CAP/` = `C:/Users/Luiz/AppData/Local/Temp/claude/C--Users-Luiz-Documents-GitHub-MaWall/3af1ba94-91c0-454b-8072-d8dffe519426/scratchpad/analise-20261001/admin-captures/`.

---

## 0. Resumo em uma frase

A aba tem quase todos os campos do plano e o motor de gravação é sólido. O que a deixa "muito ruim" é o formato. Para obedecer à regra do dono ("não quero scroll na tela"), o PR #406 criou um **paginador algorítmico**: o código corta qualquer formulário em "páginas" do tamanho da janela. Com isso, a configuração da loja vira **42 páginas no desktop (1440×900) e 73 no celular (390×844)**, escondidas atrás de **três `<select>` aninhados** e de um botão "Próximo" que o botão flutuante da Sinapse tapa. A **prévia da loja deixou de ficar ao lado do formulário**: agora ela é outro modo, também picotado (3 páginas no desktop, 4 no celular). O mesmo motor desmonta componentes: a prévia do celular, os filtros de cupom, o par logo + área de upload, a grade de horários (um dia por página no celular). Além disso, três textos de pagamento dizem ao dono o contrário do que a produção faz.

---

## 1. Como medi (e o que não medi)

- **Código lido por inteiro**: `S/components/settings/StorefrontPanel.tsx` (1.693 linhas), `StorefrontWorkspace.tsx`, `storefront-workspace-layout.ts`, `storefront-workspace.css`, `StorefrontPreview.tsx`, `StorefrontChecklist.tsx`, `StorefrontIdentityBlock.tsx`, `StorefrontVitrineBlock.tsx`, `StorefrontScheduleBlock.tsx`, `StorefrontTrackingBlock.tsx`, `StorefrontClubTeaserEditor.tsx`, `SettingsSectionNavigation.tsx`, `S/lib/storefront-setup.ts`, `S/lib/storefront-v5-state.ts` (checklist) e as partes de i18n `pt-BR.storefrontV5.ts` e `pt-BR.settings.ts`. Também o diff de `SettingsCenter.tsx`, `settings.css` e `styles.css` entre 1ed8e8ad e 93a5a9d9. Dos outros blocos (Campaigns, Loyalty, Defense, Hours, Coupons, Accounts, TablesQr, Reviews) li só os trechos usados como evidência.
- **Renderização real**: compilei o admin no worktree (`node ./node_modules/vite/bin/vite.js build`, exit 0, `dist/` ignorado pelo git; worktree continua limpo). Escrevi o script de captura `analise-20261001/capture-loja-publica.mjs`. Ele reaproveita a infraestrutura do gate de navegador do admin (`scripts/check-web-browser-quality.mjs`: `startCompressedPreview`, `launchBrowser`, `CdpClient`, `authenticatedQualityFixtureScript`) e a fixture de API da onda 4 do Codex (`ondas/evidence/wave4-admin/browser-probe.mjs`), com duas correções: a rota de horários é `/v1/storefront/config/opening-hours`, não `/v1/storefront/opening-hours` (a fixture do Codex errava a rota, por isso os horários dele nunca carregavam), e o nome da filial passou a vir de `/branches/current`. Rodei pelo PowerShell em 1440×900 claro, 390×844 claro e 1440×900 escuro: os 16 assuntos/tarefas, todas as páginas de cada um, o modo prévia e um salvamento.
- **57 PNGs** em `CAP/`, todos lidos. `CAP/report.json` traz, por tarefa e por página: total de páginas, rótulo do paginador, peças visíveis e estouro horizontal.
- **Produção, leitura pública apenas**: `GET https://intelligent-charm-production-277c.up.railway.app/api/public/v1/s/design` → 200, salvo em `analise-20261001/design-public.json`.
- **Contexto do pedido do dono**: o pedido original ao Codex está em `analise-20261001/codex-owner-requests.txt` (extraído por outro analista).
- **NÃO medido**: a aba logada na produção, porque o painel ao vivo exige sessão e MFA do dono; o upload real para o R2; a re-paginação a cada tecla (risco descrito no §4.10, marcado UNVERIFIED).

---

## 2. A origem da forma atual (o porquê)

Linha do tempo, pelos commits e pelas mensagens do dono:

1. **Onda 4 (PR #399)** construiu o que o roteiro pedia: no desktop, duas colunas com a **prévia fixa (sticky) à direita**, como mostram `ondas/evidence/wave4-admin/1280-light-vitrine.png` e `1280-light-phone-draft.png` (a prévia muda enquanto o banner é digitado). Os 12 a 14 assuntos viravam **pílulas que quebravam em 3 linhas**, e essa barra fixa sobrepunha o checklist (em `1280-light-auth-transition.png` e `1280-light-phone-draft.png` os itens "Logo / Capa / Horário" aparecem por baixo das pílulas).
2. **30/09 21:51**, o dono: *"melhorar o fluxo dessa configuração… ta muito dificil de mexer nele para alguem leigo, tem que ser mais simples mas continuar tendo tudo isso"*. Resposta no commit **736d2c87** ("guide storefront setup through five clear steps"): 5 assuntos em `S/lib/storefront-setup.ts`.
3. **01/10 09:08**, o dono: *"a tela de configurações esta totalmente dificil de mexer… eu nao quero que tenha scroll na tela, nao quero mesmo! … a unica tela q terá scroll é a dashboard! quero um ui ux extremamente pensado para a configurações da loja publica!"*. O Codex perguntou se a regra valia só para essa aba, e o dono respondeu "Começar pelas configurações da loja pública". Resposta no commit **e0b5f744** (PR #406), "simplify settings…": cria `StorefrontWorkspace.tsx` e `storefront-workspace-layout.ts`, um motor que **mede a altura de cada campo e reparte o formulário em páginas** que cabem no espaço livre.

**Diagnóstico**: o dono pediu "sem scroll" e "muito fácil". O Codex atendeu a primeira exigência de forma literal e mecânica, e a segunda foi sacrificada. Não há rolagem. Em troca, o dono tem 42 a 73 viradas de página, componentes desmontados e nenhuma prévia ao vivo. **Qualquer redesenho precisa continuar sem scroll** (é lei do dono). A diferença é que a falta de scroll deve vir do desenho da tela, e não de um algoritmo que corta formulários.

---

## 3. Arquitetura de informação atual (o que existe e onde)

### 3.1 Navegação: quatro níveis, três deles `<select>`

| Nível | Componente | Evidência |
|---|---|---|
| 1. Seção de Configurações | Na aba Loja, a barra lateral de Configurações (Minha segurança, Geral, Financeiro…) **some** e vira um `<select>` "Loja online" no canto. Nas outras abas a barra continua. | `SettingsCenter.tsx` (diff: `compact={active === "storefront"}`); `SettingsSectionNavigation.tsx:49-99`; `storefront-workspace.css:9-29` esconde `.set-head` |
| 2. Assunto | `<select aria-label="Assunto">` com 5 opções | `StorefrontPanel.tsx:581-599` |
| 3. Tarefa | `<select aria-label="O que você quer ajustar?">` com 2 a 5 tarefas + "Prévia da sua loja" | `StorefrontPanel.tsx:600-619` |
| 4. Página | "Anterior · \<select Página N de M\> · Próximo" | `StorefrontWorkspace.tsx:281-317` |

O PR fala em "5 assuntos e 21 tarefas". Pelo código são **16 tarefas**: 2 + 3 + 4 + 5 + 2 (`S/lib/storefront-setup.ts:5-17`). A conta só chega a 21 se cada uma das 5 listas somar a opção "Prévia da sua loja".

### 3.2 Mapa: tarefa → campos → páginas medidas

| Assunto › tarefa | O que configura | Págs 1440 | Págs 390 |
|---|---|---|---|
| Sua loja › Fotos e marca | frase; **logo** (pág. 2 sozinha); **capa** (pág. 3 sozinha); sobre; telefone; recolhido "Nomes, tema e contato pelo WhatsApp" (nome da rede, rótulo da filial, WhatsApp, tema, link para a cor em Personalização) | 4 | 5 |
| Sua loja › Endereço do link | slug | 1 | 1 |
| Vitrine › Cardápio | Capa/Promoções (mini-arte), aviso, categoria em destaque; recolhido "Mais opções do cardápio" (variante de produto e de checkout, mostrar nota, mínimo de avaliações, distância, troca de filial, selo "novo", upsell); disclosure do meio a meio | 2 | 3 |
| Vitrine › Banners | lista + editor (focal X/Y em **números**) | 1 | 2 |
| Vitrine › Stories | lista + editor | 1 | 2 |
| Atendimento › Pedidos e horários | retirada, entrega, aceite automático, pedido mínimo, preparo mín./máx., **grade semanal**, exceções, pausa, pedido na mesa, minutos extras de entrega; recolhido "Agendamento e frete grátis" | **8** | **14** |
| Atendimento › Pagamento | Pix online (3 modos), vale, cartão no site + parcelas, aviso fixo "pagamento antes do preparo", na entrega: dinheiro, cartão, Pix, débito | 3 | 6 |
| Atendimento › Mesas e QR | lista de mesas, emitir QR | 1 | 2 |
| Atendimento › Acompanhamento | itens, entregador, mapa, teto do mapa | 2 | 3 |
| Promoções e clientes › Cupons | filtros + nova promoção | 1 | 2 |
| › Avaliações | receber, dias, mínimo para nota, resumo e lista | 2 | 3 |
| › Clube de pontos | programa (Editar) + recompensas | 1 | 2 |
| › Banner do Clube | prévia + mensagem + arte e cores + ação | 4 | 8 |
| › Contas e privacidade | conta do cliente, exigir conta, cartões salvos, limite de OTP, busca LGPD | 2 | 4 |
| Conferir e compartilhar › Link e conferência | checklist, link e copiar/abrir, funil, **chave Publicar** (pág. 2) | 2 | 4 |
| › Diagnóstico e proteção | modo defensivo, tetos, tabela de disponibilidade | **7** | **12** |
| **Total de configuração** | | **42** | **73** |
| Modo "Ver prévia" | prévia do celular + link/QR | 3 | 4 |

Fonte: `CAP/report.json` (campo `totalPages` por tarefa). Nenhuma página estourou na horizontal (`hOverflow: false` em todas).

### 3.3 Itens do plano §2 sem lugar, duplicados ou mal colocados

- **Duplicado**: `ratingMinReviews` aparece em Vitrine › Mais opções (`StorefrontVitrineBlock.tsx:133-138`) e em Avaliações (`StorefrontReviewsBlock.tsx:40`). O link público e o QR aparecem em "Link e conferência" e de novo na Prévia (pág. 3/3).
- **Mal colocado**: o checklist "Confira o básico", que deveria ser a porta de entrada (roteiro: "um card 'Checklist da loja' no topo"), está no **último** assunto (`StorefrontPanel.tsx:644-652`, `data-sfp-section="publicacao"`). A chave **Publicar** fica na página 2 do último assunto (`:1098-1137`). A cor da loja (accent) mora em outra aba (Personalização).
- **Agendamento**: o dono pediu ao Codex *"gostaria de remover essa parte de agendar pedido"* (01/10 09:08). Na produção ele está desligado (`schedule.enabled:false` em `design-public.json`), mas o admin ainda mostra o bloco e o mistura com "frete grátis" no mesmo recolhido (`StorefrontScheduleBlock.tsx:299-382`).
- **Faltando em relação ao roteiro da onda 4** (`ondas/wave4.workflow.js:24`): prévia ao vivo **ao lado** do formulário; seletor visual de ponto focal (hoje são dois números em %, `StorefrontCampaignsBlock.tsx:440-453`); cartões de banner/story com miniatura no estilo da loja (a lista mostra só o título + Ativo/Editar/↑/↓/Remover, `CAP/1440-light-04-banners-p1of1.png`); "cada seção explica em uma frase o que o cliente vê" (parcial).

---

## 4. Achados (cada um com evidência)

### 4.1 [BLOCKER · ERRADO] O formulário é picotado por um algoritmo de altura: 42 páginas no desktop e 73 no celular

- **Evidência**: `storefront-workspace-layout.ts:4-39` (`packStorefrontPages` empacota alturas) e `:63-131` (`storefrontPieces` "achata" os blocos em peças); `storefront-workspace.css:174-184` (`.sfw__flow { display: contents !important }` e `[data-sfw-hidden="true"] { display: none !important }`). Na tela de 1440×900 sobram **490 px** de área útil (`CAP/report.json` → `initial.viewportH: 490`), porque cabeçalho, 3 selects e paginador comem o resto.
- **Resultado visível**: na página 2 de "Fotos e marca" há **só o logo**, com 60% da tela vazia (`CAP/1440-light-01-aparencia-p2of4.png`); na página 3, **só a capa** (`…-p3of4.png`). A grade semanal de horários se espalha por 4 páginas no desktop (Seg na 2, Ter/Qua na 3, Qui/Sex na 4, Sáb/Dom na 5: `CAP/1440-light-06-atendimento-p2of8.png` … `p5of8.png`) e por **5 páginas, um dia cada**, no celular (`report.json`: 390 atendimento págs. 4-8 = "Terça-feira", "Quarta-feira", "Quinta-feira", "Sexta-feira", "Sábado"). Diagnóstico e proteção ocupa 7 e 12 páginas.
- **Relação com o pedido do dono**: "sem scroll" foi atendido; "MUITO fácil", não. Ninguém consegue ver o horário da semana inteira de uma vez.
- **Recomendação**: apagar o motor (`StorefrontWorkspace.tsx`, `storefront-workspace-layout.ts`, `storefront-workspace.css`, ~1.000 linhas) e chegar ao "sem scroll" **pelo desenho** (§6): quadro de cartões-resumo do tamanho da tela + editor em painel lateral com UMA tarefa, dividido em abas com sentido (ex.: Horários = "Semana | Datas especiais | Pausa"), nunca por altura.

### 4.2 [BLOCKER · ERRADO] A prévia da loja não fica mais ao lado e é cortada em 3 a 4 páginas

- **Evidência**: `storefront-workspace.css:332-355` esconde a prévia e só a mostra quando `data-sfw-preview="true"`, **no lugar** do formulário (`StorefrontPanel.tsx:566-574`, botão "Ver prévia"/"Voltar aos ajustes"). A prévia também passa pelo paginador (o seletor `GROUP` em `storefront-workspace-layout.ts:55` lista `.sfv-phone__hero`, `.sfv-phone__body`… como peças separadas), e a regra `storefront-workspace.css:275-283` tira a capa da posição absoluta e a limita a 100 px.
- **Resultado**: no desktop, a pág. 1/3 mostra só o topo esticado a 1.300 px de largura, **sem moldura de celular** (`CAP/1440-light-90-previa-p1of3.png`); a pág. 2/3 tem modos + stories + 2 produtos com ícone de sacola gigante (`…-p2of3.png`); a pág. 3/3 traz só o QR (`…-p3of3.png`). No celular a pág. 1/4 tem apenas os botões Claro/Capa/Promoções (`CAP/390-light-90-previa-p1of4.png`).
- **Relação com o plano e o roteiro**: o roteiro da onda 4 pedia "sticky LIVE PHONE PREVIEW… updating as the owner types". **Isso existia** antes do #406 (`ondas/evidence/wave4-admin/1280-light-phone-draft.png`) e **foi retirado**. Hoje é impossível editar e ver o resultado ao mesmo tempo.
- **Recomendação**: prévia de celular fixa à direita em ≥1200 px, com escala do celular calculada para caber na altura (via `transform: scale`, sem paginar); no celular, folha inferior "Ver como o cliente vê".

### 4.3 [MAJOR · ERRADO] O picotador desmonta componentes

- **Filtros de cupom**: a fileira de pílulas (`storefront-panel.css:1225-1246`, `display:flex`) vira 5 **botões empilhados de largura total** ("Todos/Ativo/Pausado/Agendado/Vencido"), em `CAP/1440-light-10-cupons-p1of1.png` e `CAP/390-light-10-cupons-p1of2.png`. Causa: `.coupons__filters` não está na lista `GROUP` e vira `display: contents`.
- **Ícone do link órfão**: o ícone `Link2` fica sozinho no rodapé da pág. 1 e a URL vai para a pág. 2 (`CAP/1440-light-15-publicacao-p1of2.png`, ícone abaixo de "Recursos opcionais"; `report.json` pág. 2 = "http://…/pedir/design").
- **Logo separado da área de upload**: no celular, o rótulo "Logo" e o ícone ficam na pág. 1 e o botão "Escolher ou arrastar imagem" vai para a pág. 2 (`CAP/390-light-01-aparencia-p1of5.png`; `report.json` 390 aparência pág. 2 = "Escolher ou arrastar imagem").
- **Unidade separada do campo**: em Diagnóstico, o rótulo de unidade "pedidos" vira uma faixa cinza acima do input "120" (`CAP/1440-light-16-capacidade-p1of7.png`).
- **Página só com um recolhido**: Vitrine pág. 2/2 contém só "▶ Mais opções do cardápio" (`CAP/1440-light-03-vitrine-p2of2.png`). Banner do Clube no celular, pág. 1/8: só título + frase (`CAP/390-light-13-clube-banner-p1of8.png`).
- **Recomendação**: some com a remoção do motor (§4.1).

### 4.4 [MAJOR · ERRADO] Navegação escondida em 3 `<select>` + paginador; o dono não vê o que existe

- **Evidência**: §3.1. Não há lista visível das 16 tarefas nem indicação de estado por tarefa (configurada ou pendente): o roteiro pedia "sticky section nav (icons + completion dots)". Cada troca de assunto custa 2 interações (abrir + escolher) e cada troca de tarefa, mais 2. A barra lateral de Configurações some só nesta aba e vira o `<select>` "Loja online" (`CAP/1440-light-00-inicial.png`, canto superior direito), o que cria uma navegação diferente da do resto do sistema.
- **Cliques medidos no desktop**, partindo de Configurações › Loja online:

| Mudar… | Caminho | Interações |
|---|---|---|
| Logo | Próximo → Escolher imagem (+ arquivo); para ver: Ver prévia | 3 + arquivo, e não dá para ver junto |
| Capa | Próximo ×2 → Escolher | 3 + arquivo |
| Banner novo | Assunto (2) → Tarefa (2) → Adicionar → campos → Salvar; para ver: Ver prévia → "Promoções" (a prévia abre em CAPA, que não mostra banner) | ≥ 9 |
| Horário de sábado | Assunto (2) → Próximo ×4 | ≥ 6 |
| Ligar/desligar entrega | Assunto (2) → chave | 3 |
| Cartão/Pix online | Assunto (2) → Tarefa (2) → controle | 5 |
| Cupom | Assunto (2) → Nova promoção | 3 + formulário |
| Clube | Assunto (2) → Tarefa (2) → Editar | 5 |
| Publicar a loja | Assunto (2) → Próximo → chave | 4 |

- **Recomendação**: trilho de assuntos sempre visível (ícone + rótulo + bolinha de estado) e quadro de cartões por assunto, em que cada cartão mostra o valor atual e abre o editor num clique (§6).

### 4.5 [MAJOR · ERRADO] Os textos de pagamento contradizem a produção

- **"O cartão fica guardado como preferência e só aparece para o cliente quando o recurso for liberado para a sua conta."** (`S/i18n/locales/parts/pt-BR.settings.ts:712-713`, renderizado em `StorefrontPanel.tsx:949-952`, `CAP/1440-light-07-pagamento-p2of3.png`). Na produção o cartão **já aparece** para o cliente da loja Design: `design-public.json` → `onlinePayment.card = {"mode":"offered","provider":"mercadopago","environment":"production",…}`.
- **"Dinheiro, cartão e Pix na entrega estão sempre disponíveis; os dois abaixo dependem de você."** (`pt-BR.settings.ts:659`, `CAP/1440-light-07-pagamento-p1of3.png`). Falso duas vezes: a própria aba tem chaves para desligar os três (pág. 2-3), e na produção a loja Design está com `onDeliveryPayment = {"cash":true,"card":false,"pix":false,"voucher":true}`.
- O aviso do Pix ("Quando estiver disponível, o cliente poderá pagar por Pix…", `pt-BR.settings.ts:686-687`) está no condicional, mas a produção já oferece Pix (`onlinePayment.pix:"offered"`).
- **Origem**: os três textos são **anteriores** a esta campanha (o `subtitle` é de eb4f1203, 26/08), mas continuam aqui, e o dono lê a tela como ela é hoje. Isso não altera o fluxo do dinheiro (este analista não tocou em pagamento), mas induz o dono a achar que o cartão "não está ligado".
- **Recomendação**: gerar os avisos a partir do estado publicado (`published.data.onlinePayment` / `onDeliveryPayment`, já consultado em `StorefrontPanel.tsx:238-244`): "Cartão: ATIVO na sua loja (Mercado Pago, produção)" / "Desligado" / "Aguardando liberação", nunca uma frase fixa.

### 4.6 [MAJOR · ERRADO] O checklist sempre diz "4 de 4" e mora no fim

- **Evidência**: `S/lib/storefront-v5-state.ts:36-86`. Os únicos itens obrigatórios são endereço, "como receber", "produtos" e "pagamento", e os três últimos já vêm verdadeiros numa loja nova (retirada/entrega e dinheiro na entrega nascem ligados). Logo, capa e horário são `required: false`. Resultado: "4 de 4 itens básicos configurados" (`CAP/1440-light-15-publicacao-p1of2.png`) mesmo com logo e capa vazios (fixture `logoUrl:null, coverUrl:null`). A publicação nem entra na conta.
- **Recomendação**: essenciais = endereço, **logo, capa, horário**, modalidade + taxa/área de entrega, **forma de pagamento que o cliente realmente vê** (pelo estado publicado), **publicada**. Opcionais: cupom de boas-vindas, banners, stories, Clube, avaliações, mesas. Mostrar o checklist na **entrada** da aba.

### 4.7 [MAJOR · ERRADO] A prévia não é fiel à loja

- **Evidência**: o fundo do topo é sempre a arte "ember" (`StorefrontPreview.tsx:159-162`, `style={{ background: STOREFRONT_GRADIENTS.ember }}`), qualquer que seja a cor da loja. A loja Design usa `accentColor:"#4f52b8"` (anil) na produção (`design-public.json`), e a prévia mostraria laranja. Só aparecem 2 produtos (`:281`), e produto sem foto vira um ícone de sacola enorme (`CAP/1440-light-90-previa-p2of3.png`). O tema claro/escuro da prévia é um botão local cujo rótulo mostra o **estado atual** ("Claro"), não a ação (`:131-137`). O tema salvo (`data.theme`) é ignorado.
- **Recomendação**: renderizar a prévia a partir do **mesmo payload público** (`publishedState`) mesclado ao rascunho, com o fundo do topo seguindo a regra da loja (capa → senão gradiente da cor da loja), 3 a 4 produtos reais com foto e o tema vindo da configuração.

### 4.8 [MAJOR · ERRADO] O botão flutuante da Sinapse tapa o "Próximo" em todas as telas

- **Evidência**: todas as capturas de 1440 e 390 (ex.: `CAP/1440-light-01-aparencia-p1of4.png`, botão "Próxim" cortado pelo círculo vermelho; `CAP/390-light-07-pagamento-p1of6.png`). Num fluxo que **depende** do "Próximo", o botão principal fica parcialmente coberto.
- **Recomendação**: some com o redesenho. Até lá, reservar `padding-right` no rodapé ou esconder o FAB nesta rota.

### 4.9 [MAJOR · ERRADO] Nenhum gate de navegador cobre esta aba, e dois gates obrigatórios estão vermelhos por causa dela

- **Gate de navegador**: `scripts/check-web-browser-quality.mjs` só visita `/app/settings` (aba padrão) e `/app/settings/subscription` (linhas 160-162). Não há caso para `/app/settings/storefront` (busca por `storefront|sfw__|sfp__nav` vazia). A aba mais mexida da campanha está sem proteção de regressão visual.
- **Gates de adoção** (rodam no `gate:local`, `scripts/gate-local.mjs:1381-1389`), medidos no worktree limpo:
  - `node scripts/check-i18n-adoption.mjs` → **exit 1**: "arquivo novo com texto pt-BR hardcoded: StorefrontClubTeaserEditor.tsx (13) / StorefrontPanel.tsx (5) / StorefrontWorkspace.tsx (4)" e mais texto JSX cru e props cruas nos mesmos arquivos (também ProductInspector 27→34, fora desta aba).
  - `node scripts/check-token-adoption.mjs` → **exit 1**: '"components/settings": hex literais em TSX subiram 0 → 6' (`StorefrontClubTeaserEditor.tsx:8-13`, `#173F36`, `#0C2B25`…).
  - Ou seja: a regra da casa (todo merge provado por `gate:local --required`) **não foi cumprida** para o #406. O plano §2 mandava "zero raw text in TSX" e "no hex in .ts/.tsx".
- **Recomendação**: mover as strings para `pt-BR/en-US.storefrontV5.ts`; levar as cores padrão do banner do Clube para `storefront-gradient-presets.ts` (já excluído do gate); criar o caso `settings-storefront` no gate de navegador (o script de captura deste relatório serve de semente).

### 4.10 [MAJOR · ERRADO] Acessibilidade: conteúdo fora da página atual é `display:none`

- **Evidência**: `storefront-workspace.css:182-184`. Ctrl+F do navegador e a navegação por cabeçalhos do leitor de tela **não encontram** campos de outras páginas. O usuário precisa saber em que página está "Sábado". O componente compensa em parte: anuncia "Página N de M" em `role=status` (`StorefrontWorkspace.tsx:318-320`) e pula para a página do campo inválido (`:190-216`). Isso foi bem pensado, mas não resolve a busca.
- **UNVERIFIED (risco)**: o `MutationObserver` re-pagina quando muda o atributo `value` (`StorefrontWorkspace.tsx:142-148`). Se o React sincronizar esse atributo a cada tecla, a tela é re-medida a cada caractere. Não medi.
- **Recomendação**: some com o redesenho. Editores em painel lateral com abas nomeadas mantêm todo o conteúdo da tarefa no DOM.

### 4.11 [MINOR · ERRADO] Inconsistências visuais e de linguagem

- **Três tipos de controle** para o mesmo gesto liga/desliga: chave (`Toggle`, `StorefrontPanel.tsx:1518-1548`, em Pagamento e Atendimento), checkbox (`StorefrontToggleField`, em Contas, Acompanhamento, Avaliações, Mesa, Débito: `CAP/1440-light-14-contas-p1of2.png`, `CAP/1440-light-07-pagamento-p3of3.png`, onde "Pix na entrega" é chave e "Aceitar débito" é checkbox, lado a lado) e pílula de rádio.
- **Escala de títulos aleatória**: "Pagamento na entrega", "Banners", "Stories", "Mesas e QR", "Clube de pontos", "Avaliações" e "Como receber os pedidos" em ~30 px; "Identidade e marca", "Vitrine", "Acompanhamento" e "Pagamento pelo site" em ~17 px (`CAP/1440-light-07-pagamento-p2of3.png`: h4 pequeno e h3 gigante na mesma página).
- **Dicas presas a ~640 px** enquanto os campos ocupam 1.300 px (`CAP/1440-light-01-aparencia-p4of4.png`).
- **Quatro nomes** para a mesma coisa: menu "Loja online", título "Link público de pedidos", o dono diz "loja pública", e o cabeçalho "Ajuste uma coisa por vez".
- **Jargão**: "URL HTTPS da biblioteca de imagens" exposto em todo upload (`CAP/1440-light-01-aparencia-p2of4.png`); "consulta pública", "fragmento", "segredo" (Mesas).
- **Referências velhas**: em Mesas, "habilite **Na mesa** em Atendimento e confira a disponibilidade em **Capacidade e segurança**" (`pt-BR.storefrontV5.ts:216`). Nenhum dos dois nomes existe mais ("Aceitar pedidos na mesa" e "Diagnóstico e proteção").
- **Selo de status** "Configuração carregada" ocupa meia linha no celular (`CAP/390-light-00-inicial.png`).
- **Foco** após "Próximo" cai no primeiro campo, com contorno vermelho que parece erro (`CAP/1440-light-06-atendimento-p2of8.png`, "Preparo — máximo").

### 4.12 [MINOR · ERRADO] Retorno de gravação por toast, e chaves que mexem na loja ao vivo sem segunda chance

- **Evidência**: cada PUT gera `toast.success` (`StorefrontPanel.tsx:355`). Um clique em "Aceitar retirada" desligou a retirada na hora, com o toast "Alteração salva. A loja já responde com o novo valor." **por cima do paginador** (`CAP/1440-light-95-apos-salvar.png`) e da barra inferior no celular (`CAP/390-light-95-apos-salvar.png`). Não se empilham (1 por gravação), o que respeita o roteiro, mas o padrão da casa prefere o retorno no próprio elemento, e o componente já tem estado por campo (`StorefrontFieldStatus`).
- O dono pediu para remover o "Desfazer" (#408, na loja pública). Mesmo assim, desligar entrega, retirada ou publicação com um clique, sem confirmação no próprio cartão, é risco operacional.
- **Recomendação**: "Salvo ✓" no próprio cartão; para as 4 chaves que tiram a loja do ar ou removem uma modalidade (publicar, retirada, entrega, mesa), confirmação inline no cartão ("Desligar entrega agora? Clientes deixam de ver… [Desligar] [Cancelar]"), sem toast.

### 4.13 [MINOR · ERRADO] O banner do Clube foi escrito fora do sistema da aba

`StorefrontClubTeaserEditor.tsx` (#406) tem texto pt-BR fixo, hex no TSX, layout em uma linha só e um botão "Salvar banner" próprio, enquanto o resto grava no blur. Dois modelos de gravação na mesma aba: os campos simples gravam ao sair; imagens, horários, campanhas e banner do Clube pedem botão. Isso é explicado em `storefrontV5.setup.saveHint`, mas o texto não aparece na tela atual.

---

## 5. O que deu CERTO (com evidência)

1. **Cobertura funcional ampla**: praticamente todo campo do plano §2 tem controle e grava. Identidade (logo/capa com upload e corte), vitrine (variantes, aviso, destaque, upsell, selo novo, distância, troca de filial), banners e stories com CRUD e prévia de rascunho sem gravar, atendimento completo, horários com exceções e pausa, frete grátis, pagamento, mesas com QR, acompanhamento, cupons, avaliações, Clube (programa, recompensas e banner), contas com busca LGPD, defesa e diagnóstico. Visto renderizado nas 57 capturas.
2. **Motor de gravação robusto**: fila de PUT serializada por filial (`StorefrontPanel.tsx:315-319`), cancelamento quando a sessão muda (`:177-210`, `:380-392`), estados por campo dirty/saving/saved/error (`:333-379`), e um erro de leitura que aparece como erro com "Tentar novamente", sem "carregando para sempre" (`:464-485`).
3. **Validação perto do campo**: faixas reais do DTO no próprio campo, par preparo mín./máx. validado em conjunto (`:1215-1270`), e o paginador pula para a página do campo inválido (`StorefrontWorkspace.tsx:190-216`).
4. **Limite lazy como o plano pediu**: `StorefrontPanel` virou `retryableLazyComponent(withLocalePart("storefrontV5", …))` (diff de `SettingsCenter.tsx`).
5. **Testes da aba verdes**: `node --test` em `storefront-workspace`, `storefront-v5`, `storefront-admin`, `settings-section-navigation`, `storefront-dto-contract` e `storefront-hours-contract` → **66/66 pass**. Existe o teste de contrato web→DTO (plano M11).
6. **Editor do banner do Clube**: o ponto mais bonito da aba, com prévia viva, arte 3D real (`/assets/club-rewards-v1.webp`) e contraste do botão calculado (`CAP/1440-light-13-clube-banner-p1of4.png`). É o padrão de "incrível, com imagens" que o dono pediu e deve servir de referência para os outros cartões.
7. **Escolha visual Capa/Promoções** com miniaturas (`CAP/1440-light-03-vitrine-p1of2.png`).
8. **Textos de defesa e de horários** claros, com o custo de cada escolha ("A pausa expira sozinha…", "Fechar antes de abrir vale e significa madrugada adentro"): `CAP/1440-light-06-atendimento-p6of8.png`, `…p2of8.png`.
9. **Sem estouro horizontal** em nenhuma página a 390 px (`report.json`), e o **modo escuro** renderiza coerente (`CAP/1440-dark-00-inicial.png`).
10. **A onda 4 (antes do #406) já acertava a coluna de prévia fixa** (`ondas/evidence/wave4-admin/1280-light-phone-draft.png`). O caminho certo existiu e foi abandonado para cumprir o "sem scroll".

---

## 6. Recomendação de redesenho (para a próxima sessão implementar)

### 6.1 Princípios (todos compatíveis com "sem scroll")

1. **Sem rolagem por desenho, não por algoritmo.** A tela é um quadro fixo de cartões. Cada cartão **resume** um assunto pequeno com o valor atual e uma imagem. Editar abre um **painel lateral** (desktop) ou uma **folha cheia** (celular) com UMA tarefa. Se a tarefa não couber, ganha **abas nomeadas** dentro do painel, nunca "Página 3 de 8".
2. **Ver enquanto edita.** No desktop a prévia de celular fica sempre visível à direita, escalada para caber na altura. Ela muda enquanto o dono digita ou arrasta a imagem.
3. **Uma porta de entrada.** A aba abre em "Início": estado da loja (publicada/pausada/fechada agora), link + QR + Abrir loja, funil e checklist honesto com progresso.
4. **Um só controle por tipo de decisão.** Chave para liga/desliga, cartões selecionáveis para escolhas visuais e pílulas de segmento para 2 a 4 opções.
5. **Retorno no elemento.** "Salvo ✓" no cartão; erro dentro do cartão; confirmação inline para o que tira a loja do ar.
6. **Status real.** Pagamento, conta do cliente, mapas e imagens mostram o estado lido do payload público, nunca uma frase fixa.

### 6.2 Arquitetura de informação proposta (5 assuntos + Início)

| Trilho | Cartões do quadro (cada um abre um painel) |
|---|---|
| **Início** | Status da loja (publicar/pausar, link, QR, abrir) · Checklist (essenciais + opcionais) · Funil 24 h · "O que mudou desde a última publicação" |
| **Aparência** | Marca (logo + capa + nome + frase, com corte e ponto focal VISUAL) · Cor e tema (traz a cor da Personalização para cá, ou um atalho que abre no lugar) · Layout da entrada (Capa/Promoções, cartões visuais) · Aviso da loja |
| **Cardápio e vitrine** | Banners (carrossel de miniaturas no estilo da loja, arrastar, data, destino) · Stories (círculos) · Destaques (categoria em destaque, "peça também", selo novo) · Produto e checkout (variantes, com miniatura) · Meio a meio (atalho para Cardápio) |
| **Pedidos e pagamento** | Como recebe (retirada/entrega/mesa, com taxa e área) · Horários (grade semanal compacta de 7 linhas num cartão; abas Semana / Datas especiais / Pausa) · Tempos e pedido mínimo · Pagamento online (Pix e cartão com estado AO VIVO + conta Mercado Pago) · Pagamento na entrega (chips) · Acompanhamento · Mesas e QR |
| **Clientes e fidelidade** | Cupons (lista com filtros em pílulas e boas-vindas no topo) · Clube (programa, níveis, recompensas com imagem, banner do Clube) · Avaliações · Contas do cliente (login, exigir conta, cartões salvos, LGPD) |
| **Avançado** | Endereço do link (trocar slug é irreversível, por isso fica aqui) · Defesa do link · Diagnóstico de disponibilidade |

O agendamento sai da interface, como o dono pediu. O campo continua no backend, desligado, sem controle visível, até ele pedir de volta.

### 6.3 Layout

- **Desktop ≥ 1280 px**: [rail de Configurações (o mesmo das outras abas, volta a existir)] · [trilho da Loja com 6 itens: ícone + rótulo + bolinha de estado, 64-200 px] · [quadro de cartões em grade 2×3 ou 3×2, cada cartão com altura fixa de ~180-220 px, miniatura à esquerda e valor atual à direita] · [prévia de celular sticky, ~360 px, escalada por `min(1, alturaÚtil/844)`, com seletor Início/Produto/Sacola e Claro/Escuro]. O painel do editor abre por cima do quadro, com ~480 px, e **não cobre a prévia**, para o dono ver a mudança ao vivo.
- **Tablet 768-1279 px**: trilho em ícones; quadro de cartões; prévia como botão "Ver como o cliente vê" que abre um painel fixo à direita.
- **Celular**: trilho vira uma fileira de 6 pílulas fixa no topo; quadro com 4 a 6 cartões compactos (72 px cada) que cabem em 844 px; tocar abre uma folha de tela cheia com abas no topo e "Salvo ✓" no rodapé; prévia em folha inferior. **Ponto para o dono decidir**: se um assunto tiver mais cartões que a altura comporta no celular, aceitar rolagem só dentro do quadro de cartões do celular, ou dividir em mais pílulas.

### 6.4 Componentes

- `StoreSettingsBoard` (quadro), `StoreSettingsCard` (resumo: ícone/miniatura, título, valor atual, estado, chamada), `StoreSettingsDrawer` (editor de uma tarefa, com abas nomeadas e altura igual à da viewport).
- `StorePhonePreview` (escala, telas Início/Produto/Sacola, fundo do topo pela regra real), alimentado por `publishedState` + rascunho.
- `StoreMediaField` v2: área de soltar grande com a imagem ocupando o cartão; ponto focal por **arrastar um alvo sobre a imagem**; o campo "URL HTTPS da biblioteca" sai para dentro de "Avançado".
- `CampaignStrip`: miniaturas reais dos banners/stories no estilo da loja, alça de arrastar, chave ativo, janela de datas e destino com busca.
- `WeekHoursGrid`: 7 linhas × (abre, fecha, +faixa), copiar para todos os dias, "Fechado" por linha, num único cartão.
- `LiveStatusPill`: "Ativo na loja" / "Desligado" / "Aguardando liberação", lido do payload público.
- Um único `Switch` para todo liga/desliga e um `SegmentedControl` para os modos (Pix: Não aceitar / Oferecer / Exigir acima de).

### 6.5 Lista priorizada (cada item ligado à evidência)

**P0: verdade e gates (pequeno, fazer antes do redesenho)**

1. Avisos de pagamento a partir do estado publicado, apagando as 3 frases falsas (§4.5: `pt-BR.settings.ts:659, 686-687, 712-713`).
2. Checklist honesto (logo, capa, horário, publicada e pagamento visível como essenciais) e checklist na entrada (§4.6: `storefront-v5-state.ts:36-86`).
3. Deixar verdes `check-i18n-adoption` e `check-token-adoption` (§4.9: `StorefrontClubTeaserEditor.tsx`, `StorefrontPanel.tsx:560,573,601-627`, `StorefrontWorkspace.tsx:208,290-319`).
4. Corrigir as referências velhas em Mesas (§4.11: `pt-BR.storefrontV5.ts:216`).
5. Enquanto o paginador existir: tirar o FAB de cima do "Próximo" (§4.8).

**P1: estrutura (o que resolve o "muito ruim")**

6. Apagar `StorefrontWorkspace.tsx`, `storefront-workspace-layout.ts` e `storefront-workspace.css` (§4.1, §4.3, §4.10).
7. Quadro de cartões + painel lateral + trilho visível (§6.2-6.3); devolver a barra lateral de Configurações (§4.4).
8. Prévia de celular sticky e fiel, ao lado do editor (§4.2, §4.7: `StorefrontPreview.tsx:159-162, 281`).
9. Quebrar `StorefrontPanel.tsx` (1.693 linhas, metade comentário) em um painel por cartão; os blocos `StorefrontXxxBlock` já existem e viram o conteúdo dos painéis.

**P2: componentes que dão o "incrível, com imagens"**

10. `StoreMediaField` v2 com ponto focal visual e jargão fora da vista (§3.3, §4.11).
11. `CampaignStrip` com miniaturas reais (§3.3: `CAP/1440-light-04-banners-p1of1.png`).
12. `WeekHoursGrid` num cartão (§4.1: horários espalhados por 4 a 5 páginas).
13. Um só `Switch`, títulos em 2 níveis fixos, dicas com a largura do campo (§4.11).

**P3: acabamento e proteção**

14. "Salvo ✓" no cartão em vez de toast; confirmação inline para publicar/retirada/entrega/mesa (§4.12).
15. Um nome só ("Loja online" ou "Loja pública": o dono escolhe) no menu, no título e na ajuda (§4.11).
16. Gate de navegador `settings-storefront`: Início + 1 painel por assunto, em 1440/390, claro/escuro, sem estouro, sem rótulo órfão, e prévia visível junto ao editor ≥ 1280 px. O script `analise-20261001/capture-loja-publica.mjs` serve de semente (§4.9).
17. Remover o agendamento da interface (§3.3) e separar o frete grátis num cartão próprio em "Como recebe".

---

## 7. Arquivos produzidos por esta análise

- Relatório: `…/scratchpad/analise-20261001/E-aba-loja-publica.md`
- Script de captura (somente leitura, fixture de API): `…/scratchpad/analise-20261001/capture-loja-publica.mjs`
- 57 capturas + `report.json`: `…/scratchpad/analise-20261001/admin-captures/`
- Payload público da loja Design na produção: `…/scratchpad/analise-20261001/design-public.json`
- Build do admin no worktree: `MaWall-analise-20261001/restaurant-os/apps/web/dist` (ignorado pelo git; o worktree segue limpo)
