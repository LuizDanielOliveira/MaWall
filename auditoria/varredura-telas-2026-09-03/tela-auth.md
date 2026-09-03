# Tela: Entrada, MFA e segurança (`auth/LoginPage.tsx`, `auth/MfaStepUpProvider.tsx`, `settings/MfaSecurityPanel.tsx`, `lib/auth-error-message.js`)

## O que está certo
- `LoginPage` passa TODO erro por `safeAuthErrorMessage` com `surface: "login"` / `"mfa-login"` (:96, :143).
  O tradutor nunca lê `message` remota (política anti-oráculo), só `code` + status + surface.
- `SetPasswordPage` usa `PASSWORD_MIN_LENGTH` do contrato; sem número mágico.
- Lockout de login (`auth.service.ts:239-243`): checado ANTES da senha, sem feedback de acerto/erro durante a
  janela — correto para login (oráculo). Lá a frase genérica é intencional.

## Achados (meus, código) — do agente do painel de MFA, conferidos nas linhas citadas
1. **Step-up trancado vira "expirou, tente de novo"** — `mfa.service.ts:601-612` recusa conta trancada com
   `UnauthorizedException` de string pura (sem `code`); `safeAuthErrorMessage` cai em `stepUpExpired`.
   Código errado idem. Mensagem falsa que manda fazer a coisa errada. Fix: códigos `ACCOUNT_TEMPORARILY_LOCKED`
   (+ `retryAfterSeconds`) e `MFA_FACTOR_INVALID` no servidor; entradas em `CODE_COPY_KEYS`. No step-up a
   sessão já provou identidade — revelar o bloqueio ao titular é o certo.
2. **Cliente repete o POST de step-up depois do 401** — `isAuthFlowPath` (api.ts:62-70) não lista
   `/auth/mfa/step-up`; o 401 dispara refresh (sucede) e repete o mesmo código → segunda falha contada no
   lockout. Fix: incluir `/auth/mfa/step-up` (e `/auth/mfa/enrollment/confirm`).
3. **"Gerar novos códigos" apaga os anteriores sem confirmar** (`MfaSecurityPanel.tsx:261`; servidor
   deleteMany+createMany). Fix: `ConfirmDialog` com a consequência.
4. **Inscrição expirada (10 min) vira "não foi possível confirmar o código"** — 400 sem regra; `catch` não
   zera `enrollment`. Fix: código `MFA_ENROLLMENT_EXPIRED`, copy própria, `setEnrollment(null)`.
5. **Passo 2 não sobrevive a F5** embora `status.enrollmentExpiresAt` prove que a inscrição vive no servidor.
6. **Durante impersonação** a aba de segurança aparece, falha com 403 e oferece "Tentar novamente".
   Fix: traduzir por `surface: 'mfa-settings'` e esconder o retry em 403.
7. **Zero códigos de recuperação** diz "restam poucos". Fix: variante própria para 0.
8. **Erro solto** num `<div role="alert">` em vez de `error` do `Input` (aria-invalid/describedby).
9. **Step-up: input 15px e botões 38px** fora do `.ds-input`/`.ds-btn` (pointer: coarse não alcança).
   Fix: 16px/44px. Mesmo PR dos alvos de toque do KDS.
10. Chave manual base32 sem QR (`otpauthUri` existe). Melhoria; depende de encoder de QR (ver se web já tem).
11. Desativar MFA: `ConfirmDialog` só com `description`; falta "todos os aparelhos são desconectados".

## Não é meu
- Nada. Tudo acima é código.
