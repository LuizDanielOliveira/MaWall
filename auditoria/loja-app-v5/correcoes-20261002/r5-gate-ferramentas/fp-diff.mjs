import { readFileSync, readdirSync } from "node:fs";
const src = readFileSync("apps/web/src/lib/storefront-phone-lines.contract.test.mjs", "utf8");
const sel = eval(src.match(/const MEASURED_SELECTORS = (\[[\s\S]*?\]);/)[1]);
const tok = eval(src.match(/const MEASURED_TOKENS = (\[[\s\S]*?\]);/)[1]);
function styleRules(source){const text=source.replace(/\/\*[\s\S]*?\*\//g,"");const rules=[];const preludes=[];let buffer="";for(const c of text){if(c==="{"){preludes.push(buffer.trim().replace(/\s+/g," "));buffer="";}else if(c==="}"){const p=preludes.pop();if(p&&!p.startsWith("@")&&buffer.trim())rules.push({at:preludes.filter(e=>e.startsWith("@")).join(" "),selector:p,body:buffer.trim().replace(/\s+/g," ").replace(/\s*([:;,])\s*/g,"$1")});buffer="";}else buffer+=c;}return rules;}
function lines(dir){const out=[];for(const name of readdirSync(dir).filter(f=>f.endsWith(".css")).sort()){const s=readFileSync(dir+"/"+name,"utf8");for(const r of styleRules(s))if(sel.some(x=>r.selector.includes(x)))out.push(`${name}|${r.at}|${r.selector}|${r.body}`);for(const t of tok)for(const m of s.matchAll(new RegExp(`${t}:\s*([^;]+);`,"g")))out.push(`${name}|token|${t}|${m[1].replace(/\s+/g," ").trim()}`);}return out;}
const a=lines(process.argv[2]), b=lines(process.argv[3]);
const sa=new Set(a), sb=new Set(b);
console.log("removed:", a.filter(x=>!sb.has(x)));
console.log("added:", b.filter(x=>!sa.has(x)));
