export function readableError(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  // Node errors also contain "request" and "rejected", so check them before the wallet's own cancel messages.
  const scriptCode = text.match(/error code (\d+)/)?.[1];
  if (scriptCode)
    return `The contract refused this change (code ${scriptCode}). Nothing was recorded. Refresh the record and check its state.`;
  if (/PoolRejected|TransactionFailedTo|TransactionScriptError|OutPoint/i.test(text))
    return 'The network did not accept this transaction. The record may have changed or was already sent. Refresh it before you try again.';
  if (/blur|popup|pop.up|window.*(blocked|open)|open.*window/i.test(text))
    return 'The wallet window could not open. Turn off popup-blocking extensions for this site, allow popups, and try again.';
  if (
    /4001|ACTION_REJECTED|user.*(reject|denied|cancel)|wallet.*(reject|denied|cancel)|request.*(reject|denied|cancel)/i.test(
      text,
    )
  )
    return 'The wallet request was cancelled. No new transaction was sent.';
  if (/insufficient|not enough|capacity.*lack|balance.*low/i.test(text))
    return 'The shop needs more spendable testnet CKB to cover the record and network fee.';
  if (/fetch|offline|timeout|network.*(error|failed)|connection/i.test(text))
    return 'Cannot reach the network. Check your connection and try again. Your saved files are still on this device.';
  return text;
}
