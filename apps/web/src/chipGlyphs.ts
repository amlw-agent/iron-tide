/**
 * Side-profile chip glyphs on a 40x22 grid, cream fill with a dark keyline.
 * Each unit exaggerates its one defining feature so it reads at ~35px wide.
 */
const D = 'fill="rgba(25,18,8,.62)" stroke="none"'; // dark cut-outs
const W = '<path d="M1 19.2q2.5-1.6 5 0t5 0 5 0 5 0 5 0 5 0 5 0 3-1" fill="none" stroke="rgba(25,18,8,.45)" stroke-width=".9"/>';

export const CHIP_GLYPH: Record<string, string> = {
  // long hull, three big twin turrets, tall tower
  battleship: `<path d="M1 12.5h38l-4 5.5H5z"/><rect x="5.5" y="8.6" width="6" height="3.9" rx="1.2"/><rect x="28" y="8.6" width="6" height="3.9" rx="1.2"/><rect x="12.5" y="9.6" width="6" height="2.9" rx="1"/><path d="M1.2 9.7h4.3M1.2 11.3h4.3" stroke="#f4ecd6" stroke-width="1" fill="none"/><path d="M19.5 12.5V5.2l1.6-1.6h3.6l1.6 1.6v7.3z"/><rect x="21.6" y="1" width="1.4" height="3" /><rect x="25.6" y="6.4" width="2.4" height="6.1" rx=".6"/><path d="M20.4 6.4h5.4M20.4 8.2h5.4" stroke="rgba(25,18,8,.6)" stroke-width=".7"/>${W}`,
  // medium hull, two single turrets, one tall funnel
  cruiser: `<path d="M3 11.6h34l-3.4 6.4H6.4z"/><rect x="6.6" y="8.2" width="6" height="3.4" rx="1.2"/><rect x="27.4" y="8.2" width="6" height="3.4" rx="1.2"/><path d="M3.4 9.9h3.4M33.6 9.9h3.4" stroke="#f4ecd6" stroke-width="1.1"/><rect x="14.8" y="4.6" width="5.2" height="7" rx=".8"/><rect x="21" y="6" width="2.4" height="5.6"/><rect x="24" y="6.6" width="2.4" height="5"/><path d="M17.4 4.6V1.2" stroke="#f4ecd6" stroke-width="1.1"/>${W}`,
  // short, low, raked funnels, no big guns
  destroyer: `<path d="M1.5 15.4h9l1.6-1.2h18.4l8 -.6-4.4 4.6H5z"/><rect x="5" y="12.2" width="4.2" height="3.2" rx="1.2"/><path d="M1.8 13.6H5" stroke="#f4ecd6" stroke-width="1"/><path d="M17.4 14.2 18.4 7.4h3.6l.6 6.8z"/><path d="M12.6 14.2v-3h3.6v3z"/><circle cx="29" cy="12.4" r="1" fill="rgba(25,18,8,.62)" stroke="none"/><path d="M20.2 7.4V3.6" stroke="#f4ecd6" stroke-width="1"/>${W}`,
  // low cigar hull awash, small conning tower and periscope
  submarine: `<ellipse cx="20" cy="15" rx="17.5" ry="3.8"/><path d="M15.6 11.6V8.4l1.4-1.2h4.4l1.4 1.2v3.2z"/><path d="M19.2 7.2V2.4h4.6" stroke="#f4ecd6" stroke-width="1.1" fill="none"/><circle cx="9" cy="15" r=".9" ${D}/><circle cx="31" cy="15" r=".9" ${D}/><path d="M33 15.4l4-1.2v2.4z"/>${W}`,
  // one flat unbroken deck, island hung off to the side
  carrier: `<path d="M.8 11.2h38.4v2.4H3.4z"/><path d="M3.4 13.6h33.2l-3 4.4H6z"/><rect x="23.6" y="4.4" width="5" height="6.8" rx=".8"/><path d="M25 4.4V1.6" stroke="#f4ecd6" stroke-width="1.1"/><path d="M5 12.4h12M20 12.4h2" stroke="rgba(25,18,8,.6)" stroke-width=".8" stroke-dasharray="2 1.6"/><rect x="26.6" y="6.6" width="1.4" height="1.2" ${D}/>${W}`,
  // boxy hull, cargo holds, crane posts, aft bridge
  transport: `<path d="M3 12.6h33l1.6 1.4-3 4H5.6z"/><rect x="6" y="8.4" width="5.5" height="4.2"/><rect x="12.5" y="8.4" width="5.5" height="4.2"/><path d="M8.6 8.4V3.4h-.8M15.2 8.4V3.4h-.8" stroke="#f4ecd6" stroke-width="1.2"/><path d="M8.6 3.4 4.6 7M15.2 3.4l-4 3.6" stroke="#f4ecd6" stroke-width=".9"/><rect x="26" y="6" width="7.5" height="6.6" rx=".8"/><rect x="29.6" y="2.6" width="2.6" height="3.4"/><rect x="27.4" y="7.4" width="1.6" height="1.4" ${D}/><rect x="30.2" y="7.4" width="1.6" height="1.4" ${D}/>${W}`,
  // single-engine fighter, top-down: nose prop, narrow swept wings
  fighter: `<ellipse cx="20" cy="11" rx="15" ry="2"/><path d="M16.5 11 24.5 1.4h2.4L23.6 11l3.3 9.6h-2.4z"/><path d="M5.6 11 2 7.4h2.6l2.8 3.6-2.8 3.6H2z"/><path d="M34 9.8l3.6-2.4.4 7.2L34 12.2z" opacity=".0"/><path d="M33.4 11l4-.0" stroke="none"/><rect x="34" y="9.2" width="1.4" height="3.6" rx=".4"/><path d="M34.4 9.2l1.6-4.2M34.4 12.8l1.6 4.2" stroke="none"/><rect x="34.6" y="5.6" width="3.2" height="3.2" opacity="0"/><circle cx="29" cy="11" r="1.1" ${D}/><path d="M4.6 6.2v9.6" stroke="#f4ecd6" stroke-width="1.2"/>`,
  // four-engine bomber, top-down: huge straight wing with nacelles
  bomber: `<ellipse cx="20" cy="11" rx="17" ry="2.5"/><path d="M13.5 10.2 15.6 1h5.4l-1.4 9.2zM13.5 11.8 15.6 21h5.4l-1.4-9.2z"/><ellipse cx="14.4" cy="4.6" rx="2.2" ry="1.1" ${D}/><ellipse cx="14.4" cy="17.4" rx="2.2" ry="1.1" ${D}/><ellipse cx="18" cy="2.2" rx="0" ry="0"/><path d="M5.2 11 2 5.6h3.4l2 5.4-2 5.4H2z"/><circle cx="31" cy="11" r="1.2" ${D}/>`,
  // soldier with a long rifle, helmet
  infantry: `<path d="M13.6 6.8c0-2.4 1.8-4.2 4.2-4.2s4.2 1.8 4.2 4.2z"/><circle cx="17.8" cy="8" r="2"/><path d="M13.2 10.4h9.4l1.2 4.6-2.2.4.4 5.2h-2.8l-.8-4.4-.8 4.4h-2.8l.6-5.4-2.6-.6z"/><path d="M12 14.4 28.5 7.6" stroke="rgba(25,18,8,.7)" stroke-width="2.1"/><path d="M12 14.4 28.5 7.6" stroke="#f4ecd6" stroke-width=".9"/>`,
  // field gun: shield, wheel, long raised barrel
  artillery: `<path d="M9 12.2 31.6 4.4l.9 2.2L11 14.6z"/><path d="M8.4 7.6l4.8 1.2v8h-4.8z"/><circle cx="15.6" cy="15" r="4.6"/><circle cx="15.6" cy="15" r="1.4" ${D}/><path d="M18 19.6h13M25.6 14.4 31 19.6" stroke="rgba(25,18,8,.7)" stroke-width="1.8" fill="none"/>`,
  // tank: tracks, turret, long barrel
  tank: `<rect x="4" y="13.4" width="30" height="5.6" rx="2.8"/><circle cx="8.4" cy="16.2" r="1.3" ${D}/><circle cx="14.4" cy="16.2" r="1.3" ${D}/><circle cx="20.4" cy="16.2" r="1.3" ${D}/><circle cx="26.4" cy="16.2" r="1.3" ${D}/><circle cx="31.4" cy="16.2" r="1.3" ${D}/><path d="M8.4 13.4v-2.6h20l2.4 2.6z"/><path d="M12.4 10.8V7.4q0-1.4 1.4-1.4h8.6q1.4 0 1.4 1.4v3.4z"/><rect x="23.8" y="7.2" width="15" height="1.9" rx=".6"/><rect x="25" y="9.2" width="0" height="0"/>`,
  // AA gun: twin barrels pointing skyward over a round pedestal
  mobile_aa_gun: `<path d="M12 18.4h20l-2.2-3.6H14.2z"/><circle cx="16" cy="21.2" r="2.4"/><circle cx="28" cy="21.2" r="2.4"/><circle cx="22" cy="13.4" r="3.2"/><path d="M17.6 12 12.6 3M24.6 11.6 20 2.8" stroke="rgba(25,18,8,.7)" stroke-width="3" fill="none"/><path d="M17.6 12 12.6 3M24.6 11.6 20 2.8" stroke="#f4ecd6" stroke-width="1.6" fill="none"/>`,
  aa_gun: `<path d="M13 19.8h18l-2.4-4H15.4z"/><circle cx="22" cy="14" r="3.6"/><path d="M17 12.6 10.4 1.6M24 12 18.6 1" stroke="rgba(25,18,8,.7)" stroke-width="3.3" fill="none"/><path d="M17 12.6 10.4 1.6M24 12 18.6 1" stroke="#f4ecd6" stroke-width="1.8" fill="none"/><rect x="26.6" y="12" width="5" height="3" rx=".8"/><circle cx="22" cy="14" r="1.2" ${D}/>`,
};
export const CHIP_GLYPH_STYLE = 'fill="#f4ecd6" stroke="rgba(25,18,8,.62)" stroke-width=".55" stroke-linejoin="round" stroke-linecap="round"';
