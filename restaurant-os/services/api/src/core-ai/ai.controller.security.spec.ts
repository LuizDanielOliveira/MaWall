import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import type { AuthenticatedRequest, JwtPayload } from '../auth/auth.types';
import { REQUIRED_PERMISSIONS_KEY } from '../auth/decorators/require-permissions.decorator';
import { AiController } from './ai.controller';
import { REQUIRE_IDEMPOTENCY } from '../domain-events/require-idempotency.decorator';
import { RestaurantMemoryController } from './memory/restaurant-memory.controller';

describe('Sinapse extended API authority', () => {
  it('requires both report and settings permission for the content-free review queue', () => {
    const handler = Object.getOwnPropertyDescriptor(
      AiController.prototype,
      'feedbackReview',
    )?.value as object;
    expect(Reflect.getMetadata(REQUIRED_PERMISSIONS_KEY, handler)).toEqual([
      'report.view',
      'settings.manage',
    ]);
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(
      'feedback/review-queue',
    );
  });
  it.each([
    ['askChatStream', 'chat/stream', RequestMethod.POST],
    ['chatSummary', 'chat/conversations/:id/summary', RequestMethod.GET],
    [
      'chatAttachment',
      'chat/conversations/:id/attachments/:ref',
      RequestMethod.GET,
    ],
  ])('protects %s with report.view', (name, path, method) => {
    const handler = Object.getOwnPropertyDescriptor(
      AiController.prototype,
      String(name),
    )?.value as object;
    expect(handler).toBeDefined();
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(path);
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(method);
    expect(Reflect.getMetadata(REQUIRED_PERMISSIONS_KEY, handler)).toEqual(
      name === 'chatAttachment'
        ? ['report.view', 'settings.manage']
        : ['report.view'],
    );
  });

  it('uses the same domain-owned request identity for SSE and JSON', () => {
    const handler = Object.getOwnPropertyDescriptor(
      AiController.prototype,
      'askChatStream',
    )?.value as object;
    expect(Reflect.getMetadata(REQUIRE_IDEMPOTENCY, handler)).toEqual(
      expect.objectContaining({
        scope: 'assistant.ask-chat',
        execution: 'domain',
        receiptVersion: 1,
      }),
    );
  });

  it.each(['create', 'remove'])(
    'requires settings.manage for memory %s',
    (name) => {
      const handler = Object.getOwnPropertyDescriptor(
        RestaurantMemoryController.prototype,
        name,
      )?.value as object;
      expect(Reflect.getMetadata(REQUIRED_PERMISSIONS_KEY, handler)).toEqual([
        'settings.manage',
      ]);
    },
  );
});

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
      // Sem os botoes ligados, nada de web nem de pensamento estendido.
      webSearch: false,
      deepThinking: false,
    });
  });

  it('passes the per-question web search and deep thinking choices', () => {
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
    const request = {
      header: jest.fn().mockReturnValue('11111111-1111-4111-8111-111111111111'),
      authUser: { permissions: ['report.view'] },
    } as unknown as AuthenticatedRequest;

    void controller.askChat(
      {
        sub: 'user-1',
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        email: 'a@b.c',
      },
      {
        question: 'Quanto custa o shitake no atacado?',
        clientRequestId: '11111111-1111-4111-8111-111111111111',
        webSearch: true,
        deepThinking: true,
      },
      request,
    );

    expect(chat.ask).toHaveBeenCalledWith(
      expect.objectContaining({ webSearch: true, deepThinking: true }),
    );
  });

  it('passes the active brand of the panel through to the chat', () => {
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
    const request = {
      header: jest.fn().mockReturnValue('11111111-1111-4111-8111-111111111111'),
      authUser: { permissions: ['report.view'] },
    } as unknown as AuthenticatedRequest;

    void controller.askChat(
      {
        sub: 'user-1',
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        email: 'a@b.c',
      },
      {
        question: 'cria a categoria Massas com o prato Lasanha',
        clientRequestId: '11111111-1111-4111-8111-111111111111',
        brandId: '22222222-2222-4222-8222-222222222222',
      },
      request,
    );

    expect(chat.ask).toHaveBeenCalledWith(
      expect.objectContaining({
        brandId: '22222222-2222-4222-8222-222222222222',
      }),
    );
  });

  it('reads the chat capabilities for the current subject only', () => {
    const chat = {
      capabilities: jest
        .fn()
        .mockResolvedValue({ webSearch: true, deepThinking: true }),
    };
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
    void controller.chatCapabilities({
      sub: 'user-1',
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      email: 'a@b.c',
    });
    expect(chat.capabilities).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      subjectId: 'user-1',
    });
    const handler = Object.getOwnPropertyDescriptor(
      AiController.prototype,
      'chatCapabilities',
    )?.value as object;
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(
      'chat/capabilities',
    );
    expect(Reflect.getMetadata(REQUIRED_PERMISSIONS_KEY, handler)).toEqual([
      'report.view',
    ]);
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
