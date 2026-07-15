import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  CreatePartnerApplicationDto,
  CreatePartnerCredentialDto,
} from './partner-application.dto';
import {
  CreateWebhookEndpointDto,
  UpdateWebhookEndpointDto,
} from '../../webhooks/dto/webhook-endpoint.dto';

const scopes = ['orders:read'];

describe('partner resource DTO normalization', () => {
  it('rejeita nomes obrigatorios e credentialName opcionais so com espacos', async () => {
    const application = plainToInstance(CreatePartnerApplicationDto, {
      name: '   ',
      credentialName: '\t  ',
      scopes,
    });
    const credential = plainToInstance(CreatePartnerCredentialDto, {
      name: '\n ',
      scopes,
    });

    expect(await validate(application)).not.toHaveLength(0);
    expect(await validate(credential)).not.toHaveLength(0);
    expect(application.name).toBe('');
    expect(application.credentialName).toBe('');
  });

  it('mede os limites depois do trim e entrega strings canonicas ao service', async () => {
    const application = plainToInstance(CreatePartnerApplicationDto, {
      name: `  ${'a'.repeat(120)}  `,
      credentialName: ` ${'b'.repeat(120)} `,
      description: `  ${'c'.repeat(500)}  `,
      scopes,
    });
    const credential = plainToInstance(CreatePartnerCredentialDto, {
      name: ` ${'d'.repeat(120)} `,
      scopes,
    });

    await expect(validate(application)).resolves.toHaveLength(0);
    await expect(validate(credential)).resolves.toHaveLength(0);
    expect(application.name).toHaveLength(120);
    expect(application.credentialName).toHaveLength(120);
    expect(application.description).toHaveLength(500);
    expect(credential.name).toHaveLength(120);
  });

  it('normaliza descricoes de webhook antes de validar e permite limpar no update', async () => {
    const create = plainToInstance(CreateWebhookEndpointDto, {
      applicationId: '2cfb56fc-42ef-4cf6-b72b-1025f8687e8d',
      url: 'https://hooks.example.test/events',
      description: `  ${'w'.repeat(300)}  `,
      eventTypes: ['order.created'],
    });
    const update = plainToInstance(UpdateWebhookEndpointDto, {
      description: '   ',
    });

    await expect(validate(create)).resolves.toHaveLength(0);
    await expect(validate(update)).resolves.toHaveLength(0);
    expect(create.description).toHaveLength(300);
    expect(update.description).toBe('');
  });

  it('rejeita descricoes realmente acima do limite apos normalizacao', async () => {
    const application = plainToInstance(CreatePartnerApplicationDto, {
      name: 'Partner App',
      description: ` ${'x'.repeat(501)} `,
      scopes,
    });
    const endpoint = plainToInstance(CreateWebhookEndpointDto, {
      applicationId: '2cfb56fc-42ef-4cf6-b72b-1025f8687e8d',
      url: 'https://hooks.example.test/events',
      description: ` ${'x'.repeat(301)} `,
      eventTypes: ['order.created'],
    });

    expect(await validate(application)).not.toHaveLength(0);
    expect(await validate(endpoint)).not.toHaveLength(0);
  });
});
