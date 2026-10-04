# Galeria final da loja (DoD20) — 03/10/2026

## Onda R5: galeria refeita e achados fechados (03/10, 22:04–22:07 de Brasília)

A onda R5 consertou os 5 achados desta galeria (A1 a A5) e as 2 esquisitices antigas (1j no desktop e 1y). O integrador refez **a galeria inteira** sobre a árvore da R5, com o mesmo `rodar-galeria.ps1`, as mesmas 9 sondas e nenhuma mudança nelas:

- **Por que a galeria inteira, e não só as telas da R5.** O manifesto recusa relatórios de builds diferentes (`STALE_GALLERY_INPUT`). Refazer só 1p, 1j, 1s, 1t, 1y e o Clube fora do ar misturaria dois artefatos no mesmo índice. As 70 fotos agora saem de um artefato só.
- **Identidade (rodada do integrador; as fotos de hoje são as do fixer, abaixo).** Build hermético da árvore da R5: `c5dbbc63` (o HEAD) mais as correções da R5 ainda sem commit. O recibo do build guarda o HEAD; quem identifica as fontes da R5 é o hash de fontes `2254c841…`. Artefato `391e5413…`, HTML `55e71bb0…`. A identidade foi conferida antes e depois das fotos (`galeria-artefato-antes.json` e `-depois.json`).
- **Resultado.** As 9 sondas terminaram verdes. A regra das duas linhas foi medida em 56 fotos: **0 violação** (eram 6 fotos com violação), no máximo 2 linhas (eram 3). **Nenhuma variante rola para o lado** (o 1j a 200% rolava: 409 px numa janela de 390).
- **Antes e depois.** As fotos de `c5dbbc63` das telas que a R5 mudou e os manifestos daquela rodada estão em [`antes-r5/`](antes-r5/). As fotos novas estão em `fotos/`, com os mesmos nomes.
- **Conferi a olho** 1p (claro, escuro, desktop e texto 200%), 1j (claro, desktop e texto 200%), 1s, 1t, 1y (claro e escuro) e o Clube fora do ar (claro e escuro).

### Refeita de novo pelo fixer da R5 (04/10, 00:22–00:25 de Brasília)

A revisão de UX da R5 achou 2 maiores e 5 menores que a galeria não fotografava (Cupons a 200% rolando para o lado e cortando o "Aplicar"; a linha "Cartão pronto para confirmar" com 3 linhas a 360 px; valores e o selo de pago partindo palavras a 200%; a linha do cartão salvo pulando de altura). O fixer consertou e refez **a galeria inteira** de novo, pelo mesmo motivo de antes (um artefato só), contra o build hermético da árvore final:

- **Identidade.** HEAD `c5dbbc63`; fontes `544cc57b…`; artefato `f8e83c19…`; HTML `ed273bba…`, conferidos antes e depois das fotos (`galeria-artefato-antes.json` e `-depois.json`).
- **Resultado.** As 9 sondas verdes. **0 violação das duas linhas em 56 fotos, no máximo 2 linhas, 0 variante com rolagem lateral.** O 1j agora mostra "Cartão pronto" (claro, escuro e desktop) e, a 200%, o resumo sem valor partido.
- **Uma mudança de sonda, com motivo.** A `galeria-pix.mjs` passou a esperar o widget do captcha **carregar** (o evento `load` do iframe), e não só existir, antes do clique da "second proof". O clique caía num iframe ainda vazio: falhou 1 de 3 vezes em `c5dbbc63` e 5 de 5 no build final, e passou nos dois com espera. Uma pessoa só toca o botão depois de ele aparecer; nenhuma verificação foi afrouxada (comentário na sonda).
- **Antes.** O "antes" dessas correções é `c5dbbc63` (produção): as fotos de [`antes-r5/`](antes-r5/) valem também para elas.

O texto abaixo é o relatório original da galeria em `c5dbbc63`. A seção "Achados" diz o estado de cada um depois da R5.

## Resumo (galeria original, `c5dbbc63`)

Fotografei de novo todas as telas da loja na versão final, a mesma que está em produção. São as 25 telas do desenho (1a a 1y) e 3 estados novos que a campanha criou (2a a 2c), em claro e escuro: 70 fotos no índice. As 25 telas e os 3 estados novos saíram todos; nenhuma tela ficou sem foto.

Três telas do desenho mostravam coisas que você tirou da loja. Cada uma foi trocada pelo equivalente de hoje:

- **1e** era "Filial fechada · pedir para depois". O agendamento saiu em 02/10. Agora mostra a loja fechada com o aviso de 2 linhas: "Fechado · abre hoje às 18:00 / Veja o cardápio e peça quando abrir."
- **1u** era "Entrar com telefone" (código por SMS). O SMS saiu em 02/10. Agora mostra a entrada por telefone e senha.
- **1t** era o perfil guardado só no aparelho. Agora mostra a conta entrada, com o Clube e as opções da conta.

Os 3 estados novos:

- **2a**: cartão recusado no checkout, com o motivo e as saídas "Trocar para Pix" e "Digitar de novo".
- **2b**: cartão recusado no acompanhamento (contrato k2), com "Cartão recusado" e "Pedir de novo".
- **2c**: pop-up de boas-vindas com as condições numa linha só.

As fotos também revelaram 3 defeitos que nenhum teste automático pegava, mais 2 apontamentos menores da sonda (seção "Achados"). Nenhum deles foi consertado aqui: esta tarefa só fotografa.

## Como foi feito

1. **Build hermético da loja** no commit `c5dbbc63` (`node scripts/check-frontend-contracts.mjs --app=menu --build-only`). A loja nesse commit é a mesma de produção (`215a0044`): `git diff 215a0044 c5dbbc63` não muda nada em `apps/menu`, `packages`, `scripts`, `package.json` nem no lockfile. A #414 só mexeu no app de Mac.
2. **Cópia imutável** do App construído e do recibo do build, fora do repositório. Todas as fotos saíram dessa cópia.
   - Artefato: `6bc0fef411614021b14898d844062affef2d16ea8fb721ef6ce6f858329d1db5`.
   - Fontes: `7a97159c87943aa3b1a762a4304e6499eff702748f16901fa287c7888a629166`.
   - HTML: `6fc69d359afc05ef6568e6727667e27ff83f8e22ac574ad80b4bc766c23060f9`.
3. **As mesmas sondas da onda 5**, copiadas para esta pasta e ajustadas só no que a loja mudou. A lista dos ajustes está abaixo. O motor é o mesmo do gate da loja: `check-menu-browser-quality.mjs` (fixtures, dublês de API e do Mercado Pago, toque real) e `captureProbeVariants` (claro, escuro, desktop, texto 200%, cores forçadas).
4. **Uma rodada só**, de 22:21 a 22:24 UTC, com o script `rodar-galeria.ps1`. O Edge 154 roda sem tela, num perfil isolado. A identidade do artefato e das fontes foi conferida antes e depois (`galeria-artefato-antes.json` e `galeria-artefato-depois.json`). As 9 sondas terminaram verdes, com 160 verificações registradas.
5. **Regra das duas linhas.** Cada foto clara e escura a 390 px passou pela mesma sonda do gate (`messageLinesProbe`): 56 fotos medidas.
6. **Manifesto** (`manifesto-galeria.json`): SHA256 de cada foto e as medidas da tela. O índice da release foi regerado em `restaurant-os/docs/releases/evidence/loja-app-v5-screens/` (`README.md` e `manifest.json`).

Nada tocou produção. Loja, cardápio, conta, pedidos, Pix e cartão são todos dublês locais, e nenhuma requisição saiu para a internet.

A galeria anterior (`6ed5a6f8`, fotos em `ondas/evidence`, manifesto `ondas/wave5-gallery-manifest.json`) ficou intacta como histórico.

## Telas e fotos

| ID | Tela | Sonda | Variantes |
| --- | --- | --- | --- |
| 1a | Home · capa | galeria-S1 | claro, escuro, desktop, texto 200%, cores forçadas |
| 1b | Home · promo | galeria-S1 | claro, escuro, texto 200%, cores forçadas |
| 1c | Pop-up de cupom | galeria-S1 | claro, escuro, texto 200%, cores forçadas |
| 1d | Trocar filial | galeria-S1 | claro, escuro |
| 1e | Loja fechada, aviso de 2 linhas (troca) | galeria-S1 | claro, escuro |
| 1f | Produto · página | galeria-S2 | claro, escuro, desktop |
| 1g | Produto · gaveta | galeria-S2 | claro, escuro |
| 1h | Meio a meio | galeria-S2 | claro, escuro |
| 1i | Sacola com cupom | galeria-S2 | claro, escuro |
| 1j | Checkout · página única | galeria-S3a | claro, escuro, desktop, texto 200%, cores forçadas |
| 1k | Checkout · na mesa | galeria-mesa | claro, escuro |
| 1l, 1m, 1n | Checkout · etapas 1, 2 e 3 | galeria-S3a | claro, escuro |
| 1o | Pix | galeria-pix | claro, escuro |
| 1p | Acompanhamento com aviso | galeria-pedido | claro, escuro, desktop, texto 200%, cores forçadas |
| 1q, 1r, 1s | Avaliar, Meus pedidos, Cupons | galeria-pedido | claro, escuro |
| 1t | Minha conta (troca) | galeria-conta | claro, escuro |
| 1u | Entrar com telefone e senha (troca) | galeria-conta | claro, escuro |
| 1v, 1w | Cartão · frente e verso | galeria-S3a | claro, escuro |
| 1x, 1y | Banco pede confirmação, cartão aprovado | galeria-3ds | claro, escuro |
| 2a | Cartão recusado no checkout (novo) | galeria-S3a | claro, escuro |
| 2b | Cartão recusado no acompanhamento (novo) | galeria-mensagens | claro, escuro |
| 2c | Boas-vindas, condições em 1 linha (novo) | galeria-mensagens | claro, escuro |

Conferi a olho, abrindo a imagem, 1a, 1c, 1e (claro e escuro), 1h, 1i, 1j (claro, desktop e texto 200%), 1k, 1m, 1n, 1o, 1p (claro e cores forçadas), 1s, 1t, 1u, 1x, 1y, 2a, 2b e 2c. Sete delas são da rodada final (1c, 1e, 1i, 1o, 1u, 2a, 2b). As outras são da rodada completa anterior, com o mesmo artefato e as mesmas sondas; ela foi refeita só para registrar a versão final dos scripts. Fora o achado A2 (rolagem lateral a 200% de texto), nenhum layout quebrado. A única mensagem acima de 2 linhas é a do achado A1.

## O que precisei ajustar nas sondas (a loja mudou, a sonda não sabia)

| Sonda | Ajuste | Por quê |
| --- | --- | --- |
| S1 | 1e sem `schedule`, com o status "abre hoje às 18:00" do gate | O agendamento saiu (02/10) |
| S2 | Tirei o passo "remover e desfazer" da sacola | O "desfazer" saiu no #408 (01/10, decisão S31 do dono) |
| S3a, 3ds, pix, mesa | Tirei a caixa de aceite | Saiu na R3. O aviso de privacidade de 02/10 agora é um link |
| S3a, 3ds | O cartão é confirmado na página própria | Desde a R3 o toque em "Cartão de crédito" já abre essa página |
| S3a | Não digita o CVV de novo no checkout | O editor fica oculto depois de confirmar (o desvio antigo de 1m e 1n acabou) |
| 3ds | Usa o botão "Abrir confirmação do banco" | A ação do banco virou a folha "Confirme com seu banco" |
| pedido, mesa | Aceitam `?view=v5&paymentView=v2` | A R4 passou a ler o pagamento recusado (k2) |
| pedido | Toca o "Aplicar" do cupom, não a seta do código | O cartão do cupom ganhou o botão de detalhes |
| conta (nova) | Substitui a S5 | A entrada só por telefone saiu. Usa o dublê de conta da sonda de UX do cupom |

## Achados

### Estado depois da R5: todos FECHADOS

| # | Achado | Estado | Prova com as fotos novas |
|---|---|---|---|
| A1 | Aviso "Saiu para entrega" com 3 linhas (1p) | **FECHADO** | Aviso = título + "A caminho do seu endereço.": a sonda mede **2 linhas** em `1p-tracking-390.png` e `-dark.png` (eram 3). O gate da loja mede agora o aviso de cada etapa, a 360 e 390 (estados `aviso-*`), e reprova acima de 2 |
| A2 | Checkout de página única a 200% rolando para o lado (1j) | **FECHADO** | `scrollWidth` 375 numa janela de 390 em `S3a-checkout-single-mobile-checkout-ready-text200.png` (eram 409). A linha do item no resumo quebra e o preço desce. O gate tem o estado `checkout-200-cartao`, que reprova se a página rolar para o lado |
| A3 | "Tentar novamente" do Clube sem estilo (extra do Clube fora do ar) | **FECHADO** | Botão com o contorno da loja nos dois temas (`extra-account-club-failed-390.png` e `-dark.png`); o "Já conferi meus cupons" ganhou a mesma classe. Medido pelo gate no estado `conta-clube-fora`: texto a 17 px da borda, alvo de 45 px |
| A4 | Código do cupom a 4 px da borda (1s) | **FECHADO** | 8 px (`padding-inline: .5rem`); 0 violação em `1s-coupons-390.png` e `-dark.png`. Estado `cupons-codigo` no gate |
| A5 | Linhas da Conta a 0 px (1t) | **FECHADO pela regra escrita** | A sonda mede a linha de lista de largura inteira contra o cartão que a veste (`listRowCard`, regra 3 da sonda): 16 px. 0 violação em `S5-account-390.png` e `-dark.png`. O CSS das linhas não mudou. Se o dono quiser outra leitura, a mudança é só na sonda |
| 1y | Selo "Pagamento aprovado" em 2 linhas, ícone sozinho em cima | **FECHADO** | Selo numa linha, ícone ao lado, embaixo do título (`S3a-card-approved-390.png` e `-dark.png`) |
| 1j desktop | "2 · Pagamento" quebrando o número | **FECHADO** | Chip numa linha (`S3a-checkout-single-mobile-checkout-ready-desktop-1280.png`) |

Fotos de antes em [`antes-r5/fotos/`](antes-r5/fotos/). Os números de botão vêm do recibo do gate de mensagens da prova do integrador (`correcoes-20261002/r5-gate-menu-message-states.json`).

### Os achados como a galeria original os registrou (`c5dbbc63`)

A1, A3, A4 e A5 ficam em telas que nenhum percurso do gate da loja visita (acompanhamento com aviso, conta, cupons). Por isso nunca foram medidos e o gate seguiu verde. O gate mede texto a 200% (cenário `mobile-390-text-200`), mas com a filial beta, que só recebe dinheiro. O A2 aparece com a filial de cartão online e o cartão já confirmado. Recomendo cobrir cada caso no gate quando for consertar.

1. **A1 · O aviso "Saiu para entrega" tem 3 linhas a 390 px** (1p, claro e escuro). É título mais duas linhas de texto, e a sua regra pede no máximo 2. A sonda do gate mede o aviso inteiro (`.shop-notification`) e acusa 3 linhas. Não medi a 360 px.
2. **A2 · O checkout de página única a 200% de texto rola para o lado** (1j, texto 200%). A página fica com 409 px numa tela de 390. Na galeria anterior a mesma variante não rolava. Dois elementos passam da borda:
   - a linha do item no resumo, porque o preço não quebra;
   - um bloco perto do topo.

   Evidência em `diagnostico/diagnostico-reflow-200.json` e nas duas fotos de `diagnostico/`. Para o diagnóstico rodei a matriz antiga `S3A_CHECKOUT_REFLOW_MATRIX` da sonda S3a.
3. **A3 · Com o Clube fora do ar, o botão "Tentar novamente" fica sem estilo.** No escuro ele vira uma caixa clara com o texto quase invisível. O botão não tem classe nem CSS próprios (`AccountLoyalty.tsx`, ramo de erro). Fotos extras: `fotos/extra-account-club-failed-390.png` e `-dark.png`.
4. **A4 · O código do cupom na tela Cupons fica a 4 px da borda do botão** (1s). A regra pede 8 px. É o botão que mostra "PUBLIC15" com a setinha.
5. **A5 · Linhas da conta sem folga interna** (1t). A sonda acusa 0 px entre o texto e a borda de cada linha ("Meus endereços", "Formas de pagamento"…). Na foto não parece espremido: é uma lista dentro de um cartão com margem, e o divisor começa no texto. Falta decidir se a regra deve isentar linhas de lista ou se a linha ganha folga.

Duas esquisitices visuais já estavam na galeria anterior e continuavam em `c5dbbc63` (não eram regressão; fechadas na R5):

- **1y:** o selo "Pagamento aprovado" quebra em 2 linhas, com o ícone sozinho em cima.
- **1j no desktop:** o marcador da etapa "2 · Pagamento" quebra o número.

## Limites

- As fotos de checkout (1j a 1n, 1v a 1y, 2a) usam uma filial sem "exigir conta", como os percursos do gate. A conta aparece em 1u e 1t. A filial Design de produção exige conta para todo pedido. Não fotografei o checkout com conta entrada.
- O QR do Pix (1o) é gerado a partir do código de teste e não é pagável. O banco do 3DS (1x) é um dublê local.
- Edge sem tela no Windows. Não substitui teste em aparelho real nem homologação do Mercado Pago.

## Arquivos

- Fotos: `auditoria/loja-app-v5/galeria-final/fotos/`. Tem 102 arquivos: as 70 do índice, mais extras como os acompanhamentos da mesa após F5, o "obrigado pela avaliação", a página do emissor do 3DS e as fotos do cartão preenchido.
- Manifesto: `auditoria/loja-app-v5/galeria-final/manifesto-galeria.json` (rodada da R5).
- Antes da R5: `antes-r5/fotos/` (18 fotos de `c5dbbc63` das telas que a R5 mudou), `antes-r5/manifesto-galeria-c5dbbc63.json`, a execução e a identidade daquela rodada, e o manifesto do índice como estava.
- Relatórios das sondas: `galeria-S1.json`, `galeria-S2.json`, `galeria-S3a.json`, `galeria-pix.json`, `galeria-3ds.json`, `galeria-pedido.json`, `galeria-mesa.json`, `galeria-conta.json`, `galeria-mensagens.json`, e a rodada em `galeria-execucao.json`.
- Índice da release: `restaurant-os/docs/releases/evidence/loja-app-v5-screens/README.md` e `manifest.json`.

Para refazer:

1. Construa a loja.
2. Copie `apps/menu/dist` e `.tmp/frontend-contracts/menu.json` para uma pasta fora do repositório.
3. Rode `rodar-galeria.ps1 -CandidateDirectory <pasta> -ExpectedCommit <sha>` no PowerShell.
4. Rode `node galeria-manifesto.mjs` e depois `node galeria-indice.mjs`.
