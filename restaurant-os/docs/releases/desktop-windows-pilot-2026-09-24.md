# MaWall Desktop Windows — piloto 0.1.0-beta.1

## Escopo

Cliente Windows x64 online, instalador por usuario, origem oficial fixa, perfil de sessao separado, impressoras ESC/POS instaladas no Windows e abertura manual local de gaveta ligada a impressora de caixa. A configuracao de destinos aparece nas configuracoes do painel quando ele roda no cliente nativo.

Nao altera o GO geral nem certifica equipamentos. Abertura de gaveta nao registra movimentacao financeira. Assinatura de codigo, distribuicao publica, atualizador e funcionamento integral offline nao fazem parte deste piloto.

## Evidencias locais

- Node 22.23.2 / pnpm 11.26.0; Electron 44.4.4 / electron-builder 26.16.1.
- 29/29 testes do cliente nativo, incluindo isolamento de IPC, permissao por origem/frame, spooler simulado, recuperacao apos reinicio, resultado incerto, bloqueio de recibo regenerado, gaveta local e downloads.
- 3047/3047 testes do painel; build TypeScript/Vite e lint aprovados. Gate i18n, baseline de seguranca web e verificacao de segredos do frontend aprovados.
- Script PowerShell analisado e C# compilado sem executar comandos de impressora/gaveta.
- Instalador NSIS x64 gerado; 14 arquivos de codigo empacotados comparados byte a byte com as fontes, versao do ASAR conferida.
- Executavel empacotado aberto no Windows: tela de login oficial carregou. Nenhuma credencial foi copiada do navegador. A interacao com a janela de dispositivos nao foi concluida na verificacao nativa.
- Nenhum envio fisico de papel, abertura de gaveta ou transacao financeira executado nesta validacao.

Artefato local: `apps/desktop/dist/MaWall-0.1.0-beta.1-windows-x64-setup.exe`, 120199131 bytes.

SHA-256: `5b70b6ed119e77cb7937f20a41b50133406b6a04526c129cf31e794d3f97803d`.

O instalador nao possui assinatura de publicador. O hash identifica somente este build local. Executaveis e logs temporarios ficam fora do Git.

## Limites operacionais

1. Login/MFA, mapas, exportacoes e pagamentos precisam ser exercitados dentro do aplicativo autenticado. Testes simulados de permissoes e frames nao sao homologacao financeira.
2. Informar modelo, driver e conexao da impressora/gaveta; validar papel, acentos, corte, desconexao e pulso compativel. O transporte Windows RAW nao comprova que saiu papel.
3. Recibo incerto bloqueia outros recibos para a mesma impressora ate conferencia manual. Novo documento bloqueado nao pergunta se saiu papel nem grava confirmacao de impressao.
4. Interface segue servida pelo MaWall de producao. A ponte web desta alteracao precisa estar publicada para exibir os destinos nativos dentro do painel. A janela local de dispositivos pertence ao executavel.
5. Instalacao/desinstalacao assistida e turno real permanecem pendentes. GitHub Actions continua pendente conforme decisao do dono; verificacoes locais nao o substituem.
