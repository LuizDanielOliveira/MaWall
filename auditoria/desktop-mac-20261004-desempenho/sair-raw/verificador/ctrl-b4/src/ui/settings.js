'use strict';

const devices = window.mawallDevices;
// O processo principal marca o Mac no theme.css (--ml-os: mac), carregado antes deste script.
// Sem a marca, o texto é o do Windows de sempre.
const SYSTEM = (() => {
  try { return window.getComputedStyle?.(document.documentElement).getPropertyValue('--ml-os').trim() === 'mac' ? 'Mac' : 'Windows'; }
  catch { return 'Windows'; }
})();
const names = { kitchen: 'Cozinha', bar: 'Bar', cashier: 'Caixa' };
const notice = document.getElementById('notice');
const routeContainer = document.getElementById('routes');
const journalContainer = document.getElementById('journal');
let busy = false;

function message(text, error = false) {
  notice.textContent = text;
  notice.classList.toggle('error', error);
}

function errorMessage(error) {
  return String(error?.message || 'Não foi possível concluir a operação.').replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
}

async function run(action) {
  if (busy) return;
  busy = true;
  document.querySelectorAll('button, select').forEach((element) => { element.disabled = true; });
  try { await action(); }
  catch (error) { message(errorMessage(error), true); }
  finally {
    busy = false;
    document.querySelectorAll('button, select').forEach((element) => { element.disabled = false; });
  }
}

async function updateJournal() {
  const entries = await devices.getJournal();
  journalContainer.replaceChildren();
  if (!entries.length) { journalContainer.textContent = 'Nenhuma tentativa neste computador.'; return; }
  for (const entry of entries) {
    const row = document.createElement('div');
    row.className = 'attempt';
    row.dataset.status = entry.status;
    const title = document.createElement('strong');
    const kind = { receipt: 'Documento', 'printer-test': 'Teste de impressora', drawer: 'Gaveta física' }[entry.kind] || 'Documento';
    title.textContent = `${kind} · ${names[entry.role]} · ${entry.printerName}`;
    const detail = document.createElement('p');
    detail.className = 'small';
    const status = { submitted: `Enviado ao ${SYSTEM}`, uncertain: 'Resultado incerto', submitting: 'Envio em andamento', acknowledged: 'Conferido pelo operador' }[entry.status];
    detail.textContent = `${new Date(entry.createdAt).toLocaleString('pt-BR')} · ${status} · ${entry.attemptId.slice(0, 8)}`;
    row.append(title, detail);
    if (entry.status === 'uncertain') {
      const acknowledge = document.createElement('button');
      acknowledge.type = 'button';
      acknowledge.textContent = 'Conferir tentativa…';
      acknowledge.addEventListener('click', () => run(async () => { await devices.acknowledge(entry.attemptId); await updateJournal(); }));
      row.append(acknowledge);
    }
    journalContainer.append(row);
  }
}

async function refresh() {
  const [printers, routes] = await Promise.all([devices.listPrinters(), devices.getRoutes()]);
  document.getElementById('drawer-route').textContent = routes.cashier ? `Destino salvo de caixa: ${routes.cashier}` : 'Configure a impressora de caixa antes de abrir a gaveta.';
  routeContainer.replaceChildren();
  for (const [role, labelText] of Object.entries(names)) {
    const row = document.createElement('div');
    row.className = 'role';
    const label = document.createElement('label');
    label.htmlFor = `printer-${role}`;
    label.textContent = labelText;
    const controls = document.createElement('div');
    controls.className = 'controls';
    const select = document.createElement('select');
    select.id = label.htmlFor;
    select.add(new Option('Não configurada', ''));
    for (const printer of printers) select.add(new Option(printer.name, printer.name));
    if (routes[role] && !printers.some((printer) => printer.name === routes[role])) {
      select.add(new Option(`${routes[role]} (não encontrada)`, routes[role]));
    }
    select.value = routes[role] || '';
    const save = document.createElement('button');
    save.type = 'button'; save.textContent = 'Salvar';
    save.addEventListener('click', () => run(async () => {
      await devices.setRoute(role, select.value || null);
      message(`Configuração de ${labelText.toLowerCase()} salva neste computador.`);
      await refresh();
    }));
    const test = document.createElement('button');
    test.type = 'button'; test.textContent = 'Teste…';
    test.addEventListener('click', () => run(async () => {
      const current = await devices.getRoutes();
      if ((current[role] || '') !== select.value) throw new Error('Salve o destino escolhido antes de testar.');
      const result = await devices.testPrinter(role);
      if (result) {
        message(result.status === 'blocked'
          ? 'Este teste não foi enviado. Revise a tentativa pendente em Dispositivos antes de solicitar outro envio.'
          : result.status === 'uncertain'
          ? `Resultado incerto. Confira o papel e a fila do ${SYSTEM} antes de repetir o teste.`
          : result.duplicate ? 'Este teste já foi enviado recentemente; não foi repetido. Confira o papel.'
          : `Teste enviado à fila do ${SYSTEM}. Confira a saída física do papel.`, result.status !== 'submitted');
      }
      await updateJournal();
    }));
    controls.append(select, save, test); row.append(label, controls); routeContainer.append(row);
  }
  await updateJournal();
  return printers.length;
}

document.getElementById('refresh').addEventListener('click', () => run(async () => {
  const count = await refresh(); message(count ? 'Lista de impressoras atualizada.' : `Nenhuma impressora instalada no ${SYSTEM}. Instale o driver da térmica e atualize esta lista.`);
}));
document.getElementById('drawer').addEventListener('click', () => run(async () => {
  const result = await devices.openDrawer();
  if (result) message(result.status === 'blocked'
    ? 'Esta abertura não foi enviada. Revise a tentativa de gaveta pendente em Dispositivos antes de solicitar outra abertura.'
    : result.status === 'uncertain'
    ? `Resultado incerto. Confira a gaveta e a fila do ${SYSTEM} antes de solicitar outra abertura.`
    : result.duplicate ? 'A abertura já foi enviada recentemente; não foi repetida. Confira a gaveta.'
    : `Comando enviado ao ${SYSTEM}. Confira se a gaveta abriu.`, result.status !== 'submitted');
  await updateJournal();
}));
void run(async () => {
  const count = await refresh(); message(count ? 'Escolha os destinos e salve cada função.' : `Nenhuma impressora instalada no ${SYSTEM}. Instale o driver da térmica e atualize esta lista.`);
});
