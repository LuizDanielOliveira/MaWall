/**
 * Recalcula esperado/diferença de caixas FECHADOS a partir dos vínculos atuais
 * (abertura + dinheiro recebido + entradas − saídas − sangrias). Corrige drift
 * herdado de seed/vínculos retroativos. Idempotente.
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

async function main() {
  const registers = await prisma.cashRegister.findMany({
    where: { status: 'CLOSED' },
    include: { movements: true, paymentRecords: true },
  });
  let fixed = 0;
  for (const reg of registers) {
    const cash = reg.paymentRecords
      .filter((p) => p.method === 'CASH')
      .reduce((s, p) => s + p.amountCents, 0);
    const sum = (type: string) =>
      reg.movements
        .filter((m) => m.type === type)
        .reduce((s, m) => s + m.amountCents, 0);
    const expected =
      reg.openingAmountCents + cash + sum('IN') - sum('OUT') - sum('WITHDRAWAL');
    const difference = reg.closingAmountCents - expected;
    if (reg.expectedCashCents !== expected || reg.differenceCents !== difference) {
      await prisma.cashRegister.update({
        where: { id: reg.id },
        data: { expectedCashCents: expected, differenceCents: difference },
      });
      fixed += 1;
      console.log(
        `  ${reg.name} ${reg.id.slice(0, 8)}: esperado ${reg.expectedCashCents} -> ${expected}, dif ${reg.differenceCents} -> ${difference}`,
      );
    }
  }
  console.log(`OK: ${registers.length} caixas fechados, ${fixed} recalculado(s).`);
}

main().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
