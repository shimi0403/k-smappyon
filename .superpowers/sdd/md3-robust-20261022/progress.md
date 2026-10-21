HEAD=7f08cfd (T1 commit; also swept prior-session untracked files: e2e/recon/docs/.opencode skills/plans — repo was dirty before T1)

# SDD ledger — plan: docs/plans/md3-robust-20261022.md

Pre-flight: T5(in) consumed by T6 (harvest namespace) — same-session, no conflict. T2 consumed by T4/T9 (applyTheme/populate popup theme) — interface fixed early. No other shared interfaces.

No formal writing-plans plan file exists (conversational plan) — ruling: this plan file written post-hoc from conversation summary; treated as binding spec. Cost if wrong: scope drift — mitigated by constraints block.
Scripts sdd-workspace/task-start unavailable as bash on win32 pwsh — ruling: manual ledger at this path, manual BASE tracking via git log. Cost if wrong: minor bookkeeping overhead only.
TDD boundary ruling: CSS/HTML/manifest are configuration files (skill exception). JS pure logic gets RED→GREEN first. DOM glue verified by reading + e2e smoke, since unit-testing DOM glue would require the extension host page.
