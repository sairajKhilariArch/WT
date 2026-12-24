import { safeErrorMessage, setHidden, setText } from "../shared/dom";
import { initializePopup, type PopupChromeApi } from "./popup-controller";

void initializePopup(document, chrome as unknown as PopupChromeApi).catch(
  (error: unknown) => {
    const message = safeErrorMessage(error);
    setText(document, "popup-error", `WTJSE could not start: ${message}`);
    setHidden(document, "popup-error", false);
  },
);
