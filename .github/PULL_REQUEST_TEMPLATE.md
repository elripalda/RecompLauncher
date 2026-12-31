## What this changes

<!-- What you changed and why. Link the issue if there is one: "Fixes #123". -->

## How you tested it

<!-- Which systems you tried it on, and what you checked. -->

- [ ] `npm test` passes
- [ ] `node --test tests/*.test.cjs` passes
- [ ] Tried it in the launcher (`npm run dev`)

## Screenshots

<!-- For anything you can see: each new or changed screen on the desktop and in Big Picture, and
in the light theme if it changes too. Required for a big UI change (a new or redesigned screen,
window, row, button or layout); it isn't reviewed until they're here. Delete this part if
there's nothing visual. -->

## Checklist

- [ ] Follows the [review rules](https://github.com/elripalda/RecompLauncher/blob/main/CONTRIBUTING.md#review-rules): the cause fixed, not the symptom, no special case for one game, every path checked
- [ ] Looked for code that already does this, and used it instead of building it again
- [ ] One change per pull request
- [ ] Not a fix for one recomp's own quirks (those go in that recomp's project, see CONTRIBUTING.md)
- [ ] No version bump or patch notes (those are done at release time)
- [ ] If it changes what developers can write in `recomplauncher.json`: the schema and docs are updated too
