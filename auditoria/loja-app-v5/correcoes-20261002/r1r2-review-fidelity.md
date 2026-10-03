# R1 + R2: revisão de fidelidade e UX da aba Loja pública (02/10/2026)

Revisor independente de fidelidade ao desenho e de experiência de uso. Só leitura: escrevi apenas este relatório e o que está em `r2-review-ux/`. Não houve `git`, `install`, Railway nem mudança em código do produto.

**O que foi medido**
- O painel **real**, ou seja, o `apps/web/dist` do build hermético das 15:00:58. Nenhum arquivo de `apps/web/src` é mais novo que ele (`find -newer` vazio). É o mesmo `dist` que o integrador mediu em `r1r2-gate.md`.
- A infraestrutura é a mesma do gate de navegador: preview comprimido, Chrome headless, CDP e a fixture autenticada da loja Design.
- A régua de "não rolar, não cortar" é a **própria função do gate**, `browserStorefrontBench`, que o script lê do `check-web-browser-quality.mjs`.
- Por cima da fixture pus uma camada **só desta revisão**:
  - as fotos do desenho (logo, capa e 10 pratos), 10 mesas, a conta do Mercado Pago ativa, banners e stories ativos;
  - estados que a fixture não tem (fechada, pausada, fora do ar, conta exigida que não vale, imagens desligadas, sem IP confiável, falha de leitura);
  - um modo "grava de mentira" (PUT responde 200 ou 400), para ver a gravação no elemento e contar toasts.
- Os transbordos do §2 foram medidos de novo **sem** essa camada, só com a fixture do gate, e se confirmaram.

**Ferramentas e recibos** (tudo em `auditoria/loja-app-v5/correcoes-20261002/r2-review-ux/`)
- `review.mjs`, com três modos:
  - `shots`: 79 capturas pareadas com o desenho, em `shots/rv-*.png`, com medidas em `shots/shots.json`;
  - `sweep`: a varredura de 390 estados, em `sweep/sweep.json` e `sweep-run.txt`;
  - `probes`: as sondas.
- `probes.mjs`: 30 sondas de teclado, foco, leitor de tela, gravação, Sinapse, índice, inventário e clique real. Os resultados estão em `probes/probes*.json` e as capturas em `probes/pr-*.png`.

---

## Veredito: **ainda não está "incrível e muito fácil"**. Um bloqueador e cinco problemas maiores; o resto é polimento

O que está muito bom, e medido:
- O desenho foi seguido com rigor no Início, nos 6 quadros, no Presente de boas-vindas, no índice e no celular.
- Zero rolagem de página nos 3 tamanhos e nos 2 temas.
- Zero toast. A gravação aparece no elemento ("Salvo às 15:41") e no trilho ("Tudo salvo · 15:41").
- As confirmações acontecem no lugar, com o foco em "Manter".
- O teclado está correto na gaveta.
- A decisão da Sinapse foi aplicada.
- Os contratos c1, c3, c4 e c5 viraram funções reais. Não sobrou nenhum "exige servidor".
- Os 88 itens do índice abrem o painel e a aba certos.

O que impede o "muito fácil":
1. **O gesto principal falha.** Clicar ou tocar no cartão, fora do título, não abre nada. Isso inclui o "Editar ›" (**B1**).
2. **O "sem rolagem" do desenho não vale dentro dos editores.** São 8 estados com o corpo da gaveta rolando de 15 a 430 px (**M1**).
3. **Abrir um banner sem mexer em nada deixa a aba dizendo "Alteração não salva"** e a prévia com "Rascunho" (**M2**). Além disso, o editor mostra a arte pronta como "Foto" vazia (**M3**).
4. **Dois contornos no foco** dos campos de Cupons, Clube, Avaliações e Privacidade, contra o pedido do dono de 01/10 (**M4**).
5. **A busca do índice não acha "cupom"**, que é a palavra que ela mesma sugere (**M5**).

Nenhum desses vermelhos mexe em pagamento nem em gravação: são de casca e de apresentação, e cada um tem conserto pequeno (abaixo).

---

## 1. Achados, do mais grave ao mais leve

### B1 · BLOQUEADOR: clicar ou tocar no cartão do quadro só funciona no título; o "Editar ›" não faz nada

**Prova.** A sonda `clique-real-cartoes-*` usa mouse e toque **reais** do CDP (`Input.dispatchMouseEvent` e `dispatchTouchEvent`), não `element.click()`. Ela clicou em cada cartão dos 6 quadros:
- **30 de 30 cartões, nos dois casos (mouse a 1440, toque a 1024): o meio do cartão dá "nada abriu"; o título abre o painel.**
- A sonda `mouse-diagnostico` registra a sequência: `pointerdown/mousedown` no `BUTTON.sfx-card__open`, depois `mouseup/click` no `ARTICLE`.
- O "Editar ›" (`SummaryCard.tsx:103`) é um `span aria-hidden`, e o cartão inteiro depende do `::after` do botão.
- No celular (`.sfx-mcard`, botões inteiros) funciona: 3 de 3.

**Causa (provada).**
- A regra global de `styles.css:245`, `button:not(...):active:not(:disabled) { transform: translateY(1px) }`, põe `transform` no `.sfx-card__open`.
- Com `transform`, o botão vira o bloco de contenção do próprio `::after { position:absolute; inset:0 }` (`storefront-shell.css:774`).
- No `mousedown`, a sobreposição encolhe do tamanho do cartão para o tamanho do título.
- O `mouseup` cai fora do botão, e o `click` vai para o `<article>`, que não tem ação.
- Na mesma página, com `transform:none` no `:active` do botão, "Sobre e contato" e "Marca" abrem (sonda `clique-real-causa`: `semCorrecao: nada abriu`, `comCorrecao: sobre`).

**Por que nenhum gate viu.** O caso `settings-storefront` (`browserStorefrontStep`) e os testes de comportamento abrem o cartão com `.click()`, e esse clique não passa pelo `:active`.

**Conserto**, um destes:
- (a) no `styles.css:245`, acrescentar `:not(.sfx-card__open)` ao seletor global, que já tem exceções do mesmo tipo para o mapa;
- (b) em `storefront-shell.css`, `button.sfx-card__open.sfx-card__open.sfx-card__open:active:not(:disabled){transform:none}`. A especificidade precisa passar de (0,5,1);
- (c) pôr o `onClick` no `<article>` (ignorando cliques em controles internos, como os switches de "Como recebe") e deixar o botão só para o teclado.

E **acrescentar ao gate** um clique por `Input.dispatchMouseEvent` no centro visual de cada `[data-card]`: a sonda está pronta em `r2-review-ux/probes.mjs` (`clique-real-cartoes-*`).

### M1 · MAIOR: o corpo da gaveta rola em 8 estados (SPEC §2 pede 0 a 100 %)

O integrador mediu 17 estados com painel e o gate mede 7. A varredura completa e as sondas de editor acharam o que segue. Os números são da **fixture pura do gate** (sonda `transbordo-fixture-pura-*`); com a camada rica, os números são iguais ou maiores.

| Estado | 1440×900 | 1280×800 | 390×844 | O que some sob a dobra |
|---|---|---|---|---|
| Presente › O presente | 0 | **+15** | **+253** | No celular: "Qual cupom é o presente" e "Criar outro presente" inteiros (`rv-76`) |
| Presente › Testar como cliente novo | 0 | **+74** | +49 | O passo 6 e o aviso "recusado ou cancelado não gasta o 1º pedido" (`rv-26`) |
| Clube › Banner no cardápio | 0 | **+113** | +79 | — |
| Clube › Banner › grupo **Arte e cores** | +190 | **+288** | **+420** | **As 4 cores e a conferência de contraste.** O que aparece é um campo vazio "Solte a imagem aqui", e não a arte 3D padrão com "Trocar arte", como no desenho 47 (`rv-47`) |
| Clube › Banner › "O que o cliente pode fazer" | +61 | +180 | +146 | — |
| Clube › Recompensas › Adicionar | +148 | **+178** | **+430** | — |
| Stories › editar › Leva para | +84 | +44 | 0–3 | — |
| Horários › Semana › tocar no sábado (desenho 36) | 0 | **+108** | 0 | Os dias seguintes |
| Pronta para vender (painel) | 0 | +18 | — | — |
| Privacidade › Apagar dados (conta achada) | +130 | **+230** | — | A frase de abertura (`rv-51`) |
| Clube › Programa | 0 | 0 | +10 | — |

**Conserto.**
- Usar o mesmo recurso que a integração aplicou ao `WelcomeWhy`: faixa de densidade por altura e textos secundários que somem.
- Arte e cores: miniatura da arte atual mais "Trocar arte" (o desenho 47), em vez da área de soltar de 128 px, e a grade de 4 cores numa linha.
- Recompensa nova e Presente no celular: duas colunas no desktop; linhas de conferência de uma linha no celular (o desenho 76).
- **Pôr esses 10 estados no caso `settings-storefront` do gate**, para não voltarem.

### M2 · MAIOR: "rascunho fantasma". Só abrir um banner ou story deixa a aba dizendo "Alteração não salva"

**Prova** (sonda `rascunho-fantasma-banner`, captura `pr-rascunho-fantasma.png`):
- abrir Banners e tocar em "Editar" sem mudar nada;
- o rodapé diz "**Nada mudou ainda**", mas o trilho diz "**Alteração não salva**" e a prévia mostra "**Rascunho**";
- depois de **fechar a gaveta e voltar ao Início**, os dois continuam lá;
- de quebra, o banner da prévia **perde o subtítulo** ("Use BEMVINDO10 em pedidos a partir de R$ 20" some) enquanto o editor está aberto.

**Causa.**
- `StorefrontCampaignsBlock.tsx:147-163` publica `campaignPreview` sempre que `editing !== null`, e sem `subtitle`, `focalX` e `focalY`.
- `StorefrontPanel.tsx:485-489` conta isso como `hasDraft`.
- A gaveta mantém o painel montado depois de fechar, então a limpeza do efeito nunca roda.

**Conserto.**
- Publicar só quando `dirty`.
- Mandar `subtitle` e o ponto focal.
- Limpar ao fechar a gaveta (`closePanel`) ou ao voltar para a lista.

Para um dono que ouviu "nada mudou", ver "Alteração não salva" no lugar fixo da aba é exatamente a desconfiança que o S14 existe para evitar.

### M3 · MAIOR: o editor de um banner com "Arte pronta" abre em "Foto", vazio

**Prova.**
- O banner "30% OFF no primeiro pedido" tem `gradientKey: sea` e nenhuma foto.
- Ao editar, a aba "Imagem e arte" abre com "**Foto**" marcado (`aria-checked`) e a área "Solte a imagem aqui" vazia (`rv-42`; sonda: `abaImagem: ["Foto"]`).
- O dono lê isso como "o banner está sem imagem", mas a loja mostra a arte "Mar".

**Causa.** `StorefrontCampaignsBlock.tsx:211`: `setArtMode(next.imageUrl ? "photo" : storageConfigured ? "photo" : "art")`.

**Conserto.** O banner que já existe e tem `gradientKey` sem `imageUrl` abre em "art". "Foto" fica como padrão só para banner novo com hospedagem ligada.

### M4 · MAIOR: dois contornos no foco dos campos de Clientes e promoções (regra do dono de 01/10)

**Prova.**
- `probes/pr-zoom-cupom-codigo.png`: o código do cupom em foco mostra a borda do invólucro `.sfk-inp:focus-within` (`storefront-panels.css:2966`, borda mais `inset` da marca) **e**, por dentro, desalinhado, o anel do próprio `input` (`0 0 0 2px branco, 0 0 0 5px marca`).
- Isso vale para os campos montados com `KField`/`.sfk-inp`: Cupons (10), Clube (7), Avaliações (3), Privacidade (3) e banner do Clube (1).
- As horas da semana (`.sfx-range input`, `pr-zoom-hora-sabado.png`) recebem o anel global grosso, separado da borda.
- Os campos de B (`pr-zoom-frase-marca.png`) seguem a regra: a mesma borda engrossa. O SPEC §1.2, item 19, diz: "Nos campos, a **mesma borda** engrossa, sem segunda borda".

**Conserto.**
- `.sfk-inp input:focus-visible { outline: none; box-shadow: none }` (o invólucro já mostra o foco).
- `.sfx-range input:focus-visible { box-shadow: inset 0 0 0 1px var(--ros-brand-action); border-color: var(--ros-brand-action) }`.
- Prender isso no `settings-center-contract` ou no `storefront-shell-contract`.

### M5 · MAIOR: a busca do índice não acha plural nem sinônimo, e falha na palavra que ela mesma sugere

**Prova** (sonda `indice-barra-e-busca`). O placeholder diz "Procurar: troco, QR, cupom…" e a frase de vazio diz "Tente 'troco', 'cupom' ou 'horário'".
- **"cupom" acha só "Uso dos cupons"**, e ainda assim porque o *valor* do item é "por cupom". Não acha "Cupons" nem "Presente de boas-vindas".
- **0 resultados** para: sábado, foto, entrega grátis, taxa, primeiro pedido, senha, apagar, fechar a loja, tirar do ar, tema escuro, story, agendar, avaliação, pontos, cartão salvo, aceitar sozinho.
- A navegação do índice em si está perfeita: os **82 itens das áreas** abrem painel e aba certos (sonda `indice-clica-cada-item`, lista completa no JSON), mais os 6 do Início.

**Conserto.**
- Em `index/settings-index.ts`, uma lista de `keywords` por item. Exemplos:
  - Cupons: "cupom desconto promoção código";
  - Horário da semana: "sábado domingo segunda… abrir fechar";
  - Logo/Capa: "foto imagem";
  - Frete grátis: "entrega grátis taxa";
  - Conta do cliente: "senha login";
  - Privacidade: "apagar excluir dados";
  - Loja no ar: "tirar do ar fechar desligar";
  - Tema: "escuro claro";
  - Stories: "story";
  - Pedidos agendados: "agendar agendamento";
  - Avaliações: "avaliação nota estrelas";
  - Clube: "pontos fidelidade";
  - Cartões salvos: "cartão salvo";
  - Aceitar sozinho: "aceitar automático".
- Casar por radical normalizado (tirar o "s" final, "ns" → "m", "ões" → "ão").
- Um teste com esses 16 termos.

### m1 · menor: o nome da seção continua "Loja online"

- A migalha diz "Configurações › **Loja pública**", mas o menu que ela abre (sonda `migalha-secoes`) e a lista de seções de Configurações nas outras abas dizem "**Loja online**".
- A causa é `settings.tabs.storefront` (`pt-BR.settings.ts:44`, `en-US.settings.ts:41` "Online store"; fallback em `SettingsCenter.tsx:409`).
- A decisão do dono (SPEC §12.1) é "Loja pública".
- **Conserto**: trocar o valor nos dois catálogos ("Public store") e o fallback. Os selos de origem de pedido ("Loja online") são outro conceito e ficam.

### m2 · menor: erro de campo aparece duas vezes, e pode vir cru, em inglês

- `rv-32`: um 400 do `ValidationPipe` aparece no topo da gaveta (`StorefrontDrawer`, `engine.failure`, `role=alert`) **e** de novo embaixo do campo, nos dois casos como "contactPhone must be shorter than or equal to 24 characters".
- O desenho 32 mostra só embaixo do campo, em pt-BR ("Com menos de 8 dígitos o telefone não aparece na loja. Confira o número.").
- O `operatorErrorMessage` deixa passar frases 4xx curtas, e a API usa as mensagens padrão do class-validator (`api.bootstrap.ts:111`).
- **Conserto**:
  - a faixa do topo só aparece quando o erro não pertence a um campo que tem estado;
  - mensagem de class-validator (padrão `^\w+ must `) vira a frase do campo (`storefrontV5.ops.field.*`) ou "Não foi salvo · confira o valor".

### m3 · menor: a prévia não é fiel em três linhas que o dono olha

- **Retirada.** A loja real mostra o endereço da filial embaixo de Retirada (`menu/src/App.tsx:2699`, `MenuScreen.tsx:482`: `homePickupAddress(store.addressLabel)`). A prévia mostra "Retire no balcão da loja", frase que a loja nem tem: o fallback real é "Retirada no balcão".
- **Sacola**, comparada com `r0-final-ux/A1-02-sacola-desconto-claro.png`:
  - a prévia diz "Grátis", a loja real diz "R$ 0,00";
  - a prévia diz "Cupom BEMVINDO10", a loja real diz "Cupom";
  - a prévia acrescenta "· 1º pedido" ao "Desconto de R$ …";
  - a prévia não tem "Editar" no item nem "Adicionar mais itens".
- **Conserto**:
  - ler `published.addressLabel` com a mesma regra de `homePickupAddress`;
  - copiar as frases de `M/strings-app.ts` (a regra §9.1 do SPEC já manda copiar o texto, sem importar).

### m4 · menor: Esc numa confirmação de chave fecha a gaveta inteira

- Sonda `esc-na-confirmacao`: Retirada › Desligar abre a pergunta com o foco em "Manter ligado"; o Esc **fecha a gaveta**.
- Nada se perde (0 gravações, Retirada continua ligada).
- No herói, o Esc na pergunta "Tirar do ar?" não faz nada. As duas perguntas se comportam diferente.
- **Conserto**: dentro da confirmação, Esc equivale a "Manter" e fecha só a pergunta (`stopPropagation`). Igual no herói.

### m5 · menor: as abas apontam `aria-controls` para painéis que ainda não existem

- Na gaveta de Horários aberta, `sfx-tab-horarios-datas` e `-pausa` apontam para `sfx-tabpanel-horarios-datas` e `-pausa`, que não estão no DOM (sonda `teclado-gaveta`: `controlsExists:false`). O `PanelTab` só monta na primeira abertura.
- **Conserto**: renderizar a casca vazia do `tabpanel` (com `hidden`) ou omitir `aria-controls` enquanto ele não monta.

### m6 · menor: duas confirmações destrutivas sem foco nem nome claro

Sonda `confirmacoes-destrutivas`:
- "Remover banner" e "Substituir o QR desta mesa?" aparecem no lugar, mas o foco **não** entra nelas: continua no título.
- No QR, os botões são genéricos: "Confirmar · Cancelar".
- **Conserto**:
  - foco em "Manter" ou "Cancelar", como no `KConfirm` e no `SwitchRow`;
  - rótulos "Substituir QR" e "Manter este QR".

### m7 · menor: texto e acabamento

- **Testar como cliente novo**, no celular: "O celular ao lado mostra cada passo". No celular não há celular ao lado (`rv-75`). Trocar por "Toque em 'Ver como o cliente vê' para acompanhar".
- **Marca › Fotos**: o "Remover imagem" do **logo** está sem ícone e desalinhado, enquanto o da capa tem a lixeira (`rv-30`, `rv-33`).
- **Imagens desligadas**: o "Trocar" fica desabilitado (`rv-33`); o desenho 33 mostra só a imagem e "Remover".
- **Cor de teste** (`rv-34`). A prévia pinta mesmo com a cor de teste, o que está certo, mas há três detalhes:
  - o ícone de olho da dica fica sozinho numa linha, acima do texto;
  - a dica ainda diz "Só para ver **aqui**", quando quem muda é o celular ao lado (o handoff de B, §2.3, pedia para trocar essa frase);
  - o painel diz "Voltar à cor da **loja**" e a prévia diz "Voltar à cor da **filial**". Escolher uma das duas.
- **Jargão na fala do dono**:
  - "O servidor aceita até 8 horas" (`ops.pt-BR.ts:573`): sugestão "A pausa dura no máximo 8 horas";
  - "sem ela o servidor não calcula a taxa" (`ops.pt-BR.ts:517`): sugestão "sem ela a loja não consegue calcular a taxa";
  - "O servidor conta cada recusa…" (`clients.pt-BR.ts:144`): sugestão "Contamos cada recusa…";
  - "IP real do cliente" no Diagnóstico: sugestão "Internet de cada cliente reconhecida".

### m8 · menor: Situação sem "Imprimir cartaz A4"

O SPEC §3.1, linha P4, lista "QR grande, PNG, cartaz A4". O painel tem "Baixar QR (PNG)", "Copiar link" e "Abrir loja" (sonda `situacao-e-pronta`). Ou implementar o cartaz, ou tirá-lo do SPEC.

### m9 · menor: reflow a 320×256 (400 %)

A régua do gate acusa 4 controles sob o botão fixo da Sinapse quando a página está no topo: migalha, "Loja no ar", "Copiar" e "QR" (`rv-90`). O conteúdo rola por baixo, então não há bloqueio. Registro para o critério 2.4.11.

---

## 2. Diferenças em relação ao desenho que **estão certas** (o código diz a verdade; não mexer)

- **Mesas e QR**:
  - sem "Imprimir" por mesa já ativa, porque o código da mesa aparece uma vez e some;
  - sem miniatura do QR, porque o token não volta.

  O desenho estava errado (`rv-39`).
- **Nota "★ 4,6" fora da capa**: com 5 avaliações e mínimo de 10, a loja real também não mostra.
- **Falha ao carregar**, primeira leitura: a aba inteira vira o cartão "Tentar novamente", sem trilho e sem prévia, porque não há o que mostrar (`rv-61`).
- **Conta exigida que não vale** (c6): "Pedidos entrando sem conta" no lugar de "Ninguém consegue finalizar". É a regra real (`rv-11`).
- **Pedido mínimo × ticket médio**: dado real (c3, "R$ 48,50") no lugar de "exige servidor" (`rv-20`).
- **"Por que não ganhou"**: recusas reais (c4) com contadores por motivo (`rv-27`).
- **Sem IP confiável** (`clientIpTrusted:false`):
  - a linha "mesma internet" some do cartão "Visitante sem conta" (`rv-29b`) e o motivo 3 some de "Por que não ganhou" (`rv-29c`), como manda a regra;
  - a frase "A internet não conta" continua só no cartão "Cliente com conta", o que é verdade.
- **Contas na nuvem de privacidade**:
  - "Redefinir acesso" (c1): 30 min, uso único;
  - "Aceitou novidades, mas não vale: telefone não confirmado" (c5).

---

## 3. O que foi conferido e está VERDE (com número)

**Sem rolagem e sem corte**
- Varredura `node review.mjs sweep`: 65 estados (Início, 6 quadros, todo painel × toda aba do registro, índice) × {1440×900, 1280×800, 390×844} × {claro, escuro} = **390 estados**.
- Somatório da régua do gate:
  - `pageScroll 0`, `clipped 0`, `smallFields 0`, `smallTargets 0`, `sinapseCorner 0`, `lowContrast 0`;
  - 0 erro de execução.
- Os únicos apontamentos são os transbordos de corpo do M1. Mais 2 linhas são artefato da sonda: o "Pronta" do celular não é botão.

**Gravação no elemento, sem toast**
- O contador de `.ros-toast` (MutationObserver) ficou em **0 em todas as 79 capturas e 30 sondas**, inclusive com gravação "real" (PUT 200).
- Aviso do dia: o trilho foi de "Tudo salvo" para "Tudo salvo · 15:41", com um `PUT {"notice":"Hoje tem moqueca!"}`.
- Telefone: o campo ficou com "Salvo às 15:41".
- Erro: "Não foi salvo" mais "Tentar de novo" no campo, e "Não foi salvo · confira" no trilho.

**Teclado e leitor de tela** (sonda `teclado-gaveta`)
- Enter no cartão "Horários" põe o foco no título `H3#sfx-panel-title` ("Quando você atende?").
- A gaveta tem `role=dialog`, `aria-modal=true` e `aria-labelledby` igual à pergunta.
- 70 Tabs e **0 saídas da gaveta**.
- As setas trocam a aba (Semana → Datas → Pausa).
- O Esc fecha e **devolve o foco ao cartão Horários**.
- `role=status` mora só no resumo e no campo; chips de pagamento com o estado em texto.
- Nenhum botão sem nome no Início.
- Os 17 pontos clicáveis do celular ficam fora da ordem de Tab, como diz o SPEC §7.

**Confirmações no lugar, com foco no lado seguro**
- "Tirar do ar?": foco em "Manter no ar".
- Retirada e Entrega, no quadro **e** no painel: foco em "Manter ligado". No quadro, a pergunta aparece no próprio cartão.
- Pix "Exigir acima de R$ 0,00?": "Isso vira SÓ pagamento online", foco em "Voltar", **0 gravações** antes do "Sim".
- Trocar endereço: foco em "Voltar".
- Apagar dados (LGPD): foco em "Voltar".

**Guarda de saída**
- Cupom alterado mais Esc, ou cupom alterado mais troca de área: o rodapé pergunta "Descartar as alterações que não foram salvas?", com foco em "Continuar editando".

**Sinapse** (decisão do dono, SPEC §12.7)
- O `ref` da aba inteira saiu do `SettingsCenter`.
- No desktop, o botão fica **visível** no Início, com painel aberto e com o índice aberto. O rodapé da gaveta e a prévia não ficam sob ele.
- No celular, ele some **só** com folha cheia (painel, prévia, índice) e volta ao fechar.
- No tablet, com a prévia cheia, ele não cobre as setas.

**Índice**
- "/" abre com o foco na busca, a paleta do app não abre e o Esc fecha.
- Cada um dos 82 itens das áreas abre o painel e a aba certos.

**Inventário (SPEC §3.1)**
- **Nenhuma linha perdida.** A sonda `inventario-campos` encontrou na tela o `data-field` de cada chave do brief §9:
  - P1–P7;
  - A1–A13 (A11 com "testar na prévia", que pinta o celular de verdade, `rv-34`);
  - V1–V11;
  - D1–D16;
  - $1–$13 ($6 em linha de cadeado em Pix e Cartão);
  - K1–K13;
  - X1–X12.
- Os editores compostos (banner, story, cupom, recompensa, banner do Clube, semana, datas, frete grátis, endereço) têm "Salvar ‹objeto›" e "Descartar".

**Leitura pública que falhou**
- O herói diz "o estado acima não foi conferido" e mostra "Tentar de novo".
- Os chips dizem "Ligado · ainda não conferido". Nada é afirmado sem leitura.

---

## 4. Capturas pareadas (resumo)

O integrador comparou 34 estados (`r1r2-gate.md` §5). Esta revisão acrescentou os que faltavam:
- 04 fechada (escuro), 06, 07, 08, 10, 11;
- 18, 24–29, 29b/29c sem IP;
- 31/31b gravação, 32 erro, 33, 34, 36, 38, 39, 41, 42;
- 43b Uso, 45b Níveis, 45c Recompensas, 47, 47b/47c Avaliações;
- 49, 49b, 50, 51, 53, 56, 61;
- 72–76, 79, 81, 82, 90;
- tablet 1024 e 768.

Todas estão em `r2-review-ux/shots/rv-*.png`, no mesmo tamanho e tema do desenho:
- **IGUAL ou PRÓXIMO**: 04, 06, 07, 08, 10, 11, 14, 16, 17, 18, 20, 25, 27, 28 (a 1440), 29, 30, 34, 37, 39, 40, 41, 45, 49, 50, 53, 55, 56, 70–75, 79, 80, 82.
- **DIFERENTE, ligado a achado**:
  - 24, 26 e 76 (M1);
  - 28 a 1280 (M1, +15);
  - 32 (m2);
  - 33 (m7);
  - 36 (M1);
  - 42 (M3);
  - 47 e 81 (M1, Arte e cores);
  - 51 (M1).
- **Não reproduzidos**: 57–59 (dados longos), porque a fixture não tem 23 cupons nem nomes de 60+ caracteres; e 60 (confirmando sessão).
- **Atenção ao ler as capturas.** O contorno vermelho em volta do título da gaveta nas `rv-*` é o anel de foco **de teclado**. Ele aparece porque o script abre o painel com `.click()`. Com mouse real o anel não aparece: na sonda `foco-real-mouse-e-campo`, o título fica com `:focus-visible = false` e `box-shadow: none`. Não é defeito.

---

## 5. Comandos (PowerShell, `$env:Path` com o Node 22.23.3 portátil, cwd em `r2-review-ux/`)

| Comando | Cauda |
|---|---|
| `node review.mjs shots` | 73 linhas, `toasts=0` em todas, `fab=visivel` no desktop e `fab=escondido` só com folha no celular; transbordos em 24, 26, 28, 36, 47, 51, 75, 76 e 81 |
| `node review.mjs sweep` | `estados 390 pageScroll 0 clipped 0 smallFields 0 smallTargets 0 sinapseCorner 0 lowContrast 0`; 18 linhas `ISSUES` (16 de transbordo de corpo, 2 do seletor da sonda) |
| `node review.mjs probes '^clique-real'` | `clique-real-cartoes-mouse-1440`: 30/30 `"meio":"nada abriu","titulo":"<painel>"`; `clique-real-celular`: 3/3 abrem |
| `node review.mjs probes '^clique-real-causa'` | `{"semCorrecao":"nada abriu","comCorrecao":"sobre","comCorrecaoMarca":"marca"}` |
| `node review.mjs probes '^transbordo-fixture'` | 1280: `presente 15, testar 74, clube-banner 113, clube-banner-arte 288, recompensa-nova 178, story-leva 44, sabado-editando 108`; 390: `presente 253, testar 49, clube-programa 10, clube-banner 79, clube-banner-arte 420, recompensa-nova 430` |
| `node review.mjs probes '^indice-clica'` | `{"total":82,"semPainel":[]…}` |
| `node review.mjs probes '^(teclado|confirmacoes|gravacao|rascunho|guarda|sinapse|esc-na|pix-exigir|foco-dos-campos)'` | Valores citados nas seções 1 e 3 (JSON em `probes/`) |

Os gates do produto (gate:local, web quality, browser, menu e pagamento) **não** foram rodados de novo aqui: são do integrador, com recibos em `r1r2-gate.md` §6. Esta revisão só leu o `dist` que eles mediram.

---

## 6. Ordem sugerida de conserto (tudo no painel, nada em pagamento nem em gravação)

1. **B1** (uma linha de CSS) mais a asserção de clique real no gate.
2. **M2** e **M3** (`StorefrontCampaignsBlock.tsx`: três linhas).
3. **M4** (duas regras de CSS mais o contrato).
4. **M1**: densidade e layout dos 8 estados, mais os 10 estados novos no caso `settings-storefront`.
5. **M5**: palavras-chave do índice e o teste.
6. m1 a m9, numa passada de polimento.

Depois disso, refazer `node review.mjs sweep` e `node review.mjs probes '^(clique-real|transbordo-fixture|rascunho|foco-duplo|indice-barra)'`. A meta é 0 linha `ISSUES` de corpo, 30/30 cartões abrindo pelo meio, "Tudo salvo" depois de abrir e fechar um banner, um contorno só e "cupom" achando "Cupons".
