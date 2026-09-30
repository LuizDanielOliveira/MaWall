# Onda 5 — sacola, cards e cabeçalho com texto de 200%

Correção inicialmente provada no candidato `1e8a4c22bae82f8616b80107026613c53717c3fc`; repetição final direta atribuída ao root em `6ed5a6f84db184ff1bff6c9c0775bbbb0b89a7cd`, branch `feat/loja-app-v5`, checkout autoritativo `C:\Users\Luiz\Documents\GitHub\MaWall`. Não houve write em produção, alteração de baseline, teto ou lógica monetária por esta correção.

## Defeitos reproduzidos e correção

O probe do integrador encontrou a sacola com cerca de1530px de altura em320/390 com raiz32px. O contador e o valor comprimiam o título e o aviso em uma coluna de letras. Também havia gutters herdados que retiravam56px do botão, e o último card tinha corpo muito estreito:833px de altura em320 e560px em390. Depois do primeiro ajuste, o cabeçalho compacto ainda exibia o status com uma letra por linha e cobria o produto.

`BagBar.tsx` agrupa contador e título, deixa o valor quebrar de linha e coloca o aviso inteiro numa linha flex própria. Mantém os mesmos valores, traduções, condições de mínimo/máximo/agendamento/saída e callback de abertura. Um ResizeObserver lê a altura real do wrapper para `--shop-bagbar-height`, com listener de resize e cleanup. A altura do wrapper não depende dessa reserva; ela é consumida no espaço final do conteúdo e no posicionamento do undo.

`shop-app.css` retira o padding herdado do wrapper e limita os insets decorativos a16px. Mantém o raio31px na altura normal62px e48px com texto200, permitindo texto largo sem uma oval excessiva. Os cards CAPA fora do rail usam flex wrap-reverse: a mídia aparece primeiro visualmente quando texto e imagem não cabem lado a lado; o corpo ganha largura inteira. A foto, salvar e adicionar continuam na região da mídia. O viewport390 com texto normal conserva a composição de uma linha; não se introduziu container query nem alteração do callback do produto.

No Sticky, gaps, gutters, logo e ícones são limitados sem reduzir a fonte. Nome e status permanecem no DOM com ellipsis visual, e o h1 completo continua no hero. `shop-accessibility.css` preserva a camada única e o piso global, acrescentando somente para as ações compactas o mínimo físico44px, respeitando pedidos maiores por token. Os rótulos acessíveis de busca e sacola permanecem os existentes.

## Prova no navegador

`wave5-navigation-browser.mjs` serve uma cópia integral do build real com fixtures HTTP declaradas; não usa API real. Confere commit/sourceHash/manifest/digest contra o receipt antes e depois. Resultados em `wave5-navigation-browser.json`; capturas `evidence/navigation-320-text200-last-item.png` e `evidence/navigation-390-text200-last-item.png`.

| Medida real |320×844|390×844|
|---|---:|---:|
|Raiz de texto|32px|32px|
|Reserva/altura da navegação|283px|283px|
|Altura da sacola|290px|245px|
|Topo da sacola|239px|284px|
|Altura do Sticky|105,5px|105,5px|
|Largura da coluna de status|108,3px|178,3px|
|Fonte/linhas do status|28px/1|28px/1|
|Busca: alvo físico/hit|44×44/true|44×44/true|
|Sacola no Sticky: alvo físico/hit|46,7×44/true|46,7×44/true|
|Último card alcançável|true|true|

Ambos os casos passaram, sem overflow horizontal, com a sacola dentro do viewport/acima da navegação, reserva medida exata, troca desktop→mobile restaurando/removendo a reserva e desmontagem ao entrar no carrinho. O ponto real do último card fica dentro da superfície visível, abaixo do Sticky e acima da sacola. O ponto legado15px da esquerda/10px do fundo caía fora do canto arredondado48px; seu diagnóstico permanece no JSON. O hit usa agora o centro horizontal na mesma altura, e continua exigindo `last.bottom <= bag.top + 1px`. A tolerância1px foi autorizada pelo integrador para arredondamento subpixel; não se ocultou um produto coberto.

Receipt menu do checkpoint histórico6cf: sourceHash `165fab2f7ecdaaccfdab8fca67dc9aef09bf241bd7a7384366a7af9dc26d4a6d`, artifactHash `5a3d738b8ea724373f313190e95cd6b8cb9a354279c60e41814dd474185a1590`. O receipt1e8 permanece histórico. Cleanup do navegador próprio sem erros. Os dois PNGs foram inspecionados; status e sacola ficaram legíveis. Ellipsis da identidade compacta é intencional e não representa remoção do conteúdo acessível.

## Verificação e limite

Typecheck do menu passou durante a correção do BagBar. A régua de cascata passou11/11 após o corte final Sticky; diffcheck passou. O integrador executou o build hermético e informou1214/1214 contratos menu verdes no candidato final, entry92988B e total213639B dentro dos tetos existentes; essa bateria não foi duplicada por esta frente. O gate integral/API/produção continua sob responsabilidade do integrador. Esta prova mede reflow e interação em Chromium com raiz32px; não certifica impressão, motor de pagamento externo ou fidelidade pixel de todas as telas.

Ownership dos componentes/CSS devolvido ao integrador. Esta frente mantém apenas os probes e evidências até o fechamento da matriz administrativa.


## Repetição pelo integrador — checkpoint histórico6cf, 19:02 UTC

O root executou o probe construído no snapshot6cf. Os resultados320/390 registram passed e10checks cada; cleanupErrors vazio. As medidas da tabela continuam confirmadas no JSON final; o raio atual do último card é44px (o48px anterior fica apenas no diagnóstico histórico). Último bottom239,046875 versus bagtop239 em320 e284,359375 versus284 em390, dentro da tolerância física1px, com hit real. Buscar44×44 e sacola46,6875×44 receberam hit. Esta frente leu os JSONs e consolidou a entrega, sem repetir o navegador. Root também revisou12PNGs finais idênticos por SHA256 à inspeção7d, com proveniência em wave5-root-browser-review.json. O gate integral/publicação permanecem separados; a falha de metadadoLF do gate4 não foi rebatizada como sucesso.


## Recibo final direto6ed — execução do root

O root repetiu integralmente o probe no pacote construído6ed, sem inferir equivalência:320/390 passed,10checks cada, cleanupErrors[]. O arquivo canônico wave5-navigation-browser.json identifica commit 6ed5a6f84db184ff1bff6c9c0775bbbb0b89a7cd, fonte 1bd05a8de0a8c987196daa01fd7e7460e392268afaa06e44148807ad94eb720f, artefato a5f2c11100ed5e49f62b911d9c30f54b78f4097ef506eaf79ea353f68cd2e98a. Os controles e medidas foram lidos nesta frente; nenhuma execução de navegador foi duplicada. Root também registrou S1 sete capturas/oito jornadas, Cart34 e12PNGs finais idênticos por SHA256 à inspeção7d, com proveniência explícita em wave5-root-browser-review.json. Os JSONs6cf preservados continuam históricos; não foram relabelados. Gate completo e publicação permanecem provas separadas.
