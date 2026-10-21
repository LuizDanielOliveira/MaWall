/** Synthetic fixture beyond PostgreSQL's 100 function-argument boundary. */
export function largeFinancialFixture() {
  const catalog = Array.from({ length: 53 }, (_, index) => ({
    table: `BkpLimit${String(index).padStart(2, "0")}`,
    columns: ["id", "status", "amountCents"],
    identity: ["id"],
    scope: [],
    money: ["amountCents"],
    group: "status",
  }));
  const money = Array.from({ length: 60 }, (_, index) => `value${index}Cents`);
  catalog.push({
    table: "BkpLimitWide",
    columns: ["id", "status", ...money],
    identity: ["id"],
    scope: [],
    money,
    group: "status",
  });
  const statements = catalog.map((entry) => {
    const values = (multiplier) =>
      entry.money.map((_, index) => (index + 1) * multiplier).join(",");
    return `CREATE TEMP TABLE "${entry.table}" (
      id text PRIMARY KEY, status text,
      ${entry.money.map((column) => `"${column}" integer`).join(",")}
    ) ON COMMIT DROP;
    INSERT INTO "${entry.table}" VALUES
      ('a', 'OPEN', ${values(7)}), ('b', 'OPEN', ${values(-2)});`;
  });
  const digest = (entry) => {
    const row = (id, multiplier) =>
      `md5(to_jsonb(ARRAY['${id}', ${entry.money
        .map((_, index) => `'${(index + 1) * multiplier}'`)
        .join(",")}, 'OPEN']::text[])::text)`;
    return `md5(${row("a", 7)} || ${row("b", -2)})`;
  };
  return {
    catalog,
    setupSql: statements.join("\n"),
    narrowDigestSql: digest(catalog[0]),
    wideDigestSql: digest(catalog.at(-1)),
  };
}
