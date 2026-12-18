# Architecture

Blanket Run is a shared noticeboard for a winter blanket drive. Donated items sit in bundles at collection points,
shelters post what they need, and volunteers claim a bundle and carry it to a shelter.

The hard part is keeping stock right when two volunteers claim the same bundle at the same moment, or a shelter
cuts its need while a driver is already on the road. Every change to stock is one DynamoDB transaction: it checks
the ledger and writes everything at once, or writes nothing.

Everything here except the Bedrock call is deployed from one [`template.yaml`](../template.yaml) with AWS SAM, in `ap-south-1` (Mumbai).

## The AWS path

```mermaid
flowchart TB
  subgraph Phones["Phones and laptops"]
    UI["React app<br/>volunteer, shelter, coordinator, race test"]
  end
  subgraph AWS["AWS, ap-south-1"]
    AMP["AWS Amplify Hosting<br/>serves the React app"]
    APIGW["Amazon API Gateway<br/>HTTP API, throttling, CORS"]
    subgraph Lambdas["AWS Lambda, Node.js 22 on Graviton"]
      API["ApiFunction<br/>routes and stock rules"]
      RACE["RaceTestFunction<br/>20 claims at once"]
      INTAKE["IntakeFunction<br/>AI reader"]
    end
    DDB[("Amazon DynamoDB<br/>one table, transactions")]
    BED["Amazon Bedrock, us-east-1<br/>Amazon Nova Lite"]
    CW["Amazon CloudWatch<br/>metrics, dashboard, alarms"]
    XR["AWS X-Ray<br/>traces"]
  end
  UI -->|"loads the site"| AMP
  UI -->|"JSON over HTTPS"| APIGW
  APIGW --> API
  APIGW --> RACE
  APIGW --> INTAKE
  API -->|"board reads, transactions"| DDB
  RACE -->|"transactions"| DDB
  INTAKE -->|"Converse API"| BED
  API -.->|"metric log lines"| CW
  RACE -.-> CW
  API -.->|"traces"| XR
  RACE -.-> XR
  INTAKE -.-> XR
```

Solid lines do the work; dotted lines report on it.

| Service | What it does here |
|---|---|
| AWS Amplify Hosting | Builds and serves the React app on every push to `main` |
| Amazon API Gateway (HTTP API) | The single front door: every route, CORS, and throttling (50 requests a second, bursts of 100) |
| AWS Lambda | Three functions: the API, the race test, and the AI intake. Each has its own memory, timeout and permissions |
| Amazon DynamoDB | The ledger: every bundle, need, run and event, changed only by transactions |
| Amazon Bedrock (Nova Lite) | Turns a shelter's typed message into *proposed* needs. A person confirms them; the AI never writes stock. Called in `us-east-1`, the only part outside Mumbai, because Bedrock isn't enabled for our account in `ap-south-1` |
| Amazon CloudWatch | Claim metrics from log lines, a dashboard, and two alarms |
| AWS X-Ray | A trace of every request through each Lambda and its DynamoDB calls |
| AWS SAM / CloudFormation | All of the above as code, created with `sam deploy` |
| AWS Budgets | Emails us if spend passes half the monthly budget |

API Gateway HTTP APIs don't send traces to X-Ray (only REST APIs do), so traces start at Lambda.

## Three rules

1. **Only the stock rules write stock.** Screens, the race test and the AI all go through `api/stock/`. The AI only
   proposes needs; a person confirms them through the normal `PUT needs` route.
2. **Extras never block the core.** The AI runs in its own Lambda, so a slow model can't slow down claims. If
   Bedrock fails, the shelter gets the plain form. If writing a metric fails, the claim still succeeds.
3. **Fail loudly.** Every error has a code and a plain message ([API.md](API.md#error-codes)). No screen pretends
   something worked.

## Inside the code

```mermaid
flowchart LR
  REQ["Request from<br/>API Gateway"] --> H["handler.mjs<br/>picks the route,<br/>turns errors into replies"]
  H -->|"GET board"| BOARD["board.mjs<br/>board reply,<br/>reroute offers"]
  H -->|"claims"| CLAIM["stock/claim.mjs"]
  H -->|"pickup, release, reroute,<br/>deliver, needs"| RUNS["stock/runs.mjs"]
  H -->|"new drive, reset"| SEED["seed.mjs<br/>sample drive"]
  BOARD -->|"tidies up first"| SETTLE["settle()<br/>releases expired holds<br/>and over-supply"]
  SETTLE --> RUNS
  CLAIM --> CORE["stock/core.mjs<br/>transact(): send, read reasons,<br/>retry conflicts"]
  RUNS --> CORE
  CORE --> DDB[("DynamoDB")]
  SEED --> DDB
  H -.-> MET["metrics.mjs<br/>one metric log line per call"]
  RACEF["race-test.mjs<br/>RaceTestFunction"] --> CLAIM
  RACEF --> CHECK["check()<br/>invariant checker"]
  INT["intake.mjs<br/>IntakeFunction"] --> BED["Bedrock"]
```

There's no background job. Each board refresh first runs `settle()`, which puts expired holds back on the shelf
and releases claims a shelter no longer needs. With several screens open, one does the tidying and the others find
it already done. Why this is safe is in [CORRECTNESS.md](CORRECTNESS.md).

## Data model

One table. Every item in a drive shares the partition key, so one query loads the whole board.

| Item | PK | SK |
|---|---|---|
| Collection point | `DRIVE#<driveId>` | `POINT#<id>` |
| Shelter | `DRIVE#<driveId>` | `SHELTER#<id>` |
| Bundle | `DRIVE#<driveId>` | `BUNDLE#<id>` |
| Need | `DRIVE#<driveId>` | `NEED#<shelterId>#<itemType>` |
| Run (a volunteer carrying one bundle) | `DRIVE#<driveId>` | `RUN#<id>` |
| Event | `DRIVE#<driveId>` | `EVENT#<time>#<id>` |

The rule that always holds: for every need, `remaining = requested - held - delivered`, where held means runs that
are claimed or picked up. And no bundle ever has two active runs.

Drives made by "Start a demo drive" and by the race test carry a DynamoDB TTL, so they delete themselves after a few
days. The `demo` drive never expires.

## Seeing AWS work

```mermaid
flowchart LR
  L["Each Lambda call"] -->|"one JSON log line<br/>in metric format"| LOGS["CloudWatch Logs"]
  LOGS -->|"turned into metrics<br/>automatically"| M["BlanketRun metrics<br/>ClaimWon, ClaimRefused by reason,<br/>ConflictRetries, LatencyMs,<br/>RaceTests, ServerErrors"]
  M --> DASH["Dashboard"]
  M --> AL2["Alarm: any 500 reply"]
  LERR["Lambda Errors"] --> AL1["Alarm: any crash"]
  L -->|"Tracing Active,<br/>SDK clients wrapped"| XR["X-Ray trace map"]
```

- **Metrics** use CloudWatch's embedded metric format: the code prints one JSON line and CloudWatch makes the
  metrics from it. There's no extra API call, so a claim isn't slowed down by its own metrics.
- **The dashboard** shows claims won against claims refused, why claims were refused, transaction conflicts retried,
  p50 and p95 latency, and errors.
- **Two alarms.** One fires when a function crashes. The API replies to its own errors with a 500 instead of
  crashing, and Lambda doesn't count that as an error, so a second alarm watches the `ServerErrors` metric.
- **X-Ray.** Every function has tracing on, and the DynamoDB client is wrapped, so each trace shows the Lambda
  and every database call inside it, with timings. The AI call shows inside the IntakeFunction's own time.

## Deployment

```mermaid
flowchart LR
  DEV["Laptop"] -->|"git push"| GH["GitHub repo"]
  GH -->|"push to main"| AMP["Amplify Hosting<br/>builds and serves the app"]
  DEV -->|"sam build, sam deploy"| CFN["AWS CloudFormation"]
  CFN --> LIVE["Stack blanket-live<br/>the one judges see"]
  CFN --> DEVS["Stack blanket-dev<br/>each developer's own"]
  LIVE --> RES["Table, HTTP API, 3 functions,<br/>dashboard, alarms, budget"]
```

To deploy your own copy, see [Deploy it yourself](../README.md#deploy-it-yourself).

## Choices we made

| We use | Instead of | Because |
|---|---|---|
| DynamoDB transactions with conditions | Read, check, then write | The check and the write happen together, so two claims can't both pass the check |
| A `runId` made by the phone, once per tap | A server-made ID | A retry on a weak signal sends the same `runId`, and the server returns the saved run instead of claiming twice |
| Board polling every 2 seconds | WebSockets | Simpler, works on any network, and each refresh also tidies up expired holds |
| Tidying on each board read | A scheduled job | Nothing to schedule or monitor, and a hold never outlives the next look at the board |
| A separate Lambda for the AI | Calling Bedrock from the API | A slow model can't slow claims, and only that function may call Bedrock |
| A separate Lambda for the race test | Running it inside the API | Its own memory and timeout, and it can't starve real requests |
| Embedded metric format | `PutMetricData` calls | Free with the logs, and adds no latency |
| HTTP API | REST API | Cheaper and faster. We give up X-Ray at the gateway, but traces still start at Lambda |
