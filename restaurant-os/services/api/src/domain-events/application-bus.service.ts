import { Injectable } from '@nestjs/common';

export interface ApplicationHandler<TMessage, TResult> {
  execute(message: TMessage): Promise<TResult>;
}

@Injectable()
export class CommandBus {
  private readonly handlers = new Map<
    string,
    ApplicationHandler<unknown, unknown>
  >();

  register<TCommand, TResult>(
    commandName: string,
    handler: ApplicationHandler<TCommand, TResult>,
  ) {
    this.handlers.set(
      commandName,
      handler as ApplicationHandler<unknown, unknown>,
    );
  }

  async execute<TCommand, TResult>(commandName: string, command: TCommand) {
    const handler = this.handlers.get(commandName);

    if (!handler) {
      throw new Error(`Command handler not registered: ${commandName}`);
    }

    return handler.execute(command) as Promise<TResult>;
  }
}

@Injectable()
export class QueryBus {
  private readonly handlers = new Map<
    string,
    ApplicationHandler<unknown, unknown>
  >();

  register<TQuery, TResult>(
    queryName: string,
    handler: ApplicationHandler<TQuery, TResult>,
  ) {
    this.handlers.set(queryName, handler as ApplicationHandler<unknown, unknown>);
  }

  async execute<TQuery, TResult>(queryName: string, query: TQuery) {
    const handler = this.handlers.get(queryName);

    if (!handler) {
      throw new Error(`Query handler not registered: ${queryName}`);
    }

    return handler.execute(query) as Promise<TResult>;
  }
}
