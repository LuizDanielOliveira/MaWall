/** Optional partner fields stay absent when unavailable; false and zero are data. */
export function merchantDetailExtras(raw: Record<string, unknown>) {
  const ticket = raw.averageTicket;
  const cents = typeof ticket === 'number' ? Math.round(ticket * 100) : NaN;
  return {
    ...(typeof ticket === 'number' && ticket >= 0 && Number.isSafeInteger(cents)
      ? { averageTicketCents: cents }
      : Number.isSafeInteger(raw.averageTicketCents) &&
          Number(raw.averageTicketCents) >= 0
        ? { averageTicketCents: Number(raw.averageTicketCents) }
        : {}),
    ...(typeof raw.exclusive === 'boolean' ? { exclusive: raw.exclusive } : {}),
    ...(typeof raw.createdAt === 'string' &&
    Number.isFinite(Date.parse(raw.createdAt))
      ? { createdAt: raw.createdAt }
      : {}),
  };
}

export function merchantSalesChannels(raw: unknown[]) {
  const rows = raw.flatMap((entry) => {
    const object =
      entry && typeof entry === 'object' && !Array.isArray(entry)
        ? (entry as Record<string, unknown>)
        : null;
    const value = typeof entry === 'string' ? entry : object?.name;
    const name = typeof value === 'string' ? value.trim() : '';
    return name
      ? [
          {
            name,
            enabled:
              typeof object?.enabled === 'boolean' ? object.enabled : null,
          },
        ]
      : [];
  });
  return {
    salesChannels: rows.map(({ name }) => name),
    ...(raw.some((entry) => entry !== null && typeof entry === 'object')
      ? { salesChannelAvailability: rows }
      : {}),
  };
}
