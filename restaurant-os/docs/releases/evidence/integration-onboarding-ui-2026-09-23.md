# Central de integrações — validação da interface

Branch `codex/go-ifood-onboarding-20260923`, sobre a base publicada `6d720b20`.
Esta inspeção usa o código real do painel em Vite e API fictícia local,
com escrita e origens externas bloqueadas. Não é prova de ativação iFood.

## Resultado

- A entrada apresenta serviços separados: iFood e Mercado Pago. Os demais
  provedores registrados aparecem quando há capacidade operacional; não foram
  inventados provedores disponíveis ou estados conectados.
- iFood abre cadastro/configuração mesmo quando a operação está liberada.
  A operação existente tem ação explícita, com filtro por serviço.
- O piloto exclusivo `IFOOD_ORDERS_ENABLED=true`, com permissão `order.view`,
  oferece **Ver pedidos** nas conexões ACTIVE/DEGRADED. Não libera gestão ampla,
  catálogo ou fiscal; revogação da permissão remove o atalho.
- O modo padrão pede nome e ID da loja; o segredo da plataforma fica no servidor.
  Falta de preparação da plataforma aparece como pendência, não como sucesso.
- Wizard em duas etapas; ao abrir, oculta lista, nova conexão e diagnósticos.
  Voltar da revisão preservou nome e ID; a revisão não exibe segredo.
- Edição preserva o modo de credencial. Rejeição de uma nova verificação apaga
  o sucesso anterior. ACTIVE/DEGRADED não são apresentados como prova de pedidos
  sendo recebidos: a orientação leva à consulta da operação.

Inspeção visual no navegador embutido: desktop **1280×720 escuro** e tablet
**768×1024 claro/escuro**, incluindo catálogo, campos e revisão. Sem sobreposição
observada; na largura de tablet, campos com fonte **16 px**, altura **50,8 px** e
largura **282 px**. Foco vai ao título da etapa. A revisão e suas ações couberam
na tela de tablet. Override de viewport removido ao concluir.

**38/38 testes de componentes/payload**, typecheck, ESLint focado e build web
production (Vite + PWA) passaram. API: **73/73 testes unitários** de onboarding,
lifecycle e política produtiva; build, typecheck e ESLint focado passaram. A prova
concorrente PostgreSQL e as 23 verificações de autoridade estão em
[ifood-managed-onboarding-pg-2026-09-23.json](ifood-managed-onboarding-pg-2026-09-23.json).

## Celular e retomada

O titular relatou teste normal bem-sucedido em **iPhone 12, Safari**. Não informou
uma matriz detalhada e disse que não ensaiou perda da conexão; não atribuímos a
ele testes adicionais. A retomada automatizada está em
[menu-payment-recovery-2026-09-23.md](menu-payment-recovery-2026-09-23.md):
3/3 percursos Chromium mobile com backend/PSP simulados. Isso não certifica
teclado, GPS, WebKit ou rede de um aparelho físico.

O painel administrativo conserva sua política existente para telas pequenas;
a validação de celular acima refere-se à loja/compra, não transforma o painel
de integrações em um aplicativo de operação móvel.
