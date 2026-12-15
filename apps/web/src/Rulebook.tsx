import { Fragment, useState } from "react";
import { buildRulebook, type Block } from "@game/rulebook";

const book = buildRulebook();

/** **bold** is the only markup the shared rulebook uses. */
function Text({ s }: { s: string }) {
  return <>{s.split("**").map((t, i) => (i % 2 ? <b key={i}>{t}</b> : <Fragment key={i}>{t}</Fragment>))}</>;
}

function BlockView({ b }: { b: Block }) {
  switch (b.k) {
    case "p": return <p><Text s={b.text} /></p>;
    case "h": return <h3 className="rb-unit"><Text s={b.text} /></h3>;
    case "list": return <ul>{b.items.map((t, i) => <li key={i}><Text s={t} /></li>)}</ul>;
    case "note": return <p className={`rb-note ${b.tone}`}><Text s={b.text} /></p>;
    case "table": return (
      <div className="rb-scroll"><table><thead><tr>{b.head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>{b.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}><Text s={c} /></td>)}</tr>)}</tbody></table></div>
    );
  }
}

export function Rulebook() {
  const [id, setId] = useState(book.chapters[0]!.id);
  const ch = book.chapters.find((c) => c.id === id) ?? book.chapters[0]!;
  return (
    <div className="rulebook">
      <nav className="rb-nav" aria-label="Rulebook chapters">
        {book.chapters.map((c) => <button key={c.id} className={c.id === ch.id ? "on" : ""} onClick={() => setId(c.id)}>{c.title}</button>)}
      </nav>
      <article className="rb-page">
        <h2>{ch.title}</h2>
        <p className="rb-sum">{ch.summary}</p>
        {ch.blocks.map((b, i) => <BlockView key={i} b={b} />)}
      </article>
    </div>
  );
}
