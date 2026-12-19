# Tonk Excerpt

A Manifest V3 browser extension for clipping passages, annotating pages inline,
capturing page media into content-addressed Tonk assets, and rediscovering
connections across shared [Tonk](https://github.com/tonk-labs/tonk) spaces.

The extension runs Tonk's Rust worker in-process via WebAssembly and stores
spaces, passages, assets, and search indexes in Dialog / IndexedDB—no native
messaging host or local server required.

## Quick start

1. Clone with the `tonk` submodule:

   ```sh
   git clone --recursive https://github.com/tonk-labs/excerpt.git
   cd excerpt
   ```

2. Ensure you have Rust (`stable` + `wasm32-unknown-unknown`),
   `wasm-bindgen-cli` matching `tonk/Cargo.lock`, and Node.js 22+:

   ```sh
   ./scripts/build.sh
   ```

   To build against a different local checkout of `tonk`, pass
   `TONK_DIR=/path/to/tonk ./scripts/build.sh`.

3. Load in Chrome 137+:
   - Open `chrome://extensions`
   - Enable **Developer mode**
   - Click **Load unpacked** and select `extension/`
   - Or download the latest prebuilt zip from the
     [canary release](https://github.com/tonk-labs/excerpt/releases/tag/canary)
     (`tonk-excerpt-main.zip`, updated on every push to `main`) and unzip it
     before loading unpacked.

## Package

```sh
npm run pack
```

Produces `dist/tonk-excerpt-<version>.zip` from the built `extension/`
directory.

## Tests

Install Playwright Core and Chromium:

```sh
npm ci
npx playwright-core install chromium
```

Build the extension and the loopback sync test helpers, then run all four
Playwright Chromium suites:

```sh
npm run build
(cd tonk && cargo build --locked -p tonk-access-service --features helpers --bin tonk-access-local)
(cd tonk && cargo build --locked -p tonk-identity --example trails-test-account)
npm test
```

Suites:
- `npm run test:clips` — inline `<prose-editor>` clipping, asset capture and
  offline replay, cross-tag anchoring, `@mention` autocomplete, replies, board
  copying, and schema upgrades.
- `npm run test:panel` — side panel indexing, backlinks, shared references,
  search, dark/light themes, and persistence across restarts.
- `npm run test:reload` — content-addressed WASM runtime upgrades and
  IndexedDB preservation across extension reloads.
- `npm run test:sync` — passlink joining, bidirectional Dialog sync,
  incremental search index updates, account sign-in/out, and synced `@mentions`.
