# Fluxos do painel e prova de navegador — 23/09/2026

O verificador de `c17817242d2ca26cc62aedb64338ce0e49e5c34c` passou 46 fases
e falhou na fase 47, `admin-browser-quality`. Seu recibo original permanece
`NO_GO` em `artifacts/release/c17817242d2ca26cc62aedb64338ce0e49e5c34c/evidence.json`.

## Correções

- A opção de endereço sem número nas configurações tinha checkbox nativo
  de 13px. Agora o controle mede 24px e o rótulo conserva área de toque de
  44px, sem alterar estado, persistência ou validação do endereço.
- A marca Mercado Pago no catálogo usa a chave dos dois idiomas existentes.
- Chromium e Firefox abrem o catálogo atual de integrações. O ensaio segue
  catálogo → configuração → ação explícita de abrir a operação, com orçamento
  exato de consultas e sem mutação espontânea.
- A falha das flags continua bloqueando operação, consultas e controles
  operacionais. O teste espera as duas respostas HTTP 500 do retry configurado
  antes de medir o estado final. A configuração autorizada por `settings.manage`
  permanece disponível, conforme a política vigente.
- O teste da doca abre a equipe pelo controle visível e percorre todas as
  fichas. Mede recorte e sobreposição após rolagem, inclusive hit-testing em
  cinco pontos; a ação de cadastrar também precisa estar alcançável.
  O contrato que protege o espaço do anel dos avatares permanece exigido.

## Verificação anterior ao commit

Build web, lint, typecheck, i18n, 2.947 testes web e smoke Firefox passaram.
O fluxo de integrações passou nas seis larguras de cada tema. A inspeção
visual cobriu desktop e tablet, nos temas claro e escuro.

As matrizes completas passaram os 185 casos funcionais e de acessibilidade
por tema. O gate permaneceu reprovado pela comparação estrutural: 31
referências antigas adicionais em cada tema, depois da atualização inicial
das seis entradas do catálogo. Os logs dessa reprovação foram preservados.

Cada diferença foi confrontada com o histórico e as imagens atuais:

| Tela | Origem da diferença |
| --- | --- |
| Entregas | `665391ec`: cabeçalho da doca, equipe recolhível e controles agrupados; `e86a777b`: contadores duplicados removidos. |
| Configurações | `43a7c627`: prévia, opção S/N, minimapa de 240px e confirmação da entrada. |
| Pedidos | `31f3df3c`: filtro Todos selecionado com fundo neutro; `aria-pressed` preservado. |
| Login e botão do salão | `bd3766b6`: contraste do rodapé e da seleção. |
| Mesas em tablet retrato | `d9f2b9fa`: ações de 36px para 44px, explicando o deslocamento acumulado. |
| Texto de tempo no salão | `a6371df0`: nova fixture de abertura; diferença de cinco caracteres atravessa a faixa de 32 caracteres. |

A captura de diagnóstico do salão demonstrou uma limitação preexistente:
o Node produz as datas da fixture pelo relógio real, enquanto o navegador
congela em julho. As idades futuras aparecem como menos de um minuto.
A atualização da referência descreve essa fixture; **não prova envelhecimento
representativo das sessões** e não altera os relógios do produto.

Após inspeção visual de desktop/tablet e configurações móveis nos dois temas,
foram capturadas propostas limitadas a essas rotas: 39 casos por tema,
todos aprovados. A comparação usou o mesmo comparador e as mesmas tolerâncias.
Seis entradas que não tinham reprovado foram preservadas do original.
O diff final altera exatamente **37 das 185 entradas por tema** (31 acima e
seis de integrações), sem inclusão, exclusão ou aumento de tolerâncias.

Essas provas e a revisão independente autorizam a atualização das referências;
não reclassificam os logs anteriores. O gate integral do SHA de merge ainda
precisa comparar a matriz completa contra as referências atualizadas.
Não constituem CI oficial nem decisão GO.

Logs locais:

- [Web — 2.947 testes](../../../.tmp/browser-flow-test-1790201886342.log).
- [Firefox](../../../.tmp/browser-flow-firefox-1790201835862.log).
- [Integrações — desktop](../../../.tmp/browser-flow-browser-1790202140601.log).
- [Integrações — seis larguras claras](../../../.tmp/browser-flow-baseline-1790202164180.log).
- [Integrações — seis larguras escuras](../../../.tmp/browser-flow-baseline-1790202198284.log).
- [Matriz clara — 185 casos e reprovação estrutural preservada](../../../.tmp/browser-flow-browser-1790202250418.log).
- [Matriz escura — 185 casos e reprovação estrutural preservada](../../../.tmp/browser-flow-browser-1790202627602.log).
- [Propostas por rota — claro](../../../.tmp/browser-flow-baseline-review-1790202999001.log).
- [Propostas por rota — escuro](../../../.tmp/browser-flow-baseline-review-1790203114642.log).
- [Comparação das propostas e entradas preservadas](../../../.tmp/browser-flow-baseline-comparison-20260923.json).
- [Diagnóstico do texto do salão](../../../.tmp/floor-text-diagnostic-20260923.log).

## Identidade e limites

O diff não altera backend, schema, migrations ou dependências. As provas de
restore e rollback continuam vinculadas a `c1781724`, com seus limites e a
ressalva original de cleanup. Igualdade dos insumos não transforma essas
provas em novo exercício de recuperação cloud.

O SHA resultante do merge exige preflight e verificação canônica completos,
além da conferência do painel publicado e do roster dos serviços. O estado
de promoção permanece inalterado. GitHub Actions e as provas externas
pendentes não são substituídos pelos testes locais.

## Conferência do tamanho de CSS após o primeiro merge

O candidato `91f16541ffb375ba73fcc5b9c70d30b1eabdd27e` parou em
`recovery-contract-tests`: a referência exata de bytes normalizados ainda
declarava 404.346, enquanto as duas regras do checkbox elevaram o valor
medido para 404.563. Seu recibo `NO_GO` permanece preservado.

O comando oficial `check-token-adoption.mjs --update-baseline`, sem
`--allow-regression`, atualizou somente `substrateBytes` (+217 bytes).
O acréscimo está dentro da tolerância existente de 1 KiB, que não foi
alterada; métricas de adoção e limites por área permaneceram iguais.
Os quatro testes de normalização passaram. Nenhuma fonte do produto
mudou nesse complemento, que precisa de outro SHA e recibo integral.
