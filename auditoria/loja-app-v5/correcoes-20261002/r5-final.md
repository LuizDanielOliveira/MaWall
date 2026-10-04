# R5: fixer e prova final (04/10/2026)

Fixer da R5. Ramo `fix/loja-v5-r5-fechamento`, base `c5dbbc63` (= produção `215a0044` em todos os serviços), com a R5 sem commit por cima ([r5-loja.md](r5-loja.md), [r5-repositorio.md](r5-repositorio.md), [r5-gate.md](r5-gate.md)). Entrada: as duas revisões independentes, [r5-review-payment.md](r5-review-payment.md) (APPROVE-WITH-NOTES, 0 bloqueador e 0 maior) e [r5-review-ux.md](r5-review-ux.md) (APROVA COM CORREÇÕES, 2 maiores). Não fiz commit, push, stash, checkout, reset nem `pnpm install`, e não escrevi na produção. Navegador e contêiner só por PowerShell, segurando o semáforo `r3-browser.lock` (rótulo `r5-final`, renovado a cada 2 min por [r5-final-ferramentas/lock-refresher.sh](r5-final-ferramentas/lock-refresher.sh)).

**Veredito: VERDE depois das correções.** Os 2 maiores da revisão de UX (Cupons a 200% e a linha "Cartão pronto para confirmar" com 3 linhas a 360 px) e 3 menores seguros (m2, m3, m4) estão consertados, com guarda nova no gate que **reprova a produção atual** e passa na árvore final. O título do expirado ficou neutro (N1 da revisão de pagamento). Nada que cobra mudou: nenhum bloco congelado nem componente de pagamento foi tocado (6/6 no congelamento, sem repino); perto do pagamento só mudaram o texto da linha "Cartão pronto" e o CSS do resumo do checkout (revisão em §3). O JS total da loja caiu para **246.188 B** (teto 246.246, sem mudança). A prova final passou inteira numa árvore só (impressão `9b538d52…` antes e depois): `gate:local --required` 53/53, loja beta, online e link público PASS, 40 estados de mensagem com 0 violação, recuperação de pagamento 4/4, cupom 11/11, recuperação de deploy 4/4, monitor sintético 24/24 e o painel inteiro no contêiner Linux 185/185 nos dois temas. A galeria DoD20 foi refeita na árvore final: 0 violação e 0 rolagem lateral.

Ficam com o dono o que já estava com ele (cartão real, Mac de verdade, frase do Clube, loja Design, 409 do cadastro, alcance da regra das 2 linhas) e um item novo: o corpo do expirado ("Nada foi cobrado") num ticket pago que expira e é estornado (§7). Dois menores de UX ficam para depois, com motivo (§7).

## 1. O que consertei

Os números de "antes" são de `c5dbbc63` (produção): os defeitos da revisão de UX já estavam lá. O antes medido pelas guardas novas está em `r5-final-antes-c5dbbc63-menu-message-states.*`; o depois, em `r5-final-menu-message-states.*` e na sonda de UX da revisão rodada no build final (`r5-final-ux/sonda-ux.json`).

| Achado | Antes (`c5dbbc63`) | Depois (árvore final) | Conserto |
|---|---|---|---|
| **M1** (maior) Cupons a 200% | 360 px: a página rola para o lado (370 px em 345) e o "Aplicar" sai 113 px do cartão; 390 px: o "Aplicar" cortado em 107 px; "PUBLIC15" em 4 linhas (no build da R5, uma letra por linha) | 345/345 e 375/375; "Aplicar" inteiro dentro do cartão (corte 0); código em 1 linha. A 100% nada muda (código e "Aplicar" na mesma linha, 8 px de folga, alvo de 44 px) | `shop-coupons.css`: a fileira quebra e o botão do código não encolhe (`flex: none; max-width: 100%`); com a lista abaixo de 14em (só com texto ampliado num celular) o cupom empilha: o canhoto vira faixa em cima e o corpo ganha a largura inteira. Só CSS |
| **M2** (maior) "Cartão pronto para confirmar" | 3 linhas a 360 px (`role=status`: título em 2 + titular). E o texto confundia: a pessoa acabou de confirmar | "Cartão pronto": 2 linhas (título + titular) a 360 e 390 px | `card-strings.ts` (`ready`), texto mais curto (menos JS); `checkout-experience.behavior.test.ts` |
| m2 Linha do cartão salvo pula de altura | Build da R5 (o rótulo "Confirmar" nasceu nela): a 360 px o "Confirmar" descia para uma 2ª linha (74 → 130 px) | 74 px com "Confirmar" e com "Trocar", na mesma linha (360 e 390) | `shop-checkout-v5.css`: base de 6rem só na linha do cartão salvo (`.shop-cardpay__confirmed:not([role])`); a do cartão novo precisa da largura para o titular |
| m3 Selo "Pagamento aprovado" a 200% | "Pagame/nto aprovad/o" (palavra partida, recuo de ~116 px) | "Pagamento / aprovado", palavras inteiras, selo na borda | `shop-order.css`: o cabeçalho é contêiner; abaixo de 16em o selo perde o recuo. `shop-accessibility.css` (camada a11y): o selo quebra entre palavras (`break-word`) |
| m4 Resumo do checkout a 200% | "R$ 32,0/0" (2 linhas), "R$ 0/,00" (3), "Sub/total" e "Tot/al"; o "1×" sozinho acima do nome | Cada valor em 1 linha (o total também), rótulos sem palavra partida; o valor desce para a linha de baixo, à direita; "1×" na linha do nome | `shop-checkout-v5.css`: `.shop-co__row` quebra, valor com `margin-left: auto`, total `nowrap`; nome do item com base de 4rem. `shop-accessibility.css`: rótulos e valores com `break-word` |
| N1 (revisão de pagamento) Título do expirado | "Sem resposta da loja" (criado na R5) culpava a loja por um Pix não pago que expira em 6 h | **"O pedido expirou"**: neutro, é o texto que já estava no ar sem o "sem resposta", e cabe em 1 linha no aviso | `strings.ts` (`expiredTitle`); a guarda `aviso-expirado` espera o texto novo e proíbe o antigo. O corpo ("Nada foi cobrado") ficou como está: é decisão do dono (§7) |

Por que contêiner e não `@media`: a regra mede a largura **em em** da lista e do cabeçalho, então só dispara com o texto ampliado (a 100% a lista mede 20,5em a 360 px; a 200%, 8,8em). Sem suporte a container queries, a tela fica como antes (lado a lado).

## 2. Bytes

| | Base `c5dbbc63` | R5 (integrador) | Final (fixer) | Teto |
|---|---|---|---|---|
| JS total (Brotli Q11, commit e hashes normalizados) | 246.246 | 246.203 | **246.188** | 246.246 (sem mudança) |
| Entrada | 92.310 | 92.310 | 92.310 | 93.715 |
| Entrada + preloads | 118.695 | 118.643 | 118.639 | — |

Medido pela etapa 47 do `gate:local` desta prova. O fixer não acrescentou JS: tudo é CSS, menos dois textos que ficaram **mais curtos** ("Cartão pronto", "O pedido expirou"), que devolveram 15 B. O teto nunca subiu.

## 3. Revisão de pagamento do meu diff

Nada que cobra mudou. Respondi as mesmas perguntas da revisão de pagamento da R5:

| Pergunta | Resposta | Onde conferi |
|---|---|---|
| Algum bloco ou arquivo congelado mudou? | Não. Não toquei `App.tsx`, `api.ts`, `src/state/*`, `CheckoutScreen.tsx`, `DoneScreen.tsx`, `CardPaymentForm.tsx`, `SavedCardPaymentForm.tsx`, `AccountCardPaymentForm.tsx` nem `services/`: estão como a R5 os deixou (todos iguais a `c5dbbc63`, fora o rótulo da linha do cartão salvo, já aprovado pela revisão de pagamento). `payment-rail-freeze`: 6/6, sem repino | `r5-final-payment-rail-freeze.txt` |
| O texto novo do cartão muda selo, token, SDK, payload ou chave? | Não. `tc.preview.ready` só é lido em `CardPaymentForm.tsx:411`, dentro da linha `role=status` mostrada depois de "Confirmar dados do cartão". `card-form.ts` (congelado) importa `tc`, mas só lê os erros (`errorHolder`, `errorTaxId`, `errorEmail`) | `grep` |
| O CSS do resumo esconde, desabilita ou empurra a ação de pagar? | Não. As regras novas valem para `.shop-co__row` e para a linha do item do resumo; a ação de pagar mora em `.shop-bar` (outra subárvore; barra fixa no celular, painel no desktop). Nenhum `display`, `visibility`, `pointer-events`, `opacity`, `z-index` ou `position`. O total continua o mesmo `<output aria-live>` com o mesmo texto | diff; `r5-final-menu-browser-online.json` (`coveredControls`, `ctaBelowFold` e `deadControls` dos percursos de cartão e Pix) |
| O título neutro do expirado afirma algo sobre dinheiro? | Não. Só o título mudou; `expiredBody` ("Nada foi cobrado…") e as frases de Pix, recusa e estorno estão iguais | `strings.ts` |
| Recuperação de pagamento | 1 pedido, 1 cobrança, a mesma chave, reenvio sem token de uso único, 0 escrita no provedor real | `r5-final-menu-payment-recovery.json` |

## 4. As guardas novas (para M1, M2, m3 e m4 não voltarem)

Em `scripts/check-menu-browser-quality.mjs`:

- **`cupons-codigo-200`**: a tela Cupons a 200% (360 claro e 390 escuro), com `noHorizontalScroll` e duas provas novas: `wholeControls` (nenhum botão do cupom cortado pela caixa que o veste nem pela tela) e `unbrokenText` (o código numa linha só).
- **`checkout-100-cartao`**: o cartão novo confirmado a 100%, com a regra das duas linhas medindo a linha `role=status` (`expectMeasured`).
- **`checkout-200-cartao`** (já existia, do A2): passou a exigir dinheiro numa linha (`unbrokenText`, inclusive os dígitos do total, que são colunas do ticker) e rótulos sem palavra partida (`wholeWords`). O caminho do cartão virou a base comum `CARD_CONFIRMED_CHECKOUT`, a mesma nos dois estados.
- **`selo-pago-200`**: o acompanhamento pago a 200%, com `noHorizontalScroll` e `wholeWords` no selo.
- **`textIntegrityProbe`**: a sonda das três provas. Um seletor sem nenhum elemento visível também reprova.
- `apps/menu/pub03-contract.test.mjs` prende os estados e a sonda.

**As guardas reprovam a produção.** Rodei os estados de mensagem contra o artefato de `c5dbbc63` (`--dist=`): `cupons-codigo-200` reprova pela rolagem (370 em 345), pelo "Aplicar" cortado (113 e 107 px) e pelo código em 4 linhas; `checkout-100-cartao` reprova por 3 linhas e pelo texto; `checkout-200-cartao` reprova pela rolagem (409 px), por "R$ 32,00" e "R$ 0,00" partidos e por "Subtotal" e "Total" partidos; `selo-pago-200` reprova por "Pagamento" partido. No total, 78 violações em 16 estados (os da R5 inclusive). Recibo: `r5-final-antes-c5dbbc63-menu-message-states.*`.

## 5. Galeria DoD20 refeita, com uma mudança de sonda

A galeria inteira foi refeita no build hermético da árvore final (04/10, 00:22–00:25 de Brasília): 9 sondas verdes, **0 violação das duas linhas em 56 fotos, no máximo 2 linhas, 0 variante com rolagem lateral**. Identidade: HEAD `c5dbbc63`, fontes `544cc57b…`, artefato `f8e83c19…`, HTML `ed273bba…`. O índice da release (`restaurant-os/docs/releases/evidence/loja-app-v5-screens/`) e o [RELATORIO](../galeria-final/RELATORIO.md) foram regerados e atualizados. O 1j mostra agora "Cartão pronto" e, a 200%, o resumo sem valor partido.

**A mudança de sonda.** A `galeria-pix.mjs` clicava o widget do captcha assim que o iframe existia, antes de o documento dele carregar. O clique da "second proof" caía num iframe vazio: falhou 1 de 3 vezes em `c5dbbc63` e 5 de 5 no build final. Com uma espera de 2,5 s, passou nos dois. O carregamento do iframe medido foi de 12 a 24 ms na maioria das vezes e de ~1 s numa delas: a corrida existe nos dois builds, e quem a perde é a sonda. A sonda agora espera o `load` do iframe (marcado pelo dublê do widget), que é o caminho de quem toca o botão depois de ele aparecer. Nenhuma verificação foi afrouxada. A espera de 2,5 s foi só diagnóstico e não ficou no código.

## 6. Prova final (recibos `r5-final-*`)

Uma rodada só, em série, de 00:26 a 01:30 (Brasília, 04/10), pelo [r5-final-ferramentas/proof.ps1](r5-final-ferramentas/proof.ps1) (cada passo grava o recibo pelo `cmd /c`). Postgres, Redis e Redpanda locais no Docker; `WORKFLOW_LINT_DOCKER=1`. **A árvore não mudou durante a prova:** impressão do produto (`restaurant-os`: diff contra o HEAD + SHA-256 de cada arquivo não rastreado) = `9b538d52…` antes (00:25) e depois (01:30) — `r5-final-tree-fp.txt`. A galeria e o índice foram regerados antes da impressão; a prova cobre a árvore final, docs incluídos. Passo a passo com horários em `r5-final-progress.txt`.

| Comando | Resultado | Recibo |
|---|---|---|
| `pnpm gate:local -- --required` | **53/53 em 28,5 min**, exit 0. API 741 suítes, 10.688/10.688; painel 3.944/3.944; loja 1.478/1.478; desktop 116/116; integração 145 suítes, 1.187/1.187; JS total da loja 246.188 B | `r5-final-gate-local.txt` |
| Loja beta | PASS: 10 percursos, catraca comparada com 10 entradas, PUB-03 sem regravar, 0 falha | `r5-final-menu-browser-beta.*` |
| Loja online | PASS: 20 percursos (14 entradas comparadas), com os 5 de pagamento no celular e no computador: 0 controle coberto, 0 controle morto; o único CTA abaixo da dobra é o da sacola em `cart-eight-items` no desktop, igual ao da R5. As 8 violações de CSP são as mesmas `inline` do documento do formulário de cartão (8 na R4 e na R5) | `r5-final-menu-browser-online.*` |
| Loja link público | PASS: 16 percursos (16 entradas comparadas) | `r5-final-menu-browser-public-link.*` |
| Estados de mensagem (`--only-message-states`) | **PASS: 40 estados, 106 rodadas, 108 mensagens e 203 botões medidos, 0 violação**, 106 capturas | `r5-final-menu-message-states.*`, `r5-final-shots/mensagens/` |
| Os mesmos estados contra `c5dbbc63` (o "antes") | REPROVA como deve: 78 violações em 16 estados (§4) | `r5-final-antes-c5dbbc63-menu-message-states.*` |
| Recuperação de pagamento | PASS 4/4 (Pix sem e com recarga, cartão, cartão recusado): 1 pedido e 1 cobrança em cada, a mesma chave, reenvio sem token de uso único, 0 escrita no provedor real | `r5-final-menu-payment-recovery.*` |
| Percurso do cupom | PASS 11/11 | `r5-final-menu-coupon-journey.*` |
| Recuperação de deploy | PASS 4/4 (inclui o captcha do checkout) | `r5-final-menu-deploy-recovery.*` |
| Trilho de pagamento congelado | 6/6, sem repino | `r5-final-payment-rail-freeze.txt` |
| Monitor sintético | 24/24 | `r5-final-synthetic-monitor.txt` |
| Sonda da revisão de UX no build do `gate:local` (57 cenários: avisos, Conta, Cupons, cartão salvo, checkout e selo, a 100% e 200%) | 0 erro, **0 violação das duas linhas** (a revisão tinha 1, o M2), 0 cenário com rolagem lateral | `r5-final-ux/sonda-ux.json` e capturas |
| Painel inteiro, claro, no contêiner Linux (modo verificação) | **exit 0, `mode: verified`, 185/185**; `apps/web/dist` do `gate:local`, assinatura estável | `r5-final-web-browser-light.txt` |
| Painel inteiro, escuro, no contêiner Linux | **exit 0, `mode: verified`, 185/185**; assinatura estável | `r5-final-web-browser-dark.txt` |
| Linhas no celular (antes da rodada; a impressão da CSS medida mudou com o cupom) | 1.424 frases, 0 divergência entre a loja e o painel, 0 falha; pino trocado (`1d3e3dee…` → `f6ba2814…`, 143 → 148 linhas) com o motivo no comentário | `r5-final-phone-lines.*` |

Não refiz a aba Loja pública no contêiner: o fixer não mexeu em `apps/web` fora do pino de um teste, e o recibo da R5 (`r5-gate-web-browser-settings-*`) continua valendo. Não rodei `pnpm install`; como nas rodadas anteriores, o próprio `pnpm` conferiu o lockfile ao abrir o `gate:local` ("Already up to date") e não mudou nada.

## 7. O que fica aberto, e por quê

**Menores da revisão de UX que não apliquei:**

- **m1** (o rodapé diz "Adicionar cartão" para um cartão salvo escolhido e não conferido; o "Confirmar" da linha sem nome acessível): mexe em `CheckoutScreen.tsx`, arquivo de pagamento, e o `aria-label` custaria bytes. A revisão de pagamento (N3) não vê necessidade. Fica para o dono decidir.
- **m5** (o Clube fora do ar diz a mesma coisa três vezes): o alerta é o único aviso **falado** da falha (`role=alert`) e, com um resgate pendente, carrega o erro específico. Tirar exige decidir onde fica o anúncio para o leitor de tela. Fica para uma próxima onda.
- **n1** (o aviso do topo fica 6 s ao sair do acompanhamento) e **n2** (frases repetidas, que já existiam): custam JS que o teto não tem e não ferem a regra das 2 linhas.

**Da revisão de pagamento:**

- **N1, segunda metade:** `expiredBody` diz "Nada foi cobrado" também quando um ticket **pago** e não revisado expira e é estornado. É anterior à R5 e é texto de cliente sobre dinheiro: **com o dono** (proposta da revisão: deixar o bloco de pagamento falar).
- **N2:** o cartão salvo só tem prova com o SDK dublado. O teste de cartão real do dono (X5) continua sendo a única prova contra o Mercado Pago de verdade.

**Observações minhas, sem violar a regra (a 200%):** o "Confirmar" do cartão salvo passa 4 px da própria caixa (não encosta na borda do cartão; já era assim); o placeholder do campo de código na tela Cupons aparece cortado ("Tem…"); a fileira de cartões salvos rola para o lado dentro dela mesma (a página não rola).

**Continua com o dono** (sem mudança): cartão real de R$ 5 ou mais com estorno; o Mac de verdade; a frase do Clube salva no banco; a loja Design (logo, capa e cupons); o 409 do cadastro (m6); o "Confirmar" com o teclado aberto; "Pedir de novo" sem memória do aparelho; o alcance da regra das 2 linhas para instruções e linhas de lista (inclui a leitura do A5). **Dívida aberta:** `App.tsx` (m18).

## 8. Para o commit e o merge (orquestrador)

- **Arquivos de produto que mudei nesta etapa:** `apps/menu/src/card-strings.ts`, `strings.ts`, `shop-coupons.css`, `shop-checkout-v5.css`, `shop-order.css`, `shop-accessibility.css`; os testes `apps/menu/src/checkout-experience.behavior.test.ts` e `apps/menu/pub03-contract.test.mjs`; `scripts/check-menu-browser-quality.mjs`; o pino de `apps/web/src/lib/storefront-phone-lines.contract.test.mjs` (repinado com a medida, §6); o índice regerado em `restaurant-os/docs/releases/evidence/loja-app-v5-screens/`.
- **Fora do produto:** `auditoria/loja-app-v5/galeria-final/` (fotos, manifesto, `galeria-pix.mjs`, `galeria-indice.mjs`, RELATORIO), este relatório, `r5-final-*`, `r5-final-shots/`, `r5-final-ux/`, `r5-final-ferramentas/`, o índice da pasta (README) e o [FECHAMENTO](../FECHAMENTO-2026-10-03.md) (seção "Atualização R5").
- **Adicionar por caminho, nunca `git add -A`** (há `.maestri/` de outra ferramenta na árvore). A lista do [r5-gate.md](r5-gate.md) §6 continua valendo.
- **Railway:** redeploya `storefront` (`apps/menu/**`) e o painel `MaWall` (`apps/web/**`, por causa dos dicionários da R5 e do pino). API, workers, Kafka e monitor sintético devem ficar SKIPPED. Depois do merge: vigiar os dois até SUCCESS, conferir o `version.json` e o próximo ciclo do canário.
