import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FLEET_ROSTER, FLEET_ROSTER_EXEMPT } from './fleet-registry';
import { resolveComponent, resolveFleetRole } from './fleet-registry.service';

/**
 * CONTRATO DO ELENCO — o gate que impede um processo novo de nascer invisivel
 * para a sonda de mesmo-SHA.
 *
 * A lacuna que ele fecha ja aconteceu neste repositorio, com outro nome: o
 * servico `menu` ficou de fora dos `watchPatterns`, parou de receber build e
 * serviu um commit quatro atras — por quatro commits, sem que nada acusasse.
 * O elenco da frota tem exatamente a mesma fragilidade: alguem cria
 * `deploy/railway/worker-fiscal/`, o processo sobe, e a sonda continua verde
 * porque nunca soube que devia perguntar por ele.
 *
 * Entao a fonte da verdade aqui e o DISCO, nao a lista: o teste enumera
 * `deploy/railway/` e exige que cada servico esteja no elenco ou tenha uma
 * isencao escrita com motivo. Nao ha terceira saida.
 */

const RAILWAY_DIRECTORY = join(
  __dirname,
  '..',
  '..',
  '..',
  '..',
  'deploy',
  'railway',
);

function railwayServices(): string[] {
  return readdirSync(RAILWAY_DIRECTORY, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

describe('contrato do elenco da frota', () => {
  it('todo servico do Railway esta no elenco ou tem isencao com motivo', () => {
    const cadastrados = new Set(
      FLEET_ROSTER.map((entry) => entry.railwayService),
    );
    const isentos = new Set(Object.keys(FLEET_ROSTER_EXEMPT));

    const orfaos = railwayServices().filter(
      (service) => !cadastrados.has(service) && !isentos.has(service),
    );

    expect(orfaos).toEqual([]);
  });

  it('nenhuma linha do elenco aponta para servico que nao existe mais', () => {
    const noDisco = new Set(railwayServices());
    const fantasmas = FLEET_ROSTER.filter(
      (entry) => !noDisco.has(entry.railwayService),
    ).map((entry) => entry.railwayService);

    // Linha apontando para servico morto e pior que linha faltando: a sonda
    // passaria a exigir para sempre um processo que ninguem vai subir, e a
    // reprovacao permanente ensina a ignorar o gate.
    expect(fantasmas).toEqual([]);
  });

  it('isencao nao pode existir sem servico e nem sem motivo', () => {
    const noDisco = new Set(railwayServices());
    for (const [service, reason] of Object.entries(FLEET_ROSTER_EXEMPT)) {
      expect(noDisco.has(service)).toBe(true);
      expect(reason.trim().length).toBeGreaterThan(20);
    }
  });

  it('o componente de cada servico bate com o startCommand do manifesto', () => {
    // A parte que a lista sozinha nao garante: o elenco pode citar
    // `worker-outbound` enquanto o manifesto daquele servico sobe com
    // `lanes=analytics`. Aqui o componente e DERIVADO do comando real, pela
    // mesma funcao que o processo usa em producao.
    for (const entry of FLEET_ROSTER) {
      const manifest = readFileSync(
        join(RAILWAY_DIRECTORY, entry.railwayService, 'railway.json'),
        'utf8',
      );
      const start = (
        JSON.parse(manifest) as { deploy?: { startCommand?: string } }
      ).deploy?.startCommand;
      expect(typeof start).toBe('string');

      const environment: NodeJS.ProcessEnv = {};
      for (const [, key, value] of (start ?? '').matchAll(
        /\b(FLEET_PROCESS_ROLE|BACKGROUND_JOBS_ROLE|BACKGROUND_JOBS_WORKER_LANES|KAFKA_CONSUMER_ENABLED)=([^\s]+)/g,
      )) {
        environment[key] = value;
      }

      expect({
        service: entry.railwayService,
        component: resolveComponent(environment),
        role: resolveFleetRole(environment),
      }).toEqual({
        service: entry.railwayService,
        component: entry.component,
        role: entry.role,
      });
    }
  });
});
