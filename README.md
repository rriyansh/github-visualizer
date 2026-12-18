# GitHub Visualizer

A standalone, local-first tool for exploring public GitHub repositories as a replay. Paste a repository URL to see how its files and folders changed over time, then jump to an exact commit to inspect source.

## Run on your Mac

Install Git and Node.js 22 or newer. From the repository directory, run:

```sh
npm start
```

Open **http://127.0.0.1:3000/**. No npm dependency install, Docker, database, login or API token is required. GitHub's public API and Git transport require internet access and can be rate limited.

## What you can do

- Switch between the scrollable **Diagram**, the progressive-scroll **Flowchart**, and the collapsible **File Tree**. The Diagram fits the available width automatically. Large hierarchies wrap into connected groups and can be scrolled vertically. Each view reflects the selected commit. Click a file to inspect it, then use First, Previous, Next, or Latest to navigate its changes.
- Inspect source at a specific commit and see authors and added/deleted line counts. Syntax colors are available for Python, JavaScript/TypeScript, JSON, shell, C/C++, Go, and Rust; other files keep their plain text. Binary files, symlinks, and oversized text files are not previewed.
- See the public owner profile and a GitHub-style UTC heatmap for the imported repository history, not the owner's global profile.
- Open **Code churn** to rank files by commits that touched them, filter to the latest 30 or 90 days in the imported replay, and inspect an exact source snapshot. Added and deleted line totals exclude binary changes; churn covers imported first-parent commits only. Renames are shown by their old and new paths.
- Open **Walkthrough** to step through the selected commit’s visible file paths with Previous file and Next file. Each step highlights that path in the visualization and shows its read-only source when available.
- Open **Dependencies** to see incoming and outgoing module links, coupling hotspots, and cycles. The app infers relative JavaScript and TypeScript imports without running the repo; you can attach a local JSON trace to include observed runtime links.
- Open **Complexity** for a deterministic file heatmap based on function length and logic in sampled JavaScript, TypeScript, and Python source. It uses no AI.
- Open **Bus factor** to compare contributor concentration across modules up to the selected commit. This is a commit-history signal, not a measure of actual team knowledge. See [analytics methodology and limits](docs/analytics.md).
- Read the repository guide in English, Hinglish, Chinese, French, Russian or Spanish. The guide uses README and file-path evidence; it is not a code audit.
- Copy a commit-pinned share link or a bounded AI context packet with repository metadata, a clone command, and available README/source excerpts. The app does not contact an AI service or execute the copied commands.
- Get a notification and updated replay when a new default-branch commit is found. The visible, idle tab checks about every 90 seconds; GitHub's rate limits can delay updates.

## Workflow analytics

In the **Information** panel:

- **Architecture drift:** compare module links at the selected commit against any earlier imported commit.
- **Circular dependencies:** inspect directed dependency cycles, with inferred and observed links labeled separately.
- **Dead code review:** start from inferred or user-supplied entry files and review unreachable source candidates. This does not delete or modify files.
- **Branches:** view public branch tips and confirmed ahead/behind relationships to the live default branch.
- **Test coverage:** load an existing LCOV or Istanbul report and open covered or uncovered files at the selected commit. No report is uploaded, and no tests execute.
- **Tech debt hub:** prioritize and filter files by visible signals such as churn, concentration, complexity, cycles, reachability, or measured coverage.

See [analytics methodology and limits](docs/analytics.md) for what each view can and cannot establish.

## Architecture & risk

- **Impact analysis:** simulate changing or removing a file or module and trace direct and transitive consumers on the map.
- **Environment & configuration:** see variable names, config paths and their known source consumers without opening dotenv files.
- **Dependency advisories:** opt in to check resolved npm and pinned Python versions against OSV, with optional npm latest-tag comparison and findings highlighted on the diagram.
- **Architecture replay:** scrub history with per-commit module totals and added or changed nodes highlighted. Removed paths remain listed.
- **Import cycle alerts:** compare drafts instantly, watch a local copy in browsers that support the file picker, or check for new mapped cycles when GitHub refreshes the default branch.

See [analysis scope and limitations](docs/analytics.md).

## How it works

Node.js serves the browser app on loopback. The server resolves a public GitHub repository, fetches Git objects for its exact default-branch head into a temporary bare Git database, and streams import progress. It never checks out or runs repository code. History is capped at 200 first-parent commits; this view excludes commits only reachable through merge side parents. Large repositories are rejected above the 128 MiB budget, and text previews are capped at 256 KiB. Temporary repositories expire automatically. Share links contain the repository and SHA; the receiving user still needs to run the app and import the repository.

## Public deployment and discovery

The default listener is loopback-only and deliberately sends `noindex`. Search
engines and social platforms cannot fetch links to `localhost`.

To publish the landing page, set `VISUALIZER_PUBLIC_ORIGIN` to your actual public
HTTPS origin, for example `https://visualizer.yourdomain.com`, and put the app
behind a TLS reverse proxy that preserves that exact `Host` and streams NDJSON.
Keep the Node listener on loopback; don't expose its port to the internet. The
server never takes a canonical origin from forwarding headers.

The configured host serves a canonical landing URL, `robots.txt`,
`sitemap.xml`, SoftwareApplication JSON-LD and Open Graph/Twitter tags with a
1200 × 630 PNG. Repository share URLs are not indexed as duplicate pages.
Once deployed, submit the sitemap to Search Console and test the public URL
in the relevant preview platform. Metadata does not guarantee indexing or a
particular social preview.

Public-host API access is **off by default**. To serve the interactive app on
that host, opt in with `VISUALIZER_PUBLIC_API=1` only after configuring
reverse-proxy access controls, per-client request limits, timeouts, and
resource monitoring. Local use is unaffected. These changes do not create a
public deployment or replace a deployment security review.

## Requests and security

Repository input is validated in the browser and again on the server. The
server accepts public GitHub repositories only, keeps fetches on allowlisted
origins, does not check out or run imported code, and sends a restrictive CSP
and standard browser protections. Internal exceptions are not returned to
the app. Authenticated GitHub API calls are optional: set the server-only
`VISUALIZER_GITHUB_TOKEN` via a secret manager or environment, use the
least-privileged credential suitable for public metadata, and never embed it
in client bundles, URLs, or public logs. Git subprocesses do not inherit it.

Exact source and short-lived reads use bounded in-memory caches; API errors
and private code are not persisted by the browser. The app honors GitHub
rate-limit hints and pauses automatic refresh while keeping the open replay
available. HTTP cache validators avoid re-downloading unchanged static files.
The web manifest and icons add install metadata; the app does not claim
offline repository imports or service-worker support.

## Developer workspace

- **Export visualization** downloads an architecture diagram, mapped
  dependency graph or complexity heatmap as SVG, high-resolution PNG or PDF.
  PNG and PDF are generated in the browser; labels are escaped, and bounded
  exports disclose any omitted entries.
- **Copy share link** keeps the public repo, pinned commit, visualization,
  diagram zoom, selected file and supported filters. Runtime traces, draft
  code, local coverage files and browser storage are not shared. PR links
  preserve the PR destination rather than a cached comparison result.
- **Offline library** explicitly saves up to five public replay histories in
  this browser, within an 18 MiB total limit. It samples up to 24 safe text
  files at the commit selected when saving. Other exact sources, sizes, GitHub
  branches, and live comparisons require a connection. Clear entries from the
  library or clear browser site data. The service worker caches the app shell,
  not API responses. On an eligible secure origin, use the browser's Install
  action; on iOS use Safari’s Add to Home Screen. Installation is independent
  of which source files you save.
- **Commands:** press Ctrl+K or Cmd+K to search files, modules, commits,
  branches and views. Branch commands open a comparison to the default
  branch; they do not switch the default-branch replay history. Arrow keys
  navigate supported graph views and the palette, with Escape returning focus.
- **Bundle & asset sizes** is weighted by tracked Git blob bytes. It does not
  measure compiled bundles, registry package sizes or Git LFS downloads.
- **License & compliance** distinguishes declared licenses, missing
  declarations, unavailable evidence and potential conflicts to review.
  Flags are not a legal opinion or an exhaustive inventory.
- **PR & diff overlay** accepts a public PR in the imported repository or
  two branch names/full SHAs. It overlays file and hierarchy changes, including
  ghost nodes for deletions, and lists import-edge differences from bounded
  verified public source samples when available. It does not edit the
  repository or claim complete import coverage.

When adding imported client modules in a future release, update the explicit
shell paths and version in `public/sw.js` so offline reloads remain compatible.

## Tests

```sh
npm test
```

The test suite uses real local Git fixture repositories and exercises bounded import/refresh, exact source, hierarchy layout, UTC contribution counts, guide languages and safe clipboard export formatting.

This is an independent implementation. The cloud photograph was supplied for this design; GitHub's mark identifies links and does not imply endorsement.

### Auto-update the running app

From a fresh Terminal, run:

    git clone https://github.com/rriyansh/github-visualizer.git && cd github-visualizer && npm run watch

If the repository is already cloned, run `npm run watch` from an up-to-date checkout.

Open **http://127.0.0.1:3000/** once. The local watcher fetches only this project's GitHub main branch every 25 seconds. It tests a fast-forward in an isolated directory and restarts the server only for a passing version. Open app tabs reload within a few seconds and reopen the current repository. If the update fails validation, the previous version stays running. Stop the watcher with Ctrl+C.

This mode automatically runs code from this repository's main branch. Use it only while you trust the repository and who can write to main. It does not overwrite your working tree or execute code from repositories you visualize.

### Third-party icons

- Files glyph and draw timing: adapted from [AnimateIcons](https://github.com/Avijit07x/animateicons) by Avijit Dey and [Lucide](https://lucide.dev/). See the included AnimateIcons and Lucide license notices. The reference animation is implemented here with CSS, without a React or Motion dependency.
- Share glyph: Google's [Material Symbols Outlined link_2](https://github.com/google/material-design-icons/blob/master/symbols/web/link_2/materialsymbolsoutlined/link_2_24px.svg), included under Apache 2.0. The glyph uses the current text color and an app-specific transition. Diagram connectors use the [Material Symbols arrow_downward glyph](https://github.com/google/material-design-icons/blob/master/symbols/web/arrow_downward/materialsymbolsoutlined/arrow_downward_24px.svg), scaled to fit the connector spacing.
