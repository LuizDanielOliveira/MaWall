# Gate de lint do frontend

## Objetivo

O frontend principal agora participa de `turbo lint` e do CI. O comando
`pnpm --filter @restaurant-os/web lint` usa a API do ESLint em modo somente
leitura (`fix: false`): ele não reescreve arquivos, não executa `--fix` e não
usa um baseline por arquivo ou linha.

Erros das configurações recomendadas de JavaScript e TypeScript e violações de
`react-hooks/rules-of-hooks` bloqueiam o CI imediatamente. Qualquer warning de
uma regra que não esteja na tabela abaixo também bloqueia o CI.

## Dívida temporária e ratchet

O primeiro inventário, em 13 de julho de 2026, encontrou 127 diagnósticos ao
ativar de uma só vez todas as regras recomendadas pelo React Hooks 7, incluindo
as regras de prontidão para React Compiler. Depois de separar essa migração e
remover os erros de código morto, o orçamento temporário ficou restrito a duas
regras:

| Regra | Limite atual | Meta |
| --- | ---: | ---: |
| `react-hooks/exhaustive-deps` | 39 | 0 |
| `react-refresh/only-export-components` | 7 | 0 |

O runner aceita uma redução, mas rejeita qualquer contagem acima do limite da
regra. Sempre que uma alteração remover warnings, o limite correspondente deve
ser reduzido no mesmo pull request; aumentar um limite para liberar o CI não é
aceitável. Não devem ser adicionados `eslint-disable` para consumir o orçamento.

## React Compiler

As regras adicionais de prontidão para React Compiler (`refs`, `purity`,
`immutability`, `set-state-in-effect` e relacionadas) não fazem parte deste
gate inicial. Elas precisam de uma frente própria de refatoração e testes de
regressão, pois o inventário mostrou alterações transversais em componentes de
operação, mapas e visualizações 3D. Até essa frente terminar, não se deve afirmar
que o frontend está pronto para React Compiler.

## Definição de concluído

O estado final é orçamento zero para as duas regras, remoção do runner de dívida
e execução direta de `eslint . --max-warnings 0` no CI.
