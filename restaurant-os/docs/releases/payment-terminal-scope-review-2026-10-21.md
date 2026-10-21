# Revisão do manifesto de pagamentos — 21/10/2026

## Autorização e alcance

O usuário determinou nesta conversa:

> então resolva tudo que falta no código, principalmente a nota fiscal! use seus melhores agentes em paralelo e deixe tudo pronto na main. o que depender de mim deixa por último, sem dar deploy ainda

Esse pedido autoriza concluir o código e preparar sua integração na `main`. O registro aplica essa autorização ao escopo revisado abaixo; não registra uma aprovação separada deste SHA pelo usuário. A instrução de não dar deploy permanece vigente.

O manifesto de `services/api/src/payments/**` continua integral: todos os arquivos `.ts`, com as mesmas exclusões preexistentes de `.spec.ts`, `.test.ts` e `.d.ts`, caminhos ordenados e conteúdo CRLF normalizado para LF. Nenhum bloco público, arquivo público, import, sentinela ou outro hash do freeze foi repinado.

## Comparação conferida

Base: `origin/main` em `0f26a9a8e77bcd3763fa17296578453a9b95780b`. Revisão sobre `7980416929b44077dfb691410cda19371bb7072d`, acrescida da correção final de auditoria de leitura nos dois arquivos de grants. Os hashes abaixo identificam os bytes do manifesto, independentemente do commit posterior.

| Manifesto       | Arquivos | SHA-256                                                            |
| --------------- | -------: | ------------------------------------------------------------------ |
| Base            |       64 | `14cc490cc3bdce139983c2134ce81437cebe2a15ebf6f8c97e6befc60701d1a8` |
| Escopo revisado |       72 | `fdfecec9b91d47f0f79f7471c5141178646246e408405e28fe9eddb524df1080` |

São **oito arquivos novos, doze alterados e nenhum removido**. Caminhos abaixo são relativos a `services/api/src/payments/`:

| Responsabilidade                                            | Arquivos novos                                                                                                                                           | Arquivos alterados                                                                                                                                                                               |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| PK09: despacho, snapshot, consulta, webhook e convergência  | —                                                                                                                                                        | `card-terminal-orders.service.ts`, `point-orders.port.ts`, `mercadopago-point-orders.client.ts`, `payment-charges.service.ts`, `mercadopago-webhook.controller.ts`, `terminal-charge-machine.ts` |
| PK10: revisão humana, adoção e devolução tardia             | `dto/terminal-order-review.dto.ts`, `terminal-order-review.service.ts`                                                                                   | `payments.controller.ts`, `payment-attention.query.ts`, `refund-intent.service.ts`                                                                                                               |
| PK11: configuração Orders e separação do protocolo legado   | `payment-terminals-orders.controller.ts`, `payment-terminals-orders.service.ts`                                                                          | `payment-terminals.service.ts`                                                                                                                                                                   |
| Autorização por filial/conta e prontidão do software manual | `terminal-orders-authorization.ts`, `terminal-orders-grants.controller.ts`, `terminal-orders-grants.service.ts`, `terminal-orders-software-readiness.ts` | —                                                                                                                                                                                                |
| Montagem dos serviços e controllers                         | —                                                                                                                                                        | `payments.module.ts`                                                                                                                                                                             |
| Leitura das notificações refund já superadas                | —                                                                                                                                                        | `refund-dead-letter-disposition.ts`                                                                                                                                                              |

A última linha exclui apenas `SUPERSEDED_NOTIFICATION`, além do `PUBLISHED` já excluído, da lista de avisos pendentes. Não elimina `PENDING`/`DEAD_LETTER`, não altera dinheiro e não executa disposição administrativa.

## Revisão e evidência local

A revisão financeira independente verificou centavos, locks `Bill → PaymentCharge`, tenant/filial/conta/ambiente, payload congelado inclusive `platformId: null`, resposta indeterminada, webhook tardio, adoção e estorno. Foram corrigidos os achados reproduzíveis de snapshot mutável, busca incompleta, referência ausente na adoção, alertas reabertos após refund e disputa com reversão manual. Nenhum P1/P2 permaneceu aberto nesse escopo financeiro revisado.

- Revisão independente: **57/57 testes PostgreSQL** de `terminal-order-recovery.integration.spec.ts` passaram, com banco descartável removido.
- Responsável PK10: **17/17 PostgreSQL** de `terminal-order-review.integration.spec.ts` e **328 testes unitários** passaram; os lotes se sobrepõem a execuções anteriores e não devem ser somados como cobertura distinta.
- Correção final de leitura dos grants: **32 testes em três suítes** passaram, incluindo inventário real de rotas, interceptor de auditoria, bloqueio da resposta se a auditoria falhar e tenant obtido da filial verificada, inclusive em histórico vazio. O log local é `artifacts/fiscal-completion-20261021/terminal-grants-read-audit-tests.log`.
- Evidência de setup, autorização e interface manual: [continuidade do software Orders](../design/maquininha/continuidade-software-20261021.md). A interface usa estado financeiro confirmado no servidor; a prova de navegador local usa API simulada.
- Validação do manifesto: **27/27 testes passaram**, inclusive todos os pins públicos, imports, sentinelas e critérios existentes, com `pnpm --filter api exec jest --config ./test/jest-unit.json --runInBand src/public-store/payment-rail-freeze`.

## Limites

Esse repin não altera a autoridade financeira dos blocos públicos congelados e não dispensa o gate integral do candidato. O recibo integral é separado, em `docs/releases/evidence/gate/`; não é declarado concluído por este documento.

Não houve cobrança, estorno, chamada real ao PSP, certificação de aparelho ou deploy nesta revisão. `TERMINAL_ORDERS_SOFTWARE_READY` representa o escopo manual implementado; as flags permanecem desligadas por padrão, e produção ainda exige certificação administrativa e grant vivo por filial/conta. PK22/fila compartilhada v2, Mini e SmartApp não estão incluídos. As dependências externas e a homologação fiscal continuam descritas em [preparação para publicação](fiscal-terminal-readiness-2026-10-21.md).
