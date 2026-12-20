# Blanket Run

A shared noticeboard for a winter blanket drive. It matches donated blankets, jackets, sweaters and socks to the shelters that need them, and keeps the stock honest while people claim, carry and deliver.

## The problem

Donations pile up at collection points while shelters run short somewhere else. Coordinating it by phone and spreadsheet breaks in two ways:

- Two volunteers tap "I'll take it" on the same pile at the same second, and the app promises one pile to two people.
- A shelter says "we have enough now" while a volunteer is already driving there, and blankets nobody needs get delivered.

Blanket Run never promises one pile to two people, and never sends blankets nobody needs.

## What it does

- **Volunteers** pick an available bundle, claim it, pick it up, and deliver it. If the destination stops needing it while they are driving, they are offered the nearest shelter that still does, and a map shows the route.
- **Shelters** set what they need, either with a form or by pasting a plain message such as "need 20 blankets and 10 jackets" (English or Hinglish). They confirm what actually arrived, for example 4 of 5.
- **The drive organizer** sees offers waiting for a driver, gets a Call button after 60 seconds, sees surplus, and sees whether the stock adds up.
- A **race test page** sends 20 claims for one bundle at the same moment and shows that exactly one wins.

## How it works

Every change to stock (claim, pick up, deliver, change a need) goes through one set of rules in AWS Lambda. Each change is a single DynamoDB transaction: it checks the ledger and writes everything, or writes nothing. That is what makes a double claim impossible. [CORRECTNESS.md](CORRECTNESS.md) explains why, and [ARCHITECTURE.md](ARCHITECTURE.md) has the diagrams.

### Tech stack

- Front end: React with Vite, hosted on AWS Amplify
- Back end: Node.js 22 on AWS Lambda (Graviton), behind an Amazon API Gateway HTTP API
- Data: Amazon DynamoDB, one table, changed only by transactions
- AI: Amazon Bedrock with Amazon Nova Lite, called through the Converse API with a fixed tool schema
- Observability: Amazon CloudWatch (embedded metrics, dashboard, alarms) and AWS X-Ray
- Deployment: AWS SAM, one `template.yaml`

```
Browser (React on AWS Amplify Hosting)
   |
Amazon API Gateway (HTTP API, throttled)
   |- Lambda: API and stock rules -> Amazon DynamoDB (one table, transactions)
   |- Lambda: race test           -> the same stock rules
   '- Lambda: AI intake           -> Amazon Bedrock (Amazon Nova Lite)
Amazon CloudWatch (metrics, dashboard, alarms) and AWS X-Ray (traces)
Everything deployed from one AWS SAM template.
```

### Where AWS fits

| Service | What we use it for |
|---|---|
| AWS Amplify Hosting | Builds and serves the React app on every push to `main` |
| Amazon API Gateway (HTTP API) | The front door: every route, CORS, and throttling |
| AWS Lambda | Three functions: the API and stock rules, the race test, and the AI intake |
| Amazon DynamoDB | The ledger: bundles, needs, runs and events in one table, changed only by transactions |
| Amazon Bedrock (Nova Lite) | Turns a shelter's message into proposed needs |
| Amazon CloudWatch | Claim metrics (won, refused by reason, retried conflicts, latency), a dashboard, and two alarms |
| AWS X-Ray | Traces from each Lambda into DynamoDB |
| AWS SAM / CloudFormation | All of the above as code in one `template.yaml` |
| AWS Budgets | A spend alert |

Bedrock is called in `us-east-1`, because it is not enabled for our account in Mumbai. Everything else runs in `ap-south-1`.

## Design choices

- **A person confirms what the AI read.** Bedrock only proposes needs. It never writes stock. The shelter edits and confirms, and the normal save route does the writing. A wrong guess cannot change stock.
- **The AI runs in its own Lambda.** A slow or failing model cannot slow down claims. If it fails, the shelter sees a message and the form is already on screen.
- **Structured output.** The model must call a `set_needs` tool whose schema allows only our four item types. We round quantities up to multiples of 5 and send anything unknown to an "unclear" list.
- **Safe retries.** A claim carries a run ID made once per tap. A retry on a weak connection sends the same ID, and the server returns the saved run instead of claiming twice.
- **A shelter cutting its need.** A claim not yet picked up is released automatically. A bundle already in a car is offered to the nearest shelter with room. If none has room, the driver is told to continue to the original shelter.
- **No scheduled job.** Expired holds and over-supplied claims are tidied up each time the board is loaded, so there is nothing to schedule or monitor.
- **Polling every 2 seconds** instead of WebSockets, paused when the tab is hidden. It is simple, works on any network, and the server rules decide what is true, not the screen.

## How we tested it

- **Race test on the live stack:** 5 runs of 20 simultaneous claims on one bundle. Every run: exactly 1 winner, 19 refused, 0 other, stock check passed, each run took 642 to 1138 ms with 10 to 19 collisions retried.
- **Stock tests:** ten tests against a real DynamoDB table, including 20 claims on one bundle, 20 bundles for a shelter with room for 5, the same claim sent three times, a pickup racing a need cut, a reroute with every request sent twice, and 200 random overlapping actions followed by an invariant check.
- **Intake:** 12 unit tests, plus 10 sample messages run against real Bedrock on the live API. 7 of 10 came out as expected, including English, Hinglish, typos, and "no more jackets needed". The three misses are listed below.
- **Walked end to end** on the live API: claim, pickup, a shelter cutting its need, the organizer's offer, the driver accepting, and the shelter confirming 4 of 5 arrived.

## AI tools we used

AI coding tools:
- Claude (Anthropic), and GPT-6 Luna (OpenAI)

AI inside the product:
- Amazon Bedrock with Amazon Nova Lite, for reading shelter messages.

## Known limits

- No sign-in. Users choose a role. This is a demo.
- The volunteer screen requires a 10-digit phone number, but the API accepts any non-empty value.
- The AI intake misses on three of our ten test messages: it returned zeros for other items when a message named something we do not stock ("water bottles"), it guessed 40 of every item for a vague message ("warm stuff for 40 kids"), and it returned zeros for a greeting. This is why a person always confirms before anything is saved.
- API Gateway HTTP APIs do not send traces to X-Ray, so traces start at Lambda.
