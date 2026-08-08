# Restaurant OS — avaliação de produto, segurança e prontidão comercial

> **HISTÓRICO** — baseline declarado: avaliação de 24/07/2026. Superado, como fonte de ESTADO do programa, por [`docs/program/README.md`](../program/README.md). Continua válido como contexto e evidência. Índice completo: [`docs/archive/README.md`](../archive/README.md).

Data da avaliação: 24 de julho de 2026.

## Veredito executivo

O Restaurant OS já demonstra uma tese de produto diferenciada: ser o sistema nervoso operacional do restaurante, conectando salão, produção, caixa, estoque, delivery, decisões e memória auditável. A melhor entrada comercial não é se apresentar agora como substituto completo de POS, e sim como uma camada operacional e de decisão integrada ao POS existente.

O produto está pronto para demonstrações com dados sintéticos e para recrutar parceiros de design. Ainda não está pronto para disponibilidade geral com dados reais de clientes sem fechar os gates de isolamento multi-tenant, backup e restauração, operação de incidentes e governança de acesso privilegiado descritos abaixo.

Um piloto pago e limitado passa a ser defensável quando os gates P0 e P1 de pré-piloto estiverem comprovados em ambiente de produção. O formato recomendado é 60 dias, uma a três unidades, uma integração certificada e duas métricas de resultado acordadas previamente.

## Evidência verificada nesta rodada

- A Central da Sinapse foi redesenhada como centro de comando, com estado editorial, atenção humana, agentes ativos, seis áreas operacionais e trilha de auditoria.
- O antigo universo 3D da Sinapse foi substituído por DOM/SVG. O chunk do grafo está dentro de um orçamento próprio e não mantém `requestAnimationFrame`, WebGL ou canvas.
- Fora do modo Demo, o grafo agora apresenta sinais estáticos derivados do snapshot. Reprodução temporal existe somente em cenários explicitamente simulados.
- A navegação entre seções mantém a tela atual enquanto o próximo chunk carrega. Um gate em Chrome amostra os quadros da transição Floor → IA → Floor e reprova tela ausente ou amostra quase branca no dark mode.
- O mapa usa câmera real, pan, zoom, pinch, `viewBox` proporcional, persistência por viewport e translação mínima para manter o alvo visível.
- No layout móvel, o contexto da mesa deixa de ser uma folha fixa sobre o mapa e passa a ocupar espaço no fluxo rolável.
- Leituras `GET` de Conselho e Resumo Diário não produzem material novo. Geração é feita somente por comandos `POST` explícitos.
- O acesso da IA a ferramentas é limitado por permissão e revalidado na execução. Dados enviados ao provedor passam por pseudonimização e redução de PII.
- Os gates locais de isolamento estrutural, MFA em runtime, baseline de segurança web, linguagem científica, acessibilidade determinística, design e orçamento de bundle passaram.

Limite da evidência: testes locais e fixtures de navegador não substituem carga com latência real, restauração de backup, pentest, failover, observabilidade gerenciada nem prova de isolamento por consultas em produção.

### Estado honesto da validação local

- Frontend: 184/184 testes passaram; contratos de segurança, acessibilidade, design, tokens e budgets passaram.
- Chrome: Floor e IA passaram em light/compact e dark/mobile/compact, incluindo contraste AA, hit-test, câmera, ausência de sobreposição e transições com zero quadros vazios ou brancos.
- Backend da parada de emergência: 22 testes dirigidos e os builds da API/web passaram antes da última rodada de privacidade.
- Os novos testes de privacidade/RBAC foram formatados e revisados, mas não iniciaram porque o sandbox bloqueou os binários Jest/TypeScript com `EPERM`.
- O gate de escopo de queries também não iniciou por ausência do pacote TypeScript no `node_modules` visível ao sandbox.
- O gate de i18n continua vermelho: 1.758 caracteres acentuados em 43 arquivos TSX contra uma baseline desatualizada. A baseline não foi artificialmente atualizada.
- O runtime local é Node 24.16.0, enquanto o repositório declara Node 22.23.1; a certificação final deve rodar no runtime fixado pelo projeto.

### Atualização de 25 de julho — Modo Garçom e concorrência operacional

Esta atualização prevalece sobre as contagens locais acima para o estado atual
do worktree.

- O Modo Garçom foi refeito como cockpit mobile com duas áreas persistentes
  (`Salão` e `Prioridades`), resumo 2x2, quatro filtros, uma ação principal por
  mesa, detalhe progressivo e alvos de toque de pelo menos 44 px.
- O resolvedor operacional central cobre doze estados e dá precedência a comida
  pronta sobre fechamento e pagamento, evitando esconder a ação mais urgente.
- Pedido, modificadores, entrega, divisão, pagamento, recibo e liberação da mesa
  foram ligados aos contratos canônicos. Dinheiro envia o valor efetivamente
  recebido para o backend calcular aplicação e troco conforme a política da
  filial.
- A fila offline aceita somente sete mutações reconciliáveis, valida
  método/caminho/corpo/escopo, reaproveita a mesma chave de idempotência,
  quarentena conteúdo adulterado e expõe rejeições permanentes. Um envio
  reproduzido só muda de “na fila” para “enviado” depois de reler a sessão no
  servidor.
- Realtime relê consultas operacionais ativas após reconexão. O frontend não
  apresenta a Sinapse do garçom como LLM quando a decisão veio de regra
  determinística.
- Envio do pedido, fechamento, transferência, retomada da conta e entrega
  passaram a revalidar o estado sob locks compatíveis antes de produzir efeitos.
  Retry de entrega já confirmada para a mesma sessão é idempotente.
- Testes de contrato web: **218/218**. Recorte dirigido do garçom e das
  intenções financeiras: **51/51**. Acessibilidade: **65/65**. Design:
  **19/19**. Tokens:
  **100%**, 5.708 referências V2 e nenhuma referência legada. Baseline de
  segurança web: aprovado.
- O gate de i18n permanece vermelho por dívida anterior: **1.755** caracteres
  acentuados em **42** arquivos TSX. Nenhum arquivo do novo Modo Garçom aparece
  nessa lista.
- A sintaxe do gate de navegador passou, mas a execução visual do Modo Garçom
  atual não foi certificada: o navegador incorporado recusou o endereço local e
  um novo `dist` não pôde ser produzido porque o Windows negou leitura de
  TypeScript/Vite em `node_modules` (`EPERM`). A evidência Chrome descrita acima
  pertence ao snapshot anterior e não deve ser usada como prova visual desta
  atualização.
- Pela mesma restrição de ACL, typecheck/build e os novos testes Jest da API
  ficaram inconclusivos. Os contratos estáticos ajudam a detectar regressão de
  estrutura, mas não substituem executar os testes transacionais.

Conclusão específica: a experiência está pronta para demo e teste moderado de
usabilidade. Ainda não está certificada para turno real ou piloto pago até
passar build/typecheck, Jest da API e os cenários visuais mobile em light/dark
contra uma build nova.

## Desempenho e fluidez

### Melhorias implementadas

- Navegação de seção usa transição concorrente e aquecimento do chunk provável.
- Abertura do grafo da Sinapse pré-carrega o módulo e mantém a Central visível.
- O fallback de segurança do grafo herda tokens light/dark e respeita `prefers-reduced-motion`.
- Relógios relativos foram isolados para evitar rerender da Central inteira.
- O grafo operacional limita o volume visual e não possui loop contínuo fora de Demo.
- A consulta de escala de trabalho só inicia quando a aba Previsão é aberta.
- O mapa não recalcula zoom completo em uma seleção comum; preserva zoom e aplica apenas a translação necessária.

### Orçamentos atuais do frontend

| Superfície                   | gzip medido | orçamento |
| ---------------------------- | ----------: | --------: |
| Entrada JS                   |  138,77 KiB |   165 KiB |
| CSS global                   |   73,17 KiB |   100 KiB |
| Maior rota lazy comum        |   67,39 KiB |    70 KiB |
| Grafo da Sinapse             |   11,34 KiB |    20 KiB |
| Rota 3D da plataforma        |  248,46 KiB |   270 KiB |
| Caminho inicial do dashboard |  246,29 KiB |   300 KiB |

A rota 3D da plataforma continua sendo o maior custo isolado. Ela está separada da Sinapse, mas deve ser o próximo alvo de simplificação ou carregamento progressivo.

### Lacuna ainda aberta

A Central ainda compõe muitos contratos de consulta. Parte relevante reaproveita cache operacional, e a consulta de escala já foi adiada por aba, mas a evolução correta é criar um endpoint de cockpit agregado, com versão de snapshot e carregamento secundário por aba. Isso reduz fan-out, estados parciais e custo de coordenação no cliente.

## Segurança e prevenção de problemas

### Controles fortes encontrados

- Senhas com Argon2, lockout e refresh tokens opacos com rotação.
- `authVersion`, revogação, MFA com segredo cifrado e proteção contra replay.
- Validação global de DTO, Helmet, HSTS, CSP e CORS.
- Webhooks com proteção contra SSRF e segredos cifrados por escopo.
- Realtime autenticado, origem validada, salas por escopo e revalidação.
- Operações financeiras com locks, diário e reconsulta de provedor.
- CI com dependências fixadas, Semgrep, CodeQL, dependency review, TruffleHog e SBOM.

### Gates P0 antes de dados reais de parceiro

1. Provar isolamento de tenant e filial ponta a ponta:
   - testes negativos por módulo;
   - runtime guard em modo bloqueante nas rotas críticas;
   - inventário e revisão das consultas raw;
   - evidência de que nenhum identificador do cliente é aceito como autoridade de escopo.
2. Provar backup, PITR e restauração:
   - backup externo, cifrado e imutável;
   - alerta e responsável;
   - restauração cronometrada em ambiente isolado;
   - RPO e RTO documentados.
3. Fechar contrato LGPD operacional:
   - DPA, subprocessadores, retenção, DSAR, incidente, proprietário e exercício de mesa.
4. Certificar a fronteira de IA:
   - testes de PII, prompt injection, RBAC por ferramenta e números sem evidência;
   - log de decisão redigido e sem raciocínio interno bruto.

O classificador estrutural passou com 121 modelos classificados, 44 relações críticas compostas e 71 constraints validadas. Um inventário estático encontrou 381 chamadas Prisma sem `tenantId` explícito em 73 arquivos; isso é uma fila de revisão, não prova de 381 vazamentos.

### Gates P1 antes de piloto pago

- MFA obrigatório para contas privilegiadas.
- Impersonação com ator e sujeito separados em token, auditoria e logout.
- Recuperação de conta com entrega real e observável.
- Alertas gerenciados, escala de plantão e runbooks; o receiver nulo não serve para produção.
- Step-up recente para ações financeiras sensíveis.
- Auditoria atômica nas operações críticas e sem alteração de intenção em retry manual.
- Kill switch de autonomia único, atômico, idempotente e auditável.
- Pentest com reteste e exercício de incidente.

### Melhorias posteriores

- Logs de auditoria imutáveis ou com evidência de adulteração.
- Rate limit distribuído sem fallback permissivo em memória.
- Preflight mais rígido de configuração de produção.
- Redação adicional de e-mail e IP em logs de autenticação.

## Comparação competitiva

| Referência                                                                                       | Força estabelecida                                                          | Posição recomendada para o Restaurant OS                                                                  |
| ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| [Toast / Toast IQ](https://pos.toasttab.com/news/toast-iq-restaurant-trends-report-ai-assistant) | POS, hardware, pagamentos, KDS, delivery e IA apoiada em dados operacionais | Não competir em hardware agora; diferenciar em comando auditável, atenção humana e operação multi-sistema |
| [Restaurant365 AI](https://www.restaurant365.com/ai/)                                            | Back-office, contabilidade, estoque, mão de obra e visão multiunidade       | Avançar depois para custo, estoque e trabalho; começar pela execução em tempo real                        |
| [Oracle Restaurant POS](https://www.oracle.com/food-beverage/restaurant-pos-systems/)            | Escala enterprise, POS e ecossistema amplo                                  | Evitar venda enterprise precoce; vencer por implantação curta e produto mais legível                      |
| [Square for Restaurants](https://squareup.com/us/en/point-of-sale/restaurants/pricing)           | Entrada simples, pagamentos e pacote comercial acessível                    | Não disputar preço de POS; vender redução de atraso, reação e padronização                                |
| [SevenRooms AI](https://sevenrooms.com/platform/artificial-intelligence/)                        | CRM, experiência do hóspede e automação de relacionamento                   | Integrar dados de relacionamento e manter foco na operação durante o turno                                |
| [Lightspeed Security](https://www.lightspeedhq.com/security/)                                    | Maturidade pública de segurança e operação SaaS                             | Usar como referência para trust center, controles e prova operacional                                     |

O espaço defensável é “camada de comando e auditoria operacional”, integrada aos sistemas já usados pelo restaurante. Virar POS completo exigiria pagamentos, hardware, fiscal, TEF, modo offline certificado e suporte 24×7; isso aumenta drasticamente capital, prazo e risco sem ser necessário para os primeiros clientes.

### Leitura competitiva atualizada em 25 de julho de 2026

Os concorrentes avançaram além de dashboards. A
[Toast](https://pos.toasttab.com/toast-platform) já combina POS, pagamentos,
KDS, offline, suporte 24x7 e ações diretas pelo Toast IQ; a
[Restaurant365](https://www.restaurant365.com/ai/) posiciona sua IA sobre P&L,
contabilidade, estoque e trabalho; a
[Square](https://squareup.com/us/en/point-of-sale/restaurants) oferece um fluxo
de salão maduro com handheld, divisão por item/pessoa, KDS e pagamentos offline;
a [Oracle Simphony](https://www.oracle.com/food-beverage/restaurant-pos-systems/)
compete por escala e ecossistema; e a
[SevenRooms](https://sevenrooms.com/platform/artificial-intelligence/) concentra
IA em front-of-house, CRM, relacionamento e receita.

Portanto, “ter IA” ou “ter um mapa bonito” não é vantagem suficiente. A
oportunidade do Restaurant OS é unir atenção operacional durante o turno,
evidência, aprovação humana e auditoria entre sistemas heterogêneos. Essa
posição só se torna comercialmente defensável quando integração, confiabilidade
offline, isolamento e operação de segurança forem provados. Como referência de
maturidade pública, o [Trust Center da
Lightspeed](https://www.lightspeedhq.com/security/) mostra o nível esperado:
DPA e subprocessadores, MFA e menor privilégio, criptografia, monitoramento,
resposta a incidentes, auditorias independentes, pentest e canal de divulgação.

## Onde o produto está

### Pronto agora

- Demonstração com dados sintéticos.
- Sessões de descoberta e venda consultiva.
- Parceiro de design em shadow mode, sem ação autônoma e sem dado sensível desnecessário.
- Validação de usabilidade no salão, cozinha, caixa e cockpit da Sinapse.

### Próximo marco comercial

Piloto limitado após os gates P0/P1:

- ICP: grupos de 2 a 10 unidades, full service ou fast casual;
- patrocinador operacional acessível;
- POS com API utilizável;
- dor clara de visibilidade, tempo de reação ou padronização;
- uma a três unidades;
- primeiras duas semanas somente leitura;
- ações liberadas gradualmente e com aprovação humana;
- duas métricas acordadas, por exemplo tempo de produção, mesas esperando atendimento, tempo até pagamento ou ruptura evitada.

### Disponibilidade geral

Somente depois de:

- restaurações e incidentes exercitados de forma recorrente;
- SLOs medidos com tráfego real;
- pentest externo;
- integrações certificadas;
- auditoria resistente a adulteração;
- suporte operacional e responsabilidade de plantão comprovados.

## Plano de 90 dias

### 0–30 dias — prova e contenção

- Fechar P0 de isolamento, backup/restauração e LGPD.
- Consolidar cockpit da Sinapse para reduzir fan-out.
- Tornar MFA privilegiado obrigatório e corrigir impersonação.
- Definir uma integração de POS e um contrato de snapshot operacional.
- Instrumentar SLOs, erros por jornada e tempos de transição.

### 31–60 dias — parceiro de design

- Rodar shadow mode com dados mínimos e consentimento contratual.
- Comparar alertas com operação real e medir falso positivo.
- Validar duas jornadas de valor, sem autonomia financeira.
- Executar restore drill, incident tabletop e pentest.

### 61–90 dias — piloto pago controlado

- Uma a três unidades e rollout gradual.
- Aprovação humana obrigatória no início.
- Relatório semanal de resultado e de segurança.
- Critério explícito de pausa e rollback.
- Decisão de expansão baseada em SLO, resultado e carga de suporte.

## Critério objetivo para começar a cobrar

Pode começar a vender o piloto quando todos os gates P0/P1 de pré-piloto estiverem comprovados, a integração escolhida estiver certificada no fluxo real, a operação tiver on-call e restauração testada, e o contrato deixar claro escopo, dados, métricas, saída e responsabilidade humana.

Antes disso, cobre apenas se for um acordo de parceiro de design com ambiente e responsabilidade limitados; não venda disponibilidade geral nem substituição de POS.
