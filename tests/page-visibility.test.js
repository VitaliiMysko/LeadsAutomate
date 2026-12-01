import { isReadOnlyStep, ranWhileHidden } from "../src/utils/page-visibility.js";

describe("ranWhileHidden", () => {
  const startedAt = 1_000_000;

  test("a page hidden now", () => {
    expect(ranWhileHidden({ visible: false, hiddenAt: startedAt - 5000 }, startedAt)).toBe(true);
  });

  test("a page hidden and shown again during the step", () => {
    expect(ranWhileHidden({ visible: true, hiddenAt: startedAt + 10 }, startedAt)).toBe(true);
    expect(ranWhileHidden({ visible: true, hiddenAt: startedAt }, startedAt)).toBe(true);
  });

  test("a page last hidden before the step", () => {
    expect(ranWhileHidden({ visible: true, hiddenAt: startedAt - 1 }, startedAt)).toBe(false);
  });

  test("a page never hidden", () => {
    expect(ranWhileHidden({ visible: true, hiddenAt: null }, startedAt)).toBe(false);
  });

  test("an unknown visibility counts as shown", () => {
    expect(ranWhileHidden(null, startedAt)).toBe(false);
    expect(ranWhileHidden(undefined, startedAt)).toBe(false);
  });
});

describe("isReadOnlyStep", () => {
  test.each(["readLeads", "waitForResults", "readCompanies", "leadPanelState", "ping"])("%s only reads", (action) => {
    expect(isReadOnlyStep(action)).toBe(true);
  });

  test.each(["openLead", "typeFilterValue", "selectSuggestion", "navigateInPage", "clickResultsPage", "dismissSuggestions"])(
    "%s acts on the page",
    (action) => {
      expect(isReadOnlyStep(action)).toBe(false);
    }
  );
});
