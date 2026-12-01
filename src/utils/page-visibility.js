// Sales Navigator renders its results only while its page is shown: on a
// hidden page (the screen locked, the window minimized, another tab shown)
// rows stay empty and waits time out. A run pauses while the page is hidden
// and repeats a step the page was hidden during, when that step only reads.

// Page steps that only read the page, so they can run again with the same
// effect. The others (clicks, typing, navigation) are never repeated.
export const READ_ONLY_STEPS = new Set([
  "ping",
  "readLeads",
  "leadPanelState",
  "resultsMarker",
  "readCompanies",
  "companyResultsMarker",
  "hasResultsPage",
  "isFilterReady",
  "inspectFilterValues",
  "presentFilterValues",
  "selectedFilterTexts",
  "waitForResults",
]);

export const isReadOnlyStep = (action) => READ_ONLY_STEPS.has(action);

// Whether the page was hidden at some point since `startedAt` (ms), given
// its `visibility` ({ visible, hiddenAt }: whether it's shown now and when it
// was last hidden, null if never). An unknown visibility (null) counts as
// shown, as on a page whose script predates the visibility report.
export function ranWhileHidden(visibility, startedAt) {
  if (!visibility) return false;
  if (!visibility.visible) return true;
  return typeof visibility.hiddenAt === "number" && visibility.hiddenAt >= startedAt;
}
