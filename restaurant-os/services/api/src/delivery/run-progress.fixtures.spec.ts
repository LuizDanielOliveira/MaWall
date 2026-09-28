import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  computeRunProgress,
  type ProgressRunHead,
  type ProgressStop,
} from './run-progress';

/**
 * AS FIXTURES DE PARIDADE DA REFERENCIA OPERACIONAL (Entregas V3 5.4,
 * V3-RUN09).
 *
 * `test/fixtures/run-progress/*.json` guarda cenarios do roteiro (§2.4 do
 * projeto do inc. 5) com a SAIDA esperada do servidor. Este spec prova que a
 * funcao do servidor produz exatamente essa saida; o painel web le os MESMOS
 * arquivos (`apps/web/src/lib/a-corrida-do-servidor-no-mapa.test.mjs`) e prova
 * que o mapa desenha e anima o que ela diz. Um lado nao muda sem o outro.
 */

type FixtureStop = Omit<
  ProgressStop,
  | 'dispatchedAt'
  | 'arrivedAt'
  | 'deliveredAt'
  | 'courierReportedDeliveredAt'
  | 'cancelledAt'
  | 'returnedAt'
  | 'hasRouteGeometry'
  | 'hasReturnGeometry'
> & {
  dispatchedAt: string | null;
  arrivedAt: string | null;
  deliveredAt: string | null;
  courierReportedDeliveredAt: string | null;
  cancelledAt: string | null;
  returnedAt: string | null;
  routeGeometry: [number, number][] | null;
  returnGeometry: [number, number][] | null;
};

interface Fixture {
  scenario: string;
  criteria: string[];
  run: {
    dispatchedAt: string;
    planRevision: number;
    planAppliedAt: string | null;
    planStartState: 'ON_PLAN' | 'UNCERTAIN' | null;
    returnedAt: string | null;
    courierReportedReturnAt: string | null;
    closedAt: string | null;
  };
  stops: FixtureStop[];
  expected: unknown;
}

const DIR = join(__dirname, '..', '..', 'test', 'fixtures', 'run-progress');
const date = (iso: string | null) => (iso ? new Date(iso) : null);
const drawn = (geometry: [number, number][] | null) =>
  Array.isArray(geometry) && geometry.length >= 2;

function head(run: Fixture['run']): ProgressRunHead {
  return {
    dispatchedAt: new Date(run.dispatchedAt),
    planRevision: run.planRevision,
    planAppliedAt: date(run.planAppliedAt),
    planStartState: run.planStartState,
    returnedAt: date(run.returnedAt),
    courierReportedReturnAt: date(run.courierReportedReturnAt),
    closedAt: date(run.closedAt),
  };
}

function progressStop(stop: FixtureStop): ProgressStop {
  const { routeGeometry, returnGeometry, ...rest } = stop;
  return {
    ...rest,
    dispatchedAt: date(stop.dispatchedAt),
    arrivedAt: date(stop.arrivedAt),
    deliveredAt: date(stop.deliveredAt),
    courierReportedDeliveredAt: date(stop.courierReportedDeliveredAt),
    cancelledAt: date(stop.cancelledAt),
    returnedAt: date(stop.returnedAt),
    hasRouteGeometry: drawn(routeGeometry),
    hasReturnGeometry: drawn(returnGeometry),
  };
}

const files = readdirSync(DIR)
  .filter((name) => name.endsWith('.json'))
  .sort();

describe('fixtures de paridade da referencia operacional', () => {
  it('existem, e cobrem RUN04, RUN05 e RUN06', () => {
    const criteria = new Set(
      files.flatMap(
        (name) =>
          (JSON.parse(readFileSync(join(DIR, name), 'utf8')) as Fixture)
            .criteria,
      ),
    );
    expect(files.length).toBeGreaterThanOrEqual(5);
    expect([...criteria].sort()).toEqual(['V3-RUN04', 'V3-RUN05', 'V3-RUN06']);
  });

  it.each(files)(
    '%s: o servidor calcula exatamente a saida gravada',
    (name) => {
      const fixture = JSON.parse(
        readFileSync(join(DIR, name), 'utf8'),
      ) as Fixture;
      const progress = computeRunProgress({
        run: head(fixture.run),
        stops: fixture.stops.map(progressStop),
        startPoint: null,
        planStopIds: null,
      });
      expect(JSON.parse(JSON.stringify(progress))).toEqual(fixture.expected);
    },
  );
});
