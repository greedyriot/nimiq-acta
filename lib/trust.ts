import { getSql } from "./db";

export async function computeAndUpdateTrustScore(address: string): Promise<number> {
  const sql = getSql();
  if (!sql) return 0;

  const cleanAddr = address.replace(/\s+/g, "").toUpperCase();

  try {
    const [actStats, listingStats, communityStats] = await Promise.all([
      sql`
        SELECT 
          COUNT(*) as total_acts,
          SUM(CASE WHEN settled_at IS NOT NULL OR type IN ('bounty_created','creator','checkin','milestone','referral','settle') THEN 1 ELSE 0 END) as settled_acts,
          SUM(COALESCE(amount_nim, 0)) as total_volume_nim,
          MIN(created_at) as first_act_time,
          COUNT(DISTINCT oracle) as distinct_oracles
        FROM acts 
        WHERE REPLACE(UPPER(actor_address), ' ', '') = ${cleanAddr}
      `,
      sql`
        SELECT 
          COUNT(*) as total_listings,
          SUM(COALESCE(collateral_nim, 0)) as listing_volume,
          MIN(created_at) as first_listing_time
        FROM listings
        WHERE REPLACE(UPPER(owner), ' ', '') = ${cleanAddr}
      `,
      sql`
        SELECT COUNT(DISTINCT e.id) as community_acts
        FROM escrows e
        JOIN listings l ON e.listing_id = l.id
        WHERE REPLACE(UPPER(l.owner), ' ', '') = ${cleanAddr} AND e.state IN ('released', 'locked')
      `,
    ]);

    const stats = (actStats[0] || {}) as any;
    const lstats = (listingStats[0] || {}) as any;
    const cstats = (communityStats[0] || {}) as any;

    const totalActs = Number(stats.total_acts || 0) + Number(lstats.total_listings || 0);
    const settledActs = Number(stats.settled_acts || 0) + Number(lstats.total_listings || 0);
    const volumeNim = Number(stats.total_volume_nim || 0) + Number(lstats.listing_volume || 0);
    const distinctOracles = Number(stats.distinct_oracles || 0) + (Number(lstats.total_listings || 0) > 0 ? 1 : 0);
    
    const actTime = stats.first_act_time ? Number(stats.first_act_time) : Date.now();
    const listTime = lstats.first_listing_time ? Number(lstats.first_listing_time) : Date.now();
    const firstActTime = Math.min(actTime, listTime);

    if (totalActs === 0 && volumeNim === 0) {
      return 0;
    }

    // 1. Completion Rate (up to 35 pts) - rewards completed & active deeds without penalizing open offers
    const completionRatio = totalActs > 0 ? settledActs / totalActs : 0;
    const completionPoints = Math.min(35, Math.max(completionRatio * 35, Math.min(35, settledActs * 7)));

    // 2. Volume Weight (up to 25 pts)
    const volumePoints = Math.min(25, (Math.log10(volumeNim + 1) / 5) * 25);

    // 3. Account Tenure (up to 20 pts)
    const daysSinceFirstAct = Math.max(0, (Date.now() - firstActTime) / (1000 * 60 * 60 * 24));
    const tenurePoints = Math.min(20, Math.max(daysSinceFirstAct > 0 ? 5 : 0, (daysSinceFirstAct / 90) * 20));

    // 4. Oracle Diversity (up to 10 pts)
    const diversityPoints = Math.min(10, (distinctOracles / 5) * 10);

    // 5. Sponsored Community Deeds (up to 10 pts)
    const communityActs = Number(cstats.community_acts || 0) + Number(lstats.total_listings || 0);
    const communityPoints = Math.min(10, (communityActs / 10) * 10);

    const finalScore = Math.max(
      0,
      Math.min(
        100,
        Math.round(completionPoints + volumePoints + tenurePoints + diversityPoints + communityPoints)
      )
    );

    // Upsert user record
    await sql`
      INSERT INTO users (address, trust_score, total_volume_nim, items_completed, joined_at)
      VALUES (${address}, ${finalScore}, ${volumeNim}, ${settledActs}, ${firstActTime})
      ON CONFLICT (address) DO UPDATE SET
        trust_score = EXCLUDED.trust_score,
        total_volume_nim = EXCLUDED.total_volume_nim,
        items_completed = EXCLUDED.items_completed
    `;

    return finalScore;
  } catch (e) {
    console.error("Failed to compute trust score:", e);
    return 0;
  }
}
