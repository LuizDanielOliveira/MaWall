import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import type { AuthenticatedRequest, JwtPayload } from '../auth/auth.types';
import { REQUIRED_PERMISSIONS_KEY } from '../auth/decorators/require-permissions.decorator';
import { AiController } from './ai.controller';

describe('AiController chat permission context', () => {
  it('passes the database-authoritative permissions to the chat service', () => {
    const chat = { ask: jest.fn().mockReturnValue({ answer: 'ok' }) };
    const controller = new AiController(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      chat as never,
      {} as never,
      {} as never,
    );
    const user: JwtPayload = {
      sub: 'user-1',
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      email: 'operator@example.com',
    };
    const request = {
      header: jest.fn().mockReturnValue('11111111-1111-4111-8111-111111111111'),
      authUser: {
        permissions: ['report.view', 'delivery.view'],
      },
    } as unknown as AuthenticatedRequest;

    void controller.askChat(
      user,
      {
        question: 'Como está o delivery?',
        clientRequestId: '11111111-1111-4111-8111-111111111111',
      },
      request,
    );

    expect(chat.ask).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      subjectId: 'user-1',
      question: 'Como está o delivery?',
      conversationId: undefined,
      clientRequestId: '11111111-1111-4111-8111-111111111111',
      requestId: '11111111-1111-4111-8111-111111111111',
      idempotencyKey: '11111111-1111-4111-8111-111111111111',
      permissions: ['report.view', 'delivery.view'],
    });
  });
});

describe('AiController autopilot emergency boundary', () => {
  function metadata(
    method: 'emergencyStopAutopilot' | 'resumeAutopilotAfterEmergencyStop',
  ) {
    const handler = Object.getOwnPropertyDescriptor(
      AiController.prototype,
      method,
    )?.value as object | undefined;
    expect(handler).toBeDefined();
    return {
      path: Reflect.getMetadata(PATH_METADATA, handler as object) as string,
      method: Reflect.getMetadata(METHOD_METADATA, handler as object) as number,
      permissions: Reflect.getMetadata(
        REQUIRED_PERMISSIONS_KEY,
        handler as object,
      ) as string[],
    };
  }

  it('exposes the kill switch as one explicit privileged POST', () => {
    expect(metadata('emergencyStopAutopilot')).toEqual({
      path: 'autopilot/emergency-stop',
      method: RequestMethod.POST,
      permissions: ['table.manage'],
    });
  });

  it('requires an explicit privileged DELETE to release the latch', () => {
    expect(metadata('resumeAutopilotAfterEmergencyStop')).toEqual({
      path: 'autopilot/emergency-stop',
      method: RequestMethod.DELETE,
      permissions: ['table.manage'],
    });
  });
});
