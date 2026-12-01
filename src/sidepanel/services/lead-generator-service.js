import { LEAD_GENERATOR, TIMING } from "../../constants/config.js";
import { randomBetween } from "../../utils/text-utils.js";
import { idsForThisBrowser } from "../../utils/extension-ids.js";
import { localLeadGeneratorIds, withLocalIds } from "../../utils/local-settings.js";
import { FatalError, waitWhileHidden } from "./tab-service.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Runs the Lead generator extension's Extract, Generate and Save for the lead
// opened on the search tab, through its companion API (messages to its panel
// on that tab, which it's asked to open when it isn't). Lead generator is
// reached by its known ids (LEAD_GENERATOR.ids, after the ids of an unpacked
// copy from local.settings.json) and answers only this extension's ids: the
// Web Store one and the one the manifest key fixes for an unpacked copy.

const LOCAL_SETTINGS_FILE = "local.settings.json";

// The Lead generator ids in the developer's local.settings.json, which only
// an unpacked copy of this extension can have (it's git-ignored and never
// packaged); [] without the file.
async function localIds(log) {
  let response;
  try {
    response = await fetch(chrome.runtime.getURL(LOCAL_SETTINGS_FILE));
  } catch {
    return [];
  }
  if (!response.ok) return [];
  try {
    const ids = localLeadGeneratorIds(await response.json());
    if (ids.length) log.debug(`${LEAD_GENERATOR.name} ids from ${LOCAL_SETTINGS_FILE}: ${ids.join(", ")}`);
    return ids;
  } catch (error) {
    log.warn(`${LOCAL_SETTINGS_FILE} isn't valid JSON, so it's ignored: ${error.message}`);
    return [];
  }
}

function withTimeout(promise, ms, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function request(extensionId, action, tabId, timeout) {
  const response = await withTimeout(
    chrome.runtime.sendMessage(extensionId, { action, tabId }),
    timeout,
    `Lead generator didn't answer "${action}" within ${timeout / 1000}s`
  );
  if (!response?.ok) throw new Error(response?.error || `no answer to "${action}"`);
  return response.result;
}

// The version of the Lead generator `id` whose panel answers on `tabId`, or
// null.
async function ping(id, tabId, log) {
  try {
    const { version } = await request(id, "ping", tabId, LEAD_GENERATOR.pingTimeoutMs);
    return version;
  } catch (error) {
    log.debug(`${LEAD_GENERATOR.name} ${id}: ${error.message}`);
    return null;
  }
}

// Asks the Lead generator `id` to open its panel on `tabId`, as a click on
// its icon does, then waits for the panel to answer. Returns its version, or
// null when it can't open the panel there (also a version without openPanel).
async function openPanel(id, tabId, log) {
  await sleep(randomBetween(...LEAD_GENERATOR.beforeOpenPanelMs));
  try {
    const { shown } = await request(id, "openPanel", tabId, LEAD_GENERATOR.pingTimeoutMs);
    if (!shown) throw new Error("its icon isn't shown on this page");
  } catch (error) {
    log.debug(`${LEAD_GENERATOR.name} ${id} can't open its panel: ${error.message}`);
    return null;
  }
  log.info(`Opened the ${LEAD_GENERATOR.name} panel on this tab`);

  const deadline = Date.now() + LEAD_GENERATOR.panelOpenTimeoutMs;
  for (;;) {
    try {
      const { version } = await request(id, "ping", tabId, LEAD_GENERATOR.pingTimeoutMs);
      return version;
    } catch (error) {
      if (Date.now() >= deadline) {
        log.debug(`${LEAD_GENERATOR.name} ${id}'s opened panel: ${error.message}`);
        return null;
      }
    }
    await sleep(LEAD_GENERATOR.panelPollMs);
  }
}

function client(id, tabId) {
  // Each step once the tab's page is shown: it reads the lead from the page.
  const step = async (action) => {
    await waitWhileHidden(tabId);
    return request(id, action, tabId, TIMING.leadGeneratorStepTimeoutMs);
  };
  return {
    extract: () => step("extract"),
    generateEmails: () => step("generateEmails"),
    save: () => step("save"),
  };
}

// Finds the Lead generator whose panel answers on `tabId`, opening its panel
// there when none is open; returns a client with its steps. Throws
// FatalError when none answers: not installed or disabled, too old, or its
// panel can't be opened there. A message to an id that isn't installed
// fails at once.
export async function connectLeadGenerator(tabId, log) {
  const ids = idsForThisBrowser(chrome.runtime.id, withLocalIds(LEAD_GENERATOR.ids, await localIds(log)));

  for (const id of ids) {
    const version = await ping(id, tabId, log);
    if (version) {
      log.debug(`${LEAD_GENERATOR.name} ${version} (${id}) answers on this tab`);
      return client(id, tabId);
    }
  }
  for (const id of ids) {
    const version = await openPanel(id, tabId, log);
    if (version) {
      log.debug(`${LEAD_GENERATOR.name} ${version} (${id}) answers on this tab`);
      return client(id, tabId);
    }
  }
  throw new FatalError(
    `${LEAD_GENERATOR.name} didn't answer: check that it's installed, enabled and up to date, or open its panel on the Sales Navigator tab (its icon on the page), then search again`
  );
}
