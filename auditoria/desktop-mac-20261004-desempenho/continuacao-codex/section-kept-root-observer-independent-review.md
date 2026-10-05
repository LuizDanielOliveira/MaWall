# Revisão independente do observador local das raízes retidas

Revisão estática de 05/10/2026; nenhum teste, navegador, parser ou alteração de produto executado pelo revisor.

Não encontrei bloqueador estático no patch `6400ab352e2bdce60dfb70eba3e991f10c6822c6a9f06bebba69604485fb0ead`. O callback observa somente `childList` da moldura e `style` das raízes HTML diretas. Cada entrega confirma conexão, estado oculto, `inert` e `aria-hidden`; nenhuma entrega enfileirada tem autorização para reparar uma moldura revelada, removida ou encerrada. A assinatura das raízes é atualizada após substituição, enquanto a reparação percorre apenas os filhos atuais. A remoção do marcador pode produzir uma segunda entrega, mas não escreve novamente quando o marcador já saiu.

O layout síncrono existente continua corrigindo a troca normal. O observador cobre o commit lazy de uma Activity oculta sem novo commit de SectionSwap. Cleanup de reveal, retirada, identidade e StrictMode encerra as assinaturas. O fallback sem content-visibility mantém a política anterior. Não há leitura de geometria/estilo calculado, RAF, consulta, relógio decisório ou observador global.

Os sete testes preparados exercitam as guardas, alvos exatos, raízes substituídas, callbacks tardios, lazy/Activity real sem commit do pai, fallback e cleanup/StrictMode. Eles não certificam pintura ou retenção nativa do Chromium. A matriz nativa precisa continuar exigindo os 88 cenários funcionais e CV PASS; um resultado funcional separado com CV FAIL permanece FAIL global. Remover `display:none!important` continua a política já existente, sem distinção adicional entre marcador React e uma eventual declaração autoral idêntica.

Pins conferidos:

- `section-kept-root-observer.ts`: `8f3d4288eaa529be725e589821fc1bd4516c1b29bdb45f626c2676235b06afba`.
- `SectionSwap.tsx` em staging: `09fe6962ab428937762048d3db8e52db53773b9578b387ae98509c992990bdfe`.
- Suíte externa: `98d8981425105bfc8a327d6e7b6962b9a6e6f9f72edcd67ed0982edf9ecf3959`.

Também revisei a delta completa do runner portal V3 para V4 (`e12b2d5ed8712425f4280136ce58a8390bdec404be63baeaa9dffadde491ec43`). A única mudança comportamental repete o `settle` natural existente depois da troca deliberada de foco do input para o botão, simetricamente nos dois destinos. Autofocus anterior, geometria, duas imagens estáveis separadas por 120 ms, zero diferenças RGBA, controle com pixels positivos e FAIL global por CV continuam exigidos. Não atribui a instabilidade histórica a uma propriedade CSS específica.

Delta portátil V2 também conferida sem bloqueador: patch `1d0aea578d8136c88658704076501a5e845ac96d9f09282b5038ae9cf99d98a1`, teste `fe4b8ddb91c947ed61e427ef0e7b102b73ea53c2c98fbdafbc99c7f3f611497e`. Só imports/loader mudam: por padrão o teste instalado em `src/lib` lê o `src` atual. `MAWALL_CV_BASE_ROOT` e `MAWALL_CV_SOURCE_ROOT` permitem a composição externa explícita para antes/depois. Os sete corpos e as duas fontes de produto permanecem idênticos à revisão anterior.
