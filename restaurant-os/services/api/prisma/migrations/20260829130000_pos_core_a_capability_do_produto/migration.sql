-- A CAPABILITY DO PRODUTO PRINCIPAL, QUE NUNCA FOI SEMEADA.
--
-- O FURO, MEDIDO EM 25/08/2026 E RECONFIRMADO EM 29/08/2026. A migracao
-- `20260714120000_onda3_commercial_integration_platform` semeou VINTE
-- capabilities em dois planos (LEGACY_FULL e FOUNDATION_TRIAL). Lidas em voz
-- alta elas sao: filiais, usuarios, integracoes, API de parceiro, webhooks, IA,
-- delivery, sinapse, autopilot, relatorios avancados, impacto, espelho fiscal e
-- onboarding. Nenhuma delas e PDV, pedido, conta ou caixa.
--
-- Ou seja: o produto que o restaurante compra nao tinha chave. "Assinatura" era
-- um conceito que segurava as bordas e soltava o meio — trial vencido continuava
-- vendendo, de graca, para sempre. As specs da casa ja escreviam `pos.core`
-- desde entao, provando o comportamento correto contra uma chave que producao
-- nao conhecia.
--
-- ESTA MIGRACAO E SO DE DADOS. Nao cria tabela, nao altera coluna, nao mexe em
-- `schema.prisma` — a linha ja cabia inteira no modelo `PlanEntitlement` que
-- existe desde julho. O que faltava era a LINHA.
--
-- ---------------------------------------------------------------------------
-- POR QUE EM TODA PlanVersion, E NAO SO NOS DOIS PLANOS CONHECIDOS.
-- ---------------------------------------------------------------------------
--
-- `EntitlementsService.resolveWithin` devolve `enabled: false` para capability
-- sem linha de plano — o lado seguro para um modulo opcional, o lado
-- catastrofico para o produto. A partir do momento em que os servicos core
-- passam a consultar `pos.core`, QUALQUER PlanVersion sem esta linha vira um
-- plano que fecha o PDV de quem esta pagando em dia.
--
-- Por isso o alvo e `SELECT ... FROM "PlanVersion"` inteiro, sem `WHERE` de
-- codigo de plano: os dois planos semeados, os que a Onda 3 possa ter criado
-- depois, e os de qualquer ambiente que tenha planos proprios. Restringir aqui
-- e o unico jeito de esta migracao deixar alguem para tras, e quem ficasse para
-- tras descobriria no primeiro pedido do dia.
--
-- `enabled = true` e `limit = NULL` em todos, INCLUSIVE nos planos mais baratos,
-- porque `pos.core` nao e diferencial comercial: e a linha entre ter contrato e
-- nao ter. Plano que quisesse vender PDV como opcional teria de desligar esta
-- chave de proposito, e isso e decisao do dono numa migracao futura, com nome.
--
-- `config` fica NULL DE PROPOSITO — sem `dunningRestricted`. Essa flag e o que
-- faz `resolveWithin` desligar a capability durante a carencia, e liga-la aqui
-- inverteria a politica de 25/08/2026 no ponto mais grave dela: o PDV cairia no
-- D+1 da inadimplencia, em vez de continuar integral ate a suspensao do D+30.
-- Com `config` NULL, `pos.core` acompanha o portao de acesso e mais nada — ela
-- so fecha quando a assinatura inteira deixa de conceder acesso.
--
-- `ON CONFLICT DO NOTHING` mantem a migracao idempotente e, mais importante,
-- preserva uma linha que alguem ja tenha ajustado a mao: semear nunca
-- sobrescreve decisao existente.
--
-- O QUE ESTA MIGRACAO NAO FAZ, E NAO E ESQUECIMENTO: ela nao cria plano, nao
-- escreve preco e nao encosta em provedor de cobranca. `BLK-PRICING-001` e
-- `BLK-BILLING-001` sao decisao do dono e continuam abertas.
INSERT INTO "PlanEntitlement" ("id", "planVersionId", "capability", "enabled", "limit", "config")
SELECT
  'pos_core_ent_' || md5(version."id"),
  version."id",
  'pos.core',
  true,
  NULL,
  NULL
FROM "PlanVersion" AS version
ON CONFLICT ("planVersionId", "capability") DO NOTHING;
