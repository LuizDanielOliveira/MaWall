# R5: revisão de UX (03/10/2026)

**Veredito: APROVA COM CORREÇÕES.** A1 a A5 e a reabertura do cartão salvo estão fechados como pedido. Medi no build real, a 360 e 390 px, nos temas claro e escuro: nenhuma mensagem passa de 2 linhas, os botões têm folga, nada rola para o lado nas telas que a R5 consertou, e o "Tentar novamente" do Clube aparece bem no escuro.

Mas a mesma sonda, rodada a 200% e a 360 px com cartão, achou **2 maiores** que a guarda da R5 não cobre. Os dois são da mesma classe dos achados que deixaram o fechamento vermelho:

- **M1:** a tela Cupons a 200% rola para o lado a 360 px e corta o botão "Aplicar" a 390 px. O ajuste do A4 piorou o código do cupom, que agora sai uma letra por linha.
- **M2:** no checkout com cartão novo, a linha "Cartão pronto para confirmar" tem 3 linhas a 360 px. Já está em produção, e a sonda do próprio gate acusa o defeito.

Os dois se consertam com CSS e uma frase, sem JS a mais (a frase fica mais curta). Recomendo consertar os dois nesta onda e pôr os casos na guarda. Os menores podem ficar para depois.

Revisor de UX, só leitura. Escrevi só este arquivo e a pasta [r5-review-ux/](r5-review-ux/), com 112 capturas, os JSON da sonda e o script `sonda-ux.mjs`. Não fiz commit, `pnpm install` nem escrita em produção.

## 1. Como medi

- **Artefato:** `apps/menu/dist` da árvore da R5. O build é das 22:26 −0300 (`builtAt` 01:26:12Z) e é mais novo que todos os fontes. A sonda serve uma cópia do artefato com o `serve.mjs` da loja.
- **O "antes":** a cópia imutável de `c5dbbc63` da galeria (`scratchpad/galeria-candidate-c5dbbc63/dist`), medida com a mesma sonda (arquivos `antes-*`).
- **Motor:** é o do gate da loja, importado de `check-menu-browser-quality.mjs`. Usa os mesmos estados de `MESSAGE_STATES`, os mesmos dublês (API, conta e Mercado Pago), `messageLinesProbe` e o texto a 200% do PUB-03.
- **O que a sonda acrescenta:** largura da página contra a área útil, texto vazando da caixa, folga do texto até a borda, tamanho do alvo e contraste WCAG.
- **Ambiente:** Edge 154 sem tela, por PowerShell. Segurei a trava `r3-browser.lock` das 23:23:39 às 23:33:00 −0300 e depois a devolvi. Não sobrou nenhum processo do navegador.
- **Cobertura:**
  - O gate mede os avisos (fora "Saiu para entrega") só a 360 claro e 390 escuro. Eu medi as outras duas combinações: 11 avisos × 2.
  - Conta, Cupons e cartão salvo nos 4 cenários.
  - Texto a 200% em 360 claro e 390 escuro (o checkout nos 4).
  - O selo de pago.

## 2. A1–A5 e o cartão salvo: o que está fechado

| Item | Veredito | Medida (build R5) |
|---|---|---|
| **A1** aviso do acompanhamento | **Fechado** | 11 avisos a 360 escuro e 390 claro: 2 linhas cada (título + 1 linha), 0 violação, o X com 44×44 px. O contraste do texto é 17,2:1 no claro e 13,1:1 no escuro. Somados aos recibos do fixer (360 claro e 390 escuro), são 4/4 combinações. A 200%: nada rola para o lado e nenhum texto vaza; o aviso ocupa 257–350 px do topo, com o X de 88 px, e some sozinho em 6 s |
| **A2** checkout de página única, 200%, cartão | **Fechado** (ver m4) | Antes: 409 px em 345 e 375 de área útil. Depois: 345/345 e 375/375 nos 4 cenários. A 100% e 360 px, a linha do item continua numa linha só (292×44) |
| **A3** "Tentar novamente" do Clube | **Fechado** | 158×45 px, texto a 17 px da borda. Contraste do texto: 17,5:1 no claro e 14,5:1 no escuro; borda contra a página: 15,8:1 e 16:1. A 200%: 281–311×132, sem vazar. No escuro deixou de ser a caixa clara invisível (compare `galeria-final/fotos/extra-account-club-failed-390-dark.png` com `conta-clube-fora-390-escuro.png`) |
| **A4** código do cupom | **Fechado a 100%** (ver M1) | De 4 para 8 px de folga nos 4 cenários, alvo de 44 px |
| **A5** linhas da Conta | **Fechado** pela leitura escrita na sonda | 16 px até a borda do cartão. Na tela não parece espremido. A regra para linhas de lista ainda é decisão do dono (item 8 do fechamento) |
| **Cartão salvo, reabrir** | **Fechado** | No build real, ao voltar da página do CVV sem conferir, a linha diz **"Confirmar"** e o rodapé não oferece pagar ("Adicionar cartão"). Ao conferir, volta "Trocar" e o rodapé diz "Pagar com cartão" (4 cenários + 200%). Antes, a linha dizia "Trocar" nos dois estados. A 200%, a página do checkout rolava para o lado (409/345) e agora não rola. **Limite:** no navegador cheguei a esse estado pela primeira escolha do cartão, que é o mesmo estado (`confirmed=false`, página fechada). O caminho do 402 → "Corrigir dados" fica provado pelo teste de comportamento com os componentes reais. O dublê do SDK do gate não gera token para cartão salvo |
| 1j / 1y (extras) | **Fechados a 100%** | O chip "2 · Pagamento" fica numa linha. O selo de pago fica abaixo do título a 390 (180×33) |

Os textos novos estão claros e gentis: "A caminho do seu endereço.", "Bom apetite!", "Sem resposta da loja" e "Veja abaixo o que fazer.". Nenhum deles afirma algo sobre dinheiro que o cartão do desfecho logo abaixo não diga.

## 3. Achados

### M1 (maior) — Cupons a 200%: rola para o lado e corta o "Aplicar"; o código sai uma letra por linha

- **A 360 px:** a página tem 370 px numa área útil de 345. O culpado é o `<button>` "Aplicar" do cartão do cupom, em [310, 450] px.
- **A 390 px:** a página não rola, mas o cartão corta o "Aplicar" e só a letra "A" aparece.
- **O código "PUBLIC15":** vira uma coluna de uma letra por linha, com 88×332 px. Antes da R5 eram duas letras por linha, com 88×206. A folga maior do A4 estreitou ainda mais a coluna.
- **Origem:** a fileira `.shop-coupons__actions` não quebra, e isso já existia em `c5dbbc63` (também 370/345). A guarda `cupons-codigo` só mede a 100%.
- **Capturas:** `cupons-codigo-360-claro-200.png`, `cupons-codigo-390-escuro-200.png` e `antes-cupons-codigo-360-claro-200.png`.
- **Conserto (CSS, zero JS):**
  - `flex-wrap: wrap` em `.shop-coupons__actions`;
  - o botão do código não encolhe abaixo do conteúdo (`flex: none; max-width: 100%`), e o `code` usa `overflow-wrap: normal`;
  - na guarda, `cupons-codigo` com `textScale: 2` e `noHorizontalScroll`.

### M2 (maior) — "Cartão pronto para confirmar" tem 3 linhas a 360 px (cartão novo, no ar)

- **O defeito:** depois de "Confirmar dados do cartão", a linha `.shop-cardpay__confirmed` (que tem `role="status"`) mostra o título em 2 linhas e o titular embaixo. A `messageLinesProbe` do gate acusa: "mensagem com 3 linhas (maximo 2)".
- **Origem:** o mesmo resultado aparece no artefato `c5dbbc63`, ou seja, é o que está em produção. Ninguém viu porque os percursos de cartão rodam a 390 px e o estado `checkout-200-cartao` roda a 200%, onde a regra não vale.
- **O texto também confunde:** a pessoa acabou de confirmar, e a linha diz "pronto **para confirmar**".
- **Captura:** `checkout-100-cartao-360-claro-cartao.png`.
- **Conserto:**
  - Trocar `card-strings.ts:33` (`ready`) para **"Cartão pronto"**. Cabe numa linha a 360 px e encurta o JS. O arquivo não está congelado, mas é texto do cartão: precisa de uma olhada rápida da revisão de pagamento.
  - Atualizar `checkout-experience.behavior.test.ts:232`.
  - Na guarda, um estado do cartão confirmado a 100% e 360 px.
  - Opcional: cortar o nome do titular com reticências numa linha, porque um nome longo também quebra.

### Menores

- **m1. O cartão salvo pede a mesma coisa com dois verbos.** A linha diz "Confirmar", e o rodapé grande diz "Adicionar cartão" para um cartão que já está salvo. Sugestão: o rodapé diz "Confirmar cartão" quando há cartão salvo escolhido e ainda não conferido. Isso mexe em `CheckoutScreen` (arquivo de pagamento), então precisa da revisão de pagamento, ou fica para o dono decidir. O "Confirmar" sozinho também não diz o quê ao leitor de tela: um `aria-label` "Confirmar o cartão Visa final 4821" resolve.
- **m2. A 360 px, o "Confirmar" do cartão salvo desce para uma segunda linha.** A linha passa de 74 para 130 px e pula de altura quando vira "Trocar", que cabe ao lado (`cartao-salvo-360-claro-linha-confirmar.png`). A causa é a base de `8rem` do bloco do texto: `.shop-cardpay--v5 .shop-cardpay__confirmed > div { flex: 1 1 6rem }` mantém tudo numa linha (CSS). A 200%, o "Confirmar" passa 4 px da própria caixa, mas não encosta na borda do cartão.
- **m3. O selo "Pagamento aprovado" a 200% quebra no meio das palavras.** Sai "Pagame / nto / aprovad / o" (`selo-pago-390-escuro-200.png`). Já era assim antes (a 390 era pior: 115 px de largura, contra 195 agora). O comentário da R5 promete quebra "por dentro", mas ela corta sílabas. Conserto: `overflow-wrap: normal` no selo, para quebrar entre as palavras, ou tirar o recuo `margin-left` quando o selo desce de linha.
- **m4. O resumo do checkout a 200% parte valores no meio.** Aparecem "R$ 32,0 / 0", "R$ 0 / ,00" e "Tot / al" (`checkout-200-cartao-390-escuro-200-resumo.png`). Já era assim antes, fora da linha que o A2 consertou. Depois do A2, o "1×" também fica sozinho numa linha acima do nome. Conserto: `white-space: nowrap` nos valores das linhas de total, e uma base menor no nome do item (por exemplo `4rem`).
- **m5. O Clube fora do ar diz a mesma coisa três vezes.** O cartão diz "Não conseguimos consultar o Clube agora.", o alerta diz "Não foi possível consultar seu Clube. Tente novamente." e o botão diz "Tentar novamente". O alerta pode sair, porque o cartão já explica e o botão já diz a saída. Isso encurta o JS, mas exige ajustar o `expectIn` do estado `conta-clube-fora`.

### Detalhes

- **n1.** O aviso não some quando a pessoa sai do acompanhamento: `NotificationBanner` fica até 6 s em qualquer tela. Se ela tocar "Fazer outro pedido" logo depois de um "Cartão recusado", o "Veja abaixo o que fazer." aponta para o cardápio. É raro. Opcional: dispensar o aviso ao desmontar o `TrackingScreen`.
- **n2.** Fora do escopo da R5 e já assim antes:
  - a página do CVV do cartão salvo repete "Código de segurança · nunca guardamos esse código." duas vezes;
  - o 1j no desktop repete "Você paga na retirada…" embaixo do botão;
  - o aviso do topo cobre o cabeçalho enquanto está aberto.

## 4. Arquivos

- Capturas: `r5-review-ux/*.png`. O nome segue `<estado>-<largura>-<tema>[-200][-parte].png`, e o prefixo `antes-` indica o artefato `c5dbbc63`.
- Medidas:
  - `r5-review-ux/sonda-ux.json`: rodada completa, 57 cenários, 0 erro, 1 violação (a do M2);
  - `sonda-ux-cupons-codigo.json`: com a lista de quem passa da borda;
  - `sonda-ux-antes-*.json`.
- Para refazer, com a trava segurada:

  ```
  node r5-review-ux/sonda-ux.mjs [--only=a,b] [--dist=<pasta>]
  ```
