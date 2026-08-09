# Segregacao de funcao no caixa — migracao operacional de papeis

Runbook do comando `pnpm --filter api rbac:segregate-cash`.
Publico: quem opera a plataforma (suporte/plantao) junto com o dono de cada conta.

---

## 1. Por que a migracao anterior concedeu tudo

Ate 07/08/2026 a chave `cash_register.manage` autorizava sozinha **abrir, fechar,
reabrir, conferir, sangrar e ajustar** o caixa. Quem confere a gaveta era
exatamente quem tira dinheiro dela e quem reescreve o saldo esperado: um
operador sacava e, no mesmo turno, lancava um `ADJUSTMENT` do mesmo valor — o
fechamento bate e a conferencia nao acusa nada.

A migracao `20260807230000_cash_register_duty_segregation` quebrou esse par de
maos em tres chaves:

| Chave                    | O que autoriza                                                           |
| ------------------------ | ------------------------------------------------------------------------ |
| `cash_register.manage`   | abrir, fechar, reabrir, conferir e entrada de dinheiro (`IN`)            |
| `cash_register.withdraw` | `WITHDRAWAL` (sangria), `OUT` (saida) e a retirada da carteira da filial |
| `cash_register.adjust`   | `ADJUSTMENT`: reescrever o saldo esperado sem que dinheiro se mova       |

E entao ela **concedeu `withdraw` e `adjust` a todo cargo que ja tinha
`manage`**, em todos os tenants. Isso foi deliberado e esta escrito no proprio
arquivo de migracao: ninguem podia perder poder no deploy, porque havia turno
aberto do outro lado. O ganho imediato foi a **faculdade** — a partir dali o
dono consegue tirar a sangria de quem confere sem tirar dele o fechamento, o que
antes era impossivel porque tudo vinha grudado na mesma chave.

Conta **nova** ja nasce segregada: `FACTORY_WITHHELD_PERMISSIONS`
(`src/auth/rbac-catalog.ts`) retem `cash_register.adjust` do cargo Caixa nos dois
caminhos pelos quais uma conta nasce (seed do zero e clone da conta-modelo em
`src/tenants/clone-template-roles.ts`).

**O que ficou aberto, e que a reauditoria apontou corretamente:** em conta que
**ja existia**, quem fecha o caixa continua podendo sangrar e ajustar. Faculdade
que ninguem exerce nao protege ninguem.

### Por que isso nao virou uma segunda migracao

Porque a decisao nao e do produto. Revogar `cash_register.withdraw` do Caixa de
um restaurante de tres pessoas pode ser exatamente a governanca que o dono quer;
no restaurante ao lado, onde o Caixa e a unica pessoa no salao depois das 22h, a
mesma revogacao para a operacao. Um `DO $$` silencioso dentro de uma migracao
tomaria essa decisao por todo mundo, de madrugada, sem trilha e sem ninguem para
responder por ela. Por isso a correcao e uma **ferramenta com dry-run,
aprovacao e trilha**, nao uma migracao.

---

## 2. O que o comando faz

Arquivos:

- `services/api/prisma/segregate-cash-duty.ts` — o CLI.
- `services/api/src/database/cash-duty-segregation-plan.ts` — o planejador puro
  (o que revoga, o que preserva, o que bloqueia) e o relatorio em markdown.
- `services/api/src/database/cash-duty-segregation.spec.ts` — prova sem banco.
- `services/api/src/database/cash-duty-segregation-cli.integration.spec.ts` —
  prova contra Postgres (execucao, trilha, sessao, idempotencia).

Em uma frase: **revoga** `cash_register.withdraw` e/ou `cash_register.adjust`
dos cargos escolhidos, grava um `AuditLog` por revogacao e derruba a sessao de
quem foi afetado. Ele **nunca concede** nada — `cash_register.manage` nunca sai.

### Recusas deliberadas

1. **Sem `--execute` nao existe escrita.** O gate e o mesmo da familia de
   scripts destrutivos (`src/database/reset-target-gate.ts`): host **efetivo**
   (`?host=` vence o hostname da URL), alvo explicito, dry-run por padrao.
2. **`--whole-environment --execute` e recusado.** Ler a matriz do banco inteiro
   e legitimo; escrever nele nao, porque a aprovacao e por dono e nao existe um
   ator que assine pela conta dos outros.
3. **`--execute` sem `--actor` e sem `--reason` e recusado.** A evidencia pedida
   pela auditoria e a trilha, e trilha sem quem-e-por-que nao e evidencia.
4. **Guarda do ultimo portador.** Se a revogacao deixaria a conta sem **nenhum
   cargo com usuario** capaz de sangrar (ou de ajustar), a chave fica bloqueada e
   vira aviso no relatorio. So sai com `--confirm-no-holder=<chave>`.
5. **Cargo criado pela conta nao entra por inferencia.** A postura de fabrica so
   vale para cargo de sistema. Cargo proprio do cliente aparece na matriz com
   postura `desconhecida` e so perde chave se o dono o nomear com `--role=`.

### Efeito colateral necessario

A revogacao derruba a sessao de quem esta no cargo (apaga `RefreshToken` e
incrementa `authVersion`). Sem isso a mudanca so valeria no proximo login: o JWT
em maos ainda carrega a permissao antiga.

### Idempotencia

A revogacao e um `deleteMany` por (cargo, chave). Na segunda rodada o vinculo ja
nao existe, o `count` volta zero e entao **nada e auditado e nenhuma sessao e
derrubada** — o segundo `--execute` e silencioso de verdade, nao "silencioso
menos a auditoria".

---

## 3. Ordem recomendada

### Passo 1 — diagnostico do ambiente inteiro (nao escreve nada)

```bash
pnpm --filter api rbac:segregate-cash
```

Sem alvo e sem `--execute`, o padrao e ler **todas** as contas. A saida e o
relatorio em markdown, pronto para copiar. Para uma conta so:

```bash
pnpm --filter api rbac:segregate-cash --tenant=<slug-ou-id>
```

Exemplo de saida (mundo de demonstracao):

```
# Matriz de segregacao de funcao no caixa

- Alvo: [rbac-segregate-cash] escopo=AMBIENTE INTEIRO (TODOS os tenants e filiais deste banco) banco=restaurant_os@localhost:5432 modo=DRY-RUN
- Modo: DIAGNOSTICO (nada foi escrito)
- Chaves elegiveis: cash_register.withdraw, cash_register.adjust
- Cargos alvo: postura de fabrica (cargo de sistema alinhado ao que uma conta nova recebe)

## Conta `demo` -- Restaurante Demo

| Cargo | Chave | Usuarios | manage | withdraw | adjust | Postura de fabrica | Mudanca |
| --- | --- | ---: | :---: | :---: | :---: | --- | --- |
| Proprietario | `owner` | 1 | sim | sim | sim | `cash_register.withdraw` + `cash_register.adjust` | mantem |
| Gerente | `manager` | 2 | sim | sim | sim | `cash_register.withdraw` + `cash_register.adjust` | mantem |
| Caixa | `cashier` | 4 | sim | sim | sim | `cash_register.withdraw` | revogar `cash_register.adjust` |
| Garcom | `waiter` | 9 | - | - | - | nenhuma chave revogavel | mantem |
| Supervisor Noturno | `supervisor_noturno` | 2 | sim | sim | sim | desconhecida (cargo da conta) | mantem |

Revogacoes planejadas:
- `cash_register.adjust` sai de **Caixa** (`cashier`, 4 usuario(s)) -- origem: factory-posture

Avisos:
- Cargo "Supervisor Noturno" (chave supervisor_noturno) foi criado nesta conta e tem
  cash_register.withdraw, cash_register.adjust. A fabrica nao tem postura para ele: o dono
  precisa nomea-lo com --role=supervisor_noturno para que perca alguma chave.
```

### Passo 2 — aprovacao do dono, por escrito

Envie ao dono a secao da **conta dele** (nunca a matriz de outras contas) mais o
texto da secao 4 deste runbook. Guarde a resposta: e ela que o `--reason` vai
citar.

### Passo 3 — execucao, uma conta por vez

```bash
pnpm --filter api rbac:segregate-cash --tenant=<slug> --execute \
  --actor=<e-mail de quem executou> \
  --reason="aprovacao do dono em <data>, <onde esta o registro>"
```

Escolha explicita do dono (quando ele quer alem da postura de fabrica):

```bash
pnpm --filter api rbac:segregate-cash --tenant=<slug> --execute \
  --role=cashier --role=supervisor_noturno \
  --revoke=cash_register.withdraw,cash_register.adjust \
  --actor=... --reason=...
```

Flags:

| Flag                               | Efeito                                                                               |
| ---------------------------------- | ------------------------------------------------------------------------------------ |
| `--tenant=<slug\|id>`              | alvo. Obrigatorio para escrever.                                                     |
| `--whole-environment` (ou `--all`) | so leitura; recusado com `--execute`.                                                |
| `--execute`                        | liga a escrita. Sem ela, nada e gravado.                                             |
| `--revoke=<chaves>`                | limita as chaves elegiveis. Aceita `withdraw`/`adjust` como atalho. Padrao: as duas. |
| `--role=<chave>` (repetivel)       | nomeia os cargos. Sem ela, vale a postura de fabrica.                                |
| `--confirm-no-holder=<chave>`      | destrava a guarda do ultimo portador.                                                |
| `--actor=<e-mail>`                 | quem executou. Obrigatorio com `--execute`.                                          |
| `--reason="..."`                   | onde esta a aprovacao. Obrigatorio com `--execute`.                                  |

Se `--actor` for o e-mail de um usuario **daquela conta**, o `AuditLog.userId`
aponta para ele; se for um operador de plataforma, o `userId` fica nulo e o
nome continua em `metadata.actor` — o que nao acontece e inventar um `userId`
que aponte para gente de outra conta.

### Passo 4 — reconferir

```bash
pnpm --filter api rbac:segregate-cash --tenant=<slug>
```

A coluna `Mudanca` deve dizer `mantem` em todas as linhas. Esse relatorio, junto
com as linhas de `AuditLog` (`action = role.permission_revoked`, entidade
`Role`), e a evidencia da matriz final que a auditoria pediu.

---

## 4. Pedido exato ao dono

> **Assunto: sua aprovacao para separar as funcoes do caixa**
>
> Ate agora, no seu sistema, uma unica permissao dava ao cargo o direito de
> **fechar o caixa**, de **fazer sangria** (tirar dinheiro da gaveta) e de
> **ajustar o saldo esperado** (mudar o valor que o sistema espera encontrar na
> gaveta, sem que dinheiro nenhum se mova). Quem faz as tres coisas pode cobrir
> a propria diferenca: tira o dinheiro e, em seguida, ajusta o esperado para
> baixo. O fechamento fecha certinho e a conferencia nao acusa nada.
>
> Agora essas tres coisas sao permissoes separadas, e voce pode dar cada uma a
> quem quiser. Nada mudou na sua conta ainda — todo mundo continua com o que
> tinha. Precisamos da sua decisao em **duas perguntas**. Responda por escrito
> (este e-mail serve).
>
> **Pergunta 1 — o ajuste do saldo esperado.**
> Recomendacao: **so Proprietario e Gerente**. Quem opera a gaveta nao deveria
> poder reescrever o que o sistema espera encontrar nela; e a unica permissao
> cujo efeito e calar a diferenca que a conferencia deveria mostrar. Toda conta
> criada hoje ja nasce assim.
> Podemos **retirar o "ajustar saldo esperado" do cargo Caixa**? (sim / nao)
>
> **Pergunta 2 — a sangria.**
> A sangria move o dinheiro **e** o saldo esperado junto, entao ela nao esconde
> diferenca — por isso a recomendacao padrao e **manter** com o Caixa, que e
> quem opera a gaveta no dia a dia. Se voce quiser a postura mais rigorosa
> ("quem confere nao tira"), podemos retirar a sangria do Caixa **sem** tirar
> dele o fechamento; nesse caso a sangria fica com Gerente e Proprietario.
> Voce quer **retirar a sangria do cargo Caixa**? (manter / retirar)
>
> **Se a sua conta tem cargos que voce mesmo criou** (por exemplo "Supervisor
> Noturno"), diga tambem, para cada um deles, se ele deve continuar podendo
> sangrar e ajustar. Nos nao mexemos em cargo criado por voce sem voce dizer.
>
> Importante: nada disso tira de ninguem o direito de **abrir, fechar e
> conferir** o caixa. Depois da mudanca, quem estiver logado precisa entrar no
> sistema de novo.

---

## 5. Notas de operacao

- **Docker desligado nesta maquina:** o spec de integracao esta registrado em
  `services/api/test/jest-integration.json` e roda no CI
  (`pnpm --filter api test:integration`).
- **Nenhuma migracao de banco foi criada** por esta frente; nada muda em
  `prisma/tenant-isolation.contract.json`.
- **A saida nao usa acento de proposito:** ela nasce no terminal e viaja por
  e-mail; um relatorio de autoridade nao pode chegar ao dono com o texto
  embaralhado pela pagina de codigo do console.
- **A recusa nao oferece porta falsa:** o gate compartilhado da familia responde
  `--execute` sem alvo oferecendo `--whole-environment` — saida honesta para os
  outros scripts destrutivos, mas nao para este, que recusa escrita cruzando
  contas. Por isso `refuseAmbiguousExecute` roda **antes** do gate e responde com
  a saida real (`--tenant=<slug>`, ou diagnostico sem `--execute`). Nenhuma
  mensagem da familia foi forkada.
