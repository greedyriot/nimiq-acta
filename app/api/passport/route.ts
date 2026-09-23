import { NextResponse } from "next/server";
import { getSql, hasDb } from "@/lib/db";
import { getSessionAddress } from "@/lib/session";

export const dynamic = "force-dynamic";

const ZERO_BREAKDOWN = {
  completion: 0,
  volume: 0,
  tenure: 0,
  diversity: 0,
  community: 0,
  total: 0,
};

export async function GET(req: Request) {
  const url = new URL(req.url);
  const address = (await getSessionAddress()) || url.searchParams.get("address");

  if (!address) {
    return NextResponse.json({
      breakdown: ZERO_BREAKDOWN,
      stamps: [],
      acts: [],
      streak: [],
      milestones: [],
    });
  }

  const cleanAddr = address.replace(/\s+/g, "").toUpperCase();

  if (!hasDb()) {
    const { getMemStore } = await import("@/lib/db");
    const { memActs, memEscrows, memListings } = getMemStore();
    const myActs = memActs.filter(a => a.actorAddress.replace(/\s+/g, "").toUpperCase() === cleanAddr);
    const myListings = memListings.filter(l => l.owner.replace(/\s+/g, "").toUpperCase() === cleanAddr);
    const myCommunity = memEscrows.filter(e => {
      const listing = memListings.find(l => l.id === e.listingId);
      return listing?.owner.replace(/\s+/g, "").toUpperCase() === cleanAddr && e.state === 'released';
    });

    const totalActs = myActs.length;
    const settledActs = myActs.filter(a => a.settledAt != null || ["bounty_created", "creator", "checkin", "milestone", "referral", "settle"].includes(a.type)).length;
    const volumeNim = myActs.reduce((s, a) => s + (a.amountNIM || 0), 0) + myListings.reduce((s, l) => s + (l.collateralNIM || 0), 0);
    const distinctOracles = new Set(myActs.map(a => a.oracle)).size;
    const actTimes = [
      ...myActs.map(a => a.createdAt),
      ...myListings.map(l => l.createdAt),
    ];
    const firstActTime = actTimes.length > 0 ? Math.min(...actTimes) : Date.now();

    let breakdown = { ...ZERO_BREAKDOWN };
    if (totalActs > 0 || myListings.length > 0) {
      const completionRatio = totalActs > 0 ? settledActs / totalActs : 1;
      const completionPoints = Math.min(35, Math.max(completionRatio * 35, settledActs * 7));
      const volumeLog = Math.log10(volumeNim + 1);
      const volumePoints = Math.min(25, (volumeLog / 4) * 25);
      const daysSinceFirstAct = (Date.now() - firstActTime) / (1000 * 60 * 60 * 24);
      const tenurePoints = Math.min(20, Math.max(5, (daysSinceFirstAct / 30) * 20));
      const diversityPoints = Math.min(10, (distinctOracles / 3) * 10);
      const communityPoints = Math.min(10, (myCommunity.length / 5) * 10);

      breakdown = {
        completion: Math.round(completionPoints),
        volume: Math.round(volumePoints),
        tenure: Math.round(tenurePoints),
        diversity: Math.round(diversityPoints),
        community: Math.round(communityPoints),
        total: Math.max(0, Math.min(100, Math.round(completionPoints + volumePoints + tenurePoints + diversityPoints + communityPoints))),
      };
    }

    const stamps = myActs.slice(0, 12).map(a => ({
      id: a.id,
      type: a.type,
      oracle: a.oracle,
      created_at: a.createdAt,
      amount_nim: a.amountNIM,
      txHash: a.txHashOut || a.txHashIn || null,
    }));

    const milestones = myActs.filter(a => a.type === 'milestone').map(a => ({
      m_id: a.proofJson?.milestone_id || "milestone",
      created_at: a.createdAt,
    }));

    return NextResponse.json({
      breakdown,
      stamps,
      acts: stamps,
      streak: [],
      milestones,
    });
  }

  const sql = getSql()!;
  try {
    const [actStats, listingStats, communityStats] = await Promise.all([
      sql`
        SELECT 
          COUNT(*) as total_acts,
          SUM(CASE WHEN settled_at IS NOT NULL OR type IN ('bounty_created','creator','checkin','milestone','referral','settle') THEN 1 ELSE 0 END) as settled_acts,
          SUM(CASE WHEN amount_nim > 0 THEN amount_nim ELSE 0 END) as total_volume_nim,
          MIN(created_at) as first_act_time,
          COUNT(DISTINCT oracle) as distinct_oracles
        FROM acts 
        WHERE REPLACE(UPPER(actor_address), ' ', '') = ${cleanAddr}
      `,
      sql`
        SELECT 
          COALESCE(SUM(collateral_nim), 0) as listing_volume,
          MIN(created_at) as first_listing_time
        FROM listings
        WHERE REPLACE(UPPER(owner), ' ', '') = ${cleanAddr}
      `,
      sql`
        SELECT COUNT(DISTINCT e.id) as community_acts
        FROM escrows e
        JOIN listings l ON e.listing_id = l.id
        WHERE REPLACE(UPPER(l.owner), ' ', '') = ${cleanAddr} AND e.state = 'released'
      `,
    ]);

    let breakdown = { ...ZERO_BREAKDOWN };
    const stats = actStats[0];
    const totalActs = Number(stats?.total_acts || 0);
    const settledActs = Number(stats?.settled_acts || 0);
    const actVolumeNim = Number(stats?.total_volume_nim || 0);
    const listingVolumeNim = Number(listingStats[0]?.listing_volume || 0);
    const totalVolumeNim = actVolumeNim + listingVolumeNim;
    const distinctOracles = Number(stats?.distinct_oracles || 0);

    const firstActTime = stats?.first_act_time ? Number(stats.first_act_time) : Date.now();
    const firstListingTime = listingStats[0]?.first_listing_time ? Number(listingStats[0].first_listing_time) : Date.now();
    const earliestTime = Math.min(firstActTime, firstListingTime);

    if (totalActs > 0 || listingVolumeNim > 0) {
      const completionRatio = totalActs > 0 ? settledActs / totalActs : 1;
      const completionPoints = Math.min(35, Math.max(completionRatio * 35, settledActs * 7));
      const volumeLog = Math.log10(totalVolumeNim + 1);
      const volumePoints = Math.min(25, (volumeLog / 4) * 25);
      const daysSinceFirst = (Date.now() - earliestTime) / (1000 * 60 * 60 * 24);
      const tenurePoints = Math.min(20, Math.max(5, (daysSinceFirst / 30) * 20));
      const diversityPoints = Math.min(10, (distinctOracles / 3) * 10);
      const communityActs = Number(communityStats[0]?.community_acts || 0);
      const communityPoints = Math.min(10, (communityActs / 5) * 10);

      breakdown = {
        completion: Math.round(completionPoints),
        volume: Math.round(volumePoints),
        tenure: Math.round(tenurePoints),
        diversity: Math.round(diversityPoints),
        community: Math.round(communityPoints),
        total: Math.max(0, Math.min(100, Math.round(completionPoints + volumePoints + tenurePoints + diversityPoints + communityPoints))),
      };
    }

    const [stampsRes, streakRes, milestonesRes] = await Promise.all([
      sql`
        SELECT id, type, oracle, created_at, amount_nim, tx_hash_out, tx_hash_in
        FROM acts 
        WHERE REPLACE(UPPER(actor_address), ' ', '') = ${cleanAddr}
        ORDER BY created_at DESC LIMIT 12
      `,
      sql`
        SELECT COUNT(*) as count, date_trunc('day', to_timestamp(created_at / 1000)) as day 
        FROM acts 
        WHERE REPLACE(UPPER(actor_address), ' ', '') = ${cleanAddr} AND created_at > (extract(epoch from now()) * 1000 - 604800000)
        GROUP BY day ORDER BY day DESC
      `,
      sql`
        SELECT proof_json->>'milestone_id' as m_id, created_at
        FROM acts 
        WHERE REPLACE(UPPER(actor_address), ' ', '') = ${cleanAddr} AND type = 'milestone'
        ORDER BY created_at DESC
      `,
    ]);

    const formattedStamps = stampsRes.map((r: any) => ({
      id: r.id,
      type: r.type,
      oracle: r.oracle,
      created_at: Number(r.created_at),
      amount_nim: Number(r.amount_nim),
      txHash: r.tx_hash_out || r.tx_hash_in || null,
    }));

    return NextResponse.json({
      breakdown,
      stamps: formattedStamps,
      acts: formattedStamps,
      streak: streakRes,
      milestones: milestonesRes,
    });
  } catch (e) {
    console.error("Error in /api/passport:", e);
    return NextResponse.json({
      breakdown: ZERO_BREAKDOWN,
      stamps: [],
      acts: [],
      streak: [],
      milestones: [],
    });
  }
}
