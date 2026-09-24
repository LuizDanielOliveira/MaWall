# MaWall Desktop para Windows

Primeiro cliente instalavel **online**, em piloto. Reaproveita o MaWall de producao em uma janela propria, com perfil de sessao separado do navegador e impressao ESC/POS pelo spooler do Windows.

## Escopo do piloto

- Windows x64, uma instancia do aplicativo por usuario.
- Login e operacao no backend existente, sem credenciais de provedor no instalador.
- Impressoras instaladas no Windows, escolhidas explicitamente por cozinha, bar e caixa.
- Configuracao local de dispositivos, folha de teste e historico limitado de tentativas, sem guardar conteudo de recibos.
- Nenhuma repeticao automatica apos timeout ou resultado incerto. Uma aceitacao pelo spooler nao comprova papel; a interface exige a confirmacao do operador.
- Gaveta ligada a impressora de caixa: acao manual exclusiva na janela local Dispositivos, com confirmacao a cada envio e comando ESC/POS fixo. A interface remota nao pode enviar pulsos de gaveta. A acao fisica nao registra venda, sangria ou retirada no caixa.
- Uma tentativa de recibo incerta bloqueia novos recibos para a mesma impressora ate conferencia explicita em Dispositivos, inclusive se o documento for gerado novamente com outro horario. Abertura manual de gaveta possui controle separado, sem repeticao automatica.

Esta versao nao inclui operacao integral offline, agente de impressao ativo com o aplicativo fechado, TEF generico ou atualizacao automatica do executavel. A interface ainda vem do servidor. A evolucao planejada inclui interface empacotada, sincronizacao duravel e atualizador assinado.

## Preparar e gerar

Na raiz `restaurant-os`, com Node 22.23.2 e pnpm 11.26.0:

```powershell
pnpm install --frozen-lockfile
pnpm --filter @restaurant-os/desktop setup:runtime
pnpm --filter @restaurant-os/desktop test
pnpm --filter @restaurant-os/desktop start
pnpm --filter @restaurant-os/desktop package:win
```

O runtime Electron so e baixado explicitamente para desenvolvimento desktop. As instalacoes dos servicos web/API nao precisam executar esse postinstall.

O artefato fica em `apps/desktop/dist/MaWall-0.1.0-beta.1-windows-x64-setup.exe`. O instalador e por usuario, cria atalhos e nao inicia o aplicativo automaticamente nem apaga dados locais ao desinstalar. A identidade visual reaproveita a geometria de `apps/web/src/design-system/v2/BrandMark.tsx`.

## Distribuicao

O build local sem certificado gera um **piloto nao assinado**, destinado a validacao interna. Nao tratar como distribuicao publica homologada. Assinatura de codigo, canal de downloads e atualizacao/rollback precisam ser definidos antes da oferta aos restaurantes. Nao orientar usuarios a desativar SmartScreen ou antivirus.

Nao publicar secrets dentro do pacote. As credenciais dos provedores continuam no backend; o cliente usa sua sessao separada. Chaves de assinatura pertencem ao ambiente restrito de build.

## Validacao fisica pendente

Registrar modelo, conexao USB/rede e driver da impressora; modelo/ligacao da gaveta. Validar papel, acentos, largura, corte, papel acabando, dispositivo desconectado, reinicio e queda depois do envio. Confirmar que uma tentativa incerta nao se repete automaticamente e que uma reimpressao legitima continua possivel apos conferencia.

O transporte RAW exige impressora compativel com o vocabulario ESC/POS do MaWall. PDF e impressoras que exigem outro protocolo nao sao destinos termicos validos.

A gaveta usa o pulso ESC/POS padrao `ESC p 0 25 250`. Compatibilidade eletrica, conector, driver e modelo precisam ser confirmados antes do teste. O controle manual e local ao usuario do Windows, inclusive na janela de dispositivos sem login no servidor; nao substitui autorizacao/auditoria de operacoes financeiras. Abertura automatica vinculada a venda e permissao do caixa permanece fora deste piloto.
