# Entregas V3 — registro de execução

Roteiro: [`roteiro-v3.md`](roteiro-v3.md). Matriz por requisito:
[`criterios.json`](criterios.json) (validada por
`node scripts/check-delivery-v3-criteria.mjs`; `--gate` reprova enquanto houver
requisito sem aprovação). Retomada: [`retomada.md`](retomada.md).

Base conferida: `main` em `93831da` (a mesma do roteiro). Branch de trabalho:
`permis/gracious-albattani-ej9gob`. Nada foi mergeado, publicado ou migrado em
produção nesta execução.

Vocabulário deste registro, separado como o roteiro pede: **confirmado no
código** (lido), **reproduzido em teste** (teste vermelho no HEAD),
**hipótese não reproduzida**, **corrigido antes desta execução**, **fora do
alcance do ambiente**.

## Incremento 1 — referência e achados reproduzíveis

### Ambiente

- Node 22.23.2 (o mesmo exigido pelo `gate:local`), pnpm 11.26, Postgres 16 e
  Redis 7 locais (banco descartável por suíte), Chromium 141 headless.
- Sem aparelho físico, sem conta Mapbox com GPU representativa, sem sandbox de
  parceiro: as provas que dependem deles ficam **bloqueadas** e registradas por
  requisito.
- CI remoto: os runs do GitHub Actions não executam (conta sem pagamento); a
  validação é local e o registro diz exatamente o que rodou.

### Achado prévio desta sessão, fora da V3 mas na mesma cadeia

As varreduras que avisam o parceiro de preparo e despacho elegiam "os 50
vínculos mais antigos da plataforma": acúmulo de uma conexão atrasava as
outras, e um vínculo recusado ou com erro prendia a fila. Corrigido e medido
antes desta V3 (commit `2e550b5`): eleição justa por conexão, erro por item,
recuo. Integração completa 862/862 em quatro ordens de suíte (natural,
iFood por último, alfabética e reversa). Relaciona-se a **V2-C10** ("volume
superior a 200 transições: sem perda/fome por janela ou lote fixo").

### Portal: a leitura vence o comando — reproduzido em teste

**Confirmado no código** (`apps/menu/src/courier/`):

- `state.ts`, ação `view`: qualquer visão aceita zera `busy` e o aviso, venha
  de leitura periódica ou da resposta de um comando.
- `app.ts`, `accept()`: a única guarda de ordem é `trackingRevision`, que só
  preserva o campo `tracking`. Não há revisão, versão ou identidade de corrida
  na visão (`CourierPortalView` no serviço também não expõe nenhuma).
- `app.ts`, `load()`: um GET iniciado durante um POST não é descartado.

**Reproduzido em teste** — `apps/menu/src/courier/journey-app.test.ts`, com
promises controladas e a ordem adversa explícita do roteiro:

```text
$ node --test --test-name-pattern="V3-SYN0" src/courier/journey-app.test.ts
not ok 1 - V3-SYN01: GET antigo que termina depois do POST de conclusao nao regride a parada
  expected: 'del-1045'
  actual: 'del-1042'
not ok 2 - V3-SYN02: GET que responde com o POST em voo nao libera o comando nem um segundo envio
  expected: true
  actual: ~
# pass 0
# fail 2
```

Os dois testes entram no repositório junto com a correção (commitá-los
vermelhos quebraria a suíte do portal); a saída acima é a prova de que
falhavam no HEAD `2e550b5`/`93831da`.

**Confirmado no código, ainda não reproduzido em teste** (entra no
incremento 3):

- Chave de idempotência dos comandos = `courier.<ação>.<deliveryId>`: não
  distingue tentativa nem intenção (V3-RUN03, V3-CMD02).
- Timeout do comando vira "Não foi registrado. Confira a internet e toque de
  novo." — afirma ausência de commit sem saber (V3-CMD01).
- Leitura periódica de 60 s suspensa enquanto o campo de código ou de nota está
  focado (V3-SYN05/06).
- Raiz inteira substituída a cada `dispatch` que muda o HTML
  (`root.replaceChildren`), inclusive por status de GPS (V3-UX04).
- Declaração de pagamento com um meio só: sem divisão, parcial ou "não recebi"
  (V3-PAY01..04).
- Frases de confirmação antiga ("o restaurante confirma") em `strings.ts`
  (V3-UX08).

**Reproduzido em teste, API** — `reportDelivered` só grava `DeliveryOrder`,
`DeliveryRun` e o token do entregador. Conclusão do pedido, dos itens, dos
tickets e o consumo `ON_ITEM_DELIVERED` só acontecem em `settleDeliveryWithin`
(baixa unitária e Recolher). Um teste de integração com Postgres real (pedido
público `READY`, item com receita `ON_ITEM_DELIVERED`, conta aberta, pagamento
na porta em dinheiro) chama o "Entreguei" pelo serviço com o guard real do link
e falha:

```text
V3-PHY01 … expect(order.status).toBe('DELIVERED')
  Expected: "DELIVERED"
  Received: "READY"
```

Como os testes do portal, ele entra no repositório junto com a correção
(incremento 2).

### Referência visual e de peso

Detalhes em [`performance.md`](performance.md).

- **Portal:** 18 capturas "antes" do build de produção em
  [`evidencias/portal-antes/`](evidencias/portal-antes/indice.md), claro e
  escuro, 390×844 e 360×800, geradas por `scripts/capture-courier-portal.mjs`
  (duble na mesma origem, fixture sintética). Duas coisas aparecem nelas:
  - A ação principal fica abaixo da dobra em 360×800 quando o código é exigido
    (V3-UX01).
  - Depois de uma conexão que caiu, o portal afirma "Não foi registrado" sem
    saber, e o aviso fica fora da tela (V3-CMD01).
- **Central:** as 21 capturas da V2 em
  `docs/reviews/entregas-v2-2026-09-26/evidencias/` são do `93831da`, com
  árvore web idêntica à desta base.
- **Peso:** a rota `/app/delivery` está em 399,25 de 400 KiB (folga de
  0,75 KiB). O portal tem 75,64 kB de JS (25,00 kB gzip).

### Rastreabilidade

[`rastreabilidade.md`](rastreabilidade.md) é gerado de `criterios.json` por
`node scripts/check-delivery-v3-criteria.mjs --write-trace`. Cada requisito
aceita os campos opcionais `paths`, `consumers`, `tests` e `decision`, com o
tipo validado. Um teste compara o documento byte a byte com o gerador, e o
arquivo está no `.prettierignore` como artefato gerado.

### Não executado no incremento 1

- **Bench de desempenho "antes":** a máquina estava ocupada com suítes em
  paralelo. Fica para o incremento 7, num worktree do `93616ec`.
- **Bloqueado:** aparelho físico, Mapbox com GPU e sandbox de parceiro
  (`performance.md`).

## Projetos dos incrementos 2 a 8 e decisões adotadas

Os projetos foram feitos por leitura do código, sem alterações, e estão em
[`projetos/`](projetos/): conclusão física, portal (revisão e comandos),
pagamento e ocorrências, replanejamento e mapa, recibo financeiro e Sinapse.
Cada um termina em subpassos que entram verdes um a um.

Em cada decisão de produto marcada no projeto adotou-se o padrão recomendado.
A lista abaixo registra as que mudam comportamento visível.

**Conclusão física (inc. 2)**
- Desatribuir uma parada relatada e ainda não acertada continua possível.
  Hoje a central usa isso quando o entregador toca na parada errada.
- A conclusão é desfeita com evento durável que registra quem desfez e por
  quê. O estoque permanece consumido, sem segundo consumo.

**Pagamento e ocorrências (inc. 4)**
- Balcão e telefone aceitam os cinco meios de porta. No iFood, só com conta
  local não pré-paga (D1).
- O entregador corrige a declaração até o recolhimento, no máximo 3 revisões
  auditadas (D2).
- Dinheiro recebido junto com um pagamento online vira custódia, não receita,
  e o caso é encaminhado ao financeiro (D3).
- Pix online não confirmado nunca vira "cobrar" por padrão (D4).
- "Vista" significa que alguém abriu o painel da ocorrência. Entrega ao
  socket não conta (D5).
- Alerta quando a ocorrência fica 2 min sem ser vista (D6).
- Com acerto pendente, o entregador é liberado e a pendência fica visível
  (D7).
- As permissões existentes são reaproveitadas (D8).
- Entrega depois de uma volta autorizada é aceita: o fato físico vence (D9).
- Texto livre fica retido por 90 dias (D10).
- Sem gorjeta: valor acima do devido é recusado (D11).
- Novo estado para o cliente: `ENTREGA_NAO_CONCLUIDA` (D12).
- Sem foto como evidência (D13).

**Replanejamento e mapa (inc. 5)**
- A revisão mantém a ordem relativa e só retira paradas encerradas (1, 2).
- O "Entendi" do entregador nunca bloqueia (3).
- Retorno sem roteador fica "pendente", sem `returnDueAt` (4).
- Trecho em linha reta aparece pontilhado e sem animação (5).
- Replanejar nunca muda a remuneração (6).
- A prévia vale 5 minutos (9).

**Trava de saída simultânea (V2-C07)**
- É exigência do roteiro (seção 5), não opção de produto.
- Enquanto o entregador tem corrida em rota, uma nova saída é recusada.
- Se a corrida anterior está voltando, a nova saída pede confirmação de
  presença. Essa confirmação registra só presença, nada de dinheiro.
- O projeto da Sinapse (PD4) chega à mesma trava por outro caminho.

**Recibo (inc. 6)**
- Revisões do recibo em tabela só de acréscimo (P1).
- Sem backfill do histórico (P2).
- O entregador vê a custódia, mas não o texto do motivo nem quem registrou
  (P4).
- Corrigir a contagem exige a permissão de ajuste de caixa (P5).
- Os ganhos do entregador ficam separados da custódia e nunca aparecem como
  "pagos": não existe livro de repasse (P6, FIN07).

**Sinapse (inc. 8)**
- Um gesto aplica o plano pelo mesmo comando canônico de despacho (PD1).
- Composição que mudou ou parada que não está pronta: recusa com motivo, sem
  despacho parcial (PD2, PD3).
- A Sinapse respeita as atribuições manuais (PD5).
- Chamadas pagas de matriz desligadas por padrão (PD7).
- A capacidade é contada em "itens (aprox.)" (PD8).
- Qualidade só avisa (PD9).

**Aviso de implantação (Sinapse, PD6).** O modo passa a ser o menor de três
camadas: teto do ambiente, chave do tenant e modo da filial.
- Um ambiente que hoje define `SINAPSE_ARRIVAL_MODE=ASSIST` cai para OBSERVE
  até que a chave do tenant e o modo da filial sejam ligados.
- O PR desse subpasso vai trazer esse aviso.

## Incremento 3 — portal no cliente (subpassos 3.2 e 3.5)

Commits `5d9b7f5`, `c1ffd38` e `2362cc7`, todos só em `apps/menu/src/courier/`.
O que vai no fio é o mesmo de antes, byte a byte: chaves e corpos dos comandos
não mudaram (o gate de navegador do portal registra as mesmas chaves).

- **3.2 — a leitura não vence mais o comando.**
  - `busy` deu lugar a `sync` e `commands`, e "ocupado" virou seletor derivado
    (`canStart`, `commandFor`).
  - Admissão da leitura: pela revisão da visão quando o servidor a manda; sem
    ela, pela época de comando. Uma leitura iniciada antes do último comando é
    descartada.
  - Leitura em voo única, com no máximo uma releitura se chegar pedido no meio.
  - `gone` incrementa a geração e aborta o que está em voo.
  - Os campos novos da V3 (`sync`, `run`, `stop.attempt`, `command`) são
    lidos como opcionais.
- **3.5 — a tela muda só onde mudou.** A raiz inteira só é trocada na mudança
  de fase e ao abrir ou fechar a jornada; o resto passa por regiões com chave
  (`patch.ts`).
  - O campo focado nunca tem o valor reescrito.
  - A reordenação nunca move o nó focado.
  - Erro no próprio cartão e anunciador `role=status` escondido.
  - A pílula do GPS é uma região própria.
  - A suspensão da leitura de 60 s enquanto se digita foi removida.

**Vermelho → verde**
- SYN01 e SYN02: os testes do incremento 1 entraram sem mudar as asserções.
  Falhavam na base e passam em `5d9b7f5`.
- SYN04 e SYN08 também eram vermelhos na base.
- UX03/SYN06, UX04/SYN09 e UX06 eram vermelhos com o `app.ts` do 3.2 e
  passam em `c1ffd38`.
- SYN05 era vermelho em `c1ffd38` e passa em `2362cc7`.

**Validação em `2362cc7`**
- `pnpm --filter @restaurant-os/menu test`: 890/890 (eram 865 na base).
- Typecheck e build: OK.
- `pnpm check:menu:browser`: exit 0, incluindo `courier-portal` e
  `courier-portal-dark`, sem erro de runtime nem violação de CSP.
- Peso do JS do portal: 75.642 → 82.890 bytes (brotli 21.956 → 23.996).
- Todo o JS do `dist` do menu: 150.995 de 155.648 bytes brotli (o teto do
  `performance-budget.test.mjs`).

**Mudanças que valem revisão**
- O aviso depois de "Entreguei" agora nomeia a parada tocada: "Entrega #D-1042
  relatada. Próxima: #D-1045 · Pinheiros". Duas asserções de texto exato em
  `journey-app.test.ts` foram atualizadas para a frase nova e continuam
  exigindo igualdade.
- Testes existentes de estado e renderização migraram das ações removidas
  (`view`, `busy`, `action-failed`, `code-failed`) para as novas. Nenhuma
  asserção foi retirada; cada troca está explicada nos commits.
- Uma leitura bem-sucedida ainda limpa o aviso do topo, porque há teste
  existente que exige isso. O desfecho do comando agora também fica no cartão
  e no anunciador, que a leitura não limpa.

**Ainda não feito, com o subpasso em que entra**
- 3.3: fases "incerto" e "conferindo", chave e corpo v2 com tentativa. Hoje
  toda falha ainda descarta o comando como antes, e a captura
  `portal-antes/17-envio-caiu` continua valendo.
- 3.6: faixa de conexão separada e canal de mudanças.
- 3.7: descartar o rascunho de pagamento quando a base muda.
- Teclado virtual e IME reais: bloqueado sem aparelho (V3-UX03).

## Incremento 6, subpasso 6.0: defeitos do Recolher e do recibo corrigidos antes da feature

Commits `45a8e13`, `a058b55` e `e03d85a`.

- **D-A: resolver na doca uma forma de pagamento desconhecida recebia 409
  sempre.** Reproduzido por um e2e HTTP com o `AppModule` inteiro e os guards
  reais. O corpo enviado é exatamente o que `buildCollectBody` gera. A
  credencial vem de `AuthService.login` sobre uma senha argon2 real num banco
  descartável, para um papel com só `delivery.view`, `delivery.deliver` e
  `delivery.return`; nenhum token é assinado pelo teste.
  - Vermelho: `409 DELIVERY_RUN_SUMMARY_CHANGED` com `expectedCashCents: null`.
  - Correção: o esperado passa a ser conferido contra o plano já com as
    resoluções.
  - Compatibilidade (P10): `null` só é aceito quando o esperado atual também
    é nulo. Nesse caso sai o log `collect.legacy_null_expected` (sem dados de
    cliente) e o contador
    `restaurant_os_delivery_run_collect_legacy_null_expected_total`.
- **Cartão depois de recarregar a página.** Passa a ler do servidor o recibo e
  o acerto pendente, e mostra "Acertar agora". Antes o teste falhava com
  `'Recolher R$ 100,00'`.
- **O recibo não pinta mais o UUID do operador.** Antes: "Recebido por
  5b7d2c1e-… em 16:23". Até o subpasso 6.2 trazer nomes, mostra só a hora.
  - A chave `delivery.run.receipt.collectedBy` virou `collected`.
  - O teste U06 existente usava um nome onde o servidor manda um id. A
    fixture foi corrigida para o formato real e o teste agora exige a hora e
    a ausência do id.
- **Tipo do recibo v1 alinhado ao servidor.** Só tipos; `api.ts` ficou com
  zero bytes a mais.

**Validação, feita no worktree do agente sobre `93616ec`**
- API: unitários 8.561/8.561, integração 862/862 (segunda rodada), e2e
  15/15, tipos OK, orçamento de lint 897 (sem mudança).
- Na primeira rodada da integração, duas suítes que esta mudança não toca
  (`tenant-provision-idempotency` e
  `order-cancel-financial-floor-concurrency`) falharam por timeout de conexão
  com a máquina carregada de agentes. Passaram isoladas e na rodada completa
  seguinte.
- Web: 3.492/3.492 testes, typecheck e lint OK.
- Rota `/app/delivery`: **399,27 → 399,17 KiB**.

## Incremento 4, subpasso 4.0: contratos puros

Commit `17f003b`. Seis arquivos novos em `services/api/src/delivery/`, sem
serviço, controller, DTO ou migração:
- `door-payment.ts`: política de meios, validação e a visão do pagamento na
  porta;
- `delivery-incident.ts`: tipos, transições, fatos de rótulo e chave;
- `delivery-run-collect-plan.ts`: tipos dos novos planos do Recolher.

Testes: 168 + 113 + 5.
- A comparação com o `stopPayment` atual tem 28 casos em que os dois
  concordam e 6 casos do PAY05 em que precisam discordar.
- O exemplo do PAY08, rodado pela calculadora existente do Recolher, dá
  esperado 10.000 = vendas 7.000 + fundo 3.000, troco 3.000 e pré-pago 5.000.

**Revisar antes de ligar o código (4.2)**
- As severidades dos tipos de ocorrência que o projeto não fixou (WARNING;
  INFO para `STORE_CANCELLED_IN_ROUTE`).
- Vale na porta em pedido do link público: a política lê só a configuração da
  filial. Ao ligar, alinhar com a capacidade global que o checkout confere.
