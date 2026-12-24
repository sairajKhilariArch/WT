import { safeErrorMessage, setHidden, setText } from "../shared/dom";
import {
  initializeSidePanel,
  type SidePanelChromeApi,
} from "./sidepanel-controller";

void initializeSidePanel(
  document,
  chrome as unknown as SidePanelChromeApi,
).catch((error: unknown) => {
  const message = safeErrorMessage(error);
  setText(document, "sidepanel-error", `WTJSE could not start: ${message}`);
  setHidden(document, "sidepanel-error", false);
});
