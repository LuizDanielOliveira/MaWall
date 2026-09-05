# Triagem limitada do Semgrep registry — 2026-09-05

## Cobertura e limites

- SHA de código inspecionado: `6dd645b5700a0f90e44f28befb18b94e373e995f`.
- A [execução 33936364188](https://github.com/LuizDanielOliveira/MaWall/actions/runs/33936364188/job/101225013515) registra nove achados: dois `error` e sete `warning` no SARIF. Esses níveis não representam, sozinhos, severidade de vulnerabilidade confirmada.
- O [artefato atual 9960366005](https://github.com/LuizDanielOliveira/MaWall/actions/runs/33936364188/artifacts/9960366005) foi disponibilizado pelo conector, mas sua materialização retornou HTTP 403 (`error code: 1010`). O ZIP atual não foi lido.
- A triagem individual usa o SARIF anterior, artefato `9936045624`, associado a `ca7ebbecb6d2670811123f1cfdfaf574a4b23549`. Seu resumo antigo classificava incorretamente os nove achados como `none`; foram lidos os níveis herdados das regras no próprio SARIF.
- Os quatro arquivos apontados abaixo foram obtidos no GitHub nos dois SHAs e comparados byte a byte: todos eram idênticos. Isso sustenta a análise das fontes atuais, mas não comprova identidade dos registros ou das regras dentro do ZIP novo.
- Este registro é uma avaliação técnica limitada. Não é aceite formal de risco, prova de produção, dispensa de CodeQL ou autorização de promoção.

## Os nove apontamentos

Os caminhos abaixo são relativos a `restaurant-os/`; as linhas pertencem ao SHA inspecionado.

| Local                                                     | Regra / nível SARIF                            | Classificação técnica                                                                                                                                                                                             |
| --------------------------------------------------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/menu/storefront-meta.test.mjs:160`                  | `unknown-value-with-script-tag` / warning      | Falso positivo de teste: payload estático de XSS exercita o sanitizador.                                                                                                                                          |
| `apps/menu/storefront-meta.test.mjs:165`                  | Mesma regra / warning                          | Falso positivo: assertion proíbe o elemento de script.                                                                                                                                                            |
| `apps/menu/storefront-meta.test.mjs:820`                  | Mesma regra / warning                          | Falso positivo de teste: payload tenta encerrar o bloco JSON-LD.                                                                                                                                                  |
| `apps/menu/storefront-meta.test.mjs:828`                  | Mesma regra / warning                          | Falso positivo: assertion proíbe a criação de outro script.                                                                                                                                                       |
| `apps/menu/storefront-meta.test.mjs:836`                  | Mesma regra / warning                          | Falso positivo: comparação de valor JSON decodificado, sem escrita no DOM.                                                                                                                                        |
| `apps/menu/storefront-meta.test.mjs:1123`                 | Mesma regra / warning                          | Falso positivo: comparação estrutural do JSON-LD no teste servido.                                                                                                                                                |
| `deploy/railway/redpanda/Dockerfile:19`                   | `last-user-is-root` / error                    | Mitigado no código: bootstrap ajusta o mount fixo e executa `setpriv` para UID/GID 101, sem capabilities e com `no-new-privs`, antes do broker. Identidade efetiva de produção ainda exige evidência operacional. |
| `scripts/check-menu-browser-quality.mjs:2860`             | `wildcard-postmessage-configuration` / warning | Wildcard existe no harness isolado, em mensagem contendo somente comando de foco. O fluxo usa respostas interceptadas de teste, sem cartão real. Vazamento produtivo não demonstrado.                             |
| `services/api/src/secrets/secret-resolver.service.ts:191` | `gcm-no-tag-length` / error                    | Tag já limitada estruturalmente a 16 bytes pelo envelope. Truncamento aceito não demonstrado; a restrição explícita na API criptográfica acrescenta defesa.                                                       |

A inspeção complementar de `apps/menu/serve.mjs` confirmou escape de atributos HTML e escape Unicode de `<`, `>` e `&` na serialização JSON-LD. Os fixtures que tentam injetar scripts são proteções úteis e foram preservados.

A inspeção de `deploy/railway/redpanda/broker-entrypoint.sh` confirmou a queda de privilégios antes da abertura dos serviços. Trocar o usuário final do Dockerfile sem validar o mount Railway pode impedir a inicialização; nenhuma mudança nesse fluxo foi feita.

## Hardening aplicado ao vault

As duas operações de cifragem e a operação de decifragem agora especificam `authTagLength: TAG_BYTES`, com `TAG_BYTES = 16`. O formato do envelope, as chaves, o nonce e o AAD permanecem compatíveis. A documentação oficial do [Node.js crypto](https://nodejs.org/docs/latest-v22.x/api/crypto.html#cryptocreatedecipherivalgorithm-key-iv-options) confirma que essa opção restringe o comprimento aceito na decifragem GCM; na cifragem, 16 bytes já eram o padrão.

A regressão usa quatro envelopes sintéticos fixos produzidos pelo formato anterior: `sealed` e `scoped`, nas versões de chave atual e anterior. Também retira parte da tag preservando todo o ciphertext, mantendo o envelope acima do tamanho mínimo, e exige `SECRET_CIPHERTEXT_CORRUPT` sem retornar plaintext. São verificados os comprimentos menores de 4, 8, 12, 13, 14 e 15 bytes.

Nenhum segredo real foi usado. Nenhuma política de scanner, fixture de XSS, harness de navegador, variável de produção ou configuração de pagamentos foi alterada por este hardening. O CI e uma nova leitura do SARIF devem vincular o resultado ao próximo SHA antes de qualquer alegação sobre eliminação de apontamentos.

## Validação local

- Jest real, com a configuração existente `services/api/test/jest-unit.json`: 12 de 12 testes aprovados em `secret-resolver.service.spec.ts`. As quatro matrizes negativas verificam 24 envelopes adulterados, além das quatro provas de compatibilidade e dos quatro testes anteriores.
- TypeScript com `noEmit` e as opções relevantes do projeto: verificação focada do service, provider e teste aprovada.
- Prettier: os três arquivos desta alteração aprovados.
- Execução local em Node.js 24.19.0, com ferramentas temporárias externas ao repositório. O CI canônico em Node.js 22.23.1 ainda deve confirmar o próximo SHA; estes resultados locais não são evidência de promoção.
