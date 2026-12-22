# Compare model decisions

1. Confirm which models, provider calls and spend the owner authorized. Include
   any fallback or judging calls. Use synthetic data and simulate tool effects.
   If the scope is unclear, stop at offline checks. Even
   `pnpm --filter api eval:compaction` spends provider quota.
2. Before the first call, record each input, expected action, disqualifying
   behavior and sample count. Include the contrast case and a case that could
   regress when you remove a rule. For example, a correct final answer still
   fails if the model retried a write with an unknown outcome without checking.
3. Run baseline and candidate in fresh, independent contexts. Match the model
   version, settings, token budget, messages, tool catalog and simulated results
   per case. Change only the prompt under review. Repeat ambiguous cases on
   each authorized model. Keep errors and truncated responses in the record.
4. For a schema-only probe, give a fresh context just the tool name and exact
   advertised schema. Ask for calls, expected results and recovery steps. Score
   each claim against the schema before revealing the description. If a hint
   slipped into the probe, rerun without it. Count repeated agreement across
   samples and models as evidence for review, never as permission to cut a rule.
5. Shuffle the paired results and hide the version labels while scoring where
   possible. Inspect calls, errors, retries and the final stored or displayed
   result. Report passes and attempts per case, model and variant, with an
   example of each regression. Separate provider failures from wrong decisions.
   Mark single samples or conflicting results as inconclusive.
