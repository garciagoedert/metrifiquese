/**
 * Metrifique-se CRM - Leads Manager Module (Multi-Access, Origin Tags, Dates & Audit Timeline)
 * Manages Leads List, Real-time Filters, Scoring, Ownership, Origin Tags, Interactive Tabs, and Lead Editing.
 */

class LeadsManager {
  constructor() {
    this.currentFilter = 'all';
    this.originFilter = 'all';
    this.ownerFilter = 'all';
    this.sortBy = 'entry_desc';
    this.searchQuery = '';
    this.currentModalLeadId = null;
    this.activeTab = 'all';
    this.timelineUserFilter = 'all';
    this.init();
  }

  init() {
    document.addEventListener('DOMContentLoaded', () => {
      this.applyPermissionsUI();
      this.populateOwnerControls();
      this.bindEvents();
      this.renderLeadsTable();
    });

    window.addEventListener('leads-synced', () => {
      this.renderLeadsTable();
      if (this.currentModalLeadId) {
        const modalEl = document.getElementById('leadDetailModal');
        if (modalEl && modalEl.classList.contains('show')) {
          this.refreshLeadModalBody(this.currentModalLeadId);
        }
      }
    });

    window.addEventListener('profile-synced', () => {
      this.applyPermissionsUI();
      this.populateOwnerControls();
      this.renderLeadsTable();
    });
  }

  // ── TIMEZONE-SAFE LOCAL DATE HELPERS ───────────────────────────────────
  toLocalDateTimeInputValue(isoOrDate) {
    const dt = isoOrDate ? new Date(isoOrDate) : new Date();
    if (Number.isNaN(dt.getTime())) return '';
    const pad = n => String(n).padStart(2, '0');
    return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
  }

  fromLocalDateTimeInputValue(val) {
    if (!val) return new Date().toISOString();
    const dt = new Date(val);
    return Number.isNaN(dt.getTime()) ? new Date().toISOString() : dt.toISOString();
  }

  formatDateShort(isoOrDate) {
    if (!isoOrDate) return '—';
    const dt = new Date(isoOrDate);
    if (Number.isNaN(dt.getTime())) return '—';
    return dt.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  }

  formatDateTimeShort(isoOrDate) {
    if (!isoOrDate) return '—';
    const dt = new Date(isoOrDate);
    if (Number.isNaN(dt.getTime())) return '—';
    return dt.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' }) +
      ' ' + dt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  }

  // ── ORIGIN & OWNER RENDER HELPERS ──────────────────────────────────────
  renderOriginBadge(source) {
    const esc = window.mqSecurity ? window.mqSecurity.escapeHtml : (v => String(v ?? ''));
    const meta = window.crmStore
      ? window.crmStore.getOriginTagMeta(source)
      : { label: source || 'Orgânico', icon: 'ti-tag', color: '#15803D', bg: 'rgba(21, 128, 61, 0.12)', border: 'rgba(21, 128, 61, 0.28)' };
    return `
      <span class="mq-origin-badge" style="color: ${meta.color}; background-color: ${meta.bg}; border-color: ${meta.border};">
        <i class="ti ${meta.icon}" aria-hidden="true"></i>
        <span>${esc(meta.label)}</span>
      </span>
    `;
  }

  getOwnerDisplay(userId) {
    if (!userId || !window.crmStore) return null;
    return window.crmStore.getUserById(userId);
  }

  applyPermissionsUI() {
    if (!window.crmStore) return;
    const canExport = window.crmStore.canAccess('export_csv');
    const exportBtn = document.getElementById('export-leads-btn');
    if (exportBtn) exportBtn.classList.toggle('d-none', !canExport);

    const scopeSubtitle = document.getElementById('leads-scope-subtitle');
    if (scopeSubtitle) {
      if (window.crmStore.canAccess('view_all_leads')) {
        scopeSubtitle.textContent = 'Visualização completa da equipe • Gerencie origens, datas, responsáveis e auditoria.';
      } else {
        scopeSubtitle.textContent = 'Exibindo seus leads atribuídos + fila de contatos sem responsável.';
      }
    }
  }

  populateOwnerControls() {
    if (!window.crmStore) return;
    const esc = window.mqSecurity ? window.mqSecurity.escapeHtml : (v => String(v ?? ''));
    const escAttr = window.mqSecurity ? window.mqSecurity.escapeAttr : esc;
    const members = window.crmStore.getTeamMembers();
    const currentUser = window.crmStore.getUser() || {};
    const canAssign = window.crmStore.canAccess('assign_leads');
    const canViewAll = window.crmStore.canAccess('view_all_leads');

    // Filter select
    const filterOwnerEl = document.getElementById('filter-owner-select');
    if (filterOwnerEl) {
      const prev = filterOwnerEl.value || this.ownerFilter || 'all';
      let opts = `
        <option value="all">${canViewAll ? 'Todos os Responsáveis' : 'Todos Visíveis'}</option>
        <option value="mine">Meus Leads</option>
        <option value="unassigned">Sem Responsável (Fila)</option>
      `;
      if (canViewAll) {
        opts += members.map(m => `<option value="${escAttr(m.id)}">${esc(m.full_name)}</option>`).join('');
      }
      filterOwnerEl.innerHTML = opts;
      filterOwnerEl.value = [...filterOwnerEl.options].some(o => o.value === prev) ? prev : 'all';
    }

    // Create & Edit modal selects
    const buildOwnerOptions = (selectedId = '') => {
      if (!canAssign) {
        return `
          <option value="${escAttr(currentUser.id || '')}" ${selectedId === currentUser.id ? 'selected' : ''}>${esc(currentUser.full_name || 'Eu mesmo')}</option>
          <option value="" ${!selectedId ? 'selected' : ''}>Sem responsável (Fila)</option>
        `;
      }
      return `<option value="" ${!selectedId ? 'selected' : ''}>Sem responsável (Fila aberta)</option>` +
        members.map(m => `<option value="${escAttr(m.id)}" ${selectedId === m.id ? 'selected' : ''}>${esc(m.full_name)} (${esc(window.crmStore.getRoleLabel(m.crm_role || 'vendedor'))})</option>`).join('');
    };

    const createOwnerEl = document.getElementById('lead-owner-input');
    if (createOwnerEl) createOwnerEl.innerHTML = buildOwnerOptions(currentUser.id || '');

    const editOwnerEl = document.getElementById('edit-lead-owner');
    if (editOwnerEl) {
      editOwnerEl.innerHTML = buildOwnerOptions(editOwnerEl.value || '');
      editOwnerEl.disabled = !canAssign;
    }
  }

  bindEvents() {
    const searchInput = document.getElementById('search-leads-input');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        this.searchQuery = e.target.value.toLowerCase();
        this.renderLeadsTable();
      });
    }

    const filterSelect = document.getElementById('filter-stage-select');
    if (filterSelect) {
      filterSelect.addEventListener('change', (e) => {
        this.currentFilter = e.target.value;
        this.renderLeadsTable();
      });
    }

    const originSelect = document.getElementById('filter-origin-select');
    if (originSelect) {
      originSelect.addEventListener('change', (e) => {
        this.originFilter = e.target.value;
        this.renderLeadsTable();
      });
    }

    const ownerSelect = document.getElementById('filter-owner-select');
    if (ownerSelect) {
      ownerSelect.addEventListener('change', (e) => {
        this.ownerFilter = e.target.value;
        this.renderLeadsTable();
      });
    }

    const sortSelect = document.getElementById('sort-leads-select');
    if (sortSelect) {
      sortSelect.addEventListener('change', (e) => {
        this.sortBy = e.target.value;
        this.renderLeadsTable();
      });
    }

    const addModalEl = document.getElementById('addLeadModal');
    if (addModalEl) {
      addModalEl.addEventListener('show.bs.modal', () => {
        this.populateOwnerControls();
        const entryInput = document.getElementById('lead-entry-date-input');
        if (entryInput && !entryInput.value) {
          entryInput.value = this.toLocalDateTimeInputValue(new Date());
        }
      });
    }

    const newLeadForm = document.getElementById('new-lead-form');
    if (newLeadForm) {
      newLeadForm.addEventListener('submit', (e) => {
        e.preventDefault();
        this.handleCreateLead();
      });
    }

    const editLeadForm = document.getElementById('edit-lead-form');
    if (editLeadForm) {
      editLeadForm.addEventListener('submit', (e) => {
        e.preventDefault();
        this.handleSaveEditedLead();
      });
    }
  }

  getFilteredLeads() {
    let leads = window.crmStore ? window.crmStore.getLeads() : [];
    const currentUser = window.crmStore ? (window.crmStore.getUser() || {}) : {};

    if (this.currentFilter !== 'all') {
      leads = leads.filter(l => l.lifecycle_stage === this.currentFilter);
    }

    if (this.originFilter !== 'all') {
      leads = leads.filter(l => (l.source || '') === this.originFilter || (l.tags || []).includes(this.originFilter));
    }

    if (this.ownerFilter === 'mine') {
      leads = leads.filter(l => l.assigned_to && l.assigned_to === currentUser.id);
    } else if (this.ownerFilter === 'unassigned') {
      leads = leads.filter(l => !l.assigned_to);
    } else if (this.ownerFilter !== 'all') {
      leads = leads.filter(l => l.assigned_to === this.ownerFilter);
    }

    if (this.searchQuery) {
      leads = leads.filter(l =>
        (l.name && l.name.toLowerCase().includes(this.searchQuery)) ||
        (l.email && l.email.toLowerCase().includes(this.searchQuery)) ||
        (l.company && l.company.toLowerCase().includes(this.searchQuery)) ||
        (l.phone && l.phone.includes(this.searchQuery)) ||
        (l.source && l.source.toLowerCase().includes(this.searchQuery)) ||
        (Array.isArray(l.tags) && l.tags.some(t => String(t).toLowerCase().includes(this.searchQuery)))
      );
    }

    leads.sort((a, b) => {
      if (this.sortBy === 'created_desc') {
        return new Date(b.created_at || 0) - new Date(a.created_at || 0);
      }
      if (this.sortBy === 'score_desc') {
        return (Number(b.score) || 0) - (Number(a.score) || 0);
      }
      if (this.sortBy === 'name_asc') {
        return String(a.name || '').localeCompare(String(b.name || ''), 'pt-BR');
      }
      return new Date(b.entry_date || b.created_at || 0) - new Date(a.entry_date || a.created_at || 0);
    });

    return leads;
  }

  renderLeadsTable() {
    const container = document.getElementById('leads-table-body');
    if (!container) return;

    const leads = this.getFilteredLeads();
    const totalEl = document.getElementById('total-leads-count');
    if (totalEl) totalEl.innerText = leads.length;

    if (leads.length === 0) {
      container.innerHTML = `
        <tr>
          <td colspan="7" class="text-center py-5 text-muted">
            <i class="ti ti-users-minus fs-8 d-block mb-2" aria-hidden="true"></i>
            Nenhum contato encontrado com os filtros selecionados.
          </td>
        </tr>
      `;
      return;
    }

    const esc = window.mqSecurity ? window.mqSecurity.escapeHtml : (v => String(v ?? ''));
    const escAttr = window.mqSecurity ? window.mqSecurity.escapeAttr : esc;
    const canDelete = window.crmStore ? window.crmStore.canAccess('delete_lead') : true;

    const stageBadges = {
      lead: '<span class="badge bg-light-secondary text-secondary px-2 py-1 fw-semibold">Lead</span>',
      mql: '<span class="badge bg-light-info text-info px-2 py-1 fw-semibold">MQL</span>',
      sql: '<span class="badge bg-light-warning text-warning px-2 py-1 fw-semibold">SQL</span>',
      opportunity: '<span class="badge bg-light-primary text-primary px-2 py-1 fw-semibold">Oportunidade</span>',
      customer: '<span class="badge bg-light-success text-success px-2 py-1 fw-semibold">Cliente</span>',
      lost: '<span class="badge bg-light-danger text-danger px-2 py-1 fw-semibold">Perdido</span>'
    };

    container.innerHTML = leads.map(lead => {
      const scoreBadgeClass = lead.score >= 80 ? 'bg-success text-white' : lead.score >= 40 ? 'bg-primary text-white' : 'bg-secondary text-white';
      const safeId = escAttr(lead.id);
      const safeName = esc(lead.name);
      const initial = esc(((lead.name || 'L').charAt(0) || 'L').toUpperCase());

      // Responsável
      const owner = this.getOwnerDisplay(lead.assigned_to);
      const ownerHtml = owner
        ? `<div class="mq-owner-pill" title="Responsável: ${escAttr(owner.full_name)}">
             <span class="mq-owner-avatar" aria-hidden="true">${esc((owner.full_name || 'U').charAt(0).toUpperCase())}</span>
             <span class="text-truncate">${esc(owner.full_name)}</span>
           </div>`
        : `<div class="d-inline-flex align-items-center gap-1 flex-wrap">
             <span class="badge bg-warning-subtle text-warning border border-warning fs-1">Sem responsável</span>
             <button type="button" class="btn btn-sm btn-outline-primary py-0 px-2 fs-1 fw-bold" onclick="window.leadsManager.claimLead('${safeId}')" title="Assumir atendimento deste lead">Assumir</button>
           </div>`;

      // Origem canônica + Tags extras
      const originHtml = this.renderOriginBadge(lead.source);
      const extraTags = (lead.tags || []).filter(t => String(t).toLowerCase() !== String(lead.source || '').toLowerCase());
      const extraTagsHtml = extraTags.slice(0, 2).map(t => `<span class="badge bg-light text-muted border fs-1">${esc(t)}</span>`).join('');
      const moreCount = extraTags.length > 2 ? `<span class="badge bg-light text-muted border fs-1">+${extraTags.length - 2}</span>` : '';

      return `
        <tr>
          <td data-label="Contato" class="ps-4">
            <div class="d-flex align-items-center">
              <div class="avatar-sm rounded-circle bg-light-primary text-primary fw-bold me-3 d-flex align-items-center justify-content-center flex-shrink-0" style="width: 38px; height: 38px;" aria-hidden="true">
                ${initial}
              </div>
              <div class="min-w-0">
                <h6 class="mb-0 fw-semibold text-dark text-truncate" style="max-width: 210px;">${safeName}</h6>
                <small class="text-muted d-block text-truncate" style="max-width: 210px;">${esc(lead.company || lead.email || 'Sem empresa')}</small>
                ${lead.email ? `<small class="text-muted fs-1 d-block text-truncate" style="max-width: 210px;">${esc(lead.email)}</small>` : ''}
              </div>
            </div>
          </td>
          <td data-label="Responsável">${ownerHtml}</td>
          <td data-label="Estágio">${stageBadges[lead.lifecycle_stage] || esc(lead.lifecycle_stage)}</td>
          <td data-label="Origem & Tags">
            <div class="d-flex flex-column align-items-start gap-1">
              ${originHtml}
              ${extraTagsHtml ? `<div class="d-flex flex-wrap gap-1">${extraTagsHtml}${moreCount}</div>` : ''}
            </div>
          </td>
          <td data-label="Entrada / Cadastro">
            <div class="fw-semibold text-dark fs-2">${esc(this.formatDateShort(lead.entry_date || lead.created_at))}</div>
            <small class="text-muted fs-1 d-block">Cad: ${esc(this.formatDateTimeShort(lead.created_at))}</small>
          </td>
          <td data-label="Lead Score">
            <div class="d-flex align-items-center gap-2">
              <span class="badge ${scoreBadgeClass} rounded-pill px-2 py-1 fs-2 shadow-sm">${Number(lead.score) || 0} pts</span>
              <button type="button" class="btn btn-sm btn-light-primary text-primary rounded-circle p-0 d-flex align-items-center justify-content-center" style="width: 26px; height: 26px;" title="+10 Pontos de Score" aria-label="Adicionar 10 pontos de score para ${escAttr(lead.name)}" onclick="window.leadsManager.adjustScore('${safeId}', 10)">
                <i class="ti ti-plus fs-3" aria-hidden="true"></i>
              </button>
            </div>
          </td>
          <td data-label="Ações" class="text-end text-nowrap pe-4">
            <div class="d-inline-flex align-items-center justify-content-end gap-1">
              ${lead.phone ? `
                <a href="./whatsapp.html?phone=${encodeURIComponent(lead.phone)}&name=${encodeURIComponent(lead.name)}&lead_id=${encodeURIComponent(lead.id)}"
                   class="btn btn-sm btn-success text-white px-2 py-1 d-inline-flex align-items-center shadow-sm"
                   title="Conversar no WhatsApp"
                   aria-label="Conversar no WhatsApp com ${escAttr(lead.name)}">
                  <i class="ti ti-brand-whatsapp fs-4" aria-hidden="true"></i>
                </a>
              ` : ''}
              <button type="button" class="btn btn-sm btn-primary text-nowrap fw-semibold px-2 py-1 d-inline-flex align-items-center gap-1 shadow-sm" onclick="window.leadsManager.openLeadModal('${safeId}')" title="Perfil Completo do Contato">
                <i class="ti ti-id fs-4" aria-hidden="true"></i>
                <span>Perfil</span>
              </button>
              ${canDelete ? `
                <button type="button" class="btn btn-sm btn-light-danger text-danger rounded-circle p-0 d-inline-flex align-items-center justify-content-center" style="width: 30px; height: 30px;" onclick="window.leadsManager.deleteLead('${safeId}')" title="Excluir Contato" aria-label="Excluir contato ${escAttr(lead.name)}">
                  <i class="ti ti-trash fs-4" aria-hidden="true"></i>
                </button>
              ` : ''}
            </div>
          </td>
        </tr>
      `;
    }).join('');
  }

  claimLead(leadId) {
    if (!window.crmStore) return;
    const updated = window.crmStore.claimLead(leadId);
    if (updated) {
      this.renderLeadsTable();
      if (this.currentModalLeadId === leadId) this.refreshLeadModalBody(leadId);
      if (window.mqUI) window.mqUI.toast(`Você assumiu o lead "${updated.name}".`, { type: 'success' });
    }
  }

  assignLeadOwner(leadId, assigneeId) {
    if (!window.crmStore) return;
    const updated = window.crmStore.assignLead(leadId, assigneeId || null);
    if (updated) {
      this.renderLeadsTable();
      if (this.currentModalLeadId === leadId) this.refreshLeadModalBody(leadId);
      const owner = this.getOwnerDisplay(updated.assigned_to);
      if (window.mqUI) {
        window.mqUI.toast(`Responsável atualizado para ${owner ? owner.full_name : 'Sem responsável'}.`, { type: 'success' });
      }
    }
  }

  adjustScore(leadId, amount) {
    const leads = window.crmStore.getLeads();
    const lead = leads.find(l => l.id === leadId);
    if (lead) {
      lead.score = Math.max(0, (Number(lead.score) || 0) + amount);
      if (lead.score >= 80 && lead.lifecycle_stage === 'lead') {
        lead.lifecycle_stage = 'mql';
        if (!lead.tags) lead.tags = [];
        if (!lead.tags.includes('MQL Automático')) lead.tags.push('MQL Automático');
      }
      window.crmStore.saveLead(lead);
      this.renderLeadsTable();
      if (this.currentModalLeadId === leadId) this.refreshLeadModalBody(leadId);
    }
  }

  handleCreateLead() {
    const name = (document.getElementById('lead-name-input')?.value || '').trim();
    const email = (document.getElementById('lead-email-input')?.value || '').trim();
    const phone = (document.getElementById('lead-phone-input')?.value || '').trim();
    const company = (document.getElementById('lead-company-input')?.value || '').trim();
    const jobTitle = (document.getElementById('lead-job-title-input')?.value || '').trim();
    const source = document.getElementById('lead-source-input')?.value || 'Orgânico';
    const initialScore = parseInt(document.getElementById('lead-score-input')?.value, 10) || 25;
    const entryVal = document.getElementById('lead-entry-date-input')?.value;
    const ownerVal = document.getElementById('lead-owner-input')?.value || null;
    const extraTagsRaw = (document.getElementById('lead-tags-input')?.value || '').trim();

    if (!name || !email) {
      if (window.mqUI) window.mqUI.toast('Por favor, preencha nome e email do contato.', { type: 'warning' });
      return;
    }

    const extraTags = extraTagsRaw
      ? extraTagsRaw.split(',').map(t => t.trim()).filter(Boolean)
      : [];

    const newLead = {
      name,
      email,
      phone,
      company,
      job_title: jobTitle,
      lifecycle_stage: 'lead',
      score: initialScore,
      source,
      tags: [source, ...extraTags],
      entry_date: this.fromLocalDateTimeInputValue(entryVal),
      assigned_to: ownerVal || null
    };

    window.crmStore.saveLead(newLead);

    const modalEl = document.getElementById('addLeadModal');
    if (modalEl && window.bootstrap) {
      const modal = bootstrap.Modal.getInstance(modalEl);
      if (modal) modal.hide();
    }

    document.getElementById('new-lead-form').reset();
    this.renderLeadsTable();
    if (window.mqUI) window.mqUI.toast('Contato adicionado ao CRM!', { type: 'success' });
  }

  // ── 3-COLUMN PROFILE MODAL ──────────────────────────────────────────────
  openLeadModal(leadId) {
    this.currentModalLeadId = leadId;
    this.timelineUserFilter = 'all';
    this.refreshLeadModalBody(leadId);

    const modalEl = document.getElementById('leadDetailModal');
    if (modalEl && window.bootstrap) {
      const modal = bootstrap.Modal.getOrCreateInstance(modalEl);
      modal.show();
    }
  }

  refreshLeadModalBody(leadId) {
    const lead = window.crmStore.getLeads().find(l => l.id === leadId);
    if (!lead) return;

    const deals = window.crmStore.getDeals().filter(d => d.lead_id === lead.id);
    const nameParts = (lead.name || '').split(' ');
    const firstName = nameParts[0] || lead.name || '';
    const lastName = nameParts.slice(1).join(' ') || '';

    const esc = window.mqSecurity ? window.mqSecurity.escapeHtml : (v => String(v ?? ''));
    const escAttr = window.mqSecurity ? window.mqSecurity.escapeAttr : esc;
    const safeId = escAttr(lead.id);
    const activities = Array.isArray(lead.activities) ? lead.activities : [];
    const pendingTasks = activities.filter(a => a.type === 'task' && !a.done).length;

    const owner = this.getOwnerDisplay(lead.assigned_to);
    const canAssign = window.crmStore.canAccess('assign_leads');
    const members = window.crmStore.getTeamMembers();

    const uniqueAuthors = Array.from(new Set(activities.map(a => a.user).filter(Boolean)));
    if (this.timelineUserFilter !== 'all' && !uniqueAuthors.includes(this.timelineUserFilter)) {
      this.timelineUserFilter = 'all';
    }

    const extraTags = (lead.tags || []).filter(t => String(t).toLowerCase() !== String(lead.source || '').toLowerCase());

    const modalBody = document.getElementById('lead-modal-details');
    if (!modalBody) return;

    modalBody.innerHTML = `
      <div class="row g-3">
        <!-- COLUNA ESQUERDA: DADOS DO CONTATO -->
        <div class="col-lg-3 border-end">
          <div class="text-center pb-3 mb-3 border-bottom">
            <div class="avatar-lg rounded-circle bg-info-subtle text-info fw-bold mx-auto d-flex align-items-center justify-content-center mb-2" style="width: 72px; height: 72px; font-size: 28px;" aria-hidden="true">
              ${esc((firstName.charAt(0) || 'L').toUpperCase())}
            </div>
            <h5 class="fw-bold mb-0 text-dark">${esc(lead.name)}</h5>
            <small class="text-muted d-block mb-2">${esc(lead.job_title || 'Cargo não informado')}</small>
            <div class="mb-3 d-flex justify-content-center flex-wrap gap-1">
              ${this.renderOriginBadge(lead.source)}
            </div>

            <!-- ACTION PILLS CIRCULARES -->
            <div class="d-flex align-items-center justify-content-center gap-2 mb-2 flex-wrap">
              ${lead.phone ? `
                <a href="./whatsapp.html?phone=${encodeURIComponent(lead.phone)}&name=${encodeURIComponent(lead.name)}&lead_id=${encodeURIComponent(lead.id)}"
                   class="hs-action-pill text-success" title="Chamar no WhatsApp" aria-label="Chamar ${escAttr(lead.name)} no WhatsApp" style="background-color: #dcfce7; color: #15803d !important;">
                  <i class="ti ti-brand-whatsapp" aria-hidden="true"></i>
                </a>
              ` : ''}
              <button type="button" class="hs-action-pill border-0" title="Criar Nota" aria-label="Criar Nota" onclick="window.leadsManager.promptAddActivity('${safeId}', 'note')"><i class="ti ti-notes" aria-hidden="true"></i></button>
              <button type="button" class="hs-action-pill border-0" title="Registrar E-mail" aria-label="Registrar E-mail" onclick="window.leadsManager.promptAddActivity('${safeId}', 'email')"><i class="ti ti-mail" aria-hidden="true"></i></button>
              <button type="button" class="hs-action-pill border-0" title="Registrar Ligação" aria-label="Registrar Ligação" onclick="window.leadsManager.promptAddActivity('${safeId}', 'call')"><i class="ti ti-phone" aria-hidden="true"></i></button>
              <button type="button" class="hs-action-pill border-0" title="Registrar Tarefa" aria-label="Registrar Tarefa" onclick="window.leadsManager.promptAddActivity('${safeId}', 'task')"><i class="ti ti-circle-plus" aria-hidden="true"></i></button>
              <button type="button" class="hs-action-pill border-0" title="Agendar Reunião" aria-label="Agendar Reunião" onclick="window.leadsManager.promptAddActivity('${safeId}', 'meeting')"><i class="ti ti-calendar" aria-hidden="true"></i></button>
            </div>
          </div>

          <!-- PROPRIEDADES DO CONTATO -->
          <div class="px-1">
            <div class="d-flex align-items-center justify-content-between mb-3 text-dark fw-bold">
              <span><i class="ti ti-chevron-down me-1" aria-hidden="true"></i> Sobre este contato</span>
              <button type="button" class="btn btn-sm btn-link p-0 text-primary fw-semibold fs-2" onclick="window.leadsManager.openEditLeadModal('${safeId}')">Editar Dados</button>
            </div>

            <div class="mb-3">
              <div class="fs-2 text-muted mb-1">Responsável</div>
              ${canAssign ? `
                <select class="form-select form-select-sm" aria-label="Reatribuir responsável do lead" onchange="window.leadsManager.assignLeadOwner('${safeId}', this.value)">
                  <option value="" ${!lead.assigned_to ? 'selected' : ''}>Sem responsável</option>
                  ${members.map(m => `<option value="${escAttr(m.id)}" ${lead.assigned_to === m.id ? 'selected' : ''}>${esc(m.full_name)}</option>`).join('')}
                </select>
              ` : owner ? `
                <div class="mq-owner-pill">
                  <span class="mq-owner-avatar" aria-hidden="true">${esc((owner.full_name || 'U').charAt(0).toUpperCase())}</span>
                  <span>${esc(owner.full_name)}</span>
                </div>
              ` : `
                <button type="button" class="btn btn-sm btn-outline-primary fw-bold w-100" onclick="window.leadsManager.claimLead('${safeId}')">
                  <i class="ti ti-hand-grab me-1" aria-hidden="true"></i> Assumir Lead
                </button>
              `}
            </div>

            <div class="fs-2 text-muted mb-1">Nome completo</div>
            <div class="fw-semibold mb-2 fs-3 text-dark">${esc(firstName)} ${esc(lastName)}</div>

            <div class="fs-2 text-muted mb-1">E-mail</div>
            <div class="fw-semibold mb-2 fs-3 text-primary text-truncate">${esc(lead.email || '-')}</div>

            <div class="fs-2 text-muted mb-1">Telefone</div>
            <div class="fw-semibold mb-2 fs-3 text-dark">${esc(lead.phone || '-')}</div>

            <div class="fs-2 text-muted mb-1">Empresa</div>
            <div class="fw-semibold mb-2 fs-3 text-dark">${esc(lead.company || '-')}</div>

            <div class="fs-2 text-muted mb-1">Data de Entrada</div>
            <div class="fw-semibold mb-2 fs-2 text-dark"><i class="ti ti-calendar-event text-primary me-1" aria-hidden="true"></i>${esc(this.formatDateTimeShort(lead.entry_date || lead.created_at))}</div>

            <div class="fs-2 text-muted mb-1">Data de Cadastro</div>
            <div class="fw-semibold mb-2 fs-2 text-muted">
              <i class="ti ti-clock me-1" aria-hidden="true"></i>${esc(this.formatDateTimeShort(lead.created_at))}
              ${lead.created_by_name ? `<div class="fs-1">por ${esc(lead.created_by_name)}</div>` : ''}
            </div>

            <div class="fs-2 text-muted mb-1">Lead Score</div>
            <div class="badge bg-primary px-3 py-2 fs-3 mb-3">${Number(lead.score) || 0} pontos</div>

            ${extraTags.length > 0 ? `
              <div class="fs-2 text-muted mb-1">Tags</div>
              <div class="d-flex flex-wrap gap-1 mb-3">
                ${extraTags.map(t => `<span class="badge bg-light text-dark border fs-1">${esc(t)}</span>`).join('')}
              </div>
            ` : ''}

            ${this.renderChatbotDetailsHtml(lead)}
          </div>
        </div>

        <!-- COLUNA CENTRAL: TIMELINE E HISTÓRICO DE AÇÕES -->
        <div class="col-lg-6 px-lg-3 border-end">
          <div class="d-flex align-items-center justify-content-between border-bottom pb-2 mb-3 gap-2">
            <ul class="nav nav-tabs hs-nav-tabs border-0 flex-grow-1 flex-nowrap overflow-auto" id="lead-timeline-tabs" role="tablist">
              <li class="nav-item" role="presentation"><button type="button" class="nav-link ${this.activeTab === 'all' ? 'active' : ''}" onclick="window.leadsManager.switchTab('all')">Todas</button></li>
              <li class="nav-item" role="presentation"><button type="button" class="nav-link ${this.activeTab === 'note' ? 'active' : ''}" onclick="window.leadsManager.switchTab('note')">Notas</button></li>
              <li class="nav-item" role="presentation"><button type="button" class="nav-link ${this.activeTab === 'whatsapp' ? 'active' : ''}" onclick="window.leadsManager.switchTab('whatsapp')">WhatsApp</button></li>
              <li class="nav-item" role="presentation"><button type="button" class="nav-link ${this.activeTab === 'call' ? 'active' : ''}" onclick="window.leadsManager.switchTab('call')">Chamadas</button></li>
              <li class="nav-item" role="presentation"><button type="button" class="nav-link ${this.activeTab === 'task' ? 'active' : ''}" onclick="window.leadsManager.switchTab('task')">Tarefas</button></li>
              <li class="nav-item" role="presentation"><button type="button" class="nav-link ${this.activeTab === 'audit' ? 'active' : ''}" onclick="window.leadsManager.switchTab('audit')">Histórico/Sistema</button></li>
            </ul>
            <button type="button" class="btn btn-primary rounded-circle p-2 d-flex align-items-center justify-content-center flex-shrink-0" style="width: 36px; height: 36px;" title="Adicionar Atividade" aria-label="Adicionar nova atividade" onclick="window.leadsManager.promptAddActivity('${safeId}', 'note')">
              <i class="ti ti-plus fs-4" aria-hidden="true"></i>
            </button>
          </div>

          <div class="d-flex align-items-center justify-content-between mb-3 gap-2 flex-wrap">
            <div class="d-flex align-items-center gap-2 fs-2 text-muted">
              <label for="lead-timeline-user-filter" class="mb-0">Autor:</label>
              <select id="lead-timeline-user-filter" class="form-select form-select-sm" style="width: auto; min-width: 170px;" onchange="window.leadsManager.setTimelineUserFilter(this.value)">
                <option value="all">Todos os usuários</option>
                ${uniqueAuthors.map(a => `<option value="${escAttr(a)}" ${this.timelineUserFilter === a ? 'selected' : ''}>${esc(a)}</option>`).join('')}
              </select>
            </div>
            <div class="text-muted fs-1">${activities.length} registro(s)</div>
          </div>

          <div class="timeline-container" style="max-height: 520px; overflow-y: auto;">
            ${this.renderLeadActivitiesHtml(lead)}
          </div>
        </div>

        <!-- COLUNA DIREITA: OBJETOS ASSOCIADOS -->
        <div class="col-lg-3">
          <div class="accordion" id="leadRightAccordion">
            <div class="accordion-item border-0 mb-3">
              <div class="d-flex align-items-center justify-content-between pb-2 mb-2 border-bottom">
                <span class="fw-bold text-dark fs-3"><i class="ti ti-chevron-down me-1" aria-hidden="true"></i> Oportunidades (${deals.length})</span>
                <button type="button" class="btn btn-link btn-sm p-0 fs-2 text-primary fw-semibold text-decoration-none" onclick="window.kanbanManager && window.kanbanManager.openDealModal('${safeId}')">+ Add deal</button>
              </div>

              ${deals.length > 0 ? deals.map(d => `
                <div class="card mb-2 border p-2 shadow-none rounded">
                  <div class="fw-bold text-primary fs-3">R$ ${(parseFloat(d.value) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</div>
                  <div class="fs-2 text-dark fw-semibold mb-1">${esc(d.title)}</div>
                  <div class="fs-2 text-muted mb-2">Status: <span class="badge bg-light-primary text-primary">${esc((d.status || 'open').toUpperCase())}</span></div>
                  <div class="hs-deal-progress mb-1">
                    <div class="hs-deal-progress-bar" style="width: ${d.status === 'won' ? 100 : 60}%;"></div>
                  </div>
                </div>
              `).join('') : `
                <div class="p-3 text-center text-muted fs-2 border border-dashed rounded">
                  Nenhuma oportunidade criada para este contato.
                </div>
              `}
            </div>

            <div class="accordion-item border-0 mb-3">
              <div class="d-flex align-items-center justify-content-between pb-2 mb-2 border-bottom">
                <span class="fw-bold text-dark fs-3"><i class="ti ti-chevron-down me-1" aria-hidden="true"></i> Empresa</span>
                <button type="button" class="btn btn-link btn-sm p-0 fs-2 text-primary fw-semibold text-decoration-none" onclick="window.leadsManager.openEditLeadModal('${safeId}')">${lead.company ? 'Editar empresa' : '+ Add company'}</button>
              </div>
              <div class="card p-2 border shadow-none rounded">
                <div class="fw-bold text-dark fs-2">${esc(lead.company || 'Empresa não informada')}</div>
                <small class="text-muted">1 contato associado</small>
              </div>
            </div>

            <div class="accordion-item border-0 mb-3">
              <div class="d-flex align-items-center justify-content-between pb-2 mb-2 border-bottom">
                <span class="fw-bold text-dark fs-3"><i class="ti ti-chevron-down me-1" aria-hidden="true"></i> Tarefas (${pendingTasks})</span>
                <button type="button" class="btn btn-link btn-sm p-0 fs-2 text-primary fw-semibold text-decoration-none" onclick="window.leadsManager.promptAddActivity('${safeId}', 'task')">+ Add tarefa</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  switchTab(tabType) {
    this.activeTab = tabType;
    if (this.currentModalLeadId) {
      this.refreshLeadModalBody(this.currentModalLeadId);
    }
  }

  setTimelineUserFilter(userName) {
    this.timelineUserFilter = userName || 'all';
    if (this.currentModalLeadId) {
      this.refreshLeadModalBody(this.currentModalLeadId);
    }
  }

  renderLeadActivitiesHtml(lead) {
    let activities = Array.isArray(lead.activities) ? [...lead.activities] : [];

    if (this.activeTab === 'audit') {
      activities = activities.filter(a => ['system', 'audit', 'stage_change', 'assignment'].includes(a.type));
    } else if (this.activeTab !== 'all') {
      activities = activities.filter(a => a.type === this.activeTab);
    }

    if (this.timelineUserFilter !== 'all') {
      activities = activities.filter(a => (a.user || '') === this.timelineUserFilter);
    }

    if (activities.length === 0) {
      return `
        <div class="text-center py-4 text-muted fs-2 border border-dashed rounded">
          Nenhuma atividade registrada neste filtro.
        </div>
      `;
    }

    const esc = window.mqSecurity ? window.mqSecurity.escapeHtml : (v => String(v ?? ''));
    const escAttr = window.mqSecurity ? window.mqSecurity.escapeAttr : esc;
    const iconMap = {
      note: 'ti-message-dots text-primary',
      email: 'ti-mail text-info',
      call: 'ti-phone text-warning',
      task: 'ti-circle-check text-danger',
      meeting: 'ti-calendar text-success',
      whatsapp: 'ti-brand-whatsapp text-success',
      stage_change: 'ti-arrows-exchange text-info',
      assignment: 'ti-user-check text-primary',
      audit: 'ti-history text-secondary',
      system: 'ti-sparkles text-primary'
    };

    return activities.map((act) => {
      const now = new Date();
      let dueBadge = '';
      if (act.due_date) {
        const dt = new Date(act.due_date);
        const isOverdue = dt < now && !act.done;
        const fmt = dt.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
        dueBadge = isOverdue
          ? `<span class="badge bg-danger-subtle text-danger ms-2"><i class="ti ti-clock me-1" aria-hidden="true"></i>${esc(fmt)}</span>`
          : `<span class="badge bg-light text-muted ms-2"><i class="ti ti-calendar me-1" aria-hidden="true"></i>${esc(fmt)}</span>`;
      }

      const doneStyle = act.done ? 'opacity-60' : '';
      const doneDecor = act.done ? 'text-decoration-line-through text-muted' : 'text-dark';
      const bodyText = act.desc || act.text || '';
      const taskIdentifier = act.id ? `'${escAttr(act.id)}'` : '0';

      return `
        <div class="card mb-2 border shadow-none ${doneStyle}">
          <div class="card-body p-3">
            <div class="d-flex align-items-start gap-2">
              <i class="ti ${iconMap[act.type] || 'ti-activity text-primary'} fs-5 mt-1 me-1" aria-hidden="true"></i>
              <div class="flex-grow-1 min-w-0">
                <div class="d-flex justify-content-between align-items-start gap-2 fs-2 text-muted mb-1 flex-wrap">
                  <strong class="${doneDecor}">${esc(act.title || 'Atividade')}${dueBadge}</strong>
                  <div class="d-flex gap-2 align-items-center flex-shrink-0">
                    ${act.user ? `<span class="badge bg-light text-dark border fs-1">${esc(act.user)}</span>` : ''}
                    <span class="fs-1">${esc(act.date || 'Recente')}</span>
                    ${act.type === 'task' && !act.done ? `<button type="button" class="btn btn-sm btn-outline-success p-1" style="line-height:1" title="Marcar concluída" aria-label="Marcar atividade como concluída" onclick="window.tasksManager && window.tasksManager.markTaskDone('${escAttr(lead.id)}', ${taskIdentifier})"><i class="ti ti-check fs-3" aria-hidden="true"></i></button>` : ''}
                    ${act.done ? '<span class="badge bg-success-subtle text-success ms-1">Concluída</span>' : ''}
                  </div>
                </div>
                ${bodyText ? `<p class="mb-0 fs-2 text-muted" style="white-space: pre-line;">${esc(bodyText)}</p>` : ''}
              </div>
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  promptAddActivity(leadId, type) {
    if (window.tasksManager) {
      window.tasksManager.openTaskModal(leadId, type);
    }
  }

  openEditLeadModal(leadId) {
    const lead = window.crmStore.getLeads().find(l => l.id === leadId);
    if (!lead) return;

    this.populateOwnerControls();

    const modalEl = document.getElementById('editLeadModal');
    if (modalEl && window.bootstrap) {
      document.getElementById('edit-lead-id').value = lead.id;
      document.getElementById('edit-lead-name').value = lead.name || '';
      document.getElementById('edit-lead-email').value = lead.email || '';
      document.getElementById('edit-lead-phone').value = lead.phone || '';
      document.getElementById('edit-lead-company').value = lead.company || '';
      const jobEl = document.getElementById('edit-lead-job-title');
      if (jobEl) jobEl.value = lead.job_title || '';
      document.getElementById('edit-lead-score').value = Number(lead.score) || 0;
      const stageEl = document.getElementById('edit-lead-lifecycle');
      if (stageEl) stageEl.value = lead.lifecycle_stage || 'lead';

      const sourceEl = document.getElementById('edit-lead-source');
      if (sourceEl) sourceEl.value = window.crmStore.normalizeOriginTag(lead.source, lead.tags, lead.custom_fields);

      const entryEl = document.getElementById('edit-lead-entry-date');
      if (entryEl) entryEl.value = this.toLocalDateTimeInputValue(lead.entry_date || lead.created_at);

      const ownerEl = document.getElementById('edit-lead-owner');
      if (ownerEl) ownerEl.value = lead.assigned_to || '';

      const tagsEl = document.getElementById('edit-lead-tags');
      if (tagsEl) {
        const extra = (lead.tags || []).filter(t => String(t).toLowerCase() !== String(lead.source || '').toLowerCase());
        tagsEl.value = extra.join(', ');
      }

      const createdInfoEl = document.getElementById('edit-lead-created-info');
      if (createdInfoEl) {
        const authorSuffix = lead.created_by_name ? ` (por ${lead.created_by_name})` : '';
        createdInfoEl.textContent = `${this.formatDateTimeShort(lead.created_at)}${authorSuffix}`;
      }

      bootstrap.Modal.getOrCreateInstance(modalEl).show();
      return;
    }

    if (window.mqUI) {
      window.mqUI.toast('Formulário de edição não encontrado nesta página.', { type: 'warning' });
    }
  }

  handleSaveEditedLead() {
    const leadId = document.getElementById('edit-lead-id')?.value;
    if (!leadId) return;
    const lead = window.crmStore.getLeads().find(l => l.id === leadId);
    if (!lead) return;

    const name = (document.getElementById('edit-lead-name')?.value || '').trim();
    const email = (document.getElementById('edit-lead-email')?.value || '').trim();
    const phone = (document.getElementById('edit-lead-phone')?.value || '').trim();
    const company = (document.getElementById('edit-lead-company')?.value || '').trim();
    const jobTitle = (document.getElementById('edit-lead-job-title')?.value || '').trim();
    const scoreRaw = parseInt(document.getElementById('edit-lead-score')?.value || '', 10);
    const lifecycle = document.getElementById('edit-lead-lifecycle')?.value || lead.lifecycle_stage;
    const source = document.getElementById('edit-lead-source')?.value || lead.source;
    const entryVal = document.getElementById('edit-lead-entry-date')?.value;
    const ownerEl = document.getElementById('edit-lead-owner');
    const assignedTo = (ownerEl && !ownerEl.disabled) ? (ownerEl.value || null) : lead.assigned_to;
    const extraTagsRaw = (document.getElementById('edit-lead-tags')?.value || '').trim();

    if (!name || !email) {
      if (window.mqUI) window.mqUI.toast('Nome e e-mail do contato são obrigatórios.', { type: 'warning' });
      return;
    }

    const extraTags = extraTagsRaw
      ? extraTagsRaw.split(',').map(t => t.trim()).filter(Boolean)
      : [];

    const updatedPayload = {
      ...lead,
      name,
      email,
      phone,
      company,
      job_title: jobTitle,
      lifecycle_stage: lifecycle,
      source,
      tags: [source, ...extraTags],
      assigned_to: assignedTo,
      entry_date: entryVal ? this.fromLocalDateTimeInputValue(entryVal) : lead.entry_date,
      score: Number.isNaN(scoreRaw) ? lead.score : Math.max(0, scoreRaw)
    };

    window.crmStore.saveLead(updatedPayload);

    const editModalEl = document.getElementById('editLeadModal');
    if (editModalEl && window.bootstrap) {
      const inst = bootstrap.Modal.getInstance(editModalEl);
      if (inst) inst.hide();
    }

    this.renderLeadsTable();
    if (this.currentModalLeadId === leadId) {
      this.refreshLeadModalBody(leadId);
    }
    if (window.mqUI) window.mqUI.toast('Dados do contato atualizados!', { type: 'success' });
  }

  editLeadPrompt(leadId) {
    this.openEditLeadModal(leadId);
  }

  async deleteLead(leadId) {
    if (window.crmStore && !window.crmStore.canAccess('delete_lead')) {
      if (window.mqUI) window.mqUI.toast('Você não tem permissão para excluir contatos.', { type: 'warning' });
      return;
    }
    const confirmed = window.mqUI
      ? await window.mqUI.confirm({
          title: 'Excluir contato',
          message: 'Tem certeza que deseja excluir este contato? Esta ação remove o lead da base.',
          confirmLabel: 'Excluir',
          danger: true
        })
      : false;
    if (confirmed) {
      window.crmStore.deleteLead(leadId);
      this.renderLeadsTable();
      if (window.mqUI) window.mqUI.toast('Contato excluído.', { type: 'success' });
    }
  }

  // ── CSV EXPORT ────────────────────────────────────────────────────────
  exportCSV() {
    if (window.crmStore && !window.crmStore.canAccess('export_csv')) {
      if (window.mqUI) window.mqUI.toast('Seu perfil não possui permissão para exportar dados.', { type: 'warning' });
      return;
    }

    const leads = this.getFilteredLeads();
    if (leads.length === 0) {
      if (window.mqUI) window.mqUI.toast('Nenhum contato para exportar.', { type: 'info' });
      return;
    }

    const headers = ['nome', 'email', 'telefone', 'empresa', 'cargo', 'origem', 'tags', 'estagio', 'responsavel', 'data_entrada', 'data_cadastro', 'score'];
    const q = v => `"${String(v || '').replace(/"/g, '""')}"`;

    const rows = leads.map(l => {
      const owner = this.getOwnerDisplay(l.assigned_to);
      return [
        q(l.name),
        q(l.email),
        q(l.phone),
        q(l.company),
        q(l.job_title),
        q(l.source),
        q((l.tags || []).join(' | ')),
        q(l.lifecycle_stage),
        q(owner ? owner.full_name : 'Sem responsável'),
        q(this.formatDateTimeShort(l.entry_date || l.created_at)),
        q(this.formatDateTimeShort(l.created_at)),
        Number(l.score) || 0
      ].join(',');
    });

    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `contatos_crm_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // ── CSV DOWNLOAD TEMPLATE ─────────────────────────────────────────────
  downloadCSVTemplate() {
    const csv = 'nome,email,telefone,empresa,origem,data_entrada\nJoão Silva,joao@empresa.com,(11) 99999-0000,Empresa XYZ,Google Ads,2026-11-20\nMaria Souza,maria@empresa.com,(21) 98888-1111,Tech Corp,Indicação,2026-11-22';
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'modelo_importacao_contatos.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  // ── CSV IMPORT ────────────────────────────────────────────────────────
  initCSVFileInput() {
    const fileInput = document.getElementById('csv-file-input');
    if (!fileInput || fileInput.dataset.bound) return;
    fileInput.dataset.bound = 'true';

    fileInput.addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => this.parseCSVPreview(ev.target.result);
      reader.readAsText(file, 'UTF-8');
    });
  }

  parseCSVPreview(text) {
    const lines = text.split(/\r?\n/).filter(l => l.trim());
    if (lines.length < 2) {
      if (window.mqUI) window.mqUI.toast('Arquivo CSV vazio ou inválido.', { type: 'warning' });
      return;
    }

    const sep = lines[0].includes(';') ? ';' : ',';
    const rows = lines.slice(1).map(line => {
      const cols = line.split(sep).map(c => c.trim().replace(/^"(.*)"$/, '$1'));
      const rawSource = cols[4] || 'Orgânico';
      const normalizedSource = window.crmStore ? window.crmStore.normalizeOriginTag(rawSource) : rawSource;
      return {
        name: cols[0] || '',
        email: cols[1] || '',
        phone: cols[2] || '',
        company: cols[3] || '',
        source: normalizedSource,
        entry_date: cols[5] || ''
      };
    }).filter(r => r.name && r.email);

    if (rows.length === 0) {
      if (window.mqUI) window.mqUI.toast('Nenhum contato válido encontrado. Verifique se nome e email estão preenchidos.', { type: 'warning' });
      return;
    }

    window._csvImportRows = rows;

    document.getElementById('csv-step-upload').style.display = 'none';
    document.getElementById('csv-step-preview').style.display = 'block';
    document.getElementById('csv-preview-count').innerText = rows.length + ' contato' + (rows.length > 1 ? 's' : '') + ' encontrado' + (rows.length > 1 ? 's' : '');
    document.getElementById('csv-import-confirm-btn').classList.remove('d-none');

    const esc = window.mqSecurity ? window.mqSecurity.escapeHtml : (v => String(v ?? ''));
    const tbody = document.getElementById('csv-preview-body');
    if (tbody) {
      tbody.innerHTML = rows.slice(0, 20).map(r => `
        <tr>
          <td>${esc(r.name)}</td>
          <td>${esc(r.email)}</td>
          <td>${esc(r.phone)}</td>
          <td>${esc(r.company)}</td>
          <td>${esc(r.source)}</td>
        </tr>
      `).join('') + (rows.length > 20 ? `<tr><td colspan="5" class="text-center text-muted">… e mais ${rows.length - 20} contatos</td></tr>` : '');
    }
  }

  resetCSVImport() {
    window._csvImportRows = [];
    document.getElementById('csv-step-upload').style.display = 'block';
    document.getElementById('csv-step-preview').style.display = 'none';
    document.getElementById('csv-import-confirm-btn').classList.add('d-none');
    const fileInput = document.getElementById('csv-file-input');
    if (fileInput) fileInput.value = '';
  }

  confirmCSVImport() {
    const rows = window._csvImportRows || [];
    if (rows.length === 0) {
      if (window.mqUI) window.mqUI.toast('Nenhum contato para importar.', { type: 'warning' });
      return;
    }

    const skipDuplicates = document.getElementById('csv-skip-duplicates')?.checked !== false;
    const existingEmails = (window.crmStore ? window.crmStore.getLeads({ ignoreScope: true }) : []).map(l => (l.email || '').toLowerCase());
    const currentUser = window.crmStore ? (window.crmStore.getUser() || {}) : {};

    let imported = 0;
    const toImport = rows.filter(r => !skipDuplicates || !existingEmails.includes(r.email.toLowerCase()));

    toImport.forEach(r => {
      let parsedEntry = new Date().toISOString();
      if (r.entry_date) {
        const dt = new Date(r.entry_date.includes('T') ? r.entry_date : `${r.entry_date}T12:00:00`);
        if (!Number.isNaN(dt.getTime())) parsedEntry = dt.toISOString();
      }
      window.crmStore.saveLead({
        name: r.name,
        email: r.email,
        phone: r.phone,
        company: r.company,
        lifecycle_stage: 'lead',
        score: 15,
        source: r.source || 'Orgânico',
        tags: [r.source || 'Orgânico', 'Importado CSV'],
        entry_date: parsedEntry,
        assigned_to: currentUser.id || null
      });
      imported++;
    });

    const modalEl = document.getElementById('importCSVModal');
    if (modalEl) { const inst = bootstrap.Modal.getInstance(modalEl); if (inst) inst.hide(); }

    this.resetCSVImport();
    this.renderLeadsTable();

    const skippedCount = skipDuplicates && rows.length > imported ? rows.length - imported : 0;
    const summary = `${imported} contato${imported === 1 ? '' : 's'} importado${imported === 1 ? '' : 's'} com sucesso` + (skippedCount > 0 ? ` (${skippedCount} ignorado${skippedCount === 1 ? '' : 's'} por e-mail duplicado).` : '.');
    if (window.mqUI) window.mqUI.toast(summary, { type: 'success', duration: 6000 });
  }

  renderChatbotDetailsHtml(lead) {
    const cf = lead.custom_fields || {};
    const rast = cf.rastreamento || {};
    const hasChatbotData = cf.area_interesse || cf.resumo_caso || (cf.respostas_triagem && cf.respostas_triagem.length > 0) || cf.qualificacao || rast.utm_source || rast.gclid;

    if (!hasChatbotData) return '';

    const esc = window.mqSecurity ? window.mqSecurity.escapeHtml : (v => String(v ?? ''));
    const safeUrl = window.mqSecurity ? window.mqSecurity.safeUrl : (u => u);

    const areaInteresse = cf.area_interesse || '';
    const resumoCaso = cf.resumo_caso || '';
    const qualificacao = cf.qualificacao || '';
    const triagem = cf.respostas_triagem || [];

    let triagemHtml = '';
    if (Array.isArray(triagem) && triagem.length > 0) {
      triagemHtml = triagem.map(t => {
        const txt = typeof t === 'string' ? t : (t.resposta_qualificacao || Object.values(t).join(' '));
        return `<div class="p-2 mb-1 bg-white rounded border border-light text-dark fs-2"><i class="ti ti-check text-success me-1" aria-hidden="true"></i>${esc(txt)}</div>`;
      }).join('');
    }

    const utmItems = [];
    if (rast.utm_source) utmItems.push(`<div><strong>Fonte:</strong> <span class="badge bg-light-primary text-primary">${esc(rast.utm_source)}</span></div>`);
    if (rast.utm_medium) utmItems.push(`<div><strong>Mídia:</strong> ${esc(rast.utm_medium)}</div>`);
    if (rast.utm_campaign) utmItems.push(`<div><strong>Campanha:</strong> <span class="badge bg-light-info text-info">${esc(rast.utm_campaign)}</span></div>`);
    if (rast.gclid) utmItems.push(`<div><strong>GCLID:</strong> <code class="text-primary">${esc(rast.gclid)}</code></div>`);
    if (rast.landing_page) {
      const landingSafeHref = safeUrl(rast.landing_page, '#');
      utmItems.push(`<div><strong>Landing Page:</strong> <a href="${esc(landingSafeHref)}" target="_blank" rel="noopener noreferrer" class="text-truncate d-inline-block text-primary" style="max-width: 170px;">${esc(rast.landing_page)}</a></div>`);
    }

    return `
      <div class="mt-3 pt-3 border-top">
        <div class="d-flex align-items-center justify-content-between mb-2">
          <span class="fw-bold text-dark fs-2"><i class="ti ti-brand-whatsapp text-success me-1" aria-hidden="true"></i> Chatbot WhatsApp</span>
          ${qualificacao ? `<span class="badge ${qualificacao === 'alta' ? 'bg-danger text-white' : 'bg-warning text-dark'} text-uppercase fs-1">${esc(qualificacao)}</span>` : ''}
        </div>

        ${areaInteresse ? `
          <div class="mb-2">
            <span class="fs-2 text-muted d-block">Área de Interesse</span>
            <span class="badge bg-light-primary text-primary fs-2">${esc(areaInteresse)}</span>
          </div>
        ` : ''}

        ${resumoCaso ? `
          <div class="mb-2">
            <span class="fs-2 text-muted d-block">Resumo do Caso</span>
            <div class="p-2 bg-light rounded text-dark fs-2 border">${esc(resumoCaso)}</div>
          </div>
        ` : ''}

        ${triagemHtml ? `
          <div class="mb-2">
            <span class="fs-2 text-muted d-block">Triagem</span>
            <div class="bg-light p-2 rounded">${triagemHtml}</div>
          </div>
        ` : ''}

        ${utmItems.length > 0 ? `
          <div class="mt-3 pt-2 border-top">
            <div class="fw-bold text-dark fs-2 mb-1"><i class="ti ti-chart-arrows text-warning me-1" aria-hidden="true"></i> Tráfego / UTMs</div>
            <div class="fs-2 text-muted d-flex flex-column gap-1 bg-light p-2 rounded border">
              ${utmItems.join('')}
            </div>
          </div>
        ` : ''}
      </div>
    `;
  }
}

window.leadsManager = new LeadsManager();

document.addEventListener('DOMContentLoaded', () => {
  const importModal = document.getElementById('importCSVModal');
  if (importModal) {
    importModal.addEventListener('show.bs.modal', () => {
      if (window.leadsManager) window.leadsManager.initCSVFileInput();
    });
  }

  try {
    const params = new URLSearchParams(window.location.search);
    const leadId = params.get('lead');
    if (leadId && window.leadsManager) {
      setTimeout(() => window.leadsManager.openLeadModal(leadId), 150);
    }
  } catch (e) {}
});
