#!/usr/bin/env node
/**
 * SONDA DE CSS ÓRFÃO — ela NARROWS, ela não DECIDE.
 *
 * POR QUE ELA EXISTE, e por que ela não reprova nada.
 *
 * Em 17/09/2026 uma varredura ingênua (classe sem ocorrência por nome no
 * código) acusou 155 candidatas em `styles.css`. Entre elas estavam as sete
 * `.table-status-*` — que são as CORES DE ESTADO DAS MESAS no mapa do salão, e
 * estão bem vivas: `FloorMapCanvas.tsx` as monta com
 *
 *     `table-status-${status.toLowerCase().replaceAll("_", "-")}`
 *
 * Apagá-las não reprovaria teste nenhum e tiraria a cor de todas as mesas. Há
 * mais de 300 composições dinâmicas de `className` no projeto; qualquer
 * limpeza que confie em busca por nome derruba alguma delas.
 *
 * Por isso esta sonda IMPRIME, para cada candidata, os SÍTIOS DE CÓDIGO cuja
 * interpolação poderia montá-la, e para aí. Quem decide é quem lê os sítios:
 * `demo-bill-${index}` é id de objeto e nunca vira classe; já
 * `table-status-${...}` é gerador de classe. A diferença não é sintática, e
 * é por isso que nenhum script deveria dar o veredito sozinho.
 *
 * Uso:
 *   node scripts/report-orphan-css.mjs apps/web/src/styles.css [outra.css ...]
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const raizRepo = fileURLToPath(new URL("..", import.meta.url));
const fontes = [];
const andar = (dir) => {
  for (const entrada of readdirSync(dir, { withFileTypes: true })) {
    const caminho = join(dir, entrada.name);
    if (entrada.isDirectory()) andar(caminho);
    else if (/\.(tsx|ts|jsx|js|mjs)$/.test(entrada.name)) {
      fontes.push([caminho, readFileSync(caminho, "utf8")]);
    }
  }
};
andar(join(raizRepo, "apps/web/src"));
const tudo = fontes.map(([, texto]) => texto).join("\n");

const folhas = process.argv.slice(2);
if (folhas.length === 0) {
  console.error("uso: node scripts/report-orphan-css.mjs <folha.css> [...]");
  process.exit(2);
}

const definidas = new Map();
for (const folha of folhas) {
  for (const achado of readFileSync(folha, "utf8").matchAll(
    /\.([a-z][a-z0-9]*(?:-[a-z0-9]+)*)\b/gi,
  )) {
    if (!definidas.has(achado[1])) definidas.set(achado[1], folha);
  }
}

/** Sítios cuja crase + interpolação poderiam montar `classe`. */
function sitios(classe) {
  const partes = classe.split("-");
  const encontrados = [];
  for (let corte = 1; corte < partes.length; corte += 1) {
    const prefixo = `${partes.slice(0, corte).join("-")}-`;
    const padrao = new RegExp(
      "`[^`\\n]*" + prefixo.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&") + "\\$\\{",
    );
    for (const [caminho, texto] of fontes) {
      for (const [numero, linha] of texto.split("\n").entries()) {
        if (padrao.test(linha)) {
          encontrados.push(
            `${relative(raizRepo, caminho)}:${numero + 1}  ${linha.trim().slice(0, 100)}`,
          );
        }
      }
    }
    if (encontrados.length > 0) break;
  }
  return encontrados;
}

let semNome = 0;
let semSitio = 0;
for (const [classe, folha] of definidas) {
  if (tudo.includes(classe)) continue;
  semNome += 1;
  const achados = sitios(classe);
  if (achados.length === 0) {
    semSitio += 1;
    console.log(`SEM SITIO  ${classe}  (${relative(raizRepo, folha)})`);
    continue;
  }
  console.log(`LER        ${classe}  (${relative(raizRepo, folha)})`);
  for (const linha of achados.slice(0, 4)) console.log(`             ${linha}`);
}
console.log(
  `\n${definidas.size} classes nas folhas · ${semNome} sem ocorrencia por nome · ${semSitio} sem nenhum sitio que as monte`,
);
console.log(
  "SEM SITIO nao e veredito de morte: confirme que a classe nao chega por dado do servidor, por CSS de terceiro ou por HTML fora de apps/web/src.",
);
