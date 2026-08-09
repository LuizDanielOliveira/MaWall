# Verdade do programa — ponto de entrada único

> **Se você tem só este repositório, leia só este arquivo.** Ele responde as seis
> perguntas do gate `G-1` (Program Truth) e diz, para cada resposta, o arquivo ou
> o comando que a sustenta. Nada aqui pede que você reconcilie narrativa de plano
> nenhum: onde duas fontes discordam, este documento diz qual vence e por quê.

```yaml
baseline_sha: 9dbe043c906b61556b6820a12e6bc0c832d168b8
generated_at: 2026-08-09
p0_total: 10
p0_open: 10
```

| Onde vive o quê                                                 | Caminho                                                                                          |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Estado derivado (SHA, capabilities por estado, provas vencidas) | [`current-state.md`](./current-state.md)                                                         |
| Paredes externas, agrupadas por dono                            | [`blockers.md`](./blockers.md)                                                                   |
| Quais documentos ainda valem                                    | [`../archive/README.md`](../archive/README.md)                                                   |
| Gate que impede este diretório de envelhecer calado             | [`../../scripts/check-program-truth.mjs`](../../scripts/check-program-truth.mjs)                 |
| Control plane completo (101 capabilities, ledger, validadores)  | fora do repo: `\\wsl.localhost\Ubuntu\home\luiz\mawall-programa-mestre-v3` — **somente leitura** |

O control plane mora fora do repositório de propósito: versioná-lo aqui mudaria
o SHA auditado e faria o próprio bootstrap entrar em `RECONCILE_ONLY`. O preço
disso era que quem tinha só o repositório não conseguia responder nada. Este
diretório paga esse preço trazendo o **resultado** para dentro, sem trazer a
máquina.

> **Regeneração de 08/08/2026.** Uma auditoria independente pegou este diretório
> otimista e atrasado — baseline 9 commits velho, um item implementado ainda
> listado como aberto, e `ACCEPTED` impresso sem a força devida sobre o
> vencimento das provas. O que mudou, e o que continuava certo, está em
> [`current-state.md` §0](./current-state.md#0-o-que-esta-regeneração-corrigiu-e-por-quê).
> A catraca também mudou (§2) — mas a primeira tentativa de consertá-la mirou no
> alvo errado, e o registro disso está em
> [`current-state.md` §0.1](./current-state.md#01-a-segunda-passada--o-que-a-primeira-correção-errou).

---

## (a) Qual é o SHA candidato

**`9dbe043c906b61556b6820a12e6bc0c832d168b8`** (`9dbe043c`), branch `main`, em
08/08/2026.

```powershell
git rev-parse HEAD
```

Respostas concorrentes que ainda circulam pelo repositório e pelo control plane,
**todas desatualizadas**. A distância é `git rev-list --count <sha>..HEAD`,
medida hoje:

| Fonte                                                                           | SHA que ela declara                                | Distância até o HEAD              |
| ------------------------------------------------------------------------------- | -------------------------------------------------- | --------------------------------- |
| Versão anterior deste diretório                                                 | `748c147a`                                         | 9 commits                         |
| Versão anterior deste README, sobre os manifestos                               | "26 manifestos apontam `5630e08b`" — só 10 apontam | erro de leitura, corrigido abaixo |
| `current-state.yml` e `program.yml` (WSL)                                       | `5630e08b`                                         | 17 commits                        |
| Manifestos de evidência (26 arquivos, WSL)                                      | `c2a6e78d` (9) · `eb78ec6c` (7) · `5630e08b` (10)  | 32 / 30 / 17 commits              |
| `docs/programa-mestre/entrada-externa.md`                                       | `d303acce`                                         | 33 commits                        |
| [`blockers.md`](./blockers.md) — projeção de `blockers.yml`, cuja fonte declara | `d303acce` (como `source_snapshot_sha`)            | 33 commits                        |
| Veredito pré-W2                                                                 | `a65a8a70`                                         | 13 commits                        |
| `docs/auditoria-total-liberacao-9-ondas-2026-08-04.md`                          | `768a9373` / `693f00ba`                            | 39 / 38 commits                   |
| `docs/plano-paridade-consolidado.md`                                            | `4fdbbbf5`                                         | 79 commits                        |

A linha de [`blockers.md`](./blockers.md) merece uma distinção, porque ela não é
do mesmo tipo das outras: o arquivo **não** afirma que `d303acce` é o candidato.
Ele é uma projeção, e quem está ancorado em `d303acce` é a fonte dele
(`blockers.yml`, no control plane), coisa que só se conserta regravando a fonte —
escrita fora deste repositório. Ele entra nesta tabela mesmo assim porque o
efeito sobre quem lê é idêntico: um SHA de 33 commits atrás circulando por
`docs/program/` sem rótulo. O rótulo agora está no topo do arquivo, junto de um
`generated_at` que diz quando a projeção foi relida — 08/08/2026 — e que
`pnpm check:program-truth` passou a verificar como verifica o dos outros dois.

**Consequência que não é cosmética:** `MASTER_EXECUTION.md` §19.1 regra 8 —
_"Evidência de outro SHA, digest, config ou ambiente é `STALE` para o claim
corrente"_ — e `gates.yml` `same_sha_required: true`. Como **nenhuma** das 19
provas do ledger foi produzida em `9dbe043c`, nenhuma delas está válida para o
candidato de hoje. A tabela item a item, com a distância medida e o churn nos
`paths` declarados, está em
[`current-state.md` §2](./current-state.md#2-provas-vencidas--a-tabela-que-faltava).
Isso não é um defeito descoberto agora; é o preço normal de andar — e é
exatamente por isso que precisa estar escrito, não subentendido.

## (b) Quais P0 estão abertos

**10 de 10.** E os dez não são a mesma coisa: seis estão abertos **só por
vencimento de prova** (código escrito, prova executada, num SHA anterior), um foi
**reaberto** por achado novo de auditoria — e desde 09/08/2026 os SETE que estavam
`ACCEPTED` receberam evento `REOPENED` no ledger, ancorado no candidato, para que
nenhuma aceitação carimbada em `eb78ec6c` continue valendo 42 commits depois. Um é
**parcial** por decisão de produção, e dois nunca chegaram a gate. A coluna "Estado no candidato" é o que se
pode afirmar sobre o HEAD; a coluna seguinte é o que o ledger registrou, e onde.

O vocabulário da primeira coluna, para não sobrar ambiguidade:

- `VENCIDA` — implementado e provado em SHA anterior; **precisa de reexecução no
  candidato atual antes de qualquer promoção**. Não é defeito conhecido; é
  afirmação sem lastro no tree de hoje.
- `ABERTO` — falta trabalho, e ele é identificável.
- `PARCIAL` — parte está no ar e provada, parte depende de autorização humana.
- `SEM_EVENTO` — o item existe no snapshot e nunca entrou numa RUN.

<!-- p0-table:start -->

| Capability                | Estado no candidato | Estado no ledger (SHA / Δ)     | Gate | O que ainda falta                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------- | ------------------- | ------------------------------ | ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MNY-SEED-001`            | VENCIDA             | REOPENED · `481e3a1d` · 0      | G0   | Reexecutar no candidato. Vencimento **forte**: 5 commits tocaram os `paths` declarados desde a aceitação. Escopo aceito era `seed-floor-demo.ts`; os outros 3 scripts destrutivos foram fechados depois, em `6db1ce5e`                                                                                                                                                                                                                                                                                                                                                                                                       |
| `PAY-DLV-SETTLE-001`      | VENCIDA             | REOPENED · `481e3a1d` · 0      | G0   | Reexecutar no candidato. `paths` declarados intocados desde a aceitação — vencimento só por SHA                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `INV-DLV-CLOSE-HOOK-001`  | VENCIDA             | REOPENED · `481e3a1d` · 0      | G0   | Reexecutar no candidato. O registry **não declara `paths`** para esta capability, então a forma forte do vencimento é indeterminada e a leitura conservadora vale                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `PAY-WALLET-001`          | ABERTO              | REOPENED · `481e3a1d` · 0      | G0   | **Reaberto no ledger em 09/08/2026** (evento REOPENED, seq 8, ancorado em `481e3a1d`). A corrida financeira **já está corrigida neste HEAD** (`49f6d7b6`): `payment-destination.ts` virou a primitiva transacional única, com trava por id e re-leitura pós-lock, e três specs de corrida com duas conexões reais provam no CI. O que falta é a REEXECUÇÃO da prova de aceitação no candidato — não é defeito aberto. `hold()` decide numa consulta e escreve noutra, sem transação nem trava, e reporta o valor da leitura. Ver [`current-state.md` §4](./current-state.md#4-pay-wallet-001-reaberto--o-achado-da-carteira) |
| `ORD-PUBLIC-CAS-001`      | VENCIDA             | REOPENED · `481e3a1d` · 0      | G0   | Reexecutar no candidato. Vencimento **forte**: `6db1ce5e` tocou o path declarado — o mesmo commit que trouxe o retry de idempotência e o job de expiração                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `INV-NEGATIVE-001`        | VENCIDA             | REOPENED · `481e3a1d` · 0      | G0   | Reexecutar no candidato. Vencimento **forte**: `748c147a` tocou os `paths` declarados                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `RBAC-STREET-001`         | VENCIDA             | REOPENED · `481e3a1d` · 0      | G0   | Reexecutar no candidato. Vencimento **forte**: `748c147a` tocou os `paths` declarados                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `TEN-GUARD-001`           | PARCIAL             | IMPLEMENTING · `c2a6e78d` · 32 | G1   | Produção roda em `TENANT_GUARD_MODE=log` por contrato: violação detectada ainda entrega dado. A matriz negativa existe e o preflight de produção exige a variável declarada; o que falta é janela de observação, critérios de abort e canary — parede `BLK-TENANT-ENFORCE-001`                                                                                                                                                                                                                                                                                                                                               |
| `PAY-FINANCIAL-FLOOR-001` | ABERTO              | IMPLEMENTING · `c2a6e78d` · 32 | G0   | Nunca teve `GATE_EVALUATED`. Evidence pack same-tree no candidato; a prova histórica é de `737bb1e`, 37 commits atrás                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `OPS-RECOVERY-001`        | SEM_EVENTO          | — (zero eventos na RUN)        | G1   | Alerta que chega a humano, DLQ drenada sob autorização e restore cronometrado — 3 paredes externas                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

<!-- p0-table:end -->

**Como ler esse "10 de 10" sem exagerar nem amaciar.** Não são dez defeitos
vivos. São dez afirmações que hoje não têm prova válida no candidato. Somando
por **o que destrava cada uma**:

- **7 esperam prova no candidato** — as 6 `VENCIDA` mais `PAY-FINANCIAL-FLOOR-001`,
  que nunca teve gate avaliado e cuja prova histórica é de `737bb1e`. Nenhuma
  delas espera decisão de ninguém: é reexecutar e anexar.
- **2 esperam autorização humana** — `TEN-GUARD-001` (sair de `log`) e
  `OPS-RECOVERY-001` (alerta, DLQ, restore). Código não fecha nenhuma das duas.
- **1 espera código novo identificado** — `PAY-WALLET-001`, em correção por
  outra frente.

Contar `VENCIDA` como aberto é escolha deliberada da catraca: um `ACCEPTED` que
não é do candidato não é aceitação do candidato, e imprimir "3 abertos" enquanto
sete provas estavam vencidas foi precisamente o que a auditoria pegou.

**Como reproduzir a tabela** (o control plane é lido, nunca escrito):

```powershell
$ledger = '//wsl.localhost/Ubuntu/home/luiz/mawall-programa-mestre-v3/ledger/events/w0-run-20260806.jsonl'
node -e "const fs=require('fs');const e=fs.readFileSync(process.argv[1],'utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse);const m={};e.forEach(x=>{(m[x.item_id]=m[x.item_id]||[]).push(x)});for(const[k,v]of Object.entries(m)){v.sort((a,b)=>a.sequence-b.sequence);const l=v.at(-1);console.log(k.padEnd(28),l.event_type.padEnd(16),(l.subject_sha||'').slice(0,8))}" $ledger

# e, para cada subject_sha impresso acima:
git rev-list --count <subject_sha>..HEAD
```

## (c) Qual é o próximo gate e o que ele exige

**Gate corrente: `G-1` (Program Truth). Próximo: `G0` (Money, Data and Authority).**

`G-1` tem cinco critérios. Quatro passam a existir com este diretório; o quinto
depende de um administrador:

| Critério  | Exigência                                                                                                                                           | Onde está                                                                                                                                                                                         |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `G-1-C01` | `current-state` referencia HEAD/candidato e data                                                                                                    | [`current-state.md`](./current-state.md), verificado por `pnpm check:program-truth` (SHA **e** data)                                                                                              |
| `G-1-C02` | Registry com IDs únicos, owner, estados, dependências, gate e próxima ação                                                                          | `capability-registry.yml` (WSL, 101 entradas) + §(b) aqui                                                                                                                                         |
| `G-1-C03` | Planos históricos classificados e não competindo com o ledger                                                                                       | [`../archive/README.md`](../archive/README.md)                                                                                                                                                    |
| `G-1-C04` | Schema de evidence pack e política same-SHA ativos                                                                                                  | 26 manifestos em `evidence/manifests/` (WSL); a política está em §(a) e a **aplicação** dela, item a item, em [`current-state.md` §2](./current-state.md#2-provas-vencidas--a-tabela-que-faltava) |
| `G-1-C05` | Estado de branch protection / reviewer / CODEOWNERS **observado**, e a ausência registrada como blocker explícito — nunca descrita como enforcement | `.github/CODEOWNERS` existe e cobre o dinheiro SaaS; a proteção **não** está ativa → `BLK-GITHUB-GOV-001`                                                                                         |

`G-1-C05` é a razão pela qual `G-1` não fecha sozinho. `CODEOWNERS` sem branch
protection é **advisory**: ele sugere revisor e não impede merge. O texto do
critério antecipa exatamente esse erro de leitura.

`G0` exige, além das 8 capabilities de dinheiro/dado/autoridade, oito critérios
com três categorias de _hard stop_ que nem aceitação formal de risco pode
fechar: `known duplicate money`, `cross-tenant disclosure` e
`unrecoverable destructive data path`. Fonte: `gates.yml`. O achado da carteira
(§(b), `PAY-WALLET-001`) cai na primeira dessas três — motivo pelo qual ele não
admite waiver.

## (d) O que depende de humano ou provider

**20 blockers, 9 grupos de dono** — projetados de `blockers.yml`, que declara
`snapshot_sha: d303acce` (33 commits atrás). Esta resposta, portanto, é a única
das seis que **não** é derivada do HEAD: ela é o que a fonte dizia quando foi
lida. A releitura de 08/08/2026 conferiu id, `state`, `resolution_state` e
`owner_role` dos 20 e não achou divergência; o rótulo, com as duas datas
separadas, está no topo de [`blockers.md`](./blockers.md). A lista completa,
agrupada por quem age, está lá. O resumo do caminho crítico:

| Prioridade | Blocker                   | O que destrava                                                                         | Custo/ação                                                     |
| ---------- | ------------------------- | -------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| 1          | `BLK-GITHUB-GOV-001`      | **Nada sai de `LOCALLY_PROVEN` sem isto.** Fecha `G-1-C05` e `G1-C08`                  | GitHub Pro (~US$ 4/mês) ou repo público, e habilitar o ruleset |
| 2          | `BLK-ALERT-OWNER-001`     | Efeito dominó: destino humano de alerta → drill → janela de observação do tenant guard | Escolher canal/destino e aprovar a janela                      |
| 3          | `BLK-TENANT-ENFORCE-001`  | Único caminho de `TEN-GUARD-001` para `G1`                                             | Autorizar `log → enforce` com critérios de abort e canary      |
| 4          | `BLK-BACKUP-001`          | `G1-C06` é _hard stop_: sem restore medido não há `PILOT_READY`                        | Provider de backup externo/PITR e janela de drill              |
| 5          | `BLK-DLQ-AUTH-001`        | `G1-C04`; a ferramenta está pronta e provada contra DLQ falsa                          | Janela de 30–60 min + comandante do incidente                  |
| 6          | `BLK-DESIGN-PARTNERS-001` | 15 capabilities, incluindo as 10 `CI_PROVEN` de W1 que esperam piloto                  | Recrutar 3–5 restaurantes; 1 unidade piloto                    |

## (e) Que prova muda cada estado

A régua é a do `MASTER_EXECUTION.md` §3.4. Ela existe para que "está pronto" não
seja uma opinião:

| De → para                               | A prova que move                                                         | Quem pode                                        |
| --------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------ |
| `IMPLEMENTING → LOCALLY_PROVEN`         | Teste determinístico reproduzível na máquina, no mesmo tree              | `EXECUTOR`                                       |
| `LOCALLY_PROVEN → ADVERSARIALLY_PROVEN` | Refutação em sessão independente, read-only, tentando quebrar o critério | `REFUTER` (nunca a mesma sessão que implementou) |
| `ADVERSARIALLY_PROVEN → CI_PROVEN`      | Check obrigatório verde no **SHA candidato**, com artefatos verificáveis | `CI_VERIFIER`                                    |
| `CI_PROVEN → PILOT_PROVEN`              | Jornada real numa unidade real, reconciliada                             | `BUSINESS_OWNER` + `OPERATIONS_OWNER`            |
| `PILOT_PROVEN → ACCEPTED`               | Evidência same-SHA + revisão independente + obrigações do perfil         | `RELEASE_STEWARD`                                |

Quatro regras que decidem discussão:

1. **`skipped` não é sucesso** (`gates.yml`: `skipped_is_success: false`). Um
   check que não executou não aprovou nada.
2. **Same-SHA é obrigatório.** Evidência de outro SHA é `STALE` para o claim
   corrente (§19.1 regra 8), e commit que altera a árvore torna `STALE` as
   provas afetadas do tree anterior. As duas formas estão medidas, item a item,
   em [`current-state.md` §2](./current-state.md#2-provas-vencidas--a-tabela-que-faltava).
3. **`ACCEPTED` é sobre um escopo, não sobre um assunto.** Ele afirma a
   invariante escrita no registry, nos `paths` declarados — nada além. Ler o
   `paths` junto do estado é obrigatório; e quando o registry **não** declara
   `paths` (94 das 101 capabilities), a leitura obrigatória é a mais estreita
   possível. Ver [`current-state.md` §3.1](./current-state.md#31-por-que-7-accepted-e-sub-itens-abertos-convivem).
4. **Estado mais conservador vence** quando duas provas válidas divergem.

## (f) Quais documentos são históricos

`restaurant-os/docs/` tem mais de 50 arquivos e vários **planos** com baselines
mutuamente incompatíveis. O índice explícito — cada documento marcado `VIGENTE`
ou `HISTÓRICO`, com o baseline que ele declara — está em
[`../archive/README.md`](../archive/README.md).

Regra de precedência, do mais forte para o mais fraco:

1. o **ledger** do control plane (hash-encadeado, append-only) — sobre o que
   aconteceu, no SHA em que aconteceu;
2. o **`git`** — sobre qual é o candidato e o que mudou desde então; ele é quem
   decide se uma afirmação do ledger ainda vale hoje;
3. **este diretório** (`docs/program/`), derivado dos dois acima;
4. `current-state.yml` / `capability-registry.yml` (snapshots, envelhecem);
5. runbooks operacionais (`deploy-railway.md`, `dlq-runbook.md`, …) — vigentes
   para _como fazer_, mudos sobre _estado do programa_;
6. planos e auditorias datados — **históricos**: contexto e evidência, nunca
   decisão.

Nenhum arquivo foi movido: mover quebraria links dentro e fora do repositório.
A marcação vive no índice e num cabeçalho de uma linha no topo de cada
documento histórico.

---

## 2. O gate que mantém isto honesto

```powershell
pnpm check:program-truth
```

Ele reprova em quatro casos:

- **Âncora podre.** `current-state.md` declara `baseline_sha`; o gate exige que
  o commit exista no histórico, seja ancestral do HEAD e esteja no máximo **25
  commits** atrás.
- **Documento parado no tempo.** Os **três** arquivos declaram `generated_at`; o
  gate exige que a data esteja no máximo **7 dias** antes da data do commit
  julgado — e que não esteja no futuro dele.
- **Documento que se contradiz.** O README declara `p0_total` e `p0_open` no
  bloco de metadados; o gate conta a tabela de §(b) e reprova se os números não
  baterem com ela. Estado diferente de `ACCEPTED` conta como aberto, e é por
  isso que `VENCIDA` entra na conta. `blockers.md` declara `blockers_total`, e o
  gate conta os blockers escritos nele.
- **Reancorado sem ter sido relido.** `current-state.md` declara
  `derived_digest`, o hash das duas tabelas derivadas (§2.1 de lá e §(b) daqui).
  O gate reprova quando o `baseline_sha` muda e o digest não muda.

**Por que não `baseline_sha == HEAD`:** um gate assim reprovaria todo commit que
não reescrevesse o documento, inclusive um typo de CSS. Alarme que sempre toca é
igual a não ter alarme, e o desfecho previsível seria alguém apagar o step. O
documento declara o SHA do último **rebaseline deliberado** e o gate mede
distância.

**Por que 50 virou 25, e não 15.** A primeira correção do dia baixou o teto para
15 argumentando com o incidente — e o argumento não fechava: o baseline vencido
tinha **9** commits, e 9 < 15. O teto novo teria aprovado exatamente o mesmo
documento errado. Deriva mede distância, não conteúdo, e o defeito era de
conteúdo. Pior, 15 fica **abaixo do ritmo real**: dois dos últimos sete dias
úteis passaram disso (21 commits em 02/08, 16 em 03/08), então o teto reprovaria
pushes por um motivo sem relação com a mudança empurrada — e, como o control
plane não é alcançável do CI, a saída praticável seria editar o `baseline_sha` na
mão, que é justamente o que não se quer incentivar.

25 fica acima do dia mais cheio já medido (21) e abaixo dos 30 commits que
separam o HEAD da última aceitação do ledger. Em calendário: 25 commits cobrem
**2 dias**, 50 cobriam **5**. O que este teto faz é pegar o documento
**abandonado**; quem pega o documento **reapontado sem leitura** é o
`derived_digest`.

**Por que o digest fecha o que o teto não fecha.** As duas tabelas derivadas
carregam uma coluna Δ que é `git rev-list --count <sha da prova>..HEAD`. Mover o
`baseline_sha` significa que o HEAD andou, e HEAD que anda muda **todos** os Δ.
Logo: digest igual com baseline diferente é prova de que o SHA foi trocado sem
releitura — a única forma de reancoragem possível sem o control plane, e por isso
a tentadora. O limite também merece ser dito: quem editar os Δ à mão com números
plausíveis passa. Nenhum gate daqui distingue tabela relida de tabela bem
chutada; o que deixa de existir é o bump silencioso e barato.

A data entrou porque a deriva em commits é **cega para o calendário**, e isso é
mensurável: entre 15/06 e 08/08/2026, a janela de 7 dias mais magra deste repo
teve **9 commits** — uma semana inteira em que o documento poderia ficar parado
sem a checagem de deriva reclamar uma vez. Os 7 dias são mais que o dobro da
maior estiagem já observada (3 dias sem commit nenhum), então semana quieta não
dispara e documento abandonado dispara. A comparação é contra a data do
**commit julgado**, não contra o relógio de hoje: assim o mesmo SHA tem sempre a
mesma resposta, e reexecutar um build verde não vira vermelho sozinho. O
raciocínio completo está no cabeçalho de
[`scripts/check-program-truth.mjs`](../../scripts/check-program-truth.mjs).

**Por que `blockers.md` entrou na catraca.** Até 08/08/2026 ela lia dois dos
três documentos daqui. `blockers.md` — que é a resposta à pergunta (d) e a fonte
da tabela de 20 issues da §5 — não tinha `generated_at` nenhum, e mesmo assim
era citado como corrente. Um documento de fora da catraca dentro de um diretório
que existe para não envelhecer calado é pior que um documento sem catraca: ele
herda a confiança dos vizinhos sem pagar o preço dela.

Roda no CI junto dos outros `check:*` (`.github/workflows/ci.yml`). O checkout
usa `fetch-depth: 100` porque um clone raso não teria o commit do baseline — nem
a versão anterior do documento, de que a checagem de digest precisa — e o gate
acusaria o documento por um defeito do clone. Quando a versão anterior não está
no clone, a checagem de rederivação se declara **indisponível** em vez de
reprovar por falta de histórico.

---

## 3. O ledger discorda do snapshot — e do veredito

Três divergências reais, documentadas em vez de maquiadas.

### 3.1 Ledger × `current-state.yml`

`current-state.yml` (linhas 181–241) lista **9** achados críticos com
`state: OPEN`. O ledger, na mesma pasta, tem **7 `ACCEPTED`** para 7 deles.

**O ledger vence** sobre o que ele afirma: ele é hash-encadeado
(`previous_event_hash` ligando 107 eventos), append-only e validado; o
`current-state.yml` é um snapshot materializado que ninguém regravou depois da
RUN. O snapshot não está mentindo por má-fé — ele simplesmente parou em 07/08
07:29Z e a RUN continuou.

Mas atenção ao alcance: o ledger afirma sobre `eb78ec6c`, e o candidato é
`9dbe043c`. Ganhar a disputa contra o snapshot não faz a aceitação valer hoje.

### 3.2 Ledger × veredito da auditoria

O veredito diz que `P0-04` tem 2 sub-itens não feitos e que `P0-01/05/06` têm 6
parciais, enquanto o ledger tem essas capabilities como `ACCEPTED`. **Os dois
estão certos**, e a razão importa mais que a contradição:

`ACCEPTED` afirma a invariante do registry nos `paths` declarados. `MNY-SEED-001`
declarava `paths: ["prisma/seed-floor-demo.ts", "prisma/schema.prisma"]`. A
auditoria olhou os **quatro** scripts destrutivos do diretório e achou três sem
guarda. Escopo aceito: um arquivo. Risco real: quatro.

Isso não invalida o ledger — invalida a leitura preguiçosa dele. Por isso a
regra 3 de §(e) virou texto normativo aqui.

### 3.3 Veredito × HEAD atual

O veredito foi medido em `a65a8a70`, hoje 13 commits atrás. Os commits seguintes
fecham a maior parte da lista, o que **não** está refletido em nenhuma outra
fonte. Ver §4.

---

## 4. Reconciliação com o veredito da auditoria, item a item

Numeração da §3a do veredito pré-W2. "Fechado" significa _código e prova existem
no HEAD_, não _aceito por gate_ — a distinção é a de §(b).

| #   | Item do veredito                               | No HEAD `9dbe043c`                                                          | Prova                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --- | ---------------------------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Testes de `apps/menu` no CI                    | **Fechado**                                                                 | `.github/workflows/ci.yml`, passo "Public storefront (apps/menu) contract tests"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 2   | Node pinado no CI                              | **Fechado**                                                                 | `ci.yml` e `security.yml` = `22.23.1`; divergência agora reprova em `check:deploy-contract`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 3   | CODEOWNERS de dinheiro SaaS                    | **Fechado como arquivo, advisory como efeito**                              | `.github/CODEOWNERS:27-38`; sem branch protection não impede merge (`BLK-GITHUB-GOV-001`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 4   | Escalonamento no Alertmanager                  | **Fechado**                                                                 | `deploy/observability/alertmanager/alertmanager.yml` com sub-rotas por `severity`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 5   | Dead-man switch                                | **Fechado**                                                                 | `prometheus/alerts.yml` (`Watchdog`) + receiver `heartbeat-watchdog`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 6   | Ticket público nunca vira `EXPIRED`            | **Fechado**                                                                 | `public-order-expiry.service.ts` + `public-order-inbox-expiry.spec.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 7   | Retry de idempotência devolve token morto      | **Fechado**                                                                 | `public-order-idempotent-retry.spec.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 8   | Autoridade única de COGS                       | **Fechado**                                                                 | `services/api/src/costing/cogs.ts` + `cogs-authority.spec.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 9   | Congelar receita e timing no pedido            | **Fechado**                                                                 | `order-item-cost-snapshot.integration.spec.ts`, `stock-consumption-snapshot.spec.ts` + 2 migrations                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 10  | Separar sangrar de fechar caixa                | **Fechado no código; conta ANTIGA depende do dono**                         | `cash-authority.ts`, `cash-movement-authority.guard.ts`, `cash-register-duty-segregation.integration.spec.ts`. A migração `20260807230000_…` concedeu `withdraw` e `adjust` a quem já tinha `manage` — de propósito, para não interromper turno no deploy —, então **conta nova nasce segregada e conta antiga não**. A ferramenta que fecha esse lado existe: `pnpm --filter api rbac:segregate-cash` (diagnóstico por padrão, escreve só com `--execute --tenant=<slug> --actor --reason`, nunca concede, guarda do último portador, trilha por revogação, derruba a sessão), provada por `cash-duty-segregation.spec.ts` (27) + `cash-duty-segregation-cli.integration.spec.ts`. O que resta **não é engenharia**: é a aprovação escrita do dono de cada conta — texto pronto e passo a passo em [`../segregacao-caixa-migracao-de-papeis.md`](../segregacao-caixa-migracao-de-papeis.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 11  | Matriz negativa por papel                      | **Fechado**                                                                 | `auth/rbac-catalog.ts` + `role-negative-authority.spec.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 12  | Seeds destrutivos sem gate                     | **Fechado**                                                                 | `database/reset-target-gate.ts` aplicado a 6 scripts + `destructive-scripts.spec.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 13  | Quota agregada no `/quote`                     | **Fechado** — era o item que este diretório listava como ABERTO             | Teto por filial em `BranchSettings.publicQuoteHourlyCap` (default 240) + migration `20260807235000_…`; reserva atômica em `quote-quota.store.ts` (um único método de escrita, para que duas requisições na borda não passem juntas), contador em Redis com degradação sinalizada; recusa **antes** do geocoder pago e código próprio `DELIVERY_QUOTE_QUOTA_EXCEEDED` (503, não 429); memória do token no storefront (`apps/menu/src/state/quote-session.ts`). Commits `a621215a` + `b9aee140` (partida fria vazava o teto). Detalhe em [`current-state.md` §5](./current-state.md#5-quota-de-cotação-por-filial--item-corrigido)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 14  | Validação **financeira** no drill de restore   | **Fechado em 09/08/2026 — o drill ponta a ponta FOI executado**             | Provado: `scripts/lib/financial-fingerprint.mjs` (37 tabelas, 72 colunas de centavos, recorte por status/método/tipo, digest linha a linha, tolerância zero) e um teste de integração que **executa** o SQL gerado contra o `postgres:16-alpine` do CI — escreve duas contas do mesmo tenant, troca os `totalCents` e afirma que contagem e somas não mudam enquanto o digest muda (`scripts/tests/integration/financial-fingerprint.pg.test.mjs`, `ci.yml`). Antes disso nenhuma linha dos ~15 KB de SQL tinha rodado. Catraca `check:recovery-coverage` impede coluna `*Cents` nova nascer fora do drill. **EXECUTADO em 09/08/2026**, com o Docker ligado nesta máquina. `pnpm db:backup:drill`: dump real de 16.864.268 bytes (sha256 gravado), restore em banco descartável em **45.064 ms** e **332 métricas de dinheiro comparadas com ZERO divergência** — contra a impressão digital do MANIFESTO do dump, nunca contra uma leitura nova da origem (que descreveria outro instante e acusaria de corrupção qualquer escrita ocorrida no meio). `pnpm db:drill:audit` agora responde "prontidão de recuperação em dia", com RPO local de 0 dias MEDIDO. O que continua desconhecido é RPO/RTO de PRODUÇÃO, que depende de [`BLK-BACKUP-001`](./blockers.md)                                                                           |
| 15  | Drill de backup atualizado + rollback ensaiado | **Fechado no ensaio de migration; rollback de DEPLOY segue parede do dono** | Provado: planejador de rollback classifica todos os comandos das 178 migrations sem nenhum "desconhecido" e deriva o inverso de **cada ação** de um `ALTER TABLE` multi-ação; `deploy plan` pergunta às origens qual SHA está publicado em vez de assumir o HEAD, e recusa rollback de artefato quando há migration na janela; auditoria `db:drill:audit` mede a defasagem (drill de 13/07 sobre 40 de 178 migrations). **ENSAIADO em 09/08/2026**: `rollback-drill.mjs migration execute` aplicou o SQL de volta num banco descartável e a REAPLICAÇÃO forward devolveu o schema idêntico — 3.310 fatos estruturais no ponto de partida, 1 desfeito pelo rollback, 0 faltando e 0 sobrando depois de reaplicar. **RTO de rollback de migration: 453 ms, MEDIDO.** Para isso o próprio ensaio precisou ser consertado: ele chamava `psql` do PATH enquanto o script irmão de backup já falava por `docker compose exec`, e na máquina documentada pelo repo o `psql` mora DENTRO do container — ou seja, a execução era impossível na única máquina onde seria executada, e a lacuna era de FERRAMENTA, não de autorização. **Ainda parede do dono**: rollback de DEPLOY nunca foi executado (exige painel/CLI da Railway) e RPO/RTO de produção seguem desconhecidos — ver [`BLK-BACKUP-001`](./blockers.md) e `docs/recuperacao-rpo-rto.md` |
| 16  | pt-BR / en-US em smoke                         | **Fechado no gate, dívida aberta no código**                                | Jornada roda duas vezes por idioma (`check-web-journey-smoke.mjs`) e falha se o catálogo do segundo idioma não for aplicado. A catraca ainda conta 2.652 acentos hardcoded em 60 arquivos                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 17  | Jornada em navegador                           | **Fechado e BLOQUEANTE desde 09/08/2026**                                   | `check-web-journey-smoke.mjs` no agregador. Nasceu `soft` porque depende de geometria de ponteiro e nunca tinha visto o Chromium do runner; passou lá em `9dbe043c` (12,2 s), `49f6d7b6` (12,4 s) e `8dcc130b` (11,6 s), e o campo `soft` foi apagado — a condição de promoção escrita no próprio arquivo era "depois do primeiro PASS no CI"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 18  | Estado vazio                                   | **Fechado**                                                                 | Cenário `empty` na jornada: o vazio aparece e não é `role="alert"`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 19  | Firefox                                        | **Fechado e BLOQUEANTE desde 09/08/2026**                                   | `check-web-firefox-smoke.mjs` + provisionamento explícito em `ci.yml`. Em `9dbe043c` ele ERA o único soft vermelho; depois do provisionamento passou em `49f6d7b6` (26,5 s) e `8dcc130b` (9,5 s) e virou bloqueante. Duas execuções, não uma: o modo de falha temido nele era ambiental                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 20  | Sonda de SHA publicado                         | **Fechado como sonda informativa, por desenho — e agora cobre os 7**        | `check-published-sha.mjs`; não bloqueia porque o CI julga um commit e o deploy é um fato posterior — bloquear transformaria deriva de deploy em bloqueio de deploy. **Cobertura ampliada em 09/08/2026:** até então a sonda perguntava só às 2 origens com domínio público (`web`, `menu`) e os 5 processos de backend eram conferidos **a mão**, no painel — a reauditoria apontou isso, com razão, como "não existe prova automática de mesmo-SHA". Agora cada processo escreve sua identidade num registro com TTL de 90 s (`services/api/src/observability/fleet-registry.ts`, provado por 17 testes) e a API publica a leitura agregada em `/health/fleet` (mesmo `METRICS_TOKEN`; nenhum worker ganhou porta pública). Sem o segredo a sonda **não cala** — imprime `frota: unconfigured` e um `::notice::`, porque cobertura parcial não pode se parecer com cobertura total. `fleet-roster.contract.spec.ts` reprova quando nasce `deploy/railway/<serviço>/` sem entrada no elenco (provado nos dois sentidos)                                                                                                                                                                                                                                                                                                                       |
| 21  | `configFingerprint` em web e menu              | **Fechado**                                                                 | `public-config-fingerprint.mjs` nos dois apps                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 22  | Todo o G-1                                     | **Fechado por este diretório, e com catraca sobre os três documentos**      | `docs/program/`, `docs/archive/README.md`, `check-program-truth.mjs`: deriva de 25 commits, `generated_at` de 7 dias nos **três** arquivos, contagem de blockers e `derived_digest` contra reancoragem sem leitura. Board: §5                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 23  | Gate de redação de PII                         | **Fechado**                                                                 | Contrato das chaves redigidas em `check-operations-contract.mjs`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

**Placar honesto:** **23 dos 23 fechados no código, 0 parciais, 0 abertos** — e o
que fechou os dois últimos em 09/08/2026 não foi trabalho novo de engenharia, foi
**ligar o Docker**. A linha divisória que os mantinha parciais era honesta ("o
executável está provado, a execução ponta a ponta não") e caiu com a execução: o
drill de restore rodou com 332 métricas de dinheiro e zero divergência, e o
ensaio de rollback devolveu o schema idêntico em 453 ms.

Duas ressalvas que impedem ler isso como "acabou". Primeira: fechar no CÓDIGO não
é o mesmo que fechar em PRODUÇÃO — RPO/RTO de produção e rollback de deploy
continuam desconhecidos, e são [`BLK-BACKUP-001`](./blockers.md). Segunda, e mais
desconfortável: o ensaio de rollback só pôde rodar porque o próprio ensaio foi
consertado no mesmo dia — ele chamava `psql` do PATH enquanto o script irmão já
falava pelo container. Ou seja, o item ficou "parcial por falta de execução" por
dias quando a causa real era uma ferramenta que não rodava na única máquina onde
seria rodada. Vale como lembrete: "não executado" merece a pergunta "por quê?"
antes de virar linha de status.

Os fechados 17 e 19 rodavam
como `soft` — e **deixaram de rodar** em 09/08/2026: os dois passaram no runner
de verdade e o campo foi apagado, então o agregador está com **doze de doze
bloqueantes** e a lista de gates não-bloqueantes chegou a zero. O 10
fechou no código e mudou de natureza: o que falta nele deixou de ser trabalho
nosso e virou parede de dono (aprovação por conta), o que o move para
[`blockers.md`](./blockers.md) em vez de para a coluna de dívida.

E um item **novo**, que não estava no veredito porque foi achado depois: a
corrida financeira da carteira (`PAY-WALLET-001`, §(b)). Ele entra aqui para que
o placar não seja lido como "a lista acabou": a lista de ontem acabou; a de hoje
tem um item.

---

## 5. Issues que deveriam existir no board

`gh issue list --state all` devolve `[]`: **o board está vazio**. Criar issues
no GitHub é escrita no repositório remoto e depende de decisão do dono — então
o conteúdo mora aqui, pronto para copiar, e o board deixa de ser pré-requisito
para a informação existir.

Uma issue por blocker, 20 no total. Título e corpo curto; o detalhe completo
(ação humana exata, evidência que fecha, gates afetados) está em
[`blockers.md`](./blockers.md).

| #   | Título                                                                           | Corpo curto                                                                                                                                                                                                                                                                   |
| --- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `BLK-GITHUB-GOV-001` — Habilitar branch protection em `main`                     | Sem ruleset, nenhuma capability sai de `LOCALLY_PROVEN`, `CODEOWNERS` é advisory e push direto continua possível. Ação: assinar GitHub Pro (ou tornar o repo público) e habilitar proteção + required checks. Fecha `G-1-C05` e `G1-C08`. Dono: administrador do repositório. |
| 2   | `BLK-ALERT-OWNER-001` — Definir destino humano de alerta e escala on-call        | Regra e UI não provam que um humano recebe o alerta. Ação: escolher canal/destino, severidades e política de escalonamento; aprovar janela do drill. Destrava collector em produção, drill de alerta e a janela de observação do tenant guard. Dono: Owner/SRE.               |
| 3   | `BLK-TENANT-ENFORCE-001` — Autorizar `log → enforce` do tenant guard             | Produção roda em `TENANT_GUARD_MODE=log` por contrato; violação detectada ainda entrega dado. Ação: revisar violações, aprovar canary por tenant/filial e change JIT com critérios de abort. Fecha `G1-C05`. Dono: Security/SRE/Owner.                                        |
| 4   | `BLK-BACKUP-001` — Contratar backup externo/PITR e autorizar drill de restore    | RPO medido hoje é de ~15 dias e crescendo; RTO nunca exercitado. `G1-C06` é _hard stop_. Ação: selecionar provider, definir retenção/custódia e autorizar janela isolada com observer nomeado. Dono: Owner/Infrastructure Provider.                                           |
| 5   | `BLK-DLQ-AUTH-001` — Autorizar janela de drenagem da DLQ real                    | Ferramenta completa (fencing Redis CAS, journal, resume) provada contra DLQ falsa. Ação: aprovar change record por classe/lote após diagnóstico read-only; 30–60 min + hosts efetivos. Fecha `G1-C04`. Dono: Incident Commander/Owner.                                        |
| 6   | `BLK-DESIGN-PARTNERS-001` — Recrutar 3–5 design partners e 1 unidade piloto      | 15 capabilities esperam operador real, incluindo as 10 `CI_PROVEN` de W1 cujo alvo é `PILOT_PROVEN`. Ação: recrutar grupo regional e assinar desenho de piloto/medição. Dono: Founder/Product/Sales.                                                                          |
| 7   | `BLK-IFOOD-001` — Concluir homologações Order/Logistics/Financial do iFood       | Adapter amplo e sandbox prontos; homologação e merchant real não têm substituto técnico. Ação: abrir/continuar processo Developer iFood, fornecer IDs/escopos no cofre e expor endpoint HTTPS. Dono: Integrations/Business Owner.                                             |
| 8   | `BLK-MAPBOX-001` — Emitir tokens Mapbox restritos e decidir licença de geocoding | Frontend só pode receber `pk.*` com restrição de URL; persistência permanente de geocoding é decisão de licença e custo. Ação: criar/rotacionar tokens e escolher a política. Dono: Owner/Platform.                                                                           |
| 9   | `BLK-PIX-001` — Escolher provider Pix e concluir KYC                             | Cobrança e refund reais dependem de merchant. Ação: confirmar provider/rail, concluir KYC e configurar credencial no cofre; definir política de tarifa/limite/refund. Dono: Owner/Finance/Payments.                                                                           |
| 10  | `BLK-BILLING-001` — Aprovar packaging e provider de cobrança SaaS                | Regras alteram contrato, receita e experiência. Ação: aprovar provider, planos, trial, preço, dunning, nota de serviço e política de suspensão; alinhar contador/jurídico. Dono: Business/Finance.                                                                            |
| 11  | `BLK-EMAIL-001` — Selecionar provider de e-mail e autorizar DNS                  | SPF/DKIM/DMARC e reputação exigem domínio real; hoje convite e reset são entregues à mão. Ação: escolher SES/Resend/equivalente e autorizar os registros DNS. Dono: Owner/Platform.                                                                                           |
| 12  | `BLK-META-001` — Decidir rota WhatsApp (Cloud API ou BSP) e iniciar verificação  | Templates, número e Business Verification dependem da Meta/BSP. Ação: escolher rota, iniciar verificação e aprovar finalidade/consentimento + DPA. Dono: Owner/Marketing/Privacy.                                                                                             |
| 13  | `BLK-FISCAL-001` — Selecionar provider fiscal e a primeira UF/regime             | Regra e homologação variam por UF/regime/documento e exigem responsabilidade profissional. Ação: escolher provider/especialista e definir ambiente de homologação; certificado A1 só em custódia segura. Dono: Owner/Contador.                                                |
| 14  | `BLK-TEF-001` — Escolher rail de TEF e obter kit de homologação                  | Venda, cancelamento, NSU e recovery precisam de pinpad físico e certificação do adquirente. Ação: decidir Stone/SiTef/PayGo e disponibilizar device + lab. Dono: Owner/Payments/Hardware Partner.                                                                             |
| 15  | `BLK-CARD-001` — Aprovar provider de cartão e escopo PCI                         | Responsabilidade financeira e credenciais pertencem ao provider/owner. Ação: aprovar provider e hosted checkout/fields, concluir KYC e registrar escopo PCI. Dono: Owner/Payments/Legal.                                                                                      |
| 16  | `BLK-MARKETPLACE-002` — Escolher o segundo marketplace só após iFood estável     | APIs e capabilities não devem ser presumidas; a ordem depende de demanda e acesso. Ação: obter readiness D3 de um provider (Keeta/99Food/outro) antes de iniciar adapter. Dono: Business/Integrations.                                                                        |
| 17  | `BLK-HARDWARE-LAB-001` — Montar device lab mínimo                                | Emulação não prova driver, papel, corte, reconexão nem acessibilidade física. Ação: definir a matriz mínima a partir dos design partners e inventariar o lab. Bloqueia 7 capabilities. Dono: Owner/Customer Operations.                                                       |
| 18  | `BLK-PRICING-001` — Aprovar oferta, mensalidade, limites e suporte               | Preço e risco comercial são decisão de negócio, e 11 capabilities dependem dele. Ação: aprovar as hipóteses de packaging numa planilha versionada. Dono: Founder/Business.                                                                                                    |
| 19  | `BLK-PRIVACY-001` — Nomear responsável e aprovar matriz de tratamento            | Bases legais, retenção, DPA/suboperadores e fluxo de direitos são decisão humana; 15 capabilities dependem. Ação: nomear responsável e aprovar a matriz por dado/finalidade. Dono: Owner/Legal/Privacy.                                                                       |
| 20  | `BLK-PENTEST-001` — Contratar pentest autenticado independente                   | Scanner interno não substitui pentest; `G6-C03` exige zero crítico/alto não aceito. Ação: contratar auditor, aprovar escopo, janela e rules of engagement. Dono: Owner/Security.                                                                                              |

Além dos 20, o trabalho interno que **não** depende de ninguém. A lista mudou
desde a versão anterior: o teto de cotação saiu (entrou em `a621215a`), e a
carteira entrou.

| #   | Título                                            | Estado    | Corpo curto                                                                                                                                                                                                                               |
| --- | ------------------------------------------------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 21  | Teto de cotação por filial no `/quote` público    | **FEITO** | Entregue em `a621215a`, corrigido em `b9aee140`. Mantido na lista com o estado explícito porque apagar a linha esconderia que ela existiu e que este documento a listou como aberta por 9 commits.                                        |
| 22  | Corrida financeira na carteira (`PAY-WALLET-001`) | ABERTO    | `hold()` valida numa consulta e escreve noutra, sem transação nem trava, e reporta o valor da leitura em vez do da escrita. Achado por auditoria independente em 08/08/2026; correção em outra frente. É `known duplicate money` em `G0`. |
| 23  | Validação financeira ponta a ponta no restore     | PARCIAL   | O SQL da comparação já roda contra PostgreSQL no CI; o drill completo (dump + restore em banco descartável + comparação) nunca foi executado. Ver §4 item 14.                                                                             |
| 24  | Rollback cronometrado                             | PARCIAL   | Planejador provado contra as 178 migrations; a execução exige PostgreSQL e janela do dono. Ver §4 item 15.                                                                                                                                |
