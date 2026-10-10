/**
 * PREVIA SEM BANCO do relatorio de liberacoes do Mercado Pago.
 *
 * O import de producao nao tem modo "ensaio": ele grava a importacao, as
 * linhas e a trilha (sem tocar em cobranca, estorno ou saldo). Antes de
 * importar o primeiro CSV REAL, o dono pode conferir aqui, na propria maquina,
 * se o ARQUIVO e aceito pelo MESMO parser da API — cabecalho, largura das
 * linhas, datas, saldo de abertura/fechamento — sem banco, sem rede e sem
 * credencial.
 *
 * Imprime so contagens, periodo, saldo, avisos por codigo/linha, o SHA-256 do
 * texto e os NOMES de colunas que o parser descarta. Nenhuma celula do arquivo
 * (id, valor, metodo) sai na tela: o arquivo real pode ter colunas de pagador.
 *
 * Uso (de services/api):
 *   npx tsx scripts/previa-relatorio-liberacoes.ts <relatorio.csv>
 *
 * Arquivo de operacao, fora de src/: nao entra no build nem no gate.
 */
import { readFileSync } from 'node:fs';
import {
  parseReleasedMoneyCsv,
  SettlementCsvError,
  sha256Hex,
} from '../src/payments/settlement/mercadopago-released-money.parser';

function main(): void {
  const path = process.argv[2];
  if (!path) {
    console.error('uso: previa-relatorio-liberacoes.ts <relatorio.csv>');
    process.exitCode = 2;
    return;
  }
  // Como a tela envia: texto UTF-8, sem normalizar fim de linha.
  const text = readFileSync(path, 'utf8');
  const fileSha256 = sha256Hex(text);
  try {
    const report = parseReleasedMoneyCsv(text);
    const byKind: Record<string, number> = {};
    const days = new Set<string>();
    for (const row of report.rows) {
      byKind[row.kind] = (byKind[row.kind] ?? 0) + 1;
      if (row.settlementDay) days.add(row.settlementDay);
    }
    const sortedDays = [...days].sort();
    console.log(
      JSON.stringify(
        {
          accepted: true,
          fileSha256,
          rows: report.rows.length,
          ledgerRows: report.ledgerRowCount,
          byKind,
          firstDay: sortedDays[0] ?? null,
          lastDay: sortedDays.at(-1) ?? null,
          days: sortedDays.length,
          periodStart: report.periodStart?.toISOString() ?? null,
          periodEnd: report.periodEnd?.toISOString() ?? null,
          utcOffset: report.utcOffset,
          openingBalanceCents: report.openingBalanceCents,
          closingBalanceCents: report.closingBalanceCents,
          balanceConsistent: report.balanceConsistent,
          columns: report.columns,
          ignoredColumns: report.ignoredColumns,
          warnings: report.warnings,
        },
        null,
        2,
      ),
    );
  } catch (error) {
    if (error instanceof SettlementCsvError) {
      console.log(
        JSON.stringify(
          {
            accepted: false,
            fileSha256,
            code: error.code,
            line: error.line,
            message: error.message,
          },
          null,
          2,
        ),
      );
      process.exitCode = 1;
      return;
    }
    throw error;
  }
}

main();
