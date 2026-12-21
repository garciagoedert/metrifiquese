/**
 * Metrifique-se CRM - WhatsApp Web & Multi-Channel Conversation Engine
 * Handles Multiple Concurrent WhatsApp Instances in Accessible Tabs,
 * QR Code pairing (Baileys / Evolution API), Live Chat messaging,
 * Quick responses, and CRM Lead synchronization.
 */

class WhatsAppManager {
  constructor() {
    this.currentChatId = null;
    this.currentFilter = 'all'; // 'all', 'unread', 'groups', 'leads'
    this.searchQuery = '';
    this.activeAccountFilter = 'default';
    this.pairingAccountId = 'default';
    this.liveQrByAccount = {};
    this.serverAvailable = false;
    this.tablistObserver = null;
    this.mediaBlobCache = new Map();
    this.mediaLoadingKeys = new Set();
    this.groupDetailCache = new Map();
    this._lastRenderedChatId = null;
    this._lastRenderedMsgCount = 0;
    this._lastRenderedMsgId = null;
    this.init();
  }

  init() {
    this.pollRealWhatsAppServer();

    document.addEventListener('DOMContentLoaded', () => {
      this.normalizeActiveTab();
      this.bindEvents();
      this.bindTablistAccessibility();
      this.renderAccountTabs();
      this.renderQuickReplies();
      this.initLightboxFallback();
      this.refreshConfigUI();
      this.linkLeadsWithChats();
      this.renderChatList();

      const params = new URLSearchParams(window.location.search);
      const urlPhone = params.get('phone');
      const urlName = params.get('name');
      const urlLeadId = params.get('lead_id');
      const urlAccount = params.get('account_id');

      if (urlPhone) {
        this.startChatWithNumber(urlPhone, urlName || '', '', false, urlLeadId, urlAccount);
      } else if (window.innerWidth >= 768) {
        const chats = this.getFilteredChats();
        if (chats.length > 0 && !chats[0].is_virtual) {
          this.selectChat(chats[0].id);
        } else {
          this.renderEmptyThreadState();
        }
      }

      this.checkRealWhatsAppStatus();
    });

    // Polling periodico pausado quando a aba esta oculta (4.5s)
    this._statusInterval = setInterval(() => {
      if (!document.hidden) {
        this.checkRealWhatsAppStatus();
      }
    }, 4500);

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        this.checkRealWhatsAppStatus();
      }
    });

    window.addEventListener('whatsapp-chats-updated', () => {
      this.renderAccountTabs();
      this.renderChatList();
      if (this.currentChatId) {
        const chat = window.crmStore.getWhatsAppChatById(this.currentChatId);
        if (chat) {
          this.renderMessages(chat, { fromPoll: true });
          this.renderLeadPanel(chat);
          this.updateComposerIndicator(chat);
        }
      }
    });

    window.addEventListener('whatsapp-accounts-updated', () => {
      this.normalizeActiveTab();
      this.renderAccountTabs();
      this.refreshConfigUI();
      this.renderAccountsManagerList();
      this.renderPairingBanner();
      this.renderChatList();
    });

    window.addEventListener('whatsapp-message-received', (e) => {
      if (e.detail && e.detail.chatId === this.currentChatId) {
        this.scrollToBottom();
      }
    });

    window.addEventListener('whatsapp-config-updated', () => {
      this.renderAccountTabs();
      this.refreshConfigUI();
      this.renderAccountsManagerList();
      this.renderPairingBanner();
    });
  }

  getAccounts() {
    return window.crmStore ? window.crmStore.getWhatsAppAccounts() : [];
  }

  getAccountById(accountId) {
    return window.crmStore ? window.crmStore.getWhatsAppAccountById(accountId) : null;
  }

  normalizeActiveTab() {
    const accounts = this.getAccounts();
    if (accounts.length <= 1) {
      this.activeAccountFilter = accounts[0] ? accounts[0].id : 'default';
      this.pairingAccountId = this.activeAccountFilter;
      return;
    }

    let saved = null;
    try {
      saved = sessionStorage.getItem('mq_wa_active_tab');
    } catch (_) {}

    if (saved && (saved === 'all' || accounts.some(a => a.id === saved))) {
      this.activeAccountFilter = saved;
    } else if (!this.activeAccountFilter || (this.activeAccountFilter !== 'all' && !accounts.some(a => a.id === this.activeAccountFilter))) {
      this.activeAccountFilter = 'all';
    }

    if (!accounts.some(a => a.id === this.pairingAccountId)) {
      this.pairingAccountId = accounts[0].id;
    }
  }

  bindEvents() {
    const searchInput = document.getElementById('search-chats-input');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        this.searchQuery = e.target.value.toLowerCase();
        this.renderChatList();
      });
    }

    // Segmented filter pills
    document.querySelectorAll('[data-chat-filter]').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('[data-chat-filter]').forEach(b => {
          b.classList.remove('is-active');
          b.setAttribute('aria-pressed', 'false');
        });
        btn.classList.add('is-active');
        btn.setAttribute('aria-pressed', 'true');
        this.currentFilter = btn.getAttribute('data-chat-filter');
        this.renderChatList();
      });
    });

    const msgForm = document.getElementById('chat-message-form');
    if (msgForm) {
      msgForm.addEventListener('submit', (e) => {
        e.preventDefault();
        this.handleSendMessage();
      });
    }

    const msgInput = document.getElementById('chat-message-input');
    if (msgInput) {
      msgInput.addEventListener('keydown', (e) => {
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          this.handleSendMessage();
        }
      });
    }

    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (document.querySelector('.modal.show, dialog[open]')) return;
      if (this.currentChatId) {
        this.closeActiveChat();
      }
    });

    const chatListEl = document.getElementById('whatsapp-chat-list');
    if (chatListEl) {
      chatListEl.addEventListener('click', (e) => {
        if (e.target === chatListEl && this.currentChatId) {
          this.closeActiveChat();
        }
      });
    }

    const tabsBar = document.getElementById('whatsapp-account-tabs');
    if (tabsBar && tabsBar.parentElement) {
      tabsBar.parentElement.addEventListener('click', (e) => {
        if ((e.target === tabsBar || e.target === tabsBar.parentElement) && this.currentChatId) {
          this.closeActiveChat();
        }
      });
    }
  }

  initLightboxFallback() {
    const dialog = document.getElementById('wa-media-lightbox');
    if (!dialog || dialog.dataset.fallbackBound === 'true') return;
    dialog.dataset.fallbackBound = 'true';
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      dialog.addEventListener('click', (event) => {
        if (event.target !== dialog) return;
        const rect = dialog.getBoundingClientRect();
        const isInside = (
          rect.top <= event.clientY &&
          event.clientY <= rect.top + rect.height &&
          rect.left <= event.clientX &&
          event.clientX <= rect.left + rect.width
        );
        if (!isInside) dialog.close();
      });
    }
  }

  openMediaLightbox(src, caption = '') {
    const dialog = document.getElementById('wa-media-lightbox');
    const img = document.getElementById('wa-lightbox-img');
    const cap = document.getElementById('wa-lightbox-caption');
    if (!dialog || !img || !src) return;
    img.src = src;
    if (cap) cap.textContent = caption || '';
    if (typeof dialog.showModal === 'function') {
      dialog.showModal();
    } else {
      window.open(src, '_blank', 'noopener');
    }
  }

  closeActiveChat() {
    this.currentChatId = null;
    this._lastRenderedChatId = null;
    this.closeMobileChat();
    this.renderChatList();
    this.renderEmptyThreadState();
  }

  renderQuickReplies() {
    const bar = document.getElementById('wa-quick-replies-bar');
    if (!bar || !window.crmStore || !window.crmStore.getWhatsAppQuickReplies) return;
    const esc = window.mqSecurity ? window.mqSecurity.escapeHtml : (v => String(v ?? ''));
    const escAttr = window.mqSecurity ? window.mqSecurity.escapeAttr : esc;
    const replies = window.crmStore.getWhatsAppQuickReplies();

    bar.innerHTML = `
      <div class="d-flex align-items-center justify-content-between px-2 py-1 mb-1 border-bottom">
        <span class="fw-bold text-dark d-inline-flex align-items-center gap-1" style="font-size: 12px;">
          <i class="ti ti-bolt text-warning" aria-hidden="true"></i> Respostas rápidas
        </span>
        <button type="button" class="btn btn-sm btn-link text-primary text-decoration-none p-0 fw-semibold" style="font-size: 11px;" onclick="window.whatsAppManager.manageQuickReplies()">
          <i class="ti ti-plus" aria-hidden="true"></i> Nova
        </button>
      </div>
      ${replies.length === 0 ? '<div class="text-muted small text-center py-2">Nenhuma resposta cadastrada.</div>' : replies.map(r => `
        <button type="button" class="wa-quick-popover-item" role="menuitem" data-quick-template="${escAttr(r.text)}">
          <div class="fw-semibold" style="font-size: 12px;">${esc(r.label)}</div>
          <div class="text-muted text-truncate" style="font-size: 11px;">${esc(r.text)}</div>
        </button>
      `).join('')}
    `;

    const msgInput = document.getElementById('chat-message-input');
    bar.querySelectorAll('[data-quick-template]').forEach(item => {
      item.addEventListener('click', (e) => {
        e.preventDefault();
        const text = item.getAttribute('data-quick-template');
        this.closeQuickRepliesMenu();
        if (msgInput && text) {
          msgInput.value = text;
          msgInput.focus();
        }
      });
    });

    if (!this._quickMenuOutsideBound) {
      this._quickMenuOutsideBound = true;
      document.addEventListener('click', (e) => {
        const menu = document.getElementById('wa-quick-replies-bar');
        const toggle = document.getElementById('wa-quick-replies-toggle');
        if (!menu || menu.classList.contains('d-none')) return;
        if (!menu.contains(e.target) && (!toggle || !toggle.contains(e.target))) {
          this.closeQuickRepliesMenu();
        }
      });
    }
  }

  toggleQuickRepliesMenu(event) {
    if (event) event.stopPropagation();
    const bar = document.getElementById('wa-quick-replies-bar');
    const btn = document.getElementById('wa-quick-replies-toggle');
    if (!bar) return;
    const isHidden = bar.classList.toggle('d-none');
    if (btn) btn.setAttribute('aria-expanded', String(!isHidden));
  }

  closeQuickRepliesMenu() {
    const bar = document.getElementById('wa-quick-replies-bar');
    const btn = document.getElementById('wa-quick-replies-toggle');
    if (bar) bar.classList.add('d-none');
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }

  async manageQuickReplies() {
    if (!window.mqUI || !window.crmStore) return;
    const label = await window.mqUI.prompt({
      title: 'Nova Resposta Rápida',
      label: 'Nome curto do botão (ex: Horários, Valor)',
      placeholder: 'Ex: Endereço',
      confirmLabel: 'Continuar',
      required: true
    });
    if (!label || !label.trim()) return;
    const text = await window.mqUI.prompt({
      title: `Texto para "${label.trim()}"`,
      label: 'Mensagem que será inserida ao clicar',
      placeholder: 'Ex: Nosso endereço é...',
      multiline: true,
      confirmLabel: 'Salvar',
      required: true
    });
    if (!text || !text.trim()) return;
    const current = window.crmStore.getWhatsAppQuickReplies();
    window.crmStore.saveWhatsAppQuickReplies([...current, { id: `qr-${Date.now()}`, label: label.trim(), text: text.trim() }]);
    this.renderQuickReplies();
    window.mqUI.toast('Resposta rápida adicionada!', { type: 'success' });
  }

  formatLocalTime(ts, fallback = '') {
    if (!ts) return fallback || '';
    const d = new Date(Number(ts));
    if (Number.isNaN(d.getTime())) return fallback || '';
    const tz = 'America/Sao_Paulo';
    const nowStr = new Intl.DateTimeFormat('pt-BR', { timeZone: tz, dateStyle: 'short' }).format(new Date());
    const dStr = new Intl.DateTimeFormat('pt-BR', { timeZone: tz, dateStyle: 'short' }).format(d);
    const timePart = new Intl.DateTimeFormat('pt-BR', { timeZone: tz, hour: '2-digit', minute: '2-digit' }).format(d);
    if (dStr === nowStr) return timePart;
    const dayMonth = new Intl.DateTimeFormat('pt-BR', { timeZone: tz, day: '2-digit', month: '2-digit' }).format(d);
    return `${dayMonth} ${timePart}`;
  }

  formatClockOnly(ts, fallback = '') {
    if (!ts) return fallback || '';
    const d = new Date(Number(ts));
    if (Number.isNaN(d.getTime())) return fallback || '';
    return new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' }).format(d);
  }

  getDaySeparatorLabel(ts) {
    if (!ts) return '';
    const d = new Date(Number(ts));
    if (Number.isNaN(d.getTime())) return '';
    const tz = 'America/Sao_Paulo';
    const fmt = new Intl.DateTimeFormat('pt-BR', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
    const dKey = fmt.format(d);
    const todayKey = fmt.format(new Date());
    if (dKey === todayKey) return 'Hoje';
    const yesterday = new Date(Date.now() - 86400000);
    if (dKey === fmt.format(yesterday)) return 'Ontem';
    return new Intl.DateTimeFormat('pt-BR', { timeZone: tz, day: '2-digit', month: '2-digit', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' }).format(d);
  }

  getChatReadKey(chat) {
    return `${chat.account_id || 'default'}::${chat.jid || chat.id}`;
  }

  getChatSortTimestamp(chat) {
    let maxTs = Number(chat?.last_timestamp) || 0;
    const msgs = Array.isArray(chat?.messages) ? chat.messages : [];
    for (let i = msgs.length - 1; i >= 0; i--) {
      const t = Number(msgs[i]?.timestamp) || 0;
      if (t > maxTs) maxTs = t;
    }
    return maxTs;
  }

  isGroupChat(chat) {
    return Boolean(chat && (chat.is_group || (typeof chat.jid === 'string' && chat.jid.endsWith('@g.us'))));
  }

  // --- ACCESSIBLE MULTI-WHATSAPP TABS ---

  bindTablistAccessibility() {
    const tablist = document.getElementById('whatsapp-account-tabs');
    if (!tablist || tablist.dataset.tabsBound === 'true') return;
    tablist.dataset.tabsBound = 'true';

    tablist.addEventListener('click', (e) => {
      const tab = e.target.closest('[role="tab"]');
      if (!tab) return;
      const tabId = tab.getAttribute('data-wa-tab');
      if (tabId) {
        this.selectAccountTab(tabId, { focusTab: true });
      }
    });

    tablist.addEventListener('keydown', (e) => {
      const tabs = [...tablist.querySelectorAll('[role="tab"]')];
      if (tabs.length <= 1) return;
      const currentIdx = tabs.indexOf(document.activeElement);
      if (currentIdx === -1) return;

      let nextIdx = -1;
      if (e.key === 'ArrowRight') nextIdx = (currentIdx + 1) % tabs.length;
      else if (e.key === 'ArrowLeft') nextIdx = (currentIdx - 1 + tabs.length) % tabs.length;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = tabs.length - 1;

      if (nextIdx !== -1) {
        e.preventDefault();
        const nextTab = tabs[nextIdx];
        const tabId = nextTab.getAttribute('data-wa-tab');
        if (tabId) this.selectAccountTab(tabId, { focusTab: true });
      }
    });

    tablist.addEventListener('dblclick', (e) => {
      const tab = e.target.closest('[role="tab"]');
      if (!tab) return;
      const tabId = tab.getAttribute('data-wa-tab');
      if (tabId && tabId !== 'all') {
        this.renameAccountPrompt(tabId);
      }
    });

    window.addEventListener('resize', () => this.updateTablistScrollHints());
  }

  updateTablistScrollHints() {
    const tablist = document.getElementById('whatsapp-account-tabs');
    if (!tablist) return;

    if (typeof CSS !== 'undefined' && CSS.supports('animation-timeline', 'scroll()')) {
      return;
    }

    if (this.tablistObserver) {
      this.tablistObserver.disconnect();
      this.tablistObserver = null;
    }

    tablist.classList.remove('more-start', 'more-end');
    const first = tablist.firstElementChild;
    const last = tablist.lastElementChild;
    if (!first || !last || first === last) return;

    this.tablistObserver = new IntersectionObserver((entries) => {
      for (const { target, intersectionRatio } of entries) {
        if (target === first) {
          tablist.classList.toggle('more-start', intersectionRatio < 1);
        } else if (target === last) {
          tablist.classList.toggle('more-end', intersectionRatio < 1);
        }
      }
    }, { root: tablist, threshold: 1, rootMargin: '1px' });

    this.tablistObserver.observe(first);
    this.tablistObserver.observe(last);
  }

  renderAccountTabs() {
    const tablist = document.getElementById('whatsapp-account-tabs');
    const shell = document.getElementById('whatsapp-shell');
    if (!tablist) return;

    const accounts = this.getAccounts();
    const allChats = window.crmStore ? window.crmStore.getWhatsAppChats() : [];
    const esc = window.mqSecurity ? window.mqSecurity.escapeHtml : (v => String(v ?? ''));
    const escAttr = window.mqSecurity ? window.mqSecurity.escapeAttr : esc;

    const unreadByAccount = {};
    let totalUnread = 0;
    allChats.forEach(c => {
      const accId = c.account_id || 'default';
      const u = Number(c.unread_count) || 0;
      unreadByAccount[accId] = (unreadByAccount[accId] || 0) + u;
      totalUnread += u;
    });

    const tabsData = [];
    if (accounts.length > 1) {
      tabsData.push({
        id: 'all',
        label: 'Todos os Canais',
        dotClass: 'wa-status-dot--all',
        dotStyle: '',
        unread: totalUnread,
        sub: ''
      });
    }

    accounts.forEach(acc => {
      const dotClass = acc.status === 'connected'
        ? 'wa-status-dot--online'
        : (acc.status === 'qrcode' || acc.status === 'connecting')
          ? 'wa-status-dot--pending'
          : 'wa-status-dot--offline';
      const dotStyle = acc.status === 'connected' && acc.color ? `background-color: ${/^#[0-9a-fA-F]{6}$/.test(acc.color) ? acc.color : '#15803D'};` : '';
      const tooltipParts = [acc.label || 'WhatsApp'];
      if (acc.phone_number) tooltipParts.push(acc.phone_number);
      tooltipParts.push('Duplo clique para renomear');

      tabsData.push({
        id: acc.id,
        label: acc.label || 'WhatsApp',
        dotClass,
        dotStyle,
        unread: unreadByAccount[acc.id] || 0,
        tooltip: tooltipParts.join(' • ')
      });
    });

    if (!tabsData.some(t => t.id === this.activeAccountFilter)) {
      this.activeAccountFilter = tabsData[0] ? tabsData[0].id : 'default';
    }

    tablist.innerHTML = tabsData.map(tab => {
      const isSelected = tab.id === this.activeAccountFilter;
      const safeId = escAttr(tab.id);
      const renameTitle = tab.id !== 'all' ? ` title="${escAttr(tab.tooltip)}"` : '';
      return `
        <button type="button"
                role="tab"
                class="wa-tab"
                id="wa-tab-${safeId}"
                data-wa-tab="${safeId}"
                aria-selected="${isSelected ? 'true' : 'false'}"
                tabindex="${isSelected ? '0' : '-1'}"${renameTitle}
                ${isSelected ? 'focusgroupstart' : ''}>
          <span class="wa-status-dot ${tab.dotClass}" style="${tab.dotStyle}" aria-hidden="true"></span>
          <span>${esc(tab.label)}</span>
          ${tab.unread > 0 ? `<span class="wa-tab-badge">${tab.unread > 99 ? '99+' : tab.unread}</span>` : ''}
        </button>
      `;
    }).join('');

    if (shell) {
      shell.setAttribute('aria-labelledby', `wa-tab-${this.activeAccountFilter}`);
    }

    this.updateSidebarChannelTitle();
    this.updateRenameButtonVisibility();
    this.updateTablistScrollHints();
  }

  selectAccountTab(accountId, { focusTab = false } = {}) {
    this.activeAccountFilter = accountId;
    try {
      sessionStorage.setItem('mq_wa_active_tab', accountId);
    } catch (_) {}

    if (accountId !== 'all') {
      this.pairingAccountId = accountId;
    }

    const tablist = document.getElementById('whatsapp-account-tabs');
    const shell = document.getElementById('whatsapp-shell');
    if (tablist) {
      const tabs = [...tablist.querySelectorAll('[role="tab"]')];
      let activeEl = null;
      tabs.forEach(tab => {
        const isSelected = tab.getAttribute('data-wa-tab') === accountId;
        tab.setAttribute('aria-selected', isSelected ? 'true' : 'false');
        tab.setAttribute('tabindex', isSelected ? '0' : '-1');
        tab.toggleAttribute('focusgroupstart', isSelected);
        if (isSelected) activeEl = tab;
      });

      if (activeEl) {
        activeEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        if (focusTab) activeEl.focus();
      }
    }

    if (shell) {
      shell.setAttribute('aria-labelledby', `wa-tab-${accountId}`);
    }

    this.updateSidebarChannelTitle();
    this.updateRenameButtonVisibility();
    this.refreshConfigUI();
    this.renderChatList();

    // Se a conversa selecionada nao pertencer a esta aba, muda para a primeira conversa da aba
    const filtered = this.getFilteredChats().filter(c => !c.is_virtual);
    const currentStillVisible = filtered.some(c => c.id === this.currentChatId);
    if (!currentStillVisible) {
      if (filtered.length > 0 && window.innerWidth >= 768) {
        this.selectChat(filtered[0].id);
      } else {
        this.currentChatId = null;
        this.renderEmptyThreadState();
      }
    }
  }

  updateRenameButtonVisibility() {
    const renameBtn = document.getElementById('wa-rename-active-tab-btn');
    if (!renameBtn) return;
    const isAll = this.activeAccountFilter === 'all';
    renameBtn.classList.toggle('d-none', isAll);
    renameBtn.classList.toggle('d-inline-flex', !isAll);
  }

  renameActiveAccountTab() {
    if (this.activeAccountFilter && this.activeAccountFilter !== 'all') {
      this.renameAccountPrompt(this.activeAccountFilter);
      return;
    }
    const accounts = this.getAccounts();
    if (accounts.length > 0) {
      this.renameAccountPrompt(accounts[0].id);
    }
  }

  updateSidebarChannelTitle() {
    const titleEl = document.getElementById('wa-active-channel-title');
    if (!titleEl) return;
    if (this.activeAccountFilter === 'all') {
      titleEl.textContent = 'Conversas';
      return;
    }
    const acc = this.getAccountById(this.activeAccountFilter);
    titleEl.textContent = acc ? acc.label : 'Conversas';
  }

  refreshConfigUI() {
    if (!window.crmStore) return;
    const accounts = this.getAccounts();
    const connectedAccounts = accounts.filter(a => a.status === 'connected');
    const pendingAccounts = accounts.filter(a => a.status === 'qrcode' || a.status === 'connecting');

    const statusPill = document.getElementById('whatsapp-status-pill');
    const statusText = document.getElementById('whatsapp-status-text');
    const statusIcon = document.getElementById('whatsapp-status-icon');
    const connectBtn = document.getElementById('whatsapp-connect-btn');
    const phoneInfo = document.getElementById('whatsapp-phone-info');

    if (statusPill && statusText && statusIcon) {
      if (connectedAccounts.length > 0) {
        statusPill.className = 'badge bg-success-subtle text-success border px-2 px-md-3 py-2 d-inline-flex align-items-center gap-2 cursor-pointer';
        statusIcon.className = 'ti ti-circle-filled text-success fs-3';
        statusText.textContent = connectedAccounts.length > 1
          ? `${connectedAccounts.length} conectados`
          : 'Conectado';
      } else if (pendingAccounts.length > 0) {
        statusPill.className = 'badge bg-light-warning border px-2 px-md-3 py-2 d-inline-flex align-items-center gap-2 cursor-pointer';
        statusIcon.className = 'ti ti-refresh fs-3 spin-animate';
        statusText.textContent = 'Aguardando QR';
      } else {
        statusPill.className = 'badge bg-light-danger text-danger border px-2 px-md-3 py-2 d-inline-flex align-items-center gap-2 cursor-pointer';
        statusIcon.className = 'ti ti-circle-filled text-danger fs-3';
        statusText.textContent = 'Desconectado';
      }
    }

    if (connectBtn) {
      if (connectedAccounts.length > 0) {
        connectBtn.innerHTML = '<i class="ti ti-plug-connected fs-5" aria-hidden="true"></i> <span class="d-none d-md-inline">Canais</span>';
        connectBtn.className = 'btn btn-sm btn-outline-secondary d-flex align-items-center gap-1';
      } else {
        connectBtn.innerHTML = '<i class="ti ti-qrcode fs-5" aria-hidden="true"></i> <span class="d-none d-md-inline">Conectar</span>';
        connectBtn.className = 'btn btn-sm btn-primary d-flex align-items-center gap-1 shadow-sm';
      }
    }

    if (phoneInfo) {
      if (this.activeAccountFilter === 'all') {
        phoneInfo.textContent = connectedAccounts.length > 0
          ? `${connectedAccounts.length} de ${accounts.length} canais conectados`
          : `${accounts.length} canais configurados (nenhum pareado agora)`;
      } else {
        const acc = this.getAccountById(this.activeAccountFilter);
        if (acc && acc.status === 'connected') {
          phoneInfo.textContent = `${acc.label}: ${acc.phone_number || 'Online'} (${acc.battery_level || 95}% bateria)`;
        } else if (acc && (acc.status === 'qrcode' || acc.status === 'connecting')) {
          phoneInfo.textContent = `${acc.label}: aguardando leitura do QR Code`;
        } else {
          phoneInfo.textContent = `${acc ? acc.label : 'Canal'}: nenhum aparelho pareado`;
        }
      }
    }
  }

  // --- REAL WHATSAPP SERVER POLLING (MULTI-INSTANCE) ---

  getActiveTenantId() {
    if (window.crmStore && typeof window.crmStore.getActiveTenantId === 'function') {
      return window.crmStore.getActiveTenantId() || 'default';
    }
    return 'default';
  }

  withTenantQuery(endpoint) {
    const tenantId = this.getActiveTenantId();
    if (!tenantId || /[?&]tenantId=/.test(endpoint)) return endpoint;
    const sep = endpoint.includes('?') ? '&' : '?';
    return `${endpoint}${sep}tenantId=${encodeURIComponent(tenantId)}`;
  }

  pollRealWhatsAppServer() {
    const isLocalHost = ['localhost', '127.0.0.1'].includes(window.location.hostname);
    this.serverUrls = isLocalHost
      ? ['http://localhost:8006', 'http://127.0.0.1:8006', '']
      : ['', 'http://localhost:8006', 'http://127.0.0.1:8006'];
  }

  async fetchApi(endpoint, options = {}, accountOverride = null) {
    const scopedEndpoint = this.withTenantQuery(endpoint);
    const tenantId = this.getActiveTenantId();
    const targetAcc = accountOverride || this.getAccountById(this.pairingAccountId);
    const customBase = targetAcc && targetAcc.server_url
      ? targetAcc.server_url.replace(/\/+$/, '')
      : '';
    const candidates = customBase
      ? [customBase, ...this.serverUrls.filter(u => u !== customBase)]
      : this.serverUrls;

    for (const base of candidates) {
      try {
        const url = base ? `${base}${scopedEndpoint}` : scopedEndpoint;
        const headers = {
          ...(options.headers || {}),
          'x-tenant-id': tenantId
        };
        if (customBase && base === customBase && targetAcc?.api_key && !headers.apikey) {
          headers.apikey = targetAcc.api_key;
        }
        const res = await fetch(url, { ...options, headers });
        if (res.ok) return await res.json();
      } catch (e) {}
    }
    return null;
  }

  async checkRealWhatsAppStatus() {
    const accountsList = await this.fetchApi('/api/whatsapp/accounts');
    let anyConnected = false;

    if (Array.isArray(accountsList)) {
      this.serverAvailable = true;
      const localAccounts = this.getAccounts();

      accountsList.forEach(remote => {
        let match = localAccounts.find(a => a.id === remote.id);
        if (!match && (remote.status === 'connected' || remote.chatsCount > 0 || remote.id !== 'default')) {
          match = window.crmStore.addWhatsAppAccount({
            id: remote.id,
            label: remote.user?.name || remote.label || remote.id
          });
          localAccounts.push(match);
        }
        if (!match) return;

        if (remote.qr) {
          this.liveQrByAccount[match.id] = remote.qr;
        } else if (remote.status === 'connected') {
          delete this.liveQrByAccount[match.id];
        }

        const nextPhone = remote.user?.phone || '';
        const nextName = remote.user?.name || match.profile_name;
        const changed = match.status !== remote.status || (nextPhone && match.phone_number !== nextPhone);

        if (changed) {
          const wasConnected = match.status === 'connected';
          window.crmStore.updateWhatsAppAccount(match.id, {
            status: remote.status,
            phone_number: nextPhone || match.phone_number,
            profile_name: nextName,
            battery_level: remote.status === 'connected' ? 95 : match.battery_level
          });

          if (!wasConnected && remote.status === 'connected' && window.crmStore.addNotification) {
            window.crmStore.addNotification({
              title: 'WhatsApp Conectado',
              message: `Canal "${match.label}" (${nextPhone}) conectado com sucesso!`
            });
          }
        }

        if (remote.status === 'connected') anyConnected = true;
      });
    } else {
      // Fallback para servidor single-instance
      const targetId = this.pairingAccountId || 'default';
      const data = await this.fetchApi(`/api/whatsapp/status?accountId=${encodeURIComponent(targetId)}`);
      if (data) {
        this.serverAvailable = true;
        if (data.qr) this.liveQrByAccount[targetId] = data.qr;
        const localAcc = this.getAccountById(targetId);
        if (localAcc) {
          const nextPhone = data.user?.phone || '';
          if (localAcc.status !== data.status || (nextPhone && localAcc.phone_number !== nextPhone)) {
            window.crmStore.updateWhatsAppAccount(targetId, {
              status: data.status,
              phone_number: nextPhone || localAcc.phone_number,
              profile_name: data.user?.name || localAcc.profile_name
            });
          }
        }
        if (data.status === 'connected') anyConnected = true;
      } else {
        this.serverAvailable = false;
      }
    }

    // Se a conta sendo pareada tiver Evolution API configurada, verificar status/QR nela tambem
    await this.checkEvolutionPairingStatus();

    const modalEl = document.getElementById('whatsappConnectModal');
    if (modalEl && modalEl.classList.contains('show')) {
      this.renderPairingQRCodeArea();
    }

    if (anyConnected) {
      this.syncRealChats();
    }
  }

  async checkEvolutionPairingStatus() {
    const acc = this.getAccountById(this.pairingAccountId);
    if (!acc || !acc.server_url) return;

    const baseUrl = acc.server_url.replace(/\/$/, '');
    const headers = { 'Content-Type': 'application/json' };
    if (acc.api_key) headers.apikey = acc.api_key;

    try {
      const stateRes = await fetch(`${baseUrl}/instance/connectionState/${encodeURIComponent(acc.instance_name)}`, { headers });
      if (!stateRes.ok) return;
      const stateData = await stateRes.json();
      const stateVal = stateData?.instance?.state || stateData?.state || '';

      if (stateVal === 'open' || stateVal === 'connected') {
        delete this.liveQrByAccount[acc.id];
        if (acc.status !== 'connected') {
          window.crmStore.updateWhatsAppAccount(acc.id, { status: 'connected' });
        }
      } else {
        const modalEl = document.getElementById('whatsappConnectModal');
        if (modalEl && modalEl.classList.contains('show')) {
          const qrRes = await fetch(`${baseUrl}/instance/connect/${encodeURIComponent(acc.instance_name)}`, { headers });
          if (qrRes.ok) {
            const qrJson = await qrRes.json();
            const rawBase64 = qrJson.base64 || qrJson.qrcode?.base64 || '';
            if (rawBase64) {
              this.liveQrByAccount[acc.id] = rawBase64.startsWith('data:') ? rawBase64 : `data:image/png;base64,${rawBase64}`;
              if (acc.status !== 'qrcode') {
                window.crmStore.updateWhatsAppAccount(acc.id, { status: 'qrcode' });
              }
            }
          }
        }
      }
    } catch (_) {}
  }

  async syncRealChats() {
    const rawChats = await this.fetchApi('/api/whatsapp/chats?accountId=all');
    if (!rawChats || !Array.isArray(rawChats) || rawChats.length === 0) return;

    const realChats = rawChats.filter(rc => {
      if (!rc) return false;
      const jid = rc.jid || '';
      if (rc.id === 'chat-status' || jid === 'status@broadcast') return false;
      if (jid.endsWith('@broadcast') || jid.endsWith('@g.us') || jid.endsWith('@newsletter')) return false;
      return true;
    });

    const readState = window.crmStore && window.crmStore.getWhatsAppReadState ? window.crmStore.getWhatsAppReadState() : {};
    let updated = false;
    realChats.forEach(rc => {
      rc.account_id = rc.account_id || 'default';
      const readKey = this.getChatReadKey(rc);
      const serverTs = Number(rc.last_timestamp) || 0;
      const alreadyRead = Boolean(readState[readKey] && serverTs && Number(readState[readKey]) >= serverTs);
      const existing = window.crmStore.getWhatsAppChatById(rc.id) || (rc.jid
        ? window.crmStore.getWhatsAppChats(rc.account_id).find(c => c.jid === rc.jid)
        : null);

      if (!existing) {
        window.crmStore.saveWhatsAppChat({
          ...rc,
          unread_count: alreadyRead ? 0 : (rc.unread_count || 0)
        });
        updated = true;
        return;
      }

      const remoteMsgs = Array.isArray(rc.messages) ? rc.messages : [];
      const existingMsgs = Array.isArray(existing.messages) ? existing.messages : [];
      const phoneChanged = rc.phone !== undefined && rc.phone !== existing.phone;
      const jidChanged = Boolean(rc.jid && rc.jid !== existing.jid);
      const avatarChanged = Boolean(rc.avatar && rc.avatar !== existing.avatar);
      const refChanged = Boolean(rc.referral && JSON.stringify(rc.referral) !== JSON.stringify(existing.referral || null));
      const groupChanged = Boolean(rc.is_group !== existing.is_group || rc.participants_count !== existing.participants_count);
      const nameImproved = Boolean(rc.name && rc.name !== existing.name && rc.name !== 'Eu' && (!existing.lead_id || existing.name === 'Eu' || existing.name.startsWith('+')));
      const msgsChanged = remoteMsgs.length !== existingMsgs.length || (rc.last_message && rc.last_message !== existing.last_message);

      if (msgsChanged || phoneChanged || jidChanged || avatarChanged || refChanged || groupChanged || nameImproved) {
        const mergedMessages = [...remoteMsgs];
        const remoteIds = new Set(remoteMsgs.map(m => m.id));
        const now = Date.now();
        existingMsgs.forEach(em => {
          if (remoteIds.has(em.id)) return;
          const isRecentOptimistic = em.from_me && em.timestamp && (now - em.timestamp) < 12000;
          const hasTextMatch = remoteMsgs.some(rm => rm.from_me === em.from_me && rm.text === em.text);
          if (isRecentOptimistic && !hasTextMatch) {
            mergedMessages.push(em);
          }
        });

        window.crmStore.saveWhatsAppChat({
          ...existing,
          jid: rc.jid || existing.jid,
          lidJid: rc.lidJid || existing.lidJid,
          pnJid: rc.pnJid || existing.pnJid,
          is_group: Boolean(rc.is_group || existing.is_group),
          participants_count: rc.participants_count !== undefined ? rc.participants_count : existing.participants_count,
          referral: rc.referral || existing.referral || null,
          avatar: rc.avatar || existing.avatar,
          phone: rc.phone !== undefined ? rc.phone : existing.phone,
          name: existing.lead_id ? existing.name : (nameImproved ? rc.name : existing.name),
          last_message: rc.last_message || existing.last_message,
          last_message_time: rc.last_message_time || existing.last_message_time,
          last_timestamp: rc.last_timestamp || existing.last_timestamp,
          unread_count: alreadyRead ? 0 : Math.max(existing.unread_count || 0, rc.unread_count || 0),
          messages: mergedMessages.length > 0 ? mergedMessages : existingMsgs
        });
        updated = true;
      }
    });

    if (updated) {
      this.linkLeadsWithChats();
      this.renderAccountTabs();
      this.renderChatList();
      if (this.currentChatId) {
        const chat = window.crmStore.getWhatsAppChatById(this.currentChatId);
        if (chat) {
          this.renderMessages(chat, { fromPoll: true });
          this.renderLeadPanel(chat);
        }
      }
    }
  }

  // --- MULTI-ACCOUNT MANAGEMENT MODAL ---

  openAddAccountFlow() {
    const modalEl = document.getElementById('whatsappConnectModal');
    if (!modalEl) return;

    const addForm = document.getElementById('add-wa-account-form');
    if (addForm) addForm.classList.remove('d-none');

    this.renderAccountsManagerList();
    this.renderPairingBanner();
    this.renderPairingQRCodeArea();
    this.populateEvolutionFormForAccount(this.pairingAccountId);

    const modal = bootstrap.Modal.getOrCreateInstance(modalEl);
    modal.show();

    setTimeout(() => {
      const labelInput = document.getElementById('new-wa-account-label');
      if (labelInput) labelInput.focus();
    }, 300);
  }

  toggleAddAccountForm() {
    const addForm = document.getElementById('add-wa-account-form');
    if (!addForm) return;
    addForm.classList.toggle('d-none');
    if (!addForm.classList.contains('d-none')) {
      const labelInput = document.getElementById('new-wa-account-label');
      if (labelInput) labelInput.focus();
    }
  }

  handleCreateAccount(e) {
    if (e) e.preventDefault();
    if (!window.crmStore) return;

    const labelEl = document.getElementById('new-wa-account-label');
    const colorEl = document.getElementById('new-wa-account-color');
    const label = labelEl ? labelEl.value.trim() : '';
    const color = colorEl ? colorEl.value : '#1D4ED8';

    if (!label) return;

    const newAcc = window.crmStore.addWhatsAppAccount({ label, color });
    if (labelEl) labelEl.value = '';
    const addForm = document.getElementById('add-wa-account-form');
    if (addForm) addForm.classList.add('d-none');

    this.pairingAccountId = newAcc.id;
    this.selectAccountTab(newAcc.id);
    this.renderAccountsManagerList();
    this.renderPairingBanner();
    this.populateEvolutionFormForAccount(newAcc.id);

    // Inicia sessao no servidor Baileys (24h em nuvem ou local) se disponivel
    window.crmStore.updateWhatsAppAccount(newAcc.id, { status: 'connecting' });
    this.fetchApi('/api/whatsapp/connect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tenantId: this.getActiveTenantId(), accountId: newAcc.id, label: newAcc.label })
    }, newAcc).then(() => this.checkRealWhatsAppStatus());

    if (window.mqUI) {
      window.mqUI.toast(`Canal "${newAcc.label}" criado! Escaneie o QR Code ou configure a Evolution API.`, { type: 'success' });
    }
  }

  openConnectModal(accountId = null) {
    const modalEl = document.getElementById('whatsappConnectModal');
    if (!modalEl) return;

    if (accountId && accountId !== 'all') {
      this.pairingAccountId = accountId;
    } else if (this.activeAccountFilter && this.activeAccountFilter !== 'all') {
      this.pairingAccountId = this.activeAccountFilter;
    }

    const addForm = document.getElementById('add-wa-account-form');
    if (addForm) addForm.classList.add('d-none');

    this.renderAccountsManagerList();
    this.renderPairingBanner();
    this.populateEvolutionFormForAccount(this.pairingAccountId);
    this.renderPairingQRCodeArea();

    const modal = bootstrap.Modal.getOrCreateInstance(modalEl);
    modal.show();

    const acc = this.getAccountById(this.pairingAccountId);
    this.fetchApi('/api/whatsapp/connect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tenantId: this.getActiveTenantId(), accountId: this.pairingAccountId, label: acc?.label || '' })
    }, acc).then(() => this.checkRealWhatsAppStatus());
  }

  selectPairingAccount(accountId) {
    this.pairingAccountId = accountId;
    this.renderAccountsManagerList();
    this.renderPairingBanner();
    this.populateEvolutionFormForAccount(accountId);
    this.renderPairingQRCodeArea();

    const acc = this.getAccountById(accountId);
    if (acc && acc.status !== 'connected') {
      this.fetchApi('/api/whatsapp/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenantId: this.getActiveTenantId(), accountId, label: acc.label })
      }, acc).then(() => this.checkRealWhatsAppStatus());
    }
  }

  refreshPairingQRCode() {
    const acc = this.getAccountById(this.pairingAccountId);
    this.fetchApi('/api/whatsapp/connect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tenantId: this.getActiveTenantId(), accountId: this.pairingAccountId, label: acc?.label || '' })
    }, acc).then(() => this.checkRealWhatsAppStatus());
  }

  populateEvolutionFormForAccount(accountId) {
    const acc = this.getAccountById(accountId);
    if (!acc) return;
    const instEl = document.getElementById('evo-instance-name');
    const urlEl = document.getElementById('evo-server-url');
    const keyEl = document.getElementById('evo-api-key');
    if (instEl) instEl.value = acc.instance_name || '';
    if (urlEl) urlEl.value = acc.server_url || '';
    if (keyEl) keyEl.value = acc.api_key || '';
  }

  saveEvolutionApiSettings() {
    const instEl = document.getElementById('evo-instance-name');
    const urlEl = document.getElementById('evo-server-url');
    const keyEl = document.getElementById('evo-api-key');

    const instance_name = instEl ? instEl.value.trim() : '';
    const server_url = urlEl ? urlEl.value.trim() : '';
    const api_key = keyEl ? keyEl.value.trim() : '';

    if (window.crmStore) {
      window.crmStore.updateWhatsAppAccount(this.pairingAccountId, {
        ...(instance_name ? { instance_name } : {}),
        server_url,
        api_key
      });
    }

    this.checkEvolutionPairingStatus();
    if (window.mqUI) {
      window.mqUI.toast('Configurações do servidor salvas para este canal!', { type: 'success' });
    }
  }

  renderAccountsManagerList() {
    const listEl = document.getElementById('whatsapp-accounts-manager-list');
    if (!listEl) return;

    const allAccounts = window.crmStore ? window.crmStore.getWhatsAppAccounts({ includeHidden: true }) : this.getAccounts();
    const hiddenSet = new Set(window.crmStore && window.crmStore.getWhatsAppHiddenChannels ? window.crmStore.getWhatsAppHiddenChannels() : []);
    const visibleCount = allAccounts.filter(a => !hiddenSet.has(a.id)).length;
    const esc = window.mqSecurity ? window.mqSecurity.escapeHtml : (v => String(v ?? ''));
    const escAttr = window.mqSecurity ? window.mqSecurity.escapeAttr : esc;

    listEl.innerHTML = allAccounts.map(acc => {
      const isHidden = hiddenSet.has(acc.id);
      const isSelected = acc.id === this.pairingAccountId;
      const safeId = escAttr(acc.id);
      const safeColor = /^#[0-9a-fA-F]{6}$/.test(acc.color || '') ? acc.color : '#143E2B';
      const isConnected = acc.status === 'connected';
      const isPending = acc.status === 'qrcode' || acc.status === 'connecting';
      const statusLabel = isHidden
        ? 'Oculto'
        : isConnected
          ? (acc.phone_number || 'Conectado')
          : isPending
            ? 'Aguardando QR Code'
            : 'Desconectado';
      const statusClass = isHidden
        ? 'bg-light text-muted border'
        : isConnected
          ? 'bg-light-success text-success'
          : isPending
            ? 'bg-light-warning text-warning'
            : 'bg-light text-muted border';

      return `
        <div class="wa-account-card ${isSelected ? 'is-active' : ''} ${isHidden ? 'opacity-75' : ''}">
          <div class="d-flex align-items-center gap-2 min-w-0">
            <span class="rounded-circle flex-shrink-0" style="width: 12px; height: 12px; background-color: ${safeColor};" aria-hidden="true"></span>
            <div class="min-w-0">
              <div class="d-flex align-items-center gap-2 flex-wrap">
                <strong class="fs-3 text-dark text-truncate">${esc(acc.label)}</strong>
                <span class="badge ${statusClass}" style="font-size: 11px;">${esc(statusLabel)}</span>
              </div>
              <small class="text-muted text-truncate d-block">Instância: ${esc(acc.instance_name)}${acc.server_url ? ' • Evolution API' : ''}</small>
            </div>
          </div>
          <div class="d-flex align-items-center gap-1 flex-shrink-0">
            ${isHidden ? `
              <button type="button" class="btn btn-sm btn-outline-success px-2 py-1"
                      onclick="window.whatsAppManager.restoreChannel('${safeId}')" title="Restaurar este canal nas abas">
                <i class="ti ti-restore" aria-hidden="true"></i>
                <span class="d-none d-sm-inline">Restaurar</span>
              </button>
            ` : `
              <button type="button" class="btn btn-sm ${isSelected ? 'btn-primary' : 'btn-outline-primary'} px-2 py-1"
                      onclick="window.whatsAppManager.selectPairingAccount('${safeId}')" title="Selecionar este canal para parear ou configurar">
                <i class="ti ti-qrcode" aria-hidden="true"></i>
                <span class="d-none d-sm-inline">${isConnected ? 'Gerenciar' : 'Parear'}</span>
              </button>
              <button type="button" class="btn btn-sm btn-outline-secondary px-2 py-1"
                      onclick="window.whatsAppManager.renameAccountPrompt('${safeId}')" title="Renomear canal" aria-label="Renomear canal ${escAttr(acc.label)}">
                <i class="ti ti-pencil" aria-hidden="true"></i>
              </button>
              ${visibleCount > 1 ? `
                <button type="button" class="btn btn-sm btn-light-danger px-2 py-1"
                        onclick="window.whatsAppManager.deleteAccountPrompt('${safeId}')" title="${acc.id === 'default' ? 'Ocultar canal padrão' : 'Remover canal'}" aria-label="Remover canal ${escAttr(acc.label)}">
                  <i class="ti ti-trash" aria-hidden="true"></i>
                </button>
              ` : ''}
            `}
          </div>
        </div>
      `;
    }).join('');
  }

  restoreChannel(accountId) {
    if (!window.crmStore || !window.crmStore.restoreWhatsAppChannel) return;
    window.crmStore.restoreWhatsAppChannel(accountId);
    this.renderAccountsManagerList();
    this.renderAccountTabs();
    if (window.mqUI) window.mqUI.toast('Canal restaurado com sucesso!', { type: 'success' });
  }

  renderPairingBanner() {
    const acc = this.getAccountById(this.pairingAccountId);
    if (!acc) return;
    const labelEl = document.getElementById('pairing-account-label');
    const dotEl = document.getElementById('pairing-account-dot');
    const badgeEl = document.getElementById('pairing-account-badge');

    if (labelEl) labelEl.textContent = acc.label;
    if (dotEl) {
      dotEl.className = 'wa-status-dot ' + (acc.status === 'connected' ? 'wa-status-dot--online' : (acc.status === 'qrcode' || acc.status === 'connecting') ? 'wa-status-dot--pending' : 'wa-status-dot--offline');
    }
    if (badgeEl) {
      if (acc.status === 'connected') {
        badgeEl.className = 'badge bg-light-success text-success';
        badgeEl.textContent = `Conectado • ${acc.phone_number || ''}`;
      } else if (acc.status === 'qrcode' || acc.status === 'connecting') {
        badgeEl.className = 'badge bg-light-warning text-warning';
        badgeEl.textContent = 'Aguardando QR Code';
      } else {
        badgeEl.className = 'badge bg-light text-muted border';
        badgeEl.textContent = 'Desconectado';
      }
    }
  }

  renderPairingQRCodeArea() {
    const qrContainer = document.getElementById('qrcode-container');
    const qrStatusMsg = document.getElementById('qrcode-status-message');
    if (!qrContainer) return;

    const acc = this.getAccountById(this.pairingAccountId);
    if (!acc) return;

    const esc = window.mqSecurity ? window.mqSecurity.escapeHtml : (v => String(v ?? ''));
    const escAttr = window.mqSecurity ? window.mqSecurity.escapeAttr : esc;
    const safeUrl = window.mqSecurity ? window.mqSecurity.safeUrl : (u => u);
    const liveQr = this.liveQrByAccount[acc.id];

    if (acc.status === 'connected') {
      qrContainer.innerHTML = `
        <div class="text-center py-3">
          <div class="rounded-circle bg-light-success text-success d-inline-flex align-items-center justify-content-center mb-3" style="width: 68px; height: 68px;" aria-hidden="true">
            <i class="ti ti-check fs-9"></i>
          </div>
          <h6 class="fw-bold text-dark mb-1">${esc(acc.label)} pareado!</h6>
          <p class="text-muted small mb-2">Linha conectada: <strong>${esc(acc.phone_number || 'Online')}</strong></p>
          <div class="mt-3 d-flex justify-content-center gap-2">
            <button type="button" class="btn btn-outline-danger btn-sm" onclick="window.whatsAppManager.disconnectSession('${escAttr(acc.id)}')">
              <i class="ti ti-power me-1" aria-hidden="true"></i> Desconectar
            </button>
            <button type="button" class="btn btn-primary btn-sm" data-bs-dismiss="modal">
              <i class="ti ti-message-circle me-1" aria-hidden="true"></i> Ver Conversas
            </button>
          </div>
        </div>
      `;
      if (qrStatusMsg) {
        qrStatusMsg.innerHTML = `<span class="text-success fw-semibold"><i class="ti ti-circle-check me-1" aria-hidden="true"></i>Sessão ativa em tempo real</span>`;
      }
      return;
    }

    if (liveQr) {
      const safeQr = escAttr(safeUrl(liveQr, ''));
      qrContainer.innerHTML = `
        <div class="p-3 bg-white rounded border shadow-sm d-inline-block position-relative">
          <img src="${safeQr}" width="240" height="240" class="d-block rounded" alt="QR Code WhatsApp para ${escAttr(acc.label)}" style="image-rendering: crisp-edges;" />
        </div>
      `;
      if (qrStatusMsg) {
        qrStatusMsg.innerHTML = `
          <div class="text-success fw-bold fs-3 mb-1"><i class="ti ti-camera me-1" aria-hidden="true"></i>QR Code Pronto (${esc(acc.label)})</div>
          <span class="text-muted small">Abra o WhatsApp no celular e aponte a câmera agora.</span>
        `;
      }
      return;
    }

    if (this.serverAvailable || acc.server_url) {
      qrContainer.innerHTML = `
        <div class="p-4 text-center">
          <div class="spinner-border text-primary mb-3" role="status"></div>
          <p class="fw-semibold text-dark mb-1">Gerando QR Code para ${esc(acc.label)}...</p>
          <span class="text-muted small">Aguarde alguns segundos.</span>
        </div>
      `;
      if (qrStatusMsg) {
        qrStatusMsg.innerHTML = `<span class="text-muted">Iniciando instância ${esc(acc.instance_name)}...</span>`;
      }
    } else {
      qrContainer.innerHTML = `
        <div class="p-4 bg-light border rounded-3 text-center w-100">
          <i class="ti ti-server-off fs-8 text-muted d-block mb-2" aria-hidden="true"></i>
          <h6 class="fw-bold text-dark mb-1">Motor WhatsApp offline neste momento</h6>
          <p class="text-muted small mb-3">
            Para ficar online <strong>24h</strong>, conecte seu servidor na nuvem (<strong>Oracle Cloud / Evolution API</strong>) ou inicie localmente <code>node server/whatsapp-server.js</code>.
          </p>
          <button type="button" class="btn btn-sm btn-outline-primary" data-bs-toggle="collapse" data-bs-target="#evolutionApiConfigCollapse">
            <i class="ti ti-settings me-1" aria-hidden="true"></i> Configurar Servidor 24h / Evolution API
          </button>
        </div>
      `;
      if (qrStatusMsg) {
        qrStatusMsg.innerHTML = `<span class="text-muted">Configure o servidor 24h na nuvem ou inicie o serviço Baileys local.</span>`;
      }
    }
  }

  async renameAccountPrompt(accountId) {
    const acc = this.getAccountById(accountId);
    if (!acc) return;

    const nextLabel = window.mqUI
      ? await window.mqUI.prompt({
          title: 'Renomear Canal WhatsApp',
          label: 'Nome exibido na aba deste número (ex: Comercial, Suporte)',
          defaultValue: acc.label,
          confirmLabel: 'Salvar Nome',
          required: true
        })
      : null;

    if (nextLabel && nextLabel.trim()) {
      window.crmStore.updateWhatsAppAccount(accountId, { label: nextLabel.trim() });
      if (window.mqUI) window.mqUI.toast('Nome do canal atualizado!', { type: 'success' });
    }
  }

  async deleteAccountPrompt(accountId) {
    const acc = this.getAccountById(accountId);
    if (!acc) return;

    const confirmed = window.mqUI
      ? await window.mqUI.confirm({
          title: 'Remover Canal WhatsApp',
          message: `Deseja desconectar e remover o canal "${acc.label}" das abas?`,
          confirmLabel: 'Remover Canal',
          danger: true
        })
      : false;

    if (confirmed) {
      await this.fetchApi('/api/whatsapp/disconnect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenantId: this.getActiveTenantId(), accountId, remove: true })
      }, acc);
      delete this.liveQrByAccount[accountId];
      window.crmStore.removeWhatsAppAccount(accountId);
      if (window.mqUI) window.mqUI.toast(`Canal "${acc.label}" removido.`, { type: 'info' });
    }
  }

  renderQRCodeDisplay() {
    this.checkRealWhatsAppStatus();
  }

  async disconnectSession(accountId = null) {
    const targetId = accountId || this.pairingAccountId || 'default';
    const acc = this.getAccountById(targetId);

    const confirmed = window.mqUI
      ? await window.mqUI.confirm({
          title: 'Desconectar WhatsApp',
          message: `Deseja realmente desconectar o canal "${acc ? acc.label : targetId}"?`,
          confirmLabel: 'Desconectar',
          danger: true
        })
      : false;

    if (confirmed) {
      await this.fetchApi('/api/whatsapp/disconnect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenantId: this.getActiveTenantId(), accountId: targetId })
      }, acc);

      delete this.liveQrByAccount[targetId];
      window.crmStore.updateWhatsAppAccount(targetId, {
        status: 'disconnected',
        phone_number: '',
        qrcode: '',
        battery_level: 0
      });

      this.renderAccountsManagerList();
      this.renderPairingBanner();
      this.renderPairingQRCodeArea();
      if (window.mqUI) window.mqUI.toast('Sessão do WhatsApp desconectada.', { type: 'info' });
    }
  }

  // --- LEAD INTEGRATION & NEW CHAT WORKFLOWS ---

  linkLeadsWithChats() {
    if (!window.crmStore) return;
    const leads = window.crmStore.getLeads();
    const chats = window.crmStore.getWhatsAppChats();
    let updated = false;

    chats.forEach(chat => {
      if (!chat.lead_id && chat.phone) {
        const cleanChatPhone = chat.phone.replace(/\D/g, '').slice(-8);
        if (cleanChatPhone) {
          const matchedLead = leads.find(l => {
            const cleanLeadPhone = (l.phone || '').replace(/\D/g, '').slice(-8);
            return cleanLeadPhone && cleanLeadPhone === cleanChatPhone;
          });
          if (matchedLead) {
            chat.lead_id = matchedLead.id;
            chat.name = matchedLead.name || chat.name;
            chat.company = matchedLead.company || chat.company;
            window.crmStore.saveWhatsAppChat(chat);
            updated = true;
          }
        }
      }
    });

    if (updated) {
      this.renderChatList();
    }
  }

  openNewChatModal() {
    const modalEl = document.getElementById('newChatModal');
    if (!modalEl) return;

    const phoneInput = document.getElementById('new-chat-phone');
    if (phoneInput) phoneInput.value = '';
    const nameInput = document.getElementById('new-chat-name');
    if (nameInput) nameInput.value = '';
    const msgInput = document.getElementById('new-chat-msg');
    if (msgInput) msgInput.value = '';

    // Popula seletor de canal quando houver 2+ contas
    const accounts = this.getAccounts();
    const accWrapper = document.getElementById('new-chat-account-wrapper');
    const accSelect = document.getElementById('new-chat-account-select');
    if (accWrapper && accSelect) {
      if (accounts.length > 1) {
        accWrapper.classList.remove('d-none');
        const esc = window.mqSecurity ? window.mqSecurity.escapeHtml : (v => String(v ?? ''));
        const escAttr = window.mqSecurity ? window.mqSecurity.escapeAttr : esc;
        const preferred = this.activeAccountFilter !== 'all'
          ? this.activeAccountFilter
          : (accounts.find(a => a.status === 'connected')?.id || accounts[0].id);

        accSelect.innerHTML = accounts.map(a => `
          <option value="${escAttr(a.id)}" ${a.id === preferred ? 'selected' : ''}>
            ${esc(a.label)} ${a.phone_number ? `(${esc(a.phone_number)})` : a.status === 'connected' ? '(Online)' : '(Desconectado)'}
          </option>
        `).join('');
      } else {
        accWrapper.classList.add('d-none');
      }
    }

    const leads = window.crmStore ? window.crmStore.getLeads() : [];
    const countEl = document.getElementById('modal-leads-count');
    if (countEl) countEl.textContent = leads.length;

    this.renderModalCrmLeads();

    const modal = bootstrap.Modal.getOrCreateInstance(modalEl);
    modal.show();

    setTimeout(() => {
      if (phoneInput) phoneInput.focus();
    }, 350);
  }

  renderModalCrmLeads(filterQuery = '') {
    const container = document.getElementById('modal-leads-list');
    if (!container || !window.crmStore) return;

    let leads = window.crmStore.getLeads();
    if (filterQuery) {
      const q = filterQuery.toLowerCase();
      leads = leads.filter(l =>
        (l.name && l.name.toLowerCase().includes(q)) ||
        (l.phone && l.phone.includes(q)) ||
        (l.company && l.company.toLowerCase().includes(q)) ||
        (l.email && l.email.toLowerCase().includes(q))
      );
    }

    if (leads.length === 0) {
      container.innerHTML = `
        <div class="text-center py-4 text-muted">
          <i class="ti ti-users-off fs-7 text-secondary mb-2"></i>
          <p class="small mb-0">Nenhum Lead encontrado no CRM com estes termos.</p>
        </div>
      `;
      return;
    }

    const stages = window.crmStore.getStages();
    const esc = window.mqSecurity ? window.mqSecurity.escapeHtml : (v => String(v ?? ''));
    const escAttr = window.mqSecurity ? window.mqSecurity.escapeAttr : esc;
    const safeUrl = window.mqSecurity ? window.mqSecurity.safeUrl : (u => u);

    container.innerHTML = leads.map(lead => {
      const stage = stages.find(s => s.id === lead.stage_id) || { name: 'Novo Lead' };
      const hasPhone = !!lead.phone;
      const avatarSrc = escAttr(safeUrl(lead.avatar, '../assets/images/profile/user-1.jpg'));

      return `
        <div class="p-3 border-bottom d-flex align-items-center justify-content-between hover-bg-light">
          <div class="d-flex align-items-center gap-3">
            <img src="${avatarSrc}" alt="" width="42" height="42" class="rounded-circle object-fit-cover shadow-sm" onerror="this.src='../assets/images/profile/user-1.jpg'">
            <div>
              <div class="d-flex align-items-center gap-2">
                <h6 class="mb-0 fw-bold fs-3 text-dark">${esc(lead.name)}</h6>
                <span class="badge bg-light-primary text-primary" style="font-size: 10px;">${esc(stage.name)}</span>
              </div>
              <p class="mb-0 text-muted small">
                <i class="ti ti-building me-1" aria-hidden="true"></i>${esc(lead.company || 'Empresa não informada')} 
                ${hasPhone ? `<span class="mx-1">•</span> <i class="ti ti-phone me-1" aria-hidden="true"></i><strong>${esc(lead.phone)}</strong>` : '<span class="text-danger ms-2">• Sem telefone</span>'}
              </p>
            </div>
          </div>

          <div>
            ${hasPhone ? `
              <button type="button" class="btn btn-sm btn-primary d-flex align-items-center gap-1 px-3" 
                      onclick="window.whatsAppManager.startChatWithLead('${escAttr(lead.id)}')">
                <i class="ti ti-brand-whatsapp fs-4" aria-hidden="true"></i> Conversar
              </button>
            ` : `
              <button type="button" class="btn btn-sm btn-outline-secondary" disabled title="Lead sem telefone cadastrado">
                Sem telefone
              </button>
            `}
          </div>
        </div>
      `;
    }).join('');
  }

  filterModalLeads(query) {
    this.renderModalCrmLeads(query);
  }

  getSelectedModalAccountId() {
    const accounts = this.getAccounts();
    const accSelect = document.getElementById('new-chat-account-select');
    if (accSelect && accounts.length > 1 && accSelect.value) {
      return accSelect.value;
    }
    if (this.activeAccountFilter && this.activeAccountFilter !== 'all') {
      return this.activeAccountFilter;
    }
    return accounts[0] ? accounts[0].id : 'default';
  }

  startChatWithLead(leadId) {
    if (!window.crmStore) return;
    const leads = window.crmStore.getLeads();
    const lead = leads.find(l => l.id === leadId);
    if (!lead || !lead.phone) {
      if (window.mqUI) window.mqUI.toast('Este lead não possui um telefone cadastrado.', { type: 'warning' });
      return;
    }

    const accountId = this.getSelectedModalAccountId();
    this.startChatWithNumber(lead.phone, lead.name, '', false, lead.id, accountId);

    const modalEl = document.getElementById('newChatModal');
    if (modalEl) {
      const modal = bootstrap.Modal.getInstance(modalEl);
      if (modal) modal.hide();
    }
  }

  handleDirectNewChat(e) {
    if (e) e.preventDefault();
    const phoneInput = document.getElementById('new-chat-phone');
    const nameInput = document.getElementById('new-chat-name');
    const msgInput = document.getElementById('new-chat-msg');
    const createLeadInput = document.getElementById('new-chat-create-lead');

    const phone = phoneInput ? phoneInput.value.trim() : '';
    const name = nameInput ? nameInput.value.trim() : '';
    const msg = msgInput ? msgInput.value.trim() : '';
    const createLead = createLeadInput ? createLeadInput.checked : true;

    if (!phone) {
      if (window.mqUI) window.mqUI.toast('Por favor, informe o número do WhatsApp com DDD.', { type: 'warning' });
      return;
    }

    const accountId = this.getSelectedModalAccountId();
    this.startChatWithNumber(phone, name, msg, createLead, null, accountId);

    const modalEl = document.getElementById('newChatModal');
    if (modalEl) {
      const modal = bootstrap.Modal.getInstance(modalEl);
      if (modal) modal.hide();
    }
  }

  startChatWithNumber(rawPhone, name = '', initialMsg = '', createLead = true, leadId = null, accountId = null) {
    if (!window.crmStore) return;

    let cleanPhone = rawPhone.replace(/\D/g, '');
    if (!cleanPhone) return;

    if (cleanPhone.length === 10 || cleanPhone.length === 11) {
      cleanPhone = '55' + cleanPhone;
    }

    const accounts = this.getAccounts();
    const targetAccountId = accountId || (this.activeAccountFilter && this.activeAccountFilter !== 'all' ? this.activeAccountFilter : (accounts[0]?.id || 'default'));
    const chatId = targetAccountId === 'default' ? `chat-${cleanPhone}` : `chat-${targetAccountId}-${cleanPhone}`;

    // Verifica se ja existe chat para esse numero nessa conta
    const existingAccountChats = window.crmStore.getWhatsAppChats(targetAccountId);
    const last8 = cleanPhone.slice(-8);
    let chat = existingAccountChats.find(c =>
      c.id === chatId ||
      (last8 && (c.phone || '').replace(/\D/g, '').endsWith(last8))
    );

    if (!leadId) {
      const leads = window.crmStore.getLeads();
      const matchedLead = leads.find(l => (l.phone || '').replace(/\D/g, '').endsWith(last8));
      if (matchedLead) {
        leadId = matchedLead.id;
        if (!name) name = matchedLead.name;
      }
    }

    if (!leadId && createLead) {
      const newLead = window.crmStore.saveLead({
        name: name || `Lead WhatsApp (+${cleanPhone})`,
        phone: rawPhone,
        company: 'Contato WhatsApp',
        source: 'WhatsApp',
        score: 30,
        lifecycle_stage: 'lead'
      });
      if (newLead) leadId = newLead.id;
    }

    if (!chat) {
      chat = window.crmStore.saveWhatsAppChat({
        id: chatId,
        tenant_id: window.crmStore.getActiveTenantId(),
        account_id: targetAccountId,
        lead_id: leadId,
        name: name || `+${cleanPhone}`,
        phone: rawPhone.includes('(') ? rawPhone : `+${cleanPhone}`,
        avatar: '../assets/images/profile/user-1.jpg',
        unread_count: 0,
        last_message: initialMsg || 'Conversa iniciada',
        last_message_time: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
        messages: []
      });
    } else {
      if (leadId && !chat.lead_id) chat.lead_id = leadId;
      if (name && chat.name.includes('+')) chat.name = name;
      chat = window.crmStore.saveWhatsAppChat(chat);
    }

    // Se o usuário estava filtrando outra aba que nao contem este canal, muda para 'all' ou para o canal
    if (this.activeAccountFilter !== 'all' && this.activeAccountFilter !== targetAccountId) {
      this.selectAccountTab(accounts.length > 1 ? 'all' : targetAccountId);
    }

    this.renderAccountTabs();
    this.renderChatList();
    this.selectChat(chat.id);

    if (initialMsg && initialMsg.trim()) {
      window.crmStore.sendWhatsAppMessage(chat.id, initialMsg.trim());
      this.sendRealWhatsAppMessage(cleanPhone, initialMsg.trim(), targetAccountId, chat.jid || '');
    }
  }

  async sendRealWhatsAppMessage(phone, text, accountId = 'default', jid = '') {
    const cleanPhone = (phone || '').replace(/\D/g, '');
    const targetAccountId = accountId || 'default';
    const tenantId = this.getActiveTenantId();
    const acc = this.getAccountById(targetAccountId);
    const payload = JSON.stringify({
      tenantId,
      accountId: targetAccountId,
      phone: cleanPhone,
      jid: jid || undefined,
      text
    });

    const viaProxyOrLocal = await this.fetchApi('/api/whatsapp/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload
    }, acc);
    if (viaProxyOrLocal) return viaProxyOrLocal;

    if (acc && acc.server_url && acc.instance_name && cleanPhone) {
      try {
        const baseUrl = acc.server_url.replace(/\/+$/, '');
        const headers = { 'Content-Type': 'application/json' };
        if (acc.api_key) headers.apikey = acc.api_key;
        const res = await fetch(`${baseUrl}/message/sendText/${encodeURIComponent(acc.instance_name)}`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ number: cleanPhone, text })
        });
        if (res.ok) return await res.json();
      } catch (e) {
        console.warn('[WhatsApp Manager] Erro no envio via Evolution API:', e);
      }
    }

    return null;
  }

  // --- CHAT RENDERING ENGINE ---

  getFilteredChats() {
    if (!window.crmStore) return [];
    const filterAccount = this.activeAccountFilter === 'all' ? null : this.activeAccountFilter;
    let chats = window.crmStore.getWhatsAppChats(filterAccount);
    const allTenantLeads = window.crmStore.getLeads({ ignoreScope: true });
    const visibleLeads = window.crmStore.getLeads();
    const visibleLeadIds = new Set(visibleLeads.map(l => l.id));
    const canViewAll = window.crmStore.canAccess('view_all_leads');
    const readState = window.crmStore.getWhatsAppReadState ? window.crmStore.getWhatsAppReadState() : {};

    // Filtro defensivo: descarta contatos individuais vazios, MAS sempre preserva grupos (@g.us)
    chats = chats.filter(chat => {
      if (this.isGroupChat(chat)) return true;
      const hasMsgs = Array.isArray(chat.messages) && chat.messages.length > 0;
      const hasLast = Boolean(chat.last_message && String(chat.last_message).trim());
      return hasMsgs || hasLast;
    });

    const hasAnyGroups = chats.some(c => this.isGroupChat(c));
    const groupsBtn = document.getElementById('wa-filter-groups-btn');
    if (groupsBtn) {
      groupsBtn.classList.toggle('d-none', !hasAnyGroups);
    }

    chats.forEach(chat => {
      if (this.isGroupChat(chat)) return; // Nunca vincular grupos a leads
      if (!chat.lead_id && chat.phone) {
        const last8 = chat.phone.replace(/\D/g, '').slice(-8);
        if (last8) {
          const l = allTenantLeads.find(lead => (lead.phone || '').replace(/\D/g, '').endsWith(last8));
          if (l) {
            chat.lead_id = l.id;
            chat.name = l.name || chat.name;
            chat.company = l.company || chat.company;
          }
        }
      }
      const key = this.getChatReadKey(chat);
      if (readState[key] && Number(readState[key]) >= this.getChatSortTimestamp(chat)) {
        chat.unread_count = 0;
      }
    });

    if (!canViewAll) {
      chats = chats.filter(c => this.isGroupChat(c) || !c.lead_id || visibleLeadIds.has(c.lead_id));
    }

    if (this.currentFilter === 'unread') {
      chats = chats.filter(c => c.unread_count > 0);
    } else if (this.currentFilter === 'groups') {
      chats = chats.filter(c => this.isGroupChat(c));
    } else if (this.currentFilter === 'leads') {
      const chatPhoneSet = new Set(chats.filter(c => !this.isGroupChat(c)).map(c => (c.phone || '').replace(/\D/g, '').slice(-8)));
      const leadsWithoutChat = visibleLeads.filter(l => l.phone && !chatPhoneSet.has(l.phone.replace(/\D/g, '').slice(-8)));

      const virtualLeadChats = leadsWithoutChat.map(lead => ({
        id: `virtual-lead-${lead.id}`,
        is_virtual: true,
        account_id: filterAccount || 'default',
        lead_id: lead.id,
        name: lead.name,
        phone: lead.phone,
        company: lead.company,
        avatar: lead.avatar || '../assets/images/profile/user-1.jpg',
        last_message: 'Toque para iniciar atendimento no WhatsApp',
        last_message_time: 'Lead CRM',
        last_timestamp: 0,
        unread_count: 0
      }));

      chats = [...chats.filter(c => !this.isGroupChat(c) && !!c.lead_id), ...virtualLeadChats];
    }

    if (this.searchQuery) {
      chats = chats.filter(c =>
        (c.name && c.name.toLowerCase().includes(this.searchQuery)) ||
        (c.phone && c.phone.includes(this.searchQuery)) ||
        (c.last_message && c.last_message.toLowerCase().includes(this.searchQuery)) ||
        (c.company && c.company.toLowerCase().includes(this.searchQuery))
      );
    }

    chats.sort((a, b) => this.getChatSortTimestamp(b) - this.getChatSortTimestamp(a));
    return chats;
  }

  renderChatList() {
    const container = document.getElementById('whatsapp-chat-list');
    if (!container) return;

    const chats = this.getFilteredChats();
    const accounts = this.getAccounts();
    const showChannelChips = accounts.length > 1 && this.activeAccountFilter === 'all';
    const esc = window.mqSecurity ? window.mqSecurity.escapeHtml : (v => String(v ?? ''));
    const escAttr = window.mqSecurity ? window.mqSecurity.escapeAttr : esc;
    const safeUrl = window.mqSecurity ? window.mqSecurity.safeUrl : (u => u);

    const searchDigits = (this.searchQuery || '').replace(/\D/g, '');
    let directCallCard = '';
    if (searchDigits.length >= 8) {
      directCallCard = `
        <button type="button" class="w-100 text-start border-0 border-bottom p-3 bg-light-success hover-bg-light"
                onclick="window.whatsAppManager.startChatWithNumber('${escAttr(searchDigits)}', '', '', true)">
          <div class="d-flex align-items-center gap-2 text-success fw-bold fs-3">
            <i class="ti ti-message-plus fs-5" aria-hidden="true"></i>
            <span>Chamar no WhatsApp: ${esc(this.searchQuery)}</span>
          </div>
          <p class="text-muted small mb-0 mt-1">Toque para abrir a conversa e cadastrar no CRM</p>
        </button>
      `;
    }

    if (chats.length === 0 && !directCallCard) {
      const channelObj = this.activeAccountFilter !== 'all' ? this.getAccountById(this.activeAccountFilter) : null;
      container.innerHTML = `
        <div class="text-center py-5 px-3 text-muted">
          <i class="ti ti-messages-off fs-8 text-secondary mb-2 d-block" aria-hidden="true"></i>
          <p class="mb-1 fw-semibold text-dark fs-3">Nenhuma conversa ${channelObj ? `em ${esc(channelObj.label)}` : 'encontrada'}</p>
          <p class="small mb-3">Inicie um novo atendimento ou pareie este número no QR Code.</p>
          <button type="button" class="btn btn-sm btn-primary" onclick="window.whatsAppManager.openNewChatModal()">
            <i class="ti ti-plus me-1" aria-hidden="true"></i> Iniciar Nova Conversa
          </button>
        </div>
      `;
      return;
    }

    container.innerHTML = directCallCard + chats.map(chat => {
      const isSelected = chat.id === this.currentChatId;
      const isLead = !!chat.lead_id;
      const isVirtual = !!chat.is_virtual;
      const chatAcc = accounts.find(a => a.id === (chat.account_id || 'default'));
      const safeAccColor = chatAcc && /^#[0-9a-fA-F]{6}$/.test(chatAcc.color || '') ? chatAcc.color : '#16a34a';

      const unreadCount = Number(chat.unread_count) || 0;
      const unreadBadge = unreadCount > 0
        ? `<span class="badge bg-primary rounded-pill flex-shrink-0 ms-2" style="font-size: 10px; min-width: 20px; padding: 3px 6px;">${unreadCount > 99 ? '99+' : unreadCount}</span>`
        : '';

      const isGrp = this.isGroupChat(chat);
      const clickHandler = isVirtual
        ? `window.whatsAppManager.startChatWithLead('${escAttr(chat.lead_id)}')`
        : `window.whatsAppManager.selectChat('${escAttr(chat.id)}')`;

      const avatarSrc = escAttr(safeUrl(chat.avatar, '../assets/images/profile/user-1.jpg'));
      const previewText = chat.last_message || (isGrp ? `Grupo${chat.participants_count ? ` • ${chat.participants_count} participantes` : ''}` : 'Nenhuma mensagem');
      const displayTime = this.formatLocalTime(this.getChatSortTimestamp(chat), chat.last_message_time || '');
      const dotTitle = showChannelChips && chatAcc ? `Canal: ${chatAcc.label}` : '';
      const miniBadge = isGrp
        ? `<i class="ti ti-users text-info flex-shrink-0" style="font-size: 12px;" title="Grupo" aria-hidden="true"></i>`
        : isLead
          ? `<i class="ti ti-circle-check-filled text-primary flex-shrink-0" style="font-size: 12px;" title="Lead vinculado no CRM" aria-hidden="true"></i>`
          : '';

      return `
        <button type="button" class="wa-chat-item ${isSelected ? 'is-selected' : ''}" onclick="${clickHandler}" ${dotTitle ? `title="${escAttr(dotTitle)}"` : ''}>
          <div class="wa-chat-item-row">
            <div class="position-relative flex-shrink-0">
              <img src="${avatarSrc}" width="42" height="42" class="rounded-circle object-fit-cover" alt="" referrerpolicy="no-referrer" onerror="this.src='../assets/images/profile/user-1.jpg'">
              ${showChannelChips && chatAcc ? `<span class="position-absolute bottom-0 end-0 rounded-circle border border-2 border-white" style="width: 11px; height: 11px; background-color: ${safeAccColor};" aria-hidden="true"></span>` : ''}
            </div>
            <div class="wa-chat-item-body">
              <div class="d-flex align-items-center justify-content-between gap-2 mb-1">
                <div class="d-flex align-items-center gap-1 min-w-0">
                  <h6 class="mb-0 ${unreadCount > 0 ? 'fw-bold' : 'fw-semibold'} text-truncate fs-3 text-dark">${esc(chat.name)}</h6>
                  ${miniBadge}
                </div>
                <span class="${unreadCount > 0 ? 'text-primary fw-semibold' : 'text-muted'} flex-shrink-0" style="font-size: 11px;">${esc(displayTime)}</span>
              </div>
              <div class="d-flex align-items-center justify-content-between gap-1">
                <p class="mb-0 ${unreadCount > 0 ? 'text-dark fw-medium' : 'text-muted'} fs-2 wa-chat-item-preview">
                  ${esc(previewText)}
                </p>
                ${unreadBadge}
              </div>
            </div>
          </div>
        </button>
      `;
    }).join('');
  }

  selectChat(chatId) {
    this.currentChatId = chatId;
    const chat = window.crmStore.getWhatsAppChatById(chatId);
    if (!chat) return;

    const shell = document.getElementById('whatsapp-shell');
    if (shell) shell.classList.add('mobile-chat-open');

    const readKey = this.getChatReadKey(chat);
    const readTs = Math.max(this.getChatSortTimestamp(chat), Date.now());
    if (window.crmStore.markWhatsAppChatRead) {
      window.crmStore.markWhatsAppChatRead(readKey, readTs);
    }

    if (chat.unread_count > 0) {
      const targetAcc = this.getAccountById(chat.account_id || 'default');
      chat.unread_count = 0;
      window.crmStore.saveWhatsAppChat(chat);
      this.renderAccountTabs();
      if (chat.jid) {
        this.fetchApi('/api/whatsapp/read', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tenantId: this.getActiveTenantId(),
            accountId: chat.account_id || 'default',
            jid: chat.jid
          })
        }, targetAcc).catch(() => {});
      }
    }

    this.renderChatList();
    this.renderChatHeader(chat);
    this.renderMessages(chat);
    this.renderLeadPanel(chat);
    this.updateComposerIndicator(chat);

    const input = document.getElementById('chat-message-input');
    if (input && window.innerWidth >= 768) input.focus();
  }

  closeMobileChat() {
    const shell = document.getElementById('whatsapp-shell');
    if (shell) shell.classList.remove('mobile-chat-open');
  }

  updateComposerIndicator(chat) {
    const input = document.getElementById('chat-message-input');
    const indicator = document.getElementById('wa-composer-channel-indicator');
    if (indicator) {
      indicator.classList.add('d-none');
      indicator.classList.remove('d-flex');
    }
    if (!input) return;
    const accounts = this.getAccounts();
    if (!chat || accounts.length <= 1) {
      input.placeholder = 'Digite uma mensagem (Enter envia, Shift+Enter quebra linha)...';
      return;
    }
    const acc = this.getAccountById(chat.account_id || 'default');
    input.placeholder = `Responder via ${acc ? acc.label : 'WhatsApp'} (Enter envia)...`;
  }

  renderEmptyThreadState() {
    const headerEl = document.getElementById('chat-active-header');
    const msgContainer = document.getElementById('chat-messages-container');
    const panel = document.getElementById('chat-lead-panel');
    const indicator = document.getElementById('wa-composer-channel-indicator');

    if (indicator) {
      indicator.classList.add('d-none');
      indicator.classList.remove('d-flex');
    }

    if (headerEl) {
      headerEl.innerHTML = `
        <div class="d-flex align-items-center justify-content-between w-100 p-3 border-bottom bg-white">
          <span class="fw-semibold text-muted fs-2">Selecione uma conversa ao lado ou inicie um novo atendimento</span>
        </div>
      `;
    }

    if (msgContainer) {
      msgContainer.innerHTML = `
        <div class="text-center py-5 text-muted my-auto">
          <div class="bg-white rounded-circle p-3 d-inline-flex mb-3 shadow-sm border" aria-hidden="true">
            <i class="ti ti-brand-whatsapp text-success fs-8"></i>
          </div>
          <h6 class="fw-bold text-dark">Central de Atendimento WhatsApp</h6>
          <p class="small text-muted mb-3">Escolha um contato na lista ao lado ou clique em "Novo" para enviar uma mensagem.</p>
          <button type="button" class="btn btn-sm btn-primary" onclick="window.whatsAppManager.openNewChatModal()">
            <i class="ti ti-message-plus me-1" aria-hidden="true"></i> Iniciar Conversa
          </button>
        </div>
      `;
    }

    if (panel) {
      panel.innerHTML = `
        <div class="p-4 text-center text-muted">
          <i class="ti ti-id fs-8 d-block mb-2 opacity-50" aria-hidden="true"></i>
          <p class="small mb-0">Os detalhes do Lead no CRM aparecem aqui ao selecionar uma conversa.</p>
        </div>
      `;
    }
  }

  renderChatHeader(chat) {
    const headerEl = document.getElementById('chat-active-header');
    if (!headerEl) return;

    const accounts = this.getAccounts();
    const chatAcc = accounts.find(a => a.id === (chat.account_id || 'default'));
    const isLead = !!chat.lead_id;
    const esc = window.mqSecurity ? window.mqSecurity.escapeHtml : (v => String(v ?? ''));
    const escAttr = window.mqSecurity ? window.mqSecurity.escapeAttr : esc;
    const safeUrl = window.mqSecurity ? window.mqSecurity.safeUrl : (u => u);
    const avatarSrc = escAttr(safeUrl(chat.avatar, '../assets/images/profile/user-1.jpg'));
    const cleanWaDigits = (chat.phone || '').replace(/\D/g, '');
    const safeAccColor = chatAcc && /^#[0-9a-fA-F]{6}$/.test(chatAcc.color || '') ? chatAcc.color : '#143E2B';

    headerEl.innerHTML = `
      <div class="d-flex align-items-center justify-content-between w-100 px-3 py-2 border-bottom bg-white" style="min-height: 60px;">
        <div class="d-flex align-items-center gap-2 gap-md-3 min-w-0">
          <button type="button" class="btn btn-sm btn-light d-md-none flex-shrink-0" onclick="window.whatsAppManager.closeMobileChat()" aria-label="Voltar para a lista de conversas">
            <i class="ti ti-arrow-left fs-5" aria-hidden="true"></i>
          </button>
          <img src="${avatarSrc}" alt="" width="38" height="38" class="rounded-circle object-fit-cover flex-shrink-0" referrerpolicy="no-referrer" onerror="this.src='../assets/images/profile/user-1.jpg'">
          <div class="min-w-0">
            <div class="d-flex align-items-center gap-2">
              <h6 class="mb-0 fw-bold fs-3 text-dark text-truncate">${esc(chat.name)}</h6>
              ${isLead ? '<i class="ti ti-circle-check-filled text-primary flex-shrink-0" style="font-size: 14px;" title="Lead sincronizado no CRM"></i>' : ''}
            </div>
            <p class="mb-0 text-muted text-truncate" style="font-size: 12px;">
              ${esc(chat.phone || (this.isGroupChat(chat) ? `Grupo • ${chat.participants_count || 0} participantes` : 'WhatsApp (LID)'))}${accounts.length > 1 && chatAcc ? ` · <span style="color:${safeAccColor}; font-weight: 600;">${esc(chatAcc.label)}</span>` : ''}
            </p>
          </div>
        </div>

        <div class="d-flex align-items-center gap-1 flex-shrink-0">
          ${!this.isGroupChat(chat) && cleanWaDigits ? `
            <a class="btn btn-sm btn-light text-secondary d-none d-md-inline-flex align-items-center justify-content-center"
               style="width: 34px; height: 34px; border-radius: 8px;"
               title="Abrir no WhatsApp Web"
               aria-label="Abrir no WhatsApp Web"
               href="https://wa.me/${encodeURIComponent(cleanWaDigits)}"
               target="_blank"
               rel="noopener noreferrer">
              <i class="ti ti-external-link fs-5" aria-hidden="true"></i>
            </a>
          ` : ''}
          
          <button type="button" class="btn btn-sm btn-light-primary text-primary d-inline-flex align-items-center justify-content-center gap-1 px-2"
                  style="height: 34px; border-radius: 8px;"
                  title="${this.isGroupChat(chat) ? 'Ver integrantes do grupo' : (isLead ? 'Abrir ficha do Lead' : 'Cadastrar como Lead no CRM')}"
                  aria-label="${this.isGroupChat(chat) ? 'Ver integrantes' : (isLead ? 'Ver Lead' : 'Cadastrar Lead')}"
                  onclick="window.whatsAppManager.toggleLeadDrawer()">
            <i class="ti ${this.isGroupChat(chat) ? 'ti-users' : (isLead ? 'ti-id' : 'ti-user-plus')} fs-5" aria-hidden="true"></i>
            <span class="d-none d-lg-inline" style="font-size: 12px; font-weight: 600;">${this.isGroupChat(chat) ? 'Grupo' : (isLead ? 'Lead' : 'Criar Lead')}</span>
          </button>

          <button type="button" class="btn btn-sm btn-light text-secondary d-none d-md-inline-flex align-items-center justify-content-center"
                  style="width: 34px; height: 34px; border-radius: 8px;"
                  onclick="window.whatsAppManager.closeActiveChat()" title="Fechar conversa (Esc)" aria-label="Fechar conversa">
            <i class="ti ti-x fs-5" aria-hidden="true"></i>
          </button>
        </div>
      </div>
    `;
  }

  async fetchMediaBlobUrl(chat, msg, { download = false } = {}) {
    if (!chat || !msg || !msg.id) return null;
    const accId = chat.account_id || 'default';
    const cacheKey = `${accId}::${msg.id}::${download ? 'dl' : 'view'}`;
    if (this.mediaBlobCache.has(cacheKey)) {
      return this.mediaBlobCache.get(cacheKey);
    }

    const candidates = Array.from(new Set([chat.jid, chat.lidJid, chat.pnJid].filter(Boolean)));
    const tenantId = this.getActiveTenantId();
    const acc = this.getAccountById(accId);

    for (const candidateJid of candidates) {
      const qs = `tenantId=${encodeURIComponent(tenantId)}&accountId=${encodeURIComponent(accId)}&messageId=${encodeURIComponent(msg.id)}&jid=${encodeURIComponent(candidateJid)}${download ? '&download=1' : ''}`;
      const bases = acc && acc.server_url ? [acc.server_url.replace(/\/+$/, ''), ...this.serverUrls] : this.serverUrls;

      for (const base of bases) {
        try {
          const url = base ? `${base}/api/whatsapp/media?${qs}` : `/api/whatsapp/media?${qs}`;
          const headers = { 'x-tenant-id': tenantId };
          if (acc && acc.server_url && base === acc.server_url.replace(/\/+$/, '') && acc.api_key) {
            headers.apikey = acc.api_key;
          }
          const res = await fetch(url, { headers });
          if (res.ok) {
            const blob = await res.blob();
            const objUrl = URL.createObjectURL(blob);
            this.mediaBlobCache.set(cacheKey, objUrl);
            return objUrl;
          }
          if (res.status === 404) break; // tenta próximo JID candidato
        } catch (_) {}
      }
    }
    return null;
  }

  hydrateMediaNodes(chat) {
    const container = document.getElementById('chat-messages-container');
    if (!container || !chat) return;
    const msgs = chat.messages || [];
    container.querySelectorAll('[data-media-msg-id]').forEach(el => {
      const msgId = el.getAttribute('data-media-msg-id');
      const loadKey = `${chat.id}::${msgId}`;
      if (this.mediaLoadingKeys.has(loadKey) || el.dataset.loaded === 'true') return;
      const msg = msgs.find(m => m.id === msgId);
      if (!msg) return;
      this.mediaLoadingKeys.add(loadKey);

      this.fetchMediaBlobUrl(chat, msg).then(objUrl => {
        this.mediaLoadingKeys.delete(loadKey);
        if (!objUrl) return;
        const target = container.querySelector(`[data-media-msg-id="${CSS.escape(msgId)}"]`);
        if (!target) return;
        target.dataset.loaded = 'true';
        if (target.tagName === 'IMG') {
          target.src = objUrl;
          target.classList.remove('opacity-50');
          target.onclick = () => this.openMediaLightbox(objUrl, msg.caption || msg.fileName || '');
        } else if (target.tagName === 'AUDIO' || target.tagName === 'VIDEO') {
          target.src = objUrl;
        } else if (target.tagName === 'A') {
          target.href = objUrl;
          target.download = msg.fileName || 'documento';
        }
      });
    });
  }

  renderMessages(chat, { fromPoll = false } = {}) {
    const container = document.getElementById('chat-messages-container');
    if (!container) return;

    const messages = chat.messages || [];
    const lastId = messages.length > 0 ? messages[messages.length - 1].id : null;

    // Protege player de áudio/vídeo contra interrupção do polling
    if (fromPoll && this._lastRenderedChatId === chat.id) {
      const activeMedia = [...container.querySelectorAll('audio, video')].some(m => !m.paused && !m.ended);
      if (activeMedia && messages.length === this._lastRenderedMsgCount && lastId === this._lastRenderedMsgId) {
        return;
      }
    }

    this._lastRenderedChatId = chat.id;
    this._lastRenderedMsgCount = messages.length;
    this._lastRenderedMsgId = lastId;

    const esc = window.mqSecurity ? window.mqSecurity.escapeHtml : (v => String(v ?? ''));
    const escAttr = window.mqSecurity ? window.mqSecurity.escapeAttr : esc;

    if (messages.length === 0) {
      const isGrp = this.isGroupChat(chat);
      container.innerHTML = `
        <div class="text-center py-5 text-muted my-auto">
          <div class="bg-white rounded-circle p-3 d-inline-flex mb-3 shadow-sm border" aria-hidden="true">
            <i class="ti ${isGrp ? 'ti-users' : 'ti-message-dots'} text-primary fs-8"></i>
          </div>
          <h6>Nenhuma mensagem nesta conversa ainda</h6>
          <p class="small text-muted mb-0">${isGrp ? 'As próximas mensagens do grupo aparecerão aqui em tempo real.' : 'Envie uma mensagem abaixo para iniciar o atendimento.'}</p>
        </div>
      `;
      return;
    }

    // Agrupa reações estilo WhatsApp na bolha anterior
    const items = [];
    const reactionRegex = /^Reagiu com\s+(.+)$/i;
    messages.forEach(msg => {
      const match = typeof msg.text === 'string' ? msg.text.trim().match(reactionRegex) : null;
      if (match && match[1] && match[1].trim().length <= 16) {
        const emoji = match[1].trim();
        const prevItem = [...items].reverse().find(it => it.type === 'message');
        const info = { emoji, author: msg.sender_name || (msg.from_me ? 'Você' : 'Contato'), time: this.formatLocalTime(msg.timestamp, msg.time) };
        if (prevItem) {
          prevItem.reactions.push(info);
        } else {
          items.push({ type: 'standalone_reaction', info });
        }
      } else {
        items.push({ type: 'message', msg, reactions: [] });
      }
    });

    const isGroup = this.isGroupChat(chat);
    let html = '';
    let lastDayLabel = '';

    items.forEach(item => {
      if (item.type === 'standalone_reaction') {
        html += `
          <div class="d-flex mb-2 justify-content-start">
            <span class="wa-reaction-standalone" title="${escAttr(`${item.info.author} • ${item.info.time}`)}">
              <span>${esc(item.info.emoji)}</span>
              <small class="text-muted">${esc(item.info.author)}</small>
            </span>
          </div>
        `;
        return;
      }

      const msg = item.msg;
      const dayLabel = this.getDaySeparatorLabel(msg.timestamp);
      if (dayLabel && dayLabel !== lastDayLabel) {
        lastDayLabel = dayLabel;
        html += `<div class="wa-day-separator"><span>${esc(dayLabel)}</span></div>`;
      }

      const isMe = msg.from_me;
      const displayTime = this.formatClockOnly(msg.timestamp, msg.time || '');
      const statusTitle = msg.status === 'failed' ? 'Falha no envio' : 'Entregue e Lida';
      const checkIcon = isMe
        ? (msg.status === 'failed'
          ? `<i class="ti ti-alert-circle text-danger ms-1" title="${statusTitle}" aria-label="${statusTitle}"></i>`
          : `<i class="ti ti-checks wa-bubble-out-check ms-1" title="${statusTitle}" aria-label="Entregue"></i>`)
        : '';

      let mediaHtml = '';
      if (msg.hasMedia && msg.id) {
        const safeId = escAttr(msg.id);
        const cachedUrl = this.mediaBlobCache.get(`${chat.account_id || 'default'}::${msg.id}::view`) || '';
        if (msg.mediaType === 'image') {
          mediaHtml = `<img class="wa-media-img ${cachedUrl ? '' : 'opacity-50'}" data-media-msg-id="${safeId}" ${cachedUrl ? `data-loaded="true" src="${escAttr(cachedUrl)}"` : 'src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"'} alt="${escAttr(msg.caption || 'Imagem')}" />`;
        } else if (msg.mediaType === 'sticker') {
          mediaHtml = `<img class="wa-media-sticker ${cachedUrl ? '' : 'opacity-50'}" data-media-msg-id="${safeId}" ${cachedUrl ? `data-loaded="true" src="${escAttr(cachedUrl)}"` : 'src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"'} alt="Figurinha" />`;
        } else if (msg.mediaType === 'audio') {
          mediaHtml = `<audio class="wa-media-audio" controls preload="metadata" data-media-msg-id="${safeId}" ${cachedUrl ? `data-loaded="true" src="${escAttr(cachedUrl)}"` : ''}></audio>`;
        } else if (msg.mediaType === 'video') {
          mediaHtml = `<video class="wa-media-video" controls preload="metadata" data-media-msg-id="${safeId}" ${cachedUrl ? `data-loaded="true" src="${escAttr(cachedUrl)}"` : ''}></video>`;
        } else if (msg.mediaType === 'document') {
          mediaHtml = `<a class="wa-media-doc" data-media-msg-id="${safeId}" ${cachedUrl ? `data-loaded="true" href="${escAttr(cachedUrl)}" download="${escAttr(msg.fileName || 'documento')}"` : 'href="#"'}><i class="ti ti-file-download fs-5" aria-hidden="true"></i><span class="text-truncate">${esc(msg.fileName || 'Baixar documento')}</span></a>`;
        }
      }

      let reactionsHtml = '';
      if (item.reactions.length > 0) {
        const grouped = new Map();
        item.reactions.forEach(r => {
          const prev = grouped.get(r.emoji) || { count: 0, tips: [] };
          prev.count += 1;
          prev.tips.push(`${r.author} (${r.time})`);
          grouped.set(r.emoji, prev);
        });
        reactionsHtml = `
          <div class="wa-reactions-row ${isMe ? 'justify-content-end' : 'justify-content-start'}">
            ${Array.from(grouped.entries()).map(([emoji, g]) => `
              <span class="wa-reaction-pill" title="${escAttr(g.tips.join(' • '))}">
                <span>${esc(emoji)}</span>
                ${g.count > 1 ? `<span class="text-muted fw-semibold" style="font-size:10px;">${g.count}</span>` : ''}
              </span>
            `).join('')}
          </div>
        `;
      }

      const bodyText = msg.hasMedia ? (msg.caption || '') : (msg.text || '');

      html += `
        <div class="d-flex mb-1 ${isMe ? 'justify-content-end' : 'justify-content-start'}">
          <div class="wa-bubble-wrap">
            <div class="message-bubble py-2 px-3 ${isMe ? 'wa-bubble-out' : 'wa-bubble-in'}" style="word-break: break-word;">
              ${isGroup && !isMe && msg.sender_name ? `<div class="fw-semibold mb-1 text-primary" style="font-size: 11px;">${esc(msg.sender_name)}</div>` : ''}
              ${mediaHtml}
              ${bodyText ? `<div class="fs-2" style="line-height: 1.42; white-space: pre-wrap;">${esc(bodyText)}</div>` : ''}
              <div class="text-end d-flex align-items-center justify-content-end mt-1 ${isMe ? 'wa-bubble-out-meta' : 'wa-bubble-in-meta'}">
                <span>${esc(displayTime)}</span>
                ${checkIcon}
              </div>
            </div>
            ${reactionsHtml}
          </div>
        </div>
      `;
    });

    container.innerHTML = html;
    this.hydrateMediaNodes(chat);
    if (!fromPoll) {
      this.scrollToBottom();
    }
  }

  scrollToBottom() {
    const container = document.getElementById('chat-messages-container');
    if (container) {
      setTimeout(() => {
        container.scrollTop = container.scrollHeight;
      }, 50);
    }
  }

  handleSendMessage() {
    const input = document.getElementById('chat-message-input');
    if (!input || !input.value.trim() || !this.currentChatId) return;

    const text = input.value.trim();
    input.value = '';

    const chat = window.crmStore.getWhatsAppChatById(this.currentChatId);
    window.crmStore.sendWhatsAppMessage(this.currentChatId, text);

    if (window.crmStore.markWhatsAppChatRead && chat) {
      window.crmStore.markWhatsAppChatRead(this.getChatReadKey(chat), Date.now());
    }

    if (chat && (chat.phone || chat.jid)) {
      this.sendRealWhatsAppMessage(chat.phone || '', text, chat.account_id || 'default', chat.jid || '').then(res => {
        const c = window.crmStore.getWhatsAppChatById(this.currentChatId);
        if (res && res.success) {
          if (c && c.messages && c.messages.length > 0) {
            c.messages[c.messages.length - 1].status = 'delivered';
            if (res.messageId) c.messages[c.messages.length - 1].id = res.messageId;
            window.crmStore.saveWhatsAppChat(c);
            this.renderMessages(c);
          }
        } else {
          if (c && c.messages && c.messages.length > 0) {
            c.messages[c.messages.length - 1].status = 'failed';
            window.crmStore.saveWhatsAppChat(c);
            this.renderMessages(c);
          }
          if (window.mqUI) {
            window.mqUI.toast('Não foi possível enviar a mensagem pelo WhatsApp. Verifique se o canal está conectado.', { type: 'danger' });
          }
        }
      });
    }

    if (this.currentChatId === 'chat-demo-3') {
      setTimeout(() => {
        const answers = [
          'Legal! Qual seria o valor mensal desse plano para 5 vendedores?',
          'Obrigado pelo retorno rápido! Vocês oferecem treinamento inicial?',
          'Perfeito, vou compartilhar com os sócios da empresa e te confirmo hoje!'
        ];
        const randomAnswer = answers[Math.floor(Math.random() * answers.length)];
        window.crmStore.receiveWhatsAppMessage('chat-demo-3', randomAnswer, 'Lucas Mendes', 'default');
      }, 2500);
    }
  }

  renderMetaAdReferralCard(chat) {
    const ref = chat && chat.referral;
    if (!ref || (!ref.ctwaClid && !ref.metaAdId && !ref.metaHeadline && !ref.sourceUrl)) return '';
    const esc = window.mqSecurity ? window.mqSecurity.escapeHtml : (v => String(v ?? ''));
    const escAttr = window.mqSecurity ? window.mqSecurity.escapeAttr : esc;
    const safeUrl = window.mqSecurity ? window.mqSecurity.safeUrl : (u => u);
    const link = ref.sourceUrl ? safeUrl(ref.sourceUrl, '') : '';

    return `
      <div class="wa-meta-ad-card mb-3">
        <div class="d-flex align-items-center justify-content-between gap-2 mb-1">
          <span class="fw-bold text-primary small d-inline-flex align-items-center gap-1">
            <i class="ti ti-speakerphone" aria-hidden="true"></i> Anúncio Meta Ads
          </span>
          ${ref.ctwaClid ? `<span class="badge bg-primary text-white" style="font-size: 10px;" title="${escAttr(ref.ctwaClid)}">ctwa_clid</span>` : ''}
        </div>
        ${ref.metaHeadline ? `<div class="fw-semibold text-dark small mb-1">${esc(ref.metaHeadline)}</div>` : ''}
        ${ref.metaAdId ? `<div class="text-muted" style="font-size: 11px;">Ad ID: <code>${esc(ref.metaAdId)}</code></div>` : ''}
        ${link ? `<a href="${escAttr(link)}" target="_blank" rel="noopener noreferrer" class="small d-inline-flex align-items-center gap-1 mt-1"><i class="ti ti-external-link" aria-hidden="true"></i>Ver anúncio</a>` : ''}
      </div>
    `;
  }

  async loadGroupParticipantsPanel(chat) {
    if (!chat || !this.isGroupChat(chat)) return;
    const cacheKey = `${chat.account_id || 'default'}::${chat.jid}`;
    const cached = this.groupDetailCache.get(cacheKey);
    if (cached && Date.now() <= cached.expiresAt) return;

    const acc = this.getAccountById(chat.account_id || 'default');
    const detail = await this.fetchApi(`/api/whatsapp/group?accountId=${encodeURIComponent(chat.account_id || 'default')}&jid=${encodeURIComponent(chat.jid)}`, {}, acc);
    if (detail && Array.isArray(detail.participants)) {
      this.groupDetailCache.set(cacheKey, { data: detail, expiresAt: Date.now() + 5 * 60 * 1000 });
      if (this.currentChatId === chat.id) {
        this.renderLeadPanel(chat);
      }
    }
  }

  renderLeadPanel(chat) {
    const panel = document.getElementById('chat-lead-panel');
    if (!panel) return;

    const accounts = this.getAccounts();
    const chatAcc = accounts.find(a => a.id === (chat.account_id || 'default'));
    const leads = window.crmStore.getLeads();
    const lead = chat.lead_id ? leads.find(l => l.id === chat.lead_id) : null;
    const esc = window.mqSecurity ? window.mqSecurity.escapeHtml : (v => String(v ?? ''));
    const escAttr = window.mqSecurity ? window.mqSecurity.escapeAttr : esc;
    const safeUrl = window.mqSecurity ? window.mqSecurity.safeUrl : (u => u);
    const metaAdCard = this.renderMetaAdReferralCard(chat);

    if (this.isGroupChat(chat)) {
      const cacheKey = `${chat.account_id || 'default'}::${chat.jid}`;
      const cached = this.groupDetailCache.get(cacheKey);
      const detail = cached && Date.now() <= cached.expiresAt ? cached.data : null;
      if (!detail) {
        this.loadGroupParticipantsPanel(chat);
      }
      const allLeads = window.crmStore.getLeads({ ignoreScope: true });
      const participants = detail ? detail.participants : [];

      panel.innerHTML = `
        <div class="p-3 border-bottom bg-light d-flex align-items-center justify-content-between gap-2">
          <h6 class="mb-0 fw-bold fs-3 text-dark">
            <i class="ti ti-users me-1 text-primary" aria-hidden="true"></i> Grupo
          </h6>
          <div class="d-flex align-items-center gap-2">
            <span class="badge bg-light-info text-info">${detail ? detail.participantsCount : (chat.participants_count || 0)} membros</span>
            <button type="button" class="btn btn-sm btn-light p-1 lh-1" onclick="window.whatsAppManager.toggleLeadDrawer()" aria-label="Fechar painel">
              <i class="ti ti-x fs-4" aria-hidden="true"></i>
            </button>
          </div>
        </div>
        <div class="p-3 overflow-auto" style="max-height: calc(100dvh - 220px);">
          <h6 class="fw-bold text-dark mb-1">${esc(detail?.subject || chat.name)}</h6>
          ${detail?.description ? `<p class="text-muted small mb-3">${esc(detail.description)}</p>` : '<p class="text-muted small mb-3">Integrantes sincronizados deste grupo.</p>'}
          ${!detail ? `<div class="text-center py-3 text-muted small"><div class="spinner-border spinner-border-sm text-primary me-1" role="status"></div>Carregando integrantes...</div>` : `
            <div class="list-group list-group-flush border rounded">
              ${participants.map(p => {
                const last8 = (p.phone || '').replace(/\D/g, '').slice(-8);
                const crmMatch = last8 ? allLeads.find(l => (l.phone || '').replace(/\D/g, '').endsWith(last8)) : null;
                return `
                  <div class="list-group-item d-flex align-items-center justify-content-between gap-2 py-2 px-2">
                    <div class="min-w-0">
                      <div class="d-flex align-items-center gap-1 flex-wrap">
                        <span class="fw-semibold text-dark small text-truncate">${esc(p.name || p.phone || 'Participante')}</span>
                        ${p.admin ? `<span class="badge bg-light-success text-success" style="font-size: 9px;">Admin</span>` : ''}
                        ${crmMatch ? `<span class="badge bg-light-primary text-primary" style="font-size: 9px;">CRM</span>` : ''}
                      </div>
                      <small class="text-muted d-block" style="font-size: 11px;">${esc(p.phone || 'LID sem número')}</small>
                    </div>
                    ${p.phone ? `
                      <button type="button" class="btn btn-sm btn-outline-primary py-0 px-2 flex-shrink-0" title="Abrir conversa privada"
                              onclick="window.whatsAppManager.startChatWithNumber('${escAttr(p.phone)}', '${escAttr(p.name || '')}', '', false, ${crmMatch ? `'${escAttr(crmMatch.id)}'` : 'null'}, '${escAttr(chat.account_id || 'default')}')">
                        <i class="ti ti-message-circle" aria-hidden="true"></i>
                      </button>
                    ` : ''}
                  </div>
                `;
              }).join('')}
            </div>
          `}
        </div>
      `;
      return;
    }

    if (lead) {
      const stages = window.crmStore.getStages();
      const avatarSrc = escAttr(safeUrl(lead.avatar || chat.avatar, '../assets/images/profile/user-1.jpg'));
      const safeLeadId = escAttr(lead.id);
      const originMeta = window.crmStore.getOriginTagMeta(lead.source || 'Orgânico');
      const owner = lead.assigned_to ? window.crmStore.getUserById(lead.assigned_to) : null;
      const entryFmt = new Date(lead.entry_date || lead.created_at).toLocaleDateString('pt-BR');
      const createdFmt = new Date(lead.created_at).toLocaleDateString('pt-BR');

      panel.innerHTML = `
        <div class="p-3 border-bottom bg-light d-flex align-items-center justify-content-between gap-2">
          <h6 class="mb-0 fw-bold fs-3 text-dark">
            <i class="ti ti-id me-1 text-primary" aria-hidden="true"></i> Lead Vinculado
          </h6>
          <div class="d-flex align-items-center gap-2">
            <span class="badge bg-primary px-2 py-1">${esc(lead.lifecycle_stage ? lead.lifecycle_stage.toUpperCase() : 'LEAD')}</span>
            <button type="button" class="btn btn-sm btn-light p-1 lh-1" onclick="window.whatsAppManager.toggleLeadDrawer()" aria-label="Fechar painel">
              <i class="ti ti-x fs-4" aria-hidden="true"></i>
            </button>
          </div>
        </div>

        <div class="p-3 overflow-auto" style="max-height: calc(100dvh - 220px);">
          ${metaAdCard}
          <div class="text-center mb-3">
            <img src="${avatarSrc}" alt="" width="64" height="64" class="rounded-circle shadow-sm mb-2 object-fit-cover" referrerpolicy="no-referrer" onerror="this.src='../assets/images/profile/user-1.jpg'">
            <h6 class="mb-0 fw-bold fs-4">${esc(lead.name)}</h6>
            <p class="text-muted small mb-2">${esc(lead.company || 'Empresa não informada')}</p>
            <div class="d-flex justify-content-center align-items-center gap-1 flex-wrap">
              <span class="mq-origin-badge" style="color:${originMeta.color}; background-color:${originMeta.bg}; border-color:${originMeta.border};">
                <i class="ti ${originMeta.icon}" aria-hidden="true"></i>
                <span>${esc(originMeta.label)}</span>
              </span>
              <span class="d-inline-flex align-items-center gap-1 badge bg-light-warning text-warning px-2 py-1">
                <i class="ti ti-flame" aria-hidden="true"></i> ${Number(lead.score) || 30} pts
              </span>
            </div>
          </div>

          <div class="mb-3">
            <label for="wa-stage-select" class="form-label small fw-semibold text-muted mb-1">Mover Etapa no Funil</label>
            <select id="wa-stage-select" class="form-select form-select-sm" onchange="window.whatsAppManager.handleUpdateLeadStage('${safeLeadId}', this.value)">
              ${stages.map(s => `
                <option value="${escAttr(s.id)}" ${s.id === (lead.stage_id || stages[0].id) ? 'selected' : ''}>
                  ${esc(s.name)}
                </option>
              `).join('')}
            </select>
          </div>

          <div class="list-group list-group-flush border rounded mb-3 small">
            <div class="list-group-item d-flex justify-content-between align-items-center py-2">
              <span class="text-muted">Responsável:</span>
              ${owner ? `<span class="fw-semibold text-dark">${esc(owner.full_name)}</span>` : `<button type="button" class="btn btn-xs btn-outline-primary py-0 px-2 fw-bold" style="font-size:11px;" onclick="window.whatsAppManager.claimChatLead('${safeLeadId}')">Assumir</button>`}
            </div>
            <div class="list-group-item d-flex justify-content-between py-2">
              <span class="text-muted">Telefone:</span>
              <span class="fw-semibold text-dark">${esc(lead.phone || chat.phone)}</span>
            </div>
            <div class="list-group-item d-flex justify-content-between py-2">
              <span class="text-muted">E-mail:</span>
              <span class="fw-semibold text-dark text-truncate" style="max-width: 150px;">${esc(lead.email || 'Não cadastrado')}</span>
            </div>
            <div class="list-group-item d-flex justify-content-between py-2">
              <span class="text-muted">Entrada / Cad.:</span>
              <span class="fw-semibold text-dark">${esc(entryFmt)} <small class="text-muted">(${esc(createdFmt)})</small></span>
            </div>
          </div>

          <div class="d-grid gap-2">
            <a href="./leads.html?lead=${encodeURIComponent(lead.id)}" class="btn btn-outline-primary btn-sm d-flex align-items-center justify-content-center gap-1">
              <i class="ti ti-external-link" aria-hidden="true"></i> Abrir na Base de Leads
            </a>
            <button type="button" class="btn btn-outline-secondary btn-sm" onclick="window.whatsAppManager.showAddNoteModal('${safeLeadId}')">
              <i class="ti ti-note me-1" aria-hidden="true"></i> Anotar Observação
            </button>
          </div>

          <hr class="my-3">

          <h6 class="fs-2 fw-bold text-dark mb-2">Últimas Atividades</h6>
          <div class="activities-timeline" style="font-size: 11px;">
            ${(lead.activities && lead.activities.length > 0) ? lead.activities.slice(0, 4).map(act => `
              <div class="d-flex gap-2 mb-2 pb-2 border-bottom">
                <i class="ti ${act.type === 'whatsapp' ? 'ti-brand-whatsapp text-success' : 'ti-activity text-primary'} mt-1" aria-hidden="true"></i>
                <div>
                  <div class="fw-semibold text-dark">${esc(act.title)}</div>
                  <div class="text-muted text-truncate" style="max-width: 180px;">${esc(act.text || act.desc || '')}</div>
                  <div class="text-muted" style="font-size: 10px;">${esc(act.date || '')}</div>
                </div>
              </div>
            `).join('') : '<p class="text-muted small">Nenhuma atividade registrada ainda.</p>'}
          </div>
        </div>
      `;
    } else {
      panel.innerHTML = `
        <div class="p-3 border-bottom bg-light d-flex align-items-center justify-content-between gap-2">
          <h6 class="mb-0 fw-bold fs-3 text-dark">
            <i class="ti ti-user-plus me-1 text-primary" aria-hidden="true"></i> Novo Contato
          </h6>
          <button type="button" class="btn btn-sm btn-light p-1 lh-1" onclick="window.whatsAppManager.toggleLeadDrawer()" aria-label="Fechar painel">
            <i class="ti ti-x fs-4" aria-hidden="true"></i>
          </button>
        </div>

        <div class="p-4 text-center">
          ${metaAdCard}
          <div class="bg-light-primary text-primary rounded-circle p-3 d-inline-flex mb-3" aria-hidden="true">
            <i class="ti ti-user-plus fs-7"></i>
          </div>
          <h6 class="fw-bold mb-1 text-dark">${esc(chat.name)}</h6>
          <p class="text-muted small mb-3">${esc(chat.phone || 'Contato WhatsApp (LID)')}</p>
          <div class="p-3 rounded-3 bg-light border text-start small text-muted mb-3" style="font-size: 12px;">
            Este contato ainda não possui ficha na sua Base de Leads do Metrifique-se.
          </div>
          
          <button type="button" class="btn btn-primary w-100 py-2 d-flex align-items-center justify-content-center gap-2 shadow-sm"
                  onclick="window.whatsAppManager.convertContactToLead('${escAttr(chat.id)}')">
            <i class="ti ti-user-plus fs-5" aria-hidden="true"></i>
            <span>Converter em Lead CRM</span>
          </button>
        </div>
      `;
    }
  }

  toggleLeadDrawer() {
    const col = document.getElementById('chat-lead-drawer-col');
    if (col) {
      col.classList.toggle('d-none');
    }
  }

  convertContactToLead(chatId) {
    const newLead = window.crmStore.createLeadFromWhatsApp(chatId);
    if (newLead) {
      if (window.mqUI) window.mqUI.toast(`Lead "${newLead.name}" criado e sincronizado com sucesso no CRM!`, { type: 'success' });
      const chat = window.crmStore.getWhatsAppChatById(chatId);
      this.renderChatHeader(chat);
      this.renderLeadPanel(chat);
      this.renderChatList();
    }
  }

  claimChatLead(leadId) {
    if (!window.crmStore) return;
    const updated = window.crmStore.claimLead(leadId);
    if (updated) {
      if (window.mqUI) window.mqUI.toast(`Você assumiu o lead "${updated.name}".`, { type: 'success' });
      if (this.currentChatId) {
        const chat = window.crmStore.getWhatsAppChatById(this.currentChatId);
        if (chat) this.renderLeadPanel(chat);
      }
    }
  }

  handleUpdateLeadStage(leadId, stageId) {
    const leads = window.crmStore.getLeads();
    const lead = leads.find(l => l.id === leadId);
    if (lead) {
      lead.stage_id = stageId;
      window.crmStore.saveLead(lead);

      const stages = window.crmStore.getStages();
      const targetStage = stages.find(s => s.id === stageId);
      window.crmStore.addLeadActivity(leadId, {
        type: 'stage_change',
        title: 'Etapa alterada via WhatsApp Web',
        text: `Lead movido para a etapa: ${targetStage ? targetStage.name : stageId}`,
        user: (window.crmStore.getUser() || {}).full_name || 'Atendente'
      });

      if (window.mqUI) window.mqUI.toast('Etapa do Lead atualizada com sucesso!', { type: 'success' });
      if (this.currentChatId) {
        const chat = window.crmStore.getWhatsAppChatById(this.currentChatId);
        this.renderLeadPanel(chat);
      }
    }
  }

  async showAddNoteModal(leadId) {
    const note = window.mqUI
      ? await window.mqUI.prompt({
          title: 'Anotar observação no Lead',
          label: 'Observação para salvar na ficha deste contato',
          placeholder: 'Ex: Cliente pediu proposta atualizada para sexta-feira...',
          multiline: true,
          confirmLabel: 'Salvar observação',
          required: true
        })
      : null;
    if (note && note.trim()) {
      window.crmStore.addLeadActivity(leadId, {
        type: 'note',
        title: 'Observação adicionada via Chat WhatsApp',
        text: note.trim(),
        user: (window.crmStore.getUser() || {}).full_name || 'Atendente'
      });
      if (window.mqUI) window.mqUI.toast('Observação salva na timeline do Lead!', { type: 'success' });
      if (this.currentChatId) {
        const chat = window.crmStore.getWhatsAppChatById(this.currentChatId);
        this.renderLeadPanel(chat);
      }
    }
  }
}

// Global instance
window.whatsAppManager = new WhatsAppManager();
