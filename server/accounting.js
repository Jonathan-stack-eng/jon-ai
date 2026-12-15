const ledgerUrl =
  "https://jon-contabilidad.jon-contabilidad.workers.dev/api/v1/ledger";

export async function accountingSummary(token, request = fetch) {
  if (!/^[a-f0-9]{64}$/.test(token || ""))
    throw new Error("Usa un token vigente de Jon Contabilidad.");
  const response = await request(ledgerUrl, {
    headers: { Authorization: "Bearer " + token },
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error("Jon Contabilidad no autorizó la lectura.");
  const { accounts, entries } = await response.json();
  const classes = new Map(accounts.map((a) => [a.code, a.kind]));
  const months = new Map();
  for (const entry of entries) {
    const month = entry.date.slice(0, 7);
    const total = months.get(month) || {
      month,
      incomeCents: 0,
      expenseCents: 0,
    };
    if (classes.get(entry.credit) === "Ingreso")
      total.incomeCents += entry.cents;
    if (classes.get(entry.debit) === "Ingreso")
      total.incomeCents -= entry.cents;
    if (classes.get(entry.debit) === "Gasto") total.expenseCents += entry.cents;
    if (classes.get(entry.credit) === "Gasto")
      total.expenseCents -= entry.cents;
    months.set(month, total);
  }
  return [...months.values()]
    .sort((a, b) => b.month.localeCompare(a.month))
    .slice(0, 12);
}
