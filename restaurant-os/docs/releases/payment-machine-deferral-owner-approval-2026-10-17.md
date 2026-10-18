# Maquininha adiada e aprovação do manifesto de pagamentos

Em 17/10/2026 (America/Sao_Paulo), o dono autorizou continuar a entrega fiscal, Configurações e balcão: "conclua o bloqueio da maquininha, rode a atestação e integre fiscal, Configurações e balcão na main pelo protocolo, sem bypass".

Foi apresentada uma pergunta específica sobre atualizar o manifesto de 50 para 64 arquivos, SHA-256 `14cc490cc3bdce139983c2134ce81437cebe2a15ebf6f8c97e6befc60701d1a8`, cobrindo o código herdado Mini/Orders, seu bloqueio em produção, a reserva `PENDING_REVIEW` já existente na main e a correção do ID inválido Pix. A revisão e as provas focadas estavam prontas; a pergunta afirmou que a atestação completa continuaria obrigatória. Resposta escrita do dono: **"EU APROVO"**.

## Delta aprovado e proteção preservada

- Referência anterior: 50 arquivos, `41888b42db058d4a23400fe6deb34e9ec270b12b19f5c02fe9d5eaaecb0b3f8b`.
- `origin/main` `977fee5084019f2ad607794f44d469d6ef911f8a` já divergia: 50 arquivos, `e308ffda0ed45b504213f1eba4b7e8083a28dc9fa1ea68ea6301b267be22a005`; a reserva considera declarações do garçom `PENDING_REVIEW`.
- Base fiscal `a2a52040`: 64 arquivos, `acc5cf652e28586f512c5a617c0bba7a46b4247d6f206789a6d14141bd5d960a`.
- Novo manifesto aprovado: 64 arquivos e hash acima. O coletor recursivo permanece intacto, sem novas exclusões, remoções ou renomeações; inclui o transporte fake Orders. Os blocos, imports e sentinelas protegidos conservam as referências anteriores.

Os 14 arquivos novos são `card-machine-inbox-match.ts`, `card-machine-inbox.service.ts`, `card-machine-payments.service.ts`, `card-terminal-orders.service.ts`, `mercadopago-card-machine.client.ts`, `mercadopago-card-machine.registry.ts`, `mercadopago-point-orders.client.ts`, `mercadopago-point-orders.registry.ts`, `point-orders.money.ts`, `point-orders.port.ts`, `terminal-charge-machine.ts`, `terminal-device-resolution.ts`, `terminal-protocol-reader.ts` e `testing/fake-mercadopago-orders.transport.ts`, todos em `services/api/src/payments/`.

Os quatro existentes alterados contra a main são `mercadopago.client.ts`, `payment-charges.service.ts`, `payments.controller.ts` e `payments.module.ts`. A revisão independente dirigida encontrou uma regressão no parser compartilhado Pix: ID em array poderia virar texto vazio e impedir a recuperação normal. O commit `edc07590` recusa qualquer array com erro retentável, preservando payload e idempotência. O commit `48720ccb` conclui o bloqueio de release e suas provas.

## Comportamento desta entrega

Orders é recusada fora de `development`/`test`, mesmo com opt-in; o preflight recusa `TERMINAL_ORDERS=true` em produção. Mini não inicia busca, sincronização, vínculo ou anexo fora desses ambientes. Histórico, expiração periódica e replay `COMPLETED` continuam; consulta, cancelamento e liquidação de cobranças existentes permanecem operantes. Dinheiro, Pix externo e cartão externo manual seguem pelo registro financeiro existente.

`TERMINAL_ORDERS=false` foi criada e relida na API e nos quatro workers Railway, sem disparar deploys. `TERMINAL_PAYMENTS=false` foi preservada. A conferência do preflight com as variáveis reais, os exports versionados de cada `startCommand` e o SHA esperado do candidato passou nos cinco serviços. Isso é preparação de configuração, não prova de publicação.

## Provas focadas antes da atestação

- 196/196 unitários de capacidades, preflight e worker.
- 133/133 integrações em quatro suítes com PostgreSQL descartável: Mini, inbox, lifecycle e recovery Orders, com transporte PSP simulado.
- 47/47 contratos Mercado Pago, incluindo quatro negativos de ID em array; quatro outras suítes de pagamento/identidade e blocos congelados também passaram. Antes da aprovação, a única falha do freeze foi o manifesto esperado de 50 contra 64.
- Lint dos arquivos alterados, tipos API e inventário das 21 capacidades nos cinco serviços passaram.
- Primeira rodada DB falhou por `ConfigService.set` da fixture alterar `process.env`; reparada por mock local, nova rodada passou. Evidência falha preservada.

Revisão independente do bloqueio não encontrou defeito concreto. A revisão dirigida do delta herdado encontrou o problema Pix corrigido acima; não foi auditoria exaustiva de todo o código herdado.

A aprovação atualiza a referência da proteção; não dispensa a atestação oficial completa, não libera maquininha e não certifica Focus/SEFAZ, restaurante piloto, impressora, SmartApp, grants ou equipamento físico. Merge e deploy devem ser comprovados separadamente após a atestação. A auditoria da main anterior já apresenta três commits históricos sem atestação (`7a70d70e`, `d61a4338`, `977fee50`); o novo merge deve trazer sua própria atestação sem reescrever esse histórico.
