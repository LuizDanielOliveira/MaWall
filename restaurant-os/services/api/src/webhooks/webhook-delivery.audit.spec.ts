import { auditSafeUrl } from './webhook-delivery.service';

describe('webhook audit URL', () => {
  it('não persiste query string nem token de path na auditoria', () => {
    const audit = auditSafeUrl(
      'https://hooks.example.com/events/segredo-no-path?token=segredo-query',
    );
    expect(audit).toMatchObject({
      urlOrigin: 'https://hooks.example.com',
      urlPathSegments: 2,
      urlHasQuery: true,
    });
    expect(JSON.stringify(audit)).not.toContain('segredo-no-path');
    expect(JSON.stringify(audit)).not.toContain('segredo-query');
  });
});
