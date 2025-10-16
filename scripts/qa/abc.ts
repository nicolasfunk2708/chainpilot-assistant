export {};

const run = async () => {
  const r = await fetch('http://localhost:3000/api/kenny/simulate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind: 'abc_overview' }),
  });
  const j = await r.json();
  console.log(JSON.stringify(j, null, 2));
};
run();
