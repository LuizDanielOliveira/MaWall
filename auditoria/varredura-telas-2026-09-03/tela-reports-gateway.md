# /app/reports/gateway — Extrato do gateway e dinheiro preso

Auditada por mim, no laço principal, em 03/09/2026.

## Arquivos lidos

- `apps/web/src/components/reports/GatewayPanel.tsx` (708)
- `apps/web/src/reports.css:740-800` e o bloco de impressão `:978-1000`
- `apps/web/src/lib/api.ts:3009-3038` (tipo `GatewayStatement`)
- `services/api/src/reports/reports.service.ts:610-690` (o agregado)

## Veredito

**Não achei defeito nesta tela.** É a melhor construída das que olhei até agora,
e o motivo vale registrar: ela trata "não sei" como um estado próprio em todos
os níveis, em vez de deixar o zero fingir precisão.

## O que conferi, e por que passou

### Nulo não vira zero — e a regra vale também no total
A tela declara a regra no cabeçalho (`:44-46`): `feeCents: null` significa "o
provedor ainda não informou", e `0` afirmaria "não houve taxa". Fui ver se o
AGREGADO respeitava, porque é ali que esse tipo de regra costuma quebrar — e
respeita: `feeCents` do extrato soma só as taxas **informadas**, e o que falta
viaja em campos separados (`unreportedCount`, `unreportedGrossCents`). O
`feePercent` é calculado sobre `grossCents - unreportedGrossCents`
(`reports.service.ts:688`), não sobre o bruto todo. Por linha, `semNenhuma`
troca o valor por "não informado" com dica explicando.

### "Não consegui olhar" é diferente de "nada preso"
`:330-342` e `:399-403`. O comentário diz por extenso que `isError` continua
desenhando, porque um bloco vazio afirmaria que não há dinheiro preso quando a
verdade é que a consulta falhou. É exatamente o tema do E3, honrado.

### As duas leituras moram na mesma tela, de propósito
O cabeçalho registra o motivo: separadas em abas, quem fecha o mês leria o
agregado sem nunca ver que há dinheiro fora dele.

### Tabela, dinheiro e papel
`.rep-table-wrap` tem `overflow-x: auto`, então a tabela rola no próprio
contêiner e não empurra a página. `tabular-nums` nas colunas de valor. E há um
bloco de impressão que troca para `overflow: visible`, com o motivo escrito: no
papel `overflow-x: auto` vira corte seco e a folha sai com metade das colunas
sem nenhum sinal de que faltava.

### Uma coisa que eu quase reportei errado
A regra de `tabular-nums` exclui as colunas 1 e 2. Na tabela por método a
coluna 2 é a contagem, e eu ia registrar como desalinhamento — mas ela não é um
número puro: pode sair `"3 · 1 não informado"`. A exclusão está certa.

## Não consegui

- Não medi em navegador (regra da varredura).
- Não conferi o comportamento com o provedor devolvendo taxa parcial no meio de
  uma paginação — precisaria de dado real.
