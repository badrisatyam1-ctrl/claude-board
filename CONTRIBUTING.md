# Contributing to Claude Board

Thanks for wanting to help! Here's everything you need to get started.

## Run from source

Requires macOS, Node.js 20+, and [Claude Code](https://docs.claude.com/en/docs/claude-code) installed and signed in.

```bash
npm install
npm start
```

## Build the app

```bash
npx electron-builder --mac dir
codesign --force --deep --sign - "dist/mac-arm64/Claude Board.app"
```

The built app is placed in `dist/mac-arm64/`.

## Where things are

See the [Where things are](README.md#where-things-are) table in the README for an overview of the codebase.

## Pull requests

- Keep pull requests small and focused on one change.
- Describe how you tested your changes.

## Bug reports

When opening an issue for a bug, please include:

- Your macOS version
- Your Claude Board version
- Steps to reproduce the issue
