import { inspect } from 'node:util';
import { goldenJson } from '../../../test/provider-harness';
import { partnerDefinitelyRefused } from '../../integrations/contracts/integration-adapter';
import {
  FOCUS_NFE_HOMOLOGATION_HOST,
  FOCUS_NFE_PRODUCTION_HOST,
  FocusNfeClient,
  buildFocusCompanyBody,
  type FocusCompanyProfile,
} from './focus-nfe.client';
import {
  FAKE_FOCUS_UNSCRIPTED_CODE,
  FakeFocusNfeTransport,
  type FocusScript,
  type FocusScriptEntry,
} from './testing/focus-nfe.fake-transport';
import { FocusNfeError, type FocusNfeErrorKind } from './focus-nfe.port';
import {
  buildNfceBody,
  type FocusNfceBody,
  type NfceSale,
} from './nfce-payload';

type ResponseGolden = { origem: string; status: number; body: unknown };
type BodyGolden = { origem: string; corpo: Record<string, unknown> };

function response(name: string) {
  const golden = goldenJson<ResponseGolden>('focus-nfe', name);
  return { status: golden.status, body: golden.body };
}

/** O ref dos goldens de resposta. */
const REF = 'mw0f1e2d3c4b5a49788796a5b4c3d2e1f0';
/** Tokens falsos, de baixa entropia, so para o teste. */
const TOKEN = 'tokendeteste0000emissao';
const MASTER = 'tokendeteste0000master';
const PASSWORD = 'senha-falsa-de-teste';

const BODY: FocusNfceBody = {
  cnpj_emitente: '11222333000181',
  natureza_operacao: 'VENDA AO CONSUMIDOR',
  items: [],
  formas_pagamento: [],
};

/** Uma venda minima pelo montador real, em duas horas (o reenvio). */
const RESEND_SALE: NfceSale = {
  ref: REF,
  issuedAt: new Date('2026-10-16T23:15:00.000Z'),
  channel: 'COUNTER',
  origin: 'INTERNAL',
  emitter: {
    cnpj: '11222333000181',
    taxRegime: 1,
    state: 'SP',
    sefazEnvironment: 'HOMOLOGACAO',
    serviceFeeMode: 'OTHER_EXPENSES',
    deliveryFeeMode: 'OTHER_EXPENSES',
    residualLineMode: 'OTHER_EXPENSES',
    nonProductLineCodes: null,
  },
  lines: [
    {
      kind: 'PRODUCT',
      productId: '6f1c2a10-0000-4000-8000-000000000001',
      sku: 'XBURGER',
      description: 'X-Burger',
      quantity: 1,
      totalCents: 2500,
      productCodes: null,
      categoryCodes: {
        ncm: '21069090',
        cfop: '5102',
        csosn: '102',
        origin: 0,
        unit: 'UN',
      },
    },
  ],
  serviceFeeCents: 0,
  discountCents: 0,
  payments: [{ method: 'CASH', amountCents: 2500 }],
};

const RESEND = {
  first: buildNfceBody(RESEND_SALE).body,
  later: buildNfceBody({
    ...RESEND_SALE,
    issuedAt: new Date('2026-10-16T23:22:00.000Z'),
  }).body,
};

function client(script: FocusScript) {
  const transport = new FakeFocusNfeTransport(script);
  return { transport, focus: new FocusNfeClient(transport) };
}

async function failure(promise: Promise<unknown>): Promise<FocusNfeError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof FocusNfeError) return error;
    throw error;
  }
  throw new Error('A chamada devia ter falhado.');
}

/** Basic com o token como usuario e senha vazia. */
function basic(token: string) {
  return `Basic ${Buffer.from(`${token}:`).toString('base64')}`;
}

/** Nada do token nem do segredo em mensagem, pilha ou JSON do erro. */
function expectNoSecret(error: Error, ...secrets: string[]) {
  const dump = [
    error.message,
    error.stack ?? '',
    JSON.stringify(error),
    inspect(error),
  ].join('\n');
  for (const secret of secrets) expect(dump).not.toContain(secret);
}

describe('adaptador da Focus NFe (transporte falso)', () => {
  describe('emitir', () => {
    it('autorizada: POST sincrono com ref, Basic com o token da empresa e o corpo intacto', async () => {
      const { transport, focus } = client({
        issueNfce: [response('nfce-emitir-201-autorizado.json')],
      });
      const snapshot = await focus.issueNfce(
        { token: TOKEN },
        'HOMOLOGACAO',
        REF,
        BODY,
      );
      const [call] = transport.calls;
      expect(call.method).toBe('POST');
      expect(call.url).toBe(
        `${FOCUS_NFE_HOMOLOGATION_HOST}/v2/nfce?ref=${REF}`,
      );
      expect(call.headers?.Authorization).toBe(basic(TOKEN));
      expect(call.headers?.['Content-Type']).toBe('application/json');
      expect(call.body).toBe(JSON.stringify(BODY));
      expect(call.url).not.toContain(TOKEN);
      expect(snapshot).toEqual({
        ref: REF,
        status: 'AUTHORIZED',
        sefazStatus: '100',
        sefazMessage: 'Autorizado o uso da NF-e',
        accessKey: '41190612345678000123650010000000121743484310',
        number: 12,
        series: 1,
        protocol: '141190000000001',
        xmlUrl: `${FOCUS_NFE_HOMOLOGATION_HOST}/arquivos_development/12345678000123/201906/XMLs/41190612345678000123650010000000121743484310-nfe.xml`,
        danfeUrl: `${FOCUS_NFE_HOMOLOGATION_HOST}/notas_fiscais_consumidor/NFe41190612345678000123650010000000121743484310.html`,
        cancellationXmlUrl: null,
        qrCodeUrl:
          'http://www.fazenda.pr.gov.br/nfce/qrcode/?p=41190612345678000123650010000000121743484310|2|2|1|5E264C0E28D801197219894CDFCF2FCCC5237F08',
        consultUrl: 'http://www.fazenda.pr.gov.br/nfce/consulta',
        contingency: { offline: false, confirmed: false },
        rejectionFields: [],
      });
    });

    it.each([
      ['13526000000000001', '13526000000000001'],
      [135260000000001, '135260000000001'],
      [Number('13526000000000001'), null],
    ])(
      'preserva protocolo textual e recusa Number sem precisao (%s)',
      async (protocol, expected) => {
        const golden = response('nfce-emitir-201-autorizado.json');
        const { focus } = client({
          issueNfce: [
            {
              ...golden,
              body: {
                ...(golden.body as Record<string, unknown>),
                numero_protocolo: protocol,
              },
            },
          ],
        });
        const snapshot = await focus.issueNfce(
          { token: TOKEN },
          'HOMOLOGACAO',
          REF,
          BODY,
        );
        expect(snapshot.protocol).toBe(expected);
      },
    );

    it('producao vai para o host de producao', async () => {
      const { transport, focus } = client({
        issueNfce: [response('nfce-emitir-201-autorizado.json')],
      });
      const snapshot = await focus.issueNfce(
        { token: TOKEN },
        'PRODUCAO',
        REF,
        BODY,
      );
      expect(transport.calls[0].url).toBe(
        `${FOCUS_NFE_PRODUCTION_HOST}/v2/nfce?ref=${REF}`,
      );
      expect(snapshot.danfeUrl?.startsWith(FOCUS_NFE_PRODUCTION_HOST)).toBe(
        true,
      );
    });

    it('rejeitada pela SEFAZ e resposta, nao erro: situacao, codigo, mensagem e campos', async () => {
      const { focus } = client({
        issueNfce: [response('nfce-emitir-201-erro-autorizacao.json')],
      });
      const snapshot = await focus.issueNfce(
        { token: TOKEN },
        'HOMOLOGACAO',
        REF,
        BODY,
      );
      expect(snapshot.status).toBe('REJECTED');
      expect(snapshot.sefazStatus).toBe('704');
      expect(snapshot.sefazMessage).toBe(
        'Rejeicao: NFC-e com Data-Hora de emissao atrasada',
      );
      expect(snapshot.rejectionFields).toEqual(['data_emissao']);
      expect(snapshot.accessKey).toBeNull();
    });

    it('autorizada em contingencia ainda nao efetivada e CONTINGENCY', async () => {
      const { focus } = client({
        issueNfce: [response('nfce-emitir-201-contingencia.json')],
      });
      const snapshot = await focus.issueNfce(
        { token: TOKEN },
        'HOMOLOGACAO',
        REF,
        BODY,
      );
      expect(snapshot.status).toBe('CONTINGENCY');
      expect(snapshot.contingency).toEqual({ offline: true, confirmed: false });
      const efetivada = response('nfce-emitir-201-contingencia.json');
      (
        efetivada.body as Record<string, unknown>
      ).contingencia_offline_efetivada = true;
      const again = client({ issueNfce: [efetivada] });
      expect(
        (
          await again.focus.issueNfce(
            { token: TOKEN },
            'HOMOLOGACAO',
            REF,
            BODY,
          )
        ).status,
      ).toBe('AUTHORIZED');
    });

    it('situacao fora do mapa nao vira autorizada nem rejeitada: UNKNOWN_OUTCOME', async () => {
      const desconhecida = response('nfce-emitir-201-autorizado.json');
      (desconhecida.body as Record<string, unknown>).status = 'em_analise';
      const { focus } = client({ issueNfce: [desconhecida] });
      const error = await failure(
        focus.issueNfce({ token: TOKEN }, 'HOMOLOGACAO', REF, BODY),
      );
      expect(error.kind).toBe('UNKNOWN_OUTCOME');
      expect(error.origin).toBe('UNKNOWN_STATUS');
      expect(error.retryable).toBe(true);
    });

    it('resposta com o ref de outra nota e defeito, nunca o retrato desta', async () => {
      const outra = response('nfce-emitir-201-autorizado.json');
      (outra.body as Record<string, unknown>).ref =
        'mw00000000000000000000000000000000';
      const { focus } = client({ issueNfce: [outra] });
      const error = await failure(
        focus.issueNfce({ token: TOKEN }, 'HOMOLOGACAO', REF, BODY),
      );
      expect(error.kind).toBe('UNKNOWN_OUTCOME');
      expect(error.origin).toBe('MALFORMED');
    });

    it('ref fora da forma da casa e token invalido sao recusados antes da rede', async () => {
      const { transport, focus } = client({
        issueNfce: [response('nfce-emitir-201-autorizado.json')],
      });
      const badRef = await failure(
        focus.issueNfce(
          { token: TOKEN },
          'HOMOLOGACAO',
          'referencia_000899',
          BODY,
        ),
      );
      expect(badRef.kind).toBe('INVALID_REQUEST');
      expect(badRef.fields).toEqual(['ref']);
      expect(badRef.neverDispatched).toBe(true);
      const badToken = await failure(
        focus.issueNfce({ token: 'a b' }, 'HOMOLOGACAO', REF, BODY),
      );
      expect(badToken.kind).toBe('UNAUTHORIZED');
      expect(badToken.origin).toBe('PREFLIGHT');
      expect(transport.calls).toHaveLength(0);
    });
  });

  describe('recusas mapeadas para codigos estruturados', () => {
    const cases: Array<[string, FocusNfeErrorKind, string | null, boolean]> = [
      [
        'erro-400-requisicao-invalida.json',
        'INVALID_REQUEST',
        'requisicao_invalida',
        false,
      ],
      ['erro-401-html.json', 'UNAUTHORIZED', null, false],
      [
        'erro-403-permissao-negada.json',
        'FORBIDDEN',
        'permissao_negada',
        false,
      ],
      [
        'erro-404-nfce-nao-encontrada.json',
        'NOT_FOUND',
        'nfce_nao_encontrada',
        false,
      ],
      [
        'erro-415-formato-invalido.json',
        'INVALID_REQUEST',
        'formato_invalido',
        false,
      ],
      [
        'erro-422-pending-operation.json',
        'PENDING_OPERATION',
        'pending_operation',
        true,
      ],
      [
        'erro-422-nfe-nao-autorizada.json',
        'NOT_AUTHORIZED',
        'nfe_nao_autorizada',
        false,
      ],
      [
        'erro-422-empresa-nao-configurada.json',
        'NOT_CONFIGURED',
        'empresa_nao_configurada',
        false,
      ],
      [
        'erro-422-erro-validacao-schema.json',
        'VALIDATION',
        'erro_validacao_schema',
        false,
      ],
    ];

    it.each(cases)('%s -> %s', async (name, kind, providerCode, retryable) => {
      const golden = response(name);
      const { focus } = client({ issueNfce: [golden] });
      const error = await failure(
        focus.issueNfce({ token: TOKEN }, 'HOMOLOGACAO', REF, BODY),
      );
      expect(error.kind).toBe(kind);
      expect(error.code).toBe(`FOCUS_NFE_${kind}`);
      expect(error.httpStatus).toBe(golden.status);
      expect(error.providerCode).toBe(providerCode);
      expect(error.retryable).toBe(retryable);
      expect(error.origin).toBe('HTTP');
      expectNoSecret(error, TOKEN);
    });

    it('o erro de validacao diz ONDE (campo) e nunca ecoa a mensagem, que pode trazer CPF', async () => {
      const { focus } = client({
        issueNfce: [response('erro-422-erro-validacao-schema.json')],
      });
      const error = await failure(
        focus.issueNfce({ token: TOKEN }, 'HOMOLOGACAO', REF, BODY),
      );
      expect(error.fields).toEqual(['data_emissao', 'cpf_destinatario']);
      expectNoSecret(error, '52998224725', 'nao pode ser vazio');
    });

    it('5xx e 429 sao repetiveis; 5xx e TRANSIENT, 429 e RATE_LIMITED', async () => {
      const { focus } = client({
        issueNfce: [
          { status: 503, body: '<html>' },
          { status: 429, body: null },
        ],
      });
      const first = await failure(
        focus.issueNfce({ token: TOKEN }, 'HOMOLOGACAO', REF, BODY),
      );
      expect([first.kind, first.retryable]).toEqual(['TRANSIENT', true]);
      const second = await failure(
        focus.issueNfce({ token: TOKEN }, 'HOMOLOGACAO', REF, BODY),
      );
      expect([second.kind, second.retryable]).toEqual(['RATE_LIMITED', true]);
    });

    it('prazo estourado, reenvio do mesmo ref e already_processed: o adaptador consulta e devolve a nota autorizada', async () => {
      const authorized = response('nfce-emitir-201-autorizado.json');
      const { transport, focus } = client({
        issueNfce: [
          { kind: 'timeout' },
          response('erro-422-already-processed.json'),
        ],
        // A consulta devolve o mesmo retrato da emissao (status 200).
        getNfce: [{ status: 200, body: authorized.body }],
      });
      const lost = await failure(
        focus.issueNfce({ token: TOKEN }, 'HOMOLOGACAO', REF, RESEND.first),
      );
      expect(lost.kind).toBe('UNKNOWN_OUTCOME');
      expect(lost.origin).toBe('TRANSPORT');
      expect(lost.neverDispatched).toBe(false);
      expect(lost.retryable).toBe(true);
      expect(partnerDefinitelyRefused(lost)).toBe(false);
      // O reenvio monta o corpo de novo com hora nova (rejeicao 704): a
      // idempotencia vem do ref na URL, nao dos bytes.
      const snapshot = await focus.issueNfce(
        { token: TOKEN },
        'HOMOLOGACAO',
        REF,
        RESEND.later,
      );
      expect(snapshot.status).toBe('AUTHORIZED');
      expect(snapshot.accessKey).toBe(
        '41190612345678000123650010000000121743484310',
      );
      expect(snapshot.protocol).toBe('141190000000001');
      const [first, second] = transport.callsTo('issueNfce');
      expect(second.url).toBe(first.url);
      const sent = [first, second].map(
        (call) => JSON.parse(String(call.body)) as Record<string, unknown>,
      );
      expect(sent[0].data_emissao).not.toBe(sent[1].data_emissao);
      expect({ ...sent[1], data_emissao: null }).toEqual({
        ...sent[0],
        data_emissao: null,
      });
      const [consult] = transport.callsTo('getNfce');
      expect(consult.url).toBe(
        `${FOCUS_NFE_HOMOLOGATION_HOST}/v2/nfce/${REF}?completa=0`,
      );
      expect(consult.headers?.Authorization).toBe(basic(TOKEN));
      transport.assertEveryCallScripted();
    });

    it('already_processed com a consulta falhando: ALREADY_PROCESSED repetivel, nunca recusa definitiva', async () => {
      const consults: FocusScriptEntry[] = [
        { kind: 'timeout' },
        { kind: 'never-dispatched' },
        response('erro-404-nfce-nao-encontrada.json'),
      ];
      for (const consult of consults) {
        const { transport, focus } = client({
          issueNfce: [response('erro-422-already-processed.json')],
          getNfce: [consult],
        });
        const error = await failure(
          focus.issueNfce({ token: TOKEN }, 'HOMOLOGACAO', REF, BODY),
        );
        expect(error.kind).toBe('ALREADY_PROCESSED');
        expect(error.code).toBe('FOCUS_NFE_ALREADY_PROCESSED');
        expect(error.providerCode).toBe('already_processed');
        expect(error.httpStatus).toBe(422);
        expect(error.origin).toBe('HTTP');
        expect(error.retryable).toBe(true);
        // A emissao saiu e a nota existe: o "nao saiu" da consulta nao vaza.
        expect(error.neverDispatched).toBe(false);
        expect(partnerDefinitelyRefused(error)).toBe(false);
        expect(transport.callsTo('getNfce')).toHaveLength(1);
        expectNoSecret(error, TOKEN);
      }
    });

    it('recusado antes do fio (disjuntor): TRANSIENT com a garantia de que nao saiu', async () => {
      const { focus } = client({ issueNfce: [{ kind: 'never-dispatched' }] });
      const error = await failure(
        focus.issueNfce({ token: TOKEN }, 'HOMOLOGACAO', REF, BODY),
      );
      expect(error.kind).toBe('TRANSIENT');
      expect(error.neverDispatched).toBe(true);
    });
  });

  describe('consultar', () => {
    it('cancelada: protocolo e o XML do cancelamento', async () => {
      const { transport, focus } = client({
        getNfce: [response('nfce-consultar-200-cancelado.json')],
      });
      const snapshot = await focus.getNfce({ token: TOKEN }, 'PRODUCAO', REF);
      expect(transport.calls[0].method).toBe('GET');
      expect(transport.calls[0].url).toBe(
        `${FOCUS_NFE_PRODUCTION_HOST}/v2/nfce/${REF}?completa=0`,
      );
      expect(transport.calls[0].body).toBeUndefined();
      expect(snapshot.status).toBe('CANCELLED');
      expect(snapshot.protocol).toBe('141190000000002');
      expect(snapshot.cancellationXmlUrl).toBe(
        `${FOCUS_NFE_PRODUCTION_HOST}/arquivos_development/12345678000123/201906/XMLs/41190612345678000123650010000000121743484310-can.xml`,
      );
    });

    it('em processamento e PROCESSING, sem chave nem numero', async () => {
      const { focus } = client({
        getNfce: [response('nfce-consultar-200-processando.json')],
      });
      const snapshot = await focus.getNfce(
        { token: TOKEN },
        'HOMOLOGACAO',
        REF,
      );
      expect(snapshot.status).toBe('PROCESSING');
      expect([snapshot.accessKey, snapshot.number]).toEqual([null, null]);
    });

    it('404 e NOT_FOUND', async () => {
      const { focus } = client({
        getNfce: [response('erro-404-nfce-nao-encontrada.json')],
      });
      const error = await failure(
        focus.getNfce({ token: TOKEN }, 'HOMOLOGACAO', REF),
      );
      expect(error.kind).toBe('NOT_FOUND');
    });
  });

  /*
   * FS-4b: o XML autorizado vai para o armazenamento privado. O Basic leva o
   * token da empresa, entao o endereco do retrato e conferido: so o host da
   * Focus do ambiente, so https, sem usuario embutido.
   */
  describe('baixar o XML', () => {
    const XML = '<?xml version="1.0"?><nfeProc versao="4.00"/>';
    const PATH = '/arquivos/11222333000181/202610/XMLs/chave-nfe.xml';

    it('no host do ambiente: GET com o Basic da empresa e os bytes como vieram', async () => {
      const { transport, focus } = client({
        downloadXml: [{ status: 200, body: XML }],
      });
      const bytes = await focus.downloadXml(
        { token: TOKEN },
        'HOMOLOGACAO',
        `${FOCUS_NFE_HOMOLOGATION_HOST}${PATH}`,
      );
      expect(bytes.toString('utf8')).toBe(XML);
      expect(transport.calls).toHaveLength(1);
      expect(transport.calls[0]).toMatchObject({
        method: 'GET',
        url: `${FOCUS_NFE_HOMOLOGATION_HOST}${PATH}`,
      });
      expect(transport.calls[0].headers?.Authorization).toBe(basic(TOKEN));
    });

    it('outro host, o host do outro ambiente, http ou usuario embutido: o token nem sai', async () => {
      const { transport, focus } = client({});
      for (const url of [
        `https://atacante.example.com${PATH}`,
        `${FOCUS_NFE_PRODUCTION_HOST}${PATH}`,
        `${FOCUS_NFE_HOMOLOGATION_HOST.replace('https:', 'http:')}${PATH}`,
        `${FOCUS_NFE_HOMOLOGATION_HOST.replace('https://', 'https://eu:senha@')}${PATH}`,
        'nao e endereco',
      ]) {
        const error = await failure(
          focus.downloadXml({ token: TOKEN }, 'HOMOLOGACAO', url),
        );
        expect(error.kind).toBe('INVALID_REQUEST');
        expectNoSecret(error, TOKEN);
      }
      expect(transport.calls).toHaveLength(0);
    });

    it('corpo vazio e desfecho incerto (o job tenta de novo); 404 e NOT_FOUND', async () => {
      const { focus } = client({
        downloadXml: [
          { status: 200, body: '' },
          response('erro-404-nfce-nao-encontrada.json'),
        ],
      });
      const url = `${FOCUS_NFE_HOMOLOGATION_HOST}${PATH}`;
      const vazio = await failure(
        focus.downloadXml({ token: TOKEN }, 'HOMOLOGACAO', url),
      );
      expect([vazio.kind, vazio.retryable]).toEqual(['UNKNOWN_OUTCOME', true]);
      const ausente = await failure(
        focus.downloadXml({ token: TOKEN }, 'HOMOLOGACAO', url),
      );
      expect(ausente.kind).toBe('NOT_FOUND');
    });
  });

  describe('cancelar', () => {
    const JUSTIFICATIVA = 'Cliente desistiu do pedido no balcao';

    it('cancelada: DELETE com a justificativa, protocolo e XML', async () => {
      const { transport, focus } = client({
        cancelNfce: [response('nfce-cancelar-200-cancelado.json')],
      });
      const snapshot = await focus.cancelNfce(
        { token: TOKEN },
        'HOMOLOGACAO',
        REF,
        `  ${JUSTIFICATIVA}  `,
      );
      expect(transport.calls[0].method).toBe('DELETE');
      expect(transport.calls[0].url).toBe(
        `${FOCUS_NFE_HOMOLOGATION_HOST}/v2/nfce/${REF}`,
      );
      expect(transport.calls[0].body).toBe(
        JSON.stringify({ justificativa: JUSTIFICATIVA }),
      );
      expect(snapshot).toEqual({
        ref: REF,
        status: 'CANCELLED',
        sefazStatus: '135',
        sefazMessage: 'Evento registrado e vinculado a NF-e',
        cancellationXmlUrl: `${FOCUS_NFE_HOMOLOGATION_HOST}/arquivos_development/12345678000123/201906/XMLs/41190612345678000123650010000000121743484310-can.xml`,
        protocol: '141190000000002',
      });
    });

    it('fora do prazo: a SEFAZ recusa e o retrato diz CANCEL_REJECTED com o codigo', async () => {
      const { focus } = client({
        cancelNfce: [response('nfce-cancelar-200-erro-cancelamento.json')],
      });
      const snapshot = await focus.cancelNfce(
        { token: TOKEN },
        'HOMOLOGACAO',
        REF,
        JUSTIFICATIVA,
      );
      expect([snapshot.status, snapshot.sefazStatus]).toEqual([
        'CANCEL_REJECTED',
        '501',
      ]);
    });

    it('reenvio do cancelamento (already_processed): o adaptador consulta e devolve CANCELLED', async () => {
      const { transport, focus } = client({
        cancelNfce: [response('erro-422-already-processed.json')],
        getNfce: [response('nfce-consultar-200-cancelado.json')],
      });
      const snapshot = await focus.cancelNfce(
        { token: TOKEN },
        'HOMOLOGACAO',
        REF,
        JUSTIFICATIVA,
      );
      expect(snapshot).toEqual({
        ref: REF,
        status: 'CANCELLED',
        sefazStatus: '135',
        sefazMessage: 'Evento registrado e vinculado a NF-e',
        cancellationXmlUrl: `${FOCUS_NFE_HOMOLOGATION_HOST}/arquivos_development/12345678000123/201906/XMLs/41190612345678000123650010000000121743484310-can.xml`,
        protocol: '141190000000002',
      });
      expect(transport.callsTo('getNfce')).toHaveLength(1);
      transport.assertEveryCallScripted();
    });

    it('already_processed no cancelamento com consulta que nao diz cancelada: nao vira cancelada', async () => {
      const { focus } = client({
        cancelNfce: [response('erro-422-already-processed.json')],
        getNfce: [response('nfce-consultar-200-processando.json')],
      });
      const error = await failure(
        focus.cancelNfce({ token: TOKEN }, 'HOMOLOGACAO', REF, JUSTIFICATIVA),
      );
      expect([error.kind, error.retryable]).toEqual([
        'ALREADY_PROCESSED',
        true,
      ]);
      expect(partnerDefinitelyRefused(error)).toBe(false);
    });

    it('nota nao autorizada: NOT_AUTHORIZED', async () => {
      const { focus } = client({
        cancelNfce: [response('erro-422-nfe-nao-autorizada.json')],
      });
      const error = await failure(
        focus.cancelNfce({ token: TOKEN }, 'HOMOLOGACAO', REF, JUSTIFICATIVA),
      );
      expect(error.kind).toBe('NOT_AUTHORIZED');
    });

    it('justificativa fora de 15 a 255 caracteres nem sai', async () => {
      const { transport, focus } = client({
        cancelNfce: [response('nfce-cancelar-200-cancelado.json')],
      });
      for (const reason of ['curta demais', 'x'.repeat(256)]) {
        const error = await failure(
          focus.cancelNfce({ token: TOKEN }, 'HOMOLOGACAO', REF, reason),
        );
        expect(error.kind).toBe('INVALID_REQUEST');
        expect(error.fields).toEqual(['justificativa']);
      }
      expect(transport.calls).toHaveLength(0);
    });
  });

  describe('empresa (Token Master, so em producao)', () => {
    const PROFILE: FocusCompanyProfile = {
      cnpj: '11222333000181',
      stateRegistration: '110042490114',
      taxRegime: 1,
      legalName: 'Restaurante Exemplo Ltda',
      tradeName: 'Cantina Exemplo',
      addressStreet: 'Avenida Paulista',
      addressNumber: '1000',
      addressComplement: null,
      addressDistrict: 'Bela Vista',
      addressPostalCode: '01310100',
      cityIbgeCode: '3550308',
      cityName: 'Sao Paulo',
      state: 'SP',
      nfceSeries: 1,
    };
    const SECRETS = {
      certificate: { base64: 'RkFLRS1QRlgtREUtVEVTVEU=', password: PASSWORD },
      csc: {
        production: { id: '000001', code: 'ABCDEF0123456789ABCD' },
        homologation: { id: '000002', code: '0123456789ABCDEF0123' },
      },
    };

    it('o corpo da empresa e o golden byte a byte', () => {
      const body = buildFocusCompanyBody(PROFILE, SECRETS);
      expect(JSON.stringify(body)).toBe(
        JSON.stringify(
          goldenJson<BodyGolden>('focus-nfe', 'empresa-corpo.json').corpo,
        ),
      );
    });

    it('IE com zero a esquerda vai como texto; sem segredo, o corpo nao leva certificado nem CSC', () => {
      const body = buildFocusCompanyBody({
        ...PROFILE,
        stateRegistration: '0623079040081',
      });
      expect(body.inscricao_estadual).toBe('0623079040081');
      expect(Object.keys(body)).not.toContain('arquivo_certificado_base64');
      expect(Object.keys(body)).not.toContain('senha_certificado');
      expect(Object.keys(body)).not.toContain('csc_nfce_producao');
    });

    it('proximo numero da serie que a filial ja usa vai como texto; fora de 1 a 999999999 e recusado', () => {
      const body = buildFocusCompanyBody(
        PROFILE,
        {},
        { nextProductionNumber: 1532, nextHomologationNumber: null },
      );
      expect(body.proximo_numero_nfce_producao).toBe('1532');
      expect(Object.keys(body)).not.toContain(
        'proximo_numero_nfce_homologacao',
      );
      for (const wrong of [0, 1.5, 1_000_000_000]) {
        let caught: unknown = null;
        try {
          buildFocusCompanyBody(PROFILE, {}, { nextHomologationNumber: wrong });
        } catch (error) {
          caught = error;
        }
        expect(caught).toBeInstanceOf(FocusNfeError);
        expect((caught as FocusNfeError).fields).toEqual([
          'nextHomologationNumber',
        ]);
      }
    });

    it('cadastro incompleto ou segredo torto e recusado antes da rede, com os campos', () => {
      let error: unknown = null;
      try {
        buildFocusCompanyBody(
          { ...PROFILE, cityName: null, addressNumber: ' ' },
          { ...SECRETS, csc: { production: { id: 'abc', code: 'curto' } } },
        );
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(FocusNfeError);
      expect((error as FocusNfeError).fields).toEqual([
        'addressNumber',
        'cityName',
        'csc.production',
      ]);
    });

    it('cria com dry_run no host de producao e o Token Master no Basic', async () => {
      const { transport, focus } = client({
        createCompany: [response('empresa-criar-200.json')],
      });
      const body = buildFocusCompanyBody(PROFILE, SECRETS);
      const snapshot = await focus.createCompany({ token: MASTER }, body, {
        dryRun: true,
      });
      expect(transport.calls[0].method).toBe('POST');
      expect(transport.calls[0].url).toBe(
        `${FOCUS_NFE_PRODUCTION_HOST}/v2/empresas?dry_run=1`,
      );
      expect(transport.calls[0].headers?.Authorization).toBe(basic(MASTER));
      expect(snapshot.id).toBe('123');
      expect(snapshot.cnpj).toBe('11222333000181');
      expect(snapshot.certificateValidUntil).toBe('2025-04-01T18:03:25.000Z');
      expect(snapshot.certificateCnpj).toBe('11222333000181');
      // Tokens vazios no exemplo da documentacao: nulos honestos.
      expect(snapshot.tokens.production).toBeNull();
    });

    it('simulacao (dry_run) que volta sem id e validacao que passou, nao resposta torta', async () => {
      // Forma da resposta da simulacao A CONFIRMAR no T2: aqui, sem id.
      const simulated = {
        status: 200,
        body: { cnpj: '11222333000181', habilita_nfce: true },
      };
      const { focus } = client({
        createCompany: [simulated],
        updateCompany: [simulated],
      });
      const body = buildFocusCompanyBody(PROFILE, SECRETS);
      const created = await focus.createCompany({ token: MASTER }, body, {
        dryRun: true,
      });
      expect([created.id, created.dryRun, created.cnpj]).toEqual([
        null,
        true,
        '11222333000181',
      ]);
      const updated = await focus.updateCompany(
        { token: MASTER },
        '123',
        body,
        {
          dryRun: true,
        },
      );
      expect([updated.id, updated.dryRun]).toEqual([null, true]);
    });

    it('fora da simulacao, resposta sem id continua fora do contrato', async () => {
      const { focus } = client({
        createCompany: [{ status: 201, body: { cnpj: '11222333000181' } }],
      });
      const error = await failure(
        focus.createCompany(
          { token: MASTER },
          buildFocusCompanyBody(PROFILE, SECRETS),
          { dryRun: false },
        ),
      );
      expect([error.kind, error.origin]).toEqual([
        'UNKNOWN_OUTCOME',
        'MALFORMED',
      ]);
    });

    it('CEP sem zero a esquerda vai como inteiro; com zero, como texto de 8 digitos', () => {
      expect(
        buildFocusCompanyBody({ ...PROFILE, addressPostalCode: '80010000' })
          .cep,
      ).toBe(80010000);
      expect(buildFocusCompanyBody(PROFILE).cep).toBe('01310100');
    });

    it('os tokens devolvidos nunca aparecem em JSON nem em inspect do retrato', async () => {
      const comTokens = response('empresa-criar-200.json');
      Object.assign(comTokens.body as Record<string, unknown>, {
        token_producao: 'tokenproducao00000000aaaa',
        token_homologacao: 'tokenhomologacao000000bbbb',
      });
      const { focus } = client({ createCompany: [comTokens] });
      const snapshot = await focus.createCompany(
        { token: MASTER },
        {},
        { dryRun: false },
      );
      expect(snapshot.tokens.production).toBe('tokenproducao00000000aaaa');
      const dump = `${JSON.stringify(snapshot)}\n${inspect(snapshot, { depth: 5 })}`;
      expect(dump).not.toContain('tokenproducao00000000aaaa');
      expect(dump).not.toContain('tokenhomologacao000000bbbb');
      expect(dump).toContain('[REDACTED]');
    });

    it('certificado vencido: CERTIFICATE_REJECTED, sem senha nem certificado no erro', async () => {
      const { transport, focus } = client({
        createCompany: [response('empresa-criar-422-certificado-vencido.json')],
      });
      const body = buildFocusCompanyBody(PROFILE, SECRETS);
      const error = await failure(
        focus.createCompany({ token: MASTER }, body, { dryRun: true }),
      );
      expect(error.kind).toBe('CERTIFICATE_REJECTED');
      expect(error.fields).toEqual(['arquivo_certificado_base64']);
      expect(transport.calls[0].body).toContain(PASSWORD);
      expectNoSecret(error, PASSWORD, 'RkFLRS1QRlgtREUtVEVTVEU=', MASTER);
    });

    it('atualiza e consulta pelo id; id fora do formato nem sai', async () => {
      const { transport, focus } = client({
        updateCompany: [response('empresa-criar-200.json')],
        getCompany: [response('empresa-criar-200.json')],
      });
      await focus.updateCompany(
        { token: MASTER },
        '123',
        { habilita_nfce: true },
        { dryRun: false },
      );
      await focus.getCompany({ token: MASTER }, '123');
      expect(
        transport.calls.map((call) => `${call.method} ${call.url}`),
      ).toEqual([
        `PUT ${FOCUS_NFE_PRODUCTION_HOST}/v2/empresas/123`,
        `GET ${FOCUS_NFE_PRODUCTION_HOST}/v2/empresas/123`,
      ]);
      const error = await failure(
        focus.getCompany({ token: MASTER }, '../nfce'),
      );
      expect(error.origin).toBe('PREFLIGHT');
      expect(transport.calls).toHaveLength(2);
    });

    it('o duble responde rota sem roteiro com recusa propria, nao repetivel, e acusa a chamada', async () => {
      const { transport, focus } = client({});
      const error = await failure(
        focus.issueNfce({ token: TOKEN }, 'HOMOLOGACAO', REF, BODY),
      );
      expect([error.kind, error.retryable, error.providerCode]).toEqual([
        'INVALID_REQUEST',
        false,
        FAKE_FOCUS_UNSCRIPTED_CODE,
      ]);
      expect(transport.unscripted).toEqual(['POST issueNfce']);
      expect(() => transport.assertEveryCallScripted()).toThrow(
        'POST issueNfce',
      );
    });

    it('Token Master recusado (401 em HTML) e UNAUTHORIZED sem vazar o token', async () => {
      const { focus } = client({
        getCompany: [response('erro-401-html.json')],
      });
      const error = await failure(focus.getCompany({ token: MASTER }, '123'));
      expect(error.kind).toBe('UNAUTHORIZED');
      expectNoSecret(error, MASTER);
    });
  });
});
