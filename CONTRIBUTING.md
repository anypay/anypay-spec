# Contributing to anypay-spec

Thank you for your interest in contributing to the Anypay specification! This document provides guidelines for contributing schemas, OpenAPI definitions, test vectors, and documentation.

## Table of Contents

- [Getting Started](#getting-started)
- [How to Contribute](#how-to-contribute)
- [Development Setup](#development-setup)
- [Coding Standards](#coding-standards)
- [Pull Request Process](#pull-request-process)
- [Versioning Policy](#versioning-policy)
- [Community Guidelines](#community-guidelines)

## Getting Started

The anypay-spec repository defines the contracts for Anypay's APIs and event streams:

- **OpenAPI specifications** describe REST API endpoints, request/response schemas, and authentication
- **CloudEvents schemas** define the structure of event messages published by Anypay services
- **Test vectors** provide canonical input/output examples for client library validation
- **Conformance harness** tests whether client implementations correctly handle the specifications

Before contributing, please:

1. Read the [README](README.md) to understand the repository structure
2. Review the [Versioning Policy](VERSIONING.md) to understand how breaking changes are handled
3. Check the [open issues](https://github.com/anypay/anypay-spec/issues) to see if someone is already working on your idea
4. If your contribution is substantial, open an issue first to discuss your approach

## How to Contribute

### Reporting Issues

- Use the GitHub issue tracker to report bugs, request features, or suggest improvements
- Provide clear, detailed descriptions with examples where applicable
- Include the spec version and any relevant context (client library, use case, etc.)

### Proposing Changes

1. **Fork the repository** and create a feature branch from `main`
2. **Make your changes** following the coding standards below
3. **Run all linters and tests locally** (see [Development Setup](#development-setup))
4. **Commit your changes** with clear, descriptive commit messages (use [Conventional Commits](https://www.conventionalcommits.org/))
5. **Push your branch** only after all local checks pass
6. **Open a pull request** with a clear description linking the related issue

## Development Setup

### Prerequisites

- Node.js 18+ (for linters and tools)
- Python 3.11+ (for schema validation and test harness, once implemented)
- yamllint (install via `pip install yamllint` or your package manager)

### Installation

```bash
# Clone the repository
git clone https://github.com/anypay/anypay-spec.git
cd anypay-spec

# Install Node.js dependencies (for linters)
npm install
```

### Running Checks Locally

**Always run these commands before pushing:**

```bash
# Markdown linting
npx markdownlint-cli2 "**/*.md" "#node_modules" "#generated"

# YAML linting
yamllint -c .yamllint.yml .

# Link checking
npx markdown-link-check README.md CONTRIBUTING.md VERSIONING.md AGENTS.md
```

If any check fails, fix the issues before pushing. CI costs money, so we enforce green-before-push.

## Coding Standards

### Markdown

- Use ATX-style headers (`#` prefix)
- Wrap lines at 120 characters where practical (not enforced, but preferred)
- Use fenced code blocks with language identifiers
- Include a blank line before and after lists, code blocks, and headers

### YAML

- Use 2-space indentation
- Quote strings that contain special characters or could be misinterpreted
- Keep lines under 120 characters where possible
- Validate all YAML files with `yamllint` before committing

### JSON Schemas

- Use 2-space indentation
- Include `$schema`, `$id`, `title`, `description` in all schemas
- Follow the CloudEvents JSON Schema conventions for event definitions
- Validate schemas with a JSON Schema validator before committing

### OpenAPI

- Use OpenAPI 3.1 (or the version specified in the spec file)
- Include descriptions for all operations, parameters, and schemas
- Use `$ref` for reusable components
- Validate with an OpenAPI linter before committing

### Generated Files

**Do not edit files in `generated/` or generated documentation by hand.** These are produced by tools in `tools/`. To change generated output, modify the source specifications or the generation tools.

## Pull Request Process

1. **Title**: Use a conventional commit prefix (`feat:`, `fix:`, `docs:`, `chore:`, etc.)
2. **Description**: Include:
   - A summary of the changes
   - `Closes #<issue-number>` to link the issue
   - Results of local linter/test runs
   - Any breaking changes or migration notes
3. **Checks**: Ensure all CI checks pass before requesting review
4. **Review**: Address any feedback from maintainers
5. **Merge**: Once approved and CI is green, PRs may be merged by maintainers or contributors with merge permissions

### Breaking Changes and Versioning

If your PR introduces a breaking change:

- Follow the [Versioning Policy](VERSIONING.md)
- In a single PR, include:
  1. The new schema or OpenAPI version
  2. Registry updates (`events/registry.yaml` or OpenAPI version bump)
  3. Documentation of the breaking changes
  4. Updated test vectors if applicable

See [AGENTS.md](AGENTS.md) for the registry+spec+version-in-one-PR rule.

## Versioning Policy

See [VERSIONING.md](VERSIONING.md) for the full policy. Key points:

- Spec versions are tagged as `vX.Y` (e.g., `v1.0`, `v1.1`)
- Schema versions are embedded in type names (e.g., `invoice.created.v1`, `invoice.created.v2`)
- Breaking changes require a new major version
- Old versions are kept until no consumers remain

## Community Guidelines

- Be respectful, inclusive, and constructive
- Provide clear, actionable feedback in reviews
- Assume good intent and ask for clarification before escalating
- Follow the [Contributor Covenant Code of Conduct](https://www.contributor-covenant.org/version/2/1/code_of_conduct/)

## Questions?

If you have questions about contributing, feel free to:

- Open an issue with the `question` label
- Reach out to the maintainers (see [README](README.md) for contact info)

Thank you for helping make Anypay's specifications robust and reliable!
