# R5: integração e prova única (03/10/2026)

Integrador da R5. Ramo `fix/loja-v5-r5-fechamento`, base `c5dbbc63` (= produção `215a0044` para todos os serviços), com a R5 sem commit por cima: a parte da loja ([r5-loja.md](r5-loja.md)) e a parte de repositório ([r5-repositorio.md](r5-repositorio.md)). Não fiz commit, push, stash, checkout, reset nem `pnpm install`, e não escrevi na produção. Navegador, contêiner e `gate:local` rodaram por PowerShell, sob o semáforo `r3-browser.lock` (rótulo `r5-gate`, renovado a cada 2 min). A trava foi devolvida no fim, sem navegador vivo.

**Veredito: VERDE depois das correções.** A prova única passou inteira na mesma árvore, do começo ao fim. A única coisa vermelha que herdei, o pino da CSS medida, foi medida de novo e repinada (§1.2). A galeria DoD20 foi refeita na árvore da R5 e não acusa mais nada: 0 violação das duas linhas e 0 rolagem lateral. A1–A5 e as duas esquisitices antigas (1j e 1y) estão fechados. O pagamento passa em todas as provas locais, e a revisão de pagamento do diff do cartão salvo aprova (§1.3). O teto de JS da loja não subiu: 246.203 B, contra 246.246.

**A árvore não mudou durante a prova.** Impressão do produto (`restaurant-os`: diff contra o HEAD + SHA-256 de cada arquivo não rastreado) = `55ebb999…` antes do `gate:local` (22:09) e depois do último contêiner (23:23). A galeria e o índice foram regerados antes dessa impressão, então a prova cobre a árvore final, docs incluídos.

## 1. O que o integrador fez

### 1.1 Revisão dos dois relatórios

Li os diffs da loja e do repositório e conferi as afirmações que sustentam o resto:

- **O ramo `!step` do `TrackingScreen` era mesmo morto.** O `DoneScreen` devolve a própria tela de "Carregando/Link indisponível" quando `step === null` (`DoneScreen.tsx:658`) e só chama `renderView` depois disso. Tirar o ramo não muda nada para o cliente, e pagou bytes.
- **O diff gravado para a revisão de pagamento é o da árvore.** O trecho do `SavedCardPaymentForm.tsx` em `r5-loja-diff-cartao-salvo.diff` tem o mesmo SHA-256 do `git diff` atual (`bc7fc2b7…`).
- **Os textos novos só aparecem onde o relatório diz.** `acceptedBody`…`deliveredBody` e `expiredTitle` vêm de `COPY` no `DoneScreen` e só vão ao aviso do topo e ao cartão do desfecho. "Veja abaixo o que fazer." só entra no aviso dos desfechos ruins; o corpo com o que diz sobre dinheiro continua no cartão do desfecho.
- **A guarda não afrouxou.** O diff de `check-menu-browser-quality.mjs` só tira linhas para trocá-las pela versão que mede mais (estados novos, `expectButtons`, `listRowCard`). A linha de lista (`listRowCard`) só vale para botão de largura inteira cuja única caixa é o divisor; ela continua exigindo 8 px da borda do cartão e 44 px de alvo.
- **Os recibos de #401–#409 não carregam segredo nem dado pessoal.** Repeti uma varredura própria em `../recibos-codex-401-409/`: chave do Mercado Pago, token do GitHub/AWS/Slack, chave privada, JWT, token `pk.` do Mapbox, senha em URL de banco, telefone e CPF. Nenhuma ocorrência.
- **O lockfile do Mac.** `package-mac.mjs` importa o que o código novo usa (`copyFileSync`, `renameSync`), e a conferência das versões roda antes de subir o Docker. Os testes do desktop passam dentro do `gate:local` (etapa 29, 116/116).

### 1.2 O pino da CSS medida, medido de novo e repinado

O relatório do repositório deixou 1 teste vermelho no painel: `storefront-phone-lines.contract.test.mjs` (a impressão da CSS dos lugares onde o texto do dono aparece na loja). Ele pede para medir de novo quando a loja muda uma dessas regras.

- **O que mudou.** Comparei as regras medidas do HEAD com as da árvore, com a mesma função do teste: só mudou `.shop-coupons__actions .shop-coupons__details-toggle` (folga de 4 para 8 px, achado A4). As outras 142 linhas da impressão são iguais.
- **A medida.** `measure-storefront-phone-lines.mjs` na loja construída da árvore da R5: **1.424 frases, 0 divergência entre a loja e o painel, 0 falha** (`r5-gate-phone-lines.json` e `.txt`). A tabela `PHONE_SURFACES` não muda.
- **O repino.** Troquei só o pino (`357854a4…` → `1d3e3dee…`), com o motivo e a medida no comentário. Depois disso, os testes do painel passam 3.944/3.944 dentro do `gate:local`.

### 1.3 Revisão de pagamento: `r5-loja-diff-cartao-salvo.diff`

**Veredito: APROVA, 0 bloqueador e 0 maior.**

| Pergunta | Resposta | Onde conferi |
|---|---|---|
| Muda selo, tokenização, SDK, payload ou chave? | Não. O `seal()` (`createCardToken({ cardId })`), o `reopen()` e o `onPreparedChange` estão iguais. Muda só o texto do botão da linha | `SavedCardPaymentForm.tsx:38-55` e `:64` |
| Muda o que o botão faz? | Não. O `onClick` continua `onCardPageChange(true)`: abre a mesma página do CVV e do "Confirmar cartão" | Diff |
| O rótulo "Confirmar" pode mentir? | Não. Ele vem do mesmo estado `confirmed` que destrava o "Pagar com cartão" no rodapé (`onPreparedChange(confirmed)`). Sem confirmar, a linha diz "Confirmar" e o rodapé diz "Adicionar cartão"; depois de confirmar, "Trocar" e "Pagar com cartão" | `SavedCardPaymentForm.tsx:18-19` |
| Blocos e arquivos congelados | Idênticos: `payment-rail-freeze` 6/6, sem repino | `r5-gate-payment-rail-freeze.txt` |
| Quantos tokens por pagamento? | Um por toque em "Pagar". Reabrir e voltar não sela nada; o segundo pagamento sela um token CVV novo do mesmo campo | `saved-card-refusal.behavior.test.ts` (2 motivos), dentro dos 1.478 testes da loja |
| Recuperação do pagamento | 4/4: Pix sem e com recarga, cartão, cartão recusado. Em todos, 1 pedido, 1 cobrança, a mesma chave, reenvio sem token e 0 escrita no provedor real; nos dois de cartão, 1 pedido de token | `r5-gate-menu-payment-recovery.json` |
| Percursos de cartão e Pix no navegador | Online PASS: `pix-online`, `card-online`, `card-online-refused`, `card-online-declined` e `card-online-refused-data`, no celular e no computador. As 8 violações de CSP são as mesmas `inline` do documento do formulário que a R4 já registrava (8 na R4, 8 na loja da R5, 8 aqui) | `r5-gate-menu-browser-online.json` |

Nota sem bloqueio: a primeira vez que a pessoa volta da página do cartão salvo sem confirmar, a linha agora diz "Confirmar" (antes dizia "Trocar"). É o mesmo estado do rodapé e a mesma ação.

### 1.4 Galeria DoD20 refeita na árvore da R5

- **Por que a galeria inteira.** O manifesto da galeria recusa relatórios de builds diferentes (`STALE_GALLERY_INPUT`). Refazer só as telas da R5 (1p, 1j, 1s, 1t, 1y e o Clube fora do ar) misturaria dois artefatos. Rodei o `rodar-galeria.ps1` inteiro, sem mudar nenhuma sonda, contra um build hermético da árvore da R5 copiado para fora do repositório.
- **Identidade.** Recibo do build com o HEAD `c5dbbc63`; fontes da R5 `2254c841…`; artefato `391e5413…`; HTML `55e71bb0…`. Conferida antes e depois das fotos.
- **Resultado.** As 9 sondas verdes, de 22:04 a 22:07. **0 violação das duas linhas em 56 fotos medidas** (eram 6 fotos com violação: 1p, 1s e 1t, claro e escuro), no máximo 2 linhas (eram 3). **0 variante com rolagem lateral** (era o 1j a 200%: 409 px numa janela de 390; agora 375).
- **Antes e depois.** As 18 fotos de `c5dbbc63` das telas que a R5 mudou e os manifestos daquela rodada estão em [`../galeria-final/antes-r5/`](../galeria-final/antes-r5/). Conferi a olho as novas: 1p (claro, escuro, desktop, 200%), 1j (claro, desktop, 200%), 1s, 1t, 1y (claro e escuro) e o Clube fora do ar (claro e escuro).
- **O que mudou na documentação da galeria.**
  - `galeria-indice.mjs`: notas das linhas 1j, 1p, 1s, 1t e 1y (nova), o texto da identidade e o `previousGallery`.
  - O índice da release foi regerado: `restaurant-os/docs/releases/evidence/loja-app-v5-screens/README.md` e `manifest.json`.
  - `RELATORIO.md`: seção nova da R5 no topo, e os achados como tabela FECHADO, com a foto nova de cada um.

## 2. Prova única (recibos `r5-gate-*`)

Uma rodada só, em série, com a máquina quieta (nenhum outro node, navegador ou agente), de 22:10 a 23:23 (Brasília), pelo script [`r5-gate-ferramentas/proof.ps1`](r5-gate-ferramentas/proof.ps1) (cada passo grava o recibo pelo `cmd /c`, sem BOM e sem o embrulho de erro do PowerShell). Na mesma pasta: o executor do contêiner (`run-container.mjs`, o da R4), a impressão da árvore (`tree-fp.sh`), o renovador da trava e a comparação da impressão da CSS (`fp-diff.mjs`). Postgres, Redis e Redpanda locais no Docker; `WORKFLOW_LINT_DOCKER=1`.

| Comando | Resultado | Recibo |
|---|---|---|
| `pnpm gate:local -- --required` | **53/53 em 30,3 min**, exit 0. API 741 suítes, 10.688/10.688; lint da API 880 (catraca igual); painel 3.944/3.944; loja 1.478/1.478; desktop 116/116; integração 145 suítes, 1.187/1.187 (736 s); conta nova 40 invariantes OK | `r5-gate-gate-local.txt` |
| Loja beta | PASS: 10 percursos, catraca comparada com 10 entradas, PUB-03 com 14 cenários (nenhum regravado), 0 falha, 0 erro de execução, 0 CSP | `r5-gate-menu-browser-beta.*` |
| Loja online | PASS: 20 percursos (14 entradas comparadas), incluindo os 5 de pagamento; 0 falha | `r5-gate-menu-browser-online.*` |
| Loja link público | PASS: 16 percursos (16 entradas comparadas), com cupom aplicado e recusado; 0 falha | `r5-gate-menu-browser-public-link.*` |
| Estados de mensagem (`--only-message-states`) | **PASS: 37 estados, 100 rodadas, 104 mensagens e 199 botões medidos, 0 violação**, 100 capturas | `r5-gate-menu-message-states.*`, `r5-gate-shots/mensagens/` |
| Recuperação de pagamento | PASS, 4/4 (§1.3) | `r5-gate-menu-payment-recovery.*` |
| Percurso do cupom | PASS, 11/11 | `r5-gate-menu-coupon-journey.*` |
| Recuperação de deploy | PASS, 4/4 (inclui o captcha do checkout) | `r5-gate-menu-deploy-recovery.*` |
| Trilho de pagamento congelado | 6/6 | `r5-gate-payment-rail-freeze.txt` |
| Monitor sintético | 24/24 | `r5-gate-synthetic-monitor.txt` |
| Painel inteiro, claro, no contêiner Linux (modo verificação do `record-browser-baseline.mjs`) | **exit 0, `mode: verified`, 185/185, 0 regressão estrutural, 0 falha de qualidade**. `apps/web/dist` do `gate:local` (22:23), assinatura estável | `r5-gate-web-browser-light.txt` |
| Painel inteiro, escuro, no contêiner Linux | **exit 0, `mode: verified`, 185/185, 0 regressão, 0 falha**; assinatura estável | `r5-gate-web-browser-dark.txt` |
| Aba Loja pública, `--route=/app/settings`, claro e escuro, no contêiner (extra: a R5 tirou 25 chaves `storefrontV5` dos dicionários) | **exit 0 nos dois temas**: 7 tamanhos de tela, 233 estados da aba (os mesmos 233 da R4), 0 falha; assinatura do `dist` estável | `r5-gate-web-browser-settings-{light,dark}.txt` |
| Linhas no celular (antes da rodada, §1.2) | 1.424 frases, 0 divergência | `r5-gate-phone-lines.*` |

Os números dos achados no gate de mensagens, nos 4 cenários (360 e 390, claro e escuro):

| Achado | Medida |
|---|---|
| A1, aviso "Saiu para entrega" | 2 linhas (era 4 a 360 e 3 a 390) |
| A2, checkout a 200% com cartão | `scrollWidth` = `clientWidth`: 345 a 360 e 375 a 390 (era 409). O único "culpado" listado é o campo-isca (`.shop-honeypot`), que o pai corta |
| A3, "Tentar novamente" do Clube | texto a 17 px da borda, alvo de 45 px |
| A4, código do cupom | 8 px, alvo de 44 px |
| A5, linhas da Conta | 16 px contra o cartão, linhas de 78 a 101 px |

**Uma nota sobre o `pnpm`.** Não rodei `pnpm install`. Ao abrir `pnpm gate:local`, o próprio `pnpm` conferiu as dependências ("Lockfile is up to date, resolution step is skipped / Already up to date") e não mudou nada, como nas rodadas da R4 e do verificador final.

## 3. JS da loja e teto

- **JS total: 246.203 B** (Brotli Q11, commit e hashes normalizados), contra o teto de **246.246**, que não mudou. A base `c5dbbc63` media 246.246 (folga zero); a R5 tirou 43 B.
- Entrada: 92.310 B (igual à base), contra a catraca de 93.715. Entrada + preloads: 118.643 B.
- Painel: entrada 163,42 / 165 KiB; CSS global 64,14 / 70 KiB (etapa 50 do `gate:local`).
- O que pagou os bytes está no `r5-loja.md` §4: textos curtos do aviso (−52) e o ramo morto do `TrackingScreen` (−15) pagaram a classe do Clube, o rótulo do cartão salvo e a linha dos desfechos.

## 4. O que a verificação final deixou aberto, depois da R5

| Origem (FECHAMENTO) | Item | Estado agora | Prova |
|---|---|---|---|
| §1.4 A1 | Aviso "Saiu para entrega" com 3 linhas | **FECHADO** | Galeria 1p e gate de mensagens (§2) |
| §1.4 A2 | Checkout a 200% rolando para o lado | **FECHADO** | Galeria 1j 200% (375 px) e estado `checkout-200-cartao` |
| §1.4 A3 | "Tentar novamente" do Clube sem estilo | **FECHADO** | Foto extra do Clube fora do ar e estado `conta-clube-fora` |
| §1.4 A4 | Código do cupom a 4 px | **FECHADO** | Galeria 1s e estado `cupons-codigo` |
| §1.4 A5 | Linhas da Conta a 0 px | **FECHADO pela regra escrita** (`listRowCard`). Se o dono quiser outra leitura, a mudança é só na sonda | Galeria 1t e estado `conta-clube-fora` |
| Galeria | 1y (selo em 2 linhas) e 1j desktop ("2 · Pagamento" quebrado) | **FECHADOS** | Fotos novas |
| §1.2 m13 | Recibos de #401–#409 fora do repositório | **FECHADO no ramo** (entra no commit) | `../recibos-codex-401-409/`, `r5-repositorio.md` §1 |
| §1.2 m14 | Galeria DoD20 | **FECHADO**, agora na árvore da R5 | §1.4 |
| §1.3 | `delivery-pin-adjust` sem nova medida | **FECHADO** | Medido com o token pelo agente da loja, gravação escopada e depois verificação sem update, exit 0 (`r5-loja-menu-browser-delivery-pin-adjust.*`). Não refiz: o percurso só existe num build com o token, e as rodadas desta prova não o incluem. O `pub03-contract`, dentro dos 1.478 testes da loja, prende as 2 entradas novas e a saída da pendência |
| §1.3 | Cartão salvo + recusa por dado | **FECHADO** | §1.3 e o teste novo |
| §1.3 | `package-mac.mjs` sem lockfile | **FECHADO** (os zips não foram refeitos) | `r5-repositorio.md` §2 |
| §1.3 | ~200 chaves `storefrontV5` com cara de mortas | **FECHADO**: 25 removidas por idioma, 18 mantidas por dúvida | `r5-repositorio.md` §4 |
| §1.2 m18 | `App.tsx` gigante | **ABERTO** (dívida de código, fora da R5) | — |

Continua com o dono, sem mudança na R5: o cartão real (R$ 5 ou mais, com estorno), o Mac de verdade, a frase do Clube salva no banco, a loja Design (logo, capa e cupons), a aceitação do 409 do cadastro (m6), o "Confirmar" do cartão com o teclado aberto, o "Pedir de novo" sem memória do aparelho e o alcance da regra das 2 linhas para instruções (N1).

## 5. Observação nova, sem regressão

Nas fotos do checkout no desktop (1j, 1280 px), a coluna "Seu pedido" tem uma lista com muito espaço vazio, e a frase "Pagamento sujeito à confirmação do seu banco." aparece duas vezes: acima e abaixo do botão "Pagar com cartão". **Já estava igual em `c5dbbc63`** (`../galeria-final/antes-r5/fotos/S3a-checkout-single-mobile-checkout-ready-desktop-1280.png`). Não é mensagem acima de 2 linhas nem botão espremido, e a R5 não mexeu ali. Registro para uma próxima onda; consertar custaria bytes que o teto não tem.

## 6. Para o commit e o merge (orquestrador)

- **Adicionar por caminho, nunca `git add -A`** (há `.maestri/` de outra ferramenta na árvore). Entram também os não rastreados:
  - `restaurant-os/apps/menu/src/saved-card-refusal.behavior.test.ts`;
  - `restaurant-os/apps/desktop/build/mac-builder/` (2 arquivos);
  - `auditoria/loja-app-v5/recibos-codex-401-409/`, `galeria-final/` (com `antes-r5/`), `FECHAMENTO-2026-10-03.md`, `fechamento-20261003/` e `analise-20261001/`;
  - em `correcoes-20261002/`: `r5-loja*`, `r5-repositorio*`, `r5-gate*` e as pastas antigas ainda fora do git que o índice cita.
- **Arquivos de produto que mudaram nesta integração:** só `restaurant-os/apps/web/src/lib/storefront-phone-lines.contract.test.mjs` (o pino) e o índice regerado em `restaurant-os/docs/releases/evidence/loja-app-v5-screens/`.
- **O que a Railway vai redeployar:** `storefront` (`apps/menu/**`) e o painel `MaWall` (`apps/web/**`). API, workers, Kafka e o monitor sintético não têm caminho vigiado no diff e devem ficar SKIPPED.
- **Depois do merge:** vigiar `storefront` e `MaWall` até SUCCESS, conferir `version.json` dos dois e o próximo ciclo do canário, e fechar a seção "R5 — fechamento" do CONTINUAR com o SHA, o PR e o estado da produção.
