# Segurança e segundo fator — `apps/web/src/components/settings/MfaSecurityPanel.tsx` + `apps/web/src/mfa.css`, mais o que o painel realmente aciona: o modal de elevação (`auth/MfaStepUpProvider.tsx` + `auth/mfa-step-up.css`), a tela de códigos de recuperação (`auth/RecoveryCodesPage.tsx`), a tradução de erro (`lib/auth-error-message.js`) e o lado servidor (`services/api/src/auth/mfa.service.ts`, `auth.controller.ts`, `guards/step-up.guard.ts`, `account-lockout.ts`).

Veredito: A correção de servidor de hoje (03/09) está feita e testada; a TELA não acompanhou — e é pior que "não acompanhou": ela conta uma coisa falsa. Provei rodando o próprio tradutor de erros do produto (`safeAuthErrorMessage`) com o payload exato que o servidor devolve: tanto a conta trancada quanto o código simplesmente errado viram, no modal de elevação, "A confirmação de segurança expirou. Tente novamente." Nenhuma das duas frases é verdade, e as duas mandam o dono fazer exatamente a coisa errada (digitar de novo). Pior: o cliente HTTP repete sozinho todo 401 de `/auth/mfa/step-up` depois de um refresh, então cada código errado digitado gasta DOIS do contador de 10 — o dono chega ao bloqueio de 15 minutos em cinco erros de dedo, e a tela de login, por política deliberada de não criar oráculo de conta, vai dizer "E-mail ou senha inválidos". Fim da linha sem nenhuma pista.

Fora isso, a lente 1 (mudança destrutiva sem freio) tem um furo claro: desativar o MFA tem diálogo de confirmação com a consequência escrita; GERAR NOVOS CÓDIGOS não tem nada — um clique mata os dez códigos anteriores, inclusive a folha impressa no cofre, e nenhuma tela em nenhum momento diz que os antigos morreram. O resto do painel é sólido: nada de "salvo" otimista (todos os estados vêm do servidor), o desativar já exige elevação no servidor e o cliente respeita, e a permissão do cliente bate com a do servidor no caso normal (segurança da própria conta não tem RBAC, e é assim mesmo). O caminho de ativação tem dois becos sem saída (inscrição expirada e recarregar a página no meio) e a acessibilidade do modal de elevação escorrega no básico de celular (campo de 15px, que dá zoom no iOS; alvos de 38px).

## Arquivos lidos

- /home/user/MaWall/restaurant-os/apps/web/src/components/settings/MfaSecurityPanel.tsx
- /home/user/MaWall/restaurant-os/apps/web/src/mfa.css
- /home/user/MaWall/restaurant-os/apps/web/src/auth/mfa-step-up.css
- /home/user/MaWall/restaurant-os/apps/web/src/auth/MfaStepUpProvider.tsx
- /home/user/MaWall/restaurant-os/apps/web/src/auth/RecoveryCodesPage.tsx
- /home/user/MaWall/restaurant-os/apps/web/src/auth/auth-context.tsx
- /home/user/MaWall/restaurant-os/apps/web/src/app/App.tsx
- /home/user/MaWall/restaurant-os/apps/web/src/lib/api.ts
- /home/user/MaWall/restaurant-os/apps/web/src/lib/api-error.ts
- /home/user/MaWall/restaurant-os/apps/web/src/lib/auth-error-message.js
- /home/user/MaWall/restaurant-os/apps/web/src/lib/auth-error-message.test.mjs
- /home/user/MaWall/restaurant-os/apps/web/src/components/settings/SettingsCenter.tsx
- /home/user/MaWall/restaurant-os/apps/web/src/ui/components/Modal.tsx
- /home/user/MaWall/restaurant-os/apps/web/src/ui/components/ConfirmDialog.tsx
- /home/user/MaWall/restaurant-os/apps/web/src/ui/components/Input.tsx
- /home/user/MaWall/restaurant-os/apps/web/src/ui/dialog-lifecycle.ts
- /home/user/MaWall/restaurant-os/apps/web/src/ui/components.css
- /home/user/MaWall/restaurant-os/apps/web/src/i18n/locales/pt-BR.ts
- /home/user/MaWall/restaurant-os/apps/web/src/i18n/locales/parts/pt-BR.settings.ts
- /home/user/MaWall/restaurant-os/apps/web/src/i18n/locales/parts/en-US.settings.ts
- /home/user/MaWall/restaurant-os/services/api/src/auth/mfa.service.ts
- /home/user/MaWall/restaurant-os/services/api/src/auth/auth.controller.ts
- /home/user/MaWall/restaurant-os/services/api/src/auth/auth.service.ts
- /home/user/MaWall/restaurant-os/services/api/src/auth/account-lockout.ts
- /home/user/MaWall/restaurant-os/services/api/src/auth/step-up-proof.ts
- /home/user/MaWall/restaurant-os/services/api/src/auth/effective-actor.ts
- /home/user/MaWall/restaurant-os/services/api/src/auth/guards/step-up.guard.ts
- /home/user/MaWall/restaurant-os/services/api/src/auth/mfa-step-up-lockout.integration.spec.ts
- /home/user/MaWall/restaurant-os/services/api/src/domain-events/http-idempotency.interceptor.ts

## Achados

- **bloqueante** A tela diz "a confirmação expirou" quando a conta está TRANCADA — e também quando o código está errado
  
   
- **serio** Cada código errado no step-up gasta DOIS do contador de bloqueio (retry automático do cliente)
  
   
- **serio** "Gerar novos códigos" mata os dez códigos antigos com um clique, sem confirmar e sem dizer
  
   
- **serio** Inscrição expirada é reportada como "não foi possível confirmar o código", e a tela trava no passo 2
  
   
- **serio** Recarregar a página no meio da ativação abandona a inscrição pendente e a tela só oferece invalidá-la
  
   
- **menor** Falha por sessão de suporte vira "não foi possível carregar" com um Tentar novamente que nunca vai funcionar
  
   
- **menor** Zero código de recuperação é anunciado como "restam poucos"
  
   
- **menor** O erro do painel não é ligado ao campo que o causou
  
   
- **menor** Modal de elevação: campo de 15px dá zoom no iOS e o seletor de método tem 38px
  
   
- **melhoria** A ativação não tem QR Code e fala a língua de quem escreveu o código
  
   
- **melhoria** O diálogo de desativar não usa as props de consequência do próprio Design System e omite a queda de todas as sessões
  
   

## Nao consegui

- Não executei a aplicação nem os gates de navegador (proibidos). Os achados de comportamento vêm de leitura de código; o único que executei foi o de copy: rodei `safeAuthErrorMessage` (o módulo real, apps/web/src/lib/auth-error-message.js) com o payload exato que `mfa.service.ts:611` e `:666` produzem, e confirmei que conta trancada e código errado devolvem ambos 'A confirmação de segurança expirou. Tente novamente.' Script temporário apagado.
- O duplo consumo do contador (achado 2) foi provado por leitura encadeada — `isAuthFlowPath` não lista a rota (api.ts:62-70), o retry roda (api.ts:266-271), a idempotência HTTP está desligada para todo o AuthController (auth.controller.ts:56-62) e o handler incrementa o contador a cada falha (mfa.service.ts:623-628). Não montei banco nem servidor para ver os dois INCREMENT no `User.failedLoginAttempts`; um teste de integração espelhando `mfa-step-up-lockout.integration.spec.ts:157` com dois POSTs seguidos fecharia a prova.
- Não medi contraste real das faixas de aviso (`color: #80540f` em mfa.css:346 e `#8a5a12` em :184 são hex fixos sobre `--ros-warning-soft`), porque isso exige resolver os tokens de tema em runtime — fora do que dá para afirmar por leitura.
- A árvore já estava com `packages/help-catalog/src/catalog.ts` e `inventory.ts` modificados antes de eu começar; não toquei em arquivo nenhum.
