"""How often does the OpenAI judge agree with Bautista's own labels on the tone suite?

    python scripts/judge_agreement.py [--results results/latest.json] [--labels labels/human_labels.jsonl]
    python scripts/judge_agreement.py --export   # writes labels/to_label.md with transcripts to label
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

EVALS = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(EVALS))
from sae_evals.agreement import agreement, judge_verdicts, load_labels  # noqa: E402
from sae_evals.client import AgentClient  # noqa: E402
from sae_evals.config import Config  # noqa: E402


def export(results: dict, out: Path) -> None:
    cfg = Config.from_env()
    client = AgentClient(cfg.agent_url, cfg.debug_token, cfg.access_token)
    lines = ["# Transcripts to label", "", "Add one line per session to labels/human_labels.jsonl (see labels/README.md).", ""]
    for c in results["cases"]:
        for r in c["runs"]:
            b = client.session_bundle(r["session_id"])
            lines += [f"## {c['id']} · session_id `{r['session_id']}`", ""]
            for t in b["traces"]:
                lines += [f"**Customer:** {t['user_message']}", "", f"**Agent:** {t['reply']}", ""]
    out.write_text("\n".join(lines), encoding="utf-8")
    print(f"Wrote {out}")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--results", default=str(EVALS / "results" / "latest.json"))
    ap.add_argument("--labels", default=str(EVALS / "labels" / "human_labels.jsonl"))
    ap.add_argument("--export", action="store_true")
    ap.add_argument("--min-agreement", type=float, default=None, help="exit 1 if agreement is below this")
    args = ap.parse_args()
    results = json.loads(Path(args.results).read_text(encoding="utf-8"))
    if args.export:
        export(results, EVALS / "labels" / "to_label.md")
        return 0
    labels = load_labels(Path(args.labels))
    verdicts = judge_verdicts(results)
    if not labels:
        print("No human labels yet. Run with --export, label the transcripts, then re-run. See labels/README.md.")
        return 0
    if not verdicts:
        print("These results have no judge scores (mock run or OPENAI_API_KEY missing).")
        return 0
    rep = agreement(labels, verdicts)
    print(json.dumps(rep, indent=2))
    if args.min_agreement is not None and rep.get("agreement", 0) < args.min_agreement:
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
