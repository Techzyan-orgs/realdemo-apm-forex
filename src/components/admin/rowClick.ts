/** Anything the user can operate inside a row keeps its own click. */
const INTERACTIVE = "a, button, input, select, textarea, label";

/**
 * Should a click on a table row toggle its drawer? Not when it landed on one of the row's controls
 * (copy order ID, call link, KYC, Mark Dispatched, ...), nor when it ended a text selection.
 */
export function clickTogglesRow(target: { closest(selector: string): unknown }, selectedText = "") {
  return !target.closest(INTERACTIVE) && !selectedText.trim();
}
