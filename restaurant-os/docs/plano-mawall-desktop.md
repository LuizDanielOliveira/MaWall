# MaWall Desktop

Decisao do dono em 24/09/2026: **Windows primeiro; impressora termica e gaveta**. A base existente e preservada, com o mesmo backend e identidade de cada restaurante.

## Entrega inicial

Cliente Electron, que reaproveita React e o motor Chromium usado na validacao do painel. Janela propria, instalador por usuario, sessao separada, menu de dispositivos e transporte nativo para impressoras do Windows. Esta entrega continua online; nao promete desempenho melhor sem medicao nem funcionamento integral sem internet.

A opcao Tauri foi considerada por reaproveitar o WebView2 do Windows e evitar incluir Chromium no pacote. Electron foi escolhido para a primeira implementacao pela continuidade com os testes existentes, bibliotecas JavaScript e mapas. A comparacao de consumo continua pertinente antes da distribuicao ampla; tamanho do instalador nao mede fluidez ou RAM em uso.

## Evolucao e aceite

1. **Piloto instalavel:** login, MFA, permissao por perfil, mapas, navegacao, relatorios, exportacao e fluxo financeiro preservados. Validar abertura fria/quente, CPU em repouso/minimizado, memoria e mapa 3D no mesmo computador usado para a base web.
2. **Impressora e gaveta reais:** matriz de modelo/driver/conexao; fila persistente no servidor e no terminal; pareamento por filial e revogacao. Abertura operacional de gaveta com permissao e auditoria. O comando ESC/POS existente e uma fundacao, nao certificacao de hardware.
3. **Continuidade offline:** interface empacotada, rascunhos e comandos persistentes, IDs/chaves de idempotencia estaveis, conflitos visiveis. Nao confirmar pagamentos localmente. Uma rede de varios terminais sem internet exige coordenacao local adicional.
4. **Distribuicao assinada:** certificado/identidade de publicador, download confiavel, atualizacoes verificadas aplicadas em momento seguro e recuperacao da versao anterior. GitHub Actions continua fora do escopo enquanto estiver pendente; builds locais nao se tornam CI oficial.
5. **Turno real de piloto:** desconexao, suspensao/reinicio, papel acabando, dispositivo desligado, falha antes/depois do envio e reimpressao. Somente equipamentos e operacoes comprovados entram na lista de suporte.

## Limites do primeiro pacote

- Instalador interno sem assinatura ate configurar certificado; nao e liberacao comercial ampla.
- Interface servida pelo backend atual, sem promessa de zero dependencia da internet.
- O Windows aceitar um trabalho nao significa que saiu papel. Resultado incerto exige conferencia e nao dispara reenvio cego.
- Gaveta: controle manual local com confirmacao, ligado a impressora de caixa, sem movimentar valores. Modelo fisico e compatibilidade ainda nao validados; abertura automatica por venda exige integracao posterior com permissao e auditoria.
- Pagamentos/iFood mantem seus provedores, regras e autorizacoes. Este cliente nao altera a decisao GO do sistema.

## Dados e segredos

Provedores permanecem exclusivamente no backend. Credenciais de dispositivo futuras devem usar protecao do sistema operacional, com vinculo e revogacao por terminal. Chaves privadas de assinatura ficam fora do repositorio e do instalador. Historico local de impressao guarda somente metadados limitados, sem texto de recibos. Nenhum acesso generico a shell, arquivos ou IPC fica exposto ao renderer.

Fontes consultadas: [Electron](https://www.electronjs.org/docs/latest/), [seguranca](https://www.electronjs.org/docs/latest/tutorial/security), [desempenho](https://www.electronjs.org/docs/latest/tutorial/performance), [arquitetura Tauri](https://v2.tauri.app/concept/architecture/), [WebViews Tauri](https://v2.tauri.app/concept/process-model/).
