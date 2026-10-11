# Super-admin de produção continua `admin@demo.com` — decisão do dono (11/10/2026)

## A decisão

Em 11/10/2026, na sessão da nuvem, o dono respondeu à pendência "trocar
`SUPER_ADMIN_EMAILS=admin@demo.com` por conta real com MFA":

> "a 2 eu estou dizendo que vai ficar no admin@demo eu quero assim então tire
> isso de ser impedido"

A pendência sai da lista do GO. `SUPER_ADMIN_EMAILS` continua
`admin@demo.com` na API de produção. Nenhuma variável muda.

## Por que o e-mail não é o risco, e o que precisa ser verdade

O endereço é só o rótulo da conta que tem autoridade de plataforma (38 rotas
atrás do `SuperAdminGuard`, `services/api/src/auth/super-admin.ts`). O risco
real seria outro: a conta de produção com a senha que a semente de
demonstração grava em banco local (`prisma/seed.ts`: `admin@demo.com /
admin123`), ou sem segundo fator.

A semente se recusa a escrever fora de banco local, e as ações destrutivas de
plataforma pedem step-up com MFA. Mesmo assim, as duas coisas abaixo são
**condição** desta decisão:

1. a senha da conta **não** é nenhuma senha de semente do repositório;
2. a conta tem **MFA ativo** (`MultiFactorCredential`).

## Como provar (só leitura)

Etapa `super-admin` do roteiro da sessão local:

```bash
node scripts/sessao-local-go.mjs --etapa=super-admin
```

Ela chama `services/api/scripts/check-super-admin-production-state.mjs`. A
sessão do banco é somente leitura (`default_transaction_read_only=on`), e o
argon2 confere o hash contra as senhas de semente sem imprimi-lo. A saída é só
o veredito, por e-mail:

- `SEGURO`: conta ACTIVE, senha própria e MFA ativo.
- `SENHA_DE_SEMENTE`: troque a senha imediatamente.
- `SEM_MFA`: ative o segundo fator no perfil.
- `CONTA_INEXISTENTE`: a lista aponta para uma conta que não existe.

O veredito `SEGURO` entra como evidência datada em
`docs/releases/evidence/super-admin-producao-<AAAA-MM-DD>.json`. Com ele, a
decisão fica fechada.

## O que esta decisão NÃO muda

- A regra de `super-admin.ts` ("nunca trancar o dono para fora") continua.
- `IMPERSONATION_ENABLED=false` continua.
- Entrada com prazo (`email|AAAA-MM-DD`) continua disponível se um dia houver
  outro super-admin.
