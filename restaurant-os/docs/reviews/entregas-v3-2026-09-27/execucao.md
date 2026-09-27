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
