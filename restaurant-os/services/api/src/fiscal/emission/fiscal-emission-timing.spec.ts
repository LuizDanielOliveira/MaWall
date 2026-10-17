import {
  authorizationTimeFromXml,
  FISCAL_RESUME_MAX_MS,
  FISCAL_RESUME_MIN_MS,
  fiscalResumeDue,
  fiscalResumeIntervalMs,
} from './fiscal-emission-timing';

/**
 * O RELOGIO DA EMISSAO (nota fiscal F3): o respiro da nota no meio cresce com
 * o tempo no meio, e a hora da autorizacao vem do protocolo do XML.
 */

const T0 = new Date('2026-10-16T15:00:00.000Z');
const at = (ms: number) => new Date(T0.getTime() + ms);
const MIN = 60_000;

describe('o respiro da nota no meio', () => {
  it('comeca em 1 min, cresce uma vez e meia por volta e para em 1 h', () => {
    expect(fiscalResumeIntervalMs(T0, T0)).toBe(FISCAL_RESUME_MIN_MS);
    expect(fiscalResumeIntervalMs(T0, at(2 * MIN))).toBe(FISCAL_RESUME_MIN_MS);
    expect(fiscalResumeIntervalMs(T0, at(10 * MIN))).toBe(5 * MIN);
    expect(fiscalResumeIntervalMs(T0, at(2 * 60 * MIN))).toBe(
      FISCAL_RESUME_MAX_MS,
    );
    expect(fiscalResumeIntervalMs(T0, at(3 * 24 * 60 * MIN))).toBe(
      FISCAL_RESUME_MAX_MS,
    );
    // Relogio torto (toque antes do comeco) nunca vira respiro negativo.
    expect(fiscalResumeIntervalMs(at(5 * MIN), T0)).toBe(FISCAL_RESUME_MIN_MS);
  });

  it('numa queda de 2 h a nota e olhada cerca de uma duzia de vezes, e cem voltas cobrem dias', () => {
    // A passada olha a nota assim que ela respira; cada olhada a toca.
    let touch = T0;
    let looks = 0;
    let now = T0;
    const end = at(2 * 60 * MIN);
    while (now.getTime() < end.getTime()) {
      now = new Date(now.getTime() + 30_000);
      if (fiscalResumeDue({ episodeStart: T0, lastTouch: touch }, now)) {
        looks += 1;
        touch = now;
      }
    }
    expect(looks).toBeGreaterThanOrEqual(8);
    expect(looks).toBeLessThanOrEqual(16);

    // 100 voltas (o teto de tentativas por conta) passam de 3 dias.
    touch = T0;
    for (let round = 0; round < 100; round += 1) {
      touch = new Date(touch.getTime() + fiscalResumeIntervalMs(T0, touch));
    }
    expect(touch.getTime() - T0.getTime()).toBeGreaterThan(3 * 24 * 60 * MIN);
  });

  it('a nota so volta depois do respiro, contado do ultimo toque', () => {
    const input = { episodeStart: T0, lastTouch: at(40 * MIN) };
    // 40 min no meio: respiro de 20 min.
    expect(fiscalResumeDue(input, at(59 * MIN))).toBe(false);
    expect(fiscalResumeDue(input, at(60 * MIN))).toBe(true);
  });
});

describe('a hora da autorizacao pelo XML', () => {
  const xml = (dhRecbto: string) =>
    Buffer.from(
      '<?xml version="1.0" encoding="UTF-8"?><nfeProc versao="4.00">' +
        '<NFe><infNFe><ide><dhEmi>2026-10-16T11:59:00-03:00</dhEmi></ide></infNFe></NFe>' +
        '<protNFe versao="4.00"><infProt><tpAmb>2</tpAmb>' +
        `<dhRecbto>${dhRecbto}</dhRecbto><nProt>135260000000001</nProt>` +
        '<cStat>100</cStat></infProt></protNFe></nfeProc>',
      'utf8',
    );

  it('le o dhRecbto do protocolo, com o fuso, e ignora o dhEmi da nota', () => {
    expect(authorizationTimeFromXml(xml('2026-10-16T12:00:05-03:00'))).toEqual(
      new Date('2026-10-16T15:00:05.000Z'),
    );
  });

  it('XML sem protocolo, ou hora fora da forma, nao inventa hora', () => {
    expect(
      authorizationTimeFromXml(
        Buffer.from('<?xml version="1.0"?><nfeProc versao="4.00"/>', 'utf8'),
      ),
    ).toBeNull();
    expect(authorizationTimeFromXml(xml('16/10/2026 12:00:05'))).toBeNull();
    expect(
      authorizationTimeFromXml(xml('2026-13-45T99:99:99-03:00')),
    ).toBeNull();
  });
});
