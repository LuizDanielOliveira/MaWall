# Onda R0: revisão de UX do cupom (02/10/2026)

Revisor de UX, somente leitura. Nada no repositório foi alterado. Os scripts descartáveis, as fotos e os recibos estão em `auditoria/loja-app-v5/correcoes-20261002/ux-probe/`.

**Árvore medida:** `fix/loja-v5-r0` sobre `6a7196bd`, com as mudanças não commitadas da onda. O build `apps/menu/dist` (01:25) é mais novo que todas as fontes de `apps/menu`; conferi com `find -newer`, que não achou nada.

**Ambiente:** Node 22.23.3 portátil, rodado pelo PowerShell. É o mesmo ambiente do gate de navegador da loja: servidor de produção da loja (`serve.mjs`), Chromium, dublês de cardápio, cotação e pedido, e Turnstile dublado. Por cima, uma camada de conta de cliente mais rica que a do percurso de regressão:
- dois cupons de 1º pedido, como na loja "design": `BEMVINDO10` (30%) e `10DO10` (15%);
- conta já logada ao abrir;
- recusa no envio com motivo e sem motivo;
- `QUOTE_STALE`;
- rede caindo na recotação do login;
- cotações fora de ordem.

Cada foto foi tirada em 390×844 (DPR 2), **clara e escura, do mesmo estado**.

## Veredito

**O caso do dono está resolvido e provado.** Um aparelho novo, sem conta e sem pedido, escolhe o cupom pelo pop-up ou pela tela Cupons. A sacola mostra o desconto e o checkout exige a conta. Com cadastro ou com login, o pedido sai com:
- o token carregando `BEMVINDO10`;
- `confirmedCouponCode: "BEMVINDO10"`;
- desconto de R$ 9,60;
- total R$ 22,40, igual ao do botão "Fazer pedido".

Isso vale também quando:
- as duas cotações com a conta voltam fora de ordem;
- a aba recarrega na sacola;
- a rede cai na recotação do login e a pessoa toca em "Conferir cupom";
- o envio volta `QUOTE_STALE`.

Nenhum cenário mostrou desconto que o token enviado não carregava. Nenhum cenário perdeu o cupom calado.

**Sem bloqueador.** Ficam **4 achados maiores**, todos de acabamento e de comunicação, nenhum de dinheiro:
1. A saída "Remover cupom e fazer o pedido" sai espremida em 3 linhas e compete com o "Fazer pedido" do rodapé, que vira um botão morto.
2. Logo depois do login de quem já pediu, o total sobe de R$ 22,40 para R$ 32,00 no passo "Pagar", sem nada visível que explique.
3. Na tela Cupons:
   - o cabeçalho diz "Válidos na …" sobre uma lista toda indisponível;
   - o código que a lista já sabe que não vale vira "Código selecionado" + toast + "Conferir na sacola".
4. O foco cai no `<body>` em 4 caminhos do cupom, e a remoção na sacola não é anunciada.

O dono pediu "mt bem feito". Recomendo fechar os 4 maiores antes do merge. São mudanças em arquivos **fora** dos blocos congelados do pagamento (`CouponRefusalNotice.tsx`, `shop-coupon-refusal.css`, `CheckoutScreen.tsx` fora do `App.submit`, `CouponsScreen.tsx`, `CouponChip.tsx`, `strings-*.ts`), então **nenhuma pede re-pino**. Atenção ao teto de bytes (D7): quase tudo é CSS e frase.

## Como medi (comandos e saída)

**Sonda de UX**, rodada pelo PowerShell (`$env:Path = 'C:\Users\Luiz\.mawall-toolchain\node-v22.23.3-win-x64;' + $env:Path`):

```
PS> node coupon-ux-probe.mjs --scenario=A1
Cenario A1-novo-popup-cadastro…   PASS
PS> node coupon-ux-probe.mjs --scenario=A2 --scenario=A3 --scenario=B1 --scenario=B2
A2 PASS · A3 FAILED (erro do roteiro: aba Cupons pedida de dentro da sacola; corrigido e rodado de novo) · B1 PASS · B2 PASS
PS> node coupon-ux-probe.mjs --scenario=A3 --scenario=B3 --scenario=B4 --scenario=B5 --scenario=B6 --scenario=B7 --scenario=B8
A3 PASS · B3 PASS · B4 PASS · B5 PASS · B6 PASS · B7 PASS · B8 FAILED (erro do roteiro: faltou escolher o troco; corrigido)
PS> node coupon-ux-probe.mjs --scenario=A4 --scenario=B3b --scenario=B8
A4 PASS · B3b PASS · B8 PASS
PS> node coupon-ux-probe.mjs --scenario=B9 --scenario=A4
A4 PASS · B9 PASS
PS> node coupon-ux-probe.mjs --scenario=A3b
A3b PASS
```

**Resultado:** 15 cenários, 15 PASS no veredito funcional (livro do dublê + tela). Os dois FAILED intermediários foram erros do **meu** roteiro, não da loja. Recibos: `ux-probe/probe-report-*.json`, com tela, livro de cotações e envios, região viva, foco e contraste por cenário.

**Percurso de regressão oficial**, rodado de novo por mim no mesmo build:

```
PS> node scripts/check-menu-coupon-journey.mjs --report=…/ux-probe/journey-rerun.json
welcome-register-new PASS · welcome-delivery-register-new PASS · welcome-reload-register-new PASS ·
coupons-login-new PASS · coupons-login-returning PASS · welcome-login-returning-submit PASS · welcome-login-legacy-422 PASS
menu-coupon-journey: PASS (7 caso(s))
```

## 1. O caso do dono, ponta a ponta

| Cenário | O que a pessoa fez | O que saiu no envio (livro do dublê) | Tela |
|---|---|---|---|
| **A1** aparelho novo, pop-up, **cadastro** | "Usar este cupom" → item → sacola (R$ 22,40) → Continuar → conta exigida → "Criar uma conta" → Pagar → Revisar → Fazer pedido | 1 envio, token `+coupon:BEMVINDO10`, `confirmedCouponCode` = `BEMVINDO10`, desconto 960, total 2240 | Sacola "BEMVINDO10 aplicado · Desconto de R$ 9,60"; revisão com chip −R$ 9,60; botão "Fazer pedido · R$ 22,40"; confirmação R$ 22,40 |
| **A2** aparelho novo, tela Cupons, **login** (conta sem pedido) | "Agora não" → item → Cupons → Aplicar BEMVINDO10 → sacola → conta → Entrar | igual ao A1 | idem |
| **A3** corrida depois do cadastro | As 2 cotações com a conta voltam fora de ordem: a 1ª pedida responde por último (900/150 ms) | As 2 levaram o código; envio com o cupom; total 2240 | O rodapé foi de "Continuar · R$ 32,00" (conferindo) a "R$ 22,40" e não voltou |
| **A3b** corrida anônima | Cotação sem cupom (abrir a sacola) ainda no ar quando a pessoa aplica o cupom na sacola | A resposta velha chegou no meio; o envio saiu com o cupom | Desconto mantido |
| **A4** aba recarrega na sacola | Sacola com desconto → reload | Envio com o cupom, total 2240 | Volta como "Selecionado · Conferindo o cupom BEMVINDO10…" e vira "aplicado". Nenhum "Não conseguimos conferir" piscou |
| **B6** conta sem pedido já logada | Cupons mostra "Aplicar" nos dois → aplica → pedido | Com o cupom, total 2240 | Lista sem cartão apagado |
| **B8** rede cai depois do cadastro | As 2 cotações com a conta dão 503 | **Nada saiu** até a pessoa conferir. Depois disso, o envio saiu com o cupom | Revisão: "Não conseguimos conferir o cupom BEMVINDO10 agora." + "Conferir cupom"; rodapé "Conferir cupom" |
| **B9** envio volta 422 `QUOTE_STALE` | Fazer pedido | 1º envio 422 sem pedido; recotou **com** o cupom; 2º envio com o cupom, outra chave de idempotência | Aviso "Conferimos o cupom de novo…" |

**O cliente que já pediu** (contrato §4):

| Cenário | Resultado |
|---|---|
| **B1** conta logada abre Cupons | Os dois cupons ficam sob "Indisponíveis para sua conta", apagados, com "Só no 1º pedido — sua conta já tem pedido aqui" e **sem "Aplicar"**. Os únicos botões são "Ver condições do cupom …". Achado M3 no cabeçalho e no código digitado |
| **B2** conta logada digita BEMVINDO10 na sacola | Cartão âmbar "~~BEMVINDO10~~ Não aplicado · Só no 1º pedido — sua conta já tem pedido aqui · Remover". Nunca "aplicado". A região viva anuncia uma vez: "Cupom BEMVINDO10 não aplicado. Só no 1º pedido — …". Achado M4 no foco |
| **B3** visitante aplica (sacola R$ 22,40) → login numa conta que já pediu | A recusa com motivo aparece **antes** de "Fazer pedido", no passo Revisar. "Fazer pedido · R$ 32,00" **não envia**: abre a saída ao lado do cupom com o foco nela. A saída pede pelo total cheio: 1 envio, sem cupom, 3200. Achados M1 e M2 |
| **B4** cotação aplica, envio volta 422 `FIRST_ORDER_ONLY` | Esta é a conta por senha cujo **telefone** já pediu. A saída aparece ao lado do cupom, com o foco e o motivo. O 2º envio sai sem cupom, com outra chave, a 3200 |
| **B5** 422 sem `couponReason` | Frase genérica + saída. O 2º envio sai sem cupom |
| **B7** limite por cliente | "Você já usou este cupom o máximo de vezes", apagado e sem Aplicar. O outro cupom continua com Aplicar |

**Toasts:** no máximo **1** na tela em todos os 15 cenários (`maxToasts`), nunca empilhados. A recusa nunca vira toast: mora no cartão e na região viva da casca, uma vez por transição.

## 2. Achados

### Bloqueador
Nenhum.

### Maior

**M1. A saída do envio recusado sai espremida e compete com o rodapé.**
Fotos: `B3-04-fazer-pedido-saida-*`, `B4-02-422-saida-*`, `B5-01-422-generico-*`, `B3b-01-segundo-toque-*`.

- **O botão.** "Remover cupom e fazer o pedido · R$ 32,00" mora **dentro** de `.shop-coupon-refusal__body`. Essa é a coluna do meio da grade `2.25rem | 1fr | auto` (`CouponRefusalNotice.tsx:30`). Em 390 px ele fica com ~155 px de largura e quebra em 3 linhas, com "· R$ 32,00" órfão no começo da 3ª.
  - O "Remover" sublinhado fica centralizado na vertical à direita (`shop-coupon-refusal.css:67`, `align-self: center`). Ele flutua no meio do cartão conforme o texto cresce.
  - No 422 genérico (B5), o motivo vai a 5 linhas.
- **O rodapé.** Continua com "Fazer pedido · R$ 32,00" em botão primário igual, logo abaixo. Medi o segundo toque nele com a saída aberta (B3b, `secondTap`): nenhum envio, nenhum anúncio novo. O foco só pula de volta para a saída. Para quem enxerga, é um botão que não faz nada. Três ações de "remover/pedir" na mesma tela.
- **Correção:**
  1. Em `CouponRefusalNotice`, renderizar `children` como **filho direto** do cartão, numa linha própria. Por exemplo, `<div className="shop-coupon-refusal__actions">` com `grid-column: 1 / -1`, ou `2 / -1` para alinhar com o texto.
  2. Pôr `.shop-coupon-refusal__remove` na 1ª linha (`grid-row: 1; grid-column: 3; align-self: start`), alinhado ao código.
  3. Desenhar a saída com a mesma anatomia do botão do rodapé: `<span>Remover cupom e fazer o pedido</span><strong className="shop-price">R$ 32,00</strong>` em `display:flex; justify-content:space-between`. Isso exige dividir `tco.removeAndOrder` em rótulo + preço.
  4. Enquanto `couponFailure` estiver aberta, o rodapé espelha a mesma ação, em vez de "Fazer pedido" morto: rótulo "Fazer pedido sem o cupom · R$ 32,00" e `onClick = removeFailedCoupon(!isCardOnline)`.
     - O mesmo vale para a recusa já conhecida antes do envio (`couponSelection.kind === "refused"` no passo Revisar). Um toque com o consentimento escrito no próprio botão poupa o passo extra.
     - O contrato exige a saída **ao lado** do cupom no 422; ela fica. Só o rodapé deixa de contradizê-la.

**M2. Depois do login de quem já pediu, o total muda no passo "Pagar" sem explicação visível.**
Foto: `B3-02-pos-login-pagar-claro.png`.

- A sacola mostrava R$ 22,40. Depois de "Entrar", a pessoa cai em "Etapa 2 de 3 · Pagar" com "Continuar · R$ 32,00" e nenhuma palavra na tela.
- O motivo só aparece no passo 3. O bloco do cupom tem `hidden={… currentStep !== 2}` (`CheckoutScreen.tsx:1673`; `couponBlockShown`, `:564`).
- A região viva anuncia, mas o leitor de tela é a minoria. Para o dono, é o "preço que mudou sozinho" de novo.
- **Correção:** mostrar o cartão do cupom (ou uma linha compacta dele) também no passo "Pagar" quando `couponSelection.kind` for `refused` ou `pending`. Por exemplo, `hidden={cardPage || (steps && currentStep !== 2 && couponSelection.kind !== "refused" && couponSelection.kind !== "pending")}`, com `couponBlockShown` alinhado. Alternativa mais leve: uma faixa de uma linha acima do rodapé, "Cupom BEMVINDO10 não vale para esta conta · Ver", que leva ao passo 3.

**M3. A tela Cupons ainda contradiz a si mesma para a conta que já pediu.**
Fotos: `B1-01-cupons-conta-antiga-*`, `B1-02-cupons-digitado-sacola-vazia-*`.

- **(a) O cabeçalho.** Continua "Cupons / **Válidos** na Cantina da Esquina" (`tco.branch`, `CouponsScreen.tsx:121`) sobre uma tela cujo único grupo é "Indisponíveis para sua conta". Era exatamente a queixa do dono ("lista os dois como Válidos"). Não há linha dizendo que nenhum cupom vale agora para esta conta.
- **(b) O código digitado.** No campo "Tem um código?", com a sacola vazia, `BEMVINDO10` (que a própria lista marca `FIRST_ORDER_USED`) vira:
  - "Código selecionado. Vamos conferir na sacola." **duas vezes**: o `<p role=status>` e um toast com o mesmo texto (`CouponsScreen.tsx:63`), o que também é anúncio duplo;
  - mais o botão "Conferir na sacola".
  - Logo abaixo, o cartão do mesmo cupom diz que ele não vale. A sacola, depois, recusa (`B1-03`).
- **Correção:**
  - (a) Trocar `branch` por algo neutro ("Cupons da {nome}" / "Na {nome}"). Com conta e `usable.length === 0 && spent.length > 0`, mostrar uma linha de estado vazio antes do grupo: "Nenhum cupom disponível para sua conta agora."
  - (b) Em `apply` (`:57`), antes de `shell.setCouponCode(next)`:
    - buscar `coupons?.find(c => c.code === next)`;
    - se `couponIneligibility(c)` não for nulo, **não** selecionar e mostrar o `CouponRefusalNotice` (ou a linha de motivo) com `ta.coupon.first`/`limit`, sem toast;
    - em todo caso, manter **um** canal só: a frase em linha **ou** o toast, nunca os dois.

**M4. O foco cai no `<body>` em 4 caminhos do cupom, e a remoção na sacola é muda.**
Logs `ux.log` em B2, B8 e B9.

| Caminho | Onde o foco foi parar |
|---|---|
| Sacola: "Aplicar" com recusa (B2) | O formulário desmonta e o foco vai para `body`. O leitor volta ao topo da página |
| Sacola: "Remover" no cartão recusado (B2) | `body`. A região viva continua com a frase **antiga** da recusa; "Cupom removido." não é dito |
| Checkout: "Conferir cupom" que dá certo (B8) | `body` (o botão de conferir desmonta). O sucesso também não é anunciado |
| Checkout: 422 `QUOTE_STALE` (B9) | `body` depois que o overlay fecha |

- No checkout, a saída do 422 (foco nela) e o "Remover" do cartão (foco no "Fazer pedido" + "Cupom removido. Confira o novo total, R$ 32,00, e toque em Fazer pedido.") estão **certos**, e são o modelo.
- **Correção:**
  - Em `CouponChip` (`submit` `:38`, `remove` `:48`), guardar um ref. Quando a seleção virar `refused`, focar o "Remover" do cartão (prop `focusOnMount` no `CouponRefusalNotice`, ou o cartão com `tabIndex={-1}`).
  - Depois de remover, focar "Adicionar cupom" (`.shop-co__couponopen`) e anunciar `tco.removed` pela região viva da casca.
  - No checkout, depois de `recheckCoupon()` com sucesso, focar o "×" do chip ou o "Fazer pedido".
  - Depois do `QUOTE_STALE`, focar o aviso (`tabIndex={-1}`) ou o "Fazer pedido" quando ele reabilitar.

### Menor

- **m1. Toast depois do cadastro.** "Conta criada. Use seu telefone e sua senha para entrar." (`PasswordLogin.tsx:48`) aparece quando a pessoa **já está logada** e de volta ao checkout, cortado em "Use seu telefone e sua…" (`A1-04`).
  - A frase está fora do dicionário.
  - É o lugar exato para tranquilizar sobre o medo do dono. Sugestão: "Conta criada. Seu cupom BEMVINDO10 continua no pedido." quando há cupom escolhido; senão, "Conta criada. Você já está conectado."
- **m2. Porta da conta sem menção ao cupom.** A tela diz "Sua sacola continua aqui." e não fala do cupom (`A1-03`). Com cupom de 1º pedido escolhido:
  - acrescentar "e o cupom BEMVINDO10";
  - dar mais peso a "Criar uma conta", hoje um link fraco abaixo de "Entrar", já que quem tem cupom de 1º pedido é quase sempre cliente novo.
- **m3. Frase do alerta da saída.** O texto só para leitor de tela termina em `t.errors.couponUnavailableHint` = "Remova o cupom e envie de novo. Nada foi cobrado." (`CheckoutScreen.tsx:1720`, `strings.ts:976`).
  - Na recusa já conhecida, nada foi enviado ("envie de novo" é falso).
  - O motivo é lido duas vezes: o `__why` visível e o alerta.
  - Usar uma frase própria do cupom, por exemplo "Toque em Remover cupom e fazer o pedido para pedir sem desconto.", e não repetir o motivo.
- **m4. `QUOTE_STALE`.** `ta.coupon.stale` diz "**Conferimos** o cupom de novo…" enquanto a reconferência ainda está no ar, com o rodapé desabilitado (`B9-01`). E o aviso nasce acima do título "Cupom de desconto".
  - Usar "Estamos conferindo o cupom de novo…" e trocar para "Conferido. Confira o total…" quando a cotação chega.
  - Ou mostrar o estado pelo próprio cartão "Conferindo".
- **m5. Rede caiu (B8).** Há dois "Conferir cupom" na mesma tela: um no cartão (secundário) e outro no rodapé (primário). O rodapé basta. O sucesso não é anunciado (ver M4).
- **m6. Pop-up de boas-vindas para conta logada que já pediu.** O pop-up abre igual (`B1-00`): "Presente de boas-vindas · 30%".
  - É raro: só quando a sessão existe antes do 1º cardápio do aparelho, ou depois dos 30 dias de memória.
  - Mas promete o que o servidor já sabe que não vale. Com conta, consultar a elegibilidade do código do pop-up (a lista com Bearer já existe) e não abrir quando for `FIRST_ORDER_USED`/`LIMIT_REACHED`.
- **m7. `MIN_SUBTOTAL`.** "Falta valor em itens para este cupom valer" não diz quanto. Quando o cupom está na lista pública, `minSubtotalCents` é conhecido: "Este cupom vale a partir de R$ 40,00 em itens; faltam R$ 8,00."
- **m8. Cartão apagado.**
  - A linha "1º pedido" fica redundante logo acima de "Só no 1º pedido — sua conta já tem pedido aqui". Esconder o resumo quando há motivo.
  - A face "30% OFF" em `grayscale + opacity .55` fica com contraste baixo (branco sobre cinza claro no tema claro). É informação repetida no título, então é aceitável. Mesmo assim, um cinza sólido com texto escuro leria melhor.
  - Os textos medidos passam: motivo 16,72 claro / 15,22 escuro; subtítulo 5,40 / 7,59; título apagado 5,71 / 7,22.
- **m9. Estado derivado falso por um render.** Logo depois do login, o cartão "conferindo" nasce com "**Não conseguimos conferir** o cupom BEMVINDO10 agora." e só no render seguinte vira "Conferindo…". O log mostra a ordem inserido → trocado em A1, A3, B3, B4 e B5.
  - O motivo: `couponChecking` (`App.tsx:2454`) só conta cotações já disparadas, e o efeito de retirada roda depois do render.
  - Hoje isso fica no bloco escondido do passo 2, invisível e mudo. Basta o M2 tornar o cartão visível nesse passo para virar um piscar de "falha" na cara da pessoa.
  - Tratar `pending` sem cotação **e sem falha registrada** como "conferindo"; só mostrar "Não conseguimos…" depois de uma cotação que falhou.
- **m10. O cupom sai calado em dois casos de borda.**
  - A loja desligou o cupom (`App.tsx`, `if (!loadedStore.capabilities.coupon) setCouponCode("")`).
  - O prazo de 6 h do `sessionStorage` venceu.
  - A mesa já anuncia a retirada; estes dois poderiam dizer, uma vez, "O cupom BEMVINDO10 não está mais disponível nesta loja."
- **m11. Tom do "Selecionado/Conferindo".** Ele usa o rosa/terracota da marca (`A4-01`, `B8-02`), que lido ao lado do âmbar da recusa parece erro. O contraste está ok (selo 5,91 claro / 6,28 escuro). Um neutro (borda `--store-border-strong`, selo cinza) diria melhor "esperando".
- **m12. Fora do escopo do cupom, mas em toda foto do fluxo do dono.**
  - Numeração dos blocos: "**3** Pagamento" em "Etapa 2 de 3"; "**4** Seus dados e resumo" em "Etapa 3 de 3".
  - O foco vai para `body` ao fechar o pop-up de boas-vindas.

### Decisão pendente (não é defeito desta onda)
**B4: conta por senha cujo telefone já pediu.** A tela mostra "aplicado" até o envio, que recusa com o motivo e a saída. É a decisão de privacidade do agente da API (r0-gate §10.3), e a saída funciona.

Mitigação de UX sem oráculo: na revisão, com cupom de 1º pedido aplicado, uma linha neutra "Cupom de 1º pedido: conferimos o telefone ao fazer o pedido." Assim, a recusa no envio não chega de surpresa.

## 3. Texto (pt-BR)

| Onde | Frase | Juízo |
|---|---|---|
| Motivo, conta já pediu | "Só no 1º pedido — sua conta já tem pedido aqui" | Específica, sem culpa, curta. ✔ |
| Motivo, limite | "Você já usou este cupom o máximo de vezes" | ✔ |
| Motivo, mínimo | "Falta valor em itens para este cupom valer" | Vaga (m7) |
| Genérica (anônimo, 422 sem motivo) | "Confira o código com a loja: ele pode ter vencido, ter acabado ou não valer para este pedido." | Ok para digitação; no 422 logo depois de aplicar, "confira com a loja" empurra a pessoa para fora. Sugestão: "Este cupom deixou de valer para este pedido (pode ter acabado agora)." |
| Etiqueta | "Não aplicado" (âmbar) / "Selecionado" | ✔ / ver m11 |
| Saída | "Remover cupom e fazer o pedido · R$ 32,00" | O texto está certo; o desenho, não (M1) |
| Tela Cupons | "Válidos na …" / "Indisponíveis para sua conta" | Contraditório (M3) |
| Toast do cadastro | "Conta criada. Use seu telefone e sua senha para entrar." | Errado no contexto (m1) |
| Pop-up | "Cupom selecionado. O desconto será conferido no fechamento." | ✔ honesta |

## 4. Leitor de tela e foco

**Anúncios:**
- A recusa é dita **uma vez por transição**, pela região viva da casca. Ela não se repete a cada recotação que confirma a mesma recusa; conferi em B2 e B3.
- A saída do envio usa `role=alert` e o foco vai para ela (B3, B4, B5). ✔
- O "Remover" do cartão no checkout anuncia o novo total e leva o foco ao "Fazer pedido". ✔

**Problemas** (detalhes em M3, M4 e m3):
- foco perdido em 4 caminhos;
- remoção muda na sacola;
- anúncio duplo na tela Cupons;
- motivo lido duas vezes no cartão da saída.

**Contraste** (WCAG, medido no navegador; passam AA para o tamanho e o peso usados):

| Elemento | Claro | Escuro |
|---|---|---|
| Selo "Não aplicado" | 4,72 | 6,81 |
| Motivo | 14,98 | 11,40 |
| Selo "Selecionado" | 5,91 | 6,28 |

## 5. O que esta revisão NÃO cobre
- **Cartão online:** a saída vira "Remover cupom e conferir o pagamento · R$ X". O dublê desta sonda é retirada em dinheiro.
- **Entrega:** coberta pelo percurso oficial (`welcome-delivery-register-new`, PASS na minha rodada), não pela sonda.
- **Leitores de tela reais** (VoiceOver/TalkBack): o juízo é por papel, inserção e foco no DOM.
- **iPhone físico e API real:** os dublês seguem o contrato fixado em 02/10.
- **OTP**, que está desligado no fixture.

## 6. Índice das fotos (`ux-probe/`, cada uma `-claro.png` e `-escuro.png`)
- **A1:** `A1-01-popup-boas-vindas`, `A1-02-sacola-desconto`, `A1-03-conta-exigida`, `A1-04-pos-cadastro`, `A1-05-revisao`, `A1-06-confirmacao`.
- **A2:** `A2-01-cupons-anonimo`, `A2-02-sacola-desconto`, `A2-03-pos-login`, `A2-04-revisao`, `A2-05-confirmacao`.
- **A3:** `A3-01-sacola-apos-corrida`, `A3-02-pos-cadastro-corrida`, `A3-03-revisao`, `A3-04-confirmacao`.
- **A3b:** `A3b-01-sacola-depois-da-resposta-velha`.
- **A4:** `A4-01-sacola-recarregada-conferindo`, `A4-02-sacola-recarregada-aplicado`, `A4-03-confirmacao`.
- **B1:** `B1-00-popup-para-conta-antiga`, `B1-01-cupons-conta-antiga`, `B1-02-cupons-digitado-sacola-vazia`, `B1-03-sacola-depois-do-digitado`.
- **B2:** `B2-01-sacola-recusa-digitado`, `B2-02-sacola-apos-remover`.
- **B3:** `B3-01-sacola-desconto-anonimo`, `B3-02-pos-login-pagar`, `B3-03-revisao-recusa`, `B3-04-fazer-pedido-saida`, `B3-05-confirmacao-sem-cupom`.
- **B3b:** `B3b-01-segundo-toque`, `B3b-02-depois-do-remover-do-cartao`.
- **B4:** `B4-01-revisao-aplicado`, `B4-02-422-saida`, `B4-03-confirmacao-sem-cupom`.
- **B5:** `B5-01-422-generico`, `B5-02-confirmacao-sem-cupom`.
- **B6:** `B6-01-cupons-conta-nova`, `B6-02-sacola-desconto`, `B6-03-revisao`, `B6-04-confirmacao`.
- **B7:** `B7-01-cupons-limite`.
- **B8:** `B8-01-pos-cadastro-rede-caiu`, `B8-02-revisao-sem-veredito`, `B8-03-depois-de-conferir`, `B8-04-confirmacao`.
- **B9:** `B9-01-stale-logo-apos`, `B9-02-stale-reconferido`.

**Sonda reproduzível:** `ux-probe/coupon-ux-probe.mjs`. Ela importa os ambientes do gate (`check-menu-browser-quality.mjs`, `check-web-browser-quality.mjs`) e o `serve.mjs`, sem alterar nada. Rodar com `node coupon-ux-probe.mjs [--scenario=<prefixo>]` pelo PowerShell.
