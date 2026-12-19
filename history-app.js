(() => {
  // Isolated historical backfill dashboard. Uses its own browser storage.
  const Core = window.HexCore;
  const RAW = window.LCU_DATA;
  const AUGMENT_LIST = window.AUGMENT_DATA?.augments || [];
  const HERO_RANKING_DATA = window.HEXDATA_HERO_RANKINGS || {};
  const HERO_RANKING_ROWS = Array.isArray(HERO_RANKING_DATA.rankings)
    ? HERO_RANKING_DATA.rankings
    : [];
  const HERO_RANKING_BY_NAME = new Map(
    HERO_RANKING_ROWS.map((row) => [
      String(row.hero || "").trim(),
      row,
    ])
  );
  const HERO_RANKING_COUNT =
    Number(HERO_RANKING_DATA.count) || HERO_RANKING_ROWS.length;
  const AUGMENT_BY_ID = new Map(
    AUGMENT_LIST.map((augment) => [Number(augment.id), augment])
  );
  const BOMB_NAME_IDS = new Set([
    "ARAM_DiveBomber",
    "ARAM_ClownCollege",
    "FishBait",
  ]);
  const BOMB_AUGMENTS = AUGMENT_LIST.filter((augment) =>
    BOMB_NAME_IDS.has(augment.nameId)
  );
  const BOMB_AUGMENT_IDS = new Set(BOMB_AUGMENTS.map((augment) => augment.id));
  const STORAGE_KEY = "hex-aram-ledger-history:v1";
  const THEME_KEY = "hex-aram-ledger-history-theme";
  const PLAYER_COLORS = ["#5ed6a7", "#77b7f0", "#f0c665", "#ff8a72", "#bf9cf4", "#66d9d5"];
  const VIEW_META = {
    overview: ["战局总览", "总览"],
    matches: ["对局记录", "对局"],
    ledger: ["红包流水", "流水"],
    daily: ["每日收支", "每日"],
    fun: ["海克斯趣味数据", "趣味"],
    scoring: ["评分标准", "评分"],
    players: ["成员档案", "成员"],
    settings: ["设置与数据", "设置"],
  };

  const ui = {
    view: "overview",
    matchSearch: "",
    matchPlayer: "all",
    ledgerPlayer: "all",
    dailyDate: "",
    augmentRarity: "all",
    luckExpandedPlayer: "",
    voidExpandedPlayer: "",
  };

  let state = loadState();
  let toastTimer = 0;

  const els = {
    viewRoot: document.getElementById("view-root"),
    modalRoot: document.getElementById("modal-root"),
    fileInput: document.getElementById("file-input"),
    toast: document.getElementById("toast"),
    pageTitle: document.getElementById("page-title"),
    navMatchCount: document.getElementById("nav-match-count"),
    accountName: document.getElementById("account-name"),
    accountTag: document.getElementById("account-tag"),
    accountAvatar: document.getElementById("account-avatar"),
    syncLabel: document.getElementById("sidebar-sync-label"),
    themeToggle: document.getElementById("theme-toggle"),
  };

  function createInitialState() {
    const settings = { ...Core.DEFAULT_SETTINGS };
    const account = RAW?.source?.account || {};
    const players = (RAW?.group || []).map((player, index) => ({
      ...player,
      color: PLAYER_COLORS[index % PLAYER_COLORS.length],
    }));
    const matches = (RAW?.matches || []).map((match) => ({
      ...match,
      settlement: Core.settleSoloMatch(match, settings),
    }));

    return {
      version: 3,
      account,
      source: RAW?.source || {},
      players,
      matches,
      settings,
      lastSyncedAt: RAW?.source?.scrapedAt || new Date().toISOString(),
    };
  }

  function loadState() {
    const initial = createInitialState();
    let saved = null;
    try {
      saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    } catch {
      saved = null;
    }
    if (!saved || !Array.isArray(saved.matches) || !Array.isArray(saved.players)) {
      return initial;
    }

    const settings = { ...Core.DEFAULT_SETTINGS, ...(saved.settings || {}) };
    const playerById = new Map(saved.players.map((player) => [player.id, player]));
    initial.players.forEach((player, index) => {
      const existing = playerById.get(player.id);
      playerById.set(player.id, {
        ...player,
        ...existing,
        color: existing?.color || player.color || PLAYER_COLORS[index % PLAYER_COLORS.length],
      });
    });

    const existingIds = new Set(saved.matches.map((match) => String(match.id)));
    const mergedMatches = saved.matches.map((match) => ({
      ...match,
      settlement: Core.settleSoloMatch(match, settings),
    }));

    for (const rawMatch of initial.matches) {
      if (existingIds.has(String(rawMatch.id))) continue;
      mergedMatches.push({
        ...rawMatch,
        settlement: Core.settleSoloMatch(rawMatch, settings),
      });
    }

    return {
      ...initial,
      ...saved,
      account: { ...initial.account, ...(saved.account || {}) },
      source: initial.source,
      players: [...playerById.values()],
      matches: mergedMatches.sort((a, b) => b.gameCreation - a.gameCreation),
      settings,
      lastSyncedAt: initial.lastSyncedAt,
    };
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      showToast("本地存储不可用，本次修改只在当前页面生效");
    }
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function icon(name, className = "") {
    return `<svg class="icon ${className}" aria-hidden="true"><use href="#icon-${name}"></use></svg>`;
  }

  function formatInt(value) {
    return new Intl.NumberFormat("zh-CN", {
      maximumFractionDigits: 0,
    }).format(Number(value) || 0);
  }

  function formatMoney(value, signed = false) {
    const number = Number(value) || 0;
    const prefix = signed && number > 0 ? "+" : number < 0 ? "-" : "";
    return `${prefix}¥${Math.abs(number).toFixed(2)}`;
  }

  function formatPercent(value, digits = 0) {
    return `${((Number(value) || 0) * 100).toFixed(digits)}%`;
  }

  function formatSigned(value, digits = 1) {
    const number = Number(value) || 0;
    const threshold = 0.5 * 10 ** -digits;
    if (Math.abs(number) < threshold) return (0).toFixed(digits);
    return `${number > 0 ? "+" : ""}${number.toFixed(digits)}`;
  }

  function formatDuration(seconds) {
    const minutes = Math.floor((Number(seconds) || 0) / 60);
    const remainder = Math.round((Number(seconds) || 0) % 60);
    return `${minutes}:${String(remainder).padStart(2, "0")}`;
  }

  function formatDate(value, compact = false) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "未知时间";
    if (compact) {
      return new Intl.DateTimeFormat("zh-CN", {
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).format(date);
    }
    return new Intl.DateTimeFormat("zh-CN", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(date);
  }

  function localDateKey(value) {
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return [
      date.getFullYear(),
      String(date.getMonth() + 1).padStart(2, "0"),
      String(date.getDate()).padStart(2, "0"),
    ].join("-");
  }

  function dateFromKey(key) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ""));
    if (!match) return null;
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  }

  function shiftDateKey(key, offset) {
    const date = dateFromKey(key) || new Date();
    date.setDate(date.getDate() + offset);
    return localDateKey(date);
  }

  function formatDateKeyLabel(key, withWeekday = false) {
    const date = dateFromKey(key);
    if (!date) return "未知日期";
    return new Intl.DateTimeFormat("zh-CN", {
      year: withWeekday ? "numeric" : undefined,
      month: "long",
      day: "numeric",
      weekday: withWeekday ? "short" : undefined,
    }).format(date);
  }

  function dailySettlementGroups() {
    const groups = new Map();
    for (const match of state.matches) {
      if (match.settlement?.status !== "settled") continue;
      const key = localDateKey(match.gameCreation);
      if (!key) continue;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(match);
    }
    for (const matches of groups.values()) {
      matches.sort((a, b) => b.gameCreation - a.gameCreation);
    }
    return groups;
  }

  function initials(name) {
    const value = String(name || "?").trim();
    if (/^[\u3400-\u9fff]/.test(value)) return value.slice(0, 1);
    return value.slice(0, 2).toUpperCase();
  }

  function makeId(prefix = "local") {
    const random =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    return `${prefix}-${random}`;
  }

  function playerById(id) {
    return state.players.find((player) => player.id === id);
  }

  function trackedPlayers(match) {
    return match.players.filter((player) => player.tracked);
  }

  function groupPlayerStats() {
    const ratedMatches = state.matches.filter(
      (match) => trackedPlayers(match).length === 5
    );
    return Core.buildPlayerStats(state.players, ratedMatches);
  }

  function analysisMap() {
    return new Map(
      state.matches.map((match) => [match.id, Core.analyzeMatch(match)])
    );
  }

  function getTier(rating) {
    if (rating >= 80) return { label: "S", tone: "gold" };
    if (rating >= 70) return { label: "A", tone: "gold" };
    if (rating >= 60) return { label: "B+", tone: "good" };
    if (rating >= 50) return { label: "B", tone: "blue" };
    if (rating >= 40) return { label: "C+", tone: "" };
    return { label: "C", tone: "" };
  }

  function avatarMarkup(player, extraClass = "") {
    return `<span class="player-avatar ${extraClass}" style="color:${escapeHtml(
      player?.color || "#c4ccc6"
    )}">${escapeHtml(initials(player?.gameName || player?.name))}</span>`;
  }

  function playerCell(player, subtitle = "") {
    return `<div class="player-cell">
      ${avatarMarkup(player)}
      <div class="player-cell-text">
        <strong>${escapeHtml(player?.gameName || "未知玩家")}</strong>
        <span>${escapeHtml(subtitle || (player?.tagLine ? `#${player.tagLine}` : "本地成员"))}</span>
      </div>
    </div>`;
  }

  function championMarkup(player, large = false) {
    const source = player.championPortrait
      ? `<img class="champion-icon${large ? " large" : ""}" src="${escapeHtml(
          player.championPortrait
        )}" alt="" loading="lazy" />`
      : `<span class="champion-placeholder">${escapeHtml(
          initials(player.championName || "?")
        )}</span>`;
    return `${source}<span>${escapeHtml(player.championName || "未知英雄")}</span>`;
  }

  function championIconMarkup(player) {
    if (player.championPortrait) {
      return `<img class="champion-icon" src="${escapeHtml(
        player.championPortrait
      )}" alt="${escapeHtml(player.championName || "英雄")}" loading="lazy" />`;
    }
    return `<span class="champion-placeholder">${escapeHtml(
      initials(player.championName || "?")
    )}</span>`;
  }

  function resultBadge(match, compact = false) {
    if (match.settlement?.status === "void") {
      return `<span class="tag">${compact ? "流局" : "流局 · 无红包"}</span>`;
    }
    if (match.settlement?.status !== "settled") {
      return `<span class="tag">未结算</span>`;
    }
    if (match.settlement.mode === "solo-five") {
      return `<span class="tag good">${
        compact ? "个人红包" : "个人战 · 前二名收红包"
      }</span>`;
    }
    const winningTeam = (match.settlement.teams || []).find(
      (team) => team.id === match.settlement.transfer?.winningTeamId
    );
    const label = compact
      ? "红包已结"
      : `红包最高队 · ${winningTeam?.label || "未知"}`;
    return `<span class="tag good">${escapeHtml(label)}</span>`;
  }

  function playerRedPacketBadge(match, playerId) {
    if (match.settlement?.status === "void") {
      return `<span class="tag">流局</span>`;
    }
    const result = playerRedPacketResult(match, playerId);
    if (!result) return `<span class="tag">未结算</span>`;
    if (result.neutral) return `<span class="tag">不付不收</span>`;
    const label = result.win ? "红包胜" : "红包负";
    return `<span class="tag ${result.win ? "good" : "bad"}">${label}</span>`;
  }

  function settlementFlowLabel(match) {
    if (match.settlement?.status === "settled") {
      return formatMoney(match.settlement.totalFlow);
    }
    return match.settlement?.status === "void" ? "流局" : "未结算";
  }

  function historyBadge(match, compact = false) {
    return match.durationSeconds <= 600
      ? `<span class="tag">${compact ? "短局" : "短局 · 仍计入实力"}</span>`
      : `<span class="tag blue">${compact ? "五人局" : "五人完整局"}</span>`;
  }

  function formTrend(form) {
    if (form > 1.5) {
      return `<span class="trend positive">${icon("arrow-up")}${form.toFixed(1)}</span>`;
    }
    if (form < -1.5) {
      return `<span class="trend negative">${icon("arrow-down")}${Math.abs(form).toFixed(1)}</span>`;
    }
    return `<span class="trend muted">持平</span>`;
  }

  function render() {
    updateChrome();
    if (ui.view === "overview") els.viewRoot.innerHTML = renderOverview();
    if (ui.view === "matches") els.viewRoot.innerHTML = renderMatches();
    if (ui.view === "ledger") els.viewRoot.innerHTML = renderLedger();
    if (ui.view === "daily") els.viewRoot.innerHTML = renderDaily();
    if (ui.view === "fun") els.viewRoot.innerHTML = renderFun();
    if (ui.view === "scoring") els.viewRoot.innerHTML = renderScoring();
    if (ui.view === "players") els.viewRoot.innerHTML = renderPlayers();
    if (ui.view === "settings") els.viewRoot.innerHTML = renderSettings();
  }

  function updateChrome() {
    document.querySelectorAll(".nav-item").forEach((button) => {
      button.classList.toggle("active", button.dataset.view === ui.view);
    });
    els.pageTitle.textContent = VIEW_META[ui.view]?.[0] || "海斗红包局";
    els.navMatchCount.textContent = String(state.matches.length);
    els.accountName.textContent = state.account.gameName || "本地玩家";
    els.accountTag.textContent = state.account.tagLine ? `#${state.account.tagLine}` : "";
    els.accountAvatar.textContent = initials(state.account.gameName || "T");
    els.syncLabel.textContent = `${state.matches.length} 局已同步`;
  }

  function signatureHeroesMarkup() {
    const rows = Core.signatureHeroStats(state.players, state.matches, {
      mode: "solo-five",
      settings: state.settings,
    });
    return `
      <div class="section-row signature-hero-heading">
        <div><h2>每人三大招牌英雄</h2><p>至少出场 2 次才参选；列出个人战红包胜率最高、场均伤害最高，再从剩余英雄中按两项综合排名补足三个</p></div>
        <span class="tag gold">${rows.length} 名成员</span>
      </div>
      <div class="signature-hero-grid">
        ${rows.map((row) => `<section class="panel signature-hero-card">
          <div class="profile-top signature-player-head">
            ${avatarMarkup(row.player)}
            <div><strong>${escapeHtml(row.player.gameName)}</strong><span>#${escapeHtml(row.player.tagLine || "")} · 历史用过 ${row.totalChampions} 个英雄</span></div>
          </div>
          <div class="signature-hero-list">
            ${row.heroes.map((hero, index) => `<div class="signature-hero-row">
              <span class="signature-hero-rank">${index + 1}</span>
              ${championIconMarkup({ championName: hero.championName, championPortrait: hero.championPortrait })}
              <div class="signature-hero-copy"><strong>${escapeHtml(hero.championName)}</strong><span><em class="${hero.signatureRole === "输出招牌" ? "damage" : hero.signatureRole === "胜率招牌" || hero.signatureRole === "双料招牌" ? "win" : ""}">${escapeHtml(hero.signatureRole)}</em>${hero.games} 次出场</span></div>
              <div class="signature-hero-metric"><strong>${hero.decided ? formatPercent(hero.winRate, 0) : "--"}</strong><span>红包胜率</span><small>${hero.wins} 胜 ${hero.losses} 负${hero.neutral ? ` · ${hero.neutral} 局未计` : ""}</small></div>
              <div class="signature-hero-metric damage"><strong>${formatInt(hero.avgDamage)}</strong><span>场均伤害</span><small>最高 ${formatInt(hero.maxDamage)}</small></div>
            </div>`).join("")}
          </div>
        </section>`).join("")}
      </div>
    `;
  }

  function renderOverview() {
    const stats = groupPlayerStats();
    const currentAccountPlayer = state.players.find(
      (player) => player.id === state.account.puuid
    );
    const currentStats = stats.find(
      (player) => player.id === state.account.puuid
    );
    const damageLeaders = [...stats].sort(
      (a, b) => b.stats.avgDamage - a.stats.avgDamage
    );
    const topDamagePlayer = damageLeaders[0];
    const topTotalDamagePlayer = [...stats].sort(
      (a, b) => b.stats.totalDamage - a.stats.totalDamage
    )[0];
    const maxAvgDamage = Math.max(
      ...damageLeaders.map((player) => player.stats.avgDamage),
      1
    );
    const latestMatch = state.matches[0];
    const latestAnalysis = latestMatch ? Core.analyzeMatch(latestMatch) : null;
    const oldest = state.matches.at(-1);

    return `
      <div class="kpi-grid">
        <article class="kpi-card">
          <div class="kpi-card-head"><span>历史五人局</span><span class="kpi-icon">${icon("swords")}</span></div>
          <div class="kpi-value">${state.matches.length}<small>局</small></div>
          <div class="kpi-note">${formatDate(oldest?.gameCreation, true)} 至 ${formatDate(latestMatch?.gameCreation, true)} · 纯实力统计</div>
        </article>
        <article class="kpi-card">
          <div class="kpi-card-head"><span>场均伤害最高</span><span class="kpi-icon coral">${icon("flame")}</span></div>
          <div class="kpi-value">${formatInt(topDamagePlayer?.stats.avgDamage || 0)}<small>${escapeHtml(topDamagePlayer?.gameName || "")}</small></div>
          <div class="kpi-note">${topDamagePlayer?.stats.games || 0} 局历史样本 · 只看个人输出</div>
        </article>
        <article class="kpi-card">
          <div class="kpi-card-head"><span>累计伤害最高</span><span class="kpi-icon blue">${icon("trophy")}</span></div>
          <div class="kpi-value">${topTotalDamagePlayer ? formatInt(topTotalDamagePlayer.stats.totalDamage) : "--"}<small>${topTotalDamagePlayer ? escapeHtml(topTotalDamagePlayer.gameName) : ""}</small></div>
          <div class="kpi-note">${topTotalDamagePlayer ? `${topTotalDamagePlayer.stats.games} 局历史样本 · 实际累计输出` : "等待对局数据"}</div>
        </article>
        <article class="kpi-card">
          <div class="kpi-card-head"><span>当前账号场均伤害</span><span class="kpi-icon blue">${icon("target")}</span></div>
          <div class="kpi-value">${formatInt(currentStats?.stats.avgDamage || 0)}</div>
          <div class="kpi-note">${currentStats?.stats.games || 0} 局样本 · 场均 DPM ${formatInt(currentStats?.stats.avgDpm || 0)}</div>
        </article>
      </div>

      <div class="dashboard-grid">
        <div>
          <section class="panel">
            <div class="panel-header">
              <div class="panel-title">
                <h2>玩家实力榜</h2>
                <p>只按五人完整局的实际伤害排行：场均英雄伤害优先，完全相同时再比累计伤害</p>
              </div>
              <button class="text-button" data-view="scoring">查看算法 ${icon("chevron")}</button>
            </div>
            <div class="ranking-list">
              ${stats.map((player, index) => renderRankRow(player, index, stats[0]?.stats.avgDamage || 1)).join("")}
            </div>
          </section>

          <div class="section-row">
            <div><h2>最近对局</h2><p>最新六局的伤害王、评分第一与总伤害</p></div>
            <button class="text-button" data-view="matches">全部对局 ${icon("chevron")}</button>
          </div>
          <section class="panel">
            <div class="table-shell">
              <table class="data-table">
                <thead><tr><th>时间</th><th>历史标记</th><th>成员</th><th>伤害王</th><th>评分第一</th><th class="text-right">总伤害</th><th></th></tr></thead>
                <tbody>
                  ${state.matches.slice(0, 6).map((match) => renderRecentMatchRow(match)).join("")}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        <aside>
          <section class="panel">
            <div class="panel-header">
              <div class="panel-title"><h2>场均伤害对比</h2><p>历史五人局的个人输出</p></div>
              <span class="tag blue">${state.matches.length} 局样本</span>
            </div>
            <div class="net-summary-list">
              ${damageLeaders
                .map((player) => {
                  const width = (player.stats.avgDamage / maxAvgDamage) * 100;
                  return `<div class="net-row">
                    <div class="net-player">${avatarMarkup(player)}<strong>${escapeHtml(player.gameName)}</strong></div>
                    <div class="net-track"><div class="net-bar-wrap"><span class="net-bar damage" style="width:${width}%"></span></div></div>
                    <div class="net-value">${formatInt(player.stats.avgDamage)}</div>
                  </div>`;
                })
                .join("")}
            </div>
            <div class="panel-footer">
              <span>${currentAccountPlayer ? `你的场均 ${formatInt(currentStats?.stats.avgDamage || 0)}` : "队内累计"}</span>
              <button class="text-button" data-view="matches">查看全部 ${icon("chevron")}</button>
            </div>
          </section>

          <section class="panel">
            <div class="panel-header">
              <div class="panel-title"><h2>最近一局</h2><p>${formatDate(latestMatch?.gameCreation)}</p></div>
              ${latestMatch ? historyBadge(latestMatch) : ""}
            </div>
            ${
              latestMatch
                ? `<div class="panel-body">
                    <div class="detail-title" style="margin-bottom:14px">
                      <h2 style="font-size:17px">${escapeHtml(latestAnalysis?.winner?.gameName || "无数据")} 拿下本局评分第一</h2>
                      <div class="detail-meta">
                        <span>${icon("clock")}${formatDuration(latestMatch.durationSeconds)}</span>
                        <span>${icon("users")}${trackedPlayers(latestMatch).length} 人完整战绩</span>
                        <span>${icon("flame")}总伤害 ${formatInt(trackedPlayers(latestMatch).reduce((sum, player) => sum + (player.damage || 0), 0))}</span>
                      </div>
                    </div>
                    <div class="champion-line">
                      ${championMarkup(latestAnalysis?.winner || {}, true)}
                    </div>
                    <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:14px">
                      <div class="score-part"><span>评分第一</span><strong>${(latestAnalysis?.winner?.score || 0).toFixed(1)}</strong></div>
                      <div class="score-part"><span>伤害第一</span><strong>${formatInt(latestAnalysis?.damageKing?.damage || 0)}</strong></div>
                    </div>
                    <button class="secondary-button" style="width:100%;margin-top:12px" data-action="open-match" data-match-id="${escapeHtml(latestMatch.id)}">查看结算明细 ${icon("chevron")}</button>
                  </div>`
                : `<div class="empty-state"><strong>还没有对局</strong><span>从客户端同步或补录一局后开始分析。</span></div>`
            }
          </section>

          <div class="info-strip">
            ${icon("info")}
            <span>历史纯实力版只统计五人完整战绩，实力榜只按实际伤害排行；个人战红包按每局伤害排名独立结算，不反向影响实力榜。</span>
          </div>
        </aside>
      </div>

      ${signatureHeroesMarkup()}
    `;
  }

  function renderRankRow(player, index, topAverageDamage = 1) {
    const bestEntry = player.stats.entries[0];
    const mainRole = bestEntry?.player.roleLabel || "综合";
    const damageWidth = Math.min(
      100,
      (player.stats.avgDamage / Math.max(topAverageDamage, 1)) * 100
    );
    return `<button class="rank-row" data-action="open-player" data-player-id="${escapeHtml(player.id)}">
      <span class="rank-no">${String(index + 1).padStart(2, "0")}</span>
      ${playerCell(player, `${player.stats.games} 局 · ${mainRole}`)}
      <div class="rating-cell">
        <strong class="rating-number">${formatInt(player.stats.avgDamage)}</strong>
        <div>
          <span class="tag blue">场均伤害</span>
          <div class="rating-bar" style="margin-top:5px"><span style="width:${damageWidth}%"></span></div>
        </div>
      </div>
      <div class="metric-cell"><strong>${formatInt(player.stats.totalDamage)}</strong><span>累计伤害</span></div>
      <div class="money-cell">${formatInt(player.stats.avgDpm)}<div class="small muted">场均 DPM</div></div>
      <span class="rank-arrow">${icon("chevron")}</span>
    </button>`;
  }

  function renderRecentMatchRow(match) {
    const analysis = Core.analyzeMatch(match);
    const winners = analysis.players
      .slice()
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);
    return `<tr class="clickable-row" data-action="open-match" data-match-id="${escapeHtml(match.id)}">
      <td class="mono">${formatDate(match.gameCreation, true)}</td>
      <td>${historyBadge(match)}</td>
      <td><div style="display:flex;gap:4px">${trackedPlayers(match)
        .slice(0, 5)
        .map((player) => avatarMarkup(player, "table-avatar"))
        .join("")}</div></td>
      <td><div class="champion-line">${championMarkup(analysis.damageKing || {}, false)}</div><span class="small muted">${formatInt(analysis.damageKing?.damage || 0)} 伤害</span></td>
      <td><span class="tag blue">${escapeHtml(winners[0]?.gameName || "无")}</span></td>
      <td class="text-right mono">${formatInt(trackedPlayers(match).reduce((sum, player) => sum + (player.damage || 0), 0))}</td>
      <td class="text-right muted">${icon("chevron")}</td>
    </tr>`;
  }

  function filteredMatches() {
    const search = ui.matchSearch.trim().toLowerCase();
    return state.matches.filter((match) => {
      const tracked = trackedPlayers(match);
      if (ui.matchPlayer !== "all" && !tracked.some((player) => player.id === ui.matchPlayer)) {
        return false;
      }
      if (!search) return true;
      return [match.id, ...tracked.flatMap((player) => [player.gameName, player.championName])]
        .join(" ")
        .toLowerCase()
        .includes(search);
    });
  }

  function renderMatches() {
    const matches = filteredMatches();
    return `
      <div class="section-row" style="margin-top:0">
        <div><h2>历史纯实力对局</h2><p>${formatDate(state.matches.at(-1)?.gameCreation)} 至 ${formatDate(state.matches[0]?.gameCreation)} · 仅五人完整战绩</p></div>
        <span class="tag blue">${state.matches.length} 局</span>
      </div>
      <div class="filters">
        <div class="search-box">${icon("target")}<input id="match-search" type="search" placeholder="搜索玩家或英雄" value="${escapeHtml(ui.matchSearch)}" /></div>
        <div class="field"><div class="select-wrap"><select id="match-player-filter">
          <option value="all">全部成员</option>
          ${state.players.map((player) => `<option value="${escapeHtml(player.id)}"${ui.matchPlayer === player.id ? " selected" : ""}>${escapeHtml(player.gameName)}</option>`).join("")}
        </select></div></div>
        <div class="field" style="margin-left:auto;color:var(--muted);font-size:10px;align-self:center">${matches.length} 条结果</div>
      </div>
      <section class="panel">
        <div class="table-shell">
          <table class="data-table">
            <thead><tr><th>时间</th><th>历史标记</th><th>阵容</th><th>伤害王</th><th>评分第一</th><th class="text-right">总伤害</th><th></th></tr></thead>
            <tbody id="matches-table-body">${renderMatchTableRows(matches)}</tbody>
          </table>
        </div>
      </section>
    `;
  }

  function renderMatchTableRows(matches) {
    if (!matches.length) {
      return `<tr><td colspan="7"><div class="empty-state"><div class="empty-icon">${icon(
        "target"
      )}</div><strong>没有匹配的对局</strong><span>换一个玩家或关键词试试。</span></div></td></tr>`;
    }
    return matches
      .map((match) => {
        const tracked = trackedPlayers(match);
        const analysis = Core.analyzeMatch(match);
        const totalDamage = tracked.reduce((sum, player) => sum + player.damage, 0);
        return `<tr class="clickable-row" data-action="open-match" data-match-id="${escapeHtml(match.id)}">
          <td><strong class="mono">${formatDate(match.gameCreation, true)}</strong><div class="small muted">${formatDuration(match.durationSeconds)}</div></td>
          <td>${historyBadge(match, true)}</td>
          <td><div style="display:flex;gap:5px">${tracked
            .map((player) => championIconMarkup(player))
            .join("")}</div><div class="small muted" style="margin-top:3px">${tracked.length} 人</div></td>
          <td><span class="tag gold">${escapeHtml(analysis.damageKing?.gameName || "无")}</span><div class="small muted">${formatInt(analysis.damageKing?.damage || 0)}</div></td>
          <td><span class="tag blue">${escapeHtml(analysis.winner?.gameName || "无")}</span><div class="small muted">${(analysis.winner?.score || 0).toFixed(1)} 分</div></td>
          <td class="text-right mono">${formatInt(totalDamage)}</td>
          <td class="text-right muted">${icon("chevron")}</td>
        </tr>`;
      })
      .join("");
  }

  function renderLedger() {
    const stats = groupPlayerStats();
    const settledMatches = state.matches.filter(
      (match) => match.settlement?.status === "settled"
    ).length;
    const flowMatches = state.matches.filter(
      (match) => match.settlement?.status === "void"
    ).length;
    const totalFlow = state.matches.reduce(
      (sum, match) => sum + (match.settlement?.totalFlow || 0),
      0
    );
    const totalReceived = state.matches.reduce(
      (sum, match) =>
        sum +
        Object.values(match.settlement?.receivedBy || {}).reduce(
          (inner, value) => inner + value,
          0
        ),
      0
    );
    const pairTotals = new Map();
    for (const match of state.matches) {
      for (const tx of match.settlement?.transactions || []) {
        const key = `${tx.fromId}>${tx.toId}`;
        pairTotals.set(key, (pairTotals.get(key) || 0) + tx.amount);
      }
    }
    const matrixPlayers = stats.map((player) => player);
    const monthlyCoverage = new Map();
    for (const match of state.matches) {
      const date = new Date(match.gameCreation);
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
      const row = monthlyCoverage.get(key) || {
        total: 0,
        withFloors: 0,
        settled: 0,
        flow: 0,
      };
      row.total += 1;
      if ((match.floorOrder || []).length === 5) row.withFloors += 1;
      if (match.settlement?.status === "settled") row.settled += 1;
      if (match.settlement?.status === "void") row.flow += 1;
      monthlyCoverage.set(key, row);
    }
    const coverageText = [...monthlyCoverage.entries()]
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(
        ([key, row]) =>
          `${key.slice(0, 4)}年${Number(key.slice(5))}月 ${row.total} 局：完整楼层 ${row.withFloors}，红包结算 ${row.settled}，流局 ${row.flow}`
      )
      .join("；");

    return `
      <div class="kpi-grid" style="grid-template-columns:repeat(3,minmax(0,1fr))">
        <article class="kpi-card"><div class="kpi-card-head"><span>累计流水</span><span class="kpi-icon gold">${icon("wallet")}</span></div><div class="kpi-value money-highlight">${formatMoney(totalFlow)}</div><div class="kpi-note">个人战：后二名合计向前二名支付 ${formatMoney(state.settings.teamTransfer)}</div></article>
        <article class="kpi-card"><div class="kpi-card-head"><span>累计收款</span><span class="kpi-icon">${icon("arrow-down")}</span></div><div class="kpi-value">${formatMoney(totalReceived)}</div><div class="kpi-note">所有人收到的金额合计</div></article>
        <article class="kpi-card"><div class="kpi-card-head"><span>红包局</span><span class="kpi-icon blue">${icon("copy")}</span></div><div class="kpi-value">${settledMatches}<small>局</small></div><div class="kpi-note">${flowMatches} 局因时长未超过 10 分钟按流局处理</div></article>
      </div>
      <div class="info-strip" style="margin:0 0 16px">${icon("info")}<span>历史版采用个人战红包：不组队，按本局个人英雄伤害排名，前二名收、后二名付、第三名不付不收。败方两人合计支付 ${formatMoney(state.settings.teamTransfer)}，每人向两名胜者各付 ${formatMoney((state.settings.teamTransfer / 2) / 2)}，共 4 笔；不超过 10 分钟的对局为流局。</span></div>

      <div class="two-columns" style="grid-template-columns:minmax(0,1.4fr) minmax(360px,1fr)">
        <section class="panel">
          <div class="panel-header"><div class="panel-title"><h2>成员收支</h2><p>累计 ${settledMatches} 局个人战红包，正数为净收入</p></div><button class="secondary-button" data-action="export-ledger">${icon("download")}导出 CSV</button></div>
          <div class="table-shell">
            <table class="data-table">
              <thead><tr><th>成员</th><th class="text-right">对局</th><th class="text-right">收红包</th><th class="text-right">发红包</th><th class="text-right">净额</th></tr></thead>
              <tbody>${stats
                .slice()
                .sort((a, b) => b.stats.net - a.stats.net)
                .map(
                  (player) => `<tr>
                    <td>${playerCell(player, `均伤 ${formatInt(player.stats.avgDamage)}`)}</td>
                    <td class="text-right mono">${player.stats.games}</td>
                    <td class="text-right mono positive">${formatMoney(player.stats.receipts)}</td>
                    <td class="text-right mono negative">${formatMoney(player.stats.payments)}</td>
                    <td class="text-right mono ${player.stats.net > 0 ? "positive" : player.stats.net < 0 ? "negative" : ""}">${formatMoney(player.stats.net, true)}</td>
                  </tr>`
                )
                .join("")}</tbody>
            </table>
          </div>
        </section>
        <section class="panel">
          <div class="panel-header"><div class="panel-title"><h2>转账方向</h2><p>行付款，列收款</p></div><span class="tag">累计</span></div>
          <div class="table-shell" style="padding:12px">
            <table class="matrix">
              <thead><tr><th></th>${matrixPlayers.map((player) => `<th>${escapeHtml(player.gameName.slice(0, 4))}</th>`).join("")}</tr></thead>
              <tbody>${matrixPlayers
                .map(
                  (row) => `<tr><th>${escapeHtml(row.gameName.slice(0, 4))}</th>${matrixPlayers
                    .map((column) => {
                      if (row.id === column.id) return `<td class="self-cell">-</td>`;
                      const value = pairTotals.get(`${row.id}>${column.id}`) || 0;
                      return value > 0
                        ? `<td class="has-value">${value.toFixed(1)}</td>`
                        : `<td class="zero">0</td>`;
                    })
                    .join("")}</tr>`
                )
                .join("")}</tbody>
            </table>
          </div>
        </section>
      </div>

      <div class="section-row"><div><h2>对局流水</h2><p>点击任意一局查看逐笔转账</p></div></div>
      <section class="panel">
        <div class="table-shell">
          <table class="data-table">
            <thead><tr><th>时间</th><th>红包结果</th><th>参与成员</th><th>个人伤害排名</th><th class="text-right">本局流水</th><th></th></tr></thead>
            <tbody>${state.matches
              .map((match) => {
                const sorted = trackedPlayers(match).slice().sort((a, b) => b.damage - a.damage);
                const teamText = (match.settlement?.teams || [])
                  .map((team) => `${team.label.replaceAll(" ", "")} ${formatInt(team.effectiveDamage)}`)
                  .join(" / ");
                const settled = match.settlement?.status === "settled";
                return `<tr class="clickable-row" data-action="open-match" data-match-id="${escapeHtml(match.id)}">
                  <td class="mono">${formatDate(match.gameCreation, true)}</td>
                  <td>${resultBadge(match, true)}</td>
                  <td>${sorted.map((player) => `<span class="tag" style="margin-right:3px">${escapeHtml(player.gameName.slice(0, 4))}</span>`).join("")}</td>
                  <td class="mono small">${teamText || `<span class="muted">楼层不完整</span>`}</td>
                  <td class="text-right mono ${settled ? "money-highlight" : "muted"}">${settlementFlowLabel(match)}</td>
                  <td class="text-right muted">${icon("chevron")}</td>
                </tr>`;
              })
              .join("")}</tbody>
          </table>
        </div>
      </section>
    `;
  }

  function dailyPlayerTotals(matches) {
    const rows = new Map(
      state.players.map((player) => [
        player.id,
        {
          player,
          games: 0,
          receipts: 0,
          payments: 0,
          net: 0,
        },
      ])
    );

    for (const match of matches) {
      const settlement = match.settlement;
      const participantIds = new Set([
        ...Object.keys(settlement?.receivedBy || {}),
        ...Object.keys(settlement?.paidBy || {}),
      ]);
      for (const playerId of participantIds) {
        const row = rows.get(playerId);
        if (!row) continue;
        const received = settlement?.receivedBy?.[playerId] || 0;
        const paid = settlement?.paidBy?.[playerId] || 0;
        row.games += 1;
        row.receipts += received;
        row.payments += paid;
        row.net += received - paid;
      }
    }

    return [...rows.values()]
      .filter((row) => row.games > 0)
      .sort(
        (a, b) =>
          b.net - a.net ||
          b.receipts - a.receipts ||
          a.player.gameName.localeCompare(b.player.gameName, "zh-CN")
      );
  }

  function renderDaily() {
    const groups = dailySettlementGroups();
    const availableDates = [...groups.keys()].sort().reverse();
    if (!ui.dailyDate) ui.dailyDate = availableDates[0] || localDateKey(new Date());

    const selectedDate = ui.dailyDate;
    const dayMatches = groups.get(selectedDate) || [];
    const playerRows = dailyPlayerTotals(dayMatches);
    const totalFlow = dayMatches.reduce(
      (sum, match) => sum + (match.settlement?.totalFlow || 0),
      0
    );
    const topIncome = playerRows
      .slice()
      .sort((a, b) => b.receipts - a.receipts)[0];
    const topExpense = playerRows
      .slice()
      .sort((a, b) => b.payments - a.payments)[0];
    const maxNet = Math.max(...playerRows.map((row) => Math.abs(row.net)), 1);
    const maxDayFlow = Math.max(
      ...availableDates.map((key) =>
        groups
          .get(key)
          .reduce((sum, match) => sum + (match.settlement?.totalFlow || 0), 0)
      ),
      1
    );
    const latestDate = availableDates[0] || selectedDate;

    return `
      <section class="daily-toolbar panel">
        <div class="daily-date-nav">
          <button class="icon-button" data-action="daily-prev" aria-label="前一天" title="前一天">${icon("chevron", "flip-x")}</button>
          <div class="daily-date-display">
            <span>${escapeHtml(
              selectedDate === localDateKey(new Date()) ? "今天" : "结算日期"
            )}</span>
            <strong>${escapeHtml(formatDateKeyLabel(selectedDate, true))}</strong>
          </div>
          <button class="icon-button" data-action="daily-next" aria-label="后一天" title="后一天"${selectedDate >= latestDate ? " disabled" : ""}>${icon("chevron")}</button>
          <div class="field daily-date-field">
            <label class="sr-only" for="daily-date-input">选择日期</label>
            <input id="daily-date-input" type="date" value="${escapeHtml(selectedDate)}" max="${escapeHtml(latestDate)}" />
          </div>
          <button class="ghost-button" data-action="daily-latest"${selectedDate === latestDate ? " disabled" : ""}>最新一天</button>
        </div>
        <div class="daily-toolbar-meta">
          <span class="tag ${dayMatches.length ? "good" : ""}">${dayMatches.length} 局红包局</span>
          ${selectedDate === localDateKey(new Date()) ? `<span class="tag gold">今日</span>` : ""}
        </div>
      </section>

      <div class="kpi-grid">
        <article class="kpi-card">
          <div class="kpi-card-head"><span>当日红包流水</span><span class="kpi-icon gold">${icon("wallet")}</span></div>
          <div class="kpi-value money-highlight">${formatMoney(totalFlow)}</div>
          <div class="kpi-note">${dayMatches.length ? "个人战后二名向前二名的实际转账" : "当天没有个人战结算"}</div>
        </article>
        <article class="kpi-card">
          <div class="kpi-card-head"><span>参与成员</span><span class="kpi-icon blue">${icon("users")}</span></div>
          <div class="kpi-value">${playerRows.length}<small>人</small></div>
          <div class="kpi-note">${dayMatches.length} 局 · 个人战红包结算</div>
        </article>
        <article class="kpi-card">
          <div class="kpi-card-head"><span>当日收入最高</span><span class="kpi-icon">${icon("arrow-down")}</span></div>
          <div class="kpi-value daily-player-value">${escapeHtml(topIncome?.player.gameName || "--")}</div>
          <div class="kpi-note positive">${topIncome ? `收 ${formatMoney(topIncome.receipts)}` : "暂无收入"}</div>
        </article>
        <article class="kpi-card">
          <div class="kpi-card-head"><span>当日支出最高</span><span class="kpi-icon coral">${icon("arrow-up")}</span></div>
          <div class="kpi-value daily-player-value">${escapeHtml(topExpense?.player.gameName || "--")}</div>
          <div class="kpi-note negative">${topExpense ? `付 ${formatMoney(topExpense.payments)}` : "暂无支出"}</div>
        </article>
      </div>

      <div class="daily-layout">
        <section class="panel">
          <div class="panel-header">
            <div class="panel-title"><h2>成员当日收支</h2><p>同一天多局的收入、支出与净额合计</p></div>
            <span class="tag">${escapeHtml(formatDateKeyLabel(selectedDate))}</span>
          </div>
          ${
            playerRows.length
              ? `<div class="daily-balance-list">${playerRows
                  .map((row, index) => {
                    const width = (Math.abs(row.net) / maxNet) * 100;
                    return `<button class="daily-balance-row" data-action="open-player" data-player-id="${escapeHtml(
                      row.player.id
                    )}">
                      <span class="rank-no">${String(index + 1).padStart(2, "0")}</span>
                      ${playerCell(row.player, `${row.games} 局`)}
                      <div class="daily-net-track">
                        <span class="daily-net-bar ${row.net >= 0 ? "positive" : "negative"}" style="width:${width}%"></span>
                      </div>
                      <div class="daily-money-detail">
                        <span class="positive">收 ${formatMoney(row.receipts)}</span>
                        <span class="negative">付 ${formatMoney(row.payments)}</span>
                      </div>
                      <strong class="daily-net-value ${row.net > 0 ? "positive" : row.net < 0 ? "negative" : ""}">${formatMoney(row.net, true)}</strong>
                      <span class="rank-arrow">${icon("chevron")}</span>
                    </button>`;
                  })
                  .join("")}</div>`
              : `<div class="empty-state"><div class="empty-icon">${icon("calendar")}</div><strong>当天没有红包结算</strong><span>选择有五人局记录的日期，或继续录入对局。</span></div>`
          }
        </section>

        <section class="panel">
          <div class="panel-header">
            <div class="panel-title"><h2>当日对局</h2><p>点击查看逐笔红包转账</p></div>
            <span class="tag blue">${dayMatches.length} 局</span>
          </div>
          ${
            dayMatches.length
              ? `<div class="day-match-list">${dayMatches
                  .map((match) => {
                    const rows = dailyPlayerTotals([match]);
                    const top = rows.slice().sort((a, b) => b.net - a.net)[0];
                    return `<button class="day-match-row" data-action="open-match" data-match-id="${escapeHtml(
                      match.id
                    )}">
                      <span class="day-match-time">${formatDate(match.gameCreation, true).split(" ").at(-1)}</span>
                      <div class="day-match-main">
                        <strong>${escapeHtml(top?.player.gameName || "无")} 净收 ${formatMoney(top?.net || 0, true)}</strong>
                        <span>${formatDuration(match.durationSeconds)} · ${match.settlement?.transactions?.length || 0} 笔转账</span>
                      </div>
                      <span class="money-highlight mono">${formatMoney(match.settlement?.totalFlow || 0)}</span>
                      ${icon("chevron")}
                    </button>`;
                  })
                  .join("")}</div>`
              : `<div class="empty-state" style="min-height:180px"><strong>没有对局</strong><span>当天没有符合条件的五人红包局。</span></div>`
          }
        </section>
      </div>

      <div class="section-row"><div><h2>按日趋势</h2><p>只统计已结算的个人战红包局</p></div><span class="tag">${availableDates.length} 个结算日</span></div>
      <section class="panel">
        ${
          availableDates.length
            ? `<div class="daily-history-list">${availableDates
                .map((key) => {
                  const matches = groups.get(key);
                  const flow = matches.reduce(
                    (sum, match) => sum + (match.settlement?.totalFlow || 0),
                    0
                  );
                  return `<button class="daily-history-row${key === selectedDate ? " active" : ""}" data-action="daily-select" data-date="${escapeHtml(
                    key
                  )}">
                    <div class="daily-history-date"><strong>${escapeHtml(
                      formatDateKeyLabel(key, true)
                    )}</strong><span>${matches.length} 局</span></div>
                    <div class="daily-history-track"><span style="width:${(flow / maxDayFlow) * 100}%"></span></div>
                    <strong class="daily-history-flow">${formatMoney(flow)}</strong>
                    ${icon("chevron")}
                  </button>`;
                })
                .join("")}</div>`
            : `<div class="empty-state"><strong>还没有每日数据</strong><span>完成五人局结算后会出现在这里。</span></div>`
        }
      </section>
    `;
  }

  function augmentMeta(augmentId) {
    return (
      AUGMENT_BY_ID.get(Number(augmentId)) || {
        id: Number(augmentId),
        name: `海克斯 ${augmentId}`,
        rarity: "unknown",
        tags: [],
        icon: "",
      }
    );
  }

  function augmentRarityInfo(rarity) {
    return {
      kSilver: { label: "白银", tone: "silver" },
      kGold: { label: "黄金", tone: "gold" },
      kPrismatic: { label: "棱彩", tone: "prismatic" },
    }[rarity] || { label: "特殊", tone: "" };
  }

  function augmentTagLabel(tag) {
    return {
      kDamage: "伤害",
      kUtility: "功能",
      kResilience: "生存",
      kQuest: "任务",
      kAlly: "协同",
      kEconomy: "经济",
      kGeneral: "通用",
    }[tag] || String(tag || "").replace(/^k/, "");
  }

  function augmentIconMarkup(augment, className = "") {
    const meta = augmentMeta(augment.id || augment);
    return meta.icon
      ? `<img class="augment-icon ${className}" src="${escapeHtml(
          meta.icon
        )}" alt="${escapeHtml(meta.name)}" loading="lazy" />`
      : `<span class="augment-icon augment-icon-empty ${className}">${escapeHtml(
          initials(meta.name)
        )}</span>`;
  }

  function trackedAugmentEntries() {
    const entries = [];
    for (const match of state.matches) {
      const players = trackedPlayers(match);
      if (
        players.length !== 5 ||
        match.settlement?.status !== "settled"
      ) {
        continue;
      }
      for (const player of players) {
        const augmentIds = (player.augments || [])
          .map(Number)
          .filter((id) => id > 0);
        if (!augmentIds.length) continue;
        const redPacketResult = playerRedPacketResult(match, player.id);
        if (!redPacketResult) continue;
        entries.push({
          match,
          player,
          augmentIds,
          augments: augmentIds.map(augmentMeta),
          win: redPacketResult.win,
        });
      }
    }
    return entries;
  }

  function aggregateAugments(entries) {
    const stats = new Map();
    for (const entry of entries) {
      for (const augment of entry.augments) {
        const row = stats.get(augment.id) || {
          augment,
          picks: 0,
          wins: 0,
          players: new Set(),
          champions: new Set(),
        };
        row.picks += 1;
        if (entry.win) row.wins += 1;
        row.players.add(entry.player.id);
        row.champions.add(entry.player.championId);
        stats.set(augment.id, row);
      }
    }
    return [...stats.values()].map((row) => ({
      ...row,
      winRate: row.picks ? row.wins / row.picks : 0,
    }));
  }

  function augmentPairStats(entries) {
    const pairs = new Map();
    for (const entry of entries) {
      for (let left = 0; left < entry.augments.length; left += 1) {
        for (
          let right = left + 1;
          right < entry.augments.length;
          right += 1
        ) {
          const ids = [entry.augments[left].id, entry.augments[right].id].sort(
            (a, b) => a - b
          );
          const key = ids.join("-");
          const pair = pairs.get(key) || {
            ids,
            augments: ids.map(augmentMeta),
            picks: 0,
            wins: 0,
          };
          pair.picks += 1;
          if (entry.win) pair.wins += 1;
          pairs.set(key, pair);
        }
      }
    }
    return [...pairs.values()].map((pair) => ({
      ...pair,
      winRate: pair.picks ? pair.wins / pair.picks : 0,
      smoothedWinRate: (pair.wins + 2) / (pair.picks + 4),
    }));
  }

  function personalAugmentPreferences(entries) {
    return state.players
      .map((player) => {
        const playerEntries = entries.filter(
          (entry) => entry.player.id === player.id
        );
        const stats = aggregateAugments(playerEntries).sort(
          (a, b) =>
            b.picks - a.picks ||
            b.winRate - a.winRate ||
            a.augment.name.localeCompare(b.augment.name, "zh-CN")
        );
        return {
          player,
          games: playerEntries.length,
          choices: playerEntries.reduce(
            (sum, entry) => sum + entry.augments.length,
            0
          ),
          favorites: stats.slice(0, 3),
        };
      })
      .sort((a, b) => b.games - a.games);
  }

  function heroStrengthPercentile(rank, total = HERO_RANKING_COUNT) {
    const count = Number(total) || 0;
    const numericRank = Number(rank) || 0;
    if (!numericRank || count < 2) return 0;
    return Math.max(
      0,
      Math.min(100, ((count - numericRank) / (count - 1)) * 100)
    );
  }

  function heroLuckStats() {
    const rowsById = new Map(
      state.players.map((player) => [
        player.id,
        {
          player,
          games: 0,
          rankedPicks: 0,
          unrankedPicks: 0,
          rankTotal: 0,
          strengthTotal: 0,
          relativeTotal: 0,
          relativePicks: 0,
          picks: [],
        },
      ])
    );
    let completeMatches = 0;
    let totalPicks = 0;
    let matchedPicks = 0;

    for (const match of state.matches) {
      const players = trackedPlayers(match);
      if (players.length !== 5) continue;
      completeMatches += 1;

      const matchPicks = players.map((player) => {
        const heroName = String(player.championName || "").trim();
        const ranking = HERO_RANKING_BY_NAME.get(heroName) || null;
        return {
          player,
          ranking,
          damage: Number(player.damage) || 0,
          strength: ranking
            ? heroStrengthPercentile(ranking.rank)
            : null,
        };
      });
      const rankedPicks = matchPicks.filter((pick) => pick.ranking);
      const lobbyAverageStrength = rankedPicks.length
        ? rankedPicks.reduce((sum, pick) => sum + pick.strength, 0) /
          rankedPicks.length
        : null;
      const lobbyAverageRank = rankedPicks.length
        ? rankedPicks.reduce((sum, pick) => sum + pick.ranking.rank, 0) /
          rankedPicks.length
        : null;
      const matchDamages = matchPicks.map((pick) => pick.damage);
      const highestDamage = Math.max(...matchDamages);
      const lowestDamage = Math.min(...matchDamages);

      for (const pick of matchPicks) {
        totalPicks += 1;
        const row = rowsById.get(pick.player.id);
        if (!row) continue;
        row.games += 1;

        if (!pick.ranking) {
          row.unrankedPicks += 1;
          continue;
        }

        matchedPicks += 1;
        const relativeLuck =
          rankedPicks.length >= 2
            ? pick.strength - lobbyAverageStrength
            : null;
        const relativeStatus =
          lobbyAverageRank === null
            ? "neutral"
            : pick.ranking.rank < lobbyAverageRank
              ? "advantage"
              : pick.ranking.rank > lobbyAverageRank
                ? "disadvantage"
                : "neutral";
        row.rankedPicks += 1;
        row.rankTotal += pick.ranking.rank;
        row.strengthTotal += pick.strength;
        if (relativeLuck !== null) {
          row.relativeTotal += relativeLuck;
          row.relativePicks += 1;
        }
        row.picks.push({
          match,
          player: pick.player,
          hero: pick.player.championName || pick.ranking.hero,
          rank: pick.ranking.rank,
          heroAvgDamage: pick.ranking.avgDamage,
          strength: pick.strength,
          relativeLuck,
          relativeStatus,
          damage: pick.damage,
          isTopDamage: pick.damage === highestDamage,
          isLowestDamage: pick.damage === lowestDamage,
        });
      }
    }

    const rows = [...rowsById.values()]
      .filter((row) => row.rankedPicks > 0)
      .map((row) => {
        const picks = [...row.picks].sort(
          (a, b) =>
            b.match.gameCreation - a.match.gameCreation ||
            a.rank - b.rank
        );
        const bestPick =
          [...picks].sort(
            (a, b) =>
              a.rank - b.rank ||
              b.match.gameCreation - a.match.gameCreation
          )[0] || null;
        const worstPick =
          [...picks].sort(
            (a, b) =>
              b.rank - a.rank ||
              b.match.gameCreation - a.match.gameCreation
          )[0] || null;
        const disadvantagePicks = picks.filter(
          (pick) => pick.relativeStatus === "disadvantage"
        );
        const advantagePicks = picks.filter(
          (pick) => pick.relativeStatus === "advantage"
        );
        const comebackPicks = disadvantagePicks
          .filter((pick) => pick.isTopDamage)
          .sort(
            (a, b) =>
              a.relativeLuck - b.relativeLuck ||
              b.match.gameCreation - a.match.gameCreation
          );
        const collapsePicks = advantagePicks
          .filter((pick) => pick.isLowestDamage)
          .sort(
            (a, b) =>
              b.relativeLuck - a.relativeLuck ||
              b.match.gameCreation - a.match.gameCreation
          );
        return {
          ...row,
          picks,
          bestPick,
          worstPick,
          comeback: {
            count: comebackPicks.length,
            opportunities: disadvantagePicks.length,
            rate: disadvantagePicks.length
              ? comebackPicks.length / disadvantagePicks.length
              : 0,
            representative: comebackPicks[0] || null,
          },
          collapse: {
            count: collapsePicks.length,
            opportunities: advantagePicks.length,
            rate: advantagePicks.length
              ? collapsePicks.length / advantagePicks.length
              : 0,
            representative: collapsePicks[0] || null,
          },
          avgRank: row.rankTotal / row.rankedPicks,
          luckScore: row.strengthTotal / row.rankedPicks,
          relativeLuck: row.relativePicks
            ? row.relativeTotal / row.relativePicks
            : 0,
        };
      })
      .sort(
        (a, b) =>
          b.luckScore - a.luckScore ||
          b.relativeLuck - a.relativeLuck ||
          a.avgRank - b.avgRank ||
          b.rankedPicks - a.rankedPicks ||
          a.player.gameName.localeCompare(b.player.gameName, "zh-CN")
      );

    const relativeRanking = [...rows].sort(
      (a, b) =>
        b.relativeLuck - a.relativeLuck ||
        b.luckScore - a.luckScore ||
        a.avgRank - b.avgRank ||
        a.player.gameName.localeCompare(b.player.gameName, "zh-CN")
    );

    const comebackRanking = [...rows].sort(
      (a, b) =>
        b.comeback.count - a.comeback.count ||
        b.comeback.rate - a.comeback.rate ||
        a.player.gameName.localeCompare(b.player.gameName, "zh-CN")
    );
    const collapseRanking = [...rows].sort(
      (a, b) =>
        b.collapse.count - a.collapse.count ||
        b.collapse.rate - a.collapse.rate ||
        a.player.gameName.localeCompare(b.player.gameName, "zh-CN")
    );

    return {
      rows,
      relativeRanking,
      comebackRanking,
      collapseRanking,
      completeMatches,
      totalPicks,
      matchedPicks,
      unrankedPicks: totalPicks - matchedPicks,
      heroCount: HERO_RANKING_COUNT,
      source: HERO_RANKING_DATA.source || {},
    };
  }

  function playerRedPacketResult(match, playerId) {
    const settlement =
      match.settlement?.status
        ? match.settlement
        : Core.settleSoloMatch(match, state.settings);
    if (
      settlement?.status !== "settled" ||
      !settlement.transfer?.winningTeamId
    ) {
      return null;
    }
    const team = (settlement.teams || []).find((entry) =>
      entry.members.some((member) => member.player.id === playerId)
    );
    if (!team) return null;
    const winningIds = new Set(
      settlement.transfer.winningTeamIds || [
        settlement.transfer.winningTeamId,
      ]
    );
    const neutral =
      settlement.mode === "solo-five" && Number(team.rank) === 3;
    return {
      win: !neutral && winningIds.has(team.id),
      neutral,
      teamLabel: team.label || "未知队伍",
      effectiveDamage: team.effectiveDamage || 0,
      teamRank: team.rank || null,
    };
  }

  function heroWinRateStats(minPicks = 3) {
    const rowsByHero = new Map();
    let matches = 0;
    let picks = 0;

    for (const match of state.matches) {
      const players = trackedPlayers(match);
      if (players.length !== 5) continue;
      const resultsByPlayer = new Map(
        players.map((player) => [
          player.id,
          playerRedPacketResult(match, player.id),
        ])
      );
      if ([...resultsByPlayer.values()].some((result) => !result)) continue;
      matches += 1;

      for (const player of players) {
        picks += 1;
        const redPacketResult = resultsByPlayer.get(player.id);
        const wonRedPacket = redPacketResult.win;
        const championId = Number(player.championId) || 0;
        const hero = String(player.championName || "未知英雄").trim();
        const key = championId
          ? `champion:${championId}`
          : `hero:${hero}`;
        const row = rowsByHero.get(key) || {
          key,
          hero,
          championId,
          championPortrait: "",
          picks: 0,
          wins: 0,
          entries: [],
        };
        row.picks += 1;
        if (wonRedPacket) row.wins += 1;
        if (!row.championPortrait && player.championPortrait) {
          row.championPortrait = player.championPortrait;
        }
        row.entries.push({
          match,
          player,
          win: wonRedPacket,
          teamLabel: redPacketResult.teamLabel,
          effectiveDamage: redPacketResult.effectiveDamage,
          teamRank: redPacketResult.teamRank,
        });
        rowsByHero.set(key, row);
      }
    }

    const rows = [...rowsByHero.values()].map((row) => ({
      ...row,
      entries: [...row.entries].sort(
        (a, b) => b.match.gameCreation - a.match.gameCreation
      ),
      losses: row.picks - row.wins,
      winRate: row.picks ? row.wins / row.picks : 0,
    }));
    const qualifying = rows.filter((row) => row.picks >= minPicks);
    const sortByName = (a, b) => a.hero.localeCompare(b.hero, "zh-CN");
    const ranking = [...qualifying]
      .sort(
        (a, b) =>
          b.winRate - a.winRate ||
          b.picks - a.picks ||
          sortByName(a, b)
      );
    const highest = ranking.slice(0, 8);
    const lowest = [...qualifying]
      .sort(
        (a, b) =>
          a.winRate - b.winRate ||
          b.picks - a.picks ||
          sortByName(a, b)
      )
      .slice(0, 8);

    return {
      rows,
      qualifying,
      ranking,
      highest,
      lowest,
      matches,
      picks,
      minPicks,
    };
  }

  function luckRelativeTone(value) {
    if (value > 0.05) return "positive";
    if (value < -0.05) return "negative";
    return "muted";
  }

  function heroLuckDetailMarkup(row, heroCount) {
    return `<div class="luck-detail">
      <div class="luck-detail-summary">
        <span><em>最欧一局</em><strong>${escapeHtml(
          row.bestPick?.hero || "未知英雄"
        )}</strong>全榜第 ${formatInt(row.bestPick?.rank)} 名</span>
        <span><em>最非一局</em><strong>${escapeHtml(
          row.worstPick?.hero || "未知英雄"
        )}</strong>全榜第 ${formatInt(row.worstPick?.rank)} 名</span>
        <span><em>样本</em><strong>${row.rankedPicks}</strong> 局全部上榜${
          row.unrankedPicks
            ? `，另有 ${row.unrankedPicks} 次未上榜`
            : ""
        }</span>
      </div>
      <div class="luck-pick-scroll">
        <table class="data-table luck-pick-table">
          <thead>
            <tr>
              <th>时间</th>
              <th>英雄</th>
              <th class="text-right">全榜名次</th>
              <th class="text-right">强度百分位</th>
              <th class="text-right">相对运势</th>
            </tr>
          </thead>
          <tbody>
            ${row.picks
              .map(
                (pick) => `<tr class="clickable-row" data-action="open-match" data-match-id="${escapeHtml(
                  pick.match.id
                )}">
                  <td class="mono">${escapeHtml(
                    formatDate(pick.match.gameCreation, true)
                  )}</td>
                  <td>
                    <div class="luck-hero-cell">
                      ${championIconMarkup(pick.player)}
                      <div>
                        <strong>${escapeHtml(pick.hero)}</strong>
                        <span>场均伤害 ${formatInt(pick.heroAvgDamage)}</span>
                      </div>
                    </div>
                  </td>
                  <td class="text-right mono">#${formatInt(
                    pick.rank
                  )} / ${heroCount}</td>
                  <td class="text-right">
                    <strong class="mono ${
                      pick.strength >= 50 ? "positive" : "negative"
                    }">${pick.strength.toFixed(1)}</strong>
                  </td>
                  <td class="text-right">
                    <strong class="mono ${luckRelativeTone(
                      pick.relativeLuck
                    )}">${
                      pick.relativeLuck === null
                        ? "--"
                        : formatSigned(pick.relativeLuck)
                    }</strong>
                  </td>
                </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
    </div>`;
  }

  function turnoverPanelMarkup({
    kind,
    title,
    subtitle,
    badge,
    metricKey,
    opportunityLabel,
    countLabel,
    exampleLabel,
    ruleText,
    ranking,
  }) {
    const leader = ranking[0] || null;
    const leaderMetric = leader?.[metricKey] || null;
    const hasLeader = Boolean(leader && leaderMetric?.count > 0);
    const toneClass = kind === "comeback" ? "comeback" : "collapse";
    const tagTone = kind === "comeback" ? "good" : "bad";
    const representative = leaderMetric?.representative || null;
    const remainingRows = hasLeader ? ranking.slice(1) : [];

    return `<section class="panel turnover-panel ${toneClass}" data-turnover="${escapeHtml(
      kind
    )}">
      <div class="panel-header">
        <div class="panel-title">
          <h2>${escapeHtml(title)}</h2>
          <p>${escapeHtml(subtitle)}</p>
        </div>
        <span class="tag ${tagTone}">${escapeHtml(badge)}</span>
      </div>
      ${
        hasLeader
          ? `<div class="turnover-leader ${toneClass}">
              <button class="turnover-leader-person" data-action="open-player" data-player-id="${escapeHtml(
                leader.player.id
              )}">
                ${avatarMarkup(leader.player, "large")}
                <span class="turnover-leader-copy">
                  <em>${escapeHtml(opportunityLabel)}局中${escapeHtml(
                    countLabel
                  )}最多</em>
                  <strong>${escapeHtml(leader.player.gameName)}</strong>
                  <small>${leaderMetric.opportunities} 局${escapeHtml(
                    opportunityLabel
                  )} · ${leaderMetric.count} 次${escapeHtml(countLabel)}</small>
                </span>
              </button>
              <div class="turnover-leader-score">
                <strong>${leaderMetric.count}</strong>
                <span>次${escapeHtml(countLabel)}</span>
                <em>${formatPercent(leaderMetric.rate, 1)}</em>
              </div>
            </div>
            ${
              representative
                ? `<button class="turnover-example" data-action="open-match" data-match-id="${escapeHtml(
                    representative.match.id
                  )}">
                    ${championIconMarkup(representative.player)}
                    <span class="turnover-example-copy">
                      <em>${escapeHtml(exampleLabel)} · ${escapeHtml(
                        formatDate(representative.match.gameCreation, true)
                      )}</em>
                      <strong>${escapeHtml(representative.hero)}</strong>
                      <small>全榜 #${formatInt(
                        representative.rank
                      )} · 相对运势 ${formatSigned(
                        representative.relativeLuck
                      )} · 个人伤害 ${formatInt(representative.damage)}</small>
                    </span>
                    ${icon("chevron")}
                  </button>`
                : ""
            }
            <div class="turnover-ranking-list">
              ${remainingRows
                .map((row, index) => {
                  const metric = row[metricKey];
                  return `<button class="turnover-row" data-action="open-player" data-player-id="${escapeHtml(
                    row.player.id
                  )}">
                    <span class="bomb-rank">${String(index + 2).padStart(
                      2,
                      "0"
                    )}</span>
                    ${playerCell(
                      row.player,
                      `${metric.opportunities} 局${opportunityLabel}`
                    )}
                    <span class="turnover-row-count">
                      <strong>${metric.count}</strong>
                      <span>次${escapeHtml(countLabel)}</span>
                    </span>
                    <strong class="turnover-row-rate">${formatPercent(
                      metric.rate,
                      1
                    )}</strong>
                    ${icon("chevron")}
                  </button>`;
                })
                .join("")}
            </div>`
          : `<div class="empty-state"><div class="empty-icon">${icon(
              "target"
            )}</div><strong>还没有人触发这项纪录</strong><span>后续完整五人局会自动累计。</span></div>`
      }
      <div class="panel-footer">
        <span>${escapeHtml(ruleText)}</span>
        <span class="tag ${tagTone}">${escapeHtml(badge)}</span>
      </div>
    </section>`;
  }

  function turnoverBoardMarkup(luck) {
    return `<div class="section-row">
        <div><h2>逆风翻盘与优势被翻</h2><p>相对运势延伸 · 按个人原始伤害在五人中的名次判定，不套用 3 楼双倍</p></div>
        <span class="tag blue">相对运势延伸</span>
      </div>
      <div class="turnover-board-grid">
        ${turnoverPanelMarkup({
          kind: "comeback",
          title: "逆风翻盘王",
          subtitle: "英雄相对劣势，个人伤害仍排五人第一",
          badge: "翻盘榜",
          metricKey: "comeback",
          opportunityLabel: "相对劣势",
          countLabel: "翻盘",
          exampleLabel: "最逆风一局",
          ruleText: "判定：相对运势 < 0 且个人伤害五人最高",
          ranking: luck.comebackRanking,
        })}
        ${turnoverPanelMarkup({
          kind: "collapse",
          title: "优势被翻王",
          subtitle: "英雄相对占优，个人伤害却排五人倒数第一",
          badge: "翻车榜",
          metricKey: "collapse",
          opportunityLabel: "相对优势",
          countLabel: "垫底",
          exampleLabel: "最大优势翻车",
          ruleText: "判定：相对运势 > 0 且个人伤害五人最低",
          ranking: luck.collapseRanking,
        })}
      </div>`;
  }

  function heroWinRatePanelMarkup({
    kind,
    title,
    subtitle,
    rows,
    footer,
    minPicks,
  }) {
    const toneClass = kind === "highest" ? "highest" : "lowest";
    const tone = kind === "highest" ? "good" : "bad";
    const leader = rows[0] || null;
    const badge = leader
      ? `${kind === "highest" ? "最高" : "最低"} ${formatPercent(
          leader.winRate,
          0
        )}`
      : "暂无样本";

    return `<section class="panel hero-win-panel ${toneClass}" data-hero-win="${escapeHtml(
      kind
    )}">
      <div class="panel-header">
        <div class="panel-title">
          <h2>${escapeHtml(title)}</h2>
          <p>${escapeHtml(subtitle)}</p>
        </div>
        <span class="tag ${tone}">${escapeHtml(badge)}</span>
      </div>
      <div class="hero-win-list">
        ${
          rows.length
            ? rows
                .map((row, index) => {
                  const leaderClass = index === 0 ? " leader" : "";
                  const rankClass =
                    index === 0 ? (kind === "highest" ? " winner" : " loser") : "";
                  return `<button class="hero-win-row${leaderClass}" data-action="open-hero-win" data-hero-key="${escapeHtml(
                    row.key
                  )}">
                    <span class="bomb-rank${rankClass}">${String(
                      index + 1
                    ).padStart(2, "0")}</span>
                    <div class="hero-win-identity">
                      ${championIconMarkup({
                        championName: row.hero,
                        championPortrait: row.championPortrait,
                      })}
                      <div>
                        <strong>${escapeHtml(row.hero)}</strong>
                        <span>${row.picks} 次出场</span>
                      </div>
                    </div>
                    <div class="hero-win-record">
                      <strong>${row.wins}-${row.losses}</strong>
                      <span>红包胜 - 负</span>
                    </div>
                    <div class="hero-win-track" aria-hidden="true">
                      <span style="width:${Math.max(
                        0,
                        Math.min(100, row.winRate * 100)
                      )}%"></span>
                    </div>
                    <strong class="hero-win-rate ${
                      row.winRate >= 0.5 ? "positive" : "negative"
                    }">${formatPercent(row.winRate, 0)}</strong>
                    ${icon("chevron")}
                  </button>`;
                })
                .join("")
            : `<div class="empty-state"><div class="empty-icon">${icon(
                "trophy"
              )}</div><strong>样本还不够</strong><span>英雄至少出场 ${minPicks} 次后进入榜单。</span></div>`
        }
      </div>
      <div class="panel-footer">
        <span>${escapeHtml(footer)}</span>
        <span class="tag ${tone}">${escapeHtml(
          kind === "highest" ? "红榜" : "黑榜"
        )}</span>
      </div>
    </section>`;
  }

  function heroWinRateMarkup(stats) {
    const excluded = stats.rows.length - stats.qualifying.length;
    return `<div class="section-row">
        <div><h2>英雄红包胜率榜</h2><p>完整五人红包局拿到该英雄时，所在楼层队成为最高有效伤害队的比例 · 至少出场 ${stats.minPicks} 次，同胜率优先看出场更多</p></div>
        <span class="tag blue">${stats.matches} 局已结算 · ${stats.picks} 次选择</span>
      </div>
      <div class="hero-win-board-grid">
        ${heroWinRatePanelMarkup({
          kind: "highest",
          title: "红包胜率最高",
          subtitle: "拿到后所在楼层队成为最高伤害队次数最多",
          rows: stats.highest,
          footer: "红包胜按楼层队有效伤害结算判定，不是游戏胜负。",
          minPicks: stats.minPicks,
        })}
        ${heroWinRatePanelMarkup({
          kind: "lowest",
          title: "红包胜率最低",
          subtitle: "拿到后所在楼层队很少成为最高伤害队",
          rows: stats.lowest,
          minPicks: stats.minPicks,
          footer: excluded
            ? `另有 ${excluded} 个英雄因出场不足 ${stats.minPicks} 次未入榜。`
            : "全部英雄均已达到样本门槛。",
        })}
      </div>
      <details class="hero-win-all">
        <summary>
          <span><strong>查看全部 ${stats.ranking.length} 个达标英雄</strong><small>点击任意英雄展开全部具体对局</small></span>
          ${icon("chevron")}
        </summary>
        <div class="table-shell">
          <table class="data-table hero-win-all-table">
            <thead><tr><th>排名</th><th>英雄</th><th class="text-right">出场</th><th class="text-right">红包胜 - 负</th><th class="text-right">红包胜率</th></tr></thead>
            <tbody>
              ${stats.ranking
                .map(
                  (row, index) => `<tr class="clickable-row" data-action="open-hero-win" data-hero-key="${escapeHtml(
                    row.key
                  )}">
                    <td class="mono muted">${String(index + 1).padStart(
                      2,
                      "0"
                    )}</td>
                    <td><div class="hero-win-table-name">${championIconMarkup({
                      championName: row.hero,
                      championPortrait: row.championPortrait,
                    })}<strong>${escapeHtml(row.hero)}</strong></div></td>
                    <td class="text-right mono">${row.picks}</td>
                    <td class="text-right mono">${row.wins} - ${row.losses}</td>
                    <td class="text-right"><strong class="mono ${
                      row.winRate >= 0.5 ? "positive" : "negative"
                    }">${formatPercent(row.winRate, 0)}</strong></td>
                  </tr>`
                )
                .join("")}
            </tbody>
          </table>
        </div>
      </details>`;
  }

  function heroLuckMarkup(luck) {
    const version = luck.source.version
      ? `v${luck.source.version}`
      : "当前榜单";
    const updatedDate = luck.source.updatedAt
      ? String(luck.source.updatedAt).slice(0, 10)
      : "";
    const sourceBits = [version, updatedDate ? `更新 ${updatedDate}` : ""]
      .filter(Boolean)
      .join(" · ");
    const heroBadge = luck.heroCount ? `${luck.heroCount} 名英雄` : "暂无榜单";

    if (!luck.rows.length) {
      return `<div class="section-row">
        <div><h2>英雄运势榜</h2><p>根据 Hexdata 英雄平均伤害排行统计完整五人局</p></div>
        <span class="tag gold">${heroBadge}</span>
      </div>
      <section class="panel"><div class="empty-state"><strong>还没有可匹配的英雄运势数据</strong><span>需要完整五人局，并让英雄名与 Hexdata 榜单匹配。</span></div></section>`;
    }

    const maxRelativeLuck = Math.max(
      1,
      ...luck.relativeRanking.map((row) => Math.abs(row.relativeLuck))
    );
    const relativeWidth = (value) => {
      const width = Math.abs(Number(value) || 0);
      if (width < 0.05) return 0;
      return Math.min(50, Math.max(3, (width / maxRelativeLuck) * 50));
    };
    const sourceLink =
      luck.source.url && luck.source.name
        ? `<a class="luck-source-link" href="${escapeHtml(
            luck.source.url
          )}" target="_blank" rel="noreferrer">数据来源：${escapeHtml(
            luck.source.name
          )} 英雄平均伤害榜</a>`
        : "";

    return `<div class="section-row">
        <div><h2>英雄运势榜</h2><p>谁最幸运 / 谁最倒霉 · 只统计五人完整战绩，只看抽到英雄的强度，不混入实际发挥或红包收支</p></div>
        <span class="tag gold">${heroBadge} · ${escapeHtml(version)}</span>
      </div>
      <div class="luck-board-grid">
        <section class="panel luck-main-panel">
          <div class="panel-header">
            <div class="panel-title">
              <h2>全英雄幸运值</h2>
              <p>主榜 · ${luck.completeMatches} 局完整五人局，${luck.matchedPicks}/${luck.totalPicks} 次英雄已匹配</p>
            </div>
            <span class="tag gold">主排行</span>
          </div>
          <div class="luck-ranking-list">
            ${luck.rows
              .map((row, index) => {
                const expanded = ui.luckExpandedPlayer === row.player.id;
                const isBest = index === 0;
                const isWorst = index === luck.rows.length - 1;
                const subtitle = isBest
                  ? "最幸运"
                  : isWorst
                    ? "最倒霉"
                    : `全局第 ${index + 1} 名`;
                return `<div class="luck-player-block${
                  expanded ? " expanded" : ""
                }">
                  <button class="luck-player-row" data-action="toggle-luck-player" data-player-id="${escapeHtml(
                    row.player.id
                  )}" aria-expanded="${expanded}">
                    <span class="bomb-rank ${
                      isBest ? "winner" : isWorst ? "loser" : ""
                    }">${String(index + 1).padStart(2, "0")}</span>
                    ${playerCell(
                      row.player,
                      `${subtitle} · ${row.rankedPicks} 局样本`
                    )}
                    <div class="luck-player-score">
                      <strong class="${
                        row.luckScore >= 50 ? "positive" : "negative"
                      }">${row.luckScore.toFixed(1)}</strong>
                      <span>全局强度</span>
                      <div class="luck-score-track"><span style="width:${Math.max(
                        0,
                        Math.min(100, row.luckScore)
                      )}%"></span></div>
                    </div>
                    <div class="luck-player-metric luck-player-relative">
                      <strong class="${luckRelativeTone(
                        row.relativeLuck
                      )}">${formatSigned(row.relativeLuck)}</strong>
                      <span>相对运势</span>
                    </div>
                    <div class="luck-player-metric luck-player-average">
                      <strong>${row.avgRank.toFixed(1)}</strong>
                      <span>平均名次</span>
                    </div>
                    <span class="luck-player-chevron">${icon("chevron")}</span>
                  </button>
                  ${expanded ? heroLuckDetailMarkup(row, luck.heroCount) : ""}
                </div>`;
              })
              .join("")}
          </div>
          <div class="panel-footer">
            <span>点击任意玩家，展开全部 ${luck.completeMatches} 局英雄选择。</span>
            <span class="tag ${luck.unrankedPicks ? "bad" : "good"}">${
              luck.unrankedPicks
                ? `${luck.unrankedPicks} 次未上榜`
                : "全部匹配"
            }</span>
          </div>
        </section>

        <aside class="panel luck-relative-panel">
          <div class="panel-header">
            <div class="panel-title">
              <h2>当局相对运势</h2>
              <p>副榜 · 自己强度百分位 - 本局五人平均</p>
            </div>
            <span class="tag blue">副排行</span>
          </div>
          <div class="luck-relative-list">
            ${luck.relativeRanking
              .map((row, index) => {
                const tone = luckRelativeTone(row.relativeLuck);
                return `<div class="luck-relative-row">
                  <span class="bomb-rank ${
                    index === 0 ? "winner" : ""
                  }">${String(index + 1).padStart(2, "0")}</span>
                  <div class="luck-relative-person">
                    ${avatarMarkup(row.player)}
                    <strong>${escapeHtml(row.player.gameName)}</strong>
                  </div>
                  <div class="luck-relative-track" aria-hidden="true">
                    <span class="${tone}" style="--relative-width:${relativeWidth(
                      row.relativeLuck
                    ).toFixed(1)}%"></span>
                  </div>
                  <strong class="luck-relative-value ${tone}">${formatSigned(
                    row.relativeLuck
                  )}</strong>
                </div>`;
              })
              .join("")}
          </div>
          <div class="luck-method-note">
            <div class="luck-formula-line">
              <span>全局幸运值</span>
              <code>(英雄总数 - 名次) / (英雄总数 - 1) × 100</code>
            </div>
            <div class="luck-formula-line">
              <span>相对运势</span>
              <code>自己百分位 - 当局五人平均百分位</code>
            </div>
            <p>全局值越高，长期抽到的英雄输出上限越高；相对值大于 0，说明平均比同桌人占英雄便宜。</p>
            ${sourceLink}
            <small>${escapeHtml(sourceBits)}${
              luck.source.medianAvgDamage
                ? ` · 榜单中位场均伤害 ${formatInt(
                    luck.source.medianAvgDamage
                  )}`
                : ""
            }</small>
          </div>
        </aside>
      </div>
      ${turnoverBoardMarkup(luck)}`;
  }

  function bombPlayerStats(entries) {
    const players = new Map();

    for (const entry of entries) {
      if (trackedPlayers(entry.match).length !== 5) continue;
      const redPacketResult = playerRedPacketResult(
        entry.match,
        entry.player.id
      );
      if (!redPacketResult) continue;
      const bombAugments = entry.augments.filter((augment) =>
        BOMB_AUGMENT_IDS.has(augment.id)
      );
      if (!bombAugments.length) continue;

      const row = players.get(entry.player.id) || {
        player: state.players.find(
          (player) => player.id === entry.player.id
        ) || entry.player,
        games: 0,
        picks: 0,
        wins: 0,
        losses: 0,
        augmentCounts: new Map(),
        entries: [],
      };
      row.games += 1;
      row.picks += bombAugments.length;
      if (redPacketResult.win) row.wins += 1;
      else row.losses += 1;
      for (const augment of bombAugments) {
        row.augmentCounts.set(
          augment.id,
          (row.augmentCounts.get(augment.id) || 0) + 1
        );
      }
      row.entries.push({
        match: entry.match,
        player: entry.player,
        augments: bombAugments,
        win: redPacketResult.win,
        teamLabel: redPacketResult.teamLabel,
        effectiveDamage: redPacketResult.effectiveDamage,
      });
      players.set(entry.player.id, row);
    }

    return [...players.values()]
      .map((row) => {
        const netWins = row.wins - row.losses;
        return {
          ...row,
          netWins,
          winRate: row.wins / row.games,
          entries: [...row.entries].sort(
            (a, b) => b.match.gameCreation - a.match.gameCreation
          ),
          favoriteAugments: [...row.augmentCounts.entries()]
            .sort((a, b) => b[1] - a[1])
            .map(([augmentId, count]) => ({
              augment: augmentMeta(augmentId),
              count,
            })),
        };
      })
      .sort(
        (a, b) =>
          b.picks - a.picks ||
          b.netWins - a.netWins ||
          b.wins - a.wins ||
          a.player.id.localeCompare(b.player.id)
      );
  }

  function teamGapHighlights() {
    const rows = state.matches
      .filter((match) => match.settlement?.status === "settled")
      .map((match) => {
        const teams = [...(match.settlement?.teams || [])].sort(
          (a, b) => b.effectiveDamage - a.effectiveDamage
        );
        if (teams.length < 3) return null;
        return {
          match,
          highest: teams[0],
          middle: teams[1],
          lowest: teams[2],
          gap: teams[0].effectiveDamage - teams[2].effectiveDamage,
        };
      })
      .filter(Boolean)
      .sort(
        (a, b) =>
          a.gap - b.gap || b.match.gameCreation - a.match.gameCreation
      );
    if (!rows.length) return { tightest: null, widest: null };
    return {
      tightest: rows[0],
      widest: [...rows].sort(
        (a, b) =>
          b.gap - a.gap || b.match.gameCreation - a.match.gameCreation
      )[0],
    };
  }

  function teamGapRecordMarkup(record, title, tone) {
    if (!record) return "";
    return `<button class="fun-record-card ${tone}" data-action="open-match" data-match-id="${escapeHtml(
      record.match.id
    )}">
      <div class="fun-record-top">
        <span class="eyebrow">${escapeHtml(title)}</span>
        <span class="tag ${tone === "tight" ? "good" : "flame"}">${tone === "tight" ? "最焦灼" : "最悬殊"}</span>
      </div>
      <div class="fun-record-number">${formatInt(record.gap)}<small>三队有效伤害差</small></div>
      <div class="fun-record-teams">
        <div><span>最高 · ${escapeHtml(record.highest.label.replaceAll(" ", ""))}</span><strong>${formatInt(record.highest.effectiveDamage)}</strong></div>
        <span class="fun-vs">VS</span>
        <div><span>最低 · ${escapeHtml(record.lowest.label.replaceAll(" ", ""))}</span><strong>${formatInt(record.lowest.effectiveDamage)}</strong></div>
      </div>
      <div class="fun-record-foot"><span>${escapeHtml(formatDate(record.match.gameCreation, true))}</span><span>点击查看结算 ${icon("chevron")}</span></div>
    </button>`;
  }

  function playerDuoStats() {
    const pairs = new Map();
    const playersById = new Map(
      state.players.map((player) => [player.id, player])
    );

    for (const match of state.matches) {
      if (match.settlement?.status !== "settled") continue;
      for (const team of match.settlement.teams || []) {
        if (team.members.length !== 2) continue;
        const ids = team.members
          .map((member) => member.player.id)
          .sort((a, b) => a.localeCompare(b));
        const key = ids.join("|");
        const row = pairs.get(key) || {
          ids,
          players: ids.map((id) => playersById.get(id)).filter(Boolean),
          games: 0,
          wins: 0,
        };
        row.games += 1;
        if (match.settlement.transfer?.winningTeamId === team.id) {
          row.wins += 1;
        }
        pairs.set(key, row);
      }
    }

    return [...pairs.values()]
      .map((row) => ({
        ...row,
        winRate: row.games ? row.wins / row.games : 0,
      }))
      .sort(
        (a, b) =>
          b.winRate - a.winRate ||
          b.games - a.games ||
          a.ids.join("|").localeCompare(b.ids.join("|"))
      );
  }

  function pairRecordMarkup(pair, title, tone) {
    if (!pair) return "";
    return `<article class="fun-record-card ${tone}">
      <div class="fun-record-top">
        <span class="eyebrow">${escapeHtml(title)}</span>
        <span class="tag ${tone === "pair-best" ? "good" : "bad"}">${tone === "pair-best" ? "红包胜率最高" : "红包胜率最低"}</span>
      </div>
      <div class="fun-pair-record-main">
        <div class="fun-pair-record-icons">${pair.players.map((player) => avatarMarkup(player, "large")).join("")}</div>
        <div><strong class="${pair.winRate >= 0.5 ? "positive" : "negative"}">${formatPercent(pair.winRate, 0)}</strong><span>${pair.games} 次 · ${pair.wins} 胜</span></div>
      </div>
      <div class="fun-pair-record-names">${pair.players.map((player) => `<span>${escapeHtml(player.gameName)}</span>`).join("<i>+</i>")}</div>
      <div class="fun-record-foot"><span>${pair.games} 次组队 · 成为最高伤害队 ${pair.wins} 次</span><span>玩家双人组</span></div>
    </article>`;
  }

  function renderLegacyFun() {
    const entries = trackedAugmentEntries();
    if (!entries.length) {
      return `<section class="panel"><div class="empty-state"><div class="empty-icon">${icon(
        "flame"
      )}</div><strong>还没有海克斯数据</strong><span>同步完整对局后会自动统计。</span></div></section>`;
    }

    const stats = aggregateAugments(entries);
    const totalPicks = entries.reduce(
      (sum, entry) => sum + entry.augments.length,
      0
    );
    const averagePicks = totalPicks / entries.length;
    const topPicked = stats
      .slice()
      .sort(
        (a, b) =>
          b.picks - a.picks ||
          b.winRate - a.winRate ||
          a.augment.name.localeCompare(b.augment.name, "zh-CN")
      )
      .slice(0, 8);
    const minWinRatePicks = ui.augmentRarity === "all" ? 3 : 2;
    const rarityFiltered = stats.filter((row) => {
      if (ui.augmentRarity === "all") return true;
      return augmentRarityInfo(row.augment.rarity).tone === ui.augmentRarity;
    });
    const winRateRanking = rarityFiltered
      .filter((row) => row.picks >= minWinRatePicks)
      .sort(
        (a, b) =>
          b.winRate - a.winRate ||
          b.picks - a.picks ||
          a.augment.name.localeCompare(b.augment.name, "zh-CN")
      )
      .slice(0, 12);
    const prismaticStats = stats
      .filter((row) => row.augment.rarity === "kPrismatic")
      .sort(
        (a, b) =>
          b.picks - a.picks ||
          b.winRate - a.winRate ||
          a.augment.name.localeCompare(b.augment.name, "zh-CN")
      );
    const prismaticBestRate = prismaticStats
      .filter((row) => row.picks >= 2)
      .sort(
        (a, b) =>
          b.winRate - a.winRate ||
          b.picks - a.picks ||
          a.augment.name.localeCompare(b.augment.name, "zh-CN")
      )
      .slice(0, 4);
    const pairCandidates = augmentPairStats(entries).filter(
      (pair) => pair.picks >= 2
    );
    const pairs = [...pairCandidates]
      .sort(
        (a, b) =>
          b.smoothedWinRate - a.smoothedWinRate ||
          b.picks - a.picks ||
          a.ids[0] - b.ids[0]
      )
      .slice(0, 8);
    const playerDuoRows = playerDuoStats();
    const highestPlayerPair = playerDuoRows[0];
    const lowestPlayerPair = [...playerDuoRows].sort(
      (a, b) =>
        a.winRate - b.winRate ||
        b.games - a.games ||
        a.ids.join("|").localeCompare(b.ids.join("|"))
    )[0];
    const gapHighlights = teamGapHighlights();
    const preferences = personalAugmentPreferences(entries);
    const bombRows = bombPlayerStats(entries);
    const luck = heroLuckStats();
    const heroWinRates = heroWinRateStats();
    const maxPrismaticPicks = Math.max(
      ...prismaticStats.map((row) => row.picks),
      1
    );

    return `
      <section class="method-card fun-hero">
        <div class="eyebrow">HEX AUGMENT LAB</div>
        <h2>海克斯实验室</h2>
        <p>统计范围是已结算的完整五人红包局。红包胜率按“选到该海克斯的玩家所在楼层队是否为最高有效伤害队”计算，双海克斯组合使用贝叶斯平滑排序，避免两次全胜直接封神。</p>
        <div class="fun-stat-strip">
          <span><strong>${entries.length}</strong> 条玩家对局记录</span>
          <span><strong>${totalPicks}</strong> 次海克斯选择</span>
          <span><strong>${stats.length}</strong> 个不同海克斯</span>
          <span><strong>${averagePicks.toFixed(1)}</strong> 个 / 人 / 局</span>
        </div>
      </section>

      ${heroWinRateMarkup(heroWinRates)}
      ${heroLuckMarkup(luck)}

      <div class="section-row">
        <div><h2>趣味之最</h2><p>四则来自真实对局的纪录</p></div>
        <span class="tag gold">车队纪录</span>
      </div>
      <div class="fun-record-grid">
        ${teamGapRecordMarkup(
          gapHighlights.tightest,
          "队伍差距最小",
          "tight"
        )}
        ${teamGapRecordMarkup(gapHighlights.widest, "队伍差距最大", "wide")}
        ${pairRecordMarkup(
          highestPlayerPair,
          "玩家组合红包胜率最高",
          "pair-best"
        )}
        ${pairRecordMarkup(
          lowestPlayerPair,
          "玩家组合红包胜率最低",
          "pair-worst"
        )}
      </div>

      <div class="section-row">
        <div><h2>玩家双人组红包胜率榜</h2><p>1楼+2楼、4楼+5楼成为本局最高伤害队的比例</p></div>
        <span class="tag blue">${playerDuoRows.length} 组</span>
      </div>
      <section class="panel">
        <div class="player-duo-list">
          ${playerDuoRows
            .map(
              (row, index) => `<div class="player-duo-row">
                <span class="bomb-rank ${index === 0 ? "winner" : ""}">${String(
                  index + 1
                ).padStart(2, "0")}</span>
                <div class="player-duo-people">
                  ${row.players
                    .map(
                      (player) => `<span class="player-duo-person">${avatarMarkup(
                        player
                      )}<strong>${escapeHtml(player.gameName)}</strong></span>`
                    )
                    .join(`<i>+</i>`)}
                </div>
                <div class="player-duo-track"><span style="width:${row.winRate * 100}%"></span></div>
                <div class="bomb-metric"><strong>${row.games}</strong><span>组队</span></div>
                <div class="bomb-metric"><strong>${row.wins}</strong><span>最高队</span></div>
                <strong class="player-duo-rate ${row.winRate >= 0.5 ? "positive" : "negative"}">${formatPercent(
                  row.winRate,
                  0
                )}</strong>
              </div>`
            )
            .join("")}
        </div>
      </section>

      <div class="section-row">
        <div><h2>谁最会炸</h2><p>俯冲轰炸、小丑学院、鲨鱼诱饵 · 只统计完整五人红包局</p></div>
        <span class="tag flame">选取次数榜</span>
      </div>
      <section class="panel bomb-ranking-panel">
        <div class="bomb-target-strip">
          ${BOMB_AUGMENTS.map(
            (augment) => `<button class="bomb-target" data-action="open-augment" data-augment-id="${augment.id}">
              ${augmentIconMarkup(augment, "large")}
              <div><strong>${escapeHtml(augment.name)}</strong><span>${augmentRarityInfo(augment.rarity).label}</span></div>
            </button>`
          ).join("")}
          <div class="bomb-formula">
            <strong>三海克斯选取次数优先</strong>
            <span>按三个目标海克斯的总选取次数排名，次数相同再看红包净胜场</span>
          </div>
        </div>
        <div class="bomb-ranking-list">
          ${bombRows
            .map(
              (row, index) => `<button class="bomb-rank-row" data-action="open-bomb-player" data-player-id="${escapeHtml(
                row.player.id
              )}">
                <span class="bomb-rank ${index === 0 ? "winner" : ""}">${String(index + 1).padStart(2, "0")}</span>
                ${playerCell(row.player, index === 0 ? "轰炸王" : `${row.games} 局触发`)}
                <div class="bomb-augment-stack">
                  ${row.favoriteAugments
                    .slice(0, 3)
                    .map(
                      (favorite) => `<span class="bomb-augment-pill">${augmentIconMarkup(favorite.augment)}<span>${escapeHtml(favorite.augment.name)} ×${favorite.count}</span></span>`
                    )
                    .join("")}
                </div>
                <div class="bomb-metric"><strong>${row.wins}-${row.losses}</strong><span>红包胜-负</span></div>
                <div class="bomb-metric"><strong>${formatPercent(row.winRate, 1)}</strong><span>红包胜率</span></div>
                <div class="bomb-score-box">
                  <strong>${row.picks}</strong>
                  <span>选取次数</span>
                </div>
                ${icon("chevron")}
              </button>`
            )
            .join("")}
        </div>
        <div class="panel-footer">
          <span>当前有 ${bombRows.reduce(
            (sum, row) => sum + row.games,
            0
          )} 局完整五人红包局触发了目标海克斯，点击成员可查看逐局明细。</span>
          <span class="tag ${bombRows.length ? "flame" : ""}">${BOMB_AUGMENTS.length} 个海克斯</span>
        </div>
      </section>

      <div class="section-row">
        <div><h2>最常选择</h2><p>车队成员最喜欢拿到的海克斯</p></div>
        <span class="tag flame">${topPicked.length} 个热门</span>
      </div>
      <div class="augment-card-grid">
        ${topPicked
          .map(
            (row, index) => `<button class="augment-card" data-action="open-augment" data-augment-id="${row.augment.id}">
              <span class="augment-rank">${String(index + 1).padStart(2, "0")}</span>
              ${augmentIconMarkup(row.augment, "large")}
              <div class="augment-card-copy">
                <strong>${escapeHtml(row.augment.name)}</strong>
                <span>${augmentRarityInfo(row.augment.rarity).label} · ${row.picks} 次 · 红包胜率 ${formatPercent(row.winRate, 0)}</span>
              </div>
              <span class="augment-card-arrow">${icon("chevron")}</span>
            </button>`
          )
          .join("")}
      </div>

      <div class="two-columns fun-analysis-grid">
        <section class="panel">
          <div class="panel-header">
            <div class="panel-title"><h2>高红包胜率海克斯</h2><p>${ui.augmentRarity === "all" ? "至少使用 3 次" : "至少使用 2 次"}才进入榜单</p></div>
            <div class="segmented-control augment-rarity-filter">
              ${[
                ["all", "全部"],
                ["silver", "白银"],
                ["gold", "黄金"],
                ["prismatic", "棱彩"],
              ]
                .map(
                  ([value, label]) => `<button class="${ui.augmentRarity === value ? "active" : ""}" data-action="augment-rarity" data-rarity="${value}">${label}</button>`
                )
                .join("")}
            </div>
          </div>
          <div class="table-shell">
            <table class="data-table augment-rate-table">
              <thead><tr><th>海克斯</th><th>品质</th><th class="text-right">选取</th><th class="text-right">红包胜率</th></tr></thead>
              <tbody>
                ${
                  winRateRanking.length
                    ? winRateRanking
                        .map(
                          (row) => `<tr class="clickable-row" data-action="open-augment" data-augment-id="${row.augment.id}">
                            <td><div class="augment-table-name">${augmentIconMarkup(row.augment)}<strong>${escapeHtml(row.augment.name)}</strong></div></td>
                            <td><span class="tag ${augmentRarityInfo(row.augment.rarity).tone}">${augmentRarityInfo(row.augment.rarity).label}</span></td>
                            <td class="text-right mono">${row.picks}</td>
                            <td class="text-right"><strong class="mono ${row.winRate >= 0.5 ? "positive" : "negative"}">${formatPercent(row.winRate, 0)}</strong><div class="mini-bar" style="margin-left:auto;margin-top:4px;width:52px"><span style="width:${row.winRate * 100}%"></span></div></td>
                          </tr>`
                        )
                        .join("")
                    : `<tr><td colspan="4"><div class="empty-state" style="min-height:120px"><span>当前品质的样本还不够。</span></div></td></tr>`
                }
              </tbody>
            </table>
          </div>
        </section>

        <section class="panel">
          <div class="panel-header"><div class="panel-title"><h2>最佳双海克斯组合</h2><p>至少出现 2 次，按平滑红包胜率排序</p></div><span class="tag prismatic">${pairs.length} 组</span></div>
          <div class="augment-pair-list">
            ${pairs
              .map(
                (pair, index) => `<div class="augment-pair-row">
                  <span class="augment-rank">${String(index + 1).padStart(2, "0")}</span>
                  <div class="augment-pair-icons">${pair.augments.map((augment) => augmentIconMarkup(augment)).join("")}</div>
                  <div class="augment-pair-copy"><strong>${pair.augments.map((augment) => escapeHtml(augment.name)).join(" + ")}</strong><span>${pair.picks} 次 · ${pair.wins} 次红包胜</span></div>
                  <strong class="mono ${pair.winRate >= 0.5 ? "positive" : "negative"}">${formatPercent(pair.winRate, 0)}</strong>
                </div>`
              )
              .join("") || `<div class="empty-state"><span>双海克斯样本还不够。</span></div>`}
          </div>
        </section>
      </div>

      <div class="section-row"><div><h2>棱彩海克斯表现</h2><p>棱彩选择次数与红包胜率</p></div><span class="tag prismatic">${prismaticStats.length} 个棱彩</span></div>
      <div class="two-columns fun-prismatic-grid">
        <section class="panel">
          <div class="panel-header"><div class="panel-title"><h2>最常出现的棱彩</h2><p>按选取次数排序</p></div></div>
          <div class="augment-performance-list">
            ${prismaticStats
              .slice(0, 8)
              .map(
                (row) => `<button class="augment-performance-row" data-action="open-augment" data-augment-id="${row.augment.id}">
                  ${augmentIconMarkup(row.augment, "large")}
                  <div class="augment-performance-copy"><strong>${escapeHtml(row.augment.name)}</strong><span>${row.picks} 次 · 红包胜率 ${formatPercent(row.winRate, 0)}</span><div class="augment-popularity-bar"><span style="width:${(row.picks / maxPrismaticPicks) * 100}%"></span></div></div>
                  <span class="mono ${row.winRate >= 0.5 ? "positive" : "negative"}">${formatPercent(row.winRate, 0)}</span>
                </button>`
              )
              .join("")}
          </div>
        </section>
        <section class="panel">
          <div class="panel-header"><div class="panel-title"><h2>棱彩高红包胜率</h2><p>至少出现 2 次</p></div></div>
          <div class="augment-performance-list">
            ${prismaticBestRate
              .map(
                (row, index) => `<button class="augment-performance-row ranked" data-action="open-augment" data-augment-id="${row.augment.id}">
                  <span class="augment-rank">${String(index + 1).padStart(2, "0")}</span>
                  ${augmentIconMarkup(row.augment)}
                  <div class="augment-performance-copy"><strong>${escapeHtml(row.augment.name)}</strong><span>${row.picks} 次 · ${row.wins} 次红包胜</span></div>
                  <strong class="mono ${row.winRate >= 0.5 ? "positive" : "negative"}">${formatPercent(row.winRate, 0)}</strong>
                </button>`
              )
              .join("")}
          </div>
        </section>
      </div>

      <div class="section-row"><div><h2>个人海克斯偏好</h2><p>每位成员最常选的海克斯</p></div></div>
      <div class="augment-preference-grid">
        ${preferences
          .map(
            (preference) => `<section class="panel augment-preference-card">
              <div class="profile-top">
                ${avatarMarkup(preference.player)}
                <div><strong>${escapeHtml(preference.player.gameName)}</strong><span>${preference.games} 局 · ${preference.choices} 次选择</span></div>
              </div>
              <div class="augment-preference-list">
                ${preference.favorites
                  .map(
                    (favorite) => `<button class="augment-preference-row" data-action="open-augment" data-augment-id="${favorite.augment.id}">
                      ${augmentIconMarkup(favorite.augment)}
                      <div><strong>${escapeHtml(favorite.augment.name)}</strong><span>${favorite.picks} 次 · 红包胜率 ${formatPercent(favorite.winRate, 0)}</span></div>
                      ${icon("chevron")}
                    </button>`
                  )
                  .join("")}
              </div>
            </section>`
          )
          .join("")}
      </div>
    `;
  }

  function renderPureDataOverview() {
    const stats = groupPlayerStats();
    const totalDamage = stats.reduce(
      (sum, player) => sum + player.stats.totalDamage,
      0
    );
    const months = new Map();
    for (const match of state.matches) {
      const key = formatDate(match.gameCreation).slice(0, 7);
      const players = trackedPlayers(match);
      const matchTotal = players.reduce((sum, player) => sum + (player.damage || 0), 0);
      const best = players.slice().sort((a, b) => b.damage - a.damage)[0];
      const row = months.get(key) || {
        games: 0,
        totalDamage: 0,
        players: 0,
        highest: 0,
        highestLabel: "",
      };
      row.games += 1;
      row.totalDamage += matchTotal;
      row.players += players.length;
      if ((best?.damage || 0) > row.highest) {
        row.highest = best.damage;
        row.highestLabel = `${best.gameName} · ${best.championName}`;
      }
      months.set(key, row);
    }
    const highestGame = state.matches
      .map((match) => {
        const best = trackedPlayers(match)
          .slice()
          .sort((a, b) => b.damage - a.damage)[0];
        return { match, best };
      })
      .sort((a, b) => (b.best?.damage || 0) - (a.best?.damage || 0))[0];

    return `
      <div class="kpi-grid">
        <article class="kpi-card"><div class="kpi-card-head"><span>历史五人局</span><span class="kpi-icon">${icon("swords")}</span></div><div class="kpi-value">${state.matches.length}<small>局</small></div><div class="kpi-note">全部计入纯实力统计，没有红包流水</div></article>
        <article class="kpi-card"><div class="kpi-card-head"><span>车队累计伤害</span><span class="kpi-icon coral">${icon("flame")}</span></div><div class="kpi-value">${formatInt(totalDamage)}</div><div class="kpi-note">${stats.length} 名成员的历史实际输出总和</div></article>
        <article class="kpi-card"><div class="kpi-card-head"><span>单局最高伤害</span><span class="kpi-icon gold">${icon("trophy")}</span></div><div class="kpi-value">${formatInt(highestGame?.best?.damage || 0)}</div><div class="kpi-note">${escapeHtml(highestGame?.best?.gameName || "")} · ${escapeHtml(highestGame?.best?.championName || "")}</div></article>
        <article class="kpi-card"><div class="kpi-card-head"><span>有循环数据的月份</span><span class="kpi-icon blue">${icon("calendar")}</span></div><div class="kpi-value">${months.size}<small>个月</small></div><div class="kpi-note">按开黑日期归属统计</div></article>
      </div>

      <div class="info-strip" style="margin:0 0 16px">${icon("info")}<span>这是纯实力数据总览：只统计英雄伤害、DPM、KDA、出场次数和海克斯表现，不计算任何红包金额或红包胜负。</span></div>

      <div class="section-row"><div><h2>月度伤害总览</h2><p>每月对局数、总伤害和最高单局表现</p></div><span class="tag blue">${months.size} 个月</span></div>
      <section class="panel">
        <div class="table-shell"><table class="data-table">
          <thead><tr><th>月份</th><th class="text-right">对局</th><th class="text-right">总伤害</th><th class="text-right">场均总伤害</th><th class="text-right">单局最高</th><th>最高伤害纪录</th></tr></thead>
          <tbody>${[...months.entries()]
            .sort((a, b) => b[0].localeCompare(a[0]))
            .map(
              ([key, row]) => `<tr>
                <td><strong class="mono">${escapeHtml(key)}</strong></td>
                <td class="text-right mono">${row.games}</td>
                <td class="text-right mono">${formatInt(row.totalDamage)}</td>
                <td class="text-right mono">${formatInt(row.totalDamage / Math.max(row.players, 1))}</td>
                <td class="text-right mono">${formatInt(row.highest)}</td>
                <td class="small">${escapeHtml(row.highestLabel)}</td>
              </tr>`
            )
            .join("")}</tbody>
        </table></div>
      </section>

      <div class="section-row"><div><h2>成员纯数据榜</h2><p>按场均英雄伤害排序，不包含红包权重</p></div><span class="tag flame">真实数据</span></div>
      <section class="panel">
        <div class="table-shell"><table class="data-table">
          <thead><tr><th>排名</th><th>成员</th><th class="text-right">对局</th><th class="text-right">场均伤害</th><th class="text-right">累计伤害</th><th class="text-right">场均 DPM</th><th class="text-right">场均 KDA</th></tr></thead>
          <tbody>${stats
            .map(
              (player, index) => `<tr class="clickable-row" data-action="open-player" data-player-id="${escapeHtml(player.id)}">
                <td class="mono">${String(index + 1).padStart(2, "0")}</td>
                <td>${playerCell(player, `${player.stats.games} 局样本`)}</td>
                <td class="text-right mono">${player.stats.games}</td>
                <td class="text-right mono"><strong>${formatInt(player.stats.avgDamage)}</strong></td>
                <td class="text-right mono">${formatInt(player.stats.totalDamage)}</td>
                <td class="text-right mono">${formatInt(player.stats.avgDpm)}</td>
                <td class="text-right mono">${player.stats.avgKda.toFixed(2)}</td>
              </tr>`
            )
            .join("")}</tbody>
        </table></div>
      </section>
    `;
  }

  function renderPureDaily() {
    const groups = new Map();
    for (const match of state.matches) {
      const key = localDateKey(match.gameCreation);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(match);
    }
    const dates = [...groups.keys()].sort().reverse();
    if (!ui.dailyDate || !groups.has(ui.dailyDate)) {
      ui.dailyDate = dates[0] || localDateKey(new Date());
    }
    const selectedDate = ui.dailyDate;
    const dayMatches = groups.get(selectedDate) || [];
    const latestDate = dates[0] || selectedDate;
    const rows = state.players
      .map((player) => {
        let games = 0;
        let damage = 0;
        let dpm = 0;
        let kda = 0;
        for (const match of dayMatches) {
          const entry = trackedPlayers(match).find((item) => item.id === player.id);
          if (!entry) continue;
          games += 1;
          damage += entry.damage || 0;
          const minutes = Math.max((match.durationSeconds || 0) / 60, 0.1);
          dpm += (entry.damage || 0) / minutes;
          kda += entry.deaths === 0
            ? entry.kills + entry.assists
            : (entry.kills + entry.assists) / entry.deaths;
        }
        return {
          player,
          games,
          totalDamage: damage,
          avgDamage: games ? damage / games : 0,
          avgDpm: games ? dpm / games : 0,
          avgKda: games ? kda / games : 0,
        };
      })
      .filter((row) => row.games > 0)
      .sort((a, b) => b.totalDamage - a.totalDamage);
    const dayTotal = dayMatches.reduce(
      (sum, match) =>
        sum + trackedPlayers(match).reduce((inner, player) => inner + (player.damage || 0), 0),
      0
    );
    const bestSingle = dayMatches
      .map((match) => ({
        match,
        best: trackedPlayers(match)
          .slice()
          .sort((a, b) => b.damage - a.damage)[0],
      }))
      .sort((a, b) => (b.best?.damage || 0) - (a.best?.damage || 0))[0];
    const topAverage = rows.slice().sort((a, b) => b.avgDamage - a.avgDamage)[0];

    return `
      <section class="daily-toolbar panel">
        <div class="daily-date-nav">
          <button class="icon-button" data-action="daily-prev" aria-label="前一天" title="前一天">${icon("chevron", "flip-x")}</button>
          <div class="daily-date-display"><span>历史日期</span><strong>${escapeHtml(formatDateKeyLabel(selectedDate, true))}</strong></div>
          <button class="icon-button" data-action="daily-next" aria-label="后一天" title="后一天"${selectedDate >= latestDate ? " disabled" : ""}>${icon("chevron")}</button>
          <div class="field daily-date-field"><label class="sr-only" for="daily-date-input">选择日期</label><input id="daily-date-input" type="date" value="${escapeHtml(selectedDate)}" max="${escapeHtml(latestDate)}" /></div>
          <button class="ghost-button" data-action="daily-latest"${selectedDate === latestDate ? " disabled" : ""}>最新一天</button>
        </div>
        <div class="daily-toolbar-meta"><span class="tag ${dayMatches.length ? "blue" : ""}">${dayMatches.length} 局五人完整战绩</span></div>
      </section>

      <div class="kpi-grid">
        <article class="kpi-card"><div class="kpi-card-head"><span>当日对局</span><span class="kpi-icon blue">${icon("swords")}</span></div><div class="kpi-value">${dayMatches.length}<small>局</small></div><div class="kpi-note">全部计入纯实力统计</div></article>
        <article class="kpi-card"><div class="kpi-card-head"><span>当日总伤害</span><span class="kpi-icon coral">${icon("flame")}</span></div><div class="kpi-value">${formatInt(dayTotal)}</div><div class="kpi-note">当天所有成员实际英雄伤害合计</div></article>
        <article class="kpi-card"><div class="kpi-card-head"><span>当日场均最高</span><span class="kpi-icon gold">${icon("trophy")}</span></div><div class="kpi-value daily-player-value">${escapeHtml(topAverage?.player.gameName || "--")}</div><div class="kpi-note">${topAverage ? `场均 ${formatInt(topAverage.avgDamage)}` : "暂无数据"}</div></article>
        <article class="kpi-card"><div class="kpi-card-head"><span>当日最高单局</span><span class="kpi-icon">${icon("target")}</span></div><div class="kpi-value">${formatInt(bestSingle?.best?.damage || 0)}</div><div class="kpi-note">${escapeHtml(bestSingle?.best?.gameName || "--")} · ${escapeHtml(bestSingle?.best?.championName || "")}</div></article>
      </div>

      <div class="daily-layout">
        <section class="panel">
          <div class="panel-header"><div class="panel-title"><h2>成员当日数据</h2><p>按当日累计伤害排序</p></div><span class="tag">${rows.length} 人</span></div>
          <div class="table-shell"><table class="data-table">
            <thead><tr><th>成员</th><th class="text-right">对局</th><th class="text-right">累计伤害</th><th class="text-right">场均伤害</th><th class="text-right">DPM</th><th class="text-right">KDA</th></tr></thead>
            <tbody>${rows.length ? rows.map(row=>`<tr class="clickable-row" data-action="open-player" data-player-id="${escapeHtml(row.player.id)}">
              <td>${playerCell(row.player, `${row.games} 局`)}</td><td class="text-right mono">${row.games}</td><td class="text-right mono">${formatInt(row.totalDamage)}</td><td class="text-right mono"><strong>${formatInt(row.avgDamage)}</strong></td><td class="text-right mono">${formatInt(row.avgDpm)}</td><td class="text-right mono">${row.avgKda.toFixed(2)}</td>
            </tr>`).join("") : `<tr><td colspan="6"><div class="empty-state"><strong>当天没有记录</strong><span>选择其他历史日期查看。</span></div></td></tr>`}</tbody>
          </table></div>
        </section>
        <section class="panel">
          <div class="panel-header"><div class="panel-title"><h2>当日对局</h2><p>点击查看纯实力详情</p></div><span class="tag blue">${dayMatches.length} 局</span></div>
          ${dayMatches.length ? `<div class="day-match-list">${dayMatches.map(match=>{const best=trackedPlayers(match).slice().sort((a,b)=>b.damage-a.damage)[0];const total=trackedPlayers(match).reduce((sum,p)=>sum+(p.damage||0),0);return `<button class="day-match-row" data-action="open-match" data-match-id="${escapeHtml(match.id)}"><span class="day-match-time">${formatDate(match.gameCreation,true).split(" ").at(-1)}</span><div class="day-match-main"><strong>${escapeHtml(best?.gameName||"无")} · ${escapeHtml(best?.championName||"")}</strong><span>${formatDuration(match.durationSeconds)} · ${formatInt(best?.damage||0)} 伤害</span></div><span class="mono">${formatInt(total)}</span>${icon("chevron")}</button>`}).join("")}</div>` : `<div class="empty-state" style="min-height:180px"><strong>没有对局</strong><span>当天没有历史记录。</span></div>`}
        </section>
      </div>

      <div class="section-row"><div><h2>历史日期</h2><p>有五人完整战绩的日期</p></div><span class="tag">${dates.length} 天</span></div>
      <section class="panel"><div class="table-shell"><table class="data-table">
        <thead><tr><th>日期</th><th class="text-right">对局</th><th class="text-right">总伤害</th><th class="text-right">人均场均伤害</th><th></th></tr></thead>
        <tbody>${dates.map(key=>{const list=groups.get(key);const total=list.reduce((sum,m)=>sum+trackedPlayers(m).reduce((n,p)=>n+(p.damage||0),0),0);const samples=list.reduce((sum,m)=>sum+trackedPlayers(m).length,0);return `<tr class="clickable-row" data-action="daily-select" data-date="${escapeHtml(key)}"><td class="mono">${escapeHtml(key)}</td><td class="text-right mono">${list.length}</td><td class="text-right mono">${formatInt(total)}</td><td class="text-right mono">${formatInt(total/Math.max(samples,1))}</td><td class="text-right muted">${icon("chevron")}</td></tr>`}).join("")}</tbody>
      </table></div></section>
    `;
  }

  function purePerformanceEntries() {
    const entries = [];
    for (const match of state.matches) {
      const players = trackedPlayers(match);
      if (players.length !== 5) continue;
      const analysis = Core.analyzeMatch(match);
      for (const player of players) {
        const performance = analysis.players.find((item) => item.id === player.id);
        if (!performance) continue;
        const augmentIds = (player.augments || []).map(Number).filter((id) => id > 0);
        entries.push({
          match,
          player,
          augmentIds,
          augments: augmentIds.map(augmentMeta),
          pressure: performance.components?.pressure || 0,
          damage: player.damage || 0,
          dpm: performance.dpm || 0,
          kda: performance.kda || 0,
        });
      }
    }
    return entries;
  }

  function aggregatePureAugments(entries) {
    const rows = new Map();
    for (const entry of entries) {
      for (const augment of entry.augments) {
        const row = rows.get(augment.id) || {
          augment,
          picks: 0,
          pressure: 0,
          damage: 0,
          dpm: 0,
        };
        row.picks += 1;
        row.pressure += entry.pressure;
        row.damage += entry.damage;
        row.dpm += entry.dpm;
        rows.set(augment.id, row);
      }
    }
    return [...rows.values()].map((row) => ({
      ...row,
      avgPressure: row.pressure / row.picks,
      avgDamage: row.damage / row.picks,
      avgDpm: row.dpm / row.picks,
    }));
  }

  function voidReviewMarkup() {
    const review = Core.voidReviewStats(state.players, state.matches, {
      mode: "solo-five",
      settings: state.settings,
    });
    return `
      <section class="panel void-review-table-panel">
        <div class="panel-header"><div class="panel-title"><h2>成员流局影响明细</h2><p>点击成员查看对应流局；金额为按个人战规则模拟正常结算时本应收到的红包或少付的支出</p></div><span class="tag blue">${review.flowGames} 局流局 · ${review.settleableGames} 局可模拟</span></div>
        <div class="table-shell"><table class="data-table">
          <thead><tr><th>成员</th><th class="text-right">失去红包胜</th><th class="text-right">少收金额</th><th class="text-right">免发红包</th><th class="text-right">免付金额</th><th class="text-right">受影响流局</th></tr></thead>
          <tbody>${review.rows.map((row) => {
            const expanded = ui.voidExpandedPlayer === row.player.id;
            const affected = review.games.flatMap((entry) => {
              const won = entry.winners.find((item) => item.player.id === row.player.id);
              const paid = entry.payers.find((item) => item.player.id === row.player.id);
              if (won) return [{ entry, kind: "win", amount: won.amount }];
              if (paid) return [{ entry, kind: "pay", amount: paid.amount }];
              return [];
            });
            const detail = expanded ? `<tr class="void-player-detail-row"><td colspan="6"><div class="void-player-games">${affected.length ? affected.map((item) => `<button class="void-player-game" data-action="open-match" data-match-id="${escapeHtml(item.entry.match.id)}"><span class="void-player-game-main"><strong>${formatDate(item.entry.match.gameCreation, true)}</strong><small>${formatDuration(item.entry.match.durationSeconds)} · ${escapeHtml(item.entry.match.id)}</small></span><span class="tag ${item.kind === "win" ? "gold" : "coral"}">${item.kind === "win" ? `本该收 +${formatMoney(item.amount)}` : `本该发 -${formatMoney(item.amount)}`}</span>${icon("chevron")}</button>`).join("") : `<div class="empty-state" style="min-height:80px"><span>没有可模拟的受影响流局。</span></div>`}</div></td></tr>` : "";
            return `<tr class="clickable-row void-player-row${expanded ? " expanded" : ""}" data-action="toggle-void-player" data-player-id="${escapeHtml(row.player.id)}" aria-expanded="${expanded}">
              <td><div class="void-player-name">${playerCell(row.player, `${row.affectedGames} 局流局本会影响收支`)}<span class="void-player-toggle">${expanded ? "收起" : "查看对局"} ${icon("chevron")}</span></div></td>
              <td class="text-right mono"><strong>${row.missedWins}</strong> 次</td>
              <td class="text-right mono positive">${formatMoney(row.missedAmount)}</td>
              <td class="text-right mono"><strong>${row.avoidedPays}</strong> 次</td>
              <td class="text-right mono negative">${formatMoney(row.avoidedAmount)}</td>
              <td class="text-right mono">${row.affectedGames}</td>
            </tr>${detail}`;
          }).join("")}</tbody>
        </table></div>
      </section>
    `;
  }

  function voidReviewGamesMarkup() {
    const review = Core.voidReviewStats(state.players, state.matches, {
      mode: "solo-five",
      settings: state.settings,
    });
    return `
      <details class="hero-win-all void-review-games">
        <summary>
          <div><strong>流局具体对局</strong><small>展开查看每一场流局若按个人战正常结算，本该由谁收红包、由谁发红包</small></div>
          <span class="tag blue">${review.games.length} 局</span>
          ${icon("chevron")}
        </summary>
        <div class="table-shell"><table class="data-table">
          <thead><tr><th>时间 / 对局</th><th class="text-right">时长</th><th>若未流局 · 本该收红包</th><th>若未流局 · 本该发红包</th><th></th></tr></thead>
          <tbody>${review.games.map((entry) => `<tr class="clickable-row" data-action="open-match" data-match-id="${escapeHtml(entry.match.id)}">
            <td><strong class="mono">${formatDate(entry.match.gameCreation, true)}</strong><span class="hero-win-game-id">${escapeHtml(entry.match.id)}</span></td>
            <td class="text-right mono">${formatDuration(entry.match.durationSeconds)}</td>
            <td>${entry.winners.length ? entry.winners.map((item) => `<span class="tag gold void-person-tag">${escapeHtml(item.player.gameName)} +${formatMoney(item.amount)}</span>`).join("") : `<span class="tag">${entry.status === "tie" ? "伤害并列" : "无法模拟"}</span>`}</td>
            <td>${entry.payers.length ? entry.payers.map((item) => `<span class="tag coral void-person-tag">${escapeHtml(item.player.gameName)} -${formatMoney(item.amount)}</span>`).join("") : `<span class="small muted">${entry.winners.length ? "无人需要发红包" : "无法模拟个人战"}</span>`}</td>
            <td class="text-right muted">${icon("chevron")}</td>
          </tr>`).join("")}</tbody>
        </table></div>
      </details>
    `;
  }

  function soloLaneMarkup() {
    const lane = Core.soloLaneStats(state.players, state.matches, state.settings);
    const leader = lane.leader;
    const rateLeader = lane.rateLeader;
    return `
      <div class="section-row">
        <div><h2>单人路之王 · 三楼</h2><p>三楼个人伤害 ×2 单独成队，与 1+2 楼、4+5 楼比较有效伤害；历史版只在留有完整楼层的 12 月对局中统计</p></div>
        <span class="tag gold">三楼 ×2</span>
      </div>
      <div class="two-columns void-review-highlights solo-lane-highlights">
        <section class="panel">
          <div class="panel-header"><div class="panel-title"><h2>三楼红包胜场王</h2><p>三楼时所在单人队成为最高有效伤害队次数最多</p></div><span class="tag gold">${leader?.wins || 0} 胜</span></div>
          <div class="panel-body void-review-leader">
            ${leader ? avatarMarkup(leader.player, "large") : ""}
            <div><strong>${escapeHtml(leader?.player.gameName || "--")}</strong><span>${leader ? `三楼 ${leader.appearances} 次 · ${leader.wins} 胜 ${leader.losses} 负 · 三楼场均伤害 ${formatInt(leader.avgDamage)}` : "暂无完整楼层对局"}</span></div>
            <em>${leader?.wins || 0}<small>胜</small></em>
          </div>
        </section>
        <section class="panel">
          <div class="panel-header"><div class="panel-title"><h2>三楼胜率王</h2><p>至少结算 5 局三楼对局，按三楼红包胜率排序</p></div><span class="tag blue">${rateLeader ? formatPercent(rateLeader.winRate, 1) : "--"}</span></div>
          <div class="panel-body void-review-leader avoided">
            ${rateLeader ? avatarMarkup(rateLeader.player, "large") : ""}
            <div><strong>${escapeHtml(rateLeader?.player.gameName || "--")}</strong><span>${rateLeader ? `三楼 ${rateLeader.wins} 胜 ${rateLeader.losses} 负 · 场均伤害 ${formatInt(rateLeader.avgDamage)} · DPM ${formatInt(rateLeader.avgDpm)}` : "样本不足"}</span></div>
            <em>${rateLeader ? formatPercent(rateLeader.winRate, 1) : "--"}</em>
          </div>
        </section>
      </div>
      <section class="panel void-review-table-panel">
        <div class="panel-header"><div class="panel-title"><h2>三楼单人路数据榜</h2><p>${lane.floorMatches} 局有完整楼层 · ${lane.decidedMatches} 局已结算 · ${lane.flowMatches} 局流局</p></div><span class="tag">${lane.rows.length} 名成员</span></div>
        <div class="table-shell"><table class="data-table">
          <thead><tr><th>排名</th><th>成员</th><th class="text-right">三楼次数</th><th class="text-right">三楼红包胜-负</th><th class="text-right">三楼胜率</th><th class="text-right">三楼场均伤害</th><th class="text-right">三楼 DPM</th><th class="text-right">流局</th></tr></thead>
          <tbody>${lane.rows.map((row, index) => `<tr>
            <td class="mono">${String(index + 1).padStart(2, "0")}</td>
            <td>${playerCell(row.player, row.undecided ? `${row.undecided} 局未结算` : "三楼单人队")}</td>
            <td class="text-right mono">${row.appearances}</td>
            <td class="text-right mono"><strong>${row.wins}-${row.losses}</strong></td>
            <td class="text-right mono">${row.decided ? formatPercent(row.winRate, 1) : "--"}</td>
            <td class="text-right mono">${formatInt(row.avgDamage)}</td>
            <td class="text-right mono">${formatInt(row.avgDpm)}</td>
            <td class="text-right mono muted">${row.voids}</td>
          </tr>`).join("")}</tbody>
        </table></div>
      </section>
    `;
  }

  function renderFun() {
    const entries = purePerformanceEntries();
    const pickedEntries = entries.filter((entry) => entry.augments.length);
    const totalPicks = pickedEntries.reduce(
      (sum, entry) => sum + entry.augments.length,
      0
    );
    const augmentRows = aggregatePureAugments(pickedEntries);
    const topPicked = [...augmentRows]
      .sort((a, b) => b.picks - a.picks || b.avgPressure - a.avgPressure)
      .slice(0, 12);
    const rarityValue =
      { silver: "kSilver", gold: "kGold", prismatic: "kPrismatic" }[
        ui.augmentRarity
      ] || "";
    const performanceRows = augmentRows
      .filter(
        (row) =>
          row.picks >= (ui.augmentRarity === "all" ? 8 : 4) &&
          (!rarityValue || row.augment.rarity === rarityValue)
      )
      .sort(
        (a, b) =>
          b.avgPressure - a.avgPressure ||
          b.picks - a.picks ||
          a.augment.id - b.augment.id
      )
      .slice(0, 10);

    const pairMap = new Map();
    for (const entry of pickedEntries) {
      for (let i = 0; i < entry.augments.length; i += 1) {
        for (let j = i + 1; j < entry.augments.length; j += 1) {
          const pair = [entry.augments[i], entry.augments[j]].sort(
            (a, b) => a.id - b.id
          );
          const key = pair.map((augment) => augment.id).join("+");
          const row = pairMap.get(key) || {
            augments: pair,
            picks: 0,
            pressure: 0,
          };
          row.picks += 1;
          row.pressure += entry.pressure;
          pairMap.set(key, row);
        }
      }
    }
    const pairs = [...pairMap.values()]
      .filter((row) => row.picks >= 3)
      .map((row) => ({ ...row, avgPressure: row.pressure / row.picks }))
      .sort(
        (a, b) => b.avgPressure - a.avgPressure || b.picks - a.picks
      )
      .slice(0, 8);

    const heroMap = new Map();
    for (const entry of entries) {
      const key = Number(entry.player.championId) || entry.player.championName;
      const row = heroMap.get(key) || {
        player: entry.player,
        picks: 0,
        damage: 0,
        dpm: 0,
        pressure: 0,
      };
      row.picks += 1;
      row.damage += entry.damage;
      row.dpm += entry.dpm;
      row.pressure += entry.pressure;
      heroMap.set(key, row);
    }
    const heroRows = [...heroMap.values()]
      .filter((row) => row.picks >= 3)
      .map((row) => ({
        ...row,
        avgDamage: row.damage / row.picks,
        avgDpm: row.dpm / row.picks,
        avgPressure: row.pressure / row.picks,
      }))
      .sort(
        (a, b) =>
          b.avgDamage - a.avgDamage ||
          b.picks - a.picks ||
          b.avgDpm - a.avgDpm
      )
      .slice(0, 12);

    const preferences = state.players
      .map((player) => {
        const playerEntries = pickedEntries.filter(
          (entry) => entry.player.id === player.id
        );
        const favorites = aggregatePureAugments(playerEntries)
          .sort(
            (a, b) =>
              b.picks - a.picks ||
              b.avgPressure - a.avgPressure ||
              a.augment.id - b.augment.id
          )
          .slice(0, 3);
        return {
          player,
          games: playerEntries.length,
          choices: playerEntries.reduce(
            (sum, entry) => sum + entry.augments.length,
            0
          ),
          favorites,
        };
      })
      .sort((a, b) => b.choices - a.choices);

    const bombRows = state.players
      .map((player) => {
        const playerEntries = pickedEntries.filter(
          (entry) => entry.player.id === player.id
        );
        const bombEntries = playerEntries.filter((entry) =>
          entry.augmentIds.some((id) => BOMB_AUGMENT_IDS.has(id))
        );
        const counts = new Map();
        for (const entry of bombEntries) {
          for (const augment of entry.augments.filter((item) =>
            BOMB_AUGMENT_IDS.has(item.id)
          )) {
            counts.set(augment.id, (counts.get(augment.id) || 0) + 1);
          }
        }
        return {
          player,
          games: bombEntries.length,
          picks: [...counts.values()].reduce((sum, count) => sum + count, 0),
          avgPressure:
            bombEntries.reduce((sum, entry) => sum + entry.pressure, 0) /
            Math.max(bombEntries.length, 1),
          avgDamage:
            bombEntries.reduce((sum, entry) => sum + entry.damage, 0) /
            Math.max(bombEntries.length, 1),
          favoriteAugments: [...counts.entries()]
            .sort((a, b) => b[1] - a[1])
            .map(([id, count]) => ({ augment: augmentMeta(id), count })),
        };
      })
      .filter((row) => row.picks > 0)
      .sort(
        (a, b) =>
          b.picks - a.picks ||
          b.avgPressure - a.avgPressure ||
          b.avgDamage - a.avgDamage
      );

    const duoRows = [];
    for (let i = 0; i < state.players.length; i += 1) {
      for (let j = i + 1; j < state.players.length; j += 1) {
        const pair = [state.players[i], state.players[j]];
        let games = 0;
        let damage = 0;
        let dpm = 0;
        for (const match of state.matches) {
          const players = trackedPlayers(match);
          const members = pair.map((player) =>
            players.find((item) => item.id === player.id)
          );
          if (members.some((item) => !item)) continue;
          games += 1;
          const minutes = Math.max((match.durationSeconds || 0) / 60, 0.1);
          damage += members.reduce((sum, item) => sum + (item.damage || 0), 0);
          dpm += members.reduce(
            (sum, item) => sum + (item.damage || 0) / minutes,
            0
          );
        }
        duoRows.push({
          players: pair,
          games,
          avgDamage: games ? damage / games : 0,
          avgDpm: games ? dpm / games : 0,
        });
      }
    }
    duoRows.sort((a, b) => b.avgDamage - a.avgDamage);
    const maxDuoDamage = Math.max(duoRows[0]?.avgDamage || 0, 1);
    const maxPicked = Math.max(topPicked[0]?.picks || 0, 1);
    const prismaticRows = augmentRows
      .filter((row) => row.augment.rarity === "kPrismatic")
      .sort((a, b) => b.picks - a.picks || b.avgPressure - a.avgPressure);
    const prismaticBest = prismaticRows
      .filter((row) => row.picks >= 3)
      .sort((a, b) => b.avgPressure - a.avgPressure || b.picks - a.picks)
      .slice(0, 8);
    const luck = heroLuckStats();

    return `
      <section class="method-card fun-hero">
        <div class="eyebrow">PURE PERFORMANCE LAB</div>
        <h2>历史纯实力实验室</h2>
        <p>只统计 ${formatDate(state.matches.at(-1)?.gameCreation)} 至 ${formatDate(state.matches[0]?.gameCreation)} 的五人完整战绩。海克斯表现按“选到该海克斯的玩家在同局中的 DPM 百分位”衡量，个人战红包独立结算，不参与这里的表现排序。</p>
        <div class="fun-stat-strip">
          <span><strong>${state.matches.length}</strong> 局五人完整战绩</span>
          <span><strong>${entries.length}</strong> 条玩家对局记录</span>
          <span><strong>${totalPicks}</strong> 次海克斯选择</span>
          <span><strong>${augmentRows.length}</strong> 个不同海克斯</span>
        </div>
      </section>

      ${voidReviewMarkup()}
      ${soloLaneMarkup()}
      ${heroLuckMarkup(luck)}

      <div class="section-row"><div><h2>英雄场均伤害榜</h2><p>只按历史实际英雄伤害排序，至少出场 3 次</p></div><span class="tag blue">${heroRows.length} 个英雄</span></div>
      <section class="panel"><div class="table-shell"><table class="data-table">
        <thead><tr><th>排名</th><th>英雄</th><th>使用成员</th><th class="text-right">出场</th><th class="text-right">场均伤害</th><th class="text-right">场均 DPM</th><th class="text-right">同局输出百分位</th></tr></thead>
        <tbody>${heroRows.map((row,index)=>`<tr><td class="mono">${String(index+1).padStart(2,"0")}</td><td><div class="champion-line">${championMarkup(row.player)}</div></td><td>${escapeHtml(row.player.gameName)}</td><td class="text-right mono">${row.picks}</td><td class="text-right mono"><strong>${formatInt(row.avgDamage)}</strong></td><td class="text-right mono">${formatInt(row.avgDpm)}</td><td class="text-right mono">${row.avgPressure.toFixed(0)}</td></tr>`).join("")}</tbody>
      </table></div></section>

      <div class="section-row"><div><h2>双人组场均伤害榜</h2><p>看两名成员同队时每局合计能打多少伤害</p></div><span class="tag blue">${duoRows.length} 组</span></div>
      <section class="panel"><div class="player-duo-list">
        ${duoRows.map((row,index)=>`<div class="player-duo-row">
          <span class="bomb-rank ${index===0?"winner":""}">${String(index+1).padStart(2,"0")}</span>
          <div class="player-duo-people">${row.players.map(player=>`<span class="player-duo-person">${avatarMarkup(player)}<strong>${escapeHtml(player.gameName)}</strong></span>`).join("<i>+</i>")}</div>
          <div class="player-duo-track"><span style="width:${(row.avgDamage/maxDuoDamage)*100}%"></span></div>
          <div class="bomb-metric"><strong>${row.games}</strong><span>同队</span></div>
          <div class="bomb-metric"><strong>${formatInt(row.avgDpm)}</strong><span>合计 DPM</span></div>
          <strong class="player-duo-rate">${formatInt(row.avgDamage)}</strong>
        </div>`).join("")}
      </div></section>

      <div class="section-row"><div><h2>谁最会炸 · 纯实力版</h2><p>俯冲轰炸、小丑学院、鲨鱼诱饵 · 按选取次数排行，次数相同再比同局输出百分位</p></div><span class="tag flame">选取次数榜</span></div>
      <section class="panel bomb-ranking-panel">
        <div class="bomb-target-strip">
          ${BOMB_AUGMENTS.map(augment=>`<button class="bomb-target" data-action="open-augment" data-augment-id="${augment.id}">${augmentIconMarkup(augment,"large")}<div><strong>${escapeHtml(augment.name)}</strong><span>${augmentRarityInfo(augment.rarity).label}</span></div></button>`).join("")}
          <div class="bomb-formula"><strong>三海克斯选取次数优先</strong><span>不统计红包胜负；次数相同时再比较实际输出表现</span></div>
        </div>
        <div class="bomb-ranking-list">${bombRows.map((row,index)=>`<button class="bomb-rank-row" data-action="open-bomb-player" data-player-id="${escapeHtml(row.player.id)}">
          <span class="bomb-rank ${index===0?"winner":""}">${String(index+1).padStart(2,"0")}</span>
          ${playerCell(row.player,index===0?"轰炸王":`${row.games} 局触发`)}
          <div class="bomb-augment-stack">${row.favoriteAugments.slice(0,3).map(favorite=>`<span class="bomb-augment-pill">${augmentIconMarkup(favorite.augment)}<span>${escapeHtml(favorite.augment.name)} ×${favorite.count}</span></span>`).join("")}</div>
          <div class="bomb-metric"><strong>${row.avgPressure.toFixed(0)}</strong><span>输出百分位</span></div>
          <div class="bomb-metric"><strong>${formatInt(row.avgDamage)}</strong><span>场均伤害</span></div>
          <div class="bomb-score-box"><strong>${row.picks}</strong><span>选取次数</span></div>
          ${icon("chevron")}
        </button>`).join("")}</div>
      </section>

      <div class="section-row"><div><h2>最常选择</h2><p>历史五人局里出现次数最多的海克斯</p></div><span class="tag flame">${topPicked.length} 个热门</span></div>
      <div class="augment-card-grid">${topPicked.map((row,index)=>`<button class="augment-card" data-action="open-augment" data-augment-id="${row.augment.id}">
        <span class="augment-rank">${String(index+1).padStart(2,"0")}</span>${augmentIconMarkup(row.augment,"large")}
        <div class="augment-card-copy"><strong>${escapeHtml(row.augment.name)}</strong><span>${augmentRarityInfo(row.augment.rarity).label} · ${row.picks} 次 · 同局输出百分位 ${row.avgPressure.toFixed(0)}</span></div>
        <span class="augment-card-arrow">${icon("chevron")}</span>
      </button>`).join("")}</div>

      <div class="two-columns fun-analysis-grid">
        <section class="panel">
          <div class="panel-header"><div class="panel-title"><h2>高输出表现海克斯</h2><p>${ui.augmentRarity==="all"?"至少使用 8 次":"至少使用 4 次"}后进入榜单</p></div>
            <div class="segmented-control augment-rarity-filter">${[["all","全部"],["silver","白银"],["gold","黄金"],["prismatic","棱彩"]].map(([value,label])=>`<button class="${ui.augmentRarity===value?"active":""}" data-action="augment-rarity" data-rarity="${value}">${label}</button>`).join("")}</div>
          </div>
          <div class="table-shell"><table class="data-table augment-rate-table">
            <thead><tr><th>海克斯</th><th>品质</th><th class="text-right">选取</th><th class="text-right">同局输出百分位</th></tr></thead>
            <tbody>${performanceRows.length?performanceRows.map(row=>`<tr class="clickable-row" data-action="open-augment" data-augment-id="${row.augment.id}"><td><div class="augment-table-name">${augmentIconMarkup(row.augment)}<strong>${escapeHtml(row.augment.name)}</strong></div></td><td><span class="tag ${augmentRarityInfo(row.augment.rarity).tone}">${augmentRarityInfo(row.augment.rarity).label}</span></td><td class="text-right mono">${row.picks}</td><td class="text-right"><strong class="mono positive">${row.avgPressure.toFixed(0)}</strong><div class="mini-bar" style="margin-left:auto;margin-top:4px;width:52px"><span style="width:${row.avgPressure}%"></span></div></td></tr>`).join(""):`<tr><td colspan="4"><div class="empty-state" style="min-height:120px"><span>当前品质的样本还不够。</span></div></td></tr>`}</tbody>
          </table></div>
        </section>
        <section class="panel">
          <div class="panel-header"><div class="panel-title"><h2>最佳双海克斯组合</h2><p>至少同场 3 次，按同局输出百分位排序</p></div><span class="tag prismatic">${pairs.length} 组</span></div>
          <div class="augment-pair-list">${pairs.map((pair,index)=>`<div class="augment-pair-row"><span class="augment-rank">${String(index+1).padStart(2,"0")}</span><div class="augment-pair-icons">${pair.augments.map(a=>augmentIconMarkup(a)).join("")}</div><div class="augment-pair-copy"><strong>${pair.augments.map(a=>escapeHtml(a.name)).join(" + ")}</strong><span>${pair.picks} 次同场 · 实际输出表现</span></div><strong class="mono positive">${pair.avgPressure.toFixed(0)}</strong></div>`).join("")||`<div class="empty-state"><span>双海克斯样本还不够。</span></div>`}</div>
        </section>
      </div>

      <div class="section-row"><div><h2>棱彩海克斯表现</h2><p>棱彩选择次数与同局输出百分位</p></div><span class="tag prismatic">${prismaticRows.length} 个棱彩</span></div>
      <div class="two-columns fun-prismatic-grid">
        <section class="panel"><div class="panel-header"><div class="panel-title"><h2>最常出现的棱彩</h2><p>按选取次数排序</p></div></div><div class="augment-performance-list">${prismaticRows.slice(0,8).map(row=>`<button class="augment-performance-row" data-action="open-augment" data-augment-id="${row.augment.id}">${augmentIconMarkup(row.augment,"large")}<div class="augment-performance-copy"><strong>${escapeHtml(row.augment.name)}</strong><span>${row.picks} 次 · 同局输出百分位 ${row.avgPressure.toFixed(0)}</span><div class="augment-popularity-bar"><span style="width:${(row.picks/maxPicked)*100}%"></span></div></div><span class="mono">${row.picks}</span></button>`).join("")}</div></section>
        <section class="panel"><div class="panel-header"><div class="panel-title"><h2>高输出表现棱彩</h2><p>至少出现 3 次</p></div></div><div class="augment-performance-list">${prismaticBest.map((row,index)=>`<button class="augment-performance-row ranked" data-action="open-augment" data-augment-id="${row.augment.id}"><span class="augment-rank">${String(index+1).padStart(2,"0")}</span>${augmentIconMarkup(row.augment)}<div class="augment-performance-copy"><strong>${escapeHtml(row.augment.name)}</strong><span>${row.picks} 次 · 场均 ${formatInt(row.avgDamage)} 伤害</span></div><strong class="mono positive">${row.avgPressure.toFixed(0)}</strong></button>`).join("")}</div></section>
      </div>

      <div class="section-row"><div><h2>个人海克斯偏好</h2><p>每位成员最常选的海克斯及实际输出表现</p></div></div>
      <div class="augment-preference-grid">${preferences.map(preference=>`<section class="panel augment-preference-card"><div class="profile-top">${avatarMarkup(preference.player)}<div><strong>${escapeHtml(preference.player.gameName)}</strong><span>${preference.games} 局 · ${preference.choices} 次选择</span></div></div><div class="augment-preference-list">${preference.favorites.map(favorite=>`<button class="augment-preference-row" data-action="open-augment" data-augment-id="${favorite.augment.id}">${augmentIconMarkup(favorite.augment)}<div><strong>${escapeHtml(favorite.augment.name)}</strong><span>${favorite.picks} 次 · 同局输出百分位 ${favorite.avgPressure.toFixed(0)}</span></div>${icon("chevron")}</button>`).join("")}</div></section>`).join("")}</div>
    `;
  }

  function renderScoring() {
    const stats = groupPlayerStats();
    return `
      <section class="method-card">
        <div class="eyebrow">METHODOLOGY</div>
        <h2>实力榜看真实数据，海斗指数作综合参考</h2>
        <p>玩家实力榜只按五人完整局的实际伤害排序：场均英雄伤害高的在前，场均伤害完全相同再比累计伤害。历史版没有红包胜负项，海斗指数只作为综合表现参考，不决定实力榜名次。</p>
        <div class="formula-box">
          <span class="formula-chip">海斗指数</span><span>=</span><span>50 + (近期表现 - 50)</span><span>×</span><span>样本可信度</span>
          <span class="muted">|</span><span>单局评分 = 90% 相对表现 + 10% 红包胜负</span>
        </div>
        <div class="method-grid">
          <div class="method-metric">${icon("target")}<strong>输出压制</strong><p>按每分钟英雄伤害计算，只取完整五人局。</p></div>
          <div class="method-metric">${icon("users")}<strong>参团贡献</strong><p>击杀 + 助攻占团队击杀比例，避免只看个人人头。</p></div>
          <div class="method-metric">${icon("shield")}<strong>生存能力</strong><p>每 10 分钟死亡数反向计分，少送比多打更重要。</p></div>
          <div class="method-metric">${icon("gauge")}<strong>承压恢复</strong><p>承伤、治疗量和控制时间综合，照顾坦克与功能位。</p></div>
          <div class="method-metric">${icon("flame")}<strong>资源效率</strong><p>伤害 / 金币，衡量同样的钱打出了多少有效输出。</p></div>
        </div>
        <div class="info-strip">${icon("info")}<span>实力榜名次只由实际场均伤害决定。海斗指数是车队内相对分，不决定实力榜排名。</span></div>
      </section>

      <div class="section-row"><div><h2>定位权重</h2><p>所有权重总和为 100%，红包胜负另占 10%</p></div></div>
      <section class="panel">
        <div class="table-shell">
          <table class="data-table weights-table">
            <thead><tr><th>定位</th><th>代表方式</th><th>输出压制</th><th>参团</th><th>生存</th><th>承压恢复</th><th>资源效率</th></tr></thead>
            <tbody>${Object.entries(Core.ROLE_PROFILES)
              .map(
                ([key, profile]) => `<tr>
                  <td><span class="tag ${key === "tank" ? "blue" : key === "support" ? "good" : ""}">${escapeHtml(profile.label)}</span></td>
                  <td>${roleDescription(key)}</td>
                  <td>${Math.round(profile.pressure * 100)}%</td>
                  <td>${Math.round(profile.participation * 100)}%</td>
                  <td>${Math.round(profile.survival * 100)}%</td>
                  <td>${Math.round(profile.durability * 100)}%</td>
                  <td>${Math.round(profile.efficiency * 100)}%</td>
                </tr>`
              )
              .join("")}</tbody>
          </table>
        </div>
      </section>

      <div class="section-row"><div><h2>当前成员拆解</h2><p>各项为最近对局加权后的平均百分位</p></div></div>
      <section class="panel">
        <div class="table-shell">
          <table class="data-table">
            <thead><tr><th>成员</th><th>指数</th><th class="text-right">输出</th><th class="text-right">参团</th><th class="text-right">生存</th><th class="text-right">承压</th><th class="text-right">效率</th><th class="text-right">稳定度</th></tr></thead>
            <tbody>${stats
              .map((player) => {
                const averages = averageComponents(player.stats.entries);
                return `<tr>
                  <td>${playerCell(player, getTier(player.stats.rating).label + " 级")}</td>
                  <td><strong class="mono">${player.stats.rating.toFixed(1)}</strong></td>
                  <td class="text-right mono">${averages.pressure.toFixed(0)}</td>
                  <td class="text-right mono">${averages.participation.toFixed(0)}</td>
                  <td class="text-right mono">${averages.survival.toFixed(0)}</td>
                  <td class="text-right mono">${averages.durability.toFixed(0)}</td>
                  <td class="text-right mono">${averages.efficiency.toFixed(0)}</td>
                  <td class="text-right mono">${player.stats.consistency.toFixed(0)}</td>
                </tr>`;
              })
              .join("")}</tbody>
          </table>
        </div>
      </section>
    `;
  }

  function roleDescription(key) {
    return {
      mage: "擅长远程消耗与爆发",
      marksman: "持续输出与收割",
      fighter: "正面交换与持续作战",
      tank: "开团、承伤与控制",
      assassin: "切后排与爆发击杀",
      support: "保护、功能与参团",
    }[key];
  }

  function averageComponents(entries) {
    const keys = ["pressure", "participation", "survival", "durability", "efficiency"];
    const totals = Object.fromEntries(keys.map((key) => [key, 0]));
    for (const entry of entries) {
      for (const key of keys) totals[key] += entry.player.components[key] || 0;
    }
    if (entries.length) {
      for (const key of keys) totals[key] /= entries.length;
    }
    return totals;
  }

  function renderPlayers() {
    const stats = groupPlayerStats();
    return `
      <div class="section-row" style="margin-top:0"><div><h2>成员纯实力档案</h2><p>${state.players.length} 名固定成员 · 只展示伤害、DPM 与 KDA</p></div><span class="tag blue">历史纯实力版</span></div>
      <div class="player-profile-grid">${stats
        .map((player) => {
          const best = player.stats.entries
            .slice()
            .sort((a, b) => b.player.damage - a.player.damage)[0];
          return `<button class="player-profile-card" data-action="open-player" data-player-id="${escapeHtml(player.id)}">
            <div class="profile-top">${avatarMarkup(player)}<div><strong>${escapeHtml(player.gameName)}</strong><span>${player.tagLine ? `#${escapeHtml(player.tagLine)}` : "本地成员"}</span></div><span class="tag blue" style="margin-left:auto">${player.stats.games} 局</span></div>
            <div class="profile-score"><strong>${formatInt(player.stats.avgDamage)}</strong><span>场均伤害<br />累计 ${formatInt(player.stats.totalDamage)}</span></div>
            <div class="profile-stats">
              <div class="profile-stat"><span>场均 DPM</span><strong>${formatInt(player.stats.avgDpm)}</strong></div>
              <div class="profile-stat"><span>场均 KDA</span><strong>${player.stats.avgKda.toFixed(2)}</strong></div>
              <div class="profile-stat"><span>定位</span><strong>${escapeHtml(mostCommonRole(player))}</strong></div>
              <div class="profile-stat"><span>最高单局英雄</span><strong title="${escapeHtml(best?.player.championName || "暂无")}">${escapeHtml(best?.player.championName || "暂无")}</strong></div>
            </div>
          </button>`;
        })
        .join("")}</div>
      <div class="section-row"><div><h2>成员伤害明细</h2><p>按场均英雄伤害排序，不含任何红包字段</p></div></div>
      <section class="panel">
        <div class="table-shell"><table class="data-table">
          <thead><tr><th>成员</th><th>主要定位</th><th class="text-right">对局</th><th class="text-right">场均伤害</th><th class="text-right">累计伤害</th><th class="text-right">场均 DPM</th><th class="text-right">场均 KDA</th></tr></thead>
          <tbody>${stats.map((player) => `<tr>
            <td>${playerCell(player, `${player.stats.games} 局`)}</td>
            <td>${escapeHtml(mostCommonRole(player))}</td>
            <td class="text-right mono">${player.stats.games}</td>
            <td class="text-right mono"><strong>${formatInt(player.stats.avgDamage)}</strong></td>
            <td class="text-right mono">${formatInt(player.stats.totalDamage)}</td>
            <td class="text-right mono">${formatInt(player.stats.avgDpm)}</td>
            <td class="text-right mono">${player.stats.avgKda.toFixed(2)}</td>
          </tr>`).join("")}</tbody>
        </table></div>
      </section>
    `;
  }

  function mostCommonRole(player) {
    const counts = new Map();
    for (const entry of player.stats.entries) {
      counts.set(entry.player.roleLabel, (counts.get(entry.player.roleLabel) || 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "综合";
  }

  function renderSettings() {
    const source = state.source || {};
    return `
      <div class="section-row" style="margin-top:0"><div><h2>历史版数据说明</h2><p>个人战红包规则与数据源</p></div><span class="tag blue">历史纯实力版</span></div>
      <div class="two-columns">
        <section class="panel settings-card">
          <div class="setting-copy"><h3>个人战红包规则</h3><p>五名成员不组队，按本局个人英雄伤害从高到低排名。前二名收红包，后二名发红包，第三名不付不收。败方两人合计支付 ${formatMoney(state.settings.teamTransfer)}，每人付 ${formatMoney(state.settings.teamTransfer / 2)}，分别向两名胜者各支付 ${formatMoney((state.settings.teamTransfer / 2) / 2)}，每局共 4 笔。</p></div>
          <div class="info-strip">${icon("info")}<span>时长不超过 10 分钟按流局处理，不生成个人战红包；如果第二名与第三名或第三名与第四名伤害并列，本局也不结算。</span></div>
        </section>
        <section class="panel settings-card">
          <div class="setting-copy"><h3>数据源</h3><p>当前数据来自英雄联盟客户端本地 LCU 历史战绩接口，只保存五名固定成员全部到场的海斗完整对局。</p></div>
          <div class="source-block" style="margin-top:16px">${icon("database")}<div><strong>League Client · ${escapeHtml(source.account?.gameName || "当前账号")}${source.account?.tagLine ? `#${source.account.tagLine}` : ""}</strong><span>${state.matches.length} 局 · ${formatDate(source.historyWindow?.oldestMatchDate)} 至 ${formatDate(source.historyWindow?.newestMatchDate)} · 抓取于 ${formatDate(source.scrapedAt)}</span></div></div>
          <div class="setting-actions"><button class="secondary-button" data-action="export-json">${icon("download")}导出完整存档</button><button class="secondary-button" data-action="export-ledger">${icon("download")}导出个人战流水 CSV</button></div>
        </section>
      </div>
      <section class="panel settings-card">
        <div class="split-setting">
          <div class="setting-copy"><h3>数据隔离</h3><p>历史版使用独立浏览器存储，不会改写 12 月红包结算版的数据。恢复归档数据可重新载入本次回溯快照。</p><div class="setting-actions"><button class="danger-button" data-action="reset-state">${icon("refresh")}恢复历史快照</button></div></div>
          <div class="source-block">${icon("shield")}<div><strong>隐私说明</strong><span>完整原始快照只保存在本机私有文件中；网页只加载去敏后的固定五名成员数据。</span></div></div>
        </div>
      </section>
    `;
  }

  function renderLegacySettings() {
    const source = state.source || {};
    return `
      <div class="section-row" style="margin-top:0"><div><h2>设置与数据</h2><p>调整红包规则、管理本地存档</p></div><span class="tag good">${icon("check")} 本地保存</span></div>
      <div class="two-columns">
        <section class="panel settings-card">
          <div class="setting-copy"><h3>五人红包规则</h3><p>1楼与2楼合计伤害，3楼单独一队且伤害翻倍，4楼与5楼合计伤害。最低队向最高队总支付 10 元，双人队成员各 5 元，3楼单独收付 10 元。</p></div>
          <form id="settings-form" style="margin-top:16px">
            <div class="form-grid">
              <div class="field"><label>3楼伤害倍率</label><input name="thirdFloorMultiplier" type="number" min="1" step="0.1" value="${state.settings.thirdFloorMultiplier}" /></div>
              <div class="field"><label>最低队总支付</label><input name="teamTransfer" type="number" min="0" step="1" value="${state.settings.teamTransfer}" /></div>
              <div class="field"><label>取整单位</label><div class="select-wrap"><select name="roundUnit"><option value="0.1"${state.settings.roundUnit === 0.1 ? " selected" : ""}>¥0.10</option><option value="0.5"${state.settings.roundUnit === 0.5 ? " selected" : ""}>¥0.50</option><option value="1"${state.settings.roundUnit === 1 ? " selected" : ""}>¥1.00</option></select></div></div>
            </div>
            <div class="setting-actions"><button class="primary-button" type="submit">${icon("check")}保存规则</button><button class="ghost-button" type="button" data-action="recalculate-all">${icon("refresh")}重算全部历史</button></div>
          </form>
          <div class="info-strip">${icon("info")}<span>只有读取到完整 1–5 楼选人顺序的五人局参与结算。三人、四人局照常保留战绩，但红包流水记为零。</span></div>
        </section>
        <section class="panel settings-card">
          <div class="setting-copy"><h3>数据源</h3><p>当前数据来自英雄联盟客户端的本地 LCU 接口。原始快照和英雄头像均已保存到项目目录。</p></div>
          <div class="source-block" style="margin-top:16px">${icon("database")}<div><strong>League Client · ${escapeHtml(
            source.account?.gameName || "当前账号"
          )}${source.account?.tagLine ? `#${source.account.tagLine}` : ""}</strong><span>${state.matches.length} 局 · ${formatDate(
            source.historyWindow?.oldestMatchDate
          )} 至 ${formatDate(source.historyWindow?.newestMatchDate)} · 抓取于 ${formatDate(source.scrapedAt)}</span></div></div>
          <div class="setting-actions"><button class="secondary-button" data-action="export-json">${icon("download")}导出完整存档</button><button class="secondary-button" data-action="export-ledger">${icon("download")}导出流水 CSV</button><button class="secondary-button" data-action="import-json">${icon("upload")}导入存档</button></div>
        </section>
      </div>
      <section class="panel settings-card">
        <div class="split-setting">
          <div class="setting-copy"><h3>本地数据维护</h3><p>恢复抓取数据会丢弃手动补录和对局修改，但不会删除项目里的原始 JSON。新增成员可用于补录未出现在客户端战绩中的朋友。</p><div class="setting-actions"><button class="secondary-button" data-action="add-player">${icon("plus")}新增成员</button><button class="danger-button" data-action="reset-state">${icon("refresh")}恢复抓取数据</button></div></div>
          <div class="source-block">${icon("shield")}<div><strong>隐私说明</strong><span>数据只保存在当前浏览器 localStorage，不会上传到服务器。导出的 JSON 包含玩家昵称和战绩，请自行保管。</span></div></div>
        </div>
      </section>
    `;
  }

  function openBombPlayerModal(playerId) {
    const entries = purePerformanceEntries().filter(
      (entry) =>
        entry.player.id === playerId &&
        entry.augmentIds.some((id) => BOMB_AUGMENT_IDS.has(id))
    );
    if (!entries.length) return;
    const player = state.players.find((item) => item.id === playerId) || entries[0].player;
    const picks = entries.reduce(
      (sum, entry) =>
        sum + entry.augmentIds.filter((id) => BOMB_AUGMENT_IDS.has(id)).length,
      0
    );
    const avgPressure =
      entries.reduce((sum, entry) => sum + entry.pressure, 0) / entries.length;
    const avgDamage =
      entries.reduce((sum, entry) => sum + entry.damage, 0) / entries.length;
    const counts = new Map();
    for (const entry of entries) {
      for (const augment of entry.augments.filter((item) =>
        BOMB_AUGMENT_IDS.has(item.id)
      )) {
        counts.set(augment.id, (counts.get(augment.id) || 0) + 1);
      }
    }
    openModal(`
      <div class="modal-header"><h2>${escapeHtml(player.gameName)} · 谁最会炸</h2><button class="icon-button small" data-action="close-modal" aria-label="关闭">${icon("close")}</button></div>
      <div class="detail-hero"><div class="detail-title"><h2>纯实力轰炸详情</h2><div class="detail-meta"><span>${icon("flame")}${entries.length} 局触发</span><span>${icon("target")}${picks} 次目标海克斯</span><span>${icon("gauge")}同局输出百分位 ${avgPressure.toFixed(0)}</span></div></div><div class="detail-score">${picks}</div></div>
      <div class="modal-body">
        <div class="three-columns"><div class="score-part"><span>三海克斯选取次数</span><strong>${picks}</strong></div><div class="score-part"><span>场均英雄伤害</span><strong>${formatInt(avgDamage)}</strong></div><div class="score-part"><span>同局输出百分位</span><strong>${avgPressure.toFixed(0)}</strong></div></div>
        <div class="info-strip">${icon("info")}<span>历史纯实力版没有红包胜负，这里只按选取次数排名；次数相同时比较同局 DPM 百分位。</span></div>
        <div class="section-row"><div><h2>全部触发记录</h2><p>按时间倒序，点击任意一行查看该局纯实力详情</p></div><span class="tag flame">${entries.length} 局</span></div>
        <div class="table-shell"><table class="data-table"><thead><tr><th>时间 / 对局</th><th>英雄</th><th>触发海克斯</th><th class="text-right">伤害</th><th class="text-right">DPM</th><th class="text-right">输出百分位</th></tr></thead><tbody>${entries.sort((a,b)=>b.match.gameCreation-a.match.gameCreation).map(entry=>`<tr class="clickable-row" data-action="open-match" data-match-id="${escapeHtml(entry.match.id)}"><td><strong class="mono">${escapeHtml(formatDate(entry.match.gameCreation,true))}</strong><span class="hero-win-game-id">${escapeHtml(entry.match.id)}</span></td><td><div class="champion-line">${championMarkup(entry.player)}</div></td><td><div class="bomb-augment-stack">${entry.augments.filter(a=>BOMB_AUGMENT_IDS.has(a.id)).map(a=>`<span class="bomb-augment-pill">${augmentIconMarkup(a)}<span>${escapeHtml(a.name)}</span></span>`).join("")}</div></td><td class="text-right mono">${formatInt(entry.damage)}</td><td class="text-right mono">${formatInt(entry.dpm)}</td><td class="text-right mono">${entry.pressure.toFixed(0)}</td></tr>`).join("")}</tbody></table></div>
      </div>
      <div class="modal-footer"><span class="muted small" style="margin-right:auto">共 ${picks} 次目标海克斯 · ${[...counts.entries()].map(([id,count])=>`${augmentMeta(id).name}×${count}`).join(" / ")}</span><button class="primary-button" data-action="close-modal">${icon("check")}完成</button></div>
    `);
  }

  function openLegacyBombPlayerModal(playerId) {
    const row = bombPlayerStats(trackedAugmentEntries()).find(
      (entry) => entry.player.id === playerId
    );
    if (!row) return;

    openModal(`
      <div class="modal-header">
        <h2>${escapeHtml(row.player.gameName)} · 谁最会炸</h2>
        <button class="icon-button small" data-action="close-modal" aria-label="关闭">${icon("close")}</button>
      </div>
      <div class="detail-hero">
        <div class="detail-title">
          <h2>${escapeHtml(row.player.gameName)} · 轰炸详情</h2>
          <div class="detail-meta">
            <span>${icon("flame")}${row.games} 局触发</span>
            <span>${icon("target")}${row.picks} 次海克斯</span>
            <span>${icon("wallet")}红包 ${row.wins} 胜 ${row.losses} 负</span>
          </div>
        </div>
        <div class="detail-score">${row.picks}</div>
      </div>
      <div class="modal-body">
        <div class="three-columns">
          <div class="score-part"><span>三海克斯选取次数</span><strong>${row.picks}</strong></div>
          <div class="score-part"><span>红包胜-负</span><strong>${row.wins}-${row.losses}</strong></div>
          <div class="score-part"><span>红包胜率</span><strong>${formatPercent(row.winRate, 1)}</strong></div>
        </div>
        <div class="info-strip">${icon("info")}<span>先按三个目标海克斯的总选取次数从高到低排名，选取次数相同再比红包净胜场（红包胜场减红包负场）。只统计完整五人已结算红包局，红包胜指所在楼层队成为最高有效伤害队。</span></div>
        <div class="section-row"><div><h2>全部触发记录</h2><p>按时间倒序，点击任意一行查看该局完整结算</p></div><span class="tag flame">${row.entries.length} 局</span></div>
        <div class="table-shell">
          <table class="data-table">
            <thead><tr><th>时间 / 对局</th><th>英雄</th><th>触发海克斯</th><th>楼层队伍</th><th>红包结果</th></tr></thead>
            <tbody>
              ${row.entries
                .map(
                  (entry) => `<tr class="clickable-row" data-action="open-match" data-match-id="${escapeHtml(
                    entry.match.id
                  )}">
                    <td>
                      <strong class="mono">${escapeHtml(
                        formatDate(entry.match.gameCreation, true)
                      )}</strong>
                      <span class="hero-win-game-id">${escapeHtml(
                        entry.match.id
                      )}</span>
                    </td>
                    <td><div class="champion-line">${championMarkup(
                      entry.player
                    )}</div></td>
                    <td><div class="bomb-augment-stack">${entry.augments
                      .map(
                        (augment) =>
                          `<span class="bomb-augment-pill">${augmentIconMarkup(
                            augment
                          )}<span>${escapeHtml(
                            augment.name
                          )}</span></span>`
                      )
                      .join("")}</div></td>
                    <td>
                      <div class="hero-win-team-cell">
                        <strong>${escapeHtml(entry.teamLabel)}</strong>
                        <span>有效伤害 ${formatInt(
                          entry.effectiveDamage
                        )}</span>
                      </div>
                    </td>
                    <td><span class="tag ${
                      entry.win ? "good" : "bad"
                    }">${entry.win ? "红包胜" : "红包负"}</span></td>
                  </tr>`
                )
                .join("")}
            </tbody>
          </table>
        </div>
      </div>
      <div class="modal-footer"><span class="muted small" style="margin-right:auto">数据来自 ${row.entries.length} 局完整五人红包局</span><button class="primary-button" data-action="close-modal">${icon("check")}完成</button></div>
    `);
  }

  function openHeroWinModal(heroKey) {
    const row = heroWinRateStats().rows.find(
      (entry) => entry.key === heroKey
    );
    if (!row) return;

    const playerByIdMap = new Map(
      state.players.map((player) => [player.id, player])
    );
    const champion = {
      championName: row.hero,
      championPortrait: row.championPortrait,
    };
    const rateTone = row.winRate >= 0.5 ? "positive" : "negative";

    openModal(`
      <div class="modal-header">
        <h2>英雄红包详情 · ${escapeHtml(row.hero)}</h2>
        <button class="icon-button small" data-action="close-modal" aria-label="关闭">${icon("close")}</button>
      </div>
      <div class="augment-modal-hero hero-win-modal-hero">
        <div class="hero-win-modal-icon">${championIconMarkup(champion)}</div>
        <div class="augment-modal-title">
          <div class="eyebrow">REDPACKET WIN RATE</div>
          <h2>${escapeHtml(row.hero)}</h2>
          <div class="augment-modal-tags">
            <span class="tag ${rateTone}">红包胜 ${row.wins} · 负 ${row.losses}</span>
            <span class="tag">${row.picks} 局样本</span>
          </div>
        </div>
        <div class="augment-modal-kpis">
          <div><strong class="${rateTone}">${formatPercent(row.winRate, 0)}</strong><span>红包胜率</span></div>
          <div><strong>${row.picks}</strong><span>出场</span></div>
        </div>
      </div>
      <div class="modal-body">
        <div class="info-strip" style="margin:0 0 16px">${icon("info")}<span>红包胜指所在楼层队成为本局最高有效伤害队，不是游戏胜负。共 ${row.picks} 次出场，红包胜 ${row.wins} 次、负 ${row.losses} 次，点击任意一行可查看完整结算。</span></div>
        <div class="table-shell">
          <table class="data-table hero-win-detail-table">
            <thead><tr><th>时间 / 对局</th><th>成员</th><th>楼层队伍</th><th>红包结果</th><th class="text-right">个人伤害</th><th class="text-right">K / D / A</th><th class="text-right">净额</th></tr></thead>
            <tbody>
              ${row.entries
                .map((entry) => {
                  const player =
                    playerByIdMap.get(entry.player.id) || entry.player;
                  const net =
                    (entry.match.settlement?.receivedBy?.[entry.player.id] || 0) -
                    (entry.match.settlement?.paidBy?.[entry.player.id] || 0);
                  return `<tr class="clickable-row" data-action="open-match" data-match-id="${escapeHtml(
                    entry.match.id
                  )}">
                    <td>
                      <strong class="mono">${escapeHtml(
                        formatDate(entry.match.gameCreation, true)
                      )}</strong>
                      <span class="hero-win-game-id">${escapeHtml(
                        entry.match.id
                      )}</span>
                    </td>
                    <td>${playerCell(player)}</td>
                    <td>
                      <div class="hero-win-team-cell">
                        <strong>${escapeHtml(entry.teamLabel)}</strong>
                        <span>有效伤害 ${formatInt(entry.effectiveDamage)}</span>
                      </div>
                    </td>
                    <td><span class="tag ${
                      entry.win ? "good" : "bad"
                    }">${entry.win ? "红包胜" : "红包负"}</span></td>
                    <td class="text-right mono">${formatInt(
                      entry.player.damage
                    )}</td>
                    <td class="text-right mono">${
                      entry.player.kills || 0
                    } / ${entry.player.deaths || 0} / ${
                      entry.player.assists || 0
                    }</td>
                    <td class="text-right mono ${
                      net > 0 ? "positive" : net < 0 ? "negative" : ""
                    }">${formatMoney(net, true)}</td>
                  </tr>`;
                })
                .join("")}
            </tbody>
          </table>
        </div>
      </div>
      <div class="modal-footer"><span class="muted small" style="margin-right:auto">数据来自 ${row.picks} 条真实英雄选择记录</span><button class="primary-button" data-action="close-modal">${icon("check")}完成</button></div>
    `);
  }

  function openMatchModal(matchId) {
    const match = state.matches.find((entry) => String(entry.id) === String(matchId));
    if (!match) return;
    const analysis = Core.analyzeMatch(match);
    const sorted = analysis.players.slice().sort((a, b) => b.damage - a.damage);
    const settlement = match.settlement;
    const transactions = (settlement?.transactions || [])
      .slice()
      .sort((a, b) => b.amount - a.amount);
    const playerByIdMap = new Map(state.players.map((player) => [player.id, player]));
    const totalDamage = trackedPlayers(match).reduce(
      (sum, player) => sum + (player.damage || 0),
      0
    );

    openModal(`
      <div class="modal-header">
        <h2>个人战对局详情 · ${formatDate(match.gameCreation, true)}</h2>
        <button class="icon-button small" data-action="close-modal" aria-label="关闭">${icon("close")}</button>
      </div>
      <div class="detail-hero">
        <div class="detail-title">
          <h2>${escapeHtml(analysis.winner?.gameName || "无")} 收割 ${(analysis.winner?.score || 0).toFixed(1)} 分</h2>
          <div class="detail-meta"><span>${icon("clock")}${formatDuration(match.durationSeconds)}</span><span>${icon("users")}${trackedPlayers(match).length} 人个人战</span><span>${icon("target")}${escapeHtml(analysis.damageKing?.gameName || "")}</span><span>${icon("wallet")}${settlement?.status === "settled" ? `${formatMoney(settlement.totalFlow)} 红包流水` : settlement?.status === "void" ? "流局 · 无红包" : "未结算"}</span></div>
        </div>
        <div class="detail-result">${resultBadge(match)}<span class="detail-score">${settlement?.status === "settled" ? formatInt(settlement.totalFlow) : "0"}</span></div>
      </div>
      <div class="modal-body">
        <div class="info-strip" style="margin:0 0 16px">${icon("info")}<span>${settlement?.status === "settled" ? "个人战红包按本局个人英雄伤害排名：前二名收红包，后二名发红包，第三名不付不收。败方两人合计支付 ¥10，每人向两名胜者各付 ¥2.5，共 4 笔。" : escapeHtml(settlement?.reason || "本局未纳入红包结算")}</span></div>
        <div class="table-shell"><table class="data-table">
          <thead><tr><th>成员</th><th>英雄</th><th>个人战结果</th><th class="text-right">评分</th><th class="text-right">伤害</th><th class="text-right">K / D / A</th><th class="text-right">DPM</th><th class="text-right">收红包</th><th class="text-right">发红包</th><th class="text-right">净额</th></tr></thead>
          <tbody>${sorted.map((player) => {
            const net = (settlement?.receivedBy?.[player.id] || 0) - (settlement?.paidBy?.[player.id] || 0);
            return `<tr>
              <td>${playerCell(playerByIdMap.get(player.id) || player, player.roleLabel)}</td>
              <td><div class="champion-line">${championMarkup(player)}</div></td>
              <td>${playerRedPacketBadge(match, player.id)}</td>
              <td class="text-right"><strong class="mono">${player.score.toFixed(1)}</strong><div class="rating-bar" style="margin-left:auto;margin-top:5px;width:56px"><span style="width:${Core.clamp(player.score, 0, 100)}%"></span></div></td>
              <td class="text-right mono">${formatInt(player.damage)}</td>
              <td class="text-right mono">${player.kills} / ${player.deaths} / ${player.assists}</td>
              <td class="text-right mono">${formatInt(player.dpm)}</td>
              <td class="text-right mono positive">${formatMoney(settlement?.receivedBy?.[player.id] || 0)}</td>
              <td class="text-right mono negative">${formatMoney(settlement?.paidBy?.[player.id] || 0)}</td>
              <td class="text-right mono ${net > 0 ? "positive" : net < 0 ? "negative" : ""}">${formatMoney(net, true)}</td>
            </tr>`;
          }).join("")}</tbody>
        </table></div>
        <div class="section-row" style="margin-top:20px"><div><h2>逐笔转账</h2><p>后二名分别向前二名支付</p></div><span class="tag gold">${transactions.length} 笔</span></div>
        <div class="transaction-list">${transactions.length ? transactions.map((tx) => {
          const from = playerByIdMap.get(tx.fromId);
          const to = playerByIdMap.get(tx.toId);
          return `<div class="transaction-row">
            <div class="transaction-person">${avatarMarkup(from)}<strong>${escapeHtml(from?.gameName || "未知")}</strong></div>
            <div class="transaction-arrow">→</div>
            <div class="transaction-person">${avatarMarkup(to)}<strong>${escapeHtml(to?.gameName || "未知")}</strong></div>
            <div class="transaction-amount">${formatMoney(tx.amount)}</div>
          </div>`;
        }).join("") : `<div class="empty-state" style="min-height:100px"><span>本局为流局或未结算，没有可生成的转账。</span></div>`}</div>
      </div>
      <div class="modal-footer"><span class="muted small" style="margin-right:auto">${escapeHtml(match.gameMode)} · ${escapeHtml(match.gameVersion || "")}</span><button class="secondary-button" data-action="export-match-csv" data-match-id="${escapeHtml(match.id)}">${icon("download")}导出本局</button><button class="primary-button" data-action="close-modal">${icon("check")}知道了</button></div>
    `);
  }

  function openAugmentModal(augmentId) {
    const id = Number(augmentId);
    const augment = augmentMeta(id);
    const entries = purePerformanceEntries().filter((entry) =>
      entry.augmentIds.includes(id)
    );
    if (!entries.length) return;
    const summary = aggregatePureAugments(entries)[0];
    const playerRows = state.players
      .map((player) => {
        const rows = entries.filter((entry) => entry.player.id === player.id);
        return {
          player,
          picks: rows.length,
          avgPressure: rows.length
            ? rows.reduce((sum, entry) => sum + entry.pressure, 0) / rows.length
            : 0,
          avgDamage: rows.length
            ? rows.reduce((sum, entry) => sum + entry.damage, 0) / rows.length
            : 0,
        };
      })
      .filter((row) => row.picks > 0)
      .sort((a, b) => b.picks - a.picks || b.avgPressure - a.avgPressure);
    openModal(`
      <div class="modal-header"><h2>海克斯详情 · ${escapeHtml(augment.name)}</h2><button class="icon-button small" data-action="close-modal" aria-label="关闭">${icon("close")}</button></div>
      <div class="detail-hero"><div class="detail-title"><div class="augment-modal-hero"><span class="augment-modal-icon">${augmentIconMarkup(augment,"large")}</span><div><h2>${escapeHtml(augment.name)}</h2><div class="detail-meta"><span>${augmentRarityInfo(augment.rarity).label}</span><span>${summary.picks} 次选取</span><span>历史纯实力数据</span></div></div></div></div><div class="detail-score">${summary.avgPressure.toFixed(0)}</div></div>
      <div class="modal-body">
        <div class="three-columns"><div class="score-part"><span>选取次数</span><strong>${summary.picks}</strong></div><div class="score-part"><span>场均英雄伤害</span><strong>${formatInt(summary.avgDamage)}</strong></div><div class="score-part"><span>同局输出百分位</span><strong>${summary.avgPressure.toFixed(0)}</strong></div></div>
        <div class="info-strip">${icon("info")}<span>同局输出百分位按该玩家本局 DPM 在五名成员中的位置计算，100 为最高。这里不统计红包胜负。</span></div>
        <div class="section-row"><div><h2>成员使用表现</h2><p>按选取次数排序</p></div><span class="tag blue">${playerRows.length} 人</span></div>
        <div class="table-shell"><table class="data-table"><thead><tr><th>成员</th><th class="text-right">选取</th><th class="text-right">场均伤害</th><th class="text-right">同局输出百分位</th></tr></thead><tbody>${playerRows.map(row=>`<tr><td>${playerCell(row.player,`${row.picks} 次`)}</td><td class="text-right mono">${row.picks}</td><td class="text-right mono">${formatInt(row.avgDamage)}</td><td class="text-right mono">${row.avgPressure.toFixed(0)}</td></tr>`).join("")}</tbody></table></div>
        <div class="section-row"><div><h2>全部选取记录</h2><p>点击任意一行查看该局纯实力详情</p></div><span class="tag">${entries.length} 局</span></div>
        <div class="table-shell"><table class="data-table"><thead><tr><th>时间</th><th>成员</th><th>英雄</th><th class="text-right">伤害</th><th class="text-right">DPM</th><th class="text-right">输出百分位</th></tr></thead><tbody>${entries.slice().sort((a,b)=>b.match.gameCreation-a.match.gameCreation).map(entry=>`<tr class="clickable-row" data-action="open-match" data-match-id="${escapeHtml(entry.match.id)}"><td class="mono">${formatDate(entry.match.gameCreation,true)}</td><td>${escapeHtml(entry.player.gameName)}</td><td><div class="champion-line">${championMarkup(entry.player)}</div></td><td class="text-right mono">${formatInt(entry.damage)}</td><td class="text-right mono">${formatInt(entry.dpm)}</td><td class="text-right mono">${entry.pressure.toFixed(0)}</td></tr>`).join("")}</tbody></table></div>
      </div>
      <div class="modal-footer"><span class="muted small" style="margin-right:auto">数据来自 ${entries.length} 局历史五人完整战绩</span><button class="primary-button" data-action="close-modal">${icon("check")}完成</button></div>
    `);
  }

  function openLegacyAugmentModal(augmentId) {
    const id = Number(augmentId);
    const augment = augmentMeta(id);
    const entries = trackedAugmentEntries().filter((entry) =>
      entry.augmentIds.includes(id)
    );
    if (!entries.length) return;

    const wins = entries.filter((entry) => entry.win).length;
    const winRate = wins / entries.length;
    const playerRows = state.players
      .map((player) => {
        const playerEntries = entries.filter(
          (entry) => entry.player.id === player.id
        );
        return {
          player,
          picks: playerEntries.length,
          wins: playerEntries.filter((entry) => entry.win).length,
        };
      })
      .filter((row) => row.picks > 0)
      .sort((a, b) => b.picks - a.picks || b.wins - a.wins);

    const partnerStats = new Map();
    for (const entry of entries) {
      for (const partnerId of entry.augmentIds) {
        if (partnerId === id) continue;
        const row = partnerStats.get(partnerId) || {
          augment: augmentMeta(partnerId),
          picks: 0,
          wins: 0,
        };
        row.picks += 1;
        if (entry.win) row.wins += 1;
        partnerStats.set(partnerId, row);
      }
    }
    const partners = [...partnerStats.values()]
      .map((row) => ({
        ...row,
        winRate: row.picks ? row.wins / row.picks : 0,
      }))
      .sort(
        (a, b) =>
          b.picks - a.picks ||
          b.winRate - a.winRate ||
          a.augment.name.localeCompare(b.augment.name, "zh-CN")
      )
      .slice(0, 6);
    const rarity = augmentRarityInfo(augment.rarity);
    const playerByIdMap = new Map(state.players.map((player) => [player.id, player]));

    openModal(`
      <div class="modal-header">
        <h2>海克斯详情</h2>
        <button class="icon-button small" data-action="close-modal" aria-label="关闭">${icon("close")}</button>
      </div>
      <div class="augment-modal-hero">
        ${augmentIconMarkup(augment, "hero")}
        <div class="augment-modal-title">
          <div class="eyebrow">AUGMENT ${augment.id}</div>
          <h2>${escapeHtml(augment.name)}</h2>
          <div class="augment-modal-tags">
            <span class="tag ${rarity.tone}">${rarity.label}</span>
            ${(augment.tags || []).map((tag) => `<span class="tag">${escapeHtml(augmentTagLabel(tag))}</span>`).join("")}
          </div>
        </div>
        <div class="augment-modal-kpis">
          <div><strong>${entries.length}</strong><span>选取次数</span></div>
          <div><strong class="${winRate >= 0.5 ? "positive" : "negative"}">${formatPercent(winRate, 0)}</strong><span>红包胜率</span></div>
          <div><strong>${playerRows.length}</strong><span>使用成员</span></div>
        </div>
      </div>
      <div class="modal-body">
        <div class="two-columns">
          <section>
            <div class="section-row" style="margin-top:0"><div><h2>成员使用情况</h2><p>选到该海克斯的次数与红包胜率</p></div></div>
            <div class="augment-modal-player-list">
              ${playerRows
                .map(
                  (row) => `<button class="augment-modal-player-row" data-action="open-player" data-player-id="${escapeHtml(row.player.id)}">
                    ${avatarMarkup(row.player)}
                    <div><strong>${escapeHtml(row.player.gameName)}</strong><span>${row.picks} 次 · ${row.wins} 胜 · ${formatPercent(row.wins / row.picks, 0)}</span></div>
                    ${icon("chevron")}
                  </button>`
                )
                .join("")}
            </div>
          </section>
          <section>
            <div class="section-row" style="margin-top:0"><div><h2>常见搭档</h2><p>与哪些海克斯一起出现最多</p></div></div>
            <div class="augment-modal-player-list">
              ${partners
                .map(
                  (partner) => `<button class="augment-modal-player-row" data-action="open-augment" data-augment-id="${partner.augment.id}">
                    ${augmentIconMarkup(partner.augment)}
                    <div><strong>${escapeHtml(partner.augment.name)}</strong><span>${partner.picks} 次 · 红包胜率 ${formatPercent(partner.winRate, 0)}</span></div>
                    ${icon("chevron")}
                  </button>`
                )
                .join("")}
            </div>
          </section>
        </div>
        <div class="section-row"><div><h2>最近选取</h2><p>最近八次拿到该海克斯的记录</p></div></div>
        <div class="table-shell">
          <table class="data-table">
            <thead><tr><th>时间</th><th>成员</th><th>英雄</th><th>红包结果</th><th class="text-right">伤害</th></tr></thead>
            <tbody>${entries
              .slice()
              .sort((a, b) => b.match.gameCreation - a.match.gameCreation)
              .slice(0, 8)
              .map(
                (entry) => `<tr class="clickable-row" data-action="open-match" data-match-id="${escapeHtml(entry.match.id)}">
                  <td class="mono">${formatDate(entry.match.gameCreation, true)}</td>
                  <td>${playerCell(playerByIdMap.get(entry.player.id) || entry.player, entry.player.roleLabel)}</td>
                  <td><div class="champion-line">${championMarkup(entry.player)}</div></td>
                  <td>${playerRedPacketBadge(
                    entry.match,
                    entry.player.id
                  )}</td>
                  <td class="text-right mono">${formatInt(entry.player.damage)}</td>
                </tr>`
              )
              .join("")}</tbody>
          </table>
        </div>
      </div>
      <div class="modal-footer"><span class="muted small" style="margin-right:auto">数据来自 ${entries.length} 条真实选择记录</span><button class="primary-button" data-action="close-modal">${icon("check")}完成</button></div>
    `);
  }

  function openPlayerModal(playerId) {
    const stats = groupPlayerStats().find((player) => player.id === playerId);
    if (!stats) return;
    const recent = stats.stats.entries.slice(0, 12);
    openModal(`
      <div class="modal-header"><h2>成员纯实力档案</h2><button class="icon-button small" data-action="close-modal" aria-label="关闭">${icon("close")}</button></div>
      <div class="detail-hero"><div class="detail-title"><h2>${avatarMarkup(stats)} ${escapeHtml(stats.gameName)}</h2><div class="detail-meta"><span>#${escapeHtml(stats.tagLine || "")}</span><span>${stats.stats.games} 局五人完整样本</span><span>历史纯实力版</span></div></div><div class="detail-score">${formatInt(stats.stats.avgDamage)}</div></div>
      <div class="modal-body">
        <div class="three-columns" style="grid-template-columns:repeat(4,minmax(0,1fr))"><div class="score-part"><span>场均伤害</span><strong>${formatInt(stats.stats.avgDamage)}</strong></div><div class="score-part"><span>累计伤害</span><strong>${formatInt(stats.stats.totalDamage)}</strong></div><div class="score-part"><span>场均 DPM</span><strong>${formatInt(stats.stats.avgDpm)}</strong></div><div class="score-part"><span>场均 KDA</span><strong>${stats.stats.avgKda.toFixed(2)}</strong></div></div>
        <div class="info-strip">${icon("info")}<span>历史纯实力版只按实际伤害排名，不统计红包胜负和收支。${stats.stats.games} 局样本中，场均伤害 ${formatInt(stats.stats.avgDamage)}，累计伤害 ${formatInt(stats.stats.totalDamage)}。</span></div>
        <div class="section-row"><div><h2>最近 ${recent.length} 局</h2><p>点击任意一行查看完整纯实力详情</p></div><span class="tag blue">纯数据</span></div>
        <div class="table-shell"><table class="data-table"><thead><tr><th>时间</th><th>英雄</th><th class="text-right">评分</th><th class="text-right">伤害</th><th class="text-right">K / D / A</th><th class="text-right">DPM</th></tr></thead><tbody>${recent.map(entry=>`<tr class="clickable-row" data-action="open-match" data-match-id="${escapeHtml(entry.match.id)}"><td class="mono">${formatDate(entry.match.gameCreation,true)}</td><td><div class="champion-line">${championMarkup(entry.player)}</div></td><td class="text-right mono">${entry.player.score.toFixed(1)}</td><td class="text-right mono">${formatInt(entry.player.damage)}</td><td class="text-right mono">${entry.player.kills} / ${entry.player.deaths} / ${entry.player.assists}</td><td class="text-right mono">${formatInt(entry.player.dpm)}</td></tr>`).join("")}</tbody></table></div>
      </div>
      <div class="modal-footer"><span class="muted small" style="margin-right:auto">数据来自 ${stats.stats.games} 局历史五人完整战绩</span><button class="primary-button" data-action="close-modal">${icon("check")}完成</button></div>
    `);
  }

  function openLegacyPlayerModal(playerId) {
    const stats = groupPlayerStats().find((player) => player.id === playerId);
    if (!stats) return;
    const tier = getTier(stats.stats.rating);
    const entries = stats.stats.entries.slice(0, 6);
    openModal(`
      <div class="modal-header"><h2>${escapeHtml(stats.gameName)} · 成员档案</h2><button class="icon-button small" data-action="close-modal" aria-label="关闭">${icon("close")}</button></div>
      <div class="detail-hero">
        <div class="detail-title"><h2>${avatarMarkup(stats)} ${escapeHtml(stats.gameName)} <span class="tag ${tier.tone}">${tier.label}</span></h2><div class="detail-meta"><span>#${escapeHtml(stats.tagLine)}</span><span>${stats.stats.games} 局样本</span><span>净值 ${formatMoney(stats.stats.net, true)}</span></div></div>
        <div class="detail-score">${stats.stats.rating.toFixed(1)}</div>
      </div>
      <div class="modal-body">
        <div class="three-columns">
          <div class="score-part"><span>最近状态</span><strong class="${stats.stats.form >= 0 ? "positive" : "negative"}">${stats.stats.form >= 0 ? "+" : ""}${stats.stats.form.toFixed(1)}</strong></div>
          <div class="score-part"><span>稳定度</span><strong>${stats.stats.consistency.toFixed(0)}</strong></div>
          <div class="score-part"><span>红包胜率</span><strong>${formatPercent(stats.stats.winRate, 0)}</strong></div>
        </div>
        <div class="section-row"><div><h2>最近六局</h2><p>按时间倒序</p></div><span class="tag blue">${formatInt(stats.stats.avgDamage)} 场均伤害</span></div>
        <div class="table-shell"><table class="data-table">
          <thead><tr><th>时间</th><th>英雄</th><th>红包结果</th><th class="text-right">评分</th><th class="text-right">伤害</th><th class="text-right">净额</th></tr></thead>
          <tbody>${entries.map((entry) => {
            const net = (entry.match.settlement?.receivedBy?.[playerId] || 0) - (entry.match.settlement?.paidBy?.[playerId] || 0);
            return `<tr class="clickable-row" data-action="open-match" data-match-id="${escapeHtml(entry.match.id)}"><td class="mono">${formatDate(entry.match.gameCreation, true)}</td><td><div class="champion-line">${championMarkup(entry.player)}</div></td><td>${playerRedPacketBadge(entry.match, playerId)}</td><td class="text-right mono">${entry.player.score.toFixed(1)}</td><td class="text-right mono">${formatInt(entry.player.damage)}</td><td class="text-right mono ${net > 0 ? "positive" : net < 0 ? "negative" : ""}">${formatMoney(net, true)}</td></tr>`;
          }).join("")}</tbody>
        </table></div>
      </div>
      <div class="modal-footer"><button class="primary-button" data-action="close-modal">${icon("check")}完成</button></div>
    `);
  }

  function participantRow(player = {}, index = 0) {
    const role = Core.roleKey(player);
    return `<div class="participant-edit-row" data-participant-row>
      <div class="field"><label>${index + 1}楼玩家</label><input data-field="name" value="${escapeHtml(player.gameName || "")}" placeholder="昵称" list="player-name-options" /></div>
      <div class="field"><label>英雄</label><input data-field="champion" value="${escapeHtml(player.championName || "")}" placeholder="英雄名" /></div>
      <div class="field"><label>定位</label><div class="select-wrap"><select data-field="role">${Object.entries(Core.ROLE_PROFILES).map(([key, profile]) => `<option value="${key}"${key === role ? " selected" : ""}>${profile.label}</option>`).join("")}</select></div></div>
      <div class="field"><label>伤害</label><input data-field="damage" type="number" min="0" step="1" value="${player.damage || 0}" /></div>
      <div class="field"><label>K</label><input data-field="kills" type="number" min="0" step="1" value="${player.kills || 0}" /></div>
      <div class="field"><label>D</label><input data-field="deaths" type="number" min="0" step="1" value="${player.deaths || 0}" /></div>
      <div class="field"><label>A</label><input data-field="assists" type="number" min="0" step="1" value="${player.assists || 0}" /></div>
      <div class="field"><label>承伤</label><input data-field="damageTaken" type="number" min="0" step="1" value="${player.damageTaken || 0}" /></div>
      <div class="field"><label>治疗</label><input data-field="healing" type="number" min="0" step="1" value="${player.healing || 0}" /></div>
      <div class="field"><label>金币</label><input data-field="goldEarned" type="number" min="0" step="1" value="${player.goldEarned || 0}" /></div>
      <div class="remove-part"><button type="button" class="icon-button small" data-action="remove-participant" aria-label="移除">${icon("trash")}</button></div>
    </div>`;
  }

  function renumberParticipantRows() {
    document.querySelectorAll("[data-participant-row]").forEach((row, index) => {
      const label = row.querySelector(".field > label");
      if (label) label.textContent = `${index + 1}楼玩家`;
    });
  }

  function openAddMatchModal() {
    const now = new Date();
    const dateValue = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 16);
    openModal(`
      <div class="modal-header"><h2>补录海斗对局</h2><button class="icon-button small" data-action="close-modal" aria-label="关闭">${icon("close")}</button></div>
      <form id="manual-match-form">
        <div class="modal-body">
          <div class="form-grid" style="grid-template-columns:repeat(3,minmax(0,1fr))">
            <div class="field"><label>对局时间</label><input name="date" type="datetime-local" value="${dateValue}" required /></div>
            <div class="field"><label>时长（分钟）</label><input name="duration" type="number" min="1" step="0.1" value="20" required /></div>
            <div class="field"><label>游戏结果（不计入红包统计）</label><div class="select-wrap"><select name="result"><option value="win">游戏胜</option><option value="loss">游戏负</option></select></div></div>
          </div>
          <div class="form-section" style="margin-top:20px">
            <div class="form-section-title"><div><h3>结算成员</h3><p>只需要填本车队参战成员，伤害决定转账。</p></div><button type="button" class="ghost-button" data-action="add-participant">${icon("plus")}添加成员</button></div>
            <div class="participant-editor" id="participant-editor">${state.players.map((player, index) => participantRow({ ...player, championName: "" }, index)).join("")}</div>
          </div>
          <div class="validation-message" id="manual-form-error"></div>
        </div>
        <div class="modal-footer"><button type="button" class="ghost-button" data-action="close-modal">取消</button><button type="submit" class="primary-button">${icon("check")}保存并结算</button></div>
      </form>
      <datalist id="player-name-options">${state.players.map((player) => `<option value="${escapeHtml(player.gameName)}"></option>`).join("")}</datalist>
    `);
  }

  function openAddPlayerModal() {
    openModal(`
      <div class="modal-header"><h2>新增成员</h2><button class="icon-button small" data-action="close-modal" aria-label="关闭">${icon("close")}</button></div>
      <form id="add-player-form">
        <div class="modal-body"><div class="two-columns"><div class="field"><label>昵称</label><input name="gameName" required placeholder="例如：夜斗zzz" /></div><div class="field"><label>Tag</label><input name="tagLine" placeholder="例如：63623" /></div></div><div class="validation-message" id="add-player-error"></div></div>
        <div class="modal-footer"><button type="button" class="ghost-button" data-action="close-modal">取消</button><button type="submit" class="primary-button">${icon("plus")}添加成员</button></div>
      </form>
    `, true);
  }

  function openModal(content, narrow = false) {
    els.modalRoot.innerHTML = `<div class="modal${narrow ? " narrow" : ""}" role="dialog" aria-modal="true">${content}</div>`;
    els.modalRoot.classList.add("open");
    document.body.style.overflow = "hidden";
  }

  function closeModal() {
    els.modalRoot.classList.remove("open");
    els.modalRoot.innerHTML = "";
    document.body.style.overflow = "";
  }

  function showToast(message) {
    window.clearTimeout(toastTimer);
    els.toast.textContent = message;
    els.toast.classList.add("visible");
    toastTimer = window.setTimeout(() => {
      els.toast.classList.remove("visible");
    }, 2800);
  }

  function downloadBlob(content, type, filename) {
    const blob = new Blob([content], { type });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  function exportJson() {
    downloadBlob(
      JSON.stringify(state, null, 2),
      "application/json;charset=utf-8",
      `hex-aram-ledger-${new Date().toISOString().slice(0, 10)}.json`
    );
  }

  function ledgerCsv(match = null) {
    const rows = [["matchId", "date", "payer", "receiver", "amount"]];
    for (const item of match ? [match] : state.matches) {
      for (const tx of item.settlement?.transactions || []) {
        rows.push([
          item.id,
          item.date,
          playerById(tx.fromId)?.gameName || tx.fromId,
          playerById(tx.toId)?.gameName || tx.toId,
          tx.amount.toFixed(2),
        ]);
      }
    }
    return rows
      .map((row) => row.map((cell) => `"${String(cell).replaceAll('"', '""')}"`).join(","))
      .join("\n");
  }

  function exportLedger(matchId = null) {
    const match = matchId ? state.matches.find((item) => String(item.id) === String(matchId)) : null;
    downloadBlob(
      `\uFEFF${ledgerCsv(match)}`,
      "text/csv;charset=utf-8",
      match ? `hex-aram-match-${match.id}.csv` : "hex-aram-ledger.csv"
    );
    showToast("CSV 已导出");
  }

  function handleImport(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const imported = JSON.parse(String(reader.result));
        if (!Array.isArray(imported.players) || !Array.isArray(imported.matches)) {
          throw new Error("存档格式不正确");
        }
        state = {
          ...createInitialState(),
          ...imported,
          settings: { ...Core.DEFAULT_SETTINGS, ...(imported.settings || {}) },
          matches: imported.matches.map((match) => ({
            ...match,
            settlement:
              match.settlement?.config?.teamTransfer
                ? match.settlement
                : Core.settleSoloMatch(
                    match,
                    { ...Core.DEFAULT_SETTINGS, ...(imported.settings || {}) }
                  ),
          })),
        };
        saveState();
        render();
        showToast("存档已导入");
      } catch (error) {
        showToast(`导入失败：${error.message}`);
      }
    };
    reader.readAsText(file);
  }

  function recalculateAll() {
    if (!window.confirm("用当前规则重算全部历史对局？已有结算会被覆盖。")) return;
    state.matches = state.matches.map((match) => ({
      ...match,
      settlement: Core.settleSoloMatch(match, state.settings),
    }));
    saveState();
    render();
    showToast("历史结算已按当前规则重算");
  }

  function resetState() {
    if (!window.confirm("恢复为客户端抓取的数据？手动补录和本地修改会丢失。")) return;
    state = createInitialState();
    saveState();
    render();
    closeModal();
    showToast("已恢复抓取数据");
  }

  function handleSettingsSubmit(form) {
    const data = new FormData(form);
    state.settings = {
      thirdFloorMultiplier:
        Number(data.get("thirdFloorMultiplier")) || 2,
      teamTransfer: Number(data.get("teamTransfer")) || 10,
      roundUnit: Number(data.get("roundUnit")) || 0.5,
    };
    saveState();
    render();
    showToast("结算规则已保存，对新补录对局生效");
  }

  function handleManualMatchSubmit(form) {
    const error = document.getElementById("manual-form-error");
    const data = new FormData(form);
    const duration = Number(data.get("duration"));
    const dateValue = String(data.get("date") || "");
    const rows = [...document.querySelectorAll("[data-participant-row]")].map((row) => {
      const field = (name) => row.querySelector(`[data-field="${name}"]`)?.value || "";
      return {
        name: field("name").trim(),
        champion: field("champion").trim() || "自定义英雄",
        role: field("role"),
        damage: Number(field("damage")) || 0,
        kills: Number(field("kills")) || 0,
        deaths: Number(field("deaths")) || 0,
        assists: Number(field("assists")) || 0,
        damageTaken: Number(field("damageTaken")) || 0,
        healing: Number(field("healing")) || 0,
        goldEarned: Number(field("goldEarned")) || 0,
      };
    });
    const names = rows.map((row) => row.name.toLowerCase());
    const errorMessage = !dateValue
      ? "请填写对局时间"
      : duration <= 0
        ? "对局时长必须大于 0"
        : rows.length < 2
          ? "至少需要两名结算成员"
          : rows.some((row) => !row.name || row.damage <= 0)
            ? "请填写成员昵称和大于 0 的伤害"
            : new Set(names).size !== names.length
              ? "同一局不能重复添加同一名玩家"
              : "";
    if (errorMessage) {
      error.textContent = errorMessage;
      error.classList.add("visible");
      return;
    }

    const matchPlayers = rows.map((row) => {
      let player = state.players.find(
        (entry) => entry.gameName.toLowerCase() === row.name.toLowerCase()
      );
      if (!player) {
        player = {
          id: makeId(),
          gameName: row.name,
          tagLine: "",
          matches: 0,
          color: PLAYER_COLORS[state.players.length % PLAYER_COLORS.length],
        };
        state.players.push(player);
      }
      return {
        id: player.id,
        gameName: player.gameName,
        tagLine: player.tagLine,
        teamId: 100,
        championId: 0,
        championName: row.champion,
        championAlias: "",
        championRoles: [row.role],
        championPortrait: "",
        win: data.get("result") === "win",
        kills: row.kills,
        deaths: row.deaths,
        assists: row.assists,
        damage: row.damage,
        damageTaken: row.damageTaken,
        selfMitigated: 0,
        healing: row.healing,
        goldEarned: row.goldEarned,
        crowdControlTime: 0,
        totalCrowdControl: 0,
        champLevel: 18,
        items: [],
        augments: [],
        summonerSpells: [],
        tracked: true,
      };
    });
    const gameCreation = new Date(dateValue).getTime();
    const match = {
      id: `manual-${Date.now()}`,
      date: new Date(gameCreation).toISOString(),
      gameCreation,
      durationSeconds: Math.round(duration * 60),
      queueId: 2400,
      gameMode: "KIWI",
      gameVersion: "manual",
      platformId: "LOCAL",
      winningTeamId: data.get("result") === "win" ? 100 : 200,
      trackedTeamId: 100,
      groupPlayerCount: matchPlayers.length,
      source: "manual",
      players: matchPlayers,
      floorOrder: matchPlayers.map((player, index) => ({
        floor: index + 1,
        playerId: player.id,
        gameName: player.gameName,
        tagLine: player.tagLine,
        championId: player.championId,
      })),
      settlementEligible: matchPlayers.length === 5,
    };
    match.settlement = Core.settleSoloMatch(match, state.settings);
    state.matches.unshift(match);
    saveState();
    closeModal();
    render();
    showToast("对局已保存并完成结算");
  }

  function handleAddPlayerSubmit(form) {
    const data = new FormData(form);
    const gameName = String(data.get("gameName") || "").trim();
    const tagLine = String(data.get("tagLine") || "").trim();
    const error = document.getElementById("add-player-error");
    if (!gameName) {
      error.textContent = "请填写昵称";
      error.classList.add("visible");
      return;
    }
    const exists = state.players.some(
      (player) =>
        player.gameName.toLowerCase() === gameName.toLowerCase() &&
        player.tagLine === tagLine
    );
    if (exists) {
      error.textContent = "这个成员已经在小组里了";
      error.classList.add("visible");
      return;
    }
    state.players.push({
      id: makeId(),
      gameName,
      tagLine,
      matches: 0,
      color: PLAYER_COLORS[state.players.length % PLAYER_COLORS.length],
    });
    saveState();
    closeModal();
    render();
    showToast("成员已添加");
  }

  function setTheme(theme) {
    document.body.dataset.theme = theme;
    const use = els.themeToggle.querySelector("use");
    use.setAttribute("href", theme === "light" ? "#icon-moon" : "#icon-sun");
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {}
  }

  function initTheme() {
    let saved = "dark";
    try {
      saved = localStorage.getItem(THEME_KEY) || "dark";
    } catch {}
    setTheme(saved === "light" ? "light" : "dark");
  }

  document.addEventListener("click", (event) => {
    const nav = event.target.closest(".nav-item");
    if (nav?.dataset.view) {
      ui.view = nav.dataset.view;
      render();
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    const viewLink = event.target.closest("[data-view]:not(.nav-item)");
    if (viewLink?.dataset.view) {
      ui.view = viewLink.dataset.view;
      render();
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    const actionEl = event.target.closest("[data-action]");
    if (!actionEl) {
      if (event.target === els.modalRoot) closeModal();
      return;
    }
    const action = actionEl.dataset.action;
    if (action === "open-match") openMatchModal(actionEl.dataset.matchId);
    if (action === "open-player") openPlayerModal(actionEl.dataset.playerId);
    if (action === "open-augment") openAugmentModal(actionEl.dataset.augmentId);
    if (action === "open-hero-win") {
      openHeroWinModal(actionEl.dataset.heroKey);
    }
    if (action === "open-bomb-player") {
      openBombPlayerModal(actionEl.dataset.playerId);
    }
    if (action === "augment-rarity") {
      ui.augmentRarity = actionEl.dataset.rarity || "all";
      render();
    }
    if (action === "toggle-luck-player") {
      const playerId = actionEl.dataset.playerId || "";
      ui.luckExpandedPlayer =
        ui.luckExpandedPlayer === playerId ? "" : playerId;
      render();
    }
    if (action === "toggle-void-player") {
      const playerId = actionEl.dataset.playerId || "";
      ui.voidExpandedPlayer =
        ui.voidExpandedPlayer === playerId ? "" : playerId;
      render();
    }
    if (action === "close-modal") closeModal();
    if (action === "add-player") openAddPlayerModal();
    if (action === "export-json") exportJson();
    if (action === "export-ledger") exportLedger();
    if (action === "export-match-csv") exportLedger(actionEl.dataset.matchId);
    if (action === "import-json") els.fileInput.click();
    if (action === "recalculate-all") recalculateAll();
    if (action === "reset-state") resetState();
    if (action === "daily-prev") {
      ui.view = "daily";
      ui.dailyDate = shiftDateKey(ui.dailyDate || localDateKey(new Date()), -1);
      render();
    }
    if (action === "daily-next") {
      ui.view = "daily";
      ui.dailyDate = shiftDateKey(ui.dailyDate || localDateKey(new Date()), 1);
      render();
    }
    if (action === "daily-latest") {
      ui.view = "daily";
      ui.dailyDate =
        state.matches
          .map((match) => localDateKey(match.gameCreation))
          .sort()
          .at(-1) || localDateKey(new Date());
      render();
    }
    if (action === "daily-select") {
      ui.view = "daily";
      ui.dailyDate = actionEl.dataset.date || ui.dailyDate;
      render();
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
    if (action === "add-participant") {
      const editor = document.getElementById("participant-editor");
      if (!editor) return;
      const count = editor.querySelectorAll("[data-participant-row]").length;
      if (count >= 10) {
        showToast("一局最多录入 10 名成员");
        return;
      }
      editor.insertAdjacentHTML("beforeend", participantRow({}, count));
    }
    if (action === "remove-participant") {
      const editor = document.getElementById("participant-editor");
      if (!editor || editor.querySelectorAll("[data-participant-row]").length <= 2) {
        showToast("至少保留两名成员");
        return;
      }
      actionEl.closest("[data-participant-row]")?.remove();
      renumberParticipantRows();
    }
  });

  document.addEventListener("input", (event) => {
    if (event.target.id === "match-search") {
      ui.matchSearch = event.target.value;
      const body = document.getElementById("matches-table-body");
      if (body) body.innerHTML = renderMatchTableRows(filteredMatches());
    }
  });

  document.addEventListener("change", (event) => {
    if (event.target.id === "match-player-filter") {
      ui.matchPlayer = event.target.value;
      render();
    }
    if (event.target.id === "daily-date-input") {
      ui.dailyDate = event.target.value || localDateKey(new Date());
      render();
    }
    if (event.target === els.fileInput) {
      handleImport(event.target.files?.[0]);
      els.fileInput.value = "";
    }
  });

  document.addEventListener("submit", (event) => {
    if (event.target.id === "settings-form") {
      event.preventDefault();
      handleSettingsSubmit(event.target);
    }
    if (event.target.id === "manual-match-form") {
      event.preventDefault();
      handleManualMatchSubmit(event.target);
    }
    if (event.target.id === "add-player-form") {
      event.preventDefault();
      handleAddPlayerSubmit(event.target);
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeModal();
    if (event.key === "Enter" && event.target.matches?.("[data-match-id].clickable-row")) {
      openMatchModal(event.target.dataset.matchId);
    }
  });

  document.getElementById("add-match-button").addEventListener("click", openAddMatchModal);
  document.getElementById("import-button").addEventListener("click", () => els.fileInput.click());
  els.themeToggle.addEventListener("click", () => {
    setTheme(document.body.dataset.theme === "light" ? "dark" : "light");
  });

  els.fileInput.accept = ".json,application/json";
  initTheme();
  render();
})();
