import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type {
  DrainJournal,
  DrainJournalEntry,
} from './dead-letter-drain.runner';

/**
 * Journal JSONL em disco: uma linha por decisao/janela, gravada de forma
 * sincrona ANTES de o runner seguir adiante. E o checkpoint que faz a
 * campanha sobreviver a interrupcao no meio: o resume le o arquivo e retoma
 * da ultima janela integra.
 */
export class FileDrainJournal implements DrainJournal {
  constructor(readonly path: string) {
    mkdirSync(dirname(path), { recursive: true });
  }

  append(entry: DrainJournalEntry): void {
    appendFileSync(this.path, `${JSON.stringify(entry)}\n`, 'utf8');
  }

  readAll(): DrainJournalEntry[] {
    if (!existsSync(this.path)) return [];
    const raw = readFileSync(this.path, 'utf8');
    const entries: DrainJournalEntry[] = [];
    for (const line of raw.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        entries.push(JSON.parse(trimmed) as DrainJournalEntry);
      } catch {
        // Ultima linha pode estar truncada por um crash NO MEIO do append.
        // Ignora-la e o comportamento correto: a janela dela nao terminou de
        // ser journalada e sera reexecutada de forma idempotente no resume.
      }
    }
    return entries;
  }
}
