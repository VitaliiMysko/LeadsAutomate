import { formatDuration } from "../../utils/text-utils.js";
import { log } from "./log.js";
import { status } from "./status.js";

// The handlers for beginTabRun (tab-service.js) shared by the searches and
// the companies export: a pause on a hidden Sales Navigator page reported in
// the log and the status line. `onChange(paused)` lets the card update its
// controls (Stop stays usable while paused).
export function pauseHandlers(shouldStop, onChange = () => {}) {
  let statusBefore = "";
  return {
    shouldStop,
    onPause() {
      statusBefore = status.text();
      log.warn(
        "Paused: the Sales Navigator page is hidden (screen locked, window minimized or another tab shown). " +
          "The run goes on once the page is shown again"
      );
      status.note("running", "Paused: show the Sales Navigator page to go on…");
      onChange(true);
    },
    onResume(pausedMs) {
      log.info(`The Sales Navigator page is shown again after ${formatDuration(pausedMs)}: going on`);
      if (statusBefore) status.note("running", statusBefore);
      onChange(false);
    },
    onRepeat(action) {
      log.info(`The page was hidden during page step "${action}": reading it again`);
    },
  };
}
