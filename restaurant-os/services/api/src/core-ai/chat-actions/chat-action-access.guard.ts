import {
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { isUUID } from 'class-validator';
import type { AuthenticatedRequest } from '../../auth/auth.types';
import { ChatActionService } from './chat-action.service';

/** Runs before the HTTP receipt interceptor, including replay of a completed key. */
@Injectable()
export class ChatActionAccessGuard implements CanActivate {
  constructor(private readonly actions: ChatActionService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const id = request.params.id;
    // Leave malformed identifiers to the route's ParseUUIDPipe.
    if (typeof id !== 'string' || !isUUID(id)) return true;
    await this.actions.assertActionAccess(
      request.user,
      request.authUser?.permissions ?? [],
      id,
    );
    return true;
  }
}
