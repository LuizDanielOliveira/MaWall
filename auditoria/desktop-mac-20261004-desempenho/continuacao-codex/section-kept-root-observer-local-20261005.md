# Late hidden root retention: local correction

Base: `ad7b8845464363ccf20ca554dcac5cde800e21ce`. Native portal run `section-portal-native-run-nLMwPN` had already recorded React reapplying `display:none!important` during a hidden lazy descendant commit without another SectionSwap parent commit. The portal's own visibility guard held; the lost invariant was retention of the section root under content-visibility.

The correction adds one observer per hidden frame, restricted to direct child additions/removals and direct HTMLElement root style attributes. Each callback requires a connected frame carrying hidden + inert + aria-hidden. It removes only React's important display marker, leaves descendant/SVG and ordinary authored display values alone, and disconnects on reveal/removal/identity replacement/StrictMode cleanup. There is no global/subtree observer, computed-style/layout read, timer or animation frame. The existing synchronous layout correction remains.

Independent static review is recorded in `section-kept-root-observer-independent-review.md`; root also read the patch and portable tests. Applied patch SHA-256: `1d0aea578d8136c88658704076501a5e845ac96d9f09282b5038ae9cf99d98a1`. Only SectionSwap, the new helper and its portable seven-case suite changed.

All executions used Node 22.23.3 under the canonical exclusive lock. The same seven-case suite with the original SectionSwap returned **5 passed / 2 failed**, including the reproduced important display marker after the real hidden lazy commit. The candidate returned **7/7 passed**, and integrated related section/portal tests returned **41/41 passed, zero skipped**, in 7.331 s. The baseline helper-specific cases intentionally used the draft helper; only the actual React integration cases distinguish the original and candidate SectionSwap.

Raw log SHA-256 values (gzip copies preserve the exact raw bytes):

| Log | SHA-256 |
| --- | --- |
| section-kept-root-observer-before-run1.log | d219e68ebf5eabf8b921467190ed7808298682c17d099e94b17a963eeef0dc37 |
| section-kept-root-observer-after-run1.log | 58034aa894717a78ff44401f7b46a167d5b0c79e4d2851d7ca53c7660037a947 |
| section-kept-root-observer-related-run1.log | 535e76e8b75f024ce925d204272741fe935e7b4900eb350ea5e7b9b7f4e025d8 |

This proves the local structural correction, not native layout/cache retention, speed, physical Mac behavior or release readiness. The 88-case native portal/CV/AX/focus/zero-RGBA matrix, normal navigation measurements and full final gate remain required. No payment, auth, query authority, frozen CSS or measurement limit changed.
