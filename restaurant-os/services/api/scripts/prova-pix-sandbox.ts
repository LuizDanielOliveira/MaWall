/**
 * PAY-PIX-PILOT-001 — prova de ADAPTER contra a API REAL do sandbox PagBank.
 *
 * Nao usa dublê. O `PagSeguroClient` de producao, sem transporte injetado, fala
 * com `sandbox.api.pagseguro.com` de verdade. E isso que a prova com harness
 * nao alcanca: o dublê responde o que nos ensinamos a ele, e foi exatamente um
 * dublê mentindo (omitindo `paidCents`) que escondeu por meses o defeito de
 * liquidar sem comprovante, achado em 24/08.
 *
 * O simulador do PagBank decide o desfecho pela FAIXA DE VALOR, entao um unico
 * roteiro exercita os quatro caminhos sem mover dinheiro real:
 *   ate R$100 paga na hora | 100-200 paga com 5 min | 200-300 aguarda | 300-400 recusa
 *
 * Uso:
 *   node --env-file=<arquivo com PAGSEGURO_*> ... ou com as variaveis no ambiente:
 *   npx tsx prova-pix-sandbox.ts
 *
 * Arquivo de prova operada, fora de src/: nao entra no build nem no gate.
 */
import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { PagSeguroClient } from '../src/payments/pagseguro.client';

interface Caso {
  rotulo: string;
  centavos: number;
  esperado: string;
}

const CASOS: Caso[] = [
  { rotulo: 'paga na hora', centavos: 5_000, esperado: 'PAID rapido' },
  { rotulo: 'paga com 5 min de atraso', centavos: 15_000, esperado: 'WAITING agora, PAID depois' },
  { rotulo: 'fica aguardando', centavos: 25_000, esperado: 'WAITING' },
  { rotulo: 'recusada', centavos: 35_000, esperado: 'DECLINED/WAITING sem pagamento' },
];

function agoraMais(minutos: number): string {
  return new Date(Date.now() + minutos * 60_000).toISOString();
}

async function main(): Promise<void> {
  const config = new ConfigService(process.env);
  const client = new PagSeguroClient(config);

  console.log(
    JSON.stringify({
      habilitado: client.enabled(),
      ambiente: client.environment(),
      // O token nunca e impresso, nem em prefixo.
      tokenPresente: Boolean(process.env.PAGSEGURO_TOKEN),
    }),
  );
  if (!client.enabled()) throw new Error('cliente desabilitado: falta PAGSEGURO_TOKEN');
  if (client.environment() !== 'sandbox') {
    throw new Error(
      'RECUSADO: ambiente e ' + client.environment() + '. Esta prova so roda em sandbox.',
    );
  }

  const criados: Array<{ caso: Caso; referenceId: string; providerChargeId: string }> = [];

  for (const caso of CASOS) {
    const referenceId = 'prova-pix-' + randomUUID();
    const cobranca = await client.createPixCharge({
      referenceId,
      amountCents: caso.centavos,
      expiresAtIso: agoraMais(30),
      idempotencyKey: randomUUID(),
      payerName: 'Cliente de Prova MaWall',
    });
    criados.push({ caso, referenceId, providerChargeId: cobranca.providerChargeId });
    console.log(
      '[criado] ' +
        (caso.centavos / 100).toFixed(2).padStart(7) +
        ' BRL  ' +
        caso.rotulo.padEnd(26) +
        ' -> ' +
        cobranca.providerChargeId +
        '  QR ' +
        (cobranca.qrText ? cobranca.qrText.length + ' chars' : 'ausente'),
    );
  }

  // O simulador precisa de um instante para decidir o desfecho.
  await new Promise((r) => setTimeout(r, 8_000));

  console.log('');
  for (const item of criados) {
    const consulta = await client.consultCharge(item.providerChargeId);
    console.log(
      '[consulta] ' +
        (item.caso.centavos / 100).toFixed(2).padStart(7) +
        ' BRL  ' +
        item.caso.rotulo.padEnd(26) +
        ' status=' +
        String(consulta.providerStatus).padEnd(10) +
        ' pago=' +
        String(consulta.paid).padEnd(5) +
        ' paidCents=' +
        String(consulta.paidCents) +
        ' feeCents=' +
        String(consulta.feeCents),
    );
  }

  console.log('');
  console.log('IDs para reconsultar depois (o de 150,00 vira PAID em ~5 min):');
  for (const item of criados) {
    console.log('  ' + (item.caso.centavos / 100).toFixed(2) + ' -> ' + item.providerChargeId);
  }
}

main().catch((error: unknown) => {
  console.error('FALHOU: ' + (error instanceof Error ? error.message : String(error)));
  process.exitCode = 1;
});
