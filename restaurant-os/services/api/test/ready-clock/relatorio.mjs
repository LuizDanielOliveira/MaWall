#!/usr/bin/env node
/**
 * RELATORIO DA CONTA DE TESTE DO PRONTO PELO TEMPO (15/11/2026).
 *
 * Dois usos:
 *   - biblioteca: `cenarios-http.mjs` (e o roteiro de tela, `cenarios-tela.cjs`)
 *     registram cada caso com o ID da matriz (plano-final.md, secao 3), o
 *     NUMERO medido, as afirmacoes, as viagens no tempo e o desfecho;
 *   - linha de comando: `node relatorio.mjs [arquivo]` le o relatorio (o
 *     ultimo, por padrao), imprime a tabela e sai com 1 se algum caso falhou.
 *
 * O relatorio mora em `%LOCALAPPDATA%/mawall-pronto/relatorios/<rodada>/` e o
 * ultimo e copiado para `%LOCALAPPDATA%/mawall-pronto/relatorio.json`. Nunca
 * no repositorio: ele carrega ids da conta local.
 *
 * Regra de prova (memoria "prova que nao prova"): caso sem nenhuma afirmacao
 * NAO passa — vira `falhou` com "nenhuma afirmacao". E toda viagem no tempo
 * fica marcada no caso e na lista global.
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const PASTA_BASE =
  process.env.MAWALL_PRONTO_DIR ||
  join(
    process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'),
    'mawall-pronto',
  );

export const STATUS = Object.freeze({
  PASSOU: 'passou',
  FALHOU: 'falhou',
  BLOQUEADO: 'bloqueado',
  PULADO: 'pulado',
});

export class Caso {
  constructor(relatorio, id, titulo, meta = {}) {
    this.relatorio = relatorio;
    this.id = id;
    this.titulo = titulo;
    this.grupo = meta.grupo || id.replace(/[0-9-].*$/, '');
    this.canal = meta.canal || null;
    this.prova = meta.prova || '[H]';
    this.semViagem = true;
    this.status = null;
    this.inicio = new Date().toISOString();
    this.fim = null;
    this.duracaoMs = null;
    this.medidas = {};
    this.afirmacoes = [];
    this.viagens = [];
    this.pedidos = [];
    this.notas = [];
    this.erro = null;
    this.http = { chamadas: 0, status5xx: [] };
  }

  /** Guarda um numero (ou valor) medido, com a unidade no nome. */
  medir(nome, valor) {
    this.medidas[nome] = valor;
    return valor;
  }

  /**
   * Uma afirmacao. `ok` precisa ser EXATAMENTE `true`; qualquer outra coisa
   * reprova. `medido` e `esperado` vao para o relatorio como estao.
   */
  afirmar(nome, ok, { esperado, medido, detalhe } = {}) {
    const linha = { nome, ok: ok === true };
    if (esperado !== undefined) linha.esperado = esperado;
    if (medido !== undefined) linha.medido = medido;
    if (detalhe !== undefined)
      linha.detalhe =
        typeof detalhe === 'string' ? detalhe.slice(0, 2_000) : detalhe;
    this.afirmacoes.push(linha);
    return linha.ok;
  }

  igual(nome, medido, esperado, detalhe) {
    return this.afirmar(nome, medido === esperado, {
      esperado,
      medido,
      detalhe,
    });
  }

  /** Viagem no tempo por SQL: sempre marcada. */
  viajou(viagem) {
    this.semViagem = false;
    const linha = { caso: this.id, em: new Date().toISOString(), ...viagem };
    this.viagens.push(linha);
    this.relatorio.viagens.push(linha);
  }

  pedido(descricao) {
    this.pedidos.push(descricao);
  }

  nota(texto) {
    this.notas.push(texto);
  }

  bloquear(motivo) {
    this.status = STATUS.BLOQUEADO;
    this.nota(`bloqueado: ${motivo}`);
  }

  pular(motivo) {
    this.status = STATUS.PULADO;
    this.nota(`pulado: ${motivo}`);
  }

  concluir(erro) {
    this.fim = new Date().toISOString();
    this.duracaoMs = Date.parse(this.fim) - Date.parse(this.inicio);
    if (erro) {
      this.erro =
        erro instanceof Error
          ? `${erro.message}${erro.detalhe ? `\n${erro.detalhe}` : ''}`
          : String(erro);
      if (this.status !== STATUS.BLOQUEADO && this.status !== STATUS.PULADO)
        this.status = STATUS.FALHOU;
      return this.status;
    }
    if (this.status === STATUS.BLOQUEADO || this.status === STATUS.PULADO)
      return this.status;
    if (this.http.status5xx.length > 0) {
      this.afirmar('zero 5xx no caso', false, { medido: this.http.status5xx });
    }
    if (this.afirmacoes.length === 0) {
      this.status = STATUS.FALHOU;
      this.erro = 'nenhuma afirmacao: caso sem prova nao passa';
      return this.status;
    }
    this.status = this.afirmacoes.every((a) => a.ok)
      ? STATUS.PASSOU
      : STATUS.FALHOU;
    return this.status;
  }

  json() {
    return {
      id: this.id,
      titulo: this.titulo,
      grupo: this.grupo,
      canal: this.canal,
      prova: this.prova,
      status: this.status,
      semViagem: this.semViagem,
      inicio: this.inicio,
      fim: this.fim,
      duracaoMs: this.duracaoMs,
      medidas: this.medidas,
      afirmacoes: this.afirmacoes,
      viagens: this.viagens,
      pedidos: this.pedidos,
      notas: this.notas,
      http: this.http,
      erro: this.erro,
    };
  }
}

export class Relatorio {
  /**
   * `ultimo`: o nome da copia em PASTA_BASE. O roteiro de tela grava
   * `relatorio-tela.json` para nao pisar no ultimo relatorio HTTP.
   */
  constructor({ rodada, ambiente, ultimo = 'relatorio.json' } = {}) {
    this.rodada = rodada || new Date().toISOString().replace(/[:.]/g, '-');
    this.ultimo = ultimo;
    this.inicio = new Date().toISOString();
    this.ambiente = ambiente || {};
    this.casos = [];
    this.globais = [];
    this.viagens = [];
    this.pasta = join(PASTA_BASE, 'relatorios', this.rodada);
  }

  caso(id, titulo, meta) {
    const caso = new Caso(this, id, titulo, meta);
    this.casos.push(caso);
    return caso;
  }

  /** Conferencia global (secao 4.4 "o que conta como erro"). */
  global(nome, ok, { medido, detalhe } = {}) {
    this.globais.push({ nome, ok: ok === true, medido, detalhe });
    return ok === true;
  }

  resumo() {
    const contar = (status) =>
      this.casos.filter((c) => c.status === status).length;
    return {
      total: this.casos.length,
      passou: contar(STATUS.PASSOU),
      falhou: contar(STATUS.FALHOU),
      bloqueado: contar(STATUS.BLOQUEADO),
      pulado: contar(STATUS.PULADO),
      semDesfecho: this.casos.filter((c) => !c.status).length,
      globaisReprovadas: this.globais.filter((g) => !g.ok).length,
      casosSemViagem: this.casos
        .filter((c) => c.semViagem && c.status === STATUS.PASSOU)
        .map((c) => c.id),
    };
  }

  json() {
    const fim = new Date().toISOString();
    return {
      versao: 1,
      rodada: this.rodada,
      inicio: this.inicio,
      fim,
      duracaoMs: Date.parse(fim) - Date.parse(this.inicio),
      ambiente: this.ambiente,
      resumo: this.resumo(),
      globais: this.globais,
      viagens: this.viagens,
      casos: this.casos.map((c) => c.json()),
    };
  }

  /** Grava o relatorio da rodada e a copia "ultimo". Devolve o caminho. */
  gravar() {
    mkdirSync(this.pasta, { recursive: true });
    const texto = `${JSON.stringify(this.json(), null, 2)}\n`;
    const destino = join(this.pasta, 'relatorio.json');
    gravarAtomico(destino, texto);
    gravarAtomico(join(PASTA_BASE, this.ultimo), texto);
    return destino;
  }
}

function gravarAtomico(caminho, texto) {
  const temporario = `${caminho}.${process.pid}.tmp`;
  writeFileSync(temporario, texto, 'utf8');
  renameSync(temporario, caminho);
}

/** Tabela curta para o terminal. */
export function imprimir(dados, saida = console.log) {
  const r = dados.resumo || {};
  saida(
    `Relatorio ${dados.rodada}: ${r.passou}/${r.total} passaram, ${r.falhou} falharam, ${r.bloqueado} bloqueados, ${r.pulado} pulados.`,
  );
  for (const caso of dados.casos || []) {
    const ok = (caso.afirmacoes || []).filter((a) => a.ok).length;
    const total = (caso.afirmacoes || []).length;
    const marca =
      caso.status === 'passou'
        ? 'OK '
        : caso.status === 'falhou'
          ? 'XX '
          : '-- ';
    const viagem = caso.semViagem ? '' : ' [viagem]';
    saida(
      `${marca}${caso.id.padEnd(5)} ${String(caso.status).padEnd(9)} ${String(ok).padStart(2)}/${String(total).padEnd(2)} ${caso.titulo}${viagem}`,
    );
    if (caso.status === 'falhou') {
      for (const a of (caso.afirmacoes || [])
        .filter((x) => !x.ok)
        .slice(0, 4)) {
        saida(
          `      - ${a.nome}: medido=${JSON.stringify(a.medido)} esperado=${JSON.stringify(a.esperado)}`,
        );
      }
      if (caso.erro)
        saida(`      erro: ${String(caso.erro).split('\n')[0].slice(0, 300)}`);
    }
  }
  for (const g of dados.globais || []) {
    saida(
      `${g.ok ? 'OK ' : 'XX '}global ${g.nome}${g.ok ? '' : ` -> ${JSON.stringify(g.medido).slice(0, 300)}`}`,
    );
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const caminho = process.argv[2] || join(PASTA_BASE, 'relatorio.json');
  if (!existsSync(caminho)) {
    console.error(
      `[ready-clock:relatorio] ${caminho} nao existe: rode cenarios-http.mjs primeiro`,
    );
    process.exit(1);
  }
  const dados = JSON.parse(readFileSync(caminho, 'utf8'));
  imprimir(dados);
  const r = dados.resumo || {};
  process.exitCode =
    r.falhou > 0 || r.globaisReprovadas > 0 || r.semDesfecho > 0 ? 1 : 0;
}
