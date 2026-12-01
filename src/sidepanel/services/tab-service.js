import { isPeopleSearchUrl } from "../../utils/restli-query.js";
import { isRateLimitResponse } from "../../utils/rate-limit.js";
import { isReadOnlyStep, ranWhileHidden } from "../../utils/page-visibility.js";
import { randomBetween } from "../../utils/text-utils.js";
import { TIMING } from "../../constants/config.js";

// An error after which a batch run can't continue (wrong page, page script
// missing...), as opposed to one company's search failing.
export class FatalError extends Error {}

// LinkedIn refused Sales Navigator's requests: the daily limit is used up.
export class RateLimitError extends FatalError {}

// The first Sales Navigator request LinkedIn refused with 429 (Too Many
// Requests) since clearRateLimit, seen in any tab: { url, at }, or null.
let rateLimited = null;

chrome.webRequest?.onCompleted.addListener(
  (details) => {
    if (!rateLimited && isRateLimitResponse(details)) rateLimited = { url: details.url, at: Date.now() };
  },
  { urls: ["https://www.linkedin.com/sales/*", "https://www.linkedin.com/sales-api/*"] }
);

// Forgets an earlier refusal; called when the user starts a search, so a
// new search tries again (and stops at once if the limit still holds).
export function clearRateLimit() {
  rateLimited = null;
}

// Throws RateLimitError once LinkedIn has refused a request for too many
// requests, so the run stops at its next page step.
export function checkRateLimit() {
  if (!rateLimited) return;
  const at = new Date(rateLimited.at).toLocaleTimeString();
  throw new RateLimitError(
    `LinkedIn answered "Too many requests" at ${at}: the daily Sales Navigator limit is used up. ` +
      "Searching stopped; continue when the limit resets (usually the next day)"
  );
}

export class WaitTimeoutError extends Error {}

// A wait ended by the user (Stop).
export class StoppedError extends Error {}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function withTimeout(promise, ms, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

// The active tab of the window this side panel belongs to.
export async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab ?? null;
}

// The operation driving the tab (a search or the companies export), from
// beginTabRun to endTabRun, or null: `shouldStop` cancels a pause on a
// hidden page, `onPause()` / `onResume(pausedMs)` report it, and
// `onRepeat(action)` reports a reading step repeated after one.
let run = null;
// The people-search tab the run works in, once getSearchTab found it.
let runTabId = null;

// The user stopped the run while it was paused on a hidden page. Fatal, so
// the company being searched isn't counted as done.
export class StoppedWhileHiddenError extends FatalError {}

export function beginTabRun({ shouldStop = () => false, onPause = () => {}, onResume = () => {}, onRepeat = () => {} } = {}) {
  run = { shouldStop, onPause, onResume, onRepeat };
  runTabId = null;
}

export function endTabRun() {
  run = null;
  runTabId = null;
}

// The people-search tab: the active one; once a run has found it, that
// same tab even when another is shown meanwhile (its page steps then wait
// until it's shown again).
export async function getSearchTab() {
  if (run && runTabId !== null) {
    const tab = await chrome.tabs.get(runTabId).catch(() => null);
    if (tab && isPeopleSearchUrl(tab.url)) return tab;
  }
  const tab = await getActiveTab();
  if (!tab || !isPeopleSearchUrl(tab.url)) {
    throw new FatalError("Open a Sales Navigator people search (linkedin.com/sales/search/people) in the active tab");
  }
  if (run) runTabId = tab.id;
  return tab;
}

// The page's { visible, hiddenAt } (page-visibility.js), or null when it
// can't tell (no page script, or one older than the visibility report).
async function pageVisibility(tabId) {
  try {
    const response = await sendStep(tabId, "visibility", {}, 5000);
    return response?.ok ? response.result : null;
  } catch {
    return null;
  }
}

// Waits while the tab's page is hidden (the screen locked, the window
// minimized, another tab shown), then lets it render before going on.
export async function waitWhileHidden(tabId) {
  let visibility = await pageVisibility(tabId);
  if (!visibility || visibility.visible) return;
  const since = Date.now();
  run?.onPause();
  while (visibility && !visibility.visible) {
    if (run?.shouldStop()) throw new StoppedWhileHiddenError("Stopped while the Sales Navigator page was hidden");
    await sleep(TIMING.hiddenPagePollMs);
    visibility = await pageVisibility(tabId);
  }
  run?.onResume(Date.now() - since);
  await sleep(randomBetween(...TIMING.afterPageShownMs));
}

// Runs a page step once the page is shown. A step the page was hidden
// during is repeated when it only reads (its result can't be trusted);
// another (a click, typing) isn't, its result is returned once the page is
// shown again. Checks for LinkedIn's rate limit before and after the step:
// a step that loaded data may have been refused.
export async function sendToContent(tabId, action, payload = {}, timeout = TIMING.contentStepTimeoutMs) {
  checkRateLimit();
  try {
    for (let attempt = 0; ; attempt++) {
      await waitWhileHidden(tabId);
      const startedAt = Date.now();
      let response = null;
      let failure = null;
      try {
        response = await sendStep(tabId, action, payload, timeout);
      } catch (error) {
        if (error instanceof FatalError) throw error;
        failure = error;
      }
      const visibility = response ? response.visibility : await pageVisibility(tabId);
      if (ranWhileHidden(visibility, startedAt)) {
        if (isReadOnlyStep(action) && attempt < TIMING.hiddenStepRetries) {
          run?.onRepeat(action);
          continue;
        }
        await waitWhileHidden(tabId);
      }
      if (failure) throw failure;
      return stepResult(response, action);
    }
  } finally {
    checkRateLimit();
  }
}

function stepResult(response, action) {
  if (!response) throw new Error(`No response to page step "${action}"`);
  if (!response.ok) throw new Error(response.error);
  return response.result;
}

// The page script's raw answer to one step.
async function sendStep(tabId, action, payload, timeout) {
  let response;
  try {
    response = await withTimeout(
      chrome.tabs.sendMessage(tabId, { target: "la:content", action, ...payload }),
      timeout,
      `Page step "${action}" timed out after ${timeout / 1000}s`
    );
  } catch (error) {
    if (/Receiving end does not exist|Could not establish connection/i.test(error?.message)) {
      throw new FatalError("The extension's page script isn't loaded: reload the Sales Navigator tab");
    }
    throw error;
  }
  return response;
}

// Polls the tab's URL until `predicate(url)` holds; returns that URL.
// `shouldStop` lets the user cancel a long wait.
export async function waitForTabUrl(
  tabId,
  predicate,
  { timeout = TIMING.urlChangeTimeoutMs, description, shouldStop = () => false }
) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (shouldStop()) throw new StoppedError(`Stopped while waiting for ${description}`);
    checkRateLimit();
    let tab;
    try {
      tab = await chrome.tabs.get(tabId);
    } catch {
      throw new FatalError("The Sales Navigator tab was closed");
    }
    if (tab.url && predicate(tab.url)) return tab.url;
    await sleep(400);
  }
  throw new WaitTimeoutError(`Timed out after ${timeout / 1000}s waiting for ${description}`);
}
