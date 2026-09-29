/**
 * GEOMETRIA QUE CONTA QUEM A LE (Entregas V3, incremento 7).
 *
 * "Sem hashing de toda a geometria" nao se prova olhando o nome da funcao:
 * hash, `JSON.stringify`, comparacao profunda do structural sharing,
 * simplificacao e serializacao leem, todos, VERTICE POR VERTICE. Uma linha
 * embrulhada aqui e um `Proxy` do array que soma cada leitura de indice
 * numerico (o vertice) e devolve o vertice de verdade — o
 * codigo sob teste nao ve diferenca nenhuma (`Array.isArray` continua
 * verdadeiro, `WeakMap` aceita a referencia). O contador e compartilhado:
 * "quantos vertices de rota foram lidos entre o evento e o fim do render".
 */
export function createVertexCounter() {
  const counter = {
    reads: 0,
    lines: 0,
    reset() {
      counter.reads = 0;
    },
    /** Embrulha uma linha (`[lng, lat][]`); `null` e vazio passam direto. */
    line(points) {
      if (!Array.isArray(points) || points.length === 0) return points;
      counter.lines += 1;
      return new Proxy(points, {
        get(target, key, receiver) {
          if (typeof key === "string" && /^\d+$/.test(key)) counter.reads += 1;
          return Reflect.get(target, key, receiver);
        },
      });
    },
  };
  return counter;
}
