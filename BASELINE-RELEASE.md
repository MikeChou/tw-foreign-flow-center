# Stable baseline — v1.0.0 (2026-12-02)

This branch preserves the working Taiwan Foreign Flow Center baseline before the next strategy-intelligence development phase.

## Baseline source

- Original application commit: `62c428539daf458d2f9a58b8086f3ab180f9adfc`
- Original commit title: `Style 20/60 chip windows and historical simulation cards`
- Stable branch: `stable/v1.0.0`
- Main branch is the active development branch. Do not develop new features on this stable branch.

## Included capabilities

- Daily snapshot collection through the Vercel Cron endpoint.
- Supabase storage and historical snapshot read API.
- Dashboard showing foreign cash flow, Taiwan index futures net open interest, securities-lending sell balance, margin-short balance, and TAIEX.
- 7/30/60/90 observation controls and historical trend chart.
- Cash-versus-futures alignment interpretation.
- Five-observation momentum summaries.
- Date-matched chip-flow / index-return relationship study.
- 20/60-observation research windows.
- A simple, explicitly limited aligned-signal historical simulation with a minimum-sample gate.

## Data and model limitations

- This baseline has only the historical rows accumulated in Supabase at the time it was captured. The application code is preserved here; the database contents are held separately in the Supabase project.
- Strategy labels are descriptive interpretations of public aggregate data, not proof of the intentions of any institution.
- No performance metric should be interpreted as a validated investment strategy. Transaction costs, slippage, taxes, market impact, borrow availability, and out-of-sample validation are not fully modelled.

## Recovery procedure

1. Keep this branch unchanged.
2. To restore the source baseline, use commit `62c428539daf458d2f9a58b8086f3ab180f9adfc` or branch `stable/v1.0.0`.
3. Deploy that source as a separate Vercel project or deployment target before changing the current production project.
4. Keep Supabase environment variables configured in the deployment. Never commit secret keys to GitHub.

This file is documentation only. The application source on this branch is identical to the source at baseline commit `62c4285`.
