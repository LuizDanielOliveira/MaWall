export const CHAT_ATTACHMENT_ACCEPT =
  "image/jpeg,image/png,image/webp,application/pdf";
export const CHAT_ATTACHMENT_MAX_FILES = 3;
export const CHAT_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;

export function attachmentError(files, existingCount = 0) {
  if (files.length + existingCount > CHAT_ATTACHMENT_MAX_FILES)
    return "tooMany";
  for (const file of files) {
    if (!CHAT_ATTACHMENT_ACCEPT.split(",").includes(file.type))
      return "invalidType";
    if (file.size === 0 || file.size > CHAT_ATTACHMENT_MAX_BYTES)
      return "tooLarge";
  }
  return null;
}

export function attachmentDimensions(width, height) {
  if (width <= 0 || height <= 0 || !Number.isFinite(width + height))
    throw new Error("invalidImage");
  const scale = Math.min(
    1,
    2048 / Math.max(width, height),
    Math.sqrt(3_750_000 / (width * height)),
  );
  return {
    width: Math.max(1, Math.floor(width * scale)),
    height: Math.max(1, Math.floor(height * scale)),
  };
}

/** Canvas re-encoding strips metadata; raw images never leave the browser. */
export async function prepareChatAttachment(file) {
  const problem = attachmentError([file]);
  if (problem) throw new Error(problem);
  if (file.type === "application/pdf") return file;
  const bitmap = await createImageBitmap(file);
  try {
    const size = attachmentDimensions(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("invalidImage");
    context.fillStyle = "white";
    context.fillRect(0, 0, size.width, size.height);
    context.drawImage(bitmap, 0, 0, size.width, size.height);
    const blob = await new Promise((resolve, reject) =>
      canvas.toBlob(
        (value) => (value ? resolve(value) : reject(new Error("invalidImage"))),
        "image/jpeg",
        0.86,
      ),
    );
    if (blob.size > CHAT_ATTACHMENT_MAX_BYTES) throw new Error("tooLarge");
    return new File([blob], "attachment.jpg", { type: "image/jpeg" });
  } finally {
    bitmap.close();
  }
}

export function appendChatAttachments(formData, attachments) {
  for (const attachment of attachments) {
    formData.append(
      "anexos",
      attachment.file,
      attachment.file.type === "application/pdf"
        ? "attachment.pdf"
        : "attachment.jpg",
    );
  }
  return formData;
}
