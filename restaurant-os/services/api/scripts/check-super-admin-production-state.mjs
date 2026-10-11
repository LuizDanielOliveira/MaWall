/**
 * O SUPER-ADMIN DE PRODUCAO E UMA CONTA DE VERDADE — leitura, nunca escrita.
 *
 * Decisao do dono de 11/10/2026: `SUPER_ADMIN_EMAILS` continua
 * `admin@demo.com` em producao ("eu quero assim"), e isso deixa de ser
 * impedimento do GO (`docs/releases/super-admin-decisao-do-dono-2026-10-11.md`).
 * O nome do e-mail nao e o risco; o risco seria a conta ter a senha da semente
 * de demonstracao (`prisma/seed.ts` cria `admin@demo.com / admin123` em banco
 * local) ou nao ter segundo fator. Este script prova as duas coisas sem tocar
 * em nada:
 *
 *   - a sessao do banco e somente leitura (`default_transaction_read_only`);
 *   - para cada e-mail de `SUPER_ADMIN_EMAILS`: a conta existe e esta ACTIVE,
 *     a senha NAO confere com nenhuma senha de semente conhecida (argon2.verify
 *     contra o hash; o hash nunca e impresso) e ha credencial de MFA ativa;
 *   - a saida e so o veredito, sem hash, sem id de usuario.
 *
 * Uso (de services/api, com a URL publica do banco de producao no ambiente):
 *   SUPER_ADMIN_EMAILS=... DATABASE_URL=... node scripts/check-super-admin-production-state.mjs
 * Saida 0 = SEGURO; 1 = qualquer outra coisa.
 */
import argon2 from 'argon2';
import pg from 'pg';
import { fileURLToPath } from 'node:url';

/** Senhas que o repositorio grava em bancos locais (prisma/seed*.ts). */
export const SENHAS_DE_SEMENTE = Object.freeze([
  'admin123',
  'gerente123',
  'garcom123',
  'caixa123',
  'cozinha123',
  'bar12345',
]);

/** Lista de `SUPER_ADMIN_EMAILS` sem prazo (`email|AAAA-MM-DD`) e normalizada. */
export function emailsDaLista(valor) {
  return [
    ...new Set(
      String(valor ?? '')
        .split(',')
        .map((item) => item.split('|')[0].trim().toLowerCase())
        .filter(Boolean),
    ),
  ];
}

/**
 * O veredito de uma conta, puro: recebe o que foi lido e devolve problemas.
 * `senhaDeSemente` e o resultado ja calculado de "alguma senha de semente
 * confere com o hash".
 */
export function problemasDaConta({ existe, status, senhaDeSemente, temMfa }) {
  if (!existe) return ['CONTA_INEXISTENTE'];
  const problemas = [];
  if (status !== 'ACTIVE') problemas.push(`STATUS_${status}`);
  if (senhaDeSemente) problemas.push('SENHA_DE_SEMENTE');
  if (!temMfa) problemas.push('SEM_MFA');
  return problemas;
}

async function main() {
  const connectionString =
    process.env.DATABASE_PUBLIC_URL ?? process.env.DATABASE_URL;
  const emails = emailsDaLista(process.env.SUPER_ADMIN_EMAILS);
  if (!connectionString || emails.length === 0) {
    console.error(
      'SUPER_ADMIN_CHECK_FAILED: defina DATABASE_URL e SUPER_ADMIN_EMAILS',
    );
    process.exit(1);
  }
  const pool = new Pool({
    connectionString,
    max: 1,
    connectionTimeoutMillis: 10_000,
    application_name: 'mawall-super-admin-state-check',
    options: '-c default_transaction_read_only=on',
  });
  try {
    const contas = [];
    for (const email of emails) {
      const { rows } = await pool.query(
        `SELECT u."passwordHash", u.status::text AS status,
                EXISTS (SELECT 1 FROM "MultiFactorCredential" m WHERE m."userId" = u.id) AS "temMfa"
           FROM "User" u WHERE lower(u.email) = $1`,
        [email],
      );
      const linha = rows[0];
      let senhaDeSemente = false;
      if (linha?.passwordHash) {
        for (const senha of SENHAS_DE_SEMENTE) {
          if (
            await argon2.verify(linha.passwordHash, senha).catch(() => false)
          ) {
            senhaDeSemente = true;
            break;
          }
        }
      }
      const problemas = problemasDaConta({
        existe: Boolean(linha),
        status: linha?.status,
        senhaDeSemente,
        temMfa: Boolean(linha?.temMfa),
      });
      contas.push({ email, problemas });
    }
    const seguro = contas.every((conta) => conta.problemas.length === 0);
    console.log(
      JSON.stringify(
        {
          veredito: seguro ? 'SEGURO' : 'INSEGURO',
          lidoEm: new Date().toISOString(),
          contas,
        },
        null,
        2,
      ),
    );
    process.exitCode = seguro ? 0 : 1;
  } catch (error) {
    const code =
      typeof error === 'object' &&
      error !== null &&
      typeof error.code === 'string'
        ? error.code
        : 'UNKNOWN';
    console.error(`SUPER_ADMIN_CHECK_FAILED: ${code}`);
    process.exitCode = 1;
  } finally {
    await pool.end().catch(() => undefined);
  }
}

const { Pool } = pg;
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await main();
}
