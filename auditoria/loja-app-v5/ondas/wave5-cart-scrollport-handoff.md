# Sacola, faixa offline e avisos passivos — prova fonte

Checkout autoritativo `C:\Users\Luiz\Documents\GitHub\MaWall`, branch `feat/loja-app-v5`, HEAD durante esta prova `6bd8b57717b0a7d30e8c6899c51a661fd08a216d`. A coordenação fará o checkpoint e reconstruirá o candidato. Esta frente fez alterações locais de apresentação e provas no App real em Vite, com respostas HTTP locais declaradas. Não houve build completo, commit, envio de pedido ou alteração de produção nesta subetapa.

## Defeitos comprovados

O canônico Linux default do candidato6bd8 encontrou um botão **Editar** da sacola com oito itens coberto pelo CTA fixo. O footer estava dentro da dobra, top770/bottom828 no viewport844; o relatório anterior não armazenava o DOMRect desse Editar. O padding no fim do documento só protege a última linha: um controle intermediário continuava pintado atrás do footer. O coletor de qualidade considera o recorte dos ancestrais; a correção consiste em criar uma área de rolagem que realmente termine acima da ação fixa.

A prova adversarial revelou três causas adicionais de apresentação:

- Offline, a raiz reservava2.75rem:44px normal/88px em texto200. A faixa real tinha80.5/340px. A sacola começava atrás do aviso, e sua área de rolagem terminava44/88px depois do início do footer.
- Em320/texto200, o grid de totais usava uma coluna mínima de253.69px numa área interna de177px. Seu limite direito317.69 ultrapassava a largura visível305 e criava uma barra horizontal de15px. O footer terminava em829, enquanto o scrollport terminava em603,15px depois do início real do footer588. Isso foi atribuído aos nós de totais/preço, sem alterar o viewport da prova.
- O Voltar da página do produto era absoluto sem um containing block local. Ao editar offline, seu centro38/76 ficava sob a faixa no topo do viewport. A página recebe agora o contexto de posicionamento que mantém o botão dentro dela.

A frente de acompanhamento encontrou também um toast de sucesso após Copiar link cobrindo o próximo foco, Compartilhar, em320/texto200. O toast passivo não tem ação. Transparência ao ponteiro, sozinha, não tornaria o novo controle visível; o status agora termina imediatamente quando o foco muda para outro controle. A frente de acompanhamento prova o percurso Copiar→Tab no App real em relatório próprio.

## Mudanças e contrato compartilhado

`apps/menu/src/state/catalog-footer.ts:10–40` mantém o limiar existente de40% para devolver um footer muito alto ao fluxo e acrescenta `footerHeight:number`, em pixels reais. O retorno é `{footerRef, footerInFlow, footerHeight}`. O hook mede o footer com o ResizeObserver já existente e usa a altura disponível depois da reserva da faixa fixa. Uma faixa que já está em fluxo força também o footer ao fluxo. Espaço disponível zero leva ao fluxo, evitando uma área negativa. O listener `shop:offline-layout` pertence apenas à raiz `.shop` que contém aquele footer e é removido no cleanup; não existe evento global ou retry de comando.

`screens/CartScreen.tsx:39–67` põe cabeçalho/itens/totais dentro de `.shop-cart__scroll` e conserva a ação como footer direto do main. A altura medida chega por `--shop-catalog-footer-height`. `data-has-footer` deriva de `full`; o caminho crítico não depende de `:has`, respeitando a baseline que inclui Firefox104. A sacola vazia desativa a medida e volta ao fluxo comum. O título recebe `data-step-title="cart"`, o endereço exato que o foco do App já procura ao mudar de passo. A volta da edição devolve foco ao título lógico; esta prova não afirma restauração ao botão Editar de origem.

`shop-catalog.css:19–26,97–113,142–147` cria o recorte real acima do footer, desconta a altura real da faixa fixa, permite reflow do cabeçalho/linhas e limita o stepper à largura da linha. A mídia decorativa cresce até56px; os botões e todas as fontes preservam seu crescimento e piso de toque. O grid de totais usa `minmax(0,1fr)`, valores/labels quebram por linhas, e espaçamentos decorativos laterais têm limite16px. Em390 normal, esse limite mantém os16px já usados. A página do produto fica `position:relative`, preservando seu Voltar fora do aviso offline. Os valores, chamadas de edição/remoção/Undo/checkout e condições comerciais permanecem nos handlers originais.

`components/Toast.tsx:184–228` mede a faixa real com um único ResizeObserver e os eventos de resize existentes. Guarda `--shop-offline-height` e `data-offline-flow` na raiz mais próxima; um aviso acima de40% do viewport participa do fluxo comum, com o texto completo. Emite o evento escopado apenas quando a medida/decisão muda. No cleanup, remove listeners/observer e restaura valor, prioridade CSS e atributo anteriores. `shop-rodada2.css:83–103` aplica essa medida ao padding e ao topo sticky; quando a faixa está em fluxo, padding e top voltam a zero. A sacola não desconta a faixa duas vezes: o footer já em fluxo desativa a regra de altura fixa.

`Toast.tsx:52–64,96` distingue a presença real de uma ação. Toast passivo mantém `role=status/alert`, texto e prazo padrão; seu efeito captura o foco inicial e usa o `expireRef` existente para terminar imediatamente no próximo foco em outro controle, com cleanup do listener. A saída por mudança de foco não anima sobre o novo alvo. `shop-rodada2.css:113` retira a interceptação de ponteiro somente dessa variante passiva. Toast com ação/Undo conserva seu botão e seu prazo.

## Prova real concluída

`wave5-cart-scrollport-source.json` registra **8/8 casos e290 checks**, fonte SHA256 antes/depois igual:

`9b4b03f1bad2f52d342f01c2ec5df9d959fa58980a18b0de9b5a2a44e43340b9`.

| Cenário | Checks | Footer px | Scrollport: top→bottom | Footer top | Modo |
| --- | ---: | ---: | --- | ---: | --- |
|390×844 normal |57 |91 |0→753 |753 | Fixo |
|390×844 texto200 |31 |241 |0→603 |603 | Fixo |
|320×844 texto200 |31 |241 |0→603 |603 | Fixo |
|390×320 texto200 |30 |241 | Documento |5875.55 | Fluxo |
|390×844 offline normal |37 |91 |80.5→753 |753 | Faixa e CTA fixos, reserva real |
|390×844 offline texto200 |34 |241 | Documento |6215.55 | Faixa340 e CTA em fluxo |
|390×650 offline texto200 |34 |241 | Documento |6215.55 | Faixa e CTA em fluxo |
|390×320 offline texto200 |36 |241 | Documento |6215.55 | Aviso completo pode rolar; conteúdo alcançável |

Cada caso revela os oito Editar e oito Remover por rolagem real do navegador, exige nome, retângulo físico mínimo44×44 e hit no controle. Os oito rascunhos normais abrem com a observação exata do item e voltam à sacola com foco no título; os outros cenários exercitam primeiro/último e medem todos os16 alvos. O teclado real Tab→Enter abre o primeiro item. Remover→Desfazer restaura oito linhas. Esvaziar as oito linhas libera a rolagem e zera a medida; Undo da sacola vazia remonta o footer e mede novamente.

Offline→online é provado sem disparar resize. Em650/texto200, o footer deixa imediatamente a decisão antiga de fluxo e volta ao fixo, pois241px cabe no limiar de260px. Em viewport320, permanece em fluxo como deve. Online→offline mede novamente. A faixa em fluxo no viewport curto pode ser rolada integralmente para revelar o título; texto não é truncado. Na Home, padding/top sticky acompanham80.5px reais; o cleanup restaura13px `!important` e o atributo anterior usados como controle da prova, com padding computado0 após dois frames. A hipótese de decisão stale no cleanup não se reproduziu nos casos de limiar; não foi acrescentada uma notificação assíncrona desnecessária.

O UndoToast real continua montado ao mudar foco e seu botão44+ recebe clique confiável e restaura o item. A duração do status passivo também foi medida:5069ms, visível em4.5s e desmontado após5s sem navegação. O fixture padrão neutraliza temporizadores acima de1s; esta prova preserva o timer nativo **somente** para delay5000 com origem `src/components/Toast.tsx`, mantendo o polling neutralizado. O estímulo do teste de prazo usa o `showToast` público do módulo real; o percurso Copiar→Tab pertence à prova do acompanhamento.

Todos os casos registram zero erros de runtime, zero POST de pedido e cleanupErrors vazio. Os12 testes focados de CSS/cascata e regra do footer passaram, assim como o typecheck do menu e `git diff --check`. Esses checks não substituem o build, a medição de entry/budget ou o canônico Linux do novo checkpoint.

## Captura adicional e arquivos

`wave5-cart-scrollport-source-narrow-text200.json` acrescenta uma prova seletiva de32 checks no mesmo fingerprint, sem sobrescrever a matriz de oito casos. Na captura `evidence/cart-scrollport-source-narrow-text200-total.png`, o preço44px mantém seu retângulo x32–251.36; o total termina586.55, acima do footer603. A largura visível é305 e não há overflow horizontal. A captura foi inspecionada visualmente e mostra Subtotal, Retirada, Total e Continuar com seus valores reais do fixture.

Arquivos de auditoria desta frente:

- `wave5-cart-scrollport-probe.mjs`: execução fonte explícita; suporta `--case=narrow-text200` sem substituir o relatório principal.
- `wave5-cart-scrollport-source.json` e `.log`: oito casos finais.
- `wave5-cart-scrollport-source-narrow-text200.json` e `.log`: captura seletiva final.
- `evidence/cart-scrollport-source-{normal,text200,narrow-text200,short-text200,offline,offline-text200,offline-middle-text200,offline-short-text200}.png`: oito vistas fonte, com hash no JSON.
- `evidence/cart-scrollport-capture-narrow-text200.png` e `evidence/cart-scrollport-source-narrow-text200-total.png`: vistas seletivas, hashes no seu JSON.
- Logs focados em workspace `work/wave5-cart-scrollport-tests.log` e `work/wave5-cart-scrollport-typecheck.log`.

O arquivo `wave5-cart-scrollport-diagnostic.json` é diagnóstico intermediário, não relatório final nem prova de build. A matriz usa fonte Vite com fixtures e clock declarados; não é produção, não tem receipt de build/CSP e não certifica todos os estados do canvas. A coordenação deve reconstruir e executar os contratos/canônico Linux sobre o novo checkpoint, sem relaxar teto, baseline ou assertion. As provas de acompanhamento, nav e admin mantêm identidades próprias; uma diferença de timestamp do build não deve converter um relatório fonte em prova do dist.

## Entrega à coordenação

A frente de acompanhamento entregou separadamente `wave5-order-footer-source-corrected.json`:15/15 casos,78 checks, mesmo fingerprint9b4b03f1 antes/depois, cleanup vazio. Seu percurso Copiar→Tab exige que o toast passivo já esteja ausente visualmente, além do hit/foco e das medidas originais de cobertura/contraste. Essa é a prova funcional complementar, não uma contagem incorporada aos290 checks da sacola.

Depois das provas fonte, a coordenação criou o checkpoint `c66eca10` e iniciou build/contratos do menu. Essa mudança de HEAD não modifica retroativamente o HEAD6bd8 registrado nos JSON fonte. A captura seletiva terminou antes da janela Linux seguinte. Todos os browsers desta frente foram fechados; o Vite5158 foi encerrado, a porta não tem listener e não restou processo Edge do perfil isolado `mawall-cart-scrollport-*`. Esta entrega libera a janela quiet para os perfis Linux; resultado do novo dist permanece pendente neste handoff.

## Diagnóstico adicional do documento e prova do produto corrigido

Os dois perfis Linux do candidato c66eca10 passaram posteriormente, mas a inspeção da captura320-total encontrou duas barras verticais. O canônico não exercitava wheel fora do scrollport. A coordenação pediu uma investigação dirigida; esse achado não foi descartado como mera aparência de scrollbar.

`wave5-cart-scrollbar-diagnostic.json` usa o snapshot construído c66eca10, receipt source `dfb21623d33bde943c840edc61edc9e79765614751d5850f931dee54d21634d9` e artifact `f8f1fcbe804c66f7d1299f443a8c05f375a76b85a67e14bcff4a465bf4696fac`, verificados antes/depois. Em320×844/texto200/oito itens, o documento media6591px para clientHeight844:5747px extras. O span acessível do preço em `PriceTicker.tsx:113` usa `.shop-sr` absoluto (`shop-v2.css:69–79`), mas seus ancestrais no scrollport eram static. Seu offsetParent era BODY e seu top6589.55 escapava do recorte local. Esse é conteúdo do App; o fixture usado não anexava iframe nem conteúdo de altura.

Três eventos wheel confiáveis de650px, no ponto(8,839) do footer fora do scrollport, produziram scrollY1950. A sacola inteira terminou em-1106, fora da vista, e ficou uma área vazia real acima de Continuar. A captura `evidence/cart-scrollbar-c66-original-blank-area.png` foi inspecionada. Portanto, a segunda barra representava um defeito de navegação real.

A contraprova do mesmo JSON injeta **apenas como diagnóstico** `.shop-cart__scroll {position:relative}`. O span passa a ter offsetParent `shop-cart__scroll`, o documento fica844/844 e o mesmo wheel produz scrollY0. O JSON rotula a injeção e mantém `productFixClaimed:false`. Ela não é apresentada como entrega de código. O negativo/contraprova original permanece preservado, com suas quatro capturas `cart-scrollbar-c66-*`, probe e log.

Após confirmar a causa, a coordenação autorizou somente essa propriedade no seletor que realmente faz clipping: `shop-catalog.css:99`, `data-has-footer:not(data-footer-flow) > .shop-cart__scroll`. O checkpoint é `eaf0e0deb267506a817d49b901ea0363f2e00d60`. O footer fixo mantém seu containing block; o novo contexto relativo prende apenas os descendentes absolutos da área de rolagem. Não há mudança no PriceTicker global, no conteúdo acessível, em fontes, valores ou handlers.

A primeira versão de `wave5-cart-scrollbar-verification.json` concluiu **34 checks PASS no produto construído, sem CSS injetado**, sobre snapshot eaf0e0de. O arquivo canônico foi posteriormente repetido no6cf, conforme seção final; os números abaixo são a identidade histórica eaf:

- Receipt source `95b1b586f2821d0bb1774dbf07efcb815f4c5bf63ec96be99074f4801b31769e` e artifact `c85ac0421f65795869635dc5e9f6138e8df883027a71faac0a639bdeab200175`, identidade atual/manifest/digest inteiros verificados antes/depois.
- Documento844/client844, largura320/client320; range externo zero. O span do Total permanece no contexto do scrollport. O wheel real no footer não desloca a página, tanto antes como depois de edição, foco e Undo.
- Todos os16 controles Editar/Remover continuam nomeados,44+ e alcançáveis com rolagem/hit real. Primeiro/último abrem o rascunho correto e voltam ao título lógico. Tab→Enter, remover8→7 e Undo7→8 funcionam.
- Total conserva o tamanho solicitado e termina586.55, acima do footer603. A captura final320-total foi inspecionada: Subtotal, Retirada, Total e Continuar legíveis, apenas a barra interna esperada.
- Zero erros de runtime, zero POST de pedido e cleanupErrors vazio. Browsers, servidor e perfil isolado foram encerrados antes da nova janela Linux.

Evidências finais dirigidas: `wave5-cart-scrollbar-verification.mjs`, `.json`, `.log`, `evidence/cart-scrollbar-final-320-text200.png` e `evidence/cart-scrollbar-final-320-text200-total.png`. A prova fonte original8/8 permanece histórica e não foi sobrescrita ou relabelada. Os14 checks focados de CSS/budget do build eaf0e0de foram reportados pela coordenação; o gate completo desse checkpoint segue com a coordenação, em identidade própria.

## Consolidação após os dois perfis Linux — 17:42:49 UTC

A leitura dos relatórios canônicos confirma `status:passed` e `sourceSha:eaf0e0deb267506a817d49b901ea0363f2e00d60` nos dois perfis. `wave5-menu-browser-linux-default.json` compara a baseline original de10 entradas no perfil `beta`; `wave5-menu-browser-linux-conditional.json` compara20 entradas no perfil `beta+online-payment+public-link`. Ambos registram Chrome/151.0.7922.108, `builtAt:2026-09-30T17:35:36.887Z`, fonte mais recente17:34:38.614Z e `stale:false`. A coordenação do navegador reportou EXIT0 nos dois processos e liberação da janela quiet às17:42:49 UTC. O vínculo completo do dist/receipt está em `wave5-linux-browser-artifact-eaf0e0de-snapshot.json`; os hashes coincidem com a prova dirigida de34 checks acima.

Esses resultados acrescentam a comparação canônica ao produto corrigido. Não substituem a prova específica de wheel fora do scrollport, não transformam o negativo c66 em PASS e não demonstram publicação. A baseline permaneceu comparada, sem atualização para acomodar o defeito.

O gate final de53 etapas foi iniciado pela coordenação sobre o mesmo HEAD. Seu resultado inteiro está pendente nesta atualização. As próximas provas desta frente são a matriz administrativa de oito casos sobre uma cópia nova do dist/receipt web da etapa36 e a navegação320/390 sobre o snapshot menu autorizado. Elas aguardam seus recibos e a janela de navegador coordenada; nenhuma nova execução, build, typecheck ou mudança de fonte faz parte desta consolidação.


## Repetição pelo root — checkpoint histórico6cf3c0c4, 19:02 UTC

A coordenação repetiu os34checks construídos após o ajuste normal do stepper max-width100% e demais patches finais. Esta frente não repetiu Cart/nav. O JSON canônico wave5-cart-scrollbar-verification.json identifica commit 6cf3c0c43d0252134ea2d0e7255a5df6ea271711, fonte 165fab2f7ecdaaccfdab8fca67dc9aef09bf241bd7a7384366a7af9dc26d4a6d, artefato 5a3d738b8ea724373f313190e95cd6b8cb9a354279c60e41814dd474185a1590 e statuspassed. Documento844/client844/largura320, wheelfora0 antes/depois, scrollport0→603 e footer603→844. Todos16Editar/Remover têm44+ e hit, primeiro/último abrem draft exato e retornam ao título; remoção7/Undo8 e Tab→Enter verdes. Total termina586,55 acima do603, runtimeErrors[] e cleanupErrors[]. Sem CSS injetado e sem POST de pedido. O negativo c66 e a contraprova diagnóstica continuam históricos e não foram alterados. As capturas finais mantêm hashes próprios, e wave5-root-browser-review.json declara sua inspeção/proveniência pelo root. Linux default/conditional6cf passaram; gate53 ainda necessita resultado integral no candidato rastreável, seguido da publicação.


## Recibo final direto6ed — execução do root

Após o novo build do gate5, o root repetiu os34checks no produto construído6ed:passed, runtimeErrors[] e cleanupErrors[]. Commit 6ed5a6f84db184ff1bff6c9c0775bbbb0b89a7cd, fonte 1bd05a8de0a8c987196daa01fd7e7460e392268afaa06e44148807ad94eb720f, artefato a5f2c11100ed5e49f62b911d9c30f54b78f4097ef506eaf79ea353f68cd2e98a; arquivo canônico wave5-cart-scrollbar-verification.json. Documento844/client844, range externo0, wheel fora0,16alvos44+ com hit/foco e Undo continuam verificados. Sem CSS injetado, POST de pedido ou repetição por esta frente. wave5-root-browser-review.json registra a inspeção dos PNGs finais por proveniência SHA256 e os controles repetidos no novo artefato. O negativo c66 e as provas fonte/eaf/6cf ficam históricos. Esta prova não presume equivalência binária nem publicação.
