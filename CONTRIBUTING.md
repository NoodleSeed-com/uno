# Contributing to Uno

Use Node.js 24 and the pnpm version in each package manifest. Install the two packages separately so the app and Runtime keep independent lockfiles. From the repository root, run these checks.

```sh
(cd app && pnpm install --frozen-lockfile --ignore-scripts && pnpm typecheck && pnpm test)
(cd runtime && pnpm install --frozen-lockfile --ignore-scripts && pnpm verify)
(cd runtime && pnpm exec playwright install chromium && pnpm test:ui)
```

The channel persistence test skips without `UNO_TEST_DATABASE_URL`. For the full suite, point that variable at a **disposable loopback PostgreSQL 17 cluster**. The test administrator needs permission to create databases and roles. Do not use the app database or a production connection. Supply the URL through a private environment, then run the following commands.

```sh
(cd app && pnpm test)
node tests/check-stack.mjs
```

The runner provisions a fresh, randomly named database and application role per suite, starts both services on loopback with new credentials and cleans up those resources. It runs the owner and release API suite, guided and manual setup, the visitor and team browser suite, the knowledge library browser suite, and a hosted knowledge lifecycle suite with a local provider double. Each consumes its own initial owner token. External providers are replaced with test fixtures where exercised.

## Before you push

Use a [GitHub no-reply address](https://docs.github.com/en/account-and-profile/how-tos/email-preferences/setting-your-commit-email-address) for authors, committers and attribution trailers. Set it in this clone with `git config --local user.email "YOUR_GITHUB_NOREPLY_ADDRESS"`. Check your existing commits before pushing. Git stores both author and committer details, and a later change to your settings only applies to new commits.

Run these checks from a full clone after committing locally. They include earlier changes, even if a file has since been removed.

```sh
node --test scripts/check-publication.test.mjs
node scripts/check-publication.mjs
gitleaks git --redact=100 --ignore-gitleaks-allow --log-opts="--all HEAD --full-history -m" .
```

CI checks publication boundaries and runs [Gitleaks 8.30.1](https://github.com/gitleaks/gitleaks/releases/tag/v8.30.1) on the history and clean source tree. Checks run after a push. Review changes and keep private configuration, customer data, hosted billing logic and service credentials out of every commit. Use a clean source checkout for container builds. If a real secret reaches Git, revoke it immediately and follow the [private reporting instructions](SECURITY.md).

## Changes

1. Reproduce the behavior with fictional data. Add a regression check for the relevant boundary.
2. Keep business credentials on the server. The app decides who may act and which snapshot to send. Keep Runtime independent of the database and hosting platform.
3. For UI work, use the shared tokens, Geist, keyboard focus and visible state labels. Verify narrow widths, enlarged text, failure states and cancellation. Never represent simulated progress as completed work.
4. Update guides and notices for new behavior or dependencies. Run the checks above. Include the scenario, limitations and any migration or rollback notes in your pull request.

The documentation illustrations are made from [editable HTML](docs/assets/artwork.html). After installing Chromium, run `node docs/assets/render.mjs`. Use synthetic workspaces for screenshots. Keep all environment files, database dumps, browser state, tokens, generated bundles and customer material out of Git.

