import CopyCommands from "@/app/review/CopyCommands";
import { repository, revision } from "@/lib/project";

export default function Commands({ text }: { text: string }) {
  return (
    <div className="commands">
      <div>
        <a href={`${repository}/commit/${revision}`}>Source {revision.slice(0, 12)} ↗</a>
        <CopyCommands commands={text} />
      </div>
      <pre tabIndex={0}><code>{text}</code></pre>
    </div>
  );
}
