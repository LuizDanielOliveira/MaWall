/**
 * ARMAZENAMENTO DE OBJETOS EM DISCO LOCAL para os ensaios de recuperacao.
 *
 * O motor de backup (`services/db-backup/src/core.mjs`) fala com o R2 por oito
 * metodos do adapter (`putFile`, `putJson`, `headObject`, `copyObject`,
 * `listObjects`, `getJson`, `downloadObject`, `deleteObject`). Em produção
 * eles chamam o AWS CLI; numa estação sem R2, sem MinIO e sem Docker, o
 * ensaio local precisa de um destino que preserve o CONTRATO — chave, bytes,
 * metadados em minúsculas, listagem por prefixo — para que pg_dump, age,
 * manifest, fingerprint financeira, verify e restore rodem o código real.
 *
 * Isto NAO prova nada sobre o R2 (protocolo S3, credencial, object lock,
 * retenção do provedor). Todo relatório que usar este destino precisa dizer
 * isso em `notProven`; o ensaio local o faz.
 *
 * Regras de seguranca: a chave e validada antes de virar caminho (sem `..`,
 * sem barra inicial, so o alfabeto das chaves do motor) e nenhum objeto e
 * sobrescrito — o R2 sobrescreveria, mas um ensaio que sobrescreve em silencio
 * esconderia exatamente o defeito de chave duplicada que ele deveria mostrar.
 */
import { constants } from "node:fs";
import {
  copyFile,
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";

const SAFE_KEY = /^[A-Za-z0-9][A-Za-z0-9._-]*(\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/u;
const MAX_JSON_BYTES = 256 * 1024;

export function assertLocalObjectKey(key) {
  if (
    typeof key !== "string" ||
    key.length === 0 ||
    key.length > 512 ||
    !SAFE_KEY.test(key) ||
    key.split("/").some((segment) => segment === "." || segment === "..")
  ) {
    const error = new Error("LOCAL_OBJECT_KEY_REFUSED");
    error.code = "LOCAL_OBJECT_KEY_REFUSED";
    throw error;
  }
  return key;
}

function notFound() {
  const error = new Error("LOCAL_OBJECT_NOT_FOUND");
  error.code = "LOCAL_OBJECT_NOT_FOUND";
  return error;
}

/**
 * @param {string} root diretorio privado do ensaio (ja criado, dono = ensaio)
 * @param {Record<string, number>} [operations] contadores por operacao
 */
export function createLocalObjectStore(root, operations = {}) {
  const objects = join(root, "objects");
  const metadataRoot = join(root, "metadata");
  const count = (name) => {
    operations[name] = (operations[name] ?? 0) + 1;
  };
  const objectPath = (key) => join(objects, assertLocalObjectKey(key));
  const metadataPath = (key) =>
    join(metadataRoot, `${assertLocalObjectKey(key)}.json`);

  async function writeMetadata(key, metadata) {
    const path = metadataPath(key);
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    const normalized = Object.fromEntries(
      Object.entries(metadata ?? {}).map(([name, value]) => [
        name.toLowerCase(),
        String(value),
      ]),
    );
    await writeFile(path, `${JSON.stringify(normalized)}\n`, {
      flag: "wx",
      mode: 0o600,
    });
  }

  async function readMetadata(key) {
    try {
      return JSON.parse(await readFile(metadataPath(key), "utf8"));
    } catch (error) {
      if (error.code === "ENOENT") return {};
      throw error;
    }
  }

  async function exists(key) {
    try {
      return (await stat(objectPath(key))).isFile();
    } catch (error) {
      if (error.code === "ENOENT") return false;
      throw error;
    }
  }

  async function walk(directory) {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (error.code === "ENOENT") return [];
      throw error;
    }
    const files = [];
    for (const entry of entries) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) files.push(...(await walk(path)));
      else if (entry.isFile()) files.push(path);
    }
    return files;
  }

  return Object.freeze({
    async putFile({ key, path, metadata }) {
      count("PUT");
      const target = objectPath(key);
      await mkdir(dirname(target), { recursive: true, mode: 0o700 });
      await copyFile(path, target, constants.COPYFILE_EXCL);
      await writeMetadata(key, metadata);
    },

    async putJson({ key, value, metadata }) {
      count("PUT");
      const target = objectPath(key);
      await mkdir(dirname(target), { recursive: true, mode: 0o700 });
      await writeFile(target, `${JSON.stringify(value)}\n`, {
        flag: "wx",
        mode: 0o600,
      });
      await writeMetadata(key, metadata);
    },

    async headObject({ key }) {
      count("HEAD");
      if (!(await exists(key))) throw notFound();
      const file = await stat(objectPath(key));
      return { size: file.size, metadata: await readMetadata(key) };
    },

    async copyObject({ sourceKey, targetKey }) {
      count("COPY");
      if (!(await exists(sourceKey))) throw notFound();
      const target = objectPath(targetKey);
      await mkdir(dirname(target), { recursive: true, mode: 0o700 });
      await copyFile(objectPath(sourceKey), target, constants.COPYFILE_EXCL);
      await writeMetadata(targetKey, await readMetadata(sourceKey));
    },

    async listObjects({ prefix }) {
      count("LIST");
      const result = [];
      for (const path of await walk(objects)) {
        const key = relative(objects, path).split(sep).join("/");
        if (!key.startsWith(prefix)) continue;
        const file = await stat(path);
        result.push({
          key,
          size: file.size,
          lastModified: file.mtime.toISOString(),
        });
      }
      return result.sort((left, right) => left.key.localeCompare(right.key));
    },

    async getJson({ key }) {
      count("GET");
      if (!(await exists(key))) throw notFound();
      const bytes = await readFile(objectPath(key));
      if (bytes.length === 0 || bytes.length > MAX_JSON_BYTES) {
        const error = new Error("JSON_SIZE_INVALID");
        error.code = "JSON_SIZE_INVALID";
        throw error;
      }
      return JSON.parse(bytes.toString("utf8"));
    },

    async downloadObject({ key, path }) {
      count("GET");
      if (!(await exists(key))) throw notFound();
      await copyFile(objectPath(key), path, constants.COPYFILE_EXCL);
    },

    async deleteObject({ key }) {
      count("DELETE");
      await rm(objectPath(key), { force: true });
      await rm(metadataPath(key), { force: true });
    },
  });
}
