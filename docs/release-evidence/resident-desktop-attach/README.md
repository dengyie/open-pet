# Resident Desktop Attach Evidence

This category stores append-only packaged Desktop → resident Backend acceptance packets. The current packet is pending and contains no target-machine observation:

- [2026-12-11T17-26-11Z-darwin-arm64-current-main-pending](./2026-12-11T17-26-11Z-darwin-arm64-current-main-pending/) — targets runtime source baseline `main@acef0509` on macOS arm64; packet indexing landed in documentation commit `80af0d60`; all nine checks remain pending.

A generated or partially filled packet cannot prove Desktop attachment. The strict validator requires all nine checks to pass, `credentialPolicy.recorded` to remain `false`, and an explicit non-disclosure review. Host `ready/resident` health, source regressions, and HTTPS health remain separate host-side evidence.
