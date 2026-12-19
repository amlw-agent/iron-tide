import { describe, expect, it } from "vitest";
import { appealDisclosure, appealHref, appealText } from "./appeal";

describe("refused-name appeal", () => {
  it("says where the email goes, what it holds, who reads it, and promises no reply time", () => {
    const d = appealDisclosure("moderation@irontide1942.com");
    for (const part of ["moderation@irontide1942.com", "your email address", "the name you tried", "A person reads it", "can't promise"]) expect(d).toContain(part);
  });
  it("prefills the refused name in a mailto link and in the text to copy", () => {
    expect(appealText("Ann Smith")).toBe("I think this name was refused by mistake: Ann Smith\n\nWhy it's fine (for example, it's my real name):\n");
    const href = appealHref("moderation@irontide1942.com", "Ann & Co");
    expect(href.startsWith("mailto:moderation@irontide1942.com?subject=Iron%20Tide%20refused%20my%20name&body=")).toBe(true);
    expect(decodeURIComponent(href.split("body=")[1]!)).toBe(appealText("Ann & Co"));
  });
});
