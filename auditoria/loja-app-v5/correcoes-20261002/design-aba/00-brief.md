# 00 — Brief de design da nova aba "Loja pública" (Configurações) + inventário completo de campos

Data: 02/10/2026 · Somente leitura do produto (este arquivo é a única saída) · Base lida: working tree `fix/loja-v5-r0` sobre `main@6a7196bd` (a tela de pagamento com selos "Ativo na loja / Aguardando liberação" e a regra nova do cupom de 1º pedido estão no working tree, ainda não mescladas).

Siglas de caminho: `W/` = `restaurant-os/apps/web/src/` · `M/` = `restaurant-os/apps/menu/src/` · `API/` = `restaurant-os/services/api/src/` · `CAP/` = `C:/Users/Luiz/AppData/Local/Temp/claude/C--Users-Luiz-Documents-GitHub-MaWall/3af1ba94-91c0-454b-8072-d8dffe519426/scratchpad/analise-20261001/admin-captures/` · `EV/` = `C:/Users/Luiz/Documents/GitHub/MaWall/auditoria/loja-app-v5/ondas/evidence/`.

---

## 1. O pedido do dono (literal, e o que ele quer dizer)

| Quando | O dono disse | O que isso obriga no desenho |
|---|---|---|
| 30/09 09:24 | "a tela de configurações na aba loja publica também precisa mudar o design… para ser MUITO facil de configurar ela, com imagens e tudo mais! precisa ser incrivel" · "para o dono ter como configurar tudo! absolutamente tudo" · "pagamento tem que continuar funcionando! isso nao pode mexer de modo ALGUM" | Nada de campo perdido; imagens em todo lugar que ajudam; pagamento só lê/grava as MESMAS chaves de hoje, sem comportamento novo |
| 30/09 21:51 | "ta muito dificil de mexer nele para alguem leigo, tem que ser mais simples mas continuar tendo tudo isso" | Vocabulário de dono, não de dev; o simples na frente, o técnico atrás |
| 01/10 09:08 | "a tela de configurações esta totalmente dificil de mexer, alguem leigo demoraria muito tempo… eu nao quero que tenha scroll na tela, nao quero mesmo!… quero um ui ux extremamente pensado para a configurações da loja publica!" (e respondeu "Começar pelas configurações da loja pública") | Sem rolagem de página — obtido PELO DESENHO (quadro fixo, painéis focados), nunca por paginação de formulário |
| 01/10 09:08 | "gostaria de remover essa parte de agendar pedido" · "pedido na mesa precisa ser um qr code para cada mesa" · "aonde na home esta 'clube: cada r$ 1 vira 1 ponto' precisa ser editavel também com tudo que puder" | Agendamento fora da vista (desligado, guardado em Avançado); QR por mesa com destaque; banner do Clube editável (já é) |
| 01/10 09:11 | "nao ter essa opção de pausar os banners, eles vao ser natualmente indo e voltando no carrossel" | Nenhum controle de "pausar carrossel" (não existe e não deve nascer) |
| 01/10 12:34 | "remova [o Desfazer], nao gosto disso" | Nada de toast com "Desfazer"; confirmação ANTES, no próprio cartão |
| 01/10 (esta rodada) | "esta muito ruim mesmo!" · "uma nova tela ui ux completa totalmente diferente" · "foque muito em ui ux eu gosto muito disso" | Tela nova de verdade, não um re-skin do paginador |
| 02/10 (pedido que disparou este workflow) | "o problema do cupom estava em aparelhos que nao tinham conta… que nao tinham feito ainda seu primeiro pedido! isso precisa ser mt bem feito" | O cupom de boas-vindas ganha cartão próprio, regra de elegibilidade dita em português claro e uma prévia "visitante novo, sem conta" (§7) |

Lei do dono registrada na memória da casa (vale aqui): retorno no próprio elemento, nunca pilha de toasts; "bem feito acima de rápido" (bancada de navegador antes/depois + verificador independente antes do PR).

## 2. Por que a aba atual reprova (3/10) — o que NÃO repetir

Fonte: `RELATORIO-ANALISE-MAIN-2026-10-01.md` §4 (X2, X18–X24, m37–m40) e §7; `E-aba-loja-publica.md`; `V-loja-admin.md` itens 14–23; capturas `CAP/`.

1. **Paginador algorítmico** (`W/components/settings/StorefrontWorkspace.tsx`, `storefront-workspace-layout.ts`, `storefront-workspace.css`): o formulário é medido e picotado — **42 páginas a 1440×900 e 73 a 390×844**, atrás de 3 `<select>` aninhados (`CAP/1440-light-00-inicial.png`). Logo sozinho numa página (`CAP/1440-light-01-aparencia-p2of4.png`), um dia da semana por página no celular. → Esses três arquivos SAEM.
2. **Prévia virou "outro modo"** e também é picotada, sem moldura de celular (`CAP/1440-light-90-previa-p2of3.png`); topo sempre laranja "ember" mesmo com a loja anil `#4f52b8`; só 2 produtos; tema salvo ignorado (`W/components/settings/StorefrontPreview.tsx:60,98-105,159-162,281`).
3. **Componentes desmontados**: filtros de cupom viram 5 botões empilhados, ícone do link órfão, rótulo "Logo" separado da área de upload, unidade "min" separada do campo (`CAP/1440-light-10-cupons-p1of1.png`, `CAP/1440-light-15-publicacao-p1of2.png`).
4. **Três controles para liga/desliga** (chave, checkbox, rádio), títulos de 17 e 30 px misturados, jargão ("URL HTTPS da biblioteca de imagens", "fragmento", "segredo"), referências a seções que não existem mais.
5. **Checklist mentiroso** ("4 de 4" com logo e capa vazios) e escondido no último assunto (`W/lib/storefront-v5-state.ts:29-117`).
6. **Toast a cada gravação** por cima do paginador; desligar retirada/entrega/publicação num clique, sem segunda chance (`CAP/1440-light-95-apos-salvar.png`).
7. **Botão flutuante da Sinapse** (círculo de ~52 px, canto inferior direito) tapa o "Próximo" em todas as telas.
8. **Gates vermelhos por causa da aba**: `check-i18n-adoption` (texto cru no TSX) e `check-token-adoption` (hex no TSX do banner do Clube); nenhum caso de navegador cobre `/app/settings/storefront`.

## 3. O que SOBREVIVE (obrigatório)

1. **Todo campo configurável** do inventário §9 (65 chaves gravadas pelo `PUT /v1/storefront/config` + 8 de leitura + as entidades: banners, stories, cupons, Clube, recompensas, avaliações, QR de mesa, contas LGPD, horários, datas especiais, pausa, endereço, frete grátis). Nada some; o que o dono pediu para tirar da loja (agendamento) fica **desligado e guardado em Avançado**, não apagado.
2. **O motor de gravação** (`W/components/settings/StorefrontPanel.tsx:129-463`) — o desenho precisa dar cara a cada estado que ele já produz:
   - fila de `PUT` serializada por filial (`scope: storefront-config:<branchId>`), respostas nunca fora de ordem;
   - identidade da sessão capturada antes da fila; troca de sessão/filial **aborta** gravações pendentes e mostra "Confirmando a sessão e a filial antes de continuar…";
   - estado por campo: `dirty` (Não salvo) → `saving` (Salvando…) → `saved` (Salvo) → `error` (Não foi salvo + motivo do servidor);
   - commit sem mudança não vai à rede; `networkName` é filtrado sem `tenant.manage`; preparo mín./máx. viajam juntos;
   - gravação de pagamento invalida a leitura pública e não acusa "Aguardando liberação" com leitura velha (`paymentSavedAt`);
   - falha de carga aparece como falha com "Tentar novamente" (nunca "carregando para sempre").
   Dois modelos de gravação continuam existindo e o desenho deve torná-los ÓBVIOS: **campos simples gravam ao sair do campo**; **objetos compostos** (semana de horários, data especial, banner, story, cupom, programa do Clube, recompensa, banner do Clube, frete grátis, endereço do link) **gravam por botão** no rodapé do painel.
3. **O editor do banner do Clube** (`W/components/settings/StorefrontClubTeaserEditor.tsx`, `CAP/1440-light-13-clube-banner-p1of4.png`) — a parte bonita: prévia viva no topo com a arte 3D (`/assets/club-rewards-v1.webp`), grupos "Mensagem / Arte e cores / O que o cliente pode fazer", contraste do botão calculado. Ele é a **referência de qualidade** para todos os outros painéis (prévia viva + grupos curtos + imagem). Ajustes permitidos: checkbox → Switch, hex/texto cru → tokens/i18n, botão de salvar no rodapé padrão do painel.
4. Os textos que já explicam custo e consequência (defesa do link, pausa, horários, formas de pagamento "ligado diz onde o cliente vê / desligado diz o que custa") — são bons; reaproveitar.

## 4. Para quem é (quatro momentos do mesmo dono)

| Momento | O que ele quer | Frequência | Onde precisa estar |
|---|---|---|---|
| **Abrir a loja pela 1ª vez** | Endereço, logo, capa, horário, como recebe, pagamento, publicar | Uma vez | Início guia por um checklist honesto, cada item abre o painel certo |
| **Dia a dia** | Pausar 30 min, reabrir, aviso do dia, conferir se está no ar e se o Pix aparece | Diário | Início, a 1 toque, sem abrir área nenhuma |
| **Vender mais** | Banner da semana, story, cupom, boas-vindas, Clube, avaliações | Semanal/mensal | Áreas "Cardápio na loja" e "Clientes e promoções", com imagens |
| **Hora ruim** | Ataque de pedidos falsos, troco sumindo, mapa caro | Emergência | "Modo defensivo" a 1 toque a partir do Início; tetos em Avançado |

## 5. Arquitetura de informação (vocabulário do dono)

Nome único da aba: **"Loja pública"** (é como o dono chama; hoje convivem "Loja online", "Link público de pedidos" e "Ajuste uma coisa por vez"). Decisão final do dono em §13.

Sete destinos: **Início** + **6 áreas**. Cada área é um **quadro de no máximo 6 cartões-resumo**; cada cartão abre **um painel com UMA tarefa**; painel grande ganha **abas com nome** (nunca "Página 3 de 8").

| Área (rótulo) | Pergunta que responde | Cartões (cada um abre um painel) | Nível |
|---|---|---|---|
| **Início** | "Minha loja está vendendo agora?" | Situação da loja (no ar · aberta/fechada/pausada · link · QR · Abrir) · Pausar agora (15/30/60/120 min, Reabrir) · Pronta para vender (checklist essencial) · Vendas do link nas últimas 24 h · Pagamentos que o cliente vê agora (chips) · Aviso do dia · Atalho "Modo defensivo" | Essencial + diário |
| **Aparência** | "Como a minha loja aparece?" | Marca (logo + capa + nomes + frase) · Sobre e contato (descrição, telefone, WhatsApp) · Cor e tema · Entrada da loja (Capa / Promoções, com miniaturas) · Aviso do dia (o mesmo do Início) | Essencial (logo, capa) + setup |
| **Cardápio na loja** | "O que aparece em destaque?" | Banners (carrossel de miniaturas reais) · Stories (círculos) · Destaques (categoria em destaque, "Peça também", selo Novo) · Jeito de mostrar (produto em página/painel, finalização em 1 página/etapas, nota, distância, trocar filial) · Meio a meio (atalho para Cardápio) | Crescimento + avançado |
| **Pedidos e entrega** | "Como e quando eu atendo?" | Como recebe (Retirada · Entrega · Na mesa · aceitar sozinho) · Horários (abas **Semana / Datas especiais / Pausa**) · Tempos e valores (preparo, minutos a mais na entrega, pedido mínimo, frete grátis) · Mesas e QR · Acompanhamento do pedido | Essencial (como recebe, horários) |
| **Pagamentos** | "Como o cliente paga?" | Pix pelo site · Cartão pelo site (parcelas) · Pagamento na entrega (dinheiro, cartão, débito, Pix na porta, vale-refeição) · Conta que recebe (Mercado Pago: status + atalho para Recebimento) | Essencial (≥1 forma que o cliente VÊ) |
| **Clientes e promoções** | "Como trago e seguro clientes?" | Cupons · **Cupom de boas-vindas** · Clube de pontos (programa, níveis, recompensas, banner do Clube) · Avaliações · Conta do cliente · Privacidade (LGPD) | Crescimento |
| **Avançado** | "Coisas que raramente mudo" | Endereço do link · Proteção do link (modo defensivo + 8 tetos) · Diagnóstico (o que a loja pública oferece agora) · Pedidos agendados (desligado) · Códigos por SMS (limite) | Avançado/especialista |

Regras da AI:
- **Essencial para ir ao ar** (é o checklist do Início, e só ele conta no progresso): Endereço do link · Logo · Capa · Horários da semana · Pelo menos uma forma de receber (e, se Entrega, localização/zonas feitas em Entregas) · Produtos ativos no cardápio · Pelo menos uma forma de pagamento que **a loja publicada mostra** · Loja no ar. Recomendados (não contam): telefone, frase, sobre.
- **Crescimento**: banners, stories, destaques, "Peça também", cupons, boas-vindas, Clube + banner do Clube, avaliações, conta do cliente, mesas/QR, frete grátis, acompanhamento com mapa.
- **Avançado**: endereço (troca irreversível), tetos e modo defensivo, diagnóstico, agendamento, SMS, variantes de produto/finalização, nome da rede, mínimo de avaliações, dias do selo Novo, distância, trocar filial, parcela mínima, minutos extras de entrega.
- Um campo mora em **um** lugar. Hoje `ratingMinReviews` aparece duas vezes (Vitrine e Avaliações) e o link/QR também — na casa nova: nota mínima em **Avaliações**, link/QR no **Início**. A pausa aparece no Início (atalho) e em Horários › Pausa — é o mesmo componente e o mesmo estado, não duas cópias.
- O que é de **outra aba** aparece como estado + atalho, nunca como formulário duplicado: Cor (Personalização), localização/zonas/taxa (Entregas), conta Mercado Pago (Recebimento), produtos/categorias/fotos/meio a meio (Cardápio), mesas (Salão/Mesas), nome da filial (cadastro da filial).

Glossário (dev → dono), obrigatório nos textos: slug → "endereço do link" · enabled → "loja no ar" · autoAccept → "aceitar pedidos sozinho" · homeVariant → "entrada da loja" · productVariant → "como o produto abre" · checkoutVariant → "finalização do pedido" · upsell → "Peça também" · featuredCategory → "categoria em destaque" · caps/tetos → "freios" · OTP → "código por SMS" · capability/release → "liberação na plataforma" · storage/R2 → "hospedagem de imagens" · fragment/secret → "código da mesa" · LGPD erase → "apagar dados do cliente".

## 6. Sinais ao vivo que a aba TEM que mostrar

Regra: estado vem da **loja publicada** (`GET /api/public/v1/s/:slug`, já consultado pelo painel como `published`) ou do servidor administrativo — nunca de frase fixa. Leitura que falhou diz "não conferido", nunca "desligado".

| # | Sinal | Fonte | Estados (rótulo) | Onde |
|---|---|---|---|---|
| S1 | Loja no ar? | `config.enabled` + `config.slug` + sucesso da leitura pública | No ar · Fora do ar · Sem endereço · No ar, não conferido (falha de leitura, com "Tentar de novo") | Início (herói) + cabeçalho de toda área |
| S2 | Aberta agora? | `opening-hours` (janelas, exceções, pausa, fuso) com o MESMO cálculo da loja pública (`M/` `availability.nextOpenAt`) | Aberta até 23:00 · Fechada · abre hoje 11:00 · Pausada até 20:40 (motivo interno) · Data especial hoje · **Sem horário: abre e fecha com o caixa** (alerta) | Início + cartão Horários |
| S3 | Como o cliente pode receber | `published.fulfillment` × config | Retirada / Entrega / Na mesa: oferecida · desligada · ligada mas indisponível (ex.: mesa sem QR, entrega sem localização) | Início + cartão Como recebe |
| S4 | Cada forma de pagamento | `W/lib/storefront-payment-status.ts` (6 formas) | Ativo na loja · Desligado · Aguardando liberação (+ o motivo: conta MP ou liberação na plataforma) · Ligado · loja fora do ar · Ligado · ainda não conferido. Débito na entrega: só informativo | Início (chips) + Pagamentos |
| S5 | Conta que recebe | `MercadoPagoAccountStatus` (aba Recebimento) | Vinculada · Cartão pronto/não · Renovar em N dias · Não vinculada | Pagamentos › Conta que recebe |
| S6 | Conta do cliente | `published.capabilities.customerLogin` / `customerPasswordLogin` / `customerOtpLogin` + config | Disponível (telefone e senha) · Indisponível · **Exigida mas indisponível: novos pedidos bloqueados** (vermelho) · SMS desligado | Clientes › Conta do cliente + Início se bloqueando |
| S7 | Clube | `loyalty.enabled`, `loyalty.customerLoginResolved`, `published.capabilities.loyalty` | Ativo na loja · Pausado · Não pode ativar: falta conta do cliente | Clientes › Clube |
| S8 | Cupons e boas-vindas | `published.capabilities.coupon` (= `couponList.capabilities.coupon`), `published.welcomeCoupon` | Cupons liberados · **Cupons desligados na plataforma: o cliente não vê nenhum** · Boas-vindas ativo (código, até quando, usos) · Sem boas-vindas | Clientes › Cupons e Boas-vindas + Início se desligado com cupom ativo |
| S9 | Avaliações | `published.capabilities.reviews` + `reviewsEnabled` | Recebendo · Desligadas · Ligadas, indisponíveis | Clientes › Avaliações |
| S10 | Pedido na mesa | `published.capabilities.table` + `activeTableQrCount` | N mesas com QR · Sem QR (não dá para ligar) · Liberação desligada | Pedidos e entrega › Mesas |
| S11 | Hospedagem de imagens | `config.imageStorageActive` | Ativa · **Desativada: dá para remover, não para enviar** | Todo campo de imagem + Início se desativada |
| S12 | Consultas de mapa | `config.quoteQuota` | N de M nesta hora · renova em X min · Sem teto | Avançado › Proteção + Acompanhamento |
| S13 | Modo defensivo | derivado dos 4 tetos (`StorefrontDefenseBlock.tsx:233-237`) | Aplicado (com "Voltar aos tetos anteriores" se houver retrato neste aparelho) · Normal | Início (atalho) + Avançado |
| S14 | Gravação | estados do motor (§3.2) | Salvo · Salvando… · Não salvo · Não foi salvo (motivo) · Atualizando seu acesso… | No campo/cartão e um resumo no cabeçalho da aba |
| S15 | Vendas do link | `config.funnel` (opcional na resposta) | Abriram · Pediram · Conversão ("—" sem visita) · janela N h; ausente = cartão some, tela não quebra | Início |

## 7. O cupom de boas-vindas e o visitante sem conta (pedido de 02/10)

O dono testou em aparelhos **sem conta** que **nunca tinham pedido** e o cupom falhou. O desenho tem que deixar essa jornada visível e verificável pelo próprio dono:

- **O que o cliente vê hoje** (`M/App.tsx:2353-2359`, `M/components/WelcomeCouponPopup.tsx`, `M/state/welcome-visit.ts`): com `capabilities.coupon` ligado e um cupom marcado como boas-vindas, o pop-up "Presente de boas-vindas" abre **uma vez por aparelho e campanha** (marcado no `localStorage`, reaparece após 30 dias ou campanha nova) — `EV/S1-welcome-390.png`. O cupom também aparece na aba Cupons (se público) e é digitado/aplicado na sacola.
- **Como o servidor decide "primeiro pedido"** (working tree, `API/coupons/coupons.service.ts` `isFirstOrder` / `ipAlreadyTookFirstOrder`): **com conta**, a conta (na rede inteira) e o telefone provado precisam estar limpos; **sem conta**, o telefone digitado **nesta filial** precisa estar limpo e o mesmo endereço de internet não pode ter levado um cupom de 1º pedido nas últimas 24 h. Pedidos recusados/vencidos/cancelados não contam. **Sem conta, a recusa é genérica** (o motivo só é explicado a quem está logado e em cupom público — `coupons.service.ts:701-711`).
- **O que a aba deve oferecer** (cartão "Cupom de boas-vindas" em Clientes e promoções):
  1. qual cupom é o de boas-vindas (só um ativo por filial), valor, pedido mínimo, até quando, quantos usos restam, e se o cliente o VÊ (S8);
  2. a regra de elegibilidade em uma frase de dono, nos dois casos (com conta / sem conta), sem prometer o que o servidor não faz;
  3. a prévia com o **perfil "Visitante novo, sem conta"** mostrando o pop-up e a sacola com o cupom aplicado, e o perfil "Cliente com conta" mostrando o Clube;
  4. o aviso quando algo impede o cupom de aparecer (cupons desligados na plataforma, cupom vencido/esgotado/pausado, pedido mínimo acima do ticket médio, só retirada quando a loja só entrega);
  5. sem inventar dado: a aba não tem hoje como listar "recusas de cupom" — se o desenho quiser um contador de recusas, marcar como **exige backend** (§12).
- O texto atual `storefrontV5.admin.firstOrderWarning` ("Sem login verificado, primeiro pedido é conferido pelo telefone digitado e pode ser contornado") está **incompleto** frente ao working tree (falta a regra do endereço de internet nas 24 h) — reescrever junto do cartão.

## 8. Restrições para o designer

### 8.1 "Sem scroll" pelo desenho
- **Página**: nenhuma rolagem vertical ou horizontal da página da aba, a 100 % de zoom e texto padrão, em **1440×900, 1280×800 e 390×844**, claro e escuro.
- **Proibido**: paginar formulário por altura, "Página N de M", `display:none` de metade do formulário, `<select>` como navegação principal.
- **Permitido**: quadro fixo de cartões; painel (gaveta) com **abas nomeadas**; listas de REGISTROS paginadas por registro com contador ("Cupons 1–6 de 23 ‹ ›"); folha cheia no celular.
- **Orçamento medido do espaço útil** (capturas `CAP/`): cromo do app = trilho esquerdo **80 px** + barra superior **~78 px**. A 1440×900 sobram **~1360×822**; a 1280×800, **~1200×722**; a 390×844 (barra superior ~80 + barra inferior do app ~66 com Visão geral/Mapa/Pedidos/Cozinha/Mais), **~390×698**. Botão flutuante da Sinapse: círculo de ~52 px a ~24–36 px da borda direita e ~24 px da inferior (medido nas capturas) — **nenhum controle pode morar nessa zona** (reservar 96×96 px no canto) ou a rota esconde o botão.
- **Teto de cartões**: no máximo **6 por área** (desktop 3×2 ou 2×3; celular 6 cartões compactos de ≤ 96 px de altura com 8 px de intervalo = 616 px).
- **Acessibilidade vence a regra**: com texto a 200 % ou zoom 400 % (WCAG 1.4.4 / 1.4.10), o painel PODE rolar verticalmente como recurso de reflow; nunca cortar, esconder ou sobrepor conteúdo.
- **Ponto para o dono** (§13): no celular, se uma área precisar de mais de 6 cartões, dividir a área (preferido) ou aceitar rolagem só dentro do quadro.

### 8.2 Layout por tamanho
- **≥ 1280 px**: [trilho do app 80] · [navegação da aba: 7 destinos, ícone + rótulo + bolinha de estado; recolhe para só ícones a 1280] · [quadro de cartões da área] · [**prévia de celular fixa**, 340–380 px, escala `min(1, altura útil / 844)`]. O painel de edição (480–560 px) abre **sobre o quadro**, entre a navegação e a prévia — **a prévia nunca é coberta** enquanto se edita.
- **Navegação de Configurações**: hoje a barra lateral de Configurações some só nesta aba e vira um `<select>` "Loja online" (`W/components/settings/SettingsSectionNavigation.tsx`, modo `compact`). O destino tem de continuar alcançável e consistente com o resto do sistema (trilho de ícones, ou migalha "Configurações › Loja pública" que abre o menu de seções). Não empilhar três trilhos largos a 1280.
- **768–1279 px**: navegação em ícones; quadro; prévia num botão "Ver como o cliente vê" que abre a prévia em painel fixo à direita.
- **390 px**: Início = herói de status + checklist compacto + **grade 2×3 de áreas** (não pílulas roláveis); dentro da área, cabeçalho com voltar + nome + "Ver loja"; cartão abre **folha cheia** com abas no topo e rodapé fixo (estado de gravação / Salvar); prévia em folha inferior em tela cheia, escala 1.

### 8.3 Prévia fiel (obrigatória)
- **Fidelidade alvo**: a loja real (`EV/S1-capa-390.png`, `EV/S1-promo-390.png`, `EV/S1-welcome-390.png`, `EV/S2-cart-coupon-390.png`, `EV/1s-coupons-390.png`, `EV/1p-tracking-390.png`, `EV/S1-closed-390.png`); lei visual da loja: `restaurant-os/docs/mockups/loja-app-v5/Loja App.dc.html` (índice das 25 telas: `Loja App - Telas.dc.html`). Moldura de celular sempre.
- **Dados**: payload público + rascunho não salvo (marcado "Rascunho"); cor da filial no topo (regra da loja: capa, senão gradiente da cor da filial — nunca "ember" fixo); tema = `theme` salvo (claro/escuro/automático); 3–4 produtos reais **com foto**; banners/stories reais.
- **Navega sozinha para a tela que o painel aberto afeta**: Marca/Entrada/Aviso → Início (Capa ou Promoções) · Banners/Stories → carrossel/fileira · Destaques → Início e Sacola ("Peça também") · Jeito de mostrar → Produto (página/painel) e Finalização (1 página/etapas) · Como recebe/Tempos → seletor Retirada/Entrega/Na mesa, chip "20–40 min", aviso de frete grátis · Horários → simular "aberta / fechada (abre às…) / pausada" · Mesas → aviso "Mesa 4" · Acompanhamento → tela do pedido · Pagamentos → etapa de pagamento com as formas que o cliente VÊ · Cupons/Boas-vindas → pop-up e aba Cupons · Clube/banner do Clube → banner no meio do cardápio e Conta › Clube · Avaliações → tela "Avaliar pedido" · Conta do cliente → exigência de conta na finalização.
- **Perfis** (seletor na prévia): "Visitante novo, sem conta" · "Cliente com conta". Tema: Claro/Escuro (rótulo da AÇÃO).
- **Técnica (decisão de engenharia, não de design)**: iframe da loja está bloqueado dos dois lados (`apps/menu/serve.mjs` `frame-ancestors 'none'` + `X-Frame-Options: DENY`; CSP do admin sem `frame-src`). Opções: rota de prévia da loja com CSP própria + canal de rascunho, ou renderizador fiel no admin com os tokens da loja. O designer especifica o resultado visual; não escrever "é só um iframe".
- Rodapé da prévia: link + Copiar + Abrir loja + QR do link (o QR de **loja**, distinto do QR de **mesa**).

### 8.4 Imagens em todo lugar que ajudam
Logo e capa grandes no cartão Marca; miniaturas reais de banners (proporção 2,5:1) e stories (1:1) no quadro; fotos dos produtos em Destaques, "Peça também", recompensas do Clube e na prévia; arte 3D do Clube; ilustração nos estados vazios ("Nenhum banner ainda — crie o primeiro"). Upload: área de soltar grande, a imagem ocupa o cartão, **ponto focal arrastando um alvo sobre a foto** (hoje são dois números em %), recorte já existente mantido. "URL HTTPS da biblioteca" sai da vista (fica em "Avançado" do próprio campo). Com S11 desativada: o campo mostra a imagem atual, "Remover" e a frase de dono "O envio de imagens não está ligado nesta conta"; nunca um botão morto sem explicação.

### 8.5 Um só controle por decisão
- **Switch único** (`W/ui/components/Toggle.tsx`, `role="switch"`, alvo ≥ 44 px) para todo liga/desliga — inclusive o que hoje é checkbox (`StorefrontToggleField`) e o `Toggle` local do painel.
- **Cartões de escolha com miniatura** para escolhas visuais (Entrada Capa/Promoções, produto Página/Painel, finalização 1 página/Etapas, tema, arte do banner).
- **Controle segmentado** para modos de 2–4 opções (Pix: Não aceitar / Oferecer / Exigir acima de; tipo de cupom; destino do banner).
- Moeda sempre `CurrencyInput` (R$), números com unidade colada ao campo, horários em linha "abre – fecha".
- Dois níveis de título apenas (área e painel).

### 8.6 Gravação e confirmação no próprio elemento
- **Sem toast** (nem "Salvo", nem "Desfazer"). "Salvo ✓" ao lado do campo/no cabeçalho do cartão, vira "Salvo às 14:32"; erro dentro do cartão com o motivo do servidor e "Tentar de novo". (Os blocos de horários e pausa hoje usam `toast.success/danger` — `StorefrontHoursBlock.tsx:228-238, 526-557, 812-830` — e precisam do mesmo padrão.)
- **Confirmação inline** (no cartão, não modal) para as **4 chaves que tiram a loja (ou uma modalidade) do ar**: Loja no ar → desligar; Aceitar retirada → desligar; Aceitar entrega → desligar; Aceitar pedido na mesa → desligar. Padrão: "Desligar a entrega agora? Quem abrir o link deixa de ver Entrega na hora. [Desligar entrega] [Manter ligada]". Ligar não pede confirmação.
- Também confirmam no lugar (já confirmam hoje, manter): trocar endereço do link (irreversível), Pix "Exigir acima de R$ 0,00" (= só pagamento online), substituir QR da mesa, remover banner/story/recompensa/nível, apagar dados do cliente, revogar sessões.
- Painel com rascunho composto não salvo e o dono tenta sair: aviso inline no rodapé do painel ("Descartar alterações?"), não modal.

### 8.7 Sistema visual Aurora (o mesmo do resto do admin)
- Tokens: `W/design-system/v2/tokens.css` + `W/design-system/v2/design-100.css`. Claro: canvas `#f3efe7`, superfície `#ffffff`, marca `#c63817` (forte `#a93017`, suave `#f9e3db`). Escuro (`[data-theme="dark"]`): canvas `#171719`, superfície `#252529`/`#2c2c31`, marca `#ff6b4a`. Semânticas `--ros-success/warning/danger(-soft/-strong)`. A cor de marca é **sobrescrita por filial** (`accent-runtime.ts`) — usar sempre `var(--ros-brand-action)` + `var(--ros-on-brand)`, nunca hex.
- Fontes empacotadas no admin: **Space Grotesk** (títulos), **Hanken Grotesk** (interface), **JetBrains Mono** (valores, códigos de cupom, horários).
- Raios `--ros-radius-xs..xl`, espaçamento de 4 px (`--ros-space-*`), sombras `--ros-shadow-*`, movimento "Movimento Brasa" (`--ros-duration-*`, `--ros-ease-*`, gaveta 520 ms) com `prefers-reduced-motion` respeitado.
- A prévia do celular usa os tokens **da loja** (`apps/menu`), não os do admin.

### 8.8 Acessibilidade (WCAG 2.2 AA)
Contraste ≥ 4,5:1 texto e ≥ 3:1 componentes/estados (inclusive selos sobre a cor da filial); alvo ≥ 44×44 px; campo com fonte ≥ 16 px (contrato `settings-center-contract.test.mjs`); foco visível sem a "segunda borda" que o dono reprovou nos inputs (01/10 01:26); status com `role="status"`/`alert` sem duplicar leitura; painel com foco preso e Esc fecha; abas com setas; tudo do painel no DOM (Ctrl+F acha); estado nunca só por cor (selo tem texto); cores forçadas legíveis.

### 8.9 Restrições técnicas que o desenho não pode violar
- Painel continua **lazy** (`retryableLazyComponent(withLocalePart("storefrontV5", …))`); rota de Configurações ≤ 400 KiB de script; CSS global no orçamento.
- Zero texto cru e zero hex em TSX (`check-i18n-adoption`, `check-token-adoption`); textos em `pt-BR`/`en-US.storefrontV5.ts`.
- Contratos que fixam marcação e terão de ser atualizados de propósito: `authorization-ui-contract.test.mjs` (regex `<StorefrontPanel`), `storefront-hours-contract.test.mjs`, `settings-center-contract.test.mjs`, `storefront-v5-blocks-contract`, `storefront-workspace.behavior.test.mjs` (sai com o paginador).
- **Pagamento**: só as mesmas chaves e rotas; nenhuma regra nova de cobrança; `paymentFirst` continua só informativo.
- Novo caso `settings-storefront` no gate de navegador (Início + 1 painel por área, 1440/1280/390, claro/escuro, sem rolagem de página, prévia visível junto do painel ≥ 1280).

## 9. Inventário completo (o que a aba configura hoje, do código)

Legenda — **Permissão**: `BM` = `branch.manage` (exigida para a aba inteira e para o servidor de config, horários, pausa, cupons, banners, stories, mídia) · `TM` = `tenant.manage` (rede) · `CAT` = consultar cardápio (seção menu › products) · `TV`/`TMG` = `table.view`/`table.manage` · `CM` = `customer.manage`. **Freq.** = Diário · Semanal · Mensal · Setup (uma vez) · Raro · Emergência · Especialista. **Nível** = E (essencial para ir ao ar) · C (crescimento) · A (avançado). **Casa nova** = Área › cartão (INI Início · APA Aparência · VIT Cardápio na loja · PED Pedidos e entrega · PAG Pagamentos · CLI Clientes e promoções · AVA Avançado). Padrões = coluna do banco (`services/api/prisma/schema.prisma`) / fallback do serviço. Rotas: config `GET/PUT /v1/storefront/config`; o resto indicado.

### 9.1 Publicação, link e situação

| ID | Rótulo para o dono | Chave / rota | Tipo · validação | Padrão | Perm. | O que o cliente vê (onde) | Freq. | Nível | Casa nova |
|---|---|---|---|---|---|---|---|---|---|
| P1 | Loja no ar | `enabled` | switch; exige endereço (`slug`) | false | BM | Ligado: o link abre a loja. Desligado: o link responde como inexistente (404), ninguém pede | Raro/Emergência | E | INI › Situação (confirmação inline ao desligar) |
| P2 | Endereço do link | `slug` via `/v1/storefront/config/slug` | texto `^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$` (3–50), normalizado (minúsculas, sem acento, espaço→hífen); trocar é irreversível: o antigo redireciona e fica reservado | null | BM | URL `pedir.mawall.com.br/pedir/<endereço>`, cartões e QR impressos | Setup | E | AVA › Endereço do link (Início mostra só leitura + copiar) |
| P3 | Endereços anteriores | `retiredSlugs` (leitura) | lista | [] | BM | Links antigos redirecionam para o atual | Raro | A | AVA › Endereço do link |
| P4 | Link: copiar · abrir · QR da loja | derivado (`STOREFRONT_ORIGIN/pedir/<slug>`), QR gerado no navegador | ações | — | BM | QR/URL que o dono divulga | Semanal | E | INI › Situação + rodapé da prévia |
| P5 | Vendas do link (24 h) | `funnel` (opcional) | leitura: visitas, pedidos, conversão (`—` sem visita), janela h | — | BM | — (só dono) | Diário | C | INI › Vendas do link |
| P6 | Pronta para vender (checklist) | derivado (`storefront-v5-state.ts`) | leitura; refazer com os essenciais de §5 | — | BM | — | Setup | E | INI |
| P7 | Disponibilidade na loja pública | leitura pública `capabilities` | tabela configurado × oferecido (conta, avaliações, mesa, cupons) | — | BM | — | Raro | A | AVA › Diagnóstico (e alimenta S1–S11) |

### 9.2 Aparência e marca

| ID | Rótulo para o dono | Chave / rota | Tipo · validação | Padrão | Perm. | O que o cliente vê (onde) | Freq. | Nível | Casa nova |
|---|---|---|---|---|---|---|---|---|---|
| A1 | Logo | `logoUrl` (upload `STORE_LOGO`) | imagem quadrada; origem JPEG/PNG/WebP/AVIF ≤ 20 MB → WebP ≤ 512 px / ≤ 2 MB; https da hospedagem da conta; ≤ 500 chars; exige S11 | null → iniciais | BM | Círculo na capa e no topo; sem logo, iniciais ("CD") | Setup | E | APA › Marca |
| A2 | Capa | `coverUrl` (upload `STORE_COVER`) | imagem 16:9 com recorte; WebP ≤ 1600 px / ≤ 6 MB; mesmas regras | null → faixa de cor | BM | Fundo do topo na entrada "Capa"; imagem do link compartilhado no WhatsApp | Setup | E | APA › Marca |
| A3 | Nome da loja | nome da filial (cadastro da filial; não editável aqui) | leitura | — | — | Nome grande na capa quando não há nome da rede | Raro | — | APA › Marca (leitura + atalho) |
| A4 | Nome da rede | `networkName` | texto ≤ 48 | null | **TM** | Nome principal da loja em todas as filiais da rede (substitui o da filial na capa) | Raro | A | APA › Marca (bloqueado sem TM, com frase) |
| A5 | Nome curto da filial | `branchLabel` | texto ≤ 24 | null | BM | Pílula "📍 Matriz ⌄" no topo e no seletor de filiais | Setup | C | APA › Marca |
| A6 | Frase da marca | `tagline` | texto ≤ 48 | null | BM | Linha em caixa-alta acima do nome na capa ("COZINHA DA CASA") | Setup | C | APA › Marca |
| A7 | Sobre a loja | `description` | texto ≤ 280, multilinha | null | BM | Folha de informações (ícone ⓘ) | Setup | C | APA › Sobre e contato |
| A8 | Telefone de contato | `contactPhone` | texto ≤ 24, só dígitos ( ) + - espaço; < 8 dígitos não aparece | null | BM | Folha de informações, contato do entregador e telas de erro ("fale com a loja") | Setup | C (recomendado) | APA › Sobre e contato |
| A9 | Contato pelo WhatsApp | `contactWhatsApp` | switch | false | BM | O botão de contato abre conversa no WhatsApp em vez de ligação | Raro | A | APA › Sobre e contato |
| A10 | Tema da loja | `theme` | escolha: Claro · Escuro · Automático (segue o celular) | light | BM | Loja inteira clara/escura | Raro | C | APA › Cor e tema |
| A11 | Cor da loja | `accentColor` (BranchSettings, aba Personalização) | cor; hoje editada em outra aba | cor da filial | BM (Personalização) | Botões, selos, gradiente do topo sem capa | Raro | C | APA › Cor e tema (amostra + atalho ou edição no lugar) |
| A12 | Entrada da loja | `homeVariant` | escolha com miniatura: Capa · Promoções | CAPA | BM | Capa: marca e capa no topo (`EV/S1-capa-390.png`). Promoções: carrossel de banners no topo e cabeçalho compacto (`EV/S1-promo-390.png`) | Raro | C | APA › Entrada da loja |
| A13 | Aviso do dia | `notice` | texto ≤ 200; vazio = nada | null | BM | Cartão ⓘ logo abaixo de Retirada/Entrega/Na mesa; some quando a loja está fechada (o aviso de fechada toma o lugar) | Diário/Semanal | C | INI › Aviso do dia (e APA) |

### 9.3 Cardápio na loja (vitrine)

| ID | Rótulo para o dono | Chave / rota | Tipo · validação | Padrão | Perm. | O que o cliente vê (onde) | Freq. | Nível | Casa nova |
|---|---|---|---|---|---|---|---|---|---|
| V1 | Banners | `/v1/storefront/banners` (CRUD) + `/banners/order` | lista ≤ **6** por filial; arrastar/setas para ordenar | — | BM (+CAT para escolher destino) | Carrossel que gira sozinho (sem botão de pausa): no topo na entrada Promoções; abaixo dos stories na entrada Capa | Semanal | C | VIT › Banners |
| V1a | · Título | `title` | texto ≤ 40, obrigatório | — | | Texto grande do banner | | | |
| V1b | · Chamada curta | `eyebrow` | ≤ 24, opcional | null | | Linha pequena acima do título | | | |
| V1c | · Subtítulo | `subtitle` | ≤ 60, opcional | null | | Linha abaixo do título | | | |
| V1d | · Imagem **ou** arte | `imageUrl` (STORE_COVER, proporção 2,5:1) **ou** `gradientKey` (9 artes: Fritura dourada, Brasa, Camarão, Cerveja, Refrigerante, Caldo, Pudim, Mandioca, Mar) + `emoji` ≤ 16 | uma das duas é obrigatória | ember + 🔥 | | Fundo do banner | | | |
| V1e | · Enquadramento | `focalX`, `focalY` | 0–1 (hoje dois números 0–100 %); só com imagem | 0,5/0,5 | | Recorte da foto no banner | | | |
| V1f | · Ao tocar, abrir | `targetKind` + `targetRef` | Sem ação · Produto · Categoria · Cupom · Montar meio a meio · Tela da loja (Cupons/Pedidos); item obrigatório exceto Sem ação/Meio a meio | NONE | | O toque leva ao produto/categoria/cupom/tela | | | |
| V1g | · Ativo · Início · Fim | `active`, `startsAt`, `endsAt` | switch; data-hora local; fim > início | ativo, sem datas | | Banner some fora da janela ou pausado | | | |
| V2 | Stories | `/v1/storefront/stories` (CRUD) + `/stories/order` | lista ≤ **8** por filial | — | BM (+CAT) | Fileira de círculos estilo Instagram abaixo dos modos ("Bebidas") e visualizador em tela cheia | Semanal | C | VIT › Stories |
| V2a | · Rótulo | `label` | ≤ 14, obrigatório | — | | Texto sob o círculo | | | |
| V2b | · Imagem **ou** arte | `imageUrl` (1:1) **ou** `gradientKey` + `emoji` | uma das duas | ember + 🔥 | | Círculo e tela do story | | | |
| V2c | · Leva para | `targetKind` Produto · Categoria + `targetRef` | obrigatório | PRODUCT | | Toque abre o produto/categoria | | | |
| V2d | · Ativo · Início · Fim | `active`, `startsAt`, `endsAt` | igual aos banners | ativo | | | | | |
| V3 | Categoria em destaque | `featuredCategoryId` (grava `Category.isFeatured`) | uma categoria ativa desta filial ou nenhuma | null | BM + CAT | A categoria vem antes das outras / trilho "Destaques" | Mensal | C | VIT › Destaques |
| V4 | Peça também | `upsellProductIds` | até 6 produtos ativos (a loja mostra até 4, só os disponíveis e fora da sacola) | [] | BM + CAT | Sugestões "Peça também" na sacola | Mensal | C | VIT › Destaques (com fotos) |
| V5 | Selo "Novo" por quantos dias | `newBadgeDays` | 0–90; 0 desliga | 14 | BM | Selo "Novo" em produtos criados há ≤ N dias | Raro | A | VIT › Destaques |
| V6 | Como o produto abre | `productVariant` | escolha com miniatura: Página · Painel | PAGE | BM | Produto em tela cheia ou em gaveta sobre o cardápio | Raro | A | VIT › Jeito de mostrar |
| V7 | Finalização do pedido | `checkoutVariant` | escolha: Uma página · Por etapas | SINGLE | BM | Checkout em 1 página ou em 3 etapas. **Atenção**: com "Exigir conta" ligado a loja força etapas (`M/screens/CheckoutScreen.tsx:298-299`) — mostrar isso no cartão | Raro | A | VIT › Jeito de mostrar |
| V8 | Mostrar nota da loja | `showRating` | switch; só aparece com ≥ mínimo de avaliações | false | BM | Chip "★ 4,8" na capa | Raro | C | VIT › Jeito de mostrar (mínimo fica em Avaliações) |
| V9 | Mostrar distância da filial | `showDistance` | switch; exige latitude/longitude da filial (servidor recusa sem) | false | BM | Distância no seletor de filiais | Raro | A | VIT › Jeito de mostrar |
| V10 | Permitir trocar de filial | `showBranchSwitcher` | switch; só tem efeito com ≥ 2 filiais publicadas | true | BM | Pílula "Matriz ⌄" abre a folha de filiais | Raro | A | VIT › Jeito de mostrar |
| V11 | Meio a meio / Monte sua travessa | Cardápio (produtos, grupos de opções, fotos) — guia + atalho | — | — | CAT | Tela "Monte sua travessa" | Raro | C | VIT › Meio a meio (atalho para Cardápio) |

### 9.4 Pedidos e entrega

| ID | Rótulo para o dono | Chave / rota | Tipo · validação | Padrão | Perm. | O que o cliente vê (onde) | Freq. | Nível | Casa nova |
|---|---|---|---|---|---|---|---|---|---|
| D1 | Aceitar retirada | `acceptsPickup` | switch | true | BM | Opção "Retirada" no seletor da entrada | Raro | E | PED › Como recebe (confirmação inline ao desligar) |
| D2 | Aceitar entrega | `acceptsDelivery` | switch; exige localização da filial (aba Entregas), senão o servidor recusa/taxa zera | false | BM | Opção "Entrega", passo de endereço, taxa | Raro | E | PED › Como recebe (confirmação inline ao desligar; estado da localização/zonas com atalho para Entregas) |
| D3 | Aceitar pedido na mesa | `acceptsTable` | switch; exige ≥ 1 QR de mesa ativo (servidor recusa) e liberação `PUBLIC_TABLE`; o garçom precisa ABRIR a mesa | false | BM | "Na mesa" só depois de ler o QR da mesa; pedido cai na mesa certa; sem agendamento, cupom ou pagamento online | Raro | C | PED › Como recebe (confirmação inline ao desligar) |
| D4 | Aceitar pedidos sozinho | `autoAccept` | switch | false | BM | Confirmação mais rápida; se o preço mudou/faltou item, volta para a fila | Raro | C | PED › Como recebe |
| D5 | Pedido mínimo | `minOrderCents` | R$ 0 – R$ 100.000 | R$ 0 | BM | Sacola avisa e bloqueia abaixo do mínimo | Raro | C | PED › Tempos e valores |
| D6 | Tempo de preparo (mín. – máx.) | `prepMinutesMin`, `prepMinutesMax` | 1–240 cada, mín ≤ máx, gravados juntos | 20 – 40 | BM | Chip "⏱ 20–40 min" na capa e previsão | Semanal (dia cheio) | E | PED › Tempos e valores (par num controle de faixa) |
| D7 | Minutos a mais na entrega | `deliveryExtraMinutes` | 0–120 | 15 | BM | Previsão da entrega = preparo + extra | Raro | A | PED › Tempos e valores |
| D8 | Frete grátis a partir de | `freeDeliveryAboveCents` via `PUT /v1/storefront/config/free-delivery` (cria/atualiza o cupom automático de frete grátis, só entrega) | R$ 0 – R$ 100.000 ou vazio (= desligado); botão "Desligar frete grátis"; R$ 0 = toda entrega elegível grátis | null | BM | Aviso "Entrega grátis acima de R$ X nesta filial" (quando não há aviso do dia) e taxa zerada | Mensal | C | PED › Tempos e valores |
| D9 | Horário da semana | `GET/PUT /v1/storefront/config/opening-hours` (`windows`) | por dia 0–3 faixas; ≤ 21 na semana; HH:MM; fecha < abre = passa da meia-noite; sem duas faixas começando igual no mesmo dia; **semana inteira gravada de uma vez (botão)**; fuso da filial exibido | vazio = **abre e fecha com o turno do caixa** (alerta) | BM | "Aberto agora" / "Fechado" + "Abre hoje às 11:00", cartão de loja fechada (`EV/S1-closed-390.png`) | Setup/Sazonal | E | PED › Horários › aba Semana (grade de 7 linhas num só quadro, "copiar para todos") |
| D10 | Datas especiais | `/v1/storefront/config/opening-exceptions` (+ `/:data` para remover) | data ≥ hoje; "Fechado o dia todo" ou "Abre em horário diferente" (os dois horários obrigatórios); anotação ≤ 120 | — | BM | Loja fechada ou horário especial no dia | Mensal (feriados) | C | PED › Horários › aba Datas especiais |
| D11 | Pausar agora | `PUT /v1/storefront/config/pause` | 15 · 30 · 60 · 120 min (servidor aceita até 480); motivo ≤ 140 **só interno**; "Reabrir agora" = 0; expira sozinha | sem pausa | BM | Loja pausada e o horário em que volta (o motivo NUNCA aparece ao cliente) | **Diário** | E | INI › Pausar agora + PED › Horários › aba Pausa (mesmo estado) |
| D12 | Mesas e QR | `/v1/storefront/tables/qr` (lista) + `/v1/storefront/tables/:mesa/qr` (emitir/substituir) | por mesa: Emitir QR / Substituir QR (confirmação: folhas antigas param), imprimir folha A4; código aparece uma vez, some em 5 min ou ao imprimir; exige endereço do link | — | **TV** para ver, **TMG** para emitir | QR na mesa abre a loja em "Na mesa" daquela mesa | Setup / QR perdido | C | PED › Mesas e QR (miniatura do QR, nome da mesa, ativo desde) |
| D13 | Mostrar itens no acompanhamento | `trackingShowsItems` | switch | true | BM | Itens na tela do pedido | Raro | C | PED › Acompanhamento |
| D14 | Mostrar nome do entregador | `trackingShowsCourier` | switch | false | BM | Nome/veículo do entregador quando sai para entrega | Raro | C | PED › Acompanhamento |
| D15 | Mostrar mapa do entregador | `trackingShowsMap` | switch; depende do serviço de mapas e do consentimento do entregador | false | BM | Mapa na tela do pedido | Raro | C | PED › Acompanhamento |
| D16 | Limite mensal de consultas ao mapa | `trackingMapMonthlyCap` | 0–100.000; 0 desliga | 2000 | BM | Mapa some ao estourar | Especialista | A | PED › Acompanhamento (avançado do painel) |

### 9.5 Pagamentos

| ID | Rótulo para o dono | Chave / rota | Tipo · validação | Padrão | Perm. | O que o cliente vê (onde) | Freq. | Nível | Casa nova |
|---|---|---|---|---|---|---|---|---|---|
| $1 | Pix pelo site | `onlinePixMode` | segmentado: Não aceitar · Oferecer · Exigir acima de um valor; selo S4 | OFFERED | BM | Opção Pix na finalização com QR/copia-e-cola (`EV/CAP-PIX-isolated-recovered.png`); "Exigir" bloqueia pagar na porta acima do valor | Raro | E | PAG › Pix pelo site |
| $2 | Exigir Pix acima de | `prepayAboveCents` | R$ 0 – R$ 100.000; só aparece em "Exigir"; **R$ 0 = só pagamento online** (dinheiro, cartão na porta e vale somem) → confirmação | R$ 0 | BM | Acima do valor, só Pix | Raro | A | PAG › Pix pelo site |
| $3 | Cartão pelo site | `acceptsOnlineCard` | switch; selo S4; exige conta Mercado Pago com cartão pronto + liberação | true | BM | Formulário de cartão com verificação do banco | Raro | E | PAG › Cartão pelo site |
| $4 | Parcelar em até | `cardMaxInstallments` | 1–12; 1 = à vista; só com cartão ligado | 1 | BM | Seletor de parcelas | Raro | A | PAG › Cartão pelo site |
| $5 | Valor mínimo por parcela | `cardMinInstallmentCents` | R$ 0 – maior pedido aceito (`maxOrderCents`); 0 = sem piso | R$ 5,00 | BM | Parcela abaixo do mínimo não aparece | Raro | A | PAG › Cartão pelo site |
| $6 | Pagamento confirmado antes do preparo | `paymentFirst` (leitura; regra fixa) | informativo, não é chave | true | — | Pedido online só chega à cozinha após o pagamento | — | — | PAG › Pix/Cartão (uma linha, ícone de cadeado) |
| $7 | Dinheiro na entrega | `acceptsCashOnDelivery` | switch; selo S4 | true | BM | "Dinheiro" + "troco para quanto?" (limitado pelo teto de troco) | Raro | E | PAG › Na entrega |
| $8 | Cartão na entrega | `acceptsCardOnDelivery` | switch; selo S4 | true | BM | "Cartão na entrega" (maquininha) | Raro | E | PAG › Na entrega |
| $9 | Débito na entrega | `acceptsDebitOnDelivery` | switch; **só informativo** (sem selo de loja) | true | BM | Chip "Débito" | Raro | C | PAG › Na entrega |
| $10 | Pix na entrega | `acceptsPixOnDelivery` | switch; selo S4 | true | BM | "Pix na entrega" | Raro | E | PAG › Na entrega |
| $11 | Vale-refeição na entrega | `acceptsVoucher` | switch; selo S4; 2ª chave global `PUBLIC_VOUCHER_ON_DELIVERY` | false | BM | "Vale-refeição" (Sodexo, Alelo, VR, Ticket) | Raro | C | PAG › Na entrega |
| $12 | (regra do servidor) | — | o servidor recusa desligar TODAS as formas | — | — | — | — | — | PAG (erro inline explicando) |
| $13 | Conta que recebe | `MercadoPagoAccountStatus` (aba Recebimento) | leitura + atalho; "Pix e cartão caem na conta Mercado Pago da filial, não na gaveta" | — | aba Recebimento | — | Raro | E | PAG › Conta que recebe |

### 9.6 Clientes e promoções

| ID | Rótulo para o dono | Chave / rota | Tipo · validação | Padrão | Perm. | O que o cliente vê (onde) | Freq. | Nível | Casa nova |
|---|---|---|---|---|---|---|---|---|---|
| K1 | Cupons (lista) | `GET /v1/storefront/coupons` (filtros Todos · Ativo · Pausado · Agendado · Vencido; 20 por página) | lista; aviso "O cliente ainda não vê estes cupons" quando S8 desligado | — | BM | Aba Cupons (só os públicos), campo de cupom na sacola, pop-up de boas-vindas | Semanal | C | CLI › Cupons (cartões em forma de "ticket") |
| K1a | · Código | `code` | ≤ 64, só letras e números, ≥ 3, normalizado (prévia "O cliente vai digitar: BEMVINDO10"); único na filial | — | | Código digitado/mostrado | | | |
| K1b | · Tipo e valor | `type` + `percentOff` / `amountOffCents` | % (1–100) · R$ (≥ R$ 0,01) · Frete grátis (sem valor) | PERCENT | | Desconto na sacola | | | |
| K1c | · Pedido mínimo | `minSubtotalCents` | R$ 0 – R$ 100.000; vazio = sem mínimo | 0 | | "Em pedidos a partir de R$ 30,00" | | | |
| K1d | · Limite total de usos | `maxRedemptions` | 0–1.000.000; 0/vazio = sem limite | 0 | | Cupom para de valer ao esgotar | | | |
| K1e | · Usos por telefone | `maxRedemptionsPerPhone` | 0–1.000; **padrão 1 = vira "primeira compra"** (aviso); 0 = ilimitado | 1 | | Recusa no 2º uso do mesmo telefone | | | |
| K1f | · Vale na retirada / entrega | `appliesToPickup`, `appliesToDelivery` | ao menos um | ambos | | "Só retirada" / "Só entrega" | | | |
| K1g | · Mostrar na vitrine de cupons | `isPublic` | switch; exige chamada, data de fim, limite total > 0 e ≥ 1 uso por telefone | false | | Aparece na aba Cupons para qualquer visitante | | | |
| K1h | · Chamada pública · Descrição | `headline` ≤ 48 · `description` ≤ 120 | texto | null | | Título e texto do cupom na aba Cupons/pop-up | | | |
| K1i | · Início · Fim | `startsAt`, `endsAt` | data-hora local; fim > início | sem datas | | Status Agendado/Vencido | | | |
| K1j | · Somente primeiro pedido | `firstOrderOnly` | switch; regra de §7 | false | | "Só no 1º pedido"; recusa para quem já pediu | | | |
| K1k | · Ações | `/v1/storefront/coupons/:id/active`, `/v1/storefront/coupons/:id` | Pausar/Reativar · Editar · **Encerrar agora** (limite = usos feitos; só com ≥ 1 uso) · Ver uso (resgates no registro, último uso, alerta de divergência contador × registro) | — | | Cupom deixa de valer | | | |
| K2 | **Cupom de boas-vindas** | `isWelcome` num cupom | exige público + somente 1º pedido; **só um ativo por filial** | false | BM | Pop-up "Presente de boas-vindas" 1× por aparelho/campanha (`EV/S1-welcome-390.png`) + topo da aba Cupons | Mensal | C | CLI › Cupom de boas-vindas (cartão próprio, §7) |
| K3 | Clube: ativar | `/v1/storefront/loyalty` `enabled` | switch; só liga com a conta do cliente disponível (`customerLoginResolved`) | false | **TM** (rede) | Clube na Conta (saldo, nível, recompensas); pontos em pedidos entregues | Raro | C | CLI › Clube › aba Programa |
| K3a | · Nome do Clube | `name` | ≤ 24 | "Clube" | TM | Nome do programa | | | |
| K3b | · Pontos por R$ 1 | `pointsPerReal` | 1–100 | 1 | TM | "Cada R$ 1 vira 1 ponto" | | | |
| K3c | · Bônus por avaliação | `ratingBonusPoints` | 0–1000 | 20 | TM | Pontos ao avaliar | | | |
| K3d | · Máximo de pontos por dia | `maxPointsPerDay` | 1–100.000 | 500 | TM | Teto diário por cliente | | | |
| K3e | · Meses sem ganhar para expirar | `pointsExpireMonths` | 0–36; 0 = nunca | 12 | TM | Pontos expiram por inatividade | | | |
| K3f | · Níveis | `levels[]` | até 5; nome ≤ 16; pontos mínimos inteiros ≥ 0 em ordem crescente | [] | TM | Nível do cliente ("Maré", "Onda") | | | CLI › Clube › aba Níveis (escada visual) |
| K4 | Recompensas do Clube | `/v1/storefront/loyalty/rewards` (CRUD) | nome ≤ 40 · custo 1–100.000 pontos · produto ativo (obrigatório) · emoji ≤ 16 · imagem quadrada · ativa · posição 0–10.000; remover com confirmação | ativa | TM (+CAT) | Lista de recompensas para trocar pontos | Mensal | C | CLI › Clube › aba Recompensas (cartões com foto do produto) |
| K5 | Banner do Clube | `loyaltyTeaser` (objeto, 13 campos) | **manter o editor atual** (§3.3): Mostrar no cardápio · Chamada ≤ 24* · Título ≤ 48* · Descrição ≤ 96 · Arte (quadrada; padrão = arte 3D) · Cores (fundo inicial, fundo final, texto, botão: `#RRGGBB`) com verificação de contraste · Texto do botão ≤ 32* · Ao tocar: Conta e Clube / Cupons desta filial · Mostrar quantos pontos cada R$ 1 rende · Mostrar o saldo do cliente conectado · "Usar visual padrão" · Salvar | padrão da loja ("CLUBE DA CASA", "Seu pedido vale recompensas", "Conhecer o Clube") | BM | Banner no meio do cardápio (estilo Clube iFood) | Mensal | C | CLI › Clube › aba Banner no cardápio |
| K6 | Receber avaliações | `reviewsEnabled` | switch | false | BM | Tela "Avaliar pedido" após a entrega | Raro | C | CLI › Avaliações |
| K7 | Dias para avaliar | `reviewWindowDays` | 1–30 | 7 | BM | Convite some depois do prazo | Raro | A | CLI › Avaliações |
| K8 | Mínimo de avaliações para mostrar a nota | `ratingMinReviews` | 1–1000 (**hoje duplicado** em Vitrine e Avaliações — fica só aqui) | 10 | BM | Chip de nota só depois do mínimo | Raro | A | CLI › Avaliações |
| K9 | Avaliações recebidas | `/v1/storefront/reviews/summary`, `/v1/storefront/reviews?page` | leitura: média, contagem, janela, etiquetas (Sabor, Temperatura, Embalagem, Rapidez, Porção, Demorou, Frio, Faltou item), lista de 20 por página (código público, nota, etiquetas, comentário, data) | — | BM | — (só dono; nota agregada aparece no chip) | Semanal | C | CLI › Avaliações (resumo visual + lista paginada por registro) |
| K10 | Permitir conta do cliente | `customerLoginEnabled` | switch; telefone + senha (e-mail opcional); não liga SMS; não pode desligar enquanto "Exigir conta" estiver ligado | false | BM | Aba Conta com entrar/criar conta; pedidos, endereços e pontos ficam na conta | Raro | C | CLI › Conta do cliente |
| K11 | Exigir conta antes de finalizar | `requireCustomerAccountBeforePayment` | switch; exige K10; **bloqueia todo pedido sem conta** (também dinheiro e mesa — decisão D3 pendente) e força finalização por etapas; alerta vermelho se a conta estiver indisponível (S6) | false | BM | Pedido para na finalização até entrar/criar conta | Raro | C | CLI › Conta do cliente |
| K12 | Cartões salvos | `customerSavedCardsEnabled` | switch; exige K10; liberação da plataforma; cliente confirma e-mail para salvar | false | BM | "Cartões salvos" no pagamento | Raro | C | CLI › Conta do cliente |
| K13 | Privacidade (LGPD) | `/v1/storefront/accounts` (busca), `…/:id/personal-data`, `…/:id/sessions/revoke`, `…/:id` (apagar) | busca por telefone EXATO; Exportar dados (arquivo JSON); Revogar sessões (confirmação); Apagar dados (confirma telefone ou 4 últimos dígitos + motivo 3–280) | — | **CM** | — (o titular é atendido pelo dono) | Raro | A | CLI › Privacidade |

### 9.7 Avançado

| ID | Rótulo para o dono | Chave / rota | Tipo · validação | Padrão | Perm. | O que o cliente vê (onde) | Freq. | Nível | Casa nova |
|---|---|---|---|---|---|---|---|---|---|
| X1 | Modo defensivo | `defensiveMode: true` (gesto; aplica 10 pedidos/h, aceite sozinho desligado, troco 0, troco/h 0) | botão grande; estado derivado (S13); "Voltar aos tetos anteriores" usa retrato salvo **neste aparelho** (com data) | — | BM | Mais recusas por excesso; loja continua no ar | Emergência | A (mas a 1 toque do Início) | AVA › Proteção + atalho INI |
| X2 | Pedidos por hora | `hourlyCap` | 0–10.000; 0 desliga | 120 | BM | "A loja recebeu muitos pedidos agora" | Especialista | A | AVA › Proteção › Quantos pedidos por hora |
| X3 | Aceites sozinhos por hora | `autoAcceptHourlyCap` | 0–10.000; 0 desliga; inerte com aceite sozinho desligado | 20 | BM | Pedido cai na fila (não é recusado) | Especialista | A | idem |
| X4 | Dinheiro em pedidos por hora | `hourlyValueCapCents` | R$ 0 – R$ 1.000.000; 0 desliga | 0 | BM | Próximo pedido recusado | Especialista | A | AVA › Proteção › Quanto dinheiro por hora |
| X5 | Troco por hora | `changeHourlyCapCents` | R$ 0 – R$ 100.000; 0 desliga | R$ 300 | BM | "Não garantimos troco agora" | Especialista | A | idem |
| X6 | Valor máximo de um pedido | `maxOrderCents` | **R$ 0,01** – R$ 100.000 (servidor `@Min(1)`; a tela atual aceita 0 e recebe 400 — corrigir: 0 não existe) | R$ 100.000 | BM | Sacola acima é recusada | Especialista | A | AVA › Proteção › Quanto cabe em um pedido |
| X7 | Itens em um pedido | `maxItems` | 1–500 | 30 | BM | Sacola com mais unidades recusada | Especialista | A | idem |
| X8 | Troco máximo em um pedido | `maxChangeCents` | R$ 0 – R$ 10.000; **0 = sem troco** (não desliga) | R$ 100 | BM | Troco acima → escolher outra forma | Especialista | A | idem |
| X9 | Consultas de endereço por hora | `quoteHourlyCap` | 0–100.000; 0 desliga; medidor de uso (S12) | 240 | BM | Sem taxa calculada → sem entrega; retirada segue | Especialista | A | AVA › Proteção › Quanto o mapa pode custar |
| X10 | Diagnóstico | leitura (P7 + mídia + mapas) | tabela "configurado × oferecido" em linguagem de dono | — | BM | — | Raro | A | AVA › Diagnóstico |
| X11 | Pedidos agendados | `scheduleEnabled` | switch — **o dono pediu para tirar o agendamento da loja**: manter desligado e aqui | true (schema) / **false na Design** | BM | Opção "Agendar"/"Peça já e agende" com a loja fechada | Raro | A | AVA › Pedidos agendados |
| X11a | · Antecedência mínima | `scheduleMinLeadMinutes` | 10–240 min | 30 | BM | Primeiro horário oferecido | Raro | A | idem |
| X11b | · Dias disponíveis | `scheduleMaxDays` | 1–14 | 7 | BM | Dias na agenda | Raro | A | idem |
| X11c | · Intervalo entre horários | `scheduleSlotMinutes` | 15 · 30 · 60 | 30 | BM | Grade de horários | Raro | A | idem |
| X11d | · Pedidos por horário | `scheduleSlotCapacity` | 0–500; 0 = sem limite | 0 | BM | "Lotado" no horário cheio | Raro | A | idem |
| X12 | Códigos por SMS por hora | `otpHourlyCap` | 1–500 — **inerte**: SMS desligado por decisão do dono | 30 | BM | — | Especialista | A | AVA › Códigos por SMS |

### 9.8 Leituras do servidor (não gravam, alimentam sinais)
`rating {average, count}` (agregado materializado) · `activeTableQrCount` · `imageStorageActive` · `quoteQuota {limit, used, remaining, resetInSeconds}` · `funnel` (opcional) · `retiredSlugs` · `freeDeliveryAboveCents` (derivado do cupom automático) · leitura pública (`fulfillment`, `capabilities`, `onlinePayment`, `onDeliveryPayment`, `welcomeCoupon`, `loyalty`, `schedule`, `variants`) · horários (`timezone`, `windows`, `exceptions`, `pause`).

Contagem: **65 chaves gravadas** pelo `PUT /config` (8 tetos + 33 da v5 + 24 da base, incluindo o gesto `defensiveMode`) + 13 subcampos de `loyaltyTeaser` + 8 leituras + 11 coleções/rotas próprias (endereço, frete grátis, horários, datas especiais, pausa, banners, stories, cupons, Clube + recompensas, avaliações, QR de mesa, contas LGPD).

## 10. Cartão por cartão: o que mostra fechado e o que abre

| Cartão | Mostra fechado (valor + imagem) | Abre (abas nomeadas) | Prévia vai para |
|---|---|---|---|
| INI Situação | Selo No ar/Fora do ar · Aberta/Fechada/Pausada · link curto · QR miniatura | Painel com o switch "Loja no ar" (confirmação inline), copiar/abrir/baixar QR | Início da loja |
| INI Pausar agora | Botões 15/30/60/120 + "Reabrir agora" quando pausada | (ação direta; motivo opcional num campo curto) | Loja pausada |
| INI Pronta para vender | Anel de progresso "5 de 8" + próximos 2 itens pendentes | Lista dos 8 essenciais; cada item abre o painel certo | — |
| APA Marca | Logo + capa reais, nome, frase | Fotos (logo, capa com ponto focal) · Nomes (rede, filial curta, frase) | Capa |
| APA Sobre e contato | 1ª linha do "sobre", telefone, ícone WhatsApp | Sobre · Contato | Folha ⓘ |
| APA Cor e tema | Amostra da cor + Claro/Escuro/Auto | Tema · Cor (ou atalho Personalização) | Capa no tema |
| APA Entrada da loja | Miniatura da escolha | Capa · Promoções (cartões de escolha) | Início no modo |
| VIT Banners | Fila de miniaturas reais (até 6) com bolinha ativo/pausado/agendado | Lista ordenável · Editor (Conteúdo / Imagem e arte / Ao tocar / Quando) | Carrossel |
| VIT Stories | Círculos reais (até 8) | Lista ordenável · Editor | Fileira de stories |
| VIT Destaques | Categoria em destaque + fotos do "Peça também" + "Novo: 14 dias" | Categoria · Peça também (busca com fotos) · Selo Novo | Início / Sacola |
| VIT Jeito de mostrar | Miniaturas Página/Painel, 1 página/Etapas, chips nota/distância/filiais | Produto · Finalização · Na capa | Produto / Checkout |
| PED Como recebe | Três switches com ícones (Retirada, Entrega, Na mesa) + "Aceitar sozinho" | (no próprio cartão; confirmação inline ao desligar) + estado da localização/QR | Seletor de modos |
| PED Horários | Semana em 7 mini-linhas + "Aberta agora" | Semana · Datas especiais · Pausa | Aberta/Fechada/Pausada |
| PED Tempos e valores | "20–40 min · +15 entrega · mín. R$ 0 · frete grátis acima de R$ 80" | Preparo · Pedido mínimo · Frete grátis | Chip de tempo, sacola, aviso |
| PED Mesas e QR | "6 mesas com QR · 2 sem QR" | Lista de mesas com QR (emitir/substituir/imprimir) | Aviso "Mesa 4" |
| PED Acompanhamento | Ícones itens/entregador/mapa ligados | Mostrar · Mapa (limite mensal) | Tela do pedido |
| PAG Pix pelo site | Selo S4 + modo | Modo · Exigir acima de | Pagamento |
| PAG Cartão pelo site | Selo S4 + "até 1x" | Cartão · Parcelas | Pagamento |
| PAG Na entrega | 5 chips com selo (dinheiro, cartão, débito, Pix, vale) | Switches com o "ligado diz onde / desligado diz o custo" | Pagamento |
| PAG Conta que recebe | Mercado Pago vinculada / vence em N dias | Atalho para Recebimento | — |
| CLI Cupons | 2–3 tickets dos cupons ativos + "N ativos" + aviso S8 | Lista (filtros em pílulas, paginada por registro) · Novo/Editar (Desconto / Quem pode usar / Na vitrine / Quando) · Uso | Aba Cupons / Sacola |
| CLI Cupom de boas-vindas | Ticket grande (código, valor, mínimo, até quando, usos) + "o cliente vê?" | Escolher/criar · Regra de 1º pedido (§7) | Pop-up (perfil "Visitante novo, sem conta") |
| CLI Clube | Nome, "1 ponto por R$ 1", níveis, 3 recompensas com foto | Programa · Níveis · Recompensas · Banner no cardápio (editor atual) | Banner do Clube / Conta › Clube |
| CLI Avaliações | Nota média com estrelas, contagem, top etiquetas | Configurar · Recebidas (lista) | Avaliar pedido |
| CLI Conta do cliente | Selo S6 + 3 switches | Conta · Exigir conta · Cartões salvos | Finalização com conta |
| CLI Privacidade | "Atender pedido de dados de um cliente" | Buscar · Exportar · Revogar · Apagar | — |
| AVA Endereço do link | URL atual + "N endereços anteriores" | Trocar endereço (confirmação irreversível) · Anteriores | Barra de endereço |
| AVA Proteção | Modo defensivo (estado) + "120 pedidos/h" | Modo defensivo · Pedidos/h · Dinheiro/h · Um pedido · Mapa | — |
| AVA Diagnóstico | "Tudo certo" / "2 itens pedem atenção" | Tabela configurado × oferecido | — |
| AVA Pedidos agendados | "Desligado" | Agenda | Fechada com/sem "Agendar" |
| AVA Códigos por SMS | "SMS desligado" | Limite por hora | — |

## 11. Orçamento de interação (alvo, a partir de Configurações › Loja pública)

| Tarefa | Hoje (medido em E §4.4) | Alvo |
|---|---|---|
| Pausar 30 min | ≥ 4 | **1** (Início) |
| Ver se está no ar e se o Pix aparece | ≥ 6 | **0** (Início) |
| Trocar o logo | 3 + arquivo, sem ver o resultado | **2** + arquivo, prévia ao lado |
| Criar banner | ≥ 9 | **3** + campos, prévia ao lado |
| Mudar o horário de sábado | ≥ 6 | **2** |
| Ligar/desligar entrega | 3 | **2** (+1 confirmação ao desligar) |
| Criar cupom | 3 + formulário | **2** + formulário |
| Publicar | 4 | **1** (Início) |
| Qualquer campo do §9 | — | **≤ 3** interações a partir da área |

## 12. Defeitos e lacunas que o redesenho NÃO pode herdar

1. `maxOrderCents` aceita 0 na tela e o servidor exige ≥ 1 (`StorefrontDefenseBlock.tsx:138-144` × `update-storefront.dto.ts`).
2. `ratingMinReviews` em dois lugares; link/QR em dois lugares.
3. Checklist "4 de 4" com logo/capa vazios; publicar fora da conta.
4. Toast em configurações, horários, datas especiais e pausa.
5. Prévia com topo "ember" fixo, 2 produtos, tema local.
6. Três controles de liga/desliga; títulos sem hierarquia; jargão; referências a seções inexistentes ("Capacidade e segurança", "Na mesa em Atendimento").
7. Texto de "primeiro pedido" incompleto (§7).
8. Banner do Clube com hex e texto cru no TSX (gates vermelhos).
9. Upsell: o admin deixa escolher 6, a loja mostra até 4 — dizer isso no painel ("aparecem até 4 por vez").
10. "Exigir conta" força a finalização por etapas sem avisar no cartão de finalização.
11. O que pediria backend (marcar, não desenhar como se existisse): contador de recusas de cupom; "o que mudou desde a última publicação"; prévia por iframe; edição da cor da filial dentro desta aba (hoje é outra rota/permissão).

## 13. Decisões que o dono precisa tomar (o designer propõe, não decide)

1. Nome da aba: "Loja pública" (proposto) ou "Loja online".
2. Agendamento: só desligado e guardado em Avançado (proposto) ou removido também do backend.
3. Celular: área com mais de 6 cartões → dividir a área (proposto) ou rolar só dentro do quadro.
4. Navegação de Configurações nesta aba: trilho de ícones (proposto) ou migalha.
5. "Exigir conta" vale para dinheiro e mesa também (hoje vale) ou só para pagamento online (D3 do relatório).
6. Prévia: renderizador fiel no admin (sem mudar segurança) ou rota de prévia da loja (exige mudar CSP dos dois apps).

## 14. Definição de pronto do desenho

- Cada linha do §9 tem casa (área › cartão › aba) e aparece no protótipo — checado item a item por um verificador independente.
- Zero rolagem de página nas 3 resoluções × 2 temas a 100 %; nenhum controle sob a zona da Sinapse.
- Prévia de celular visível ao lado do painel em ≥ 1280 px, mudando enquanto se digita/arrasta, com cor, tema e fotos reais; perfis "Visitante novo, sem conta" e "Cliente com conta".
- Um só Switch; confirmação inline nas 4 chaves; "Salvo ✓" no elemento; nenhum toast.
- Sinais S1–S15 desenhados em todos os estados (inclusive "não conferido" e falha).
- Contraste AA conferido nos dois temas e sobre cor de filial arbitrária; alvos ≥ 44 px; foco visível.
- Bancada de navegador antes/depois (capturas `CAP/` são o "antes") + verificador independente antes do PR, como manda a casa.

## 15. Fontes lidas

Código: `W/components/settings/StorefrontPanel.tsx`, `StorefrontIdentityBlock.tsx`, `StorefrontVitrineBlock.tsx`, `StorefrontScheduleBlock.tsx`, `StorefrontTrackingBlock.tsx`, `StorefrontReviewsBlock.tsx`, `StorefrontClubTeaserEditor.tsx`, `StorefrontReadinessBlock.tsx`, `StorefrontChecklist.tsx`, `StorefrontDefenseBlock.tsx`, `StorefrontTablesQrBlock.tsx`, `StorefrontAccountsBlock.tsx`, `StorefrontLoyaltyBlock.tsx`, `StorefrontCampaignsBlock.tsx`, `CouponsBlock.tsx`, `StorefrontHoursBlock.tsx`, `storefront-v5-fields.tsx`, `StorefrontPreview.tsx`; `W/lib/api.ts` (tipos `StorefrontCaps`, `StorefrontLoyaltyTeaser`, `StorefrontV5ConfigInput`, `StorefrontConfig(Input)`, `StorefrontPublishedState`, `Coupon*`, `StorefrontOpening*`), `W/lib/storefront-setup.ts`, `storefront-v5-state.ts`, `storefront-payment-status.ts`; i18n `pt-BR.storefrontV5.ts`, `pt-BR.settings.ts`; `W/ui/components/Toggle.tsx`; tokens `W/design-system/v2/tokens.css`, `design-100.css`. Servidor: `API/public-store/dto/update-storefront.dto.ts`, `dto/loyalty-teaser.dto.ts`, `storefront-admin.service.ts`, `API/coupons/coupons.service.ts`, `coupon-rules.ts`, `coupon-admin-rules.ts`, `dto/create-coupon.dto.ts`, `prisma/schema.prisma` (BranchSettings, Coupon, LoyaltyProgram/Reward). Loja: `M/App.tsx`, `M/components/HomeContent.tsx`, `WelcomeCouponPopup.tsx`, `M/state/welcome-visit.ts`. Análises: `RELATORIO-ANALISE-MAIN-2026-10-01.md` §4/§7/§8, `E-aba-loja-publica.md`, `V-loja-admin.md`, `codex-owner-requests.txt`, `auditoria/loja-app-v5/03-admin-config.md`, `09-plan-v1.md` §2. Imagens vistas: `CAP/1440-light-00-inicial.png`, `1440-light-06-atendimento-p2of8.png`, `1440-light-13-clube-banner-p1of4.png`, `1440-light-90-previa-p2of3.png`, `1440-dark-00-inicial.png`, `390-light-00-inicial.png`; `EV/S1-capa-390.png`, `S1-promo-390.png`, `S1-welcome-390.png`. Produção (leitura pública já salva): `analise-20261001/design-public.json`.
