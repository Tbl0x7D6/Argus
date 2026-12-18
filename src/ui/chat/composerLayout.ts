/** Height is the measured chat pane after the safe area and keyboard have been applied. */
export function composerLayout(height: number, keyboardVisible: boolean, mentioning: boolean) {
  const compact = height < 355;
  const inline = keyboardVisible && height < 235;
  // The inline composer shares one row with the send button. Leave enough
  // space for the row, its outside padding, and the gap below the picker.
  const menuHeight = inline
    ? Math.max(49, Math.min(120, height - 68))
    : Math.max(92, Math.min(284, height * 0.46, height - 162));
  // On short panes, reserve one or two whole lines while picking a resource.
  const inputLimit = inline
    ? height < 170
      ? 30
      : 52
    : Math.max(30, Math.min(height * 0.28, mentioning && compact ? 52 : 168));
  return { compact, inline, menuHeight, inputLimit };
}
