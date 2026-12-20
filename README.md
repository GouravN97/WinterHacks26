# Blanket Run

A shared noticeboard for a winter blanket drive: which pile of donated blankets goes to which shelter, and who's
carrying it. Two volunteers can never claim the same pile, and a shelter that says "we have enough" never gets sent
blankets it doesn't need.

Built on AWS Amplify Hosting, Amazon API Gateway, AWS Lambda, Amazon DynamoDB (transactions), Amazon Bedrock,
Amazon CloudWatch and AWS X-Ray, all deployed from one [`template.yaml`](template.yaml) with AWS SAM.

- [LIVE APP](https://main.d310c23ns79ntc.amplifyapp.com/?drive=demo)
- [WRITE-UP](docs/WRITEUP.md)
- [DEMO VIDEO](https://youtu.be/z9oH-iuw8T0)
- [Architecture](docs/ARCHITECTURE.md)
- [API contract](docs/API.md)

## Team Baddies
Gourav Nayak, Thapan K, Rihan Doshi, Sricharan Anand

## Deploy it yourself

You need an AWS account, the [AWS CLI](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html)
signed in (`aws configure`), the [AWS SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html)
and Node.js 22.

1. **Backend.** From the repo root: `sam build && sam deploy`. It creates the stack `blanket-dev` in `ap-south-1`
   and prints `ApiUrl`, `TableName` and `DashboardUrl`.
2. **Sample data.** `curl -X POST <ApiUrl>/api/drives/demo/reset` fills the `demo` drive.
3. **Website.** In the Amplify console, connect this repo's `main` branch, set the environment variable
   `VITE_API_URL` to `ApiUrl`, and deploy. [`amplify.yml`](amplify.yml) has the build steps. To run it on
   your laptop instead: `npm ci`, put `VITE_API_URL=<ApiUrl>` in `.env.local`, then `npm run dev`.

The live stack is `sam deploy --config-env live`. Add `--parameter-overrides AlertEmail=you@example.com` for
alarm and budget emails.

## Tests

In `api/`:

- `npm run test:unit`: API, board and metrics, no AWS needed.
- `TABLE_NAME=<TableName> npm test`: the stock rules and race tests against a real table.
