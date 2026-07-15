import { Test } from '@nestjs/testing';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { PartnerApiController } from './partner-api.controller';
import { PartnerApiKeyGuard } from './partner-api-key.guard';
import { PartnerProblemDetailsFilter } from './partner-problem-details.filter';
import { PartnerQueryService } from './partner-query.service';
import { PartnerScopeGuard } from './partner-scope.guard';
import { PartnerUsageInterceptor } from './partner-usage.interceptor';

describe('Partner API OpenAPI v1', () => {
  it('publica rotas versionadas com parâmetros, respostas e problem details', async () => {
    const builder = Test.createTestingModule({
      controllers: [PartnerApiController],
      providers: [{ provide: PartnerQueryService, useValue: {} }],
    })
      .overrideGuard(PartnerApiKeyGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(PartnerScopeGuard)
      .useValue({ canActivate: () => true })
      .overrideInterceptor(PartnerUsageInterceptor)
      .useValue({
        intercept: (_context: unknown, next: { handle(): unknown }) =>
          next.handle(),
      })
      .overrideFilter(PartnerProblemDetailsFilter)
      .useValue({ catch: () => undefined });
    const testingModule = await builder.compile();
    const app = testingModule.createNestApplication();
    app.setGlobalPrefix('api');
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('Restaurant OS Partner API')
        .setVersion('1.0.0')
        .addApiKey(
          { type: 'apiKey', in: 'header', name: 'X-API-Key' },
          'partnerApiKey',
        )
        .build(),
    );

    const branchOperation = document.paths['/api/v1/branches']?.get;
    const orderOperation = document.paths['/api/v1/orders/{id}']?.get;
    expect(branchOperation?.security).toContainEqual({ partnerApiKey: [] });
    expect(branchOperation?.parameters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'limit', in: 'query' }),
        expect.objectContaining({ name: 'cursor', in: 'query' }),
        expect.objectContaining({ name: 'branchId', in: 'query' }),
      ]),
    );
    expect(branchOperation?.parameters).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'from', in: 'query' }),
      ]),
    );
    expect(branchOperation?.responses?.['200']).toHaveProperty(
      ['content', 'application/json', 'schema', '$ref'],
      '#/components/schemas/PartnerBranchesPageDto',
    );
    expect(branchOperation?.responses?.['401']).toHaveProperty([
      'content',
      'application/problem+json',
    ]);
    expect(orderOperation?.parameters).toContainEqual(
      expect.objectContaining({ name: 'id', in: 'path', required: true }),
    );
    expect(document.components?.schemas).toHaveProperty('PartnerOrderDto');
    expect(document.components?.schemas).toHaveProperty(
      'PartnerProblemDetailsDto',
    );
    expect(document.paths).not.toHaveProperty('/api/partner-applications');

    await app.close();
  });
});
