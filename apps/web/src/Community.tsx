// Community rules on the web: the line under the sign-in buttons, the About links, and the one-time notice for players
// who signed in before the rules existed (or before the current version). iOS counterpart: CommunityViews.swift.
// The rules themselves are docs/COMMUNITY.md, served at /community; the version and links come from the engine.
import { useRef } from "react";
import { useModal } from "./a11y/modal";
import { COMMUNITY_URL, COMMUNITY_VERSION, PRIVACY_URL, REPORT_EMAIL, SIGN_IN_AGREEMENT } from "@game/engine";

/** Storage key for the rules version this account has been shown on this browser. */
export const communityKey = (userId: string) => `ironTide.communitySeen.${userId}`;

type Store = Pick<Storage, "getItem" | "setItem">;
const local = (): Store | null => { try { return window.localStorage; } catch { return null; } };

/** True when this account has not been shown the current rules on this browser. Storage that can't be read counts as
 *  not shown, so the worst case is seeing the notice again. */
export function communityNoticeDue(userId: string, store: Store | null = local(), version = COMMUNITY_VERSION): boolean {
  try { return store?.getItem(communityKey(userId)) !== version; } catch { return true; }
}

/** Records that this account has been shown the current rules (the notice was dismissed, or the account was just made on
 *  the sign-in screen, which shows the agreement line). */
export function markCommunitySeen(userId: string, store: Store | null = local(), version = COMMUNITY_VERSION) {
  try { store?.setItem(communityKey(userId), version); } catch { /* private mode: the notice may come back once */ }
}

const ext = { target: "_blank", rel: "noopener noreferrer" } as const;
export const CommunityLink = ({ children = "Community rules" }: { children?: string }) => <a href={COMMUNITY_URL} {...ext}>{children}</a>;
export const ReportEmailLink = () => <a href={`mailto:${REPORT_EMAIL}`}>{REPORT_EMAIL}</a>;
export const PrivacyLink = ({ children = "Privacy policy" }: { children?: string }) => <a href={PRIVACY_URL} {...ext}>{children}</a>;

/** "By signing in you agree to the Community rules and Privacy policy.", with both names as links. */
export function SignInAgreement() {
  const [before, rest] = SIGN_IN_AGREEMENT.split("Community rules");
  const [middle, after] = (rest ?? "").split("Privacy policy");
  return <p className="agree">{before}<CommunityLink />{middle}<PrivacyLink />{after}</p>;
}

/** The one-time "We've added Community rules" notice. Notice only: OK (or Escape) dismisses it and nothing is sent. */
export function CommunityNotice({ onClose }: { onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useModal(box, { onEscape: onClose }); // #183: focus in and trapped, page behind inert, Escape dismisses, focus returns
  return (
    <div className="rmodal" onClick={onClose}>
      <div ref={box} className="rbox commnotice" role="dialog" aria-modal="true" aria-labelledby="commnotice-title" aria-describedby="commnotice-body"
        tabIndex={-1} onClick={(e) => e.stopPropagation()}>
        <div className="rhead">
          <span className="rbadge">Community</span>
          <h3 id="commnotice-title">We've added Community rules</h3>
        </div>
        <p className="rnote" id="commnotice-body">They cover chat, names and fair play with other players: no harassment, hate or threats, no sexual
          content, no cheating, and respect for blocks. Playing online means you agree to them.</p>
        <p className="rnote"><CommunityLink>Read the Community rules</CommunityLink> · <PrivacyLink /></p>
        <div className="row"><button className="primary" data-autofocus onClick={onClose}>OK</button></div>
      </div>
    </div>
  );
}
