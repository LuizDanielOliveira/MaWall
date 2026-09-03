# Conta de pagamento — aba "Recebimento" de Configurações (`apps/web/src/components/settings/PaymentAccountPanel.tsx`), o painel que liga a conta do Mercado Pago da filial via OAuth. Auditado junto com o servidor que ele conversa (`mercadopago-oauth.controller.ts` / `mercadopago-oauth.service.ts`), o retorno do OAuth (`callback`), os textos pt-BR/en-US e os três consumidores reais da credencial (Pix no link, cartão no link, maquininha Point).

Veredito: O painel acerta o que é mais difícil: a permissão bate exatamente com o servidor (`canManage` = `settings.manage`, igual ao guard de `link`/`unlink`; a aba abre com `settings.view`, igual ao guard de `status`), nenhuma credencial atravessa o contrato, o desvínculo é otimista em nada — grava o retrato que o servidor devolveu —, e a separação de "nunca vinculou" de "o vínculo caiu" está feita com sete estados distintos, cada um com frase própria. Alvo de 44px com piso via `max()`, foco visível global, campo com 16px herdado. O retorno do OAuth chega traduzido em todas as seis recusas previstas, em pt-BR e en-US.

O que não está de pé é a coisa que o painel mais promete: que a filial recebe. "Recebendo" é derivado só do vínculo, e quem decide se o cliente vê Pix ou cartão são três chaves em série — o release do ambiente, a política da vitrine daquela filial e a conta. O painel olha uma. O mesmo verde aparece com a autorização vencida, com conta de sandbox e com a vitrine desligada. Na outra ponta, as duas ações mais caras estão desequilibradas: desvincular (que falha fechado e aparece na hora) tem confirmação e texto de consequência; trocar a conta que recebe (que redireciona dinheiro em silêncio) é o botão primário, sem confirmação e sem nunca dizer qual conta saiu e qual entrou. Somam-se dois becos: sem MFA cadastrado o botão aparece e o servidor recusa com uma frase crua sem saída, e um vínculo suspenso pelo MaWall manda falar com o suporte tendo logo abaixo o botão que desfaz a suspensão.

Nada aqui é bloqueante no sentido de derrubar a loja hoje, mas oito achados "serio" numa tela em que o erro é descoberto no extrato do mês seguinte é bastante coisa.

## Arquivos lidos

- /home/user/MaWall/restaurant-os/apps/web/src/components/settings/PaymentAccountPanel.tsx
- /home/user/MaWall/restaurant-os/apps/web/src/components/settings/payment-account-panel.css
- /home/user/MaWall/restaurant-os/apps/web/src/components/settings/SettingsCenter.tsx
- /home/user/MaWall/restaurant-os/apps/web/src/components/settings/PointTerminalPanel.tsx
- /home/user/MaWall/restaurant-os/apps/web/src/lib/api.ts
- /home/user/MaWall/restaurant-os/apps/web/src/lib/section-access.js
- /home/user/MaWall/restaurant-os/apps/web/src/lib/subscription-self-service.ts
- /home/user/MaWall/restaurant-os/apps/web/src/auth/MfaStepUpProvider.tsx
- /home/user/MaWall/restaurant-os/apps/web/src/i18n/index.ts
- /home/user/MaWall/restaurant-os/apps/web/src/i18n/locales/pt-BR.ts
- /home/user/MaWall/restaurant-os/apps/web/src/i18n/locales/parts/pt-BR.settings.ts
- /home/user/MaWall/restaurant-os/apps/web/src/i18n/locales/parts/en-US.settings.ts
- /home/user/MaWall/restaurant-os/apps/web/src/styles.css
- /home/user/MaWall/restaurant-os/apps/web/src/settings.css
- /home/user/MaWall/restaurant-os/apps/web/src/pages/OperationalDashboard.tsx
- /home/user/MaWall/restaurant-os/services/api/src/payments/mercadopago-oauth.controller.ts
- /home/user/MaWall/restaurant-os/services/api/src/payments/mercadopago-oauth.service.ts
- /home/user/MaWall/restaurant-os/services/api/src/payments/mercadopago-provider.registry.ts
- /home/user/MaWall/restaurant-os/services/api/src/payments/mercadopago-card.registry.ts
- /home/user/MaWall/restaurant-os/services/api/src/payments/mercadopago-point.registry.ts
- /home/user/MaWall/restaurant-os/services/api/src/payments/dto/unlink-mercadopago.dto.ts
- /home/user/MaWall/restaurant-os/services/api/src/payments/tela-do-vinculo.spec.ts
- /home/user/MaWall/restaurant-os/services/api/src/public-store/online-pix-policy.ts
- /home/user/MaWall/restaurant-os/services/api/src/public-store/online-card-policy.ts
- /home/user/MaWall/restaurant-os/services/api/src/public-store/public-store.controller.ts
- /home/user/MaWall/restaurant-os/services/api/src/public-store/public-order.service.ts
- /home/user/MaWall/restaurant-os/services/api/src/auth/financial-step-up-policy.service.ts
- /home/user/MaWall/restaurant-os/services/api/src/auth/effective-actor.ts
- /home/user/MaWall/restaurant-os/services/api/prisma/schema.prisma

## Achados

- **serio** "Recebendo" afirma que a filial recebe, mas quem decide são três chaves e a tela só olha uma
  
   
- **serio** Autorização vencida e crachá verde "Recebendo" convivem na mesma tela
  
   
- **serio** "Trocar a conta que recebe" é o botão primário, sem confirmação e sem dizer qual conta sai e qual entra
  
   
- **serio** O aviso de desvincular só cita o Pix; a mesma credencial sustenta o cartão no link e a maquininha
  
   
- **serio** Vínculo suspenso pelo MaWall: a tela manda falar com o suporte e oferece, logo abaixo, o botão que desfaz a suspensão
  
   
- **serio** Sem segundo fator cadastrado, o botão aparece, o servidor recusa e a frase é a do servidor, sem acento e sem saída
  
   
- **serio** Conta de sandbox: só um selo, enquanto a frase ao lado continua dizendo que o dinheiro cai na conta
  
   
- **serio** Se a consulta falhar depois da volta do Mercado Pago, o resultado do OAuth some da tela
  
   
- **menor** Não existe estado de "vinculando…" nem confirmação de que o desvínculo foi salvo
  
   
- **menor** Falha sem código conhecido chega ao dono como "Erro HTTP 500 em /payments/accounts/mercadopago/unlink"
  
   
- **menor** "A autorização desta conta vence em 0 dia(s)"
  
   
- **menor** Desvincular não invalida o painel da maquininha, que fica logo abaixo mostrando estado velho
  
   
- **menor** A confirmação do desvínculo abre sem foco e sem nada que um leitor de tela perceba
  
   
- **menor** O aviso verde do retorno do OAuth vem só do parâmetro da URL, sem conferir com o estado que foi carregado
  
   
- **menor** Desvincular uma autorização que nunca foi concluída reporta "Vínculo revogado"
  
   
- **melhoria** Nenhuma revalidação periódica na tela mais sensível a mudanças de fora
  
   
- **melhoria** A tela nunca mostra o nome da conta, só o número
  
   

## Nao consegui

- Não rodei os gates de navegador nem subi a API — todas as conclusões vêm de leitura de código com arquivo:linha. Não observei o fluxo do OAuth em execução real (redirect do Mercado Pago, volta, refetch).
- Não encontrei nenhum ponto do código da API que grave `PaymentProviderAccountStatus.SUSPENDED` (só o enum no schema e um spec de backfill). O achado da suspensão desfeita com um clique é provado pela ausência de guard em `beginLink`/`completeLink`, mas não consegui provar por qual caminho de produto uma conta chega a SUSPENDED — se for só operação manual em banco, o alcance prático é menor do que a gravidade sugere.
- Não medi contraste real dos pares `--ros-warning-strong` sobre `--ros-warning-soft` e `--ros-success-strong` sobre `--ros-success-soft` usados nas faixas do painel; assumi que os tokens do design system já foram medidos em outro lugar.
- Não verifiquei se o retorno do OAuth sobrevive a uma sessão expirada durante a autorização (o dono demora na tela do Mercado Pago, o cookie vence, ele cai no login). O parâmetro `?mercadopago=` viaja na URL e o fluxo de login pode descartá-lo, mas não segui o caminho de redirecionamento pós-login para confirmar.
