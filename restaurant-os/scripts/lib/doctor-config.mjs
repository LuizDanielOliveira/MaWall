const LOCAL = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export function inspectLocalEndpoint(value, kind) {
  if (!value) return { status: "missing", reason: `${kind}_URL ausente` };
  let url;
  try {
    url = new URL(value);
  } catch {
    return { status: "invalid", reason: "URL invalida" };
  }
  const protocols =
    kind === "postgres" ? ["postgres:", "postgresql:"] : ["redis:", "rediss:"];
  if (!protocols.includes(url.protocol))
    return { status: "invalid", reason: "Protocolo incorreto" };
  if (!LOCAL.has(url.hostname))
    return {
      status: "not_probed",
      reason: "Destino nao local: nenhuma conexao realizada",
    };
  return {
    status: "local",
    host: url.hostname.replace(/^\[|\]$/gu, ""),
    port: Number(url.port || (kind === "postgres" ? 5432 : 6379)),
  };
}

/** Return only validity, never material, URLs, prefixes or hashes of secrets. */
export function inspectKeyConfiguration(env) {
  const checks = [];
  for (const name of ["MFA_ENCRYPTION_KEY", "SECRETS_MASTER_KEY"]) {
    const key = env[name];
    const version = env[`${name}_VERSION`];
    checks.push({
      id: name,
      status: !key
        ? "missing"
        : /^[0-9a-f]{64}$/iu.test(key)
          ? "pass"
          : "invalid",
    });
    checks.push({
      id: `${name}_VERSION`,
      status:
        /^\d+$/u.test(version ?? "") &&
        Number(version) > 0 &&
        Number.isSafeInteger(Number(version))
          ? "pass"
          : "missing_or_invalid",
    });
  }
  if (
    env.MFA_ENCRYPTION_KEY &&
    env.MFA_ENCRYPTION_KEY === env.SECRETS_MASTER_KEY
  ) {
    checks.push({ id: "independent-key-material", status: "invalid" });
  }
  for (const name of ["JWT_ACCESS_SECRET", "JWT_REFRESH_SECRET"]) {
    checks.push({
      id: name,
      status: !env[name]
        ? "missing"
        : env[name].length >= 32
          ? "pass"
          : "invalid",
    });
  }
  return checks;
}
