# R1 + R2: correções das quatro revisões e gates finais (02/10/2026)

Ramo `fix/loja-v5-r1r2`, base `1e567491`. Nada commitado, nada empurrado, nada tocado na Railway.

Entradas: `r1r2-review-security.md`, `r1r2-review-payment.md`, `r1r2-review-fidelity.md` e `r1r2-review-store-ux.md`, todas nesta pasta.

## Veredito

**Verde depois das correções** (`green-after-fixes`). Todo bloqueador e todo maior das quatro revisões foi corrigido, e os menores seguros também; os que ficaram de fora estão no §2, com o motivo. Nenhum bloco `[freeze:…]` mudou e nenhum teto subiu.

- `pnpm gate:local -- --required` (PowerShell, `WORKFLOW_LINT_DOCKER=1`): **53/53** na árvore final.
- Loja: beta 10/10, online 14/14 e link público 16/16 percursos, **só a X16** (INP no celular, pré-existente, 248–272 ms, a mesma faixa da integração). Pagamento, cupom e deploy (agora com 4 casos, um novo) **PASS**.
- Painel: `check-web-browser-quality` claro e escuro com **0 falha de qualidade**, e as 25 regressões estruturais **idênticas às da base `1e567491`**. O caso `settings-storefront` passou a medir 21 estados (11 novos) em 8 tamanhos e o clique real nos 30 cartões.
- O corpo da gaveta não rola em nenhum dos estados medidos (0 px em 7 tamanhos), e a varredura da revisão deu 390 estados sem transbordo.
- Monitor sintético 24/24; teto do JS da loja 252.161 ≤ 252.425 B.

O que ainda depende do dono está no §6 (teste real de cartão, duas decisões de dinheiro, variável da Railway).

---

## 1. O que foi corrigido

### 1.1 Revisão de segurança

| Achado | O que mudou | Prova |
|---|---|---|
| **B1** "Excluir minha conta" apagava pedidos de terceiros pelo telefone não provado | `customers/data-subject.service.ts`: com telefone não verificado, a exclusão pela própria pessoa só redige os pedidos **ligados à conta** pelo ticket (`publicOrderTicket.storeCustomerAccountId`), relidos dentro da transação. Os pedidos do mesmo número feitos por outra pessoa ficam para o encarregado. A trilha grava `orderScope` (`ACCOUNT_LINK` ou `PHONE`), `redactedOrdersByAccountLink` e quantos sobraram. | `store-customer.integration.spec.ts` (caso B1, Postgres real) |
| **M1** Teto de cadastro por filial: com "Exigir conta", cliente novo ficava sem pedir | `customer-registration-cap.ts` (novo): o teto só conta conta **criada** (depois do commit), olha sem gastar (`peek`) antes de criar e responde 429 só acima do máximo. Com o teto batido, `accountRequirementOf` devolve `REGISTRATION_CAPPED`: a loja aceita pedido **como visitante** e acende "Exigência de conta suspensa" com o motivo. O alerta de rajada diz que os pedidos continuam e aponta a alavanca do dono. O painel ganhou o motivo. | `customer-registration-cap.spec.ts` (4), `public-store.controller.contract.spec.ts` (3), `store-account-requirement.spec.ts`, `public-storefront-flood.spec.ts`, integração M1 |
| **M2** "Redefinir acesso" era tomada de conta silenciosa | API: `reset-access` exige `{ phoneLast4, reason }` (400 se os dígitos não batem; 409 `CUSTOMER_ACCOUNT_SELF_RECOVERABLE` com e-mail confirmado); a trilha guarda motivo e `identityCheck: LAST4_DIGITS`; a troca da senha audita `access_reset_completed` com IP em hash. Loja: a conta mostra "Senha redefinida pela loja em dd/mm, hh:mm". Painel: os 4 dígitos e o motivo antes do link; o botão principal abre a conversa **com o número da conta**; "copiar só o link" fica recolhido e avisado. | integração M2; `storefront-clients.behavior` (corpo do POST conferido); `account-privacy.behavior` |
| m1 Exclusão sem pedir a senha | `EraseOwnAccountDto.password`; conta com senha confere por argon2 (400 `CUSTOMER_ERASURE_PASSWORD_MISMATCH`). A folha da loja pede a senha atual. | integração; `account-privacy.behavior` |
| m2 A lista X7 deixava passar "senha@123", "abcde1"… | `customer-password-policy.ts`: leituras sem símbolo, sem até 4 dígitos no fim, sem um caractere na ponta, e sequência/repetição mais um caractere. | `customer-password-policy.spec.ts` (+11 recusas, +3 aceites) |
| m3 D5 nos registros antigos e no espelho do CRM | Espelho grava `phoneVerified`; leitor único `marketingUsableFromPreferences`; migração **só de dados**, idempotente, `20261002180000_loja_r1_optin_legado`. | spec do CRM; SQL comentado |
| m5 `clientIpTrusted` por uma hora | O observador lembra a última amostra de documentação por **24 h**; teste que varre o código e prova que nenhum controle de segurança lê o sinal (só texto). | `client-ip-trust.observer.spec.ts` |

### 1.2 Revisão de pagamento

Nenhum bloco `[freeze:…]` mudou nesta passada. As mudanças de loja que encostam no trilho estão fora dos marcadores e foram lidas linha a linha.

| Achado | O que mudou | Prova |
|---|---|---|
| **M-A** "Ativo na loja" com a loja recusando todo pedido | `storefrontPaymentState` ganhou o estado `blocked` quando o publicado traz `onlinePayment.unavailable`; o cartão de pagamentos fica vermelho, a frase diz por que uma vez só, e o Início abre com o alerta "Nenhum pedido entra agora" com o atalho para o Pix. **A degradação automática da API (REQUIRED → oferecer) não foi feita**: é decisão do dono com revisão de pagamento (§2). | `storefront-payment-status.test.mjs` (9), `storefront-shell.behavior` |
| m-A "só Pix" acima do piso | Frases condicionais ao cartão ativo ("só fecham pagos pelo site: Pix ou cartão"), pt-BR e en-US. | catálogos `ops.*` |
| m-B atalho do `validityChange` por silêncio global | `sdkSpoke`: o atalho só vale enquanto o SDK nunca falou. | `card-payment-form.behavior` (caso novo) |
| m-C perfil antifraude com menos tempo | `loadDeviceSession()` também ao abrir a sacola (loja com cartão) e ao abrir "+ Novo cartão" na carteira. Nota em `device-session.ts` sobre o comentário congelado que ficou para trás. | gate online (cartão `tokenRequests=1`, perfil enviado) |
| m-D convite "Proteja o acesso" sobre o Pix e o 3DS | O convite só aparece sem pagamento aguardando e sem desafio. | `order-experience.behavior` |
| m-F documentação do `security.js` | Os 5 comentários do gate corrigidos. O comentário congelado de `card-tokenization.ts` fica para a próxima mudança pinada (nota em `device-session.ts`). | — |

### 1.3 Revisão de fidelidade e UX da aba (painel)

| Achado | O que mudou | Prova |
|---|---|---|
| **B1** cartão do quadro só abria pelo título | `storefront-shell.css`: o botão-título anula o "press" global (`transform: none` com especificidade 0,6,1; a folha legada `styles.css` não muda, §1.6). O fundo do "Como recebe" deixa o clique passar para o título. **No gate**: `auditStorefrontRealClicks` clica com mouse de verdade (CDP) no centro de cada cartão das 6 áreas a 1440×900 e reprova se o painel não abrir; cartão cujo centro é um controle próprio seria pulado. | sondas `clique-real-cartoes-mouse-1440` e `-toque-1024`: **30/30** abrem pelo meio; gate PASS, `clicked: 30, skipped: 0` |
| **M1** corpo da gaveta rolava em 8 estados | Presente (botão "Editar o cupom" na faixa do desconto, conferência mais justa, no celular uma linha por item que deu certo e a escolha em duas colunas); Testar (passos de 46 px; a frase "o celular ao lado" só onde há celular ao lado); banner do Clube (prévia com a altura do desenho 47, chamada e título lado a lado, interruptores lado a lado, **arte atual em miniatura com "Trocar arte"** no lugar da área vazia, quatro cores numa linha, rótulos curtos no celular); recompensa nova (o cartão é a miniatura, o campo de imagem fica só com os botões, ativa e ordem sobem para a coluna dos campos, produtos numa fileira); story "Leva para" (destinos em duas colunas); sábado sendo editado (horas sem o relógio nativo, régua sai enquanto um dia está aberto); Pronta e listas (linhas de 46 px na faixa de densidade); LGPD (com uma pergunta aberta, saem a frase de abertura, os selos e as notas). Também: título da folha do celular no tamanho do desenho e rodapé de dois botões com a frase em cima. **Onze estados novos entraram no caso `settings-storefront` do gate** (`STOREFRONT_GATE_STATES`, passos por gancho estável, conta fictícia na fixture). | sonda `m1-medida-*` (plana e rica, 1440/1280/390): **0 px em todos**; varredura **390 estados, 0 transbordo de corpo**, rolagem de página 0, corte 0, campo pequeno 0, alvo pequeno 0, canto da Sinapse 0, contraste 0 (a revisão tinha 16 linhas de transbordo); as 2 linhas que sobram são o seletor da sonda para "Pronta" no celular, o mesmo da revisão (`r1r2-final-ux/sweep-run.txt`, `sweep/sweep.json`) |
| **M2** rascunho fantasma | (passada anterior) publica a prévia só com mudança, com subtítulo e ponto focal; limpa ao fechar. | sonda: "Tudo salvo" com o editor aberto e depois de fechar |
| **M3** banner com arte abria em "Foto" | (passada anterior) abre em "Arte pronta". | sonda: `abaImagem: ["Arte pronta"]` |
| **M4** dois contornos no foco | (passada anterior) uma borda só; contrato em `storefront-shell-contract`. | sonda `foco-duplo-zoom`: ok/ok/ok |
| **M5** busca do índice | (passada anterior) palavras-chave por item e radical normalizado. | `storefront-shell.behavior` (17 termos) |
| m1 "Loja online" | Seção de Configurações agora "Loja pública"/"Public store" (selos de origem do pedido ficam). | sonda `migalha-secoes` |
| m2 erro duas vezes e em inglês | Frase padrão do class-validator vira "Não foi salvo · confira o valor."; a faixa do topo some quando um campo já mostra a mesma frase. | typecheck; behavior da aba |
| m3 prévia infiel | Retirada mostra o endereço com a regra da loja (`homePickupAddress`, copiada); fallback "Retirada no balcão"; sacola com "R$ 0,00", "Cupom", sem "· 1º pedido", com "Editar" e "+ Adicionar mais itens". | — |
| m4 Esc fechava a gaveta | Esc dentro de qualquer pergunta (KConfirm, interruptor, Como recebe, herói) é "Manter" e não sobe. | sonda `esc-na-confirmacao`: `gavetaFechou: false`, 0 gravações; contrato |
| m5 `aria-controls` para painel inexistente | Casca vazia e escondida do `tabpanel` até a primeira visita. | sonda `teclado-gaveta`: `controlsExists: true` nas três abas |
| m6 confirmações sem foco | Foco em "Manter"/"Manter este QR"; botões "Substituir QR"/"Emitir QR". | sonda `confirmacoes-destrutivas`; `storefront-admin.behavior` |
| m7 texto e acabamento | Testar no celular; lixeira do logo e botões alinhados; "Trocar" escondido sem hospedagem (o `hidden` perdia para o `display` do botão); olho da dica na linha; "Só para ver na prévia"; "cor da loja" nos dois lugares; "A pausa dura no máximo 8 horas", "sem ela a loja não consegue calcular a taxa", "Contamos cada recusa…", "Internet de cada cliente reconhecida". | — |
| Revisão da loja m3 (lado do painel) | Conta do cliente avisa quando a loja não tem telefone publicado (quem esquece a senha sem e-mail não tem a quem pedir o link), com atalho para "Sobre e contato". | — |

### 1.4 Revisão de UX da loja (cliente)

| Achado | O que mudou | Prova |
|---|---|---|
| **M1** confirmação some antes de pintar | O toast não rouba o foco de quem tem `tabindex="-1"`. | `toast-focus.behavior.test.ts` |
| **M2** "Adicionar e-mail" morto | O convite navega e não se dispensa; "É opcional." | `order-experience.behavior` |
| **M3** erro da exclusão cinza, vazando | Erro embaixo dos campos, `role=alert`, foco no culpado, sem vazar para outras folhas. | `account-privacy.behavior` (12) |
| **M4** link `#redefinir=` morto | Título "Este link não vale mais", ajuda pelo WhatsApp (link da loja) ou "Pedir outro link por e-mail"; "Voltar" leva ao cardápio sem consumir. | `customer-password.behavior` (27) |
| **M5** toast de novidades contra a D5 | Sem toast: linha de estado no lugar, com a frase da D5. | `account-privacy.behavior` |
| **M6** visitante lia "pode ter vencido" | Pisos públicos registrados (`couponFloors`): a sacola diz quanto falta. | `state/coupon.test` |
| **M7** deploy no meio do fechamento | CAPTCHA pré-carregado com a sacola; tela de falha sem "Tentar novamente" quando a versão mudou e com "Voltar ao cardápio"; `beforeunload` não segura comando que nunca saiu (fora dos congelamentos). **Gate novo** `checkout-captcha` no `check-menu-deploy-recovery.mjs`. Ele achou um defeito a mais: o pedido saía uma vez, mas a confirmação e o acompanhamento eram pedaços da versão velha (404) com o envio ainda no ar, e a pessoa via "Não conseguimos abrir esta etapa" logo depois de pedir. **Corrigido**: `prefetchAfterOrder()` busca confirmação, acompanhamento e Pix quando o fechamento abre. | deploy-recovery PASS (4 casos) |
| m1, m2, m3, m4, m5 (exceto a frase do SMS), m6, m7, m8, m9, m10, m11, m13 | Foco no título e no campo culpado; erro de senha embaixo do campo com `aria-invalid`; "Ligar para a loja" (rótulo visível = nome); formulário de e-mail direto e "Reenviar link" secundário; `tel:` no aviso, títulos no tamanho do corpo, "Neste aparelho" antes da versão; aviso da conta para visitante em loja com login; frase D5 sem ação impossível; "Manter minha conta" neutro e `EXCLUIR` destacado; cupom que passa a valer é anunciado; falha de pedaço com título, `role=alert` só no texto e frase sem susto; anúncio limpo ao chegar no acompanhamento. | testes da loja: 1.450/1.450 |

### 1.5 Teto do JS da loja (D7)

Removido o render antigo e morto do `DoneScreen` (o cliente via só o `renderView`) e 54 chaves sem uso de `strings.ts`. Os testes que liam o render morto passaram a ler o `TrackingScreen` de verdade. O acompanhamento mantém o motivo da recusa e o código de entrega (pergunta do integrador, §8.1).

Medida final (Brotli 11, `apps/menu/dist`): **total 252.161 B ≤ 252.425**, entrada **93.367 B ≤ 93.715**. Nenhum teto subiu.

### 1.6 O que os gates e as sondas acharam depois das correções (e foi consertado)

- **Escopo de tenant** (`gate:local`, etapa 8): as duas consultas novas do B1 em `data-subject.service.ts` levavam o `tenantId` por uma função auxiliar, e a catraca lê o objeto. Agora o `tenantId` é literal em cada `where`.
- **Isolamento da vitrine pública**: a leitura do token "senha redefinida pela loja" (M2, `GET /me`) é da conta da rede, sem filial. Ganhou entrada nomeada em `TENANT_WIDE_ALLOWLIST` com a chave `accountId` e o motivo (busca por `tenantId` + conta autenticada, `select` só do id).
- **Catraca do CSS legado** (`token-adoption`): o conserto do B1 em `styles.css` fazia a folha legada crescer 443 B. Ele saiu de lá: `styles.css` voltou byte a byte, e a correção mora em `storefront-shell.css` (classe repetida, especificidade 0,6,1). Nenhuma baseline regravada.
- **i18n**: o fallback "Loja pública" (com acento) no `SettingsCenter` e dois acentos num comentário do índice. O fallback saiu (a chave existe nos dois catálogos) e o comentário ficou sem acento.
- **Varredura da revisão**: "Peça também" com as seis sugestões passou a transbordar 70 px a 1280×800 (estado que a revisão não acusava). Foto do cartão mais baixa e a fileira de produtos rolando para o lado, na faixa de densidade.
- **"Leva para" com as fotos reais**: 84 px a 1440×900. Destinos em duas colunas.
- **Os estados novos do gate** acharam o que a sonda da revisão não media: a 1024×768, 1366×768 e 1280×640 o corpo ainda rolava 30–62 px. Era a faixa de 700–799 px do SPEC §2 ("some o 'O cliente vê em' e o kicker"), que nunca tinha sido escrita. Agora existe (o kicker e a frase ficam para o leitor de tela), mais o selo de status saindo enquanto um dia está aberto e a legenda do QR mini.
- **Clique real no "Como recebe"**: o meio do cartão caía no fundo dos três cartões de modalidade, que não fazem nada. O fundo deixa o clique passar para o título (abre o painel); os interruptores continuam por cima.
- **Deploy com a aba aberta, caso novo**: a tela pós-pedido em 404 (§1.4, M7).

---

## 2. Rejeitados ou adiados, e por quê

| Achado | Decisão | Por quê |
|---|---|---|
| Segurança **m4** (F5 sem limite de estouro) | Adiado | Muda quem é aceito com dinheiro já pago, no caminho de `coupons.service.ts` do aceite. O próprio revisor de segurança o passou à revisão de pagamento, que não o pediu. Precisa de decisão do dono (teto de estouro × reserva no envio) e de revisão de pagamento. |
| Segurança **m6** (`QUOTE_STALE` pelo código declarado) | Aceito como ruído, documentado no código | A condição sugerida ("só quando o token tinha o mesmo cupom") contradiz o próprio motivo `QUOTE_STALE`: o token velho é justamente o que não confere. A contagem é fire-and-forget, por cupom, sem cliente, e a leitura exige `branch.manage`. Comentário ao lado de `reportCouponRefusal`. |
| Pagamento **M-A**, parte da API (degradar `REQUIRED` quando o Pix cai) | Decisão do dono | Está no caminho do dinheiro. A aba agora diz a verdade (estado `blocked`, alerta vermelho no Início); a mudança do servidor pede revisão de pagamento. |
| Pagamento **m-E** (`providerAttemptedAt`) | Adiado (o revisor concordou) | Mexe no manifesto de `payments/**`: frente própria, com spec de corrida. |
| Pagamento m-F, comentário congelado em `card-tokenization.ts` | Adiado | Arquivo congelado: entra na próxima mudança pinada, com o motivo ao lado do pino. Nota em `device-session.ts`. |
| Fidelidade **m8** (cartaz A4 na Situação) | Adiado | É uma peça nova (layout de impressão), não um desvio de tela. Decidir: implementar numa onda própria ou tirar a linha P4 do SPEC. |
| Fidelidade **m9** (reflow 320×256 sob o botão da Sinapse) | Registrado | O próprio revisor marcou como registro (2.4.11): o conteúdo rola por baixo, nada fica bloqueado. |
| UX da loja **m5**, a frase do SMS no aviso | Próxima versão do aviso | O texto do aviso é versionado (`2026-10-02`): trocar a frase exige versão nova. |
| UX da loja **m12** (área livre no seletor do ponto focal) | Adiado | É uma funcionalidade nova (desenhar no seletor a área que o celular cobre). O ponto focal em si funciona. |

---

## 3. Gates finais (comando → cauda). Recibos brutos `r1r2-final-*` nesta pasta

Todos por **PowerShell**, Node 22.23.3 portátil no `PATH`. O `gate:local` com `WORKFLOW_LINT_DOCKER=1`, `DATABASE_URL`/`TEST_DATABASE_URL` no Postgres local e `REDIS_URL` no Redis local.

| Comando | Resultado | Cauda | Recibo |
|---|---|---|---|
| `pnpm gate:local -- --required` (final, árvore final) | **53/53** | `[gate:local] OK - 53 etapas verdes em 35.0 min (required).` `gate-local exit=0`. API: 738 suítes, **10.532/10.532**. Integração (Postgres real): 145 suítes, **1.187/1.187**. Front: **3.941/3.941**. Loja: **1.450/1.450**, `JS total 252161 B`, entrada `93367 B`. Conta nova: 40/40 invariantes. Orçamentos de lint: API `divida total: 880` e front `exhaustive-deps: 35/39`, os dois `status: PASS`. | `r1r2-final-gate-local.txt`; rodadas anteriores em `-run1` a `-run4` (§7) |
| `node scripts/check-menu-browser-quality.mjs` (beta) | 10/10 percursos; **só X16** | `PUB-03: mobile-360-light: INP 248ms …`, `mobile-390-light: INP 272ms …` (pré-existente) | `r1r2-final-menu-browser-beta.{txt,json}` |
| `… --include-conditional-online-payment` | 14/14; **só X16** | INP 272/248 ms; `pix-online` e `card-online` com 1 pedido; cartão `tokenRequests: 1` e perfil antifraude | `r1r2-final-menu-browser-online.{txt,json}` |
| `… --include-conditional-public-link` | 16/16; **só X16** | INP 248/264 ms; `coupon-applied`, `coupon-refused` e `voucher-on-delivery` passam | `r1r2-final-menu-browser-public-link.{txt,json}` |
| `node scripts/check-menu-payment-recovery.mjs` | **PASS** | `"ordersCreated": 1, "chargesCreated": 1, "sameKey": true`, `"tokenRequests": 1`, `exit=0` | `r1r2-final-menu-payment-recovery.{txt,json}` |
| `node scripts/check-menu-coupon-journey.mjs` | **PASS** | `menu-coupon-journey: PASS (8 caso(s))`, `exit=0` | `r1r2-final-menu-coupon-journey.{txt,json}` |
| `node scripts/check-menu-deploy-recovery.mjs` | **PASS** | `menu-deploy-recovery: PASS (4 caso(s))` (o 4º, `checkout-captcha`, é novo), `exit=0` | `r1r2-final-menu-deploy-recovery.{txt,json}` |
| `node scripts/check-web-browser-quality.mjs` (claro) | **0 falha de qualidade**; 25 regressões estruturais **idênticas, texto a texto, às da base `1e567491`** | `WEB_BROWSER_QUALITY_FAILED` só com `structural regression…`; `diff` normalizado contra `r1r2-gate-web-browser-BASE-1e567491-light.txt`: igual | `r1r2-final-web-browser-light.txt` |
| `node scripts/check-web-browser-quality.mjs --theme=dark` | Idem | `diff` contra `…-BASE-1e567491-dark.txt`: igual | `r1r2-final-web-browser-dark.txt` |
| `node scripts/check-web-browser-quality.mjs --route=/app/settings` | **PASS** (`exit=0`) | caso `settings-storefront`: **169 estados** em 8 tamanhos (mobile, tablet retrato e paisagem, short, compact, desktop, laptop 1280×800, wide), 21 estados + o clique real (`clicked: 30, skipped: 0`) | `r1r2-final-web-browser-settings-route.txt` |
| `pnpm test:synthetic-monitor` | **PASS** | `# tests 24 # pass 24 # fail 0`, `exit=0` | `r1r2-final-synthetic-monitor.txt` |
| Teto do JS da loja (Brotli 11, medida própria e a do gate) | **PASS** | `JS total 252161 B` ≤ 252.425; `entrada 93367 B` ≤ 93.715 | `r1r2-final-js-budget.txt` |

Sobre a X16: a reprovação é a mesma da integração (§6 de `r1r2-gate.md`: 248/264, 264/248 e 248/264 ms), na mesma faixa de 248–272 ms. As pré-cargas novas (CAPTCHA com a sacola, telas pós-pedido com o fechamento) são `import()` em efeito, fora do manipulador do toque.

---

## 4. Navegador: o que os gates e as sondas viram

**Loja (cliente).**
- Beta 10/10, online 14/14 e link público 16/16 percursos. A única reprovação nos três é a X16 (INP no celular, pré-existente): beta 248/272 ms, online 272/248 ms, link 248/264 ms (360/390 px). A integração mediu 248/264, 264/248 e 248/264: a mesma faixa.
- `pix-online` e `card-online` (celular e desktop): 1 pedido cada; cartão com `tokenRequests = 1` e perfil antifraude no corpo.
- Recuperação de pagamento: PASS, `ordersCreated: 1`, `chargesCreated: 1`, `sameKey: true`, `tokenRequests: 1`.
- Cupom: PASS, 8 casos (incluindo Pix online com o desconto e o recarregar no meio).
- Deploy com a aba aberta: PASS, **4 casos**. O novo `checkout-captcha`: pré-carga do CAPTCHA feita na versão A (200), nenhum 404 no envio, 1 pedido, nenhum "Sair do site?", 0 recargas, acompanhamento aberto.

**Painel (a aba Loja pública).**
- Caso `settings-storefront` do gate, agora com os 11 estados novos do M1 e o clique real: **PASS** nos 8 tamanhos e nos dois temas, 169 estados por tema (§3).
- Clique real (CDP) no centro dos cartões, 1440×900: **30 de 30 abrem o painel** (o "Como recebe" passou a abrir pelos vãos entre os interruptores, que continuam ligando e desligando).
- Sonda `m1-medida-*` (arnês da revisão, `r1r2-final-ux/`), corpo da gaveta nos 14 estados (os 11 do gate, mais o passo 6 do Testar, "Arte e cores" pela aba e "Peça também" com as seis sugestões): **0 px** com a fixture do gate em 1440×900, 1280×800, 1366×768, 1280×640, 1024×768, 768×1024 e 390×844, e com as fotos reais da loja em 1440×900, 1280×800 e 390×844.
- Varredura da revisão (todo quadro, painel e aba × 1440/1280/390 × claro/escuro): **390 estados, 0 transbordo de corpo**, rolagem de página 0, corte 0, campo pequeno 0, alvo pequeno 0, canto da Sinapse 0, contraste 0 (a revisão tinha 16 linhas de transbordo); as 2 linhas que sobram são o seletor da sonda para "Pronta" no celular, o mesmo da revisão (`r1r2-final-ux/sweep-run.txt`, `sweep/sweep.json`).
- Sondas: rascunho fantasma "Tudo salvo" antes, com o editor aberto e depois de fechar; "Arte pronta" marcada; um contorno só no foco; "Loja pública" na migalha; `aria-controls` sempre aponta para um painel que existe; Esc na pergunta de "Retirada" não fecha a gaveta (0 gravações); foco em "Manter" e "Manter este QR".
- Bancada "desenho × real" (`r2-bench/capture-real.mjs`) refeita sobre o `dist` final: 34 de 34 estados abertos; nos 17 com painel, corpo **+0**; nos 2 com índice, **+0**; nenhuma página rola (`r2-bench/capture-real-final.txt`, capturas `real-*.png` regravadas).

---

## 5. Railway: o que precisa existir, e em que ordem

Nada foi tocado na Railway. Para o deploy deste ramo:

1. **Migrações, pelo serviço `api`, antes dos workers** (o pré-deploy da API aplica):
   1. `20261002120000_loja_r1_conta_e_capa` (da R1);
   2. `20261002180000_loja_r1_optin_legado` (nova, **só dados** e idempotente: marca `marketingOptInUsable: false` nos espelhos antigos que não têm a chave).
2. **Variáveis**:
   - `CUSTOMER_ACCOUNT_PUBLIC_ORIGIN` **ou** `PUBLIC_STORE_ORIGIN` no serviço `api`: sem nenhuma, "Redefinir acesso" responde 503 `CUSTOMER_RESET_ORIGIN_REQUIRED`.
   - Opcionais, também no `api`: `CUSTOMER_REGISTRATION_BRANCH_ALERT_PER_HOUR` (padrão 30) e `CUSTOMER_REGISTRATION_BRANCH_MAX_PER_HOUR` (padrão 120).
   - Nenhuma variável nova é obrigatória para a loja nem para o painel.
3. **Ordem**: API (com as migrações) → workers → loja (`menu`) → painel (`web`). A loja e o painel novos falam com a API anterior sem quebrar (os campos novos são opcionais dos dois lados), mas o painel novo manda `phoneLast4` e `reason` no "Redefinir acesso", que a API anterior ignora; e a API nova recusa o "Redefinir acesso" do painel anterior (400). Por isso a API vai primeiro e o painel logo em seguida.

---

## 6. O que fica para o dono

1. **Teste real de cartão** (o mesmo pedido da R0 e da revisão de pagamento): 1 cartão real de valor mínimo, com estorno. Conferir que o "Confirmar" acende sem o atalho (m-B) e, nos logs da API, que a cobrança saiu com o cabeçalho do perfil antifraude (m-C).
2. **Duas decisões de dinheiro**, com revisão de pagamento: degradar `REQUIRED` quando o Pix da plataforma cai (M-A, lado da API) e o teto de estouro do F5 (segurança m4).
3. **Baseline estrutural do painel**: as regressões estruturais do `check-web-browser-quality` são as mesmas da base `1e567491` (§3). Revisar as capturas e regravar (`pnpm check:web:browser:update`) quando fizer sentido; eu não regravei.
4. **X16 (INP no celular)** segue como a única reprovação dos gates da loja, pré-existente (§3).
5. **Cartaz A4** (fidelidade m8): implementar numa onda própria ou tirar do SPEC.
6. **Railway**: `CUSTOMER_ACCOUNT_PUBLIC_ORIGIN` ou `PUBLIC_STORE_ORIGIN` no `api` antes de usar "Redefinir acesso" (§5).

---

## 7. Notas desta passada

- **Evidência de revisor sobrescrita**: ao re-rodar as sondas da revisão de fidelidade na pasta dela, sobrescrevi `r2-review-ux/probes/pr-rascunho-fantasma.png` e `r2-review-ux/probes/probes-partial.json` com o estado **depois** da correção. A partir daí copiei o arnês para `r1r2-final-ux/` (mesmo código, mais as sondas `m1-medida-*` e `dbg`), e tudo desta passada saiu lá.
- A fixture do gate do painel ganhou uma conta **fictícia** em `accounts` (só a busca da Privacidade a lê), para medir a pergunta de apagar aberta.
- **As rodadas do `gate:local`** (a 5ª é a final, 53/53): uma rodada interrompida por mim no meio (o recibo foi sobrescrito) já tinha mostrado o isolamento da vitrine e a catraca do CSS legado (§1.6); a 1ª guardada reprovou escopo de tenant e i18n (§1.6, consertados); a 2ª deu **53/53**; depois dela só mudaram três folhas CSS do painel e o script do gate do painel (os estados novos acharam a faixa de 700–799 px, §1.6); a 3ª reprovou por ambiente (um teste de `scripts/tests` que cria um repositório git temporário: `fatal: unable to write new index file`, e a integração passou do teto de 900 s da etapa com 1.187/1.187 verdes); a 4ª reprovou um teste de integração de outro módulo por tempo (`secret-vault-rotation`, teto de 5 s do jest), que passa sozinho (11/11, `r1r2-final-integration-secret-vault-rerun.txt`). O teste do repositório temporário também passa sozinho (5/5).
- O recibo `r1r2-final-browser-summary.txt` foi refeito a partir das caudas dos recibos: o script que eu usei não gravou as linhas por gate.
