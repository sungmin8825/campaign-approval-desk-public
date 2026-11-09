# W02 기준선 재계산 — 원본은 읽기만 한다.
# 사용법: python3 analysis/w02_baseline.py [원본데이터 폴더]

import csv, sys, collections, datetime as dt
root=sys.argv[1] if len(sys.argv)>1 else "01_참가자_배포용/04_원본데이터"
def rd(p): return list(csv.DictReader(open(root+'/'+p,encoding='utf-8'),delimiter='|'))
# covenant window
cd=rd('02_masil/financials/fin_cash_daily_ms.csv'); bal=int(cd[-1]['closing_balance'])
ev=collections.Counter()
for r in rd('02_masil/financials/fin_ar_aging_ms.csv'): ev[r['due_date']]+=int(r['outstanding_krw'])
for r in rd('02_masil/financials/fin_ap_aging_ms.csv'):
    if r['po_id']=='NONE': ev[r['payment_due_date']]-=int(r['amount_krw'])
for r in rd('02_masil/inventory/sc_purchase_orders_ms.csv'): ev[r['payment_due_date']]-=int(r['amount_krw'])
below=[]; d=dt.date(2026,7,1)
while d<=dt.date(2026,9,30):
    bal+=ev.get(d.isoformat(),0)
    if d.weekday()<5 and bal<3_000_000_000: below.append((d,bal))
    d+=dt.timedelta(days=1)
print('below-30억 business days:', len(below), 'first', below[0] if below else None, 'last', below[-1] if below else None, 'min', min(below,key=lambda x:x[1]) if below else None)
bd={x[0].isoformat() for x in below}
# plans routing
pl=rd('02_masil/marketing/mkt_budget_plan_ms.csv'); tot=sum(int(r['requested_budget_krw']) for r in pl)
print('plan total', tot, 'n', len(pl))
camp={r['campaign_id']:r for r in rd('02_masil/master/m_campaign_ms.csv')}
c=collections.Counter()
for r in pl:
    amt=int(r['requested_budget_krw']); inwin=r['settlement_date'] in bd
    route='CEO(covenant)' if inwin else ('Masil대표+그룹보고' if amt>10_000_000 or tot>100_000_000 else '마케팅팀')
    c[(r['contract_deadline'], route)]+=1
print('routing by deadline:', sorted(c.items()))
dl=collections.Counter()
for r in pl: dl[r['contract_deadline']]+=int(r['requested_budget_krw'])
print('amount by deadline', {k:(v, round(v/tot*100,1)) for k,v in dl.items()})
# real contribution by influencer
cost={(r['sku_id'],r['channel_id']):r for r in rd('02_masil/marketing/mkt_cost_master_ms.csv')}
orders=rd('02_masil/marketing/mkt_orders_ms.csv'); ret=collections.defaultdict(int)
for r in rd('02_masil/marketing/mkt_returns_ms.csv'): ret[r['order_id']]+=int(r['refund_amount_krw'])
retn={r['order_id'] for r in rd('02_masil/marketing/mkt_returns_ms.csv')}
gmv=collections.Counter(); cp=collections.Counter(); miss=0
for o in orders:
    inf=camp[o['campaign_id']]['influencer_id']; g=int(o['gmv_krw']); k=(o['sku_id'],o['channel_id'])
    if k not in cost: miss+=1; continue
    cm=cost[k]; refund=ret.get(o['order_id'],0)
    net=g-refund
    val=net-int(cm['product_cost_krw'])-g*float(cm['channel_fee_pct'])/100-int(cm['shipping_cost_krw'])-(int(cm['return_logistics_cost_krw']) if o['order_id'] in retn else 0)
    gmv[inf]+=g; cp[inf]+=val
spend=collections.Counter()
for r in rd('02_masil/marketing/mkt_ad_spend_ms.csv'): spend[camp[r['campaign_id']]['influencer_id']]+=int(r['ad_cost_krw'])
ts=sum(spend.values()); req=collections.Counter()
for r in pl: req[camp[r['campaign_id']]['influencer_id']]+=int(r['requested_budget_krw'])
print('missing cost rows', miss)
print('inf | spend share | plan share | nominal ROAS | real ROAS (COGS 1/order 가정, 쿠폰은 GMV에 이미 반영)')
for inf in sorted(spend, key=lambda x:-spend[x]):
    print(inf, round(spend[inf]/ts*100,1), round(req[inf]/tot*100,1), round(gmv[inf]/spend[inf],2), round((cp[inf]-spend[inf])/spend[inf],2))
