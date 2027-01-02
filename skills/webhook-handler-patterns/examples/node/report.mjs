// One source, one report per event. Delivery metadata changes on retry.
// Project just the inputs to the report, in a consistent field order.
export function reportJob({ event }) {
  const { id, batch, picks } = event;
  const items = picks.map(({ sku, units }) => ({ sku, units }));
  return { id, input: JSON.stringify({ batch, items }) };
}

// A retry can run the calculation again. Keep it free of external effects.
export function packingList({ batch, items }) {
  const totals = new Map();
  for (const { sku, units } of items) {
    totals.set(sku, (totals.get(sku) ?? 0) + units);
  }
  return { batch, totals: Object.fromEntries(totals) };
}
