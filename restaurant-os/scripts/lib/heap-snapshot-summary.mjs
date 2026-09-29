/**
 * O RESUMO DE UM INSTANTANEO DE HEAP DO V8, SEM DADO DE CLIENTE (29/09/2026).
 *
 * POR QUE EXISTE. A permanencia de 30 min da Central (V3-PER04, V2-P05)
 * ficou inconclusiva: o heap subia devagar entre os minutos 4 e 27 e os
 * ouvintes davam um degrau unico no minuto 28. `JSHeapUsedSize` e
 * `Memory.getDOMCounters` dizem QUANTO; para dizer O QUE cresce, o benchmark
 * tira o instantaneo do heap (`HeapProfiler.takeHeapSnapshot`) em pontos
 * comparaveis e guarda so este resumo — por construtor: quantos objetos,
 * bytes proprios e bytes RETIDOS.
 *
 * NADA DE DADO DE CLIENTE. O instantaneo cru tem o conteudo de toda string
 * do heap (nome, telefone, endereco da fixture ou de quem for). O resumo so
 * guarda NOMES DE CONSTRUTOR (codigo); strings, numeros e arrays internos
 * viram grupos entre parenteses, como no DevTools, elemento DOM vira so a
 * tag (`<span class="...">` -> `<span>`) e os demais nomes de objeto nativo
 * sao cortados no primeiro espaco, barra ou sinal (o objeto global vem como
 * "Window / <url>").
 *
 * BYTES RETIDOS pela arvore de dominadores (Cooper, Harvey e Kennedy, "A
 * Simple, Fast Dominance Algorithm"), da raiz sintetica (no 0), com as
 * arestas que o DevTools considera essenciais: arestas fracas nao retem, e
 * atalho ("shortcut") so conta saindo da raiz. O retido de um construtor e a
 * soma dos retidos das instancias que NAO estao sob outra instancia do mesmo
 * construtor na arvore — sem contar duas vezes um no dentro do outro.
 * Nao reproduz os refinamentos do DevTools para objetos de pagina (arestas de
 * fora da pagina para dentro dela), entao o retido de um no pode diferir do
 * painel por alguns por cento; para comparar dois instantaneos do MESMO
 * benchmark, a regra e a mesma dos dois lados.
 */

const UNDEF = 0xffffffff;

/** O grupo de um no, sem conteudo: construtor para objetos, "(tipo)" para o resto. */
function classOf(type, name) {
  switch (type) {
    case "object":
    case "native": {
      // Elemento DOM vem como `<span class="...">`: fica so a tag.
      const tag = /^<([\w-]{1,40})/u.exec(String(name));
      if (type === "native" && tag) return `<${tag[1].toLowerCase()}>`;
      const clean = String(name)
        .split(/[\s/<>"'=]/u)[0]
        .slice(0, 80);
      return clean.length > 0 ? clean : `(${type})`;
    }
    case "closure":
      return "(closure)";
    case "string":
    case "concatenated string":
    case "sliced string":
      return "(string)";
    case "code":
      return "(compiled code)";
    case "hidden":
      return "(system)";
    case "array":
      return "(array)";
    case "regexp":
      return "RegExp";
    case "number":
    case "heap number":
      return "(number)";
    case "synthetic":
      // "(GC roots)", "(Document DOM trees)": nomes do proprio V8.
      return /^\([\w ]+\)$/u.test(String(name)) ? String(name) : "(synthetic)";
    default:
      return `(${type})`;
  }
}

/**
 * Resume um instantaneo (`JSON.parse` do `.heapsnapshot`).
 *
 * `globals`: nomes de propriedades do objeto global cujo retido o resumo
 * separa (o instrumento do benchmark, `__mawallBench`, e o diagnostico do
 * mapa, `__mawallMapDiag`) — o que a medicao guarda nao e da tela.
 *
 * Devolve `{ nodes, totalBytes, detachedDomNodes, classes, globals }`, com
 * `classes` como `Map(nome -> { count, selfBytes, retainedBytes })` de TODOS
 * os grupos (o chamador escolhe o que imprimir; ver `topClasses`).
 */
export function summarizeHeapSnapshot(snapshot, { globals = [] } = {}) {
  const meta = snapshot.snapshot.meta;
  const nodeFields = meta.node_fields;
  const N = nodeFields.length;
  const typeAt = nodeFields.indexOf("type");
  const nameAt = nodeFields.indexOf("name");
  const selfAt = nodeFields.indexOf("self_size");
  const edgeCountAt = nodeFields.indexOf("edge_count");
  const detachedAt = nodeFields.indexOf("detachedness");
  const nodeTypes = meta.node_types[typeAt];
  const edgeFields = meta.edge_fields;
  const E = edgeFields.length;
  const edgeTypeAt = edgeFields.indexOf("type");
  const edgeNameAt = edgeFields.indexOf("name_or_index");
  const edgeToAt = edgeFields.indexOf("to_node");
  const edgeTypes = meta.edge_types[edgeTypeAt];
  const WEAK = edgeTypes.indexOf("weak");
  const SHORTCUT = edgeTypes.indexOf("shortcut");
  const PROPERTY = edgeTypes.indexOf("property");
  const { nodes, edges, strings } = snapshot;
  const count = nodes.length / N;

  const firstEdge = new Uint32Array(count + 1);
  for (let i = 0, e = 0; i < count; i += 1) {
    firstEdge[i] = e;
    e += nodes[i * N + edgeCountAt] * E;
  }
  firstEdge[count] = edges.length;
  const essential = (from, edgeType) =>
    edgeType !== WEAK && (edgeType !== SHORTCUT || from === 0);
  const target = (e) => edges[e + edgeToAt] / N;

  // Pos-ordem iterativa a partir da raiz (no 0), so por arestas essenciais.
  const post = new Uint32Array(count).fill(UNDEF);
  const order = new Uint32Array(count);
  const visited = new Uint8Array(count);
  const stackNode = new Uint32Array(count);
  const stackEdge = new Uint32Array(count);
  let reachable = 0;
  let top = 0;
  stackNode[0] = 0;
  stackEdge[0] = firstEdge[0];
  visited[0] = 1;
  while (top >= 0) {
    const node = stackNode[top];
    let e = stackEdge[top];
    let pushed = false;
    while (e < firstEdge[node + 1]) {
      const edgeType = edges[e + edgeTypeAt];
      const to = target(e);
      e += E;
      if (!essential(node, edgeType) || visited[to]) continue;
      stackEdge[top] = e;
      visited[to] = 1;
      top += 1;
      stackNode[top] = to;
      stackEdge[top] = firstEdge[to];
      pushed = true;
      break;
    }
    if (pushed) continue;
    post[node] = reachable;
    order[reachable] = node;
    reachable += 1;
    top -= 1;
  }

  // Predecessores (em numeros de pos-ordem) de cada no alcancavel.
  const predCount = new Uint32Array(reachable + 1);
  for (let from = 0; from < count; from += 1) {
    if (post[from] === UNDEF) continue;
    for (let e = firstEdge[from]; e < firstEdge[from + 1]; e += E) {
      if (!essential(from, edges[e + edgeTypeAt])) continue;
      const to = target(e);
      if (post[to] !== UNDEF) predCount[post[to] + 1] += 1;
    }
  }
  for (let i = 1; i <= reachable; i += 1) predCount[i] += predCount[i - 1];
  const predStart = predCount.slice();
  const preds = new Uint32Array(predCount[reachable]);
  const fill = predStart.slice(0, reachable);
  for (let from = 0; from < count; from += 1) {
    if (post[from] === UNDEF) continue;
    for (let e = firstEdge[from]; e < firstEdge[from + 1]; e += E) {
      if (!essential(from, edges[e + edgeTypeAt])) continue;
      const to = target(e);
      if (post[to] === UNDEF) continue;
      preds[fill[post[to]]] = post[from];
      fill[post[to]] += 1;
    }
  }

  // Cooper-Harvey-Kennedy: a raiz tem o maior numero de pos-ordem.
  const root = reachable - 1;
  const idom = new Uint32Array(reachable).fill(UNDEF);
  idom[root] = root;
  const intersect = (a, b) => {
    while (a !== b) {
      while (a < b) a = idom[a];
      while (b < a) b = idom[b];
    }
    return a;
  };
  let changed = true;
  while (changed) {
    changed = false;
    for (let b = root - 1; b >= 0; b -= 1) {
      let next = UNDEF;
      for (let p = predStart[b]; p < predStart[b + 1]; p += 1) {
        const pred = preds[p];
        if (idom[pred] === UNDEF) continue;
        next = next === UNDEF ? pred : intersect(pred, next);
      }
      if (next !== UNDEF && idom[b] !== next) {
        idom[b] = next;
        changed = true;
      }
    }
  }

  // Retido: filho antes do dominador (pos-ordem crescente).
  const retained = new Float64Array(reachable);
  let totalBytes = 0;
  for (let i = 0; i < reachable; i += 1) {
    const self = nodes[order[i] * N + selfAt];
    retained[i] += self;
    totalBytes += self;
  }
  for (let i = 0; i < root; i += 1) retained[idom[i]] += retained[i];

  // Grupos por construtor.
  const classIds = new Map();
  const classNames = [];
  const classOfPost = new Uint32Array(reachable);
  let detachedDomNodes = 0;
  for (let i = 0; i < reachable; i += 1) {
    const node = order[i];
    const type = nodeTypes[nodes[node * N + typeAt]];
    const name = classOf(type, strings[nodes[node * N + nameAt]]);
    let id = classIds.get(name);
    if (id === undefined) {
      id = classNames.length;
      classNames.push(name);
      classIds.set(name, id);
    }
    classOfPost[i] = id;
    if (
      detachedAt >= 0 &&
      type === "native" &&
      nodes[node * N + detachedAt] === 2
    )
      detachedDomNodes += 1;
  }
  const classCount = new Float64Array(classNames.length);
  const classSelf = new Float64Array(classNames.length);
  const classRetained = new Float64Array(classNames.length);
  // A raiz sintetica (no 0) retem tudo e nao e grupo de ninguem.
  for (let i = 0; i < root; i += 1) {
    classCount[classOfPost[i]] += 1;
    classSelf[classOfPost[i]] += nodes[order[i] * N + selfAt];
  }
  // Arvore de dominadores em listas de filhos; DFS com contador por grupo
  // na pilha: a instancia so soma o retido se nenhum ancestral e do grupo.
  const childCount = new Uint32Array(reachable + 1);
  for (let i = 0; i < root; i += 1) childCount[idom[i] + 1] += 1;
  for (let i = 1; i <= reachable; i += 1) childCount[i] += childCount[i - 1];
  const childStart = childCount.slice();
  const children = new Uint32Array(Math.max(0, root));
  const childFill = childStart.slice(0, reachable);
  for (let i = 0; i < root; i += 1) {
    children[childFill[idom[i]]] = i;
    childFill[idom[i]] += 1;
  }
  const onStack = new Uint32Array(classNames.length);
  const dfsNode = new Uint32Array(reachable);
  const dfsChild = new Uint32Array(reachable);
  let depth = 0;
  dfsNode[0] = root;
  dfsChild[0] = childStart[root];
  while (depth >= 0) {
    const node = dfsNode[depth];
    if (dfsChild[depth] < childStart[node + 1]) {
      const child = children[dfsChild[depth]];
      dfsChild[depth] += 1;
      const cls = classOfPost[child];
      if (onStack[cls] === 0) classRetained[cls] += retained[child];
      onStack[cls] += 1;
      depth += 1;
      dfsNode[depth] = child;
      dfsChild[depth] = childStart[child];
      continue;
    }
    if (node !== root) onStack[classOfPost[node]] -= 1;
    depth -= 1;
  }
  const classes = new Map();
  for (let id = 0; id < classNames.length; id += 1) {
    if (classCount[id] === 0) continue;
    classes.set(classNames[id], {
      count: classCount[id],
      selfBytes: classSelf[id],
      retainedBytes: classRetained[id],
    });
  }

  // O retido de propriedades do objeto global (o instrumento da medicao).
  const globalRetained = {};
  if (globals.length > 0) {
    const wanted = new Set(globals);
    for (let node = 0; node < count; node += 1) {
      if (post[node] === UNDEF) continue;
      const type = nodeTypes[nodes[node * N + typeAt]];
      if (type !== "object") continue;
      const name = String(strings[nodes[node * N + nameAt]]);
      if (!name.startsWith("Window")) continue;
      for (let e = firstEdge[node]; e < firstEdge[node + 1]; e += E) {
        if (edges[e + edgeTypeAt] !== PROPERTY) continue;
        const property = strings[edges[e + edgeNameAt]];
        if (!wanted.has(property)) continue;
        const to = target(e);
        if (post[to] === UNDEF) continue;
        globalRetained[property] = Math.max(
          globalRetained[property] ?? 0,
          retained[post[to]],
        );
      }
    }
  }

  return {
    nodes: reachable,
    totalBytes,
    detachedDomNodes: detachedAt >= 0 ? detachedDomNodes : null,
    classes,
    globals: globalRetained,
  };
}

/** Os `limit` maiores grupos por `key` ("retainedBytes", "count"...), como linhas. */
export function topClasses(classes, key = "retainedBytes", limit = 40) {
  return [...classes.entries()]
    .sort((a, b) => b[1][key] - a[1][key] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([name, entry]) => ({ name, ...entry }));
}

/**
 * O que mudou de um resumo para outro, por grupo: as `limit` maiores
 * variacoes (em modulo) de `key`. Grupo que so existe de um lado conta como
 * zero do outro.
 */
export function diffClasses(before, after, key = "retainedBytes", limit = 25) {
  const names = new Set([...before.keys(), ...after.keys()]);
  const rows = [];
  for (const name of names) {
    const a = before.get(name) ?? { count: 0, selfBytes: 0, retainedBytes: 0 };
    const b = after.get(name) ?? { count: 0, selfBytes: 0, retainedBytes: 0 };
    const delta = {
      name,
      count: b.count - a.count,
      selfBytes: b.selfBytes - a.selfBytes,
      retainedBytes: b.retainedBytes - a.retainedBytes,
    };
    if (delta.count !== 0 || delta.selfBytes !== 0 || delta.retainedBytes !== 0)
      rows.push(delta);
  }
  return rows
    .sort(
      (x, y) =>
        Math.abs(y[key]) - Math.abs(x[key]) || x.name.localeCompare(y.name),
    )
    .slice(0, limit);
}
