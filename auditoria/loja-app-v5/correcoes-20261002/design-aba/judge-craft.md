# Juiz CRAFT — aba Configurações › Loja pública (3 protótipos)

Data: 02/10/2026. Lente: designer de produto sênior + engenheiro de front-end, olhando acabamento visual, acessibilidade e o que dá para construir em `apps/web` com o Aurora.

Fontes usadas: o brief (`00-brief.md`), os três README, **todas as capturas de cada `shots/`** que importavam para a nota (Início 1440/1280/390 nos dois temas, Marca, boas-vindas, banner do Clube, horários, como recebe, cupons, primeira vez), as capturas "antes" (`admin-captures/`) e a loja real (`C-shots/01`, `02`, `13`; `EV/S1-*`).

Além disso, **medi tudo de novo, sem usar a bancada de cada autor.** O script é `scratchpad/judge-craft/probe.mjs` e roda no Chrome headless por CDP. Foram 24 estados equivalentes por protótipo, em 1440×900, 1280×800 e 390×844, ou seja, 72 por protótipo. Em cada estado medi:
- rolagem da página;
- conteúdo cortado por `overflow:hidden`;
- rolagem interna;
- reticências;
- campos com fonte < 16 px.

O texto visível de ~25 painéis por protótipo foi extraído com `textdump.mjs` para conferir campo a campo. A regra do 1º pedido foi conferida no servidor da working tree, em `services/api/src/coupons/coupons.service.ts:914-1018`.

## Notas

Peso: facilidade ×3, beleza ×2, completude ×2, sem rolagem ×1, prévia ×1, viabilidade ×1. O total vai até 100.

| Protótipo | Facilidade | Beleza | Completude | Sem rolagem | Prévia | Viabilidade | **Total** |
|---|---|---|---|---|---|---|---|
| 1 · Estúdio (celular no centro, clicar no que se vê) | 7,5 | 8 | 9,5 | 9 | 9 | 7 | **82,5** |
| **2 · Cockpit (trilho + quadro de cartões + gaveta + prévia fixa)** | **8,5** | **8,5** | **9,5** | **9,5** | 8 | **8,5** | **87,5** |
| 3 · Monte sua loja (jornada guiada + índice com busca) | 8,5 | 8 | 9 | 8,5 | 6,5 | 7,5 | **82** |

**Vencedor: Protótipo 2 (Cockpit)**, recebendo os enxertos listados abaixo.

## O que eu medi (independente)

| | P1 | P2 | P3 |
|---|---|---|---|
| Página rolando (72 estados) | 0 | 0 | 0 |
| Conteúdo cortado por `overflow:hidden` (fora o enfeite do Clube) | 0 | 0 | 34. Rodapé de ajuda cortado a 1280 em quase todo passo ("Salva sozinho quando você sai do…"), faixa do Início cortada, tickets de cupom 7 px |
| Rolagem interna escondida | 1 (banner do Clube a 1280: `.panel-body` +64 px) | 0 | 0 |
| Textos com reticências | 188, a maioria do trilho só de ícones a 1280 | 97 | 139 ("Maquin…", "Pix na …", "Produtos e fotos · 3 se…") |
| Campos com fonte < 16 px | 16 (horas da semana a **13,5 px**, campo de 20 px de altura) | 14 (horas a **15 px**) | 0 |
| Erros de JS | 0 | 0 | 0 |

Os três cumprem "sem rolagem de página" de verdade e nenhum pagina formulário. O P2 é o único que passa limpo também nas medições que nenhum autor fez: corte escondido e rolagem interna.

## Leitura por protótipo

### P1 · Estúdio — 82,5

**O que tem de melhor**
- A prévia mais fiel dos três. Usa a foto real do salmão e o logo Fishshop, e o nome na capa é "Design", que está correto. O cabeçalho compacto aparece quando a loja rola, e o banner do Clube reproduz "Mais sabor. Mais vantagens." igual ao `C-shots/13`.
- A prévia navega sozinha e **realça a parte afetada**: o seletor Retirada/Entrega ganha contorno quando "Como recebe" abre.
- Clicar no logo, no banner ou no pop-up do celular abre o painel certo.
- Foi o único a **acertar onde aparece o "Nome da rede"** ("na conta e na finalização"), e isso bate com o código da loja (`M/screens/CheckoutScreen.tsx:1408`, `LoginScreen.tsx:79`). O brief estava errado nesse ponto.
- O cupom de boas-vindas tem os 3 passos "Testar como cliente novo", com a sacola de fotos reais, e o passo 3 liga "Exigir conta" à regra de quem tem conta.

**Onde perde**
- Densidade. São cinco colunas depois do trilho do app: assuntos, "Telas da loja", celular, "Quem está vendo/Simular horário" e o inspetor.
- A 1280, o trilho de assuntos vira **só ícones** (um leigo perde os rótulos), o celular cai para 274 px e o texto da loja fica com ~10 px.
- Os controles da prévia ocupam o lugar nobre da tela. "Simular horário" tem alvos de 17 px de altura.
- As áreas viram uma lista estreita dentro do inspetor, e não um quadro com imagens. Pagamentos tem chips desalinhados ("✓Pix" encavalado), e metade do inspetor fica vazia em vários painéis.

**Viabilidade**
- O clique no celular exige um mapa de pontos clicáveis no renderizador para cada elemento editável.
- A **capa com alvo de enquadramento não existe na API**. `focalX/Y` só existem em `StorefrontBanner` e `MediaAsset`, e o README não marca isso como "exige backend".
- O "ticket médio R$ 54" é inventado e não está marcado.

### P2 · Cockpit — 87,5 (vencedor)

**O que tem de melhor**
- É a tradução mais limpa do brief §8.2: trilho com rótulos, Início respondendo em 0 cliques, quadro de até 6 cartões com valor e imagem, gaveta com abas nomeadas por cima do quadro e **prévia fixa que nunca é coberta**.
- Hierarquia calma e tipografia grande. Cada painel diz "O cliente vê em: …", o que é ótimo para leigo.
- O rodapé diz qual dos dois modos de gravação vale ("salva ao sair" × "salva pelo botão").
- A prévia do link no WhatsApp, dentro da Marca, é um achado.
- Teve a medição mais limpa e mapeia **as chaves reais da API**, o que deixa a implementação e o verificador rastreáveis.
- A Sinapse é preservada.
- O editor do banner do Clube ficou intacto como referência.

**Onde perde**
- A 1280 alguns cartões ficam ralos: muito branco, miniaturas de banner minúsculas, texto com reticências. As bolinhas de recompensa do Clube saem pela borda do cartão.
- O celular da prévia deixa o conteúdo passar por baixo da ilha e da barra de status quando a loja rola ("Pratos" e a fileira de stories colidem com a ilha).
- O Switch "ligado" é **verde**, mas o `Toggle.tsx` do Aurora é cor de marca.
- No cupom de boas-vindas, **não liga "Exigir conta" à regra**. Esse é o ponto do pedido de hoje e está detalhado nos itens obrigatórios.
- Na primeira vez, a prévia mostra um 404 cinza em vez do rascunho da loja.

### P3 · Monte sua loja — 82

**O que tem de melhor**
- A melhor linguagem para leigo: títulos em forma de pergunta ("Quando você atende?", "Como o pedido chega ao cliente?").
- A primeira vez é excelente: "Sua loja online em 8 passos · cerca de 15 min".
- Horários aparecem como **linha do tempo 0–24 h** com marca de "agora".
- Retirada, Entrega e Na mesa viram 3 cartões grandes.
- O programa do Clube vira uma **frase com lacunas**.
- "Todas as configurações" é **um índice de 85 ajustes com o valor atual e busca (`/`)**. É o melhor seguro de completude e de "achar qualquer coisa" dos três.
- No cupom, a conferência "'Exigir conta' está ligado → vale a regra de quem tem conta" é verdadeira na Fishop.

**Onde perde**
- A prévia é a menos fiel: logo, capa e pratos são **ilustrações**, e não as fotos reais.
- Põe o **nome da rede ("Fishop Peixaria") na capa**, que é errado segundo o código da loja, e chama esse campo de "Nome da loja".
- Tem cortes e reticências a 1280.
- O rodapé "Voltar / Continuar · próximo passo" com "passo 2 de 5" lembra o paginador que o dono odiou, mesmo sendo por assunto e não por altura.
- No dia a dia de uma loja já pronta, a jornada "8 de 8" vira ruído.
- Esconde a Sinapse no celular. É permitido, mas é uma decisão de produto.
- Não usa os nomes das chaves reais, o que dá mais trabalho de mapear.
- O programa do Clube e o frete grátis aparecem como "salva sozinho", mas são objetos compostos que, pelo motor, gravam por botão.

## O ponto do pedido de hoje: cupom × aparelho sem conta

Esta é a regra do servidor na working tree, que **ainda não está em produção**. A produção ainda conta qualquer pedido do mesmo IP do proxy (comentário X11 em `coupons.service.ts:960-975`).

- **Sem conta**: o 1º pedido é decidido pelo **telefone digitado nesta filial** e pelo **IP só quando esse IP já levou um cupom de 1º pedido nas últimas 24 h**.
- **Com conta**: o 1º pedido é decidido pela **conta na rede inteira** mais o **telefone digitado nesta filial**. O IP **não entra** (`isFirstOrder`, linhas 914-954).
- **O aparelho em si não conta para nada.**
- **Na Fishop, "Exigir conta" está ligado.** O visitante novo vira "com conta" na finalização, e então a dica "mesmo Wi-Fi, 24 h", que os três protótipos destacam, **não se aplica a essa loja**.
- O suspeito mais provável num teste do dono em vários aparelhos é **o mesmo telefone digitado em todos**. O outro é a regra antiga do IP do proxy, que é a que está em produção.

Por isso o cartão de boas-vindas da casa nova precisa começar por esta frase: **"Quem decide é o telefone (e a conta), não o aparelho."** O resto vem condicionado ao estado real de "Exigir conta" e à versão da regra que estiver em produção.

## Enxertos no vencedor (P2)

**Do P3**
1. **Índice "Todas as configurações" com busca (`/`)**, com o valor atual e o clique levando ao painel e à aba certos. Fica acessível pelo trilho e pela tecla `/`.
2. Títulos de painel em forma de **pergunta**, com o "O cliente vê em:" do P2 logo abaixo.
3. **Linha do tempo 0–24 h** em Horários › Semana, com marca de "agora" e edição do dia no lugar.
4. Em "Como recebe", **3 cartões grandes** com o estado S3 em cada um.
5. **Programa do Clube como frase com lacunas.**
6. **Primeira vez como jornada** de 8 passos com tempo estimado, mostrada só enquanto a loja não está no ar.
7. No cupom de boas-vindas, a lista ao vivo **"O cliente vê o pop-up?"**, incluindo a conferência de "Exigir conta".

**Do P1**
1. **Clicar no celular abre o painel certo**, como caminho secundário: etiqueta "✎ Logo" ao passar o mouse.
2. A prévia **rola até a parte afetada e a realça**.
3. **"Simular horário: Agora / Fechada / Pausada"** na prévia, com alvos de 44 px.
4. Os **3 passos "Testar como cliente novo"** (pop-up → sacola com fotos → finalização), com QR e a dica de janela anônima.
5. O cabeçalho compacto da loja ao rolar.
6. **"Experimentar a cor na prévia (não muda a loja)".**
7. O texto correto do "Nome da rede".

## Itens obrigatórios no vencedor

1. **Cupom de boas-vindas, aba Quem ganha.**
   - Abrir com "o aparelho não conta: conta o telefone digitado (e a conta)".
   - Quando "Exigir conta" estiver ligado, dizer que o visitante vira cliente com conta e que vale a regra da conta (rede inteira + telefone nesta filial, sem IP).
   - Mostrar a dica de "mesmo Wi-Fi 24 h" **só quando a loja aceita pedido sem conta**.
   - A dica de teste passa a ser "um telefone que nunca pediu nesta filial (e, sem conta, outra internet)".
   - A frase só vai para a tela depois que a regra da working tree estiver mesclada e em produção. Até lá, dizer o que a produção faz.
2. **Prévia, área segura do celular.** Usar barra de status e ilha fixas com o conteúdo rolando por baixo **de uma superfície opaca**. Hoje "Pratos" e os stories colidem com a ilha.
3. **Switch único do Aurora.** Usar `Toggle.tsx` com `--ros-brand-action` e alvo ≥ 44 px, ou propor a troca de token para o sistema inteiro. Nunca deixar verde só nesta aba.
4. **Campos ≥ 16 px.** As horas da semana estão a 15 px e o contrato `settings-center-contract` exige 16.
5. **Alvos ≥ 44 px** nas linhas do checklist "Pronta para vender" (hoje 24 px de altura), no link "Pedidos falsos? Modo defensivo" e nos chips clicáveis.
6. **Cartões a 1280 sem vazio e sem reticência no valor.** As miniaturas de banner devem ter a proporção real de 2,5:1 e ocupar o cartão. A primeira linha de valor nunca pode ser cortada, e só texto secundário pode sumir (o verificador confere a semântica, não só o corte). As bolinhas de recompensa do Clube não podem sair da borda.
7. **Marca › Fotos.** O logo precisa de "Trocar" além de "Remover". O botão não pode cobrir o logo, e o recorte circular não pode cortar o logotipo.
8. **Primeira vez.** A prévia mostra o **rascunho** com o selo "Fora do ar", e não um 404 cinza. O 404 fica só como estado "o que o cliente vê se abrir o link agora".
9. Nada de dado inventado sem marca: "ticket médio", contador de recusas e alvo de enquadramento da capa ficam como "exige backend" ou ficam de fora. **A capa usa o recorte 16:9 que já existe.**
10. **Contraste AA** dos selos sobre a cor da filial e nos dois temas, conferido com a bancada (o P2 mede corte, não contraste). Foco visível sem a "segunda borda" reprovada.

## Arquivos

- Medição independente: `C:/Users/Luiz/AppData/Local/Temp/claude/C--Users-Luiz-Documents-GitHub-MaWall/3af1ba94-91c0-454b-8072-d8dffe519426/scratchpad/judge-craft/`
  - `probe.mjs` e `probe-p1.json` / `probe-p2.json` / `probe-p3.json`
  - `textdump.mjs` e `dump-p*.txt`
  - `shots/p*-<largura>-<estado>.png`: 216 capturas
