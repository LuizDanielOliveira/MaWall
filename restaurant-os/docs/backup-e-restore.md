# Backup e restore drill

## Objetivo

O baseline local comprova que um backup PostgreSQL pode ser criado, validado e
restaurado sem tocar no banco de origem. Ele é um ensaio técnico; produção ainda
exige armazenamento externo imutável, criptografia com KMS, retenção, alertas e
responsáveis formalmente definidos.

## Comandos

Na raiz de `restaurant-os`, com o Docker Desktop ativo:

```powershell
pnpm db:backup
pnpm db:restore:drill
pnpm db:backup:drill
pnpm db:drill:audit   # não precisa de Docker: audita se a evidência ainda vale
```

`db:backup:drill` executa o ciclo completo:

1. recusa qualquer `DATABASE_URL` diferente do Compose local conhecido;
2. lê a impressão digital financeira da origem **antes** do dump;
3. cria um `pg_dump` consistente em formato custom, sem owner ou ACL;
4. valida a estrutura do arquivo com `pg_restore --list`;
5. lê a impressão digital **de novo** e só grava a referência no manifesto se as
   duas leituras forem idênticas — prova de que o dinheiro não mudou durante a
   janela do dump. Se mudou, o manifesto marca a referência como `instavel` e
   fica **sem** número, em vez de gravar um número que descreve outro instante;
6. calcula SHA-256 e registra manifesto sem credenciais;
7. restaura em um banco descartável de nome aleatório;
8. compara tabelas, migrations, tenants, usuários e eventos **contra o
   manifesto daquele dump**, nunca contra uma leitura nova da origem;
9. **compara o dinheiro** contra a referência do manifesto — 50 tabelas, 131
   colunas de dinheiro (119 de centavos e 12 equivalentes declaradas à mão em
   `MONEY_EQUIVALENT_COLUMNS`: pontos do clube e nota materializada da loja
   desde 29/09/2026; regras e preço em pontos do clube e taxas em bps de
   pedido de canal, modificador e cupom desde 09/10/2026; números medidos por
   `pnpm check:recovery-coverage`), recorte por status/método/tipo e digest
   linha a linha, com tolerância ZERO. O backup de produção
   (`services/db-backup`) usa a MESMA lista no catálogo financeiro v2 —
   ver [`runbooks/blk-backup-001-fechamento.md`](runbooks/blk-backup-001-fechamento.md) §7;
10. mede o tempo de restauração separado do tempo de validação;
11. remove o banco descartável mesmo quando o drill falha.

A leitura financeira **nunca derruba o backup**. Ela é uma afirmação _sobre_ o
dump; se falhar (banco local atrás do HEAD, por exemplo), o certo é um manifesto
que admite não saber — não um `.dump` órfão no disco porque a métrica não pôde
ser calculada.

## A contagem não é o dinheiro

Até 07/08/2026 a comparação de contagens era o veredito inteiro: cinco números,
nenhum deles de valor. Um restore que devolvesse todas as linhas com
`totalCents` truncado ou `paidCents` zerado passava com `"result": "passed"`,
porque o número de linhas batia. A comparação de dinheiro existe por causa
disso, e ela reprova o drill apontando a **primeira divergência com o número da
linha**, em `<dump>.financial-report.txt`.

Um `.drill.json` com `version: 1` (sem o campo `financialValidation`) é anterior
a essa mudança: ele provou que as linhas voltaram, nunca que o dinheiro voltou.

**A referência é o manifesto, não a origem viva.** A primeira versão comparava o
restaurado contra uma leitura nova do banco de origem, feita depois que o restore
terminava — o arquivo descrevia o instante T e a leitura descrevia T+Δ. Qualquer
escrita nessa janela virava `RESTORE REPROVADO. O backup nao reproduz o dinheiro
da origem` para um backup íntegro. Um dump **sem** referência no manifesto (todos
os anteriores a 08/08/2026) não recebe veredito financeiro inventado: o drill
exige `--structure-only` e grava `result: "estrutura-apenas"`.

RPO e RTO medidos, o que ainda é desconhecido e os ensaios de rollback de deploy
e de migration estão em [recuperação: RPO, RTO e rollback](recuperacao-rpo-rto.md).

Backups e relatórios ficam em `artifacts/backups/`, caminho ignorado pelo Git.
Esses arquivos podem conter dados pessoais e devem permanecer restritos. O
script não executa reset, não remove volumes e não faz limpeza automática de
backups.

## Gate de produção

Antes de produção, ainda são obrigatórios:

- destino fora do host primário, versionado e com object lock;
- criptografia em trânsito e em repouso com chave fora do repositório;
- política de retenção alinhada à LGPD e ao RPO;
- backup automatizado e monitorado;
- restore drill periódico em ambiente isolado;
- validação funcional após restore (a validação financeira do passo 7 já cobre a
  parte de valores; falta a funcional de aplicação);
- registro de RPO, RTO, operador, evidência e decisão de aprovação —
  ver [recuperacao-rpo-rto.md](recuperacao-rpo-rto.md), onde MEDIDO e
  DESCONHECIDO estão separados linha a linha;
- procedimento de legal hold e descarte seguro.

## Railway: volume PostgreSQL

O banco de produção usa um volume persistente do Railway. A política alvo da
Onda 3 é combinar dois mecanismos independentes:

1. **snapshot nativo do volume** para recuperação rápida no mesmo projeto e
   ambiente;
2. **dump lógico externo criptografado** para recuperação fora do provedor e
   retenção imutável.

Agenda mínima do snapshot nativo:

- diário, com a retenção oferecida pelo Railway;
- semanal, com a retenção oferecida pelo Railway;
- um snapshot manual imediatamente antes de migration de alto risco;
- restore somente para um volume novo e validação isolada antes de qualquer
  troca de volume.

Na verificação de 14 de julho de 2026, a aba `Postgres > Backups` respondeu de
forma explícita que backups e point-in-time recovery (PITR) exigem o plano Pro.
O projeto atual não possui essa capacidade habilitada e, portanto, **não existe
agenda nativa nem evidência de restore do volume de produção**. A promoção para
Pro é uma decisão comercial externa e não deve ser executada automaticamente.
Até a contratação e o restore drill, o deploy não pode usar “backup configurado”
como critério aprovado.

Referências operacionais:

- [Backups de volumes no Railway](https://docs.railway.com/volumes/backups)
- [API pública para volumes e backups](https://docs.railway.com/integrations/api/manage-volumes)

O snapshot do provedor não substitui o segundo mecanismo. O dump externo deve
usar um bucket com versionamento, object lock e criptografia gerenciada por KMS;
o bucket nativo do Railway não satisfaz sozinho esse requisito. Nenhuma chave,
URL assinada ou credencial de banco deve ser gravada em logs ou no repositório.
