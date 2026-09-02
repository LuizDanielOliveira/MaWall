# Onda 1 — fundação executável

> **HISTÓRICO** — baseline declarado: corte de 13/07/2026. Superado, como fonte de ESTADO do programa, por [`docs/program/README.md`](../../program/README.md). Continua válido como contexto e evidência. Índice completo: [`docs/archive/README.md`](../README.md).

**Data de corte:** 13 de julho de 2026  
**Estado:** implementação concluída e validada localmente; ainda não promovida
para produção.

> Este arquivo preserva a fotografia histórica no encerramento da Onda 1. As
> lacunas abaixo não representam o estado atual da Onda 2; consulte
> [Onda 2 — status](./onda-2-status.md) e
> [progresso executivo](./progresso-plano.md) para a régua vigente.

## Resultado executivo

A primeira onda transformou os riscos P0 em controles verificáveis no código,
no banco e no pipeline. O produto agora possui uma fundação defensável para
entrar em homologação e preparar pilotos: identidade revalidada, invariantes
operacionais, journal recuperável para ações da IA, reconciliação de projeções,
testes descartáveis e gates obrigatórios de CI.

Isso não significa que o sistema esteja pronto para operar restaurantes em
produção. A aprovação desse estágio significa apenas: a base técnica mínima
para avançar com segurança foi construída e os testes automatizados estão
verdes.

## O que foi entregue

### Identidade, autorização e sessões

- contexto JWT revalidado no banco, incluindo `authVersion`;
- invalidação de sessões após mudanças críticas de conta, papel, permissões,
  status, senha, e-mail ou logout;
- teto de privilégio, bloqueio de autoalteração de papel e proteção específica
  para superadmin;
- permissões granulares para delivery;
- WebSockets autenticados sem token na query string, com expiração, revogação,
  varredura periódica e desconexão distribuída;
- auditoria de superadmin em modo fail-closed.

### Integridade operacional e multitenancy

- locks de linha para mesa, sessão, conta, caixa e pagamentos;
- unicidade parcial de uma sessão aberta por mesa;
- chaves e FKs compostas nos caminhos críticos para impedir associações entre
  tenants ou filiais;
- validação concorrente de transições de mesa e de contas fechadas/canceladas;
- snapshot financeiro realizado dentro da transação;
- eventos de domínio gravados na fronteira transacional relevante.

As constraints compostas cobrem os fluxos críticos implementados. RLS completa
e uma auditoria sistemática de todas as tabelas ainda são gates da próxima
onda; não se deve interpretar este estágio como isolamento formalmente provado
para todo o schema.

### Sinapse e autonomia

- autopilot desligado por padrão e armado somente com `true` explícito;
- deduplicação de recomendações ativas;
- uma execução única por recomendação, claim atômico, lease aleatória, prazo,
  backoff e limite de tentativas;
- payload vinculado à ocorrência observada para impedir ação sobre estado novo;
- revalidação de tenant, filial, identidade, versão de autorização e permissão;
- mutação de domínio, evento correspondente e `effectCommittedAt` confirmados na mesma
  transação;
- finalização recuperável sem repetir o efeito após queda do processo;
- proteção contra workers atrasados ou duas tentativas concorrentes.

O conjunto autônomo permanece deliberadamente restrito a ações de baixo risco.
A expansão depende de fault injection, métricas operacionais, avaliação
versionada e piloto canário.

### Eventos e projeções

- diagnóstico de drift para pedidos, contas, sessões de mesa e caixas;
- snapshot `REPEATABLE READ` com identificação de eventos de abertura ausentes,
  atraso, linhas ausentes, órfãs e campos divergentes;
- endpoint protegido `GET /reports/projection-drift`;
- amostras limitadas para diagnóstico, sem correção automática destrutiva.

### Qualidade, CI e isolamento de testes

- workflow obrigatório com instalação imutável, Prisma, lint, typecheck, build,
  testes unitários, integração e E2E;
- schemas PostgreSQL descartáveis e aleatórios, aplicando todas as migrations e
  removidos em `finally`;
- guarda que impede suíte de teste de usar um banco fora do padrão
  `mawall_test_*`;
- ciclo de vida do fallback do rate limiter encerrado corretamente;
- baseline de lint corrigido sem desabilitar regras para produzir um falso
  verde.

### Frontend, acessibilidade e segurança de DOM

- modal com portal, foco preso, Escape, restauração de foco, bloqueio de scroll,
  ARIA e comportamento correto em aninhamento;
- campos com IDs, labels, estados de erro, `required` e atributos ARIA;
- alvos de toque, safe areas, controles móveis e preferência de movimento
  reduzido;
- remoção do uso inseguro de `innerHTML` no componente imersivo.

### Governança e produto

- plano mestre técnico, comercial, competitivo e de evolução;
- baseline operacional de LGPD, sujeito a validação jurídica e do encarregado;
- desenho de prova operacional de 90 dias e métricas de resultado;
- runbook de incidente e recuperação das ações da IA;
- estratégia de CI e testes documentada.

## Evidência de validação

Executado sobre o estado final desta onda:

| Barreira                         |                        Resultado |
| -------------------------------- | -------------------------------: |
| Prisma format/generate           |                         aprovado |
| Lint completo da API             |                         aprovado |
| Typecheck da API                 |                         aprovado |
| Build da API                     |                         aprovado |
| Unitários                        | 72 suítes / 358 testes aprovados |
| Integração                       |   6 suítes / 15 testes aprovados |
| E2E                              |       1 suíte / 1 teste aprovado |
| Migrations em schema descartável |                     37 aplicadas |
| CI estático do monorepo          |  API, admin, bar e web aprovados |

Os testes de integração e E2E foram executados em schemas temporários e estes
foram removidos ao final. Nenhuma migration desta onda foi aplicada por este
trabalho a um banco real de produção.

## Posição atual do produto

O MaWall/Restaurant OS sai de um protótipo funcional com alto risco de
consistência para uma **fundação pré-piloto de control plane operacional com IA
auditável**. O diferencial potencial é a combinação de visão operacional,
eventos, recomendações e ações recuperáveis. Essa é uma tese mais interessante
do que competir apenas como mais um PDV.

Ainda não há paridade com suítes maduras do mercado em fiscal brasileiro,
offline, hardware, integrações, billing, suporte operacional e prova pública de
resultado. Portanto, o posicionamento honesto hoje é “infraestrutura técnica
promissora e diferenciada, pronta para homologação”, não “suíte pronta para
escala comercial”.

## Gates da Onda 2

Ordem recomendada, sem rearmar o autopilot:

1. completar MFA/step-up, gestão de segredos, backups e restore drills;
2. fechar a matriz multitenant de todo o schema e avaliar RLS onde o custo de
   falha justificar defesa adicional;
3. implantar OpenTelemetry, métricas, tracing, error tracking, SLOs e alertas;
4. extrair timers para workers/filas e definir retenção/particionamento;
5. criar fault injection e eval set versionado para a Sinapse;
6. consolidar design system, rotas reais, WCAG e performance mobile;
7. publicar OpenAPI, webhooks e um primeiro SDK;
8. selecionar uma integração PDV/fiscal e três restaurantes design partners;
9. executar pentest externo focado em RBAC, tenant, WebSocket e superadmin;
10. só então abrir canário de uma ação autônoma, com kill switch e responsável
    de incidente.

## Dívidas conhecidas que não devem ser escondidas

- RLS ainda não cobre integralmente o banco;
- MFA e sessões de impersonação curtas com step-up ainda não foram concluídos;
- observabilidade distribuída e workers ainda não estão implantados;
- retenção de eventos, auditoria, snapshots e logs de IA precisa ser definida;
- design system e navegação por URLs reais ainda não estão completos;
- o bundle web contém um chunk grande relacionado ao Three.js e exige divisão;
- faltam integração fiscal/PDV, operação offline, billing e pilotos reais;
- o baseline LGPD requer aprovação jurídica e evidência operacional contínua;
- autopilot continua bloqueado até que consistência e segurança sejam medidas em
  ambiente real controlado.

## Critério de passagem

A Onda 2 termina quando segurança, observabilidade e recuperação forem
demonstradas — não apenas implementadas — e existir ao menos um fluxo integrado
em ambiente de homologação com dados de piloto mensuráveis. A partir daí a
decisão estratégica entre control plane integrável e suíte completa poderá ser
tomada com evidência, não por preferência arquitetural.
