# V · Verificação adversarial: loja pública e aba Loja pública

Verificador V (loja-admin) · 01/10/2026 · somente leitura. Nada no produto foi alterado e o navegador não foi usado.

## Atenção: a main andou durante a análise

O worktree `MaWall-analise-20261001` está agora em **`6a7196bd`**, e não mais em `93a5a9d9`. O reflog registra `checkout: moving from 93a5a9d9 to origin/main`.

Os dois commits novos são:

- `b15e1671` (11:13 -03): "fix(menu): aceita senha de cliente com cinco caracteres";
- `6a7196bd`: o merge dele.

O `git diff --stat 93a5a9d9 HEAD` mostra 9 arquivos, todos de senha ou conta do cliente (`PasswordLogin.tsx`, `store-customer-password.dto.ts`, specs e `RELEASE_TRIGGER.md`). Nenhum outro achado desta lista é afetado.

A senha de 5 caracteres **já está em produção**. O chunk `LoginScreen-BXzAEKdd.js`, baixado de `pedir.mawall.com.br`, contém `Use uma senha com 5 a 128 caracteres.`. A entrada `index-DVKAvrL0.js` não mudou (94.521 B em br).

## Fontes usadas

- **Pedidos literais do dono:** `scratchpad/analise-20261001/codex-owner-requests.txt`. Vários "desvios do desenho" foram pedidos explícitos dele, e isso muda o veredito dos achados 1, 4, 5 e 11.
- **Suíte de testes:** reexecutei a do menu no worktree limpo:

  ```
  node --test ./src/*.test.ts ./src/state/*.test.ts ./src/courier/*.test.ts ./*.test.mjs   (145 arquivos)
  # tests 1365  # pass 1359  # fail 6
  not ok 55/57/58/60  shop-approval-motion.css fora do mapa de camadas / sem @layer / não importada por main.tsx / sem orçamento de !important
  not ok 59  nenhum font-size literal: shop-loyalty-teaser.css:3 .6rem, :5 clamp(...), :6 .75rem, :7 .66rem, :10 .64rem, :12 .7rem
  not ok 103 entrada 94503 > 93715 — Home cresceu além dos 12 KiB da campanha  (JS total 246907 B)
  ```

- **Gates do web:** reexecutei os dois.
  - `node scripts/check-i18n-adoption.mjs` termina com exit 1 nos 3 arquivos citados.
  - `node scripts/check-token-adoption.mjs` termina com exit 1, com `"components/settings": hex literais em TSX subiram 0 → 6`.
- **Relatórios do gate de navegador:** reli `artifacts/menu-browser-quality/{beta,online}-analise.json`, gerados pelo analista D no worktree.
- **Produção:**
  - `GET https://restaurant-os.up.railway.app/api/public/v1/s/design` → 200;
  - `pedir.mawall.com.br/api/...` → 404 `CUSTOMER_SESSION_ROUTE_NOT_FOUND`;
  - assets JS e CSS de `pedir.mawall.com.br`.

---

## Veredito por achado

### 1. [major → REFUTADO] Na filial piloto, pagar exige conta, não há "Continuar sem conta" e o checkout é forçado em etapas

**O que se confirmou (os fatos):**

- `CheckoutScreen.tsx:298-299` tem `accountRequired = store?.requireCustomerAccountBeforePayment === true` e `steps = variants.checkout==='STEPS' || accountRequired`.
- Em produção, `/s/design` traz `requireCustomerAccountBeforePayment: true` e `variants.checkout: "STEPS"`.

**Por que não é defeito:**

- **É uma chave por filial, desligada por padrão.** O schema tem `schema.prisma:1964` com `publicRequireCustomerAccountBeforePayment Boolean @default(false)`, e a migration `20261001005000_customer_persistent_identity` também usa `DEFAULT false`. Uma filial que não liga a chave mantém o caminho de convidado.
- **O dono pediu as duas coisas.**
  - Em 01/10 05:44: "a pessoa precisa se cadastrar para pedir! com o numero de telefone que sera guardado na filial".
  - Em 04:27: "tem que ter também o checkout por etapas que nao esta atualmente".
- **A senha de 12 caracteres está desatualizada.** `b15e1671` está na main (`git merge-base --is-ancestor b15e1671 HEAD` → ANCESTOR). O DTO agora usa `PublicCustomerPasswordLength()`, com o limite de 5 a 128. Isso já está publicado: o chunk `LoginScreen-BXzAEKdd.js` em produção traz "5 a 128".

**O que sobra:**

- O plano (linhas 120 e 74a) e o desenho (T:922 "Continuar sem conta") ficaram para trás da decisão do dono. É preciso registrar o desvio no plano.
- `steps = … || accountRequired` sobrepõe a variante "página única" escolhida pelo dono sempre que a conta é exigida. É um acoplamento oculto, de severidade **minor**.

**Severidade corrigida:** none (minor só pelo acoplamento).

### 2. [major → minor] A galeria oficial DoD20 é de 6ed5a6f8 e não mostra mais o produto no ar

**Mantido.** As evidências:

- `docs/releases/evidence/loja-app-v5-screens/README.md:9` traz `Commit: 6ed5a6f8…`, e o `manifest.json` diz `"commit": "6ed5a6f8…"`.
- `components/BankConfirmation.tsx` nasceu em `fad1d80f` (30/09 22:20) e usa `<Sheet title="Confirme com seu banco">` (linhas 3 e 16).
- A foto `S3a-bank-action-390.png` existe e é anterior a esse commit.
- O avatar da capa foi removido depois (ver achado 4).

**Severidade:** a galeria está desatualizada, e isso é um defeito de processo e de DoD, sem efeito no cliente. Por isso **minor**. Mesmo assim, o §8 do plano não pode ser dado como cumprido sem refazer a galeria.

### 3. [major → minor] Loja inteira em escala maior e menos densa que o desenho

**Mantido em parte.**

- **A escala tipográfica já estava na base.** Em `1ed8e8ad` (o merge do orquestrador, antes do Codex), `shop-tokens.css` já tinha `--store-text-item: 1.125rem` (18 px) e `--store-text-label: 0.875rem` (14 px). O plano registra o piso de 14 px como desvio aceito ([08-F m3]). Logo, os 18 px do nome e os 14 px do story não vêm do delta do Codex.
- **O título "28 px" não confere com o token.** `--store-text-title` é `clamp(1.375rem, 1.1rem+1.6vw, 1.75rem)`, o que dá cerca de 23,8 px a 390 px. Se o DOM mediu 28 px, a regra vem de outro lugar. **NÃO VERIFICADO** por mim.
- **As alturas não foram remedidas.** Não remedi as alturas dos cartões (172-240 px) nem a home de 11.343 px, porque estou sem navegador. Ficam **NÃO VERIFICADAS** nesta checagem.

**Severidade corrigida:** minor. A diferença de densidade é real como direção, mas a causa principal é uma decisão de acessibilidade da onda 0.

### 4. [major → REFUTADO] Avatar de conta removido da capa, contra a regra "never hidden" do plano

**Os fatos conferem:**

- O diff `6ed5a6f8..93a5a9d9` de `App.tsx` remove `<button className="shop-home-avatar" …>`.
- O plano, linha 88, diz "Never hidden".

**Mas foi pedido explícito do dono.** Em 01/10 04:27 ele escreveu: "tem o icone de conta em cima no canto superior direito e a aba embaixo, só deixe a de baixo".

**A conta continua alcançável:**

- no celular, pelo `TabBar.tsx:34` (`step: "account"`);
- no desktop, pelas `.shop-desktop-tabs`.

**Resíduo:** as regras `.shop-home-avatar` em `shop-app.css:32-33,57` ficaram órfãs ("regra sem classe"), e o plano precisa ser atualizado.

**Severidade corrigida:** none (minor pela folha morta).

### 5. [major → REFUTADO] Teaser do Clube diverge do desenho em tamanho, paleta e conteúdo

**Os fatos conferem:**

- `shop-loyalty-teaser.css` existe;
- o asset `public/assets/club-rewards-v1.webp` existe;
- o desenho T:207-216 é uma faixa escura.

**Mas a divergência foi pedida pelo dono, que manda sobre o desenho:**

- 05:44: "o modo que fica o clube ali tem que ser mais elaborado com algumas imagens 3d igual ao clube ifood mesmo".
- 09:11: "melhorar muito o desing desse banner de clube que fica no meio do cardápio".

As cores são configuráveis por filial: o PR #406 fala em "upload, mensagem, cores, destino". Portanto, o verde não é um defeito fixo.

**O que é defeito de verdade** está no achado 9: texto de 9,6 px e folha fora de camada.

**Severidade corrigida:** none.

### 6. [blocker → major] Gates obrigatórios vermelhos na main; #406–#408 mesclados sem prova local completa

**Mantido. Reproduzi na main atual:**

- 6 falhas em 1.365 testes (lista no topo).
- As duas folhas que nasceram em `e0b5f744` (#406) são `shop-approval-motion.css` e `shop-loyalty-teaser.css`. Conferi com `git log --diff-filter=A`.
- `gate-local.mjs:1408-1416` roda `check-frontend-contracts --app=menu --test-only`.
- O corpo do PR #406 (`gh pr view 406`) cita só "testes focados … UI 69/69" e não menciona `gate:local`.

Não reexecutei os dois perfis do `check-menu-browser-quality`. As falhas estão nos JSON do analista D, e as reli.

**Severidade:** o gate vermelho bloqueia o próximo merge pela regra da casa, mas não quebra nada em produção. Por isso **major**, não blocker. O merge seguinte (`b15e1671`) também entrou com a suíte vermelha: o gate continua em 6 falhas.

### 7. [major] Gate não consegue mais percorrer o cartão: sem prova automática de navegador do cartão na main

**Mantido.** O `online-analise.json` mostra:

- `"mobile/card-online: percurso interrompido: MENU_TAP_FAILED:.shop-co__block input[type='tel'][0]: elemento sem area visivel"`;
- `provider.tokenRequests: 0` e `sdkLoaded: false`.

O botão novo existe (`CardPaymentForm.tsx:656`, `className="shop-cardpay__confirm"`). Já `grep -c shop-cardpay__confirm scripts/check-menu-browser-quality.mjs` dá **0**. O Pix chega a `confirmation {visible:true, title:"Pague com Pix", total:"R$ 32,00"}`.

**Ressalva:** isto prova que **falta a prova**, não que o cartão esteja quebrado. Pelo critério do dono ("não pode parar de funcionar"), o cartão em produção (`card.mode:"offered"`, `environment:"production"`) segue **NÃO VERIFICADO** de ponta a ponta.

### 8. [major → minor] Home acima do teto da campanha e JS total acima de 246.525

**Mantido nos números:**

- local: `entrada 94503 > 93715` (93.715 = `HOME_BASELINE_BROTLI` 81.427 + 12 KiB) e JS total 246.907 > 246.525;
- produção: `curl -H "Accept-Encoding: br"` em `index-DVKAvrL0.js` → `Content-Length: 94521`;
- `App.tsx:8` importa `table-lifecycle` de forma estática, e `:1669/:1703/:1800` importam o mesmo módulo de forma dinâmica. O import dinâmico é, portanto, inócuo.

**Correção do subitem "o reaperto D1 não foi feito":** é impreciso. O histórico de `performance-budget.test.mjs` mostra:

| Commit | `totalJs` |
|---|---|
| `350cb905` | 256 KiB |
| `d38bfa14` | 212.970 + 8 KiB = 221.162 (**o reaperto D1 FOI feito**) |
| `fad1d80f` | 238.333 + 8 KiB = 246.525 (**subido de novo**) |

Depois disso, a #406 passou dos dois tetos sem tocar no teste.

**Severidade:** o estouro é de 788 B na entrada (0,8%) e de 382 B no total, com efeito desprezível para o cliente. O que pesa é o gate vermelho, que já está no achado 6. **Minor.**

### 9. [major] Banner do Clube fora de @layer e com texto de 9,6–12 px em produção

**Mantido:**

- `shop-loyalty-teaser.css:1` começa com `.shop-club-teaser{…}`, sem `@layer`;
- os tamanhos são `.6rem` (9,6 px) no eyebrow, `.64rem` (10,24) no convite, `.66rem` (10,56) na taxa, `.7rem` (11,2) e `.75rem` (12);
- o teste 59 falha nas linhas 3, 5, 6, 7, 10 e 12;
- em produção, `assets/index-CffgTtd1.css` contém `shop-club-teaser__eyebrow{…font-size:.6rem…}`.

Texto abaixo de 10 px num banner de conversão, que ainda ganha da camada de acessibilidade, justifica **major**.

### 10. [major] INP no celular de 40 ms para 248–264 ms, determinístico

**Mantido:**

- a linha de base `scripts/baselines/menu-browser-quality.json` → `pub03Performance` traz `mobile-360-light.inpMs: 40` e `mobile-390-light.inpMs: 40`;
- `online-analise.json` mede `INP 264ms (mediana de 3 rodadas: 264, 264, 264)` e `256ms (248, 256, 264)`;
- `beta-analise.json` mede 248 e 256 ms;
- o alvo está em `CheckoutScreen.tsx:1905-1909`: `<details className="shop-co__optional" … onToggle={(e)=>setNoteOpen(e.currentTarget.open)}>`.

### 11. [major → minor] Sonda ainda espera "Desfazer" que a #408 removeu corretamente

**Mantido nos fatos:**

- `beta-analise.json` traz `"mobile:cart-eight-items: coveredControls piorou de 0 para 1 — ["Desfazer depois de remover na camada: nao renderizado"]"`, e o mesmo no desktop;
- `check-menu-browser-quality.mjs:2757-2776` ainda procura o "Desfazer";
- `grep -c Desfazer "Loja App.dc.html"` dá 0.

A remoção foi pedido do dono (12:34 e 13:11: "remova ele na verdade, nao gosto disso"). O produto está **certo**. O defeito é só a sonda desatualizada, e ele já entra no gate vermelho do achado 6. **Minor.**

### 12. [major, impacto NÃO VERIFICADO] Checkout de página única no desktop: "Fazer pedido" e "+ Adicionar mais itens" não chegam à janela

**Mantido como falha do gate.** Só o cenário `desktop-light` tem `coveredControls` = 2 nos dois perfis. Os 3 cenários móveis têm 0.

O próprio analista desmentiu o problema na variante STEPS, ao vivo. A variante de página única em produção continua **NÃO VERIFICADA**, e eu também não pude abrir o navegador.

O mecanismo é plausível: `CheckoutScreen.tsx:1182` só aplica `data-checkout-flow` quando `!wide`, e no desktop vale a grade antiga. Mantenho **major** porque, se for real, o botão de pagar fica inalcançável. Precisa de reprodução ao vivo numa filial com `checkout: "SINGLE"` antes de ser tratado como bug do produto.

### 13. [major → minor] App.tsx componente-deus e testes que recortam o código-fonte por comentário

**Mantido:**

- `wc -lc App.tsx` dá 2.967 linhas e 153.497 B, contra 2.478 linhas e 99.132 B em `1ed8e8ad`;
- 45 `useState`, cerca de 30 `useEffect(`, 47 linhas com mais de 200 caracteres;
- `checkout-account-gate.adversarial.test.mjs:9-15` faz `source.slice` entre `// [freeze:submit:start]` e `:end` e transpila o recorte.

**Severidade:** dívida de manutenção, sem efeito para o cliente hoje. **Minor.** O padrão de recorte por marcador nasceu nas specs de congelamento da onda 0; o Codex o reutilizou.

### 14. [blocker] Paginador algorítmico corta a configuração em 42 páginas (desktop) e 73 (celular)

**Mantido.**

O código:

- `storefront-workspace-layout.ts:4-30` (`packStorefrontPages`) e `:52-56` (seletores FIELD/GROUP/LEAF);
- `storefront-workspace.css:174-184`, com `.sfw__flow{display:contents !important}` e `[data-sfw-hidden="true"]{display:none !important}`.

O `report.json` das capturas (head `93a5a9d9`):

| Tamanho | Total | Sem a prévia | Atendimento |
|---|---|---|---|
| 1440×900 | 45 páginas | 42 | 8 |
| 390×844 | 77 páginas | 73 | 14 |

No celular, as páginas 4 a 8 de atendimento são "Terça-feira", "Quarta-feira", …, "Sábado", uma por página. No desktop, a captura `1440-light-01-aparencia-p2of4.png` mostra a página só com o "Logo".

A origem foi o pedido "não quero scroll" (09:09-09:16), mas a execução contraria o objetivo central do dono para a aba ("MUITO fácil de configurar"), e o dono a declarou "muito ruim". **Blocker** pelo critério "objetivo do dono não cumprido". Nada quebra em produção.

### 15. [blocker → major] A prévia deixou de ficar ao lado do formulário e é cortada em 3-4 páginas

**Mantido:**

- `StorefrontPanel.tsx:566-574`: o botão alterna "Ver prévia" e "Voltar aos ajustes";
- `storefront-workspace.css:332-355`: a prévia só aparece no lugar das seções e vira `display:contents`;
- `1440-light-90-previa-p2of3.png` (que vi) mostra a prévia picotada, sem moldura de celular, com os produtos e o ícone de sacola gigante;
- a captura anterior `ondas/evidence/wave4-admin/1280-light-phone-draft.png` existe.

**Severidade:** é a mesma causa do achado 14 (o paginador). A prévia ainda funciona, só que mal. **Major**: corrigir o 14 resolve boa parte.

### 16. [major] Avisos de pagamento dizem o contrário da produção

**Mantido:**

- `pt-BR.settings.ts:659` diz "Dinheiro, cartão e Pix na entrega estão sempre disponíveis". Mas `StorefrontPanel.tsx:1048+` tem chaves para ligar e desligar o dinheiro e os outros, e `/s/design` em produção traz `onDeliveryPayment {cash:true, card:false, pix:false, voucher:true}`.
- `:712-713` diz que o cartão "só aparece para o cliente quando o recurso for liberado". Esse aviso é renderizado incondicionalmente dentro do bloco do cartão (`StorefrontPanel.tsx:949-952`), mas em produção o cartão está `card.mode:"offered"`, `environment:"production"`.
- O aviso do Pix (`:1011-1014`) também é incondicional e fala no condicional.
- `git log -L` confirma a origem em `eb4f1203`, de 26/08, anterior à campanha.

**Severidade:** é texto antigo que a reforma da aba manteve, e ele engana sobre quais pagamentos o cliente realmente tem. Mantenho **major**, com a nota de que **não é regressão do delta**.

### 17. [major → minor] Checklist sempre mostra "4 de 4" e fica no último assunto

**Mantido em parte:**

- `storefront-v5-state.ts:36-86` marca logo, capa e horário com `required:false`;
- o item "address" é só `Boolean(data.slug)`;
- a captura `1440-light-15-publicacao-p1of2.png` (que vi) mostra "4 de 4 itens básicos configurados", com o ícone do link órfão.

O "sempre" é exagero: `catalog` depende de `configured.catalog`, e uma filial sem produtos fica em 3/4. O arquivo nasceu nos commits do Codex (`4a99be45`/`736d2c87`) e não existia em `1ed8e8ad`.

**Severidade:** é um sinal falso de completude num widget de orientação. **Minor.**

### 18. [major] Quatro níveis de navegação, três deles `<select>`, e a barra lateral de Configurações some

**Mantido:**

- `<select>` em `StorefrontPanel.tsx:583` e `:602` e em `StorefrontWorkspace.tsx:293`, mais o seletor compacto "Loja online" de `SettingsSectionNavigation` (`compact`, `:49+`);
- as capturas de 1440 e 390 mostram os quatro níveis;
- `storefront-setup.ts:5-17` lista **16** tarefas, e não as 21 do PR.

Não recontei os cliques um a um.

### 19. [major] O picotador desmonta componentes (filtros, link, upload, unidades)

**Mantido.** Vi duas capturas:

- `1440-light-10-cupons-p1of1.png`: Todos, Ativo, Pausado, Agendado e Vencido viram 5 botões de largura total, empilhados;
- `1440-light-15-publicacao-p1of2.png`: o ícone do link fica sozinho no rodapé da página 1.

É consequência direta do achado 14. Mantenho **major** porque deixa a aba visualmente quebrada.

### 20. [major] Prévia não é fiel: cor da loja ignorada, 2 produtos e tema local

**Mantido no essencial:**

- `StorefrontPreview.tsx:159-162` fixa `background: STOREFRONT_GRADIENTS.ember` no topo. A loja pública deriva o topo da cor da filial (`apps/menu/src/state/accent.ts`, `heroEnd`), e `/s/design` usa `accentColor:"#4f52b8"`.
- `:93-96` usa a cor da filial só em `--ros-sfv-accent`, ou seja, nos detalhes, não no topo.
- `:281` tem `products.slice(0, 2)`.
- `:60` tem `useState(false)` para o escuro e ignora `data.theme`.

**Ressalva:** o "botão mostra o estado e não a ação" é fraco. O botão tem `aria-pressed`, e o padrão botão-alternável com rótulo de estado é aceitável. O resto se sustenta.

### 21. [major] O FAB da Sinapse tapa o botão "Próximo" em todas as telas

**Mantido.** Vi `1440-light-01-aparencia-p2of4.png` e `1440-light-90-previa-p2of3.png`, que mostram "Próxim" cortado. O FAB cobre o centro e a direita do botão. Vi também `390-light-07-pagamento-p1of6.png`, onde o mesmo acontece.

O botão é o controle principal do paginador, e um toque no centro abre a Sinapse.

### 22. [major] Gates de i18n e de tokens vermelhos na main por arquivos da aba; nenhum caso de navegador cobre a aba

**Mantido. Reproduzi:**

- `check-i18n-adoption.mjs` dá exit 1, com `StorefrontClubTeaserEditor.tsx (13) / StorefrontPanel.tsx (5) / StorefrontWorkspace.tsx (4)` e mais o JSX cru e as props;
- `check-token-adoption.mjs` dá exit 1, com `"components/settings": hex literais em TSX subiram 0 → 6`;
- os dois estão em `gate-local.mjs:1383` e `:1388`;
- `check-web-browser-quality.mjs:160-165` visita só `/app/settings` e `/app/settings/subscription`, e `grep -i storefront` só acha mocks de API.

Exemplo de texto cru: `StorefrontWorkspace.tsx:318-320`, `Página {…} de {…}`.

### 23. [major → minor] Campos fora da página atual ficam display:none: Ctrl+F e leitor de tela não os encontram

**Mantido:**

- `storefront-workspace.css:182-184` tem `display:none !important`;
- a compensação é o `role="status"` em `StorefrontWorkspace.tsx:318-320`;
- o `MutationObserver` observa `attributeFilter: ["open","disabled","aria-invalid","src","value"]` com `subtree` e `characterData` (`:142-148`). O React sincroniza o atributo `value` dos inputs controlados, então re-paginar a cada tecla é **plausível, mas segue NÃO VERIFICADO**.

**Severidade:** é consequência direta do achado 14 e some quando ele for corrigido. **Minor.**

---

## O que deu CERTO (confirmado nesta verificação)

- **Senha de 5 caracteres:** o pedido do dono das 13:36 foi atendido e publicado em cerca de 1 h40. O DTO usa um validador próprio de 5 a 128, há specs novas de comportamento e de integração, e o chunk em produção traz o texto novo.
- **Conta obrigatória é opcional por filial.** O padrão é `false` no schema e na migration; só a piloto `design` a liga. Isso cumpre o pedido do dono sem impor a regra às outras lojas.
- **Pedidos do dono atendidos fielmente:**
  - remoção do avatar do topo;
  - remoção do "Desfazer", anunciado na região viva em vez de um toast;
  - Clube "estilo iFood" com arte 3D e cores configuráveis;
  - checkout em etapas.
- **Pix no gate de navegador:** chega à confirmação "Pague com Pix R$ 32,00", com o código Pix presente, pintado e alcançável.
- **Cartão no ar com chave de produção** (`card.mode:"offered"`, provider `mercadopago`, `environment:"production"`). Falta a prova automática (achado 7).

## Resumo das severidades corrigidas

| # | Analista | Verificador |
|---|---|---|
| 1 | major | refutado (pedido do dono, chave por filial, senha já corrigida) |
| 4 | major | refutado (pedido do dono) |
| 5 | major | refutado (pedido do dono) |
| 6 | blocker | major |
| 15 | blocker | major |
| 2, 3, 8, 11, 13, 17, 23 | major | minor |
| 14 | blocker | blocker (mantido) |
| 7, 9, 10, 12, 16, 18, 19, 20, 21, 22 | major | major (mantido; 12 com impacto em produção NÃO VERIFICADO; 16 é anterior à campanha) |
