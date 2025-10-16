const sku = process.argv[2] || 'SKU-123';
export {};

const run = async () => {
  const r = await fetch('http://localhost:3000/api/kenny/simulate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind: 'optimize_sku', sku }),
  });
  const j = await r.json();
  console.log(JSON.stringify(j, null, 2));
};
run();
