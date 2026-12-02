# Contributing to NASEJ Node

Thank you for your interest in contributing to NASEJ Node. Bug reports, documentation improvements, test coverage, and focused code changes are welcome.

NASEJ Node is experimental software. Please keep contributions clear, reviewable, and honest about what has and has not been tested.

## Before you start

- Search existing [issues](https://github.com/Ibrahim35pe/nasej-repo/issues) and pull requests to avoid duplicate work.
- For substantial changes, open an issue first to discuss the problem and proposed approach.
- Keep pull requests focused. Separate unrelated fixes or refactors where practical.
- Do not remove existing functionality or change network behavior as part of an unrelated cleanup.

## Report a bug

When opening an issue, include as much of the following as is relevant:

- A clear title and concise description of the problem.
- Steps to reproduce, including the command or endpoint involved.
- Expected behavior and what actually happened.
- Node.js version, operating system, and hosting provider/runtime.
- Relevant logs or error messages.

Remove secrets, private keys, tokens, personal information, and private deployment URLs before posting. Do not attach owner-key backups or registration credentials.

## Propose a feature

Describe the user problem first, then explain the proposed behavior and why it fits the current project. For network, identity, ownership, storage, or security changes, include the relevant trust assumptions and failure cases.

Avoid describing an experimental or untested capability as production-ready or fully decentralized.

## Make a change

1. Fork the repository and create a branch for your change.
2. Make the smallest complete change that addresses the issue.
3. Add or update tests and documentation when behavior changes.
4. Run the relevant tests locally.
5. Review the diff for unrelated changes, secrets, generated files, and accidental deletions.
6. Push your branch and open a pull request against `main`.

## Run tests

The repository currently uses standalone Node.js test files rather than an `npm test` script.

Run one relevant test:

```bash
node test-sync.mjs
```

Run all test files sequentially from the repository root:

```bash
for test in test-*.mjs; do
  echo "== $test"
  node "$test" || exit 1
done
```

Include the test commands you ran and their results in your pull request. If you could not run a test, say so clearly.

## Pull request checklist

- [ ] The change is focused and its purpose is explained.
- [ ] Existing behavior is preserved unless the change explicitly requires otherwise.
- [ ] Relevant tests were added or updated and run, or the limitation is stated.
- [ ] Documentation is updated when needed.
- [ ] No secrets, private keys, credentials, or personal data are included.
- [ ] Security and network assumptions are described for changes that affect them.

## Security issues

Do not report exploitable vulnerabilities in a public issue. Contact the repository maintainer privately through a security contact listed on the repository profile, if available. Include enough detail to reproduce the issue safely, and avoid sharing real user data or private keys.

## License

By submitting a contribution, you agree that it may be distributed under the repository's MIT License. You retain copyright to your contribution; you grant the project and its users the permissions described by that license.
