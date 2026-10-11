/**
 * Assinatura SSHSIG ed25519 feita em Node, so para os testes: produz o mesmo
 * formato de `ssh-keygen -Y sign` (PROTOCOL.sshsig) sem depender da ferramenta
 * estar instalada. A interoperabilidade com o ssh-keygen real tem teste
 * proprio, que so roda onde ele existe.
 */

import { generateKeyPairSync, sign } from "node:crypto";

import { sshsigSignedData } from "../../lib/go-local-receipt.mjs";

function sshString(bytes) {
  const value = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes, "utf8");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(value.length);
  return Buffer.concat([length, value]);
}

export function generateEd25519() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const raw = publicKey.export({ format: "der", type: "spki" }).subarray(-32);
  const publicKeyBlob = Buffer.concat([
    sshString("ssh-ed25519"),
    sshString(raw),
  ]);
  return {
    privateKey,
    publicKeyBlob,
    authorizedLine: `ssh-ed25519 ${publicKeyBlob.toString("base64")}`,
  };
}

export function sshsigSign({
  message,
  key,
  namespace = "mawall-go-local",
  hashAlgorithm = "sha512",
}) {
  const data = sshsigSignedData({ message, namespace, hashAlgorithm });
  const signature = sign(null, data, key.privateKey);
  const blob = Buffer.concat([
    Buffer.from("SSHSIG", "latin1"),
    Buffer.from([0, 0, 0, 1]),
    sshString(key.publicKeyBlob),
    sshString(namespace),
    sshString(Buffer.alloc(0)),
    sshString(hashAlgorithm),
    sshString(Buffer.concat([sshString("ssh-ed25519"), sshString(signature)])),
  ]);
  const base64 = blob
    .toString("base64")
    .match(/.{1,70}/gu)
    .join("\n");
  return `-----BEGIN SSH SIGNATURE-----\n${base64}\n-----END SSH SIGNATURE-----\n`;
}
