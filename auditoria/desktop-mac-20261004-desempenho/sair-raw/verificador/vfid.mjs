// Verificador: o que cada execução de fato exercitou (marcas-chave do roteiro).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const V = path.dirname(fileURLToPath(import.meta.url));
const prefix = process.argv[2];
const files = fs.readdirSync(path.join(V, 'out')).filter((f) => f.startsWith(prefix) && f.endsWith('.log') && !f.endsWith('.second.log') && !f.endsWith('.saida.log'));
const KEYS = ['pronto', 'dialogo', 'envio-pendente', 'envio-responde', 'impressao-resultado', 'beforeunload-armado', 'depois-do-ctrl-q', 'depois-de-continuar', 'depois-de-aguardar',
  'dispositivos-aberto', 'janela-auxiliar', 'acao:cedo', 'escondida', 'menu-suspenso', 'second-instance', 'instalador-saiu', 'mensagens-de-sessao', 'ainda-vivo-depois-do-endsession',
  'principal:query-session-end', 'principal:session-end', 'principal:close', 'principal:closed', 'destroyed:painel', 'destroyed:auxiliar', 'destroyed:dispositivos', 'dispositivos:closed', 'auxiliar:closed', 'before-quit', 'will-quit', 'quit', 'injecao-resultado', 'salvaguarda-ligada'];
for (const f of files.sort()) {
  const log = fs.readFileSync(path.join(V, 'out', f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const mac = log.some((e) => e.name === 'mac-emulado');
  const parts = [];
  for (const e of log) {
    if (e.k !== 'mark' || !KEYS.includes(e.name)) continue;
    let s = e.name;
    if (e.name === 'pronto') s += `(${e.ok ? 'ok' : 'NAO'} ${String(e.url ?? '').replace('https://restaurant-os.up.railway.app', 'APP').replace('mawall-local://desktop/', '')})`;
    if (e.name === 'dialogo') s += `(${e.title}->${e.response})`;
    if (e.name === 'impressao-resultado') s += `(${e.result})`;
    if (e.name === 'beforeunload-armado') s += `(${e.activated})`;
    if (['depois-do-ctrl-q', 'depois-de-continuar', 'depois-de-aguardar'].includes(e.name)) s += `(janela=${e.janela} uL=${e.uncaughtL})`;
    if (['dispositivos-aberto', 'janela-auxiliar'].includes(e.name)) s += `(${e.ok})`;
    if (e.name === 'acao:cedo') s += `(vis=${e.visible} load=${e.loading})`;
    if (e.name === 'escondida') s += `(vis=${e.visible} uL=${e.uncaughtL})`;
    if (e.name === 'instalador-saiu') s += `(${e.code})`;
    if (e.name === 'mensagens-de-sessao') s += `(${e.stdout.replace(/\r?\n/g, ',')})`;
    if (['before-quit', 'principal:close', 'quit'].includes(e.name)) s += `[uL${e.uncaughtL}]`;
    if (e.name === 'injecao-resultado') s += `(caixa=${e.caixa} uL=${e.uncaughtL})`;
    parts.push(s);
  }
  // marcas repetidas seguidas viram xN
  const out = [];
  for (const p of parts) { const last = out[out.length - 1]; if (last && last.p === p) last.n++; else out.push({ p, n: 1 }); }
  console.log(`${f.replace('.log', '')}${mac ? ' [MAC]' : ''}: ${out.map((o) => (o.n > 1 ? `${o.p}x${o.n}` : o.p)).join(' > ')}`);
}
