# Roteiro de auditoria total do sistema

> **HISTÓRICO** — baseline declarado: sem baseline declarado; a auditoria que ele roteiriza já rodou. Superado, como fonte de ESTADO do programa, por [`docs/program/README.md`](../../program/README.md). Continua válido como contexto e evidência. Índice completo: [`docs/archive/README.md`](../README.md).

> **O que é isto.** O documento de execução para uma varredura completa do
> produto — funcionalidade por funcionalidade, mais segurança, dados, dinheiro,
> operação e integrações — para achar o que **ainda não sabemos**, além dos 10
> itens já mapeados em `plano-fechar-tudo.md`.
>
> **Companheiro obrigatório:** `docs/plano-fechar-tudo.md` (o que já é conhecido)
> e `docs/plano-correcao-riscos-auditoria.md` (histórico e o que não pode
> quebrar). Leia os dois antes de começar, para não gastar agente redescobrindo.
>
> **Estado na abertura:** nota 6,0. Trajetória 5,5 → 6,5 → 6,0.

---

## 1. O sistema, em uma página

Produto de gestão de restaurante, multi-tenant, em produção no Railway
(projeto `zoological-energy`, ambiente `production`).

### Topologia

| serviço | o que é | endereço |
|---|---|---|
| `intelligent-charm` | **API** NestJS | `intelligent-charm-production-277c.up.railway.app` |
| `MaWall` | **frontend** (SPA servida por Caddy) | `restaurant-os.up.railway.app` |
| `storefront` | cardápio público / link de delivery | `storefront-production-aa20.up.railway.app` |
| `restaurant-os-worker` | fila crítica (BullMQ) | — |
| `restaurant-os-worker-outbound` | outbox → parceiros | — |
| `restaurant-os-worker-analytics` | agregações | — |
| `restaurant-os-kafka-consumer` | consumidor de eventos | — |
| `restaurant-os-kafka` | broker Redpanda | — |
| `Postgres` / `Redis` | imagens oficiais, não vêm do repo | — |

> **Confusão que já causou erro:** o serviço chamado **MaWall é o FRONTEND**. A
> API é o `intelligent-charm`. Métrica, token e healthcheck da API vão no
> `intelligent-charm`.

### Repositório

```
restaurant-os/
  services/api/      NestJS · 54 módulos · Prisma · 269 suítes / 2466 testes
  apps/web/          React + Vite · PWA · i18n pt-BR/en-US · design system V2
  apps/menu/         storefront público (Vite separado, sem router/i18n/Mapbox)
  packages/          contracts, api-client
  scripts/           ~30 gates de contrato (é aqui que mora a régua)
  deploy/railway/    manifesto por serviço
  deploy/observability/  Prometheus + Alertmanager (hoje só local)
```

### Domínios funcionais a auditar

Salão e mesas · Pedidos (dine-in, balcão, retirada, delivery) · KDS cozinha e bar ·
Contas, divisão e pagamentos · Caixa e turno · Cardápio, produtos e modificadores ·
Estoque, receitas e compras · Clientes · Reservas e lista de espera ·
Entregas com rotas (Mapbox) · Integrações de canal (iFood) · Storefront público ·
Relatórios e conciliação · Alertas operacionais · IA "Sinapse" ·
Administração, RBAC e multi-tenant · Configurações por filial ·
App do garçom (`/waiter`, PWA) · Visão de rua (`/app/sell`)

---

## 2. O método — e por que ele é assim

Esta auditoria roda em **três fases**, e a segunda é o que a diferencia de uma
lista de opiniões:

1. **Varredura em paralelo.** Frentes independentes, cada uma com uma pergunta
   própria. Frentes que se sobrepõem desperdiçam agente e produzem o mesmo achado
   três vezes.
2. **Refutação adversarial.** Cada achado médio/alto/crítico vai para um cético
   com ordem explícita de **derrubá-lo**. Se o código já previne, morre. Se é
   teórico, morre. **Na dúvida, morre.** Só sobrevive o que se sustenta com o
   arquivo aberto.
3. **Veredito.** Nota, o que está sólido com evidência, riscos ordenados por
   **perda** (não por elegância), e o roteiro.

### Regras que não se negociam

- **Medir, não supor.** Rode o comando, abra o arquivo, bata no endpoint. Cole a
  saída.
- **Documento não é prova.** Se um `.md` diz "fechado", isso é uma **hipótese a
  verificar**, não um fato. Nesta base já houve item declarado fechado que não
  estava, e item declarado quebrado que já estava certo.
- **Não inflar gravidade.** Problema que o código previne **não é achado**.
  Auditoria que transforma tudo em incêndio é tão inútil quanto a que elogia: nos
  dois casos ninguém consegue priorizar.
- **Priorize perda.** Dinheiro, dado, confiança, disponibilidade — nessa ordem —
  acima de incômodo e de gosto.
- **Cite `arquivo:linha`.** Achado sem endereço não é acionável.

### A armadilha que já custou caro aqui

Nesta base, um botão **existia no DOM e estava coberto** por outra camada fixa —
o teste dizia `existe: true` e a funcionalidade era impossível de usar. **Existir
não é funcionar.** Quando auditar UI, verifique *hit-testing*, não presença;
quando auditar API, verifique o **efeito no banco**, não o 200.

---

## 3. As frentes

Cada frente é um agente. Ajuste a quantidade ao orçamento, mas **não funda duas
frentes numa só** — elas foram separadas para não se contaminarem.

### F1 · Fluxo de venda de ponta a ponta (dine-in)
Percorra: abrir mesa → lançar pedido → cozinha → entrega do item → pedir conta →
dividir → pagar → fechar → liberar mesa. Em **cada** transição pergunte: o que
acontece se a API cair aqui? se dois operadores agirem juntos? se o cliente pagar
a mais? Prove com teste de integração contra Postgres real
(`test/run-db-suite.mjs`).

### F2 · Fluxos sem mesa
Balcão, retirada, delivery, canal externo e a visão de rua (`/app/sell`). O
`Order.tableSessionId` é opcional e `OrderChannel` tem 4 valores. Verifique que
cada canal fecha o ciclo **inteiro** — inclusive receber e baixar estoque —, não
só criar o pedido.

### F3 · Dinheiro em repouso e em trânsito
Caixa (abertura, sangria, fechamento, conferência), pagamentos, estorno,
conciliação, taxas. Procure: centavo perdido em rateio, arredondamento, troco,
idempotência sob timeout, corrida entre dois caixas, e **qualquer caminho que
mude `totalCents` sem piso contra `paidCents`** (já apareceram dois: desconto e
remoção de item — procure o terceiro).

### F4 · Estoque e custo
Receita, consumo por venda, entrada de compra, ajuste, perda, custo médio.
Já corrigido: os 6 escritores de `currentStock`. **Agora audite o custo médio**,
que é recalculado sobre leitura e pode ter o mesmo problema de corrida, e o que
acontece com saldo negativo.

### F5 · Multi-tenant e RBAC
As 4 camadas (contrato de schema, catraca AST, guard de runtime, FK compostas).
Procure endpoint que aceite id do cliente sem validar posse, query sem escopo,
e **escalada por papel**: alguém consegue se dar permissão que não tem?

### F6 · Superfície pública e anônima
O storefront é a **única escrita anônima** do sistema. Procure: spam de pedido,
enumeração de recurso, custo induzido (geocoder pago chamado antes da validação),
e o que um atacante consegue sem nenhuma credencial.

### F7 · Integrações e resiliência
iFood, Mapbox, OSRM, Nominatim, gateway de pagamento. Para cada: timeout, retry,
disjuntor, idempotência, e **o que acontece quando o parceiro fica fora do ar**.
Verifique se falha do parceiro vira alerta ou silêncio.

### F8 · Frontend: as telas que ninguém olha
Rode a app. Para cada uma das ~26 rotas: ela **renderiza conteúdo** ou uma casca?
Existe estado vazio honesto? Erro aparece para o usuário ou só no console?
Acessibilidade (foco, leitor de tela, contraste, alvo de toque) e comportamento
no celular — o portão de largura (`ADMIN_MIN_WIDTH = 768`) esconde telas
inteiras e isso precisa ser intencional em cada caso.

### F9 · Testes: separar prova de teatro
Quantos dos ~2.900 testes casam **string do código-fonte** e quebrariam num
refactor legítimo sem pegar bug nenhum? Quais áreas críticas não têm teste que
prove **comportamento**? Faça teste de mutação amostral: quebre a regra de
propósito e veja se alguma suíte reclama.

### F10 · Operação
Deploy, rollback, healthcheck, filas, DLQ, outbox, Kafka, observabilidade,
runbook. Pergunta guia: **se cair às 20h de um sábado, como se descobre e em
quanto tempo se volta?**

### F11 · Performance e escala
Hoje são poucas filiais. Simule 50. Procure: N+1, query sem índice em caminho
quente, listagem sem paginação, `include` aninhado, contenção de lock, e o que
acontece com a DLQ e o outbox sob volume.

### F12 · Dados e migrações
166 migrations, zero `DROP TABLE` — mantenha a disciplina. Procure invariante que
só existe no código e não no banco, `onDelete` que apague histórico financeiro,
nullable que o código assume preenchido, e deriva entre `schema.prisma` e as
migrations.

---

## 4. O que você já sabe — não gaste agente redescobrindo

**Já verificado como CORRETO** (não refatore de passagem): idempotência
financeira exactly-once; os 6 escritores de estoque com `decrement` atômico e
`lockIngredientForUpdate`; a guarda de desconto em `bills.service.ts:916`;
`@@unique([ingredientId, type, referenceType, referenceId])`; as 4 camadas de
isolamento multi-tenant; `allocateCents` (rateio maior-resto); 410 handlers com
384 autenticados e zero mutante sem guarda; HMAC com length-framing;
SSRF fechado com pin de IP.

**Já conhecido como aberto** — está em `plano-fechar-tudo.md`, não reporte de
novo como descoberta: suítes puladas no CI desde 19/07 · segundo furo de dinheiro
na remoção de item · 18 vulnerabilidades (1 crítica) · dois gates de navegador ·
`ALERTS_ENGINE_ENABLED=false` · nenhum coletor de métricas · DLQ sem drenagem
prática · guard de tenant em `log` · flakiness do gate visual por reconexão de
socket · deriva schema × migrations · **e o backup, que está fora por decisão do
dono e é o único risco irreversível.**

---

## 5. Armadilhas desta base

1. **`railway deployment list` mostra o ÚLTIMO deployment**, que quase sempre é
   `SKIPPED`. O que roda é o último **`SUCCESS`** — filtre por status.
2. **Deploy manual tem marca:** `ignoreWatchPatterns: true` no `meta`. Se está
   lá, ninguém provou que o pipeline entrega sozinho.
3. **Hash de chunk JS difere entre local e produção** (o `VITE_API_URL` entra no
   bundle). Pedir um chunk local em produção devolve **200 com o index.html**
   (fallback do SPA) — e um grep ingênuo dá falso-positivo. CSS coincide.
4. **CSS unlayered vence CSS em `@layer`**, independente de especificidade. Já
   causou dois bugs aqui.
5. **Empate de especificidade resolve por ordem de carga** — e o `mapbox-gl.css`
   entra em runtime, depois da folha do app.
6. **`forbidNonWhitelisted` está ativo:** parâmetro extra em query ou body vira
   400. Não invente campo ao testar endpoint.
7. **POST exige `X-CSRF-Token`** vindo do cookie `csrf_token`.
8. **`PATCH /users/:id` exige segundo fator** (`StepUpGuard`), não só permissão.
9. **O login devolve cookie HttpOnly**, não token no corpo — automação por
   `curl` falha; use o navegador ou a suíte.
10. **O gate de navegador é lento** (~290s por tema) e roda duas vezes no
    `check:web:quality`.
11. **Docker Desktop precisa estar aberto** para qualquer teste com banco.
12. **Node local pode divergir do CI** (o CI fixa 22.23.1). ESLint quebra em
    Node 24 com erro que parece bug de código e não é.

---

## 6. Regras de conduta para os agentes

**NÃO ESCREVA EM PRODUÇÃO.** Auditoria **lê**. Nesta base, um subagente já fez
`POST` em `discard-batch`/`redrive-batch` da DLQ de produção durante uma
verificação — mutação em massa que ninguém pediu, em fila compartilhada.
Se um teste exigir escrita, **peça autorização e diga exatamente o que vai
mudar**.

**NÃO USE CREDENCIAL FORA DA FERRAMENTA DELA.** Já houve extração do token do
Railway CLI para montar chamadas GraphQL à mão. Use o CLI; se ele não expõe o
dado, **relate a limitação** em vez de contornar.

**Ambiente de teste é o local.** Banco descartável, schema próprio. Produção só
para leitura (`GET` de health, headers, bundle servido).

---

## 7. Como reportar

Cada achado precisa de: **título** · **gravidade** (crítico/alto/médio/baixo) ·
**`arquivo:linha`** · **impacto prático** (o que acontece com o restaurante, em
português de gente) · **como reproduzir** · **como provar que corrigiu**.

Formato do impacto — escreva assim:

> *"Mesa de 4 divide, dois pagam, o grupo pede sobremesa. O restante não pode
> ser pago, não pode ser redividido, e a mesa não libera."*

Não assim:

> *"Inconsistência no gerenciamento de estado de BillSplit."*

---

## 8. Definição de pronto desta auditoria

1. As 12 frentes rodaram e cada uma reportou, mesmo que com "nada encontrado";
2. todo achado crítico/alto passou por refutação adversarial;
3. os sobreviventes têm `arquivo:linha` e caminho de reprodução;
4. existe nota, riscos ordenados por perda e roteiro priorizado;
5. o relatório diz explicitamente **o que não foi olhado** — auditoria encontra o
   que procura, e o que ficou fora é informação, não omissão.

---

## 9. Sobre "100% para continuar o plano"

Com as 12 frentes limpas **e** os 10 itens de `plano-fechar-tudo.md` fechados, o
sistema chega ao **teto do que é possível sem backup: nota 7**.

Isso significa: nenhum risco conhecido não tratado, dinheiro correto, release
automático funcionando, operação instrumentada e alertando.

**Não significa** que o sistema está seguro contra perda. Enquanto não houver
cópia fora do Railway com restore cronometrado, uma migration ruim numa sexta às
19h continua terminando o negócio de todos os clientes. Esse item não é técnico,
é uma contratação — e nenhuma quantidade de teste verde substitui.
