// Runs the race test several times against a deployed stack and prints each result.
// Fills the dashboard and the X-Ray trace map before filming.
//   node api/scripts/race-5.mjs <ApiUrl> [times]
const [base, times = '5'] = process.argv.slice(2);
if (!base) {
  console.error('usage: node api/scripts/race-5.mjs <ApiUrl> [times]');
  process.exit(1);
}

let failed = 0;
for (let i = 1; i <= Number(times); i += 1) {
  const res = await fetch(`${base.replace(/\/$/, '')}/api/drives/demo/race-test`, { method: 'POST' });
  const r = await res.json().catch(() => ({}));
  const ok = res.ok && r.won === 1 && r.checkOk === true;
  if (!ok) failed += 1;
  console.log(`run ${i}: HTTP ${res.status}  sent ${r.sent}  won ${r.won}  refused ${r.refused}  other ${r.other}`
    + `  retries ${r.retries}  checkOk ${r.checkOk}  ${r.ms} ms  ${ok ? 'OK' : 'FAILED'}`);
  if (!ok && r.problems?.length) console.log('  problems:', JSON.stringify(r.problems));
  await new Promise((resolve) => setTimeout(resolve, 2000)); // spread the runs out on the dashboard
}
console.log(failed ? `${failed} of ${times} runs failed` : `all ${times} runs: exactly 1 winner, stock adds up`);
process.exit(failed ? 1 : 0);
