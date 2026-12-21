# Glazed project context

Glazed is a white-label cake catalogue portal. Each customer gets its own AWS stack. Version 1.0.0 is released (tag `v1.0.0`).

- Requirements: `REQUIREMENTS.md` (source of truth, FR-1 to FR-45). Task status: `TASKS.md` (M0 to M10 done).
- Current state, private data files, open items and lessons learned: `docs/HANDOVER.md`. Read it before starting.
- Before starting work, read `REQUIREMENTS.md`, `TASKS.md` and `docs/HANDOVER.md`. For new work, agree the changes with the user first, then add a milestone to `TASKS.md`.
- Update `TASKS.md`, the matching docs and `CHANGELOG.md` in the same commit as the work.
- Follow the NFRs on simplicity, comments and extensibility (NFR-9 to NFR-13). No database (NFR-10).
- Check every change with `npm run lint`, `npm test`, `sam validate --lint`, a deploy, a live check from `tests/e2e/`, and `scripts/check-stack.ps1`.

## Environment
- AWS: account `897768184156`, region `us-east-1`. Always pass `--profile AdministratorAccess-897768184156`. Never use static access keys.
- If the SSO session has expired, ask the user to run `aws sso login --profile AdministratorAccess-897768184156`.
- First customer: Raasa Bake, `CustomerName=raasa-bake`, stack `glazed-raasa-bake`, code prefix `RB`, live at https://raasabake.com. This stack is also the development and test stack.
- Deploy with `./scripts/deploy.ps1 -Customer raasa-bake` (add `-SiteOnly` for site files only).
- Tools: Node 22, SAM CLI 1.175.0, Git with Git Credential Manager. The GitHub CLI is not installed.
- Remote: https://github.com/Evalentics/Glazed.git, branch `main`.
- Do not deploy to AWS without the user's approval.
- Live tests use temporary Cognito users (email suppressed) and delete their photos; they use up cake codes.
