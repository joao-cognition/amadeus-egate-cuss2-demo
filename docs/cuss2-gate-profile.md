# CUSS 2 lab profile

The platform implements the subset required for this lane, not certified
conformance. See the MIT `cuss2` 2.3.93 SDK and `cuss2-typescript-models` 1.0.6.
Use form POST `/oauth/token` with grant `client_credentials`, `client_id`
and `client_secret`. Send ApplicationData frames with token, deviceID,
requestID and directive in `meta` to WS `/platform/subscribe`. Request environment,
components and state transitions. After AVAILABLE the emulator activates the app.
Enable readers and consume unsolicited DATA_PRESENT records. Illumination uses
`peripherals_send` with `illuminationData`.

| Local component | Record |
|---|---|
| 1 barcode / 2 passport / 3 camera | PDF417 text / CODELINE TD3 / base64 stub |
| 4 illumination | CLR_GREEN, CLR_AMBER, CLR_RED or CLR_OFF |
| 5 entry / 6 exit | Custom motor profile: send a TEXT record OPEN or CLOSE; wait for completion |
| 7 presence | Custom sensor profile: TEXT JSON with integer `count` |

Door and sensor conventions are **local extensions**, not guaranteed in a sandbox.
The controller uses the MIT TypeScript models and discovers IDs over the
subscription with `platform_components`. IDs above describe this emulator.
The local simulation starts with `GATE_PLATFORM=cuss2 make demo`. For standalone
targets, supply the URL and client credentials in the controller environment.
The controller uses `CUSS2_DEVICE_ID` or the configured gate device ID.

The scanner, light, two GATE-PROFILE actuators and presence sensor are
mandatory. Both `requirePassport` and `requireFace` default to true in the
shipped gate configuration. The first requires a document reader. The second
requires both passport checking and a camera because the synthetic matcher
uses the passport number. A missing required component fails startup. To
disable a check use a separate `EGATE_DATA_DIR` with an explicit policy.
Connection loss takes the controller offline. Restart the controller to
authenticate again after link loss or token expiry.

### Manual injection

Discover IDs via POST `/app/components`. For the emulator only, the development
defaults are exported by `src/platform/platform.ts`. With the secret in the
environment use the following on a trusted local lane:

```sh
node --input-type=module <<'JS'
const url = 'http://127.0.0.1:7700/app/components/1';
const client_secret = process.env.CUSS2_CLIENT_SECRET;
const response = await fetch(url, {method:'PATCH', headers:{'content-type':'application/json'},
  body:JSON.stringify({client_secret, message_code:'MEDIA_ABSENT'})});
console.log(response.status);
JS
```

For TIMEOUT change `message_code`. For reads append `/payload` and replace
the message code with `dataRecords: [{data, dsTypes: ['DS_TYPES_BARCODE'],
dataStatus:'DS_OK', encoding:'TEXT'}]`. For MRZ use component 2 and
`DS_TYPES_CODELINE`. Use synthetic documents exclusively.

## Elevation AI · untested

1. Follow the [sandbox guide](https://github.com/elevationai/cuss2-sandbox-docs).
   Generate a client in the team's Sandbox UI. Set `CUSS2_CLIENT_ID` and
   `CUSS2_CLIENT_SECRET` in the server environment only, never in a URL.
2. Export `CUSS2_URL=https://cloudsandbox.azurewebsites.net` and set
   `CUSS2_DEVICE_ID` to the assigned device GUID. Start the built monitor with
   `TWIN_MODE=sandbox npm run twin:server`. In another shell with the same
   environment run `TWIN_HUB=ws://127.0.0.1:7800/ingest GATE_PLATFORM=cuss2 npm run gate`.
   HTTPS and WSS are required outside loopback.
3. Check the component list with the sandbox API, then inject a barcode or
   status using the reported scanner ID. If the sandbox lacks the gate
   extensions, expect a missing-component error and limit the check to
   discovery. Sandbox credentials were unavailable for this migration.
