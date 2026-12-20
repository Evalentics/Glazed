# Glazed project context

Glazed is a white-label cake catalogue portal. Each customer gets its own AWS stack.

- Requirements: `REQUIREMENTS.md` (source of truth). Task status: `TASKS.md`.
- Before starting work, read both files and continue from the first unchecked task.
- Update `TASKS.md` and the matching docs in the same commit as the work.
- Follow the NFRs on simplicity, comments and extensibility (NFR-9 to NFR-13).

## Environment
- AWS: account `897768184156`, region `us-east-1`. Always pass `--profile AdministratorAccess-897768184156`. Never use static access keys.
- If the SSO session has expired, run `aws sso login --profile AdministratorAccess-897768184156`.
- First customer: Raasa Bake, `CustomerName=raasa-bake`, stack `glazed-raasa-bake`.
- Tools: Node 22, SAM CLI 1.175.0, Git with Git Credential Manager.
- Remote: https://github.com/Evalentics/Glazed.git, branch `main`.
- Do not deploy to AWS without the user's approval.
