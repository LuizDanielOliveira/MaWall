# 

Veredito: A tela é bonita, bem escrita e leva a honestidade a sério em quatro fontes (salão, produção, caixa, delivery) — mas só nos cinco cartões de "Leitura essencial". Todo o resto (herói, "de ponta a ponta", "Agora", "Tendência", recomendação da Sinapse) lê os mesmos dados sem nenhum estado: com o salão fora do ar a página anuncia "Prepare a operação antes de abrir o salão", mostra 0 pessoas, 0 sessões, e uma recomendação com "Confiança: Alta" tirada de um conjunto vazio. Duas fontes reais (sessões abertas e histórico de caixa) nem badge têm. E o mais grave é dinheiro: o detalhamento de pagamentos do turno lista 7 dos 11 métodos do enum, então uma venda na maquininha da casa entra no "Faturamento" e some da lista logo abaixo — exatamente o bug que o repositório já blindou com contrato na tela de Relatórios e deixou aberto aqui. Chaves de i18n estão íntegras e em paridade; os problemas de texto são de concordância e de jargão, não de tradução faltando.

## Arquivos lidos

- /home/user/MaWall/restaurant-os/apps/web/src/features/overview/OverviewSection.tsx
- /home/user/MaWall/restaurant-os/apps/web/src/features/overview/overview-v2.css
- /home/user/MaWall/restaurant-os/apps/web/src/pages/OperationalDashboard.tsx
- /home/user/MaWall/restaurant-os/apps/web/src/pages/operational-shared.ts
- /home/user/MaWall/restaurant-os/apps/web/src/lib/floor-intel.ts
- /home/user/MaWall/restaurant-os/apps/web/src/lib/section-access.js
- /home/user/MaWall/restaurant-os/apps/web/src/lib/dashboard-route.js
- /home/user/MaWall/restaurant-os/apps/web/src/lib/remote-data-state.ts
- /home/user/MaWall/restaurant-os/apps/web/src/lib/ui-01-honest-remote-contract.test.mjs
- /home/user/MaWall/restaurant-os/apps/web/src/lib/reports-payment-methods-contract.test.mjs
- /home/user/MaWall/restaurant-os/apps/web/src/lib/floor-control-accessibility.test.mjs
- /home/user/MaWall/restaurant-os/apps/web/src/components/layout/AppShell.tsx
- /home/user/MaWall/restaurant-os/apps/web/src/components/layout/ShellSignalStrip.tsx
- /home/user/MaWall/restaurant-os/apps/web/src/components/cash/cash.utils.ts
- /home/user/MaWall/restaurant-os/apps/web/src/ui/status.ts
- /home/user/MaWall/restaurant-os/apps/web/src/ui/components.css
- /home/user/MaWall/restaurant-os/apps/web/src/lib/api.ts
- /home/user/MaWall/restaurant-os/apps/web/src/i18n/locales/pt-BR.ts
- /home/user/MaWall/restaurant-os/apps/web/src/i18n/locales/en-US.ts
- /home/user/MaWall/restaurant-os/services/api/src/cash-registers/cash-registers.service.ts

## Achados

- **bloqueante** Detalhamento de pagamentos do turno esconde 3 métodos que entram no faturamento
  
   
- **serio** "X em curso" no delivery conta uma faixa que o detalhamento nunca mostra
  
   
- **serio** Falha do salão vira "prepare a operação": erro que parece vazio no herói e em três painéis
  
   
- **serio** A recomendação da Sinapse afirma "Confiança: Alta" mesmo sem nenhuma fonte respondendo
  
   
- **serio** Histórico de caixa que falhou aparece como "Base em formação"
  
   
- **serio** Sessões abertas é uma fonte sem estado: falha e permissão viram "0"
  
   
- **serio** Três números diferentes para a mesma coisa: 6 frentes no título, 4 na fila, e nenhum caminho para o resto
  
   
- **serio** Botões de navegação que não fazem absolutamente nada quando falta permissão
  
   
- **serio** "Abrir conta — Mesa 7" leva ao Caixa e perde a mesa
  
   
- **serio** Permissão revogada em tempo de execução vira "a fonte não respondeu" com um retry eterno
  
   
- **serio** "Ready" mascara "error" no cartão de decisões
  
   
- **menor** Retry sem nenhum retorno visual: o operador toca e a tela não muda
  
   
- **menor** Dado velho e "Indisponível" convivendo na mesma tela para a mesma fonte
  
   
- **menor** Ocupação: a porcentagem e a legenda embaixo dela usam bases diferentes
  
   
- **menor** Alvos de toque abaixo de 44px, com o padrão aplicado só em metade dos botões
  
   
- **menor** "Restrita" concorda com uma das quatro fontes
  
   
- **menor** O sinal "Dados" da barra superior fica em "Não observados" justamente na tela inicial
  
   
- **menor** A fila de decisões é um rolamento interno de 312px, inclusive no celular
  
   
- **menor** A diferença do último fechamento aparece sem cor semântica
  
   
- **suspeita** Valor de faturamento pode ser cortado com reticências
  
   
- **suspeita** Rótulos do fluxo podem truncar entre 720px e 980px
  
   
- **melhoria** Vocabulário de produto numa tela de dono de restaurante
  
   
