// node tools/capture.mjs [filtro]  — the deliverable captures (Playwright + system Chrome) → shots/*.png
import { mkdirSync, writeFileSync } from "node:fs";
import { open, go } from "./pw.mjs";
import { fileURLToPath } from "node:url";

const OUT = new URL("../shots/", import.meta.url);
mkdirSync(OUT, { recursive: true });
const S = { 1440: [1440, 900], 1280: [1280, 800], 390: [390, 844], z: [320, 256] };
const SHOTS = [
  // Início
  ["01-inicio-1440-claro", 1440, "x=1"],
  ["02-inicio-1440-escuro", 1440, "theme=dark"],
  ["03-inicio-1280-claro", 1280, "x=1"],
  ["04-inicio-1280-escuro-fechada", 1280, "theme=dark&demo=closed"],
  ["05-primeira-vez-1440", 1440, "demo=first"],
  ["06-primeira-vez-1280-marca", 1280, "demo=first&panel=marca"],
  ["07-fora-do-ar-1440", 1440, "demo=off"],
  ["08-pausada-1440", 1440, "demo=paused"],
  ["09-tirar-do-ar-confirmacao-1440", 1440, "confirm=enabled"],
  ["10-cupons-desligados-inicio-1440", 1440, "demo=couponsoff"],
  ["11-conta-exigida-fora-1280", 1280, "demo=accountdown"],
  // boards
  ["12-aparencia-quadro-1440", 1440, "area=aparencia"],
  ["13-cardapio-quadro-1280", 1280, "area=vitrine"],
  ["14-pedidos-quadro-1440", 1440, "area=pedidos"],
  ["15-pagamentos-quadro-1280", 1280, "area=pagamentos"],
  ["16-clientes-quadro-1440", 1440, "area=clientes"],
  ["17-avancado-quadro-1280", 1280, "area=avancado"],
  ["18-pedidos-confirmacao-entrega-1440", 1440, "area=pedidos&confirm=acceptsDelivery"],
  // presente de boas-vindas (02/10)
  ["20-boasvindas-presente-1440", 1440, "panel=boasvindas"],
  ["21-boasvindas-quem-ganha-1440", 1440, "panel=boasvindas&tab=regra"],
  ["22-boasvindas-quem-ganha-sem-exigir-conta-1280", 1280, "demo=noaccount&panel=boasvindas&tab=regra"],
  ["23-boasvindas-por-que-nao-ganhou-1440", 1440, "panel=boasvindas&tab=porque"],
  ["24-boasvindas-testar-sacola-1280", 1280, "panel=boasvindas&tab=testar&wstep=sacola"],
  ["25-boasvindas-testar-criar-conta-1440", 1440, "panel=boasvindas&tab=testar&wstep=conta"],
  ["26-boasvindas-testar-enviado-1280", 1280, "panel=boasvindas&tab=testar&wstep=enviar"],
  ["27-boasvindas-cliente-com-conta-1440", 1440, "panel=boasvindas&tab=porque&profile=member"],
  ["28-boasvindas-cupons-desligados-1280", 1280, "demo=couponsoff&panel=boasvindas"],
  ["29-boasvindas-quem-ganha-escuro-1440", 1440, "theme=dark&panel=boasvindas&tab=regra"],
  // panels
  ["30-marca-fotos-1440", 1440, "panel=marca"],
  ["31-marca-nomes-estados-de-gravacao-1440", 1440, "panel=marca&tab=nomes&st=networkName:saved,branchLabel:saving,tagline:dirty"],
  ["32-sobre-erro-no-campo-1280", 1280, "panel=sobre&tab=contato&edit=contactPhone:1599&st=contactPhone:error"],
  ["33-imagens-desligadas-1440", 1440, "demo=nostorage&panel=marca"],
  ["34-cor-teste-na-previa-1440", 1440, "panel=cor&tab=cor&accent=0f766e"],
  ["35-horarios-linha-do-tempo-1280", 1280, "panel=horarios"],
  ["36-horarios-sabado-no-lugar-1280", 1280, "panel=horarios&day=6&edit=hours.6.r.0.1:01:00"],
  ["37-como-recebe-1440", 1440, "panel=recebe"],
  ["38-tempos-preparo-1280", 1280, "panel=tempos"],
  ["39-mesas-qr-1440", 1440, "panel=mesas"],
  ["40-pix-1280", 1280, "panel=pix"],
  ["41-na-entrega-escuro-1440", 1440, "theme=dark&panel=entrega"],
  ["42-banner-editor-imagem-1280", 1280, "panel=banners&sub=b4&subtab=imagem"],
  ["43-cupons-lista-1440", 1440, "panel=cupons"],
  ["44-cupom-editor-1280", 1280, "panel=cupons&sub=c1&subtab=quem"],
  ["45-clube-programa-frase-1440", 1440, "panel=clube"],
  ["46-clube-banner-editor-1440", 1440, "panel=clube&tab=banner"],
  ["47-clube-banner-cores-escuro-1280", 1280, "theme=dark&panel=clube&tab=banner&grp=art"],
  ["48-conta-do-cliente-1440", 1440, "panel=contacliente"],
  ["49-protecao-modo-defensivo-1280", 1280, "panel=protecao"],
  ["50-endereco-troca-irreversivel-1440", 1440, "panel=endereco&edit=slug.slug:fishop-centro&confirm=slug"],
  ["51-lgpd-apagar-1280", 1280, "panel=privacidade&lgpd=1&confirm=erase"],
  // index, preview tools
  ["52-todas-as-configuracoes-1440", 1440, "index=1&ixarea=pagamentos"],
  ["53-todas-busca-troco-1280", 1280, "index=1&q=troco"],
  ["54-clique-no-celular-1440", 1440, "x=1", ".sf-hero"],
  ["55-simular-fechada-1280", 1280, "sim=closed"],
  ["56-simular-pausada-escuro-1440", 1440, "theme=dark&sim=paused&pvtheme=dark"],
  // long data, whole-tab states
  ["57-dados-longos-cardapio-1280", 1280, "demo=longdata&area=vitrine"],
  ["58-dados-longos-cupons-1280", 1280, "demo=longdata&panel=cupons"],
  ["59-dados-longos-niveis-1280", 1280, "demo=longdata&panel=clube&tab=niveis"],
  ["60-confirmando-sessao-1280", 1280, "demo=session"],
  ["61-falha-ao-carregar-1440", 1440, "demo=loadfail"],
  // 390
  ["70-celular-inicio-claro", 390, "x=1"],
  ["71-celular-inicio-escuro", 390, "theme=dark"],
  ["72-celular-primeira-vez", 390, "demo=first"],
  ["73-celular-area-clientes", 390, "area=clientes"],
  ["74-celular-boasvindas-quem-ganha", 390, "panel=boasvindas&tab=regra"],
  ["75-celular-boasvindas-testar", 390, "panel=boasvindas&tab=testar&wstep=receber"],
  ["76-celular-boasvindas-presente", 390, "panel=boasvindas"],
  ["77-celular-horarios", 390, "panel=horarios"],
  ["78-celular-como-recebe-confirmacao", 390, "panel=recebe&confirm=acceptsDelivery"],
  ["79-celular-previa", 390, "mpv=1&scr=cart"],
  ["80-celular-todas-as-configuracoes", 390, "index=1&ixarea=clientes"],
  ["81-celular-clube-banner", 390, "panel=clube&tab=banner"],
  ["82-celular-escuro-pagamentos", 390, "theme=dark&area=pagamentos"],
  // WCAG reflow (1280×800 at 400 % ≈ 320×200): the page may scroll, nothing is cut
  ["90-reflow-400-inicio", "z", "x=1", null, true],
];
const only = process.argv[2];
const b = await open();
const log = [];
for (const [name, size, hash, hover, full] of SHOTS) {
  if (only && !name.includes(only)) continue;
  const [w, h] = S[size];
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, reducedMotion: "reduce", hasTouch: size === 390 });
  const p = await ctx.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(String(e)));
  await go(p, hash);
  if (hover) { const t = await p.$(`#phone-screen ${hover}`); if (t) { const bb = await t.boundingBox(); await p.mouse.move(bb.x + bb.width / 2, bb.y + 60); await p.waitForTimeout(150); } } else await p.mouse.move(1, 1);
  await p.screenshot({ path: fileURLToPath(new URL(name + ".png", OUT)), fullPage: !!full });
  const m = await p.evaluate(() => ({ page: Math.max(0, document.documentElement.scrollHeight - innerHeight), body: (() => { const x = document.querySelector(".panel__body"); return x ? Math.max(0, x.scrollHeight - x.clientHeight - 1) : 0; })() }));
  log.push({ name, size, hash, ...m, errors: errs });
  console.log(name, JSON.stringify(m), errs.join(" | "));
  await ctx.close();
}
await b.close();
writeFileSync(fileURLToPath(new URL("capture.json", OUT)), JSON.stringify(log, null, 1));
