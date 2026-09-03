# /app/cash — Caixa e turno

Auditada por mim, no laço principal, em 03/09/2026.

## Arquivos lidos

- `apps/web/src/components/cash/CashCenter.tsx` (:55-56, :96, :129, :156, :310, :614-683, :1086-1087, :1208-1209, :1289-1292, :1351-1378, :1400-1402, :1436-1475)
- `apps/web/src/components/cash/CashDialogs.tsx` (:271-390)
- `apps/web/src/components/cash/shift-close.css`

## Veredito

A parte do FECHAMENTO FORÇADO (E5) está certa: `force` com motivo obrigatório,
que é o único que o servidor aceita; dinheiro não conferido continua barrando.
Mas a conferência do dinheiro, que é o coração desta tela, tem um defeito de
controle: **não é cega**, e a tela é desenhada para não ser.

## Achados

### A conferência de caixa não é cega: o esperado fica acima do campo, e a diferença acompanha a digitação
- tipo: bug
- gravidade: serio
- onde: `apps/web/src/components/cash/CashDialogs.tsx:362-363` (esperado
  renderizado: `<strong>{formatCashMoney(summary.cash.expectedCashCents)}</strong>`
  logo acima do `<input>` de "contado", `:365-375`) e `:376`
  (`<DifferencePreview difference={difference} />`, com `difference` calculado
  por `useMemo` a cada tecla em `:294-300`)
- o que acontece: quem fecha o turno vê o valor que o sistema espera antes de
  contar, e vê a diferença cair a zero conforme digita. Uma contagem que "bate"
  aqui não prova nada — dá para digitar até bater. O sistema também exige nota
  quando a diferença é diferente de zero (`:314-316`), o que, junto com a
  diferença ao vivo, cria o incentivo exato de digitar o número que dispensa a
  nota. O próprio painel diz que "um número errado aqui é uma acusação contra um
  funcionário"; um número certo digitado a partir do esperado é o oposto: uma
  falta que ninguém acusa.
- sugestão: conferência cega por padrão. No fechamento, esconder o esperado e a
  pré-visualização da diferença até o contado ser confirmado; mostrar os dois
  DEPOIS, com a nota obrigatória quando divergir. O esperado continua visível
  no painel "atual" durante o turno (`CashCenter.tsx:1086`), que é outra
  tela e outro momento. Se houver motivo de produto para manter aberto, que
  seja uma configuração da filial com padrão cego — não o desenho fixo.

### Tratado como padrão de cinco telas (ver `tela-menu.md`)
- `cash.utils.ts:64-65` devolve `error.message` cru ao operador.

## O que conferi, e por que passou

- **Forçar o fechamento** (`CashCenter.tsx:156, :663-683`): `force` exige
  motivo, o servidor é o único que aceita, e a recusa vem tipada em
  `readShiftCloseBlockers`. Até 03/09 a função chamava `closeShift` sem `force`
  e jogava fora o corpo da recusa — hoje lê os bloqueadores e mostra o que
  ficou pendente.
- **Diferença por método** (`:96`, `:1351-1378`): os dois de maquininha ficam
  separados "justamente para que a diferença fique visível na conferência"; a
  linha negativa recebe classe própria; `null` vira "—", não zero.
- **Painéis isolados** (`:310`): "um painel saudável não pode esconder um
  painel quebrado" — boundaries por painel.

## Não consegui

- Não medi em navegador (regra da varredura).
- Não verifiquei se existe configuração de filial para conferência cega — a
  busca por `blind`/`cega` no componente não achou nada.
