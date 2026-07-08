/**
 * Leader-election para os workers da Sinapse (hardening de produção) — núcleo
 * PURO. Vários pods no Railway rodando o MESMO `setInterval` duplicariam o
 * trabalho (recomputo do perfil, consolidação, iniciativa…). A trava distribuída
 * usa `pg_try_advisory_xact_lock(<int>)` do Postgres — sem tabela, sem migração:
 * só o pod que pega a trava roda o tick; os outros pulam.
 *
 * Este arquivo é só o hash determinístico do NOME da trava → um int32 estável
 * (FNV-1a), que é o argumento do advisory lock. Puro e testável.
 */

/** Nome da trava → chave int32 estável (FNV-1a). Mesma entrada → mesma chave. */
export function lockKeyOf(name: string): number {
  let h = 0x811c9dc5; // offset basis FNV-1a 32-bit
  for (let i = 0; i < name.length; i += 1) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 0x01000193); // prime FNV
  }
  // força para int32 com sinal (o range aceito pelo advisory lock do Postgres).
  return h | 0;
}
