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
