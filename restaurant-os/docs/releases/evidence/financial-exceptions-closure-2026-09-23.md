# Exceções financeiras — fechamento técnico de 23/09/2026

Base: `276921dadf73e1622a8b99a6f162f77fc5bbc6f4`, branch
`codex/close-five-go-gates-20260923`. As provas locais abaixo incluem a alteração
de working tree; a publicação deve ser vinculada ao SHA final pelo fechamento
geral. Esta evidência não declara GO financeiro externo.

## Defeito corrigido: declaração de ausência de captura

O comando humano `POST /payments/refund-intents/:id/close` aceitava
`SEM_CAPTURA` sobre qualquer intenção `DEAD_LETTER`, inclusive quando a cobrança
já estava paga ou disputada. Nove novos casos falharam antes da correção;
os doze casos anteriores passaram.

O fechamento agora relê e trava a cobrança no mesmo tenant/filial, antes da
auditoria e do CAS da intenção. Exige estado terminal local sem pagamento,
mesmo provedor e valor, ausência de `paidAt`/`settledAt`, nenhum valor já
devolvido no intent e nenhum recebimento no razão pelo journal da cobrança.
Uma reversão não apaga o recebimento e não permite declarar `NOT_CAPTURED`.
O domínio atual só admite estorno integral por intent; a igualdade de valor
preserva essa restrição.

O operador continua responsável pela conferência individual no PSP. A nova
proteção impede contradição com o dinheiro registrado localmente; não transforma
expiração ou uma busca vazia em comprovação externa. O comando continua sem
inventar `providerReceiptDigest` ou chamar o PSP.

Validação:

- 72/72 testes em três suites unitárias; após o ajuste de tipagem de uma
  asserção, os 23/23 casos da suite alterada passaram novamente.
- 22/22 testes em PostgreSQL descartável com tenant guard ativo. Os dois novos
  casos provam conclusão concorrente única (uma auditoria e um outbox, sem
  movimento financeiro) e espera real no lock da cobrança durante captura
  concorrente, seguida de recusa do fechamento com snapshot antigo.
- ESLint passou nos três arquivos alterados. A primeira execução identificou
  uma asserção de teste com `any`, corrigida sem supressão da regra.
- O banco de teste foi removido pelo runner. Nenhum comando financeiro foi
  executado em produção.

Logs locais preservados: `.tmp/refund-close-guard-before.log`,
`.tmp/refund-close-guard-unit.log`, `.tmp/refund-close-guard-unit-final.log`,
`.tmp/refund-close-guard-postgres-final.log` e
`.tmp/refund-close-guard-lint-final.log`. A primeira tentativa do novo ensaio
concorrente foi inconclusiva: a consulta de observação do lock não tinha escopo
raw permitido. O observador passou a usar o cliente PostgreSQL do banco
descartável, como outras provas concorrentes do projeto; o guard do produto
permaneceu ativo.

## As dez intenções antigas: nova conferência individual

[Recibo de 19:13 UTC](refund-deadletter-provider-audit-2026-09-23T19-13-59-663Z.json).
Foram feitas seis requisições GET ao Mercado Pago e uma transação PostgreSQL
somente leitura. Nenhuma renovação de token, cobrança, devolução, baixa ou
redrive foi executado.

| Casos | Resultado | Próxima decisão necessária |
| --- | --- | --- |
| 2 Pix production | Cancelados/expirados, sem aprovação, identidade integral conferida no PSP | Encerramento individual auditado após conferir que não houve captura; cancelamento não é prova de estorno |
| 1 cartão production + 1 sandbox | Busca pela referência exata retornou zero resultados na conta original | Conferência do histórico/extrato; busca vazia não prova ausência absoluta de cobrança |
| 6 cartões production | Credencial do recebedor e ambiente original ausente | Reautorizar a conta original ou obter prova individual no PSP; não usar outra conta para decidir |

Todos os dez permanecem `DEAD_LETTER`. O motivo concreto para não dar baixa
coletiva está registrado por intenção, com identificadores SHA-256 no recibo.

## DLQ: censo completo e separação do outbox financeiro

[Censo de 19:13 UTC](financial-dlq-census-2026-09-23T19-13-34-795Z.json):
71.042/71.042 envelopes lidos, nenhuma ausência ou JSON inválido, digest da
lista idêntico antes/depois; estados active/paused/delayed/failed/completed
vazios na própria DLQ. Classificação feita pelas funções puras reais do produto.

| Origem | Envelopes | Classificação |
| --- | ---: | --- |
| outbox.relay | 45.524 | TICK_SUPERSEDED |
| projection.catch-up | 22.754 | TICK_SUPERSEDED |
| operational-load.capture | 2.762 | SLOT_EXPIRED |
| operational-alerts.scan | 2 | SLOT_EXPIRED |

Todos são schema v2, tarefas `SELF_SUPERSEDING`, 71.042 grupos classificáveis
para descarte auditado; zero grupos financeiros e zero `POISON` nesse acervo.
Isso não significa que não haja pendência financeira fora dessa lista.

O [preflight de 19:21 UTC](financial-sweep-preflight-2026-09-23T19-21-20-349Z.json)
confirma ticks naturais atuais de projeções, alertas, carga operacional,
outbox e reconciliação financeira, executados sem falha reportada. O outbox
durável conserva **oito `payment.refund.requested` em DEAD_LETTER e oito
sucessores `payment.refund.dead_lettered` em PENDING**. Esses dezesseis eventos
são pendência distinta: o sweep de recibos Redis não os entrega nem corrige
sua rota histórica. Nenhum foi redirigido.

O journal de descarte existente contém 337 conclusões, um estado REDIS_FENCED
e dois REQUESTED. Eles devem ser reconciliados pela rotina canônica, preservando
idempotência e auditoria, antes de uma drenagem ampla.

## Plano de piloto limitado — não executado

O descarte está desabilitado (`BACKGROUND_JOBS_DISCARD_ENABLED=false`) nos
quatro runtimes consultados. A capacidade do banco foi excluída desta rodada;
portanto, o piloto permanece **bloqueado para execução**. Não foi habilitado
sweep contínuo nem descarte global.

O caminho de produto para uma futura janela é **uma única chamada** a
`POST /platform/background-jobs/dead-letter/discard-batch`, com SuperAdmin,
step-up, lista explícita de no máximo 200 IDs, `limit=200`, uma única tarefa
de origem e categoria `OBSOLETE_JOB`. O DTO impõe o teto de 200; o serviço
revalida grupo, origem, revisão e fence e mantém concorrência quatro. Não usar
o CLI de campanha como se `--window=200` fosse limite total: ele continua
percorrendo outras janelas.

Antes dessa chamada: inventário fresco, no máximo 200 grupos elegíveis da
mesma origem, reconciliação dos três journals incompletos, capacidade de volume
fresca e reserva de espaço aprovada que inclua tabelas, índices e WAL. Recusar
se faltar a medição, se a projeção exceder a margem ou se a identidade do
lote mudar. Manter o sweep automático desligado; uma eventual habilitação
temporária da rota administrativa deve ocorrer somente na API, sem liberar
workers, e ser retirada após a chamada. Esses são requisitos da janela
proposta, não uma afirmação de que já existe um gate automático de capacidade.

Cada grupo cria journal, item e auditoria antes de remover o recibo Redis e a
falha de origem. A fonte de verdade de pagamentos/outbox não é apagada.
No banco observado, 340 journals ocupam 475.136 bytes e 680 itens ocupam
417.792 bytes; isso não inclui novos índices, auditoria e WAL. Extrapolar essa
amostra para 71 mil grupos já exige centenas de MB. Com o volume perto do
limite, habilitar limpeza contínua sem medir seria contraproducente.

Após o piloto: conferir contagem antes/depois, recibos COMPLETED e auditorias,
ausência de novos efeitos financeiros, saúde dos ticks e consumo real do
volume. Só então dimensionar uma próxima janela. O backlog não foi eliminado.

## Cerimônia externa restante

Pix real aprovado, cartão real e devolução integral de R$1 já têm provas nas
evidências anteriores. Esta rodada não fabricou cobrança, estorno ou disputa.
Para fechar o restante:

- 3DS e recusa: executar os cenários oficiais do sandbox com credenciais de
  teste, incluindo desafio autorizado, não autorizado e recuperação. Segundo
  a [documentação do Mercado Pago](https://www.mercadopago.com.br/developers/pt/docs/checkout-api-payments/how-tos/integrate-3ds),
  o ensaio 3DS usa sandbox; em produção o emissor decide se exige desafio.
  Uma aprovação comum não comprova frictionless autenticado.
- Pix devolvido: escolher uma cobrança de teste real já identificada, aprovar
  valor e destino concretos, executar a devolução pelo MaWall e conferir PSP,
  intent e uma única reversão. Nenhuma cobrança histórica foi presumida como
  autorização para devolução nesta rodada.
- Liquidação: obter relatório produtivo de liberações e casar valor bruto,
  taxas, líquido, referência e data com o razão. `SETTLED` do MaWall significa
  registro no domínio, não comprova sozinho repasse bancário D+1. A
  [documentação de relatórios](https://www.mercadopago.com.br/developers/pt/docs/reports/released-money/api)
  descreve o caminho de consulta/geração.
- Disputa: manter as provas controladas de webhook duplicado/perdido e
  recuperação; não abrir contestação real fictícia para preencher checklist.
  Evidência controlada equivalente deve ser expressamente reconhecida no
  escopo da promoção, ou aguardar um evento externo legítimo.

Conclusão: defeito de segurança do fechamento corrigido e validado; diagnóstico
integral da DLQ e decisões por grupo produzidos; operação financeira externa
e drenagem produtiva continuam com os limites descritos, sem dispensa de gate.
