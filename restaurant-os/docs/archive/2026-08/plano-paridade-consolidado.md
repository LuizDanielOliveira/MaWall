# Plano mestre consolidado de paridade competitiva — Restaurant OS × BeeFood

> **VIGENTE como ESTRATÉGIA, HISTÓRICO como ESTADO.** `program.yml` do control
> plane aponta este documento como `strategy.canonical_document`: ele responde
> *o que construir*. Ele **não** responde *o que está provado* — e o SHA que ele
> declara abaixo (`4fdbbbf5`) está muitos commits atrás do HEAD. Para estado,
> P0 abertos, gate corrente e paredes externas, use
> [`docs/program/README.md`](../../program/README.md). Índice completo:
> [`docs/archive/README.md`](../README.md).

**Baseline:** 28 de julho de 2026
**Repositório analisado:** `restaurant-os`, `HEAD 4fdbbbf561cd6db5883cace22fc64d494e1df585`
**Produção observada:** `restaurant-os.up.railway.app`, API `intelligent-charm-production-277c.up.railway.app` e storefront `storefront-production-aa20.up.railway.app`
**Versão:** 2.0 — consolidação crítica dos planos Codex e Claude
**Natureza deste documento:** diagnóstico e plano unificado; nenhuma funcionalidade do produto foi implementada ou alterada nesta etapa
**Concorrente identificado nas capturas:** BeeFood

---

## Como usar este plano

- **Se a urgência é o token:** leia a seção 1.
- **Se a urgência é produção:** execute a seção 8.1 e as primeiras 72 horas da seção 15.
- **Se a pergunta é “quem tem o quê”:** use as seções 5 e 6.
- **Se a pergunta é “como construir tudo”:** use as seções 7, 8 e 9.
- **Se a pergunta é “quando pode ser vendido”:** use as seções 10, 11 e 16.
- **Se a pergunta é “qual equipe e risco”:** use as seções 13 e 14.

Este documento deve virar três artefatos vivos após aprovação: capability registry, roadmap/board com dependências e evidence pack por release. A matriz nunca deve ser atualizada apenas por percepção: cada mudança de status exige link para código, teste, homologação ou prova produtiva.

Esta versão **substitui os dois planos como fonte de decisão**. O plano anterior do Codex permanece absorvido nas seções técnicas; o plano do Claude foi incorporado onde acrescenta ordem comercial, dependências externas, achados de código e gates estratégicos. Números agregados não reproduzíveis foram preservados apenas como hipótese de auditoria, nunca como KPI oficial.

> **Nota de repositório.** O documento irmão [`plano-paridade-competitiva.md`](./plano-paridade-competitiva.md) — a auditoria de 206 capacidades com citação de arquivo — **não foi substituído nem apagado**. Ele é a base de evidência que a seção 0.2 exige para reconciliar os totais em `AUD-REG-001`. Enquanto esse registry não existir, ele continua sendo a única fonte linha a linha.

---

## 0. Reconciliação dos planos Codex e Claude

### 0.1 O que foi preservado de cada plano

| Origem | Força principal | Incorporação nesta versão |
|---|---|---|
| Plano Codex | baseline live, P0 de produção, matriz oficial da BeeFood, arquitetura-alvo, segurança, SLOs, rollout, riscos e Definition of Done | permanece como espinha técnica e de certificação |
| Plano Claude | auditoria adversarial do iFood, relógios externos no dia 1, funil self-service/billing, fechamento do ciclo do dinheiro, ondas vendáveis e gate control plane × PDV fiscal | promovido a prioridade comercial e a critérios executáveis |
| Repositório | invariantes do domínio e decisão estratégica já documentada | prevalece quando os dois planos divergem |

A fusão não soma backlogs duplicados. O plano Claude enriquece os épicos existentes; não cria um segundo Integration Kernel, Payment Core, Fiscal Core ou roadmap paralelo.

| Contribuição Claude | Decisão consolidada | Onde ficou |
|---|---|---|
| relógios de terceiros no dia 1 | aceita como trilho 0B, paralelo e não invasivo | 8.1 |
| fechar o ciclo do dinheiro primeiro | aceita, corrigindo que ERP Pix já possui tela/webhook | 4.3A e 8.2 |
| e-mail, self-service e billing SaaS | promovidos para a primeira onda vendável | 8.2 e 9 |
| três bloqueios do iFood | confirmados com nuances; status rebaixado a scaffold | 6.0, 6.6A e 8.3 |
| `provider + externalId` direto no pedido | substituído por vínculo connection/merchant e Authority Matrix | 7.1–7.2 |
| onda fiscal/TEF completa | mantida, mas em Programa B gated e separado | 0.4 e 8.6 |
| `wa.me`, `og:image` e growth rápido | aceitos como experimentos, não como integração/ROI presumido | 8.2 e 8.5 |
| financeiro e estoque aprofundados | incorporados em AP/AR/settlement e ERP/CMV/produção | 8.6 e 8.9 |
| totais 206/128/978 | preservados apenas como levantamento não reconciliado | 0.2 e AUD-REG-001 |

### 0.2 Como reconciliar 35, 70 e 206 sem fabricar precisão

Os denominadores medem coisas diferentes:

| Universo | O que mede | Estado nesta versão |
|---|---|---|
| 35 claims nominais | logos/capacidades visíveis nas capturas | tabela reproduzível na seção 6.0 |
| 70 jornadas | decomposição ampliada de produto, parceiros e diferenciais | matriz de decisão nas seções 6.1–6.7 |
| 206 controles atômicos | levantamento relatado pelo plano Claude | **não reconciliado**: o texto anexado não contém as 206 linhas/evidências |

Os totais Claude `27 completos / 51 parciais / 39 esqueletos / 89 ausentes`, `128 faltam`, `67 dependem de terceiro` e `978 pontos` fecham aritmeticamente, mas não são auditáveis sem o registro linha a linha. Além disso:

- “128 faltam” soma apenas esqueletos + ausentes; se parcial também é incompleto, existem 179 itens não completos naquele universo;
- os pesos `P=1, M=3, G=8, GG=20` são uma escala relativa arbitrária, não pessoa-semana;
- `127 pontos fiscais + 92 de pagamentos = 219` não significa “fiscal + TEF isolado”; inclui toda a frente de pagamentos;
- citações por número de linha sofrem drift; toda evidência final deve usar SHA + arquivo + símbolo/trecho.

Portanto, criar `AUD-REG-001`: um capability registry canônico com `id`, jornada-pai, claim BeeFood, evidência externa, evidência no checkout, evidência produtiva, status, confiança, dependência, tamanho, owner e data/SHA. Só depois recalcular totais.

### 0.3 Taxonomia canônica em três eixos

Não misturar “tem código” com “pode vender” nem tamanho com prioridade.

| Eixo | Estados |
|---|---|
| Implementação | `AUSENTE → SCAFFOLD → PARCIAL → E2E` |
| Maturidade | `INTERNAL → SANDBOX → PILOT → CERTIFIED → GA` |
| Dependência | `INTERNA → PARCEIRO → REGULADA → HARDWARE` |

`P0` fica reservado exclusivamente a risco operacional atual. O portfólio usa `S1` (próximo candidato), `S2`, `S3` e `GATED`; somente um vertical `S1` entra em execução após G1. Tamanho passa a `XS/S/M/L/XL`; as antigas letras `P/M/G/GG` do plano Claude não são reutilizadas.

### 0.4 Gate estratégico: planejar tudo não é executar tudo ao mesmo tempo

O repositório, em `docs/plano-mestre-execucao-2026.md`, estabelece que a suíte completa — fiscal, TEF, offline, hardware, marketplaces e canais — só deve ser executada após gate explícito de retenção/ROI, demanda repetida, capital/equipe e parceiro fiscal/adquirente. Também determina não misturar a estratégia de control plane com a construção integral de um novo PDV fiscal.

O pedido atual abre **o escopo do planejamento integral**, mas não prova sozinho que o gate financeiro/operacional de execução foi satisfeito. A solução consolidada é manter dois programas:

1. **Programa A — Control Plane, canais e receita:** confiabilidade, Integration Kernel, um adapter real, Pix, self-service, billing, WhatsApp, QR, Sinapse e ROI.
2. **Programa B — Full Suite regulada:** fiscal, TEF, offline certificado, hardware e suporte ampliado, com squad, orçamento, parceiros e design partners próprios.

O Programa B pode iniciar discovery, contratos e homologações no dia 1; o grande build só começa após `GATE-SUITE-001`:

- pelo menos um piloto com retenção e ROI medidos;
- demanda repetida e documentada por substituição de PDV;
- UF/regime/ICP definidos;
- contador, parceiro fiscal e adquirente comprometidos;
- equipe regulatória/hardware/suporte separada da Sinapse/control plane;
- orçamento e runway aprovados;
- contingência e responsabilidade de suporte aceitas.

Se o gate não abrir, o backlog continua completo, mas a empresa escala como control plane integrável. Se abrir, o Programa B avança sem desorganizar o Programa A.

### 0.5 Afirmações do plano Claude que viraram hipóteses, não fatos

- “vazamento impossível por construção” virou “isolamento com gates e testes; qualquer leak é stop-ship”;
- “nenhum concorrente tem” virou “não evidenciado publicamente na BeeFood”;
- “60% do valor em um dia”, “maior ganho de ticket” e “item mais pedido” viraram experimentos mensuráveis;
- prazos típicos de credenciamento viraram lead times a confirmar por provider/contrato;
- a auditoria de 206 itens virou fonte de discovery até existir dataset reproduzível.

---

## 1. Resposta imediata: onde colocar o token Mapbox

### 1.1 Veredito

Sim: **`intelligent-charm` é o backend/API**. O token recém-criado mostrado na captura tem o aviso de cópia única de segredo do Mapbox. Portanto, trate-o como **token secreto** e considere-o comprometido, porque apareceu em uma imagem compartilhada.

Não use o valor exibido. Primeiro revogue/rotacione-o no Mapbox; depois configure o novo token no Railway assim:

| Uso | Serviço Railway | Variável | Tipo | Exposição |
|---|---|---|---|---|
| Geocoding, Directions com trânsito e Isochrone no servidor | `intelligent-charm` | `MAPBOX_TOKEN` | token dedicado, mantido no servidor; normalmente `pk.*` com escopos públicos mínimos é suficiente | nunca vai ao navegador |
| Mapa interativo da Central de Entregas/ERP | `intelligent-charm` | `MAPBOX_PUBLIC_TOKEN` | token público `pk.*` | a API o entrega ao navegador |
| Mapa/imagem do cardápio público | `storefront` | `VITE_MAPBOX_PUBLIC_TOKEN` | token público `pk.*` | incorporado ao bundle no build |
| Frontend `MaWall`, workers, Kafka, Redis ou Postgres | nenhum | nenhuma | — | não configurar |

O valor da captura é `sk.*` porque recebeu ao menos um escopo secreto. **Isso não significa que as APIs de rota/geocoding precisem de escopo secreto.** Ao rotacionar, crie um token dedicado com o menor conjunto de escopos exigido; use `sk.*` somente se alguma API selecionada exigir explicitamente um secret scope. Directions e Geocoding aceitam um access token válido e não justificam, por si, permissões de upload, escrita ou administração da conta.

O código confirma a separação de variáveis:

- `services/api/src/config/env.schema.ts`: declara o token de servidor e exige prefixo `pk.*` para o token público;
- `services/api/src/delivery/routing-provider.ts`: usa `MAPBOX_TOKEN` para operações server-side e impede que um `sk.*` seja devolvido ao browser;
- `services/api/src/delivery/delivery.service.ts`: entrega somente o token público à Central de Entregas;
- `apps/menu/src/screens/AddressStep.tsx`: lê `VITE_MAPBOX_PUBLIC_TOKEN` diretamente no build do storefront;
- `deploy/railway/api/railway.json`: comprova que `intelligent-charm` executa a API e usa `/api/health/ready`.

### 1.2 Passo a passo seguro

1. No Mapbox, abra **Access Tokens**.
2. Se o token “Mawall” exposto ainda não foi usado, revogue-o imediatamente. Se já estiver ativo, crie primeiro o substituto, publique-o, valide o tráfego/estatísticas e só então revogue o anterior para não causar indisponibilidade.
3. Crie um novo token dedicado ao servidor com o menor privilégio possível; normalmente um `pk.*` com os escopos públicos necessários basta. Não adicione escopos administrativos ou de escrita sem requisito explícito.
4. No Railway, escolha o ambiente `production` e o serviço `intelligent-charm`.
5. Abra **Variables → New Variable**.
6. Crie `MAPBOX_TOKEN`, cole o novo segredo sem aspas e sem espaços e sele a variável.
7. Crie separadamente um token público `pk.*` e cadastre-o como `MAPBOX_PUBLIC_TOKEN` no mesmo serviço.
8. Faça **Review changes → Deploy** no `intelligent-charm`.
9. Para o cardápio, use outro `pk.*` em `storefront → Variables → VITE_MAPBOX_PUBLIC_TOKEN`; faça novo deploy porque a variável é de build.
10. Valide sem imprimir o segredo em logs: geocoding, rota, isócrona, mapa do ERP e mapa do storefront.

Se usar a CLI, a forma que evita gravar o token no histórico é copiar um valor por vez e enviá-lo por `stdin`:

```powershell
Get-Clipboard -Raw | railway.cmd variable set MAPBOX_TOKEN --stdin --service intelligent-charm --environment production
Get-Clipboard -Raw | railway.cmd variable set MAPBOX_PUBLIC_TOKEN --stdin --service intelligent-charm --environment production
Get-Clipboard -Raw | railway.cmd variable set VITE_MAPBOX_PUBLIC_TOKEN --stdin --service storefront --environment production
```

O painel é preferível porque permite selar o segredo visualmente.

### 1.3 Bloqueio antes de restringir o token público do ERP por URL

O admin atual declara `Referrer-Policy: no-referrer` em `apps/web/index.html` e `apps/web/serve.mjs`. O Mapbox usa o `Referer` para validar restrições por URL; com `no-referrer`, um `pk.*` restrito pode responder `403`.

A sequência correta é:

1. mudar meta/header para `strict-origin-when-cross-origin` ou `origin-when-cross-origin`;
2. publicar `MaWall`;
3. confirmar no DevTools que a chamada ao Mapbox envia somente a origem, sem caminho ou dados sensíveis, e retorna `200`;
4. só então restringir o token aos domínios exatos;
5. manter token separado para desenvolvimento local.

> **Custo real desta mudança, medido no checkout.** O `no-referrer` do admin não está em dois lugares, e sim em cinco — e três deles são guardas que reprovam o CI: `apps/web/index.html:5`, `apps/web/serve.mjs:60`, `apps/web/src/lib/spa-headers-contract.test.mjs:44`, `apps/web/src/lib/identity-action-security-contract.test.mjs:56` e `scripts/check-web-security-baseline.mjs:41`. Foi uma decisão deliberada de segurança (registrada como S4 em `docs/plano-apex-total.md`, junto com helmet/HSTS/CSP), não um default. Afrouxá-la exige decisão explícita e atualização dos três guardas no mesmo commit. O `apps/menu` já usa `origin-when-cross-origin`: a assimetria entre os dois apps é intencional.

O storefront já usa `origin-when-cross-origin`. Também deve ser criado um gate de build que recuse qualquer `VITE_MAPBOX_PUBLIC_TOKEN` não vazio que não comece por `pk.*`; isso impede publicar acidentalmente um segredo no JavaScript.

Referências oficiais: [gerenciamento de tokens](https://docs.mapbox.com/accounts/guides/tokens/), [uso seguro do Mapbox](https://docs.mapbox.com/help/dive-deeper/how-to-use-mapbox-securely/) e [Static Images API](https://docs.mapbox.com/api/maps/static-images/).

### 1.4 Gate de licença e armazenamento do geocoding

O Restaurant OS persiste endereços/coordenadas operacionais. No Geocoding v6, o Mapbox usa resultados temporários por padrão, e esses resultados não podem ser armazenados. Antes de tornar Mapbox a fonte de dados persistidos:

1. identificar exatamente quais campos vieram do Mapbox e quais foram digitados pelo cliente;
2. usar `permanent=true` nas consultas cujos resultados serão persistidos;
3. confirmar cartão válido/contrato enterprise e custo de Permanent Geocoding;
4. documentar atribuição e termos de exibição;
5. impedir cache/persistência de resposta temporária;
6. testar que o provider selecionado e o modo de armazenamento aparecem no audit trail.

Referências: [Geocoding v6 — armazenamento temporário e permanente](https://docs.mapbox.com/api/search/geocoding-v6/) e [guia de Temporary versus Permanent Geocoding](https://docs.mapbox.com/help/dive-deeper/understand-temporary-vs-permanent-geocoding/).

O Nominatim público também não é um fallback ilimitado: a política oficial impõe no máximo 1 requisição por segundo por aplicação, identificação, atribuição, capacidade de troca e proíbe autocomplete no endpoint público. Para produção comercial, usar um provedor contratado ou instância própria quando o padrão de busca ultrapassar essa política; o endpoint público só pode permanecer se o tráfego e a UX forem comprovadamente compatíveis. Referência: [Nominatim Usage Policy](https://operations.osmfoundation.org/policies/nominatim/).

---

## 2. Resumo executivo

### 2.1 Conclusão central

O Restaurant OS já não é um protótipo simples. Ele tem profundidade real em salão, pedidos, contas, caixa, KDS, bar, estoque, compras, entrega, CRM, reservas, fila de espera, relatórios, auditoria, idempotência, eventos, workers, observabilidade, segurança e Sinapse. A BeeFood, porém, tem uma **superfície comercial muito mais ampla**, apoiada por apps móveis, canais, parceiros, fiscal, TEF, hardware e marketing.

No **recorte nominal normalizado de 35 logos/capacidades das capturas** — reproduzido na seção 6.1A e diferente da matriz ampliada de 70 linhas — a auditoria do checkout classificou:

- **4/35 estão completas no Restaurant OS**;
- **3/35 estão parciais ou condicionadas a credencial**;
- **3/35 têm apenas contrato/scaffold seguro, sem operação equivalente**;
- **25/35 estão ausentes nominalmente**.

Essa contagem não mede o tamanho total do produto nem prova execução em produção. Ela mede a presença no código contra a lista nominal específica das capturas. A matriz ampliada não usa esse percentual porque decompõe capacidades e acrescenta diferenciais do Restaurant OS. O Restaurant OS investiu muito mais em **consistência operacional e governança interna**; a BeeFood investiu muito mais em **amplitude de canais, adquirentes, fiscal, dispositivos e parceiros**.

### 2.2 Decisão recomendada

Não copiar a BeeFood tela por tela. Construir a mesma amplitude sobre os invariantes já existentes:

1. um pedido canônico para todos os canais;
2. preço, estoque, pagamento, caixa e fiscal sempre server-authoritative;
3. adaptadores por provedor com matriz explícita de capacidades;
4. inbox/outbox, idempotência, reconciliação e auditoria em toda integração;
5. segredos isolados, rotacionáveis e nunca entregues ao cliente;
6. hardware local por agente mínimo, assinado e atualizável;
7. offline limitado por operação, com compensação e conflitos explícitos;
8. IA capaz de sugerir, executar apenas ferramentas permitidas, pedir confirmação e deixar trilha de evidência.

### 2.3 Prazo e equipe realistas

“Tudo” inclui código, contratos, credenciais, homologações, hardware, suporte, treinamento, LGPD e operação de incidentes. A soma bruta das faixas do backlog é da ordem de **354–635 pessoa-semanas de engenharia**, com sobreposição entre kernels e sem incluir integralmente espera externa, produto, design, segurança, suporte e certificação.

Com três squads e células compartilhadas — aproximadamente **15–18 pessoas**, nem todas full-time no programa — **12 a 15 meses** é uma hipótese P50 de ordem de grandeza para GA progressivo, não compromisso. O P90 só pode ser calculado após o registry atômico, capacidade por disciplina e readiness D0–D5. Com equipe enxuta, o mesmo escopo tende a **18 a 30 meses ou mais**.

Qualquer promessa muito menor pressuporia remover parceiros, estados fiscais, plataformas móveis, matriz de hardware ou certificação de produção do significado de “tudo”.

### 2.4 Condição de entrada

Antes de iniciar novas funcionalidades, executar a Onda 0A. A produção está acessível, mas a sonda operacional de jobs respondeu `503` duas vezes, com **71.347 itens em dead letter** e **71.360 falhas acumuladas**. Além disso, há drift entre headers esperados no repositório e headers servidos no frontend. “Online” no Railway não equivale a “operacionalmente saudável”.

---

## 3. Evidência, inferência e limites

### 3.1 O que foi verificado nesta análise

- checkout atual do repositório no commit exato informado acima;
- contrato operacional em `docs/modelo-operacional-integrado.md`;
- módulos, controllers, schema Prisma, rotas ativas, testes e manifests Railway;
- produção pública do admin, API e storefront em 28/07/2026;
- login público renderizado no navegador;
- saúde HTTP, readiness de banco e saúde operacional de filas;
- bundle público e destino real da API/realtime;
- documentação e páginas oficiais da BeeFood, Central de Ajuda, lojas de aplicativos e política de privacidade;
- documentação oficial do Mapbox sobre tokens;
- na revisão da fusão, 24/24 testes focados passaram para `ifood.adapter`, `payment-charges` e `integration-provider-webhook`; isso valida contratos locais específicos, não credenciais ou operação real do provider.

### 3.2 O que não foi provado nesta etapa

- login autenticado completo em todos os perfis de produção;
- uma suíte integral de testes no commit atual;
- restauração de backup, failover, carga de pico ou concorrência real de banco;
- credenciais e liquidação real de PagSeguro, iFood, fiscal, TEF ou Mapbox após rotação;
- apps da BeeFood por teste hands-on com uma conta contratante;
- controles internos da BeeFood não publicados.

Portanto, “a BeeFood não tem” significa neste documento **“não há evidência pública equivalente nas fontes analisadas”**, e não uma afirmação sobre código privado do concorrente.

### 3.3 Taxonomia usada

| Símbolo | Classificação | Regra |
|---|---|---|
| ✅ | funcional | fluxo real no código atual, não apenas componente ou mock |
| ⚠️ | parcial/condicionado | parte real, mas falta canal, credencial, homologação, profundidade ou cobertura |
| 🧪 | scaffold seguro | contrato/adaptador existe, porém está desabilitado, sandbox ou read-only |
| ❌ | ausente | não foi encontrado fluxo equivalente no checkout |
| ? | não comprovado | material público não permite uma conclusão defensável |

---

## 4. Baseline atual do Restaurant OS

### 4.1 Código e arquitetura

- aproximadamente 1.534 arquivos rastreados no repositório;
- aproximadamente 125 modelos Prisma e 64 enums;
- 62 controllers e mais de 50 módulos de API;
- cerca de 267 arquivos de teste da API e 51 do frontend;
- quatro superfícies principais no monorepo, sendo `apps/web` e `apps/menu` as aplicações realmente operacionais;
- Postgres, Redis/BullMQ, Kafka/Redpanda, workers separados e API NestJS;
- event store, outbox/inbox, projeções, idempotência HTTP, auditoria, forensics e realtime;
- RBAC, MFA, step-up, impersonação controlada e superadmin;
- observabilidade com OpenTelemetry, Prometheus, Grafana, Tempo e Alertmanager;
- plataforma comercial com planos, entitlements, assinaturas, invoices e uso, mas cobrança SaaS ainda manual/sandbox.

### 4.2 Superfícies funcionais encontradas

- visão geral e cockpit de impacto;
- mapa de salão, mesas, sessões e fluxo de garçom;
- pedidos diretos, retirada, delivery e cardápio público;
- cozinha, bar, passe, KDS e impressão;
- contas, split, descontos, pagamentos, recibos, caixa e conciliação;
- catálogo, modificadores, ingredientes, receitas, estoque, perdas, fornecedores, compras e recebimento;
- clientes, preferências, consentimento, reservas e lista de espera;
- Central de Entregas, couriers, áreas, taxas, geocoding, rota e otimização;
- 13 superfícies de relatório: overview/full, impacto, reconciliação, consistência, pagamentos, produtos, caixa, mesas, produção, estoque, clientes e reservas;
- integrações, Partner API, webhooks, onboarding e configurações;
- Sinapse com evidência, truth guard, feedback, outcomes, autonomia e emergency stop.

### 4.3 Fallbacks e scaffolds que não podem virar claim comercial

- sem `ANTHROPIC_API_KEY`, a Sinapse usa composição determinística; não há LLM ativo;
- iFood é `READ_ONLY` e não controla o ciclo completo do pedido;
- Nuvem Fiscal é `SHADOW_READ_ONLY` e o emissor fiscal padrão está desabilitado;
- TEF só tem adapter desabilitado e não homologado;
- billing SaaS usa provider manual/sandbox;
- GPS exibido na entrega é simulação por ETA, não telemetria do motorista;
- o Pix PagSeguro depende de credencial e não representa checkout online do storefront;
- o garçom tem uma fila offline limitada, não um POS totalmente offline;
- impressão ESC/POS/WebSerial existe, mas não há agente local certificado para uma matriz ampla de hardware;
- sem Mapbox, OSRM, Nominatim e ViaCEP mantêm funções geográficas; isso é resiliência, não trânsito ao vivo.

### 4.3A Baseline comercial corrigido pela auditoria Claude

- **Pix no ERP/PDV:** está mais pronto que “falta tela e webhook”. Existem `PaymentCharge`, endpoints, webhook público, QR/copia-e-cola/poll na UI e liquidação idempotente via conta. O que falta é evidence pack com credencial/ambiente de produção, estorno/reconciliação completos e rollout controlado.
- **Pix no storefront:** continua ausente. A cobrança atual exige `billId`; o pedido público nasce antes de uma conta canônica, e os métodos exibidos são intenções para pagamento na retirada/entrega. É necessária uma boundary própria entre ticket público, payment intent e aceite.
- **Provisionamento:** o backend já cria tenant, filial, owner, convite e trial sob superadmin + step-up. A lacuna é o funil público self-service, verificação, antifraude, idempotência de signup e operação assistida/zero-touch.
- **Billing SaaS:** planos, versões, subscriptions, invoices e payments existem, mas o provider é `ManualSandboxBillingProvider`. Não há checkout, cobrança/renovação automática, dunning ou suspensão/reativação reconciliada com gateway.
- **iFood:** a API pode criar conexão quando recebe `READ_ONLY` ou omite modo; portanto “nenhum caminho executável” seria excessivo. A UI está bloqueada e não há materialização de pedido, webhook real ou evidence pack produtivo, razão pela qual o status consolidado é `SCAFFOLD`.

### 4.4 Estado observado em produção

| Sonda | Resultado | Interpretação |
|---|---|---|
| Admin `/` | `200` | aplicação pública responde e tela de login renderiza |
| Admin `/app/overview` | `200` | fallback/rota da aplicação responde |
| API `/api/health` | `200` | processo HTTP vivo |
| API `/api/health/ready` | `200` | Postgres conectado |
| API `/api/health/background-jobs` | `503` | filas não estão operacionalmente prontas |
| DLQ | 71.347 jobs | incidente P0; causa e risco de efeitos perdidos desconhecidos |
| Falhas acumuladas | 71.360 | volume incompatível com claim de saúde plena |
| Workers | quatro ativos | processos existem; isso não resolve o backlog |
| Scheduler lag | zero | agendadores acompanham o relógio, mas jobs falharam |
| Storefront `/` | `200` | cardápio público responde |
| Storefront bundle | contém `pk.*`, não `sk.*` | token público já está incorporado; segredo não foi encontrado |
| ERP bundle | sem token Mapbox | token é obtido em runtime pela API, como esperado |
| Headers do admin | inferiores ao manifesto atual | provável drift de versão/deploy/entrypoint |

O healthcheck do Railway da API verifica readiness de banco, não a saúde operacional das filas. Por isso todos os cartões podem aparecer “Online” ao mesmo tempo em que o endpoint de background jobs está `503`.

---

## 5. O que o Restaurant OS tem e a BeeFood não demonstra publicamente

| Diferencial do Restaurant OS | Evidência no produto | Valor estratégico | Cuidado na comunicação |
|---|---|---|---|
| Pedido canônico omnichannel | canais materializam pedidos, contas, tickets, estoque e entrega sob os mesmos invariantes | reduz divergência entre salão, delivery e parceiros | provar com testes end-to-end por canal |
| Mutações server-authoritative | preço congelado, pagamento, caixa e efeitos são decididos no servidor | reduz fraude e inconsistência de clientes obsoletos | manter lock/re-read em concorrência real |
| Idempotência + inbox/outbox | interceptors, journals, filas e webhooks | torna integrações repetíveis e recuperáveis | DLQ atual mostra que arquitetura sem operação não basta |
| Event store e projeções com suporte de rebuild | domain events, projeções, drift e consistência | base para auditoria e recuperação | só afirmar reconstrução certificada após exercer rebuild e reconciliação em ambiente real |
| Forensics e audit trail | trilha de ações e ferramentas de investigação | confiança operacional e suporte | definir retenção e exportação formal |
| Sinapse governada | evidência, truth guard, outcomes, escada de autonomia e emergency stop | IA operacional explicável | não vender como LLM ativo sem chave/configuração |
| Reservas + fila de espera integradas | módulos e fluxos ativos | cobre jornada de salão além do PDV | validar carga e UX de pico |
| Segurança de plataforma | RBAC, MFA, step-up, impersonação controlada | melhor base B2B/multiunidade | MFA ainda precisa virar gate de produção por perfil |
| Workers separados por criticidade | critical, outbound e analytics | isolamento de falhas e capacidade | estabelecer SLO e backpressure por fila |
| Partner API e webhooks assinados | credenciais, HMAC, replay e scopes | ecossistema extensível | publicar contrato, sandbox e versionamento |
| Boundary de pedido público | ticket anônimo só materializa efeitos após aceite | evita estoque/KDS/caixa antes de validação | preservar ao adicionar pagamento online |
| Fallback geográfico honesto | Mapbox → OSRM/ViaCEP e Nominatim condicionado | continuidade com provedor pago indisponível | Nominatim público só com tráfego/UX compatíveis com a política; preferir contratado/self-hosted em escala |
| Governança SaaS | planos, versões, entitlements, quotas e uso | produto multi-tenant comercializável | provider de cobrança ainda é manual/sandbox |

Esses diferenciais não substituem fiscal, TEF, WhatsApp, apps ou marketplaces. Eles são o alicerce para implementá-los sem criar vários sistemas paralelos.

---

## 6. Matriz completa de paridade competitiva

As capacidades da BeeFood foram verificadas em materiais oficiais, incluindo [site principal](https://beefood.com.br/), [app de garçom](https://beefood.com.br/aplicativo-para-garcom/), [KDS](https://beefood.com.br/monitor-kds/), [fiscal](https://beefood.com.br/emissao-fiscal-para-restaurantes-nfce-e-nfe/), [marketplaces](https://beefood.com.br/sistema-integrado-marketplace-delivery/), [matriz operacional por marketplace](https://ajuda.beefood.com.br/baseconhecimento/funcionalidades-por-marketplace/) e [tempos publicados](https://ajuda.beefood.com.br/baseconhecimento/tempo-por-funcionalidades-automaticas/).

**Leitura correta:** nas tabelas abaixo, o status do Restaurant OS representa evidência no checkout `4fdbbbf5`, não certificação produtiva. A coluna de lacuna indica a maturidade comercial ainda necessária. Um `✅` pode significar equivalência funcional em PWA, por exemplo, sem afirmar app nativo homologado. Nesta análise live, apenas disponibilidade pública/login/readiness/storefront e sondas descritas na seção 4.4 foram verificadas; os 70 fluxos não foram autenticados um a um em produção.

### 6.0 Recorte nominal reproduzível das 35 capacidades das capturas

| # | Capacidade nominal | Status no checkout | Motivo curto |
|---:|---|---|---|
| 1 | WhatsApp com IA | ❌ | Sinapse existe, mas não há canal WhatsApp |
| 2 | App Garçom | ✅ | PWA real com pedido, mesa, checkout e recibo |
| 3 | App Garçom Stone | ❌ | sem Stone/terminal |
| 4 | App Entregador | ❌ | sem identidade, app ou GPS real |
| 5 | PDV/Caixa | ✅ | venda, conta, pagamento, turnos e caixa |
| 6 | Monitor KDS | ✅ | cozinha/bar/passe em realtime com fallback |
| 7 | Emissão Fiscal | 🧪 | composer/espelho; emissão real desabilitada |
| 8 | Financeiro | ⚠️ | caixa/conciliação, sem AP/AR/DRE/banco |
| 9 | Estoque | ✅ | ingredientes, receitas, movimentos, compras |
| 10 | Pagamento online/Pix | ⚠️ | PagSeguro em contas, não checkout online do storefront |
| 11 | Pagamento TEF | 🧪 | interface com adapter desabilitado |
| 12 | Fidelidade/cashback/cupons | ❌ | ausente |
| 13 | Marketing/campanhas | ❌ | ausente |
| 14 | Relatórios avançados | ⚠️ | 13 superfícies; faltam financeiro/CMV/multiunidade |
| 15 | Balança | ❌ | ausente |
| 16 | iFood | 🧪 | adapter read-only e espelho existem, mas a UI envia modo incompatível, não há materialização de `ORDER` e o webhook não implementa a assinatura do provider |
| 17 | 99Food | ❌ | adapter ausente |
| 18 | Keeta | ❌ | adapter ausente |
| 19 | AIQFome | ❌ | adapter ausente |
| 20 | Rappi | ❌ | adapter ausente |
| 21 | Delivery Much | ❌ | adapter ausente |
| 22 | UaiRango | ❌ | adapter ausente |
| 23 | Entrega Fácil iFood | ❌ | adapter ausente |
| 24 | Foody Delivery | ❌ | adapter ausente |
| 25 | Let’s Express | ❌ | adapter ausente |
| 26 | Pick n Go | ❌ | adapter ausente |
| 27 | Agilizone | ❌ | adapter ausente |
| 28 | Machine | ❌ | adapter ausente |
| 29 | Facebook Pixel API | ❌ | ausente |
| 30 | Google Tag Manager | ❌ | ausente |
| 31 | Google Analytics | ❌ | ausente |
| 32 | Google Ads | ❌ | ausente |
| 33 | Repediu | ❌ | ausente |
| 34 | Stone | ❌ | sem adquirente/TEF/terminal homologado |
| 35 | Mercado Pago | ❌ | provider ausente; há PagSeguro/PagBank Pix |

**Resultado deste recorte, e somente deste recorte:** 4 completas, 3 parciais, 3 scaffolds e 25 ausentes. A matriz ampliada abaixo não deve ser somada com essa mesma taxonomia, pois decompõe jornadas e adiciona capacidades fora das capturas.

### 6.1 Canais, salão e produção

| # | Capacidade | BeeFood | Restaurant OS — evidência no checkout | Lacuna exata | Prioridade |
|---:|---|---|---|---|---|
| 1 | Cardápio digital delivery | verificado | ✅ catálogo, modificadores, entrega/retirada, orçamento e rastreio | falta cobrança online e marketing de conversão | S1 candidate |
| 2 | WhatsApp operacional | respostas, status, FAQ e chat | ❌ | canal, inbox, templates, consentimento, handoff e pedido | S1/S2 |
| 3 | WhatsApp com IA | depende de chave OpenAI do restaurante | ❌ como canal; Sinapse existe fora dele | tools transacionais seguras, grounding e handoff | S2 |
| 4 | Campanhas WhatsApp | verificado, dependente de conexão/plano | ❌ | segmentos, templates, opt-out, limite e LGPD | P1 |
| 5 | QR de mesa/comanda | verificado | ❌ no storefront | token assinado de mesa/sessão, carrinho coletivo e fechamento | S1/S2 |
| 6 | App Garçom | Android/iOS | ✅ PWA real | empacotamento, offline ampliado, distribuição e MDM | P1 |
| 7 | Garçom na Stone | verificado/parceiro | ❌ | SDK/dispositivo, pagamento na mesa e homologação | P1 externo |
| 8 | PDV | verificado | ✅ | reforçar offline, periféricos e certificação | S2/full-suite |
| 9 | Caixa e auditoria por operador | verificado | ✅ | consolidar multiunidade e hardening concorrente | S1 quality |
| 10 | KDS multiestação | verificado; atualização publicada ~1 min | ✅ realtime + polling de segurança | matriz de dispositivo, offline local e SLAs | S1 quality |
| 11 | Impressão por setor | serviço/local Windows | ⚠️ ESC/POS, WebSerial e HTML | spooler/agent resiliente, matriz e suporte | S1/S2 |
| 12 | Totem | Windows + Stone/PayGo | ❌ | app kiosk, device enrollment, pagamento, impressora, acessibilidade | P1 |
| 13 | Tablet/microterminal | verificado/gated | ❌ dedicado | modo de dispositivo, pareamento e UX por código/QR | P2 |
| 14 | Pedido agendado | verificado | ❌ | agenda, capacidade, reserva de estoque e promessa | P1 |
| 15 | Avaliação pós-pedido | WhatsApp/e-mail | ❌ | coleta, moderação, consentimento, vínculo ao pedido | P2 |

### 6.2 Entrega e logística

| # | Capacidade | BeeFood | Restaurant OS — evidência no checkout | Lacuna exata | Prioridade |
|---:|---|---|---|---|---|
| 16 | Central de entrega | verificada | ✅ | completar operação móvel e prova real | S1 quality |
| 17 | Área/taxa de entrega | raio/polígono/CEP/bairro | ✅ com provedores/fallbacks | UX/admin, versionamento e testes geográficos | P1 |
| 18 | Roteirização | abre Maps/Waze; otimização própria não comprovada | ⚠️ otimizador e Mapbox/OSRM | benchmark, tráfego live e navegação no app | P1 |
| 19 | App Entregador | Android oficial | ❌ | autenticação, tarefas, offline, navegação e histórico | S2 |
| 20 | GPS real | declarado na política | ❌; posição atual é simulada | telemetria consentida, retenção e rastreio do cliente | S2 |
| 21 | Prova de entrega | conclusão/código em parte do fluxo | ❌ completa | PIN, foto/assinatura opcional, geofence e disputa | P1 |
| 22 | Entrega Fácil iFood | cotação/solicitação/cancelamento | ❌ | adapter, credencial, tracking e reconciliação | P1 externo |
| 23 | Foody | webhook/status/tracking | ❌ | adapter completo | P2 externo |
| 24 | Machine | cotação, abertura, webhook, agrupamento | ❌ | adapter completo | P2 externo |
| 25 | Let’s Express | catálogo comercial | ❌ | discovery contratual/técnico antes de construir | P3 |
| 26 | Pick n Go! | catálogo comercial | ❌ | discovery contratual/técnico antes de construir | P3 |
| 27 | Agilizone | catálogo comercial | ❌ | discovery contratual/técnico antes de construir | P3 |

### 6.3 Pagamentos, fiscal e financeiro

| # | Capacidade | BeeFood | Restaurant OS — evidência no checkout | Lacuna exata | Prioridade |
|---:|---|---|---|---|---|
| 28 | Pix online | confirmado antes de liberar pedido | ⚠️ PagSeguro em contas; não no storefront | checkout online, webhook, expiração, estorno e conciliação | S1 candidate |
| 29 | Cartão online | Mercado Pago/parceiro | ❌ | gateway, tokenização, 3DS/antifraude, chargeback e estorno | S2 |
| 30 | TEF | Stone/AutoTEF/Windows | 🧪 adapter desabilitado | provider real, pinpad, reversão, certificação e suporte | GATED regulated |
| 31 | Pagamento na mesa Stone | verificado/parceiro | ❌ | vínculo conta↔terminal↔transação e retomada | P1 externo |
| 32 | Emissão fiscal | NFC-e, SAT/CFe, MFe e NF-e 55, por estado/plano | 🧪 composer + espelho read-only | emissão, contingência, cancelamento, inutilização, DANFE e homologação | GATED regulated |
| 33 | IBS/CBS | campos e edição documentados | ❌ cobertura completa | motor tributário versionado, migração e validação contábil | GATED regulated |
| 34 | Contas a pagar/receber | verificado | ❌ | títulos, parcelas, competência, centro de custo, banco e baixa | P1 |
| 35 | Caixa/recebimentos | verificado | ✅ | consolidado multiunidade e settlement externo | P1 |
| 36 | Conciliação iFood | verificada | ❌ | agenda de recebíveis, taxas, incentivos e divergências | P1 externo |
| 37 | DRE/fluxo projetado | profundidade pública limitada | ❌ | razão gerencial, competência, CMV, despesas e projeção | P2 |
| 38 | Mercado Pago | cartão online | ❌ | provider e credenciais | P1 externo |

### 6.4 Estoque, produto e hardware

| # | Capacidade | BeeFood | Restaurant OS — evidência no checkout | Lacuna exata | Prioridade |
|---:|---|---|---|---|---|
| 39 | Estoque | verificado | ✅ | maturidade de lote/validade, inventário e multiunidade | P1 |
| 40 | Receita/ficha técnica | verificada parcialmente | ✅ receitas e consumo | rendimento, semielaborados, custo real/teórico e versionamento | P1 |
| 41 | CMV | relatórios/marketing | ⚠️ dados-base existem | razão de custo, variação, desperdício e consolidação | P1 |
| 42 | Compras/recebimento | não é destaque principal | ✅ | workflow de aprovação, três cotações, EDI e fornecedor | P2 |
| 43 | Balança | leitura de etiqueta comprovada | ❌ | perfis de etiqueta, parser, peso/preço, certificação de modelos | P2 |
| 44 | Impressoras/periféricos | ampla dependência local | ⚠️ | agent local assinado e catálogo de compatibilidade | S1/S2 |

### 6.5 Fidelidade, CRM e crescimento

| # | Capacidade | BeeFood | Restaurant OS — evidência no checkout | Lacuna exata | Prioridade |
|---:|---|---|---|---|---|
| 45 | Clientes/CRM básico | verificado | ✅ clientes, histórico, preferências e consentimento | segmentação e ativação | P1 |
| 46 | Cashback | verificado | ❌ | ledger, crédito, expiração, reversão e antifraude | P1 |
| 47 | Pontos/tier | alegação; documentação pública incompleta | ❌ | programa parametrizável e responsabilidade contábil | P2 |
| 48 | Cupons | verificado | ❌ | regras, combinação, orçamento, estorno e antifraude | P1 |
| 49 | Repediu | parceiro com sincronização | ❌ | adapter, consentimento, DPA e exclusão | P2 externo |
| 50 | GTM/Google Analytics | verificado | ❌ | eventos canônicos e consent mode | P1 |
| 51 | Meta Pixel/CAPI | verificado | ❌ | eventos server-side, dedupe, consentimento e hashing | P1 |
| 52 | Google Ads | catálogo; conector nativo não comprovado | ❌ | decidir se é mensuração via GA ou API real | P2 discovery |
| 53 | Campanhas multicanal | WhatsApp comprovado | ❌ | audience builder, orçamento, frequência e atribuição | P2 |

### 6.6 Marketplaces

| # | Marketplace | BeeFood | Restaurant OS — evidência no checkout | Próximo contrato mínimo | Prioridade |
|---:|---|---|---|---|---|
| 54 | iFood | ingestão e vários status; cancelamento/menu assimétricos | 🧪 adapter/espelho read-only sem fluxo operacional canônico | corrigir conexão, assinatura específica, authority policy, materialização/espelho, comandos, mapping e settlement | S1 candidate |
| 55 | 99Food | anunciado; matriz funcional parcial | ❌ | discovery oficial + adapter por capabilities | P1/P2 |
| 56 | Keeta | anunciado/OAuth/mapeamento | ❌ | OAuth, merchant, cardápio e ciclo do pedido | P1/P2 |
| 57 | AIQFome | verificado com credenciais/webhooks | ❌ | onboarding, menu preexistente, webhook e comandos | P2 |
| 58 | Rappi | aceita/pronto/cancela; estados assimétricos | ❌ | capability matrix, comandos e reconciliação | P2 |
| 59 | Delivery Much | vários comandos verificados | ❌ | adapter e homologação | P2 |
| 60 | UaiRango | token e mapping de pagamentos | ❌ | adapter e reconciliação de meios | P3 |
| 61 | Google Food Menu | anunciado | ❌ | escopo técnico e valor comercial a validar | P3 discovery |

### 6.6A Auditoria executável do iFood atual

No `HEAD 4fdbbbf5`, o iFood precisa ser tratado como scaffold de integração, não como pedido integrado parcial:

1. `apps/web/src/lib/integration-ui.js` envia `mode: SHADOW_READ_ONLY`, enquanto `services/api/src/integrations/adapters/ifood.adapter.ts` declara `READ_ONLY`; `assertAdapterMode` rejeita a combinação. A criação pela UI não chega ao fluxo autenticado. Um cliente direto da API poderia enviar o modo correto, mas isso não cria produto operacional.
2. `testConnection()` chama a Merchant API real e exige credencial. Existe código de teste/conexão; não existe evidence pack produtivo anexado a esta auditoria.
3. `integration-sync.service.ts` persiste registros em `IntegrationExternalRecord`, porém o materializador atual trata somente `FISCAL_DOCUMENT`. Um registro `ORDER` do iFood não vira `Order`, `OrderItem`, `KitchenTicket`, `Bill` ou efeitos de estoque.
4. O webhook genérico exige headers e HMAC próprios `x-restaurant-os-*`. O adapter iFood não implementa `handleWebhook`; o adapter fixture que implementa é excluído de produção. A assinatura/event model real do provider precisa de verificador específico.
5. Não há write-back homologado de aceite, preparo, despacho, entrega ou cancelamento, nem settlement operacional.

Correção consolidada dentro de `INT-001/IFD-001`:

- corrigir modo/UI e criar onboarding/credential test real;
- implementar assinatura, headers e normalização específicos do iFood;
- criar `ChannelOrderLink` connection/merchant-scoped;
- aplicar `AuthorityPolicy` antes de materializar ou repetir efeitos;
- materializar idempotentemente somente quando o Restaurant OS for dono do efeito;
- implementar command journal e write-back por capability;
- adicionar mapping de produto/modificador/método/status;
- reconciliar pedidos, comandos, cancelamentos, taxas e repasses;
- provar tudo com merchant piloto, duplicata/reorder/timeout e kill switch.

### 6.7 Relatórios, plataforma e confiança

| # | Capacidade | BeeFood | Restaurant OS — evidência no checkout | Lacuna/ação | Prioridade |
|---:|---|---|---|---|---|
| 62 | Relatórios operacionais | vários relatórios nomeados | ⚠️ 13 superfícies robustas | consolidado multiunidade, exportação e agendamento | P1 |
| 63 | Reservas | não evidenciado nas fontes analisadas | ✅ | fortalecer canal público e integrações | diferencial |
| 64 | Lista de espera | não evidenciada | ✅ | kiosk/QR e previsão | diferencial |
| 65 | Event store/projeções | não evidenciado | ✅ | certificar rebuild, retenção e performance | diferencial/G1 quality |
| 66 | Auditoria forense | auditoria de operador; imutabilidade não evidenciada | ✅ base mais profunda | política formal e exportação | diferencial/P1 |
| 67 | IA com evidência/autonomia | IA de chat via OpenAI; governança equivalente não evidenciada | ✅ Sinapse, fallback determinístico | ativação LLM segura e avaliações | diferencial/P1 |
| 68 | MFA/step-up/RBAC avançado | não evidenciado publicamente | ✅ | enforcement e recovery em produção | diferencial/G1 quality |
| 69 | Partner API/webhooks assinados | API pública/exit não evidenciadas | ✅ | portal, sandbox, SLA e versionamento | diferencial/P1 |
| 70 | SaaS entitlements/quotas | planos comerciais; implementação interna desconhecida | ⚠️ plataforma existe; cobrança manual | provider real, self-service e dunning | P2 |

### 6.8 Nuances importantes do concorrente

- A BeeFood publica polling de aproximadamente 1 minuto para Pix/KDS, 1m30 para delivery/mesas, 1–2 minutos para estoque e até 30–90 minutos para vínculos de marketplace. “Tempo real” não é literal em todos os fluxos.
- “Sem cadastros duplicados” não é literal: o produto precisa existir nos dois lados e pode exigir vínculo manual.
- Marketplaces não têm comandos simétricos; aceitar, preparar, entregar, cancelar e sincronizar menu variam por parceiro.
- A documentação de WhatsApp com IA comprova conversa, mas não comprova publicamente um carrinho transacional completo, idempotente e server-authoritative.
- O app do entregador abre Google Maps/Waze; otimização própria de múltiplas paradas não foi demonstrada.
- Fiscal, TEF, impressão e totem mantêm dependências de Windows, DLLs, hardware, credenciais e contratos.
- A política de privacidade declara localização do entregador; a ficha da Play Store apresenta informações que merecem diligência adicional.

---

## 7. Arquitetura-alvo para obter amplitude sem perder integridade

### 7.1 Regra-mãe e matriz de autoridade

Nenhum canal externo cria uma segunda verdade silenciosa de pedido, preço, estoque, pagamento ou caixa. Todo canal entra por uma camada de adaptação e por uma **Authority Matrix** explícita. “Modelo canônico” não significa automaticamente que o Restaurant OS seja system of record para tudo.

Por tenant, filial, conexão, entidade e capability, registrar:

- `authorityMode`: `CONTROL_PLANE_READ`, `ASSISTED_WRITE` ou `RESTAURANT_OS_SOR`;
- fonte da verdade e quem pode escrever;
- dono de efeitos de estoque, KDS, conta, pagamento e fiscal;
- proveniência, freshness e cursor;
- política de conflito/reconciliação;
- transições permitidas e kill switch.

No modo control plane, o PDV/fiscal externo pode continuar autoritativo, e o Restaurant OS mantém mirror/projeções sem repetir efeitos. No modo full suite, o Restaurant OS assume autoridade apenas para as entidades/capabilities certificadas. Um pedido externo só materializa `Order/Bill/KDS/estoque` quando a matriz atribui esses efeitos ao Restaurant OS.

```text
Canal/Parceiro/Dispositivo
        ↓ webhook, polling ou comando local
Provider Adapter + verificação de assinatura
        ↓ envelope normalizado e idempotente
Integration Inbox / Command Journal
        ↓ validação de tenant, branch, capability e Authority Matrix
Mirror/Projection OU Canonical Order / Bill / Payment / Stock / Delivery
        ↓ eventos transacionais
Outbox → KDS, impressão, fiscal, notificações, analytics e parceiros
        ↓
Reconciliation + audit + DLQ + replay controlado
```

### 7.2 Integration Kernel

Criar um núcleo comum antes do segundo grande parceiro. Entidades sugeridas:

- `ProviderConnection`: tenant, filial, provider, ambiente, estado e referência de segredo;
- `ProviderCapability`: matriz versionada de comandos/eventos suportados;
- `AuthorityPolicy`: fonte da verdade, write authority, efeito permitido e modo por entidade/capability;
- `ProviderEventInbox`: payload assinado, hash, idempotency key, cursor e estado de processamento;
- `ProviderCommandJournal`: comando de saída, tentativa, resposta, retry, compensação e correlação;
- `ExternalEntityMapping`: vínculo connection/merchant-scoped de produto, modificador, método, status e filial;
- `ChannelOrderLink`: vínculo entre conexão/merchant, pedido externo e pedido interno, sem poluir `Order` com unicidade global `provider + externalId`;
- `ProviderSyncCursor`: checkpoint para polling incremental;
- `ReconciliationCase`: divergência esperada/real, severidade, dono e resolução;
- `ProviderRateBudget`: limites e backoff por endpoint;
- `IntegrationKillSwitch`: leitura, escrita ou callback desligáveis separadamente;
- `ProviderCertificationEvidence`: ambiente, caso, evidência, validade e aprovação.

Contratos obrigatórios:

- todo evento de entrada tem assinatura verificada ou origem autenticada;
- todo comando de saída tem idempotency key estável;
- todos os payloads retêm versão de schema e correlação;
- segredos nunca aparecem em payload de job, event store, frontend ou log;
- retry diferencia erro transitório, permanente, autenticação e rate limit;
- DLQ não é um buraco: cada item tem runbook, severidade e política de replay;
- capability ausente falha fechado e aparece na UI, sem simular sucesso;
- reconciliação compara estado interno e externo em janela definida;
- materialização e efeitos downstream são bloqueados quando `AuthorityPolicy` estiver em mirror/read;
- IDs externos são únicos dentro da conexão/merchant correta, não globalmente por provider.

### 7.3 Messaging Kernel

Unificar WhatsApp, push, SMS/e-mail futuro e notificações operacionais em:

- `Conversation`, `Message`, `MessageAttempt`, `Template`, `Consent`, `Subscription`, `Campaign`, `AudienceSnapshot`, `Handoff` e `ChannelOrderDraft`;
- janela de conversa, template aprovado, opt-in/opt-out e finalidade;
- fila por prioridade, rate limit por canal e tenant, quiet hours e frequency cap;
- conteúdo versionado e idioma;
- status sent/delivered/read/failed quando o canal suportar;
- handoff explícito para humano com SLA e dono;
- vínculo da conversa com cliente, pedido e filial sem expor dados além da finalidade.

### 7.4 Device e Edge Kernel

Não acoplar impressora, balança, terminal ou scanner diretamente ao navegador como único caminho. Criar um **Edge Agent** mínimo:

- pareamento por código curto e certificado do dispositivo;
- `Device`, `DeviceCapability`, `DeviceHeartbeat`, `PrintJob`, `PeripheralCommand` e `PeripheralResult`;
- spool local durável, checksum, ack e dedupe;
- atualização assinada, canal stable/canary, rollback e inventário de versão;
- execução com menor privilégio, sem acesso genérico ao sistema;
- portas e destinos allowlisted;
- diagnóstico exportável sem segredo;
- fallback manual claramente sinalizado.

### 7.5 Mobile e offline

Criar um shell compartilhado para Garçom, Entregador e Totem, mas não compartilhar regras incompatíveis:

- device registration e revogação;
- autenticação curta vinculada a usuário/dispositivo;
- store local criptografado quando houver PII;
- client-generated IDs e idempotência server-side;
- fila por tipos de operação permitidos;
- snapshot/version e resolução de conflito por regra de domínio;
- sync incremental, backoff e indicador de último sync;
- remote logout, minimum supported version e force upgrade;
- telemetria de crash, sync e battery/network sem conteúdo sensível.

### 7.6 Segredos e integrações

- Railway sealed variables apenas para segredos de infraestrutura por ambiente;
- cofre/envelope encryption para credenciais por tenant/filial;
- referências de segredo em banco, nunca plaintext;
- rotação com dual-key window quando o parceiro permitir;
- scopes mínimos, tokens distintos por produto/ambiente e data de expiração;
- acesso administrativo auditado e step-up;
- redact por padrão em logs, erros, suporte e filas;
- varredura de segredo no CI e nos bundles;
- runbook de exposição: revogar, rotacionar, buscar uso, invalidar sessões e registrar incidente.

---

## 8. Plano de execução consolidado por ondas

### Visão temporal

| Onda | Janela indicativa | Estado vendável de saída | Condição |
|---|---:|---|---|
| 0. Verdade de produção + relógios externos | semanas 0–4 | baseline saudável/rastreável e providers classificados D0–D5 | hard gate para rollout; contratos podem correr em paralelo |
| 1. Vender e receber | semanas 2–10 | tenant pilotado, Pix reconciliado, e-mail e billing/provisioning controlados | após contenção de P0 |
| 2. Um iFood operacional | semanas 6–18 | um merchant real, authority policy, fluxo e write-back reconciliados | iFood em D3+; nenhum segundo marketplace |
| 3. Canais próprios | semanas 8–22 | WhatsApp/QR/agendamento no domínio canônico | foundations mínimas e consentimento |
| 4. Retenção e growth | semanas 12–26 | loyalty/cupom/RFM/analytics mensuráveis | identidade e event schema |
| 5. Money regulado/fiscal/financeiro | semanas 12–36 | cobertura limitada de full PDV por UF/provider/device | somente após `GATE-SUITE-001` |
| 6. Mobilidade/presencial/logística | semanas 16–34 | entregador/GPS/POD/totem ou Stone em devices reais | offline/edge e privacy gates |
| 7. Amplitude do ecossistema | semanas 20–44 | marketplaces/logística adicionais certificados um a um | iFood estável e error budget saudável |
| 8. Profundidade ERP/BI | semanas 24–48 | CMV/FEFO/produção/multiunidade reconciliáveis | dados e integrações maduros |
| 9. Certificação e GA | semanas 40–60+ | promoção individual para GA com suporte e cobertura publicada | evidence pack por capability |

```mermaid
flowchart LR
    O0["Onda 0: produção e relógios externos"] --> O1["Onda 1: vender e receber"]
    O1 --> O2["Onda 2: um iFood real"]
    O1 --> O3["Onda 3: WhatsApp e QR"]
    O3 --> O4["Onda 4: retenção e growth"]
    O1 --> G["GATE-SUITE-001"]
    G --> O5["Onda 5: fiscal, TEF e financeiro"]
    O2 --> O7["Onda 7: novos parceiros"]
    O3 --> O6["Onda 6: devices e logística"]
    O4 --> O8["Onda 8: ERP e BI"]
    O5 --> O8
    O6 --> O8
    O7 --> O8
    O8 --> O9["Onda 9: GA por capability"]
```

As janelas são hipótese de ordem de grandeza, não compromisso. Pressupõem equipes paralelas, WIP limitado e providers disponíveis. Homologação fiscal, adquirente, marketplace e hardware formam caminho crítico externo; P50/P90 só devem ser publicados depois de decompor capacidade efetiva e readiness D0–D5.

### Gates do programa

| Gate | Evidência obrigatória |
|---|---|
| G0 — Evidência | capability registry reconciliado e contagens reproduzíveis |
| G1 — Produção | incidente encerrado, DLQ classificada/reconciliada, versão, restore e smokes comprovados |
| G2 — Dependência | provider relevante em D3+, contrato/fees/SLA/DPA/capability matrix conhecidos |
| G3 — Vertical | um fluxo real, reversível, reconciliado, observável e suportado |
| G4 — Comercial | retenção, ROI, time-to-value, margem e custo de suporte medidos em amostra definida |
| G5 — Estratégia | ADR e orçamento escolhendo control plane ou Programa B full suite |
| G6 — Regulado | homologação por UF/provider/device, transação/documento real e sign-off |
| G7 — GA | evidence pack, suporte, cobertura e claims comerciais alinhados |

`GATE-SUITE-001` exige G1, G2, G4 e G5. G0 deve avançar continuamente e é obrigatório antes de publicar números de paridade.

### 8.1 Onda 0 — verdade de produção e relógios externos

**Objetivo:** não construir amplitude em cima de uma produção que registrou dezenas de milhares de jobs em dead letter — com idade, criticidade, origem e efeitos ainda por classificar — e cujo artefato publicado não é inequivocamente rastreável ao manifesto atual.

A Onda 0 tem dois trilhos paralelos. `0A` é hard gate para qualquer novo rollout. `0B` é discovery/contratação não invasiva: começa no mesmo dia, mas não autoriza ativar funcionalidade.

#### Trilho 0B — EXT-001, iniciar os relógios externos

| Dependência | Ação inicial | Evidência de saída |
|---|---|---|
| iFood | abrir/confirmar programa Developer, escopo Order, sandbox e merchant piloto | documentação, contato, credencial sandbox e capability matrix |
| Meta/WhatsApp | decidir Cloud API direto ou BSP, iniciar Business Verification e números/templates | conta/contrato, DPA, sandbox e owner |
| Fiscal | selecionar provider, UF/regime/documento e contador; iniciar contrato | sandbox, matriz fiscal e responsável por homologação |
| Certificado A1 | definir emitente piloto, custódia e rotação | certificado de homologação/produção conforme etapa, sem segredo em documento |
| PagBank/Stone/Mercado Pago | definir rail, merchant of record, KYC, fees e ambiente | conta, credencial sandbox/piloto e settlement spec |
| E-mail | selecionar SES/Resend/equivalente, configurar domínio | SPF, DKIM, DMARC, suppression e sandbox |
| Hardware | selecionar dispositivos/OS/modelos realmente usados pelo design partner | inventário físico e disponibilidade para lab |

Readiness externo por parceiro:

- `D0`: desconhecido;
- `D1`: documentação e business case;
- `D2`: conta/contrato solicitados;
- `D3`: sandbox e merchant/device de teste;
- `D4`: credencial de piloto;
- `D5`: produção homologada.

Nenhum épico provider-specific entra em desenvolvimento principal antes de `D3`, salvo spike time-boxed. Espera externa nunca é somada a pessoa-semana de engenharia.

#### P0-A — incidente de DLQ

1. Abrir incidente com severidade, comandante, canal, timeline e congelamento de deploys não relacionados.
2. Fazer snapshots/backup verificável de Postgres e Redis antes de qualquer replay ou limpeza.
3. Exportar inventário da DLQ por:
   - nome da fila e job;
   - tenant e filial;
   - primeiro/último erro;
   - idade;
   - provider/endpoint;
   - quantidade de tentativas;
   - existência de efeitos externos;
   - idempotency/correlation key.
4. Agrupar por assinatura de erro, não por mensagem textual inteira.
5. Identificar se a origem é deploy incompatível, migration, credencial, rate limit, payload antigo, dado inválido, indisponibilidade externa ou bug determinístico.
6. Se um scheduler/provider continua alimentando a falha, desligar **somente** esse produtor via kill switch; manter o restante da plataforma.
7. Não fazer `retry all`. Para cada classe:
   - provar idempotência dos efeitos;
   - corrigir a causa;
   - escolher replay, compensação manual ou descarte justificado;
   - executar amostra pequena;
   - comparar banco, provider externo e audit trail;
   - ampliar em lotes com rate limit e pause automático.
8. Proteger pagamentos, fiscal, estoque e notificações contra duplicação antes de redrive.
9. Criar reconciliação pós-replay por tenant/filial e janela temporal.
10. Encerrar o incidente somente quando:
    - não houver DLQ crítica envelhecida;
    - a taxa de novas falhas estiver abaixo do SLO por pelo menos 24 horas;
    - todas as classes tiverem disposition registrada;
    - perdas/duplicações tiverem sido reconciliadas;
    - o runbook e o alerta tiverem sido testados.

**Importante:** liveness deve responder se o processo está vivo; readiness, se dependências indispensáveis aceitam tráfego; saúde operacional deve bloquear promoção e acionar alerta, mas não causar restart loop automático apenas porque existe backlog em DLQ.

#### P0-B — Mapbox e segredo exposto

- se o token exposto ainda não estiver em uso, revogá-lo imediatamente; se estiver ativo, publicar/validar o substituto antes da revogação;
- cadastrar `MAPBOX_TOKEN` selado no `intelligent-charm`;
- criar tokens `pk.*` separados para ERP e storefront;
- ajustar a Referrer Policy do ERP antes das URL restrictions;
- adicionar validação de prefixo no build do storefront;
- remover a descrição contraditória em `services/api/.env.example`;
- criar teste CI que procura `sk.*` em `dist`, source maps e assets;
- validar Mapbox e fallbacks sem imprimir tokens;
- decidir/implementar `permanent=true` quando dados Mapbox forem persistidos e validar faturamento/licença;
- bloquear autocomplete no Nominatim público e comprovar limite/identificação/atribuição, ou migrar para Nominatim contratado/self-hosted.

#### P0-C — rastreabilidade de deploy e headers

O frontend live não entrega todos os headers definidos no `serve.mjs` atual. O plano de correção é:

- expor `APP_GIT_SHA`, `APP_BUILD_AT` e versão de schema em endpoint autenticado e em `/api/version` sanitizado;
- incorporar o SHA no HTML/bundle e exibi-lo na área de suporte;
- registrar image digest/Nixpacks build e manifest usado no deploy;
- tornar o start command único e versionado;
- criar sonda externa que falha se o HTML for servido por fallback onde deveria existir API;
- comparar automaticamente headers live com policy-as-code;
- exigir `Content-Security-Policy`, `Referrer-Policy`, `X-Content-Type-Options`, frame protection, HSTS onde aplicável e cache correto por tipo de asset;
- validar que `/api/health` no domínio do frontend não seja usado como sonda da API, pois hoje devolve HTML da SPA;
- bloquear promoção se o SHA publicado não for o SHA aprovado.

#### P0-D — certificação do baseline existente

Executar e guardar evidência por commit de:

- instalação bloqueada pelo lockfile e build de API/web/storefront/workers;
- migrations do zero e upgrade sobre cópia anonimizada do schema produtivo;
- testes unitários, integração, contratos e E2E críticos;
- concorrência real de banco nos fluxos de pagamento, fechamento e entrega;
- isolamento negativo tenant/filial;
- rebuild de projeção e comparação de drift;
- backup e restore com RPO/RTO medidos;
- failover/restart de Redis, workers e Kafka;
- carga representativa de abertura, pico e fechamento de turno;
- matriz desktop/mobile, light/dark, `pt-BR`/`en`, Chromium/Firefox/WebKit;
- offline/reconexão em Garçom, KDS e storefront;
- acessibilidade por teclado, leitor e contraste nos fluxos de dinheiro.

#### Saída obrigatória da Onda 0

| Gate | Critério de aceite |
|---|---|
| Filas | endpoint operacional verde; nenhuma DLQ crítica envelhecida; replay auditado |
| Deploy | SHA e digest visíveis e iguais ao release aprovado |
| Segurança | segredo Mapbox rotacionado; nenhum `sk.*` em bundle/log; headers validados |
| Dados | restore exercitado e RPO/RTO registrados |
| Concorrência | testes reais aprovados para pagamentos/fechamento/entrega |
| Produção | smoke autenticado dos fluxos atuais e rollback ensaiado |
| Dependências | providers prioritários classificados D0–D5, owners e próximos passos registrados |
| Go/no-go | dono de produto, engenharia, segurança e operação assinam a evidência |

### 8.2 Onda 1 — vender, receber e criar as fundações mínimas

**Estado vendável de saída:** um novo tenant consegue ser provisionado com segurança, concluir onboarding assistido, realizar o primeiro pedido, receber via rail pilotado, estornar/reconciliar e entrar em cobrança SaaS controlada. Não é zero-touch obrigatório no primeiro dia.

#### Épico MAIL-001 — e-mail transacional

- domínio separado/adequado, SPF, DKIM e DMARC;
- templates versionados de convite, verificação, recuperação, trial, invoice e alertas críticos;
- suppression/bounce/complaint, rate limit e observabilidade;
- nenhum dado sensível desnecessário no assunto/corpo;
- provider adapter e saída/revogação;
- sandbox e inbox de teste.

#### Épico ONB-SELF-001 — funil de aquisição e provisionamento

O backend de provisionamento já cria tenant, filial, owner, convite e trial sob superadmin. Construir em três passos:

1. **Lead assistido:** CTA, qualificação, SLA humano, consentimento e atribuição.
2. **Trial provisionado:** verificação de e-mail, tenant idempotente, quotas/entitlements, antiabuso, onboarding e limpeza/expiração.
3. **Paid self-service:** payment method, subscription, invoice, dunning, grace period, suspensão/reativação, cancelamento e exportação.

Instrumentar `visita → lead → cadastro → filial → catálogo → primeiro pedido → primeiro fechamento → ativação → pago → retenção/churn`. “Cadastre-se grátis” do concorrente não prova provisioning zero-touch; medir antes de automatizar suporte e risco.

#### Épico BILL-001 — billing SaaS real

Separar billing da assinatura SaaS de pagamentos dos pedidos do restaurante. Substituir `ManualSandboxBillingProvider` por adapter real com:

- checkout/payment method e KYC aplicável;
- subscription, renewal, invoice e payment journal;
- webhook assinado, idempotência e reconciliação;
- trial, cupom comercial, grace period e dunning;
- suspensão/reativação server-authoritative sem apagar dados;
- proration/upgrade/downgrade e cancelamento;
- invoice/nota de serviço da assinatura tratada separadamente do fiscal do restaurante;
- export/exit e operação manual de contingência.

#### Épico PAY-PIX-0 — fechar o ciclo Pix existente

No ERP já existem tela, webhook e liquidação idempotente. O vertical deve:

- obter credencial piloto/produção e criar evidence pack real;
- tratar charge paga no provider e presa internamente;
- implementar estorno/reembolso suportado e reconciliação;
- provar timeout, callback perdido, duplicate/reorder e fechamento concorrente;
- criar Payment Intent do storefront sem exigir `billId` prematuramente;
- definir política `pré-pago / pagamento na entrega / autorização`;
- impedir preparo antes da confirmação quando a política for pré-paga.

#### Quick-win lane — sem confundir atalho com integração

- `og:image` e metadados de compartilhamento do storefront;
- ação `wa.me` com mensagem pré-preenchida para operador, claramente rotulada como ação manual;
- consentimento e schema analítico básico antes de tags de advertising;
- medir adoção/conversão; não assumir ganho percentual sem experimento.

Esses itens só entram se não retirarem capacidade do P0 ou do vertical escolhido.

#### Épico INT-001 — Integration Kernel

**Escopo:** entidades e contratos da seção 7.2; SDK de adapter; ingestão webhook/polling; command journal; reconciliação; rate limit; kill switches; portal interno de conexão.

**API/serviços:**

- `POST /integration-webhooks/:provider/:connectionId` com raw body e assinatura;
- `POST /provider-connections`, rotate, pause, resume e test;
- `GET /provider-connections/:id/capabilities`;
- `POST /integration-commands/:id/retry` protegido por step-up e justificativa;
- `GET /reconciliation-cases` e workflow de resolução;
- worker separado por provider/capability, nunca um consumidor genérico sem limites.

**UI:** wizard de credencial, status, última sincronização, capabilities, erros redigidos, mapeamentos pendentes e ação de desconectar/revogar.

**Aceite:** adapter de referência fake cobre happy path, duplicata, reorder, 401, 429, 5xx, timeout, schema novo, poison message, replay e compensação; nenhum caso cria pedido duplicado.

#### Épico SEC-001 — cofre de credenciais por tenant

**Escopo:** envelope encryption/KMS equivalente, secret references, versão, rotação, acesso privilegiado, expiração, auditoria e redaction.

**Aceite:** banco e backups não contêm segredo legível; logs/jobs/eventos não contêm segredo; rotação sem downtime testada; acesso exige step-up; bundle scan passa.

#### Épico EDGE-001 — agente local

**Primeira capacidade:** impressão durável. Depois scanner, balança, customer display e TEF.

**Entidades:** `EdgeDevice`, `DeviceCertificate`, `DeviceCapability`, `PrintQueue`, `PrintAttempt`, `PeripheralProfile`, `AgentRelease`.

**Aceite:** imprimir uma vez apesar de reconnect/retry; sobreviver a reinício e queda de internet; ack com checksum; revogar dispositivo; atualização canary e rollback; diagnóstico sem PII/segredo.

#### Épico OFF-001 — sync/offline compartilhado

**Escopo:** client IDs, schema de operações permitidas, snapshot versionado, sync incremental, conflitos e telemetria.

**Não permitido offline na primeira versão:** confirmação final de pagamento eletrônico, emissão fiscal, fechamento definitivo com estado obsoleto ou desconto acima de alçada. Esses fluxos exigem conexão ou autorização/limite específico.

**Aceite:** 30 minutos offline, reconexão com duplicatas/reorder e duas edições concorrentes; resultado determinístico; usuário vê pendência/conflito; servidor mantém autoridade.

#### Épico QA-PLATFORM-001 — sandbox e contract harness

- servidor fake por provider com cenários programáveis;
- golden payloads versionados;
- consumer/provider contract tests;
- relógio controlável para expiração e agendamento;
- fault injection para latência, perda, duplicata e rate limit;
- ambiente de certificação isolado por tenant;
- evidence pack gerado automaticamente por release.

#### Saída obrigatória da Onda 1

- nenhum segundo adapter copia retry, segredo, mapeamento, auditoria ou reconciliação;
- um tenant piloto é provisionado de forma idempotente e auditada;
- o Pix do ERP possui prova real e o storefront possui payment intent seguro ou permanece explicitamente desligado;
- cobrança SaaS está em sandbox/piloto reconciliado, sem misturar ledger do restaurante;
- e-mail possui autenticação de domínio e suppression;
- o próximo vertical `S1` foi escolhido com hipótese comercial, design partner e WIP explícito.

### 8.3 Onda 2 — Integration Kernel e um iFood operacional

O iFood é o adapter de referência recomendado se atingir readiness externo `D3`. Caso isso não aconteça, o mesmo kernel é provado com um provider real disponível, sem inventar fixture como evidência de produção.

#### Vertical IFD-001 — sequência obrigatória

1. corrigir a UI `SHADOW_READ_ONLY` × adapter `READ_ONLY` e cobrir criação/teste;
2. configurar conexão/merchant e `AuthorityPolicy`;
3. implementar assinatura/eventos reais ou polling contratualmente correto;
4. criar `ChannelOrderLink` e mappings por conexão;
5. decidir mirror versus materialização por capability;
6. quando materializar, criar `Order/OrderItem/KitchenTicket/Bill` idempotentemente e apenas os efeitos atribuídos ao Restaurant OS;
7. command journal de aceite, preparo, despacho, entrega e cancelamento suportados;
8. disponibilidade/cardápio somente se a API oferecer e após o ciclo de pedidos estabilizar;
9. settlement, taxas, incentivos e reconciliation cases;
10. painel de saúde, lag, mapeamentos, divergências e kill switches.

**Estado vendável de saída:** um merchant real envia um pedido que chega ao modo de autoridade configurado, percorre o fluxo operacional permitido, recebe write-back verdadeiro e reconcilia sem duplicação. Nenhum segundo marketplace entra antes de 30 dias de piloto estável ou janela equivalente aprovada pelo error budget.

### 8.4 Onda 3 — canais próprios: WhatsApp, QR e agendamento

#### Épico CHA-WA-001 — WhatsApp oficial

**Decisão:** usar WhatsApp Business Platform/Cloud API ou BSP homologado; não construir operação crítica sobre automação frágil de WhatsApp Web.

**Modelo:** `Conversation`, `Message`, `Template`, `Consent`, `Handoff`, `ChannelIdentity`, `MessageAttempt`, `ChannelOrderDraft` e `Campaign`.

**Fluxos v1:**

1. receber e verificar webhook;
2. identificar filial por número;
3. responder horário, endereço, taxa, status e link do cardápio;
4. notificar aceite, preparo, saída e entrega via template aprovado;
5. permitir handoff para atendente e retornar ao bot somente explicitamente;
6. registrar opt-out imediatamente em todos os envios promocionais;
7. correlacionar pedido e conversa sem duplicar cliente indevidamente.

**IA v2:**

- grounding somente em cardápio, modificadores, estoque, horários, áreas e política vigentes;
- tools fechadas: buscar catálogo, cotar endereço, montar rascunho, validar modificadores, consultar pedido e gerar link de checkout;
- a IA nunca define preço, confirma pagamento ou materializa pedido por texto livre;
- confirmação explícita do resumo antes de criar o ticket público;
- handoff em baixa confiança, pedido fora da política, alergia sensível, conflito, insulto ou repetição;
- proteção contra prompt injection em mensagem, produto e conteúdo externo;
- budget/token/custo por tenant, rate limit e emergency stop;
- avaliação offline e online: task success, groundedness, preço correto, tool misuse, handoff adequado, reclamação e custo.

**LGPD:** finalidade, opt-in, template, retenção, exportação/exclusão, DPA com provider e trilha de consentimento.

**Aceite:** suite adversarial; zero pedido/preço inventado; zero duplicata em webhook repetido; opt-out interrompe campanhas; atendente assume em menos do SLA; desligar IA mantém respostas determinísticas e handoff.

#### Épico CHA-QR-001 — QR de mesa/comanda

**Segurança:** QR contém referência opaca assinada e curta, nunca ID incremental puro. O servidor valida tenant, filial, mesa, sessão, expiração, rotação e estado.

**Fluxos:** abrir/join de sessão, carrinho coletivo, participantes, pedido, acompanhamento, chamar garçom, pedir conta e dividir intenção de pagamento. Materialização respeita permissões e estado da mesa.

**Antifraude/abuso:** anti-replay, rate limit, geofence opcional, sessão rotacionada ao fechar mesa, item/price re-read no servidor, proteção contra enumeração e ação de invalidar QR.

**Aceite:** QR antigo não reabre sessão; duas pessoas pedem sem sobrescrever; preço/estoque mudado gera confirmação; fechamento concorrente não perde pagamento; chamada aparece realtime no painel.

#### Épico CHA-CHECKOUT-001 — pagamento online no storefront

Separar `PaymentIntent`, `ProviderPayment`, `PaymentAttempt`, `PaymentWebhook`, `Refund` e `Settlement` do ticket público. O pedido só segue a política configurada: pré-pago, pagamento na entrega ou autorização.

**Pix v1:** QR/copia-e-cola, expiração, webhook assinado, polling apenas de segurança, cancelamento, refund quando suportado e reconciliação.

**Cartão v2:** hosted fields/checkout tokenizado, 3DS quando aplicável, nenhum PAN/CVV no backend, antifraude transparente, chargeback e refund parcial/total.

**Aceite:** refresh/retry não duplica cobrança; webhook antes/depois da resposta converge; pagamento expirado não libera preparo; valor vem do servidor; chargeback aparece na reconciliação; PII/PCI não vaza.

#### Épico CHA-SCH-001 — pedidos agendados

**Modelo:** `ScheduledOrder`, janela, capacidade, cutoff, timezone, lead time, estoque policy e estado de confirmação.

**Regras:** DST/timezone, feriado, indisponibilidade futura, limite por slot, revalidação de preço/estoque, lembrete, pagamento, cancelamento e transferência de janela.

**Aceite:** não sobrecarregar KDS antecipadamente; materializar no momento correto; interrupção do scheduler não perde pedido; mudança de cardápio gera tratamento explícito.

#### Saída obrigatória da Onda 3

WhatsApp e QR geram o mesmo pedido canônico ou mirror autorizado, respeitam preço/estoque do servidor quando o Restaurant OS for SOR, têm consentimento/handoff e operam sob flags independentes. IA transacional permanece desligada até os adversarial tests.

### 8.5 Onda 4 — retenção e crescimento mensurável

Pré-requisitos: identidade única de cliente por tenant, consent ledger, event schema/dedupe e vínculo confiável pedido↔cliente. Incluir RFM, VIP, inativos, aniversariantes e preços promocionais/happy hour com vigência; cada hipótese usa holdout ou baseline e budget explícito.

#### Épico GROW-LOY-001 — cashback e cupons v1

**Loyalty ledger imutável:** crédito, débito, expiração, reserva, liberação, reversão e ajuste administrativo com motivo/alçada.

**Cupons:** regra versionada, vigência, canal, filial, cliente, primeira compra, mínimo, limite global/individual, produtos, stacking e budget.

**Antifraude:** telefone/e-mail/device/payment/customer linkage proporcional, rate limit, velocity, reversão em cancelamento e investigação sem bloquear injustamente.

**Aceite:** soma do ledger reconcilia; cancelamento/reembolso reverte benefício; concorrência não gasta saldo duas vezes; regra aplicada é preservada no pedido; expiração é auditável.

#### Épico GROW-FBK-001 — avaliações

- trigger pós-entrega/fechamento;
- consentimento e canal permitido;
- nota/comentário vinculados ao pedido;
- moderação, direito de resposta e não retaliação;
- alerta operacional para baixa nota;
- relatório por filial/canal/produto sem expor indevidamente o cliente.

#### Saída obrigatória da Onda 4

Retenção e aquisição passam a ser mensuráveis por coorte/canal, com reversão financeira correta, consentimento/opt-out, dedupe de eventos e nenhuma campanha sem suppression/frequency cap.

### 8.6 Onda 5 — money regulado, fiscal e financeiro

Esta onda pertence ao Programa B e só entra no grande build após `GATE-SUITE-001`; discovery/contratos continuam desde a Onda 0. Os quatro trilhos compartilham razão, reconciliação e auditoria, mas não devem compartilhar lifecycle de forma improvisada.

#### Épico PAY-001 — Payments Core 2.0

**Modelo canônico:**

- `PaymentIntent`: intenção e valor server-authoritative;
- `PaymentAuthorization`: autorização externa;
- `PaymentCapture`: captura;
- `PaymentRefund`: estorno parcial/total;
- `PaymentDispute`: chargeback/disputa;
- `PaymentSettlement`: recebível e liquidação;
- `PaymentAllocation`: vínculo a conta/pedido/filial/caixa;
- `ProviderLedgerEntry`: evento financeiro externo imutável;
- `ReconciliationCase`: divergência.

**Invariantes:**

- valor total é recalculado e congelado no servidor;
- callbacks repetidos são idempotentes;
- status externos não podem regredir sem uma transição explícita de disputa/estorno;
- conta só fecha após soma confirmada de allocations;
- pagamento não confirmado nunca vira confirmado por UI otimista;
- fechamento concorrente usa lock order `Bill → Table → Order` e re-read;
- cada evento externo é correlacionado e auditado.

**Aceite:** testes concorrentes reais; webhook reorder/duplicate; timeout após captura; resposta perdida; refund parcial; fechamento simultâneo; settlement divergente; provider indisponível; nenhuma dupla cobrança/baixa.

#### Épico PAY-PIX-001 — PagSeguro/PagBank em produção

- obter credenciais de produção e processo de rotação;
- validar assinatura/consulta independente do callback;
- configurar expiração, cancelamento e política de preparo;
- integrar storefront, mesa e delivery;
- journal e reconciliação diária;
- runbook de callback perdido, crédito não identificado e refund;
- piloto com limites de valor e filial única.

**Gate de produção:** transações reais de baixo valor, refund, indisponibilidade, reconciliação D+1 e evidência de suporte do provider.

#### Épico PAY-CARD-001 — cartão online

Selecionar provider por cobertura, split, tokenização, 3DS, antifraude, chargeback, Pix, SLA, custo e portabilidade. Mercado Pago é necessário para paridade nominal, mas a arquitetura não deve tornar o domínio dependente dele.

**Segurança/PCI:** hosted fields ou hosted checkout; backend recebe token, nunca PAN/CVV; CSP específica; inventory de scripts; SAQ correspondente; secret rotation e webhook signing.

**Aceite:** autorização/captura, recusa, challenge 3DS, timeout, retry, refund parcial/total, chargeback, settlement, fraude simulada e troca de provider por adapter.

Antes de integrar dispositivos, separar quatro rails: `Pix/cartão online`, `terminal externo reconciliado`, `smart POS Android` e `TEF Windows`. Decidir por rail quem é merchant of record, quem faz KYC, quem responde por fraude/chargeback, quem liquida e quem suporta o dispositivo.

#### Épico PAY-TEF-001 — TEF e pagamento na mesa

**Discovery obrigatório:** Stone/SiTef/PayGo ou providers prioritários, SDK, Windows/Android, pinpads, protocolo, certificação, suporte e responsabilidade de atualização.

**Fluxos:** iniciar pelo backend, reservar terminal, exibir valor imutável, confirmar no dispositivo, correlacionar NSU/autorização, desfazer em falha, imprimir comprovante, retomar após queda e reconciliar.

**Edge:** o agente local não recebe liberdade genérica; executa comandos tipados e assinados, com timeout e dedupe.

**Aceite:** certificação do adquirente; venda, débito/crédito, cancelamento, queda de rede, terminal ocupado, resposta perdida, NSU duplicado, fechamento de caixa e retomada. Sem certificado, manter `UNVERIFIED` e feature flag off.

#### Épico FISC-001 — Fiscal Core e Nuvem Fiscal write

**Escopo funcional:**

- configuração fiscal por empresa/filial;
- certificado digital A1 ou mecanismo exigido, custódia lacrada, rotação e alerta de expiração;
- regime, CRT/CSOSN/CST/CFOP/NCM/CEST e regras por produto/operação;
- sequência/série e idempotência;
- NFC-e e NF-e 55 conforme rollout;
- autorização, rejeição, contingência, cancelamento, inutilização e consulta;
- DANFE/QR, armazenamento XML e manifestação de status;
- evento de correção quando aplicável;
- exportação XML/contábil/SPED quando aplicável, validada pelo contador;
- IBS/CBS versionados por data de vigência;
- SAT/CFe/MFe somente onde houver obrigação/caso comercial e estratégia de hardware aprovada.

**Arquitetura:** `FiscalDocument`, `FiscalAttempt`, `FiscalAuthorization`, `FiscalEvent`, `FiscalNumberLease`, `CertificateRef`, `TaxRuleVersion` e `FiscalReconciliationCase`. O pedido não deve guardar apenas um JSON “fiscal”; deve referenciar o documento e seus eventos.

**Contingência:** modo e limite por UF, regime, documento, provider e legislação vigente; numeração reservada; reenvio idempotente; UI clara de pendência; alerta; proibição de apagar/reutilizar número. Não generalizar EPEC/FS-DA/SVC entre documentos.

**Homologação:** contador e especialista fiscal assinam matriz por UF/regime/cenário. Testar venda, desconto, acréscimo, frete, cancelamento, devolução, produto monofásico, serviço quando aplicável e rejeições reais de homologação.

**Gate:** nenhum claim de “emissão fiscal” enquanto provider estiver `SHADOW_READ_ONLY`; disponibilizar gradualmente por UF/regime e publicar cobertura explícita.

#### Épico FIN-001 — contas a pagar e receber

**Modelo:** `FinancialAccount`, `ChartAccount`, `CostCenter`, `Payable`, `Receivable`, `Installment`, `FinancialDocument`, `BankAccount`, `FinancialPosting`, `Settlement` e `FinancialPeriod`.

**Fluxos:** competência/vencimento, parcelamento, recorrência, aprovação, baixa parcial, juros/desconto, fornecedor/cliente, fiado/conta corporativa, anexos, conciliação com caixa/adquirente e estorno.

**Separação:** caixa operacional não é razão financeira. Movimentos geram postings reconciliáveis; não editar histórico liquidado silenciosamente.

**Aceite:** partidas balanceadas na razão gerencial; fechamento/reabertura de período por alçada; pagamentos parciais; settlement líquido de taxas; cancelamento preserva audit trail; consolidação por filial/empresa.

#### Épico FIN-002 — DRE, fluxo projetado e conciliação

- DRE gerencial por competência e caixa;
- CMV real/teórico e variação;
- margem de contribuição por produto/canal;
- taxas de marketplace/adquirente/logística;
- projeção de contas, recebíveis e caixa;
- settlement iFood e demais providers;
- conciliação de recebíveis de cartão com MDR, líquido, prazo e divergência;
- exportação CSV/XLSX/contábil com versionamento;
- drill-down até documento/pedido/lançamento;
- fechamento mensal e justificativa de ajuste.

#### Saída obrigatória da Onda 5

Rollout separado por rail e por filial. Cada provider deve ter evidence pack de sandbox e produção, runbook, contatos, limites, reconciliação e kill switch. Fiscal entra por UF/regime, não nacionalmente em um único deploy.

### 8.7 Onda 6 — mobilidade, presencial e logística real

#### Épico DEL-MOB-001 — Entregador PWA/nativo

**Fluxos:** login/device registration, disponibilidade, ofertas/tarefas, aceitar/recusar, coletar, navegar, chegar, entregar, retornar, cobrar em dinheiro, histórico e suporte.

**Modelo:** `CourierIdentity`, `CourierDevice`, `CourierShift`, `DeliveryAssignment`, `CourierLocation`, `DeliveryProof`, `CashCollection` e `CourierIncident`.

**Offline:** cache apenas da tarefa ativa e dados mínimos; eventos com timestamp/client ID; mapa/navegação podem delegar ao app do sistema; entrega offline fica pendente até sync e recebe validação.

**Segurança:** motorista vê apenas entregas atribuídas; contato mascarado quando possível; device revogável; screenshot/log sem dados excessivos; root/jailbreak como sinal de risco, não única decisão.

#### Épico DEL-GPS-001 — telemetria e rastreio do cliente

- localização somente durante turno/entrega ativa;
- indicador claro e consentimento do entregador;
- frequência adaptativa por estado/bateria;
- buffer offline e dedupe;
- retenção curta de pontos brutos e agregação posterior;
- acesso auditado;
- link de rastreio opaco, expirável e limitado a uma entrega;
- suavização/precisão e aviso de estimativa;
- DPA, RIPD quando aplicável e política pública consistente com lojas.

**Aceite:** revogar link; motorista fora da tarefa não transmite; cliente nunca vê outras entregas; spoof/anomalia gera flag; queda de rede não apaga sequência; retenção elimina dados conforme política.

#### Épico DEL-POD-001 — prova de entrega

PIN como padrão; foto/assinatura apenas quando necessário e com política de privacidade; geofence como sinal, não verdade absoluta. Registrar horário, precisão, device e exceção. Criar fluxo de disputa, reentrega, recusa e devolução.

#### Épico DEL-DISPATCH-001 — despacho e otimização

- capacidade, zona, veículo, SLA, caixa a receber e prioridade;
- batching e múltiplas paradas com limites operacionais;
- recomputar ETA sem mover promessa silenciosamente;
- intervenção manual auditada;
- benchmark Mapbox/OSRM e fallback;
- métricas de distância, atraso, ociosidade e custo;
- simulação histórica antes de auto-dispatch.

#### Épico DEL-PARTNER-001 — logística sob demanda

Começar por Entrega Fácil iFood ou parceiro de maior tração. Adapter mínimo: cotar, solicitar, cancelar, obter motorista/status/tracking, webhook e settlement. Tratar disponibilidade geográfica, contrato, saldo, agrupamento, agendamento e cancelamento final.

**Aceite:** nunca criar duas corridas por timeout; cotação expira; cancelamento interno/externo reconcilia; cobrança e status aparecem; fallback para frota própria/manual; kill switch independente.

#### Épico APP-WAITER-001 — garçom distribuível

- preservar a PWA atual como fonte funcional;
- login por PIN/troca rápida com sessão, alçada e audit trail;
- push e deep link para mesa/tarefa;
- ampliar offline apenas por operações allowlisted;
- empacotamento Android/iOS somente após decidir necessidade de background/device APIs;
- minimum version, remote logout e crash/sync telemetry;
- Stone/smart POS como rail separado e homologado, não “só empacotar o app”.

#### Épico KIOSK-001 — totem e tablet

- reutilizar catálogo, modificadores, QR/session e Payment Intent canônicos;
- device enrollment, kiosk lock, heartbeat e remote config;
- fila offline restrita, retomada de carrinho e limpeza entre clientes;
- Pix/cartão/terminal sob provider certificado;
- impressão/retirada/senha e acessibilidade física/digital;
- privacy reset, timeout e antifraude;
- matriz de OS/hardware e suporte.

#### Saída obrigatória da Onda 6

Entregador, garçom/totem escolhido e primeiro parceiro logístico operam em dispositivos reais, rede degradada e lab definido; localização, dinheiro, offline e updates possuem runbooks e kill switches.

### 8.8 Onda 7 — amplitude de marketplaces e parceiros

#### Estratégia de ordem

1. estabilizar o **iFood** da Onda 2 e fechar gaps de catálogo/settlement;
2. **Keeta ou 99Food**, conforme volume contratado, readiness D3+ e acesso real à API;
3. **AIQFome, Rappi e Delivery Much**, priorizados por base de clientes;
4. **UaiRango e Google Food Menu**, somente após discovery e business case.

Não desenvolver sete adapters simultaneamente. Cada parceiro deve estabilizar o framework e financiar o seguinte.

#### Contrato de referência IFD-001 — executado na Onda 2

**Etapas:**

1. onboarding/OAuth/merchant e renovação de token;
2. webhooks/event polling com cursor e dedupe;
3. mapping connection/merchant-scoped de produto, complementos, métodos e status;
4. mirror ou materialização conforme `AuthorityPolicy`, sem duplicar efeitos do PDV externo;
5. aceite/rejeição conforme API;
6. em preparo, pronto, despacho e entregue;
7. cancelamento solicitado/aceito/negado conforme capability;
8. entrega própria vs iFood;
9. taxas, incentivos e settlement;
10. reconciliação periódica;
11. operação degradada e reprocessamento;
12. homologação e observabilidade por merchant.

**UI:** conexão, merchants, saúde, cursor, mapping queue, pedidos divergentes, comandos pendentes e painel de reconciliação. Ações não suportadas pelo iFood ficam desabilitadas com explicação.

**Aceite:** duplicata/reorder; evento faltante; pedido alterado/cancelado; item sem mapping; credencial expirada; rate limit; provider fora; ação feita no portal parceiro; settlement divergente; nenhum pedido duplicado ou estado falsamente confirmado.

#### Épico MKT-CATALOG-001 — catálogo e mapping

- catálogo interno continua fonte canônica apenas quando o provider suportar publicação;
- capability indica read/write/menu sync por provider;
- mapping assistido por SKU/GTIN/nome, nunca autoaceito abaixo de confiança;
- versão e vigência de preço/modificador;
- fila de conflito e preview de impacto;
- SLA explícito e métricas de atraso;
- rollback de publicação;
- não prometer “sem cadastro duplicado” quando a API do parceiro exigir cadastro próprio.

#### Template para cada adapter posterior

| Gate | Pergunta obrigatória |
|---|---|
| Comercial | existe contrato, SLA, sandbox e contato de escalonamento? |
| Segurança | OAuth/secret, scopes, rotação, assinatura e IP policy estão definidos? |
| Pedidos | quais comandos e transições são realmente suportados? |
| Catálogo | existe leitura, escrita, mapping ou nenhuma sincronização? |
| Pagamento | quem captura, liquida, estorna e responde por chargeback? |
| Logística | própria/partner, tracking e cancelamento? |
| Reconciliação | existe endpoint/export de verdade externa? |
| Limites | rate limit, latência, polling e janelas? |
| Operação degradada | o que o restaurante faz quando o adapter para? |
| Saída | como revogar credencial, exportar mappings e desconectar sem perder pedidos? |

#### Saída obrigatória da Onda 7

O painel deve mostrar uma matriz real por provider. Não ocultar assimetria sob um botão genérico. Marketing só lista um marketplace após homologação, piloto, runbook e suporte treinado.

### 8.9 Onda 8 — profundidade ERP, hardware, BI e enablement de growth

Os épicos de eventos/GA/Meta abaixo podem ser puxados para a Onda 4 assim que identidade, consentimento e event schema estiverem prontos; permanecem agrupados aqui por ownership de plataforma/dados, não por obrigação cronológica.

#### Épico INV-001 — estoque/CMV avançado

- unidades e conversões versionadas;
- rendimento, perda técnica e fator de cocção;
- receita intermediária/semielaborado;
- consumo por modificador e substituição;
- lote, validade e FEFO quando necessário;
- transferências e trânsito entre filiais;
- inventário cíclico/geral com dupla contagem;
- entrada assistida de XML de compra com validação/mapping, sem confiar cegamente no documento;
- curva ABC e política de contagem/reposição;
- ordem de produção, apontamento de rendimento e consumo;
- custo médio/último/standard definidos;
- consumo real vs teórico e análise de variação;
- reposição, lead time e sugestão de compra;
- reserva de estoque apenas onde operacionalmente justificável;
- trilha de ajuste e alçadas;
- fechamento de período de custo.

**Aceite:** nenhuma unidade ambígua; mudanças de receita não reescrevem custo histórico; pedido/cancelamento/perda/transferência reconciliam; inventário concorrente não apaga movimentos.

#### Épico HW-SCALE-001 — balança

Começar por leitura de etiqueta configurável, que é o escopo publicamente comprovado da BeeFood. Criar perfis por fabricante/formato, parser com checksum, unidade/peso/preço/PLU e validação server-side. Depois avaliar serial/HID direta.

**Aceite:** etiquetas válidas/invalidas, casas decimais, arredondamento legal, produto não mapeado, preço divergente, scanner repetido e matriz de modelos certificada.

#### Épico EDGE-PRINT-002 — impressão certificada

- perfis por estação/documento;
- roteamento por item/setor;
- spool durável local/remoto;
- cópia/reimpressão auditada;
- template versionado;
- papel/acento/corte/gaveta;
- redundância e failover manual;
- testes físicos por modelo/OS/conexão;
- kit de diagnóstico e suporte remoto controlado.

#### Épico GROW-EVENT-001 — eventos de conversão

Criar schema canônico: `view_item`, `add_to_cart`, `begin_checkout`, `add_payment_info`, `purchase`, `refund`, `coupon_applied`, `loyalty_earned`, `order_accepted`, `order_delivered`.

Cada evento tem `event_id` para dedupe, tenant/filial/canal, consent state, moeda, valor server-authoritative e itens minimizados. Browser e server events convergem sem contar compra duas vezes.

#### Épico GROW-GTM-001 — GA4/GTM e Consent Mode

- configuração por tenant e domínio;
- allowlist de destinos/eventos; não permitir script arbitrário sem governança;
- consentimento antes de storage/ads quando exigido;
- preview/test mode;
- debug sem PII;
- eventos de compra vindos do servidor como fonte de valor;
- documentação de atribuição e limites.

#### Épico GROW-META-001 — Meta Pixel/CAPI

- Pixel ID/token como secret reference;
- browser + server dedupe por `event_id`;
- hashing normalizado apenas sob base legal;
- opt-out/consent;
- test events e diagnostics;
- retry e rate limit;
- remoção/revogação da integração.

#### Épico GROW-CAMP-001 — campanhas

- audience builder por comportamento/consentimento;
- snapshot imutável da audiência;
- template aprovado e finalidade;
- orçamento, frequência, quiet hours e supressão;
- holdout/experimento;
- métricas entregues, lidas, conversão incremental, reclamação e opt-out;
- pause automático por qualidade;
- integração Repediu apenas com DPA, minimização e delete/export.

#### Épico BI-001 — multiunidade, relatórios e exportação

- seletor de unidade com escopo RBAC;
- consolidado e comparativo normalizado por timezone/moeda;
- drill-down filial→turno→documento→pedido;
- relatórios de canal/marketplace, settlement, fiscal, loyalty, campanha, comissão, CMV e entrega;
- exportação CSV/XLSX e jobs agendados;
- snapshots de fechamento para números que não devem mudar retroativamente;
- freshness/linha do tempo visível;
- semantic layer para evitar métricas conflitantes;
- limites e paginação para não derrubar produção.

### 8.10 Onda 9 — certificação, suporte e disponibilidade geral

#### Trilho REL — confiabilidade

- SLOs por jornada, não só por serviço;
- error budget e política de freeze;
- capacidade com 2× pico esperado e teste de soak;
- chaos controlado para Redis, worker, Kafka, banco read-only e provider externo;
- backups, PITR, restore trimestral e RPO/RTO publicados internamente;
- disaster recovery regional conforme necessidade comercial;
- runbooks acionáveis e game days.

#### Trilho SEC/LGPD

- threat model por canal/dispositivo/provider;
- MFA obrigatório para admin, financeiro, fiscal e superadmin;
- recuperação de conta resistente a takeover;
- DPA/suboperadores, registro de tratamento, retenção e delete/export;
- pentest autenticado e externo;
- dependency/container/secret scanning;
- incident response com mesa de crise e comunicação;
- least privilege de infraestrutura e separação prod/staging;
- trilha de acesso a PII e segredos;
- segurança mobile/edge e assinatura de update.

#### Trilho QA/certificação

- device lab: desktop, tablets, celulares, terminais, impressoras, scanners e balanças suportados;
- browser lab: Chromium, Firefox e WebKit/Safari onde suportado;
- rede: 2G/3G, alta latência, packet loss, captive portal, offline/reconnect;
- pagamentos: matriz provider/método/falha/refund/settlement;
- fiscal: matriz UF/regime/documento/rejeição/contingência;
- marketplace: contract + sandbox + produção controlada;
- acessibilidade WCAG nos fluxos públicos e operacionais prioritários;
- localização, moeda, timezone e horário de verão;
- upgrade/rollback de banco, app, edge e mobile.

#### Trilho Customer Operations

- onboarding por perfil de restaurante;
- importação/migração com relatório de divergência;
- treinamento de dono, gerente, caixa, garçom, cozinha e entregador;
- central de ajuda versionada pela versão do produto;
- suporte L1/L2/L3, severidades, horários e escalonamento de parceiro;
- status page e comunicação de incidente;
- diagnóstico remoto com consentimento;
- playbook de abertura, pico, fechamento, contingência fiscal e falha de internet;
- plano de saída/exportação de dados.

#### Gate de GA

Disponibilidade geral não é “todas as flags ligadas”. Cada capacidade entra na matriz `UNAVAILABLE → INTERNAL → SANDBOX → PILOT → CERTIFIED → GA`. O estado é por país, UF, provider, dispositivo, plano e filial quando necessário.

---

## 9. Backlog mestre priorizado

Estimativas abaixo são faixas de **pessoa-semana de engenharia**, não datas. `EXT-001` é a exceção: usa owner-time e lead externo. Nenhuma faixa inclui espera de contrato/homologação; todas devem ser recalibradas após discovery técnico e capability registry.

| ID | Entrega | Faixa | Dependências | Gate principal |
|---|---|---:|---|---|
| OPS-001 | conter e resolver DLQ | 2–6 | acesso produtivo, backups | DLQ crítica zerada/reconciliada |
| AUD-REG-001 | registry/crosswalk 35→70→atômico | 2–5 | planos/fontes/SHA | totais reproduzíveis e confidence explícita |
| EXT-001 | readiness/contratos externos | owner-time + lead externo | providers e jurídico | D3 antes de build específico |
| REL-001 | SHA/digest/versão live | 1–2 | manifests/deploy | release rastreável |
| SEC-001 | rotação Mapbox + policy/referrer | 1–2 | deploy MaWall/API/storefront | nenhum segredo exposto; mapas 200 |
| REL-002 | sonda externa de headers/rotas | 1–2 | REL-001 | drift bloqueia promoção |
| QA-001 | baseline acceptance pack | 4–8 | ambiente de teste | build/migration/E2E/restore aprovados |
| MAIL-001 | e-mail transacional | 2–4 | provider/DNS | SPF/DKIM/DMARC e suppression |
| ONB-SELF-001 | lead→trial→paid provisioning | 6–12 | MAIL, tenants, antifraude | tenant idempotente e trial pilotado |
| BILL-001 | cobrança SaaS real | 8–14 | commercial module/provider | subscription/dunning/reconcile |
| QUICK-001 | `og:image` + `wa.me` manual | 1–3 | consent/copy | mensuração sem claim de integração |
| INT-001 | Integration Kernel | 8–14 | schema, workers | adapter fake passa fault matrix |
| SEC-002 | secret vault tenant-aware | 5–10 | KMS/infra | plaintext ausente e rotação testada |
| QA-002 | provider contract harness | 4–7 | INT-001 | duplicata/reorder/429/5xx cobertos |
| OFF-001 | offline/sync SDK | 8–14 | autenticação/device | 30 min offline + reconexão determinística |
| EDGE-001 | edge agent e enrollment | 10–18 | PKI/update channel | spool/ack/update/rollback aprovados |
| PRINT-001 | impressão resiliente | 6–12 | EDGE-001 | matriz física mínima certificada |
| WA-001 | inbox WhatsApp + status | 8–14 | INT-001, SEC-002, Meta/BSP | webhooks/templates/handoff em piloto |
| WA-002 | IA com tools seguras | 8–14 | WA-001, Sinapse/evals | zero preço/pedido inventado nos gates |
| WA-003 | campanhas/consentimento | 6–10 | WA-001, loyalty/events | opt-out/frequency/quality gates |
| QR-001 | QR de mesa/comanda | 8–14 | storefront, sessions | anti-replay e concorrência aprovados |
| CHK-001 | Pix online storefront | 6–10 | PAY Core/PagSeguro | pagamento confirmado antes do preparo |
| CHK-002 | cartão online | 8–14 | provider/PCI | 3DS/refund/chargeback/settlement |
| SCH-001 | pedido agendado | 5–9 | scheduler/capacidade | materialização sem perda/duplicata |
| LOY-001 | loyalty ledger/cashback | 8–14 | customer/payments | concorrência/reversão/expiração |
| CUP-001 | motor de cupons | 6–10 | LOY-001 ou policy engine | budget/stacking/antifraude |
| FBK-001 | avaliação pós-pedido | 3–6 | messaging/consent | vínculo, moderação e alertas |
| PAY-001 | Payments Core 2.0 | 10–18 | baseline concorrente | ledger e reconciliation aprovados |
| PIX-001 | PagSeguro produção | 4–8 | PAY-001, contrato | real charge/refund/D+1 |
| CARD-001 | provider cartão | 8–14 | PAY-001, PCI/contrato | certificação e settlement |
| TEF-001 | TEF Stone/SiTef/PayGo | 12–24 | EDGE-001, contrato/hardware | homologação física |
| FISC-001 | Fiscal Core | 12–20 | especialista fiscal | engine/versionamento/contingência |
| FISC-002 | Nuvem Fiscal emissão | 10–18 | FISC-001, contrato | UF/regime pilotado e homologado |
| FISC-003 | IBS/CBS | 6–12 | FISC-001, contador | casos de vigência aprovados |
| FIN-001 | AP/AR e razão gerencial | 12–20 | PAY/Fiscal models | períodos/postings balanceados |
| FIN-002 | DRE/fluxo/settlement | 8–14 | FIN-001, inventory | drill-down e fechamento |
| DRV-001 | app entregador | 12–20 | OFF-001, mobile release | tarefa real end-to-end |
| GPS-001 | telemetria/rastreio | 8–14 | DRV-001, LGPD | privacidade, retenção, link seguro |
| POD-001 | prova de entrega | 4–8 | DRV-001 | PIN/exceções/disputa |
| DSP-001 | dispatch/otimização | 8–14 | GPS/delivery data | simulação + canary manual |
| LOG-001 | primeiro parceiro logístico | 8–14 | INT-001, contrato | cotação→settlement reconciliado |
| IFD-001 | iFood bidirecional | 12–22 | INT-001, acesso API | homologação por merchant |
| CAT-001 | mapping/publicação catálogo | 8–14 | INT/IFD | conflito/rollback/capabilities |
| MKT-002 | segundo marketplace | 8–16 | IFD estável | evidence pack completo |
| MKT-003 | terceiro/quarto marketplace | 16–28 | framework maduro | rollout individual |
| INV-001 | estoque/CMV avançado | 12–22 | dados/migração | real×teórico reconciliável |
| SCALE-001 | leitura de etiqueta | 5–9 | EDGE/scanner | modelos certificados |
| ANA-001 | event schema/analytics | 6–10 | consent/payment | dedupe browser/server |
| GA-001 | GTM/GA4 | 4–7 | ANA-001 | consent e compra correta |
| META-001 | Pixel/CAPI | 5–9 | ANA-001, secret vault | dedupe/test events/opt-out |
| CRM-001 | audience/campaigns | 8–14 | messaging/loyalty | incrementalidade e suppression |
| BI-001 | multiunidade/semantic layer | 12–20 | finance/inventory | métricas fecham com fontes |
| CERT-001 | device/browser/network lab | contínuo | hardware | matriz publicada |
| SEC-003 | pentest/LGPD/IR | 6–12 + recorrente | features pilotadas | achados críticos encerrados |
| OPS-002 | suporte/status/runbooks | 6–10 + recorrente | produto/pilotos | operação L1/L2/L3 exercitada |

### 9.1 Ordem dentro do portfólio

**Não negociáveis agora:** OPS-001, AUD-REG-001, REL-001/002, SEC-001 e QA-001. EXT-001 corre em paralelo e não autoriza deploy.

**Primeiro estado vendável:** MAIL-001, provisioning assistido de ONB-SELF-001, billing sandbox/piloto, PIX-001/CHK-001 e apenas as fundações necessárias. O restaurante entra, vende, recebe, estorna e reconcilia.

**Primeiro vertical de ecossistema:** INT-001 + SEC-002 + IFD-001 com um merchant real se iFood estiver D3+. Não executar WhatsApp, QR e segundo marketplace como pacote simultâneo.

**Programa regulado:** CARD/PAY, FISC-001/002 e TEF-001 somente após `GATE-SUITE-001`. Nunca esconder dependências de homologação sob estimativa apenas de código.

**Primeiro pacote de retenção:** LOY-001, CUP-001, FBK-001, ANA-001, GA-001 e META-001.

**Primeiro pacote logístico:** DRV-001, GPS-001, POD-001 e LOG-001.

---

## 10. Critérios de aceite por jornada e SLOs

Os números iniciais abaixo são metas de projeto; devem ser calibrados com tráfego real e error budgets. O ponto principal é medir a jornada completa.

| Jornada | SLI | Meta inicial | Bloqueia release se |
|---|---|---:|---|
| Criar pedido interno | sucesso confirmado | ≥ 99,95% | erro funcional/regressão ou duplicata |
| Webhook de canal | ingestão sem perda | ≥ 99,95% em 5 min | evento crítico não reconciliado |
| Pedido→KDS | latência p95 | ≤ 2 s interno | p95 acima do budget no canary |
| Ação KDS | ack p95 | ≤ 1 s interno | ação some ou duplica |
| Impressão | entregue/ack p95 | ≤ 10 s online | job crítico órfão/duplicado |
| Pagamento confirmado | convergência p95 | conforme rail; Pix ≤ 60 s | valor/status divergente |
| Fechamento de conta | consistência | 100% | soma, caixa ou receipt divergente |
| Fiscal | autorização p95 | provider/SEFAZ-dependent | perda de numeração ou status falso |
| Marketplace | materialização p95 | ≤ 30 s se API permitir | pedido perdido/duplicado |
| Entrega | atualização GPS p95 | ≤ 15 s em rede saudável | cliente vê outro pedido ou stale sem aviso |
| Relatórios operacionais | freshness | ≤ 1 min ou rotulada | número sem timestamp/definição |
| DLQ crítica | aged count | 0 além da janela | qualquer item de dinheiro/fiscal/pedido envelhecido |
| Readiness | disponibilidade mensal | ≥ 99,9% inicial | dependência obrigatória indisponível |
| Tenant isolation | violações | zero | qualquer leak é stop-ship |

### 10.1 Métricas por integração

- webhook received/verified/duplicate/rejected;
- command queued/sent/acknowledged/failed/compensated;
- lag de cursor e idade do evento mais antigo;
- mapping pendente e taxa de erro por entidade;
- 401/403/429/5xx por provider e conexão;
- refresh de token e dias até expiração;
- reconciliation mismatch por severidade;
- DLQ por classe e idade;
- custo por pedido/mensagem/rota/transação;
- kill switch state e tempo em degradação.

### 10.2 Alertas acionáveis

Todo alerta deve indicar impacto, runbook, dashboard, última mudança e owner. Exemplos:

- nenhum evento recebido de merchant ativo em janela anormal;
- aumento de duplicatas ou divergência de settlement;
- token expirando/refresh falhando;
- fila crítica envelhecida;
- impressão sem heartbeat em filial aberta;
- fiscal em contingência acima do limite;
- pagamento confirmado externamente e pendente internamente;
- GPS transmitindo fora de turno;
- campanha com reclamação/opt-out acima do limite;
- versão mobile/edge abaixo do mínimo.

---

## 11. Estratégia de rollout e rollback

### 11.1 Unidade de rollout

Feature flag deve permitir selecionar:

- ambiente;
- plano/entitlement;
- tenant;
- filial;
- usuário/perfil;
- provider/merchant;
- dispositivo/versão;
- percentual canary;
- read-only/write;
- capability específica.

### 11.2 Sequência padrão

1. desenvolvimento com provider fake;
2. contract tests e sandbox;
3. dogfood interno;
4. shadow read-only;
5. pilot write com uma filial e limites baixos;
6. canary de 5–10%;
7. expansão por coorte;
8. certified;
9. GA regional/plano;
10. revisão pós-rollout.

### 11.3 Rollback seguro

Rollback de código não pode apagar conhecimento de comandos externos já enviados. Cada feature precisa definir:

- se desligar bloqueia novas entradas, novas saídas ou ambas;
- como drenar comandos em voo;
- como reconciliar callbacks que chegam após desligamento;
- compatibilidade de schema N/N-1;
- reversibilidade de migration;
- fallback operacional do restaurante;
- responsável pela decisão;
- evidência de que nenhum pagamento/fiscal/pedido ficou órfão.

### 11.4 Operação degradada por domínio

| Falha | Comportamento degradado esperado |
|---|---|
| Mapbox | ViaCEP/OSRM e Nominatim contratado/self-hosted; endpoint público somente dentro da política, sem autocomplete, sem prometer trânsito live |
| WhatsApp | inbox humano/link do cardápio; IA desligada |
| Marketplace | preservar eventos, mostrar atraso, usar portal parceiro conforme runbook |
| Pagamento online | oferecer método alternativo; nunca marcar pago |
| TEF | pagamento externo/manual com reconciliação e alçada |
| Fiscal | contingência legal configurada; fila visível; numeração preservada |
| Impressão | re-rotear estação ou imprimir manualmente com dedupe |
| GPS | status manual/ETA rotulada; não simular localização como real |
| Analytics/marketing | perder enriquecimento, nunca bloquear pedido |

---

## 12. Segurança, privacidade e compliance por design

### 12.1 Classificação de dados

| Classe | Exemplos | Controle mínimo |
|---|---|---|
| segredo | tokens, certificados, private keys | cofre, envelope encryption, rotação, acesso step-up |
| financeiro | transação, settlement, caixa | imutabilidade, segregação, reconciliação e retenção |
| fiscal | XML, certificado, numeração | proteção legal, backup, trilha e acesso limitado |
| PII cliente | nome, telefone, endereço | finalidade, minimização, retenção, export/delete |
| localização | pontos do entregador | coleta ativa limitada, retenção curta, link expirável |
| marketing | consentimento, audiência, atribuição | consent ledger, suppression, DPA e opt-out |
| operacional | pedido, estoque, KDS | tenant/branch isolation e audit |

### 12.2 Threat models prioritários

- QR trocado sobre a mesa ou reutilizado após fechamento;
- webhook forjado/repetido/reordenado;
- prompt injection fazendo IA chamar ferramenta indevida;
- atendente ou entregador acessando outra filial/entrega;
- `sk.*` publicado em bundle/source map;
- edge agent usado como execução remota genérica;
- terminal confirma transação diferente do valor da conta;
- callback falso marca Pix como pago;
- fiscal reutiliza número ou perde documento em rollback;
- cupom/cashback gasto concorrentemente;
- campanha enviada após opt-out;
- link de tracking enumera pedidos;
- mapping de marketplace associa produto/alérgeno errado;
- exportação ou relatório cruza tenants.

### 12.3 Gates automáticos

- SAST, dependency, container e IaC scanning;
- secret scan em git, CI, bundles, source maps e imagens;
- schema validation estrita e fuzz de webhooks;
- negative authorization tests gerados para tenant/branch/role;
- policy tests para CSP/CORS/referrer/cookies;
- SBOM e provenance do build;
- migration lint e teste N/N-1;
- privacy lint de eventos analytics;
- LLM evals/tool-policy em cada mudança de prompt/modelo;
- assinatura/verificação de app/edge artifacts.

---

## 13. Organização, responsabilidade e capacidade

### 13.1 Estrutura recomendada

| Célula | Composição aproximada | Escopo |
|---|---:|---|
| Plataforma/Confiabilidade | 2 backend/platform, 1 SRE/security parcial | kernels, infra, jobs, secrets, observabilidade, release |
| Operação & Canais | 2 full-stack, 1 frontend/mobile, 1 QA | WhatsApp, QR, garçom, KDS, storefront, loyalty |
| Money & Compliance | 2 backend, 1 full-stack, fiscal/contador parcial, 1 QA | payments, TEF, fiscal, financeiro |
| Delivery & Ecossistema | 2 backend/integration, 1 mobile, 1 QA | app entregador, logística, marketplaces |
| Produto/Design/Data | PM, designer, data/analytics compartilhados | discovery, UX, métricas, rollout e documentação |

Antes de `GATE-SUITE-001`, Money & Compliance atua em discovery, contratos e vertical Pix; não abre simultaneamente fiscal+TEF+financeiro. Após o gate, ela vira núcleo de um **Programa B separado**, com liderança, orçamento, QA/certificação e suporte próprios. Plataforma/Sinapse não pode ser drenada para homologação fiscal/hardware.

WIP máximo recomendado: um vertical de aquisição/receita, um adapter real e um trilho regulado apenas após o gate. Um mesmo profissional pode cobrir mais de uma função no início, mas não se deve planejar três caminhos críticos externos como se uma única pessoa pudesse homologá-los simultaneamente.

### 13.2 Donos explícitos

Cada épico possui:

- Product Owner: outcome, scope e piloto;
- Engineering Owner: arquitetura e entrega;
- Operational Owner: runbook, suporte e incidentes;
- Security/Privacy Approver: threat model, dados e segredo;
- External Certification Owner: provider, contrato e evidence pack;
- Data Owner: definição de métrica/reconciliação.

### 13.3 Cadência

- daily de incidente apenas enquanto P0 aberto;
- revisão semanal de programa por dependências e risco, não só story points;
- architecture decision record para provider/modelo de domínio;
- demo quinzenal com cenário real e falha induzida;
- readiness review antes de cada mudança de estado da capability;
- pós-incidente sem culpa e com ações rastreadas;
- revisão mensal do roadmap pelo valor observado, contratos disponíveis e error budget.

---

## 14. Registro de riscos

| Risco | Prob. | Impacto | Mitigação | Gatilho/indicador |
|---|---|---|---|---|
| DLQ oculta perda ou duplicação de efeitos | alta agora | crítico | incidente, classificação, idempotência, replay controlado | aged critical jobs > 0 |
| Authority Matrix incorreta duplica KDS/estoque/conta/fiscal | média/alta | crítico | policy por conexão/capability, shadow e reconciliação | mesmo efeito em dois SORs |
| Números de paridade não reproduzíveis orientam prioridade falsa | presente | alto | AUD-REG-001 e crosswalk | total sem linhas/evidência/SHA |
| Certificação fiscal/TEF atrasa | alta | alto | discovery/contrato cedo, rollout por UF/provider | sandbox/API/hardware indisponível |
| Adapters multiplicam lógica divergente | alta | alto | Integration Kernel antes do segundo adapter | cópia de retry/secret/mapping |
| Offline cria dupla verdade | média | crítico | operação allowlist, client IDs, servidor autoritativo | conflito/duplicata em reconnect |
| IA inventa preço/pedido | média | crítico | tools fechadas, confirmation, evals, handoff | tool misuse/groundedness baixa |
| Segredo vaza em bundle/log | média | crítico | vault, prefix gate, scans, redaction | secret scan ou tráfego cliente |
| QR permite fraude de mesa | média | alto | token assinado/rotativo, anti-replay | sessão fora da mesa/fechada |
| GPS viola privacidade | média | alto | somente entrega ativa, retenção e consentimento | pontos fora de turno |
| Marketplace diverge do portal | alta | alto | capability matrix e reconciliação | mismatch acima do SLO |
| Hardware aumenta suporte | alta | alto | matriz limitada, edge telemetry e lab | modelo não certificado em produção |
| Escopo “tudo” impede entrega | alta | alto | ondas, gates, outcome e prioridades | muitas frentes sem piloto |
| Control plane e full PDV disputam a mesma equipe | alta sem gate | crítico | programas separados e GATE-SUITE-001 | WIP simultâneo fiscal+Sinapse+adapters |
| Self-service amplia suporte antes da prontidão | média | alto | lead assistido→trial→paid em etapas | tenants abandonados/incidentes/onboarding alto |
| Marketing promete scaffold | média | alto | capability registry público e aprovação | claim sem status CERTIFIED/GA |
| Billing SaaS permanece manual | média | médio | provider real e reconciliation | invoice/entitlement divergente |
| Multiunidade cruza dados | baixa/média | crítico | testes negativos e scopes fortes | qualquer leak = stop-ship |
| Dependência de parceiro gera lock-in | alta | médio/alto | adapters, export, contrato e exit plan | API/preço/termos mudam |
| Drift de deploy invalida evidência | presente | alto | SHA/digest/headers probes | live ≠ release aprovado |

---

## 15. Plano das primeiras 72 horas e dos quatro primeiros sprints

### Primeiras 0–4 horas

- declarar incidente de background jobs;
- pausar deploys e replays não essenciais;
- registrar os valores/horários das sondas;
- confirmar owners e acesso;
- obter backup/snapshot;
- se o token Mapbox exposto não estiver em uso, revogá-lo; se estiver, preparar/publicar o substituto antes da revogação;
- criar novo token dedicado de servidor com escopos mínimos e tokens públicos separados, sem ainda aplicar restriction incompatível com `no-referrer`;
- decidir se os geocodes persistidos usarão `permanent=true` e bloquear uso incompatível do Nominatim público.

### 4–24 horas

- agrupar a DLQ por fila/job/erro/idade/tenant;
- identificar top classes e produtor ativo;
- aplicar kill switch cirúrgico se necessário;
- confirmar idempotência antes de qualquer amostra;
- levantar SHA/digest/start command live;
- corrigir a Referrer Policy e o gate de token em uma branch própria;
- criar checklist de smoke atual;
- escolher owners dos kernels;
- abrir/confirmar discovery, contratos e readiness D0–D5 de Meta, iFood, PagSeguro/adquirente, fiscal, A1, e-mail e hardware piloto.

### 24–72 horas

- corrigir a primeira causa raiz da DLQ;
- executar redrive canary e reconciliar efeitos;
- publicar versão/headers/referrer corrigidos com rollback pronto;
- aplicar URL restrictions nos `pk.*` somente após validar Referer;
- concluir mapa de classes restantes da DLQ;
- escrever ADR do Integration Kernel e schema inicial;
- criar `AUD-REG-001` e o crosswalk 35→70→controles atômicos;
- transformar somente itens reconciliados em backlog/board;
- escolher **um** vertical S1, uma hipótese e um design partner; registrar alternativas, não executá-las em paralelo;
- marcar go/no-go da Onda 1 apenas se a contenção estiver comprovada.

### Sprint 1 — verdade operacional

- OPS-001 containment/root cause principal;
- REL-001 versão/digest;
- SEC-001 Mapbox/referrer/build gate;
- sonda de headers/rotas;
- baseline de migrations/build/smokes;
- contratos e ADR do Integration Kernel;
- reuniões técnicas/comerciais e readiness D0–D5 dos providers;
- schema do capability registry e Authority Matrix.

**Demo:** release identificado, mapas funcionando com tokens corretos, dashboard de classes da DLQ e replay canary auditado.

### Sprint 2 — vender/receber e fundação mínima

- evidence pack do Pix ERP e desenho do Payment Intent do storefront;
- e-mail transacional e lead/trial provisionado em sandbox;
- billing SaaS provider spike, separado do ledger do restaurante;
- secret references, idempotência, callbacks e reconciliação mínimos;
- entidades base do Integration Kernel, Authority Matrix e contract harness;
- feature flags por provider/capability.

**Demo:** tenant pilotado, cobrança sandbox/real controlada, callback duplicado converge, segredo rotaciona e divergência vira reconciliation case.

### Sprint 3 — um único vertical S1

- padrão recomendado: iFood real se D3+, corrigindo conexão, authority, mapping e primeiro pedido/mirror;
- alternativa se iFood estiver bloqueado: storefront + Pix + status manual/`wa.me`, sem chamar isso de integração WhatsApp;
- nenhum terceiro vertical em execução;
- negative tenant tests, observabilidade, kill switch e reconciliação.

**Demo:** uma jornada completa do vertical escolhido, uma falha induzida, replay/compensação e reconciliação; nenhuma tela isolada sem backend real.

### Sprint 4 — piloto controlado

- endurecer o vertical slice;
- onboarding e painel de saúde;
- runbook/suporte;
- consentimento/opt-out se WhatsApp;
- settlement/reconciliation se pagamento;
- mobile/network/browser matrix;
- rollout em uma filial com kill switch.

**Demo:** pedido real/controlado, evidência de performance e falha/recuperação; decisão formal de expandir, corrigir ou parar.

---

## 16. Definition of Done rigorosa

Uma capacidade só está “feita” quando todos os itens aplicáveis estão satisfeitos:

### Produto

- outcome e usuários definidos;
- happy path e exceções desenhados;
- permissões, estados vazios, erro, loading, offline e acessibilidade;
- textos não prometem capability indisponível;
- documentação e treinamento atualizados.

### Domínio e dados

- invariantes e state machine documentados;
- tenant/branch em todas as chaves/queries necessárias;
- idempotência e concorrência reais testadas;
- migration forward e rollback/compatibilidade planejados;
- retenção, export e delete definidos;
- reconciliação com fonte externa.

### Integração

- contrato/sandbox/produção;
- assinatura/OAuth/scopes/rotação;
- 429/5xx/timeout/duplicate/reorder/schema drift;
- mapping/capability matrix;
- kill switch/read-only/degraded mode;
- runbook e contato do provider;
- evidence pack de homologação.

### Segurança e privacidade

- threat model atualizado;
- segredo em cofre e logs redigidos;
- autorização negativa automatizada;
- base legal/consentimento/DPA/retention;
- dependências e artifacts escaneados;
- achados críticos/altos resolvidos ou formalmente aceitos.

### Qualidade

- unit/integration/contract/E2E;
- concorrência e fault injection;
- browser/device/network matrix aplicável;
- performance/soak;
- acessibilidade;
- rollback exercitado.

### Operação

- logs, métricas, traces e correlação;
- SLO, alertas e dashboard;
- suporte treinado e runbook testado;
- feature flag e rollout plan;
- canary/piloto observado;
- post-release verification e owner.

### Comercial

- plano/entitlement/preço/custo externo;
- cobertura regional e requisitos publicados;
- termos, SLA, DPA e suboperadores;
- claim de marketing aprovado no mesmo status real da capability;
- processo de desativação e exportação.

---

## 17. Métricas de resultado do programa

### Aquisição e canal próprio

- conversão visita→carrinho→checkout→pedido aceito;
- share de pedidos próprios vs marketplace;
- custo por pedido por canal;
- taxa de abandono por etapa;
- entrega de mensagens, handoff e opt-out;
- receita incremental de campanha com holdout.

### Operação

- pedidos perdidos/duplicados: zero;
- latência pedido→KDS/impressora;
- tempo de aceite/preparo/expedição;
- atraso e SLA por canal;
- taxa de intervenção manual;
- downtime por dispositivo/provider;
- DLQ por idade e severidade.

### Dinheiro e fiscal

- divergência pagamento/conta/caixa;
- chargeback/refund;
- settlement mismatch e tempo de resolução;
- rejeição fiscal, contingência e documento pendente;
- CMV real vs teórico;
- fechamento no prazo.

### Retenção

- frequência, recência, ticket e cohort retention;
- emissão/uso/expiração/reversão de cashback;
- uplift e custo de cupom;
- nota/feedback e recovery;
- churn de restaurantes e tempo para valor.

### Plataforma

- change failure rate, MTTR e deploy frequency;
- error budget por jornada;
- tempo para integrar um novo provider;
- % de adapters usando kernel sem exceção;
- versão de edge/mobile suportada;
- incidentes de segurança/privacidade e tempo de remediação.

---

## 18. Decisões que precisam ser tomadas cedo

1. Quais estados/UFs são mercado inicial para limitar o escopo fiscal?
2. Qual adquirente/TEF tem contratos e hardware já disponíveis nos primeiros clientes?
3. Meta Cloud API direto ou BSP, e quem assume onboarding/suporte de número/template?
4. Qual marketplace tem acesso de homologação e volume que justifica ser o segundo após iFood?
5. PWA empacotada ou app nativo para Garçom/Entregador; quais recursos exigem background GPS e loja?
6. Edge Agent Windows apenas no início ou também Linux/Android?
7. Qual modelo de cobrança: por filial, caixa, canal, pedido, device ou add-on?
8. Qual filial é design partner de cada trilho e aceita testes de contingência?
9. Quais relatórios são legais/financeiros e precisam snapshot, versus operacionais e reconstruíveis?
10. Qual prazo de retenção para mensagens, localização, imagens de entrega, fiscal e audit trail?

Essas decisões não bloqueiam a Onda 0 nem o kernel, mas alteram homologação, arquitetura móvel, suporte e custo.

---

## 19. Fontes oficiais do concorrente e de infraestrutura

### BeeFood

- [Página principal e portfólio](https://beefood.com.br/)
- [Cardápio digital delivery](https://beefood.com.br/cardapio-digital-delivery/)
- [QR e solução presencial](https://beefood.com.br/solucao-para-salao-presencial-qr-code/)
- [App para garçom](https://beefood.com.br/aplicativo-para-garcom/)
- [KDS](https://beefood.com.br/monitor-kds/)
- [Emissão fiscal](https://beefood.com.br/emissao-fiscal-para-restaurantes-nfce-e-nfe/)
- [Gestão/relatórios](https://beefood.com.br/sistema-de-gestao/)
- [Marketplaces](https://beefood.com.br/sistema-integrado-marketplace-delivery/)
- [WhatsApp com IA](https://ajuda.beefood.com.br/baseconhecimento/como-configurar-a-inteligencia-artificial-do-chatgpt-no-whatsapp-do-seu-restaurante/)
- [BeeBot](https://ajuda.beefood.com.br/baseconhecimento/beebot-configuracao-de-resposta-automatica/)
- [Tempos das automações](https://ajuda.beefood.com.br/baseconhecimento/tempo-por-funcionalidades-automaticas/)
- [Matriz de funcionalidades por marketplace](https://ajuda.beefood.com.br/baseconhecimento/funcionalidades-por-marketplace/)
- [Vínculo manual de marketplace](https://ajuda.beefood.com.br/baseconhecimento/beefood-windows-vinculo-marketplace/)
- [App do entregador](https://ajuda.beefood.com.br/baseconhecimento/beefood-aplicativo-para-entregadores/)
- [Fiscal por estado](https://ajuda.beefood.com.br/baseconhecimento/mapa-fiscal-beefood-quais-sao-os-tipos-de-emissao-fiscal-em-cada-estado/)
- [Contas a pagar/receber](https://ajuda.beefood.com.br/baseconhecimento/beeaplicativo-contas-pagar-e-receber/)
- [Cashback](https://ajuda.beefood.com.br/baseconhecimento/cashback-configuracoes/)
- [Avaliações](https://ajuda.beefood.com.br/baseconhecimento/avaliacoes-feedback-dos-clientes/)
- [GTM/Google Analytics](https://ajuda.beefood.com.br/baseconhecimento/como-criar-um-google-tag-manager-e-google-analytics-para-seu-cardapio-digital/)
- [Meta Pixel/API de Conversões](https://ajuda3.beefood.com.br/facebook-pixel-api-de-converses)
- [Balança](https://ajuda.beefood.com.br/baseconhecimento/balanca/)
- [TEF Stone](https://ajuda.beefood.com.br/baseconhecimento/tef-stone-manual-de-configuracao/)
- [Política de privacidade](https://changelog.beetech.com.br/politica-privacidade)

### Mapbox

- [Tokens e scopes](https://docs.mapbox.com/accounts/guides/tokens/)
- [Uso seguro de tokens](https://docs.mapbox.com/help/dive-deeper/how-to-use-mapbox-securely/)
- [Static Images API](https://docs.mapbox.com/api/maps/static-images/)
- [Geocoding v6 e armazenamento](https://docs.mapbox.com/api/search/geocoding-v6/)
- [Temporary versus Permanent Geocoding](https://docs.mapbox.com/help/dive-deeper/understand-temporary-vs-permanent-geocoding/)

### OpenStreetMap Foundation

- [Nominatim Usage Policy](https://operations.osmfoundation.org/policies/nominatim/)

---

## 20. Veredito final

O Restaurant OS já tem um núcleo operacional mais cuidadoso do que a lista de marketing sugere: autoridade de servidor nos domínios que controla, journal/eventos, auditoria, reconciliação, reservas, fila de espera, segurança e Sinapse são ativos reais. O déficit está na industrialização comercial: canais, apps, parceiros, fiscal, TEF, checkout online, fidelidade, marketing, hardware e suporte certificado.

O caminho consolidado é: encerrar o P0 e iniciar os relógios externos; fechar o ciclo vender/receber; provar um iFood real sobre Integration Kernel + Authority Matrix; expandir canais próprios; e abrir fiscal/TEF/full PDV somente no Programa B gated. No modo control plane, materializar tudo seria erro: o sistema deve espelhar ou escrever conforme a autoridade configurada, sem duplicar efeitos do PDV externo.

A primeira entrega não deve ser “copiar 70 cartões” nem perseguir um total 206 não reproduzível. Deve provar que um vertical entra, falha, reconcilia, é desligado e volta sem perder ou duplicar dinheiro, pedido, estoque ou documento fiscal — e que gera valor comercial mensurável para um design partner.

O programa só pode ser declarado completo quando cada item pretendido estiver em estado `GA` para a cobertura anunciada, com código, homologação, evidência produtiva, suporte, runbook, privacidade, rollback e métricas. Até lá, a comunicação deve separar claramente o que está funcional, parcial, em piloto, dependente de parceiro e ainda ausente.

---

## Anexo B — plano da integração iFood operacional

Objetivo declarado: **o pedido chega sozinho, aparece para aceitar ou recusar, e com todos os dados de entrega** — o mesmo padrão do link público.

| Bloco | Item | Estado |
|---|---|---|
| **A. Chegada automática** | polling a cada 30s por conexão ativa, sem clique | **feito** — `enqueueDueConnections`, ligado ao job `integration.sync` |
| | guard contra empilhamento de execução | **feito** |
| **B. Decisão humana** | pedido recém-colocado entra como rascunho aguardando aceite | **feito** — `PLC/PLACED → DRAFT`, `awaitingAcceptance` |
| | não abrir comanda nem confirmar antes do aceite | **feito** |
| | ação aceitar (→ confirma no iFood, abre comanda, cria entrega) | **falta** |
| | ação recusar (→ cancela no parceiro com motivo) | **falta** |
| **C. Dados completos** | cliente, endereço, coordenadas, taxa, pago/a receber, código de retirada | **feito** — no payload canônico |
| | endereço e condição de pagamento visíveis no pedido | **feito** — nota operacional |
| | `DeliveryOrder` com endereço real | **falta** — depende do aceite |
| **D. Ciclo de vida** | `startPreparation` e `dispatch` conforme a produção anda | **falta** — comandos já existem no adapter |

Três decisões que sustentam o bloco B:

1. **Pedido novo nasce `DRAFT`, não `SENT`.** Nascer enviado mandaria o item para a cozinha antes de o restaurante dizer se consegue atender, e recusar depois já teria custado insumo.
2. **Comanda e confirmação são consequência do aceite, não da chegada.** Confirmar no parceiro é assumir compromisso; isso não pode acontecer sem alguém olhar.
3. **`0,0` é descartado como coordenada.** É um ponto válido no Golfo da Guiné — plotar o pedido no meio do Atlântico é pior que não ter mapa, porque a rota e o ETA sairiam confiantes e errados. O endereço textual sobrevive e é o que permite entregar.

Achado da documentação oficial que muda operação: o polling periódico é o que **mantém a loja online** no iFood. Sem ele o consumidor deixa de ver o restaurante — o botão manual não era só inconveniente, tirava a loja do ar.

## Anexo A — estado de execução do P0-B e P0-C (28/07/2026)

Registro do que já saiu do papel, para que a próxima sessão não refaça nem presuma. Nada aqui depende de credencial ou de acesso a produção.

### P0-B — Mapbox e segredo exposto

| Item | Estado | Onde |
|---|---|---|
| validação de prefixo no build do storefront | **feito** | `apps/menu/vite.config.ts` — `assertPublicMapboxToken` derruba o build antes de gerar artefato |
| teste CI que procura `sk.*` em dist/source maps/assets | **feito** | `scripts/check-frontend-secret-exposure.mjs`, gate `secrets` em `check-web-quality.mjs`, script `check:web:secrets` |
| remover a descrição contraditória em `.env.example` | **feito** | `services/api/.env.example` e o comentário equivalente em `services/api/src/config/env.schema.ts` |
| rotação do token e variáveis no Railway | **pendente — ação humana** | painel Mapbox e painel Railway |
| ajustar a Referrer Policy do ERP | **pendente — decisão** | exige afrouxar uma decisão de segurança pinada em 5 lugares (ver seção 1.3) |
| `permanent=true` no geocoding persistido | **pendente — decisão de licença/custo** | seção 1.4 |
| política do Nominatim público | **pendente — decisão** | seção 1.4 |

O gate novo cobre **os dois** bundles (`apps/menu/dist` e `apps/web/dist`), detecta `sk.*`, `tk.*`, `access_token` não-público e source maps, e redige a credencial na saída — o log de CI também é um lugar público. Foi provado nas duas direções: reprova credencial plantada, aprova bundle limpo.

Achado que corrige a premissa do P0-B: o guard que impede um `sk.*` de chegar ao navegador **já existia** em `routing-provider.ts` (`publicMapboxToken` só devolve valor iniciado por `pk.`). O buraco não era esse — era a ausência total de gate sobre o bundle da loja pública, a única superfície que embute credencial em tempo de build.

### P0-C — rastreabilidade de deploy

| Item | Estado | Onde |
|---|---|---|
| expor commit/build do artefato publicado | **feito** | `GET /api/health/version` em `services/api/src/health/health.controller.ts` |
| declarar as variáveis de procedência | **feito** | `APP_GIT_SHA`, `RAILWAY_GIT_COMMIT_SHA` e `APP_BUILD_AT` em `env.schema.ts` (o Zod descarta chave não declarada) e em `.env.example` |
| registrar a rota na fronteira externa | **feito** | `EXPECTED_PUBLIC_ROUTES` em `route-authentication-contract.spec.ts` |
| incorporar o SHA no HTML/bundle e exibi-lo no suporte | **não feito** | exige stamping no build do `apps/web` e uma superfície de UI |
| sonda externa comparando SHA publicado × aprovado | **não feito** | depende do endpoint acima, que agora existe |
| registrar image digest e manifest do deploy | **não feito** | — |

### Onda 2 — IFD-001, o que já é código

| Item | Estado | Onde |
|---|---|---|
| conexão iFood criável pela interface | **feito** | o payload passou a adotar o modo que o adapter declara (`integration-ui.js`), o wizard ganhou merchant/clientId/segredo e o `configReady` deixou de ser allowlist |
| matriz de autoridade | **feito** | enum `IntegrationAuthorityMode`, modelo `IntegrationAuthorityPolicy`, módulo puro `integration-authority.ts` com 11 testes, migração `20260728060000` |
| vínculo pedido externo ↔ canônico | **feito** | `ChannelOrderLink`, único por `(conexão, merchant, externalId)` — nunca por provider global |
| proveniência de pedido no sync | **feito** | `linkChannelOrders` grava o vínculo em toda sincronização, espelho incondicional |
| materialização canônica de `ORDER` | **falha fechada** | configurar posse do ciclo do pedido lança `INTEGRATION_ORDER_MATERIALIZATION_UNAVAILABLE` em vez de entregar espelho a quem pediu operação |
| verificador de assinatura do iFood | **não feito** | o webhook genérico ainda exige HMAC próprio `x-restaurant-os-*` |
| command journal e write-back | **não feito** | sem aceite/preparo/despacho/cancelamento |
| piloto com merchant real | **bloqueado — credencial** | exige iFood Developer + merchant homologado (`D3` na seção 8.1) |

A decisão que sustenta o resto: **sem linha na matriz, espelha**. Um default permissivo
faria *esquecer de configurar* produzir baixa de estoque e documento fiscal duplicados —
a falha mais cara possível disparada pela omissão mais provável. Pelo mesmo motivo os
flags `owns*` são ignorados enquanto o modo for de leitura (linha meio-editada não vira
efeito) e conceder estoque/comanda/conta/fiscal sem posse do ciclo do pedido recusa
tudo em vez de aplicar parcialmente.

### P0-D — baseline certificado

Estava vermelho antes deste trabalho (medido com árvore limpa via `git stash`, portanto não era regressão). **Corrigido: 1463 testes da API e 272 do frontend passam.**

| Vermelho | Causa real | Correção |
|---|---|---|
| `regulated-payment-rail`, `regulated-fiscal-emitter` | métodos tipados `Promise<T>` lançavam **sincronamente** — o erro escapava de qualquer `.catch()` encadeado e de `Promise.all`, num trilho de pagamento/fiscal | `async`, para o `throw` virar rejeição e o contrato valer |
| `orders` | o `send` passou a percorrer a escada de locks `Bill → Table → Order` e a reler sob a trava; o teste fixava 1 lock e não tinha `tx.order.findFirst` | mock atualizado; asserção passou a codificar a **ordem** (travar antes de ler), não a contagem |
| `cash-registers` | `createService` sobrescrevia **incondicionalmente** o `$transaction` que o teste fornecia, então o callback recebia `prisma` (que responde o mesmo registro para qualquer filtro) e a sondagem de "já existe caixa aberto" dava positivo sempre | o padrão só é instalado quando o teste não traz o seu |
| `bills` | faltavam `billSplit.count` e `payment.reversals` nos dublês; asserções fixavam a forma exata da chamada ao Prisma | mocks completados; asserções em `objectContaining` |
| `identity-action` | a recuperação de senha passou a resolver o **tenant** antes (e-mail é global, `User` é tenant-scoped) e a limpar o bloqueio de login | mock de `tenant.findFirst`; o teste agora prova que o reset destrava a conta |
| `waiter-checkout`, `waiter-mobile` | **não estavam vermelhos no CI.** As regexes ancoram em `\n` literal; com `core.autocrlf=true` a árvore Windows tem `\r\n`. Passavam no Linux e reprovavam na máquina de quem edita o código | normalização CRLF→LF na leitura |
| `CerebroImersivo` | contrato preso a `slg-graph-panel` e `animation-play-state: paused`, literais da encarnação anterior; a tela virou "Universo da Sinapse" (`su-`) e o bloco de movimento reduzido ficou **mais forte** | asserções passaram a cobrir propriedades (sem Three.js, sem laço de render, sem `Math.random`, grafo limitado, movimento neutralizado) |

Continua fora: **56 violações do gate de i18n** (KDS, `lib/api.ts`, `focus-trap`, `OperationalDashboard`) e **4 suítes de integração** que exigem Postgres (`pnpm infra:up`).

### P0-A — incidente de DLQ: diagnosticado e encerrado

Medido na produção em 28/07/2026, por sonda read-only e limitada (sem `KEYS`/`SCAN`, nomes de fila vindos do código).

**A premissa do plano estava errada.** Não havia incidente em curso: a fila corrente tinha 4 itens, nada parado há mais de 9 segundos, 4 workers de pé e lag zero. Os 71.347 eram acúmulo histórico de um **evento único de ~14,5 horas encerrado há 9 dias** (18/07 12:26 → 19/07 02:55).

| Dimensão | Achado (amostra de 1.000) |
|---|---|
| Filas de origem | `background-outbound-v1` 638, `background-critical-v1` 319, `background-analytics-v1` 43 — **as três lanes ao mesmo tempo** |
| Jobs | `outbox.relay` 638, `projection.catch-up` 319, `operational-load.capture` 43 |
| Tipo de erro | `DriverAdapterError` 636, `PrismaClientKnownRequestError` 364 — **ambos erro de banco** |
| Fingerprints | 2 assinaturas cobrem 98% |
| Tentativas | 5 (teto esgotado) |

Três lanes falhando simultaneamente com erro de driver de banco, em janela contínua, com duas assinaturas dominantes, é **indisponibilidade de infraestrutura** — não bug de domínio e não 71 mil defeitos distintos.

**Nenhum efeito foi perdido, e isto é verificável:**

1. Os jobs afetados são relay, projeção e métrica. **Nenhum é dinheiro, pedido ou documento fiscal.**
2. `OutboxEvent` em produção: **431 registros, 100% `PUBLISHED`, zero pendente.** O relay se recuperou sozinho — que é exatamente a garantia que o padrão outbox existe para dar.
3. Projeções são reconstruíveis por definição.

Disposição correta: **descarte justificado**, não replay. Replay de `outbox.relay` republicaria eventos já publicados.

**A causa do 503 permanente era outra, e foi corrigida.** `background-jobs-observability.service.ts` calculava `ready = ... && deadLetterJobs === 0 && ...`. Um contador **cumulativo** como porta binária nunca volta a fechar sozinho: uma mensagem envenenada de meses atrás reprova a prontidão para sempre, e um sinal que nunca fica verde deixa de ser sinal — degradação real fica invisível atrás do vermelho permanente. Agora a prontidão olha **recência** (`deadLetterNewestAgeSeconds` dentro de uma janela configurável), o acúmulo continua publicado para alerta e classificação, e um sangramento novo volta a reprovar em minutos.

### Onda 2 — diário de comandos

O adapter do iFood usa **polling**, não webhook. A lacuna que travava o ciclo não era assinatura: era o **acknowledgment**, sem o qual o polling devolve os mesmos eventos para sempre e a fila do parceiro nunca drena.

| Item | Estado | Onde |
|---|---|---|
| modelo do diário | **feito** | `ProviderCommandJournal` + enums, migração `20260728070000`, com `CHECK` exigindo motivo no abandono e tentativas dentro do teto |
| transição, retry e idempotência | **feito** | `provider-command-journal.ts`, 16 testes |
| capability por provider | **feito** | `supportedCommands` no contrato; `assertCommandSupported` recusa em vez de fingir |
| ack do iFood | **feito** | `sendCommand` no adapter, 6 testes cobrindo sucesso, 5xx, 4xx, queda de conexão e comando não suportado |
| materialização canônica de `ORDER` | **feito** | `channel-order-materializer.ts` (14 testes) + `writeChannelOrder`: cria `Order`, `OrderItem` com estação do produto local, e uma `KitchenTicket` **por estação** |
| mapeamento de produto | **feito** | referência externa estável no adapter (`externalCode` → `id`), `IntegrationMapping` vivo, e pendência aberta no nível do **produto** |
| aceite/preparo/despacho/cancelamento | **não feito** | mudam o pedido: exigem autoridade de escrita, homologação e merchant real |
| `Bill` sob `ownsBilling` | **não feito** | exige decidir quem recebe: o marketplace já cobrou do cliente |
| worker que drena a fila | **não feito** | o modelo e a lógica existem; falta o consumidor |
| tela de mapeamento de produto | **não feito** | a UI ainda oferece mapear o PEDIDO, que é o modelo errado para marketplace |

Quatro decisões da materialização, todas testadas:

1. **Tudo ou nada.** Um item sem mapeamento impede o pedido inteiro. Materializar 2 de 3 itens produz conta menor que a venda, e a diferença só aparece no fechamento do caixa.
2. **Pendência é de PRODUTO, não de pedido.** Um pedido de marketplace nasce no parceiro e não tem par local para "mapear" — o que falta é dizer qual produto daqui corresponde ao item de lá. Resolver no nível do produto desbloqueia todos os pedidos futuros com o mesmo item, e dez pedidos com o mesmo item faltando abrem **uma** pendência.
3. **Sem default permissivo em status.** Um estado novo do parceiro não vira venda aberta por adivinhação; cancelado na origem nunca materializa.
4. **A divergência de total é publicada, não corrigida.** Taxa de entrega e promoção raramente vêm como item; forçar o total a igualar a soma apagaria a evidência da diferença contra o repasse.

Bug encontrado pelos próprios testes durante a construção: `Number(null)` é `0`, um inteiro válido — então "preço ausente" passava como item de graça e "total ausente" como pedido de valor zero. Corrigido descartando nulo antes da conversão.

Bug de fiação encontrado em produção local: `winningFiscalRecords` fixava `entityType = 'FISCAL_DOCUMENT'` **dentro do SQL** enquanto a assinatura parecia genérica. Chamá-la com ids de `ORDER` devolvia lista vazia — sem erro, sem log. Resultado: 23 pedidos espelhados e zero vínculos. A função virou `winningRecordsForEntity` com o tipo por parâmetro.

A decisão central: `REJECTED` e `FAILED` são estados **diferentes**. Rejeitado é definitivo e seguro de não repetir. Falhado significa **efeito desconhecido** — o timeout é o caso que decide o desenho, porque a resposta se perdeu mas o comando pode ter sido aplicado. Repetir às cegas aceita o pedido duas vezes; por isso a retentativa reusa a **mesma** chave de idempotência e, esgotadas as tentativas, o comando para exigindo reconciliação em vez de fingir conclusão.

Duas decisões embutidas no P0-C, ambas reversíveis:

1. **A rota é fechada pelo `METRICS_TOKEN`**, seguindo o precedente do `/health/operations/outbox` no mesmo controller: saber a versão exata em produção diz a um terceiro quais vulnerabilidades conhecidas se aplicam, e o público da rota (ferramenta de deploy/observabilidade) é o mesmo. Se a sonda externa precisar rodar sem segredo, basta remover a chamada a `assertObservabilityAuthorized`.
2. **Sem procedência, o endpoint devolve `null`, não `'unknown'`**, e `builtAt` nunca é derivado do uptime do processo. Uma data de build fabricada a partir de um restart faria a sonda aprovar promoções sem base — que é exatamente o problema que o P0-C existe para resolver.
