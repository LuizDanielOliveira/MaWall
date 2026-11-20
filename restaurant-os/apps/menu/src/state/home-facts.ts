/**
 * DOIS FATOS DA CAPA (fidelidade ao prototipo v7, 19/11/2026).
 *
 *  - `closesAtLabel`: "23h" — ate que horas a loja fica aberta HOJE, lido das
 *    janelas que a loja publica (`openingHours`). So fala quando o agora esta
 *    DENTRO de uma janela; fora dela (aberta por excecao, turno aberto a mao)
 *    devolve `null` e a etiqueta continua "Aberto agora".
 *  - `homeLocality`: "Sorocaba · Jd. Saira" — a cidade (e o bairro, quando o
 *    endereco tem) para o topo da capa, no lugar de repetir o nome da loja.
 *
 * `openingHours` chega sem validacao de schema (a loja deixou de le-lo na R3),
 * entao tudo aqui desconfia do formato e desiste em silencio.
 */
type Window = { weekday: number; opensAt: string; closesAt: string };

function minutesOf(clock: unknown): number | null {
  const found = typeof clock === 'string' ? /^(\d{1,2}):(\d{2})$/.exec(clock) : null;
  if (!found) return null;
  const minutes = Number(found[1]) * 60 + Number(found[2]);
  return minutes >= 0 && minutes <= 24 * 60 ? minutes : null;
}

/** "23:00" -> "23h"; "23:30" -> "23h30"; "00:00" -> "0h". */
export function hourLabel(clock: string): string {
  const [hour, minute] = clock.split(':');
  return `${Number(hour)}h${minute === '00' ? '' : minute}`;
}

/** Dia da semana (0 = domingo) e minuto do dia, NO FUSO da loja. */
function wallClock(timeZone: string, atMs: number): { weekday: number; minutes: number } | null {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(atMs));
    const read = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
    const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(read('weekday'));
    const minutes = Number(read('hour')) * 60 + Number(read('minute'));
    return weekday >= 0 && Number.isFinite(minutes) ? { weekday, minutes } : null;
  } catch { return null; }
}

export function closesAtLabel(store: { timezone?: string | null; openingHours?: unknown }, nowMs: number): string | null {
  const windows = Array.isArray(store.openingHours) ? (store.openingHours as Window[]) : [];
  const now = store.timezone ? wallClock(store.timezone, nowMs) : null;
  if (!now || !windows.length) return null;
  for (const window of windows) {
    if (!window || typeof window.weekday !== 'number') continue;
    const opens = minutesOf(window.opensAt);
    const closes = minutesOf(window.closesAt);
    if (opens === null || closes === null || opens === closes) continue;
    const overnight = closes < opens; // 18:00 -> 02:00 fecha no dia seguinte
    const today = window.weekday === now.weekday && now.minutes >= opens && (overnight || now.minutes < closes);
    const afterMidnight = overnight && (window.weekday + 1) % 7 === now.weekday && now.minutes < closes;
    if (today || afterMidnight) return hourLabel(window.closesAt);
  }
  return null;
}

/**
 * "Rua Tal, 751, Sorocaba - SP" -> "Sorocaba"; "Rua Tal, 12, Jd. Saira, Sorocaba - SP"
 * -> "Sorocaba · Jd. Saira". Sem numero logo depois da rua nao da para saber o
 * que e bairro e o que e rua: devolve `null` e a capa fica com o nome de sempre.
 */
export function homeLocality(label: string | null | undefined): string | null {
  if (!label) return null;
  const parts = label.replace(/\s*[,;]\s*(?:Brasil|Brazil)\s*$/i, '').split(',').map((part) => part.trim()).filter((part) => part && !/^(?:CEP\s*:?\s*)?\d{5}-?\d{3}$/i.test(part));
  if (parts.length < 3 || !/^\d+[a-z]?$/i.test(parts[1]) && !/^s\/?n$/i.test(parts[1])) return null;
  const rest = parts.slice(2);
  const city = rest[rest.length - 1].replace(/\s*[-/]\s*[A-Z]{2}$/, '').trim();
  if (!city || /\d/.test(city)) return null;
  const district = rest.length > 1 ? rest[rest.length - 2] : '';
  return district && !/\d/.test(district) ? `${city} · ${district}` : city;
}
