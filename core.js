((global) => {
  const ROLE_PROFILES = {
    mage: {
      label: "法师",
      pressure: 0.5,
      participation: 0.14,
      survival: 0.13,
      durability: 0.08,
      efficiency: 0.15,
    },
    marksman: {
      label: "射手",
      pressure: 0.55,
      participation: 0.13,
      survival: 0.14,
      durability: 0.06,
      efficiency: 0.12,
    },
    fighter: {
      label: "战士",
      pressure: 0.45,
      participation: 0.14,
      survival: 0.15,
      durability: 0.16,
      efficiency: 0.1,
    },
    tank: {
      label: "坦克",
      pressure: 0.3,
      participation: 0.18,
      survival: 0.16,
      durability: 0.28,
      efficiency: 0.08,
    },
    assassin: {
      label: "刺客",
      pressure: 0.52,
      participation: 0.15,
      survival: 0.11,
      durability: 0.06,
      efficiency: 0.16,
    },
    support: {
      label: "辅助",
      pressure: 0.35,
      participation: 0.23,
      survival: 0.16,
      durability: 0.15,
      efficiency: 0.11,
    },
  };

  const ROLE_KEYS = new Set(Object.keys(ROLE_PROFILES));
  const DEFAULT_SETTINGS = Object.freeze({
    thirdFloorMultiplier: 2,
    teamTransfer: 10,
    roundUnit: 0.5,
  });

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function roundMoney(value, unit) {
    return Math.round(value / unit) * unit;
  }

  function roleKey(player) {
    if (ROLE_KEYS.has(player.role)) return player.role;
    const primary = player.championRoles?.[0];
    return ROLE_KEYS.has(primary) ? primary : "mage";
  }

  function roleLabel(player) {
    return ROLE_PROFILES[roleKey(player)].label;
  }

  function rankPercentiles(items, valueGetter) {
    const n = items.length;
    const result = new Map();
    if (!n) return result;
    if (n === 1) {
      result.set(items[0].id, 50);
      return result;
    }

    const sorted = [...items]
      .map((item) => ({ id: item.id, value: valueGetter(item) }))
      .sort((a, b) => b.value - a.value);
    const buckets = new Map();

    for (let index = 0; index < sorted.length; index += 1) {
      const entry = sorted[index];
      const key = String(entry.value);
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(index);
    }

    for (const positions of buckets.values()) {
      const average = positions.reduce((sum, value) => sum + value, 0) / positions.length;
      const percentile = 100 - (average / (n - 1)) * 100;
      for (const position of positions) {
        result.set(sorted[position].id, percentile);
      }
    }
    return result;
  }

  function analyzeMatch(match) {
    const groupPlayers = match.players.filter((player) => player.tracked);
    const durationMinutes = Math.max(match.durationSeconds / 60, 0.1);
    const trackedTeamId = match.trackedTeamId;
    const settlement = match.settlement?.config
      ? match.settlement
      : settleMatch(match, DEFAULT_SETTINGS);
    const winningRedPacketTeamId =
      settlement.status === "settled"
        ? settlement.transfer?.winningTeamId || null
        : null;
    const redPacketTeamByPlayerId = new Map();
    for (const team of settlement.teams || []) {
      for (const member of team.members || []) {
        redPacketTeamByPlayerId.set(member.player.id, team);
      }
    }
    const teamPlayers = match.players.filter((player) => player.teamId === trackedTeamId);
    const teamKills =
      match.teamKills ??
      teamPlayers.reduce((sum, player) => sum + player.kills, 0);
    const teamDamage =
      match.teamDamage ??
      teamPlayers.reduce((sum, player) => sum + player.damage, 0);
    const enriched = groupPlayers.map((player) => {
      const participation =
        teamKills > 0
          ? clamp((player.kills + player.assists) / teamKills, 0, 1.5)
          : 0;
      const durability =
        player.damageTaken / durationMinutes +
        player.healing * 0.4 +
        player.crowdControlTime * 120;

      return {
        ...player,
        roleKey: roleKey(player),
        roleLabel: roleLabel(player),
        dpm: player.damage / durationMinutes,
        kda:
          player.deaths === 0
            ? player.kills + player.assists
            : (player.kills + player.assists) / player.deaths,
        participation,
        damageShare: teamDamage > 0 ? player.damage / teamDamage : 0,
        deathsPer10: (player.deaths / durationMinutes) * 10,
        efficiency: player.damage / Math.max(player.goldEarned, 1),
        durability,
      };
    });

    const percentiles = {
      pressure: rankPercentiles(enriched, (player) => player.dpm),
      participation: rankPercentiles(
        enriched,
        (player) => player.participation
      ),
      survival: rankPercentiles(enriched, (player) => -player.deathsPer10),
      durability: rankPercentiles(enriched, (player) => player.durability),
      efficiency: rankPercentiles(enriched, (player) => player.efficiency),
    };

    const scored = enriched.map((player) => {
      const profile = ROLE_PROFILES[player.roleKey];
      const redPacketTeam = redPacketTeamByPlayerId.get(player.id) || null;
      const redPacketOutcome =
        !winningRedPacketTeamId || !redPacketTeam
          ? "neutral"
          : redPacketTeam.id === winningRedPacketTeamId
            ? "win"
            : "loss";
      const resultScore =
        redPacketOutcome === "win"
          ? 100
          : redPacketOutcome === "loss"
            ? 30
            : 50;
      const components = {
        pressure: percentiles.pressure.get(player.id) || 0,
        participation: percentiles.participation.get(player.id) || 0,
        survival: percentiles.survival.get(player.id) || 0,
        durability: percentiles.durability.get(player.id) || 0,
        efficiency: percentiles.efficiency.get(player.id) || 0,
      };
      const performance = Object.entries(components).reduce(
        (sum, [key, value]) => sum + value * profile[key],
        0
      );
      const score = performance * 0.9 + resultScore * 0.1;
      return {
        ...player,
        redPacketOutcome,
        redPacketWin: redPacketOutcome === "win",
        resultScore,
        components,
        performance,
        score,
      };
    });

    const byDamage = [...scored].sort((a, b) => b.damage - a.damage);
    const byScore = [...scored].sort((a, b) => b.score - a.score);
    const damageRank = new Map(byDamage.map((player, index) => [player.id, index + 1]));
    const scoreRank = new Map(byScore.map((player, index) => [player.id, index + 1]));

    return {
      matchId: match.id,
      redPacketStatus: settlement.status,
      resultScore: scored[0]?.resultScore ?? 50,
      players: scored.map((player) => ({
        ...player,
        damageRank: damageRank.get(player.id),
        scoreRank: scoreRank.get(player.id),
      })),
      winner: byScore[0] || null,
      damageKing: byDamage[0] || null,
    };
  }

  function settleMatch(matchOrPlayers, settings = DEFAULT_SETTINGS) {
    const match = Array.isArray(matchOrPlayers)
      ? { players: matchOrPlayers, floorOrder: [] }
      : matchOrPlayers;
    const players = (match.players || []).filter((player) => player.tracked);
    const config = {
      thirdFloorMultiplier:
        Number(settings.thirdFloorMultiplier) ||
        DEFAULT_SETTINGS.thirdFloorMultiplier,
      teamTransfer:
        Number(settings.teamTransfer) || DEFAULT_SETTINGS.teamTransfer,
      roundUnit: Math.max(0.01, Number(settings.roundUnit) || 0.5),
    };
    const transactions = [];
    const paidBy = new Map();
    const receivedBy = new Map();
    const netBy = new Map();

    for (const player of players) {
      paidBy.set(player.id, 0);
      receivedBy.set(player.id, 0);
      netBy.set(player.id, 0);
    }

    const floorOrder = Array.isArray(match.floorOrder) ? match.floorOrder : [];
    if (players.length !== 5 || floorOrder.length !== 5) {
      return {
        config,
        eligible: false,
        status: "ineligible",
        reason: "只有完整的五人楼层对局才参与红包结算",
        transactions,
        teams: [],
        transfer: null,
        paidBy: Object.fromEntries(paidBy),
        receivedBy: Object.fromEntries(receivedBy),
        netBy: Object.fromEntries(netBy),
        totalFlow: 0,
        latestAt: new Date().toISOString(),
      };
    }

    const byFloor = new Map(floorOrder.map((entry) => [Number(entry.floor), entry]));
    const playerById = new Map(players.map((player) => [player.id, player]));
    const buildTeam = (id, label, floors, multiplier = 1) => {
      const members = floors
        .map((floor) => byFloor.get(floor))
        .map((entry) => ({
          ...entry,
          player: playerById.get(entry.playerId),
        }))
        .filter((entry) => entry.player);
      const rawDamage = members.reduce(
        (sum, entry) => sum + (entry.player.damage || 0),
        0
      );
      return {
        id,
        label,
        floors,
        multiplier,
        members,
        rawDamage,
        effectiveDamage: rawDamage * multiplier,
        rank: null,
        net: 0,
      };
    };
    const teams = [
      buildTeam("duo-12", "1楼 + 2楼", [1, 2]),
      buildTeam("solo-3", "3楼单队", [3], config.thirdFloorMultiplier),
      buildTeam("duo-45", "4楼 + 5楼", [4, 5]),
    ];

    if (teams.some((team) => team.members.length !== team.floors.length)) {
      return {
        config,
        eligible: false,
        status: "ineligible",
        reason: "楼层与五人成员数据不完整",
        transactions,
        teams,
        transfer: null,
        paidBy: Object.fromEntries(paidBy),
        receivedBy: Object.fromEntries(receivedBy),
        netBy: Object.fromEntries(netBy),
        totalFlow: 0,
        latestAt: new Date().toISOString(),
      };
    }

    const ranked = [...teams].sort(
      (a, b) => b.effectiveDamage - a.effectiveDamage
    );
    ranked.forEach((team, index) => {
      team.rank = index + 1;
    });
    const highest = ranked[0];
    const lowest = ranked[ranked.length - 1];
    const highestTied = ranked.filter(
      (team) => team.effectiveDamage === highest.effectiveDamage
    ).length > 1;
    const lowestTied = ranked.filter(
      (team) => team.effectiveDamage === lowest.effectiveDamage
    ).length > 1;

    if (highestTied || lowestTied || highest.id === lowest.id) {
      return {
        config,
        eligible: true,
        status: "tie",
        reason: "最高或最低伤害并列，本局不结算",
        transactions,
        teams,
        transfer: null,
        paidBy: Object.fromEntries(paidBy),
        receivedBy: Object.fromEntries(receivedBy),
        netBy: Object.fromEntries(netBy),
        totalFlow: 0,
        latestAt: new Date().toISOString(),
      };
    }

    const losingShare =
      lowest.members.length === 1
        ? config.teamTransfer
        : config.teamTransfer / 2;
    const pairAmount =
      losingShare / Math.max(1, highest.members.length);
    const roundedPairAmount = Math.max(
      config.roundUnit,
      roundMoney(pairAmount, config.roundUnit)
    );

    for (const loser of lowest.members) {
      for (const winner of highest.members) {
        const amount = Number(roundedPairAmount.toFixed(2));
        transactions.push({
          fromId: loser.player.id,
          toId: winner.player.id,
          amount,
          fromTeamId: lowest.id,
          toTeamId: highest.id,
        });
        paidBy.set(loser.player.id, (paidBy.get(loser.player.id) || 0) + amount);
        receivedBy.set(winner.player.id, (receivedBy.get(winner.player.id) || 0) + amount);
        netBy.set(loser.player.id, (netBy.get(loser.player.id) || 0) - amount);
        netBy.set(winner.player.id, (netBy.get(winner.player.id) || 0) + amount);
      }
    }

    const actualTransfer = transactions.reduce(
      (sum, transaction) => sum + transaction.amount,
      0
    );

    return {
      config,
      eligible: true,
      status: "settled",
      reason: null,
      transactions,
      teams,
      transfer: {
        winningTeamId: highest.id,
        losingTeamId: lowest.id,
        middleTeamId: ranked[1].id,
        amount: Number(actualTransfer.toFixed(2)),
        configuredAmount: config.teamTransfer,
      },
      paidBy: Object.fromEntries(paidBy),
      receivedBy: Object.fromEntries(receivedBy),
      netBy: Object.fromEntries(netBy),
      totalFlow: actualTransfer,
      latestAt: new Date().toISOString(),
    };
  }

  function aggregatePlayer(matches, playerId, analysisByMatch) {
    const entries = [];
    let receipts = 0;
    let payments = 0;

    for (const match of matches) {
      const settlement = match.settlement;
      receipts += settlement?.receivedBy?.[playerId] || 0;
      payments += settlement?.paidBy?.[playerId] || 0;
      const analysis = analysisByMatch.get(match.id);
      const player = analysis?.players.find((entry) => entry.id === playerId);
      if (!player) continue;
      entries.push({ match, player });
    }

    entries.sort((a, b) => b.match.gameCreation - a.match.gameCreation);
    if (!entries.length) {
      return {
        games: 0,
        rating: 0,
        rawScore: 0,
        confidence: 0,
        wins: 0,
        decidedGames: 0,
        receipts,
        payments,
        net: receipts - payments,
        avgDamage: 0,
        avgDpm: 0,
        winRate: 0,
        consistency: 0,
        form: 0,
        entries: [],
      };
    }

    const decidedEntries = entries.filter(
      (entry) => entry.player.redPacketOutcome !== "neutral"
    );
    const wins = decidedEntries.filter(
      (entry) => entry.player.redPacketOutcome === "win"
    ).length;
    let weightedScore = 0;
    let weightTotal = 0;
    entries.forEach((entry, index) => {
      const weight = Math.pow(0.92, index);
      weightedScore += entry.player.score * weight;
      weightTotal += weight;
    });
    const rawScore = weightedScore / weightTotal;
    const reliability = 0.78 + 0.22 * (entries.length / (entries.length + 5));
    const rating = clamp(50 + (rawScore - 50) * reliability, 0, 100);
    const scores = entries.map((entry) => entry.player.score);
    const mean = scores.reduce((sum, value) => sum + value, 0) / scores.length;
    const variance =
      scores.reduce((sum, value) => sum + Math.pow(value - mean, 2), 0) /
      scores.length;
    const recent = entries.slice(0, 3);
    const previous = entries.slice(3, 6);
    const recentAverage =
      recent.length > 0
        ? recent.reduce((sum, entry) => sum + entry.player.score, 0) /
          recent.length
        : mean;
    const previousAverage =
      previous.length > 0
        ? previous.reduce((sum, entry) => sum + entry.player.score, 0) /
          previous.length
        : mean;

    return {
      games: entries.length,
      rating,
      rawScore,
      confidence: entries.length / (entries.length + 5),
      wins,
      decidedGames: decidedEntries.length,
      receipts,
      payments,
      net: receipts - payments,
      avgDamage:
        entries.reduce((sum, entry) => sum + entry.player.damage, 0) /
        entries.length,
      avgDpm:
        entries.reduce((sum, entry) => sum + entry.player.dpm, 0) /
        entries.length,
      winRate: decidedEntries.length ? wins / decidedEntries.length : 0,
      consistency: clamp(100 - Math.sqrt(variance) * 1.9, 0, 100),
      form: recentAverage - previousAverage,
      entries,
    };
  }

  function buildPlayerStats(players, matches) {
    const analysisByMatch = new Map(
      matches.map((match) => [match.id, analyzeMatch(match)])
    );
    return players
      .map((player) => ({
        ...player,
        stats: aggregatePlayer(matches, player.id, analysisByMatch),
      }))
      .sort((a, b) => b.stats.rating - a.stats.rating);
  }

  global.HexCore = {
    DEFAULT_SETTINGS,
    ROLE_PROFILES,
    analyzeMatch,
    settleMatch,
    aggregatePlayer,
    buildPlayerStats,
    clamp,
    roleKey,
    roleLabel,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = global.HexCore;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
