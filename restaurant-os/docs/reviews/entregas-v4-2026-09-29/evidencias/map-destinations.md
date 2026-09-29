# Destinos textuais do mapa: foco, montagem e ciclos

O defeito de teclado foi confirmado também em `origin/main` (`ccd7f6d10762b8fa447a485fa88ac2891c94b6f4`): tanto `LeafletDeliveryMap.tsx` quanto `MapboxDeliveryMap.tsx` montavam um botão por destino leve dentro de `ul.ros-sr-only.rd-map-light-list`. A classe recortava visualmente a lista, sem retirar os botões da ordem de Tab ou revelar o destino focado. Não havia disclosure visível ou regra de foco que corrigisse essa navegação. Portanto, a origem é anterior à V4.

O commit `7419b301` substituiu essa lista pelo componente compartilhado `MapLightDestinations`, com `details`/`summary` nativos, texto localizado e lista visível com rolagem. Fechado, o componente mantém apenas o ponto de entrada do resumo e não monta os `li` nem seus botões. Aberto, preserva todos os IDs e a seleção pelo callback atual, sem depender de cartões ocultos da doca. A memoização usa o conjunto de destinos estável; selecionar uma parada não precisa reconstruir a lista inteira. A posição e os limites de altura foram tratados localmente, respeitando os controles do mapa e os estados de painéis que ocupam o mesmo espaço.

O texto inicial do resumo era longo a 200% de fonte. O artefato final `3935f6a9` usa **“Outras paradas” / “Other stops”**, distinguindo a lista dos marcadores ricos já presentes. O [controle dos catálogos](testes/map-destinations-locales.json) conserva 499 folhas em cada idioma, comparando a união de `delivery` e `deliveryOnDemand`: somente o valor de `delivery.map.lightPinsList` mudou; as demais chaves e seus valores foram preservados.

## Testes de fonte e limites de cada prova

- [Quatro testes focados](testes/map-light-destinations.tap), 4/4, zero skips, 8,626 s: abertura/fechamento nativos do componente montado, preservação dos mil IDs, callback do proprietário atual, estabilidade na seleção e contratos do Canvas. São testes de comportamento com ambiente de DOM de teste; não substituem navegador real.
- [Ciclo de vida dos motores](testes/map-engine-lifecycle-disclosure.tap), 6/6, zero skips, 3,824 s: o contrato H2.3 passou a afirmar zero botões quando fechado e 18 destinos textuais após abrir o disclosure, preservando o teto de 12 marcadores ricos, a promoção do destino selecionado e os demais contratos da suíte. O teste usa o ambiente controlado do motor, sem certificar Mapbox público real.
- [Typecheck](testes/map-light-destinations-typecheck.txt): `tsc --noEmit`, Node 22.23.2, saída 0 sem diagnósticos.

Esses resultados são registros existentes, não novas execuções feitas para redigir este relatório.

## Matriz compilada 7419 e correção do instrumento

A [primeira tentativa](central-destinations-7419/facts.json) permanece arquivada como falha. Seu teste de visibilidade tratava `getClientRects().length > 0` como suficiente e exigia que o botão **“Fechar opções do mapa”**, descendente de um `details` fechado, recebesse hit-test. Retângulos de layout desse descendente não demonstram que ele esteja exposto ao usuário. A correção do helper passou a verificar ancestrais `details` fechados, preservando a checagem de alcance dos controles realmente visíveis. Nenhuma correção do produto ou relaxamento do contrato foi necessário para esse erro instrumental. Os métodos [anterior](central-destinations-7419/method.mjs) e [corrigido](central-destinations-7419-confirmed/method.mjs) continuam disponíveis com hashes distintos.

A [matriz corrigida](central-destinations-7419-confirmed/facts.json), em Chrome 154.0.8037.58, passou **10/10 casos**, com **20 imagens**: claro e escuro em 1280 × 640, 640 × 800, 640 × 520, fonte a 200% em 1280 × 900 e zoom nativo do navegador a 200%. Em cada caso, verificou ausência de botões textuais quando fechado, Tab/Shift+Tab/Enter nativos, foco visível na lista aberta, controles alcançáveis e documento sem transbordamento horizontal. A seleção do último botão da lista revelou e focou o destino canônico na doca; o mapa permaneceu único e nenhuma requisição não GET foi emitida.

O conjunto completo da fixture foi preservado exatamente: **1.000 destinos = 988 botões textuais abertos + 12 marcadores ricos**, sem duplicação ou perda. A inspeção visual registrada pelo coordenador incluiu [estreito e baixo, escuro](central-destinations-7419-confirmed/estreito-baixo-dark-open.jpg), [fonte 200%, claro](central-destinations-7419-confirmed/texto200-light-open.jpg) e [zoom 200%, escuro](central-destinations-7419-confirmed/browser-zoom200-dark-open.jpg). A imagem de fonte ampliada motivou o resumo mais curto.

O [manifesto 7419](central-destinations-7419-confirmed/artifact.json) identifica 483 arquivos compilados, com digest agregado `c66b7c5f5806a761103954e129ff8448d6790bec56b24bd22298f591186bdf36`, idênticos antes e depois, e `cleanupErrors: []`. O término registrado foi 2026-09-29 17:26:16 UTC. A tentativa instrumental anterior usou o mesmo digest e permanece reprovada; o resultado posterior não a apaga.

## Texto ampliado no artefato final 3935

O pin `central-v4-3935f6a9-dist` teve uma [checagem específica de fonte 200%](central-destinations-text-final/facts.json): **2/2 casos**, claro e escuro, com **quatro imagens**. Não se apresenta esse recorte como repetição dos dez casos anteriores. O novo resumo manteve alcance, ausência de transbordamento, todos os destinos, seleção com foco canônico e zero requisições não GET. A altura observada do resumo em 200% passou de 281,78 px no texto anterior para 160,89 px no texto final, sem reduzir o tamanho da fonte. O coordenador inspecionou a [imagem final clara](central-destinations-text-final/texto200-light-open.jpg).

O [manifesto final de texto](central-destinations-text-final/artifact.json) registra 483 arquivos, digest `125714467665a435b111579ffb324768a449415daa705663b4e2bc02daaa587f`, bytes idênticos antes/depois e limpeza sem erros. Término: 2026-09-29 17:41:01 UTC. Esse mesmo digest identifica o ensaio de ciclos abaixo; os hashes não são confundidos com 7419.

## Vinte ciclos fechados no artefato final

O [ensaio de ciclos](central-destinations-cycles-final/facts.json) executou duas aberturas/fechamentos de aquecimento e **20 ciclos medidos por Enter nativo**, num único caso desktop claro, 1280 × 640. Antes do aquecimento, os 18 tiles iniciais estavam carregados, zero pendentes e zero falhas, com contagens estáveis por pelo menos um segundo. O roteiro começou às 17:39:46 UTC e concluiu os fatos às 17:40:00 UTC.

Cada checkpoint fechado, após os ciclos 0, 5, 10 e 20, fez duas chamadas explícitas de GC com pausas de 100 ms. Foram preservados os dados brutos de `Memory.getDOMCounters` e `Runtime.getHeapUsage`:

| Ciclos medidos concluídos | Documentos | Nós DOM | Listeners | Heap JS usado, bytes |
| --- | ---: | ---: | ---: | ---: |
| 0, após dois aquecimentos | 1 | 8.621 | 1.093 | 94.767.816 |
| 5 | 1 | 8.621 | 1.093 | 94.841.200 |
| 10 | 1 | 8.621 | 1.093 | 94.859.228 |
| 20 | 1 | 8.623 | 1.093 | 94.923.984 |

Em todos os checkpoints: **zero listas, zero `li`, zero botões textuais fechados, um mapa, zero erros e zero requisições não GET**. Em todas as aberturas, o conjunto exato de mil destinos foi novamente conferido. As diferenças observadas entre 0 e 20 foram +2 nós, zero documentos, zero listeners e **+156.168 bytes de heap usado**. Não se descartou a oscilação, não se aplicou um teto artificial para escondê-la e não se atribuiu esse pequeno delta a uma causa sem prova.

O [startup](central-destinations-cycles-final/startup.json) e o [manifesto final](central-destinations-cycles-final/artifact.json) preservam o digest 3935 acima e o hash do helper `d9329037741439cc390c0066254f81e54e557a7f3aa180d970c9925667e62d0b`. A verificação funcional, a identidade do artefato e a limpeza passaram. O processo próprio do navegador encerrou por SIGTERM; servidor e perfil temporário foram limpos, sem erros registrados.

Esse ensaio curto comprova a montagem/desmontagem funcional observada e informa contagens após GC. **Não é uma hora de permanência, não demonstra ausência absoluta de vazamento e não identifica retentores.** Também não é uma medição de latência: as pausas de GC são deliberadas. A carga de 988 destinos ocorre apenas quando o usuário abre a lista; sua aprovação temporal pertence às medições próprias da central. A prova compilada usa Leaflet e fixture sintética, não serviço de produção, aparelho físico, leitor de tela real ou Mapbox público autenticado. Nenhum soak de hash anterior foi reapresentado como ensaio de uma hora do artefato 3935.

## Arquivo dos instrumentos e restauração

O [manifesto dos helpers](tools/map-destinations/helpers-manifest.json) registra SHA256 e tamanho das quatro cópias em `tools/map-destinations/`: [matriz](tools/map-destinations/audit-map-destinations.mjs), [texto 200%](tools/map-destinations/audit-map-destinations-text200.mjs), [ciclos](tools/map-destinations/audit-map-destinations-cycles.mjs) e [controle dos catálogos](tools/map-destinations/check-delivery-map-locales.mjs). O [método dos ciclos](tools/map-destinations/cycles-method.md) mantém a preparação histórica, anterior à execução descrita acima.

Para restaurar, copie o helper escolhido para `restaurant-os/.tmp` com o mesmo nome, pois seus imports relativos pressupõem esse local. Os três helpers de navegador recebem o diretório de saída novo e o pin compilado como argumentos e devem ser iniciados com o diretório corrente em `restaurant-os`. O checker de catálogos lê a fonte atual e compara com `7419b301`; a reprodução do resultado registrado exige a fonte `3935f6a9`. Ele escreve um caminho fixo de evidência, que deve ser preservado antes de qualquer futura execução. Arquivar ou restaurar esses arquivos não executa testes nem valida outro artefato.

Nesta redação houve apenas leitura pontual das provas existentes, cópia dos instrumentos e cálculo de seus hashes. Não houve build, navegador, teste, alteração da matriz de critérios ou atualização do relatório geral de performance.
