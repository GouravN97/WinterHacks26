# Blanket Run API

Base URL: the `ApiUrl` output of the stack (in the web app: `VITE_API_URL`).
Every body is JSON. Every error reply is `{ code, message, ...details }`: show `message` to the person.

Until the API is live, build screens against [`api/sample/board.json`](../api/sample/board.json)
(regenerate with `npm run sample-board` in `api/`).

## Routes

| Action | Route | Body | Returns |
|---|---|---|---|
| Start a demo drive | `POST /api/drives` | none | `{ driveId }`, a fresh sample drive |
| Board | `GET /api/drives/{driveId}/board` | none | the board (below). Poll every 2 s while the tab is visible |
| Reset a drive | `POST /api/drives/{driveId}/reset` | none | `{ driveId }`, back to the sample data |
| Claim | `POST /api/drives/{driveId}/claims` | `runId, bundleId, shelterId, volunteer, phone` | the run |
| Pick up | `POST /api/drives/{driveId}/runs/{runId}/pickup` | none | the run |
| Release | `POST /api/drives/{driveId}/runs/{runId}/release` | none | the run |
| Reroute | `POST /api/drives/{driveId}/runs/{runId}/reroute` | `fromShelterId, toShelterId` | the run |
| Confirm delivery | `POST /api/drives/{driveId}/runs/{runId}/deliver` | `shelterId, received` | the run |
| Change a need | `PUT /api/drives/{driveId}/shelters/{shelterId}/needs/{itemType}` | `oldRequested, requested` | the need |
| Race test | `POST /api/drives/{driveId}/race-test` | none | `{ sent, won, winner, refused, other, retries, checkOk, problems, ms }` (`winner` is which of the 20 claims won, 1–20, or 0 if none) |
| Read a shelter's message | `POST /api/drives/{driveId}/intake` | `shelterId, text` | `{ needs: [{ itemType, requested }], unclear: [...] }`. Writes nothing |

- `runId`: make it once per tap (`crypto.randomUUID()`) and reuse it on every retry. Sending the same claim twice returns the same run.
- IDs: letters, digits, `-` and `_`, up to 64 characters. `volunteer` up to 60 characters, `phone` up to 20.
- `requested` is a multiple of 5. `oldRequested` is the `requested` value the screen showed, so two shelter staff can't overwrite each other.
- `received` is a whole number from 0 to the run's `qty`.
- Item types: `blankets`, `jackets`, `sweaters`, `socks`. Every shelter has a need row for each one.

## Error codes

| Code | Status | What the screen does |
|---|---|---|
| `BAD_INPUT` | 400 | Show the message. A bug in the screen, usually |
| `NOT_FOUND` | 404 | Reload the board |
| `BUNDLE_TAKEN` | 409 | "Someone just claimed this" (`by` holds their name), then offer the next closest bundle of the same type |
| `NEED_FILLED` | 409 | That shelter has enough. Offer another shelter |
| `WRONG_STATUS` | 409 | Things moved on. Reload the board |
| `RUN_EXISTS` | 409 | That `runId` was used for another bundle. Make a new one |
| `BUSY` | 503 | Retry with the same `runId`; after 3 tries, "Busy, tap again" |
| `AI_UNAVAILABLE` | 503 | "Couldn't read that message. Fill the form instead." |
| `SERVER_ERROR` | 500 | Show the message |
| (none) | 429 | API Gateway's throttle: the body is `{"message":"Too Many Requests"}` with no `code`. Wait a moment and try again. Intake allows about 1 call a second, race test 1 every 2 seconds, reset 1 every 2 seconds, new drive 1 a second; every other route 50 a second |

## The board

```jsonc
{
  "driveId": "demo",
  "serverTime": 1797585000000,          // use this, not the phone's clock, for countdowns
  "itemTypes": ["blankets", "jackets", "sweaters", "socks"],
  "points":   [{ "id", "name", "lat", "lng" }],
  "shelters": [{ "id", "name", "lat", "lng", "phone" }],
  "bundles":  [{ "id", "pointId", "itemType", "qty", "status", "runId" }],   // status: available | claimed | picked_up | delivered
  "needs":    [{ "shelterId", "itemType", "requested", "remaining", "delivered", "cutAt" }],
  "runs":     [{ "id", "bundleId", "shelterId", "itemType", "qty", "volunteer", "phone",
                 "status", "claimedAt", "expiresAt", "received", "deliveredAt" }],        // status: claimed | picked_up | released | delivered
  "events":   [{ "time", "type", "message" }],                                          // newest first, at most 30
  "offers":   [{ "runId", "volunteer", "phone", "itemType", "qty", "fromShelterId",
                 "toShelterId", "km", "surplus", "since" }],
  "stockOk": true
}
```

**Offers.** When a shelter cuts a need below what drivers already on the road are carrying, the board offers the
newest of those drivers the nearest shelter that still has room (`toShelterId`, `km`). Accepting is a normal reroute
call. If no shelter has room, `surplus` is true and `toShelterId` is null: deliver as planned. The organizer shows
"Call driver" once `serverTime - since` passes 60 seconds.
