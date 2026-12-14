import CopyCommands from "@/app/review/CopyCommands";
import { repository, result, revision } from "@/lib/project";

export default function Commands({ text, at = revision }: { text: string; at?: string }) {
  const commands = `git clone --depth=1 --no-checkout ${repository}.git jg-review
cd jg-review
git fetch --depth=1 --no-tags origin ${at}${at === revision ? "" : " " + result.commit}
git switch --detach ${at}
cd packages/jgc-node
npm ci --ignore-scripts
${text}`;
  return (
    <div className="commands">
      <div>
        <a href={`${repository}/commit/${at}`}>Source {at.slice(0, 12)} ↗</a>
        <CopyCommands commands={commands} />
      </div>
      <pre tabIndex={0}><code>{commands}</code></pre>
    </div>
  );
}
