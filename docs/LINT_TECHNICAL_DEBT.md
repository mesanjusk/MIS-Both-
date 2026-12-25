# Frontend lint status

`npm run lint` reports **0 errors** and blocks in CI, together with the smaller
`npm run lint:critical` floor (`MISFrontend/eslint.critical.config.js`).

How the roughly 1,380 findings recorded earlier were settled on 25 December 2026:

| Rule | Count | What was done |
|---|---:|---|
| `react/prop-types` | 1249 | **Rule switched off, not fixed.** The project declares no propTypes, does not depend on `prop-types`, and React 19 ignores them. |
| `no-unused-vars` | 65 | Removed |
| `react/no-unescaped-entities` | 22 | Escaped |
| `react-hooks/exhaustive-deps` | 16 | Read one at a time: dependencies corrected, or a comment says why the effect runs only when it does |
| `no-empty`, `no-unknown-property`, `no-undef` | 6 | Fixed |

What remains is about 20 `react-refresh/only-export-components` warnings: files that
export a component together with a helper. They affect only hot reload in
development and do not fail the build.
