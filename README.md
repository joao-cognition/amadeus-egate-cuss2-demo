# Amadeus · E-gate integration lab

Independent demo, not production software or an official product. **Synthetic
documents and model gates only.** The live lane at B32 runs a legacy SkyDev
controller. A second interface on the same lane speaks a subset of IATA CUSS 2.

```sh
make demo
```

Use Node 22 and Make. Visit [the 3D twin](http://localhost:7800), select
**Run tailgating test** and compare Accepted with Airside. Diagnostics opens
the event stream, traffic controls and charts. Use the Top view switch for
an overhead camera or `/?flat=1` for a non-WebGL plan. The first build installs dependencies;
subsequent local runs need no external service. Restart to reset the controller,
including the boarded registry. Keep these local-only development services private.

```mermaid
flowchart LR
  A[Boarding app] --> B[SkyDev SDK v1]
  B -->|TCP polling :7701| C[Device agent]
  C --> V[Virtual lane]
  I[Scenario runner] -->|REST| V
  P[CUSS 2 platform :7700] --> V
  P -->|alternative backend| R[Pi model lane]
  A -. SKY-101 OAuth + WS .-> P
  A -. SKY-101 .-> S[Elevation AI sandbox]
  V --> H[Telemetry hub :7800]
  A --> H
  H --> D[Digital twin / replay]
```

## Verification

To validate a controller revision open a monitor with `npm run lab` (instead
of `make demo`). In a second terminal run `npm run validate:lane -- cuss2 11`.
This typechecks, runs unit tests, then launches a fresh emulator with **no
SkyDev agent**. It observes each traveller at the exit independently of
the controller's decisions. Unlike the regression suite this fails on any
unmet expectation, including open tickets. `npm run validate:lane -- skydev 07`
exercises the installed lane's two-occupant case. Replays land in `artifacts/`.

| Command | Scope |
|---|---|
| `make test typecheck` | Domain, scanner and mock GPIO |
| `make scenarios` | SkyDev gate and virtual lane |
| `make scenarios-cuss2` | Same scenarios via CUSS 2; unsupported on main |
| `make pi-smoke-mock` | Scripted model lane, no hardware needed |

CI uploads the scenario report and replay JSON for each platform. `PENDING`
means an open acceptance ticket, **not a pass**. See [SKY-101](demo/tickets/SKY-101.md)
and [SKY-102](demo/tickets/SKY-102.md). Export with
`npm run scenarios -- --only 07 --speed 1 --save-replays demo/replays --replay-tag local`.
Use [the replay list](http://localhost:7800/api/replays) and open
`/?replay=FILENAME&autoplay=1`. Download the [live trace](http://localhost:7800/api/export)
and put it under `demo/replays` to play it back.

The `bcbp` library decodes the first leg; gate assignment comes from
`data/flights.json`, not the barcode. TD3 check digits, expiry and surname
are checked. Face matching uses a synthetic capture token; the boarded registry
is in memory. No real DCS, identity verification or safety guarantees.

* [Platform profile and cloud sandbox — untested externally](docs/cuss2-gate-profile.md)
* [Pi hardware — wiring, budget, deployment and unverified bench procedure](docs/hardware/wiring.md)
