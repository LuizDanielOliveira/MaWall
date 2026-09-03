# Centro de Configurações (a casca) — apps/web/src/components/settings/SettingsCenter.tsx: navegação entre painéis, gates de permissão (canView / canManage / canManageStorefront / canViewDelivery / canManageTenant), formulário genérico dos settingGroups, estado sujo (dirty) e o bloco condicional group.id === "print".

Veredito: A casca acerta a parte mais difícil e mais rara: a permissão. O gate de cliente bate campo a campo com o servidor (GET exige `settings.view` / PATCH exige `settings.manage`, settings.controller.ts:17 e :41 contra canView/canManage), o painel some quando a permissão cai com a tela aberta, e o salvamento é honesto — o "Configuração aplicada" só aparece em `onSuccess`, depois do servidor confirmar (SettingsCenter.tsx:491-497). Não há otimismo indevido nem chave de i18n crua: as 31 chaves da casca e as 54×2 chaves dos campos existem em pt-BR e en-US (conferido por script).

O que está errado é o outro lado: o freio. Esta tela salva sem nunca dizer o que vai acontecer e perde trabalho sem avisar. Trocar a moeda da filial é um `<select>` e um clique: nenhum preço é convertido no servidor (settings.service.ts:156-181 grava a moeda na Branch e não toca em preço nenhum), a descrição do campo diz apenas "Moeda usada na formatação de valores", e não há confirmação. Pior: depois de salvar fuso/moeda/idioma, o resto do aplicativo continua na configuração antiga — a query que alimenta a formatação e o idioma de TODAS as telas (`branch-regionalization`, settings-context.tsx:51-67) não é invalidada por nada; o `invalidateQueries(["settings"])` da linha 493 aponta para uma chave que nenhuma query usa. O dono lê "Configuração aplicada à operação" olhando para uma tela que continua em português e em real.

E o estado sujo simplesmente evapora. `selectPanel` não olha `dirty` (SettingsCenter.tsx:178-188) e `<SettingsPanel key={active}>` (linha 382) remonta o painel a cada troca de aba: clicar em outra aba com a barra "Alterações não salvas" na tela apaga tudo, em silêncio. Não há `beforeunload` — o KDS tem (KdsSection.tsx:97), Configurações não —, então recarregar ou usar o "voltar" do celular tem o mesmo efeito. E o "Descartar" fica encostado no "Salvar alterações", um clique, sem confirmação.

A validação é a terceira frente aberta: o servidor tem quatro regras cruzadas (crítico ≥ atraso, no-show ≥ tolerância, estoque negativo × bloquear venda, auto-impressão × impressão) que a tela não conhece — ela deixa o dono montar o estado impossível e só reprova no Salvar, derrubando junto todas as outras alterações do mesmo lote. E os campos numéricos aceitam qualquer número digitado: `min`/`max` em `<input>` solto, fora de `<form>`, não bloqueiam nada, e o erro que volta é o texto do class-validator em inglês, com o nome cru do campo, renderizado a partir de um array.

Acessibilidade: os alvos são pequenos demais para o celular onde esta tela é mexida (interruptor de 27px, abas de ~38px) e os campos estão a 13,5px, abaixo dos 16px que evitam o zoom do iOS. Os avisos "Sensível" — justamente os textos que existem para frear — não são lidos por leitor de tela, porque nada liga a descrição nem o aviso ao controle.

Nada disso é gosto: é tudo comportamento observável no código lido. O eixo de permissão está sólido; os eixos 1, 3 (na propagação), 4 e 6 precisam de trabalho.

## Arquivos lidos

- /home/user/MaWall/restaurant-os/apps/web/src/components/settings/SettingsCenter.tsx
- /home/user/MaWall/restaurant-os/apps/web/src/components/settings/settings.config.ts
- /home/user/MaWall/restaurant-os/apps/web/src/components/settings/PrinterRoutesPanel.tsx
- /home/user/MaWall/restaurant-os/apps/web/src/settings.css
- /home/user/MaWall/restaurant-os/apps/web/src/design-system.css
- /home/user/MaWall/restaurant-os/apps/web/src/styles.css
- /home/user/MaWall/restaurant-os/apps/web/src/lib/api.ts
- /home/user/MaWall/restaurant-os/apps/web/src/lib/api-error.ts
- /home/user/MaWall/restaurant-os/apps/web/src/lib/dashboard-route.js
- /home/user/MaWall/restaurant-os/apps/web/src/lib/section-access.js
- /home/user/MaWall/restaurant-os/apps/web/src/app/settings-context.tsx
- /home/user/MaWall/restaurant-os/apps/web/src/app/providers.tsx
- /home/user/MaWall/restaurant-os/apps/web/src/pages/OperationalDashboard.tsx
- /home/user/MaWall/restaurant-os/apps/web/src/components/remote-data/RemoteDataBoundary.tsx
- /home/user/MaWall/restaurant-os/apps/web/src/realtime/realtime-query-router.ts
- /home/user/MaWall/restaurant-os/apps/web/src/i18n/locales/pt-BR.ts
- /home/user/MaWall/restaurant-os/apps/web/src/i18n/locales/en-US.ts
- /home/user/MaWall/restaurant-os/apps/web/src/i18n/locales/parts/pt-BR.settings.ts
- /home/user/MaWall/restaurant-os/apps/web/src/i18n/locales/parts/en-US.settings.ts
- /home/user/MaWall/restaurant-os/services/api/src/settings/settings.controller.ts
- /home/user/MaWall/restaurant-os/services/api/src/settings/settings.service.ts
- /home/user/MaWall/restaurant-os/services/api/src/settings/dto/update-branch-settings.dto.ts
- /home/user/MaWall/restaurant-os/services/api/src/api.bootstrap.ts
- /home/user/MaWall/restaurant-os/services/api/src/auth/rbac-catalog.ts

## Achados

- **serio** Sair da aba apaga toda alteração não salva, em silêncio
  
   
- **serio** Trocar a moeda da filial não converte preço algum e a tela não avisa
  
   
- **serio** Fuso, moeda e idioma salvam, dizem "aplicado", e o resto do aplicativo continua no valor antigo
  
   
- **serio** A tela deixa montar quatro estados que o servidor rejeita, e a recusa derruba o lote inteiro
  
   
- **serio** Campo numérico aceita valor fora do limite e devolve erro do servidor em inglês, com o nome cru do campo
  
   
- **serio** Interruptor de 27px e abas de ~38px: alvo de toque abaixo do mínimo, na tela que se mexe no celular
  
   
- **serio** Campos a 13,5px: o iOS dá zoom ao focar e a pessoa perde o contexto da linha
  
   
- **menor** A descrição e o aviso "Sensível" não são lidos por leitor de tela
  
   
- **menor** "Descartar" apaga tudo com um clique, encostado no "Salvar alterações"
  
   
- **menor** Grupo desconhecido mostra "Não foi possível carregar as configurações" — e não houve falha de carregamento nenhuma
  
   
- **menor** Cargo só com "gerenciar configuração do delivery" entra em Configurações e não encontra nada
  
   
- **menor** "Configuração aplicada à operação." nunca desaparece
  
   
- **menor** A aba escolhida não vai para a URL: recarregar volta para "Geral" e o botão voltar sai da tela
  
   
- **menor** O painel de impressoras diz não depender de permissão, mas está atrás de settings.view
  
   
- **menor** Campo numérico não pode ficar vazio: apagar o conteúdo escreve 0
  
   
- **suspeita** A cada 150 segundos os valores que a pessoa não tocou podem mudar sob o dedo, e a barra de salvar pode sumir sozinha
  
   
- **melhoria** Quem só pode ver as configurações não recebe explicação de por que tudo está apagado
  
   
- **melhoria** Erro montado no mutationFn é inalcançável e sua mensagem é descartada
  
   

## Nao consegui

- Não executei a interface: os gates de navegador (check-web-quality.mjs, check-menu-browser-quality.mjs) estão proibidos e não subi o app. Portanto os achados de comportamento em tempo de execução (perda do rascunho ao trocar de aba, zoom do iOS a 13,5px, valor fora do min/max chegando ao servidor) vêm de leitura de código e CSS, não de reprodução na tela.
- Não subi API + dois clientes simultâneos, então o cenário de dois gerentes editando ao mesmo tempo (barra de salvar sumindo sozinha quando o outro grava o mesmo valor) ficou como "suspeita" — a leitura do código sustenta, a execução não foi feita.
- Não verifiquei o formato exato da resposta de erro do ValidationPipe contra o servidor rodando; baseei-me no ValidationPipe global sem exceptionFactory própria (services/api/src/api.bootstrap.ts:79-85) e na ausência de filtro global de exceção fora do partner-api, o que implica o formato padrão do Nest com `message` array.
- Não auditei o conteúdo dos painéis irmãos (StorefrontPanel, PaymentAccountPanel, PointTerminalPanel, AdminCenter, MfaSecurityPanel, SubscriptionPanel, PersonalizationPanel, AlertDeliveryPanel, DeliveryLocationCard) — só a casca que os monta e os gates que decidem quem os vê.
