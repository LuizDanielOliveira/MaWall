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
