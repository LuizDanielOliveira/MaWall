import { createServer, type Server } from 'node:http';
import { BackgroundJobsService } from './background-jobs/background-jobs.service';
import { KafkaInboxConsumerService } from './domain-events/kafka-inbox-consumer.service';
import { RedisRealtimeEffectPublisher } from './domain-events/redis-realtime-effect.publisher';

type WorkerContext = {
  get<T>(token: unknown, options?: { strict?: boolean }): T;
};

export type WorkerHealthHandle = { close(): Promise<void> };

export async function startWorkerHealthServer(
  application: WorkerContext,
  environment: NodeJS.ProcessEnv = process.env,
): Promise<WorkerHealthHandle> {
  const background = application.get<BackgroundJobsService>(
    BackgroundJobsService,
    { strict: false },
  );
  const kafkaConsumer = application.get<KafkaInboxConsumerService>(
    KafkaInboxConsumerService,
    { strict: false },
  );
  const realtime = application.get<RedisRealtimeEffectPublisher>(
    RedisRealtimeEffectPublisher,
    { strict: false },
  );
  const port = safePort(environment.PORT);
  const kafkaProfile = environment.KAFKA_CONSUMER_ENABLED === 'true';

  const server = createServer((request, response) => {
    if (request.method !== 'GET') {
      response.writeHead(405).end();
      return;
    }
    if (request.url === '/health/live') {
      json(response, 200, { status: 'live' });
      return;
    }
    if (request.url !== '/health/ready') {
      response.writeHead(404).end();
      return;
    }

    const ready = workerReadiness({
      kafkaProfile,
      kafkaState: kafkaConsumer.status().state,
      realtimeReady: realtime.isReady(),
      backgroundReady: background.status().ready,
    });
    json(response, ready ? 200 : 503, {
      status: ready ? 'ready' : 'not-ready',
      component: kafkaProfile ? 'kafka-consumer' : 'background-worker',
    });
  });
  await listen(server, port);
  return { close: () => close(server) };
}

export function workerReadiness(input: {
  kafkaProfile: boolean;
  kafkaState: ReturnType<KafkaInboxConsumerService['status']>['state'];
  realtimeReady: boolean;
  backgroundReady: boolean;
}) {
  return input.kafkaProfile
    ? input.kafkaState === 'up' && input.realtimeReady
    : input.backgroundReady;
}

function safePort(value: string | undefined): number {
  const port = Number(value ?? 3000);
  return Number.isSafeInteger(port) && port > 0 && port <= 65_535 ? port : 3000;
}

function json(
  response: import('node:http').ServerResponse,
  status: number,
  value: Record<string, string>,
) {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  response.end(JSON.stringify(value));
}

function listen(server: Server, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error) => reject(error);
    server.once('error', onError);
    server.listen(port, '0.0.0.0', () => {
      server.off('error', onError);
      resolve();
    });
  });
}

function close(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections?.();
  });
}
