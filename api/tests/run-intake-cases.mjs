// Runs the 10 sample messages against REAL Bedrock and prints what failed.
// Needs a working account:  MODEL_ID=apac.amazon.nova-lite-v1:0 AWS_REGION=<your region> node tests/run-intake-cases.mjs
// Use INTAKE_MOCK=1 to see how the mock does (it will fail the Hinglish and typo ones, which is expected).
import { readFile } from 'node:fs/promises';
import { handler } from '../intake.mjs';

const cases = JSON.parse(await readFile(new URL('./intake-cases.json', import.meta.url)));
let failed = 0;

// Two ways to run:
//   API_URL=https://<id>.execute-api.ap-south-1.amazonaws.com DRIVE_ID=<a drive id> node tests/run-intake-cases.mjs
//       -> calls the deployed API (needs IntakeFunction deployed; no local AWS keys needed)
//   node tests/run-intake-cases.mjs   -> calls the handler on your laptop (needs local AWS keys with Bedrock access, or INTAKE_MOCK=1)
async function callIntake(text) {
  if (process.env.API_URL) {
    const r = await fetch(`${process.env.API_URL}/api/drives/${process.env.DRIVE_ID ?? 'demo'}/intake`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ shelterId: 'test', text }),
    });
    return { statusCode: r.status, body: await r.text() };
  }
  return handler({ body: JSON.stringify({ shelterId: 'test', text }) });
}

for (const c of cases) {
  const res = await callIntake(c.text);
  const body = JSON.parse(res.body);
  const got = res.statusCode === 200 ? Object.fromEntries(body.needs.map((n) => [n.itemType, n.requested])) : null;
  const sameNeeds = got && JSON.stringify(Object.entries(got).sort()) === JSON.stringify(Object.entries(c.needs).sort());
  const unclearOk = !c.unclearNotEmpty || (body.unclear && body.unclear.length > 0);
  const ok = sameNeeds && unclearOk;
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  "${c.text}"`);
  if (!ok) console.log(`      expected ${JSON.stringify(c.needs)}${c.unclearNotEmpty ? ' + something in unclear' : ''}\n      got      ${res.statusCode === 200 ? JSON.stringify(body) : `HTTP ${res.statusCode} ${body.code}`}`);
}

console.log(`\n${cases.length - failed}/${cases.length} passed`);
process.exit(failed ? 1 : 0);