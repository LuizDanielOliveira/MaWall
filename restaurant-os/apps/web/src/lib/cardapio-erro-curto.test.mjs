import assert from "node:assert/strict";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * O ERRO CURTO das linhas de fila (onda 9): cada erro conhecido vira uma
 * frase curta propria da tela; o resto vira a frase curta generica.
 */
registerTsxHooks();
const { shortErrorKind, shortKindOfUpload, shortErrorKey, SHORT_ERROR_KINDS } = await import(
  "../features/cardapio/model/erro-curto.ts"
);

test("erros de API: armazenamento desligado, sem permissao, mudou no meio, o resto", () => {
  assert.equal(shortErrorKind({ status: 503, payload: { code: "MEDIA_STORAGE_NOT_CONFIGURED" } }), "storage");
  assert.equal(shortErrorKind({ status: 503, payload: { code: "MEDIA_PUBLIC_URL_INSECURE" } }), "storage");
  assert.equal(shortErrorKind({ status: 403 }), "permission");
  assert.equal(shortErrorKind({ status: 409, payload: { code: "PRODUCT_STALE" } }), "changed");
  assert.equal(shortErrorKind({ status: 413, payload: { code: "MEDIA_FILE_TOO_LARGE" } }), "size");
  assert.equal(shortErrorKind({ status: 500 }), "other");
  assert.equal(shortErrorKind(new Error("rede")), "other");
  assert.equal(shortErrorKind(null), "other");
});

test("envio de foto: a chave do envio vira o tipo curto", () => {
  assert.equal(shortKindOfUpload("configuration"), "storage");
  assert.equal(shortKindOfUpload("permission"), "permission");
  assert.equal(shortKindOfUpload("size"), "size");
  assert.equal(shortKindOfUpload("type"), "type");
  assert.equal(shortKindOfUpload("upload"), "other");
  assert.equal(shortKindOfUpload("rate"), "other");
});

test("toda frase curta existe nos dois idiomas", async () => {
  const pt = (await import("../i18n/locales/parts/pt-BR.cardapio.ts")).default;
  const en = (await import("../i18n/locales/parts/en-US.cardapio.ts")).default;
  for (const kind of SHORT_ERROR_KINDS) {
    const path = shortErrorKey(kind).split(".");
    const read = (catalog) => path.reduce((node, part) => node?.[part], catalog);
    assert.equal(typeof read(pt), "string", `pt-BR ${kind}`);
    assert.equal(typeof read(en), "string", `en-US ${kind}`);
  }
});
