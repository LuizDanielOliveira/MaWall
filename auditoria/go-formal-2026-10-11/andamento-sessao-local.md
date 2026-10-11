# Andamento da sessão local: GO formal W1

Diário da sessão local (máquina do dono), no formato pedido por
[`CONTINUAR-SESSAO-LOCAL.md`](CONTINUAR-SESSAO-LOCAL.md). Horas em UTC.

## Sessão de 11/10/2026, depois da Sinapse (20:20 a 20:55)

A PR #430 (Sinapse nova) entrou na `main` às 20:20:03 como `8c094889`, atestada
pela sessão que a fez. O dono avisou no chat ("sinapse entrou!").

**Onde parou:** Passo 2 do guia feito com M = `8c094889`. O próximo passo do
guia que depende só da sessão local é o Passo 5 (leituras), agora com
`--registrar`.

### O que passou

| Item | Resultado |
| ---- | --------- |
| `go/w1-provas` | `git merge origin/main` sem conflito (`73c587be`) e `git cherry-pick ba882281` sem conflito (`45a91181`), como pedido. |
| `node --test scripts/tests/*.test.mjs` | 969 de 969, antes e depois de trocar `PRODUCAO.sha`. |
| Railway | API, painel, 3 workers e consumidor Kafka em `SUCCESS` em `8c094889`; o último às 20:34:23. **A loja saiu `SKIPPED`** e segue em `2152bf3e`: a PR não toca as entradas dela. |
| `frota` | `PASS` às 20:36:11, 5 membros em `8c094889`, sem `capability-drift`. Três leituras antes ainda mostravam um membro antigo. |
| Vigia externo | Re-etiquetado às 20:36 com o "sim" do dono (versão `15f64e2e`). Lista: API e painel em `8c094889`, loja em `2152bf3e`. Às 20:46, os 13 checks em `OK`. |
| `producao-identidade` | `PASS` às 20:37:25 com `PRODUCAO.sha` = `8c094889`; mesmo head e mesma impressão do schema. |
| `PRODUCAO.sha` | Trocado de `d6a68ddf` para `8c094889`, com recibo em `restaurant-os/docs/releases/evidence/producao-identidade-2026-10-11.md`. |

### Provas registradas (20:50)

Com a produção em M, a regra de não usar `--registrar` deixou de valer.

| Prova | Leitura | Vale até |
| ----- | ------- | -------- |
| `super-admin-seguro` | `SEGURO`: senha própria e MFA | 7 dias em torno da captura do inventário |
| `pix-estorno-real` | `CONFIRMED_REFUNDED_ONCE` | sem prazo |
| `estornos-disposicao` | total 0 | 24 h em torno da captura: **vai precisar ser relida no dia da captura** |

Os três arquivos estão em `restaurant-os/docs/releases/evidence/go-w1/`, sem
segredo. Commit `2d251245`.

`status-go` às 20:51: `NO_GO`, 27 condições faltando, como esperado nesta
fase. O que ele diz de útil:

- As três provas aparecem `INVALIDA` porque o inventário versionado ainda é o
  de 10/10 (`00403de6`) e a prova diz `8c094889`. Passam a valer quando o
  inventário for capturado de novo, no dia da captura.
- O inventário antigo ainda acusa o volume retido, o `synthetic-monitor` sem
  poder ser republicado (clique do dono) e os serviços de backup num deployment
  anterior às entradas atuais. Tudo isso se mede de novo na captura.
- Faltam as provas do dia da captura, o ensaio de rollback, a atestação do
  candidato, `preflight`, `verify`, `security:local --todas` e o
  navegador da loja.

### Observações

- **"Os 7 serviços em M" não vale para esta publicação:** são 6. A loja fica
  em `2152bf3e` até uma PR tocar nela. O vigia já espera isso.
- Entre a API subir (por volta de 20:22) e a re-etiqueta (20:36), o vigia
  comparou a API com a etiqueta antiga. O KV não guarda histórico de alertas;
  a última mensagem ao Discord foi entregue às 20:40:00.
- Não foram mexidos a base da política de migrations nem o alvo de rollback
  do manifesto: andam com a prova de convergência e o inventário.

### Commits

| SHA | Ramo | O que é |
| --- | ---- | ------- |
| `8c094889` | `main` | Squash da #430 (feito por outra sessão). |
| `73c587be` | `go/w1-provas` | Merge da `main` nova. |
| `45a91181` | `go/w1-provas` | Cherry-pick de `ba882281`: o GO mede a Sinapse nova. |

| `6c4a0214` | `go/w1-provas` | `PRODUCAO.sha` = `8c094889`, com o recibo da leitura. |
| `2d251245` | `go/w1-provas` | Três provas do GO W1. |

### O que ficou com o dono

- As 10 conversas com o Claude no sistema até 13/10.
- Baixar o relatório de liberações do Mercado Pago (Relatórios → Liberações).
- Definir no terminal dele a chave da Anthropic quando a sessão for rodar
  `ia-claude-eval`.
- Os cliques do ensaio de rollback e do Redeploy do `synthetic-monitor`, e a
  assinatura do GO.

## Sessão de 11/10/2026, depois do merge (16:00 a 19:15)

A PR #431 foi mesclada pela sessão da nuvem às 16:00:12 como `2152bf3e`
(squash; `git diff 2152bf3e 64753c79` vazio; `gate-verify-attestation
origin/main` responde `ATESTADO`). A #429 foi fechada sem merge.

**Regra desta rodada, dada pelo dono:** a Sinapse (#430) entra antes do GO e
muda o código de produção de novo. Por isso nada foi registrado como prova
(`--registrar` não foi usado), `PRODUCAO.sha` não foi trocado, e não houve
ensaio de rollback nem captura de inventário. Nada foi mesclado na `main`.

### O que passou

| Item | Resultado |
| ---- | --------- |
| Ramo de trabalho | `go/w1-provas` recriado de `origin/main` (`2152bf3e`) com o commit do diário; enviado. |
| Railway | Os 7 serviços em `SUCCESS` no commit `2152bf3e` (o último, `restaurant-os-worker`, às 16:14:30). `mawall-backup`, `db-backup-watchdog` e `synthetic-monitor` saíram `SKIPPED`. |
| `producao-identidade` | A API serve `2152bf3e`, com o head de migrations e a impressão do schema de sempre. A etapa sai `FAIL` só por `PRODUCAO.sha` antigo, como previsto. |
| `frota` | `PASS` às 16:16:02: `ok: true`, `capabilityDrift` vazio, 5 membros em `2152bf3e`. Às 16:15:01 e 16:15:32 ainda aparecia um `worker-critical` em `d6a68ddf`. |
| Painel e loja | `/version.json` dos dois em `2152bf3e` (builds de 16:03 e 16:10). |
| Vigia externo | Re-etiquetado em `2152bf3e` às 16:17, com o "sim" do dono no chat. Versão `0b6e0db1`; a raiz responde 404. O código do vigia não mudou na #431. |
| `estornos-leitura` | 9 estornos, os mesmos 9 ids de 10/10 (nenhum novo, nenhum a menos). 8 `UNKNOWN`, encerráveis pela declaração do dono; 1 `NEVER_CHARGED`, conciliável pela prova do Mercado Pago. Todas as cobranças `EXPIRED`. Nada gravado. |

### O que reprovou

| Item | Resultado | Para quem |
| ---- | --------- | --------- |
| `super-admin` | `INSEGURO` às 16:18 e às 17:00: `admin@demo.com` estava com **senha de semente**, com MFA cadastrado. Resolvido às 19:04 (ver abaixo). | resolvido |
| Vigia, entre o merge e a re-etiqueta | `api-version` e `api-fleet` acusaram `RELEASE_IDENTITY_DIVERGED` às 16:10:56 e 16:16:03; na segunda o vigia **enviou alerta**. Curaram às 16:20:54. Painel e loja divergiram uma vez (16:16:03), sem alerta; a sonda deles roda de 15 em 15 minutos. | informativo |

O alerta das 16:16 é a fresta conhecida entre a frota convergir e o vigia ser
re-etiquetado. A re-etiqueta esperou a frota inteira (16:16:02) e o "sim" do
dono.

Às 16:30:00 a sonda do painel e da loja voltou a `OK`: os 13 checks do vigia
estão saudáveis, sem alerta novo.

### Continuação (16:30 a 16:45)

O dono respondeu no chat: a primeira tentativa do `ssh-keygen` falhou porque
`C:\Users\Luiz\.ssh` não existia; mandou a declaração dos estornos; e escreveu
"o 4, pode instalar e fazer o necessário!" sobre o volume.

| Item | Resultado |
| ---- | --------- |
| Pasta `.ssh` | Criada (`C:\Users\Luiz\.ssh`). O dono repete o `ssh-keygen`. |
| `age` | Instalado pelo winget: `FiloSottile.age` 1.3.2. O PATH só vale em terminal novo. |
| Identidade das cópias | Gerada em `C:\Users\Luiz\.config\mawall\copias.age`. Destinatário (público): `age1vnpqcndwwmdnc6jfzddaq379f4g8fcdlvyu7g22leujlrakx85wqxldrwz`. |
| Volume `postgres-volume-gYAq` | Lido na Railway: `fb3de47d-…`, 136 MB, `Ready`, sem serviço. |
| Serviço temporário | `copia-volume-gyaq` criado em produção às 16:35 (id `8c16389b-74a5-4e98-9a40-bfd27a13325e`), imagem `alpine:3.20`, só com as variáveis que a Railway injeta, sem TCP Proxy, **sem volume anexado**. |
| Prévia da declaração | Sessão do banco somente leitura e confirmação respondida com "NAO": a ferramenta aceitou o formato (sha256 `a1e4830a…479d`), `DRY-RUN`, zero escrita no provedor. Os 8 ids citados são exatamente os 8 encerráveis; o de sandbox não está nela. Nenhuma das 9 cobranças consta como paga nem lançada no caixa. |

**Parou aqui no volume:** o classificador de segurança da sessão negou a
alteração do serviço em produção (comando de partida pelo
`serviceInstanceUpdate`). Nada além da criação do serviço foi feito. Para
seguir, o dono precisa nomear as ações no chat ou fazê-las no painel.

O caminho planejado evita o `railway ssh`, que exige chave SSH cadastrada na
conta: o comando de partida lista a pasta do volume e o log mostra o
`PG_VERSION`; depois a imagem vira `postgres:<versão>`, a senha nova é
definida pelo socket local na partida, e o TCP Proxy sai pelo `railway
tcp-proxy`.

### Chave do dono e declaração final (16:45 a 16:55)

| Item | Resultado |
| ---- | --------- |
| Passo 3, `chave-dono` | `PASS`. O dono gerou a chave no terminal dele; a etapa registrou só a parte pública como `luiz@mawall`. Impressão digital `SHA256:oQci3FyeQFMSlQ9+BqLN1VQ8tZk9tm7iYH0o44+Lcto`, igual à do terminal. Commit `ab48cbf6`. |
| Teste de `allowed_signers` | Prendia o arquivo versionado vazio e reprovou com a chave registrada. Passou a prender exatamente esta chave (principal, namespace e impressão digital). 58/58 nos testes de recibo, promoção, roteiro e escopo. |
| Declaração final | O dono preencheu `Titular: Luiz Daniel`. Cópia byte a byte em `C:\Users\Luiz\Documents\mawall-declaracao-estornos-2026-10-11.txt` (caminho sem espaços), sha256 `4d4ee278…0cec9`, 971 bytes. Prévia somente leitura: mesmos 8 por declaração (R$ 63,00) e 1 pelo PSP (R$ 1,00), nenhuma cobrança paga, zero escrita. |

Falta só o dono escrever `CONCILIAR` e `ENCERRAR` no chat.

### Estornos fechados e volume montado (17:00 a 17:15)

O dono escreveu no chat "ENCERRAR E CONCILIAR!" e autorizou, com as ações
nomeadas, configurar o serviço temporário em produção (comando de partida,
anexar o volume, trocar a imagem para `postgres`, senha nova, TCP Proxy).

| Item | Resultado |
| ---- | --------- |
| `estornos-leitura` (17:03) | Os mesmos 9 ids; a declaração cita os 8. |
| `estornos-conciliar-psp`, 1ª tentativa (17:04) | **Falhou antes de gravar:** o motivo, com espaços, chegou partido à ferramenta (`Argumento invalido: conferida`). Corrigido no roteiro em `59afb1d6`. |
| `estornos-conciliar-psp` (17:06) | `PASS`: 1 aplicado (sandbox, R$ 1,00, `NEVER_CHARGED`), 0 falhas, 0 escritas no provedor. |
| `estornos-declaracao` (17:06) | `PASS`: 8 aplicados por declaração (`APPLIED_OWNER_ATTESTATION`), 0 falhas, 0 escritas no provedor. Declaração sha256 `4d4ee278…0cec9`, autor `Luiz`. |
| `estornos-leitura` (17:07) | **Total 0.** Sem `--registrar`, como pedido. |
| Serviço temporário | Comando de partida definido às 17:08; a trava da sessão liberou depois da autorização nomeada. |
| Volume | `postgres-volume-gYAq` anexado a `copia-volume-gyaq` às 17:08:31, em `/var/lib/postgresql/data`. A Railway não recusou. |
| O que há no volume | `pgdata/PG_VERSION` = 18. Arquivos de 07/08/2026 22:17; última atividade do banco em 07/08/2026 22:22 UTC. |
| Postgres temporário | Imagem `postgres:18` (18.6), `PGDATA=/var/lib/postgresql/data/pgdata`. Log: "Skipping initialization" e "ready to accept connections". Senha nova definida pelo socket local na partida, sem `railway ssh`; fica só na variável do serviço temporário. |
| Conteúdo, lido em sessão somente leitura | Dois bancos, `postgres` e `railway`, cerca de 7,5 MB cada, **zero tabelas de usuário** nos dois, só o esquema `public` e a extensão `plpgsql`, 1 papel. O volume guarda um Postgres vazio. |
| TCP Proxy | Aberto duas vezes por cerca de 15 s para essa leitura e apagado em seguida. Nenhum proxy aberto agora. |

Falta o dono escrever `COPIAR` para a etapa `volume-copia`.

O texto "8 estorno(s) ... nenhum foi alterado" que a ferramenta imprime no fim
da aplicação por declaração é genérico: o relatório `declaracao-aplicada.json`
mostra os 8 aplicados, e a releitura confirma.

### PR #432 e cópia do volume (18:30 a 19:05)

| Item | Resultado |
| ---- | --------- |
| Atestação da #432 (`bcccace1`) | Iniciada às 18:34 a pedido, depois de três checagens rápidas limpas (Program Truth, TruffleHog no intervalo, testes novos sem caminho que quebra no Windows). **Interrompida pelo dono**: a #432 foi fechada às 18:35 e a Sinapse entra pela #430. Nada foi commitado nem enviado para `permis/great-pasteur-ktpk60`. |
| `volume-copia`, 1ª tentativa (19:00) | O dono escreveu `COPIAR`. O dump saiu inteiro (pg_dumpall 0, age 0, decifrado com 3.537 bytes), mas a etapa reprovou a própria conferência e apagou a cópia. Causa: o leitor do dump guardava a primeira e a última linha cruas, que num `pg_dumpall` de verdade são `--`. Corrigido em `97a0ac36`. |
| `volume-copia` (19:02) | `PASS`. Cópia cifrada em `C:\Users\Luiz\mawall-copias\postgres-volume-gYAq-20261011T190257Z.sql.gz.age`, 1.106 bytes, sha256 `39e874d9…b8c9`, 1 banco no dump. Decifrada com a identidade do dono e conferida. Recibo em `docs/releases/evidence/volume-postgres-gyaq-copia-20261011T190349Z.json`. |
| TCP Proxy | Aberto só durante cada tentativa (cerca de 1 minuto) e apagado. Nenhum proxy aberto. |
| `super-admin` (19:04) | O dono trocou a senha de `admin@demo.com`. Releitura: **`PASS`, `SEGURO`: senha própria e MFA ativo.** Sem `--registrar`. |

### Volume apagado pelo dono (19:11)

O dono avisou no chat que guardou a cópia e a identidade num segundo lugar e
que apagou o serviço e o volume no painel.

| Item | Resultado |
| ---- | --------- |
| Serviço `copia-volume-gyaq` | Não existe mais (listagem das 19:11: os 13 serviços de sempre). |
| Volume `postgres-volume-gYAq` | Sem serviço e **em exclusão**: `isPendingDeletion: true`, com `deletedAt` em **13/10/2026 19:11 UTC**. A Railway segura o volume apagado por 48 horas antes de removê-lo de vez. |
| `volume-desanexado --apagado` | `PASS`. A etapa só confere o recibo e a declaração de que foi apagado; a prova é o inventário sem `--volume-retido`. |

**Atenção para o dia da captura:** até 13/10 às 19:11 UTC o volume ainda
aparece na listagem da Railway, marcado como em exclusão. O roteiro diz que a
captura do inventário recusa enquanto o volume existir. Não testei como ela
trata um volume em exclusão (inventário não é desta rodada); se recusar, o
inventário limpo só sai depois desse horário.

### Quando a #430 entrar na `main` (pedido do dono, 11/10)

1. No `go/w1-provas`: `git fetch origin`, `git merge origin/main`.
2. `git cherry-pick ba882281` (ajustes do GO para medir a Sinapse; só scripts
   e docs) e `node --test scripts/tests/*.test.mjs`. A correção do Windows
   que vale é a `59afb1d6`.
3. Com os 7 serviços no SHA novo (M): re-etiquetar o vigia com M, rodar
   `frota` e `producao-identidade`, trocar `PRODUCAO.sha` para M com recibo
   e seguir o guia.

### Defeitos do roteiro achados nesta rodada

| Onde | O que acontece |
| ---- | -------------- |
| Argumento com espaço (Windows) | `--declaracao=` com espaço no caminho e o `--reason=` das duas etapas de escrita chegavam partidos à ferramenta. **Corrigido em `59afb1d6`**, com dois testes (um passa por um `.cmd` de verdade). |
| `estornos-declaracao`, prévia que falha | A etapa pedia `ENCERRAR` mesmo com a prévia reprovada. **Corrigido em `59afb1d6`**: sem prévia, para sem perguntar. |
| Mensagem final da ferramenta de estornos | Depois de aplicar por declaração ela ainda imprime "nenhum foi alterado". Não corrigido. |
| Leitor do dump do volume | Lia a primeira e a última linha cruas do `pg_dumpall`, que são `--`; reprovava todo dump de verdade. **Corrigido em `97a0ac36`**; o que o recibo exige não mudou, e o teste passou a usar o formato medido nas versões 16.14 e 18. |

### O que não foi feito, e por quê

| Item | Por quê |
| ---- | ------- |
| Provas com `--registrar`, `PRODUCAO.sha`, inventário e ensaio de rollback | Ficam para depois que a Sinapse (#430) entrar na `main`, por ordem do dono. |

### Commits

| SHA | Ramo | O que é |
| --- | ---- | ------- |
| `2152bf3e` | `main` | Squash da #431 (feito pela nuvem). |
| `f309459a` | `go/w1-provas` | O diário da manhã, reaplicado sobre a `main` nova. |
| `c13b28d0` | `go/w1-provas` | Diário da rodada depois do merge. |
| `ab48cbf6` | `go/w1-provas` | Chave pública do dono e o teste que a prende. |
| `59afb1d6` | `go/w1-provas` | Roteiro: argumento com espaço no Windows e prévia que falha. |
| `97a0ac36` | `go/w1-provas` | Roteiro: o leitor do dump lê um `pg_dumpall` de verdade. |

### O que ficou com o dono

Nada pendente desta rodada. O que segue no guia: as 10 conversas com o Claude
até 13/10, o relatório de liberações do Mercado Pago, os cliques do ensaio de
rollback e a assinatura do GO.

## Sessão de 11/10/2026, antes do merge (12:00 a 15:30)

**Onde parou:** Passo 1 feito, à espera do merge da PR #431. O Passo 2 não
começou.

### O que passou

| Passo | Resultado |
| ----- | --------- |
| 0, preparar | `PASS` em `e0e690f5`: Node 22.23.3, pnpm 11.26.0, árvore limpa, hook, Docker 29.5.2. |
| 1, atestação (rodada 2) | `PASS` em `c716d38f`: gate 53/53, Semgrep, auditoria de dependências, varredura de segredo e Program Truth. Atestação commitada em `64753c79`. |

### O que reprovou

A rodada 1 da atestação, em `e0e690f5` (12:02 a 12:47), reprovou. Nada foi
enviado para o ramo da nuvem.

| Onde | Causa | Correção |
| ---- | ----- | -------- |
| Etapas 37 e 47 | Dois testes novos faziam `import(require.resolve("vite"))`; no Windows o `import()` exige URL `file://`. | `pathToFileURL` (`c716d38f`). |
| Etapa 22 | `go-local-promotion.test.mjs` comparava caminho do sistema com caminho de repositório. | Separador normalizado (`c716d38f`). |
| Varredura de segredo | O commit `91ccfcca` do ramo tinha uma URL de banco falsa de teste, removida no topo em `2d5a9b08`. O TruffleHog lê o histórico. | Ramo com um commit só. |
| Program Truth | Âncora `2c9b7a6f` a 71 commits do topo do ramo (teto 25). | Ramo com um commit só; nada reprojetado. |

Os três testes foram alterados só no tratamento de caminho. Nenhum oráculo,
limite ou baseline mudou.

### Decisão do dono

O dono escolheu enviar o resultado como **PR nova** em vez de sobrescrever o
ramo da nuvem ou devolver o trabalho a ela (resposta no chat, 11/10).

### Commits

| SHA | Ramo | O que é |
| --- | ---- | ------- |
| `fbb0c61b` | `atestar/pr-429-linear` | Árvore idêntica à de `e0e690f5`, num commit só sobre `2c9b7a6f`. |
| `c716d38f` | `atestar/pr-429-linear` | Os três testes rodam no Windows. Commit atestado. |
| `64753c79` | `atestar/pr-429-linear` | Arquivo de atestação. Topo da PR #431. |

Esta seção foi escrita num commit local sobre `64753c79` e reaplicada sobre a
`main` depois do merge (`f309459a`).

### O que ficou com o dono

- **Pedir o merge da #431** à sessão da nuvem (ou autorizar a sessão local a
  mesclar). O merge republica os 7 serviços. A #429 fecha sem mesclar.
- Enquanto a #431 não entra, **não mesclar outra PR na `main`**: a atestação
  vale para a árvore em cima de `2c9b7a6f`. A #430 (Sinapse) está aberta.
- O resto da lista do guia continua igual: gerar a chave, baixar o CSV de
  liberações, os cliques na Railway, as 10 conversas com o Claude até 13/10 e
  a assinatura do GO.

### Para a próxima sessão

- Depois do merge, a nuvem precisa recomeçar da `main`. O ramo
  `permis/great-pasteur-ktpk60` ainda carrega `91ccfcca` e reprova a varredura
  de segredo em qualquer PR que parta dele.
- Teste escrito em Linux quebra aqui por caminho de arquivo. Antes de atestar
  um ramo da nuvem, vale procurar `import(require.resolve(` e comparação de
  caminho com `/` nos testes novos.
- A rodada completa da atestação levou 45 e 47 minutos nesta máquina.
