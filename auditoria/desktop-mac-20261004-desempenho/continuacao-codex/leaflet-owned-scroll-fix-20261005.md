# Leaflet: release the scroll handler of each destroyed map

Base: `a60a32afe3d9918c930dc3752872b50cca710726`. The normal full/lite five-minute runs both accumulated 22 nodes and 22 listeners per navigation loop while the connected page stayed the same size. Heap inspection then identified three destroyed Leaflet maps still retained by successive scroll callbacks on the connected Activity host. The old controls accounted for 63 detached nodes; the complete heap growth and the remaining node per generation were not exclusively attributed to that path.

The installed Leaflet 1.9.4 registers the host scroll handler in `_initContainer` but does not remove it in `Map.remove()`. The fix calls the public `L.DomEvent.off(host, "scroll")` after successful `map.remove()`, using the host captured by that setup. There is no other Leaflet scroll owner on this component's host. Native third-party listeners remain intact. Cleanup is synchronous before the next setup; it deliberately does not use `finally`, which could clear a new owner's registration if Leaflet throws for a reused container.

This does not retain map instances across Activity transitions or incorporate the previously rejected retained-map experiment. It changes no payment, authorization, camera policy, theme animation, vendor implementation or benchmark threshold.

## Focused evidence

The V2 behavioral suite uses the real component, React Activity and installed Leaflet in jsdom. It observes actual event registration/removal and dispatch, with no private SDK-field access. Five scenarios cover repeated hide/reveal, third-party capture/bubble listeners, changed origin, actual StrictMode replay, and identity/conditional removal. The live map must still change zoom, pan on both axes and enforce its active scroll guard.

- Before source SHA256: `12d6df6bebc4c0f53a0c816942859cd969f7fa4ae0cc7f83c9d9f087d8c8c818`. Five subcases fail on retained listeners (six TAP failures including the parent); no setup failure. Log SHA256: `154f5fc67edc5ee5fa2878ff036ad2311b09b6d0a72600140af66a3b422c33e2`.
- Fixed source SHA256: `5c03980a05e55e0f084e5d84d10ebff495ad3378db420e059b869e6200fb3251`. The same five subcases pass (six TAP passes including the parent). Log SHA256: `71a69362f5a34cd9d25820e7d52581bd2644a45de47be64e4a97c96c9bf64e13`.
- External V2 suite SHA256: `d4f248e111cf437bd0286c1621ea09f23eb966960ce8df3d9f24fe4b02a5a780`. One portable copy is added to the regular web test suite; only module paths and its opening comment differ (SHA256 `10dde7901faac2db3044dcbbde6fbdbecef8bbb9f98cb652f12d3125f7c60c42`).

V1 and its failing receipts remain preserved. Its auxiliary camera oracle used an unjustified precision in degrees. V2 instead verifies the public projected position within Leaflet's half-pixel rounding bound on both axes, explicitly requiring an even 600×500 viewport, actual zoom change and a second pan greater than one pixel per axis. The event-lifetime assertions are unchanged.

Static lifecycle/ownership review found no blocker, independently checked by the review agents. The focused fixed source is byte-identical to the product edit. At the time of this note, execution of the portable test, fresh native post-GC census, five-minute memory check and final release gate remain pending. No claim of native memory stabilization, physical Mac performance or deployment follows from the jsdom results.

The portable suite then passed in the actual product location, together with the existing engine lifecycle, selection-retention and inspector-resize tests and the five pure fixtures for the corrected native memory instrument: **16/16 PASS**, exit 0. Log `leaflet-scroll-integrated-regression-run1.log`, SHA256 `b1d72d7c7ef9077bd6ad432ad49fbe6a904ba2679f5344497e7d2798d3319c80`. This closes the portable-test item above; the native census, five-minute check and final release gate still require the new committed build.

The first V26 build on `20bcb4a938bca123d49b64308b972d4310ac7041` failed TypeScript: the installed declarations omit the public two-argument `DomEvent.off(element, types)` overload implemented/documented by Leaflet 1.9.4. The product now declares that exact function signature locally at the call; it does not pass a third argument (which would select a different runtime branch), use private fields or change runtime cleanup. The same portable suite passed again, **6/6**, in `leaflet-scroll-typed-overload-run1.log`. The failed build log is retained; a new uniquely named build is required.
