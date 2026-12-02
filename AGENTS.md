# Agent Instructions for anypay-spec

This document provides rules and guidance for AI agents (Cloud Agents, Cursor assistants) working on the anypay-spec repository.

## Core Rules

### 1. Generated Files Are Read-Only

**Never hand-edit files in `generated/` or generated documentation.**

The `generated/` directory and any generated documentation (such as rendered OpenAPI docs) are produced by tools in `tools/`. If you need to change generated output, modify the source specifications or the generation tools, never the generated artifacts themselves.

Violations of this rule will cause PR checks to fail.

### 2. Contract Changes Require Registry + Spec + Version in One PR

**Breaking changes and new major versions must include registry updates, schema/OpenAPI changes, and version bumps in a single atomic PR.**

When you:

- Add a new event schema version (e.g., `invoice.created.v2`)
- Bump the OpenAPI spec to a new major version
- Introduce breaking changes to existing contracts

You must in the same PR:

1. Update the schema or OpenAPI definition
2. Register the new version in `events/registry.yaml` or the OpenAPI version field
3. Document the breaking changes
4. Update test vectors if applicable

This ensures the registry, specifications, and versions remain synchronized.

### 3. Green Before Push

**Run the full test suite and all linters locally before pushing.**

CI minutes cost money. You must:

- Run `npm test` (or equivalent) locally
- Run all linters: `npm run lint` or the specific linter commands
- Verify all checks pass locally before pushing to GitHub

Do not push to discover whether CI is green. Only push when you've confirmed local checks pass.

### 4. No Publishing Without Authorization

**Do not publish packages, make private repos public, or deploy to production without explicit approval.**

This includes:

- Publishing to npm, PyPI, or other package registries
- Making GitHub repositories public
- Deploying to production environments
- Creating new public repositories

### 5. CI Configuration

**Base all CI on `ubuntu-latest`.**

GitHub Actions workflows must use `runs-on: ubuntu-latest` to ensure consistent behavior and cost optimization.

### 6. Conventional Commits and PR Titles

**Use conventional commit prefixes in PR titles.**

Examples:

- `feat: add invoice.created.v1 schema`
- `fix: correct validation in payment.completed event`
- `docs: update CONTRIBUTING with schema guidelines`
- `chore: add yamllint configuration`

### 7. Link Issues in PRs

**Always include `Closes #<issue-number>` in PR descriptions.**

This automatically links and closes issues when PRs are merged.

## Development Workflow

1. **Check out the issue**: Read the issue completely, including context, scope, non-goals, and done-when checklist.
2. **Follow the runbook**: If a KB doc is referenced, follow it. Otherwise, follow this AGENTS.md.
3. **Run checks locally**: Before committing, run linters and tests.
4. **Commit incrementally**: Make small, logical commits as you work.
5. **Push only when green**: Verify all local checks pass before pushing.
6. **Create PR**: Use conventional prefix, link the issue with `Closes #N`, include local check results in description.
7. **Wait for CI**: Let CI run on GitHub to verify the full pipeline.
8. **Merge when ready**: Once all required checks pass, PRs may be merged.

## Repository Structure

- `openapi/` - OpenAPI specifications for Anypay REST APIs
- `events/` - CloudEvents schemas and registry
  - `schemas/` - JSON Schema files for each event type version
  - `registry.yaml` - Maps event types to their schema files
- `vectors/` - Test vectors (input/output examples for client validation)
- `harness/` - Test harness and conformance test tooling
- `generated/` - Generated artifacts (do not edit by hand)
- `docs/` - Human-readable documentation
- `tools/` - Code generation and validation scripts

## Linting and Validation

Before pushing, run:

```bash
# Markdown linting
npx markdownlint-cli2 "**/*.md" "#node_modules" "#generated"

# YAML linting
yamllint -c .yamllint.yml .

# Link checking
npx markdown-link-check README.md CONTRIBUTING.md VERSIONING.md
```

If you encounter linting errors, fix them before pushing.

## Questions?

If these instructions conflict with issue requirements, the issue takes precedence. If something is unclear, ask in the issue before proceeding.
