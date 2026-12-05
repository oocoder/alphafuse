// Readiness marker for the ui-1 story files.
//
// Storybook infrastructure (.storybook/, package.json, build-storybook) is owned
// by the parallel run 20261205-152034-storybook and is NOT on this branch, so
// `npm run build-storybook` has never been executed against these stories. They
// are verified here by lint, fmt and the source contract in
// tests/ui_stories_test.ts only.
//
// DELETE THIS FILE ON RECONCILE: once this branch is rebased onto the Storybook
// PR and `npm run build-storybook` passes, remove this file and the DEFERRED
// open item it stands for.
//
// Imported by nothing on purpose.
export const DIS_UI1_STORYBOOK_VERIFIED = false;
