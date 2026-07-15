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
```

`db:backup:drill` executa o ciclo completo:

1. recusa qualquer `DATABASE_URL` diferente do Compose local conhecido;
2. cria um `pg_dump` consistente em formato custom, sem owner ou ACL;
3. valida a estrutura do arquivo com `pg_restore --list`;
4. calcula SHA-256 e registra manifesto sem credenciais;
5. restaura em um banco descartável de nome aleatório;
6. compara tabelas, migrations, tenants, usuários e eventos;
7. mede o tempo de restauração;
8. remove o banco descartável mesmo quando o drill falha.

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
- validação funcional após restore, além das contagens estruturais;
- registro de RPO, RTO, operador, evidência e decisão de aprovação;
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
