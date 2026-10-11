# Sessão local: levar o MaWall ao GO formal W1 (a partir de 11/10/2026)

Você é a sessão local, na máquina do dono. A sessão da nuvem preparou tudo o
que dava sem produção e sem Docker. O que falta precisa de Docker, das
credenciais do dono e de cliques dele na Railway.

O GO existe quando `pnpm release:verify-go HEAD` responde `GO VERIFICADO`. A
ordem completa, com o porquê de cada passo, está em
[`falta-para-go.md`](falta-para-go.md). Este arquivo diz **quem faz o quê** e
**onde parar**.

Todos os comandos rodam em `restaurant-os/`. O roteiro é
`node scripts/sessao-local-go.mjs`. Sem argumentos ele lista as etapas e o
estado de cada uma; `--etapa=<id>` roda uma etapa e `--registrar` grava a
prova só se o validador do escopo aceitar a leitura.

## Regras (sem exceção)

1. **Segredo nunca no chat.** Senha, token, chave de API e URL de banco com
   senha: o dono define no terminal dele (`export X=...`). Se aparecer um
   segredo no chat, pare e peça para ele trocar o segredo.
2. **Nada de GitHub Actions.** O Actions está fora por um mês, e o GO não
   depende dele.
3. **Nunca dê push direto na `main`.** Toda mudança vai por branch e PR, com a
   atestação do gate no HEAD.
4. **Nunca mude oráculo, limite, baseline ou validador para algo passar.** Se
   algo reprovar, ache a causa.
5. **Escrita em produção só nas etapas da fase C**, com a confirmação que o
   dono digita. Estorno nunca é reenviado às cegas.
6. **A assinatura do GO é do dono, no terminal dele.** A senha da chave nunca
   passa pela sessão.
7. **Pare e pergunte** quando um passo pedir decisão nova ou quando a
   Railway não se comportar como o runbook diz.
8. **Palavra de confirmação.** Algumas etapas leem uma palavra do teclado:
   `CAPTURAR`, `AVALIAR`, as dos estornos e as colagens de `producao-migrations`.
   Antes de cada uma, mostre ao dono o que a etapa vai fazer. Só siga depois
   que **ele** escrever a palavra no chat, e então passe a palavra pela entrada
   (`printf 'PALAVRA\n' | node ...`). Nunca digite a palavra no lugar dele. A
   exceção é `promover-go`: o `ssh-keygen` pede a senha da chave num terminal
   de verdade, então o dono roda essa etapa no terminal dele.

## Passo 0: preparar (você)

```bash
git fetch origin
git checkout permis/great-pasteur-ktpk60 && git pull --ff-only
cd restaurant-os
node scripts/sessao-local-go.mjs --etapa=preparar   # Node 22.23.3, pnpm 11.26.0, árvore limpa, hook
```

Docker precisa estar de pé, com Postgres e Redis para o gate
(`TEST_DATABASE_URL` e `REDIS_URL`).

## Passo 1: atestar a PR #429, que a nuvem mescla (você, ~45 min)

```bash
pnpm gate:attest -- --commit                # gate 53 etapas + Semgrep + TruffleHog no HEAD
git push origin permis/great-pasteur-ktpk60
```

- Se alguma etapa reprovar, corrija a causa, commite, rode a atestação de novo
  e faça push.
- Com o push da atestação, a sessão da nuvem confere com
  `gate:verify-attestation` e mescla com squash. Ela acompanha a PR.
- Se em 20 minutos a PR não estiver mesclada, avise o dono: ele pede o merge à
  nuvem ou usa **Squash and merge** no GitHub.

**O merge republica os 7 serviços.** Não há mudança de schema. Para saber
quando terminou:

```bash
git fetch origin main && git diff --quiet HEAD origin/main && echo "mesclada, arvore igual"
```

Chame de **M** o SHA de `origin/main` depois do merge.

## Passo 2: depois do merge (você)

```bash
git checkout -b go/w1-provas origin/main
node scripts/sessao-local-go.mjs --etapa=producao-identidade   # repita até o commit servido ser M (reprova por PRODUCAO antigo; é esperado)
```

1. **Re-etiquete o vigia externo** com M, como em `CONTRIBUTING.md`
   ("Depois do merge"). Precisa das credenciais Cloudflare do dono no
   ambiente.
2. Rode `--etapa=frota`.
3. **Troque `PRODUCAO.sha` por M** em `scripts/sessao-local-go.mjs` e atualize
   o comentário (o schema continua 298). Rode `--etapa=producao-identidade` de
   novo, que agora tem de passar. Commite com a leitura como recibo, no molde
   de `docs/releases/evidence/producao-identidade-ledger-2026-10-10.md`.

Daqui em diante, todo commit vai para `go/w1-provas`. `scripts/` e `docs/` não
fazem a Railway reconstruir nada.

## Passo 3: a chave do dono (dono 1 min, você 1 min)

Peça ao dono para rodar **no terminal dele, fora do chat**:

```bash
ssh-keygen -t ed25519 -C "mawall go" -f ~/.ssh/mawall_go_ed25519
```

A senha que ele escolher é só dele; ela volta a ser pedida apenas na
assinatura do GO. Depois:

```bash
node scripts/sessao-local-go.mjs --etapa=chave-dono   # grava só a chave pública, como luiz@mawall
git add docs/releases/go-local-allowed-signers && git commit -m "release: chave publica do dono para o recibo GO"
```

## Passo 4: estornos (você, com a confirmação do dono)

Os 9 em DEAD_LETTER são cobranças que nunca foram pagas (todas EXPIRED):

- 8 fecham pela declaração do dono;
- 1, de sandbox, fecha pela prova do Mercado Pago.

Nenhum dinheiro se move. O rascunho da declaração está em
`artifacts/sessao-local/`, e o modelo, em
`docs/runbooks/refund-dead-letter-disposition.md`.

```bash
node scripts/sessao-local-go.mjs --etapa=estornos-leitura
node scripts/sessao-local-go.mjs --etapa=estornos-conciliar-psp --ator="Luiz"
node scripts/sessao-local-go.mjs --etapa=estornos-declaracao --declaracao=<arquivo.txt> --ator="Luiz"
node scripts/sessao-local-go.mjs --etapa=estornos-leitura --registrar   # total 0
```

Se a leitura mostrar algum id fora dos 9 conhecidos, **pare**: é caso novo e
vai para o dono.

## Passo 5: leituras que não dependem do calendário (você)

```bash
node scripts/sessao-local-go.mjs --etapa=estornos-pix-real --registrar
node scripts/sessao-local-go.mjs --etapa=super-admin --registrar        # tem de dar SEGURO
node scripts/sessao-local-go.mjs --etapa=liberacoes-previa --csv=<relatorio.csv> --registrar
ANTHROPIC_API_KEY=... node scripts/sessao-local-go.mjs --etapa=ia-claude-eval --registrar
```

- **`super-admin`:** a resposta `SENHA_DE_SEMENTE` ou `SEM_MFA` vai para o
  dono. Ele troca a senha ou ativa o MFA no perfil de `admin@demo.com`.
- **CSV de liberações:** o dono baixa no Mercado Pago (Relatórios →
  Liberações), cobrindo os Pix e o cartão reais. O arquivo vale 7 dias
  (`docs/runbooks/conciliacao-d1-mercadopago.md`).
- **Chave da Anthropic:** o dono define `ANTHROPIC_API_KEY` no terminal. O
  eval custa centavos.

## Passo 6: volume desanexado (dono no painel, você no terminal)

Siga a seção "Volume desanexado" de `docs/runbooks/railway-inventory.md`
(etapas `volume-copia` e `volume-desanexado`). A cópia é cifrada com `age`, e
o dono guarda a identidade em dois lugares. Só depois da cópia conferida o dono
apaga o serviço temporário e o volume.

Se a Railway não deixar anexar o volume, **pare**: a decisão volta para o
dono.

## Passo 7: ensaio de rollback (dono clica, você cronometra, 30 min)

Faça num horário de pouco movimento.

```bash
node scripts/sessao-local-go.mjs --etapa=rollback-medir --direcao=ida --sha=00403de6645bbcc22200baa092daf44e15596030
#   dono: Redeploy do deployment 00403de6 nos 7 serviços (API, 4 workers, kafka-consumer, painel, loja)
node scripts/sessao-local-go.mjs --etapa=rollback-medir --direcao=volta --sha=<M> --registrar
#   dono: Redeploy do deployment M nos mesmos 7
```

No mesmo dia, peça ao dono o **Redeploy do `synthetic-monitor`** no painel. O
deployment atual dele não pode ser republicado, e isso bloqueia o inventário.

## Passo 8: o dono usa o Claude

O Claude já está ligado na conta do dono. O canário exige **pelo menos 10
conversas de chat em 7 dias**, com perguntas reais da operação dele. Lembre o
dono antes de 13/10.

## Passo 9: dia da captura (a partir de 13/10, 06:20 UTC, tudo dentro de 24 h)

```bash
node scripts/sessao-local-go.mjs --etapa=backups-manifestos --registrar
node scripts/sessao-local-go.mjs --etapa=backups-check --registrar
#   restore de um dos três: docs/runbooks/blk-backup-001-fechamento.md §3 (identidade age do dono)
node scripts/sessao-local-go.mjs --etapa=backups-restore --relatorio=<mawall-restore-<id>.json> --registrar
node scripts/sessao-local-go.mjs --etapa=producao-identidade --registrar
node scripts/sessao-local-go.mjs --etapa=producao-migrations --registrar
node scripts/sessao-local-go.mjs --etapa=frota --registrar
node scripts/sessao-local-go.mjs --etapa=escopo-producao --registrar    # confere também: nenhum grant de produção do iFood
node scripts/sessao-local-go.mjs --etapa=conta-cliente-senha --registrar   # a loja é achada no banco
node scripts/sessao-local-go.mjs --etapa=mesa-qr --registrar               # idem
node scripts/sessao-local-go.mjs --etapa=ia-claude --registrar
node scripts/sessao-local-go.mjs --etapa=smoke --registrar
node scripts/sessao-local-go.mjs --etapa=canario --registrar
node scripts/sessao-local-go.mjs --etapa=vigia --registrar
node scripts/sessao-local-go.mjs --etapa=inventario     # sem --volume-retido
#   manifesto: migrationPolicy.baseSha = M
pnpm release:manifest inventory-binding --write          # esperado: blockerCodes []
node scripts/sessao-local-go.mjs --etapa=program-truth
```

Commite cada grupo de provas na `go/w1-provas`.

## Passo 10: o candidato (você, horas)

```bash
node scripts/sessao-local-go.mjs --etapa=gate --commitar-atestacao
pnpm security:local -- --todas
node scripts/sessao-local-go.mjs --etapa=preflight      # preflight + verify, Docker, horas
pnpm --filter @restaurant-os/menu build
node scripts/check-menu-browser-quality.mjs --include-conditional-delivery --include-conditional-online-payment --include-conditional-public-link --report=artifacts/menu-browser-quality/w1.json
node scripts/sessao-local-go.mjs --etapa=status-go      # zero pendências
```

## Passo 11: o GO (o dono assina no terminal dele)

O dono roda, no Terminal dele, de `restaurant-os/`:

```bash
node scripts/sessao-local-go.mjs --etapa=promover-go --principal=luiz@mawall --assinar=$HOME/.ssh/mawall_go_ed25519
#   ele digita PROMOVER e a senha da chave
```

Depois, você:

```bash
git add docs/releases/evidence/go && git commit -m "release: GO W1 assinado pelo dono"
node scripts/sessao-local-go.mjs --etapa=gate --commitar-atestacao
node scripts/sessao-local-go.mjs --etapa=verificar-go   # GO VERIFICADO
git push -u origin go/w1-provas
```

Avise o dono para pedir à sessão da nuvem a PR e o merge da `go/w1-provas`. O
recibo só mexe em `docs/`, então nada é reconstruído.

## O que pode travar

| O que acontece | O que fazer |
| --- | --- |
| uma etapa do gate reprova no Passo 1 | corrija a causa, commite e ateste de novo; nunca afrouxe o teste |
| o `synthetic-monitor` continua sem poder ser republicado depois do Redeploy | pare: é decisão nova do dono |
| o `release:verify` reprova numa das 46 fases | corrija e ateste de novo; é o que ele existe para pegar |
| uma prova vence (24 h, 7 dias, 30 h no backup) | refaça a leitura e capture o inventário de novo |
| a sonda não acha loja | ligue a capacidade numa filial publicada ou passe `--loja=<slug>` |
| menos de 10 conversas com o Claude | o dono usa o chat e você repete `ia-claude` |

No fim de cada sessão, grave o andamento em
`auditoria/go-formal-2026-10-11/andamento-sessao-local.md`: o que passou, o
que reprovou, o que ficou com o dono e o SHA de cada commit.
