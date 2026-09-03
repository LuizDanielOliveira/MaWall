# Maquininha (Point) — /home/user/MaWall/restaurant-os/apps/web/src/components/settings/PointTerminalPanel.tsx (aba "Recebimento" de Configurações, ao lado de PaymentAccountPanel)

Veredito: A tela é bem escrita naquilo que ela mesma se propôs a fazer: a parede de release existe e é honesta (não esconde o recurso, não promete que funciona), a permissão bate exatamente com o servidor (`canManage` = `settings.manage`, igual ao `@RequirePermissions` das quatro rotas; o painel de leitura fica sob `settings.view`), nenhum salvamento é otimista (toda mutação adota o retrato que o servidor devolveu), e o CSS respeita 44px de alvo, 16px de campo e foco visível global. Os 16 testes de contrato passam (rodei `node --test ./src/lib/point-terminal-contract.test.mjs`).

O problema é que quase toda a segurança da tela está do lado de fora da porta e nada do lado de dentro. Três buracos importam de verdade:

1) O efeito FÍSICO e irreversível não é dito em lugar nenhum. Parear e reativar mandam `operating_mode=PDV` para a maquininha de verdade — modo em que o funcionário NÃO consegue mais digitar valor no aparelho. Desemparelhar apaga a linha e não desfaz nada disso (não existe verbo inverso na porta), e o painel passa a exibir justamente a frase "o garçom continua cobrando na maquininha à mão", que é o que o aparelho deixou de aceitar.

2) O estado que o painel inteiro diz existir para gritar — MODO_AUTONOMO — é inalcançável na prática: nenhum ponto do repositório grava `acceptsRemoteOrders = false`, e nada reconcilia o modo real depois do pareamento. Se alguém trocar o modo na própria maquininha, o painel fica verde "Pronta para cobrar" para sempre e o sintoma volta a ser exatamente o botão que não faz nada. O teste de contrato passa porque só verifica que o alarme está escrito no arquivo.

3) A taxonomia de seis motivos, que é o orgulho do fluxo, não chega nas duas falhas mais prováveis de campo (aparelho fora do ar; token revogado no momento do pareamento): elas escapam como 500 e o dono lê "Internal server error" em inglês na faixa vermelha.

Somando a isso: a parede de release também tranca a porta de saída que o servidor deixou aberta de propósito (ver e desemparelhar), e as duas ações que trocam a maquininha ativa da filial aplicam na hora, sem confirmação — enquanto a menos perigosa (desemparelhar) tem confirmação.

## Arquivos lidos

- /home/user/MaWall/restaurant-os/apps/web/src/components/settings/PointTerminalPanel.tsx
- /home/user/MaWall/restaurant-os/apps/web/src/components/settings/point-terminal-panel.css
- /home/user/MaWall/restaurant-os/apps/web/src/components/settings/SettingsCenter.tsx
- /home/user/MaWall/restaurant-os/apps/web/src/lib/point-terminal.js
- /home/user/MaWall/restaurant-os/apps/web/src/lib/point-terminal.d.ts
- /home/user/MaWall/restaurant-os/apps/web/src/lib/point-terminal-contract.test.mjs
- /home/user/MaWall/restaurant-os/apps/web/src/lib/effective-feature-flags.js
- /home/user/MaWall/restaurant-os/apps/web/src/lib/effective-feature-flags.d.ts
- /home/user/MaWall/restaurant-os/apps/web/src/lib/api.ts
- /home/user/MaWall/restaurant-os/apps/web/src/lib/api-error.ts
- /home/user/MaWall/restaurant-os/apps/web/src/lib/section-access.js
- /home/user/MaWall/restaurant-os/apps/web/src/pages/OperationalDashboard.tsx
- /home/user/MaWall/restaurant-os/apps/web/src/waiter/routes/WaiterCheckout.tsx
- /home/user/MaWall/restaurant-os/apps/web/src/i18n/locales/parts/pt-BR.settings.ts
- /home/user/MaWall/restaurant-os/apps/web/src/i18n/locales/parts/en-US.settings.ts
- /home/user/MaWall/restaurant-os/apps/web/src/i18n/locales/pt-BR.ts
- /home/user/MaWall/restaurant-os/apps/web/src/i18n/locales/en-US.ts
- /home/user/MaWall/restaurant-os/apps/web/src/design-system.css
- /home/user/MaWall/restaurant-os/services/api/src/payments/payment-terminals.controller.ts
- /home/user/MaWall/restaurant-os/services/api/src/payments/payment-terminals.service.ts
- /home/user/MaWall/restaurant-os/services/api/src/payments/point-terminal.port.ts
- /home/user/MaWall/restaurant-os/services/api/src/payments/mercadopago-point.client.ts
- /home/user/MaWall/restaurant-os/services/api/src/payments/payment-charges.service.ts
- /home/user/MaWall/restaurant-os/services/api/src/config/release-capabilities.ts
- /home/user/MaWall/restaurant-os/services/api/src/api.bootstrap.ts
- /home/user/MaWall/restaurant-os/services/api/prisma/schema.prisma
- /home/user/MaWall/restaurant-os/services/api/prisma/migrations/20260826160000_maquininha_pareada_por_filial/migration.sql

## Achados

- **bloqueante** Desemparelhar deixa a maquininha travada no modo integrado, e a tela promete o contrário
  
   
- **serio** Parear e Reativar trocam a maquininha ativa da filial na hora, sem confirmação e sem dizer que trocam
  
   
- **serio** A parede de release tranca também a porta de saída que o servidor deixou aberta de propósito
  
   
- **serio** "Pronta para cobrar" é um retrato do dia do pareamento e nunca mais é conferido
  
   
- **serio** "Vista pela última vez" não é quando o provedor viu o aparelho — é quando você pareou
  
   
- **serio** Aparelho fora do ar e conta revogada viram "Internal server error" em inglês
  
   
- **menor** O estado mais barulhento do painel não tem botão de saída
  
   
- **menor** Campo aceita 60 caracteres, servidor recusa acima de 40 — e o erro volta em inglês
  
   
- **menor** Foco perdido e confirmação destrutiva não anunciada: componentes declarados dentro do componente
  
   
- **menor** A dica de apelido obrigatório não está ligada ao campo e o botão desabilitado não explica nada
  
   
- **menor** radiogroup com <li> entre o grupo e os rádios, e sem navegação por setas
  
   
- **menor** Card de busca vazia não tem como ser fechado
  
   
- **menor** O texto manda ir ao aplicativo do Mercado Pago para algo que o próprio botão faz
  
   
- **menor** A decisão de release é pintada como erro, sob um subtítulo que promete o recurso no presente
  
   
- **menor** "Fechar" como botão de recuar da confirmação destrutiva, e dois textos diferentes para tentar de novo
  
   
- **melhoria** Reativar e desemparelhar não têm estado de "salvando", e qualquer ação desabilita o painel inteiro
  
   

## Nao consegui

- Não abri a tela num navegador (gates de navegador proibidos pelas regras): tudo aqui é leitura de código, i18n e CSS. Rodei apenas o teste leve `node --test apps/web/src/lib/point-terminal-contract.test.mjs` — 16/16 passam.
- A afirmação de que o modo PDV impede digitar valor no próprio aparelho vem do comentário do adapter (mercadopago-point.client.ts:60-68) e do texto do port (point-terminal.port.ts:163-172), não de documentação do Mercado Pago nem de aparelho real — que é justamente a evidência que o bloqueio BLK-TEF-001 exige.
- Não consegui provar o desfecho exato de um pareamento com o aparelho offline (qual status o provedor devolve no PATCH): o que está provado é que qualquer status fora de 2xx vira `IntegrationAdapterError` sem filtro global, portanto 500.
- A chave de cache `["payment-terminals"]` não carrega tenant/filial (PointTerminalPanel.tsx:106, 130), o que seria um risco em troca de filial — mas não encontrei nenhuma troca de filial na web (nem seletor, nem rota, nem invalidação além do `queryClient.clear()` em auth expirada, providers.tsx:32-40), então não classifiquei como defeito.
- Não auditei a fundo o fluxo de cobrança do garçom (cobrança iniciada sem desfecho, cancelar no meio) porque ele mora em WaiterCheckout.tsx, fora deste painel; o que li ali (poll em 833-895 e cancelamento em 983-1032) segue a regra compartilhada `terminalCancelPlan` e não mostrou otimismo indevido — mas não é uma auditoria completa daquela tela.
