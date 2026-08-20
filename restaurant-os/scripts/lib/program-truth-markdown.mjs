/**
 * Le uma chave do primeiro bloco de metadados `yaml` renderizado no documento.
 *
 * O Git normaliza os blobs para LF, mas um checkout Windows com
 * `core.autocrlf=true` materializa CRLF. O gate precisa julgar o mesmo conteudo
 * da mesma forma nos dois ambientes, por isso cerca e linhas aceitam ambos os
 * finais sem normalizar ou afrouxar o restante do contrato.
 */
export function programTruthMetadata(content, key) {
  const fence = content.match(/```yaml\r?\n([\s\S]*?)```/u);
  if (!fence) return null;

  const line = fence[1]
    .split(/\r?\n/u)
    .find((candidate) => candidate.trim().startsWith(`${key}:`));
  if (!line) return null;

  return line
    .slice(line.indexOf(":") + 1)
    .trim()
    .replace(/^["']|["']$/gu, "");
}
