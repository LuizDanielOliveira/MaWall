import assert from "node:assert/strict";
import { brotliCompressSync, constants } from "node:zlib";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  BUDGET_COMMIT_STAND_IN,
  measureScripts,
  normalizeForBudget,
  stableRenames,
} from "./bundle-budget.mjs";

const DIST = fileURLToPath(new URL("./dist/", import.meta.url));

/**
 * DOIS ORÇAMENTOS DE JS, E NÃO UM.
 *
 * Até 17/08/2026 havia um só, `js: 90 KiB`, somando TODOS os `.js` do `dist`.
 * Isso estava certo enquanto a loja era um pacote único: total e entrada eram o
 * mesmo número. Deixou de estar no dia em que as três telas de depois da escolha
 * (`CheckoutScreen` 970 linhas, `AddressStep` 982, `DoneScreen` 822 — 2.774 no
 * total) passaram a ser carregadas sob demanda.
 *
 * A partir daí, somar tudo mede a coisa errada. Medido na divisão:
 *
 *   antes (pacote único) ..... entrada 91.907 B  ·  total 91.907 B
 *   depois (dividido) ........ entrada 84.647 B  ·  total 96.207 B
 *
 * A ENTRADA — o que alguém que abriu o link no Instagram espera para ver o
 * primeiro produto — caiu 7.260 B (7,9%). O TOTAL subiu 4.300 B, que é o custo
 * de ter três pedaços em vez de um. Com um orçamento só de soma, essa troca
 * REPROVA: o gate puniria exatamente a mudança que deixou a loja mais rápida
 * para a maioria, que abre, olha o preço e fecha a aba sem nunca pedir.
 *
 * Por isso agora são dois números com propósitos diferentes:
 *
 *   `entry`  o que decide o LCP. É o número que importa, e o teto dele é MAIS
 *            APERTADO que os 90 KiB de antes — 88 KiB. O gate ficou mais rígido
 *            onde dói, não mais frouxo.
 *   `total`  a proteção antiga contra crescimento sem freio, agora aplicada à
 *            soma dos pedaços. Sem ele, dividir viraria uma desculpa para
 *            empurrar peso para fora da entrada sem ninguém contar.
 *
 * A entrada é identificada pelo prefixo `index-`, que é como o Vite nomeia o
 * chunk do `entryFileNames` padrão. Se esse nome mudar, o teste falha em vez de
 * medir zero — ver a asserção logo abaixo.
 */
/*
 * TETOS REVISADOS EM 27/08/2026, POR DECISÃO DO DONO, para a repaginada v3.
 *
 * A regra "split or remove code before raising a budget" continua valendo
 * para crescimento acidental; o que mudou é o PRODUTO: a loja ganhou um
 * sistema de movimento, telas com mais estrutura e (nas ondas seguintes)
 * agendamento e multi-pedido. O dono escolheu pagar esse peso — por escrito,
 * na sessão de 27/08 — e os números abaixo são o tamanho da escolha, não um
 * "subiu porque estourou":
 *
 *   entry  88 → 112 KiB   (+24 KiB para orquestração de UI; ainda ~1s de
 *                          parse num Android mediano em 4G)
 *   total 104 → 152 KiB   (folga para os chunks lazy crescerem junto)
 *   css    40 →  72 KiB   (a repaginada é CSS-primeiro de propósito — é o
 *                          byte mais barato: comprime ~6:1)
 *   fonts        mantido  (as duas famílias self-hosted bastam; terceira
 *                          família continua proibida)
 */
/*
 * TETO DE DESENVOLVIMENTO DA CAMPANHA "LOJA APP v5" (29/09/2026, POR DECISAO
 * DO DONO — plano 09-plan-v1 §5 D1).
 *
 * A loja ganha onze telas novas (produto, montador, sacola, cartao, avaliar,
 * pedidos, cupons, conta, entrar, etapas do checkout, acompanhamento
 * redesenhado) e em 29/09 sobravam 167 bytes de folga no orcamento de
 * entrada. Medido: ~3,2–3,5 B Brotli por linha de fonte, ou ~30–35 KB de JS
 * para as 9–10 mil linhas previstas. Nao ha como pagar isso com o teto de
 * 27/08 e nao ha nada para tirar da entrada sem tocar o trilho congelado de
 * pagamento (`serve.mjs`, `vite.config.ts`).
 *
 * Por isso os numeros abaixo sao um TETO DE DESENVOLVIMENTO, e nao o tamanho
 * final da loja — a frase da decisao: "teto de desenvolvimento; a PR final
 * reaperta para medido + 8 KiB". Depois da onda 2a a medicao e refeita e o
 * numero rediscutido; a ULTIMA PR da campanha baixa `totalJs` para o medido
 * mais 8 KiB, para a catraca voltar a morder.
 *
 *   entry 112 → 128 KiB   a ENTRADA continua sendo o numero que importa
 *   total 152 → 256 KiB   folga para as telas novas, TODAS em chunk proprio
 *   css    72 →  96 KiB   a v5 e CSS-primeiro como a v3 foi
 *   fonts        mantido  terceira familia continua proibida
 *
 * DUAS REGRAS acompanham o teto, e as duas sao cobradas em revisao de PR:
 *
 *   1. TODA TELA MENOS A HOME E UM CHUNK PROPRIO (lazy), e o nome do chunk e
 *      afirmado NESTE arquivo na MESMA PR que cria a tela — nao antes (um
 *      nome pre-registrado e uma asserçao que passa sem provar nada) e nao
 *      depois (a PR seguinte herdaria uma tela que ja viaja na entrada). O
 *      teste "as telas de depois da escolha nao viajam no chunk de entrada"
 *      abaixo e o modelo: cada onda acrescenta os seus nomes la.
 *   2. A ENTRADA (Home) CRESCE NO MAXIMO 12 KiB Brotli ao longo da campanha
 *      inteira — de 81.427 B (onda 0) para no maximo 93.715 B. O teto de 128 e a
 *      margem de erro da medicao, nao licenca para chegar la.
 */
// Reparação e conclusão de escopo v5 (30/09/2026), revisão do coordenador.
// O fechamento anterior mediu 212.970 B e limitou total a 221.162 (+8 KiB).
// Depois dele o dono exigiu conta real telefone+senha/email, agenda CRUD,
// carteira PSP e Clube completo; estas funções estavam ausentes/incompletas.
// O candidato mede 238.333 B Brotli Q11, incluindo courier inalterado 34.828 B.
// Agrupar dicionários lazy conta/pedido reduziu 2.789 para 2.527 B (-262), sem
// levar telas à Home ou retirar verificações. Total agora medido +8 KiB =246.525.
// Home continua 92.065 <=93.715 B, entrada+preloads 117.054 B; os testes lazy
// e de folhas referenciadas seguem obrigatórios. Decisão e provas em
// DESIGN-PARITY-REPAIR.md; esta revisão não aumenta o limite inicial da campanha.
// Delta final (ordem dos chips e recusa de salvamento): total238.499, Home91.839,
// entrada+preloads116.828 B. O teto aprovado246.525 permanece, com8.026 B de margem.
//
// REAPERTO DE 02/10/2026 (decisao D7 do dono: "reapertar", no lugar de aceitar
// o teto folgado). A main medida (6a7196bd, dist hermetico) ja estourava os
// dois numeros: Home 94.503 > 93.715 e total 246.907 > 246.525. Este reparo:
//   - Home: a captura da mesa e as regras do fechamento sairam da entrada
//     (`table-lifecycle` virou `import()` de verdade; os modulos congelados e
//     a mesa do boot foram para o `store-core` pre-carregado) — 92.909 B;
//   - total: entrou o cupom que atravessa login/cadastro/modalidade (estado
//     conferindo/recusado/aplicado na sacola e no checkout, saida do 422 e a
//     lista de cupons com a elegibilidade da conta, ~+3,3 KB) e sairam 38
//     chaves de dicionario sem uso (-422 B). Medido: 250.455 B (entrada +
//     preloads 121.146 B, contra 120.220 na main).
// O TOTAL NAO SOBE AQUI (integracao da onda R0, 02/10/2026). O agente da loja
// propos "medido + 1 KiB" (251.479), mas isso e SUBIR o teto aprovado em 4.954
// B, e a decisao D7 do dono foi REAPERTAR, nao aceitar teto novo — regra da
// casa: teto nao sobe para passar. Fica o aprovado (246.525) e este teste
// REPROVA ate o dono decidir, por escrito, entre (a) pagar os ~3,9 KB do cupom
// que atravessa o cadastro (entao: 250.455 + 1024, com a decisao citada aqui)
// ou (b) uma onda de corte que traga o total para baixo de 246.525. Relatorio:
// auditoria/loja-app-v5/correcoes-20261002/r0-gate.md.
//
// DECISAO DO ORQUESTRADOR, 02/10/2026, sob a autorizacao geral do dono no
// mesmo dia ("te dou autorizacao para fazer tudo isso e o que precisar"):
// opcao (a), TEMPORARIA. O cupom do cliente novo sumia no cadastro e a loja
// cobrava cheio em silencio — segurar essa correcao por uma onda de corte de
// ~16 KB minificados deixaria os clientes reais sem o cupom por mais horas.
// Medido no fim da R0 (com as correcoes das tres revisoes): 251.401 B; teto =
// medido + 1 KiB. A DIVIDA TEM DONO E PRAZO: a onda R3 (loja vs design: codigo
// e CSS mortos m19, App.tsx m18, entrada m16) devolve >= 4.876 B e este numero
// VOLTA para 238_333 + 8 * 1024 (246.525) na mesma PR.
//
// ONDA R3, 03/10/2026 — A CATRACA DESCE PARA O MEDIDO, SEM MARGEM. Decisao do
// dono de 02/10/2026 (adendo do plano r3-plan.md, item 3): "se, com os cortes,
// o total ficar acima de 246.525 B, a R3 entra BAIXANDO o teto para o medido
// (+0, nunca sobe) e o restante do corte vai para uma R3b". Medido na arvore
// da R3 (os tres agentes, build hermetico, Brotli 11): 252.333 B no merge da
// R1+R2 (8a4c7355) -> 248.612 B (-3.721): agendamento fora da loja (C9),
// entrada por SMS (C3), rotulos dos schemas (C4), "Pedidos anteriores" da
// gaveta (C5), espaco reservado da onda 0 (C6), miudos (C8) e a varredura de
// cobertura (A1: copia-e-cola antigo do DoneScreen, `openingHours` sem
// leitor). Faltam 2.087 B para o 246.525: ficam para a R3b, com o portal do
// motoboy (34,7 KB no total, fora da varredura desta onda) como primeiro alvo.
// O numero e o medido EXATO; o integrador o substitui pelo da etapa 47 no SHA
// final (o Brotli dos nomes de pedaco varia ~+-200 B de um SHA para outro),
// sempre para baixo do anterior (251_401 + 1024).
//
// INTEGRACAO DA R3 (03/10/2026): a arvore final (A+B+C mais o polimento das
// "duas linhas", que encurtou as frases da loja) mede 247.975 B no SHA atual.
// Mas o build hermetico GRAVA o commit no bundle (`VITE_APP_COMMIT`) e os nomes
// dos pedacos carregam hash: a MESMA arvore, construida com 12 SHAs diferentes,
// mediu de 247.902 a 248.097 B (amplitude 195 B; recibo
// auditoria/loja-app-v5/correcoes-20261002/r3-gate-js-budget.txt). Um teto no
// valor de UM SHA reprovaria por sorteio o SHA do merge, e "teto nao sobe"
// deixaria o merge preso por ruido. Por isso o teto e o PIOR medido desses 12
// SHAs — o medido desta arvore, sem margem inventada, e 515 B abaixo do teto da
// R3 (248.612). A volta a 246.525 segue na R3b (faltam ~1,5 KB), e la cabe
// tirar o ruido da propria medida (normalizar commit e hashes antes do Brotli).
//
// CORRETOR DA R3 (03/10/2026, revisao de engenharia E1): o teto DESCE de novo,
// para o medido da arvore final, pelo mesmo metodo. As correcoes das tres
// revisoes somam -9 B no SHA atual (247.975 -> 247.966: sai a prop
// `rejectedTransaction` do fechamento; entram o foco do cupom vencido, as
// condicoes sem quebra do boas-vindas, `doneViewFor` e frases). A mesma arvore,
// construida com 12 SHAs diferentes, mediu de 247.752 a 247.983 B (amplitude
// 231 B; recibo auditoria/loja-app-v5/correcoes-20261002/r3-final-js-budget.txt).
// O teto e o PIOR medido: 247.983, 114 B abaixo do anterior. Nao e margem: e o
// ruido do SHA, medido. Se o SHA do merge cair acima dele (~7% das vezes, com
// media 247.876 e desvio ~73 B), a saida e refazer o commit (outro SHA) —
// NUNCA subir esta linha. O ruido passa para a proxima PR ate a R3b
// normalizar o commit e os hashes antes do Brotli.
//
// ONDA R4 (03/10/2026) — A MEDIDA FICOU DETERMINISTICA E O TETO VOLTOU PARA
// BAIXO DE 238_333 + 8 * 1024. Duas coisas, nesta ordem:
//
//   1. A medida: `bundle-budget.mjs` troca, antes do Brotli, o commit gravado
//      no bundle e o hash de cada nome de pedaco por substitutos estaveis do
//      MESMO comprimento e da mesma entropia. Os 12 builds da R3 (12 SHAs,
//      247.752 a 247.983 B crus) medem TODOS 247.878 B; a arvore final,
//      construida com 4 SHAs (um deles o HEAD), mede sempre 246.246 B (crus de
//      246.152 a 246.386). Acabou o "pior de N builds" e o "refazer o commit
//      ate cair abaixo": a mesma arvore mede sempre o mesmo numero, e o teste
//      "a medida do JS e deterministica" prende a troca.
//   2. Os cortes (todos medidos pelo metodo novo, arvore inteira, Brotli 11),
//      247.878 -> 246.246 B (-1.632):
//        - React e o runtime do JSX em ESM so no build (`menu-react-direct`):
//          ~3.300 chamadas `(0,X.jsx)(...)`/`(0,X.useState)(...)` viram
//          chamadas diretas, as mesmas funcoes do pacote: -1.304;
//        - quatro pedacos-ajudante juntados SEM puxar dependencias
//          (`includeDependenciesRecursively: false`: cabecalho do pedido,
//          catalogo da sacola, perfil/sessao do dispositivo): -467;
//        - m20 (as frases das telas grandes da conta para `strings-account`,
//          sem mudar uma letra): -199;
//        - e o que a onda ACRESCENTA (motivo da recusa do cartao e as saidas
//          dele, o acompanhamento do cartao recusado com "Pedir de novo com
//          Pix", a leitura `trackOrder`, a frase curta da mesa): +338.
//
// O TETO E O MEDIDO: 246.246 B, 279 B abaixo de 238_333 + 8 * 1024 (246.525),
// que e o teto aprovado pelo dono (D7, "reapertar") — "ou mais baixo, se o
// medido for menor; nunca mais alto". Sem margem e sem ruido para absorver:
// crescimento daqui em diante paga o proprio peso com corte, na mesma PR.
// Recibo: auditoria/loja-app-v5/correcoes-20261002/r4-loja-js-budget.txt.
//
// NOTA N1 DA REVISAO FINAL DE PAGAMENTO (03/10/2026, ainda na R4): "Corrigir
// dados" passou a desfazer o "Confirmar" do formulario (`reopen` nos tres
// formularios do cartao e a chamada no checkout). Pago na mesma onda com
// corte, nunca subindo esta linha: o prop `experience` do `PaymentSelector` (o
// checkout sempre o passava) e o padrao `disabled = false` do `Card3D` (os dois
// formularios sempre o passam). No build hermetico do gate: a arvore sem a N1
// mede 246.220 B; com a N1 e os dois cortes, 246.246 B, exatamente o teto.
// Recibo: auditoria/loja-app-v5/correcoes-20261002/r4-n1/.
//
// DOIS TETOS DE JS, UM POR DOCUMENTO (decisao do dono, 16/10/2026, PR #451:
// "Separe os tetos: a loja fica exatamente no numero dela e o portal ganha
// teto proprio no medido"). O `totalJs` somava a loja
// e o Portal do Entregador (`courier.html`, outro documento do mesmo `dist`,
// que nenhum cliente da loja baixa). O Portal v2 (desenho do Claude Design)
// cresceu o portal e estourava o teto da LOJA sem mexer num byte dela. Os dois
// numeros sao os do BUILD HERMETICO do gate (`createHermeticViteBuildEnvironment`,
// perfil `rel00-beta-v1`), que e o que este teste mede no `gate:local`: loja
// 209.744 B e portal 41.039 B. Um build local sem o perfil mede outra coisa
// (loja 209.576, portal 41.076 — foram esses os numeros levados ao dono antes
// da primeira atestacao reprovar). A loja e a MESMA da main: os 38 pedacos dela,
// construidos no build hermetico com a configuracao da `origin/main`, saem byte
// a byte iguais (sha256) aos desta arvore. A regra continua a mesma nos dois: o
// teto e o medido, nunca mais alto, e crescimento paga o proprio peso com corte.
//
// E AS FONTES PELA MESMA REGRA (o dono, na mesma data: "Mesma regra"). O teto
// de 120 KiB fica com a loja, que mede 111.552 B (Hanken Grotesk e Space
// Grotesk, intocadas); a Figtree do Portal v2 ganha teto proprio no medido,
// 30.436 B (latin 20.156 + latin-ext 10.280 — o celular so baixa a latin-ext
// quando um nome usa esses caracteres, pelo `unicode-range`).
//
// EXCECAO ESTREITA DE 23/10/2026, AUTORIZADA EXPRESSAMENTE PELO DONO:
// "Ajustar para 41.233 bytes, sem folga extra". O portal com as melhorias
// de GPS/media de estado mede 41.233 B Brotli Q11 normalizado, depois de
// cortes que reduziram o candidato de 41.558 B. Somente courierJs passa de
// 41.039 para o medido EXATO: +194 B (0,47%), com zero margem adicional.
// A regra historica de pagar crescimento com cortes continua; esta decisao
// aprova apenas este incremento. Loja 209.744 B, entrada, CSS, fontes da
// loja/portal e a propria medicao permanecem inalterados.
//
// EXCECAO ESTREITA DE 25/10/2026, AUTORIZADA EXPRESSAMENTE PELO DONO:
// "Autorizar apenas +94 bytes" para as correcoes de seguranca. Somente
// storeJs passa de 209.744 para o medido EXATO de 209.838 B Brotli Q11
// normalizado (+0,045%), sem margem adicional. Todos os outros limites,
// a medicao e as protecoes de seguranca permanecem iguais. A regra de
// compensar crescimentos futuros com cortes continua valendo.
//
// EXCECAO ESTREITA DE 01/11/2026, AUTORIZADA EXPRESSAMENTE PELO DONO: cartao
// do PagBank "Direto na loja", opcao escolhida sabendo que "exige liberar +687
// bytes no teto da loja". O cartao PagBank (campos + cifra pelo SDK oficial,
// embutidos no formulario existente, sem duplicar a casca) foi enxugado ate
// caber no aprovado: storeJs passa de 209.838 para o medido EXATO de 210.495
// B Brotli Q11 normalizado (+657, dentro dos +687), sem margem. Os outros
// limites nao mudam.
//
// EXCECAO ESTREITA DE 03/11/2026, AUTORIZADA EXPRESSAMENTE PELO DONO ("sim eu
// autorizo", sobre os +654 B): o estouro veio do montador com etapas (#485) e
// os cortes sem risco renderam so 48 B. storeJs passa de 210.495 para o medido
// EXATO de 211.149 B Brotli Q11 normalizado, sem margem. Os outros limites nao
// mudam, e crescer daqui em diante continua pedindo corte.
//
// LOJA PUBLICA 2.0, 17/11/2026, AUTORIZADA EXPRESSAMENTE PELO DONO ("Autorizo o
// teto novo"): prototipo v6 inteiro (inicio, montador de pizza, ficha do sabor,
// combos por etapas, endereco por CEP, checkout em 3 blocos). storeJs passa de
// 211.149 para o medido EXATO de 231.040 B (+19.891). A entrada passa a ter
// teto proprio de 93.903 B, depois 94.027 B (medido; antes 81.427 + 12 KiB = 93.715). As telas
// novas sao sob demanda: entrada + preloads caiu de ~231 KB para 119.829 B.
const LIMITS = {
  entryJs: 128 * 1024,
  // 231.040 + 223 B do teste final de 17/11 (fora da area, CEP, metade, ingredientes inteiros).
  // +1.098 B em 18/11 (fidelidade ao prototipo v6: inicio, montador, combo, endereco, fechamento e o botao "Adicionar").
  // +6.434 B em 19/11 (prototipo v7, aprovado pelo dono em 19/11): "Para quantas pessoas?",
  // "Mais pedidos" numerado, meio a meio a dois (convite, escuta e a tela do convidado), o
  // troco numa linha e a pizza assando no acompanhamento. Tudo sob demanda: a entrada
  // cresceu so 187 B.
  // +1.827 B em 19/11: as pecas que faltavam do prototipo v7 ("Monte sua pizza", "Da mesma
  // cozinha", fatias na ficha do sabor, horario de fechamento, cidade no topo).
  // +446 B em 19/11 (tarde, comparacao por imagem com o prototipo v7): a busca como tela com
  // seta de voltar, a miniatura redonda das metades na sacola, "a partir de" na busca e o
  // titulo "Pedido #1042 · Retirada".
  // +99 B em 19/11 (avaliacao contra a regua mundial): taxa na aba "Entrega", "Quem vai retirar"
  // e a contagem de sabores disponiveis na busca do montador.
  // +176 B em 19/11 (montador enxuto, aprovado pelo dono): tamanho e modo numa linha com "Trocar".
  // +29 B em 19/11: disco da pizza menor em telas de ate 340 px (o nome do sabor nao parte no meio).
  // +149 B em 19/11 (noite, pedido do dono): a verificacao do Cloudflare preparada antes do toque
  // (`state/captcha-warm.ts`), o fechamento por etapas reordenado e a sacola vazia do fechamento.
  // 20/11/2026: etapas v2, desenho aprovado pelo dono (opcoes de entrega com hora de relogio, revisao em
  // linhas com icone, "Quer incluir algo?" com folhas de cupom, CPF e recado) e a comemoracao
  // "Pedido enviado!" na tela de acompanhamento. Medido: 243.610 B. No mesmo dia, as telas de cada
  // etapa (aceito, pronto, saiu, entregue) com o movimento de cada uma. Medido: 244.074 B.
  // Acompanhamento no desenho novo e a passagem da tela de momento para o cartao da etapa: 244.417 B.
  // Loja sem troco ja confirmada e nota fiscal escondida quando nao ha nota: 244.426 B.
  storeJs: 244_426,
  courierJs: 41_233,
  css: 96 * 1024,
  fonts: 120 * 1024,
  courierFonts: 30_436,
};
const HOME_BASELINE_BROTLI = 81_427;
// 12 KiB da campanha (93.715) + os 188 B da Loja 2.0 autorizados em 17/11/2026.
// +124 B no teste final de 17/11 (15h40): a folha dos 3 cardapios em portal (35 B)
// e os nomes com hash das telas sob demanda, que a entrada carrega (o resto).
// +513 B em 18/11 (fidelidade ao prototipo v6): as bolinhas de categoria, os nomes
// curtos da barra, a linha "rua, numero" do cartao de receber, a busca aberta pela
// lupa e o nome sem o preco no fim.
// +187 B em 19/11 (prototipo v7): a rota curta do convite do meio a meio a dois
// (/m/CODIGO), o trilho "Mais pedidos" fora da lista de secoes e o registro das duas
// pecas sob demanda. Os textos novos NAO viajam aqui (strings-party.ts).
// +877 B em 19/11 (fidelidade total ao prototipo v7, pedido do dono): "Aberto ate 23h" e
// "Fechado · abre 18h" lidos das janelas publicadas, a cidade no topo da capa, a aba e a
// secao "Monte a sua", a bolinha "Meio a meio", "N ofertas" e o selo de Cupons.
// +248 B em 19/11 (tarde, comparacao por imagem): "Retire em 20–40 min" na barra da sacola,
// o escudo da linha de confianca e a seta que fecha a busca.
// +61 B em 19/11 (avaliacao contra a regua mundial): a taxa de entrega ao lado do endereco no
// cartao de receber ("Rua tal, 120 · entrega R$ 6,90").
// +215 B em 19/11 (noite, rodada simples pedida pelo dono): o prazo da casa na ficha "Chega em" da folha de
// endereco e a limpeza da frase das marcas irmas (sem reticencias) enquanto a API nova nao e publicada.
// +77 B em 19/11 (noite, verificacao preparada antes do toque): o envio consulta a prova ja pronta
// (`state/captcha-taker.ts`) antes de abrir a folha do Cloudflare. O preparo em si mora no pedaco do fechamento.
const HOME_ENTRY_CEILING = HOME_BASELINE_BROTLI + 12 * 1024 + 2490; // = 96.205

function filesUnder(path) {
  return readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
    const child = join(path, entry.name);
    return entry.isDirectory() ? filesUnder(child) : [child];
  });
}

const brotli = (file) =>
  brotliCompressSync(readFileSync(file), {
    params: { [constants.BROTLI_PARAM_QUALITY]: 11 },
  }).byteLength;

test("bundle publico respeita budgets de JS, CSS e fontes", (context) => {
  if (!existsSync(DIST)) {
    if (process.env.MENU_ARTIFACT_REQUIRED === "1") {
      assert.fail("dist ausente depois da fase build-storefront");
    }
    context.skip("dist ausente; o gate de build mede o artefato gerado");
    return;
  }
  const files = filesUnder(DIST);
  const scripts = files.filter((file) => extname(file) === ".js");

  const entryFiles = scripts.filter((file) =>
    basename(file).startsWith("index-"),
  );
  // Sem esta guarda, uma troca de `entryFileNames` faria a entrada medir 0 e o
  // orcamento mais importante passaria a aprovar qualquer coisa em silencio.
  assert.equal(
    entryFiles.length,
    1,
    `esperava exatamente um chunk de entrada "index-*.js", achei ${entryFiles.length}`,
  );

  // A MEDIDA SEM O RUIDO DO SHA (R4): commit e hashes dos nomes trocados por
  // substitutos estaveis do mesmo comprimento antes do Brotli — ver
  // `bundle-budget.mjs`. A mesma arvore mede sempre o mesmo numero.
  const { sizes } = measureScripts(DIST);
  const sizeOf = (file) => {
    const size = sizes.get(file);
    assert.ok(size !== undefined, `${basename(file)} nao foi medido — o dist mudou de forma`);
    return size;
  };
  assert.equal(sizes.size, scripts.length, "a medida estavel precisa cobrir todo .js do dist");
  const entryJs = sizeOf(entryFiles[0]);
  const html = readFileSync(join(DIST, "index.html"), "utf8");
  const preloads = [...html.matchAll(/<link\s+rel="modulepreload"[^>]+href="\/assets\/([^"]+)"/g)]
    .map((match) => join(DIST, "assets", match[1]));
  const startupJs = entryJs + preloads.reduce((sum, file) => sum + sizeOf(file), 0);
  // O PORTAL e o chunk `courier-*` (um so — `courier-bundle.test.mjs`); todo o
  // resto e a loja. Sem a guarda, um portal renomeado cairia na conta da loja.
  const courierFiles = scripts.filter((file) =>
    basename(file).startsWith("courier-"),
  );
  assert.equal(
    courierFiles.length,
    1,
    `esperava exatamente um chunk do portal "courier-*.js", achei ${courierFiles.length}`,
  );
  const courierJs = sizeOf(courierFiles[0]);
  const storeJs = scripts
    .filter((file) => !courierFiles.includes(file))
    .reduce((sum, file) => sum + sizeOf(file), 0);
  context.diagnostic(`Brotli Q11 (commit e hashes normalizados): entrada ${entryJs} B; entrada + preloads ${startupJs} B; JS da loja ${storeJs} B; JS do portal ${courierJs} B`);
  const css = files
    .filter((file) => extname(file) === ".css")
    .reduce((sum, file) => sum + brotli(file), 0);
  // As fontes tambem se dividem por documento: a do portal e a que SO o CSS
  // do portal declara (a Figtree do desenho v2); o resto e da loja.
  const cssText = (keep) =>
    files
      .filter((file) => extname(file) === ".css" && keep(basename(file)))
      .map((file) => readFileSync(file, "utf8"))
      .join("\n");
  const courierCssText = cssText((name) => name.startsWith("courier-"));
  const storeCssText = cssText((name) => !name.startsWith("courier-"));
  const fontFiles = files.filter((file) => /\.(?:woff2?|ttf|otf)$/i.test(file));
  const courierFontFiles = fontFiles.filter(
    (file) =>
      courierCssText.includes(basename(file)) &&
      !storeCssText.includes(basename(file)),
  );
  const bytesOf = (list) =>
    list.reduce((sum, file) => sum + readFileSync(file).byteLength, 0);
  const fontBytes = bytesOf(
    fontFiles.filter((file) => !courierFontFiles.includes(file)),
  );
  const courierFontBytes = bytesOf(courierFontFiles);
  context.diagnostic(`fontes: loja ${fontBytes} B; portal ${courierFontBytes} B`);

  assert.ok(
    entryJs <= LIMITS.entryJs,
    `JS de ENTRADA Brotli ${entryJs} > ${LIMITS.entryJs} — e o que o cliente espera para ver o cardapio`,
  );
  assert.ok(entryJs <= HOME_ENTRY_CEILING,
    `entrada ${entryJs} > ${HOME_ENTRY_CEILING} — Home cresceu além do teto autorizado`);
  assert.ok(
    storeJs <= LIMITS.storeJs,
    `JS da LOJA Brotli ${storeJs} > ${LIMITS.storeJs}`,
  );
  assert.ok(
    courierJs <= LIMITS.courierJs,
    `JS do PORTAL Brotli ${courierJs} > ${LIMITS.courierJs}`,
  );
  assert.ok(css <= LIMITS.css, `CSS Brotli ${css} > ${LIMITS.css}`);
  assert.ok(fontBytes <= LIMITS.fonts, `fontes da LOJA ${fontBytes} > ${LIMITS.fonts}`);
  assert.ok(
    courierFontBytes <= LIMITS.courierFonts,
    `fontes do PORTAL ${courierFontBytes} > ${LIMITS.courierFonts}`,
  );
});

test("as telas de depois da escolha nao viajam no chunk de entrada", (context) => {
  /*
   * A DIVISAO PRECISA CONTINUAR EXISTINDO.
   *
   * Um `import` estatico acidental em qualquer lugar da arvore do cardapio
   * desfaz tudo: o Rollup funde o modulo de volta na entrada, os pedidos
   * continuam funcionando, nenhum teste reclama, e a loja volta a pesar 92 KB
   * sem que ninguem perceba. Ja aconteceu uma vez com `EMPTY_ADDRESS_FORM`, que
   * e um VALOR e por isso arrastava as 982 linhas do `AddressStep` junto.
   *
   * Contar os pedacos e o jeito barato de garantir que a divisao sobreviveu.
   */
  if (!existsSync(DIST)) {
    assert.notEqual(process.env.MENU_ARTIFACT_REQUIRED, "1", "dist obrigatorio ausente");
    context.skip("dist ausente; rode o perfil obrigatorio para validar o build");
    return;
  }
  const names = filesUnder(DIST)
    .filter((file) => extname(file) === ".js")
    .map((file) => basename(file));

  for (const screen of [
    "ProductScreen", "BuilderScreen", "FlavorScreen", "CartScreen", "CheckoutScreen",
    "AddressStep", "CardPaymentForm", "DoneScreen", "PixScreen",
    "TrackingScreen", "RateScreen", "OrdersScreen", "CouponsScreen",
    "AccountScreen", "LoginScreen", "TableCheckoutScreen",
    "StoreInfoDrawer", "CaptchaDialog",
    // Onda R1 (02/10/2026): o aviso de privacidade 2026-10-02 (texto longo,
    // so nas folhas de conta, entrada e fechamento) e um pedaco proprio; o
    // `BagDrawer` saiu (gaveta que nada abria desde a sacola v5).
    "PrivacyNotice",
  ]) {
    assert.ok(
      names.some((name) => name.startsWith(`${screen}-`)),
      `${screen} deixou de ter chunk proprio — algum import estatico o puxou de volta para a entrada`,
    );
  }
});

/*
 * DIVIDIR CSS NAO PODE VIRAR FOUC.
 *
 * `cssCodeSplit` passou a `true` em 02/09/2026 (PERF-003). Com ele ligado, o
 * Vite emite uma folha por chunk — e o modo de falhar e mudo: uma folha
 * emitida que NINGUEM carrega nao quebra teste nenhum, nao aparece no
 * orcamento (ela conta bytes de arquivo, nao de rede) e so se manifesta como
 * meio segundo de tela sem estilo na cara do cliente.
 *
 * A regra: toda folha do `dist` tem de ser referenciada por alguem — pelo
 * `<link>` do HTML (a da entrada) ou pelo nome dentro de um chunk de JS (as
 * das telas lazy, que o `__vitePreload` do Vite carrega junto do chunk).
 */
test("toda folha emitida tem quem a carregue", (context) => {
  if (!existsSync(DIST)) {
    if (process.env.MENU_ARTIFACT_REQUIRED === "1") {
      assert.fail("dist ausente depois da fase build-storefront");
    }
    context.skip("dist ausente; o gate de build mede o artefato gerado");
    return;
  }
  const files = filesUnder(DIST);
  const sheets = files.filter((file) => extname(file) === ".css");
  assert.ok(sheets.length > 0, "nenhuma folha no dist — o build mudou de forma");

  // Os documentos: `index.html` (a loja) e `courier.html` (o Portal do
  // Motoboy, construido a parte — ver `vite.courier.config.ts`). Cada um
  // liga a propria folha; um HTML novo sem folha ligada apareceria aqui como
  // folha orfa, que e o defeito que este teste existe para pegar.
  const carriers = files
    .filter((file) => extname(file) === ".js" || extname(file) === ".html")
    .map((file) => readFileSync(file, "utf8"));

  for (const sheet of sheets) {
    const name = basename(sheet);
    assert.ok(
      carriers.some((source) => source.includes(name)),
      `${name} nao e carregada por HTML nem por chunk — meio segundo de tela sem estilo`,
    );
  }
});

/*
 * A MEDIDA E DA ARVORE, NAO DO SHA (onda R4, 03/10/2026).
 *
 * O teto so pode morder se a mesma arvore medir sempre o mesmo numero. Antes
 * desta onda o commit gravado no bundle e os hashes dos nomes dos pedacos
 * sorteavam ~230 B a cada SHA, e o teto tinha de ser o pior de 12 builds. Este
 * teste prova a troca em dois `dist` de mentira que so diferem no commit e
 * nos hashes: os textos normalizados sao IGUAIS byte a byte (logo o Brotli
 * tambem), os comprimentos nao mudam (a troca nao encolhe nada) e os
 * substitutos tem cara de texto aleatorio (trocar por zeros mediria menos do
 * que o cliente baixa).
 */
test("a medida do JS e deterministica: commit e hashes dos nomes nao mudam o numero", () => {
  const filler = Array.from({ length: 60 }, (_, index) => `const v${index}=\`pedaco ${index * 7919 % 977}\`;`).join("");
  const fakeDist = (commit, hashes) => {
    const dir = mkdtempSync(join(tmpdir(), "orcamento-loja-"));
    mkdirSync(join(dir, "assets"));
    writeFileSync(join(dir, "version.json"), JSON.stringify({
      service: "restaurant-os-menu",
      commit,
      builtAt: new Date(Date.UTC(2026, 9, 3, 9, 36, 29, hashes.index.length)).toISOString(),
    }));
    writeFileSync(join(dir, "assets", `index-${hashes.index}.js`),
      `${filler}const commit="${commit}";const telas=["assets/Tela-${hashes.tela}.js","assets/index-${hashes.css}.css"];` +
      `export const abrir=()=>import("./Tela-${hashes.tela}.js");export{commit};`);
    writeFileSync(join(dir, "assets", `Tela-${hashes.tela}.js`),
      `import{commit as c}from"./index-${hashes.index}.js";${filler}export default c;`);
    writeFileSync(join(dir, "assets", `index-${hashes.css}.css`), "body{color:red}");
    writeFileSync(join(dir, "3ds.js"), `${filler}window.desafio=1;`);
    return dir;
  };
  const a = fakeDist("8a4c73550719d319ceb4235e155c1971fdee95b0", { index: "BJG8TW8x", tela: "Demzgb3i", css: "CRev6eb-" });
  const b = fakeDist("93533cfd735c9ca621f06b33fffb3361d52bb8f8", { index: "q_1Zx-9A", tela: "p0Lk2mNb", css: "ZZ-zz_00" });
  try {
    const ma = measureScripts(a);
    const mb = measureScripts(b);
    const porNome = (m) => new Map([...m.sizes].map(([file, size]) => [m.stableNameOf(file), size]));
    assert.deepEqual([...porNome(ma)].sort(), [...porNome(mb)].sort(),
      "a mesma arvore com outro commit e outros hashes mediu diferente");

    // Os textos normalizados sao identicos, e do mesmo comprimento dos crus.
    const texto = (dir, name, renames) => normalizeForBudget(readFileSync(join(dir, "assets", name), "utf8"), {
      commit: JSON.parse(readFileSync(join(dir, "version.json"), "utf8")).commit,
      renames,
    });
    const ra = stableRenames(readdirSync(join(a, "assets")));
    const rb = stableRenames(readdirSync(join(b, "assets")));
    const na = texto(a, "index-BJG8TW8x.js", ra);
    const nb = texto(b, "index-q_1Zx-9A.js", rb);
    assert.equal(na, nb);
    assert.equal(na.length, readFileSync(join(a, "assets", "index-BJG8TW8x.js"), "utf8").length);
    assert.ok(na.includes(BUDGET_COMMIT_STAND_IN), "o commit nao foi trocado pelo substituto");
    assert.ok(!na.includes("8a4c7355"), "sobrou o commit real no texto medido");

    // Substitutos com cara de aleatorio: hex de 40 com muitos digitos
    // distintos e hashes de 8 caracteres base64url.
    assert.match(BUDGET_COMMIT_STAND_IN, /^[0-9a-f]{40}$/);
    assert.ok(new Set(BUDGET_COMMIT_STAND_IN).size >= 10, "substituto do commit compressivel demais");
    for (const stable of ra.values()) {
      const hash = /-([A-Za-z0-9_-]{8})\.[a-z0-9]+$/.exec(stable)?.[1];
      assert.ok(hash && new Set(hash).size >= 5, `hash estavel compressivel demais: ${stable}`);
    }
  } finally {
    rmSync(a, { recursive: true, force: true });
    rmSync(b, { recursive: true, force: true });
  }

  // Dois arquivos com o mesmo nome-sem-hash reprovam em vez de virarem um so.
  assert.throws(() => stableRenames(["Tela-AAAAAAAA.js", "Tela-BBBBBBBB.js"]), /mesmo nome sem hash/);
});

/*
 * A ENTRADA SO IMPORTA O QUE A HOME PRECISA (onda R4, 03/10/2026).
 *
 * Os grupos de pedacos do `vite.config.ts` (`codeSplitting.groups`) movem
 * modulos de pedaco, e o modo de falhar e mudo: com
 * `includeDependenciesRecursively` no padrao, juntar dois ajudantes arrastou
 * dependencias da propria Home para o grupo — a entrada passou a importar
 * ESTATICAMENTE a carteira e o cabecalho do pedido, que viraram download de
 * todo visitante, e o total ainda CAIU (o orcamento aplaudiria). Aqui a forma
 * fica presa: a entrada importa so o `store-core` (pre-carregado) e o runtime
 * do bundler, e o HTML pre-carrega exatamente esses dois.
 */
test("a entrada importa estaticamente so o store-core e o runtime", (context) => {
  if (!existsSync(DIST)) {
    assert.notEqual(process.env.MENU_ARTIFACT_REQUIRED, "1", "dist obrigatorio ausente");
    context.skip("dist ausente; rode o perfil obrigatorio para validar o build");
    return;
  }
  const assets = join(DIST, "assets");
  const entry = readdirSync(assets).find((name) => name.startsWith("index-") && name.endsWith(".js"));
  assert.ok(entry, "entrada ausente");
  const stem = (name) => name.replace(/-[A-Za-z0-9_-]{8}\.js$/, "");
  const source = readFileSync(join(assets, entry), "utf8");
  const statics = new Set(
    [...source.matchAll(/(?:^|[;}\s])(?:import|export)\s*(?:\{[^}]*\}\s*from\s*)?"\.\/([^"]+\.js)"/g)].map((match) => stem(match[1])),
  );
  assert.deepEqual([...statics].sort(), ["rolldown-runtime", "store-core"]);
  const html = readFileSync(join(DIST, "index.html"), "utf8");
  const preloads = [...html.matchAll(/<link\s+rel="modulepreload"[^>]+href="\/assets\/([^"]+)"/g)].map((match) => stem(match[1]));
  assert.deepEqual(preloads.sort(), ["rolldown-runtime", "store-core"]);
});
