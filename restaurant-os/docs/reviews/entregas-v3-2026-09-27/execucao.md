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

## Incremento 3 — subpasso 3.3: tentativa no servidor, envelope v2 e envio incerto

Commits `cd9766e0` (API), `da1df500` (portal) e `63931e5b` (captura).

**Servidor**
- Os corpos de "Cheguei", "Entreguei", código e "Voltei" aceitam `runId`
  (uuid) e `attempt` (inteiro), opcionais. Os dois entram no fingerprint do
  kernel só quando vêm, então o fingerprint do portal antigo não muda. O
  código da porta continua fora do fingerprint.
- `assertCurrentAttempt` roda depois da leitura da própria entrega (que agora
  lê `attemptNo`):
  - tentativa ou corrida diferente: 409 `COURIER_STOP_ATTEMPT_STALE` com
    `current: {runId, attempt}`, mesmo com o token válido (V3-RUN03);
  - toque sem tentativa numa saída seguinte (`attemptNo > 1`): 409
    `COURIER_CLIENT_OUTDATED`. Linha legada (0) e primeira saída (1)
    continuam valendo sem o campo.
- "Entreguei": a guarda roda de novo sob a trava da entrega, e o CAS (e o do
  empate com a baixa) só casa a tentativa conferida. O segundo aparelho na
  mesma tentativa recebe `already-applied` com a vista (V3-CMD08). Ordem de
  travas e avisos pós-commit do incremento 2 intactos.
- "Cheguei" e os dois CAS do código também só escrevem na tentativa
  conferida. O código de uma tentativa velha é recusado antes de gastar
  tentativa.
- "Voltei" com `runId` fica dentro da corrida (bloqueio de parada pendente e
  carimbo). Sem `runId`, como sempre.
- `command.target` devolve a corrida e a tentativa que o toque disse (nulas no
  portal antigo).

**Portal**
- Chave da intenção
  `courier.v2.<tipo>.<corrida|legacy>.<entrega|run>.<tentativa>.<gesto>` e
  corpo com `runId`/`attempt`, montados uma vez e congelados no envelope. Todo
  reenvio da mesma intenção leva a mesma chave e os mesmos bytes.
- Só quando a view anuncia a tentativa (`sync` e `stop.attempt`). Contra a API
  anterior, chave e corpo de antes, byte a byte. Supõe que a API 3.1 e a 3.3
  sobem juntas: nenhuma das duas está na `main`.
- Rede, timeout, 5xx, `IDEMPOTENCY_COMMAND_PENDING`, 2xx ilegível e exceção
  sem status deixam o comando **incerto**, com o envelope intacto. O cartão do
  alvo diz "Sem confirmação do envio. Ainda não sabemos se o restaurante
  recebeu." e oferece **Conferir envio**. O alvo trava mostrando o que foi
  enviado.
- A frase "Não foi registrado. Confira a internet e toque de novo." saiu do
  portal.
- A conferência roda no foco, na aba visível e no botão (e, sem rede, depois
  de toda view admitida):
  1. a view admitida já mostra o efeito na mesma tentativa: confirmado por
     observação, sem reenvio e com um anúncio só;
  2. outra tentativa ou corrida (ou a parada sumiu ou foi cancelada): recusado,
     "Esta entrega mudou (outra tentativa ou corrida). A tela foi atualizada.",
     sem reenvio;
  3. senão o mesmo envelope sai de novo, com 1, 2, 4 e 8 s entre cinco envios
     enquanto o kernel responder `PENDING`, e depois volta a incerto.
- Nada do envelope vai para o armazenamento do aparelho.

**Vermelho → verde**
- API: com a guarda desligada, V3-RUN03 e o caso da tela desatualizada de
  `courier-portal-commands.integration.spec.ts` falham (2 de 6).
- Portal: com o código do portal da base e os testes novos, V3-CMD01 falha em
  "Sem confirmação" (a base mostrava "Não foi registrado"), e também CMD02
  (reenvio), CMD05, observação, tentativa velha e backoff. CMD06 passa na base
  e fica como guarda.

**Mudanças que valem revisão**
- Oito testes existentes afirmavam a frase antiga ou a retentativa tocando
  "Entreguei" de novo. Eles passaram a afirmar o incerto e a retentativa pelo
  "Conferir envio" (com a mesma chave e o mesmo corpo). Os dois de erro no
  cartão usam agora uma recusa do servidor (409), porque a queda de rede não
  produz mais erro.
- `CourierDeliveryCodeDto` mudou de `delivery.dto.ts` para
  `courier-link.dto.ts` (só o portal o usa).
- O gate de navegador não mudou: a fixture dele é a da API anterior, então ele
  percorre o envelope legado. O envelope v2 é provado nos testes jsdom.

**Evidência**
- [`evidencias/portal-depois-3.3/`](evidencias/portal-depois-3.3/indice.md):
  em `17-envio-caiu` e `15-servidor-fora` a faixa de incerto e o "Conferir
  envio" ficam no cartão, logo abaixo do "Entreguei" travado, dentro da tela.
  Em `portal-antes/17` o aviso antigo tinha rolado para fora.
- Peso do JS do portal: 82.890 → 87.637 bytes (brotli 23.996 → 25.197). Todo
  o JS do `dist` do menu: 150.995 → 152.196 de 155.648 bytes brotli.

**Ainda não feito, com o subpasso em que entra**
- 3.4: agrupar a vista pela corrida ativa (V3-RUN01).
- 3.6: canal de mudanças (a conferência ainda não acorda por ele).
- 3.7: `paymentBasis` no corpo e a intenção combinada código → entrega
  (V3-CMD04).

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

## Incremento 2 — conclusão física canônica (V3-PHY01..08)

Na branch de trabalho, o código está em quatro commits: `79d3a3d` (ator de
domínio e plano da baixa), `10bbea0` (núcleo e caminhos), `6ec5702` (reparo
do legado) e `328de71` (reenvio concorrente pelo kernel). Depois vieram as
correções da revisão adversarial (abaixo). O desenvolvimento foi num worktree
criado de `0ce2530`, a base lida pelo projeto. **Nenhuma migração**: a
pendência deriva de colunas que já existiam, mais um evento de domínio e um
alerta operacional.

### O que mudou

**Reproduzido em teste antes da correção:** no HEAD `0ce2530`, o "Entreguei"
de um pedido do link público gravava só o fato; pedido, itens, comanda e a
baixa `ON_ITEM_DELIVERED` esperavam o Recolher.

```text
$ pnpm test:integration physical-completion.integration
# código de 0ce2530 + o arquivo de spec vermelho do incremento 1 aplicado por cima
# (o spec não existe no commit 0ce2530; o conteúdo está em 10bbea0)
- "status": "DELIVERED",
+ "status": "READY",
Tests:       1 failed, 1 total
```

- **Um núcleo só**, `DeliveryPhysicalCompletion` (`src/delivery/physical-completion.ts`),
  construído dentro do `DeliveryService` e exposto como `delivery.physical`.
  `applyEffectsWithin` roda na transação que aceita o fato: autoridade pelo
  `passReleaseVerdict` (só `ROUTE_OWNS_CONCLUSION` conclui — link público com
  entrega); comanda e itens PRONTOS → ENTREGUES com a hora **física** do fato,
  pedido concluído, baixa dos itens com timing vencido e ainda não baixados, e
  o evento durável `delivery.physical_effects.applied` (ids, sem dado pessoal).
- **Todos os caminhos passam por ele:** o toque do motoboy
  (`reportDelivered`, agora travando conta → entrega dentro da transação
  ambiente do kernel), a baixa unitária (`settleDeliveryWithin`), o Recolher
  (`executeCollect`, inclusive recuperação de parada relatada que ficou
  pendente, com log quando aplica algo) e a rota nova
  `POST /delivery/:id/physical-effects/apply` (`delivery.deliver`, comando
  crítico idempotente, registrada nos inventários de autoridade e de
  idempotência). `consumeDeliveredItemsWithin` foi apagado.
- **Ator de domínio estreito** (`src/auth/domain-actor.ts`): `courier:<id>`,
  `system:<nome>` ou o usuário da filial ativa. Nenhum JWT fabricado; o
  `StockService` passou a pedir só
  `Pick<JwtPayload,'sub'|'tenantId'|'branchId'>` — mudança só de tipo, nenhum
  guard afrouxado.
- **R1 (decidido):** tirar da corrida uma parada relatada e não acertada chama
  `retractWithin` na mesma transação: comanda, itens e pedido com a hora
  daquele fato voltam a PRONTO, `order.status.changed` sai pelo outbox,
  `delivery.physical_fact.retracted` registra quem e o quê, e o estoque já
  baixado **fica** (provado que a conclusão seguinte não baixa de novo).
- **R3:** baixa unitária com recusa de piso agora registra o dinheiro e deixa o
  estoque pendente; `ON_BILL_CLOSED` continua bloqueando, por ser o timing
  financeiro. **R4:** a recusa do passe diz que quem conclui é o "Entreguei"
  do entregador (ou a baixa na Central, se ele não tocou). **R2** segue para o
  incremento 4.
- **Reparo do legado** (`physical-completion-repair.runner.ts` + CLI
  `pnpm delivery:physical-repair`): dry-run por padrão (simulação revertida),
  `--apply` exige `--confirm-tenant`, trava conta → entrega, reconfere e aplica
  pelo mesmo núcleo com `system:delivery-physical-repair` e a hora física; o
  `DeliveryOrder` não é escrito.
- Pagamento na porta continua **declaração**: nenhum recebimento nasce do toque.

### Ordem de travas

Kernel (advisory + journal) → `Bill` → `DeliveryOrder` → [`CashRegister`
FOR SHARE] → insumos (ordenados por `compareIngredientLockOrder`, superconjunto
pré-travado) → `KitchenTicket` → `OrderItem` → `Order` → `DeliveryRun` →
append-only (event store, outbox, alerta, auditoria). É a hierarquia que já
existia; a mudança é o toque do motoboy, que antes só fazia CAS e agora começa
pela conta — o que o serializa com Recolher, baixa, pagamento e cancelamento,
que também começam por ela.

### Política de falha

- **Recusa determinística depois do fato** (piso de estoque, insumo ausente na
  filial): o fato fica e o pedido é concluído; nenhuma linha de estoque é
  escrita (o plano roda antes de qualquer escrita, sobre insumos travados);
  a pendência fica em três lugares no mesmo commit — item ENTREGUE sem
  `stockConsumedAt`, evento `delivery.physical_effects.pending` com as faltas, e
  alerta ativo `DELIVERY_PHYSICAL_EFFECT_PENDING` (CRITICAL, módulo INVENTORY,
  sem dado pessoal). Recuperação: entrada de estoque e depois a rota de
  recuperação, o Recolher ou o CLI; o alerta fecha sozinho.
- **Qualquer outro erro** propaga sem `catch`; o kernel reverte tudo, inclusive
  o fato, marca o journal como FAILED e a mesma chave reexecuta.
- **Varredura:** `checkDeliveryPhysicalEffectsPending` no motor de alertas
  acende pendências com mais de 2 min (janela de 30 dias) e fecha as que
  deixaram de pender, reconferindo pelo id todo alerta aberto.
- **Avisos só depois do commit:** KDS (`kitchen|bar.ticket.delivered`, sala da
  filial), `order.updated`, `stock.updated` e alertas saem por
  `prisma.deferAfterCommit`; rollback não anuncia nada.

### O que rodou no worktree do agente (sha `ad26f76`, antes da revisão; Node 22.23.2, Postgres 16 e Redis locais)

| Comando (em `services/api`)                                                   | Resultado                                                                                       |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `pnpm test:integration physical-completion.integration` (antes, em `0ce2530`) | 1 failed, 1 total (vermelho esperado)                                                           |
| `pnpm test:integration`                                                       | Test Suites: 114 passed, 114 total; Tests: 880 passed, 880 total                                |
| `npx jest --config ./test/jest-unit.json`                                     | Test Suites: 637 passed, 637 total; Tests: 8601 passed, 8601 total                              |
| `pnpm test:e2e`                                                               | Test Suites: 4 passed, 4 total; Tests: 14 passed, 14 total (inclui o e2e HTTP novo do V3-PHY01) |
| `npx tsc --noEmit -p tsconfig.build.json`                                     | sem erro                                                                                        |
| `node --max-old-space-size=4096 ./scripts/lint-budget.mjs`                    | status: PASS, dívida total 897 (igual à linha de base; nenhuma regra subiu)                     |
| `npx prettier --check` nos 41 arquivos alterados                              | All matched files use Prettier code style!                                                      |
| `node scripts/check-tenant-query-scoping.mjs` (raiz)                          | OK — nenhuma query nova sem tenantId                                                            |

Também na raiz: `check-tenant-isolation`, `check-integration-specs-registered`
(754 specs), `check-spec-emit`, `check-fixture-credentials`,
`check-scientific-language` e `check-public-store-isolation` — todos OK. A
matriz: `node scripts/check-delivery-v3-criteria.mjs` consistente e
`node --test scripts/tests/delivery-v3-criteria.test.mjs` 5/5.

Os 18 testes de integração novos: 11 em `physical-completion.integration`
(PHY01 ×2, PHY02 ×2, PHY03, PHY04, PHY05 ×2, PHY07 ×2, R1), 5 em
`physical-completion-concurrency` (PHY06: Entreguei × Recolher com insumos
cruzados, × baixa unitária da mesma parada, dois Entreguei cruzados, × pagamento
e o reenvio concorrente da mesma chave pelo kernel real — contenção verificada
em todos, nenhum 40P01, um movimento por item, saldo = razão) e 2 em
`physical-completion-repair` (PHY08).

### Desvios do desenho

- **SQL sem `OR`** no seletor e no reparo: o guard de tenant recusa `OR`/`UNION`
  sob escopo de tenant; a condição "algo pendente" virou soma de indicadores e a
  evidência do fato, `COALESCE(courierReportedDeliveredAt, settledAt)`.
- **CLI do reparo** roda sob `runWithTenant` do tenant pedido (não
  `runWithSystemScope`) e exige `--tenant`: o reparo nunca varre a plataforma.
  O dry-run é uma simulação revertida — o banco termina igual, mas valores de
  sequência podem ser consumidos.
- **Planos extras** no relatório do reparo: `SKIP_NO_EVIDENCE`,
  `SKIP_NOTHING_TO_DO` e `PENDING_INGREDIENT_UNAVAILABLE`.
- **O plano da baixa trava os insumos que lê** (a pré-trava continua valendo;
  a segunda trava é reentrante), para o caminho sem pré-trava também decidir
  sobre linha travada.
- **`retractWithin` emite `*.ticket.updated`** para o KDS reabrir a comanda.
- **O evento `pending` é gravado a cada tentativa** que continua pendente (é
  append-only; o alerta é que é único por entrega).
- **Recolher** também recupera paradas de parceiro pagas no app com pendência
  (para iFood o núcleo não faz nada, por autoridade).
- **Auditoria de estoque do toque** roda depois da transação interna, ainda
  dentro da transação do kernel.
- **PHY06** ganhou um quinto caso (reenvio concorrente da mesma chave) para
  provar o comportamento de retentativa que o critério pede.
- A catraca de `check-tenant-query-scoping` acusa **1 melhoria** (a busca de
  duplicata da baixa agora leva tenant e filial); a linha de base fica em
  `scripts/`, fora do escopo deste incremento, e não foi apertada.

### Revisão adversarial e correções

Uma revisão independente leu o diff inteiro. Estão corretos: dinheiro,
estoque, ordem de travas, avisos depois do commit, segurança e os specs que já
existiam. Ela achou um defeito real e três problemas operacionais, todos
corrigidos com teste que falha no código anterior e passa depois, em Postgres
real.

1. **Tirar o entregador × "Entreguei" ao mesmo tempo** (`d96258c`).
   - **Defeito:** a decisão de retratar vinha de uma leitura sem trava. A
     corrida deixava a parada PENDENTE com pedido e itens ENTREGUES e estoque
     baixado, sem registro de retratação, e isso ficava permanente.
   - **Correção:** trava conta → entrega, relê sob a trava (inclusive a
     conta, `DELIVERY_BILL_CHANGED`) e decide. O `WHERE` da escrita casa
     exatamente com o estado decidido.
   - **Prova:** dois casos, um para cada lado segurando a trava. Vermelho
     antes: `"parada": "PENDING"` com `"pedido": "DELIVERED"`.
   - **Efeito colateral:** tirar o entregador de uma parada em rota agora
     também trava a conta. Nenhum caminho trava a conta depois da entrega, então
     isso não cria ciclo.
2. **Reparo do legado** (`f5cfb44`).
   - Candidatos ordenados em SQL pela mesma regra do relatório (consertável
     primeiro), com o teto dividido entre filiais.
   - Falha por linha vira `FAILED_<código>` no relatório, sem a mensagem, que
     pode ter dados. O CLI sai com código 1 quando algo falha.
   - Transação de 60 s por linha: o dobro do teto de 30 s do kernel.
   - Vermelho antes: quatro linhas irreparáveis no teto 2 não deixavam reparar
     nada, e uma falha abortava sem relatório.
3. **Detector de alertas** (`b9e687b`).
   - As entregas já alertadas saem da janela de novas.
   - Só fecha o que reconferiu nesta passada.
   - A reconferência roda em lotes de 500.
   - Vermelho antes: lacuna nova sem alerta, 498 de 500 alertas fechados por
     engano, e o alerta recém-criado pelo núcleo fechado no meio da varredura.
4. **Criação concorrente do mesmo alerta** (`b9e687b`). A criação do alerta
   desta pendência é serializada com `pg_advisory_xact_lock` por entrega.
   - No núcleo, é a última trava, depois de todas as linhas.
   - No detector, é a primeira instrução da transação, que não segura trava de
     linha (conferido em `pg_locks`).
   - Vermelho antes: a violação de unicidade desfazia a transação inteira do
     toque.

Validação das correções no worktree:
- unitários: 642 suítes, 8.929 testes;
- integração: 115 suítes, 891 testes;
- e2e: 16/16;
- tipos OK, lint 897, escopo de tenant OK.

### O que não rodou ou ficou de fora

- **Cancelamento do pedido concorrente com o toque**: analisado (os dois
  caminhos começam pela conta) mas sem teste dedicado.
- **Reparo contra dados reais**: só no banco descartável; nenhuma execução em
  produção ou cópia dela.
- **CI remoto**: não executa (conta sem pagamento); tudo acima é local.
- `node --test scripts/tests/*.test.mjs` inteiro não rodou: este incremento não
  altera `scripts/`; rodou só o teste da matriz.

### Gate do incremento 2 na branch de trabalho

`pnpm gate:local -- --required --fail-fast` no `b0dee39`, que é o incremento
2 com as correções da revisão e mais o 8.1: **OK, 53 etapas verdes**.
- Unitários: 642 suítes, 8.929 testes.
- Integração: 115 suítes, 891 testes.
- Rota `/app/delivery`: 399,27 de 400 KiB.
- `pnpm test:e2e` 16/16 rodou no worktree das correções (`aa072a4`), com
  árvore idêntica à do `b0dee39`.

## Incremento 8, subpasso 8.1: núcleo da Sinapse honesto

Commits `a81671a`, `77a9f83`, `284a024` e `d3cbef9`. Nenhuma migração,
nenhuma rota nova, nenhum código novo que a central veja.

**Reproduzido e corrigido**
- **"Sair agora" com base em previsão.** Uma previsão de preparo vencida,
  presa exatamente em "agora" na virada do minuto, dava `DEPART_NOW`. Agora
  `DEPART_NOW` exige pronto observado; previsão vencida vira
  `WAIT_FOR_READY` com bloqueio `KITCHEN_FORECAST_EXPIRED`. Vermelho antes:
  `Received "kind": "DEPART_NOW"`.
- **Trecho sem rota virava zero.** Da primeira `ARC_MISSING` em diante,
  chegada, partida, atraso e volta ficam `null`. Antes: `arriveAt` calculado
  com trecho de 0 s e `lateSec: 0`, que a doca mostraria como "sem atraso
  previsto".
- **Nome da parada depois do replanejamento.** O `ARC_MISSING` saía como
  `"ponto#1"` em vez de `"s1"`.
- **Cozinha na virada do minuto.** A dica da cozinha dizia que não bloqueava
  enquanto a doca esperava.
- **Matriz.** Uma célula que o provedor cobriu e respondeu "sem rota" fica
  `null` e rotulada `unreachable`, nunca linha reta. `mergeWithEstimates`
  segue igual.

**Achados pelo oráculo dirigido** (40 instâncias semeadas, assimétricas, com
10–20% de células sem rota, mão única e parada isolada)
- Uma parada alcançável só a partir de outra parada era descartada de vez.
- A busca local parava 11,3% acima do ótimo.
- Foram corrigidos com uma passada de reparo e com reordenação exata para
  corridas de até 6 paradas. Isso só entra quando a matriz tem trecho faltando
  ou há fixação ou regra ligada. Hoje nenhuma matriz de produção é rotulada, e
  a busca atual de produção não muda.
- Resultado: 30 de 30 viáveis no ótimo exato; as 10 inviáveis ficam `PARTIAL`
  com `MISSING_ARC`.

**Validação no worktree do agente:** unitários 8.581, integração 862/862,
tipos OK, lint 897. Zero bytes a mais na rota: a web só mudou tipos, e a saída
minificada ficou idêntica. Depois entrou no gate do `b0dee39`.

**Ficou para 8.2 e 8.6**
- Base de presença `returned` e sinal `forecastExpired` vindo dos dados. Até
  lá, previsão vencida só é reconhecida exatamente na virada do minuto.
- `blockedBy` na dica da cozinha.
- Matriz do provedor rotulada em produção, que liga o `ARC_ESTIMATED`.

## Incremento 3, subpassos 3.0 e 3.1: revisão do portal no servidor

- **3.0.** `CourierRunContext.runId` virou `linkId`. Era o id do token do
  link, não o da corrida. Só renomeação.
- **3.1, migração aditiva, em duas partes:**
  - `20260927180000_courier_portal_revision` cria a tabela
    `CourierPortalRevision` e a coluna `DeliveryOrder.attemptNo` (padrão 0,
    sem backfill; o despacho soma 1).
  - `20260927180100_courier_portal_revision_triggers` cria dez gatilhos
    adiados, em DeliveryOrder, DeliveryRun, Bill, PublicOrderTicket e Courier.
    Eles sobem a revisão do entregador uma vez por transação e só por coluna
    que a visão do portal lê. GPS, presença e rastro ficam de fora.
  - A troca de entregador sobe os dois, travando em ordem de chave.
  - Nenhum `pg_notify` por enquanto: o canal chega no 3.6 junto com quem o
    escuta.
- **Leitura.** `readRun` lê a revisão e o conteúdo num único snapshot
  RepeatableRead. O comando grava só `{outcome}` no recibo, e a visão é lida
  depois do commit real, tanto na primeira resposta quanto no replay.
- **DTO.** Ganhou `sync.revision`, `run {id, dispatchedAt, legacy}`,
  `stop.attempt` e `command`, todos opcionais para o portal antigo.
- **Vermelho → verde:**
  - Travar a troca cruzada de entregador na ordem ingênua dá deadlock
    (`40P01`); com a ordem de chave, as duas transações passam.
  - Com ReadCommitted, a leitura devolvia a revisão velha junto do pagamento
    novo; com RepeatableRead, revisão e conteúdo casam.
- **Custo do gatilho na conta:**
  - conta de salão: zero (a condição do gatilho já a exclui);
  - conta de entrega: de 41,6 para 58,2 µs por linha em lote, e de 772 para
    848 µs numa transação por linha.

## Revisão das migrações da V3 em PostgreSQL 18 (política de release)

A política de release (`scripts/lib/release-candidate.mjs`) só aceita
function, trigger e DO block com exceção revisada, presa ao hash do statement e
ao da migração. O processo foi o do repositório: o drill
`scripts/drill-migration-review-local.mjs` em PostgreSQL 18.4, com binários de
`@embedded-postgres/linux-x64` fora do projeto, rodando como usuário comum.

**A primeira revisão achou problemas nas próprias migrações.** Como elas
ainda não tinham ido para a `main` nem para produção, foram corrigidas na
origem:
- Os `CHECK`s do recibo aceitavam linhas proibidas, porque um `CHECK` que dá
  `NULL` passa: comando nulo em COLLECT, diferença nula com contagem, corpo sem
  `schema`. Isso importa porque a tabela é só de acréscimo e uma linha ruim
  nunca mais sairia. Agora 8 formatos inválidos são recusados pelo `CHECK` que
  os nomeia, e os 12 formatos que o código grava continuam aceitos.
- A migração do portal foi separada em duas: a coluna entra sozinha, e os
  gatilhos vêm em outra, com `SET LOCAL lock_timeout = '5s'` (o padrão de 44
  migrações do repositório). Isso diminui a janela de trava no deploy.
- O `pg_notify` foi retirado: ninguém escutava, e ele serializava commits.
- Um comentário errado sobre linhas congeladas foi corrigido.

**Resultado da revisão final**
- 30 grupos de verificação passaram em PG18.4, partindo do histórico real de
  264 migrações aplicado por `prisma migrate deploy`.
- Janela de migrações da V3 (`b88e662d..HEAD`): **PASS, 0 achados sem
  revisão**.
- 9 exceções exatas, sem curinga.
- Evidência: `docs/releases/evidence/migration-entregas-v3-local-2026-09-27.json`
  e a nota `migration-entregas-v3-review-2026-09-27.md`.

**Limites conhecidos (registrados, não escondidos)**
- **Deadlock entre entregadores.** Duas transações que mexem em entregadores
  diferentes em ordem cruzada podem colidir no commit. A que perde volta
  inteira (`40P01`).
- **Deploy.** Se a migração dos gatilhos esgotar o `lock_timeout`, é preciso
  rodar `prisma migrate resolve --rolled-back
  20260927180100_courier_portal_revision_triggers` antes de repetir o deploy.
  Os leitores de `DeliveryOrder` esperam no máximo 5 s por trava.

**Fora da V3 e não resolvido aqui.** A janela maior do manifesto de release
(`1dcb53ba..HEAD`) continua com 21 achados que vêm de antes deste trabalho:
- 20 dependem de refazer a prova de convergência;
- 1 é a migração `20260925140000_operational_snapshot_drop_short_index`, que
  nunca foi revisada.

Isso ficou numa tarefa separada.

## Incremento 6, subpassos 6.1 e 6.2: recibo com histórico e leitura única

**6.1**
- Nova tabela `DeliveryRunReceiptRevision`, só de acréscimo: um gatilho
  recusa UPDATE, DELETE e TRUNCATE. Ganhou também `DeliveryRun.receiptSeq`.
- Recolher e acerto acrescentam uma revisão; o fechamento pela baixa unitária
  grava `STOP_SETTLEMENT` ou `STOP_CLOSURE`.
- Uma nova contagem não apaga mais a anterior.
- **Vermelho → verde (B03):** repetir a chave do primeiro envio depois do
  segundo recolhimento dava `ConflictException`. Agora devolve exatamente o R1.
- Pagamento dividido guarda todos os `paymentIds`.
- A regra do fundo de troco virou função pura, com a mesma saída de antes.

**6.2**
- Uma projeção canônica pura, com sete estados financeiros explícitos.
  Custódia e remuneração são blocos irmãos que nunca se somam, e o pagamento
  ao entregador aparece como `paid: 'NOT_TRACKED'`.
- Um único serviço de leitura atende as rotas da doca (`delivery.view`) e as
  do caixa (`cash_register.view`), provado por e2e com login real e papéis
  mínimos.
- Histórico paginado por cursor, com **5 consultas fixas** tanto para 10
  quanto para 10.000 corridas (V2-P30).
- O teste de carga pegou um agregado que levava 115 ms, e 70 s sem
  estatísticas no banco. Foi trocado.

**Ainda sem tela:** a doca, o inspetor e o caixa ganham o recibo no 6.3 e no
6.4; a correção de contagem vem no 6.5 e o portal no 6.6.

### Gate desta combinação

`pnpm gate:local -- --required --fail-fast` no `3c19b574` (3.0, 3.1, 3.3,
6.1, 6.2 e as migrações revisadas): **OK, 53 etapas verdes**.
- Unitários: 647 suítes, 9.003 testes.
- Integração: 119 suítes, 923 testes.
- `pnpm test:e2e`: 17/17.
- Peso: `/app/delivery` 399,20 KiB; Configurações 389,98 KiB.

## Incremento 5, subpassos 5.0 e 5.1: identidade da corrida e estado físico (servidor)

Branch `entregas-v3-inc5-identidade`, a partir de `cc9d1b1`
(`permis/gracious-albattani-ej9gob`). Nenhuma migração.

### O que mudou

- **Estado físico da corrida, um só (`delivery-run-state.ts`, puro).**
  `activeRunOf(courierId)` responde "em que corrida esta pessoa está agora":
  sem `closedAt` e `ON_ROUTE` (parada DISPATCHED) ou `RETURNING` (tudo
  concluído, inclusive parada cancelada depois da saída, sem presença). A
  presença é a mesma do DTO (`derivedRunPresence`, extraída de
  `buildDeliveryRunDto`). Duas regras físicas a mais: uma saída posterior do
  mesmo entregador prova presença (a corrida antiga entregue e nunca
  recolhida não prende ninguém), e uma corrida sem nada que saiu (toda parada
  retirada) não está na rua. A leitura fica em `delivery-run-state-reader.ts`
  (duas consultas, tenant e filial literais).
- **Retrato único.** `readRunSources` roda dentro do RepeatableRead de
  `readMapDeliveries` (e do `overview`), lendo todas as paradas de cada
  corrida persistida, qualquer que seja o recorte do mapa.
- **V3-RUN07b.** `releaseCourierIfIdle` não solta a pessoa quando há parada
  cancelada na rua (`dispatchedAt`, sem retorno) numa corrida sem presença que
  ainda é a ativa. A corrida com tudo cancelado na rua fica em `runs[]` como
  `RETURNING` até a presença (Recolher ou presença declarada no despacho).
- **V2-C07 (servidor).** O despacho recusa com 409
  `DELIVERY_COURIER_RUN_ACTIVE {runId, openStops}` quando a corrida ativa está
  `ON_ROUTE`. Quando está `RETURNING`, exige `courierPresent: true`; sem ele,
  409 `DELIVERY_COURIER_PRESENCE_REQUIRED {runId, phase}`. Com ele, grava na
  corrida anterior `returnedAt`, `returnedBy` e `returnSource =
  DISPATCH_ATTESTED` (coluna texto, sem migração), sobe a `version` dela e
  mais nada: nenhuma parada, conta, caixa ou recebimento. A checagem é refeita
  dentro da transação, sob a trava da linha do entregador; a presença é
  gravada antes dessa trava (a mesma ordem do Recolher).
- **Sinapse (A1).** A volta prevista do entregador na rua é a da corrida
  fisicamente ativa, não a da aberta mais recente.
- **Otimizador.** A escrita da fila virou CAS (`id`, tenant, filial,
  `courierId`, `status = ASSIGNED`) e sobe `version`. `assign` e `reassign`
  devolvem a versão da linha depois da fila renumerada.
- **5.0.** CLI só leitura `pnpm --filter api delivery:legacy-runs
  --tenant=<id> [--dry-run]`, sob `runWithTenant`, com `--tenant`
  obrigatório e `--apply` recusado ("é o 5.8"). Relatório por filial e total,
  sem PII: legado aberto (paradas, grupos, saída mais antiga), ambíguo
  (grupos, abertos) e fechado histórico. SQL agregado, sem `OR`. Gauge sem
  rótulo `restaurant_os_delivery_legacy_run_groups`, gravado em
  `readRunSources` a cada instantâneo e exposto só depois do primeiro.
- **Painel.** Nenhum código novo: as duas frases entram na tabela
  `operatorErrors.codes` da parte `delivery` (pt-BR e en-US), iguais à frase
  do servidor. O despacho de hoje não manda `courierPresent`; a confirmação
  inline é do 5.6.

### Vermelho antes da correção

Spec `delivery-run-identity.integration.spec.ts` contra o código anterior, só
com a assinatura nova do despacho (`options`) e o parâmetro opcional de
métricas: `Tests: 8 failed, 2 passed, 10 total`.

- RUN07b: `expect(segunda.courierReleased).toBe(false)` → `Received: true`.
- Retrato único: `expect(corrida?.phase).toBe('ON_ROUTE')` →
  `Received: "RETURNING"` (a parada, no mesmo instantâneo, ainda DISPATCHED).
- C07 em rota e C07 voltando: `esperava recusa` (o despacho criou a segunda
  corrida).
- C07 sob concorrência: `expect(segunda).toBeInstanceOf(HttpException)` →
  `Received constructor: Object` (duas corridas na rua).
- Otimizador, versão: esperado `"version": 4`, recebido `3`.
- Otimizador, CAS: a parada CANCELADA ganhou `routeSeq: 1`,
  `plannedLegMeters: 3336` e `plannedEtaMinutes: 17`.
- RUN01: a composição já estava certa no servidor; faltava o gauge (novo).
- Passaram antes e depois: RUN09 (a composição por `includeReturned` e pelo
  retorno legado por parada já era estável no servidor) e "entregador
  disponível despacha como sempre".

A1, unitário (`arrival-data.service.spec.ts`) contra o `arrival-data` anterior:
`availableAt` esperado `12:15:30` (corrida na rua), recebido `11:40:30` (a
aberta mais recente, já na loja).

### Testes que mudaram de expectativa, e por quê

- `delivery-charged-distance.integration`: "a entrega cancelada some da
  Central e devolve o entregador" afirmava o comportamento que o RUN07b
  corrige. Agora: `courierReleased: false`, pessoa `ON_ROUTE` e a corrida em
  `runs[]` como `RETURNING`. Um caso novo prova que cancelar ANTES da saída
  continua devolvendo a pessoa na hora.
- `refund-delivery-cas.integration`: o assign sobe a versão duas vezes (CAS
  +1, fila renumerada +1). O reassign usa a versão devolvida pelo assign e
  ganhou a prova de que a versão velha continua recusada.
- `arrival.integration` (E-novo): a corrida sem parada nenhuma não é mais
  ativa; o cenário ganhou a parada entregue que faz dela uma corrida
  VOLTANDO.
- Dublês unitários do despacho, do instantâneo e do otimizador ganharam
  `deliveryRun`, `courier.updateMany` e `deliveryOrder.updateMany`. Nas
  bancadas do despacho, a escrita do otimizador não entra na lista das
  escritas do despacho (que carimbam `DISPATCHED`).

### Desvios e decisões tomadas aqui

- Código próprio para a presença exigida
  (`DELIVERY_COURIER_PRESENCE_REQUIRED`), em vez de reaproveitar
  `DELIVERY_COURIER_RUN_ACTIVE`: a UI do 5.6 reage a ele com a confirmação.
- Regra "saída posterior prova presença": sem ela, o legado de corridas
  entregues e nunca recolhidas bloquearia o despacho de quem já saiu depois.
- Grupos legados (sem `DeliveryRun`) não entram na trava do despacho nem na
  liberação: só corrida persistida. Paradas legadas abertas continuam contadas
  pelo CLI até a materialização (5.8).
- O "Voltei" do portal não carimba corrida só com paradas canceladas
  (`courier-link`, fora deste passo): para ela, a presença vem do Recolher ou
  do despacho com `courierPresent`.
- O nome da métrica segue o prefixo do repositório:
  `restaurant_os_delivery_legacy_run_groups`.
- Com presença declarada, as paradas entregues da corrida anterior continuam
  sem `returnedAt` (gravar retorno por parada mexeria na distância paga);
  `returnLate` delas e o desenho da volta no mapa mudam no 5.3/5.4.

### Validação

No worktree do agente (Node 22.23.2, Postgres 16 e Redis locais):

| Comando | Resultado |
| --- | --- |
| `npx jest --config ./test/jest-unit.json` | 646 suítes, 8.971 testes, todos passando |
| `pnpm test:integration` | 119 suítes, 923 testes, todos passando |
| `pnpm test:e2e` | 5 suítes, 16 testes, todos passando |
| `npx tsc --noEmit -p tsconfig.build.json` | sem erro |
| `node --max-old-space-size=4096 ./scripts/lint-budget.mjs` | PASS, dívida 897 (igual à base) |
| `node scripts/check-tenant-query-scoping.mjs` | OK, 2 melhorias (a escrita do otimizador e a do entregador no despacho ganharam tenant e filial); linha de base não apertada |
| `cd apps/web && node --test ./src/lib/*.test.mjs` | 3.494 testes, todos passando |
| `cd apps/web && npx tsc --noEmit` | sem erro |
| `pnpm --filter web build && node scripts/check-web-bundle-budget.mjs` | `/app/delivery` 399,17 → 399,25 KiB; entrada 162,15 → 162,15 KiB (ver `performance.md`) |

Também OK: `check-integration-specs-registered` (768 specs),
`check-spec-emit`, `check-fixture-credentials`, `check-scientific-language`,
`check-tenant-isolation`, `check-public-store-isolation`, `check-i18n-adoption`
e `check-delivery-v3-criteria`.

### Fica para os próximos subpassos

- 5.6: a confirmação de presença no painel. Até lá o painel recebe o 409 com a
  frase e o caminho de hoje (Recolher).
- 5.8: `--apply` do legado; a retirada dos adaptadores S1–S4 segue a regra de
  sete dias com o CLI em zero.
- `courier-link` (3.3/3.4): o portal por corrida ativa e o "Voltei" para a
  corrida só com paradas canceladas.

## Incremento 5, subpasso 5.6 (parte adiantada): confirmação de presença no despacho

Branch `entregas-v3-presenca-despacho`, a partir de `ff35f43`
(`permis/gracious-albattani-ej9gob`). Só web, nenhuma mudança no servidor.

### Por que agora

Desde o 5.1 o servidor recusa com 409 `DELIVERY_COURIER_PRESENCE_REQUIRED` o
despacho de quem ainda está VOLTANDO da corrida anterior. O painel não mandava
`courierPresent`, então o operador só conseguia despachar a pessoa depois de
alguém fazer o Recolher. Era uma regressão do fluxo.

### O que mudou

- **Cliente.** `api.deliveryDispatch(token, id, routeIndex, { courierPresent })`.
  Sem a opção, o corpo continua `{ routeIndex }`. A chave de idempotência
  continua sorteada por envio (`apiFetch`).
- **Recusa no controle de despachar.** Os dois 409 do despacho viram o rodapé
  do planejador. Nenhum modal sobre o mapa.
  - `PRESENCE_REQUIRED`: "<Nome> já voltou para a loja?". A nota diz que
    confirmar registra só a presença, que nenhum dinheiro é recebido e que o
    acerto da corrida anterior continua no Recolher. Os botões são "Agora não"
    e "Confirmar presença e despachar".
  - `RUN_ACTIVE`: "<Nome> ainda está na rua com N paradas abertas", com N
    vindo de `openStops`, em tom de atenção. O único botão é "Entendi".
- **Idempotência.** Confirmar reenvia o MESMO pedido (a entrega e a rota
  recusadas) com `courierPresent: true`, num gesto novo e com chave nova. O
  kernel fecha a impressão digital sobre o corpo; a mesma chave com o corpo
  mudado seria `CONFLICT_FINGERPRINT`. Nada é reenviado sozinho. Uma trava por
  gesto faz o duplo clique mandar um envio só.
- **Foco e a11y.** A recusa é um `role="group"` com nome (a pergunta) e
  descrição (a nota), e o foco vai para ela. "Agora não", "Entendi" e Escape
  devolvem o foco ao "Despachar". Escape fecha a pergunta, não o planejador.
  "Ainda na rua" é `role="status"`, o padrão da Sinapse para recusa nomeada.
- **Só no caminho do erro.** `DispatchPresenceConfirm.tsx` e
  `dispatch-presence.css` chegam por `import()` dentro do `onError` do
  despacho, junto com a parte nova `deliveryOnDemand` do catálogo. Se o chunk
  não chegar, o toast diz a frase de `operatorErrors.codes`, que continua na
  parte `delivery` onde o 5.1 a pôs e aponta o Recolher. A Central não cai.
- **Gate.** `check-web-bundle-budget.mjs` ganhou `LAZY_ONLY_BY_SECTION`: o
  fecho estático de `delivery` que alcançar `DispatchPresenceConfirm-*`,
  `RouteSimulationPanel-*` ou `pt-BR.deliveryOnDemand-*` reprova. O teto não
  mudou.

### O corte que pagou a tela (o previsto no §7 do projeto)

A ligação estática (estado, `onError`, encaixe no rodapé) custava cerca de
0,28 KiB, e a parte nova mais 0,05 KiB na entrada. A rota não cabia na base
(399,25 KiB) sem outro corte.

- **`RouteSimulationPanel` saiu do fecho.** O painel do ensaio de rota
  ("daqui até onde?") só abre com um endereço escolhido na busca. Virou
  `retryableLazyComponent` + `Suspense`, o corte que o §7 já listava.
- **A linha do repasse ficou estática** (`RouteSimulationPay.tsx`).
  `courier-pay-view.js` divide chunk com `courier-link` e a equipe. Importado
  pelo chunk do ensaio, ele faria o empacotador partir esse chunk em dois: uma
  resposta a mais na abertura, +0,40 KiB medidos. O painel recebe a linha
  pronta (`payLine`). As provas de dinheiro de `a-lupa-simula-e-nao-cria` leem
  os dois arquivos.
- **Textos do ensaio.** As 17 chaves que só o painel lê foram para
  `deliveryOnDemand`. Ficam em `delivery` as quatro que a rota lê: `measuring`
  e `error` (a Ilha) e `courierPay`/`courierPick` (a linha do repasse).

### Desvios e decisões tomadas aqui

- **Confirmação lazy, e não estática.** O §7 punha a confirmação no
  `RoutePlannerPanel` estático (+0,4 a +0,6 KiB). A tarefa pediu código só no
  caminho do erro.
- **Uma parte para os dois painéis.** Cada parte custa um carregador no chunk
  de entrada, que toda rota baixa. O preço é cada painel trazer ~0,3 KiB de
  texto do outro, e só quando abre.
- **Sem `lazy` na recusa.** O `onError` espera o `import()` e guarda o
  componente no estado. Uma falha de chunk vira o toast de sempre e não sobe
  até a fronteira da aplicação.
- **Configurações cresceu.** A entrada ganhou a opção do despacho e o
  carregador da parte, e a rota de configurações foi de 389,92 para 390,08
  KiB. A regra "configurações não cresce" do projeto não ficou atendida. A
  entrada (162,22 ≤ 162,24) e delivery ficam dentro dos alvos.
- **Checagem de densidade.** `check-web-delivery-density.mjs` falha igual no
  dist da base (`ff35f43`) e no daqui: espera marcadores `AUD-` que não
  aparecem. Não é deste passo.

### Testes

- **`despacho-confirma-presenca.behavior.test.mjs`** (7 casos). Monta o
  `RoutesDeliveries.tsx` real com o `api.ts` REAL. O dublê fica no `fetch`
  (`testing/central-dispatch-harness.mjs`) e grava o corpo e a
  `Idempotency-Key` de cada envio. Os casos:
  - a pergunta aparece no rodapé, sem modal;
  - confirmar faz um envio novo com `courierPresent: true` e chave nova;
  - "Agora não" e Escape não enviam nada e devolvem o foco;
  - duplo clique faz um envio só;
  - `RUN_ACTIVE` aparece sem confirmar;
  - a confirmação que volta `RUN_ACTIVE` troca a pergunta pela recusa;
  - outra recusa continua no toast.
- **`despacho-confirma-presenca-sem-chunk.behavior.test.mjs`.** Sem o chunk,
  o toast diz a frase do Recolher e nada é reenviado.
- **`despacho-confirma-presenca.contract.test.mjs`** (6 casos):
  - o fecho estático de `RoutesDeliveries.tsx`, pelo grafo de imports da
    fonte, não alcança a recusa, o ensaio nem a parte;
  - a recusa só é buscada no `onError`;
  - a parte tem as mesmas chaves nos dois idiomas e não repete a da rota;
  - só os módulos sob demanda leem o texto sob demanda;
  - a cópia é honesta;
  - o gate declara a guarda.
- **Mutação conferida.** Cada prova reprovou com a regressão que ela cobre:
  - sem a trava do gesto, o duplo clique reprova;
  - sem a volta do foco, os dois casos de foco reprovam;
  - com `import` estático da recusa, o contrato do fecho reprova;
  - com um prefixo que está no fecho, a guarda do gate reprova.
- **Testes existentes ajustados, sem perder asserção.**
  - `a-lupa-simula-e-nao-cria` passou a ler o painel e a linha do repasse, e o
    catálogo com `deliveryOnDemand`.
  - Em `entregas-nao-falham-em-silencio`, a varredura da brasa inclui
    `RouteSimulationPanel.tsx`, onde o `.rd-sim-close` mora agora.

### Validação

No worktree do agente, Node 22.23.2:

| Comando | Resultado |
| --- | --- |
| `cd apps/web && node --test ./src/lib/*.test.mjs` | 3.508 testes, todos passando (base: 3.494) |
| `cd apps/web && npx tsc --noEmit` | sem erro |
| `pnpm --filter web lint` | PASS (react-hooks/exhaustive-deps 37/39) |
| `pnpm --filter web build && node scripts/check-web-bundle-budget.mjs` | `/app/delivery` 399,25 → 399,11 KiB (408.836 → 408.688 B); entrada 162,15 → 162,22 KiB; fecho sob demanda PASS (ver `performance.md`) |
| `check-web-browser-quality.mjs --route=/app/delivery`, claro e `--theme=dark` | saída 0 nos dois, 6 viewports sem falha em cada; script medido no navegador 362.565 B |
| `node --test "scripts/tests/*.test.mjs"` | 749 testes: 748 passando, 1 pulado (o launcher do estúdio, que já pulava) |

Também passaram:
- `check-web-design-contract`, com a folha nova na lista;
- `check-web-accessibility-contract`;
- `check-i18n-adoption`;
- `check-token-adoption`;
- `check-web-security-baseline`;
- `check-scientific-language`.

### Evidências

As capturas estão em `evidencias/central-presenca/`, geradas por
`capture-delivery-evidence.mjs` com os casos novos no fim da lista. O dublê
recusa o despacho do entregador da primeira linha.

| Captura | Caso |
| --- | --- |
| 22 | pergunta, tema claro |
| 23 | pergunta, tema escuro |
| 24 | pergunta, notebook 1366×768 |
| 25 | "ainda na rua" |

Nas quatro, os fatos lidos na página dão foco na recusa, nenhum elemento
cortado e rolagem horizontal zero. Olhei as quatro imagens: nenhuma tem
sobreposição nem texto cortado. No notebook, o corpo do planejador cede altura
e a pergunta fica inteira.

### Fica para o resto do 5.6

- A lista de composição do planejador (U05).
- `expectedStopIds` e `sinapseDecisionId` no despacho.

### Gate do 5.0/5.1 com a confirmação de presença

`pnpm gate:local -- --required --fail-fast` no `e671eb04`: **OK, 53 etapas
verdes**.
- Unitários: 649 suítes, 9.022 testes.
- Integração: 121 suítes, 936 testes.
- `pnpm test:e2e`: 17/17.
- Peso: `/app/delivery` 399,09 KiB. As três checagens de "só sob demanda" da
  Central passaram (confirmação de presença, ensaio de rota e o texto dos
  dois).
- **V2-C07 aprovado.** O servidor recusa a segunda saída simultânea, e a
  central confirma a presença sem mexer em dinheiro.

## Integração depois do #384: portal 3.4 e 3.6, recibo 6.3 e 6.4, pagamento na porta 4.1 a 4.3

A branch recomeçou da `main` no `0b93162d` (squash do #384). Os subpassos
abaixo foram feitos em worktrees separados e entraram por cherry-pick. O
portal e o recibo já vinham com os conflitos resolvidos entre si. O
pagamento na porta partiu do `ddb3dba5` (antes do #384) e só conflitou na
lista de specs de integração: as duas linhas ficaram.

| Commit | Subpasso |
| --- | --- |
| `042aa2fa` | 3.4: uma saída física por vez no portal e a próxima saída como reserva |
| `984da4d2` | 3.6, servidor: canal de mudanças com LISTEN/NOTIFY e revogação sem clique |
| `053ffb34` | 3.6, revisão: exceções exatas da migration do aviso, com prova em PostgreSQL 18 |
| `ee96cd58` | 3.6, portal: a mudança chega sem toque, com faixa de conexão própria |
| `b81f0a83` | 6.3: recibo canônico e histórico de corridas na doca |
| `5d1710bd` | 6.4: corridas no caixa e o aviso `cash_register.delivery_run.updated` |
| `9388bf8d` | 3.4 sobre o 5.1: a saída na tela é a corrida que `activeRunOf` dá |
| `e6c15baf` | Fixture do 3.3: a corrida da tentativa 1 sai antes da atual |
| `2cece91f` | 4.1: tabela da declaração da porta, revisão a revisão |
| `5fcd293b` | 4.2: a porta lida pela vista única (PAY05) para portal e Central |
| `0db8f457` | 4.3: o pagamento da porta vira declaração conferida sob trava (3.7 incorporado) |
| `260b47d6` | Fixture do canal: URL de banco sem senha |

### Portal, 3.4: uma saída física por vez (V3-RUN01)

- A vista agrupa as paradas abertas pela saída física
  (`DeliveryOrder.runId`), no módulo puro `courier-portal-departure.ts`.
  Paradas de outra saída não entram nem na lista nem na volta.
- As paradas atribuídas a quem já tem uma saída na tela viram
  `view.reservation`, "Próxima saída — retirar na loja". Levam código,
  bairro e itens; nome, telefone e endereço ficam de fora.
- **Troca pelo `activeRunOf` (`9388bf8d`).** O 3.4 tinha uma regra própria
  com um TODO para o 5.1. Agora o retrato do portal lê o estado físico com
  `readCourierRunStates`, no mesmo `RepeatableRead`, e a vista usa a
  corrida e a fase que `activeRunOf` devolve: a mesma resposta do despacho,
  da liberação e da Sinapse.
  - Diferença que isso corrige: uma corrida superada por outra saída (a
    pessoa esteve na loja depois dela) deixava de estar ativa no despacho,
    mas o portal ainda a mostrava como "voltando".
  - O grupo legado sem `DeliveryRun` continua pela fase das próprias
    paradas, porque `activeRunOf` só conhece linhas de corrida.
  - Testes novos em `courier-portal-departure.spec.ts`:
    - a corrida superada não aparece;
    - a vista usa a corrida e a fase dadas, nunca decide outra;
    - o legado continua funcionando;
    - para as mesmas linhas, o portal e o despacho respondem a mesma
      corrida.
- **Fixture do 3.3 corrigido (`e6c15baf`).** O teste V3-RUN03 criava a
  corrida da tentativa 1 depois da R2, com a hora de saída mais nova. Pela
  regra 1 do 5.1, isso diz que o entregador esteve na loja depois da R2, e
  a parada entregue saía da vista. A integração do portal pegou isso: 1 de
  53 falhando. A corrida antiga agora sai 3 h antes, como na vida real. A
  assertion não mudou.

### Portal, 3.6: canal de mudanças

- **Migration `20260928090000_courier_portal_notify`:**
  - `pg_notify` só no COMMIT e só quando a revisão sobe;
  - o aviso leva só ids e a revisão;
  - revogar, mudar o prazo ou apagar o link avisa `revoked:<linkId>` sem
    mexer na revisão.
- **Política de release.** As três instruções bloqueadas (duas funções e o
  bloco DO) ganharam exceção exata, com o hash da instrução e do arquivo,
  depois do drill em PostgreSQL 18.4: 32 grupos PASS e zero findings na
  janela das migrations da V3.
- **Rota `GET /public/v1/run/:token/changes?after=`:**
  - usa os mesmos guards e o mesmo 404 do portal;
  - segura até 25 s;
  - revogação ou desativação durante a espera vira o 404 do guard
    (V3-SYN07);
  - com a instância cheia, responde 503 com `Retry-After`.
- **Portal:**
  - um long-poll por vez, com o cursor da revisão na tela (V3-SYN04);
  - `pagehide` aborta e o `pageshow` do bfcache religa com um laço só
    (V3-SYN12);
  - resposta de laço parado não mexe em nada (V3-SYN08);
  - faixa de conexão separada do aviso da página.
- **Achado da integração (`260b47d6`).** O spec novo do canal usava uma URL
  de banco com senha, e o gate parou na etapa 6 (credenciais de fixture). A
  senha saiu; o teste só precisa de host, porta e banco.

### Recibo, 6.3 e 6.4: doca e caixa

- **Doca (6.3).** O inspetor ganha o recibo (`RunReceiptView`) e o
  histórico de corridas (`RunHistoryList`), carregados sob demanda e com a
  parte de texto `runReceipt`. O recibo mostra:
  - estado financeiro e "Revisão N de M";
  - o operador pelo nome;
  - espécie, com o fundo como custódia fora do caixa;
  - pendências e a linha do tempo das revisões;
  - a remuneração num bloco separado.

  Não imprime "Contado R$ 0,00" quando não há nada a receber (V3-FIN04) nem
  "acertada" numa corrida pendente (V3-FIN05).
- **Caixa (6.4).**
  - "O que precisa de você" ganha as corridas que esperam o caixa, com o
    mesmo recibo numa gaveta.
  - O detalhe do caixa ganha "Recolhimentos neste caixa".
  - A API avisa `cash_register.delivery_run.updated`, só com ids, depois do
    commit.
- **Peso.** `/app/delivery` foi de 408.755 B para 408.588 B. `/app/cash`
  foi de 361.344 B para 362.260 B, com teto de 409.600 B. A checagem de
  fecho estático reprova se `RunReceiptView`, `RunHistoryList` ou
  `CashDeliveryRuns` entrar na carga inicial.

### Pagamento na porta, 4.1 a 4.3

- **4.1: tabela `DeliveryDoorDeclaration`.** Migration aditiva
  `20260928120000_declaracao_da_porta`, sem função, gatilho nem DO; a
  política de release não acusa nada.
  - Sete CHECKs nomeadas, escritas para não deixar NULL passar.
  - Registrada em isolamento de tenant, impressão financeira, retenção
    (AUDIT, 1.825 dias) e no inventário LGPD.
- **4.2: uma vista só da porta (`doorPaymentView`), para portal e Central.**
  "Já pago" só com prova:
  - o carimbo da baixa;
  - a conta sem saldo;
  - ou, sem conta, uma cobrança PAID/SETTLED do ticket.

  A intenção online sozinha vira `ONLINE_PENDING` (V3-PAY05). Pagamento na
  conta com entrega emite `delivery.updated`.
- **4.3: o "Concluir" leva o envelope v2.** O corpo traz a intenção, a
  base que o entregador viu e o pagamento, e o servidor confere dentro da
  transação do incremento 2, depois das travas conta → entrega.
  - Base diferente: 409 `COURIER_PAYMENT_BASIS_CHANGED`, sem escrita
    (V3-PAY06/PAY10).
  - Forma que a loja desligou: 400, também no corpo antigo (V3-PAY09).
  - `recordDoorDeclarationWithin` é o único escritor da declaração.
  - A correção `POST …/stops/:deliveryId/payment` permite no máximo 3
    revisões, antes do recolhimento.
  - O Recolher usa a declaração da tentativa atual: a divisão em formas
    vira as partes da baixa, e o "não recebido" planeja NOT_RECEIVED sem
    resolução.
  - Nenhum dinheiro se move pelo portal: nada de `settledAt`,
    `ExternalPaymentRecord` ou conta alterada.
- **Portal (3.7 incorporado).**
  - O botão diz o que declara, por exemplo "Concluir · recebi R$ 70,00 em
    dinheiro".
  - A base fica congelada no toque: mudou antes de soltar, nada sai
    (V3-PAY10).
  - "Código conferido · conclusão pendente", com o "Conferir envio"
    levando o mesmo envelope (V3-CMD04).
- **Decisões do projeto adotadas:** D1 (formas da porta por canal), D2
  (até 3 correções auditadas) e D4 (Pix online não confirmado nunca vira
  cobrança padrão).
- **Mudança de comportamento para o portal antigo:** a política de formas
  da loja passou a valer também para o corpo antigo `{paymentMethod}`.
- **Ficou para o 4.4 e o 4.5:**
  - ocorrência no "não recebido" e no parcial;
  - o parcial ainda é planejado como desconhecido (`UNDERPAID_DECLARED`);
  - a soma acima do saldo (`DECLARED_ABOVE_DUE`) vira custódia;
  - pré-pago provado com dinheiro declarado vira `DOUBLE_PAID`;
  - `attemptEndedAt` e as ocorrências entram no hash do resumo.
- **Peso do portal: 180 B de folga.** O JS total do menu (loja e portal,
  brotli q11) mediu 155.468 B de 155.648 B depois do 4.3. O limite não
  sobe. Abrir espaço com código é a próxima tarefa, antes de qualquer tela
  nova no portal (4.7, 6.6, 6.7).

### Segundo achado da integração: o contrato das tabelas sem revisão (`31eeb67b`)

A primeira rodada do gate no `260b47d6` reprovou na integração: 1 de 961
testes. O 4.2 passou a ler `BranchSettings` e `Order` sem revisão, e o
contrato do 3.6 exigia que o único gatilho nessas tabelas fosse o aviso do
link. As duas já tinham regras de negócio anteriores ao portal:
- `money01_sync_branch_regionalization_from_settings`;
- `invalidate_reconciliation_for_changed_target`.

O contrato agora lista cada gatilho com a função que ele executa. A lista
continua exata: nenhum gatilho chama a revisão do portal, e um gatilho novo
nessas tabelas reprova.

No mesmo commit entrou um **teste novo do V3-SYN05** no canal. A mesma
escrita de `waiveDeliveryCode` (o CAS e as colunas da liberação) acorda o
pedido segurado pelo aviso, sem a releitura de 60 s. Numa variante sem a
coluna `deliveryCodeWaivedAt`, o teste falha; a saída ficou guardada no
rascunho da sessão.

Os agentes do 4.4–4.5 e do 6.5, que partiram do `0db8f457`, foram avisados
para trazer os dois consertos por cherry-pick.

### Gate deste lote

`pnpm gate:local -- --required --fail-fast` no `31eeb67b`: **OK, 53 etapas
verdes em 25,6 min.**
- Unitários: 653 suítes, 9.077 testes.
- Integração: 125 suítes, 962 testes.
- Menu: 936/936. Web: 3.533/3.533.
- `pnpm test:e2e`: 6 suítes, 19/19.
- Peso de `/app/delivery`: 398,97 KiB de 400. A checagem "nada do recibo no
  fecho estático de /app/delivery nem de /app/cash" passou.
- JS total do menu: 155.468 B de 155.648 B.

**Matriz: de 26 para 45 aprovados.** Entraram:
- V3-RUN01;
- V3-SYN04, SYN05, SYN06, SYN07, SYN08 e SYN12;
- V3-CMD04;
- V3-PAY01, PAY02, PAY05, PAY06, PAY08, PAY09 e PAY10;
- V3-FIN02, FIN04 e FIN05;
- V2-U22.

Continuam parciais, com o motivo na matriz:
- V3-PAY03 e PAY04: a ocorrência e a baixa parcial são do 4.4/4.5;
- V3-FIN03: a correção da contagem é do 6.5.

## Incremento 8, subpasso 8.2: fiação de dados do AI04

Commit `e2d8de7` (código e testes), sobre `21cddfa`; depois o merge da base
`4700860` (revisão PG18 das migrações V3 e PR #381) em `c1da120`. Nenhuma
migração, nenhuma rota nova.

**O que mudou**
- **Predicado único `departureEligibility`** (`delivery-kitchen-schedule.ts`):
  parceiro, agenda e pedido PRONTO (`Order.status` READY/DELIVERED), nessa
  ordem. O despacho manual usa no clique (recusa) e nas outras paradas
  (`skipped` com o motivo). A Sinapse usa para tirar do plano as de parceiro
  e as agendadas antes da janela, e para chamar de "observado": pronto
  observado agora exige o pedido PRONTO para o despacho **e** a hora das
  comandas.
  - Comandas prontas com o pedido ainda não PRONTO: previsão, com nota.
  - Pedido PRONTO sem hora de comanda: desconhecido, com nota. Pronto sem
    hora não vira "agora".
  - Entrega sem pedido continua desconhecida na Sinapse. O despacho a
    libera, mas a Sinapse não afirma "pronto" sem ter visto.
- **Presença pela corrida devolvida** (`availableBasis: 'returned'`): quem
  está ON_ROUTE, tem a última corrida com `returnedAt` (o Recolher) e nenhuma
  parada DISPATCHED está na loja. Uma leitura por entregador em rota, pelo
  índice; `distinct` do Prisma leria o histórico inteiro.
- **`forecastExpired` vindo dos dados**: o retrato marca a previsão vencida.
  Fora da virada do minuto ela aparecia como o minuto seguinte e passava por
  previsão futura. O sinal vai no DTO da parada.
- **`blockedBy` na dica da cozinha** (`KITCHEN` | `COURIER` | `UNKNOWN`). O
  KDS diz "a corrida espera o entregador" quando é ele quem segura. O entregador
  ausente com volta vencida ou sem hora segura a saída, mesmo com previsão
  vencida na cozinha (caso do desenho).
- **Textos do cartão na parte `sinapse`** (`pt-BR.sinapse.ts`,
  `en-US.sinapse.ts`), carregada com o chunk do cartão. As chaves continuam
  `delivery.sinapse.*`. Frase nova: "previsão vencida, ainda em preparo".
- **O cartão só monta em ASSIST**: o instantaneo do mapa leva
  `sinapse: { mode }` (a mesma regra do serviço, `arrival-mode.ts`, pura) e a
  doca só monta o cartão quando é ASSIST. Em OBSERVE nem o chunk nem a
  consulta saem.
- Amostras de preparo rotuladas `ticket-duration-approx` (20.3).
- `INPUTS_VERSION` v2: a entrada digerida leva `forecastExpired`, e a volta
  registrada entra como `now`.

**Vermelho → verde**
- `arrival-data.service.spec.ts` contra o serviço antigo: 7 falhas (presença
  `returned`, as quatro de prontidão pelo predicado, `forecastExpired` e o
  rótulo 20.3, mais a contagem de consultas escopadas). Verde depois.
- `arrival.integration.spec.ts` contra o código antigo: 4 falhas (predicado,
  previsão vencida com volta vencida fora da virada do minuto, entregador
  recolhido com parada atribuída, versão v2). Verde depois.
- Web: `catalog-core-parts-contract` (parte `sinapse` e gate por modo),
  `sinapse-departures` (previsão vencida) e `kds-departure-hints`
  (`blockedBy`).

**O que rodou** (Node 22.23.2, Postgres 16 e Redis locais)
- API: unitários 648 suítes, 9.020 testes; integração 119 suítes, 926
  testes; e2e 5 suítes, 17 testes; tipos OK; orçamento de lint 897 (igual).
- Web: `node --test ./src/lib/*.test.mjs` 3.496 testes; typecheck OK; build
  e orçamento de peso.
- `check-tenant-query-scoping` OK. `gate:local --required --fail-fast`:
  53 etapas verdes em 25,0 min no `c1da120` (o merge da base sobre `e2d8de7`).

**Peso**
| Rota | Antes | Depois |
| --- | --- | --- |
| `/app/delivery` | 399,17 KiB | 398,25 KiB (−0,92) |
| Configurações | 389,95 KiB | 390,11 KiB (+0,16) |
| Cozinha | 359,10 KiB | 359,30 KiB (+0,20) |
| Entrada | 162,15 KiB | 162,20 KiB (+0,05) |

As subidas vêm do núcleo do catálogo (uma frase do KDS em cada idioma) e dos
dois loaders da parte nova no `i18n/index.ts`; nenhuma UI nova em rota.

**Desvios do projeto**
- Entrega sem pedido continua `unknown` na Sinapse (o desenho não fala dela).
- `blockedBy: 'UNKNOWN'` quando o entregador volta numa hora prevista e a
  cozinha não tem hora comparável.
- A base `reported` (relato "Voltei" sozinho) não entrou: o relato continua
  fora da presença, como era.
- O `SINAPSE_ARRIVAL_MODE` continua lido do ambiente como antes (ASSIST ou
  OBSERVE). As três camadas são o 8.3.

**Ambiente**: o `gate:local` exige `shellcheck` (instalado pelo apt) e
histórico completo do git (o clone raso não tem os commits que os contratos de
convergência leem; `git fetch --unshallow`).

## Incremento 8, subpasso 8.3: modo em três camadas e configuração da filial (AI09)

Commits `fd4c574` (código, testes, drill e exceção) e `8faca27` (evidência
PG18).

**AVISO DE IMPLANTAÇÃO (PD6), agora efetivo.** O modo da Sinapse é o menor
entre três camadas: o teto do ambiente (`SINAPSE_ARRIVAL_MODE`), a chave do
tenant (`SINAPSE_ARRIVAL_ASSIST_ENABLED`, padrão desligada) e o modo da filial
(`SinapseArrivalBranchConfig.mode`, padrão OBSERVE).
- Um ambiente que hoje define `SINAPSE_ARRIVAL_MODE=ASSIST` **cai para
  OBSERVE**. Volta a ASSIST quando a chave do tenant for ligada (Configurações ›
  Usuários › Recursos da conta, com `tenant.manage`) e a filial pedir ASSIST
  (Configurações › Sinapse Chegada, com `delivery.config.manage`).
- `SINAPSE_ARRIVAL_MODE` agora é validado no boot: `OFF`, `OBSERVE` ou
  `ASSIST`, sem distinguir maiúsculas. Ausente vale OBSERVE. Qualquer outro
  valor **recusa o boot** em vez de virar OBSERVE em silêncio.

**O que mudou**
- **Migrações aditivas.**
  - `20260928120000_sinapse_chegada_config_da_filial`: tipo
    `SinapseArrivalMode`, tabela com o modo e as regras de espera, CHECKs das
    faixas e FK composta com a filial (CASCADE). Sem backfill e sem finding.
  - `20260928120100_sinapse_chegada_chave_do_tenant`: sozinha, o valor
    `SINAPSE_ARRIVAL_ASSIST_ENABLED` em `TenantFeatureFlagKey`. Uma finding
    `alter-type-add-value`, com exceção exata em `release-candidate.mjs` depois
    da prova PG18.
- **`resolveArrivalMode`** puro (`arrival-mode.ts`): o menor das três camadas
  e qual delas o segura (`limitedBy`). O carregador lê a chave do tenant e a
  linha da filial a cada computação, sem cache. Com o ambiente em OFF não lê
  nada.
- **OFF não lê nem grava.** `departures` devolve `mode: 'OFF'` com
  `missing: ['sinapse:off']`, sem retrato, plano ou registro, e as dicas da
  cozinha voltam vazias.
- **`/action`**:
  - com a Sinapse em OFF: 409 `SINAPSE_MODE_OFF`;
  - decisão registrada fora do ASSIST: 409 `SINAPSE_DECISION_NOT_SHOWN`, para
    ACCEPTED, OVERRIDDEN e IGNORED. Antes, uma decisão OBSERVE podia ser
    aceita e reservar paradas.
- **Rotas de configuração** (`GET`/`PUT /delivery/sinapse/config`):
  - leitura com `delivery.view`; escrita com `delivery.config.manage`;
  - `If-Match` da revisão (428 sem ele, 412 revisão velha), e `"0"` cria a
    linha;
  - idempotência REQUIRED (`sinapse.arrival.config`);
  - motivo obrigatório ao mudar o modo;
  - ASSIST acima do teto é 400 `SINAPSE_MODE_ABOVE_CEILING`, nomeando ENV ou
    TENANT;
  - auditoria `sinapse.arrival.config.changed` com antes e depois na mesma
    transação;
  - aviso realtime `delivery.sinapse.config.changed {revision}` só depois do
    commit.
- **As regras entram no cálculo.**
  - Espera na loja, atendimento e volta vão para `planRuns`.
  - A folga de coleta vai para a dica da cozinha.
  - Paralelismo, fallback de preparo e velocidade da estimativa vão para o
    retrato.
  - As regras entram no digest da decisão.
- **A chave do tenant** entra no livro de flags existente. Só pode ser ligada
  com o teto do ambiente em ASSIST (`globalmentePermitida`), e não com
  `AI_MODE`.
- **O instantâneo do mapa** usa as três camadas quando o ambiente está em
  ASSIST. Com o teto abaixo, ele diz o teto sem ler o banco a cada poll.
- **Web.**
  - A aba "Sinapse Chegada" nas Configurações aparece com
    `delivery.config.manage`.
  - O painel é buscado por `import()` e tem a parte de locale própria
    `sinapseConfig`.
  - Seções Modo (três camadas, modo efetivo, quem segura, motivo) e Regras
    (seis números com o padrão ao lado, mais a volta).
  - O PUT usa `If-Match` e uma chave por gesto; o 412 relê.
  - A chave do tenant aparece em Recursos da conta.
  - `apiFetch` foi exportado para a chamada morar no chunk lazy.

**Vermelho → verde**
- Antes do 8.3 não existia OFF, nem camada de tenant ou filial, nem rota de
  configuração. Os testes novos de modo, rotas e migração não têm como rodar
  no código antigo (módulos, tabela e rotas não existiam), então o vermelho é
  estrutural.
- A regressão de comportamento que o 8.3 fecha: uma decisão OBSERVE podia
  receber ACCEPTED. Hoje isso dá 409 no spec unitário, na integração e no
  controller.

**O que rodou**
- API:
  - unitários: 649 suítes, 9.030 testes;
  - integração: 119 suítes, 930 testes (4 cenários novos do 8.3: duas filiais
    com modos diferentes, interruptor global com zero registros, configuração
    completa e "ligar o ASSIST não muda nada comercial nem financeiro");
  - e2e: 6 suítes, 20 testes (novo `sinapse-arrival-config.e2e-spec.ts`: 403,
    428, chave de idempotência ausente, faixa, replay, 412, ASSIST acima do
    teto do tenant);
  - tipos OK; lint 897 (igual).
- Tabela-verdade das 18 combinações (`arrival-mode.spec.ts`).
- Web: 3.502 testes; typecheck OK; lint de hooks 37/39.
- `check-tenant-isolation`: 168 modelos, 65 relações críticas, 121
  constraints validadas.
- Revisão PG18
  ([registro](../../releases/evidence/migration-sinapse-chegada-review-2026-09-28.md)):
  32 grupos PASS no `fd4c574`, com o runner final.
- `gate:local --required --fail-fast`: 53 etapas verdes em 24,9 min no `8faca27`.

**Peso**
| Rota | 8.2 | 8.3 |
| --- | --- | --- |
| `/app/delivery` | 398,25 KiB | 398,24 KiB |
| Configurações | 390,11 KiB | 390,62 KiB (+0,51: botão da aba, loader lazy, rótulo da chave do tenant) |
| Entrada | 162,20 KiB | 162,26 KiB |

**Desvios do projeto**
- O painel usa a parte `sinapseConfig`, e não a `sinapse` do cartão da doca:
  quem abre a doca não baixa o painel, e quem abre o painel não baixa o
  cartão.
- As colunas de capacidade, qualidade e matriz do desenho §2.1 não entraram
  nesta tabela. Cada uma chega por migração aditiva no seu subpasso
  (8.4–8.6).
- Pedir OBSERVE ou OFF com o teto abaixo é aceito: é preferência da filial
  para quando o teto subir. Só ASSIST acima do teto é recusado.
- O instantâneo do mapa não lê a filial quando o ambiente está abaixo de
  ASSIST. Nesse caso uma filial em OFF com o ambiente em OBSERVE aparece como
  OBSERVE no instantâneo; o modo exato está em `GET /delivery/sinapse/config`.

## Incremento 8, subpasso 8.4: capacidade por entregador (AI03)

Commit `37f1d7a`.

**O que mudou**
- **Migração aditiva** `20260928130000_sinapse_chegada_capacidade`, sem
  finding:
  - `Courier.capacityUnits` e `Courier.maxStops`, anuláveis; NULL herda;
  - `SinapseArrivalBranchConfig.defaultCapacityUnits` (6) e
    `defaultMaxStops` (4);
  - CHECKs 1–50 e 1–10, com `NOT VALID` + `VALIDATE` nas tabelas existentes.
  - Nenhuma coluna de remuneração é tocada.
- **A unidade tem nome**: "itens (aprox.)", a soma das quantidades dos itens,
  não volume nem peso. Vale para o retrato, o DTO, o cartão e as
  Configurações.
- **Retrato**: o cadastro do entregador vence o padrão da filial, que vence o
  do sistema. Cada número diz de onde veio (`capacitySource`,
  `maxStopsSource`: COURIER, BRANCH ou SYSTEM).
- **Plano**:
  - cada corrida traz
    `capacity {unit: 'ITEMS_APPROX', load, limit, limitSource, stops, maxStops, maxStopsSource}`;
  - `STOP_UNPLACED` de CAPACITY traz `units` (a parada) e `limit` (o maior
    limite da frota); o de MAX_STOPS traz `maxStops`.
- **Cadastro**:
  - `POST` e `PATCH /delivery/couriers/:id` aceitam `capacityUnits` e
    `maxStops`; `null` limpa (volta a herdar);
  - a permissão continua `delivery.courier.manage`;
  - a trilha `courier.updated` ganha `metadata.changed`, com só os campos que
    mudaram;
  - a remuneração fica igual (provado no e2e).
- **Web**:
  - o cartão mostra "5 de 8 itens (aprox.) · 1 de 4 paradas", e o motivo
    CAPACITY diz "10 itens (aprox.), e o maior entregador leva 6";
  - no painel das Configurações, o padrão da filial entra nas regras e há uma
    tabela de capacidade por entregador (vazio = herda, com o padrão no
    placeholder; veículo só leitura). Edita com `delivery.courier.manage`;
    sem ela, só mostra.
- **Spec de fronteira** (a pendência do AI09): nenhum arquivo de
  `core-ai/arrival` ou `core-ai/routing` importa pagamento, cobrança, caixa,
  canal, integração ou loja pública. A única exceção é a leitura pura da
  política de agendamento do canal, que já existia.
- **Drill PG18**: as janelas da V3 e da Sinapse foram separadas pelo prefixo
  de data (a da V3 continua com exatamente os seus quatro arquivos). A prova
  foi refeita no `37f1d7a` com a migração nova na janela da Sinapse:
  - 32 grupos PASS;
  - política PASS nos três arquivos;
  - a janela V3 continua PASS.
  - A evidência do 8.3 continua sendo a do `fd4c574`; a nova está em `docs/releases/evidence/migration-sinapse-chegada-local-2026-09-28-capacidade.json`.

**Vermelho → verde**
- Antes, todo entregador levava 6 e 4 (constantes), e o plano não tinha como
  preferir o maior.
- O teste de integração com capacidades 2 e 8 e uma parada de 5 itens não
  tinha como passar: não havia coluna nem leitura.
- O `STOP_UNPLACED` de CAPACITY ganhou números; o teste que prendia o
  contrato antigo foi atualizado para o contrato novo (asserção mais forte).

**O que rodou**
- API:
  - unitários: 651 suítes, 9.050 testes;
  - integração: 119 suítes, 931 testes (novo: capacidade 2 e 8, e a parada
    de 5 vai para o de 8 com carga, limite e fonte no DTO; sem o grande, o
    motivo diz 5 e 2);
  - e2e: 6 suítes, 21 testes (novo: PATCH 403 sem
    `delivery.courier.manage`, 400 fora da faixa, remuneração igual, trilha
    só com a capacidade, o plano lendo 8 do COURIER e, depois do `null`, 6 da
    BRANCH);
  - tipos OK; lint 897.
- Web: 3.505 testes; typecheck OK.
- Isolamento de tenant OK; escopo de tenant OK.
- `gate:local --required --fail-fast`: 53 etapas verdes em 25,7 min no `37f1d7a`.

**Peso**
| Rota | 8.3 | 8.4 |
| --- | --- | --- |
| `/app/delivery` | 398,24 KiB | 398,23 KiB |
| Configurações | 390,62 KiB | 390,60 KiB |

**Desvios do projeto**
- A seção de capacidade mora no mesmo painel lazy (seções Modo, Regras e
  Capacidade). Para não passar mais uma prop pela casca das Configurações, o
  painel lê `delivery.courier.manage` do usuário; a API é quem barra.
- O motivo CAPACITY diz o MAIOR limite da frota que entrou no plano, não o de
  cada entregador: a pergunta do operador é "alguém leva isso?".

## Incremento 8, subpasso 8.5: qualidade na chegada (AI05 e AI06)

Commits `e037512` (código, testes e drill), `635fecf` (prova PG18) e
`6c2ff43` (um acento de comentário que a adoção de i18n contava), sobre o
merge da base `f825e74`.

**Merge da base no meio do subpasso.** A `permis/gracious-albattani-ej9gob`
avançou (portal 3.4/3.6, recibo 6.3/6.4, porta 4.1–4.3, 5.1 e 5.6). O merge
`f825e74` resolveu treze conflitos juntando os dois lados:
- partes de locale `sinapse`/`sinapseConfig` e `deliveryOnDemand`/`runReceipt`;
- `apiFetch` exportado pelos dois motivos;
- exceções de migração: as três do aviso do portal e a da chave do tenant
  (48 no total, 23 presas ao arquivo inteiro);
- inventário de idempotência: correção da porta e configuração da Sinapse
  (299 rotas, 249 REQUIRED);
- no retrato da Sinapse ficam as duas regras: a volta prevista vem da corrida
  fisicamente ativa (`activeRunOf`, 5.1), e a presença registrada continua
  na base `returned` (8.2). Elas não se contradizem: a corrida recolhida não
  é ativa, e a presença exige `returnedAt`, não o relato do motoboy.
- A primeira resolução do `i18n/index.ts` perdeu a abertura de um
  comentário. Os testes da web pegaram (33 arquivos sem carregar), e a
  correção foi para o próprio merge antes de qualquer push.

**O que mudou**
- **Migração aditiva** `20260928140000_sinapse_chegada_qualidade`, sem
  finding:
  - `SinapsePackagingProfile`: nome, limite de 1 a 240 min depois de pronto
    (ou nenhum), até 8 marcas e até 8 marcas incompatíveis, ativa, revisão;
  - `SinapseQualityRule`: alvo CATEGORY ou PRODUCT (um por filial), limite,
    embalagem, marcas, ativa, revisão; a CHECK `says_something` recusa regra
    que não diz nada (inclusive com `tags` NULL);
  - FK composta da regra para a embalagem **da mesma filial**, com RESTRICT:
    a embalagem não some debaixo de uma regra;
  - `qualityLimitPolicy` (WARN) e `loadCompatibilityPolicy` (WARN) na
    configuração da filial.
- **Perfil efetivo, puro** (`arrival-quality-profile.ts`):
  - a regra do produto vence a da categoria;
  - o limite é o menor entre o da regra e o da embalagem;
  - as marcas são a união das duas; as incompatíveis vêm da embalagem;
  - o id é o conteúdo (`profile:<hash>`), então o digest muda quando, e só
    quando, a regra efetiva muda.
- **Retrato.**
  - Lê regras e embalagens ativas a cada cálculo, sem cache.
  - A regra cujo alvo sumiu é ignorada e aparece como
    `quality:rule:<id>:target-missing`.
  - Cada parada leva `quality` (ids, menor limite, marcas).
  - Sem regra, diz em nota que o nível é UNKNOWN.
- **Indicador e plano.**
  - `riskIndicator` recebe `profiles` e `packagingIds` de verdade (antes era
    `[]` para sempre).
  - O planejador recebe limite e marcas por parada. ENFORCE liga
    `enforceQualityLimit`, e SEPARATE liga `separateIncompatibleLoads` (as
    travas do 8.1).
  - Com WARN, o padrão, o serviço anota a corrida sem mudar o plano:
    `QUALITY_LIMIT_WARN {stopId, minutesAfterReady, limitMinutes}` e
    `LOAD_INCOMPATIBLE_WARN {stopId, otherStopId, tags}`.
  - `STOP_UNPLACED` de QUALITY_LIMIT leva `limitMinutes`.
  - Entradas `v3`; o registro ganha `dataQuality.quality` (perfis, paradas com
    perfil, políticas).
- **`qualityDetail` no DTO da parada**:
  `{level, source, confidence, limitMinutes, minutesAfterReady, sampleSize, minSamples, observedIssueRate, incompatibleTags}`.
  - Sem regra: `UNKNOWN`, `NONE`, limite nulo, taxa nula, `minSamples` 20.
  - Não há fonte de ocorrências nesta base, então a taxa é sempre nula e a
    amostra, 0. Nada é inventado.
- **CRUD** (`GET /delivery/sinapse/quality`; `POST` e `PUT /:id` de
  `packaging` e de `rules`):
  - ler é `delivery.view`; escrever é `delivery.config.manage`;
  - o PUT exige `If-Match` da revisão da linha (428 sem ele, 412 velho);
  - idempotência REQUIRED com `execution: 'http'`;
  - marcas normalizadas (sem acento, maiúscula, `_`); marca inválida é 400
    nomeado;
  - o alvo tem de existir **na mesma filial** (400 nomeado); a embalagem da
    regra tem de existir e estar ativa;
  - nome repetido e alvo repetido são 409 nomeados;
  - trilha `sinapse.quality.*.changed` na mesma transação;
    `delivery.sinapse.quality.changed {kind, id, revision}` só depois do
    commit;
  - não há DELETE: desativar é o caminho.
- **Web.**
  - O rótulo virou "risco na chegada: baixo/atenção/alto/sem dado". Antes era
    "confiança da previsão: baixa", o que invertia o sentido de um risco
    baixo.
  - O cartão mostra "limite da loja: N min depois de pronto · chegaria ~M min
    depois" quando o servidor manda.
  - Os motivos novos são traduzidos; parâmetro faltando cai para o texto do
    servidor, como sempre.
  - No painel lazy das Configurações entram as duas políticas nas Regras e a
    seção "Embalagens e regras" (criar, editar, desativar; `If-Match` e uma
    chave por gesto; 412 relê).
- **`check-scientific-language`** passa a ler as partes de locale `sinapse` e
  `sinapseConfig`. Proíbe `°`, "temperatura/temperature" e `%` no texto
  (linhas de comentário ficam de fora). Uma mutação com "60°C, 12%,
  temperatura" deu FAIL nas três regras.
- **Drill PG18.**
  - A janela da Sinapse agora é escolhida por nome (`_sinapse_chegada_`): a
    4.1 da base (`20260928120000_declaracao_da_porta`) divide o carimbo da
    primeira migração da Sinapse.
  - A janela V3 exclui, nomeada, essa migração de outro incremento; o
    deploy do histórico inteiro continua cobrindo todas.
  - Cheque novo `sinapse-chegada-quality-tables-checks-composite-fk-restrict`.

**Vermelho → verde**
- Antes do 8.5 não havia tabela nem leitura de perfil. Os testes de
  integração de "regra de 10 min vira ALTO", "produto vence categoria",
  ENFORCE, QUENTE/CONGELADO e alvo sumido não têm como passar no código
  antigo: o vermelho é estrutural.
- A regressão de rótulo tinha teste prendendo o texto errado ("confiança da
  previsão: alta"). O teste agora exige "risco na chegada: alto" e que
  "confiança" não apareça no plano.

**O que rodou**
- API:
  - unitários: 658 suítes, 9.147 testes;
  - integração: 125 suítes, 975 testes (no gate). Na minha rodada completa
    anterior, `journey-matrix` não carregou: o build da web, que eu rodava em
    paralelo, limpou e refez o `dist` do `@restaurant-os/offline-sync` no
    meio. Sozinha, ela passou (9/9); o gate refez a integração inteira.
    Os cenários novos da Sinapse (`arrival.integration`, 25/25):
    - regra de 10 min vira ALTO, com trilha e aviso depois do commit;
    - perfis e `packagingIds` não vazios com regra; produto vence categoria;
    - ENFORCE tira a parada do plano;
    - QUENTE/CONGELADO: WARN anota, SEPARATE deixa uma de fora;
    - alvo sumido e alvo de outra filial;
  - e2e: 7 suítes, 24 testes (novo: CRUD de qualidade pela porta HTTP com
    login real — 403, 400 sem `Idempotency-Key`, marca e campo inválidos,
    replay 201, 428, 412, alvo de outra filial, regra vazia, 409);
  - tipos OK; lint 897 (igual).
- Web: 3.553 testes; typecheck OK.
- Isolamento de tenant OK (171 modelos, 69 relações críticas, 132
  constraints validadas); escopo de tenant OK.
- `check-scientific-language` PASS (3 escopos, 4 partes da Sinapse).
- Drill PG18 no `e037512`
  ([evidência](../../releases/evidence/migration-sinapse-chegada-local-2026-09-28-qualidade.json)):
  - PostgreSQL 18.4, 35 grupos PASS;
  - janela da Sinapse com os 4 arquivos e 0 findings; janela V3 com os 5.
  - O cheque novo pegou uma diferença do PG18: violar `ON DELETE RESTRICT`
    agora é `23001` (restrict_violation), não `23503`. No PG16 local era
    `23503`. A aplicação não apaga embalagem (não há DELETE), então nada
    muda no código; o cheque prende o código do PG18.
- `gate:local --required --fail-fast` no `6c2ff43`: **OK, 53 etapas verdes
  em 27,9 min**, com a integração inteira (125 suítes, 975 testes). A
  primeira rodada, no `635fecf`, parou na etapa 41 (adoção de i18n) por um
  acento num comentário do arquivo TSX novo; corrigido no `6c2ff43`.

**Peso**
| Rota | 8.4 | merge da base + 8.5 |
| --- | --- | --- |
| `/app/delivery` | 398,23 KiB | 397,94 KiB |
| Configurações | 390,60 KiB | 390,65 KiB |
| Entrada | 162,27 KiB | 162,36 KiB |
| Cozinha | 359,28 KiB | 359,33 KiB |

O 8.5 só acrescenta código nos chunks sob demanda (cartão, painel e parte
`sinapseConfig`); `lib/api.ts` ganhou só tipos. A diferença contra o 8.4 vem
do merge da base (as duas partes novas de locale custam um carregador cada no
chunk de entrada). Não medi o bundle no commit do merge isolado.

**Desvios do projeto**
- **Sem `qualityObservation`.** O desenho previa a coluna com OFF. Esta base
  não tem fonte de ocorrências (4.4/4.5 não chegaram), e uma chave que nunca
  entra no cálculo é o formulário de enfeite que o roteiro proíbe. A
  observação (PD10) fica **bloqueada** até existir a fonte.
- **Uma leitura só.** `GET /delivery/sinapse/quality` devolve embalagens,
  regras e os alvos da filial (nomes de categorias e produtos, teto de 2.000)
  para o seletor. O desenho previa uma leitura por recurso.
- **Sem DELETE.** Desativar é o caminho (a FK é RESTRICT).
- **O aviso WARN é do serviço**, como o `ARC_ESTIMATED`: o planejador não
  muda; ENFORCE e SEPARATE usam as travas que o 8.1 já tinha.
- `STOP_UNPLACED` de LOAD_INCOMPATIBLE não leva as marcas: a violação do
  planejador não diz qual par colidiu, e a frase fala de "outra parada da
  corrida".

## Incremento 8, subpasso 8.6: matriz dirigida do roteirizador (AI01 e AI02)

Commits `d327f83` (código, testes e drill) e `7a68f16` (prova PG18).

**O que mudou**
- **Migração aditiva** `20260928150000_sinapse_chegada_roteirizador`, sem
  finding:
  - tipo `SinapseMatrixProvider` (`OFF`, `MAPBOX`);
  - `matrixProvider` (OFF) e `matrixDailyElementBudget` (0) na configuração
    da filial;
  - CHECK de 0 a 100.000, e `MAPBOX` só com orçamento maior que zero.
- **O contador atômico da cota** foi para `common/quota-window.store.ts`. A
  fronteira da Sinapse proíbe importar a loja pública, e o script Lua, o
  fallback degradado e a memoização da conexão são os mesmos.
  - `reserve` ganhou `amount`: N elementos, inteiros ou nada, também na
    janela vazia. A cotação continua com 1 e o comportamento dela não muda
    (nenhum chamador usa limite 0).
- **`ArrivalMatrixProvider`** (Mapbox Matrix, perfil `driving` de carro):
  - A leitura nunca espera a rede. `view()` devolve o que o cache já tem e
    dispara a busca em segundo plano; a próxima consulta vê as células.
  - Cache por célula dirigida e por filial (coordenadas com 4 casas), 60 min.
  - `fallback_speed` nunca é enviado; o `null` do provedor fica sem rota.
  - Até 25 pontos, a matriz inteira. Acima disso, só a linha e a coluna da
    loja, em pedidos dentro do limite.
  - Antes de cada chamada, reserva **atômica** dos elementos: primeiro o teto
    global por minuto (`SINAPSE_MATRIX_MAX_ELEMENTS_PER_MINUTE`, padrão 0 =
    nenhuma chamada), depois o orçamento do dia da filial.
  - Retentativa: uma só, para rede e 5xx, com espera sorteada de 250 a
    750 ms. Prazo estourado (6 s) e 4xx não repetem.
  - 429 abre o circuito pelo `Retry-After`, preso entre 60 s e 15 min.
  - Três falhas seguidas abrem por 60 s, dobrando até 15 min. O meio-aberto
    deixa passar uma sonda.
  - Um voo por filial e dois no processo. Corpo malformado é UNAVAILABLE e
    nunca lança. O log não leva a URL (o token viaja nela).
- **Retrato e plano.**
  - Com o roteirizador pedido, as células do cache entram por
    `mergeProviderBlocks`, as pernas loja→parada gravadas entram por baixo e
    o resto é estimativa rotulada.
  - Desligado, a matriz é a de sempre.
  - `missing` ganha `matrix:provider:<estado>` quando o provedor está fora,
    sem cota ou com o circuito aberto.
  - Entradas `v4`: o digest das células e o **estado** do roteirizador
    entram na pergunta. Quando as células chegam ou o provedor cai, a
    decisão é outra, e o registro reaproveitado continua sendo a resposta.
  - `dataQuality` do plano ganha `providerArcs`, `estimatedArcs`,
    `unreachableArcs` e `matrixProvider {status, disabledBy, until, oldestCellAgeSec}`.
- **Configuração.**
  - O `PUT` aceita `matrixProvider` e `matrixDailyElementBudget`; `MAPBOX`
    sem orçamento é 400 `SINAPSE_MATRIX_BUDGET_REQUIRED`.
  - A leitura traz `matrix`: estado, qual trava segura (filial, ambiente ou
    token), o teto do ambiente, se há token e o uso do dia.
- **Web.**
  - Seção "Roteirizador" no painel lazy: escolher, orçamento, a frase da
    trava e "Usados hoje: N de M elementos".
  - O cartão diz "perfil carro; para a moto é estimativa" quando há trecho
    do roteirizador, e o motivo da matriz estimada (fora, sem cota, em
    pausa).
  - A regra de qualidade com alvo removido (8.5) também ganhou frase.
- **Despacho manual fora do alcance**: uma prova estática garante que nenhum
  arquivo de `delivery/` importa o adaptador.
- **Drill PG18.** A migração entrou na janela da Sinapse (cinco arquivos,
  por nome). Cheque novo `sinapse-chegada-router-columns-off-by-default-budget-checks`.

**Vermelho → verde**
- Antes do 8.6 não havia adaptador, contador de elementos nem colunas: os
  testes do adaptador, da integração e da configuração não têm como rodar
  no código antigo. O vermelho é estrutural.
- Achado no caminho: a integração do "provedor fora" pegou o plano do
  registro reaproveitado dizendo PARTIAL enquanto o `missing` já dizia
  UNAVAILABLE. O estado do roteirizador passou a entrar no digest, e o teste
  prende isso.

**O que rodou**
- API:
  - unitários: 660 suítes, 9.171 testes (adaptador: 19 cenários; cota com
    `amount`: 3);
  - cota com Redis real (`test:quote-quota:redis`): 3/3, com a reserva de N
    entre duas instâncias;
  - integração: 126 suítes, 979 testes, no gate (nova `arrival-matrix.integration`, 4
    cenários: mão única e a transposta invertendo a ordem, com a decisão
    trocando quando as células chegam; sem rota vira MISSING_ARC e
    `unreachableArcs` 1; 503 duas vezes: 200 com matriz estimada, o motivo em
    `missing` e uma retentativa; filial desligada sem nenhuma chamada);
  - e2e: 7 suítes, 25 testes (novo: MAPBOX sem orçamento 400, fora da faixa 400, com
    orçamento grava, e a leitura e a doca dizem que o ambiente ainda segura);
  - tipos OK; lint 897 (igual).
- Web: 3.557 testes; typecheck OK.
- Isolamento de tenant, escopo de tenant e isolamento da loja pública OK.
- Drill PG18 no `d327f83`
  ([evidência](../../releases/evidence/migration-sinapse-chegada-local-2026-09-28-roteirizador.json)):
  36 grupos PASS; janela da Sinapse com 5 arquivos e 0 findings.
- `gate:local --required --fail-fast` no `7a68f16`: **OK, 53 etapas verdes
  em 32,3 min**, com a integração inteira.

**Não rodou, e por quê**
- **Mapbox Matrix de verdade: BLOQUEADO.** Não há credencial nesta
  execução, e o teste não finge. Ficam sem conferência: o perfil
  (`driving` x `driving-traffic`), o limite de coordenadas por pedido
  (documentado como 25), a taxa de requisições, a cobrança por elemento e os
  termos de cache e armazenamento. Tudo o que o 8.6 prova é contra o
  transporte roteirizado, na fronteira HTTP do adaptador.

**Peso**
| Rota | 8.5 | 8.6 |
| --- | --- | --- |
| `/app/delivery` | 397,94 KiB | 397,97 KiB |
| Configurações | 390,65 KiB | 390,68 KiB |
| Entrada | 162,36 KiB | 162,37 KiB |
| Cozinha | 359,33 KiB | 359,37 KiB |

O código novo da web mora só nos chunks sob demanda (cartão, painel e partes
`sinapse`/`sinapseConfig`). Os +0,03 KiB vêm da lista de dependências dos
chunks sob demanda que o Vite embute no código estático. Os tetos não
mudaram, e `/app/delivery` continua abaixo do valor de partida do incremento
(399,17 KiB).

**Desvios do projeto**
- **Cache por processo.** O orçamento é compartilhado (Redis), mas o cache
  das células e o voo único são por instância, como o desenho previa. Um
  cache de células no Redis fica como passo seguinte.
- **Sem cache de 10 min para trânsito**: o perfil é `driving`, sem
  trânsito, então vale só o TTL de 60 min.
- **Reserva nos dois contadores sem estorno**: se o teto global aceita e o
  orçamento do dia recusa, os elementos do minuto ficam gastos sem chamada.
  O teto por minuto é uma janela curta, e o custo real só existe com
  chamada.
- **O estado do roteirizador entra no digest** (o desenho só previa o
  digest da matriz), pelo achado acima.
