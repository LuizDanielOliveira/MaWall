# Vitrine compilada: compactação e confirmação bancária

## Compactação com o limite preservado

O primeiro artefato com o renomeio de dicionários corrigido somava **156.275 B Brotli de JavaScript**, acima do teto existente de **155.648 B**. A soma inclui todos os chunks da loja, o chunk independente do portal e `3ds.js`; nenhum arquivo foi retirado da contagem e nenhum limite foi alterado.

A configuração final da **loja** usa o hook nativo Terser do Vite seguido da minificação nativa Oxc do Rolldown, antes da atribuição dos hashes dos chunks. O portal continua com Oxc e `3ds.js` mantém seu minificador original. O peer Terser 5.48.0 já estava instalado e fixado no lock do Vite 8.3.0; não houve instalação nem alteração do lock. Os dois passes do Terser não habilitam `unsafe` nem renomeio de propriedades. `safari10:false` corresponde ao piso já declarado de Safari/iOS 16.4 em `apps/menu/package.json` e `docs/runbooks/browsers-minimos.md`.

O diagnóstico do pipeline nativo mediu **155.497 B** no total, incluindo o portal preservado, com 151 B de folga. Isso é um diagnóstico anterior à correção 3DS abaixo, não o número atribuído ao artefato final. A prova formal do limite é o teste de orçamento executado sobre o artefato inteiro no gate final; a margem pequena continua protegida pelo mesmo teto.

A [medição do checkpoint `033b90db`](testes/menu-final-brotli.json), a partir da cópia imutável, soma **155.482 B Brotli** nos nove arquivos `.js`, incluindo `3ds.js` e o portal, com **166 B de folga**. Foi usado o mesmo algoritmo do gate: busca recursiva de todos os `.js` e Brotli qualidade 11. O relatório contém bytes e SHA-256 por arquivo; este é o valor certificado daquele checkpoint, distinto do diagnóstico anterior e dos checkpoints posteriores abaixo.

O checkpoint posterior `25f41527`, que acrescenta feedback e proteção de ordem das leituras do recibo no portal, foi recompilado e passou novamente o [gate 46–51 com 1.040 testes](testes/gate-menu-receipt-final/manifest.json). Sua [soma Brotli própria](testes/menu-receipt-final-brotli.json) é **155.543 B**, com **105 B de folga**, ainda contando todos os nove JavaScripts. Esse número pertence ao checkpoint do recibo, sem apagar a medição de `033b90db`.

O artefato seguinte, **73bcc5fb**, corrige a identidade do retorno incerto no portal e passou o [gate 46–51 com 1.042 testes](testes/gate-menu-return-final/manifest.json). A [soma final própria](testes/menu-return-final-brotli.json) é **155.481 B Brotli de nove JavaScripts**, com **167 B de folga** para o mesmo teto de 155.648 B. O cálculo recursivo usa qualidade11, exatamente como o teste de orçamento, incluindo a entrada3DS e o portal. Esse é o valor do último artefato fixado; números anteriores continuam associados aos respectivos hashes.

Recomprimir um arquivo já minificado não reproduziu fielmente o build: um probe inicial indicou 754 B de economia na loja, mas Terser nativo sozinho economizou somente 417 B. Por isso foram capturados os sete inputs reais do hook, sem os alterar. A tentativa de elevar declarações `var` foi descartada porque piorou o resultado nativo. O pipeline final foi confirmado por build, sem pós-processamento do `dist`, mudanças de domínio ou remoção de textos.

O checkpoint `758ba492` passou as etapas 46–51 e **1.038/1.038 testes**, com fingerprint de fontes idêntico antes/depois: [manifesto](testes/gate-menu-native-final/manifest.json), [contratos](testes/gate-menu-native-final/47.log). Esse resultado não substitui as jornadas compiladas nem a certificação externa.

## Defeito 3DS encontrado na validação

O `DoneScreen` abria `./3ds.html#k=…` a partir da confirmação em `/pedir/:slug/p/:token`. O resolvedor nativo de URL levava isso a `/pedir/:slug/p/3ds.html`, que não existe. A loja não possui elemento `<base>`; sua configuração versionada de deploy Railway executa `node ./serve.mjs`, que recusa com 404 os assets inexistentes com extensão. Essa configuração não define rewrite que transforme esse caminho no documento da raiz; o `Caddyfile` do repositório serve o painel administrativo. A mesma expressão relativa foi conferida em `origin/main`, portanto o defeito antecedia a compactação V4.

A [prova estática](testes/3ds-path-static.json) usa `pathFor` e `resolveRequestPath` reais. A [prova anterior no Chromium compilado](testes/menu-native-3ds-before.json) fez o checkout com campos do provedor dublado, tocou em **Confirmar com o banco**, observou um registro correto e recebeu **HTTP 404** ao abrir o URL produzido. Essa execução permanece registrada como falha.

A correção `033b90db` abre `/3ds.html#k=…`, preservando origem, chave opaca, registro de uso único e prazo de dez minutos. O novo teste montado usa a rota real de acompanhamento e o resolvedor nativo de URL; verifica o clique, o destino, a ausência de dados do emissor no link, o registro e uma nova chave para um novo gesto. Ele complementa as recusas, consumo único e equivalência do script compilado já existentes. Os [22 testes focados](testes/3ds-root-path-focused.tap) passaram sem skips.

O [gate final da loja](testes/gate-menu-3ds-final/manifest.json) passou as etapas 46–51, com **1.039/1.039 testes** e fingerprint estável. No [smoke compilado posterior](testes/menu-native-3ds-after.json), o documento correto respondeu 200, publicou um único POST ao emissor dublado, preservou `creq`, consumiu o registro e apagou o fragmento. Reabrir a chave consumida e tentar um destino não registrado foram recusados sem POST adicional. O [cleanup](testes/menu-native-3ds-after-cleanup.json) confirmou ausência de processos do perfil próprio, além da confirmação de fechamento do navegador, servidor e remoção do perfil no relatório.

O smoke captura o URL passado pelo clique compilado a `window.open` e o abre por CDP para instalar a interceptação antes do POST. Isso prova o fluxo do bundle e o documento real, mas não certifica bloqueadores de popup, Safari físico, banco emissor real ou aprovação de pagamento. Backend, PSP e emissor são dublês locais; não há escrita em provedor real. Nenhuma latência de aceitação é reivindicada durante a permanência concorrente.

## Jornadas do artefato final e limite da comparação

As [seis jornadas compiladas](testes/menu-native-equivalence-final.json) de retirada, entrega/endereço e cartão online em 390×844 e 1280×800 chegaram à confirmação, sem `hardFailures`, erro de runtime ou violação CSP. A verificação 3DS já aprovada só foi reutilizada depois de comparar, com igualdade exata, o inventário inteiro de 21 arquivos e a versão do artefato. Navegador, servidor e perfil foram encerrados; o relatório registra cleanup aprovado. A [qualidade compilada do portal](menu-courier-final-quality.json) passou separadamente em dois temas.

O resultado bruto do ratchet da loja permanece **FAILED**: `delivery-simple` contou 13 contra 12 passos no celular e 12 contra 11 no desktop. O passo adicional é **Conferi a rua e o número**, confirmação obrigatória para posição aproximada, existente na `main` desde `ff60d025`. A decisão versionada `approximate-address-acknowledgement-2026-09-24` já explica que as entradas `delivery-simple`/`delivery-pin-adjust` ficaram congeladas sem esse toque por ausência da nova medição com Mapbox autorizado. Não se retirou a confirmação nem se elevou a baseline.

O [controle estático contra `origin/main`](testes/menu-delivery-ratchet-origin.json) verifica igualdade integral do `AddressStep`, da baseline e da função `driveDeliveryToCheckout` usada nos percursos, com hashes normalizados para LF. Registra também as duas sequências completas de interações. Isso distingue a baseline defasada de uma regressão de etapas introduzida nesta compactação. O artefato medido não renderiza o pino Mapbox; a comparação condicional correspondente e **PUB03 continuam não certificados**. Os seis desfechos funcionais aprovados não transformam esse ratchet histórico em aprovação.

O soak anterior continua ligado aos seus próprios hashes; não é apresentado como uma execução de 60 minutos deste novo bundle. Nenhuma destas jornadas certifica latência sob a permanência concorrente, serviços reais ou aparelho físico.
