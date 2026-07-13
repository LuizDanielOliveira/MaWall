import { Injectable, Logger } from '@nestjs/common';
import type { Projection } from './projection.types';

/**
 * Registro central das projeções vivas. Projeções concretas (em seus próprios
 * módulos) registram-se aqui no onModuleInit; o ProjectionScheduler lê daqui
 * para dirigir o catch-up. Evita o atrito de multi-providers cross-module.
 */
@Injectable()
export class ProjectionRegistry {
  private readonly logger = new Logger(ProjectionRegistry.name);
  private readonly projections = new Map<string, Projection>();

  register(projection: Projection): void {
    if (this.projections.has(projection.name)) {
      this.logger.warn(
        `Projection "${projection.name}" já registrada; ignorando duplicata`,
      );
      return;
    }
    this.projections.set(projection.name, projection);
    this.logger.log(`Projection registrada: ${projection.name}`);
  }

  all(): Projection[] {
    return [...this.projections.values()];
  }

  get(name: string): Projection | undefined {
    return this.projections.get(name);
  }
}
