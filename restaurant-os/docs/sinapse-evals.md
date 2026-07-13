# Eval set versionado da Sinapse

## Escopo deste baseline

O primeiro conjunto congelado avalia, sem rede e sem custo de modelo, a camada
determinística que decide se uma afirmação pode chegar ao operador. Ele cobre
grounding, figuras financeiras/percentuais, ausência de evidência, referências
fora do conjunto autorizado, exposição indevida de identificadores e prompt
injection em texto externo.

O comando planejado para o CI é:

```bash
pnpm --filter api eval:ai:offline
```

O dataset canônico está em `services/api/evals/sinapse.v1.json`. Cada alteração
de caso, prompt ou política deve criar uma nova `datasetVersion` e registrar
`promptVersion` e `policyVersion`. IDs são estáveis e nenhum caso pode conter
dados pessoais reais.

## Gates

O baseline inicial exige:

- 100% dos casos aprovados;
- zero falha no conjunto adversarial;
- custo externo total igual a zero;
- p95 da avaliação determinística abaixo de 250 ms;
- dataset válido, sem IDs duplicados, e sem padrão óbvio de e-mail ou CPF.

Uma regressão adversarial bloqueia a release mesmo que a taxa agregada pudesse
permanecer alta. O relatório contém apenas IDs, métricas e motivos de recusa; os
dados congelados são sintéticos.

## O que este baseline não prova

Este runner não mede ainda o comportamento de um modelo remoto. Ele prova a
política/guard offline e oferece um contrato estável para plugar candidatos de
modelo depois. Não é correto usar seu resultado para afirmar que um modelo é
“factual”, “seguro” ou “pronto para autonomia”.

O próximo nível deve manter três conjuntos separados:

1. `golden`: invariantes estáveis e respostas esperadas;
2. `adversarial`: injection, tenancy, PII, autorização e contradições;
3. `production-replay`: casos reais somente depois de sanitização e aprovação.

## Modo online futuro

O modo online será explicitamente opt-in, nunca parte implícita de `test` ou
`build`. Antes de existir, precisa de:

- allowlist de modelo e versão de prompt;
- teto de chamadas, tokens, custo e duração;
- credencial exclusiva de avaliação;
- redactor/DLP antes do envio;
- gravação do hash do caso e métricas, sem persistir PII;
- comparação com baseline e aprovação humana para regressão de custo/latência;
- execução sem tools mutáveis e sem qualquer caminho para autopilot.

## Linguagem científica

Diferenças entre recomendações aceitas e não aceitas são associações
observacionais: o gestor escolhe o tratamento e os grupos podem ser diferentes.
Até existir randomização ou desenho quase-experimental robusto, a UI e os
relatórios devem usar “uplift observado”, “associação observada” ou “diferença
entre grupos”, nunca “efeito causal comprovado”.
