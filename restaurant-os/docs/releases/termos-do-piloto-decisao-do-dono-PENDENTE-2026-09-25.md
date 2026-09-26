# Termos do piloto — decisão do dono (aceite PENDENTE)

**25/09/2026 · noite.** O dono pediu: _"termos do piloto, veja o que é
melhor"_. Este arquivo é a **proposta** que sai dessa frase: um rascunho de
termos para o primeiro restaurante real, escrito a partir do que o código faz
hoje, dos documentos da LGPD e da
[prova operacional de 90 dias](../prova-operacional-90-dias.md). **Nada aqui
está em vigor.** O aceite do dono está PENDENTE (último campo deste arquivo), e
depois dele o texto passa por revisão jurídica junto com o contrato de operador
e o aviso de privacidade.

**Isto não é um certificado.** `BLK-PRICING-001` e `BLK-DESIGN-PARTNERS-001`
continuam `BLOCKED_DECISION`: o preço de lista, o packaging e o restaurante
piloto ainda não foram decididos. O que este documento faz é dar ao dono uma
proposta fechada para dizer sim, não ou "muda isso".

---

## 1. Partes

| Papel                                         | Quem                                                                                                                                 |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| **Operador** (presta o MaWall)                | Mawall Tecnologia LTDA, CNPJ 68.980.106/0001-32, sede `[preencher: endereço]` (não informado até 25/09/2026)                         |
| **Controlador** (dono dos dados dos clientes) | o restaurante piloto, identificado no contrato: `[preencher: razão social, CNPJ e endereço do restaurante]`                          |
| **Sponsor do restaurante**                    | uma pessoa nomeada pelo restaurante que responde pelo piloto, aprova mudanças de rotina e participa da revisão de cada bloco         |
| **Encarregado e responsável por incidente**   | Luiz Daniel Oliveira, pelo MaWall; canal mawalltecnologia@gmail.com (contrato de operador, cláusula 13; incidente de dados pessoais) |

Os papéis de controlador e operador seguem o
[contrato de operador](../lgpd/contrato-de-operador.md), que é anexo destes
termos.

## 2. Duração: 90 dias em três blocos de 30

Alinhado ao [desenho de 90 dias](../prova-operacional-90-dias.md):

| Bloco | Dias  | O que acontece                                                                                        | Revisão no fim do bloco                                                 |
| ----- | ----- | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| 1     | 1–30  | Onboarding assistido, uma filial, PDV/comandas/caixa no dia a dia, pagamentos na conta do restaurante | continuar, ajustar ou parar; baseline dos indicadores registrada        |
| 2     | 31–60 | Delivery pelo link público e, se a loja do iFood estiver autorizada, pedidos do iFood                 | continuar, ajustar ou parar; primeiro corte de indicadores antes/depois |
| 3     | 61–90 | Rotina sem assistência diária; medição de suporte, incidentes e uso                                   | decisão final: converter, estender, pausar ou encerrar                  |

Cada revisão é uma reunião de até 45 minutos com o sponsor e o dono do MaWall.
O bloco seguinte só começa com o "sim" dos dois. Qualquer um pode encerrar na
revisão sem multa.

## 3. Preço no piloto: R$ 0, sem cobrança automática

- **Mensalidade no piloto: R$ 0.** Não há cobrança durante os 90 dias.
- **Sem cobrança automática:** `BILLING_LIFECYCLE_ENABLED` continua `false`
  (default do código, `services/api/src/config/env.schema.ts:911`); nenhuma
  fatura é gerada, nenhum cartão do restaurante é guardado para a assinatura.
- **Preço de lista: a definir pelo dono.** A "oferta inicial a validar" da
  [prova operacional](../prova-operacional-90-dias.md#oferta-inicial-a-validar)
  (R$ 490 por filial/mês e onboarding de R$ 1.500) é **referência não
  aprovada**; não é promessa nem teto. A conversão depois do piloto só ocorre
  com contrato novo, preço aceito por escrito e `BLK-PRICING-001` decidido.
- **Contrapartida do restaurante** em vez de dinheiro: os compromissos da
  seção 7 (dados de baseline, reunião semanal, estudo de caso se autorizado).

## 4. Limites: plano `FOUNDATION_TRIAL` v1, sem override

O tenant do piloto entra no plano que o código já semeia
(`services/api/prisma/migrations/20260714120000_onda3_commercial_integration_platform/migration.sql:1078-1122`,
provisionado por `services/api/src/commercial/commercial-provisioning.service.ts:8-9`,
`DEFAULT_TRIAL_PLAN_CODE = 'FOUNDATION_TRIAL'`, `DEFAULT_TRIAL_DAYS = 30`).
Nenhum limite é alterado à mão para o piloto:

| Capability                     | Limite v1                                                           |
| ------------------------------ | ------------------------------------------------------------------- |
| `branches.max`                 | 1 filial                                                            |
| `users.max`                    | 10                                                                  |
| `integrations.connections.max` | 1                                                                   |
| `partner_api.applications.max` | 3                                                                   |
| `partner_api.credentials.max`  | 5                                                                   |
| `ai.requests.month`            | 1.000                                                               |
| `ai.recommendations.monthly`   | 300                                                                 |
| `ai.executions.monthly`        | 50                                                                  |
| `ai.cost.daily.cents`          | 5.000                                                               |
| `partner_api.requests.monthly` | 10.000                                                              |
| `webhooks.endpoints.max`       | 3                                                                   |
| `webhooks.deliveries.monthly`  | 10.000                                                              |
| `feature.autopilot`            | desligado                                                           |
| `pos.core`                     | ligado (migração `20260829130000_pos_core_a_capability_do_produto`) |

`impact.analytics`, `fiscal.mirror`, `onboarding.guided`, `feature.delivery`,
`feature.sinapse`, `feature.public_api` e `feature.advanced_reports` ficam
ligados sem cota, como o seed define. **`integrations.connections.max = 1`
limita só as conexões de canal** (`IntegrationConnection`; hoje o único
provedor no código é o iFood,
`services/api/src/integrations/integration-connections.service.ts`). A conta
Mercado Pago conectada por OAuth (`PaymentProviderAccount`, seção 5) não passa
por essa capacidade nem por nenhuma outra cota do plano, então iFood e Mercado
Pago ao mesmo tempo **não** exigem override no piloto. Uma segunda conexão de
canal exigiria decisão do dono e override registrado, que este rascunho não
prevê.

O trial do código dura 30 dias (`DEFAULT_TRIAL_DAYS`); os blocos 2 e 3 exigem
renovar o trial no painel do SuperAdmin a cada revisão, sem cobrança. Isso é
operação manual do MaWall e fica anotado no runbook de abertura/fechamento do
piloto.

## 5. Pagamentos: na conta Mercado Pago do próprio restaurante

- O restaurante conecta **a própria conta Mercado Pago** ao MaWall pelo fluxo
  OAuth (`services/api/src/payments/mercadopago-oauth.service.ts`). O dinheiro
  de Pix, cartão online e maquininha entra na conta do restaurante, nunca na
  do MaWall.
- O MaWall não intermedeia valores, não retém saldo e não cobra taxa sobre
  vendas no piloto. As taxas do Mercado Pago são as do contrato do restaurante
  com o Mercado Pago.
- Estornos são feitos pelo restaurante no MaWall, sobre a conta dele. O estorno
  Pix real de 25/09 está registrado como
  [observação documental](./evidence/mercadopago-pix-refund-owner-observation-2026-09-25.json),
  ainda sem leitura pelo PSP; o restaurante é informado de que a conciliação
  D+1 automática **não existe** e que o fechamento diário usa o relatório do
  Mercado Pago (runbook de fechamento).

## 6. Suporte

- **Canal único:** um grupo de mensagens entre o sponsor, a equipe da loja
  autorizada pelo sponsor e o dono do MaWall. Pedidos fora do canal não contam
  prazo.
- **Horário:** o horário de funcionamento da loja mais 1 hora antes da
  abertura e 1 hora depois do fechamento, nos dias em que a loja abre.
- **Prazos por severidade:** os da
  [resposta a incidentes](../resposta-a-incidentes.md#severidade-e-mobilização),
  que são prazos de **confirmação** ("alguém assumiu e está olhando"):
  SEV0 5 min, SEV1 10 min, SEV2 30 min, SEV3 próximo dia útil. Incidente com
  dado pessoal é no mínimo SEV1 e segue
  [incidente-de-dados-pessoais.md](../lgpd/incidente-de-dados-pessoais.md).
- **Isto não é SLA comercial.** Não há crédito, multa ou garantia de
  disponibilidade no piloto. O que há é o compromisso de resposta acima e a
  transparência do estado do sistema.
- **Contorno sempre disponível:** comanda em papel e caixa manual, descritos
  no checklist de abertura do piloto; o MaWall não é condição para a loja
  abrir.

## 7. Compromissos do restaurante

1. Nomear o sponsor e mantê-lo disponível para a reunião semanal de 45 min.
2. Fornecer a baseline de 2 a 4 semanas antes do piloto (vendas, tempo de
   preparo, cancelamentos, horas de fechamento), conforme a prova de 90 dias.
3. Usar o MaWall como sistema principal da filial piloto durante os blocos
   aprovados, e avisar no canal antes de voltar ao processo antigo.
4. Mostrar aos clientes o aviso de privacidade da Parte B
   ([aviso-de-privacidade.md](../lgpd/aviso-de-privacidade.md)) no link de
   pedidos e no balcão.
5. Não compartilhar acessos: cada pessoa da equipe tem o próprio usuário, até
   o limite de 10.
6. Autorizar, ou recusar por escrito, o uso do nome no estudo de caso.

## 8. Compromissos do MaWall

1. Tratar os dados do restaurante só por conta dele, conforme o contrato de
   operador; nenhum dado sai para provedor de IA externo (em 25/09/2026,
   `AI_MODE=read-only` sobre o motor determinístico, sem provedor).
2. Avisar com 15 dias qualquer novo suboperador que receba dado pessoal
   (contrato de operador, cláusula 6; lista em
   [suboperadores.md](../lgpd/suboperadores.md)).
3. Manter backup diário e ter feito ao menos um restore verificado antes do
   dia 1 (a prova mais recente está no Program Truth).
4. Não ligar nenhuma capacidade fora da seção 4 (nem nada da lista fechada da
   seção 10) durante o piloto sem "sim" do sponsor por escrito no canal.
5. Entregar, a cada revisão de bloco, um resumo de uso, incidentes e suporte,
   com os números e as fontes.
6. Onboarding assistido no bloco 1, na loja, ao menos nos dois primeiros dias
   de operação.

## 9. Saída

- **Aviso de 15 dias** por qualquer uma das partes, pelo canal, sem multa e sem
  justificativa obrigatória. Na revisão de bloco, o encerramento é imediato.
- **30 dias para exportar** os dados depois do fim (contrato de operador,
  cláusula 10.1).
- **90 dias para apagar ou anonimizar** depois disso, salvo o que a lei manda
  guardar (cláusula 10.2). Esse prazo só vale com a purga de retenção ligada
  em produção (`RETENTION_SWEEP_ENABLED` e `RETENTION_PURGE_ENABLED`), que é
  pré-requisito da seção 11.
- A conta do Mercado Pago é do restaurante: ao sair, ele revoga a autorização
  OAuth e nada muda no dinheiro dele.

## 10. Fora do piloto (lista fechada)

O que **não** faz parte destes termos, e por isso não pode ser exigido nem
prometido durante os 90 dias:

1. Nota fiscal (NFC-e/NF-e via Nuvem Fiscal): desligada.
2. TEF/maquininha integrada por TEF: fora; a maquininha Point do Mercado Pago
   é a única presencial.
3. WhatsApp (mensagens automáticas ou atendimento): fora.
4. iFood além de Order e Events: catálogo, avaliações, analytics e shipping não
   estão homologados e ficam fora.
5. IA além de leitura: `shadow` e `autonomous` continuam bloqueados
   (`BLK-AI-MODES-001`); só recomendações de leitura, sem efeito automático.
6. Cupom e vale na entrega: só depois do aceite do dono no
   [rascunho de 24/09](./cupom-vale-decisao-do-dono-PENDENTE-2026-09-24.md).
7. Autoatendimento (cadastro sem assistência): fora; o onboarding é assistido.
8. Várias filiais: o plano tem `branches.max = 1`; uma segunda filial é outro
   piloto, com outra decisão.

Tudo que não estiver na seção 4 nem aqui é "a combinar", nunca "está incluso".

## 11. Pré-requisitos para assinar

Nenhuma assinatura antes de:

1. **DPA revisado** pelo jurídico
   ([contrato-de-operador.md](../lgpd/contrato-de-operador.md)), com o endereço
   da sede preenchido.
2. **Aviso de privacidade publicado** na URL pública do app/loja (e em
   mawall.com.br quando o DNS existir).
3. **Confirmações no painel da Railway**, com data: valor de `MAIL_ENABLED`,
   região do projeto e `RETENTION_SWEEP_ENABLED`/`RETENTION_PURGE_ENABLED`
   ligadas (a promessa de retenção depende delas).
4. **Tabletop de incidente** de 30 minutos, com o roteiro de
   [incidente-de-dados-pessoais.md](../lgpd/incidente-de-dados-pessoais.md#tabletop).
5. Restaurante e sponsor nomeados, e baseline recebida.

## 12. O que o Program Truth registra

`BLK-PRICING-001` e `BLK-DESIGN-PARTNERS-001` ganham uma observação de
25/09 apontando para este rascunho. Nenhum estado de bloqueio muda: preço de
lista, packaging e restaurante piloto continuam decisões do dono.

---

## Aceite do dono: PENDENTE
