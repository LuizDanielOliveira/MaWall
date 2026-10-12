import { randomUUID } from 'node:crypto';
import { redactAiText } from '../common/ai-privacy';
import type { AiToolDefinition } from '../providers/ai-provider.port';

export interface ChatClarificationField {
  id: string;
  label: string;
  type: 'choice' | 'text' | 'number';
  required: boolean;
  options?: { value: string; label: string; description?: string }[];
  placeholder?: string;
  unit?: string;
  value?: string;
  allowOther?: boolean;
}

export interface ChatClarification {
  id: string;
  title: string;
  description?: string;
  fields: ChatClarificationField[];
  submitLabel?: string;
}

// Non-strict: nested UI objects are validated locally, outside the grammar budget.
export const CLARIFICATION_TOOL: AiToolDefinition = {
  name: 'request_clarification',
  description:
    'Reúna TODOS os dados realmente pendentes em um único cartão interativo. Leia primeiro os dados disponíveis e o histórico. Ofereça escolhas reais e outra resposta, nunca pergunte um campo por mensagem. Não use para pedir autorização que a pessoa já deu. Custos e saldos desconhecidos ficam vazios; sugestões precisam estar identificadas.',
  strict: false,
  parameters: {
    type: 'object',
    properties: {
      title: { type: 'string' },
      description: { type: 'string' },
      fields: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            label: { type: 'string' },
            type: { type: 'string', enum: ['choice', 'text', 'number'] },
            required: { type: 'boolean' },
            options: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  value: { type: 'string' },
                  label: { type: 'string' },
                  description: { type: 'string' },
                },
                required: ['value', 'label', 'description'],
                additionalProperties: false,
              },
            },
            placeholder: { type: 'string' },
            unit: { type: 'string' },
            value: { type: 'string' },
            allowOther: { type: 'boolean' },
          },
          required: [
            'id',
            'label',
            'type',
            'required',
            'options',
            'placeholder',
            'unit',
            'value',
            'allowOther',
          ],
          additionalProperties: false,
        },
      },
      submitLabel: { type: 'string' },
    },
    required: ['title', 'description', 'fields', 'submitLabel'],
    additionalProperties: false,
  },
};

const record = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown, max: number) =>
  typeof value === 'string' ? redactAiText(value).trim().slice(0, max) : '';

export function parseChatClarification(
  value: unknown,
): ChatClarification | null {
  if (
    !record(value) ||
    !text(value.title, 120) ||
    !Array.isArray(value.fields) ||
    value.fields.length < 1 ||
    value.fields.length > 12
  )
    return null;
  const fields: ChatClarificationField[] = [];
  const ids = new Set<string>();
  for (const field of value.fields) {
    if (
      !record(field) ||
      typeof field.id !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,48}$/.test(field.id) ||
      ids.has(field.id)
    )
      return null;
    if (
      !['choice', 'text', 'number'].includes(String(field.type)) ||
      !text(field.label, 160) ||
      typeof field.required !== 'boolean'
    )
      return null;
    ids.add(field.id);
    const options: NonNullable<ChatClarificationField['options']> = [];
    if (field.type === 'choice') {
      if (
        !Array.isArray(field.options) ||
        field.options.length < 2 ||
        field.options.length > 6
      )
        return null;
      for (const option of field.options) {
        if (
          !record(option) ||
          !text(option.value, 100) ||
          !text(option.label, 100) ||
          options.some((item) => item.value === text(option.value, 100))
        )
          return null;
        options.push({
          value: text(option.value, 100),
          label: text(option.label, 100),
          description: text(option.description, 180),
        });
      }
    }
    fields.push({
      id: field.id,
      label: text(field.label, 160),
      type: field.type as ChatClarificationField['type'],
      required: field.required,
      ...(options.length ? { options, allowOther: true } : {}),
      placeholder: text(field.placeholder, 160),
      unit: text(field.unit, 32),
      value: text(field.value, 200),
    });
  }
  return {
    id:
      typeof value.id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(value.id)
        ? value.id
        : randomUUID(),
    title: text(value.title, 120),
    description: text(value.description, 400),
    fields,
    submitLabel: text(value.submitLabel, 60) || 'Continuar com estas respostas',
  };
}
