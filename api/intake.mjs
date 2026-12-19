// api/intake.mjs  (Role 4)
// IntakeFunction: reads a shelter's plain-language message and PROPOSES needs.
// It never writes stock. A person confirms, and the normal PUT needs route saves.
//
// Route: POST /api/drives/{driveId}/intake   body: { shelterId, text }
// Reply: 200 { needs: [{ itemType, requested }], unclear: ["..."] }
//        503 { code: 'AI_UNAVAILABLE', message }   (any Bedrock failure)
//        400 { code: 'BAD_INPUT', message }
//
// Local dev without Bedrock: set INTAKE_MOCK=1 (simple regex parser, no AWS calls).

export const ITEMS = ['blankets', 'jackets', 'sweaters', 'socks']; // agreed list
const STEP = 5;        // quantities are multiples of 5
const MAX_QTY = 500;   // sanity cap per item
const MAX_TEXT = 1000; // longest message we accept

export const SET_NEEDS_TOOL = {
  toolSpec: {
    name: 'set_needs',
    description: 'Items the shelter is asking for. Use requested 0 when the shelter says it no longer needs an item.',
    inputSchema: {
      json: {
        type: 'object',
        properties: {
          needs: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                itemType: { type: 'string', enum: ITEMS },
                requested: { type: 'integer', minimum: 0 },
              },
              required: ['itemType', 'requested'],
            },
          },
          unclear: { type: 'array', items: { type: 'string' } },
        },
        required: ['needs'],
      },
    },
  },
};

const SYSTEM = `You read short messages from shelters asking for donated winter clothing.
Call the set_needs tool exactly once.
Allowed item types: ${ITEMS.join(', ')}.
Map synonyms and other languages onto these (for example kambal or razai -> blankets, coat -> jackets, jumper -> sweaters, moze -> socks). Fix typos.
Put the number the shelter actually wrote. If a shelter says it no longer needs an item, use requested 0.
Anything that is not an allowed item, or any amount you cannot read, goes in unclear as a short phrase. Never guess a number.`;

// Turn whatever the model returned into a safe proposal. Pure function, easy to test.
export function normalizeProposal(toolInput) {
  const raw = Array.isArray(toolInput?.needs) ? toolInput.needs : [];
  const unclear = Array.isArray(toolInput?.unclear)
    ? toolInput.unclear.filter((s) => typeof s === 'string' && s.trim()).map((s) => s.trim().slice(0, 120))
    : [];

  const totals = new Map();
  for (const n of raw) {
    if (!ITEMS.includes(n?.itemType)) {
      unclear.push(`Unknown item: ${String(n?.itemType).slice(0, 40)}`);
      continue;
    }
    const q = Number(n.requested);
    if (!Number.isFinite(q) || q < 0) {
      unclear.push(`Couldn't read the amount for ${n.itemType}`);
      continue;
    }
    totals.set(n.itemType, (totals.get(n.itemType) ?? 0) + q); // same item twice: add up
  }

  const needs = ITEMS.filter((i) => totals.has(i)).map((itemType) => ({
    itemType,
    requested: Math.min(MAX_QTY, Math.ceil(totals.get(itemType) / STEP) * STEP), // round UP to a multiple of 5
  }));

  return { needs, unclear: unclear.slice(0, 10) };
}

// ---- model callers -------------------------------------------------------

let client; // reused across warm invocations
async function bedrockConverse({ text }) {
  const { BedrockRuntimeClient, ConverseCommand } = await import('@aws-sdk/client-bedrock-runtime');
  // Bedrock is blocked in ap-south-1 on our account, so only this client goes to us-east-1.
  // Everything else (Lambda, DynamoDB, API Gateway) stays in Mumbai.
  client ??= new BedrockRuntimeClient({ region: process.env.BEDROCK_REGION ?? 'us-east-1' });
  const res = await client.send(
    new ConverseCommand({
      modelId: process.env.BEDROCK_MODEL_ID ?? 'us.amazon.nova-lite-v1:0',
      system: [{ text: SYSTEM }],
      messages: [{ role: 'user', content: [{ text }] }],
      // Force the tool call. Without toolChoice, Nova Lite sometimes answers in plain text and no toolUse block comes back.
      toolConfig: { tools: [SET_NEEDS_TOOL], toolChoice: { tool: { name: 'set_needs' } } },
      inferenceConfig: { temperature: 0, maxTokens: 400 },
    }),
  );
  const block = res.output?.message?.content?.find((c) => c.toolUse);
  return block?.toolUse?.input ?? { needs: [], unclear: ['No needs found in that message'] };
}

// Very rough stand-in so the shelter screen can be built before Bedrock works.
export async function mockConverse({ text }) {
  const needs = [];
  const re = /(\d+)\s*(blankets?|jackets?|sweaters?|socks?)/gi;
  for (const m of text.matchAll(re)) {
    const word = m[2].toLowerCase();
    const itemType = word.startsWith('blanket') ? 'blankets' : word.startsWith('jacket') ? 'jackets' : word.startsWith('sweater') ? 'sweaters' : 'socks';
    needs.push({ itemType, requested: Number(m[1]) });
  }
  return needs.length ? { needs } : { needs: [], unclear: ['(mock) No needs found in that message'] };
}

const defaultConverse = (args) => (process.env.INTAKE_MOCK === '1' ? mockConverse(args) : bedrockConverse(args));

// ---- handler -------------------------------------------------------------

const reply = (statusCode, body) => ({
  statusCode,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

// Role 2 can pass a wrapped client (for X-Ray) or tests can pass a fake.
export function makeHandler({ converse = defaultConverse } = {}) {
  return async (event) => {
    let body;
    try {
      body = JSON.parse(event.body ?? '{}');
    } catch {
      return reply(400, { code: 'BAD_INPUT', message: 'Body must be JSON' });
    }
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (!text || text.length > MAX_TEXT) {
      return reply(400, { code: 'BAD_INPUT', message: `text must be 1 to ${MAX_TEXT} characters` });
    }

    try {
      const proposal = normalizeProposal(await converse({ text }));
      return reply(200, proposal);
    } catch (err) {
      console.error(JSON.stringify({ intakeError: err?.name, message: err?.message }));
      return reply(503, { code: 'AI_UNAVAILABLE', message: "Couldn't read that message. Fill the form instead." });
    }
  };
}

export const handler = makeHandler();