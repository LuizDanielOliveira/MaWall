import { readFileSync, writeFileSync } from "node:fs";
const p = process.argv[2];
let s = readFileSync(p, "utf8");
const rep = (a, b) => { if (!s.includes(a)) throw new Error("nao achei: " + a.slice(0, 50)); s = s.replace(a, b); };
rep(`| Jornadas (retirada, entrega, modificadores, Pix, cartão) | **FUNCIONA** | 16 percursos medidos em Chromium: retirada 7 toques (mobile), Pix 7, entrega 11, cartão 13; zero erro de runtime; zero texto abaixo de 4,5:1; zero alvo destrutivo < 44 px |`,
`| Jornadas (retirada, entrega, modificadores, Pix, cartão) | **FUNCIONA** | 16 percursos na baseline; **8 do perfil beta re-medidos hoje (02/09, Chromium 141): PASS, iguais à baseline** — retirada 7 toques (mobile), modificador 9, Pix 7, entrega 11, cartão 13; zero erro de runtime; zero texto abaixo de 4,5:1; zero alvo destrutivo < 44 px |
| Desempenho no gate local (fixture, sem rede) | **MEDIDO hoje** | LCP 216–376 ms, INP 48–176 ms, CLS 0 em 12 cenários (320/360/390/desktop, claro/escuro, forced-colors, texto 200%, carrinho de 8 com 100 itens); Android lento simulado: LCP 1.460 ms. Orçamentos do gate: 2,5 s / 200 ms / 0,1. **Não substitui aparelho real em 4G** |`);
rep(`| Mergear #162; disparar \`watchdog-release-tag\` à mão | eu | ronda das 07h17 UTC verde; alerta de backup não volta às 04h |`,
`| Mergear #162; disparar \`watchdog-release-tag\` à mão | eu · **feito 02/09 13h06** (merge \`3add8851\`, run #56 verde) | ronda das 07h17 UTC verde; alerta de backup não volta às 04h |`);
rep(`1. **Hoje (eu):** merge do #162, re-etiquetar o vigia, arquivar os markdowns soltos (E0).`,
`1. **Hoje (eu):** merge do #162 e re-etiquetagem do vigia — **feitos às 13h06**; falta arquivar os markdowns soltos (E0, PR próprio).`);
writeFileSync(p, s);
console.log("plano atualizado");
