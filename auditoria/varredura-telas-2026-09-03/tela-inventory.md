# /app/inventory — Estoque

Auditada por mim, no laço principal, em 03/09/2026.

## Arquivos lidos

- `apps/web/src/components/inventory/InventoryCenter.tsx` (:37-54, :119-165, :328-333, :405-445)
- `apps/web/src/components/inventory/InventoryDialogs.tsx` (:67-71, :245-259)
- `apps/web/src/components/inventory/GuidedRecipeDialog.tsx` (:9-25, :180-190, :235)
- `apps/web/src/components/inventory/inventory.utils.ts` (:106-107)

## Veredito

Os dois riscos clássicos de estoque estão cobertos: a unidade **vem do insumo e
não é escolhida na ficha** ("deixar o operador digitar g para um insumo em kg
erraria a baixa por mil", `GuidedRecipeDialog.tsx:184-186`), e ficha vazia não
salva (`:25`, `:235`). Valores negativos são recusados na entrada
(`InventoryDialogs.tsx:71`). O que ficou aquém é uma exceção na regra do motivo.

## Achados

### Perda ("waste") sai do estoque sem motivo
- tipo: bug
- gravidade: serio
- onde: `apps/web/src/components/inventory/InventoryDialogs.tsx:245` —
  `if (mode !== "in" && mode !== "waste" && reason.trim().length < 3)`
- o que acontece: saída manual e ajuste exigem motivo de 3+ caracteres; entrada
  não exige (faz sentido); **perda também não exige**. É justamente o modo pelo
  qual mercadoria desaparece sem rastro: "deu perda" fecha a conta e ninguém
  precisa dizer por quê. Num estoque de restaurante, perda sem motivo é
  dinheiro saindo sem assinatura.
- sugestão: exigir motivo para `waste` como para `out`; se a intenção era
  agilizar, oferecer motivos frequentes como chips (vencido, quebrou, queimou)
  em vez de dispensar o campo.

### Tratado como padrão de cinco telas (ver `tela-menu.md`)
- `inventory.utils.ts:106-107` devolve `error.message` cru.

## O que conferi, e por que passou

- **Unidade do insumo, não da ficha** (`GuidedRecipeDialog.tsx:180-190`).
- **Ficha vazia não salva** (`:25`, `:235`): "não baixaria nada e ainda tiraria
  o produto do diagnóstico".
- **Negativo recusado** (`InventoryDialogs.tsx:71`): estoque, mínimo e custo.
- **Consultas não disparam em segundo plano** (`InventoryCenter.tsx:136-165`,
  `refetchIntervalInBackground: false` em cinco consultas) — tablet esquecido
  aberto não martela o servidor.
- **Filtro por unidade** (`:119`, `:328`).

## Não consegui

- Não medi em navegador (regra da varredura).
- Não conferi o `MenuStockDiagnosis` contra dados reais de venda.
