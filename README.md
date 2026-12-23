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

## Archive a page

Open **Tonk Trails** from the Chrome toolbar, choose a space and click
**Archive page**. No selection or note is needed. Click **Open snapshot**
to view the static copy, or find the latest copy under **Saved pages**.
**Clippings** keeps individual captures. Anyone with access to the space
can see the archived page, including content visible while signed in.

Whole-page cards show the title and, when available, the publisher’s
Open Graph, Twitter Card or standard meta description. Preview images,
icons and snapshots are optional.
Older archives keep their original metadata.

Saving a clip or annotation also attempts to archive the page. If capture
fails, the clip is still saved. Snapshots are limited to 12 MiB and may
omit embedded media or other resources. **Index page** and automatic
indexing save searchable text, links and a Markdown reading copy of the
indexed content without capturing a snapshot.

Open a card to read its own snapshot. Page search hits use the newest
available snapshot for that URL. If a saved capture fails to load, use **Retry archive** after sync.
For pages without a capture the reader shows indexed Markdown in Prose, older plain text, or just the saved excerpt
for a clip without an index. **Open latest** visits the live page,
which may have changed since capture.

## Clippings and search

New spaces created in Trails open on the Clippings board. Opening a
space in the extension checks its views after sync. The extension updates
recognized older board and card templates together. It skips unrecognized
templates to preserve local edits and newer releases. To manually replace an
existing Trails board without adding a clip, run `npm run board` and paste
`dist/ksp-repair.yaml` into that space’s Eval editor. This replaces the
Trails views and installs the deletion command. It leaves the home page,
clippings, and assets in place.

Each thread has one card with indented replies beneath the original note.
Expand a long passage to read it in full. The board searches titles, URLs, indexed text, quotes and comments.
The side panel uses Dialog’s ranked index. Tonk views can query the same
records but do not expose that index, so the board matches all search
terms directly and may return a different order.

New selections retain their plain text for anchoring and a Markdown copy
for display, including code, emphasis, lists and links where available.
The card borrows colors from the page theme, links and background.
Old selections keep their original plain text.

In **Clippings**, select **Delete reply**, **Delete clip**, or **Delete
thread** and confirm. Deleting a thread removes its replies for everyone
in the space. The indexed page, shared blobs and copies in other spaces
remain. Deletion does not erase repository history.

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

With the Tonk CLI on PATH, `npm run test:board` also renders a temporary
space, checks the board controls in Chromium with a simulated host bridge,
and tests the removal command against the local space.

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
