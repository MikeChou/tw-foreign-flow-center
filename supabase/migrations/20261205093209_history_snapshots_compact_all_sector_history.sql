create or replace view public.history_snapshots_compact
with (security_invoker = true)
as
with ranked_core as (
  select
    trade_date,
    overall,
    score,
    payload,
    row_number() over (order by trade_date desc) as core_rank
  from public.daily_snapshots
),
ranked_market as (
  select
    market,
    trade_date,
    payload,
    row_number() over (partition by market order by trade_date desc) as market_rank
  from public.market_daily_snapshots
),
compact_market as (
  select
    trade_date,
    jsonb_agg(
      jsonb_build_object(
        'market', market,
        'asOf', payload->'asOf',
        'topBuys', case when market_rank <= 20 then coalesce(payload->'topBuys', '[]'::jsonb) else '[]'::jsonb end,
        'topSells', case when market_rank <= 20 then coalesce(payload->'topSells', '[]'::jsonb) else '[]'::jsonb end,
        'sectors', case when market_rank <= 20 then coalesce(payload->'sectors', '[]'::jsonb) else '[]'::jsonb end,
        'unmatchedStocks', case when market_rank <= 20 then coalesce(payload->'unmatchedStocks', '[]'::jsonb) else '[]'::jsonb end,
        'pricedStockCodes', case when market_rank <= 20 then coalesce(payload->'pricedStockCodes', '[]'::jsonb) else '[]'::jsonb end
      )
      order by market
    ) as foreign_market_flows
  from ranked_market
  group by trade_date
)
select
  c.trade_date,
  c.overall,
  c.score,
  jsonb_strip_nulls(
    jsonb_build_object(
      'score', c.payload->'score',
      'overall', c.payload->'overall',
      'foreignCashNetShares', c.payload->'foreignCashNetShares',
      'otcForeignCashNetShares', c.payload->'otcForeignCashNetShares',
      'combinedForeignCashNetShares', c.payload->'combinedForeignCashNetShares',
      'futuresNetOi', c.payload->'futuresNetOi',
      'securitiesLendingSellBalance', c.payload->'securitiesLendingSellBalance',
      'marginShortBalance', c.payload->'marginShortBalance',
      'marketIndex', c.payload->'marketIndex',
      'foreignFlowBreadth',
        case when c.payload->'foreignFlowBreadth' is not null
          then jsonb_build_object('asOf', c.payload #> '{foreignFlowBreadth,asOf}')
          else null end,
      'foreignSectorFlows', coalesce(c.payload->'foreignSectorFlows', '[]'::jsonb),
      'foreignMarketFlows', coalesce(m.foreign_market_flows, '[]'::jsonb)
    )
  ) as payload
from ranked_core c
left join compact_market m using (trade_date);

revoke all on public.history_snapshots_compact from anon, authenticated;
grant select on public.history_snapshots_compact to service_role;
