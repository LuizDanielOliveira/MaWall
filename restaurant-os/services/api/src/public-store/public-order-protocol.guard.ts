import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  assertPublicOrderCaller,
  PUBLIC_ORDER_PROTOCOL_HEADER,
  PUBLIC_ORDER_PROTOCOL_BOUNDARY,
} from './public-order-context';

@Injectable()
export class PublicOrderProtocolGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (
      this.reflector.getAllAndOverride<boolean>(
        PUBLIC_ORDER_PROTOCOL_BOUNDARY,
        [context.getHandler(), context.getClass()],
      ) !== true
    )
      return true;
    const request = context.switchToHttp().getRequest<{
      body?: unknown;
      headers?: Record<string, unknown>;
    }>();
    assertPublicOrderCaller(
      request.body,
      request.headers?.[PUBLIC_ORDER_PROTOCOL_HEADER],
    );
    return true;
  }
}
