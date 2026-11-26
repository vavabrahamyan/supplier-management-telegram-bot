// The sixth calibration sample was «Մատակարարներ» followed by 20 em spaces.
// These are relative estimates, not measurements of Telegram's client font.
export const MESSAGE_WIDTH_PADDING = 20;
const REFERENCE_TEXT = 'Մատակարարներ';

function estimatedWidth(text: string): number {
  let width = 0;
  for (const character of text) {
    if (/\p{Mark}/u.test(character)) continue;
    if (/\p{Extended_Pictographic}|\p{Script=Han}/u.test(character)) width += 1;
    else if (/\s/u.test(character)) width += 0.33;
    else if (/[ilI.,:;!'|]/u.test(character)) width += 0.3;
    else if (/[MW@]/u.test(character)) width += 0.9;
    else width += 0.6;
  }
  return width;
}

export function padToTargetWidth(message: string): string {
  if (!message) return message;
  const target = estimatedWidth(REFERENCE_TEXT) + MESSAGE_WIDTH_PADDING;
  const lines = message.split('\n');
  const lastLine = lines.at(-1)!;
  if (!lastLine || Math.max(...lines.map(estimatedWidth)) >= target) return message;
  const spaces = Math.max(0, Math.min(MESSAGE_WIDTH_PADDING, Math.ceil(target - estimatedWidth(lastLine))));
  return message.length + spaces <= 4096 ? message + '\u2003'.repeat(spaces) : message;
}
