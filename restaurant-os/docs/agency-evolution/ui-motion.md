# Interface, teclado e Movimento Brasa

Esta entrega implementa UX-01–04 e DM-01–02, amplia a infraestrutura de interação e registra o contrato visual por superfície. `surface-contracts.json` é a especificação de revisão; não declara que cada combinação da matriz foi executada. As provas de componente e navegador têm recibos separados.

## Decisões de implementação

- Linha de produto responde a Enter/Espaço somente quando ela própria é o alvo; controles filhos conservam sua ativação nativa.
- `useTabList` compartilha roving tabindex, setas no eixo real, RTL, Home/End e associação painel/aba. DS Tabs preserva IDs externos existentes. Menu, disponibilidade e comanda usam o mesmo contrato, sem carregar uma biblioteca visual adicional.
- O gráfico mantém sua tabela acessível e agora permite exibi-la para conferir os valores exatos, o período consultado e a referência já autorizada. Dados, ordem, notas e arredondamento vêm do mesmo objeto do gráfico.
- Ajuste do destino usa passos aproximados de 1/10/50 m, quatro botões e setas. A alteração é prévia até Aplicar; Cancelar/Escape preserva o destino original. Falha do mapa bloqueia Aplicar; a troca de endereço invalida a prévia. Uma coordenada não certifica a porta ou altera a precisão do provedor.
- O tema do minimapa recalcula a cor das zonas com origem/raio/zona atuais. A prova com SDK simulado verifica os dados enviados; contraste e renderização real dependem da revisão visual.

## Motion por responsabilidade

| Superfície | Comportamento | Limite |
| --- | --- | --- |
| Botão DS | Peso/brasa, loading/success e bloqueio de clique repetido já existentes | Sucesso depende do chamador e resposta autoritativa |
| Topbar | Placa em 220 ms, título em 220 ms com defasagem de 36 ms, descrição com 72 ms; ícone articulado por partes | Substitui a entrada anterior; tema conserva o morph sol/lua, sem somar duas coreografias |
| Rail, módulos e barra móvel | Press em 90 ms, retorno pela mola existente, partes dos ícones em sequência e indicação transitória de seleção | Hover somente em ponteiro fino; foco visível e ações nativas preservados |
| Flyout, central, conta, tema e filtros | Saída de 140 ms, transform/opacity | Estado lógico fecha imediatamente; resto visual fica inert/aria-hidden |
| Abas | Press e mudança do painel por evento, sem replay em render comum | O helper cancela fora da tela, em aba oculta ou movimento reduzido |
| Ajuste do mapa e valores do gráfico | Entrada curta na abertura explícita | Fechamento funcional imediato; nenhuma captura de teclado oculta |
| Modais, sheets e popovers condicionais | `DialogPresence` mantém a mesma árvore React durante a saída de 140 ms | 103 pontos com `DialogPresence` e um fullscreen do salão com presença controlada própria; fechamento lógico imediato, sem atrasar mutações |
| Drawer, KDS e StorefrontDrawer | Presença controlada sem desmontar/remontar em um quadro; Drawer/KDS 220 ms e Storefront 140 ms | Preserva rascunhos nos fluxos que já os mantinham; encerra interação e polling ao fechar |
| Toast, pedidos e números | Mantêm seus lifecycles/motion existentes | `StorefrontAlert` é notificação, fora do inventário de diálogos |
| Mascote da Sinapse | Movimento do arquivo Rive; abertura oficial integral no hero e menu | Runtime completo sob demanda; imagem parada com movimento reduzido ou modo leve |
| Electron | Recebe o mesmo frontend web | Não prova GPU, impressora, gaveta, instalador ou comportamento nativo |

`useSurfacePresence` cancela prazos antigos ao reabrir e termina ao ocultar a aba ou ativar movimento reduzido. Não usa clones de formulários, timers infinitos ou transição global em todos os descendentes. Estado de loading, erro e confirmação deve continuar expresso por texto/semântica, independentemente do movimento.

## Ícones e coreografia do shell

A ampliação solicitada em 14/10/2026 articula partes identificadas dos SVGs, preservando a leitura do ícone em repouso. O controle continua responsável pelo clique; o desenho interno tem sua própria sequência finita de 360 ms, com defasagem de até 108 ms entre partes. Não há novo runtime de animação, listener por ícone ou espera antes de navegar. A Sinapse conserva o mascote Rive.

| Ícone | Movimento de suas partes |
| --- | --- |
| Início | Os quadrantes assentam em sequência |
| Salão | As dobras do mapa se articulam em sentidos opostos |
| Cozinha | A copa do chapéu sobe e a base acompanha |
| Bar | A taça inclina sobre a haste |
| Alertas | A base da sirene assenta; não simula chegada de alerta |
| Entregas | Quadro e raios das rodas têm movimentos distintos |
| Mesas | Tampo e apoio se organizam em sequência |
| Venda | Sacola e alça respondem separadamente |
| Pedidos | As linhas da comanda se revelam em sequência |
| Cobranças | Cartão inclina e faixa acompanha; não representa pagamento aprovado |
| Clientes | As figuras respondem com pequena defasagem |
| Reservas | As marcações de data assentam |
| Caixa | Colunas se elevam e o teto acompanha |
| Cardápio | A página se articula sobre a lombada |
| Estoque | As abas da caixa se abrem em sentidos opostos |
| Relatórios | As barras se elevam a partir da base |
| Integrações | Plugue e detalhe de conexão se articulam, sem simular conexão bem-sucedida |
| Implantação | Linhas e marcações se organizam; progresso permanece autoritativo |
| Ajustes | A engrenagem faz um giro curto e retorna |
| Ajuda | Interrogação e ponto respondem separadamente |
| Busca, painel, módulos, fixação e fechar | Lente/haste, divisória, quadrantes, cabeça/haste do pino e cruz têm sequências próprias |

A sidebar contextual entra lateralmente; cabeçalho, busca e até quatro grupos entram em sequência. A central de módulos também limita a cascata a quatro grupos. Os elementos continuam visíveis e interativos desde o início. O menu da conta nasce do canto do gatilho. Expansão e fixação refletem `aria-expanded` e `aria-pressed`, com estados reversíveis. O sino e a conectividade continuam vinculados aos eventos reais existentes.

Com movimento reduzido, a coreografia para e o estado permanece legível. No modo leve, inclusive o aplicado automaticamente ao Mac Intel, o feedback direto de pressão e estado continua; as partes decorativas ficam paradas. A matriz canônica de 370 casos usa movimento reduzido e não certifica a coreografia ativa. A validação desta ampliação deve incluir uma prévia com movimento normal e registrar separadamente foco, abertura/fechamento, repouso, tema e ausência de alteração de layout.

A prévia local da ampliação passou por 70 testes focados, typecheck, 19 contratos de design e 71 de acessibilidade. O build preliminar mediu entrada de 164,30/165 KiB e Entregas de 392,21/400 KiB, sem elevar limites. No navegador integrado, com movimento normal e API sintética, foram observadas transformações independentes nas partes do mapa e chapéu, retorno ao repouso, retângulos dos controles inalterados, sequência da topbar, temas claro/escuro, fixação reversível e fechamento com `inert`/devolução de foco. O pino fica visível em ponteiro coarse/sem hover por regra CSS; essa emulação específica ainda não integra a prova manual. Os recibos completos do candidato congelado, da matriz canônica e da publicação permanecem separados desse build preliminar.

## Fechamento dos diálogos em 14/10/2026

São 103 pontos condicionais com `DialogPresence` e um fullscreen do salão com presença controlada própria, totalizando 104, além de quatro superfícies do shell que já tinham presença. O fullscreen mantém uma única cena/GPU durante a saída e controla foco e scroll. `DialogPresence` retém a árvore React existente durante a saída; uma nova abertura cria uma geração nova para não reaproveitar formulário de outro registro. `DialogSurface` preserva a tag DOM e o ref do chamador. O contexto de fechamento aplica `inert`, `aria-hidden` e captura nativa de eventos, libera o foco e impede clique/envio programático do formulário que está saindo. A conclusão de um import lazy depois do fechamento também não pode capturar o foco por `autoFocus`.

Consultas de Pix e iFood cessam no fechamento lógico. O estado financeiro continua autoritativo no servidor. Nenhuma confirmação, envio ou mutação espera o prazo visual. Reabertura rápida, troca de registro, aba oculta e preferência de movimento reduzido encerram ou substituem corretamente a presença anterior.

Foram relatados **53 testes focados aprovados** para a alteração de motions, incluindo oito casos novos e regressões de foco lazy, histórico da Sinapse e Storefront. A revisão independente executou nove casos focados antes do último acréscimo. Essas contagens se sobrepõem e não devem ser somadas. O gate agregado e a matriz do navegador do candidato têm recibos próprios; não equivalem a prova física nos sistemas abaixo.

O mascote foi autorizado com a abertura oficial do Rive, vinculada ao hash do arquivo público. A comparação em navegador identificou abertura preta em `canvas-lite` 2.44.2 e marca RIVE correta no runtime completo `@rive-app/canvas` 2.44.2, agora selecionado. O enquadramento usa a prancheta inteira durante e depois da abertura, sem ocultar a marca. Ver [projeto do mascote](../../../art/sinapse-mascot/README.md).

## Painéis do cardápio e mudança de largura

Até 1599 px, o editor/inspector do cardápio usa um painel temporário para preservar a largura da lista; abaixo de 1024 px, a área de trabalho usa uma coluna. A partir de 1600 px, permanece a composição de três colunas. Enquanto o painel está aberto, o shell declara rail, topbar, navegação móvel, atalhos e acessos auxiliares inativos, inclusive quando seus elementos são substituídos durante um resize. O conteúdo do painel conserva foco, teclado e fechamento explícito.

Abaixo do mínimo administrativo de 768 px, o dashboard continua desmontado. Rascunhos de produto e categoria ficam somente na memória da sessão, acima dessa desmontagem, e retornam quando a largura permitida volta. Identidade, filial, sessão, rota, cancelamento e sucesso delimitam essa memória. Edições retomadas revalidam o registro antes de liberar Salvar; registro alterado, removido ou indisponível mantém o texto e bloqueia o envio. Um envio já iniciado consome o snapshot: interrupção de rede não autoriza repetir a operação. Isso não persiste rascunhos após reload/reinício nem substitui controle de concorrência no servidor.

## Corpus geográfico

`apps/web/src/lib/test-support/geographic-quality-corpus.json` v1 contém somente entradas sintéticas: rua/número, condomínio, S/N, homônimo, ausência de número, metadado desconhecido, coordenadas inválidas/ambíguas, limites de zona e passos que atravessam o antimeridiano. O teste executa os helpers reais do web e da API. O erro numérico de uma fórmula esférica não mede a precisão da localização física. Uma inversão lat/lng dentro dos intervalos válidos continua ambígua e requer contexto; o teste documenta esse limite.

Os testes existentes de GPS continuam responsáveis por não extrapolar além de amostras confirmadas e por não reanimar uma posição velha. Fieldwork com entrada lateral real, comparação entre basemaps, densidade urbana, daltonismo e operador permanece separado, com dados consentidos e método de medição registrado.

## Plataformas e acabamento

Execução posterior registrada em [ui-browser-platforms.md](ui-browser-platforms.md): 48 verificações em Chromium/Firefox/WebKit, capturas revistas e limites explícitos. O contrato completo continua maior que essa matriz executada.

Validar a matriz de `surface-contracts.json` no navegador disponível e registrar exatamente motor, versão, viewport, DPR, zoom, tema, input e preferência de movimento. Emulação de viewport/CPU não representa Mac Intel, Apple Silicon, iPhone ou Android físico. Web Speech, WebGL, permissão de microfone, VoiceOver/TalkBack/NVDA e impressoras exigem provas específicas antes de declarar suporte homologado.

Nenhum baseline visual é atualizado automaticamente. Diferenças esperadas desta entrega são o controle de ajuste, o acesso aos valores/fonte e o estado transitório dos overlays; alterações de hierarquia, corte de conteúdo, contraste e geometria permanecem regressões a revisar.
