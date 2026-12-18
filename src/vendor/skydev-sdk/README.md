# SkyDev Device SDK for Node — v1.9.3

Vendor SDK shipped with the SkyDev SD-400 lane controller (2D scanner SD-2D-7, OCR-B
passport reader, PIR mantrap sensor, servo door drives). **SkyDev is a fictional vendor
created for this demo.** The SDK is reproduced here as it was received: do not modify it,
upgrades come as drop-in replacements from the vendor.

Integration notes (from the vendor PDF, rev F):

* Call `SkyDev_Init()` once. The handle is global; a second call re-opens the link.
* Events are **not** pushed. The application must call `SkyDev_Poll()` at least every
  100 ms or the agent drops the oldest events (queue depth 64).
* Callbacks are dispatched from inside `SkyDev_Poll()`.
* Barcode payloads are framed STX ... ETX and Latin-1 hex encoded. Use
  `SkyDev_BcrStrip()`.
* OCR payloads use CR as the MRZ line separator.
* Door commands are asynchronous; the RC arrives in the callback. `-7` = jam.
* LEDs are a bit mask: `0x01` green, `0x02` amber, `0x04` red, `0x10` blink.
* End of life: the SD-2D-7 scanner is end-of-sale; SkyDev has no successor SDK.
