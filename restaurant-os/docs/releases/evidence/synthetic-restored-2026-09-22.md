# Monitor sintético recuperado

O `SYNTHETIC_HTTP_409 / PUBLIC_STORE_UNAVAILABLE` vinha do acesso expirado do tenant interno Monitor Sintético. Não era falha do GitHub Actions: o cron da Railway iniciava normalmente e a API recusava o checkout dessa conta.

A reativação foi feita pelo SuperAdmin, no fluxo oficial e após confirmação recente do autenticador pelo titular. A tela confirmou acesso até **21/12/2026**; consulta posterior em transação READ ONLY confirmou tenant e assinatura ACTIVE. Não houve cobrança, alteração de restaurante cliente nem escrita direta em SQL.

## Duas execuções naturais consecutivas

| Observação UTC | Resultado | Jornada |
|---|---|---|
| 22/09 17:50:26.769 | HEALTHY, recovered=true, 1.725 ms | Recuperou a intenção persistida, validou acompanhamento, cancelou e enviou heartbeat |
| 22/09 18:01:13.589 | HEALTHY, recovered=false, 1.440 ms | Nova jornada de checkout, acompanhamento, cancelamento e heartbeat |

Nenhuma execução manual foi disparada. O deploy do monitor continua no SHA `7be9f5b228856156cf603b3ca43ed81354cedb72`; essas provas são dessa versão, não de um futuro merge. O código só emite HEALTHY depois de verificar cancelamento e receber resposta positiva do watchdog.

Às 18:06:43 UTC, a consulta READ ONLY confirmou os dois tickets recentes `CANCELLED_BY_CUSTOMER`, total 100 centavos e intenção `CASH_ON_DELIVERY`, criados às 17:50:26.507 e 18:01:13.374 UTC. A contagem passou de 2.851 para 2.853. Nenhum desses testes gerou cobrança online. O diagnóstico interpreta as colunas Prisma `timestamp(3)` como UTC, evitando a conversão implícita do fuso Windows pelo driver de PostgreSQL.

O [snapshot de observação](synthetic-natural-observation-2026-09-22T18-03-31-034Z.json) contém os logs e o watchdog autenticado: HTTP 200, heartbeat saudável com 132 segundos de idade. O GET de métricas executa o autoteste KV já existente do watchdog; o observador não enviou alertas nem mudou dados de tenants.

O [diagnóstico do watchdog](watchdog-readonly-release-diagnosis-2026-09-22.md) comprova recibo técnico de entrega ao Discord às 17:50:26 UTC. Leitura humana ainda não foi comprovada. Outros alertas de identidade de release persistiam nessa observação; recuperar a jornada sintética não os transforma em verdes. O roster deve ser atualizado depois da convergência da frota no novo candidato.

O acesso possui data de término. Antes dela, renovar ou definir a política permanente dessa conta interna pelo fluxo administrativo para evitar a repetição da causa.
