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
| Topbar | Entrada/troca de título, ícone e controle de tema existentes | Mantidos sem animação duplicada |
| Rail, módulos e barra móvel | Press em 90 ms, retorno pela mola existente, foco visível | Hover com deslocamento somente em ponteiro fino |
| Flyout, central, conta, tema e filtros | Saída de 140 ms, transform/opacity | Estado lógico fecha imediatamente; resto visual fica inert/aria-hidden |
| Abas | Press e mudança do painel por evento, sem replay em render comum | O helper cancela fora da tela, em aba oculta ou movimento reduzido |
| Ajuste do mapa e valores do gráfico | Entrada curta na abertura explícita | Fechamento funcional imediato; nenhuma captura de teclado oculta |
| Modal, Drawer, Toast, KDS, pedidos e números | Mantêm seus lifecycles/motion já existentes | Modal desmontado pelo pai continua sem saída; não atrasamos mutações para animá-lo |
| Electron | Recebe o mesmo frontend web | Não prova GPU, impressora, gaveta, instalador ou comportamento nativo |

`useSurfacePresence` cancela prazos antigos ao reabrir e termina ao ocultar a aba ou ativar movimento reduzido. Não usa clones de formulários, timers infinitos ou transição global em todos os descendentes. Estado de loading, erro e confirmação deve continuar expresso por texto/semântica, independentemente do movimento.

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
