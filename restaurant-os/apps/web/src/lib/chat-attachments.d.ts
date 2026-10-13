export const CHAT_ATTACHMENT_ACCEPT: string;
export const CHAT_ATTACHMENT_MAX_FILES: number;
export const CHAT_ATTACHMENT_MAX_BYTES: number;
export type AttachmentError = "tooMany" | "invalidType" | "tooLarge";
export function attachmentError(
  files: readonly Pick<File, "type" | "size">[],
  existingCount?: number,
): AttachmentError | null;
export function attachmentDimensions(
  width: number,
  height: number,
): { width: number; height: number };
export function prepareChatAttachment(file: File): Promise<File>;
export function appendChatAttachments(
  formData: FormData,
  attachments: readonly { file: File }[],
): FormData;
