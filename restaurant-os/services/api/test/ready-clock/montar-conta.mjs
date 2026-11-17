#!/usr/bin/env node
/**
 * MONTAGEM DA CONTA DE TESTE DO PRONTO PELO TEMPO (15/11/2026).
 *
 * Monta, PELAS ROTAS REAIS da API (molde de `fresh-account-process-proof.mjs`),
 * a conta "Conta Teste Pronto" num banco recem-resetado:
 *   1. super-admin `admin@demo.com` com segundo fator (login + MFA + step-up);
 *   2. `POST /platform/tenants` com a filial "Matriz" (nasce com Cozinha e Bar);
 *      o dono ativa o convite, cadastra TOTP e entra com o desafio;
 *   3. assinatura ACTIVE e a excecao `integrations.connections.max >= 5`;
 *   4. usuarios gerente, cozinha, bar, garcom, caixa (de fabrica) e o cargo
 *      novo "Caixa da Tela de Tudo" (o do caixa + `order.view`, sem pronto) com
 *      o usuario dele; motoboys Zeca e Joao;
 *   5. cardapio do roteiro do prototipo (espec-final.md, secao 12): Pizza
 *      Calabresa, X-Burger (com o complemento OBRIGATORIO "Ponto da carne"),
 *      X-Salada, Batata e Pudim na Cozinha; Coca-Cola Lata (0 min) e Suco de
 *      caju (4 min) no Bar; Taxa de embalagem como servico, sem praca; insumo e
 *      ficha tecnica da pizza (H1);
 *   6. marcas "Marca A" e "Marca B" com o cardapio inteiro;
 *   7. Loja publicada e aberta (retirada e entrega, aceite manual, prazo 40 a
 *      60, entrega soma 15);
 *   8. iFood na Marca A: conexao gerenciada, "A venda e nossa", Verificar
 *      acesso e o GRANT de producao (ORDERS) pelo super-admin;
 *   9. 99Food na Marca B: conexao gerenciada e "A venda e nossa";
 *  10. `PATCH /settings/branch`: modo TIME_CONFIRM, balcao fora do relogio,
 *      aviso no prazo, baixa de estoque no pronto do item;
 *  11. a SEGUNDA filial sem linha de `BranchSettings` (caso A29) e a variante
 *      com alertas operacionais desligados (H13, `--variante=...`).
 *
 * ATALHOS POR SQL (cada um gravado em `conta.atalhos`, com o motivo):
 *   - `IntegrationMapping` por produto nas duas conexoes: as rotas de
 *     mapeamento exigem `INTEGRATION_WRITES_ENABLED`, que a parede INT-01
 *     desliga em producao;
 *   - a conexao da 99Food sai de DRAFT por SQL se o Verificar acesso recusar
 *     (em producao `test()` recusa todo provedor que nao seja o iFood, e nao
 *     ha outra rota que ative a 99Food — achado registrado no relatorio);
 *   - a segunda "filial" e uma segunda CONTA (nao ha rota que crie filial),
 *     com a linha de `BranchSettings` apagada por SQL com tenantId e branchId.
 *
 * Os segredos e senhas gerados vao SO para o conta.json (fora do repositorio).
 *
 * Uso: node test/ready-clock/montar-conta.mjs
 *      node test/ready-clock/montar-conta.mjs --variante=alertas-desligados
 *      node test/ready-clock/montar-conta.mjs --variante=alertas-ligados
 *
 * Exporta o cliente HTTP, as sessoes e o TOTP para `cenarios-http.mjs`.
 */

import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as esperar } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { CAMINHO_CONTA, conferirNode, gravarJson, lerConta } from './reset.mjs';

const ROTULO = '[ready-clock:montar]';
const ADMIN_EMAIL = 'admin@demo.com';
// Senha do super-admin do SEED demo (prisma/seed.ts; a mesma de
// fresh-account-process-proof.mjs). Sobrescrevivel pelo ambiente.
const ADMIN_SENHA = process.env.MAWALL_PRONTO_ADMIN_SENHA || 'admin123';
export const NOME_CONTA = 'Conta Teste Pronto';
export const NOME_CONTA_2 = 'Conta Teste Pronto Dois';

/* ======================================================================== */
/* Cliente HTTP com diario                                                  */
/* ======================================================================== */

export class FalhaHttp extends Error {
  constructor(mensagem, resposta) {
    super(mensagem);
    this.resposta = resposta;
    this.detalhe = resposta
      ? `${resposta.metodo} ${resposta.caminho} -> ${resposta.status}: ${String(resposta.texto).slice(0, 600)}`
      : undefined;
  }
}

export class ClienteApi {
  /**
   * `apiUrl` termina em `/api`. `origem` vai no cabecalho Origin (a 5273 esta
   * no CORS_ORIGIN). `aoResponder(entrada)` recebe cada chamada (diario).
   */
  constructor({ apiUrl, origem, aoResponder } = {}) {
    this.apiUrl = apiUrl.replace(/\/$/, '');
    this.origem = origem;
    this.diario = [];
    this.aoResponder = aoResponder;
  }

  /**
   * Uma chamada. Opcoes: `token`, `corpo`, `chave` (Idempotency-Key; `true`
   * gera uma), `esperado` (status ou lista; ausente = nao confere),
   * `cabecalhos`, `prazoMs`.
   */
  async chamar(metodo, caminho, opcoes = {}) {
    const cabecalhos = {
      accept: 'application/json',
      ...(opcoes.cabecalhos || {}),
    };
    if (opcoes.token) cabecalhos.authorization = `Bearer ${opcoes.token}`;
    if (this.origem && opcoes.origem !== false) cabecalhos.origin = this.origem;
    const mutacao = metodo !== 'GET' && metodo !== 'HEAD';
    const chave =
      opcoes.chave === true || (opcoes.chave === undefined && mutacao)
        ? `rc-${randomUUID()}`
        : opcoes.chave;
    if (chave) cabecalhos['idempotency-key'] = chave;
    if (opcoes.corpo !== undefined)
      cabecalhos['content-type'] = 'application/json';
    const inicio = Date.now();
    let resposta;
    try {
      resposta = await fetch(`${this.apiUrl}${caminho}`, {
        method: metodo,
        headers: cabecalhos,
        body:
          opcoes.corpo === undefined ? undefined : JSON.stringify(opcoes.corpo),
        signal: AbortSignal.timeout(opcoes.prazoMs ?? 30_000),
      });
    } catch (erro) {
      const entrada = {
        metodo,
        caminho,
        status: 0,
        ms: Date.now() - inicio,
        texto: String(erro?.message || erro),
        chave,
      };
      this.registrar(entrada);
      throw new FalhaHttp(
        `${metodo} ${caminho} nao completou: ${entrada.texto}`,
        entrada,
      );
    }
    const texto = await resposta.text();
    let json;
    try {
      json = texto ? JSON.parse(texto) : undefined;
    } catch {
      json = undefined;
    }
    const entrada = {
      metodo,
      caminho,
      status: resposta.status,
      ms: Date.now() - inicio,
      texto: texto.slice(0, 4_000),
      json,
      chave,
      setCookie: resposta.headers.getSetCookie?.() ?? [],
      codigo: codigoDe(json),
    };
    this.registrar(entrada);
    const esperado = opcoes.esperado;
    if (esperado !== undefined) {
      const lista = Array.isArray(esperado) ? esperado : [esperado];
      if (!lista.includes(resposta.status)) {
        throw new FalhaHttp(
          `${metodo} ${caminho} respondeu ${resposta.status} (esperado ${lista.join('|')}): ${texto.slice(0, 500)}`,
          entrada,
        );
      }
    }
    return entrada;
  }

  registrar(entrada) {
    const resumo = {
      metodo: entrada.metodo,
      caminho: entrada.caminho,
      status: entrada.status,
      ms: entrada.ms,
      codigo: entrada.codigo ?? null,
    };
    this.diario.push(resumo);
    if (this.diario.length > 50_000) this.diario.splice(0, 10_000);
    this.aoResponder?.(entrada);
  }

  cincoXX() {
    return this.diario.filter((e) => e.status >= 500);
  }
}

/** O `code` de uma recusa da API (Nest devolve o objeto lancado como corpo). */
export function codigoDe(json) {
  if (!json || typeof json !== 'object') return undefined;
  if (typeof json.code === 'string') return json.code;
  if (
    json.message &&
    typeof json.message === 'object' &&
    typeof json.message.code === 'string'
  )
    return json.message.code;
  if (
    json.error &&
    typeof json.error === 'object' &&
    typeof json.error.code === 'string'
  )
    return json.error.code;
  return undefined;
}

export function tokenDoCookie(setCookie) {
  for (const cookie of setCookie ?? []) {
    const achado = /(?:^|;\s*)access_token=([^;]+)/.exec(cookie);
    if (achado) return decodeURIComponent(achado[1]);
  }
  return null;
}

/* ======================================================================== */
/* TOTP (RFC 6238, o padrao do otplib do servidor: SHA-1, 6 digitos, 30 s)  */
/* ======================================================================== */

const ultimaJanela = new Map();

export function totp(segredoBase32, quando = Date.now()) {
  const chave = base32(segredoBase32);
  const contador = Math.floor(quando / 1000 / 30);
  const buffer = Buffer.alloc(8);
  buffer.writeUInt32BE(Math.floor(contador / 2 ** 32), 0);
  buffer.writeUInt32BE(contador >>> 0, 4);
  const digest = createHmac('sha1', chave).update(buffer).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binario =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  return String(binario % 1_000_000).padStart(6, '0');
}

/**
 * Um codigo NOVO: o servidor trava o reuso do codigo da mesma janela de 30 s,
 * entao, se a janela atual ja foi usada para este segredo, espera a proxima.
 */
export async function totpNovo(segredo) {
  for (;;) {
    const janela = Math.floor(Date.now() / 30_000);
    if (ultimaJanela.get(segredo) !== janela) {
      ultimaJanela.set(segredo, janela);
      return totp(segredo);
    }
    await esperar(30_000 - (Date.now() % 30_000) + 250);
  }
}

function base32(valor) {
  const alfabeto = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let acumulado = 0;
  const bytes = [];
  for (const caractere of valor.replace(/=+$/, '').toUpperCase()) {
    const indice = alfabeto.indexOf(caractere);
    if (indice < 0) throw new Error(`base32 invalido: ${caractere}`);
    acumulado = (acumulado << 5) | indice;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((acumulado >> bits) & 0xff);
    }
  }
  return Buffer.from(bytes);
}

/* ======================================================================== */
/* Sessao de uma pessoa                                                     */
/* ======================================================================== */

/**
 * Cada pessoa num "aparelho" proprio: um IP de teste estavel por e-mail, pelo
 * X-Forwarded-For que o TRUST_PROXY da conta (127.0.0.1/32) aceita. Medido em
 * 16/11: com todas as pessoas no mesmo IP, o teto do login (5/min por IP,
 * auth.controller.ts) recusa a montagem com 429 no meio dos usuarios.
 */
export function ipDaPessoa(email) {
  const h = createHash('sha256').update(String(email)).digest();
  return `10.66.${h[0]}.${(h[1] % 250) + 1}`;
}

export class Sessao {
  /** `pessoa`: `{ email, senha, totpSegredo?, codigosRecuperacao? }`. */
  constructor(cliente, pessoa, rotulo = pessoa.email) {
    this.cliente = cliente;
    this.pessoa = pessoa;
    this.rotulo = rotulo;
    this.token = null;
    this.elevadoEm = 0;
    this.ip = ipDaPessoa(pessoa.email);
  }

  /** Chamada crua com o IP da pessoa; 429 espera o Retry-After e repete. */
  async crua(metodo, caminho, opcoes = {}) {
    for (let tentativa = 1; ; tentativa += 1) {
      const resposta = await this.cliente.chamar(metodo, caminho, {
        ...opcoes,
        cabecalhos: { 'x-forwarded-for': this.ip, ...(opcoes.cabecalhos || {}) },
        esperado: undefined,
      });
      if (resposta.status === 429 && tentativa < 5) {
        await esperar(15_000 * tentativa);
        continue;
      }
      const esperado = opcoes.esperado;
      if (esperado !== undefined) {
        const lista = Array.isArray(esperado) ? esperado : [esperado];
        if (!lista.includes(resposta.status)) {
          throw new FalhaHttp(
            `${this.rotulo}: ${metodo} ${caminho} respondeu ${resposta.status} (esperado ${lista.join('|')}): ${String(resposta.texto).slice(0, 500)}`,
            resposta,
          );
        }
      }
      return resposta;
    }
  }

  async entrar() {
    const login = await this.crua('POST', '/auth/login', {
      corpo: { email: this.pessoa.email, password: this.pessoa.senha },
      chave: false,
      esperado: [200, 201],
    });
    if (login.json?.mfaRequired === true) {
      if (!this.pessoa.totpSegredo && !this.pessoa.codigosRecuperacao?.length) {
        throw new Error(
          `${this.rotulo}: login pede segundo fator e a conta nao tem o segredo`,
        );
      }
      const fator = this.pessoa.totpSegredo
        ? { type: 'totp', code: await totpNovo(this.pessoa.totpSegredo) }
        : { type: 'recovery', code: this.pessoa.codigosRecuperacao.shift() };
      const completo = await this.crua(
        'POST',
        '/auth/mfa/login/complete',
        {
          corpo: { challengeToken: login.json.challengeToken, ...fator },
          chave: false,
          esperado: [200, 201],
        },
      );
      this.token = tokenDoCookie(completo.setCookie);
      this.elevadoEm = Date.now();
    } else {
      this.token = tokenDoCookie(login.setCookie);
    }
    if (!this.token)
      throw new Error(`${this.rotulo}: login sem cookie de acesso`);
    return this.token;
  }

  /** Segundo fator recente (StepUpGuard, TTL 900 s nesta conta). */
  async elevar({ seMaisVelhoQueMs = 10 * 60_000 } = {}) {
    if (this.elevadoEm && Date.now() - this.elevadoEm < seMaisVelhoQueMs)
      return;
    if (!this.pessoa.totpSegredo)
      throw new Error(`${this.rotulo}: sem TOTP para o step-up`);
    if (!this.token) await this.entrar();
    const resposta = await this.crua('POST', '/auth/mfa/step-up', {
      token: this.token,
      corpo: { type: 'totp', code: await totpNovo(this.pessoa.totpSegredo) },
      chave: false,
      esperado: [200, 201],
    });
    this.token = tokenDoCookie(resposta.setCookie) || this.token;
    this.elevadoEm = Date.now();
  }

  /** Chamada autenticada; um 401 refaz o login uma vez. */
  async chamar(metodo, caminho, opcoes = {}) {
    if (!this.token) await this.entrar();
    const esperado = opcoes.esperado;
    const cabecalhos = {
      'x-forwarded-for': this.ip,
      ...(opcoes.cabecalhos || {}),
    };
    const primeira = await this.cliente.chamar(metodo, caminho, {
      ...opcoes,
      cabecalhos,
      token: this.token,
      esperado: undefined,
    });
    let resposta = primeira;
    if (primeira.status === 401) {
      await this.entrar();
      resposta = await this.cliente.chamar(metodo, caminho, {
        ...opcoes,
        cabecalhos,
        token: this.token,
        esperado: undefined,
      });
    }
    if (esperado !== undefined) {
      const lista = Array.isArray(esperado) ? esperado : [esperado];
      if (!lista.includes(resposta.status)) {
        throw new FalhaHttp(
          `${this.rotulo}: ${metodo} ${caminho} respondeu ${resposta.status} (esperado ${lista.join('|')}): ${resposta.texto.slice(0, 500)}`,
          resposta,
        );
      }
    }
    return resposta;
  }

  get(caminho, opcoes) {
    return this.chamar('GET', caminho, opcoes);
  }
  post(caminho, corpo, opcoes = {}) {
    return this.chamar('POST', caminho, { ...opcoes, corpo });
  }
  put(caminho, corpo, opcoes = {}) {
    return this.chamar('PUT', caminho, { ...opcoes, corpo });
  }
  patch(caminho, corpo, opcoes = {}) {
    return this.chamar('PATCH', caminho, { ...opcoes, corpo });
  }
}

/* ======================================================================== */
/* Banco                                                                    */
/* ======================================================================== */

export async function abrirBanco(conta) {
  const url = new URL(conta.banco.url);
  if (
    !['127.0.0.1', 'localhost', '::1'].includes(url.hostname) ||
    !url.pathname.slice(1).startsWith('mawall_pronto')
  ) {
    throw new Error(
      'conta.json aponta para um banco que nao e o mawall_pronto local',
    );
  }
  url.searchParams.delete('schema');
  // As colunas do Prisma sao `timestamp(3)` SEM fuso e guardam UTC. O `pg`
  // le esse tipo (OID 1114) como hora LOCAL: medido 16/11, o startedAt saia
  // 3 h adiantado contra o `now()` (timestamptz) e toda espera pelo due
  // esgotava. Aqui o tipo e lido como UTC, igual ao que a API grava.
  pg.types.setTypeParser(1114, (texto) =>
    texto === null ? null : new Date(`${texto.replace(' ', 'T')}Z`),
  );
  const cliente = new pg.Client({ connectionString: url.toString() });
  await cliente.connect();
  return cliente;
}

/* ======================================================================== */
/* Montagem                                                                 */
/* ======================================================================== */

function senhaForte() {
  // Conta privilegiada exige zxcvbn >= 3: 24 caracteres aleatorios bastam.
  return `${randomBytes(18).toString('base64url')}-Rc9`;
}

function salvar(conta) {
  gravarJson(CAMINHO_CONTA, conta);
}

function log(texto) {
  console.log(`${ROTULO} ${texto}`);
}

async function exigirApi(conta) {
  const resposta = await fetch(`${conta.apiUrl}/health/live`, {
    signal: AbortSignal.timeout(3_000),
  }).catch(() => null);
  if (!resposta?.ok)
    throw new Error(`API fora do ar em ${conta.apiUrl}: rode subir.mjs`);
}

async function montar() {
  conferirNode();
  const conta = lerConta();
  if (!conta.segredos)
    throw new Error('conta.json sem segredos: rode reset.mjs');
  await exigirApi(conta);
  const banco = await abrirBanco(conta);
  try {
    const existentes = await banco.query(
      'SELECT count(*)::int AS n FROM "Tenant" WHERE "name" = $1',
      [NOME_CONTA],
    );
    if (existentes.rows[0].n > 0) {
      throw new Error(
        `"${NOME_CONTA}" ja existe neste banco: rode reset.mjs (e suba de novo) para montar do zero`,
      );
    }
    const cliente = new ClienteApi({
      apiUrl: conta.apiUrl,
      origem: conta.painelUrl,
    });
    conta.atalhos = [];

    // 1. Super-admin -------------------------------------------------------
    const plataforma = await autenticarPlataforma(cliente, conta);
    salvar(conta);
    log('super-admin com segundo fator.');

    // 2. Conta e dono --------------------------------------------------------
    const principal = await provisionarConta(
      cliente,
      plataforma,
      banco,
      NOME_CONTA,
      'dono',
    );
    conta.tenantId = principal.tenantId;
    conta.branchId = principal.branchId;
    conta.usuarios = { dono: principal.dono };
    salvar(conta);
    const dono = new Sessao(cliente, conta.usuarios.dono, 'dono');
    await habilitarSegundoFator(cliente, dono, conta.usuarios.dono);
    salvar(conta);
    log(
      `conta ${conta.tenantId} (filial ${conta.branchId}) com dono de segundo fator.`,
    );

    // 3. Plano ----------------------------------------------------------------
    await plataforma.elevar();
    await assinar(plataforma, conta.tenantId);
    log('assinatura e excecao de conexoes.');

    // 4. Pessoas --------------------------------------------------------------
    const cargos = await cargosDaConta(dono);
    conta.cargos = { caixaTudo: await criarCargoCaixaTudo(dono, cargos) };
    const pessoas = [
      ['gerente', 'Gerente Teste', ['manager']],
      ['cozinha', 'Cozinha Teste', ['kitchen']],
      ['bar', 'Bar Teste', ['bar']],
      ['garcom', 'Garcom Teste', ['waiter']],
      ['caixa', 'Caixa Teste', ['cashier']],
      ['caixaTudo', 'Caixa Tela de Tudo', [conta.cargos.caixaTudo]],
    ];
    for (const [papel, nome, chaves] of pessoas) {
      const roleIds = chaves.map((k) => cargos.get(k)?.id ?? k);
      const email = `${papel.toLowerCase()}@conta-teste-pronto.test`;
      const senha = senhaForte();
      await dono.elevar();
      const criado = await dono.post(
        '/users',
        { name: nome, email, password: senha, roleIds },
        { esperado: [200, 201] },
      );
      conta.usuarios[papel] = {
        email,
        senha,
        userId: criado.json?.id ?? null,
        cargos: chaves,
      };
      salvar(conta);
    }
    // Ids pelo banco: a resposta do POST /users nao e contrato deste roteiro.
    const ids = await banco.query(
      'SELECT "id", "email" FROM "User" WHERE "tenantId" = $1',
      [conta.tenantId],
    );
    const porEmail = new Map(ids.rows.map((r) => [r.email, r.id]));
    for (const pessoa of Object.values(conta.usuarios))
      pessoa.userId = porEmail.get(pessoa.email) ?? pessoa.userId ?? null;
    salvar(conta);
    for (const papel of Object.keys(conta.usuarios)) {
      if (papel === 'dono') continue;
      const sessao = new Sessao(cliente, conta.usuarios[papel], papel);
      await sessao.entrar();
    }
    log('usuarios e cargo "Caixa da Tela de Tudo" criados; todos entram.');

    // 5. Cardapio -------------------------------------------------------------
    conta.estacoes = await estacoes(dono);
    conta.produtos = await cardapio(dono, conta.estacoes);
    salvar(conta);
    log(
      `${Object.keys(conta.produtos).length} produtos (X-Burger com complemento obrigatorio).`,
    );

    // 6. Marcas ---------------------------------------------------------------
    conta.marcas = {};
    for (const [letra, nome] of [
      ['A', 'Marca A'],
      ['B', 'Marca B'],
    ]) {
      const marca = await dono.post(
        '/v1/storefront/brands',
        { name: nome, menuMode: 'ALL' },
        { esperado: [200, 201] },
      );
      conta.marcas[letra] = {
        id: marca.json?.id ?? marca.json?.brand?.id,
        nome,
        slug: marca.json?.slug ?? null,
      };
    }
    salvar(conta);
    log('marcas A e B com o cardapio inteiro.');

    // 7. Loja -----------------------------------------------------------------
    // A entrega da Loja so liga com a filial marcada no mapa (medido 16/11:
    // PUT /v1/storefront/config 400 "Marque no mapa onde a filial fica...").
    // Ponto confirmado: sem MAPBOX_TOKEN nem NOMINATIM_URL nada sai da maquina.
    conta.localFilial = { lat: -23.5505, lng: -46.6333 };
    await dono.post(
      '/delivery/location',
      {
        address: 'Praca da Se, 1 - Se, Sao Paulo - SP',
        lat: conta.localFilial.lat,
        lng: conta.localFilial.lng,
      },
      { esperado: [200, 201] },
    );
    conta.loja = await configurarLoja(dono, 40, 60, 15);
    salvar(conta);
    log(`loja ${conta.loja.slug} aberta (prazo 40 a 60, entrega +15).`);

    // 8. iFood (Marca A) -----------------------------------------------------
    conta.vinculos = {};
    conta.vinculos.ifood = await conectarIfood(dono, plataforma, banco, conta);
    salvar(conta);
    log(
      `iFood na Marca A (${conta.vinculos.ifood.publicId}) com grant de producao.`,
    );

    // 9. 99Food (Marca B) -----------------------------------------------------
    conta.vinculos.noventaENove = await conectar99(dono, banco, conta);
    salvar(conta);
    log(
      `99Food na Marca B (${conta.vinculos.noventaENove.publicId}, loja ${conta.vinculos.noventaENove.appShopId}).`,
    );

    // 10. Configuracao da filial ---------------------------------------------
    await dono.patch(
      '/settings/branch',
      {
        readyAuthority: 'TIME_CONFIRM',
        readyClockCounter: false,
        readyOverdueAlert: 'AT_DEADLINE',
        stockConsumptionTiming: 'ON_ITEM_READY',
        enableOperationalAlerts: true,
      },
      { esperado: 200 },
    );
    conta.configuracaoInicial = {
      readyAuthority: 'TIME_CONFIRM',
      readyClockCounter: false,
      readyOverdueAlert: 'AT_DEADLINE',
      stockConsumptionTiming: 'ON_ITEM_READY',
      enableOperationalAlerts: true,
    };
    conta.motoboys = await motoboys(dono);
    // Caixa aberto: o aceite do link exige caixa ou turno aberto (medido
    // 16/11: 409 "Abra o caixa antes de aceitar pedidos do link").
    conta.caixa = await abrirCaixa(dono);
    salvar(conta);
    log('configuracao da filial, motoboys e caixa aberto.');

    // 11. Segunda filial sem linha de BranchSettings (A29) -------------------
    await plataforma.elevar();
    const segunda = await provisionarConta(
      cliente,
      plataforma,
      banco,
      NOME_CONTA_2,
      'dono2',
    );
    conta.tenant2Id = segunda.tenantId;
    conta.branch2Id = segunda.branchId;
    conta.usuarios.dono2 = segunda.dono;
    const dono2 = new Sessao(cliente, conta.usuarios.dono2, 'dono2');
    await dono2.entrar();
    const estacoes2 = await estacoes(dono2);
    const categoria2 = await dono2.post(
      '/categories',
      { name: 'Pratos' },
      { esperado: [200, 201] },
    );
    const pizza2 = await dono2.post(
      '/products',
      {
        categoryId: categoria2.json.id,
        kitchenStationId: estacoes2.cozinha,
        name: 'Pizza Calabresa',
        priceCents: 4_800,
      },
      { esperado: [200, 201] },
    );
    conta.produtos2 = {
      pizzaCalabresa: {
        id: pizza2.json.id,
        nome: 'Pizza Calabresa',
        precoCentavos: 4_800,
      },
    };
    conta.estacoes2 = estacoes2;
    const apagada = await banco.query(
      'DELETE FROM "BranchSettings" WHERE "tenantId" = $1 AND "branchId" = $2',
      [conta.tenant2Id, conta.branch2Id],
    );
    conta.atalhos.push({
      o_que: 'DELETE da linha de BranchSettings da segunda conta',
      porque:
        'nao ha rota que crie filial; a segunda "filial" e uma segunda conta, e a provisao cria a linha',
      linhas: apagada.rowCount,
      escopo: { tenantId: conta.tenant2Id, branchId: conta.branch2Id },
    });
    salvar(conta);
    log(
      `segunda conta ${conta.tenant2Id} sem linha de BranchSettings (${apagada.rowCount} apagada).`,
    );

    conta.variantes = {
      alertasDesligados:
        'node montar-conta.mjs --variante=alertas-desligados (PATCH /settings/branch enableOperationalAlerts=false)',
      alertasLigados: 'node montar-conta.mjs --variante=alertas-ligados',
    };
    conta.montadaEm = new Date().toISOString();
    conta.http5xx = cliente.cincoXX();
    salvar(conta);
    if (conta.http5xx.length > 0) {
      throw new Error(
        `a montagem viu ${conta.http5xx.length} resposta(s) 5xx: ${JSON.stringify(conta.http5xx.slice(0, 5))}`,
      );
    }
    log(
      `OK: conta montada (${cliente.diario.length} chamadas HTTP, zero 5xx). ${CAMINHO_CONTA}`,
    );
  } finally {
    await banco.end().catch(() => undefined);
  }
}

async function autenticarPlataforma(cliente, conta) {
  conta.plataforma = conta.plataforma || { email: ADMIN_EMAIL };
  const pessoa = {
    email: ADMIN_EMAIL,
    senha: ADMIN_SENHA,
    totpSegredo: conta.plataforma.totpSegredo,
  };
  const sessao = new Sessao(cliente, pessoa, 'super-admin');
  if (!pessoa.totpSegredo) {
    await sessao.entrar();
    const segredo = await cadastrarTotp(sessao, ADMIN_SENHA);
    conta.plataforma.totpSegredo = segredo.totpSegredo;
    conta.plataforma.codigosRecuperacao = segredo.codigosRecuperacao;
    pessoa.totpSegredo = segredo.totpSegredo;
  }
  // O cadastro limpa os cookies: novo login com o desafio do segundo fator.
  await sessao.entrar();
  return sessao;
}

async function cadastrarTotp(sessao, senhaAtual) {
  const cadastro = await sessao.post(
    '/auth/mfa/enrollment',
    { currentPassword: senhaAtual },
    { chave: false, esperado: [200, 201] },
  );
  const segredo = new URL(cadastro.json.otpauthUri).searchParams.get('secret');
  if (!segredo)
    throw new Error(`${sessao.rotulo}: cadastro do TOTP sem segredo`);
  const confirmado = await sessao.post(
    '/auth/mfa/enrollment/confirm',
    { code: await totpNovo(segredo) },
    { chave: false, esperado: [200, 201] },
  );
  return {
    totpSegredo: segredo,
    codigosRecuperacao: confirmado.json?.recoveryCodes ?? [],
  };
}

async function habilitarSegundoFator(cliente, sessao, pessoa) {
  await sessao.entrar();
  const segredo = await cadastrarTotp(sessao, pessoa.senha);
  pessoa.totpSegredo = segredo.totpSegredo;
  pessoa.codigosRecuperacao = segredo.codigosRecuperacao;
  sessao.pessoa = pessoa;
  await sessao.entrar();
}

async function provisionarConta(cliente, plataforma, banco, nome, papel) {
  const sufixo = randomBytes(4).toString('hex');
  const email = `${papel}.${sufixo}@conta-teste-pronto.test`;
  const senha = senhaForte();
  const provisao = await plataforma.post(
    '/platform/tenants',
    {
      name: nome,
      ownerName:
        papel === 'dono' ? 'Dona da Conta Teste' : 'Dona da Conta Dois',
      ownerEmail: email,
      branchName: 'Matriz',
      onboardingRunId: randomUUID(),
    },
    { esperado: [200, 201] },
  );
  const tenantId = provisao.json?.id;
  const actionUrl = provisao.json?.activation?.actionUrl;
  if (!tenantId || !actionUrl)
    throw new Error(
      `provisao sem id ou convite: ${provisao.texto.slice(0, 300)}`,
    );
  const conviteToken = new URLSearchParams(
    new URL(actionUrl).hash.replace(/^#/, ''),
  ).get('token');
  await cliente.chamar('POST', '/auth/account-action/complete', {
    corpo: { token: conviteToken, password: senha },
    chave: false,
    esperado: [200, 201],
  });
  const sessao = new Sessao(cliente, { email, senha }, papel);
  await sessao.entrar();
  // A filial vem do banco (a provisao cria uma so, a "Matriz").
  const filiais = await banco.query(
    'SELECT "id" FROM "Branch" WHERE "tenantId" = $1',
    [tenantId],
  );
  if (filiais.rowCount !== 1)
    throw new Error(
      `a conta ${tenantId} nasceu com ${filiais.rowCount} filial(is)`,
    );
  const branchId = filiais.rows[0].id;
  const eu = await banco.query(
    'SELECT "id" FROM "User" WHERE "tenantId" = $1 AND "email" = $2',
    [tenantId, email],
  );
  return {
    tenantId,
    branchId,
    dono: { email, senha, userId: eu.rows[0]?.id ?? null },
  };
}

async function assinar(plataforma, tenantId) {
  const planos = await plataforma.get('/platform/commercial/plans', {
    esperado: 200,
  });
  const lista = Array.isArray(planos.json)
    ? planos.json
    : (planos.json?.plans ?? []);
  if (lista.length === 0) throw new Error('nenhum plano comercial no seed');
  // O plano com mais capacidades: a conta de teste nao pode parar em cota.
  const plano = [...lista].sort(
    (a, b) => JSON.stringify(b).length - JSON.stringify(a).length,
  )[0];
  const agora = new Date();
  const fim = new Date(agora.getTime() + 30 * 86_400_000);
  const atual = await plataforma.get(
    `/platform/tenants/${tenantId}/commercial/subscription`,
  );
  const jaAtiva =
    atual.status === 200 &&
    ['ACTIVE', 'TRIAL'].includes(
      atual.json?.status ?? atual.json?.subscription?.status,
    );
  if (!jaAtiva) {
    await plataforma.post(
      `/platform/tenants/${tenantId}/commercial/subscription`,
      {
        planCode: plano.code ?? plano.planCode,
        planVersion: plano.version ?? plano.planVersion,
        status: 'ACTIVE',
        startsAt: agora.toISOString(),
        currentPeriodStart: agora.toISOString(),
        currentPeriodEnd: fim.toISOString(),
        idempotencyKey: `rc-assinatura-${randomUUID()}`,
      },
      { esperado: [200, 201] },
    );
  }
  await plataforma.post(
    `/platform/tenants/${tenantId}/commercial/overrides`,
    {
      operationKey: `rc-conexoes-${randomUUID()}`,
      capability: 'integrations.connections.max',
      enabled: true,
      limit: 5,
      reason: 'Conta de teste local do pronto pelo tempo: iFood e 99Food',
      expiresAt: fim.toISOString(),
    },
    { esperado: [200, 201] },
  );
}

async function cargosDaConta(dono) {
  const resposta = await dono.get('/roles', { esperado: 200 });
  const lista = Array.isArray(resposta.json)
    ? resposta.json
    : (resposta.json?.data ?? []);
  return new Map(lista.map((cargo) => [cargo.key, cargo]));
}

/** O "Caixa da Tela de Tudo": o do caixa + `order.view`, sem pronto nenhum. */
async function criarCargoCaixaTudo(dono, cargos) {
  const caixa = cargos.get('cashier');
  if (!caixa) throw new Error('cargo de fabrica "cashier" nao existe');
  const detalhe = await dono.get(`/roles/${caixa.id}`, { esperado: 200 });
  const permissoes = await dono.get('/permissions', { esperado: 200 });
  const porChave = new Map((permissoes.json || []).map((p) => [p.key, p.id]));
  const base = new Set(
    detalhe.json?.permissionIds ??
      (detalhe.json?.permissions || []).map((p) => p.permission?.id ?? p.id),
  );
  base.add(porChave.get('order.view'));
  for (const proibida of ['kitchen.item.ready', 'bar.item.ready'])
    base.delete(porChave.get(proibida));
  base.delete(undefined);
  await dono.elevar();
  const criado = await dono.post(
    '/roles',
    {
      name: 'Caixa da Tela de Tudo',
      description:
        'Caixa que abre a Tela de Tudo, sem confirmar pronto (conta de teste)',
      permissionIds: [...base],
    },
    { esperado: [200, 201] },
  );
  return criado.json.id;
}

async function estacoes(sessao) {
  const resposta = await sessao.get('/kitchen-stations', { esperado: 200 });
  const lista = Array.isArray(resposta.json) ? resposta.json : [];
  const cozinha = lista.find((e) => e.type === 'KITCHEN');
  const bar = lista.find((e) => e.type === 'BAR');
  if (!cozinha || !bar)
    throw new Error(
      `a conta nasceu sem Cozinha e Bar: ${resposta.texto.slice(0, 300)}`,
    );
  return { cozinha: cozinha.id, bar: bar.id };
}

/** O cardapio do roteiro do prototipo (precos da espec-final.md, secao 12). */
async function cardapio(dono, estacoesDaConta) {
  const categorias = {};
  for (const [chave, nome] of [
    ['pizzas', 'Pizzas'],
    ['lanches', 'Lanches'],
    ['porcoes', 'Porcoes'],
    ['sobremesas', 'Sobremesas'],
    ['bebidas', 'Bebidas'],
    ['servicos', 'Servicos'],
  ]) {
    const criada = await dono.post(
      '/categories',
      { name: nome },
      { esperado: [200, 201] },
    );
    categorias[chave] = criada.json.id;
  }
  const itens = [
    [
      'pizzaCalabresa',
      'Pizza Calabresa',
      'pizzas',
      'cozinha',
      4_800,
      undefined,
    ],
    ['xBurger', 'X-Burger', 'lanches', 'cozinha', 3_200, undefined],
    ['xSalada', 'X-Salada', 'lanches', 'cozinha', 3_000, undefined],
    ['batata', 'Batata', 'porcoes', 'cozinha', 1_800, undefined],
    ['pudim', 'Pudim', 'sobremesas', 'cozinha', 1_200, undefined],
    ['cocaColaLata', 'Coca-Cola Lata', 'bebidas', 'bar', 700, 0],
    ['sucoDeCaju', 'Suco de caju', 'bebidas', 'bar', 900, 4],
  ];
  const produtos = {};
  for (const [chave, nome, categoria, estacao, preco, preparo] of itens) {
    const criado = await dono.post(
      '/products',
      {
        categoryId: categorias[categoria],
        kitchenStationId: estacoesDaConta[estacao],
        name: nome,
        priceCents: preco,
        ...(preparo !== undefined ? { preparationTimeMinutes: preparo } : {}),
      },
      { esperado: [200, 201] },
    );
    produtos[chave] = {
      id: criado.json.id,
      nome,
      precoCentavos: preco,
      estacao,
      ...(preparo !== undefined ? { preparoMinutos: preparo } : {}),
    };
  }
  const taxa = await dono.post(
    '/products',
    {
      categoryId: categorias.servicos,
      name: 'Taxa de embalagem',
      priceCents: 200,
      type: 'SERVICE',
    },
    { esperado: [200, 201] },
  );
  produtos.taxaEmbalagem = {
    id: taxa.json.id,
    nome: 'Taxa de embalagem',
    precoCentavos: 200,
    estacao: null,
    tipo: 'SERVICE',
  };

  // Complemento OBRIGATORIO no X-Burger (gotcha da simulacao de 06/11: todo
  // pedido do X-Burger leva `modifiers` com o ponto da carne).
  const grupo = await dono.post(
    '/modifier-groups',
    {
      name: 'Ponto da carne',
      minSelected: 1,
      maxSelected: 1,
      isRequired: true,
    },
    { esperado: [200, 201] },
  );
  const opcoes = [];
  for (const nome of ['Ao ponto', 'Bem passado']) {
    const opcao = await dono.post(
      `/modifier-groups/${grupo.json.id}/modifiers`,
      { name: nome, priceCents: 0 },
      { esperado: [200, 201] },
    );
    opcoes.push({ id: opcao.json.id, nome });
  }
  await dono.put(
    `/products/${produtos.xBurger.id}/modifier-groups`,
    { groups: [{ modifierGroupId: grupo.json.id, sortOrder: 0 }] },
    { esperado: [200, 201] },
  );
  produtos.xBurger.complementoObrigatorio = { grupoId: grupo.json.id, opcoes };

  // Insumo e ficha tecnica da pizza: o H1 mede a baixa so no toque.
  const massa = await dono.post(
    '/ingredients',
    {
      name: 'Massa de pizza',
      unit: 'UNIT',
      currentStock: 500,
      minimumStock: 0,
      averageCostCents: 300,
    },
    { esperado: [200, 201] },
  );
  await dono.put(
    `/products/${produtos.pizzaCalabresa.id}/recipe`,
    { items: [{ ingredientId: massa.json.id, quantity: 1 }] },
    { esperado: [200, 201] },
  );
  produtos.pizzaCalabresa.insumo = {
    id: massa.json.id,
    nome: 'Massa de pizza',
    porUnidade: 1,
  };
  return produtos;
}

/**
 * Loja aberta 24 h, retirada e entrega com pagamento na entrega, aceite
 * manual. A faixa de preparo e a da Loja (`prepMinutesMin/Max`): e ela que o
 * relogio do pronto usa (BranchSettings.publicStorePrepMinutesMin/Max).
 */
export async function configurarLoja(dono, minimo, maximo, extraEntrega) {
  const atual = await dono.get('/v1/storefront/config', { esperado: 200 });
  let slug = atual.json?.slug ?? atual.json?.storefront?.slug ?? null;
  if (!slug) {
    slug = `conta-teste-pronto-${randomBytes(2).toString('hex')}`;
    await dono.put(
      '/v1/storefront/config/slug',
      { slug },
      { esperado: [200, 201] },
    );
  }
  await dono.put(
    '/v1/storefront/config/opening-hours',
    {
      windows: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
        weekday,
        opensAt: '00:00',
        closesAt: '23:59',
      })),
    },
    { esperado: [200, 201] },
  );
  await dono.put(
    '/v1/storefront/config',
    {
      enabled: true,
      autoAccept: false,
      acceptsPickup: true,
      acceptsDelivery: true,
      acceptsCashOnDelivery: true,
      acceptsCardOnDelivery: true,
      acceptsPixOnDelivery: true,
      prepMinutesMin: minimo,
      prepMinutesMax: maximo,
      deliveryExtraMinutes: extraEntrega,
    },
    { esperado: [200, 201] },
  );
  // Tetos anti-abuso altos: o roteiro faz dezenas de pedidos pelo link.
  const tetos = await dono.put('/v1/storefront/config', {
    hourlyCap: 500,
    autoAcceptHourlyCap: 500,
    quoteHourlyCap: 500,
  });
  if (tetos.status >= 400)
    log(
      `AVISO: tetos da loja recusados (${tetos.status}): ${tetos.texto.slice(0, 200)}`,
    );
  return { slug, prepMin: minimo, prepMax: maximo, entregaExtra: extraEntrega };
}

async function conectarIfood(dono, plataforma, banco, conta) {
  const merchantId = conta.parceiros?.ifood?.merchantIdMarcaA;
  if (!merchantId)
    throw new Error(
      'conta.json sem parceiros.ifood.merchantIdMarcaA (rode reset.mjs)',
    );
  // O falso precisa listar a loja (o Verificar acesso e o grant sondam).
  await fetch(`${conta.parceiros.ifood.url}/_sim/ifood/merchants`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: merchantId, nome: 'Loja de teste Marca A' }),
  });
  await dono.elevar();
  const criada = await dono.post(
    '/integrations/ifood/connections',
    {
      displayName: 'iFood Marca A',
      merchantId,
      brandId: conta.marcas.A.id,
    },
    { esperado: [200, 201] },
  );
  const publicId = criada.json?.connection?.publicId ?? criada.json?.publicId;
  if (!publicId)
    throw new Error(
      `conexao do iFood sem publicId: ${criada.texto.slice(0, 300)}`,
    );
  await autoridadeVendaNossa(dono, publicId);
  await dono.elevar();
  const teste = await dono.post(
    `/integrations/connections/${publicId}/test`,
    {},
    { esperado: [200, 201] },
  );
  const linha = await conexao(banco, conta, publicId);
  const expiresAt = new Date(Date.now() + 29 * 86_400_000).toISOString();
  await plataforma.elevar();
  const grant = await plataforma.post(
    `/platform/tenants/${conta.tenantId}/integrations/branches/${conta.branchId}/connections/${publicId}/ifood-production-grants`,
    {
      module: 'ORDERS',
      expectedExecutionRevision: linha.executionRevision,
      clientId: conta.segredos.IFOOD_PLATFORM_CLIENT_ID,
      merchantId,
      expiresAt,
      applicationApprovalEvidence:
        'Conta de teste local: o iFood e um falso em 127.0.0.1:3999',
      merchantAuthorizationEvidence:
        'Loja de teste cadastrada no iFood falso pela montagem',
      reason: 'Prova local do pronto pelo tempo (nao e producao)',
    },
    { esperado: [200, 201] },
  );
  const depois = await conexao(banco, conta, publicId);
  if (!['ACTIVE', 'DEGRADED'].includes(depois.status)) {
    throw new Error(
      `a conexao do iFood ficou ${depois.status} depois do grant: ${grant.texto.slice(0, 300)}`,
    );
  }
  await mapearProdutos(banco, conta, depois, 'iFood Marca A');
  return {
    publicId,
    connectionId: depois.id,
    executionRevision: depois.executionRevision,
    merchantId,
    marca: 'A',
    grantId: grant.json?.id ?? grant.json?.grant?.id ?? null,
    verificarAcesso: teste.json ?? null,
  };
}

async function conectar99(dono, banco, conta) {
  await dono.elevar();
  const criada = await dono.post(
    '/integrations/ninetynine-food/connections',
    {
      displayName: '99Food Marca B',
      brandId: conta.marcas.B.id,
    },
    { esperado: [200, 201] },
  );
  const publicId = criada.json?.connection?.publicId ?? criada.json?.publicId;
  if (!publicId)
    throw new Error(
      `conexao da 99Food sem publicId: ${criada.texto.slice(0, 300)}`,
    );
  let linha = await conexao(banco, conta, publicId);
  // Medido 16/11: em producao o PUT da matriz responde 404 "Recurso
  // indisponivel" para todo provedor que nao seja o iFood
  // (integration-authority-policy.service.ts, `scope`: so INTEGRATION_WRITES,
  // que a parede INT-01 desliga). Sem a linha a 99Food so espelha (sem pedido
  // nem comanda). ACHADO: a linha entra por SQL, como a rota gravaria.
  const matriz = await autoridadeVendaNossa(dono, publicId, { tolerar404: true });
  if (matriz.status === 404) {
    await gravarMatrizPorSql(banco, conta, linha, {
      ownsKitchenTickets: true,
      motivo: 'A venda e nossa: conta de teste local (matriz por SQL)',
    });
    conta.atalhos.push({
      o_que: 'matriz de autoridade da 99Food (A venda e nossa) por SQL',
      porque: `PUT /integrations/connections/:publicId/authority respondeu ${matriz.status} (${String(matriz.texto).slice(0, 120)}); em producao a matriz so abre para o iFood (integration-authority-policy.service.ts, scope) e sem linha a 99Food so espelha`,
      achado: true,
      escopo: {
        tenantId: conta.tenantId,
        branchId: conta.branchId,
        connectionId: linha.id,
      },
    });
  }
  const appShopId = linha.config?.merchantId;
  await fetch(`${conta.parceiros.noventaENove.url}/_sim/99food/lojas`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ appShopId, nome: 'Loja de teste Marca B' }),
  });
  await dono.elevar();
  const teste = await dono.post(
    `/integrations/connections/${publicId}/test`,
    {},
  );
  linha = await conexao(banco, conta, publicId);
  let ativacao = 'rota';
  if (!['ACTIVE', 'DEGRADED'].includes(linha.status)) {
    const ativada = await banco.query(
      `UPDATE "IntegrationConnection" SET "status" = 'ACTIVE', "updatedAt" = now()
        WHERE "tenantId" = $1 AND "branchId" = $2 AND "publicId" = $3
          AND "provider" = 'ninetynine-food' AND "status" = 'DRAFT'`,
      [conta.tenantId, conta.branchId, publicId],
    );
    ativacao = 'sql';
    conta.atalhos.push({
      o_que: 'conexao da 99Food de DRAFT para ACTIVE por SQL',
      porque: `o Verificar acesso respondeu ${teste.status} (${String(teste.texto).slice(0, 160)}); em producao test() recusa todo provedor que nao seja o iFood e nao ha outra rota que ative a 99Food`,
      achado: true,
      linhas: ativada.rowCount,
      escopo: { tenantId: conta.tenantId, branchId: conta.branchId, publicId },
    });
    linha = await conexao(banco, conta, publicId);
  }
  await mapearProdutos(banco, conta, linha, '99Food Marca B');
  return {
    publicId,
    connectionId: linha.id,
    executionRevision: linha.executionRevision,
    appShopId,
    marca: 'B',
    ativacao,
    verificarAcesso: { status: teste.status, codigo: teste.codigo ?? null },
  };
}

async function autoridadeVendaNossa(dono, publicId, { tolerar404 = false } = {}) {
  return dono.put(
    `/integrations/connections/${publicId}/authority`,
    {
      authorityMode: 'RESTAURANT_OS_SOR',
      ownsOrderLifecycle: true,
      ownsStockEffects: true,
      ownsKitchenTickets: true,
      ownsBilling: true,
      ownsFiscal: false,
      reason: 'A venda e nossa: conta de teste local do pronto pelo tempo',
    },
    { esperado: tolerar404 ? [200, 201, 404] : [200, 201] },
  );
}

/**
 * A linha da matriz (`IntegrationAuthorityPolicy`, entityType ORDER) por SQL,
 * sempre com tenantId e branchId: o caminho da 99Food em producao, onde o PUT
 * da matriz responde 404 (achado). `ownsKitchenTickets` varia no F18.
 */
export async function gravarMatrizPorSql(
  banco,
  conta,
  linhaConexao,
  { ownsKitchenTickets, motivo },
) {
  const r = await banco.query(
    `INSERT INTO "IntegrationAuthorityPolicy"
       ("id", "tenantId", "branchId", "connectionId", "entityType", "authorityMode",
        "ownsOrderLifecycle", "ownsStockEffects", "ownsKitchenTickets", "ownsBilling", "ownsFiscal",
        "reason", "decidedBy", "decidedAt", "createdAt", "updatedAt")
     VALUES ($1, $2, $3, $4, 'ORDER', 'RESTAURANT_OS_SOR', true, true, $5, true, false, $6, $7, now(), now(), now())
     ON CONFLICT ("connectionId", "entityType") DO UPDATE
       SET "authorityMode" = 'RESTAURANT_OS_SOR', "ownsOrderLifecycle" = true, "ownsStockEffects" = true,
           "ownsKitchenTickets" = EXCLUDED."ownsKitchenTickets", "ownsBilling" = true, "ownsFiscal" = false,
           "reason" = EXCLUDED."reason", "decidedAt" = now(), "updatedAt" = now()
       WHERE "IntegrationAuthorityPolicy"."tenantId" = $2 AND "IntegrationAuthorityPolicy"."branchId" = $3`,
    [
      randomUUID(),
      conta.tenantId,
      conta.branchId,
      linhaConexao.id,
      ownsKitchenTickets,
      motivo,
      conta.usuarios?.dono?.userId ?? null,
    ],
  );
  return r.rowCount;
}

export async function conexao(banco, conta, publicId) {
  const r = await banco.query(
    `SELECT "id", "status", "executionRevision", "config", "provider"
       FROM "IntegrationConnection"
      WHERE "tenantId" = $1 AND "branchId" = $2 AND "publicId" = $3`,
    [conta.tenantId, conta.branchId, publicId],
  );
  if (r.rowCount !== 1)
    throw new Error(`conexao ${publicId} nao achada no banco`);
  return r.rows[0];
}

/**
 * `IntegrationMapping` produto a produto, com o id do produto como codigo
 * externo (o falso manda `externalCode`/`app_item_id` = id do produto).
 * ATALHO por SQL: as rotas de mapeamento exigem INTEGRATION_WRITES_ENABLED,
 * desligada em producao pela parede INT-01.
 */
async function mapearProdutos(banco, conta, linhaConexao, rotulo) {
  let inseridos = 0;
  for (const produto of Object.values(conta.produtos)) {
    const r = await banco.query(
      `INSERT INTO "IntegrationMapping"
         ("id", "tenantId", "branchId", "connectionId", "executionRevision",
          "externalEntityType", "externalId", "localEntityType", "localEntityId",
          "createdBy", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, $4, $5, 'PRODUCT', $6, 'Product', $6, 'conta-teste-pronto', now(), now())
       ON CONFLICT DO NOTHING`,
      [
        randomUUID(),
        conta.tenantId,
        conta.branchId,
        linhaConexao.id,
        linhaConexao.executionRevision,
        produto.id,
      ],
    );
    inseridos += r.rowCount;
  }
  conta.atalhos.push({
    o_que: `IntegrationMapping de ${inseridos} produto(s) na conexao ${rotulo}`,
    porque:
      'as rotas de mapeamento exigem INTEGRATION_WRITES_ENABLED, que a parede INT-01 desliga em producao',
    escopo: {
      tenantId: conta.tenantId,
      branchId: conta.branchId,
      connectionId: linhaConexao.id,
    },
  });
}

async function motoboys(dono) {
  const lista = {};
  for (const [chave, nome, telefone] of [
    ['zeca', 'Zeca', '11900000001'],
    ['joao', 'Joao', '11900000002'],
  ]) {
    const criado = await dono.post(
      '/delivery/couriers',
      { name: nome, phone: telefone, vehicle: 'MOTO' },
      { esperado: [200, 201] },
    );
    if (criado.status >= 400) {
      log(
        `AVISO: motoboy ${nome} recusado (${criado.status}): ${criado.texto.slice(0, 200)}`,
      );
      continue;
    }
    lista[chave] = {
      id: criado.json?.id ?? criado.json?.courier?.id ?? null,
      nome,
    };
  }
  return lista;
}

/** Abre o caixa da filial se nenhum estiver aberto (idempotente). */
export async function abrirCaixa(sessao) {
  const atual = await sessao.get('/cash-registers/current', {
    esperado: [200, 404],
  });
  const aberto =
    atual.status === 200 &&
    atual.json &&
    (atual.json.status === 'OPEN' || atual.json.id);
  if (aberto) return { id: atual.json.id ?? null, jaAberto: true };
  // O `current` e o caixa DA PESSOA: o gerente nao ve o caixa que o dono
  // abriu e o open responde 409 "Ja existe um caixa aberto nesta filial."
  // (medido 16/11), que aqui e o estado desejado.
  const criado = await sessao.post(
    '/cash-registers/open',
    { openingAmountCents: 10_000, note: 'Conta de teste local do pronto' },
    { esperado: [200, 201, 409] },
  );
  if (criado.status === 409 && !/caixa aberto/i.test(criado.texto))
    throw new Error(`abrir caixa: 409 inesperado: ${criado.texto.slice(0, 200)}`);
  return { id: criado.json?.id ?? null, jaAberto: criado.status === 409 };
}

/** `--variante=alertas-desligados|alertas-ligados` (H13). */
export async function definirAlertas(sessao, ligado) {
  return sessao.patch(
    '/settings/branch',
    { enableOperationalAlerts: ligado },
    { esperado: 200 },
  );
}

async function variante(nome) {
  conferirNode();
  const conta = lerConta();
  await exigirApi(conta);
  const cliente = new ClienteApi({
    apiUrl: conta.apiUrl,
    origem: conta.painelUrl,
  });
  const gerente = new Sessao(cliente, conta.usuarios.gerente, 'gerente');
  if (nome !== 'alertas-desligados' && nome !== 'alertas-ligados')
    throw new Error(`variante desconhecida: ${nome}`);
  await definirAlertas(gerente, nome === 'alertas-ligados');
  log(`variante ${nome} aplicada.`);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const pedida = process.argv.slice(2).find((a) => a.startsWith('--variante='));
  const trabalho = pedida ? variante(pedida.split('=')[1]) : montar();
  trabalho.catch((erro) => {
    console.error(
      `${ROTULO} REPROVADO: ${erro instanceof Error ? erro.message : String(erro)}`,
    );
    if (erro?.detalhe) console.error(`  ${erro.detalhe}`);
    process.exitCode = 1;
  });
}
