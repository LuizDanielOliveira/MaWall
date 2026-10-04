# C — A loja ficou igual ao design? Fidelidade visual tela a tela

Analista C · 01/10/2026 · somente leitura · produção `93a5a9d9` · loja piloto https://pedir.mawall.com.br/pedir/design · celular 390×844 (e 360×780).
Lei: `restaurant-os/docs/mockups/loja-app-v5/Loja App.dc.html` (template, linhas citadas como `T:nnn`). Plano: `auditoria/loja-app-v5/09-plan-v1.md`.

## Como medi (e o que não deu para medir)

- Percorri a loja real no navegador interno como cliente, **sem fazer pedido, sem entrar e sem digitar dado nenhum**. Usei quatro coisas: leitura do DOM (`getBoundingClientRect` e `getComputedStyle`), texto da página, console, rede e fotos.
- As fotos que saíram boas estão em `scratchpad/analise-20261001/C-shots/` (01 a 13).
- **Limite do instrumento.** O painel do navegador estava oculto. Nessa condição ele congela a linha do tempo das animações (`currentTime = 0` em todas as `getAnimations()`), e várias fotos saíram cortadas ou repetidas em mosaico. Por isso toda afirmação de layout abaixo vem de **medida no DOM**, não da foto. Três "defeitos" que pareceram reais foram descartados porque eram efeito do painel oculto:
  - o cabeçalho compacto aparecia transparente;
  - a gaveta do pop-up ficava parada fora da tela;
  - os botões "Favoritos/Filtrar" pareciam brancos no escuro, porque a transição estava congelada no valor inicial.
- **Fora do alcance ao vivo.** Pagar, Revisar, Pix, cartão, 3DS, aprovado, acompanhamento e avaliação não puderam ser abertos. Na filial piloto, a etapa 2 do checkout exige conta (ver C-01) e as regras me proíbem entrar. Para esses estados usei as fotos do Codex em `auditoria/loja-app-v5/ondas/evidence/` e o código atual. Atenção: essas fotos são de `6ed5a6f8` (30/09 16:06), **anteriores** às PRs #402–#408 (ver C-02).
- **Configuração da filial piloto:**
  - home `capa`;
  - produto em página;
  - tema forçado claro (`data-theme="light"`);
  - uma filial só (o seletor de filial não aparece);
  - aberta;
  - `requireCustomerAccountBeforePayment = true`.

  As variantes promo, gaveta, fechada, página única e mesa ficaram **NÃO VERIFICADAS AO VIVO**.

## Veredito curto

A loja **lembra muito o design** em estrutura e ordem. Estão no lugar: capa, cartão de modo, faixa de aviso, stories, carrossel, busca, chips fixos, cartões, barra da sacola, abas, montador meio a meio, sacola, etapas e cupons. Vários números batem: capa de 320 px contra 322, sobreposição de −40 px, foto do produto de 360 px, CTA de 58 px, cartão do carrossel com 86 % da largura.

Ela **não está igual**. Ficou sistematicamente maior e menos densa: tipografia 15–30 % maior e cartões de lista 30–75 % mais altos. Três peças saíram do desenho:
- a tela de login (senha no lugar de código e sem "Continuar sem conta");
- o teaser do Clube (cartão verde e dourado de 274 px no lugar da faixa escura de 94 px);
- o avatar de conta, que sumiu da capa.

E o caminho de compra do desenho (checkout de página única, sem login) não existe na filial piloto.

Nada está quebrado:
- 0 erro de console;
- todas as requisições com 200;
- nenhuma rolagem horizontal em 390 e em 360;
- alvos de toque de 44 px.

## Placar por estado do canvas (1a–1y) e sobreposições

| ID | Estado | Veredito | Fonte | Diferenças concretas |
|---|---|---|---|---|
| 1a | Home · capa | **PRÓXIMO** | ao vivo, `C-shots/01` | Capa de 320 px com foto (T:39 pede 322 px em degradê; foto é aceita, plano linha 15). Logo de 62 px igual. h1 com 31,6 px contra 34 (T:51). **Pílula da filial vira texto solto**, sem fundo translúcido e sem chevron, por ser filial única (D13 aceita a falta do chevron, mas não pede tirar a pílula). **Avatar "AR"/conta sumiu** (C-04). Chip de distância ausente (D12, aceito). Chip de tempo pintado na cor de destaque (índigo), no lugar do branco translúcido. Botão (i) a mais. Faixa de aviso mostra "Clube: cada R$ 1 vira 1 ponto", copy do plano (linha 25). Stories de 70 px com anel girando: igual. Carrossel com 86 %, pontos e avanço automático: confere, mas o cartão tem 181 px contra 166 e o emoji grande de 112 px virou marca d'água apagada. |
| 1b | Home · promo | NÃO VERIFICADO | — | A filial está em `capa`. |
| 1c | Pop-up de cupom | **PRÓXIMO** | DOM ao vivo, `C-shots/11` (foto cortada) | Topo em degradê de destaque, "30% OFF" com 94,8 px (T:1013 pede 96), cupom tracejado e "Usar este cupom"/"Agora não": conferem. **A coluna de condições quebra em blocos de 3 linhas**: coluna de 138 px com texto de 15 px, dando "Válido até 31/10/2026 / Em pedidos a partir de R$ 20,00 / Válido no primeiro pedido". O desenho usa duas linhas curtas de 12 px (T:1020). O painel fica com 538 px de altura (C-09). |
| 1d | Trocar filial | **AUSENTE ao vivo** (filial única) / PRÓXIMO na evidência | `S1-branches-390.png` | Na evidência: gaveta, "Escolha a filial", cartões com iniciais e "Filial atual". Falta "Usar minha localização", que depende de `publicShowDistance` (aceito). |
| 1e | Filial fechada | NÃO VERIFICADO | `S1-closed-390.png` (não revisada a fundo) | A filial estava aberta. |
| 1f | Produto · página | **PRÓXIMO** | ao vivo, `C-shots/04` | Foto de 360 px (T:238): igual. Voltar com 44 px: igual. Nome com 31,6 px contra 29. **Faltou a pílula de etiqueta**: o produto é "Mais pedido" na lista, mas a página não mostra (T:245). "R$" no mesmo tamanho do valor, onde T:248 pede 13 px contra 23. Observação com borda no lugar da sombra, mais o contador "0/280". Rodapé sólido com filete no lugar do degradê. CTA com 58 px e quantidade com 44 px: iguais. |
| 1g | Produto · gaveta | NÃO VERIFICADO | — | A filial usa página. |
| 1h | Montador meio a meio | **PRÓXIMO** | ao vivo, `C-shots/05-07` | Prato redondo com "+ 1ª metade / 2ª metade", que se enche com as **fotos** das metades: ótimo. Selos "1ª/2ª metade", regra "a terceira substitui a 2ª", "Obrigatório → Pronto" e preço pela metade mais cara (R$ 32 + R$ 18 = R$ 50, conferido): certos. **Título "Monte Travessa de peixe meio a meio"** com 28 px em 2 linhas, onde o desenho tem "Monte sua travessa" com 21 px (T:291). CTA "Adicionar", onde o desenho tem "Adicionar travessa" (T:339). Grupos chamados "Design · Tamanho da montagem" e "Design · Sabores de peixe" (dado da filial). Sem "Acompanhamento" (dado). |
| 1i | Sacola | **PRÓXIMO** | ao vivo, `C-shots/08` | Título com 28 px contra 21 (T:348). Subtítulo "Fishop · 1 item" mostra o nome da rede, não a filial. Seletor de quantidade maior (pílula com cerca de 53 px contra 38) e no alto à direita, não centralizado. Link "Editar" a mais. "Peça também" com fotos: igual. **Cartão de cupom sem a linha "N cupons disponíveis"** (T:403), embora existam 2 públicos. Total com contador animado e acessível (`aria-hidden` + texto). "Você ganha N pontos" virou "Entre na sua conta verificada para ganhar pontos." (linha 62, aceito). |
| 1j | Checkout · página única | **AUSENTE** na filial piloto | código | `CheckoutScreen.tsx:298-299`: `steps = variants.checkout === "STEPS" \|\| accountRequired`. A exigência de conta força as etapas (C-01). |
| 1k | Checkout · mesa | NÃO VERIFICADO | — | Precisa do token do QR. |
| 1l | Etapas 1/3 | **PRÓXIMO** | ao vivo, `C-shots/09` | Barra de 3 etapas, "Como receber", Retirada/Entrega e cartão do balcão com "Rota": conferem. Seção **"Quando" (Agora/Agendar) ausente**, porque o agendamento está desligado na filial. Rodapé "Você paga na retirada. Este envio não faz uma cobrança online." no lugar de "Pagamento processado com segurança" (melhor, é honesto). |
| 1m | Etapas 2/3 · cartão | **DIFERENTE no fluxo** | ao vivo, `C-shots/10` | "Continuar" na etapa 1 leva a `/pedir/design/entrar` ("Entre ou crie sua conta para concluir o pedido"), não para "Pagamento". Ver C-01. |
| 1n | Etapas 3/3 · revisão | NÃO ALCANÇADO | — | Fica atrás do login. |
| 1o | Pix | **PRÓXIMO** | `CAP-PIX-isolated-recovered.png` (6ed5a6f8) | Cabeçalho, "Expira em", valor grande, QR num cartão branco, copia e cola, botão "Copiar código Pix", CTA "Já fiz o pagamento" e "Aguardando confirmação do banco": conferem com T:668-696. Logo no centro do QR foi removido (aceito, linha 90). "Atualizado às" a mais. Subtítulo "Pedido enviado · loja" no lugar de "Pedido #id". |
| 1p | Acompanhamento + aviso | **PRÓXIMO** | `1p-tracking-390.png` | ETA grande, linha do tempo, cartão de mapa e "Falar com a loja": conferem. O aviso no topo cobre o cabeçalho (o desenho também o sobrepõe, T:982). |
| 1q | Avaliar | **IGUAL/PRÓXIMO** | `1q-rating-390.png` | Fiel ao T:767-806. Estrelas em âmbar escuro, mais contraste que o `#f2a93b`. Linha "+20 pontos" oculta sem login (aceito). |
| 1r | Meus pedidos | **PRÓXIMO** | vazio ao vivo + `1r-orders-390.png` | h1 com 31,6 px contra 38 (T:809). Linha explicativa a mais. Cartões com "Pedir de novo", estrelas e mais "Acompanhar", "Atualizar pedidos" e "Apagar histórico deste aparelho". Falta o cartão escuro "Em andamento" quando há pedido ativo (não testado). |
| 1s | Cupons | **PRÓXIMO** | DOM ao vivo | Ticket com recortes, valor/OFF no degradê de destaque, código, "Aplicar" e campo "Tem um código?": conferem com T:836-861. "Válidos na Fishop" usa o nome da rede, não a filial. Nota final e "Ver sacola" a mais. |
| 1t | Conta | **DIFERENTE (aceito, D25)** | DOM ao vivo | A visão de convidado é a conta do aparelho: "Minha conta", convite do Clube, linhas "Meus endereços / Formas de pagamento / Avisos / Ajuda / Privacidade" e "Apagar meus dados deste aparelho". A visão logada (pontos, recompensas) ficou NÃO VERIFICADA. |
| 1u | Login | **DIFERENTE** | ao vivo, `C-shots/10` | O desenho (T:901-934) tem: hero em degradê, logo "M", "Entre e peça em 3 toques", WhatsApp com +55, 3 vantagens, "Receber código no WhatsApp" e **"Continuar sem conta"**. O produto tem: hero chapado em índigo, **inicial "D" no lugar do logo da loja** (que existe e aparece na home), "Entre na sua conta", "Fishop Peixaria", campos CELULAR e SENHA ("De 12 a 128 caracteres."), Entrar, Criar uma conta, Esqueci minha senha. **Não há caminho de convidado.** A senha foi decisão do dono (#402), mas o resto é desvio de linguagem (C-01, C-08). |
| 1v | Cartão · frente | **PRÓXIMO** | `S3a-…-card-front-clean.png` (6ed5a6f8) | Cartão 3D com chip, aproximação e "Crédito": conferem. Campos seguros do processador em blocos bege com rótulo maiúsculo, no lugar dos cartões brancos com sombra (T:639). Sem a alternância "Salvo/Novo" (aceito). CPF e e-mail mantidos (aceito, OQ4). |
| 1w | Cartão · verso | NÃO REVISADO a fundo | `S3a-…-card-back-clean.png` | — |
| 1x | Banco pede confirmação | **CÓDIGO ≠ EVIDÊNCIA** | código + `S3a-bank-action-390.png` | Hoje o código é uma gaveta: `BankConfirmation.tsx` usa `Sheet` com "Confirme com seu banco", desenho de celular, "Abrir confirmação do banco" e "Já confirmei no banco", que é o T:958-967. A foto oficial ainda mostra o bloco vermelho antigo dentro do acompanhamento. Visual atual NÃO VERIFICADO. |
| 1y | Cartão aprovado | **CÓDIGO ≠ EVIDÊNCIA** | código + `S3a-card-approved-390.png` | Hoje o código é uma sobreposição: `PaymentApproved.tsx` com selo, "Pagamento aprovado", recibo e "Abrindo o acompanhamento…", que é o T:969-975. A foto oficial mostra um cartão verde e um cabeçalho quebrado: "Pedido enviado" em 2 linhas, "Cantina da / Esquina" e a pílula "Pagamento aprovado" em 2 linhas. Visual atual NÃO VERIFICADO. |

| Sobreposição | Veredito | Nota |
|---|---|---|
| Processando (T:946-957) | NÃO VERIFICADO | `PaymentOverlay.tsx` existe e é montado em `CheckoutScreen.tsx:2025/2065`. |
| 3DS (T:958-968) | ver 1x | "Prefiro pagar com Pix" oculto (D15, aceito). |
| Aprovado (T:969-976) | ver 1y | — |
| Toast (T:978) | não observado | Nenhum toast apareceu no percurso, o que é bom pela regra da casa. |
| Aviso de notificação (T:981) | PRÓXIMO | Evidência 1p. |
| Gaveta de filial (T:987) | ver 1d | — |
| Pop-up de boas-vindas (T:1007) | ver 1c | — |
| Barra de abas (T:936) | **PRÓXIMO** | 80 px contra 84. Ícones de 24 px. Rótulos com 14 px contra 11 (aceito: `--store-text-label`). |
| Cabeçalho compacto ao rolar | **EXTRA** | Logo, "Design · Aberto agora", busca e sacola. Não existe no desenho, que só tem a barra de status. É uma boa adaptação para web, mas repete a sacola que já está na barra de baixo (`C-shots/13`). |

## Achados

### C-01 · MAJOR · Na filial piloto, pagar exige conta, não existe "Continuar sem conta" e a exigência some com a variante "página única"
- **Evidência (ao vivo):** Sacola → Continuar → `/pedir/design/fechar` (Etapa 1 de 3) → Continuar → `/pedir/design/entrar`, que diz "Entre ou crie sua conta para concluir o pedido. Sua sacola continua aqui." e não oferece saída como convidado (`C-shots/10`).
- **Evidência (código):**
  - `apps/menu/src/screens/CheckoutScreen.tsx:298-303`: `accountRequired = store?.requireCustomerAccountBeforePayment === true; const steps = variants.checkout === "STEPS" || accountRequired`;
  - `PasswordLogin.tsx:125` e `services/api/src/public-store/customer/dto/store-customer-password.dto.ts:14,43,56`: senha `@MinLength(12)`, e a tela mostra "De 12 a 128 caracteres.";
  - a chave é por filial, em `apps/web/src/components/settings/StorefrontPanel.tsx:1359`.
- **Certo ou errado:** errado frente ao desenho (T:922, "Continuar sem conta") e ao plano (linha 74a, identificação do convidado no próprio checkout). É uma escolha de configuração, mas tem dois efeitos colaterais visuais:
  - mata a variante 1j;
  - põe um muro de 12 caracteres antes do primeiro pedido.

  A correção para 5 caracteres (`b15e1671`) está só no branch do dono, **não** na `main` nem em produção.
- **Recomendação:**
  1. Decidir por escrito se a filial piloto deve mesmo exigir conta. Se a ideia é demonstrar o design, desligar `requireCustomerAccountBeforePayment` na filial "design".
  2. Se a exigência ficar, colocar na tela de entrada um "Continuar sem conta" quando a filial não exigir. Quando exigir, explicar o porquê.
  3. Não forçar `STEPS` por causa da conta: mostrar a parede antes do botão "Fazer pedido" na página única.
  4. Mesclar e publicar a mudança da senha mínima com a prova `gate:local`.

### C-02 · MAJOR · A galeria oficial de evidências (DoD20) não mostra mais o produto que está no ar
- **Evidência:**
  - `restaurant-os/docs/releases/evidence/loja-app-v5-screens/README.md`: "Commit: `6ed5a6f8…`" (30/09 16:06);
  - `git log -- …/BankConfirmation.tsx …/PaymentApproved.tsx` mostra `fad1d80f 2026-09-30 22:20` (#402) e depois `a3cedd80`/`e0b5f744`;
  - `S3a-bank-action-390.png` mostra o bloco vermelho antigo, mas o código atual é uma `Sheet`;
  - `S5-phone-entry-clean-390.png` (1u) mostra a entrada só por telefone, mas o produto tem senha;
  - a foto de 1a tem avatar no topo, e o produto não tem mais (C-04).
- **Certo ou errado:** errado frente ao §8 do plano (definição de pronto com foto por estado). As PRs #402–#408 (cerca de 30 mil linhas) entraram sem refazer a galeria.
- **Recomendação:** refazer as 25 fotos (claro, escuro, texto 200 %) no SHA `93a5a9d9`, ou no que vier depois, rodando `wave5-release-evidence-index.mjs`. Até lá, tratar 1t, 1u, 1x e 1y como não provados.

### C-03 · MAJOR · A loja inteira está numa escala maior e menos densa que o desenho
- **Evidência (DOM, 390 px):**

  | Elemento | Produto | Desenho |
  |---|---|---|
  | Altura dos cartões de lista | 172–240 px, variando de cartão para cartão | cerca de 134 px (T:171-183: padding 14 + imagem 106) |
  | Cartões do trilho "Mais pedidos" | 160×306 | 176 × cerca de 250 |
  | Nome do produto | 18 px | 15,5 (T:174) |
  | Rótulo do story | 14 px | 11,5 (T:116) |
  | Chips de categoria | 44 px de altura | 36 (T:142) |
  | Título da sacola e do checkout | 28 px | 21 (T:348, T:431) |
  | h1 da capa | 31,6 px | 34 |

  A página da home tem 11.343 px de altura. Fotos `C-shots/02, 03, 08`.
- **Certo ou errado:** parte disso é aceita (alvos de 44 px e rótulos das abas, §5 OQ4). Os cartões de lista com 50–100 px de branco abaixo do preço (`C-shots/03`: "Dueto de petiscos" tem 182 px com conteúdo de cerca de 120) **não** são aceitos. É o que mais faz a loja "parecer diferente" do desenho.
- **Recomendação:**
  - remover `min-height` e o espaçamento extra dos cartões `.shop-card`;
  - alinhar a escala tipográfica aos px do T (15,5 / 13 / 11,5) e deixar o piso de 14 px só onde for regra de acessibilidade escrita;
  - medir de novo a altura do cartão contra 134 ± 8 px.

### C-04 · MAJOR · O avatar de conta foi removido da capa
- **Evidência:** `git diff 6ed5a6f8 93a5a9d9 -- restaurant-os/apps/menu/src/App.tsx` remove `<button className="shop-home-avatar" … aria-label={ta.home.account} onClick={() => goTo("account")}>`. Ao vivo, o topo da capa tem só a marca de local com "Fishop" (`C-shots/01`).
- **Certo ou errado:** errado. O plano, linha 17, diz "Never hidden: the mock's 38 px target becomes 44 px". O desenho tem o avatar nas duas variantes (T:44, T:78).
- **Recomendação:** recolocar o botão de 44 px no canto direito dos controles da capa. Com conta, mostrar as iniciais; sem conta, o ícone de pessoa.

### C-05 · MAJOR (se não foi pedido do dono) · O teaser do Clube não é o do desenho
- **Evidência:** `aside.shop-club-teaser` com 358×274 px:
  - fundo `linear-gradient(125deg, rgb(23,63,54), rgb(12,43,37))` (verde);
  - ilustração 3D de presente com moedas (`/assets/club-rewards-v1.webp`);
  - "CLUBE DA CASA / Seu pedido vale recompensas / R$ 1 = 1 ponto / Mais sabor. Mais vantagens. / Conhecer o Clube" em botão dourado.

  Foto `C-shots/13`. O desenho (T:207-216) é uma faixa escura `#1c1917` de cerca de 94 px, com brilho terracota, selo de 58 px com "PTS", "Clube MaWall · Cada R$ 1 vira 1 ponto · Faltam N pts para…" e chevron.
- **Certo ou errado:** diferente no tamanho (3×), na paleta (verde e dourado não existem no desenho) e no conteúdo. A PR #406 fala em "Clube banner", então pode ter sido pedido do dono.
- **Recomendação:** se foi decisão do dono, registrar como desvio aceito no plano. Se não foi, voltar à faixa escura do T:207-216, com a cor de destaque da filial.

### C-06 · MINOR · A etiqueta "Novo" sai cortada como "No…" nas fotos dos cartões
- **Evidência:** DOM em 360 px: 13 ocorrências de `shop-card__tags` com `width: 44px` e `scrollWidth 49 > clientWidth 44`. Foto `C-shots/03` ("No..." na seção Meio a Meio).
- **Certo ou errado:** errado (T:173 e T:158 mostram a etiqueta inteira).
- **Recomendação:** trocar `width:44px` por `max-width: calc(100% - 52px)` e `width:auto` (ou posicionar fora do botão do coração), e testar em 320 px.

### C-07 · MINOR · "Na mesa" aparece na home sem QR e leva a um beco
- **Evidência:** `App.tsx:2538`: `table={{available: capabilities.table && fulfillment.table, …}}`. Não há checagem de token. Ao vivo, marcar "Na mesa" mostra só "Leia o QR code da mesa para enviar seu pedido.", e o checkout (`C-shots/09`) nem oferece a opção.
- **Certo ou errado:** errado frente ao plano, linha 23 ("rendered only when a resolved table token is in sessionStorage"). Também é incoerente entre a home e o checkout.
- **Recomendação:** mostrar a terceira opção só com o token `shop:table:v1:<slug>` válido, como no checkout.

### C-08 · MINOR · A tela de entrada perdeu a identidade da loja
- **Evidência:** `C-shots/10`. A marca é `span.shop-entry__mark` com "D", sem `<img>` (`logoImg: []`), embora o logo `shop-mark` apareça na capa e no cabeçalho compacto. O hero é índigo chapado e a marca d'água "D" é gigante. Título "Entre na sua conta"; subtítulo "Fishop Peixaria".
- **Certo ou errado:** errado frente ao T:901-907 (degradê, logo, "Entre e peça em 3 toques", "{rede} · Filial {x}").
- **Recomendação:** usar o mesmo `StoreMark` da capa e o degradê derivado do destaque. Pôr a filial no subtítulo.

### C-09 · MINOR · No pop-up de boas-vindas, as condições quebram em blocos e o painel fica alto
- **Evidência:** DOM do painel: 358×538. As três condições (15 px) ocupam a coluna `x=200, w=138` e cada uma vira 2–3 linhas (`y` em 392, 437 e 482, com 45 px cada).
- **Certo ou errado:** desenho T:1018-1020: duas linhas curtas de 12 px.
- **Recomendação:** condensar em "até 31/10 · mín. R$ 20" com 12–13 px, ou passar as condições para baixo do código em largura cheia.

### C-10 · MINOR · No montador, o título concatena o nome do produto
- **Evidência:** `C-shots/05`: "Monte Travessa de peixe meio a meio" em 2 linhas de 28 px; CTA "Adicionar". Os grupos "Design · Tamanho da montagem" e "Design · Sabores de peixe" são dado da filial.
- **Certo ou errado:** errado frente ao T:291 e T:339.
- **Recomendação:** título curto, configurável ("Monte sua travessa") com 21 px; nome do produto no subtítulo; CTA "Adicionar travessa · R$ X". Limpar o prefixo "Design ·" dos grupos no cadastro.

### C-11 · MINOR · Chips de categoria cortados a 16 px das bordas
- **Evidência:** `C-shots/02` e `13`. O primeiro chip aparece como "edidos" e o último como "Bebid", cortados em x=16 e x=374. O desenho (T:140) põe o padding **dentro** do trilho rolável, e os chips correm até a borda.
- **Recomendação:** tirar a margem lateral do `nav` e usar `padding-inline:16px` mais `scroll-padding-inline:16px` no próprio trilho.

### C-12 · MINOR · Rótulos de rede e filial trocados no texto
- **Evidência:**
  - na capa, o h1 mostra "Design" (`store.name`) e a pílula mostra "Fishop";
  - a sacola diz "Fishop · 1 item";
  - os cupons dizem "Válidos na Fishop";
  - o checkout diz "Balcão Fishop".

  O desenho usa a rede no h1 ("MaWall Peixaria") e a **filial** na pílula, na sacola e nos cupons ("MaWall Matriz").
- **Certo ou errado:** depende do cadastro (`publicNetworkName`/`publicStoreLabel`). Hoje o cliente lê o mesmo nome em lugares com sentidos diferentes.
- **Recomendação:** conferir os dois campos na filial "design" e, no código, usar `branchLabel` nos subtítulos de sacola, cupons e checkout.

### C-13 · MINOR · Imagens da filial piloto vêm de terceiros
- **Evidência:** `performance.getEntriesByType('resource')`: o logo vem de `https://imgs.search.brave.com/…` (proxy de busca do Brave). A capa e os produtos vêm de `images.unsplash.com`. Três fotos com `naturalWidth 0` (`photo-1551024506`, `1488477181946`, `1664309641932` etc.) ficaram sem carregar ao rolar (carregamento preguiçoso, NÃO VERIFICADO se falham).
- **Recomendação:** subir logo e capa pelo upload do admin (`STORE_LOGO`/`STORE_COVER`). O link de proxy de busca pode cair a qualquer momento e tem questão de licença.

### C-14 · MINOR · Os cupons de exemplo se contradizem
- **Evidência:** `BEMVINDO10` dá "30% OFF no primeiro pedido" e `10DO10` ("Cupom 10/10") dá 15 %.
- **Recomendação:** acertar nome e código no cadastro antes de mostrar a loja.

### C-15 · MINOR · Texto do banner sem faixa sólida (regra B3 do plano)
- **Evidência:** a leitura automática de contraste do texto branco contra o `background-color` do banner (`rgb(251,231,204)`) dá 1,21:1. O degradê escuro vem só de `background-image`. Visualmente está bem (`C-shots/02`), mas a regra B3 do plano (linha 27) pedia texto sobre `background-color` sólido. Além disso, o emoji grande de 112 px com sombra (T:127) virou marca d'água quase invisível.
- **Recomendação:** pôr a cor escura também em `background-color`, para o caso de o degradê falhar e para os medidores de contraste. Avaliar se a arte do banner deve ganhar presença.

### C-16 · MINOR · Anel de foco de 3 px no título depois de navegação programática
- **Evidência:** `h1[tabindex=-1]` com `outline: 3px solid rgb(79,82,184)` e `:focus-visible = true` quando a navegação vem de script. Também aparece na própria evidência do Codex, `1r-orders-390.png` (moldura vermelha em "Pedidos"). **Com toque real** (clique na aba Cupons) o título **não** recebe foco: confirmado no DOM. Para o cliente de celular, provavelmente invisível.
- **Recomendação:** `h1[tabindex="-1"]:focus{outline:none}`, mantendo o anel nos controles.

### C-17 · MINOR · Script de antifraude do Mercado Pago já na home
- **Evidência:** recursos da home: `https://www.mercadopago.com/v2/security.js` e `…mercadolibre.com/jms/lgz/fingerprint/…`, carregados antes de qualquer intenção de pagar.
- **Certo ou errado:** não é visual e não é pagamento quebrado. É custo de rede e de privacidade (impressão digital do aparelho) para quem só olha o cardápio. NÃO VERIFICADO se é intencional (pode ser exigência do provedor).
- **Recomendação:** carregar só ao entrar em "Pagar" com cartão, se o provedor aceitar. O analista de pagamento deve confirmar.

## O que deu CERTO (com evidência)

- **Nada quebrado na loja ao vivo.**
  - Console: "No console logs".
  - Todas as requisições com 200: `s/design`, `menu`, `status`, fontes e chunks.
  - `scrollWidth == innerWidth` em 390 e em 360. Nenhum elemento passa da borda.
- **Toque.** Todos os botões e links medem pelo menos 44 px. Os únicos menores são os rádios nativos de 20 px, que ficam dentro de rótulos de 44 px.
- **Home fiel na estrutura.**
  - Capa de 320 px com sobreposição de −40 px.
  - Cartão de modo com 3 opções de 44 px e endereço com reticências.
  - Stories de 70 px com anel girando (`shop-story-orbit`).
  - Carrossel com 86 % da largura, pontos e avanço automático.
  - Busca, chips fixos com scroll-spy (a ativa muda para "Pratos da casa" ao rolar).
  - "1 na sacola" no cartão e barra da sacola de 62 px com contagem e total.
  - Teaser do Clube depois da 3ª seção, como diz a linha 38 do plano.
- **Produto.** Foto de 360 px, CTA de 58 px com preço e quantidade de 44 px.
- **Montador meio a meio.** Funciona e é a tela mais próxima do desenho:
  - o prato enche com fotos reais;
  - os selos de 1ª e 2ª metade aparecem;
  - a regra da terceira opção está escrita;
  - o preço sai pela metade mais cara (R$ 50 = 32 + 18).
- **Sacola.** "Peça também" com fotos, cupom, totais, CTA "Continuar · R$" e mensagem honesta de pontos para quem não tem conta.
- **Checkout.** Etapas 1/3 com barra, "Como receber", "Rota" e rodapé honesto sobre cobrança.
- **Cupons.** Tickets com recortes no degradê de destaque, campo de código e "Aplicar".
- **Pop-up de boas-vindas.** Conteúdo e botões certos. Fica registrado por campanha (`shop:welcome-seen:v2:design`).
- **Pix e avaliar** (evidência). Muito próximos do desenho.
- **Código depois do merge.**
  - Ganhou a gaveta de confirmação do banco (`BankConfirmation.tsx` com `Sheet`).
  - Ganhou a celebração "Pagamento aprovado" (`PaymentApproved.tsx`, que respeita movimento reduzido e não aprova nada sozinha).
  - Os dois aproximam 1x e 1y do desenho, mas ainda falta foto.
- **Sem pilha de toasts.** Nenhum toast no percurso. O retorno fica no próprio elemento (regra da casa).
- **Acessibilidade.**
  - O contador de preço é `aria-hidden` e tem texto equivalente.
  - O carrossel tem texto só para leitor de tela: "Banner 1 de 3", "Banners automáticos…".
  - Cada tela é um pedaço separado e preguiçoso: `ProductScreen-`, `BuilderScreen-`, `CartScreen-`, `CheckoutScreen-`, `LoginScreen-`, `OrdersScreen-`, `CouponsScreen-`, `AccountScreen-`, `WelcomeCouponPopup-`.
- **Tema escuro.** Forçado por script, fica coerente (`C-shots/12`): sacola invertida, chips e cartões escuros. A filial piloto está fixada em claro por configuração.

## Ordem sugerida de conserto (para o dono "bem feito acima de rápido")

1. Desligar a exigência de conta na filial "design", ou criar o caminho de convidado e não forçar as etapas (C-01). Publicar a senha mínima de 5.
2. Densidade dos cartões e escala tipográfica (C-03), o que mais muda a "cara" da loja.
3. Avatar de conta de volta (C-04). Etiqueta "Novo" (C-06). Chips até a borda (C-11). Marca na tela de entrada (C-08).
4. Decidir o teaser do Clube (C-05) e registrar no plano.
5. Refazer a galeria DoD20 no SHA atual (C-02) e só então declarar fidelidade.
