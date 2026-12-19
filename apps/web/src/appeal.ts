// The words of "Think this is a mistake? Report it" for a refused name (iOS: AccountView.appealText, same text).
export const APPEAL_SUBJECT = "Iron Tide refused my name";
export const appealText = (tried: string) => `I think this name was refused by mistake: ${tried}\n\nWhy it's fine (for example, it's my real name):\n`;
/** Said before the player sends anything: where it goes, what it contains, who reads it, and no promised reply time. */
export const appealDisclosure = (to: string) =>
  `This is an email you send from your own email account to ${to}, so the moderator sees your email address. It includes the name you tried. A person reads it; we can't promise when you'll hear back.`;
export const appealHref = (to: string, tried: string) =>
  `mailto:${to}?subject=${encodeURIComponent(APPEAL_SUBJECT)}&body=${encodeURIComponent(appealText(tried))}`;
