# Comparações financeiras com evidência

`analyze_financial` é uma ferramenta local, somente de leitura. Ela usa o mesmo mapa de evidências da pergunta e os mesmos caminhos protegidos do cálculo exato. Não consulta contas externas, não chama um provedor e não altera preço, estoque, pedido ou pagamento.

## Contrato

- `comparar`: dois operandos em ordem, `esquerda` e `direita`. O servidor determina maior/menor/igual e calcula primeiro menos segundo. O sinal não depende da prosa do modelo. Zero, valores negativos e igualdade são casos válidos.
- `contribuicao`: uma `receita` seguida dos `custo_variavel` informados. O resultado é **contribuição parcial**, sem afirmar cobertura completa de custos ou lucro. Custos fixos explicitamente identificados, receita repetida como custo e operandos duplicados são recusados.
- Todo operando possui `ref` e JSON Pointer de uma evidência da pergunta. Não se aceitam números livres. Fontes hipotéticas/previsões permanecem sugestões; origem de anexo permanece marcada. Campos de anexo ilegíveis não podem participar do cálculo.
- Unidade deriva dos campos `Cents`/`Pct`/`Percent` e da moeda explícita (`currency`/`moeda`), com BRL como contrato dos campos monetários MaWall sem outra moeda. Moedas e dimensões diferentes não são comparadas. `basis`/`priceBasis`, quando presentes, devem coincidir; preço por unidade não é confundido com total agregado. Base parcialmente identificada também é recusada. Quando ambas as fontes não explicitam uma base, compara-se apenas seus valores; a equivalência de período/quantidade não é certificada.
- Soma/subtração de medidas iguais pode herdar unidade de `calculate`; produtos, divisões e literais sem dimensão não ganham unidade por suposição. Diferença entre percentuais é exibida em **pontos percentuais**, não como variação percentual.

A saída preserva origem/operandos e devolve uma `claim` pronta. O prompt pede sua reprodução. O validador exige o texto e as vinculações geradas pelo servidor para aceitar essa interpretação completa. Trocar “menor” por “maior” ou acrescentar uma conclusão de lucro não recebe a confiança dessa saída. O handler registra o resultado derivado e preserva permissões das fontes; a ferramenta não pode substituir as evidências originais com seus operandos.

## Prosa já existente

O guard adicional confere relações financeiras binárias explícitas, incluindo negação e limites inclusivos, contra os valores na **ordem do texto**. Relações aproximadas ou de múltiplos operandos precisam da ferramenta; um número correto sozinho não valida “quase”, “dobro” ou “consome”. Contribuição/margem/cálculo genérico não vira lucro por trocar seu rótulo.

Comparações do read model financeiro mantêm o fluxo anterior: uma frase como “100% acima” é conferida contra `atualCents`, `anteriorCents` e `variacaoAbsPct`, incluindo sinal e percentual recalculado. Diferenças simples de margem entre produtos continuam aceitas quando as identidades citadas vinculam a ordem dos operandos.

Isso é uma gramática limitada com cálculo determinístico, não uma prova semântica de toda linguagem natural. A identidade econômica de cada campo e a completude dos custos ainda dependem do contrato da fonte. A ferramenta explicita a lacuna em vez de presumir lucro. Relações fora da gramática devem ser reparadas usando a claim da ferramenta ou respondidas com a limitação correspondente.

## Evidência local

O corpus `financial-analysis.spec.ts` avalia também a resposta final de `validateStructuredChatAnswer`, não apenas o objeto calculado. Inclui o caso auditado de comissão de R$ 19,50 comparada com ingredientes de R$ 20,00, falsos e verdadeiros, negativos/zero/igualdade, negação, unidade/base, precisão monetária até o inteiro seguro máximo, pontos percentuais, contribuição sem lucro e proveniência hipotética/de anexo. Casos corretos existentes permanecem na suíte.

`assistant-chat.deterministic.spec.ts` executa o loop real com provedor simulado: chamada da ferramenta, evidência, dois guards e texto retornado. Não há medição nova de acerto de um modelo real, latência/custo do provedor, conversão de usuários ou produção. Os relatórios preservados de eval anterior são baseline histórica e não foram reclassificados como prova desta versão.
