# Beta.8: fechamento solicitado pelo usuário

Em2026-10-05 o usuário alterou explicitamente o escopo: terminar agora com as melhorias implementadas, dispensar os testes restantes e publicar beta.8. O pedido substitui, para esta beta, a exigência anterior de concluir a bateria final antes de publicar. Não representa aprovação nos testes dispensados nem autoriza mudar oráculos, pagamento ou segurança.

O corte web é `cc888a3b58933a30b605d06a2696e162ccfd7db5`, já compilado com sucesso no snapshotV27. Nenhum patch experimental posterior entra: prefixo incremental da fila KDS, hook de superfície kiosk, expansão de escopo dos tokens View Transition e instrumentos financeiros novos continuam fora do produto. Desktop recebe apenas versão0.1.0-beta.8 e a expectativa correspondente do contrato; o código nativo permanece igual à beta.7 já publicada e verificada. Os novos instaladores são empacotados desta fonte, sem renomear artefatos anteriores.

## Evidência já obtida

- Navegação: correções de retenção de seções/portais e da consulta Hoje; portal nativo88/88 e jornada same-key passaram. Comparações contra main mostraram revisitas menores em ambas as ordens, ainda com estouros das metas estritas em algumas telas.
- Rolagem de Início: V26→V27 completo teve maior tarefa longa56→0ms e59→0ms nas duas ordens; modo leve0→0 em ambas. Zero denota ausência de eventos Long Task, não custo zero. Ver `topbar-scroll-v27-results-20261005.md`.
- Memória: remoção do listener scroll Leaflet; cinco minutos completo/leve mantiveram3.971nós/700listeners por sete ciclos, sem o crescimento anterior. Ver `leaflet-memory-v26-five-minute-proof.md`.
- Tema: transição circular520ms preservada,24alternâncias anteriores completaram os pixels esperados sem resíduos. As metas temporais estritas ainda não foram alcançadas; não declarar tema instantâneo ou certificado no Mac.
- Modo leve, mapa sem MSAA e repouso receberam provas locais anteriores; não equivalem à Radeon/Brave físicos do usuário.
- TopbarV27, gate oficial filtrado: Sinapse12/12 PASS; Entregas12casos falharam somente pelo orçamento de scripts411.788>409.600bytes, com interações/caixa da ficha/mapa executadas. Nenhum orçamento foi alterado. O suplemento nativo teve falhas do observador/antivírus e uma geometria durante entrada animada inconclusiva; não anunciar cobertura completa.

## Limites desta beta

Gate final53, matriz final de desempenho/visual e jornadas ainda incompletas são **dispensados por solicitação explícita**, não PASS. O gate53 da beta.7 desktop anterior permanece evidência daquela fonte apenas. Tema/navegação/cozinha ainda têm metas pendentes. A animação das filas nomeadas usa tokens fora do escopo da raiz e pode ter duração0; o achado também existe na main e seu patch permanece não integrado. Pulsos financeiros naturais já terminaram nos testes; Tables tem cobertura parcial e contraste de texto com opacity ainda não medido, sem violação numérica demonstrada.

API, money-core, autorização e contratos financeiros congelados permanecem preservados. O pagamento real e a impressão térmica física não foram certificados. Windows tem provas nativas anteriores, mas instalação interativa/upgrade/JumpList normal permanecem limitados. Mac ZIPs são ad-hoc, sem DeveloperID/notarização; inicialização no Mac físico permanece externa. A beta.8 não muda essas condições.

A publicação ainda exige gerar os novos arquivos corretamente, confirmar seus bytes públicos e acompanhar Railway/versão publicada. Esses passos operacionais não serão substituídos por uma declaração de teste aprovado. A interface web é remota: melhorias chegam ao Brave/aplicativo conectado após atualizar a página; o número do instalador identifica o invólucro desktop.
