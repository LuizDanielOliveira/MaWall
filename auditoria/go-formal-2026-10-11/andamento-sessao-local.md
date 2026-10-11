# Andamento da sessão local: GO formal W1

Diário da sessão local (máquina do dono), no formato pedido por
[`CONTINUAR-SESSAO-LOCAL.md`](CONTINUAR-SESSAO-LOCAL.md). Horas em UTC.

## Sessão de 11/10/2026, depois do merge (16:00 a 16:45)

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
| `super-admin` | `INSEGURO`: `admin@demo.com` está com **senha de semente**. A conta existe, está ativa e tem MFA cadastrado (não saiu `SEM_MFA`). | dono: trocar a senha |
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
| Declaração final | O dono preencheu `Titular: Luiz Daniel`. Cópia byte a byte em `C:UsersLuizDocumentsmawall-declaracao-estornos-2026-10-11.txt` (caminho sem espaços), sha256 `4d4ee278…0cec9`, 971 bytes. Prévia somente leitura: mesmos 8 por declaração (R$ 63,00) e 1 pelo PSP (R$ 1,00), nenhuma cobrança paga, zero escrita. |

Falta só o dono escrever `CONCILIAR` e `ENCERRAR` no chat.

### Defeitos do roteiro achados nesta rodada (não corrigidos)

| Onde | O que acontece |
| ---- | -------------- |
| `estornos-declaracao`, caminho com espaço | No Windows, `--declaracao=` com espaço no caminho chega partido à ferramenta (`Argumento invalido: Documento`). A declaração precisa de um caminho sem espaços. |
| `estornos-declaracao`, prévia que falha | A etapa não confere a saída da prévia: mesmo com a prévia reprovada ela diz "Previa gravada" e pede `ENCERRAR`. Com o caminho quebrado a aplicação também falharia, então nada seria gravado, mas a pergunta não devia aparecer. |

### O que não foi feito, e por quê

| Item | Por quê |
| ---- | ------- |
| Passo 4, `estornos-conciliar-psp` e `estornos-declaracao` | Gravam no banco de produção. Falta a palavra de confirmação do dono. |
| Passo 6, volume | Parado na negativa do classificador, com o serviço temporário criado e vazio. |

### Commits

| SHA | Ramo | O que é |
| --- | ---- | ------- |
| `2152bf3e` | `main` | Squash da #431 (feito pela nuvem). |
| `f309459a` | `go/w1-provas` | O diário da manhã, reaplicado sobre a `main` nova. |
| `c13b28d0` | `go/w1-provas` | Diário da rodada depois do merge. |
| `ab48cbf6` | `go/w1-provas` | Chave pública do dono e o teste que a prende. |

### O que ficou com o dono

- **Trocar a senha do `admin@demo.com` agora.** No painel, logado nessa
  conta: Usuários, abrir o próprio usuário, "Senha", nova senha, "Salvar
  senha". Depois a sessão local repete `--etapa=super-admin`.
- **Gerar a chave do GO** no terminal dele (a pasta `.ssh` já existe):
  `ssh-keygen -t ed25519 -C "mawall go" -f $HOME\.ssh\mawall_go_ed25519`.
- **Estornos:** escrever `CONCILIAR` e `ENCERRAR` no chat.
- **Volume:** autorizar no chat, com as ações nomeadas, a configuração do
  serviço `copia-volume-gyaq` (comando de partida, anexar o volume, trocar a
  imagem, senha nova, TCP Proxy), ou fazer no painel. Guardar uma segunda
  cópia de `copias.age` fora desta máquina. Apagar o serviço e o volume no
  painel só depois da cópia conferida.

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
