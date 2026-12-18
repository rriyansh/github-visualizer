# Repository analytics

Analytics use the selected commit. Source views read only pinned Git blobs; they
never install, import, or execute the selected repository.

## Knowledge bus factor

- A replay commit carries its SHA, Git author display name, an opaque author ID,
  and changed paths. The server keys the ID to the normalized author email with
  a per-process secret; the raw email is not sent to the browser. If no email
  is present, the normalized name is a fallback, not a verified identity.
- A path maps to a top-level folder (or the repository root). Common monorepo
  containers use the next segment, such as `packages/core` or `apps/web`.
- For each commit through the selected frame, group changed paths by module.
  Count one touch per commit, per module, attributed to the Git author.
  A commit that touches 50 files in one module still contributes only one touch.
- Each module has a touch count and a sorted contributor list with per-author
  counts and shares. The estimated factor is the smallest number of authors
  accounting for **strictly more than half** of its touches. A factor of one
  highlights concentrated activity, not proof that only one person knows it.
  Unknown authors count toward the total and may make a factor indeterminate.
- First-parent history is bounded to the imported replay. Reviews, pair
  programming, merge-side commits, separate email aliases, and knowledge that
  never reached a commit are not measured. Treat sparse histories cautiously.

## Source coverage

The dependency and complexity panels sample a bounded set of eligible text files
from the selected snapshot. Coverage and unavailable files are displayed in the UI
so missing edges or unscored files are not mistaken for a clean result.

## Dependencies

Static inference recognizes relative JavaScript and TypeScript imports/re-exports,
`require` calls, and literal JavaScript dynamic imports. It skips type-only
imports, aliases, external packages, computed imports and TypeScript dynamic
imports, and leaves ambiguous resolutions unresolved. These links do not prove
that modules loaded in an actual run.

Under **Optional runtime trace**, load a JSON array (up to 1,000 links and 96 KiB)
such as `[{"from":"src/index.js","to":"src/worker.js"}]`. Both paths must be
in the selected snapshot. Trace data stays in the browser and is not verified
against an execution log. Circular groups can contain inferred, observed, or
both kinds of links; they are not proof of a runtime failure.

## Complexity heatmap

A lexical, dependency-free heuristic scores recognized JavaScript, TypeScript,
and Python functions. Each function scores its detected decision tokens plus
one point for every ten lines of code. A file uses its highest function score:
low 0–4, medium 5–9, high 10–19, very high 20+. Unsupported and unrecognized
syntax is not treated as low complexity. This is not a full parser or a formal
cyclomatic-complexity measurement.

Each source view reads at most 60 eligible files, sampled across modules, with
the existing 256 KiB server preview limit. Common generated and dependency
folders are excluded. No source text or trace is sent to a third-party service.

## Architecture drift and circular dependencies

Drift compares the inferred directions between top-level modules (or common
monorepo package folders) at a baseline and the selected replay commit. It
reports newly mapped and missing links, plus changes in how many file links
support a module relationship. With partial scans, missing links are not
confirmed removals. Runtime trace imports are excluded from baseline diffs.

Circular dependencies show strongly connected groups of mapped files and the
actual directed edges inside each group. Large groups draw at most 14 nodes
and list the other files and links. Observed-only links are drawn dashed.

## Dead code review

Reachability uses only mapped imports and any attached runtime trace. Enter
one snapshot-relative entry path per line to override the suggested entry
files. Files disconnected from these roots are review candidates only:
runtime loading, unsupported syntax, external consumers and hidden entrypoints
can make a candidate live. Nothing is removed or executed.

## Branches and test coverage

Branches are live public GitHub refs, separate from the selected default-branch
replay commit. The panel lists up to 32 refs and compares up to eight distinct
non-default heads. Ahead/behind and merge base are shown only for verified
comparisons; unknown results are not equivalent to up-to-date.

Coverage reads local LCOV or Istanbul JSON line counts (4 MiB max). An optional
checkout root constrains absolute paths. The report is stored only for the
browser session and tied to the selected SHA for display; the app cannot
verify which revision produced it. Unknown coverage is never rendered as 0%.

## Tech debt priorities

The hub adds three points each for high complexity and a mapped cycle, two
each for at least three touches in the latest 90 days of replay or measured
line coverage below 60%, and one each for unreachable review candidates or a
module factor of one supported by at least five touches. This is a transparent
triage order, not an estimate of remediation time or an exhaustive audit.

## Impact, environment and configuration

Impact walks incoming import links from the selected file or module. The
distance is the shortest mapped consumer path; observed runtime links are an
optional input, not inferred execution. Both change and removal are read-only
simulations. The removal view highlights direct imports that would lose a
target, not guaranteed runtime failures.

The configuration mapper inventories known paths from the snapshot and reports
literal environment names used by scanned JS, TS and Python files. It maps
recognized resource reads and static imports, but not dynamic configuration.
It does not open dotenv files or extract their values. Selecting an entry
highlights known consumers using the existing architecture diagram.

## Security advisories and version freshness

The opt-in advisory action sends up to 60 exact npm or PyPI package/version
tuples to the [OSV batch API](https://google.github.io/osv.dev/post-v1-querybatch/).
If selected, up to 16 npm names are also checked against the public npm
registry’s [latest dist-tag](https://docs.npmjs.com/cli/dist-tag/). No source,
repo URLs, local paths, or credentials are sent. Unavailable or capped
results are labeled; no finding is not proof of safety, and a newer release
does not imply a vulnerability. The app does not install or upgrade packages.

Supported inputs include npm manifests and lockfiles and exact Python
requirements pins. Unresolved ranges, non-registry dependencies and
unsupported manifests are not submitted. The model maps findings through
the evidence available for the selected commit; graph highlighting does not
attribute unscanned transitive usage to individual functions.

## Architecture replay and import-cycle alerts

The existing timeline and replay engine show module touches and highlight
added or modified paths. The architecture replay panel keeps deleted paths in
a separate list instead of drawing nonexistent nodes.

After the visible, idle browser detects a new GitHub tip, the app compares
static imports at the old and new tips. GitHub polling and cache/rate limits
can delay remote alerts; this is not a push webhook. The automatic comparison
reads up to 24 eligible files on each side, skips incomparable scans, and
never treats incomplete evidence as a new cycle. The local draft checker
compares immediately on typing (with a short debounce). On browsers with a
compatible file picker, a user-selected local copy is checked every 1.5 seconds
while its panel stays open. Neither mode saves or executes imported code.

## Pro workspace

After importing a public repository, open **Information → Pro workspace** or use **Cmd/Ctrl+K** to jump directly to a panel.

- **AST & call graph:** inspects source bindings for supported JavaScript files, including local ESM imports, with callers, callees, syntax nodes, unread parameters, and nesting. It does not infer dynamic dispatch, TS/JSX, or package-internal runtime calls.
- **Architecture regressions:** compare a public PR or two commits, branches, or tags. **Follow moving revisions** checks again while the panel is open. New cycles and module-boundary findings show their coverage, alongside measured complexity changes and tracked file growth. Blob sizes are not installed, compressed, or production bundle sizes. The server samples and verifies Git source objects; it never runs repository code.
- **Dependency risk matrix:** filters direct and transitive npm lock entries, public registry major-version lag, known advisories, and license evidence. Exact Python requirements are shown as pins, not as a resolved transitive graph. Only the explicit registry action sends limited public package names and versions to OSV and the npm registry. License findings are not legal advice.
- **Workspace annotations and reports:** pin a note at a file or folder, or use **Annotate file** from a source view. Each JSON snapshot belongs to one repository and full commit SHA; imports preview replacement of current local notes. Markdown and HTML reports open offline. There is no collaborative server or telemetry.
- **Architecture rules:** define from/to folder prefixes in JSON to forbid direct imports across module boundaries. The graph marks observed violations and reports incomplete sampling.
- **Local diagnostics:** shows source-cache hits, worker timing, browser memory where available, and the most recent GitHub quota headers the local server observed. It does not contact third parties to fill missing metrics.

Large diagrams are prepared in a dedicated browser worker and mount a moving window of visible branches. Analysis uses a separate worker. Interface performance depends on hardware, layout, and file contents; there is no general 60 FPS guarantee.

Source previews and copies redact recognized credentials and skip known credential files. Patterns cannot detect every secret format; rotate exposed secrets and remove them from repository history. The release uses local fonts, same-origin content policy, entry-point integrity hashes, and a pinned offline copy of Acorn. Repository code is parsed as data, not evaluated.

Run **npm run lint**, **npm run build**, and **npm test**. The app uses native modules rather than a bundler. The build check validates pinned assets and offline resources. After editing a linked application script or stylesheet, regenerate its SHA-384 integrity value in **public/index.html** and verify the service worker shell.

## Live sync and Problems

**Sync now** checks the imported default branch without replacing the open page. The same-origin sync endpoint checks a public GitHub ref and its Compare result, then negotiates the missing Git objects into the existing bounded, bare object store. No repository code runs. Fast-forward updates preserve the active panel, selected file, zoom, and historical commit selection. A change to the Visualizer application itself can still reload via the separate watch command.

Automatic checks slow down while idle, stop in hidden/offline tabs, respect GitHub poll intervals and cooldowns, and never attempt to bypass quotas. The server sends conditional ETag/Last-Modified requests and combines identical concurrent reads. GitHub's primary-quota exemption on 304 applies to properly authenticated requests; anonymous or secondary limits can still pause updates. A queued remote commit can briefly be verified by the API before its objects are available; the app keeps the prior replay until a later verified fetch. Branch rewrites and replays past the retained window require an explicit **Re-import replay** action.

Repeated public imports can reopen a small validated local snapshot from IndexedDB while the live head is checked. That automatic cache stores public replay metadata, not credentials or code. To save a bounded set of source files for offline reading, use **Offline library**. Quota is shown only when GitHub returns the corresponding headers.

**Problems** analyzes supported plain JavaScript and strict JSON in a worker. The drawer and graph show parser errors, duplicate keys, explicit absent relative modules, literal-null property access, statically mapped cycles, unused parameters, and selected review-only runtime hazards. New commits recheck changed supported files and direct dependents known from previous scans. Unscanned or redacted files aren't marked clean. The tool does not attempt to prove arbitrary JavaScript runtime behavior, infer bundler aliases, or parse TS/JSX/YAML.

Problems have exact source locations when the parser provides them. A strict-JSON BOM or one trailing comma receives a local patch only if the complete resulting file parses. Users can preview, copy, or download it. The Visualizer never writes an imported repository from this panel. Its checked/clean state means no finding in the supported checks, not a general proof of correctness.

For an HTTPS deployment that enables the public API, an optional GitHub push webhook can post JSON to **/api/webhooks/github**. Set a high-entropy locally managed **VISUALIZER_GITHUB_WEBHOOK_SECRET** of at least 24 characters on the server and configure the same secret in GitHub. The server authenticates raw request bytes and accepts only signed public default-branch push notices. A notice wakes the workspace without supplying source code itself; the normal comparison and quota checks still apply. The feature is disabled by default and is not configured by the app.
