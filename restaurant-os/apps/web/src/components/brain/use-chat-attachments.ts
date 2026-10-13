import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
} from "react";
import {
  attachmentError,
  prepareChatAttachment,
} from "../../lib/chat-attachments";
export type ChatAttachmentPreview = {
  id: string;
  file: File;
  previewUrl: string | null;
};
export function useChatAttachments({ enabled }: { enabled: boolean }) {
  const [attachments, setAttachments] = useState<ChatAttachmentPreview[]>([]);
  const [isProcessing, setProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const held = useRef<ChatAttachmentPreview[]>([]);
  const processing = useRef(false);
  const generation = useRef(0);
  const clearAttachments = useCallback(() => {
    generation.current++;
    held.current.forEach((item) => {
      if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
    });
    held.current = [];
    setAttachments([]);
    setError(null);
  }, []);
  useEffect(
    () => () => {
      generation.current++;
      held.current.forEach((item) => {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      });
    },
    [],
  );
  useEffect(() => {
    if (!enabled) clearAttachments();
  }, [enabled, clearAttachments]);
  const addFiles = useCallback(
    async (files: readonly File[]) => {
      if (!enabled || processing.current || !files.length) return;
      const problem = attachmentError(files, held.current.length);
      if (problem) {
        setError(problem);
        return;
      }
      processing.current = true;
      setProcessing(true);
      setError(null);
      const activeGeneration = generation.current;
      try {
        const prepared = await Promise.all(files.map(prepareChatAttachment));
        if (activeGeneration !== generation.current) return;
        const items = prepared.map((file) => ({
          id: crypto.randomUUID(),
          file,
          previewUrl: file.type.startsWith("image/")
            ? URL.createObjectURL(file)
            : null,
        }));
        held.current = [...held.current, ...items];
        setAttachments(held.current);
      } catch (cause) {
        setError(
          cause instanceof Error &&
            ["tooMany", "tooLarge", "invalidType"].includes(cause.message)
            ? cause.message
            : "invalidImage",
        );
      } finally {
        processing.current = false;
        setProcessing(false);
      }
    },
    [enabled],
  );
  const removeAttachment = useCallback((id: string) => {
    const item = held.current.find((candidate) => candidate.id === id);
    if (item?.previewUrl) URL.revokeObjectURL(item.previewUrl);
    held.current = held.current.filter((candidate) => candidate.id !== id);
    setAttachments(held.current);
  }, []);
  const onPaste = useCallback(
    (event: ClipboardEvent<HTMLElement>) => {
      if (!enabled || !event.clipboardData.files.length) return;
      event.preventDefault();
      void addFiles(Array.from(event.clipboardData.files));
    },
    [enabled, addFiles],
  );
  const onDrop = useCallback(
    (event: DragEvent<HTMLElement>) => {
      if (!enabled || !event.dataTransfer.files.length) return;
      event.preventDefault();
      void addFiles(Array.from(event.dataTransfer.files));
    },
    [enabled, addFiles],
  );
  const onDragOver = useCallback(
    (event: DragEvent<HTMLElement>) => {
      if (enabled && event.dataTransfer.types.includes("Files"))
        event.preventDefault();
    },
    [enabled],
  );
  return {
    attachments,
    isProcessing,
    error,
    addFiles,
    removeAttachment,
    clearAttachments,
    onPaste,
    onDrop,
    onDragOver,
  };
}
