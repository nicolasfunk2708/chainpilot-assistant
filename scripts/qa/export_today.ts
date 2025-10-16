export {};

const run = async () => {
  const r = await fetch('http://localhost:3000/api/kenny/export/orders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ todayOnly: true }),
  });
  const j = await r.json();
  console.log(JSON.stringify(j, null, 2));
};
run();
