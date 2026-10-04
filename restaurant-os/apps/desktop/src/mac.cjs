'use strict';

// O que só existe no Mac: menu do aplicativo, menu do Dock, aviso do primeiro fechar e os
// atalhos com ⌘. Nada daqui roda no Windows (main.cjs decide por process.platform), então o
// comportamento publicado para Windows não muda. Funções puras, testáveis sem Electron.

const MAC_PLATFORM = 'darwin';

function isMac(platform) {
  return platform === MAC_PLATFORM;
}

/** Nome do sistema nas mensagens. "o Windows" e "o Mac" pedem os mesmos artigos ("no", "do", "deste"). */
function systemName(platform) {
  return isMac(platform) ? 'Mac' : 'Windows';
}

// No Mac, fechar a janela só a esconde (é a convenção do sistema) e o MaWall segue no Dock.
// A mensagem cabe em 2 linhas a 360–390 px; o resto está no README.
const MAC_CLOSE_NOTICE = Object.freeze({
  title: 'O MaWall continua aberto',
  body: 'Fechar só esconde a janela: ele segue no Dock e conectado. Para sair, use ⌘Q.',
});

// O app para Intel aberto num Mac com chip Apple roda traduzido pelo Rosetta: mais lento e mais
// quente que o app para chip Apple. Aviso mostrado uma vez, em até 2 linhas a 360–390 px.
const ROSETTA_NOTICE = Object.freeze({
  title: 'MaWall para chip Apple',
  message: 'Este Mac tem chip Apple: baixe a versão para chip Apple',
  buttons: Object.freeze(['Agora não', 'Baixar versão para chip Apple']),
  url: 'https://www.mawall.com.br/baixar#mac',
});

// Atalhos que aparecem no menu MaWall ⌄ da barra. O Windows mantém os de sempre; no Mac são os
// do menu do aplicativo, que é quem de fato os recebe (o menu da barra só os mostra).
const ACCELERATORS = Object.freeze({
  win32: Object.freeze({ reload: 'Ctrl+R', zoomIn: 'Ctrl+=', zoomOut: 'Ctrl+-', zoomReset: 'Ctrl+0', fullScreen: 'F11' }),
  darwin: Object.freeze({ devices: 'Cmd+,', reload: 'Cmd+R', zoomIn: 'Cmd+=', zoomOut: 'Cmd+-', zoomReset: 'Cmd+0',
    fullScreen: 'Ctrl+Cmd+F', quit: 'Cmd+Q' }),
});

function acceleratorsFor(platform) {
  return isMac(platform) ? ACCELERATORS.darwin : ACCELERATORS.win32;
}

/**
 * Menu do aplicativo do Mac. O macOS exige um: sem o menu Editar, ⌘C/⌘V/⌘A não chegam ao
 * painel, e sem o item com ⌘Q não há como sair pelo teclado. Sair usa o MESMO caminho de
 * "Sair do MaWall" (impressão em andamento e alterações não salvas continuam perguntadas).
 * O zoom chama o zoom do MaWall, e não os papéis zoomIn/zoomOut do Electron: estes agiriam
 * na view com foco (podia ser a barra, travada em 100%), sem o limite de 58% a 173% e sem a
 * porcentagem na barra.
 */
function macAppMenuTemplate({ onAbout, onDevices, onReload, onZoom, onQuit, onDiagnostics }) {
  const keys = ACCELERATORS.darwin;
  return [
    // O macOS mostra o nome do app (CFBundleName) no lugar deste rótulo.
    { label: 'MaWall', submenu: [
      { label: 'Sobre o MaWall', click: () => onAbout() },
      // Mede este Mac por 5 s e copia o resultado para o suporte (src/diagnostics.cjs).
      { label: 'Diagnóstico de desempenho', click: () => onDiagnostics?.() },
      { type: 'separator' },
      { label: 'Dispositivos…', accelerator: keys.devices, click: () => onDevices() },
      { label: 'Recarregar tela…', accelerator: keys.reload, click: () => onReload() },
      { type: 'separator' },
      { label: 'Ocultar o MaWall', role: 'hide' },
      { label: 'Ocultar os outros', role: 'hideOthers' },
      { label: 'Mostrar tudo', role: 'unhide' },
      { type: 'separator' },
      { label: 'Sair do MaWall', accelerator: keys.quit, click: () => onQuit() },
    ] },
    { label: 'Editar', submenu: [
      { label: 'Desfazer', role: 'undo' },
      { label: 'Refazer', role: 'redo' },
      { type: 'separator' },
      { label: 'Recortar', role: 'cut' },
      { label: 'Copiar', role: 'copy' },
      { label: 'Colar', role: 'paste' },
      { label: 'Selecionar tudo', role: 'selectAll' },
    ] },
    { label: 'Visualizar', submenu: [
      { label: 'Tamanho original', accelerator: keys.zoomReset, click: () => onZoom('reset') },
      { label: 'Ampliar', accelerator: keys.zoomIn, click: () => onZoom('in') },
      // ⌘+ (com Shift) também amplia, como nos navegadores; o item fica oculto.
      { label: 'Ampliar', accelerator: 'Cmd+Plus', visible: false, acceleratorWorksWhenHidden: true, click: () => onZoom('in') },
      { label: 'Reduzir', accelerator: keys.zoomOut, click: () => onZoom('out') },
      { type: 'separator' },
      { label: 'Tela cheia', role: 'togglefullscreen' },
    ] },
    // role 'window': o macOS acrescenta a lista de janelas abertas (MaWall, Dispositivos).
    { label: 'Janela', role: 'window', submenu: [
      { label: 'Minimizar', role: 'minimize' },
      { label: 'Zoom', role: 'zoom' },
      { type: 'separator' },
      { label: 'Fechar janela', role: 'close' },
      { type: 'separator' },
      { label: 'Trazer tudo para a frente', role: 'front' },
    ] },
  ];
}

/** Menu do Dock: faz o papel da lista de atalhos da barra de tarefas do Windows. */
function dockMenuTemplate({ onDevices }) {
  return [{ label: 'Dispositivos…', click: () => onDevices() }];
}

module.exports = { MAC_PLATFORM, MAC_CLOSE_NOTICE, ROSETTA_NOTICE, ACCELERATORS, isMac, systemName, acceleratorsFor,
  macAppMenuTemplate, dockMenuTemplate };
