// 인플루언서·캠페인 성과 — A05 §5 공헌이익(R11). 마케팅 거래는 표본이라 비중·순위·방향으로만 쓴다(R10).
// [가정] 주문당 원가·배송비 1회, 반품 행마다 환불·반품물류 1회, 환불 시 원가·수수료 회수 없음.

function blank(extra = {}) {
  return { spend: 0, gmv: 0, refund: 0, cogs: 0, fee: 0, shipping: 0, returnLogistics: 0, extraCost: 0, coupons: 0, stacked: 0, orders: 0, ...extra };
}

function finish(s) {
  const contribution = s.gmv - s.refund - s.cogs - s.fee - s.shipping - s.returnLogistics - s.extraCost;
  s.contribution = Math.round(contribution);
  s.profitAfterSpend = Math.round(contribution - s.spend);
  s.nominalRoas = s.spend > 0 ? s.gmv / s.spend : null;
  s.realRoas = s.spend > 0 ? (contribution - s.spend) / s.spend : null;
  s.stackedShare = s.coupons > 0 ? s.stacked / s.coupons : 0;
  s.returnRate = s.gmv > 0 ? s.refund / s.gmv : 0;
  return s;
}

function rank(map, key, desc = true) {
  const ids = Object.keys(map).sort((a, b) => (desc ? map[b][key] - map[a][key] : map[a][key] - map[b][key]));
  ids.forEach((id, i) => { map[id][`rank${key[0].toUpperCase()}${key.slice(1)}`] = i + 1; });
  return ids;
}

function computePerformance(raw, { costFeeBase = 'gmv', adjustments = [] } = {}) {
  const campInf = new Map(raw.campaigns.map((c) => [c.campaign_id, c.influencer_id]));
  const campCountry = new Map(raw.campaigns.map((c) => [c.campaign_id, c.country]));
  const cost = new Map(raw.costMaster.map((c) => [`${c.sku_id}|${c.channel_id}`, c]));
  const orderById = new Map(raw.orders.map((o) => [o.order_id, o]));
  const refundByOrder = new Map();
  for (const r of raw.returns) refundByOrder.set(r.order_id, (refundByOrder.get(r.order_id) || 0) + r.refund_amount_krw);

  const shipDelta = (campaignId) => adjustments
    .filter((a) => a.country && a.country === campCountry.get(campaignId))
    .reduce((s, a) => s + (a.shippingPctDelta || 0), 0);

  const byCampaign = {};
  for (const c of raw.campaigns) byCampaign[c.campaign_id] = blank({ influencerId: c.influencer_id, name: c.campaign_name, country: c.country });

  for (const o of raw.orders) {
    const s = byCampaign[o.campaign_id];
    const c = cost.get(`${o.sku_id}|${o.channel_id}`);
    const feeBase = costFeeBase === 'net' ? o.gmv_krw - (refundByOrder.get(o.order_id) || 0) : o.gmv_krw;
    s.gmv += o.gmv_krw;
    s.cogs += c.product_cost_krw;
    s.fee += (feeBase * c.channel_fee_pct) / 100;
    s.shipping += c.shipping_cost_krw * (1 + shipDelta(o.campaign_id) / 100);
    s.orders += 1;
  }
  for (const r of raw.returns) {
    const o = orderById.get(r.order_id);
    const s = byCampaign[o.campaign_id];
    const c = cost.get(`${o.sku_id}|${o.channel_id}`);
    s.refund += r.refund_amount_krw;
    s.returnLogistics += c.return_logistics_cost_krw;
  }
  for (const cp of raw.coupons) {
    const o = orderById.get(cp.order_id);
    const s = byCampaign[o.campaign_id];
    s.coupons += 1;
    if (cp.stacked_flag === 'True') s.stacked += 1;
  }
  for (const a of raw.adSpend) byCampaign[a.campaign_id].spend += a.ad_cost_krw;
  for (const a of adjustments) if (a.campaignId && byCampaign[a.campaignId]) byCampaign[a.campaignId].extraCost += a.extraCostKrw || 0;

  const byInfluencer = {};
  for (const inf of raw.influencers) byInfluencer[inf.influencer_id] = blank({ name: inf.influencer_name, country: inf.primary_country });
  for (const [cid, s] of Object.entries(byCampaign)) {
    const t = byInfluencer[campInf.get(cid)];
    for (const k of ['spend', 'gmv', 'refund', 'cogs', 'fee', 'shipping', 'returnLogistics', 'extraCost', 'coupons', 'stacked', 'orders']) t[k] += s[k];
  }
  Object.values(byCampaign).forEach(finish);
  Object.values(byInfluencer).forEach(finish);

  const totalSpend = Object.values(byInfluencer).reduce((s, x) => s + x.spend, 0);
  for (const x of Object.values(byInfluencer)) x.spendShare = totalSpend > 0 ? x.spend / totalSpend : 0;
  rank(byInfluencer, 'spend');
  rank(byInfluencer, 'profitAfterSpend');
  rank(byInfluencer, 'realRoas');
  for (const x of Object.values(byInfluencer)) {
    x.rankProfit = x.rankProfitAfterSpend;
    x.rankRoas = x.rankRealRoas;
  }

  // 배분 역전: 광고비 상위 3명 중 공헌이익 하위 3명에 드는 인플루언서(회의록 요구)
  const n = Object.keys(byInfluencer).length;
  const inversion = Object.keys(byInfluencer).filter((id) => byInfluencer[id].rankSpend <= 3 && byInfluencer[id].rankProfit > n - 3);

  return { byInfluencer, byCampaign, totalSpend, inversion, costFeeBase };
}

module.exports = { computePerformance };
