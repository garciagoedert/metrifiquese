/**
 * Metrifique-se CRM - Performance Dashboard, Filters, Charts & Global Audit Feed
 * Reactive filtering by Entry Date, Origin Tags, Lifecycle/Kanban Stages, and Owner.
 */

class AnalyticsManager {
  constructor() {
    this.charts = {};
    this.filters = this.loadSavedFilters();
    this.init();
  }

  getDefaultFilters() {
    return {
      preset: 'all',
      startDate: '',
      endDate: '',
      tags: [],
      lifecycleStage: 'all',
      pipelineStage: 'all',
      ownerId: 'all'
    };
  }

  loadSavedFilters() {
    try {
      const raw = sessionStorage.getItem('mq_dashboard_filters');
      if (raw) {
        const parsed = JSON.parse(raw);
        return { ...this.getDefaultFilters(), ...parsed, tags: Array.isArray(parsed.tags) ? parsed.tags : [] };
      }
    } catch (_) {}
    return this.getDefaultFilters();
  }

  saveFilters() {
    try {
      sessionStorage.setItem('mq_dashboard_filters', JSON.stringify(this.filters));
    } catch (_) {}
  }

  init() {
    document.addEventListener('DOMContentLoaded', () => {
      this.populateFilterOptions();
      this.syncFilterUI();
      this.bindFilterEvents();
      this.bindAuditEvents();
      this.observeThemeChanges();
      setTimeout(() => this.renderAll(), 180);
    });

    window.addEventListener('deals-synced', () => this.renderAll());
    window.addEventListener('leads-synced', () => this.renderAll());
    window.addEventListener('profile-synced', () => {
      this.populateFilterOptions();
      this.syncFilterUI();
      this.renderAll();
    });
    window.addEventListener('audit-log-updated', () => {
      this.renderAuditFeed();
      this.renderFullAuditModal();
    });
  }

  observeThemeChanges() {
    if (typeof MutationObserver === 'undefined') return;
    const obs = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.attributeName === 'data-theme') {
          this.renderAll();
          break;
        }
      }
    });
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  }

  // ── TIMEZONE-SAFE LOCAL DATE HELPERS ──────────────────────────────────
  toLocalYMD(dateObj) {
    const dt = dateObj instanceof Date ? dateObj : new Date(dateObj);
    if (Number.isNaN(dt.getTime())) return '';
    const pad = n => String(n).padStart(2, '0');
    return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
  }

  parseLocalStartMs(ymd) {
    if (!ymd) return null;
    const [y, m, d] = ymd.split('-').map(Number);
    if (!y || !m || !d) return null;
    return new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
  }

  parseLocalEndMs(ymd) {
    if (!ymd) return null;
    const [y, m, d] = ymd.split('-').map(Number);
    if (!y || !m || !d) return null;
    return new Date(y, m - 1, d, 23, 59, 59, 999).getTime();
  }

  applyPreset(preset) {
    const now = new Date();
    const todayYmd = this.toLocalYMD(now);
    this.filters.preset = preset;

    if (preset === 'all') {
      this.filters.startDate = '';
      this.filters.endDate = '';
    } else if (preset === 'today') {
      this.filters.startDate = todayYmd;
      this.filters.endDate = todayYmd;
    } else if (preset === '7d') {
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
      this.filters.startDate = this.toLocalYMD(start);
      this.filters.endDate = todayYmd;
    } else if (preset === '30d') {
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29);
      this.filters.startDate = this.toLocalYMD(start);
      this.filters.endDate = todayYmd;
    } else if (preset === 'month') {
      const start = new Date(now.getFullYear(), now.getMonth(), 1);
      this.filters.startDate = this.toLocalYMD(start);
      this.filters.endDate = todayYmd;
    } else if (preset === 'prev_month') {
      const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const end = new Date(now.getFullYear(), now.getMonth(), 0);
      this.filters.startDate = this.toLocalYMD(start);
      this.filters.endDate = this.toLocalYMD(end);
    }

    this.saveFilters();
    this.syncFilterUI();
    this.renderAll();
  }

  populateFilterOptions() {
    if (!window.crmStore) return;
    const esc = window.mqSecurity ? window.mqSecurity.escapeHtml : (v => String(v ?? ''));
    const escAttr = window.mqSecurity ? window.mqSecurity.escapeAttr : esc;

    const ownerSelect = document.getElementById('dash-owner-filter');
    if (ownerSelect) {
      const canViewAll = window.crmStore.canAccess('view_all_leads');
      const members = window.crmStore.getTeamMembers();
      let html = `<option value="all">${canViewAll ? 'Todos os Responsáveis' : 'Escopo: Meus Leads'}</option>`;
      if (canViewAll) {
        html += `<option value="unassigned">Sem Responsável</option>`;
        html += members.map(m => `<option value="${escAttr(m.id)}">${esc(m.full_name)}</option>`).join('');
      } else {
        html += `<option value="mine">Somente Meus Leads</option><option value="unassigned">Fila Sem Responsável</option>`;
      }
      ownerSelect.innerHTML = html;
      ownerSelect.value = [...ownerSelect.options].some(o => o.value === this.filters.ownerId) ? this.filters.ownerId : 'all';
    }

    const pipeStageEl = document.getElementById('dash-pipeline-stage-filter');
    if (pipeStageEl) {
      const stages = window.crmStore.getStages();
      pipeStageEl.innerHTML = `<option value="all">Todas as Colunas</option>` +
        stages.map(s => `<option value="${escAttr(s.id)}">${esc(s.name)}</option>`).join('');
      pipeStageEl.value = [...pipeStageEl.options].some(o => o.value === this.filters.pipelineStage) ? this.filters.pipelineStage : 'all';
    }

    // Populate Audit log user filters
    const members = window.crmStore.getTeamMembers();
    const userOptions = `<option value="all">Todos os usuários</option>` +
      members.map(m => `<option value="${escAttr(m.id)}">${esc(m.full_name)}</option>`).join('');
    ['audit-quick-user', 'audit-modal-user'].forEach(id => {
      const el = document.getElementById(id);
      if (el) {
        const cur = el.value || 'all';
        el.innerHTML = userOptions;
        el.value = [...el.options].some(o => o.value === cur) ? cur : 'all';
      }
    });
  }

  bindFilterEvents() {
    document.querySelectorAll('.js-dash-preset').forEach(btn => {
      btn.addEventListener('click', () => this.applyPreset(btn.dataset.preset));
    });

    const startInput = document.getElementById('dash-date-start');
    const endInput = document.getElementById('dash-date-end');
    [startInput, endInput].forEach(el => {
      if (!el) return;
      el.addEventListener('change', () => {
        this.filters.preset = 'custom';
        this.filters.startDate = startInput ? startInput.value : '';
        this.filters.endDate = endInput ? endInput.value : '';
        this.saveFilters();
        this.syncFilterUI();
        this.renderAll();
      });
    });

    document.querySelectorAll('.js-dash-tag-toggle').forEach(btn => {
      btn.addEventListener('click', () => {
        const tag = btn.dataset.tag;
        if (!tag) return;
        const idx = this.filters.tags.indexOf(tag);
        if (idx >= 0) this.filters.tags.splice(idx, 1);
        else this.filters.tags.push(tag);
        this.saveFilters();
        this.syncFilterUI();
        this.renderAll();
      });
    });

    const stageEl = document.getElementById('dash-stage-filter');
    if (stageEl) {
      stageEl.addEventListener('change', () => {
        this.filters.lifecycleStage = stageEl.value;
        this.saveFilters();
        this.syncFilterUI();
        this.renderAll();
      });
    }

    const pipeEl = document.getElementById('dash-pipeline-stage-filter');
    if (pipeEl) {
      pipeEl.addEventListener('change', () => {
        this.filters.pipelineStage = pipeEl.value;
        this.saveFilters();
        this.syncFilterUI();
        this.renderAll();
      });
    }

    const ownerEl = document.getElementById('dash-owner-filter');
    if (ownerEl) {
      ownerEl.addEventListener('change', () => {
        this.filters.ownerId = ownerEl.value;
        this.saveFilters();
        this.syncFilterUI();
        this.renderAll();
      });
    }

    const clearBtn = document.getElementById('dash-clear-filters-btn');
    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        this.filters = this.getDefaultFilters();
        this.saveFilters();
        this.syncFilterUI();
        this.renderAll();
      });
    }
  }

  syncFilterUI() {
    document.querySelectorAll('.js-dash-preset').forEach(btn => {
      btn.classList.toggle('is-active', btn.dataset.preset === this.filters.preset);
    });

    const startEl = document.getElementById('dash-date-start');
    const endEl = document.getElementById('dash-date-end');
    if (startEl) startEl.value = this.filters.startDate || '';
    if (endEl) endEl.value = this.filters.endDate || '';

    document.querySelectorAll('.js-dash-tag-toggle').forEach(btn => {
      const checked = this.filters.tags.includes(btn.dataset.tag);
      btn.classList.toggle('is-checked', checked);
      btn.setAttribute('aria-pressed', checked ? 'true' : 'false');
    });

    const stageEl = document.getElementById('dash-stage-filter');
    if (stageEl) stageEl.value = this.filters.lifecycleStage || 'all';

    const pipeEl = document.getElementById('dash-pipeline-stage-filter');
    if (pipeEl) pipeEl.value = this.filters.pipelineStage || 'all';

    const ownerEl = document.getElementById('dash-owner-filter');
    if (ownerEl) ownerEl.value = this.filters.ownerId || 'all';

    this.renderActiveChips();
  }

  renderActiveChips() {
    const chipsContainer = document.getElementById('dash-active-chips');
    if (!chipsContainer) return;

    const esc = window.mqSecurity ? window.mqSecurity.escapeHtml : (v => String(v ?? ''));
    const escAttr = window.mqSecurity ? window.mqSecurity.escapeAttr : esc;
    const chips = [];

    if (this.filters.startDate || this.filters.endDate) {
      const s = this.filters.startDate ? this.filters.startDate.split('-').reverse().join('/') : '...';
      const e = this.filters.endDate ? this.filters.endDate.split('-').reverse().join('/') : '...';
      chips.push({ key: 'date', label: `Período: ${s} → ${e}` });
    }
    this.filters.tags.forEach(t => {
      chips.push({ key: `tag:${t}`, label: `Origem: ${t}` });
    });
    if (this.filters.lifecycleStage !== 'all') {
      chips.push({ key: 'stage', label: `Estágio: ${this.filters.lifecycleStage.toUpperCase()}` });
    }
    if (this.filters.pipelineStage !== 'all' && window.crmStore) {
      const st = window.crmStore.getStages().find(s => s.id === this.filters.pipelineStage);
      chips.push({ key: 'pipe', label: `Kanban: ${st ? st.name : this.filters.pipelineStage}` });
    }
    if (this.filters.ownerId !== 'all' && window.crmStore) {
      const owner = this.filters.ownerId === 'unassigned'
        ? 'Sem responsável'
        : this.filters.ownerId === 'mine'
          ? 'Meus Leads'
          : (window.crmStore.getUserById(this.filters.ownerId)?.full_name || this.filters.ownerId);
      chips.push({ key: 'owner', label: `Responsável: ${owner}` });
    }

    if (chips.length === 0) {
      chipsContainer.classList.add('d-none');
      chipsContainer.innerHTML = '';
      return;
    }

    chipsContainer.classList.remove('d-none');
    chipsContainer.innerHTML = chips.map(c => `
      <span class="mq-filter-chip">
        <span>${esc(c.label)}</span>
        <button type="button" aria-label="Remover filtro ${escAttr(c.label)}" onclick="window.analyticsManager.removeFilterChip('${escAttr(c.key)}')">
          <i class="ti ti-x" aria-hidden="true"></i>
        </button>
      </span>
    `).join('');
  }

  removeFilterChip(key) {
    if (key === 'date') {
      this.filters.preset = 'all';
      this.filters.startDate = '';
      this.filters.endDate = '';
    } else if (key.startsWith('tag:')) {
      const tag = key.slice(4);
      this.filters.tags = this.filters.tags.filter(t => t !== tag);
    } else if (key === 'stage') {
      this.filters.lifecycleStage = 'all';
    } else if (key === 'pipe') {
      this.filters.pipelineStage = 'all';
    } else if (key === 'owner') {
      this.filters.ownerId = 'all';
    }
    this.saveFilters();
    this.syncFilterUI();
    this.renderAll();
  }

  // ── FILTERED DATASET ENGINE ───────────────────────────────────────────
  getFilteredData(overrideStartMs = null, overrideEndMs = null) {
    const allLeads = window.crmStore ? window.crmStore.getLeads() : [];
    const allDeals = window.crmStore ? window.crmStore.getDeals() : [];
    const currentUser = window.crmStore ? (window.crmStore.getUser() || {}) : {};

    const startMs = overrideStartMs !== null ? overrideStartMs : this.parseLocalStartMs(this.filters.startDate);
    const endMs = overrideEndMs !== null ? overrideEndMs : this.parseLocalEndMs(this.filters.endDate);

    // Build lookup for deals by lead_id
    const dealsByLead = new Map();
    allDeals.forEach(d => {
      if (!d.lead_id) return;
      if (!dealsByLead.has(d.lead_id)) dealsByLead.set(d.lead_id, []);
      dealsByLead.get(d.lead_id).push(d);
    });

    const filteredLeads = allLeads.filter(l => {
      const entryMs = new Date(l.entry_date || l.created_at || 0).getTime();
      if (startMs !== null && entryMs < startMs) return false;
      if (endMs !== null && entryMs > endMs) return false;

      if (this.filters.tags.length > 0) {
        const matchesOrigin = this.filters.tags.includes(l.source) ||
          (Array.isArray(l.tags) && l.tags.some(t => this.filters.tags.includes(t)));
        if (!matchesOrigin) return false;
      }

      if (this.filters.lifecycleStage !== 'all' && l.lifecycle_stage !== this.filters.lifecycleStage) {
        return false;
      }

      if (this.filters.pipelineStage !== 'all') {
        const leadDeals = dealsByLead.get(l.id) || [];
        const hasStage = l.stage_id === this.filters.pipelineStage || leadDeals.some(d => d.stage_id === this.filters.pipelineStage);
        if (!hasStage) return false;
      }

      if (this.filters.ownerId === 'unassigned') {
        if (l.assigned_to) return false;
      } else if (this.filters.ownerId === 'mine') {
        if (l.assigned_to !== currentUser.id) return false;
      } else if (this.filters.ownerId !== 'all') {
        if (l.assigned_to !== this.filters.ownerId) return false;
      }

      return true;
    });

    const leadMap = new Map(allLeads.map(l => [l.id, l]));
    const filteredLeadIds = new Set(filteredLeads.map(l => l.id));

    const hasLeadScopedFilters = Boolean(
      this.filters.tags.length > 0 ||
      this.filters.lifecycleStage !== 'all'
    );

    const filteredDeals = allDeals.filter(d => {
      const linkedLead = d.lead_id ? leadMap.get(d.lead_id) : null;
      if (d.lead_id && linkedLead) {
        if (!filteredLeadIds.has(d.lead_id)) return false;
      } else if (hasLeadScopedFilters) {
        return false;
      } else {
        const dealMs = new Date(d.created_at || 0).getTime();
        if (startMs !== null && dealMs < startMs) return false;
        if (endMs !== null && dealMs > endMs) return false;

        const dealOwner = d.assigned_to || null;
        if (this.filters.ownerId === 'unassigned' && dealOwner) return false;
        if (this.filters.ownerId === 'mine' && dealOwner !== currentUser.id) return false;
        if (!['all', 'unassigned', 'mine'].includes(this.filters.ownerId) && dealOwner !== this.filters.ownerId) return false;
      }

      if (this.filters.pipelineStage !== 'all' && d.stage_id !== this.filters.pipelineStage) {
        return false;
      }
      return true;
    });

    return { leads: filteredLeads, deals: filteredDeals, allLeads, allDeals };
  }

  getCRMStats() {
    const { leads, deals } = this.getFilteredData();
    return this._computeStats(leads, deals);
  }

  _computeStats(leads, deals) {
    const totalLeads = leads.length;
    const mqlCount = leads.filter(l => l.lifecycle_stage === 'mql').length;
    const sqlCount = leads.filter(l => l.lifecycle_stage === 'sql').length;
    const oppCount = leads.filter(l => l.lifecycle_stage === 'opportunity').length;
    const customerCount = leads.filter(l => l.lifecycle_stage === 'customer').length;
    const unassignedCount = leads.filter(l => !l.assigned_to).length;

    const wonDeals = deals.filter(d => d.status === 'won' || d.stage_id === 'stage-5');
    const lostDeals = deals.filter(d => d.status === 'lost' || d.stage_id === 'stage-lost');
    const openDeals = deals.filter(d => d.status !== 'won' && d.status !== 'lost' && d.stage_id !== 'stage-5' && d.stage_id !== 'stage-lost');

    const totalPipelineValue = openDeals.reduce((s, d) => s + (parseFloat(d.value) || 0), 0);
    const wonValue = wonDeals.reduce((s, d) => s + (parseFloat(d.value) || 0), 0);
    const lostValue = lostDeals.reduce((s, d) => s + (parseFloat(d.value) || 0), 0);
    const avgTicket = wonDeals.length > 0 ? (wonValue / wonDeals.length) : 0;

    const convertedLeadIds = new Set(
      leads.filter(l => l.lifecycle_stage === 'customer').map(l => l.id)
    );
    wonDeals.forEach(d => {
      if (d.lead_id) convertedLeadIds.add(d.lead_id);
    });

    const conversionRateNum = totalLeads > 0
      ? (convertedLeadIds.size / totalLeads) * 100
      : (deals.length > 0 ? (wonDeals.length / deals.length) * 100 : 0);

    return {
      totalLeads,
      mqlCount,
      sqlCount,
      oppCount,
      customerCount,
      unassignedCount,
      openDealsCount: openDeals.length,
      wonDeals: wonDeals.length,
      lostDeals: lostDeals.length,
      totalPipelineValue,
      wonValue,
      lostValue,
      avgTicket,
      conversionRateNum,
      conversionRate: conversionRateNum.toFixed(1),
      leads,
      deals
    };
  }

  getPreviousPeriodComparison(currentStats) {
    const startMs = this.parseLocalStartMs(this.filters.startDate);
    const endMs = this.parseLocalEndMs(this.filters.endDate);
    if (startMs === null || endMs === null || endMs < startMs) return null;

    const span = (endMs - startMs) + 1;
    const prevEndMs = startMs - 1;
    const prevStartMs = prevEndMs - span + 1;
    const prevData = this.getFilteredData(prevStartMs, prevEndMs);
    const prevStats = this._computeStats(prevData.leads, prevData.deals);

    const calcPctDelta = (cur, prev) => {
      if (prev === 0) return cur > 0 ? 100 : 0;
      return Math.round(((cur - prev) / prev) * 1000) / 10;
    };

    return {
      leadsDelta: calcPctDelta(currentStats.totalLeads, prevStats.totalLeads),
      convDelta: Math.round((currentStats.conversionRateNum - prevStats.conversionRateNum) * 10) / 10
    };
  }

  renderAll() {
    const countBadge = document.getElementById('dash-matching-count');
    const stats = this.getCRMStats();
    if (countBadge) {
      countBadge.textContent = `${stats.totalLeads} ${stats.totalLeads === 1 ? 'lead' : 'leads'}`;
    }

    this.renderMetricsCards(stats);
    this.renderLeadsTimelineChart(stats);
    this.renderFunnelChart(stats);
    this.renderSourcesChart(stats);
    this.renderTeamPerformanceTable(stats);
    this.renderRevenueChart(stats);
    this.renderInsightsSection(stats);
    this.renderAuditFeed();
  }

  renderMetricsCards(precomputedStats = null) {
    const stats = precomputedStats || this.getCRMStats();
    const set = (id, val) => { const el = document.getElementById(id); if (el) el.innerText = val; };
    const formatBRL = val => 'R$ ' + val.toLocaleString('pt-BR', { minimumFractionDigits: 2 });

    set('stat-total-leads', stats.totalLeads);
    set('stat-conversion-rate', stats.conversionRate + '%');
    set('stat-pipeline-value', formatBRL(stats.totalPipelineValue));
    set('stat-won-value', formatBRL(stats.wonValue));

    const prev = this.getPreviousPeriodComparison(stats);
    const leadsDeltaEl = document.getElementById('stat-leads-delta');
    if (leadsDeltaEl) {
      if (prev) {
        const up = prev.leadsDelta >= 0;
        leadsDeltaEl.className = `${up ? 'text-success' : 'text-danger'} fs-2 fw-semibold`;
        leadsDeltaEl.innerHTML = `<i class="ti ${up ? 'ti-arrow-up-right' : 'ti-arrow-down-right'} me-1" aria-hidden="true"></i>${up ? '+' : ''}${prev.leadsDelta}% vs período anterior`;
      } else {
        leadsDeltaEl.className = 'text-muted fs-2 fw-semibold';
        leadsDeltaEl.textContent = `${stats.unassignedCount} sem responsável`;
      }
    }

    const convMetaEl = document.getElementById('stat-conversion-meta');
    if (convMetaEl) {
      if (prev) {
        const up = prev.convDelta >= 0;
        convMetaEl.className = `${up ? 'text-success' : 'text-danger'} fs-2 fw-semibold`;
        convMetaEl.innerHTML = `<i class="ti ${up ? 'ti-arrow-up-right' : 'ti-arrow-down-right'} me-1" aria-hidden="true"></i>${up ? '+' : ''}${prev.convDelta} p.p. vs período anterior`;
      } else {
        convMetaEl.className = 'text-muted fs-2 fw-semibold';
        convMetaEl.textContent = `${stats.mqlCount + stats.sqlCount} qualificados (MQL/SQL)`;
      }
    }

    set('stat-pipeline-meta', `${stats.openDealsCount} negócio${stats.openDealsCount === 1 ? '' : 's'} ativo${stats.openDealsCount === 1 ? '' : 's'}`);
    set('stat-ticket-meta', `Ticket médio: ${formatBRL(stats.avgTicket)} (${stats.wonDeals} ganho${stats.wonDeals === 1 ? '' : 's'})`);
    set('stat-won-deals', stats.wonDeals + ' fechados');
    set('stat-lost-deals', stats.lostDeals + ' perdidos');
  }

  getPrimaryColor() {
    try {
      const val = getComputedStyle(document.documentElement).getPropertyValue('--theme-primary').trim();
      if (val && /^#[0-9a-fA-F]{3,8}$/.test(val)) return val;
    } catch (_) {}
    return '#143E2B';
  }

  // ── EVOLUÇÃO DE ENTRADA DE LEADS (POR ENTRY_DATE) ─────────────────────
  renderLeadsTimelineChart(precomputedStats = null) {
    const chartEl = document.getElementById('leads-timeline-chart');
    if (!chartEl || !window.ApexCharts) return;

    const stats = precomputedStats || this.getCRMStats();
    const leads = stats.leads || [];
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    const axisColor = isDark ? '#A1A1AA' : '#52525B';
    const primaryColor = this.getPrimaryColor();

    const startMs = this.parseLocalStartMs(this.filters.startDate);
    const endMs = this.parseLocalEndMs(this.filters.endDate);
    let spanDays = 30;
    if (startMs && endMs && endMs >= startMs) {
      spanDays = Math.max(1, Math.round((endMs - startMs) / 86400000) + 1);
    } else if (leads.length > 0) {
      const timestamps = leads.map(l => new Date(l.entry_date || l.created_at || 0).getTime()).filter(t => !Number.isNaN(t) && t > 0);
      if (timestamps.length > 0) {
        const minT = Math.min(...timestamps);
        const maxT = Math.max(...timestamps);
        spanDays = Math.max(1, Math.round((maxT - minT) / 86400000) + 1);
      }
    }

    const useMonthly = spanDays > 90;
    const buckets = new Map();

    if (!useMonthly && spanDays <= 31) {
      const endDate = endMs ? new Date(endMs) : new Date();
      const daysCount = Math.min(31, Math.max(7, spanDays));
      for (let i = daysCount - 1; i >= 0; i--) {
        const d = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate() - i);
        const key = this.toLocalYMD(d);
        buckets.set(key, { label: d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }), count: 0 });
      }
      leads.forEach(l => {
        const dt = new Date(l.entry_date || l.created_at || 0);
        const key = this.toLocalYMD(dt);
        if (buckets.has(key)) buckets.get(key).count += 1;
      });
    } else {
      const now = endMs ? new Date(endMs) : new Date();
      const monthsCount = 6;
      for (let i = monthsCount - 1; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        buckets.set(key, { label: d.toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' }), count: 0 });
      }
      leads.forEach(l => {
        const dt = new Date(l.entry_date || l.created_at || 0);
        const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
        if (buckets.has(key)) buckets.get(key).count += 1;
      });
    }

    const categories = Array.from(buckets.values()).map(b => b.label);
    const values = Array.from(buckets.values()).map(b => b.count);

    if (this.charts.timeline) { try { this.charts.timeline.destroy(); } catch (e) {} }

    this.charts.timeline = new ApexCharts(chartEl, {
      series: [{ name: 'Leads Entrantes', data: values }],
      chart: { type: 'area', height: 295, fontFamily: "'Plus Jakarta Sans', sans-serif", toolbar: { show: false } },
      colors: [primaryColor],
      stroke: { curve: 'smooth', width: 3 },
      fill: { type: 'gradient', gradient: { shadeIntensity: 1, opacityFrom: 0.38, opacityTo: 0.04 } },
      dataLabels: { enabled: false },
      xaxis: {
        categories,
        labels: { style: { colors: axisColor, fontSize: '11px', fontWeight: 600 } }
      },
      yaxis: {
        min: 0,
        forceNiceScale: true,
        labels: { style: { colors: axisColor, fontSize: '12px', fontWeight: 600 }, formatter: val => Math.round(val) }
      },
      grid: { borderColor: isDark ? '#27272A' : '#E4E4E7', strokeDashArray: 4 },
      tooltip: { theme: isDark ? 'dark' : 'light' }
    });
    this.charts.timeline.render();
  }

  // ── FUNIL DE CONVERSÃO (POR ETAPA) ─────────────────────────────────────
  renderFunnelChart(precomputedStats = null) {
    const chartEl = document.getElementById('funnel-chart');
    if (!chartEl || !window.ApexCharts) return;

    const stats = precomputedStats || this.getCRMStats();
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    const axisColor = isDark ? '#A1A1AA' : '#52525B';
    const headingAxisColor = isDark ? '#FAFAFA' : '#09090B';
    const primaryColor = this.getPrimaryColor();

    if (this.charts.funnel) { try { this.charts.funnel.destroy(); } catch (e) {} }

    this.charts.funnel = new ApexCharts(chartEl, {
      series: [{ name: 'Contatos', data: [stats.totalLeads, stats.mqlCount, stats.sqlCount, stats.oppCount, stats.customerCount] }],
      chart: { type: 'bar', height: 300, fontFamily: "'Plus Jakarta Sans', sans-serif", toolbar: { show: false } },
      plotOptions: { bar: { borderRadius: 8, horizontal: true, distributed: true, barHeight: '58%' } },
      colors: [primaryColor, '#2563EB', '#D97706', '#7C3AED', '#15803D'],
      dataLabels: {
        enabled: true,
        style: { fontSize: '12px', fontWeight: 700, colors: ['#FFF'] },
        formatter: (val, opt) => opt.w.globals.labels[opt.dataPointIndex] + ': ' + val
      },
      xaxis: {
        categories: ['Total Captados', 'MQL', 'SQL', 'Oportunidades', 'Clientes'],
        labels: { style: { colors: axisColor, fontSize: '12px', fontWeight: 600 } }
      },
      yaxis: { labels: { style: { colors: headingAxisColor, fontSize: '12px', fontWeight: 700 } } },
      legend: { show: false },
      grid: { borderColor: isDark ? '#27272A' : '#E4E4E7', strokeDashArray: 4 },
      tooltip: { theme: isDark ? 'dark' : 'light' }
    });
    this.charts.funnel.render();
  }

  // ── DESEMPENHO POR TAG DE ORIGEM (5 TAGS OFICIAIS) ─────────────────────
  renderSourcesChart(precomputedStats = null) {
    const chartEl = document.getElementById('sources-chart');
    if (!chartEl || !window.ApexCharts) return;

    const stats = precomputedStats || this.getCRMStats();
    const leads = stats.leads || [];
    const deals = stats.deals || [];
    const catalog = window.crmStore ? window.crmStore.getOriginTagsCatalog() : [
      { label: 'Google Ads', color: '#2563EB', icon: 'ti-brand-google' },
      { label: 'Indicação', color: '#7C3AED', icon: 'ti-users-group' },
      { label: 'Consulta', color: '#0D9488', icon: 'ti-calendar-event' },
      { label: 'Orgânico', color: '#15803D', icon: 'ti-leaf' },
      { label: 'Administração', color: '#D97706', icon: 'ti-shield-check' }
    ];

    const wonLeadIds = new Set(deals.filter(d => d.status === 'won' || d.stage_id === 'stage-5').map(d => d.lead_id));

    const summary = catalog.map(cat => {
      const catLeads = leads.filter(l => l.source === cat.label || (l.tags || []).includes(cat.label));
      const converted = catLeads.filter(l => l.lifecycle_stage === 'customer' || wonLeadIds.has(l.id)).length;
      const convPct = catLeads.length > 0 ? ((converted / catLeads.length) * 100).toFixed(0) : '0';
      return { ...cat, count: catLeads.length, converted, convPct };
    });

    const nonZero = summary.filter(s => s.count > 0);
    const labels = nonZero.length > 0 ? nonZero.map(s => s.label) : ['Sem dados no filtro'];
    const series = nonZero.length > 0 ? nonZero.map(s => s.count) : [1];
    const colors = nonZero.length > 0 ? nonZero.map(s => s.color) : ['#9CA3AF'];

    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    const legendLabelColor = isDark ? '#E4E4E7' : '#27272A';

    if (this.charts.sources) { try { this.charts.sources.destroy(); } catch (e) {} }

    this.charts.sources = new ApexCharts(chartEl, {
      series,
      labels,
      chart: { type: 'donut', height: 220, fontFamily: "'Plus Jakarta Sans', sans-serif" },
      colors,
      dataLabels: { enabled: true, style: { fontSize: '11px', fontWeight: 700 } },
      legend: { position: 'bottom', fontSize: '12px', fontWeight: 600, labels: { colors: legendLabelColor } },
      tooltip: { theme: isDark ? 'dark' : 'light' }
    });
    this.charts.sources.render();

    const breakdownEl = document.getElementById('sources-breakdown-list');
    if (breakdownEl) {
      const esc = window.mqSecurity ? window.mqSecurity.escapeHtml : (v => String(v ?? ''));
      breakdownEl.innerHTML = summary.map(s => `
        <div class="d-flex align-items-center justify-content-between py-1 px-2 rounded bg-light fs-2">
          <span class="d-flex align-items-center gap-2 fw-semibold text-dark">
            <span class="rounded-circle d-inline-block" style="width:9px;height:9px;background:${s.color};" aria-hidden="true"></span>
            ${esc(s.label)}
          </span>
          <span class="text-muted"><strong>${s.count}</strong> leads <span class="text-success fw-semibold">(${s.convPct}% conv.)</span></span>
        </div>
      `).join('');
    }
  }

  // ── PERFORMANCE POR RESPONSÁVEL ───────────────────────────────────────
  renderTeamPerformanceTable(precomputedStats = null) {
    const tbody = document.getElementById('team-performance-tbody');
    if (!tbody || !window.crmStore) return;

    const stats = precomputedStats || this.getCRMStats();
    const leads = stats.leads || [];
    const deals = stats.deals || [];
    const members = window.crmStore.getTeamMembers();
    const canViewAll = window.crmStore.canAccess('view_all_leads');
    const esc = window.mqSecurity ? window.mqSecurity.escapeHtml : (v => String(v ?? ''));

    const scopePill = document.getElementById('team-scope-pill');
    if (scopePill) scopePill.textContent = canViewAll ? 'Toda a Equipe' : 'Seu Escopo';

    const rows = [];
    const buckets = new Map();
    members.forEach(m => {
      buckets.set(m.id, { name: m.full_name, role: window.crmStore.getRoleLabel(m.crm_role || 'vendedor'), leads: 0, won: 0, revenue: 0 });
    });
    buckets.set('__unassigned__', { name: 'Sem responsável (Fila)', role: 'Fila Aberta', leads: 0, won: 0, revenue: 0 });

    const leadOwnerMap = new Map();
    leads.forEach(l => {
      leadOwnerMap.set(l.id, l.assigned_to || '__unassigned__');
      const key = l.assigned_to && buckets.has(l.assigned_to) ? l.assigned_to : '__unassigned__';
      buckets.get(key).leads += 1;
    });

    deals.forEach(d => {
      const isWon = d.status === 'won' || d.stage_id === 'stage-5';
      if (!isWon) return;
      const ownerId = d.assigned_to || (d.lead_id && leadOwnerMap.get(d.lead_id)) || '__unassigned__';
      const key = buckets.has(ownerId) ? ownerId : '__unassigned__';
      buckets.get(key).won += 1;
      buckets.get(key).revenue += parseFloat(d.value) || 0;
    });

    buckets.forEach((val, key) => {
      if (val.leads > 0 || val.won > 0 || (canViewAll && key !== '__unassigned__')) {
        const conv = val.leads > 0 ? Math.round((val.won / val.leads) * 100) : 0;
        rows.push({ ...val, conv });
      }
    });

    rows.sort((a, b) => b.revenue - a.revenue || b.leads - a.leads);

    if (rows.length === 0) {
      tbody.innerHTML = `<tr><td colspan="5" class="text-center text-muted py-4">Nenhum dado de responsável para os filtros atuais.</td></tr>`;
      return;
    }

    tbody.innerHTML = rows.map(r => `
      <tr>
        <td data-label="Responsável">
          <div class="fw-semibold text-dark">${esc(r.name)}</div>
          <small class="text-muted fs-1">${esc(r.role)}</small>
        </td>
        <td data-label="Leads" class="text-center fw-bold">${r.leads}</td>
        <td data-label="Ganhos" class="text-center"><span class="badge bg-light-success text-success">${r.won}</span></td>
        <td data-label="Conv." class="text-center fw-semibold">${r.conv}%</td>
        <td data-label="Receita" class="text-end fw-bold text-primary">R$ ${r.revenue.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</td>
      </tr>
    `).join('');
  }

  // ── RECEITA REAL POR MÊS (RELATORIOS.HTML) ────────────────────────────
  renderRevenueChart(precomputedStats = null) {
    const chartEl = document.getElementById('revenue-trend-chart');
    if (!chartEl || !window.ApexCharts) return;

    const stats = precomputedStats || this.getCRMStats();
    const deals = stats.deals || [];
    const now = new Date();
    const months = [];
    const labels = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      months.push({ year: d.getFullYear(), month: d.getMonth() });
      labels.push(d.toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' }));
    }

    const totalByMonth = months.map(() => 0);
    const wonByMonth = months.map(() => 0);

    deals.forEach(deal => {
      if (!deal.created_at) return;
      const dt = new Date(deal.created_at);
      const idx = months.findIndex(m => m.year === dt.getFullYear() && m.month === dt.getMonth());
      if (idx === -1) return;
      const val = parseFloat(deal.value) || 0;
      totalByMonth[idx] += val;
      if (deal.status === 'won' || deal.stage_id === 'stage-5') wonByMonth[idx] += val;
    });

    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    const axisColor = isDark ? '#A1A1AA' : '#52525B';
    const primaryColor = this.getPrimaryColor();

    if (this.charts.revenue) { try { this.charts.revenue.destroy(); } catch (e) {} }

    this.charts.revenue = new ApexCharts(chartEl, {
      series: [
        { name: 'Pipeline Total (R$)', data: totalByMonth },
        { name: 'Receita Ganha (R$)', data: wonByMonth }
      ],
      chart: { type: 'area', height: 320, fontFamily: "'Plus Jakarta Sans', sans-serif", toolbar: { show: false } },
      colors: ['#18181B', primaryColor],
      stroke: { curve: 'smooth', width: 3 },
      fill: { type: 'gradient', gradient: { shadeIntensity: 1, opacityFrom: 0.4, opacityTo: 0.05 } },
      xaxis: {
        categories: labels,
        labels: { style: { colors: axisColor, fontSize: '12px', fontWeight: 600 } }
      },
      yaxis: {
        labels: {
          style: { colors: axisColor, fontSize: '12px', fontWeight: 600 },
          formatter: val => 'R$ ' + val.toLocaleString('pt-BR', { minimumFractionDigits: 0 })
        }
      },
      legend: { position: 'top', horizontalAlign: 'right', fontSize: '13px', fontWeight: 600 },
      tooltip: {
        theme: isDark ? 'dark' : 'light',
        y: { formatter: val => 'R$ ' + val.toLocaleString('pt-BR', { minimumFractionDigits: 2 }) }
      }
    });
    this.charts.revenue.render();
  }

  // ── INSIGHTS AUTOMÁTICOS (RESPEITANDO FILTROS) ────────────────────────
  generateBusinessInsights(precomputedStats = null) {
    const stats = precomputedStats || this.getCRMStats();
    const leads = stats.leads || [];
    const deals = stats.deals || [];
    const stages = window.crmStore ? window.crmStore.getStages() : [];
    const insights = [];
    const esc = window.mqSecurity ? window.mqSecurity.escapeHtml : (v => String(v ?? ''));

    const stageValues = {};
    deals.forEach(d => {
      if (d.status === 'won' || d.status === 'lost') return;
      stageValues[d.stage_id] = (stageValues[d.stage_id] || 0) + (parseFloat(d.value) || 0);
    });

    let bottleneckStage = null;
    let maxStageValue = 0;
    Object.keys(stageValues).forEach(stId => {
      if (stageValues[stId] > maxStageValue) {
        maxStageValue = stageValues[stId];
        bottleneckStage = stages.find(s => s.id === stId);
      }
    });

    if (bottleneckStage && maxStageValue > 0) {
      insights.push({
        type: 'warning',
        icon: 'ti-alert-triangle',
        title: 'Alerta de Gargalo no Funil',
        description: `A etapa <strong>"${esc(bottleneckStage.name)}"</strong> acumula R$ ${maxStageValue.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} em negociações ativas.`
      });
    }

    const conversionPct = parseFloat(stats.conversionRate);
    if (conversionPct >= 20) {
      insights.push({
        type: 'success',
        icon: 'ti-trending-up',
        title: 'Excelente Conversão no Recorte',
        description: `A taxa de conversão nos filtros atuais está em <strong>${conversionPct}%</strong>, superando a referência de 15%.`
      });
    } else if (stats.totalLeads > 3 && conversionPct < 10) {
      insights.push({
        type: 'warning',
        icon: 'ti-activity',
        title: 'Oportunidade de Aceleração',
        description: `Conversão atual em <strong>${conversionPct}%</strong>. Priorize leads sem responsável (${stats.unassignedCount}) ou revise o SLA de contato.`
      });
    }

    const sourceCounts = {};
    leads.forEach(l => {
      const src = l.source || 'Orgânico';
      sourceCounts[src] = (sourceCounts[src] || 0) + 1;
    });
    const topEntry = Object.entries(sourceCounts).sort((a, b) => b[1] - a[1])[0];
    if (topEntry) {
      insights.push({
        type: 'info',
        icon: 'ti-target-arrow',
        title: 'Origem Líder no Período',
        description: `A tag <strong>"${esc(topEntry[0])}"</strong> lidera com <strong>${topEntry[1]}</strong> lead${topEntry[1] === 1 ? '' : 's'} neste recorte.`
      });
    }

    if (insights.length === 0) {
      insights.push({
        type: 'info',
        icon: 'ti-sparkles',
        title: 'Diagnóstico Inteligente Metrifique-se',
        description: 'Cadastre leads e oportunidades para gerar alertas automáticos de gargalo, conversão e ROI por origem.'
      });
    }

    return insights;
  }

  renderInsightsSection(precomputedStats = null) {
    const container = document.getElementById('business-insights-container');
    if (!container) return;

    const insights = this.generateBusinessInsights(precomputedStats);
    const primaryColor = this.getPrimaryColor();
    container.innerHTML = insights.map(i => {
      const borderColorMap = {
        warning: '#D97706',
        success: '#15803D',
        info: primaryColor
      };
      const iconMap = {
        warning: 'bg-light-warning text-warning',
        success: 'bg-light-success text-success',
        info: 'bg-light-primary text-primary'
      };
      const accent = borderColorMap[i.type] || primaryColor;

      return `
        <div class="col-md-6 col-lg-4 mb-3">
          <div class="card bg-white border shadow-sm h-100 p-3" style="border-left: 4px solid ${accent} !important;">
            <div class="d-flex align-items-start gap-3">
              <div class="p-2 rounded-circle d-inline-flex align-items-center justify-content-center flex-shrink-0 ${iconMap[i.type] || 'bg-light-primary text-primary'}" style="width: 40px; height: 40px;">
                <i class="ti ${i.icon} fs-5" aria-hidden="true"></i>
              </div>
              <div class="min-w-0">
                <h6 class="fw-bold mb-1 text-dark">${i.title}</h6>
                <p class="fs-2 mb-0 text-muted" style="line-height: 1.5;">${i.description}</p>
              </div>
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  // ── HISTÓRICO GLOBAL DE AÇÕES (FEED + MODAL AUDITORIA) ────────────────
  bindAuditEvents() {
    ['audit-quick-user', 'audit-quick-action'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('change', () => this.renderAuditFeed());
    });

    ['audit-modal-search', 'audit-modal-user', 'audit-modal-action', 'audit-modal-start', 'audit-modal-end'].forEach(id => {
      const el = document.getElementById(id);
      if (el) {
        el.addEventListener(el.tagName === 'INPUT' && el.type === 'search' ? 'input' : 'change', () => this.renderFullAuditModal());
      }
    });

    const auditModal = document.getElementById('fullAuditLogModal');
    if (auditModal) {
      auditModal.addEventListener('show.bs.modal', () => {
        this.populateFilterOptions();
        this.renderFullAuditModal();
      });
    }
  }

  _getAuditIcon(actionType) {
    const map = {
      lead_created: 'ti-user-plus',
      lead_updated: 'ti-edit',
      lead_stage_changed: 'ti-arrows-exchange',
      lead_assigned: 'ti-user-check',
      lead_deleted: 'ti-trash',
      deal_created: 'ti-cash',
      deal_stage_moved: 'ti-columns',
      deal_deleted: 'ti-trash',
      whatsapp_message: 'ti-brand-whatsapp',
      task_completed: 'ti-circle-check',
      team_role_changed: 'ti-shield-check',
      team_member_invited: 'ti-mail-forward'
    };
    return map[actionType] || 'ti-activity';
  }

  renderAuditFeed() {
    const feed = document.getElementById('dashboard-audit-feed');
    if (!feed || !window.crmStore) return;

    const userId = document.getElementById('audit-quick-user')?.value || 'all';
    const actionType = document.getElementById('audit-quick-action')?.value || 'all';
    const logs = window.crmStore.getActivityLogs({ userId, actionType, limit: 12 });
    const esc = window.mqSecurity ? window.mqSecurity.escapeHtml : (v => String(v ?? ''));

    if (logs.length === 0) {
      feed.innerHTML = `
        <div class="text-center py-4 text-muted fs-2">
          <i class="ti ti-history fs-7 d-block mb-2 opacity-30" aria-hidden="true"></i>
          Nenhuma ação registrada com estes filtros ainda.
        </div>
      `;
      return;
    }

    feed.innerHTML = logs.map(log => {
      const dtStr = log.created_at
        ? new Date(log.created_at).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) + ' ' +
          new Date(log.created_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
        : '';
      return `
        <div class="mq-audit-item">
          <div class="mq-audit-icon" aria-hidden="true">
            <i class="ti ${this._getAuditIcon(log.action_type)} fs-5"></i>
          </div>
          <div class="flex-grow-1 min-w-0">
            <div class="d-flex justify-content-between align-items-center gap-2">
              <strong class="fs-2 text-dark text-truncate">${esc(log.title)}</strong>
              <small class="text-muted fs-1 flex-shrink-0">${esc(dtStr)}</small>
            </div>
            <p class="mb-1 fs-2 text-muted text-truncate" title="${esc(log.description)}">${esc(log.description || log.entity_name || '')}</p>
            <span class="badge bg-light text-dark border fs-1">${esc(log.user_name || 'Sistema')}</span>
          </div>
        </div>
      `;
    }).join('');
  }

  renderFullAuditModal() {
    const tbody = document.getElementById('audit-modal-tbody');
    if (!tbody || !window.crmStore) return;

    const logs = window.crmStore.getActivityLogs({
      search: document.getElementById('audit-modal-search')?.value || '',
      userId: document.getElementById('audit-modal-user')?.value || 'all',
      actionType: document.getElementById('audit-modal-action')?.value || 'all',
      startDate: document.getElementById('audit-modal-start')?.value || '',
      endDate: document.getElementById('audit-modal-end')?.value || '',
      limit: 200
    });

    const esc = window.mqSecurity ? window.mqSecurity.escapeHtml : (v => String(v ?? ''));
    if (logs.length === 0) {
      tbody.innerHTML = `<tr><td colspan="5" class="text-center text-muted py-4">Nenhum evento encontrado para os filtros aplicados.</td></tr>`;
      return;
    }

    tbody.innerHTML = logs.map(log => {
      const dtStr = log.created_at
        ? new Date(log.created_at).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' }) + ' ' +
          new Date(log.created_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
        : '—';
      return `
        <tr>
          <td data-label="Data / Hora" class="text-nowrap fs-2 text-muted">${esc(dtStr)}</td>
          <td data-label="Usuário"><span class="fw-semibold text-dark fs-2">${esc(log.user_name || 'Sistema')}</span></td>
          <td data-label="Ação"><span class="badge bg-light-primary text-primary fs-1"><i class="ti ${this._getAuditIcon(log.action_type)} me-1" aria-hidden="true"></i>${esc(log.title)}</span></td>
          <td data-label="Registro" class="fw-semibold text-dark fs-2">${esc(log.entity_name || log.entity_type || '—')}</td>
          <td data-label="Detalhes" class="fs-2 text-muted">${esc(log.description || '—')}</td>
        </tr>
      `;
    }).join('');
  }
}

window.analyticsManager = new AnalyticsManager();
