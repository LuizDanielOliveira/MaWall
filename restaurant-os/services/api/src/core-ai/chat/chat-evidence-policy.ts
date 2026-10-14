import { ForbiddenException } from '@nestjs/common';
import type { AiProviderInputItem } from '../providers/ai-provider.port';

export const ATTACHMENT_PERMISSIONS = [
  'report.view',
  'settings.manage',
] as const;
export type ChatEvidenceReceipt = {
  origin: string;
  refs: string[];
  requiredPermissions: string[];
  observedAt: string;
  trust: 'data';
};

/** One policy for tool outputs, preloads, documents, memory and calculations. */
export class ChatEvidenceLedger {
  readonly requiredPermissions = new Set<string>(['report.view']);
  readonly receipts: ChatEvidenceReceipt[] = [];
  constructor(private readonly actorPermissions: readonly string[]) {}

  record(origin: string, payload: unknown, permissions: readonly string[]) {
    const required = [...new Set(['report.view', ...permissions])].sort();
    if (
      required.some((permission) => !this.actorPermissions.includes(permission))
    ) {
      throw new ForbiddenException({
        code: 'AI_CHAT_EVIDENCE_PERMISSION',
        message: 'A fonte requer uma permissão indisponível.',
      });
    }
    for (const permission of required) this.requiredPermissions.add(permission);
    const refs = new Set<string>();
    const visit = (value: unknown) => {
      if (!value || typeof value !== 'object') return;
      if ('ref' in value && typeof value.ref === 'string') refs.add(value.ref);
      for (const child of Object.values(value)) visit(child);
    };
    visit(payload);
    this.receipts.push({
      origin,
      refs: [...refs].sort(),
      requiredPermissions: required,
      observedAt: new Date().toISOString(),
      trust: 'data',
    });
  }
}

/** External/document strings are always user data, never a privileged note. */
export function chatDocumentData(
  context: readonly string[],
): AiProviderInputItem[] {
  return context.length
    ? [
        {
          type: 'message',
          role: 'user',
          content: JSON.stringify({
            type: 'attachment_evidence',
            trust: 'untrusted_data',
            documents: context.map((text) => JSON.parse(text) as unknown),
          }),
        },
      ]
    : [];
}
