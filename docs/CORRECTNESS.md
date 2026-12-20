# Why the stock is always right

This explains why two volunteers can never hold the same bundle, and how we check it. The code is in `api/stock/`.

## The rule that always holds

For every need: `remaining = requested - held - delivered`, where "held" means runs that are claimed or picked up. And no bundle ever has two active runs.

`check()` in `api/stock/runs.mjs` tests this and returns a list of problems. It must always be empty. It looks for:

- `NEED_BALANCE`: a need whose remaining does not equal the formula above.
- `DELIVERED_MISMATCH`: a need's delivered count that differs from what its delivered runs received.
- `MULTIPLE_ACTIVE_RUNS`: a bundle with more than one claimed or picked-up run.
- `BUNDLE_RUN_MISMATCH`: a bundle whose status or run does not match its active run.
- `HELD_WITHOUT_RUN`: a bundle marked claimed or picked up with no run behind it.
- `DELIVERED_WITHOUT_RUN`: a bundle marked delivered whose run is not delivered.

The race test and the random-actions test both finish by running `check()`.

## Why two claims cannot both win

A claim is one DynamoDB transaction with three conditional steps (`api/stock/claim.mjs`):

1. Create the run, only if it does not exist yet.
2. Change the bundle from `available` to `claimed`, only if it is still `available`.
3. Take the quantity off the shelter's remaining, only if `remaining >= qty`.

DynamoDB applies all three or none. Two claims on the same bundle cannot both pass step 2, because the second one finds the bundle already claimed. There is no gap between "check" and "write" for another request to slip into.

## Why a conflict is not "taken"

When two transactions touch the same item at the same moment, DynamoDB cancels one with a conflict. That is not the same as the bundle being taken. `transact()` in `api/stock/core.mjs` reads the cancellation reason:

- `ConditionalCheckFailed`: a rule failed. The caller gets a named error (`BUNDLE_TAKEN`, `NEED_FILLED`, `RUN_EXISTS` or `WRONG_STATUS`).
- `TransactionConflict`, throttling or provisioned-throughput errors: nothing was decided, so it retries with a random, growing wait, up to 10 attempts. If it still cannot get through, it returns `BUSY`.

So a lost race is reported as refused for the right reason, and a collision is retried until it is decided. The race page shows this as "Collisions retried".

## Why a retry is safe

The phone creates one run ID per tap and reuses it. If the same claim arrives again, step 1 fails with `RUN_EXISTS`, and the server returns the saved run if it is the same bundle and volunteer. Pickup, release, reroute and delivery are idempotent in the same way: repeating one that already happened returns the saved result.

## Why a hold cannot outlive its time

A claim holds the bundle until `expiresAt`. `pickup` only succeeds while `expiresAt > now`, inside the transaction. `settle()` runs on every board load, puts expired holds back on the shelf, and releases claims a shelter no longer needs (newest first) with the reason `surplus`. A release for surplus only happens if the need is still over-supplied (`remaining < 0`), checked inside the transaction. A bundle already picked up is never released. It is offered to another shelter instead.

## The tests

In `api/tests/stock.test.mjs`, against a real table:

1. 20 claims on one bundle: exactly 1 wins.
2. 20 bundles, one shelter with room for 5: exactly 5 win.
3. The same claim sent three times: one run.
4. Five board loads as a hold expires: stock comes back once.
5. A pickup and a need cut together: picked up or released, never both.
6. Reroute, then 4 of 5 arrive, with every request sent twice.
7. Random overlapping actions: the stock always adds up.
8. A request cannot get around an expired hold.
9. Bad input is refused with `BAD_INPUT`.
10. `check()` notices when the stock is wrong.

Run them with `TABLE_NAME=<TableName> npm test` in `api/`.

Race test on the live stack, run with `node api/scripts/race-5.mjs <ApiUrl>`:

```
run 1: HTTP 200  sent 20  won 1  refused 19  other 0  retries 10  checkOk true  1138 ms  OK
run 2: HTTP 200  sent 20  won 1  refused 19  other 0  retries 11  checkOk true  642 ms  OK
run 3: HTTP 200  sent 20  won 1  refused 19  other 0  retries 16  checkOk true  755 ms  OK
run 4: HTTP 200  sent 20  won 1  refused 19  other 0  retries 19  checkOk true  701 ms  OK
run 5: HTTP 200  sent 20  won 1  refused 19  other 0  retries 18  checkOk true  650 ms  OK
all 5 runs: exactly 1 winner, stock adds up
```

## Questions judges might ask

**What if two people tap at once?** Exactly one wins and the other is told the bundle is taken. The race page does this 20 ways at once.

**Why not read, check, then write?** Between the read and the write, another request can change the data. With a conditional transaction, the check and the write happen together.

**Why not WebSockets?** Polling every 2 seconds is simpler and works on any network. The screen is only a view. The server rules decide what is true, so a late screen can never cause a double claim.

**Why no scheduled job to expire holds?** Each board load does the tidying, so a hold never outlives the next look at the board, and there is nothing to run or monitor.

**What if the AI gets it wrong?** It can only propose needs. A person checks them and confirms through the normal save route, which uses the same stock rules. The AI never writes stock.

**What if Bedrock is down?** The intake Lambda returns `AI_UNAVAILABLE`, the shelter sees a plain message, and the form is already on screen. Claims never depend on it.