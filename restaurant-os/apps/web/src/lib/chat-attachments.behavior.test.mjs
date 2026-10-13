import assert from "node:assert/strict";
import test from "node:test";
import {
  attachmentError,
  attachmentDimensions,
  appendChatAttachments,
  prepareChatAttachment,
  CHAT_ATTACHMENT_MAX_BYTES,
} from "./chat-attachments.js";

test("attachment limits reject oversized, unknown and excess files", () => {
  assert.equal(
    attachmentError([{ type: "image/svg+xml", size: 50 }]),
    "invalidType",
  );
  assert.equal(
    attachmentError([
      { type: "image/jpeg", size: CHAT_ATTACHMENT_MAX_BYTES + 1 },
    ]),
    "tooLarge",
  );
  assert.equal(
    attachmentError([{ type: "application/pdf", size: 0 }]),
    "tooLarge",
  );
  assert.equal(
    attachmentError([{ type: "image/webp", size: 100 }], 3),
    "tooMany",
  );
  assert.equal(attachmentError([{ type: "image/png", size: 100 }], 2), null);
});
test("image dimensions retain aspect ratio within 2048 pixels", () => {
  assert.deepEqual(attachmentDimensions(6000, 4000), {
    width: 2048,
    height: 1365,
  });
  assert.deepEqual(attachmentDimensions(300, 600), { width: 300, height: 600 });
  const square = attachmentDimensions(4096, 4096);
  assert.ok(square.width * square.height <= 3_750_000);
  assert.throws(() => attachmentDimensions(0, 2));
});
test("the calibration image covers the prepared 2048 px area boundary", () => {
  assert.deepEqual(attachmentDimensions(2048, 1831), {
    width: 2048,
    height: 1831,
  });
  assert.ok(2048 * 1831 <= 3_750_000);
  assert.ok(2048 * 1832 > 3_750_000);
  const overLimit = attachmentDimensions(2048, 1832);
  assert.ok(overLimit.width * overLimit.height <= 3_750_000);
});
test("multipart never includes original filenames", () => {
  const form = new FormData();
  appendChatAttachments(form, [
    {
      file: new File(["pdf"], "CPF-123-name.pdf", { type: "application/pdf" }),
    },
  ]);
  assert.equal(form.get("anexos").name, "attachment.pdf");
  assert.equal([...form.keys()].join(), "anexos");
});
test("PDF is retained as a local file without an upload call", async () => {
  const file = new File(["%PDF-1.7"], "local.pdf", { type: "application/pdf" });
  assert.equal(await prepareChatAttachment(file), file);
});
test("photos are decoded and re-encoded as JPEG, dropping metadata and closing bitmap", async () => {
  const calls = [];
  const originalBitmap = globalThis.createImageBitmap;
  const originalDocument = globalThis.document;
  globalThis.createImageBitmap = async () => ({
    width: 4096,
    height: 2048,
    close: () => calls.push("close"),
  });
  globalThis.document = {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => ({
        fillStyle: "",
        fillRect: (...args) => calls.push(args),
        drawImage: (...args) => calls.push(args.slice(1)),
      }),
      toBlob: (done, type) => done(new Blob(["clean-jpeg"], { type })),
    }),
  };
  try {
    const result = await prepareChatAttachment(
      new File(["original-exif-gps"], "private.png", { type: "image/png" }),
    );
    assert.equal(result.type, "image/jpeg");
    assert.equal(result.name, "attachment.jpg");
    assert.equal(await result.text(), "clean-jpeg");
    assert.deepEqual(calls[0], [0, 0, 2048, 1024]);
    assert.equal(calls.at(-1), "close");
  } finally {
    globalThis.createImageBitmap = originalBitmap;
    globalThis.document = originalDocument;
  }
});
