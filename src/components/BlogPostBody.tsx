// Only the formatting used by the checked-in notes. Text stays escaped by React.
function inline(text: string) {
  return text.split(/\*\*(.+?)\*\*/g).map((part, i) => i % 2 ? <strong key={i}>{part}</strong> : part);
}

export default function BlogPostBody({ content }: { content: string }) {
  return <div className="prose">
    {content.trim().split(/\r?\n\s*\r?\n/).map((block, i) => {
      if (block.startsWith("## ")) return <h2 key={i}>{block.slice(3)}</h2>;
      if (block.startsWith("> ")) return <blockquote key={i}>{inline(block.slice(2))}</blockquote>;
      const lines = block.split(/\r?\n/);
      if (/^(-|\d+\.) /.test(block)) {
        const List = block.startsWith("-") ? "ul" : "ol";
        return <List key={i}>{lines.map((line, j) =>
          <li key={j}>{inline(line.replace(/^(-|\d+\.) /, ""))}</li>)}</List>;
      }
      if (block.startsWith("|")) {
        const [head, , ...rows] = lines.map(line => line.split("|").slice(1, -1).map(cell => cell.trim()));
        return <table key={i}>
          <thead><tr>{head.map((cell, j) => <th scope="col" key={j}>{inline(cell)}</th>)}</tr></thead>
          <tbody>{rows.map((row, j) => <tr key={j}>{row.map((cell, k) => <td key={k}>{inline(cell)}</td>)}</tr>)}</tbody>
        </table>;
      }
      return <p key={i}>{inline(block)}</p>;
    })}
  </div>;
}
