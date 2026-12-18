"""Recompute every public score from Git using only Python's standard library."""
import hashlib
import json
import os
import re
import subprocess
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
COLLECTIONS = {"Linux": "docs/mainnet", "Windows": "packages/jgc-node/docs"}
TOPICS = {
    "observe": "observer node sync seed connection",
    "recover": "wallet recovery words backup restore",
    "work": "assigned job lease signed settlement",
    "privacy": "shielded payments privacy recipient nullifier",
    "review": "independent reviewer report review disclosure",
    "release": "gate closure evidence ledger release",
}


def require(condition):
    if not condition:
        raise ValueError("guide verification failed")


def digest(value):
    data = json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(data.encode()).hexdigest()


def git(*args):
    return subprocess.check_output(["git", "--no-replace-objects", *args], cwd=ROOT,
                                   stderr=subprocess.DEVNULL, timeout=20).decode("utf-8")


def rank(path, text):
    words = re.findall("[a-z]+", text.lower())
    counts, n = Counter(words), max(1, len(words))
    title = next((line for line in text.splitlines() if line.startswith("# ") and len(line) > 2), "")
    heading = set(re.findall("[a-z]+", title.lower()))

    def points(term):
        # Exact round-half-up. No floating point or node code in this check.
        return (20000 * counts[term] + n) // (2 * n) + 100 * (term in heading)

    scores = [sum(points(t) * w for t, w in zip(query.split(), (3, 3, 2, 2, 1)))
              for query in TOPICS.values()]
    return {"path": path, "source": digest(text), "scores": scores}


def verify(live):
    folder = ROOT / ("packages/jgc-node/.tmp/guide-work" if live else "docs/evidence/guide-work")

    def read(name):
        path = folder / (name + ".json")
        require(path.stat().st_size <= 128 * 1024)
        return json.loads(path.read_bytes())

    report = read("guide-results")
    commit, run, attempt = (report[k] for k in ("commit", "run", "attempt"))
    require(re.fullmatch("[a-f0-9]{40}", commit) and re.fullmatch("[1-9][0-9]{0,18}", run)
            and re.fullmatch("[1-9][0-9]{0,5}", attempt))
    if live:
        require([commit, run, attempt] == [os.environ[k] for k in ("GITHUB_SHA", "GITHUB_RUN_ID", "GITHUB_RUN_ATTEMPT")])
    rows, receipts = [], []
    for shard, directory in COLLECTIONS.items():
        tree = git("ls-tree", "-z", commit + ":" + directory)
        files = sorted((name, oid) for oid, name in re.findall(
            r"(?:^|(?<=\0))100(?:644|755) blob ([0-9a-f]{40})\t([A-Z0-9_-]+\.md)\0", tree))
        require(0 < len(files) <= 128)
        docs = [rank(directory + "/" + name, git("cat-file", "blob", oid)) for name, oid in files]
        batch = dict(kind="jg-guide-search/v1", commit=commit, run=run, attempt=attempt,
                     shard=shard, topics=TOPICS, documents=docs)
        require(digest(batch) == digest(read(shard)["batch"]))
        receipts.append(dict(shard=shard, documents=len(docs), commitment=digest(batch)))
        rows.extend(docs)
    picks = {topic: max(rows, key=lambda doc: doc["scores"][i])["path"] for i, topic in enumerate(TOPICS)}
    require(report["receipts"] == receipts and report["guides"] == picks and report["scores"] == len(rows) * len(picks))
    print(f"Recomputed {len(rows)} public documents, {report['scores']} scores and {len(picks)} recommendations.")
    for topic, path in picks.items():
        print(topic, path)


if __name__ == "__main__":
    try:
        require(sys.argv[1:] in ([], ["--run"]))
        verify("--run" in sys.argv)
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
        sys.exit("Could not verify the public scores. Check the source commit and evidence files.")
