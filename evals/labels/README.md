# Human labels

`human_labels.jsonl` holds your own pass/fail verdicts on the tone & language rubric (`../rubrics/tone_language.md`).
They are the ground truth the OpenAI judge is checked against: a judge you have not validated is just another opinion.

Workflow:

1. Run a live eval (`python -m sae_evals.run`) so `results/latest.json` has judge scores and session ids.
2. `python scripts/judge_agreement.py --export` writes `labels/to_label.md` with every transcript.
3. Label 20 to 30 sessions blind (don't look at the judge's score first). Aim for a mix of good and bad ones.
4. Append one line per session to `human_labels.jsonl`:
   `{"session_id": "...", "case_id": "...", "label": "pass" | "fail", "labeler": "bautista", "notes": "..."}`
5. `python scripts/judge_agreement.py` prints agreement, Cohen's kappa and the sessions where you and the judge disagree.

Rules of thumb: below ~80% agreement or kappa below ~0.6, fix the rubric or the judge model before trusting the tone score.
The cell to watch is `judge_pass_human_fail`: those are bad answers the judge would let through.
