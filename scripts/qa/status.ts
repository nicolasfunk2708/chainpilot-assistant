export {};

const run = async () => {
  const r = await fetch('http://localhost:3000/api/kenny/status');
  const j = await r.json();
  console.log(JSON.stringify(j, null, 2));
};
run();
