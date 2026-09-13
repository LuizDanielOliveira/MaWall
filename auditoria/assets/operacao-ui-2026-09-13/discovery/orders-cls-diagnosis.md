# Pedidos: CLS na chegada das contagens — diagnóstico de 13/09/2026

O defeito reproduz no build imutável `cb9e6e947443fb7ac7a66a535ec3078df484f7e3`, Chrome 153.0.8010.36/Windows. Não depende de Linux. Nenhuma fonte, baseline ou critério de qualidade foi alterado nesta investigação; o pacote versionado cb9 permaneceu fechado.

## Protocolo

`run-orders-cls.mjs` importa a fixture oficial `authenticatedQualityFixtureScript` e o recorder oficial `createLayoutShiftRecorder` de `check-web-browser-quality.mjs`/`layout-shift-diagnostics.mjs`. Usa os dados oficiais vazios, data congelada, tema explícito, realtime desligado, cache de rede desativado, reduced motion e bypass de service worker. Registra LayoutShift antes da navegação por 5,8 s, sem input, sem reset/sampling do CLS. A amostragem adicional de geometria via rAF é diagnóstica; a validação conclusiva deverá vir do gate oficial no novo build.

O override CSS é inserido antes do primeiro desenho e identificado por `config.override`/`config.strategy`. Nos testes de atraso, somente a entrega da resposta de `/api/orders/summary` é adiada 1200 ms; o corpo da fixture permanece igual.

## Causa observada

No caso 1024/light original (`orders-cls-official-v2/light-original.json`):

1. Hanken termina de carregar em 271 ms. O primeiro toolbar observado em 669 ms tem altura 44 px e zero spans de contagem; origem ocupa 247,125 px e ações ficam na primeira linha.
2. As respostas de summary chegam em 661,3 ms. No render observado em 717,5 ms aparecem os quatro zeros: a origem passa a 296,9375 px, aumento de 49,8125 px.
3. Ações passam de y=106,1875 a y=156,1875; toolbar cresce de 44 para 92 px. A linha do link passa de y=158,1875 a y=206,1875.
4. JetBrains começa a carregar em 720,6 ms, depois do salto dominante. Seu carregamento acrescenta só 0,625 px à origem. A fonte principal não é a causa do wrap.

O grupo de ações já existe no primeiro render, com a mesma altura DOM de 40 px. As dimensões 40→90 vistas na atribuição de LayoutShift incluem a área visual pintada; a medida DOM do toolbar é 44→92 px. O conteúdo/autoridade de “Novo pedido” não precisou aparecer depois para causar o salto.

## Experimentos

| Largura | Variante | CLS claro | CLS escuro | Resultado |
| --- | --- | ---: | ---: | --- |
| 1024 | original, resposta normal | 0,140670 | 0,140670 | reproduz falha >0,1 |
| 1024 | actions flex 100%, normal | 0,006810 | 0,006810 | reduz salto nesta largura |
| 768 | actions flex 100%, summary +1200 ms | 0,182870 | 0,182870 | insuficiente: terceira linha |
| 768 | grid explícito, summary +1200 ms | 0,009406 | 0,009406 | abaixo do teto |
| 1024 | grid explícito, summary +1200 ms | 0,005464 | 0,008153 | abaixo do teto |
| 1100 | grid explícito, summary +1200 ms | 0,007284 | 0,007871 | abaixo do teto |

O flex isolado reprovou em 768: toolbar começa com 92 px e termina em 144 px; Atualizar pula para a segunda linha e ações passam à terceira quando chegam as contagens. Não recomendo essa alternativa.

O grid de três colunas (`minmax(0,1fr) max-content max-content`) mantém busca/origem na primeira linha e Filtros/Atualizar/ações na segunda. A origem abrange as duas colunas finais sem wrap; filtros ativos ocupam todas as colunas na linha implícita seguinte. Nas três larguras, toolbar fica em 96 px desde zero contagens até quatro contagens; só os tracks ajustam levemente a largura. Todos os seis casos grid têm zero erro de runtime. Em 1100 a linha adicional é uma reserva deliberada de espaço, pois a versão original ainda pode caber em uma linha com a fixture vazia.

PNGs grid768 e1024 foram inspecionados: os controles estão visíveis. A pequena barra de rolagem do documento em768 já existia: original eoverride medem clientWidth756/scrollWidth758 e scrollHeight770 em768px de altura, sem caixa visível além da largura cliente. O grid não criou essa diferença de2px.

## Evidência e reprodução

- Sem atraso: `.tmp/operacao-ui/orders-cls-official-v2/`.
- Flex com atraso: `.tmp/operacao-ui/orders-cls-delayed-{768,1024,1100}/`.
- Grid com atraso: `.tmp/operacao-ui/orders-cls-grid-{768,1024,1100}/`.
- Verificação da borda768: `.tmp/operacao-ui/orders-cls-grid-768-edges/`.
- Cada diretório contém JSON por tema/variante, frames, fontes, eventos de request/response, recorder oficial e PNG final.

```powershell
node .tmp/operacao-ui/run-orders-cls.mjs --label=orders-cls-reproduction --width=1024 --summary-delay=1200 --strategy=grid
```

A primeira tentativa `orders-cls-official/` tem erro do próprio bootstrap ao inserir style antes de existir `<html>`; foi substituída integralmente por v2 e não é aprovação. Os 100 casos anteriores mediam geometria depois de estabilizar e não instrumentavam CLS inicial; por isso não certificavam este contrato. A correção de fonte e o gate oficial do novo build permanecem responsabilidade do root.
