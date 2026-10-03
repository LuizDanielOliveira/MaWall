# Ondas R1 + R2: revisão de UX da loja (o que a R1 mudou) — 02/10/2026

Revisor de UX, somente leitura. Nada no repositório foi alterado. A sonda, as fotos e os recibos estão em `auditoria/loja-app-v5/correcoes-20261002/r1-review-ux/`.

**Árvore medida:** `fix/loja-v5-r1r2` sobre `1e567491`, com as mudanças não commitadas da R1 e da R2 e as correções da integração (`r1r2-gate.md`). O `apps/menu/dist` é o do `gate:local` (13:28); conferi com `find -newer` que nenhum arquivo de `apps/menu/src`, `index.html` ou `vite.config.ts` é mais novo que ele.

**Ambiente:** o mesmo do gate de navegador da loja, rodado pelo PowerShell com o Node 22.23.3 portátil: servidor de produção da loja (`serve.mjs`), Chromium, dublês de cardápio, cotação, pedido e acompanhamento, Turnstile dublado. Por cima, um dublê de conta da R1 (cadastro, entrar, esqueci, `reset`, `/me`, `PUT /me`, `POST /me/erase`, e-mail de recuperação, Clube, piso do cupom). O deploy é o mesmo truque do `check-menu-deploy-recovery.mjs`: a mesma porta passa a servir um `dist` com os pedaços renomeados e outro `builtAt`. A capa vem por interceptação CDP de uma URL `https:` (a loja recusa `http:` e `data:` na capa).

Cada foto foi tirada em 390×844 (DPR 2), **clara e escura, do mesmo estado**.

## Veredito

**O que a R1 entregou funciona no caminho feliz, e boa parte está muito bem feita.** Medido:
- **Aviso 2026-10-02**: o texto é o do rascunho, palavra por palavra, nas oito folhas que o mostram (fechamento, entrar, criar conta, conta sem sessão, conta logada, entrada por SMS, perfil do aparelho, mesa). Sem telefone e sem endereço publicados, não sobra buraco ("pelo canal de atendimento da loja"). Cinco títulos, versão no fim, foco no título ao abrir e de volta ao botão ao fechar. Contraste AA nos dois temas.
- **Excluir minha conta**: a fricção está certa (palavra digitada, aceita minúscula; os 240 pontos ditos com o número; o que fica com a loja; uma chamada `POST /me/erase {confirmation:"EXCLUIR"}` sem chave). Termina no cardápio com a sessão e os dados do aparelho apagados.
- **`#redefinir=`**: o fragmento sai da barra antes de qualquer rede; `history.state` limpo; **zero vazamentos** do token nos 5 cenários: nenhuma requisição de rede (URL ou `Referer`) e nenhum `fetch` da página (URL ou corpo) o leva, exceto o corpo da rota de troca. Troca e entra com um toque. Se a entrada falha, diz "Senha atualizada. Confira o telefone da conta…" (certo: o link morreu).
- **Esqueci sem e-mail**: "Não tem e-mail na conta? Fale com a loja", com WhatsApp e mensagem pronta que já leva o celular digitado. Telefone fixo: só Ligar.
- **Senha fácil**: o espelho barra `12345`, `aaaaa` e o telefone **antes** do CAPTCHA (0 chamadas). A recusa do servidor (`senha123`) chega com a frase dele.
- **Quanto falta no cupom (dono logado)**: "Faltam R$ 18,00 em itens para este cupom valer" na sacola, no fechamento e na região viva; com mais um item, o cupom passa a valer.
- **Ponto focal da capa**: `object-position` aplicado; valor fora de 0..100 é ignorado.
- **Deploy com a aba aberta**: uma recarga, sacola e passo preservados, em 465 ms (367 ms numa rodada parcial); com `version.json` lento, esqueleto por 2,5 s e a mesma recarga única; versão nova quebrada: uma recarga só, sem laço.
- **Toasts**: nunca mais de um na tela, nos 37 cenários.

**Sem bloqueador. Ficam 7 achados maiores** — nenhum de dinheiro em dobro, todos de "a tela mente, some ou não tem saída":
1. **M1** A confirmação das duas ações novas mais sérias **some antes de ser vista**: "Sua conta foi excluída…" e "Senha nova salva…" morrem no foco do título da tela seguinte.
2. **M2** "Adicionar e-mail" do convite pós-pedido é **botão morto** enquanto o acompanhamento não confirmou o pedido — e o convite some para sempre.
3. **M3** Excluir conta com erro: a frase sai **cinza no rodapé**, o foco cai no `<body>`, e o erro **vaza** para a folha Privacidade (dentro do bloco "Novidades e promoções") e para a tela da conta.
4. **M4** Link `#redefinir=` vencido ou já usado: **beco sem saída** — manda pedir "pelo e-mail" quem não tem e-mail, e o botão principal continua "Salvar nova senha", que falha de novo.
5. **M5** Novidades com telefone não confirmado (D5): o toast "Pronto. **Você vai receber** novidades desta loja." contradiz a frase da D5 logo acima — e sai cortado em "…".
6. **M6** Cupom com mínimo, **visitante**: a lista pública diz "Mínimo R$ 50,00" e a sacola diz "Confira o código com a loja: ele pode ter vencido…".
7. **M7** Deploy **no meio do fechamento**: o CAPTCHA do envio é pedaço preguiçoso não pré-carregado; dá 404 e a pessoa vê "Não conseguimos abrir esta etapa" dentro de "Confirme para continuar"; "Tentar novamente" não funciona e "Recarregar" dispara o "Sair do site?" do navegador. Aceitando, o pedido sai sozinho (um só — o trilho está certo), contra a frase "antes de reenviar qualquer pedido".

Recomendo fechar os 7 antes do merge. **Nenhum toca bloco `[freeze:…]`** (conferi: `Toast.tsx`, `TrackingScreen.tsx`, `VerifiedAccountScreen.tsx`, `PasswordLogin.tsx`, `PublicErrorBoundary.tsx` e `state/checkout-captcha.tsx` não têm marcador). Atenção ao teto do JS (D7, hoje 793 B acima): M1, M2, M3, M5 e M7 são condições e frases (dezenas de bytes cada); M4 reaproveita o bloco de ajuda que já existe; M6 é o único que acrescenta lógica.

## Como medi (comando e cauda)

Sonda `r1-review-ux/r1-ux-probe.mjs` (reaproveita `check-menu-browser-quality.mjs`, `check-web-browser-quality.mjs`, `check-menu-deploy-recovery.mjs` e `serve.mjs`, sem alterar nenhum), rodada pelo PowerShell:

```
PS> $env:Path = 'C:\Users\Luiz\.mawall-toolchain\node-v22.23.3-win-x64;' + $env:Path
PS> node r1-ux-probe.mjs *> probe-run-final.log
```

Cauda em `r1-review-ux/probe-run-final.log` (§8) e relatório em `r1-review-ux/probe-report.json` (tela, região viva, foco, toasts, contraste, livro do dublê e rede por cenário).

O "PASS" da sonda quer dizer **"o roteiro chegou ao fim"**, não "a tela está certa": o juízo está nos achados abaixo, com a evidência de cada um.

Durante a revisão, três rodadas parciais tiveram erro **do meu roteiro**, não da loja: (1) o contraste no escuro era medido antes de o tema "auto" trocar os tokens por JS (refeito com 300 ms de espera); (2) o C3 procurava a barra da sacola depois que "Aplicar" já tinha aberto a sacola; (3) a primeira versão do M3 mandava um acompanhamento sem `paymentStatus`, que o schema recusa. O M1 usa **de propósito** a resposta curta do gate, que o schema também recusa: é o estado "pedido ainda não confirmado", e foi ele que revelou o M2 (§2).

## 1. O que foi percorrido

| Cenário | O que a pessoa fez | Resultado |
|---|---|---|
| V1 | Visitante no fechamento → "Aviso de privacidade" | Folha com o texto 2026-10-02, 1.396 px de altura em 664 visíveis (≈2 telas), 5 títulos; foco no título; fechar devolve o foco ao botão |
| V2 | Entrar → Criar uma conta → "Seus dados e privacidade" | Caixa de novidades desmarcada e opcional; aviso igual |
| V3 / V6 | Conta sem sessão → Privacidade (loja com conta / loja sem conta) | Lembrar dados + aviso. Ver m6 |
| V4 | Loja sem telefone e sem endereço | "Quem trata seus dados é Cantina da Esquina." e "pelo canal de atendimento da loja;" — sem buraco |
| V5 | Loja só com SMS | Aviso igual (diz "telefone e senha"; ver m5) |
| V7 | Mesa (QR) | Cartão do aviso no fechamento da mesa; folha igual |
| E1 | Logado (240 pontos) → Privacidade → Excluir → "excluir" → Excluir | 1 `POST /me/erase`, sessão sai, cardápio. **Toast some (M1)** |
| E2 / E3 | Excluir com 409 `ORDER_IN_FLIGHT` / 401 | Frases certas, **mal apresentadas e vazando (M3)** |
| E4 | Telefone não confirmado marca "Quero receber novidades" e salva | **Toast contradiz a D5 (M5)** |
| F1 / F2 / F3 | Esqueci minha senha com celular / fixo / sem telefone publicado | WhatsApp + Ligar / só Ligar / frase do balcão (m3) |
| R1 | `#redefinir=` no aparelho sem dados → celular, senha, repetir → Salvar | Reset + login, conta aberta. **Toast some (M1)** |
| R2 | Senha = telefone; depois confirmação diferente | Espelho barra antes do CAPTCHA; "As duas senhas precisam ser iguais." |
| R3 | Link já usado (400) | **Beco (M4)** |
| R4 | Link truncado (`#redefinir=abc123`) | Formulário normal na chegada; só avisa depois de preencher tudo (m11) |
| R5 | Troca certa, telefone errado no login (401) | "Senha atualizada. Confira o telefone da conta e entre com a senha nova." ✔ |
| P1 | Criar conta com `12345`, depois `senha123` | Espelho sem rede; servidor com a frase dele. Ver m2 |
| P2 / P3 | Criar conta pela aba Conta / no fechamento de loja que exige conta | "Conta criada. Você já está conectado." **aparece** nos dois (a tela de destino já estava carregada; ver M1) |
| M1 / M2 | Pedido logado, **acompanhamento ainda não confirmado** → convite → "Adicionar e-mail" / "Agora não" | **"Adicionar e-mail" não navega e o convite some (M2)** / "Agora não" grava e some |
| M3 | O mesmo com o acompanhamento confirmado | Vai para Conta → "Acesso e recuperação"; e-mail adicionado. Ver m4 |
| C1 / C2 | Dono logado aplica MINIMO50 (piso R$ 50) com R$ 32 | "Faltam R$ 18,00…" na sacola e no fechamento; +1 item → "MINIMO50 aplicado · R$ 6,40" |
| C3 | Visitante aplica MINIMO50 pela lista pública | **Frase genérica (M6)** |
| K1–K5 | Capa quadrada e 1200×630, sem ponto, com ponto, ponto inválido | `object-position` 50/50, 75/85, 85/40; inválido ignorado. Ver m12 |
| D-changed | Aba na versão A, deploy da B, "Ver sacola" | 404 → `version.json` → 1 recarga → sacola com o item em 465 ms (367 ms numa rodada parcial) |
| D-slow-check | O mesmo com `version.json` segurado 2,5 s | Esqueleto, depois a mesma recarga única (2.916 ms) |
| D-broken | Versão B sem o pedaço da sacola | 1 recarga, tela de falha, "Recarregar" manual repete a falha (sem laço). Ver M7 |
| D-checkout | Visitante preenche nome, telefone, troco e "Sem cebola, por favor"; deploy; "Fazer pedido" | **M7** |

## 2. Achados

### Bloqueador
Nenhum.

### Maior

**M1. A confirmação de "Excluir minha conta" e de "Senha nova salva" some antes de pintar.**
Fotos: `E1-07-logo-depois-de-excluir-*`, `E1-08-depois-de-excluir-*`, `R1-03-depois-de-salvar-*`.

- O que medi (log da sonda, `probe-report.json` → E1 `eraseLog`, R1 `log`):
  - E1: `toast: Sua conta foi excluída. Os dados deste aparelho também foram apagados.` → `toast-gone … [foco h1 "Cantina da Esquina"]`. A foto logo depois da exclusão já não tem toast.
  - R1: `toast: Senha nova salva. Você já está conectado e seus pontos continuam na conta.` → `F:h1 "Luiz Teste"` → `toast-gone`.
- A causa é o "toast segue o foco" de `components/Toast.tsx:58`: qualquer `focusin` num alvo que case `[tabindex]` expira o toast. O título da tela de destino tem `tabIndex={-1}` e recebe foco por script na montagem. Quando a tela de destino é um pedaço preguiçoso que ainda não estava carregado (Conta depois do link; o cardápio depois da exclusão), o foco chega **depois** do toast e o mata. Em P2/P3 a tela já estava carregada, o foco chegou antes, e o toast sobreviveu — por isso o defeito é intermitente, mas determinístico nesses dois caminhos novos.
- Por que é maior: excluir a conta é irreversível. A pessoa toca, cai no cardápio, e nada diz que deu certo. O leitor de tela também não tem tempo de anunciar (o nó sai do DOM no mesmo quadro).
- **Correção** (`Toast.tsx:58`): não tratar foco programático como "a pessoa foi para outro controle": trocar `[tabindex]` por `[tabindex]:not([tabindex="-1"])`. Os títulos com `tabIndex={-1}` deixam de matar o toast; um toque real num botão ou campo continua matando. Dezenas de bytes.

**M2. "Adicionar e-mail" do convite pós-pedido é um botão morto enquanto o acompanhamento não confirmou — e o convite some para sempre.**
Fotos: `M1-02-convite-*` (antes) e `M1-03-acesso-e-recuperacao-*` (depois do toque: o convite sumiu e a tela continua no acompanhamento).

- `TrackingScreen.tsx:108` faz `dismissNudge(); goTo({ step: 'account', param: 'recuperar' })`. Só que `goTo` (`App.tsx:667`) **ignora** qualquer destino que não seja `checkout`/`done` enquanto `submissionLocked` — e a trava só cai quando o acompanhamento responde (`resolveTrackedOrder`). O convite aparece **antes** disso: `nudge` (`TrackingScreen.tsx:39`) depende só de `account && view.paymentLabel && …`.
- Medido: com o acompanhamento sem resposta válida (M1), toque → nenhuma navegação, nenhum anúncio, foco no `<body>`, e a marca `shop:recovery-email-nudge:v1:<conta>` já gravada ("Agora não" vale para sempre). Com o acompanhamento confirmado (M3), o mesmo toque abre "Acesso e recuperação" ✔.
- Em produção a janela é o tempo até a primeira resposta do acompanhamento: curta em rede boa, longa em 3G ruim, e infinita se o acompanhamento falhar. É exatamente a pessoa com rede ruim que perde o convite.
- **Correção** (`TrackingScreen.tsx:39`): mostrar o convite só com o pedido confirmado pelo servidor — `const nudge = Boolean(tracked && account && …)` (`tracked` já vem de `view`). E gravar o "dispensado" só no "Agora não" ou **depois** de a conta abrir (por exemplo, no efeito `param === 'recuperar'` de `VerifiedAccountScreen.tsx:38`).

**M3. Excluir conta com erro: frase cinza no rodapé, foco perdido, e o erro vaza para Privacidade e para a tela da conta.**
Fotos: `E2-01-erro-pedido-em-andamento-*`, `E2-02-depois-de-manter-*`, `E3-01-erro-401-*`.

- **Onde aparece**: "Você tem um pedido em andamento. Espere ele terminar e tente de novo." sai **abaixo** de "Manter minha conta", no cinza dos parágrafos (`.shop-account__erase-sheet p`, tinta suave), sem cor de erro. Quem acabou de tocar "Excluir minha conta" e vê o botão voltar ao normal acha que nada aconteceu.
- **Foco**: o botão vermelho fica `disabled` durante o envio e o foco cai no `<body>` (E2, E3 e também no sucesso, E1 `whileErasing`).
- **Vazamento**: o estado `error` é um só para a tela inteira. Ele aparece duas vezes em `role=alert` (a folha e o `<p className="shop-error">` da conta, `VerifiedAccountScreen.tsx:63`). Depois de "Manter minha conta" (`:113`, que não limpa o erro), a folha Privacidade mostra a frase **dentro do bloco "Novidades e promoções"**, como se fosse erro da caixa de novidades. Fechada a folha, ela fica vermelha na tela da conta.
- **Correção** (`VerifiedAccountScreen.tsx`):
  1. Limpar `error` a cada troca de painel (um `openPanel(next)` que faz `setError(null); setPanel(next)`, usado em "Manter minha conta" e no `onClose` da folha de excluir).
  2. Na folha de excluir, renderizar o erro logo abaixo do campo, com `className="shop-field__error"` (a tinta de erro que a R1 já criou para a entrada) e `role="alert"`.
  3. Não desabilitar o botão focado durante o envio: `aria-disabled` + guarda no `onClick`, como o "Fazer pedido". Assim o foco fica nele, e a frase de erro é anunciada ao lado.
  4. O `<p className="shop-error">` da tela da conta só para erros da própria tela (por exemplo, `run(refresh)`), nunca para os de uma folha.

**M4. Link `#redefinir=` vencido ou já usado: beco sem saída.**
Foto: `R3-01-link-recusado-*`.

- A tela diz "Não foi possível salvar a senha. O link pode ter expirado ou já ter sido usado: peça um novo à loja **ou pelo e-mail**." (`PasswordLogin.tsx:166`). Quem chegou pelo `#redefinir=` é, por definição, quem **não tem e-mail**. Na tela não há botão para falar com a loja: o bloco "Não tem e-mail na conta?" só existe no modo `forgot` (`:191`). O botão principal continua "Salvar nova senha", que vai falhar de novo.
- O link dura **30 minutos**. Cliente que pede ajuda à noite e abre o link de manhã cai aqui. É o caminho provável, não o raro.
- **Correção** (`PasswordLogin.tsx`):
  1. Mostrar o mesmo `.shop-entry__help` também em `mode === 'reset-password'` quando houver erro do servidor (ou sempre, mais discreto), com a mensagem pronta do WhatsApp trocada para "Meu link para criar a senha nova expirou. Pode me enviar outro?".
  2. Tirar "ou pelo e-mail" quando a ação veio do `#redefinir=`. `readCustomerAction` já sabe a origem; basta devolver `source: 'store' | 'email'`.
  3. Depois de uma recusa do link, o botão principal vira "Pedir um link novo à loja" (o WhatsApp) e "Salvar nova senha" sai.
- O link truncado (R4) é a variante barata do mesmo caso: o token inválido é conhecido na montagem (`action.token === null`), então a frase e o bloco de ajuda devem aparecer **ao chegar**, não depois de a pessoa digitar celular e duas senhas (`:100`).

**M5. Novidades com telefone não confirmado: o toast promete o que a D5 proíbe.**
Fotos: `E4-01-marcou-novidades-*`, `E4-02-depois-de-salvar-*`.

- Conta com `marketingOptInUsable: false` marca a caixa e toca "Salvar escolha". A folha passa a mostrar, no bloco, "Sua escolha está guardada. A loja só pode usá-la depois que o seu telefone for confirmado." **e, ao mesmo tempo**, o toast "Pronto. Você vai receber novidades desta loja." (`VerifiedAccountScreen.tsx:78`).
- O toast, além de contradizer a D5, sai cortado em duas linhas ("Pronto. Você vai / receber novidades…") e flutua por cima do texto do aviso. O foco cai no `<body>`, porque "Salvar escolha" desmonta.
- **Correção**: sem toast aqui. Uma linha de estado no próprio bloco (`role="status"`), escolhida pelo `profile.marketingOptInUsable` que a resposta já traz:
  - utilizável: "Escolha salva. Você vai receber novidades desta loja.";
  - não utilizável: "Escolha salva. As novidades só começam depois que o seu telefone for confirmado.";
  - desmarcado: "Escolha salva. Você não vai mais receber novidades.".

  Foco na caixa depois de salvar. Bate com a regra da casa de feedback no próprio elemento.

**M6. Cupom com mínimo, visitante: a lista diz o mínimo, a sacola diz "pode ter vencido".**
Fotos: `C3-01-cupons-com-piso-*` ("10% acima de R$ 50 · Mínimo R$ 50,00") e `C3-02-sacola-visitante-abaixo-do-piso-*` ("Confira o código com a loja: ele pode ter vencido, ter acabado ou não valer para este pedido.").

- O c7 só manda `minSubtotalCents` para a conta dona logada. Para o visitante, que é **o público principal do cupom de 1º pedido**, a sacola cai na frase genérica. A frase empurra a pessoa para fora ("confira com a loja") e insinua um cupom vencido, quando o motivo é público e está escrito na lista que ela acabou de ver.
- Aqui não há oráculo: o piso já é público (`GET /coupons` sem Bearer).
- **Correção**: quando a recusa vier sem motivo e o código escolhido estiver na lista pública com `minSubtotalCents > subtotal` (o subtotal ecoado pela cotação, como faz `couponMissingCents`), usar a mesma frase "Faltam R$ X em itens para este cupom valer". Se o teto de bytes apertar, a versão mínima é a frase sem o valor ("Este cupom vale a partir de R$ 50,00 em itens"), lida do mesmo cartão da lista. Precisa de decisão do dono só se ele quiser manter o visitante sem o motivo.

**M7. Deploy no meio do fechamento: CAPTCHA do envio dá 404, a tela de falha não tem saída e "Recarregar" dispara o "Sair do site?".**
Fotos: `D-checkout-01-preenchido-antes-do-deploy-*`, `D-checkout-02-depois-de-fazer-pedido-*`, `D-checkout-03-depois-de-recarregar-*`; e, no mesmo tema, `D-broken-03-depois-*`.

- **O que medi** (`probe-report.json` → `D-checkout-captcha`):
  1. Visitante preenche telefone, nome, troco e "Sem cebola, por favor". A loja publica outra versão. Ele toca "Fazer pedido".
  2. O CAPTCHA do envio é `recoverableLazy` (`state/checkout-captcha.tsx:8`) e **ninguém o pré-carrega** (só `CheckoutScreen` e `CardPaymentForm` têm prefetch). Resultado: `404 /assets/CaptchaDialog-Dcgbl7tQ.js` e `404 …?mawall_retry=1`.
  3. Recarga automática: nenhuma, e de propósito, porque a trava de envio está ligada.
  4. A folha "Confirme para continuar" mostra "Não conseguimos abrir esta etapa … Seu pedido e os dados já preenchidos continuam guardados. Tente abrir esta etapa de novo **antes de reenviar qualquer pedido**." com "Recarregar" e "Tentar novamente".
- **As duas saídas**:
  - "Tentar novamente" busca de novo o pedaço que não existe mais.
  - "Recarregar" chama `location.reload()` com o `beforeunload` da trava de envio ativo (`App.tsx:985-992`): o navegador abre o aviso nativo **"Sair do site?"** (o CDP registrou `javascriptDialogOpening` do tipo `beforeunload`). Aceitando, a página volta, o comando congelado (nunca enviado) é retomado e sai **um** pedido (`orders` de 0 para 1), direto para "Pedido enviado".
- **O dinheiro está certo**: nada saiu em dobro e nada saiu antes do CAPTCHA. A experiência não: a pessoa vê uma falha **no exato momento de pedir**, depois o alarme do navegador, e o pedido "se envia sozinho" contra a frase que dizia para não reenviar.
- O `check-menu-deploy-recovery.mjs` só prova o pedaço da sacola. Este caminho não tem gate.
- Na versão quebrada (`D-broken`), a tela de falha da sacola também não tem saída além dos dois botões que repetem a falha: nada de "Voltar ao cardápio". O cardápio está na entrada e sempre abre.
- **Correção**:
  1. Pré-carregar o CAPTCHA junto do fechamento quando `store.captcha` existir: exportar `prefetchCaptcha()` de `checkout-captcha.tsx` (um `import('../components/CaptchaDialog')` que engole a falha, igual ao `prefetchCheckout`) e chamá-lo onde o fechamento já chama `prefetchCheckout`. Uma linha e alguns bytes, e o caso cai para quase zero.
  2. Na tela de falha de pedaço (`PublicErrorBoundary.tsx`), trocar "Tentar novamente" por "Voltar ao cardápio" quando a recuperação automática já tentou. A tentativa repetida não tem como funcionar depois de um deploy.
  3. No `beforeunload` (`App.tsx:985-992`, **fora** dos blocos `[freeze:…]`, mas colado no trilho: pede o olho do revisor de pagamento), não bloquear a saída enquanto o comando congelado **nunca saiu** (`outcome.attempts === 0` e estado diferente de `unknown`). A recarga já retoma esse comando e envia um pedido só — foi o que medi. A frase da falha **dentro do envio** passa a dizer isso: "Atualizamos a loja. Toque em Recarregar para concluir o pedido — ele é enviado uma vez só." Não cancelar o CAPTCHA para "liberar a trava": cancelar marca o comando como recusado, e a recarga deixaria de concluir o pedido.
  4. Um 4º caso no `check-menu-deploy-recovery.mjs`: `checkout-captcha` (exatamente o roteiro desta sonda).

### Menor

- **m1. Foco perdido e troca de modo muda.** O foco cai no `<body>` em sete pontos:
  - depois de "Esqueci minha senha" (o botão desmonta; o título vira "Recupere sua senha" sem anúncio);
  - depois do "Enviar link" do esqueci;
  - na recusa do servidor no cadastro (P1, depois do CAPTCHA);
  - no link recusado (R3);
  - no login que falha depois da troca (R5);
  - ao salvar novidades (E4);
  - ao adicionar e-mail (M3).

  **Correção**: em `PasswordLogin`, `useEffect(() => title.current?.focus(), [mode])`. Nas recusas, foco no campo culpado (a senha) ou na frase (`tabIndex={-1}`).
- **m2. Erro de senha longe do campo e sem marca.**
  - No cadastro, a frase aparece 237 px abaixo da senha, depois do texto de privacidade e da caixa de novidades (`P1-02`).
  - O campo não ganha `aria-invalid` nem `aria-describedby`.
  - A dica "Mínimo de 5 caracteres." não previne: a pessoa só descobre a regra nova depois de errar.
  - São duas vozes: o espelho fala de três regras ("Evite sequências como 12345, caracteres repetidos e o seu telefone."), o servidor fala do motivo ("…está entre as mais usadas… pode ser uma frase curta…").

  **Correção**:
  - dica "Mínimo de 5 caracteres. Evite 12345 e o seu telefone.";
  - erro de senha logo abaixo do campo, com `aria-invalid`/`aria-describedby`;
  - se couber nos bytes, usar as frases por motivo do pacote de contratos também no espelho.
- **m3. "Fale com a loja".** O botão de ligar diz "Falar com a loja", mas o nome acessível é "Ligar para Cantina da Esquina". O rótulo visível não está no nome acessível (WCAG 2.5.3), e ao lado de "Chamar no WhatsApp" os dois parecem a mesma coisa → usar "Ligar para a loja". Sem telefone publicado: "Esta loja ainda não publicou um telefone. Procure o atendimento no balcão." (`PasswordLogin.tsx:195`) é beco para quem pede de casa → mostrar o endereço publicado ("Fale com a loja no balcão: Rua…") e, no painel, avisar o dono de que sem telefone ninguém recupera a senha.
- **m4. O caminho do convite do e-mail tem um toque a mais e frases tortas.**
  - "Adicionar e-mail" leva à folha "Acesso e recuperação", que começa com "Entre com seu telefone e sua senha." (quem já entrou) e pede outro toque em "Adicionar e-mail opcional" (`M3-03`). Abrir o formulário direto quando `param === 'recuperar'`.
  - Depois de adicionar, o botão principal vira "Enviar link de confirmação" logo acima de "Enviamos o link…" (`M3-05`). Isso convida a reenviar; deixá-lo secundário ("Reenviar link") por um tempo.
  - O convite diz "É opcional e só serve para isso". A folha diz que o e-mail também serve para "salvar cartões".
- **m5. Aviso de privacidade.**
  - Em "Seus direitos", o telefone é texto em negrito, não um link (`tel:`/WhatsApp como no Esqueci).
  - Os títulos (14 px) são menores que o corpo (15 px). A hierarquia se inverte no celular; usar `--store-text-body`.
  - No fechamento, "Esquecer meus dados neste aparelho" vem **depois** da linha da versão e sem título (`V1-04`). Pôr antes da versão, com o título "Neste aparelho".
  - Na loja só com SMS, o aviso diz "Conta: telefone e senha servem para você entrar" (`V5-02`). Como o texto é versionado, a troca pede versão nova; registrar para a próxima versão do aviso.
- **m6. Privacidade do visitante em loja com conta.** A folha abre com "Seu telefone fica neste aparelho. Ele não recupera contas de outros celulares." (`tu.profile.local`, `AccountScreen.tsx`), que contradiz o aviso logo abaixo ("Conta: telefone e senha servem para você entrar") e a própria tela da conta. Usar o mesmo `accountNotice` da tela quando `customerLogin` estiver ligado, e o título "Seus dados e privacidade" que a folha logada tem.
- **m7. D5 sem caminho.** "A loja só pode usá-la depois que o seu telefone for confirmado." Não existe como confirmar o telefone hoje. Dizer o fato sem pedir ação impossível: "Enquanto o telefone não for confirmado, a loja não envia novidades."
- **m8. Folha de excluir.**
  - "Manter minha conta" (texto terracota, a cor da marca) e "Excluir minha conta" (contorno de perigo) parecem da mesma família vermelha. A saída segura deveria ser a neutra e forte.
  - No rótulo todo em maiúsculas "PARA CONFIRMAR, DIGITE EXCLUIR", a palavra a digitar não se destaca: `<strong>` fora do estilo de rótulo, ou o rótulo em caixa normal.
- **m9. Cupom com mínimo.**
  - Quando a sacola alcança o piso e o cupom passa a valer, a região viva continua com "Cupom MINIMO50 não aplicado. Faltam R$ 18,00…" (C1 `afterPlus.shellLive`): o sucesso não é anunciado.
  - O cartão de `MIN_SUBTOTAL` usa o tachado e o "Não aplicado" da recusa definitiva. Para "falta pouco", um tom de progresso e um atalho "Ver itens" (a loja já tem `gapFillers`) venderiam mais.
- **m10. Tela de falha de pedaço.**
  - `role="alert"` embrulha os botões e o "Versão 1e567491aa6f · referência …", e o leitor lê tudo.
  - O título é `<p>`, não um título.
  - "Seu pedido e os dados já preenchidos continuam guardados… antes de reenviar qualquer pedido" assusta quem só tocou em "Ver sacola". Para pedaço que não seja do envio: "Sua sacola continua guardada."
- **m11. `#redefinir=`, bordas.** A seta "Voltar" chama `changeMode('login')`, que consome a ação (`PasswordLogin.tsx:57`): o token sai da memória, e como o fragmento já saiu da barra, a pessoa só volta reabrindo o link. Na tela de troca, Voltar deveria levar ao cardápio sem consumir (ou perguntar). Link truncado: ver M4.
- **m12. Ponto focal: funciona, mas metade da capa fica coberta.**
  - Com a capa 1200×630 recomendada, no celular o retângulo é 375×320, e só o **x** importa: K4, sem ponto, corta o prato da direita; K5, com x=85, mostra o prato.
  - A metade de baixo da capa fica sob o logo, o nome, os selos, o cartão do endereço e o véu escuro (K2): um prato no terço de baixo fica atrás do nome e dos selos, mesmo com o ponto marcado nele.
  - O seletor do painel (R2) deveria desenhar essa "área livre" do celular. Fica com o revisor da aba.
- **m13. Pré-existente, visto em todo fluxo pós-pedido.** Ao trocar de tela depois do pedido, a região viva da casca reinsere "Sanduiche Simples adicionado ao pedido. Total R$ 32,00." (M3, P3), e o leitor ouve de novo uma frase velha.

## 3. Texto (pt-BR)

| Onde | Frase | Juízo |
|---|---|---|
| Fechamento | "Aviso de privacidade · Dados usados para concluir o pedido." | ✔ |
| Excluir | "Isso não pode ser desfeito. Excluir a conta apaga seu cadastro, seus endereços salvos e os pontos do Clube — hoje você tem 240 pontos." | Excelente: o custo com número |
| Excluir, sucesso | "Sua conta foi excluída. Os dados deste aparelho também foram apagados." | Certa, mas ninguém vê (M1) |
| Excluir, 401 | "Não conseguimos confirmar a exclusão. Entre de novo: se a conta não abrir, ela já foi excluída." | Honesta ✔ |
| Esqueci | "Não tem e-mail na conta? Fale com a loja. Ela confere que a conta é sua e envia um link…" | ✔ |
| WhatsApp pronto | "Olá! Esqueci a senha da minha conta na loja online da Cantina da Esquina e não tenho e-mail cadastrado. Meu celular é (11) 91234-5678. Pode me enviar um link…" | ✔ muito bom |
| Redefinir | "Seus pontos, pedidos e endereços continuam na conta. Ao salvar, você entra neste aparelho e os outros aparelhos saem da conta." | ✔ |
| Link recusado | "…peça um novo à loja ou pelo e-mail." | Errada para quem veio da loja (M4) |
| Senha fácil (espelho) | "Essa senha é fácil de adivinhar. Evite sequências como 12345, caracteres repetidos e o seu telefone." | Ok; outra voz que a do servidor (m2) |
| Cupom, dono | "Faltam R$ 18,00 em itens para este cupom valer" | ✔ |
| Cupom, visitante | "Confira o código com a loja: ele pode ter vencido…" | Errada quando o piso é público (M6) |
| Novidades salvas | "Pronto. Você vai receber novidades desta loja." | Contradiz a D5 (M5) |
| Convite | "Proteja o acesso à sua conta / Adicione um e-mail para recuperar a senha se um dia esquecer. É opcional e só serve para isso." | Bom tom; "só serve para isso" não bate com "salvar cartões" (m4) |
| Falha de pedaço | "Não conseguimos abrir esta etapa / A loja pode ter sido atualizada agora há pouco, ou a conexão oscilou." | Boa; o resto da frase assusta fora do envio (m10) |

## 4. Leitor de tela, foco e contraste

**Certo**:
- folhas com `aria-modal`, título com `aria-labelledby`, foco no título ao abrir e de volta ao botão que abriu (V1);
- a chegada pelo link foca "Escolha uma nova senha";
- os erros novos são `role="alert"`;
- a recusa do cupom com o valor é anunciada uma vez (C1).

**Errado**: ver M1, M3, m1, m2, m9, m10 e m13.

**Contraste** (WCAG, medido no navegador com o tema "auto" assentado; passam AA para o tamanho e o peso usados):

| Elemento | Claro | Escuro |
|---|---|---|
| Aviso: títulos e negritos (14–15 px, 700) | 17,49 | 14,54 |
| Aviso: corpo e versão (15 px) | 5,97 | 6,90 |
| "Excluir minha conta" (botão da Privacidade) | 7,45 | 8,19 |
| Botão de perigo da folha de excluir | 7,45 | 8,19 |
| Texto da folha de excluir | 5,97 | 6,90 |
| Bloco "Não tem e-mail na conta?" (texto / botões) | 5,97 / 17,49 | 6,90 / 14,54 |
| Erro da entrada (`.shop-field__error`, novo) | 6,74 | 9,01 |
| Convite do e-mail (texto / "Agora não") | 5,97 / 17,49 | 6,90 / 14,54 |
| "Faltam R$ 18,00…" | 14,98 | 11,40 |
| Tela de falha (título / corpo) | 15,82 / 5,40 | 16,00 / 7,59 |

O botão primário do convite ("Adicionar e-mail") usa o mesmo par `--store-brand-strong`/`--store-brand-contrast` do "Entrar", que o gate da loja já mede. Não medi à parte.

**Alvos de toque**: nenhum controle novo com menos de 44 px nas folhas do aviso, de excluir e do Esqueci (`smallTargets` vazio). **Transbordo horizontal**: 0 em todas as telas.

## 5. Toasts

- No máximo **1** toast na tela em todos os cenários (`maxToasts`), e a fila agora deduplica (m21 da análise).
- O problema não é pilha: é o contrário. Os dois toasts que importam somem antes de serem vistos (M1), e um terceiro diz o contrário da tela (M5).
- Recomendação de estilo, alinhada à regra da casa: confirmações de ações dentro de uma folha (novidades, e-mail) vão no próprio bloco. Toast só quando a pessoa muda de tela (excluir, senha nova), e aí ele precisa sobreviver ao foco do título (M1).

## 6. O que esta revisão NÃO cobre

- **Leitores de tela reais** (VoiceOver/TalkBack): o juízo é por papel, inserção e foco no DOM.
- **iPhone físico, API real e Turnstile real**: os dublês seguem o contrato c1–c7 que o integrador conferiu. Com o Turnstile real, o CAPTCHA pode pedir um toque a mais nos fluxos de senha.
- **O painel** (aba Loja pública, redefinir acesso do lado do atendente, seletor do ponto focal): é do revisor da R2.
- **Cartão online e Pix** no fechamento com a conta: cobertos pelos gates do integrador, não por esta sonda.
- **Deploy no meio do Pix ou do cartão** (`CardPaymentForm` tem prefetch; `PixScreen`/`TrackingScreen` depois do envio estão atrás da trava): não roteirizei.

## 7. Índice das fotos (`r1-review-ux/`, cada uma `-claro.png` e `-escuro.png`)

- **Aviso:**
  - `V1-01-fechamento-cartao-do-aviso`, `V1-02-folha-do-aviso-topo`, `V1-03-folha-do-aviso-meio`, `V1-04-folha-do-aviso-fim`;
  - `V2-01-conta-sem-sessao`, `V2-02-entrar`, `V2-03-criar-conta`, `V2-04-folha-entrada-topo`, `V2-05-folha-entrada-fim`;
  - `V3-01-privacidade-visitante-topo`, `V3-02-privacidade-visitante-fim`;
  - `V4-01-aviso-sem-contato-topo`, `V4-02-aviso-sem-contato-fim`;
  - `V5-01-entrada-sms`, `V5-02-aviso-sms-fim`;
  - `V6-01-aviso-perfil-aparelho-topo`;
  - `V7-01-mesa-cartao-do-aviso`, `V7-02-mesa-folha-fim`.
- **Excluir e novidades:**
  - `E1-01-conta-logada`, `E1-02-privacidade-topo`, `E1-03-privacidade-meio`, `E1-04-privacidade-fim-botao-excluir`, `E1-05-folha-excluir-vazia`, `E1-06-folha-excluir-digitado`, `E1-07-logo-depois-de-excluir`, `E1-08-depois-de-excluir`, `E1-09-conta-depois-de-excluir`;
  - `E2-01-erro-pedido-em-andamento`, `E2-02-depois-de-manter`;
  - `E3-01-erro-401`;
  - `E4-01-marcou-novidades`, `E4-02-depois-de-salvar`.
- **Esqueci:** `F1-01-esqueci-topo`, `F1-02-esqueci-ajuda`, `F1-03-esqueci-enviado`, `F2-01-esqueci-fixo`, `F3-01-esqueci-sem-telefone`.
- **Redefinir:**
  - `R1-01-chegada-pelo-link`, `R1-02-preenchido`, `R1-03-depois-de-salvar`;
  - `R2-01-senha-telefone`, `R2-02-confirmacao-diferente`;
  - `R3-01-link-recusado`;
  - `R4-01-chegada-link-quebrado`, `R4-02-link-quebrado-ao-salvar`;
  - `R5-01-senha-trocada-login-falhou`.
- **Senha:** `P1-01-senha-sequencia`, `P1-02-senha-sequencia-erro`, `P1-03-senha-comum-servidor`, `P2-01-depois-do-cadastro`, `P3-01-depois-do-cadastro-no-fechamento`.
- **Convite do e-mail:**
  - `M1-01-acompanhamento-topo`, `M1-02-convite`, `M1-03-acesso-e-recuperacao` (pedido não confirmado: M2);
  - `M2-01-depois-de-agora-nao`;
  - `M3-01-acompanhamento-topo`, `M3-02-convite`, `M3-03-acesso-e-recuperacao`, `M3-04-formulario-email`, `M3-05-email-adicionado`.
- **Cupom:** `C1-01-sacola-faltam`, `C1-02-sacola-cupom-vale`, `C2-01-fechamento-faltam`, `C3-01-cupons-com-piso`, `C3-02-sacola-visitante-abaixo-do-piso`.
- **Capa:** `K1-01-capa-centro`, `K2-01-capa-ponto-embaixo`, `K4-01-capa-larga-centro`, `K5-01-capa-larga-ponto-direita`.
- **Deploy:**
  - `D-changed-01-antes-do-deploy`, `D-changed-03-depois`;
  - `D-slow-check-01-antes-do-deploy`, `D-slow-check-02-enquanto-confere`, `D-slow-check-03-depois`;
  - `D-broken-01-antes-do-deploy`, `D-broken-03-depois`, `D-broken-04-depois-de-recarregar`;
  - `D-checkout-01-preenchido-antes-do-deploy`, `D-checkout-02-depois-de-fazer-pedido`, `D-checkout-03-depois-de-recarregar`.

**Sonda reproduzível:** `r1-review-ux/r1-ux-probe.mjs [--scenario=<prefixo>]`, pelo PowerShell.

## 8. Recibo da rodada final

Rodada única, do zero, depois de todas as correções do roteiro: Chrome 154.0.8037.95, de 18:54:02Z a 18:58:03Z. As fotos e o `probe-report.json` são desta rodada, menos as fotos `R*`: elas foram regravadas, nos mesmos estados, pela rodada `--scenario=R` que acrescentou a checagem do token nos `fetch` da página (`probe-report-R.json`, `probe-run-R-tokens.log`, 5/5 PASS).

```
PS> $env:Path = 'C:\Users\Luiz\.mawall-toolchain\node-v22.23.3-win-x64;' + $env:Path
PS> node r1-ux-probe.mjs *> probe-run-final.log
…
Cenario K3-capa-ponto-invalido…
  PASS
Deploy changed…
  PASS outcome=cart reloads=1 ms=465
Deploy slow-check…
  PASS outcome=cart reloads=1 ms=2916
Deploy broken…
  PASS outcome=failure reloads=1 ms=384
Deploy checkout…
  PASS {"reloads":0,"assets404":["404 /assets/CaptchaDialog-Dcgbl7tQ.js","404 /assets/CaptchaDialog-Dcgbl7tQ.js?mawall_retry=1"],…
relatorio: …\r1-review-ux\probe-report.json
exit=0 15:58:03
```

**Os números que sustentam os achados**, lidos de `probe-report.json`. Nenhum cenário teve erro de execução nem violação de CSP.

| Cenário | Medida |
|---|---|
| 37 cenários | `status: PASS` (o roteiro chegou ao fim) |
| E1 | `toast: Sua conta foi excluída…` → `toast-gone … [foco h1 "Cantina da Esquina"]` (M1) |
| R1 | `toast: Senha nova salva…` → `F:h1 "Luiz Teste"` → `toast-gone` (M1) |
| R1–R5 (rodada `--scenario=R`, `probe-report-R.json`, `probe-run-R-tokens.log`) | `tokenLeaks=[]` (rede), `tokenInPageRequests=[]` (fetch da página, 4–11 por cenário), `tokenInUrlNow=false`; chamadas `reset`+`login` (R1, R5), `reset` (R3), nenhuma (R2, R4) |
| M1 × M3 | Depois de "Adicionar e-mail": `url=/p/quality-tracking-token` (pedido não confirmado) × folha "Acesso e recuperação" (confirmado) (M2) |
| E2 | Dois `role=alert` com "Você tem um pedido em andamento…" ainda vivos depois de "Manter minha conta" (M3) |
| E4 | `toasts: ["Pronto. Você vai receber novidades desta loja."]` com `marketingOptInUsable: false` (M5) |
| C3 | Cartão: "MINIMO50 · Não aplicado · Confira o código com a loja: ele pode ter vencido…" (M6) |
| D-checkout | `orders` 0 depois de "Fazer pedido"; `dialogs: [{type: "beforeunload"}]`; `orders` 1 depois de "Recarregar"; tela final `/p/quality-tracking-token` (M7). O `retry` da sonda falha porque o pedido já tinha saído (`MENU_TAP_FAILED:.shop-orderbar__btn`): é esperado |
| D-changed / D-slow-check / D-broken | sacola, 1 recarga, 465 ms, 1 linha / sacola, 1, 2.916 ms, 1 linha / falha, 1, 384 ms (sem laço) |
