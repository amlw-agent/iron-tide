// Find a game says, before it is pressed, that the game and the player's handle will be listed in Open games; New
// online game says it is invite only unless Public is on. Rendered to markup (no clicks), so this is what the player
// sees on arrival.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { FindGame, VisibilityNote, findDisclosure, shownHandle } from "./FindGame";

const COPY = "Your game and your handle (@ann_1) will appear in Open games, where any signed-in player can see and join it. " +
  "To play only with people you invite, use New online game instead.";

describe("Find a game disclosure", () => {
  it("shows the exact copy with the player's own handle", () => {
    expect(findDisclosure("ann_1")).toBe(COPY);
    expect(renderToStaticMarkup(<FindGame handle="ann_1" onFind={() => {}} />)).toContain(COPY);
  });
  it("is real text tied to the button by aria-describedby, right after it", () => {
    const html = renderToStaticMarkup(<FindGame handle="ann_1" onFind={() => {}} />);
    const button = /<button aria-describedby="([^"]+)"[^>]*>Find a game<\/button>/.exec(html);
    expect(button).not.toBeNull();
    const note = new RegExp(`<p class="note" id="${button![1]}">([^<]+)</p>`).exec(html);
    expect(note?.[1]).toBe(COPY);
    expect(html.indexOf(note![0])).toBeGreaterThan(html.indexOf(button![0])); // the next thing after the button row
  });
  it("names the handle as other players will see it", () => {
    expect(shownHandle({ handle: "ann_1" })).toBe("ann_1"); // older servers: the stored handle
    expect(shownHandle({ handle: "ann_1", handleShown: "ann_1" })).toBe("ann_1");
    expect(shownHandle({ handle: "bad_1", handleShown: "***_1" })).toBe("***_1"); // starred out for others: say so
  });
  it("New online game says invite only unless Public is on", () => {
    expect(renderToStaticMarkup(<VisibilityNote isPublic={false} />)).toContain("Invite only: only players you invite or give the link to can join.");
    expect(renderToStaticMarkup(<VisibilityNote isPublic={true} />)).toContain("Public: listed in Open games with your handle");
    expect(renderToStaticMarkup(<VisibilityNote isPublic={false} />)).toContain('id="create-visibility-note"'); // the Public checkbox's aria-describedby
  });
});
