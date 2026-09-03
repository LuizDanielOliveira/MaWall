# MFA TOTP, recovery codes e step-up

## Objetivo e garantias

Esta implementação adiciona um segundo fator TOTP compatível com aplicativos
autenticadores, códigos de recuperação de uso único e uma janela curta de
step-up para ações privilegiadas.

- O segredo TOTP ativo nunca é salvo em claro.
- O segredo provisório fica em uma tabela separada, expira e só é promovido
  depois da confirmação de um TOTP válido.
- A cifra usa AES-256-GCM, IV aleatório de 96 bits, tag de 128 bits e AAD que
  vincula o envelope ao `userId` e à versão da chave.
- Recovery codes possuem 80 bits aleatórios, são armazenados apenas como hash
  Argon2id e são consumidos com compare-and-set.
- Cada timestep TOTP só pode ser aceito uma vez. O timestep confirmado é
  persistido e usado como limite exclusivo na verificação seguinte.
- O login com MFA não emite access token nem refresh token antes do segundo
  fator. O challenge é opaco, armazenado como SHA-256, curto e de uso único.
- Refresh de sessão remove o estado de step-up; uma confirmação nova é exigida.
- Alterações de MFA e consumo de recovery code compartilham transação com a
  auditoria. Se a auditoria falhar, a alteração também falha.

## Configuração

Gere uma chave exclusiva por ambiente. Não reutilize nenhum segredo JWT. A
geração, custódia, injeção e limpeza seguem o procedimento canônico de
[geração e custódia no runbook de deploy](./deploy-railway.md#2-geracao-e-custodia).

Não use comandos que imprimam a chave no terminal ou a recebam como argumento.
O valor deve existir somente em memória durante a injeção, ser registrado
primeiro no cofre corporativo e nunca passar por log, ticket, chat, arquivo
`.env` ou histórico do shell.

Configure no gerenciador de segredos do ambiente:

```text
MFA_ENCRYPTION_KEY=<64 caracteres hexadecimais>
MFA_ENCRYPTION_KEY_VERSION=1
MFA_ISSUER=MaWall Restaurant OS
MFA_ENROLLMENT_TTL_SECONDS=600
MFA_CHALLENGE_TTL_SECONDS=300
MFA_STEP_UP_TTL_SECONDS=300
```

Em produção, `MFA_ENCRYPTION_KEY` é obrigatória no bootstrap. Em
desenvolvimento, sua ausência mantém a API disponível, mas os endpoints MFA
falham fechado com `503`.

## Rotação da chave

Nunca substitua a chave mantendo a mesma versão. Isso tornaria os envelopes
existentes indecifráveis.

1. Preserve a chave atual como `MFA_ENCRYPTION_KEY_PREVIOUS` e sua versão como
   `MFA_ENCRYPTION_KEY_PREVIOUS_VERSION`.
2. Gere outra chave aleatória, configure-a em `MFA_ENCRYPTION_KEY` e incremente
   `MFA_ENCRYPTION_KEY_VERSION`.
3. Faça deploy mantendo as duas chaves. Novos enrollments usam a versão nova.
4. Cada TOTP válido recifra a credencial com a chave atual dentro da mesma
   transação que grava o timestep anti-replay.
5. Monitore o banco até não existir `MultiFactorCredential.keyVersion` antigo.
6. Só então remova as duas variáveis `PREVIOUS`.

Contas que usarem apenas recovery code durante a janela não recifram o segredo;
elas precisam realizar um step-up TOTP ou novo enrollment antes da remoção da
chave anterior.

## Fluxos HTTP

### Enrollment autenticado

1. `POST /api/auth/mfa/enrollment` com `currentPassword`.
2. A resposta traz `otpauthUri` uma única vez; renderize o QR no cliente sem
   enviar o URI a analytics, logs ou error tracking.
3. `POST /api/auth/mfa/enrollment/confirm` com o código TOTP de seis dígitos.
4. A resposta traz dez recovery codes uma única vez. Depois dela, a sessão é
   revogada e o usuário precisa autenticar novamente.

Não existe endpoint para reler segredo ou recovery codes. Se o usuário não os
salvar, deve executar step-up e regenerar o conjunto; o conjunto anterior é
invalidado atomicamente.

### Login

- Usuário sem MFA mantém o fluxo existente.
- Usuário com MFA recebe `mfaRequired`, `challengeToken` e `expiresAt`, sem
  cookies de sessão.
- `POST /api/auth/mfa/login/complete` recebe challenge, tipo de fator e código.
  Somente depois da validação são emitidos access/refresh tokens.
- Segundo fator errado **conta** (desde 02/09/2026, achado AUTH-04): cada
  código recusado incrementa `MfaLoginChallenge.attempts` e, na quinta falha
  (`MFA_CHALLENGE_MAX_ATTEMPTS`), o desafio é apagado — quem está adivinhando
  volta ao primeiro fator. A mesma falha incrementa `User.failedLoginAttempts`
  e arma `loginLockedUntil` em `LOGIN_LOCKOUT_MAX_ATTEMPTS`, exatamente como a
  senha errada; conta bloqueada recusa o desafio sem avaliar o código. Cada
  recusa grava `auth.mfa_failed` na trilha (`factor`, `context`, `reason`,
  `challengeAttempts`, `challengeInvalidated`, `lockedNow`, `ipRef`).

### Step-up

`POST /api/auth/mfa/step-up` consome TOTP ou recovery code e substitui apenas o
access token. A prova recente expira no TTL configurado. Refresh não renova essa
prova.

Ações protegidas inicialmente:

- impersonação de superadmin;
- provisionamento de tenant e mutações de identidade pela plataforma;
- criação e alteração de cargos/permissões;
- criação e todas as mutações de usuários, inclusive senha, status, e-mail e
  atribuição de cargos;
- desativação do MFA e regeneração de recovery codes.

Leituras, login e refresh não exigem step-up.

## Resposta operacional

- Nunca copie URI TOTP, chave de ambiente ou recovery codes para tickets.
- Revogação/desativação de MFA incrementa `authVersion`, remove refresh tokens e
  invalida os challenges pendentes.
- Perda simultânea do autenticador e dos recovery codes ainda não possui bypass
  administrativo. Trate como recuperação de conta com verificação humana e
  procedimento específico antes de criar qualquer endpoint de reset.
- Alertas recomendados: múltiplos challenges por conta, falhas de TOTP
  (`auth.mfa_failed`, em especial `reason=invalid_factor_lockout`), recovery
  code usado, regeneração, desativação e falha ao resolver uma versão de chave.
