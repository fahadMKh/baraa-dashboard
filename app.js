/**
 * التطبيق الرئيسي - منصة متابعة الشخصية المتكاملة
 */

class App {
  /** مستويا الصلاحية (موحّدان مع تطبيق iOS) */
  static ROLE_LABELS = { admin: '🛡️ مشرف', consultant: '🧭 مستشار' };
  /** الصفحات المحجوبة عن المستشار (السجلات غير موجودة في الويب؛ ولوحة التحكم للمشرف فقط) */
  static CONSULTANT_BLOCKED_VIEWS = ['analytics', 'alerts', 'admin'];

  /** نطاق المستشار في عمود الفريق: مراحل و/أو فرق مفصولة بـ "|" (يقبل أيضاً الفاصلة العربية واللاتينية) */
  static parseScope(raw) {
    return String(raw || '').split(/[|،,]/).map(s => s.trim()).filter(Boolean);
  }

  /** وصف النطاق للعرض: "المرحلة المتوسطة، فريق سمو" */
  static scopeLabel(raw) {
    return App.parseScope(raw)
      .map(it => (CONFIG.stages[it] || (App._scopeFullStages && App._scopeFullStages[it])) ? `المرحلة ${it}` : `فريق ${it}`)
      .join('، ');
  }

  constructor() {
    this.engine = new DataEngine();
    this.currentView = 'overview';
    this.currentSemesters = new Set(); // فارغة = جميع الفصول
    this.dateFrom = null;
    this.dateTo = null;
    this.teamSearch = '';
    this.charts = {};
    this._closeFilterHandler = null;
    // فلتر المراحل والفرق — فارغ = كل الفرق المسموح بها (اختيار المرحلة = كل فرقها)
    this.selectedTeams = new Set();
    // نظام الصلاحيات
    this._currentUser = JSON.parse(localStorage.getItem('baraa_user') || 'null');
    this._adminTab = 'targets'; // targets | teams | semesters | roles | dataentry | visits | backup | notifications
    // سجل الإشعارات (لوحة التحكم) — null = لم يُجلب بعد
    this._notifLog = null;
    this._notifLoading = false;
    this._notifError = '';
    this._notifFilter = { kind: '', status: '', team: '', q: '' };
    // إسناد زيارات الجودة (لوحة التحكم) — null = لم تُجلب بعد. نفس مواعيد تطبيق iOS (تبويب visits_schedule)
    this._visitSchedule = null;
    this._visitLoading = false;
    this._visitSaving = false;
    this._visitError = '';
    this._visitForm = App.emptyVisitForm();
    this._visitMap = null;
    this._visitMarker = null;
    this._visitPlaceResults = [];
    // قائمة المستخدمين الموحّدة (من Google Sheet + محلي)
    this._sharedUsers = [];
    this._usersSource = 'local'; // 'sheet' أو 'local'
  }

  /** كائن الفلتر الحالي لتمريره إلى محرك البيانات */
  getCurrentFilter() {
    return {
      semesters: [...this.currentSemesters],
      dateFrom:  this.dateFrom,
      dateTo:    this.dateTo,
    };
  }

  async init() {
    // الرسوم تملأ غلاف .chart-canvas ذا الارتفاع الثابت بدل نسبة 2:1 (كانت تُمطّ وتتشوّش)
    if (window.Chart) Chart.defaults.maintainAspectRatio = false;
    this._applyChartTheme();
    this.showLoading(true);
    this._loadAdminSettings();
    try {
      // جلب الإعدادات المشتركة + البيانات + المستخدمين بالتوازي
      const [remoteConfig, , sharedUsers] = await Promise.all([
        this.engine.fetchConfig(),
        this.engine.fetchAll().then(() => {
          // افتح على الفصل الدراسي الحالي تلقائياً
          const curSem = this.engine.getCurrentSemesterId();
          if (curSem) this.currentSemesters = new Set([curSem]);
        }),
        this.engine.fetchUsers(),
      ]);

      // تطبيق الإعدادات المشتركة من الشيت
      if (remoteConfig) {
        this._applyRemoteConfig(remoteConfig);
      } else if (remoteConfig === null) {
        // الشيت ردّ بأنه لا توجد إعدادات بعد — ارفع الإعدادات الحالية لتهيئته
        console.log('📤 لا توجد إعدادات مشتركة، جارٍ رفع الإعدادات الحالية للشيت...');
        this._saveConfigToSheet();
      } else {
        // فشل الجلب (مهلة/شبكة): لا نكتب فوق إعدادات الشيت بالافتراضيات المحلية
        console.warn('⚠️ تعذّر جلب الإعدادات المشتركة — استخدام النسخة المحلية دون رفع');
      }

      // --- توحيد قائمة المستخدمين ---
      if (sharedUsers && sharedUsers.length > 0) {
        this._sharedUsers = sharedUsers;
        this._usersSource = 'sheet';
        // مزامنة: حفظ نسخة محلية كاحتياطي
        localStorage.setItem('baraa_users', JSON.stringify(sharedUsers));
        console.log(`✅ تم تحميل ${sharedUsers.length} مستخدم من Google Sheet`);
      } else {
        // إذا فشل جلب المستخدمين من الشيت، استخدم النسخة المحلية
        this._sharedUsers = JSON.parse(localStorage.getItem('baraa_users') || '[]');
        this._usersSource = 'local';
        console.log('📦 يتم استخدام قائمة المستخدمين المحلية');
      }

      // تحقق أن الجلسة الحالية لا تزال صالحة (موجود + دور معتمد)، وحدّث دوره وفريقه من الشيت
      if (this._currentUser) {
        const stillExists = this._sharedUsers.find(u => u.username === this._currentUser.username);
        if (!stillExists || !stillExists.role) {
          console.warn('⚠️ المستخدم الحالي غير موجود أو دوره غير معتمد - تسجيل الخروج');
          this._logout();
        } else {
          this._currentUser = { name: stillExists.name, role: stillExists.role, team: stillExists.team, username: stillExists.username };
          localStorage.setItem('baraa_user', JSON.stringify(this._currentUser));
        }
      }
      this._applyRoleRestrictions();
      this._applyDataScope();

      this.buildFilterUI();
      this.setupAutoRefresh();
      this.updateLastFetchTime();
      // تسجيل الدخول مطلوب: لا تُعرض أي صفحة قبل وجود جلسة صالحة
      if (this._currentUser) {
        this._unlockApp();
        this._renderInitialView();
        this.showToast('تم تحميل البيانات بنجاح');
      } else {
        this._requireLogin();
      }
    } catch (err) {
      console.error(err);
      this.showToast('خطأ في تحميل البيانات - تحقق من الاتصال');
      // قائمة المستخدمين قد لا تكون جُلبت — نستخدم النسخة المحلية كي يبقى الدخول ممكناً
      if (!this._sharedUsers.length) this._sharedUsers = JSON.parse(localStorage.getItem('baraa_users') || '[]');
      if (this._currentUser) this._unlockApp();
      else this._requireLogin();
      // بدل صفحة فارغة: حالة واضحة مع زر إعادة المحاولة
      const view = document.getElementById(`view-${this.currentView}`);
      if (view) view.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">📡</div>
          <div class="empty-text">تعذّر تحميل البيانات</div>
          <div class="empty-sub">تحقق من اتصالك بالإنترنت ثم أعد المحاولة</div>
          <button type="button" class="admin-btn primary" onclick="location.reload()">↺ إعادة المحاولة</button>
        </div>`;
    } finally {
      this.showLoading(false);
    }
  }

  /** تطبيق الإعدادات المشتركة من Google Sheet */
  _applyRemoteConfig(config) {
    if (config.teams && Object.keys(config.teams).length > 0) {
      CONFIG.teams = config.teams;
      localStorage.setItem('baraa_teams', JSON.stringify(CONFIG.teams));
    }
    if (config.targets && Object.keys(config.targets).length > 0) {
      CONFIG.targets = config.targets;
      localStorage.setItem('baraa_targets', JSON.stringify(CONFIG.targets));
    }
    if (config.semesters && config.semesters.length > 0) {
      // استعادة كائنات التواريخ الهجرية
      config.semesters.forEach(s => {
        if (typeof s.startHijri === 'string') {
          const p = s.startHijri.split('-').map(Number);
          s.startHijri = { year: p[0] || 0, month: p[1] || 0, day: p[2] || 0 };
        }
        if (typeof s.endHijri === 'string') {
          const p = s.endHijri.split('-').map(Number);
          s.endHijri = { year: p[0] || 0, month: p[1] || 0, day: p[2] || 0 };
        }
      });
      CONFIG.semesters = config.semesters;
      localStorage.setItem('baraa_semesters', JSON.stringify(CONFIG.semesters));
    }
    this._configSource = 'sheet';
    console.log('✅ تم تطبيق الإعدادات المشتركة من Google Sheet');
  }

  /**
   * حفظ الإعدادات الحالية في Google Sheet
   * يُرجع true إذا تأكّد الحفظ، false عند الفشل
   */
  async _saveConfigToSheet() {
    const scriptURL = CONFIG.sheets.users?.scriptURL;
    if (!scriptURL) return false;
    const configData = {
      teams: CONFIG.teams,
      targets: CONFIG.targets,
      semesters: CONFIG.semesters,
    };
    const encoded = encodeURIComponent(JSON.stringify(configData));
    const url = `${scriptURL}?action=saveConfig&data=${encoded}`;
    console.log('📤 جارٍ حفظ الإعدادات في Google Sheet...');
    const result = await this._callScript(url);
    if (result.ok) {
      console.log('✅ تم حفظ الإعدادات في Google Sheet (سيراها التطبيق عند أول تحديث)');
      return true;
    }
    console.error('❌ فشل حفظ الإعدادات في الشيت:', result.error || 'unknown');
    return false;
  }

  /** تحميل الإعدادات المحلية */
  _loadAdminSettings() {
    // تحميل المستهدفات المحفوظة
    const targets = JSON.parse(localStorage.getItem('baraa_targets') || '{}');
    for (const [stage, sems] of Object.entries(targets)) {
      if (!CONFIG.targets[stage]) CONFIG.targets[stage] = {};
      for (const [semId, val] of Object.entries(sems)) {
        CONFIG.targets[stage][semId] = val;
      }
    }
    // تحميل الفرق المحفوظة
    const teams = JSON.parse(localStorage.getItem('baraa_teams') || 'null');
    if (teams) CONFIG.teams = teams;
    // تحميل الفصول المحفوظة
    const semesters = JSON.parse(localStorage.getItem('baraa_semesters') || 'null');
    if (semesters) CONFIG.semesters = semesters;
    // تطبيق قيود الصلاحيات
    if (this._currentUser) {
      setTimeout(() => this._applyRoleRestrictions(), 100);
    }
  }

  // ==================== التنقل ====================
  setupNavigation() {
    document.querySelectorAll('.nav-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        const view = tab.dataset.view;
        this.navigateTo(view);
      });
    });

    // أزرار الرجوع/التقدّم في المتصفح تتنقّل بين الصفحات
    window.addEventListener('popstate', () => {
      const target = this._parseHash() || { view: 'overview', params: {} };
      if (this._canAccess(target.view)) this.navigateTo(target.view, target.params);
    });

    // شريط التنقل يلتصق أسفل الشريط العلوي بارتفاعه الفعلي (يتغيّر حين تلتف الأزرار لسطر ثانٍ)
    const header = document.querySelector('.header');
    if (header && window.ResizeObserver) {
      new ResizeObserver(() => {
        document.documentElement.style.setProperty('--header-h', `${header.offsetHeight}px`);
      }).observe(header);
    }

    // Escape يغلق لوحة الفلتر
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !document.getElementById('filter-panel')?.classList.contains('hidden')) {
        this._closeFilterPanel();
        document.getElementById('btn-filter')?.focus();
      }
    });

    // البطاقات والروابط المولَّدة بـ onclick (div/a بلا href) تصبح قابلة للوصول بلوحة المفاتيح
    const main = document.getElementById('main-content');
    if (main) {
      const enhance = () => {
        main.querySelectorAll('[onclick]:not(button):not(input):not(select):not(textarea):not(label):not(a[href]):not([tabindex])')
          .forEach(el => { el.tabIndex = 0; if (!el.getAttribute('role')) el.setAttribute('role', 'button'); });
      };
      new MutationObserver(enhance).observe(main, { childList: true, subtree: true });
      main.addEventListener('keydown', (e) => {
        const el = e.target;
        if ((e.key === 'Enter' || e.key === ' ') && el.getAttribute?.('role') === 'button' && el.tagName !== 'BUTTON') {
          e.preventDefault();
          el.click();
        }
      });
    }

    // مزامنة ألوان الرسوم عند تبديل نظام المستخدم بين الداكن والنهاري
    window.matchMedia?.('(prefers-color-scheme: light)').addEventListener?.('change', () => {
      this._applyChartTheme();
      this.renderCurrentView();
    });
  }

  /** هل يحق للمستخدم الحالي فتح هذه الصفحة؟ */
  _canAccess(view) {
    return !(this._currentUser && this._currentUser.role === 'consultant'
      && App.CONSULTANT_BLOCKED_VIEWS.includes(view));
  }

  /** الرابط المقابل لصفحة: #teams ، #stages/<مرحلة> ، #team-detail/<فريق> */
  _hashFor(view, params = {}) {
    const arg = params.team ?? params.stage;
    return `#${view}${arg ? '/' + encodeURIComponent(arg) : ''}`;
  }

  _parseHash() {
    const raw = location.hash.slice(1);
    if (!raw) return null;
    const [view, arg] = raw.split('/');
    if (!document.getElementById(`view-${view}`)) return null;
    const value = arg ? decodeURIComponent(arg) : undefined;
    if (view === 'team-detail') return value ? { view, params: { team: value } } : null;
    if (view === 'stages' && value) return { view, params: { stage: value } };
    return { view, params: {} };
  }

  /** ألوان Chart.js الافتراضية (نص رمادي وشبكة سوداء) لا تُقرأ على الخلفية الداكنة — نأخذها من متغيرات الهوية */
  _applyChartTheme() {
    if (!window.Chart) return;
    const css = getComputedStyle(document.documentElement);
    const v = name => css.getPropertyValue(name).trim();
    Chart.defaults.color = v('--text-light');
    Chart.defaults.borderColor = v('--border');
    Chart.defaults.font.family = "'Tajawal', 'Segoe UI', sans-serif";
    Object.assign(Chart.defaults.plugins.tooltip, {
      rtl: true,
      textDirection: 'rtl',
      backgroundColor: v('--bg-elevated'),
      titleColor: v('--text-strong'),
      bodyColor: v('--text'),
      borderColor: v('--border-strong'),
      borderWidth: 1,
      padding: 10,
      cornerRadius: 10,
      titleFont: { weight: '800' },
    });
    Object.assign(Chart.defaults.plugins.legend, { rtl: true, textDirection: 'rtl' });
    Chart.defaults.plugins.legend.labels.usePointStyle = true;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) Chart.defaults.animation = false;
  }

  navigateTo(view, params = {}, { scroll = true } = {}) {
    // فحص الصلاحيات: المشرف يرى كل شيء؛ المستشار محجوب عنه التحليلات والتنبيهات ولوحة التحكم
    if (!this._canAccess(view)) {
      this.showToast(view === 'admin' ? 'لوحة التحكم متاحة للمشرف فقط' : 'ليس لديك صلاحية الوصول لهذا القسم');
      return;
    }

    const viewChanged = view !== this.currentView;
    const adminToggled = (view === 'admin') !== (this.currentView === 'admin');
    this.currentView = view;
    this.viewParams = params;
    // لوحة التحكم تعمل على الإعدادات الكاملة دون فلتر الفرق — يُعاد تطبيق النطاق عند دخولها/مغادرتها
    if (adminToggled && this.selectedTeams.size) this._applyDataScope();

    // حفظ الصفحة في الرابط: يبقى المستخدم فيها عند إعادة التحميل ويعمل زر الرجوع
    const hash = this._hashFor(view, params);
    if (location.hash !== hash) history.pushState(null, '', hash);

    // تحديث التبويبات
    document.querySelectorAll('.nav-tab').forEach(t => {
      t.classList.remove('active');
      t.setAttribute('aria-selected', 'false');
    });
    const activeTab = document.querySelector(`.nav-tab[data-view="${view}"]`);
    if (activeTab) {
      activeTab.classList.add('active');
      activeTab.setAttribute('aria-selected', 'true');
      // على الجوال: إظهار التبويب النشط داخل الشريط القابل للتمرير
      activeTab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }

    // إخفاء جميع العروض
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    const activeView = document.getElementById(`view-${view}`);
    if (activeView) activeView.classList.add('active');

    this.renderCurrentView();
    if (scroll && viewChanged) window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  renderCurrentView() {
    switch (this.currentView) {
      case 'overview': this.renderOverview(); break;
      case 'stages': this.renderStages(); break;
      case 'teams': this.renderTeams(); break;
      case 'quality': this.renderQuality(); break;
      case 'team-detail': this.renderTeamDetail(this.viewParams); break;
      case 'analytics': this.renderAnalytics(); break;
      case 'comparison': this.renderComparison(); break;
      case 'search': this.renderSearch(); break;
      case 'alerts': this.renderAlerts(); break;
      case 'admin': this.renderAdmin(); break;
    }
  }

  // ==================== النظرة العامة ====================
  renderOverview() {
    const stats = this.engine.getOverallStats(this.getCurrentFilter());
    const container = document.getElementById('view-overview');

    const qualLevel = stats.qualityLevel || { label: '-', color: '#999', icon: '⚪' };
    const qualScore = stats.qualityDetails ? stats.qualityDetails.overall.toFixed(1) : '-';

    let html = `
      <div class="stats-grid">
        <div class="stat-card">
          <span class="stat-icon">📋</span>
          <div class="stat-label">إجمالي عمليات التنفيذ</div>
          <div class="stat-value">${stats.totalExecutions}</div>
          <div class="stat-sub">عدد البطاقات المنفذة</div>
        </div>
        <div class="stat-card accent">
          <span class="stat-icon">👥</span>
          <div class="stat-label">الفرق النشطة</div>
          <div class="stat-value">${stats.activeTeams}</div>
          <div class="stat-sub">من أصل ${Object.values(CONFIG.teams).flat().length} فريق</div>
        </div>
        <div class="stat-card warning">
          <span class="stat-icon">🎯</span>
          <div class="stat-label">إجمالي المستفيدين</div>
          <div class="stat-value">${stats.totalBeneficiaries.toLocaleString('ar-SA-u-nu-latn')}</div>
          <div class="stat-sub">من جميع الأنشطة</div>
        </div>
        <div class="stat-card">
          <span class="stat-icon">⭐</span>
          <div class="stat-label">مستوى الجودة العام</div>
          <div class="stat-value">${qualScore}<span style="font-size:0.8rem;color:var(--text-light)">/10</span></div>
          <div class="stat-sub"><span class="quality-badge" style="background:${qualLevel.color}">${qualLevel.icon} ${qualLevel.label}</span></div>
        </div>
      </div>

      <!-- إحصائيات المراحل -->
      <div class="section-header">
        <h2 class="section-title">إنجاز المراحل</h2>
      </div>
      <div class="cards-grid">
    `;

    for (const [stageName, stageConf] of Object.entries(CONFIG.stages)) {
      const s = stats.stageStats[stageName];
      if (!s) continue;
      const avgCompletion = s.teams.length > 0
        ? (s.teams.reduce((sum, t) => sum + t.completionRate, 0) / s.teams.length).toFixed(0)
        : 0;
      const qualAvg = s.qualityAvg !== null ? s.qualityAvg.toFixed(1) : '-';
      const qualLvl = this.engine.getQualityLevel(s.qualityAvg);

      html += `
        <div class="info-card" onclick="app.navigateTo('stages', {stage: '${stageName}'})">
          <div class="card-header">
            <div class="card-title">${stageConf.icon} ${stageConf.label}</div>
            <span class="card-badge" style="background:${stageConf.color}">${s.teams.length} فرق</span>
          </div>
          <div class="progress-bar-container">
            <div class="progress-label">
              <span>متوسط الإنجاز</span>
              <span>${avgCompletion}%</span>
            </div>
            <div class="progress-bar">
              <div class="progress-fill ${avgCompletion < 40 ? 'low' : avgCompletion < 70 ? 'medium' : 'high'}"
                   style="width:${avgCompletion}%"></div>
            </div>
          </div>
          <div class="card-stats">
            <div class="card-stat">
              <div class="val">${s.totalExecutions}</div>
              <div class="lbl">تنفيذ</div>
            </div>
            <div class="card-stat">
              <div class="val">${s.uniqueCards}</div>
              <div class="lbl">بطاقة فريدة</div>
            </div>
            <div class="card-stat">
              <div class="val">${s.beneficiaries.toLocaleString('ar-SA-u-nu-latn')}</div>
              <div class="lbl">مستفيد</div>
            </div>
            <div class="card-stat">
              <div class="val" style="color:${qualLvl.color}">${qualAvg}</div>
              <div class="lbl">الجودة</div>
            </div>
          </div>
        </div>
      `;
    }

    html += '</div>';

    // رسم بياني: مقارنة الفرق
    html += `
      <div class="charts-row">
        <div class="chart-container">
          <div class="chart-title">نسبة إنجاز البطاقات لكل فريق</div>
          <div class="chart-canvas"><canvas id="chart-completion"></canvas></div>
        </div>
        <div class="chart-container">
          <div class="chart-title">مستوى الجودة لكل فريق</div>
          <div class="chart-canvas"><canvas id="chart-quality"></canvas></div>
        </div>
      </div>
    `;

    // الفرق التي لم تنفذ
    const nonExec = this.engine.getNonExecutingTeams(this.getCurrentFilter());
    if (Object.keys(nonExec).length > 0) {
      html += `
        <div class="data-table-wrapper">
          <div class="table-header">
            <h3>الفرق التي أبلغت بعدم التنفيذ</h3>
          </div>
          <table class="data-table">
            <thead><tr><th>الفريق</th><th>عدد مرات عدم التنفيذ</th></tr></thead>
            <tbody>
      `;
      for (const [team, count] of Object.entries(nonExec).sort((a, b) => b[1] - a[1])) {
        html += `<tr><td>${team}</td><td>${count}</td></tr>`;
      }
      html += '</tbody></table></div>';
    }

    container.innerHTML = html;
    this.renderOverviewCharts(stats);
  }

  renderOverviewCharts(stats) {
    // جمع كل الفرق
    const allTeams = [];
    for (const [stageName, stageConf] of Object.entries(CONFIG.stages)) {
      const s = stats.stageStats[stageName];
      if (!s) continue;
      s.teams.forEach(t => allTeams.push({ ...t, stage: stageName, stageColor: stageConf.color }));
    }

    // رسم الإنجاز
    this.destroyChart('chart-completion');
    const ctx1 = document.getElementById('chart-completion');
    if (ctx1) {
      this.charts['chart-completion'] = new Chart(ctx1, {
        type: 'bar',
        data: {
          labels: allTeams.map(t => t.name),
          datasets: [{
            label: 'نسبة الإنجاز %',
            data: allTeams.map(t => t.completionRate.toFixed(1)),
            backgroundColor: allTeams.map(t => t.stageColor + 'CC'),
            borderColor: allTeams.map(t => t.stageColor),
            borderWidth: 1,
            borderRadius: 4,
          }],
        },
        options: {
          responsive: true,
          plugins: { legend: { display: false } },
          scales: {
            y: { beginAtZero: true, max: 100, ticks: { callback: v => v + '%' } },
            x: { ticks: { font: { family: 'Tajawal' } } },
          },
        },
      });
    }

    // رسم الجودة
    this.destroyChart('chart-quality');
    const ctx2 = document.getElementById('chart-quality');
    if (ctx2) {
      this.charts['chart-quality'] = new Chart(ctx2, {
        type: 'bar',
        data: {
          labels: allTeams.map(t => t.name),
          datasets: [{
            label: 'متوسط الجودة',
            data: allTeams.map(t => t.qualityAvg !== null ? t.qualityAvg.toFixed(1) : 0),
            backgroundColor: allTeams.map(t => {
              const lvl = this.engine.getQualityLevel(t.qualityAvg);
              return lvl.color + 'CC';
            }),
            borderColor: allTeams.map(t => {
              const lvl = this.engine.getQualityLevel(t.qualityAvg);
              return lvl.color;
            }),
            borderWidth: 1,
            borderRadius: 4,
          }],
        },
        options: {
          responsive: true,
          plugins: { legend: { display: false } },
          scales: {
            y: { beginAtZero: true, max: 10, ticks: { callback: v => v + '/10' } },
            x: { ticks: { font: { family: 'Tajawal' } } },
          },
        },
      });
    }
  }

  // ==================== عرض المراحل ====================
  renderStages() {
    const container = document.getElementById('view-stages');
    const selectedStage = this.viewParams?.stage || Object.keys(CONFIG.stages)[0];
    const stats = this.engine.getOverallStats(this.getCurrentFilter());

    let tabsHtml = '<div class="sub-tabs">';
    for (const [name, conf] of Object.entries(CONFIG.stages)) {
      tabsHtml += `<button class="sub-tab ${name === selectedStage ? 'active' : ''}"
        onclick="app.navigateTo('stages', {stage: '${name}'})">${conf.icon} ${conf.label}</button>`;
    }
    tabsHtml += '</div>';

    const s = stats.stageStats[selectedStage];
    if (!s) {
      container.innerHTML = tabsHtml + '<div class="empty-state"><div class="empty-icon">📭</div><div class="empty-text">لا توجد بيانات لهذه المرحلة</div></div>';
      return;
    }

    const stageConf = CONFIG.stages[selectedStage];
    let html = tabsHtml;

    // جدول الفرق
    html += `
      <div class="data-table-wrapper">
        <div class="table-header">
          <h3>فرق ${stageConf.label}</h3>
        </div>
        <table class="data-table">
          <thead>
            <tr>
              <th>الفريق</th>
              <th>البطاقات المنفذة</th>
              <th>كل الإدخالات</th>
              <th>المستهدف</th>
              <th>نسبة الإنجاز</th>
              <th>المستفيدون</th>
              <th>الجودة</th>
              <th>زيارات الجودة</th>
            </tr>
          </thead>
          <tbody>
    `;

    s.teams.sort((a, b) => b.completionRate - a.completionRate).forEach(team => {
      const qualLvl = team.qualityLevel;
      html += `
        <tr>
          <td class="clickable" onclick="app.showTeamDetail('${team.name}')">${team.name}</td>
          <td>${team.uniqueCards}${team.uniqueCards > team.cardNames.length ? `<span title="${team.uniqueCards - team.cardNames.length} تنفيذ متكرر" style="margin-right:5px;color:#FF9800;font-size:0.8em">🔁</span>` : ''}</td>
          <td>${team.totalSubmissions}</td>
          <td>${team.target || '-'}</td>
          <td>
            <div style="display:flex;align-items:center;gap:8px">
              <div class="progress-bar" style="width:100px;height:8px">
                <div class="progress-fill ${team.completionRate < 40 ? 'low' : team.completionRate < 70 ? 'medium' : 'high'}"
                     style="width:${team.completionRate}%"></div>
              </div>
              <span>${team.completionRate.toFixed(0)}%</span>
            </div>
          </td>
          <td>${team.beneficiaries.toLocaleString('ar-SA-u-nu-latn')}</td>
          <td><span class="quality-badge" style="background:${qualLvl.color}">${qualLvl.icon} ${team.qualityAvg !== null ? team.qualityAvg.toFixed(1) : '-'}</span></td>
          <td>${team.qualityVisits}</td>
        </tr>
      `;
    });

    html += '</tbody></table></div>';

    // رسم بياني للمرحلة
    html += `
      <div class="charts-row">
        <div class="chart-container">
          <div class="chart-title">مقارنة الإنجاز بين الفرق - ${stageConf.label}</div>
          <div class="chart-canvas"><canvas id="chart-stage-completion"></canvas></div>
        </div>
        <div class="chart-container">
          <div class="chart-title">توزيع المستفيدين</div>
          <div class="chart-canvas"><canvas id="chart-stage-beneficiaries"></canvas></div>
        </div>
      </div>
    `;

    container.innerHTML = html;

    // رسم البيانات
    const teams = s.teams;
    this.destroyChart('chart-stage-completion');
    const c1 = document.getElementById('chart-stage-completion');
    if (c1) {
      this.charts['chart-stage-completion'] = new Chart(c1, {
        type: 'bar',
        data: {
          labels: teams.map(t => t.name),
          datasets: [
            {
              label: 'المنفذ',
              data: teams.map(t => t.uniqueCards),
              backgroundColor: stageConf.color + 'CC',
              borderColor: stageConf.color,
              borderWidth: 1,
              borderRadius: 4,
            },
            {
              label: 'المستهدف',
              data: teams.map(t => t.target),
              backgroundColor: '#e0e0e0',
              borderColor: '#bdbdbd',
              borderWidth: 1,
              borderRadius: 4,
            },
          ],
        },
        options: {
          responsive: true,
          plugins: { legend: { labels: { font: { family: 'Tajawal' } } } },
          scales: {
            y: { beginAtZero: true },
            x: { ticks: { font: { family: 'Tajawal' } } },
          },
        },
      });
    }

    this.destroyChart('chart-stage-beneficiaries');
    const c2 = document.getElementById('chart-stage-beneficiaries');
    if (c2) {
      this.charts['chart-stage-beneficiaries'] = new Chart(c2, {
        type: 'doughnut',
        data: {
          labels: teams.map(t => t.name),
          datasets: [{
            data: teams.map(t => t.beneficiaries),
            backgroundColor: CONFIG.display.chartColors.slice(0, teams.length),
          }],
        },
        options: {
          responsive: true,
          plugins: { legend: { position: 'bottom', labels: { font: { family: 'Tajawal' } } } },
        },
      });
    }
  }

  // ==================== عرض الفرق ====================
  searchTeams(query) {
    this.teamSearch = query;
    this.renderTeams();
  }

  renderTeams() {
    const container = document.getElementById('view-teams');
    const stats = this.engine.getOverallStats(this.getCurrentFilter());
    const search = this.teamSearch.trim();

    let html = `
      <div class="search-row">
        <input type="text" class="team-search-input" placeholder="ابحث عن فريق..."
          value="${search.replace(/"/g, '&quot;')}"
          oninput="app.searchTeams(this.value)">
      </div>
      <div class="cards-grid">
    `;

    for (const [stageName, stageConf] of Object.entries(CONFIG.stages)) {
      const s = stats.stageStats[stageName];
      if (!s) continue;

      const filtered = s.teams
        .filter(t => !search || t.name.includes(search))
        .sort((a, b) => b.completionRate - a.completionRate);

      filtered.forEach(team => {
        const qualLvl = team.qualityLevel;
        html += `
          <div class="info-card" onclick="app.showTeamDetail('${team.name}')">
            <div class="card-header">
              <div class="card-title">${team.name}</div>
              <span class="card-badge" style="background:${stageConf.color}">${stageConf.shortLabel}</span>
            </div>
            <div class="progress-bar-container">
              <div class="progress-label">
                <span>الإنجاز: ${team.uniqueCards}/${team.target || '?'}</span>
                <span>${team.completionRate.toFixed(0)}%</span>
              </div>
              <div class="progress-bar">
                <div class="progress-fill ${team.completionRate < 40 ? 'low' : team.completionRate < 70 ? 'medium' : 'high'}"
                     style="width:${team.completionRate}%"></div>
              </div>
            </div>
            <div class="card-stats">
              <div class="card-stat">
                <div class="val">${team.executions}</div>
                <div class="lbl">تنفيذ</div>
              </div>
              <div class="card-stat">
                <div class="val">${team.beneficiaries}</div>
                <div class="lbl">مستفيد</div>
              </div>
              <div class="card-stat">
                <div class="val" style="color:${qualLvl.color}">${team.qualityAvg !== null ? team.qualityAvg.toFixed(1) : '-'}</div>
                <div class="lbl">${qualLvl.label}</div>
              </div>
              <div class="card-stat">
                <div class="val">${team.qualityVisits}</div>
                <div class="lbl">زيارة</div>
              </div>
            </div>
          </div>
        `;
      });
    }

    html += '</div>';
    container.innerHTML = html;
  }

  // ==================== عرض الجودة ====================
  renderQuality() {
    const container = document.getElementById('view-quality');
    const stats = this.engine.getOverallStats(this.getCurrentFilter());

    let html = '';

    // إحصائيات عامة للجودة
    if (stats.qualityDetails) {
      const qd = stats.qualityDetails;
      const qualLvl = this.engine.getQualityLevel(qd.overall);

      html += `
        <div class="stats-grid">
          <div class="stat-card">
            <span class="stat-icon">⭐</span>
            <div class="stat-label">المتوسط العام للجودة</div>
            <div class="stat-value">${qd.overall.toFixed(1)}<span style="font-size:0.8rem;color:var(--text-light)">/10</span></div>
            <div class="stat-sub"><span class="quality-badge" style="background:${qualLvl.color}">${qualLvl.icon} ${qualLvl.label}</span></div>
          </div>
          <div class="stat-card accent">
            <span class="stat-icon">👁</span>
            <div class="stat-label">إجمالي الزيارات</div>
            <div class="stat-value">${qd.visitCount}</div>
            <div class="stat-sub">زيارة تقييم جودة</div>
          </div>
          <div class="stat-card">
            <span class="stat-icon">📊</span>
            <div class="stat-label">تفاعل المشاركين</div>
            <div class="stat-value">${qd.engagement.toFixed(1)}</div>
            <div class="stat-sub">من 10</div>
          </div>
          <div class="stat-card warning">
            <span class="stat-icon">📚</span>
            <div class="stat-label">استيعاب المنفذين</div>
            <div class="stat-value">${qd.comprehension.toFixed(1)}</div>
            <div class="stat-sub">من 10</div>
          </div>
        </div>

        <div class="stats-grid">
          <div class="stat-card">
            <span class="stat-icon">🎯</span>
            <div class="stat-label">مطابقة المحتوى (الأدوات)</div>
            <div class="stat-value">${qd.content.toFixed(1)}<span style="font-size:0.8rem;color:var(--text-light)">/10</span></div>
          </div>
          <div class="stat-card accent">
            <span class="stat-icon">✅</span>
            <div class="stat-label">مطابقة التقويم</div>
            <div class="stat-value">${qd.eval.toFixed(1)}<span style="font-size:0.8rem;color:var(--text-light)">/10</span></div>
          </div>
        </div>
      `;
    }

    // رسم بياني للجودة
    html += `
      <div class="charts-row">
        <div class="chart-container">
          <div class="chart-title">معايير الجودة التفصيلية</div>
          <div class="chart-canvas"><canvas id="chart-quality-criteria"></canvas></div>
        </div>
        <div class="chart-container">
          <div class="chart-title">مقارنة جودة الفرق</div>
          <div class="chart-canvas"><canvas id="chart-quality-teams"></canvas></div>
        </div>
      </div>
    `;

    // جدول تفصيلي للزيارات
    const qualRows = this.engine.filterQuality({ filter: this.getCurrentFilter() });
    if (qualRows.length > 0) {
      const qcol = CONFIG.qualityColumns;
      html += `
        <div class="data-table-wrapper">
          <div class="table-header">
            <h3>سجل زيارات الجودة (${qualRows.length} زيارة)</h3>
          </div>
          <div style="overflow-x:auto">
          <table class="data-table">
            <thead>
              <tr>
                <th>التاريخ</th>
                <th>الفريق</th>
                <th>النشاط</th>
                <th>المقيّم</th>
                <th>التفاعل</th>
                <th>الاستيعاب</th>
                <th>المحتوى</th>
                <th>التقويم</th>
                <th>المتوسط</th>
              </tr>
            </thead>
            <tbody>
      `;

      qualRows.forEach(row => {
        const scores = [
          parseFloat(row[qcol.participantEngagement]) || 0,
          parseFloat(row[qcol.executorComprehension]) || 0,
          parseFloat(row[qcol.contentCompliance]) || 0,
          parseFloat(row[qcol.evalCompliance]) || 0,
        ];
        const avg = scores.reduce((a, b) => a + b, 0) / 4;
        const lvl = this.engine.getQualityLevel(avg);

        html += `
          <tr>
            <td>${row[qcol.visitDate] || '-'}</td>
            <td>${row[qcol.team] || '-'}</td>
            <td>${row[qcol.activityName] || '-'}</td>
            <td>${row[qcol.evaluator] || '-'}</td>
            <td>${row[qcol.participantEngagement]}</td>
            <td>${row[qcol.executorComprehension]}</td>
            <td>${row[qcol.contentCompliance]}</td>
            <td>${row[qcol.evalCompliance]}</td>
            <td><span class="quality-badge" style="background:${lvl.color}">${avg.toFixed(1)}</span></td>
          </tr>
        `;
      });

      html += '</tbody></table></div></div>';
    }

    container.innerHTML = html;

    // الرسوم البيانية
    if (stats.qualityDetails) {
      const qd = stats.qualityDetails;

      this.destroyChart('chart-quality-criteria');
      const ctx1 = document.getElementById('chart-quality-criteria');
      if (ctx1) {
        this.charts['chart-quality-criteria'] = new Chart(ctx1, {
          type: 'radar',
          data: {
            labels: ['تفاعل المشاركين', 'استيعاب المنفذين', 'مطابقة المحتوى', 'مطابقة التقويم'],
            datasets: [{
              label: 'المتوسط العام',
              data: [qd.engagement, qd.comprehension, qd.content, qd.eval],
              backgroundColor: 'rgba(33,150,243,0.2)',
              borderColor: '#2196F3',
              pointBackgroundColor: '#2196F3',
              borderWidth: 2,
            }],
          },
          options: {
            responsive: true,
            scales: {
              r: { beginAtZero: true, max: 10, pointLabels: { font: { family: 'Tajawal', size: 12 } } },
            },
            plugins: { legend: { display: false } },
          },
        });
      }

      // جودة الفرق
      const allTeams = [];
      for (const [stageName] of Object.entries(CONFIG.stages)) {
        const s = stats.stageStats[stageName];
        if (s) s.teams.forEach(t => allTeams.push(t));
      }

      this.destroyChart('chart-quality-teams');
      const ctx2 = document.getElementById('chart-quality-teams');
      if (ctx2) {
        const teamsWithQuality = allTeams.filter(t => t.qualityAvg !== null);
        this.charts['chart-quality-teams'] = new Chart(ctx2, {
          type: 'bar',
          data: {
            labels: teamsWithQuality.map(t => t.name),
            datasets: [{
              label: 'متوسط الجودة',
              data: teamsWithQuality.map(t => t.qualityAvg.toFixed(1)),
              backgroundColor: teamsWithQuality.map(t => this.engine.getQualityLevel(t.qualityAvg).color + 'CC'),
              borderColor: teamsWithQuality.map(t => this.engine.getQualityLevel(t.qualityAvg).color),
              borderWidth: 1,
              borderRadius: 4,
            }],
          },
          options: {
            responsive: true,
            indexAxis: 'y',
            plugins: { legend: { display: false } },
            scales: {
              x: { beginAtZero: true, max: 10 },
              y: { ticks: { font: { family: 'Tajawal' } } },
            },
          },
        });
      }
    }
  }

  // ==================== تفاصيل الفريق ====================
  showTeamDetail(teamName) {
    this.navigateTo('team-detail', { team: teamName });
  }

  renderTeamDetail(params) {
    const teamName = params?.team;
    if (!teamName) return;

    const container = document.getElementById('view-team-detail');
    const details = this.engine.getTeamDetails(teamName, this.getCurrentFilter());
    const stageConf = CONFIG.stages[details.stage] || {};

    let html = `
      <div class="breadcrumb">
        <a onclick="app.navigateTo('overview')">الرئيسية</a>
        <span class="separator">/</span>
        <a onclick="app.navigateTo('stages', {stage: '${details.stage}'})">${stageConf.label || details.stage}</a>
        <span class="separator">/</span>
        <span class="current">${teamName}</span>
      </div>

      <div class="stats-grid">
        <div class="stat-card">
          <span class="stat-icon">📋</span>
          <div class="stat-label">البطاقات المنفذة</div>
          <div class="stat-value">${details.uniqueCards}/${details.target || '?'}</div>
          <div class="stat-sub">نسبة الإنجاز: ${details.completionRate.toFixed(0)}%</div>
        </div>
        <div class="stat-card accent">
          <span class="stat-icon">🔄</span>
          <div class="stat-label">إجمالي التنفيذات</div>
          <div class="stat-value">${details.totalExecutions}</div>
        </div>
        <div class="stat-card warning">
          <span class="stat-icon">👥</span>
          <div class="stat-label">المستفيدون</div>
          <div class="stat-value">${details.beneficiaries.toLocaleString('ar-SA-u-nu-latn')}</div>
        </div>
    `;

    if (details.qualityDetails) {
      const ql = details.qualityLevel;
      html += `
        <div class="stat-card">
          <span class="stat-icon">⭐</span>
          <div class="stat-label">مستوى الجودة</div>
          <div class="stat-value">${details.qualityDetails.overall.toFixed(1)}</div>
          <div class="stat-sub"><span class="quality-badge" style="background:${ql.color}">${ql.icon} ${ql.label}</span> (${details.qualityDetails.visitCount} زيارة)</div>
        </div>
      `;
    }
    html += '</div>';

    // شريط التقدم
    html += `
      <div class="chart-container">
        <div class="chart-title">تقدم الإنجاز</div>
        <div class="progress-bar-container">
          <div class="progress-label">
            <span>${details.uniqueCards} بطاقة منفذة من ${details.target || '?'}</span>
            <span>${details.completionRate.toFixed(0)}%</span>
          </div>
          <div class="progress-bar" style="height:20px">
            <div class="progress-fill ${details.completionRate < 40 ? 'low' : details.completionRate < 70 ? 'medium' : 'high'}"
                 style="width:${details.completionRate}%"></div>
          </div>
        </div>
      </div>
    `;

    // تفاصيل الجودة
    if (details.qualityDetails) {
      const qd = details.qualityDetails;
      html += `
        <div class="chart-container">
          <div class="chart-title">تفاصيل الجودة</div>
          <div class="stats-grid" style="margin-bottom:0">
            <div style="text-align:center;padding:10px">
              <div style="font-size:0.8rem;color:var(--text-light)">تفاعل المشاركين</div>
              <div style="font-size:1.4rem;font-weight:700">${qd.engagement.toFixed(1)}/10</div>
            </div>
            <div style="text-align:center;padding:10px">
              <div style="font-size:0.8rem;color:var(--text-light)">استيعاب المنفذين</div>
              <div style="font-size:1.4rem;font-weight:700">${qd.comprehension.toFixed(1)}/10</div>
            </div>
            <div style="text-align:center;padding:10px">
              <div style="font-size:0.8rem;color:var(--text-light)">مطابقة المحتوى</div>
              <div style="font-size:1.4rem;font-weight:700">${qd.content.toFixed(1)}/10</div>
            </div>
            <div style="text-align:center;padding:10px">
              <div style="font-size:0.8rem;color:var(--text-light)">مطابقة التقويم</div>
              <div style="font-size:1.4rem;font-weight:700">${qd.eval.toFixed(1)}/10</div>
            </div>
          </div>
        </div>
      `;
    }

    // جدول البطاقات
    const cards = Object.values(details.cards);
    if (cards.length > 0) {
      html += `
        <div class="data-table-wrapper">
          <div class="table-header">
            <h3>البطاقات المنفذة (${details.uniqueCards} تنفيذ${details.uniqueCards !== cards.length ? ` — ${cards.length} بطاقة فريدة` : ''})</h3>
          </div>
          <div style="overflow-x:auto">
          <table class="data-table">
            <thead>
              <tr>
                <th>#</th>
                <th>اسم البطاقة</th>
                <th>عدد التنفيذات</th>
                <th>المنفذون</th>
                <th>المستفيدون</th>
                <th>وسائل التنفيذ</th>
                <th>تاريخ آخر تنفيذ</th>
              </tr>
            </thead>
            <tbody>
      `;

      cards.sort((a, b) => b.executions - a.executions).forEach((card, idx) => {
        const repeatBadge = card.executions > 1
          ? `<span title="نُفِّذت ${card.executions} مرات" style="margin-right:6px;background:#FF9800;color:#fff;border-radius:10px;padding:1px 7px;font-size:0.75em;font-weight:700">🔁 ×${card.executions}</span>`
          : '';
        html += `
          <tr>
            <td>${idx + 1}</td>
            <td style="font-weight:600">${card.name}${repeatBadge}</td>
            <td>${card.executions}</td>
            <td>${card.executors.join('، ')}</td>
            <td>${card.beneficiaries}</td>
            <td>${card.methods.join('، ')}</td>
            <td>${card.dates.length > 0 ? card.dates[card.dates.length - 1] : '-'}</td>
          </tr>
        `;
      });

      html += '</tbody></table></div></div>';
    }

    // زيارات الجودة
    if (details.qualityVisits.length > 0) {
      const qcol = CONFIG.qualityColumns;
      html += `
        <div class="data-table-wrapper">
          <div class="table-header">
            <h3>زيارات الجودة (${details.qualityVisits.length})</h3>
          </div>
          <div style="overflow-x:auto">
          <table class="data-table">
            <thead>
              <tr>
                <th>التاريخ</th>
                <th>المقيّم</th>
                <th>النشاط</th>
                <th>التفاعل</th>
                <th>الاستيعاب</th>
                <th>المحتوى</th>
                <th>التقويم</th>
                <th>المتوسط</th>
                <th>ملاحظات</th>
              </tr>
            </thead>
            <tbody>
      `;

      details.qualityVisits.forEach(row => {
        const scores = [
          parseFloat(row[qcol.participantEngagement]) || 0,
          parseFloat(row[qcol.executorComprehension]) || 0,
          parseFloat(row[qcol.contentCompliance]) || 0,
          parseFloat(row[qcol.evalCompliance]) || 0,
        ];
        const avg = scores.reduce((a, b) => a + b, 0) / 4;
        const lvl = this.engine.getQualityLevel(avg);

        html += `
          <tr>
            <td>${row[qcol.visitDate] || '-'}</td>
            <td>${row[qcol.evaluator] || '-'}</td>
            <td>${row[qcol.activityName] || '-'}</td>
            <td>${row[qcol.participantEngagement]}</td>
            <td>${row[qcol.executorComprehension]}</td>
            <td>${row[qcol.contentCompliance]}</td>
            <td>${row[qcol.evalCompliance]}</td>
            <td><span class="quality-badge" style="background:${lvl.color}">${avg.toFixed(1)}</span></td>
            <td style="max-width:200px;overflow:hidden;text-overflow:ellipsis">${row[qcol.generalNotes] || '-'}</td>
          </tr>
        `;
      });

      html += '</tbody></table></div></div>';
    }

    container.innerHTML = html;

    // إظهار العرض
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    container.classList.add('active');

    // إزالة active من التبويبات
    document.querySelectorAll('.nav-tab').forEach(t => {
      t.classList.remove('active');
      t.setAttribute('aria-selected', 'false');
    });
  }

  // ==================== واجهة الفلتر ====================

  /** بناء خانات اختيار الفصول في لوحة الفلتر */
  buildFilterUI() {
    const checks = document.getElementById('semester-checks');
    if (!checks) return;
    checks.innerHTML = '';
    CONFIG.semesters.forEach(sem => {
      const label = document.createElement('label');
      label.className = 'fp-check-item';
      label.innerHTML = `
        <input type="checkbox" value="${sem.id}"
          ${this.currentSemesters.has(sem.id) ? 'checked' : ''}
          onchange="app.toggleSemester('${sem.id}', this.checked)">
        <span>${sem.label}</span>
      `;
      checks.appendChild(label);
    });
    this._buildTeamChecks();
    this.updateFilterBadge();
  }

  /**
   * خانات المراحل والفرق في لوحة الفلتر — حسب صلاحية المستخدم فقط (المستشار يرى نطاقه).
   * خانة المرحلة تحدد/تلغي كل فرقها، وتظهر "جزئية" إن اختير بعض فرقها.
   */
  _buildTeamChecks() {
    const box = document.getElementById('team-checks');
    if (!box) return;
    const roleMap = this._roleTeamsMap();
    box.innerHTML = Object.entries(roleMap).map(([stage, teams]) => {
      const label = (this._fullStages()[stage]?.label) || `المرحلة ${stage}`;
      return `
        <label class="fp-check-item" style="font-weight:700">
          <input type="checkbox" data-stage="${stage}" onchange="app._toggleStageCheck('${stage}', this.checked)">
          <span>${label}</span>
        </label>
        ${teams.map(t => `
          <label class="fp-check-item" style="padding-inline-start:22px">
            <input type="checkbox" data-team="${t}" data-team-stage="${stage}" onchange="app._syncStageCheck('${stage}')">
            <span>${t}</span>
          </label>`).join('')}
      `;
    }).join('');
    this._syncTeamChecks();
  }

  /** مزامنة خانات الفرق مع الفلتر الحالي */
  _syncTeamChecks() {
    document.querySelectorAll('#team-checks input[data-team]').forEach(cb => {
      cb.checked = this.selectedTeams.has(cb.dataset.team);
    });
    Object.keys(this._roleTeamsMap()).forEach(stage => this._syncStageCheck(stage));
  }

  /** خانة المرحلة: تحديد/إلغاء كل فرقها */
  _toggleStageCheck(stage, checked) {
    document.querySelectorAll(`#team-checks input[data-team-stage="${stage}"]`).forEach(cb => { cb.checked = checked; });
    this._syncStageCheck(stage);
  }

  /** حالة خانة المرحلة من فرقها: كلها ✓، بعضها (جزئية)، لا شيء */
  _syncStageCheck(stage) {
    const teams = [...document.querySelectorAll(`#team-checks input[data-team-stage="${stage}"]`)];
    const stageCb = document.querySelector(`#team-checks input[data-stage="${stage}"]`);
    if (!stageCb) return;
    const picked = teams.filter(cb => cb.checked).length;
    stageCb.checked = teams.length > 0 && picked === teams.length;
    stageCb.indeterminate = picked > 0 && picked < teams.length;
  }

  /** إلغاء تحديد كل المراحل والفرق (= كل الفرق المسموح بها) */
  clearTeamFilter() {
    document.querySelectorAll('#team-checks input[type=checkbox]').forEach(cb => { cb.checked = false; cb.indeterminate = false; });
  }

  /** المراحل الكاملة (قبل أي تقييد) */
  _fullStages() {
    return (this._scope && CONFIG.stages === this._scope.scopedStages) ? this._scope.stages : CONFIG.stages;
  }

  /** الفرق الكاملة (قبل أي تقييد) */
  _fullTeams() {
    return (this._scope && CONFIG.teams === this._scope.scopedTeams) ? this._scope.teams : CONFIG.teams;
  }

  /** فرق كل مرحلة المسموح بها حسب الصلاحية فقط (دون فلتر الفرق) */
  _roleTeamsMap(fullTeams = this._fullTeams()) {
    const user = this._currentUser;
    let allowed = null; // null = الكل
    if (user && user.role === 'consultant') {
      allowed = new Set();
      App.parseScope(user.team).forEach(item => {
        if (fullTeams[item]) fullTeams[item].forEach(t => allowed.add(t));
        else if (Object.values(fullTeams).some(ts => (ts || []).includes(item))) allowed.add(item);
      });
    }
    const map = {};
    Object.keys(fullTeams).forEach(st => {
      const ts = (fullTeams[st] || []).filter(t => !allowed || allowed.has(t));
      if (ts.length) map[st] = ts;
    });
    return map;
  }

  /** وصف فلتر الفرق: المرحلة المختارة كاملةً تُذكر باسمها، وإلا أسماء الفرق — '' بلا فلتر */
  _teamFilterLabel() {
    if (!this.selectedTeams.size) return '';
    const parts = [];
    Object.entries(this._roleTeamsMap()).forEach(([stage, teams]) => {
      const picked = teams.filter(t => this.selectedTeams.has(t));
      if (!picked.length) return;
      if (picked.length === teams.length) parts.push(`المرحلة ${stage}`);
      else picked.forEach(t => parts.push(`فريق ${t}`));
    });
    return parts.join('، ');
  }

  /** النطاق الفعّال للعرض والتقارير: فلتر الفرق إن وُجد، وإلا نطاق صلاحية المستشار */
  _effectiveScopeLabel() {
    const filterLabel = this._teamFilterLabel();
    if (filterLabel) return filterLabel;
    const user = this._currentUser;
    return user && user.role === 'consultant' ? App.scopeLabel(user.team) : '';
  }

  /** فتح/إغلاق لوحة الفلتر */
  toggleFilter() {
    const panel = document.getElementById('filter-panel');
    if (!panel) return;
    const isOpen = !panel.classList.contains('hidden');
    if (isOpen) {
      this._closeFilterPanel();
    } else {
      this.syncFilterUI();
      panel.classList.remove('hidden');
      document.getElementById('btn-filter')?.setAttribute('aria-expanded', 'true');
      setTimeout(() => {
        this._closeFilterHandler = (e) => {
          const btn = document.getElementById('btn-filter');
          if (!panel.contains(e.target) && !btn?.contains(e.target)) this._closeFilterPanel();
        };
        document.addEventListener('click', this._closeFilterHandler);
      }, 0);
    }
  }

  /** إغلاق لوحة الفلتر وإزالة مستمع النقر خارجها */
  _closeFilterPanel() {
    document.getElementById('filter-panel')?.classList.add('hidden');
    document.getElementById('btn-filter')?.setAttribute('aria-expanded', 'false');
    if (this._closeFilterHandler) {
      document.removeEventListener('click', this._closeFilterHandler);
      this._closeFilterHandler = null;
    }
  }

  /** مزامنة حالة واجهة الفلتر مع الحالة الداخلية */
  syncFilterUI() {
    CONFIG.semesters.forEach(sem => {
      const cb = document.querySelector(`#semester-checks input[value="${sem.id}"]`);
      if (cb) cb.checked = this.currentSemesters.has(sem.id);
    });
    const useDates = !!(this.dateFrom || this.dateTo);
    const useDateCb = document.getElementById('use-date-range');
    const dateInputs = document.getElementById('date-range-inputs');
    if (useDateCb) useDateCb.checked = useDates;
    if (dateInputs) dateInputs.classList.toggle('hidden', !useDates);
    const fmtDate = d => {
      if (!d) return '';
      const y  = d.getFullYear();
      const m  = String(d.getMonth() + 1).padStart(2, '0');
      const dy = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${dy}`;
    };
    const fromEl = document.getElementById('date-from');
    const toEl   = document.getElementById('date-to');
    if (fromEl) fromEl.value = fmtDate(this.dateFrom);
    if (toEl)   toEl.value   = fmtDate(this.dateTo);
    this._syncTeamChecks();
  }

  /** تفعيل/إلغاء فصل دراسي واحد */
  toggleSemester(semId, checked) {
    if (checked) this.currentSemesters.add(semId);
    else         this.currentSemesters.delete(semId);
  }

  /** اختيار الفصل الحالي فقط */
  selectCurrentSemester() {
    const cur = this.engine.getCurrentSemesterId();
    this.currentSemesters = cur ? new Set([cur]) : new Set();
    this.syncFilterUI();
  }

  /** إلغاء تحديد جميع الفصول (= عرض الكل) */
  clearSemesters() {
    this.currentSemesters = new Set();
    this.syncFilterUI();
  }

  /** إظهار/إخفاء حقول النطاق الزمني */
  toggleDateRange(checked) {
    const dateInputs = document.getElementById('date-range-inputs');
    if (dateInputs) dateInputs.classList.toggle('hidden', !checked);
    if (!checked) { this.dateFrom = null; this.dateTo = null; }
  }

  /** تطبيق الفلتر */
  applyFilter() {
    // اقرأ الخانات
    const checks = document.querySelectorAll('#semester-checks input[type=checkbox]');
    this.currentSemesters = new Set();
    checks.forEach(cb => { if (cb.checked) this.currentSemesters.add(cb.value); });

    // النطاق الزمني
    const useDates = document.getElementById('use-date-range')?.checked;
    if (useDates) {
      const fromVal = document.getElementById('date-from')?.value;
      const toVal   = document.getElementById('date-to')?.value;
      this.dateFrom = fromVal ? this._localDate(fromVal) : null;
      this.dateTo   = toVal   ? this._localDate(toVal)   : null;
    } else {
      this.dateFrom = null;
      this.dateTo   = null;
    }

    // المراحل والفرق — اختيار كل الفرق المتاحة يعادل "بلا فلتر"
    const teamCbs = [...document.querySelectorAll('#team-checks input[data-team]')];
    const picked = teamCbs.filter(cb => cb.checked).map(cb => cb.dataset.team);
    this.selectedTeams = picked.length === teamCbs.length ? new Set() : new Set(picked);
    this._applyDataScope();

    this.updateFilterBadge();
    this._closeFilterPanel();
    this.renderCurrentView();
    this.showToast('تم تطبيق التصفية');
  }

  /** إعادة تعيين الفلتر إلى الفصل الحالي */
  resetFilter() {
    const cur = this.engine.getCurrentSemesterId();
    this.currentSemesters = cur ? new Set([cur]) : new Set();
    this.dateFrom = null;
    this.dateTo   = null;
    this.selectedTeams = new Set();
    this._applyDataScope();
    this.syncFilterUI();
    this.updateFilterBadge();
    this._closeFilterPanel();
    this.renderCurrentView();
  }

  /** تحديث شارة عداد الفلاتر النشطة */
  updateFilterBadge() {
    const badge = document.getElementById('filter-badge');
    if (!badge) return;
    const count = this.currentSemesters.size + (this.dateFrom || this.dateTo ? 1 : 0) + (this.selectedTeams.size ? 1 : 0);
    if (count > 0) {
      badge.textContent = count;
      badge.classList.remove('hidden');
    } else {
      badge.classList.add('hidden');
    }
    document.getElementById('btn-filter')?.setAttribute('aria-label', count > 0 ? `تصفية (${count} نشطة)` : 'تصفية');
  }

  // ==================== أدوات مساعدة ====================

  async refresh() {
    const btn = document.querySelector('.btn-refresh');
    if (btn?.classList.contains('loading')) return; // تحديث جارٍ بالفعل
    if (btn) btn.classList.add('loading');

    try {
      await this.engine.fetchAll();
      this._applyDataScope(); // البيانات الجديدة كاملة — نعيد تقييدها بنطاق المستشار
      this.renderCurrentView();
      this.updateLastFetchTime();
      this.showToast('تم تحديث البيانات');
    } catch (err) {
      this.showToast('خطأ في التحديث');
    } finally {
      if (btn) btn.classList.remove('loading');
    }
  }

  setupAutoRefresh() {
    // إلغاء أي interval سابق لمنع التراكم
    if (this._refreshInterval) {
      clearInterval(this._refreshInterval);
      this._refreshInterval = null;
    }
    if (CONFIG.autoRefreshMinutes > 0) {
      this._refreshInterval = setInterval(
        () => this.refresh(),
        CONFIG.autoRefreshMinutes * 60 * 1000
      );
    }
  }

  updateLastFetchTime() {
    const el = document.getElementById('last-update');
    if (el && this.engine.lastFetch) {
      el.textContent = 'آخر تحديث: ' + this.engine.lastFetch.toLocaleTimeString('ar-SA-u-nu-latn');
    }
  }

  showLoading(show) {
    const el = document.getElementById('loading-overlay');
    if (el) {
      if (show) el.classList.remove('hidden');
      else el.classList.add('hidden');
    }
  }

  showToast(message, type) {
    const toast = document.getElementById('toast');
    if (!toast) return;
    const isError = type ? type === 'error'
      : /خطأ|تعذّر|تعذر|فشل [1-9]|فشل(?! \d)|غير صحيحة|ليس لديك|غير متوفرة|لم تعد معتمدة|متاحة للمشرف فقط/.test(message);
    toast.textContent = message;
    toast.classList.toggle('error', isError);
    toast.classList.add('show');
    clearTimeout(this._toastTimer);
    // رسائل الخطأ تبقى وقتاً أطول لقراءتها
    this._toastTimer = setTimeout(() => toast.classList.remove('show'), isError ? 5000 : 3000);
  }

  /** تحويل قيمة input[type=date] "YYYY-MM-DD" إلى Date بالتوقيت المحلي (لا UTC) */
  _localDate(val) {
    const [y, m, d] = val.split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  // ==================== التحليلات ====================
  renderAnalytics() {
    const container = document.getElementById('view-analytics');
    const filter = this.getCurrentFilter();
    const heatmap = this.engine.getActivityHeatmap(filter);
    const weekly = this.engine.getWeeklyProgress(filter);
    const methods = this.engine.getMethodDistribution(filter);
    const projections = this.engine.getProjections(filter);
    const patterns = this.engine.getQualityPatterns(filter);

    let html = '';

    // خريطة النشاط
    const dayLabels = ['أحد', 'إثن', 'ثلا', 'أرب', 'خمي', 'جمع', 'سبت'];
    html += `
      <div class="heatmap-container">
        <div class="heatmap-title">خريطة النشاط (آخر 12 أسبوع)</div>
        <div class="heatmap-body">
          <div class="heatmap-days">
            ${dayLabels.map(d => `<span>${d}</span>`).join('')}
          </div>
          <div class="heatmap-grid">
            ${'<div class="heatmap-pad"></div>'.repeat(heatmap[0]?.dayOfWeek || 0)}
            ${heatmap.map(c => `<div class="heatmap-cell" data-level="${c.level}" data-tooltip="${c.hijriDate}: ${c.count} تنفيذ"></div>`).join('')}
          </div>
        </div>
        <div class="heatmap-legend">
          <span>أقل</span>
          ${[0, 1, 2, 3, 4].map(l => `<div class="heatmap-cell cell" data-level="${l}"></div>`).join('')}
          <span>أكثر</span>
        </div>
      </div>
    `;

    // رسم التقدم الأسبوعي
    html += `
      <div class="charts-row">
        <div class="chart-container">
          <div class="chart-title">التقدم الأسبوعي</div>
          <div class="chart-canvas"><canvas id="chart-weekly-progress"></canvas></div>
        </div>
        <div class="chart-container">
          <div class="chart-title">توزيع وسائل التنفيذ</div>
          <div class="chart-canvas"><canvas id="chart-methods"></canvas></div>
        </div>
      </div>
    `;

    // تحليل أنماط الجودة
    if (patterns.periodAnalysis.length > 0) {
      html += `
        <div class="charts-row">
          <div class="chart-container">
            <div class="chart-title">الجودة حسب الفترة</div>
            <div class="chart-canvas"><canvas id="chart-quality-period"></canvas></div>
          </div>
      `;
      if (patterns.topDeficiencies.length > 0) {
        html += `
          <div class="chart-container">
            <div class="chart-title">أبرز أسباب النقص</div>
            <div class="chart-canvas"><canvas id="chart-deficiencies"></canvas></div>
          </div>
        `;
      }
      html += '</div>';
    }

    // توقعات الإكمال
    html += `
      <div class="section-header">
        <h2 class="section-title">توقعات إكمال المستهدف</h2>
      </div>
      <div class="projection-cards">
    `;
    const jsDateToHijri = (d) => this.engine.hijriDisplayFromGregorian(
      `${d.getFullYear()}/${d.getMonth()+1}/${d.getDate()}`
    );

    projections.forEach(p => {
      let statusClass = '', statusText = '', dateText = '';
      if (p.status === 'completed') {
        statusClass = 'completed';
        statusText = 'مكتمل';
        dateText = '✅ تم الإكمال';
      } else if (p.status === 'on-track') {
        statusClass = 'on-track';
        statusText = 'على المسار';
        dateText = p.projectedDate ? jsDateToHijri(p.projectedDate) : '-';
      } else if (p.status === 'behind') {
        statusClass = 'behind';
        statusText = 'متأخر';
        dateText = p.projectedDate ? jsDateToHijri(p.projectedDate) : '-';
      } else {
        statusClass = '';
        statusText = 'بيانات غير كافية';
        dateText = '-';
      }
      html += `
        <div class="projection-card ${statusClass}">
          <div class="proj-team">${p.team} <span style="font-size:0.75rem;color:var(--text-light)">(${CONFIG.stages[p.stage]?.shortLabel || p.stage})</span></div>
          <div class="proj-date">${dateText}</div>
          <div class="proj-sub">${statusText} — ${p.executed}/${p.target} بطاقة${p.daysRemaining ? ` — ${p.daysRemaining} يوم متبقي` : ''}</div>
        </div>
      `;
    });
    html += '</div>';

    container.innerHTML = html;

    // رسم الأسبوعي
    this.destroyChart('chart-weekly-progress');
    const ctx1 = document.getElementById('chart-weekly-progress');
    if (ctx1) {
      this.charts['chart-weekly-progress'] = new Chart(ctx1, {
        type: 'line',
        data: {
          labels: weekly.map(w => w.label),
          datasets: [{
            label: 'عدد التنفيذات',
            data: weekly.map(w => w.count),
            borderColor: '#4A7EA5',
            backgroundColor: 'rgba(74,126,165,0.15)',
            fill: true,
            tension: 0.4,
            pointRadius: 5,
            pointBackgroundColor: '#4A7EA5',
          }],
        },
        options: {
          responsive: true,
          plugins: { legend: { display: false } },
          scales: { y: { beginAtZero: true } },
        },
      });
    }

    // رسم الوسائل
    this.destroyChart('chart-methods');
    const ctx2 = document.getElementById('chart-methods');
    if (ctx2 && methods.length > 0) {
      this.charts['chart-methods'] = new Chart(ctx2, {
        type: 'doughnut',
        data: {
          labels: methods.map(m => m.name),
          datasets: [{
            data: methods.map(m => m.count),
            backgroundColor: CONFIG.display.chartColors.slice(0, methods.length),
          }],
        },
        options: {
          responsive: true,
          plugins: { legend: { position: 'bottom', labels: { font: { family: 'Tajawal' } } } },
        },
      });
    }

    // رسم الجودة حسب الفترة
    this.destroyChart('chart-quality-period');
    const ctx3 = document.getElementById('chart-quality-period');
    if (ctx3 && patterns.periodAnalysis.length > 0) {
      this.charts['chart-quality-period'] = new Chart(ctx3, {
        type: 'bar',
        data: {
          labels: patterns.periodAnalysis.map(p => p.period),
          datasets: [{
            label: 'متوسط الجودة',
            data: patterns.periodAnalysis.map(p => p.avg.toFixed(1)),
            backgroundColor: patterns.periodAnalysis.map(p => this.engine.getQualityLevel(p.avg).color + 'CC'),
            borderColor: patterns.periodAnalysis.map(p => this.engine.getQualityLevel(p.avg).color),
            borderWidth: 1,
            borderRadius: 4,
          }],
        },
        options: {
          responsive: true,
          plugins: { legend: { display: false } },
          scales: { y: { beginAtZero: true, max: 10 } },
        },
      });
    }

    // رسم أسباب النقص
    this.destroyChart('chart-deficiencies');
    const ctx4 = document.getElementById('chart-deficiencies');
    if (ctx4 && patterns.topDeficiencies.length > 0) {
      this.charts['chart-deficiencies'] = new Chart(ctx4, {
        type: 'bar',
        data: {
          labels: patterns.topDeficiencies.map(d => d.reason.length > 24 ? d.reason.substring(0, 24) + '…' : d.reason),
          datasets: [{
            label: 'عدد المرات',
            data: patterns.topDeficiencies.map(d => d.count),
            backgroundColor: '#D95F5FCC',
            borderColor: '#D95F5F',
            borderWidth: 1,
            borderRadius: 4,
          }],
        },
        options: {
          responsive: true,
          indexAxis: 'y',
          plugins: { legend: { display: false } },
          scales: { x: { beginAtZero: true }, y: { ticks: { font: { family: 'Tajawal', size: 11 } } } },
        },
      });
    }
  }

  // ==================== المقارنة ====================
  renderComparison() {
    const container = document.getElementById('view-comparison');
    const semesters = CONFIG.semesters;

    // القيم الافتراضية
    if (!this._compSem1) this._compSem1 = semesters.length > 1 ? semesters[semesters.length - 2].id : semesters[0]?.id;
    if (!this._compSem2) this._compSem2 = semesters[semesters.length - 1]?.id;

    let html = `
      <div class="comparison-header">
        <select id="comp-sem1" onchange="app._compSem1=this.value; app.renderComparison()">
          ${semesters.map(s => `<option value="${s.id}" ${s.id === this._compSem1 ? 'selected' : ''}>${s.label}</option>`).join('')}
        </select>
        <span style="font-size:1.2rem;font-weight:700">مقابل</span>
        <select id="comp-sem2" onchange="app._compSem2=this.value; app.renderComparison()">
          ${semesters.map(s => `<option value="${s.id}" ${s.id === this._compSem2 ? 'selected' : ''}>${s.label}</option>`).join('')}
        </select>
      </div>
    `;

    if (this._compSem1 && this._compSem2) {
      const comp = this.engine.compareSemesters(this._compSem1, this._compSem2);
      const s1 = comp.sem1.stats, s2 = comp.sem2.stats;
      const q1 = s1.qualityDetails?.overall || 0, q2 = s2.qualityDetails?.overall || 0;

      const arrow = (v1, v2) => v2 > v1 ? '<span class="comp-arrow up">▲</span>' : v2 < v1 ? '<span class="comp-arrow down">▼</span>' : '<span class="comp-arrow neutral">━</span>';

      html += `
        <div class="comparison-cards">
          <div class="comparison-card">
            <div class="comp-label">إجمالي التنفيذ</div>
            <div class="comp-values">
              <span class="comp-val">${s1.totalExecutions}</span>
              ${arrow(s1.totalExecutions, s2.totalExecutions)}
              <span class="comp-val">${s2.totalExecutions}</span>
            </div>
          </div>
          <div class="comparison-card">
            <div class="comp-label">المستفيدون</div>
            <div class="comp-values">
              <span class="comp-val">${s1.totalBeneficiaries.toLocaleString('ar-SA-u-nu-latn')}</span>
              ${arrow(s1.totalBeneficiaries, s2.totalBeneficiaries)}
              <span class="comp-val">${s2.totalBeneficiaries.toLocaleString('ar-SA-u-nu-latn')}</span>
            </div>
          </div>
          <div class="comparison-card">
            <div class="comp-label">الفرق النشطة</div>
            <div class="comp-values">
              <span class="comp-val">${s1.activeTeams}</span>
              ${arrow(s1.activeTeams, s2.activeTeams)}
              <span class="comp-val">${s2.activeTeams}</span>
            </div>
          </div>
          <div class="comparison-card">
            <div class="comp-label">متوسط الجودة</div>
            <div class="comp-values">
              <span class="comp-val">${q1 ? q1.toFixed(1) : '-'}</span>
              ${arrow(q1, q2)}
              <span class="comp-val">${q2 ? q2.toFixed(1) : '-'}</span>
            </div>
          </div>
        </div>
        <div class="charts-row">
          <div class="chart-container">
            <div class="chart-title">مقارنة إنجاز الفرق بين الفصلين</div>
            <div class="chart-canvas"><canvas id="chart-comp-teams"></canvas></div>
          </div>
          <div class="chart-container">
            <div class="chart-title">مقارنة الجودة بين الفصلين</div>
            <div class="chart-canvas"><canvas id="chart-comp-quality"></canvas></div>
          </div>
        </div>
      `;

      container.innerHTML = html;

      // رسم مقارنة الفرق
      const allTeamNames = [...new Set([
        ...Object.values(CONFIG.teams).flat()
      ])];

      const getTeamExec = (stats, name) => {
        for (const s of Object.values(stats.stageStats)) {
          const t = s.teams.find(t => t.name === name);
          if (t) return t.executions;
        }
        return 0;
      };
      const getTeamQual = (stats, name) => {
        for (const s of Object.values(stats.stageStats)) {
          const t = s.teams.find(t => t.name === name);
          if (t && t.qualityAvg !== null) return t.qualityAvg;
        }
        return 0;
      };

      this.destroyChart('chart-comp-teams');
      const ctxT = document.getElementById('chart-comp-teams');
      if (ctxT) {
        this.charts['chart-comp-teams'] = new Chart(ctxT, {
          type: 'bar',
          data: {
            labels: allTeamNames,
            datasets: [
              { label: comp.sem1.label, data: allTeamNames.map(n => getTeamExec(s1, n)), backgroundColor: '#4A7EA5CC', borderColor: '#4A7EA5', borderWidth: 1, borderRadius: 4 },
              { label: comp.sem2.label, data: allTeamNames.map(n => getTeamExec(s2, n)), backgroundColor: '#6FA96CCC', borderColor: '#6FA96C', borderWidth: 1, borderRadius: 4 },
            ],
          },
          options: {
            responsive: true,
            plugins: { legend: { labels: { font: { family: 'Tajawal' } } } },
            scales: { y: { beginAtZero: true }, x: { ticks: { font: { family: 'Tajawal' } } } },
          },
        });
      }

      this.destroyChart('chart-comp-quality');
      const ctxQ = document.getElementById('chart-comp-quality');
      if (ctxQ) {
        this.charts['chart-comp-quality'] = new Chart(ctxQ, {
          type: 'bar',
          data: {
            labels: allTeamNames,
            datasets: [
              { label: comp.sem1.label, data: allTeamNames.map(n => getTeamQual(s1, n)), backgroundColor: '#2196F3CC', borderColor: '#2196F3', borderWidth: 1, borderRadius: 4 },
              { label: comp.sem2.label, data: allTeamNames.map(n => getTeamQual(s2, n)), backgroundColor: '#4CAF50CC', borderColor: '#4CAF50', borderWidth: 1, borderRadius: 4 },
            ],
          },
          options: {
            responsive: true,
            plugins: { legend: { labels: { font: { family: 'Tajawal' } } } },
            scales: { y: { beginAtZero: true, max: 10 }, x: { ticks: { font: { family: 'Tajawal' } } } },
          },
        });
      }
    } else {
      container.innerHTML = html;
    }
  }

  // ==================== البحث الشامل ====================
  renderSearch() {
    const container = document.getElementById('view-search');
    const query = this._searchQuery || '';
    const recentSearches = JSON.parse(localStorage.getItem('baraa_recent_searches') || '[]');

    let html = `
      <div class="search-container">
        <input type="text" class="search-box" placeholder="ابحث عن فريق، بطاقة، منفذ..."
          value="${query.replace(/"/g, '&quot;')}"
          oninput="app._searchQuery=this.value; app._searchDebounce()"
          id="global-search-input">
    `;

    if (!query && recentSearches.length > 0) {
      // تهريب HTML لمنع XSS عند حقن نص المستخدم داخل innerHTML
      const esc = (str) => String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
      html += `
        <div class="recent-searches">
          <div class="recent-label">عمليات بحث سابقة</div>
          <div class="recent-tags">
            ${recentSearches.map(s => `<button class="recent-tag" data-search="${esc(s)}">${esc(s)}</button>`).join('')}
          </div>
        </div>
      `;
    }
    html += '</div>';

    if (query.length >= 2) {
      // حفظ البحث
      this._saveRecentSearch(query);

      const col = CONFIG.executionColumns;
      const filter = this.getCurrentFilter();

      // بحث في الفرق
      const allTeams = Object.values(CONFIG.teams).flat();
      const matchedTeams = allTeams.filter(t => t.includes(query));
      if (matchedTeams.length > 0) {
        html += `<div class="search-results-section"><div class="section-label">الفرق (${matchedTeams.length})</div>`;
        matchedTeams.forEach(t => {
          const stage = Object.entries(CONFIG.teams).find(([s, teams]) => teams.includes(t));
          html += `
            <div class="search-result-item" onclick="app.showTeamDetail('${t}')">
              <div class="result-icon">👥</div>
              <div class="result-text">
                <div class="result-title">${t}</div>
                <div class="result-sub">${stage ? CONFIG.stages[stage[0]]?.label : ''}</div>
              </div>
            </div>
          `;
        });
        html += '</div>';
      }

      // بحث في البطاقات
      const execRows = this.engine.filterExecution({ filter });
      const matchedCards = new Map();
      execRows.forEach(row => {
        const card = row[col.card];
        if (card && card.includes(query) && !matchedCards.has(card)) {
          matchedCards.set(card, { name: card, team: row[col.team], executor: row[col.executor] });
        }
      });
      if (matchedCards.size > 0) {
        html += `<div class="search-results-section"><div class="section-label">البطاقات (${matchedCards.size})</div>`;
        matchedCards.forEach(c => {
          html += `
            <div class="search-result-item" onclick="app.showTeamDetail('${c.team}')">
              <div class="result-icon">📋</div>
              <div class="result-text">
                <div class="result-title">${c.name}</div>
                <div class="result-sub">فريق ${c.team}</div>
              </div>
            </div>
          `;
        });
        html += '</div>';
      }

      // بحث في المنفذين
      const matchedExecutors = new Map();
      execRows.forEach(row => {
        const executor = row[col.executor];
        if (executor && executor.includes(query) && !matchedExecutors.has(executor)) {
          matchedExecutors.set(executor, { name: executor, team: row[col.team], card: row[col.card] });
        }
      });
      if (matchedExecutors.size > 0) {
        html += `<div class="search-results-section"><div class="section-label">المنفذون (${matchedExecutors.size})</div>`;
        matchedExecutors.forEach(e => {
          html += `
            <div class="search-result-item" onclick="app.showTeamDetail('${e.team}')">
              <div class="result-icon">🧑</div>
              <div class="result-text">
                <div class="result-title">${e.name}</div>
                <div class="result-sub">فريق ${e.team} — ${e.card || ''}</div>
              </div>
            </div>
          `;
        });
        html += '</div>';
      }

      if (matchedTeams.length === 0 && matchedCards.size === 0 && matchedExecutors.size === 0) {
        html += '<div class="empty-state"><div class="empty-icon">🔍</div><div class="empty-text">لم يتم العثور على نتائج</div></div>';
      }
    } else if (query.length > 0) {
      html += '<div class="empty-state"><div class="empty-text">أدخل حرفين على الأقل للبحث</div></div>';
    }

    container.innerHTML = html;
    // ربط أزرار البحث السابق عبر event delegation (بديل آمن عن onclick inline)
    container.querySelectorAll('.recent-tag').forEach(btn => {
      btn.addEventListener('click', () => {
        this._searchQuery = btn.getAttribute('data-search') || '';
        this.renderSearch();
      });
    });
    // إبقاء التركيز على حقل البحث
    const input = document.getElementById('global-search-input');
    if (input) { input.focus(); input.selectionStart = input.selectionEnd = input.value.length; }
  }

  _searchDebounce() {
    clearTimeout(this._searchTimer);
    this._searchTimer = setTimeout(() => this.renderSearch(), 250);
  }

  _saveRecentSearch(q) {
    if (!q || q.length < 2) return;
    let recent = JSON.parse(localStorage.getItem('baraa_recent_searches') || '[]');
    recent = recent.filter(s => s !== q);
    recent.unshift(q);
    if (recent.length > 8) recent = recent.slice(0, 8);
    localStorage.setItem('baraa_recent_searches', JSON.stringify(recent));
  }

  // ==================== التنبيهات ====================
  renderAlerts() {
    const container = document.getElementById('view-alerts');
    const alerts = this.engine.getSmartAlerts(this.getCurrentFilter());

    const warnings = alerts.filter(a => a.type === 'warning');
    const achievements = alerts.filter(a => a.type === 'achievement');
    const infos = alerts.filter(a => a.type === 'info');

    let html = `
      <div class="alerts-summary">
        <div class="alert-summary-card">
          <div class="alert-icon">⚠️</div>
          <div class="alert-count" style="color:var(--danger)">${warnings.length}</div>
          <div class="alert-label">تحتاج متابعة</div>
        </div>
        <div class="alert-summary-card">
          <div class="alert-icon">🏆</div>
          <div class="alert-count" style="color:var(--accent)">${achievements.length}</div>
          <div class="alert-label">إنجازات</div>
        </div>
        <div class="alert-summary-card">
          <div class="alert-icon">📊</div>
          <div class="alert-count" style="color:var(--primary)">${infos.length}</div>
          <div class="alert-label">معلومات</div>
        </div>
      </div>
    `;

    if (alerts.length === 0) {
      html += '<div class="empty-state"><div class="empty-icon">✅</div><div class="empty-text">لا توجد تنبيهات — جميع الفرق تسير بشكل جيد</div></div>';
    }

    if (warnings.length > 0) {
      html += '<div class="section-header"><h2 class="section-title">تحتاج متابعة</h2></div>';
      warnings.forEach(a => {
        html += `<div class="alert-item warning">
          <div class="alert-item-icon">${a.icon}</div>
          <div class="alert-item-content">
            <div class="alert-item-msg">${a.message}</div>
            <div class="alert-item-detail">${a.detail}</div>
          </div>
        </div>`;
      });
    }

    if (achievements.length > 0) {
      html += '<div class="section-header" style="margin-top:24px"><h2 class="section-title">إنجازات</h2></div>';
      achievements.forEach(a => {
        html += `<div class="alert-item achievement">
          <div class="alert-item-icon">${a.icon}</div>
          <div class="alert-item-content">
            <div class="alert-item-msg">${a.message}</div>
            <div class="alert-item-detail">${a.detail}</div>
          </div>
        </div>`;
      });
    }

    if (infos.length > 0) {
      html += '<div class="section-header" style="margin-top:24px"><h2 class="section-title">معلومات</h2></div>';
      infos.forEach(a => {
        html += `<div class="alert-item info">
          <div class="alert-item-icon">${a.icon}</div>
          <div class="alert-item-content">
            <div class="alert-item-msg">${a.message}</div>
            <div class="alert-item-detail">${a.detail}</div>
          </div>
        </div>`;
      });
    }

    container.innerHTML = html;
  }

  // ==================== لوحة التحكم (Admin) ====================
  renderAdmin() {
    const container = document.getElementById('view-admin');
    const tab = this._adminTab || 'targets';

    // التبويبات الفرعية
    const tabs = [
      { id: 'targets', label: '🎯 المستهدفات', icon: '' },
      { id: 'teams', label: '👥 الفرق', icon: '' },
      { id: 'semesters', label: '📅 الفصول', icon: '' },
      { id: 'roles', label: '🔐 الصلاحيات', icon: '' },
      { id: 'dataentry', label: '📝 إدخال البيانات', icon: '' },
      { id: 'visits', label: '📅 إسناد الزيارات', icon: '' },
      { id: 'backup', label: '💾 النسخ الاحتياطي', icon: '' },
      { id: 'notifications', label: '🔔 سجل الإشعارات', icon: '' },
    ];

    let html = `
      <div class="sub-tabs" style="margin-bottom:20px">
        ${tabs.map(t => `<button class="sub-tab ${t.id === tab ? 'active' : ''}" onclick="app._adminTab='${t.id}'; app.renderAdmin()">${t.label}</button>`).join('')}
      </div>
    `;

    // شريط المستخدم الحالي
    html += this._renderUserBar();

    switch (tab) {
      case 'targets': html += this._renderAdminTargets(); break;
      case 'teams': html += this._renderAdminTeams(); break;
      case 'semesters': html += this._renderAdminSemesters(); break;
      case 'roles': html += this._renderAdminRoles(); break;
      case 'dataentry': html += this._renderDataEntry(); break;
      case 'visits': html += this._renderAdminVisits(); break;
      case 'backup': html += this._renderAdminBackup(); break;
      case 'notifications': html += this._renderAdminNotifications(); break;
    }

    container.innerHTML = html;
    // السجل يُجلب من Apps Script عند أول فتح للتبويب
    if (tab === 'notifications' && !this._notifLog && !this._notifLoading) this._loadNotifications();
    if (tab === 'visits') {
      this._initVisitMap();
      this._bindVisitPaste();
      if (!this._visitSchedule && !this._visitLoading) this._loadVisitSchedule();
    } else if (this._visitMap) {
      this._visitMap.remove();
      this._visitMap = null;
    }
  }

  _renderUserBar() {
    const user = this._currentUser;
    if (!user) {
      return `
        <div class="admin-notice" style="background:rgba(74,126,165,0.1);border-color:rgba(74,126,165,0.3);color:#2E6080">
          👤 لم يتم تسجيل الدخول — الوضع الافتراضي (مشرف).
          <a href="javascript:void(0)" onclick="app._showLoginDialog()" style="color:var(--primary);font-weight:600;margin-right:8px">تسجيل الدخول</a>
        </div>
      `;
    }
    const roleLabels = App.ROLE_LABELS;
    const scopeLabel = App.scopeLabel(user.team);
    return `
      <div class="admin-notice" style="background:rgba(111,169,108,0.1);border-color:rgba(111,169,108,0.3);color:#3D7A62">
        👤 مرحباً <strong>${user.name}</strong> — ${roleLabels[user.role] || user.role}
        ${user.role === 'consultant' && scopeLabel ? ` — <strong>${scopeLabel}</strong>` : ''}
        <a href="javascript:void(0)" onclick="app._logout()" style="color:var(--danger);font-weight:600;margin-right:12px">تسجيل الخروج</a>
        <a href="javascript:void(0)" onclick="app._switchUser()" style="color:var(--primary);font-weight:600;margin-right:8px">تبديل المستخدم</a>
      </div>
    `;
  }

  // ---------- تبويب سجل الإشعارات ----------
  /** تهريب النص قبل إدراجه في HTML — محتوى الإشعارات قادم من إدخالات النماذج */
  static esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, c => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  static NOTIF_KINDS = {
    execution: { label: 'تنفيذ', icon: '📋' },
    visit:     { label: 'زيارة جودة', icon: '🔎' },
    test:      { label: 'تجريبي', icon: '🧪' },
  };

  _renderAdminNotifications() {
    const log = this._notifLog;
    let html = `
      <div class="admin-section">
        <div class="admin-title" style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
          <span>🔔 سجل الإشعارات</span>
          <button class="admin-btn outline" onclick="app._loadNotifications()" ${this._notifLoading ? 'disabled' : ''}>
            ${this._notifLoading ? '⏳ جارٍ التحميل…' : '↺ تحديث السجل'}
          </button>
        </div>
        <div class="admin-notice">
          كل إشعار فوري يُرسَل إلى تطبيق iOS عند إدخال تنفيذ أو زيارة جودة.
          <strong>المستلمون</strong> هم من تشملهم صلاحياتهم (المشرفون + المستشارون المسند إليهم الفريق أو مرحلته) —
          يصلهم الإشعار على الأجهزة المسجّل فيها دخولهم بالتطبيق.
        </div>
    `;

    if (this._notifError) {
      html += `<div class="admin-notice" style="border-right-color:var(--danger);background:rgba(255,107,157,0.08)">
        ❌ تعذّر جلب السجل: ${App.esc(this._notifError)}<br>
        <span style="font-size:0.84rem">تأكد من نشر نسخة جديدة من Apps Script تتضمن سجل الإشعارات.</span>
      </div>`;
    }

    if (!log) {
      html += `<div class="empty-state"><div class="empty-icon">⏳</div><div class="empty-text">جارٍ تحميل السجل…</div></div></div>`;
      return html;
    }

    if (log.length === 0) {
      html += `<div class="empty-state">
        <div class="empty-icon">🔕</div>
        <div class="empty-text">لم يُرسَل أي إشعار بعد</div>
        <div class="empty-sub">سيظهر هنا كل إشعار فور إرساله عند إدخال تنفيذ أو زيارة جديدة</div>
      </div></div>`;
      return html;
    }

    // ملخّص
    const startOfToday = new Date(); startOfToday.setHours(0, 0, 0, 0);
    const today = log.filter(n => new Date(n.sentAt) >= startOfToday).length;
    const failed = log.filter(n => n.status !== 'ok').length;
    const last = log[0];
    const fmt = n => n.toLocaleString('ar-SA-u-nu-latn');
    html += `
      <div class="stats-grid">
        <div class="stat-card">
          <span class="stat-icon">📨</span>
          <div class="stat-label">إجمالي الإشعارات</div>
          <div class="stat-value">${fmt(this._notifTotal || log.length)}</div>
          ${this._notifTotal > log.length ? `<div class="stat-sub">المعروض أحدث ${fmt(log.length)}</div>` : ''}
        </div>
        <div class="stat-card accent">
          <span class="stat-icon">📅</span>
          <div class="stat-label">إشعارات اليوم</div>
          <div class="stat-value">${fmt(today)}</div>
        </div>
        <div class="stat-card ${failed ? 'danger' : ''}">
          <span class="stat-icon">${failed ? '⚠️' : '✅'}</span>
          <div class="stat-label">إرسال فاشل</div>
          <div class="stat-value">${fmt(failed)}</div>
          <div class="stat-sub">${failed ? 'راجع تفاصيل الخطأ في الجدول' : 'كل الإشعارات أُرسلت بنجاح'}</div>
        </div>
        <div class="stat-card warning">
          <span class="stat-icon">🕒</span>
          <div class="stat-label">آخر إشعار</div>
          <div class="stat-value" style="font-size:1.15rem">${App.esc(this._relativeTime(last.sentAt))}</div>
          <div class="stat-sub">${App.esc(last.team ? 'فريق ' + last.team : last.title)}</div>
        </div>
      </div>
    `;

    // الفلاتر
    const f = this._notifFilter;
    const teams = [...new Set(log.map(n => n.team).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ar'));
    const opt = (value, label, current) => `<option value="${App.esc(value)}" ${value === current ? 'selected' : ''}>${App.esc(label)}</option>`;
    html += `
      <div class="admin-grid" style="margin-bottom:8px">
        <div class="admin-input-group">
          <label>بحث</label>
          <input type="search" placeholder="بطاقة، مُدخِل، مستلم…" value="${App.esc(f.q)}"
                 oninput="app._notifFilter.q=this.value; app._renderNotifResults()">
        </div>
        <div class="admin-input-group">
          <label>النوع</label>
          <select onchange="app._notifFilter.kind=this.value; app._renderNotifResults()">
            ${opt('', 'الكل', f.kind)}
            ${Object.entries(App.NOTIF_KINDS).map(([k, v]) => opt(k, `${v.icon} ${v.label}`, f.kind)).join('')}
          </select>
        </div>
        <div class="admin-input-group">
          <label>الفريق</label>
          <select onchange="app._notifFilter.team=this.value; app._renderNotifResults()">
            ${opt('', 'كل الفرق', f.team)}
            ${teams.map(t => opt(t, t, f.team)).join('')}
          </select>
        </div>
        <div class="admin-input-group">
          <label>الحالة</label>
          <select onchange="app._notifFilter.status=this.value; app._renderNotifResults()">
            ${opt('', 'الكل', f.status)}
            ${opt('ok', '✅ أُرسل', f.status)}
            ${opt('error', '❌ فشل', f.status)}
          </select>
        </div>
      </div>
      <div id="notif-results">${this._notifResultsHTML()}</div>
    </div>`;
    return html;
  }

  /** إعادة رسم الجدول فقط — حتى لا يفقد حقل البحث التركيز أثناء الكتابة */
  _renderNotifResults() {
    const el = document.getElementById('notif-results');
    if (el) el.innerHTML = this._notifResultsHTML();
  }

  _notifResultsHTML() {
    const f = this._notifFilter;
    const q = f.q.trim();
    const rows = (this._notifLog || []).filter(n =>
      (!f.kind || n.kind === f.kind)
      && (!f.team || n.team === f.team)
      && (!f.status || (f.status === 'ok' ? n.status === 'ok' : n.status !== 'ok'))
      && (!q || [n.title, n.body, n.team, n.stage, n.submittedBy, n.recipients].some(v => String(v).includes(q))));

    if (rows.length === 0) {
      return `<div class="empty-state"><div class="empty-icon">🔍</div><div class="empty-text">لا إشعارات مطابقة للفلتر</div></div>`;
    }

    const body = rows.map(n => {
      const kind = App.NOTIF_KINDS[n.kind] || { label: n.kind, icon: '🔔' };
      const sent = new Date(n.sentAt);
      const ok = n.status === 'ok';
      const recipients = n.recipients ? n.recipients.split('، ') : [];
      return `
        <tr>
          <td style="white-space:nowrap">
            <div style="font-weight:600">${App.esc(this._relativeTime(n.sentAt))}</div>
            <div style="font-size:0.76rem;color:var(--text-light)">${isNaN(sent) ? App.esc(n.sentAt) : sent.toLocaleString('ar-SA-u-nu-latn-ca-gregory', { dateStyle: 'medium', timeStyle: 'short' })}</div>
          </td>
          <td style="white-space:nowrap">${kind.icon} ${App.esc(kind.label)}</td>
          <td>
            ${n.team ? `<div style="font-weight:600">${App.esc(n.team)}</div>` : '—'}
            ${n.stage ? `<div style="font-size:0.76rem;color:var(--text-light)">${App.esc('المرحلة ' + n.stage)}</div>` : ''}
          </td>
          <td style="min-width:220px">
            <div style="font-weight:600">${App.esc(n.title)}</div>
            <div style="font-size:0.8rem;color:var(--text-light)">${App.esc(n.body)}</div>
          </td>
          <td>
            ${n.submittedBy ? App.esc(n.submittedBy) : '—'}
            ${n.sourceRow ? `<div style="font-size:0.76rem;color:var(--text-light)">صف ${App.esc(n.sourceRow)} في الجدول</div>` : ''}
          </td>
          <td style="min-width:160px">
            ${recipients.length === 0 ? '<span style="color:var(--warning)">لا أحد ضمن الصلاحيات</span>' : `
              <details>
                <summary style="cursor:pointer;font-weight:600">👥 ${recipients.length.toLocaleString('ar-SA-u-nu-latn')} مستلم</summary>
                <ul style="margin:6px 0 0;padding-right:18px;font-size:0.8rem">
                  ${recipients.map(r => `<li>${App.esc(r)}</li>`).join('')}
                </ul>
              </details>`}
          </td>
          <td style="white-space:nowrap">
            ${ok
              ? `<span style="color:var(--accent);font-weight:700">✅ أُرسل</span>
                 <div style="font-size:0.76rem;color:var(--text-light)">خلال ${n.durationSec.toLocaleString('ar-SA-u-nu-latn')} ث</div>`
              : `<span style="color:var(--danger);font-weight:700">❌ فشل</span>
                 ${n.error ? `<details><summary style="cursor:pointer;font-size:0.76rem">التفاصيل</summary>
                   <div style="font-size:0.76rem;max-width:260px;word-break:break-word">${App.esc(n.error)}</div></details>` : ''}`}
          </td>
        </tr>`;
    }).join('');

    return `
      <div style="font-size:0.82rem;color:var(--text-light);margin-top:10px">${rows.length.toLocaleString('ar-SA-u-nu-latn')} إشعار</div>
      <div style="overflow-x:auto">
        <table class="admin-table">
          <thead>
            <tr><th>وقت الإرسال</th><th>النوع</th><th>الفريق</th><th>الإشعار</th><th>المُدخِل</th><th>المستلمون</th><th>الحالة</th></tr>
          </thead>
          <tbody>${body}</tbody>
        </table>
      </div>`;
  }

  /** "قبل ٥ دقائق" — بأرقام لاتينية كبقية المنصة */
  _relativeTime(iso) {
    const date = new Date(iso);
    if (isNaN(date)) return String(iso || '');
    const seconds = Math.round((date - Date.now()) / 1000);
    const rtf = new Intl.RelativeTimeFormat('ar-SA-u-nu-latn', { numeric: 'auto' });
    const units = [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]];
    for (const [unit, size] of units) {
      if (Math.abs(seconds) >= size) return rtf.format(Math.round(seconds / size), unit);
    }
    return 'الآن';
  }

  async _loadNotifications() {
    const scriptURL = CONFIG.sheets.users?.scriptURL;
    if (!scriptURL) return;
    this._notifLoading = true;
    this._notifError = '';
    if (this._adminTab === 'notifications') this.renderAdmin();

    const result = await this._callScript(`${scriptURL}?action=getNotifications&limit=500`);
    this._notifLoading = false;
    if (result.ok && Array.isArray(result.data?.notifications)) {
      this._notifLog = result.data.notifications;
      this._notifTotal = result.data.total || this._notifLog.length;
    } else {
      this._notifError = result.error || result.data?.message
        || (result.data?.status === 'unknown_action' ? 'نسخة Apps Script المنشورة قديمة' : 'استجابة غير متوقعة');
      if (!this._notifLog) this._notifLog = [];
    }
    if (this._adminTab === 'notifications' && this.currentView === 'admin') this.renderAdmin();
  }

  // ---------- تبويب إسناد الزيارات ----------
  // المشرف يسند زيارة جودة لمستشار أو مشرف: يصل الزائرَ إشعار فوري في تطبيق iOS،
  // وتذكير صباح يوم الزيارة وقبل الموعد (مشغّل checkVisitReminders في Apps Script).
  // المواعيد نفسها التي يُسندها المشرف من التطبيق — مصدرها تبويب visits_schedule.
  // اسم البطاقة والموقع والمرفق اختيارية عند الإسناد، وتظهر شارة "ينقصها" حتى تُستكمل.

  static VISIT_STATUS = {
    scheduled: { label: 'مجدولة', icon: '🗓️', color: 'var(--pulse-teal)' },
    done:      { label: 'منفّذة', icon: '✅', color: 'var(--accent)' },
    notHeld:   { label: 'لم تُقم', icon: '⛔', color: 'var(--danger)' },
    cancelled: { label: 'ملغاة', icon: '🚫', color: 'var(--text-light)' },
  };

  static VISIT_REMINDERS = [
    [0, 'بلا تذكير'], [15, 'قبل 15 دقيقة'], [30, 'قبل 30 دقيقة'], [60, 'قبل ساعة'],
    [120, 'قبل ساعتين'], [180, 'قبل 3 ساعات'], [1440, 'قبل يوم'],
  ];

  static VISIT_ATTACHMENT_MAX = 10 * 1024 * 1024;
  static RIYADH = [24.7136, 46.6753];

  static emptyVisitForm() {
    return {
      editingId: '', team: '', assignee: '', when: '', reminder: 60, notes: '',
      cardName: '', location: null, existingAttachment: null, newAttachment: null, removeAttachment: false,
    };
  }

  /** موعد بالتقويم الهجري (أم القرى). arabicDigits لنص الإشعار ليطابق ما يرسله التطبيق */
  static hijriDateTime(value, arabicDigits = false) {
    const date = value instanceof Date ? value : new Date(value);
    if (isNaN(date)) return String(value || '');
    return new Intl.DateTimeFormat(`ar-SA-u-ca-islamic-umalqura-nu-${arabicDigits ? 'arab' : 'latn'}`, {
      weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit',
    }).format(date);
  }

  /** ما ينقص الموعد من بيانات البطاقة والموقع والمرفق */
  static visitMissing(v) {
    const missing = [];
    if (!v.cardName) missing.push('اسم البطاقة');
    if (!v.location) missing.push('الموقع');
    if (!v.attachment) missing.push('مرفق البطاقة');
    return missing;
  }

  static completenessBadge(missing) {
    return missing.length
      ? `<span class="visit-badge warn" title="يمكن استكمالها بتعديل الموعد">⚠️ ينقصها: ${App.esc(missing.join('، '))}</span>`
      : `<span class="visit-badge ok">✔ مكتملة البيانات</span>`;
  }

  static mapsURL(loc) {
    return `https://www.google.com/maps/search/?api=1&query=${loc.lat},${loc.lng}`;
  }

  /** كل المستشارين والمشرفين — الإسناد غير مقيّد بنطاق الزائر، المستشارون أولاً */
  _visitAssignees() {
    return this._sharedUsers
      .filter(u => u.role && u.username)
      .sort((a, b) => (a.role === b.role ? a.name.localeCompare(b.name, 'ar') : a.role === 'consultant' ? -1 : 1));
  }

  _visitAssigneeOptions() {
    const f = this._visitForm;
    const list = this._visitAssignees();
    const head = '<option value="">اختر الزائر</option>';
    return head + list.map(u => `<option value="${App.esc(u.username)}" ${u.username === f.assignee ? 'selected' : ''}>
      ${App.esc(u.name)} · ${App.esc((App.ROLE_LABELS[u.role] || u.role).replace(/^\S+\s/, ''))}</option>`).join('');
  }

  /** أسماء البطاقات الواردة في سجلات التنفيذ — مقترحات لحقل اسم البطاقة */
  _knownCardNames() {
    const col = CONFIG.executionColumns.card;
    const names = new Set();
    (this.engine.executionData || []).forEach(row => {
      const name = String(row[col] || '').trim();
      if (name) names.add(name);
    });
    return [...names].sort((a, b) => a.localeCompare(b, 'ar'));
  }

  _renderAdminVisits() {
    const f = this._visitForm;
    const editing = f.editingId ? (this._visitSchedule || []).find(v => v.id === f.editingId) : null;
    const teams = this._fullTeams();
    const teamOptions = Object.keys(teams).sort().map(stage => `
      <optgroup label="${App.esc((CONFIG.stages[stage] || {}).label || stage)}">
        ${(teams[stage] || []).map(t => `<option value="${App.esc(t)}" ${t === f.team ? 'selected' : ''}>${App.esc(t)}</option>`).join('')}
      </optgroup>`).join('');
    const minWhen = this._localDateTimeValue(new Date());

    let html = `
      <div class="admin-section" id="visit-form-section">
        <div class="admin-title">${editing ? `✏️ تعديل موعد فريق ${App.esc(editing.team)}` : '📅 إسناد زيارة جودة'}</div>
        <div class="admin-notice">
          ${editing
            ? 'يصل الزائرَ إشعار فوري في التطبيق يبيّن ما تغيّر تحديداً فور الحفظ.'
            : `يصل الزائرَ إشعار فوري في تطبيق بارع لحظة الإسناد، ثم <strong>تذكير صباح يوم الزيارة</strong> (7 ص)
               و<strong>تذكير قبل الموعد</strong> بالمدة المحددة. اسم البطاقة والموقع والمرفق اختيارية الآن ويمكن استكمالها لاحقاً بالتعديل.`}
        </div>
        <div class="admin-grid">
          <div class="admin-input-group">
            <label>الفريق</label>
            <select onchange="app._onVisitTeamChange(this.value)">
              <option value="">اختر الفريق</option>
              ${teamOptions}
            </select>
          </div>
          <div class="admin-input-group">
            <label>الزائر</label>
            <select id="visit-assignee" onchange="app._visitForm.assignee=this.value">
              ${this._visitAssigneeOptions()}
            </select>
          </div>
          <div class="admin-input-group">
            <label>الموعد</label>
            <input type="datetime-local" min="${minWhen}" value="${App.esc(f.when)}"
                   oninput="app._visitForm.when=this.value; app._updateVisitWhenPreview()">
            <div id="visit-when-preview" style="font-size:0.8rem;color:var(--text-light)">${this._visitWhenPreview()}</div>
          </div>
          <div class="admin-input-group">
            <label>التذكير</label>
            <select onchange="app._visitForm.reminder=Number(this.value)">
              ${App.VISIT_REMINDERS.map(([m, label]) => `<option value="${m}" ${m === f.reminder ? 'selected' : ''}>${label}</option>`).join('')}
            </select>
          </div>
          <div class="admin-input-group">
            <label>اسم البطاقة</label>
            <input type="text" list="visit-card-names" maxlength="200" placeholder="اختر من البطاقات أو اكتب الاسم"
                   value="${App.esc(f.cardName)}" oninput="app._visitForm.cardName=this.value">
            <datalist id="visit-card-names">
              ${this._knownCardNames().map(c => `<option value="${App.esc(c)}"></option>`).join('')}
            </datalist>
          </div>
          <div class="admin-input-group">
            <label>مرفق البطاقة (صورة أو PDF حتى 10 ميغابايت)</label>
            <div id="visit-attachment-box">${this._visitAttachmentHTML()}</div>
          </div>
          <div class="admin-input-group" style="grid-column:1/-1">
            <label>موقع الزيارة</label>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <input type="search" id="visit-place-query" style="flex:1;min-width:220px"
                     placeholder="ابحث عن مكان، أو الصق رابط خرائط Google أو إحداثيات"
                     onkeydown="if(event.key==='Enter'){event.preventDefault();app._searchVisitPlace()}">
              <button class="admin-btn outline" type="button" onclick="app._searchVisitPlace()">🔎 بحث</button>
            </div>
            <div id="visit-place-results"></div>
            <div id="visit-map" class="visit-map"></div>
            <div id="visit-location-box">${this._visitLocationHTML()}</div>
          </div>
          <div class="admin-input-group" style="grid-column:1/-1">
            <label>ملاحظات للزائر (اختياري)</label>
            <textarea rows="4" maxlength="1000" class="visit-notes"
                      oninput="app._visitForm.notes=this.value">${App.esc(f.notes)}</textarea>
          </div>
        </div>
        <div id="visit-form-missing" style="margin-top:10px">${App.completenessBadge(this._visitFormMissing())}</div>
        <div class="admin-actions">
          <button class="admin-btn primary" onclick="app._submitVisitSchedule()" ${this._visitSaving ? 'disabled' : ''}>
            ${this._visitSaving ? '⏳ جارٍ الحفظ…' : editing ? '💾 حفظ التعديلات' : '📌 إسناد الزيارة'}
          </button>
          ${editing ? `<button class="admin-btn outline" onclick="app._cancelVisitEdit()">تراجع عن التعديل</button>` : ''}
        </div>
      </div>

      <div class="admin-section">
        <div class="admin-title" style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
          <span>🗓️ المواعيد</span>
          <button class="admin-btn outline" onclick="app._loadVisitSchedule()" ${this._visitLoading ? 'disabled' : ''}>
            ${this._visitLoading ? '⏳ جارٍ التحميل…' : '↺ تحديث'}
          </button>
        </div>
    `;

    if (this._visitError) {
      html += `<div class="admin-notice" style="border-right-color:var(--danger);background:rgba(255,107,157,0.08)">
        ❌ ${App.esc(this._visitError)}<br>
        <span style="font-size:0.84rem">تأكد من نشر نسخة جديدة من Apps Script تتضمن إسناد الزيارات.</span>
      </div>`;
    }

    const list = this._visitSchedule;
    if (!list) {
      html += `<div class="empty-state"><div class="empty-icon">⏳</div><div class="empty-text">جارٍ تحميل المواعيد…</div></div></div>`;
      return html;
    }

    const upcoming = list.filter(v => v.status === 'scheduled')
      .sort((a, b) => new Date(a.scheduledAt) - new Date(b.scheduledAt));
    const closed = list.filter(v => v.status !== 'scheduled')
      .sort((a, b) => new Date(b.scheduledAt) - new Date(a.scheduledAt)).slice(0, 30);

    html += `<h4 style="margin:6px 0 8px">القادمة والمتأخرة (${upcoming.length.toLocaleString('ar-SA-u-nu-latn')})</h4>`;
    html += upcoming.length
      ? this._visitTableHTML(upcoming, true)
      : `<div class="empty-state"><div class="empty-icon">🗓️</div><div class="empty-text">لا توجد مواعيد مجدولة</div></div>`;
    if (closed.length) {
      html += `<h4 style="margin:22px 0 8px">آخر المواعيد المنتهية</h4>${this._visitTableHTML(closed, false)}`;
    }
    html += `</div>`;
    return html;
  }

  _visitTableHTML(rows, active) {
    const reminderLabel = m => (App.VISIT_REMINDERS.find(([v]) => v === m) || [m, `قبل ${m} دقيقة`])[1];
    const body = rows.map(v => {
      const st = App.VISIT_STATUS[v.status] || App.VISIT_STATUS.scheduled;
      const overdue = v.status === 'scheduled' && new Date(v.scheduledAt) < new Date();
      const id = App.esc(v.id);
      return `
        <tr class="${v.id === this._visitForm.editingId ? 'visit-row-editing' : ''}">
          <td style="min-width:200px">
            <div style="font-weight:600">${App.esc(App.hijriDateTime(v.scheduledAt))}</div>
            <div style="font-size:0.76rem;color:var(--text-light);display:flex;gap:6px;align-items:center;flex-wrap:wrap">
              ${overdue ? '<span class="visit-status overdue">⏰ متأخرة</span>' : ''}${App.esc(this._relativeTime(v.scheduledAt))}</div>
            ${active ? `<div style="margin-top:4px">${App.completenessBadge(App.visitMissing(v))}</div>` : ''}
          </td>
          <td>
            <div style="font-weight:600">${App.esc(v.team)}</div>
            ${v.stage ? `<div style="font-size:0.76rem;color:var(--text-light)">${App.esc('المرحلة ' + v.stage)}</div>` : ''}
          </td>
          <td>${App.esc(v.assigneeName || v.assignee)}</td>
          <td style="min-width:150px">
            ${v.cardName ? `<div style="font-weight:600">${App.esc(v.cardName)}</div>` : '<span style="color:var(--text-light)">—</span>'}
            ${v.attachment ? `<a href="javascript:void(0)" style="font-size:0.8rem" onclick="app._openVisitAttachment('${id}')">
              ${v.attachment.mimeType === 'application/pdf' ? '📄' : '🖼️'} عرض المرفق</a>` : ''}
          </td>
          <td style="min-width:130px">
            ${v.location ? `<a href="${App.esc(App.mapsURL(v.location))}" target="_blank" rel="noopener">📍 ${App.esc(v.location.name || 'فتح الموقع')}</a>`
              : '<span style="color:var(--text-light)">—</span>'}
          </td>
          <td style="white-space:nowrap">${App.esc(reminderLabel(v.reminderMinutes))}</td>
          <td style="max-width:240px;font-size:0.82rem;white-space:pre-line">${v.notes ? App.esc(v.notes) : '—'}</td>
          <td style="white-space:nowrap">
            ${active
              ? `<button class="admin-btn outline" style="padding:6px 12px" onclick="app._editVisitSchedule('${id}')">✏️ تعديل</button>
                 <button class="admin-btn outline" style="padding:6px 12px" onclick="app._cancelVisitSchedule('${id}')">إلغاء</button>`
              : `<span class="visit-status ${App.esc(v.status)}">${st.icon} ${st.label}</span>`}
          </td>
        </tr>`;
    }).join('');
    return `
      <div style="overflow-x:auto">
        <table class="admin-table">
          <thead><tr><th>الموعد</th><th>الفريق</th><th>الزائر</th><th>البطاقة</th><th>الموقع</th><th>التذكير</th><th>ملاحظات</th><th>${active ? '' : 'الحالة'}</th></tr></thead>
          <tbody>${body}</tbody>
        </table>
      </div>`;
  }

  /** قيمة datetime-local بالتوقيت المحلي (yyyy-MM-ddTHH:mm) */
  _localDateTimeValue(date) {
    const pad = n => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  _visitWhenPreview() {
    const when = this._visitForm.when;
    return when ? `🌙 ${App.esc(App.hijriDateTime(new Date(when)))}` : 'التاريخ الهجري يظهر هنا بعد اختيار الموعد';
  }

  _updateVisitWhenPreview() {
    const el = document.getElementById('visit-when-preview');
    if (el) el.innerHTML = this._visitWhenPreview();
  }

  _visitFormMissing() {
    const f = this._visitForm;
    return App.visitMissing({
      cardName: f.cardName.trim(),
      location: f.location,
      attachment: f.newAttachment || (f.existingAttachment && !f.removeAttachment),
    });
  }

  /** تحديث أجزاء النموذج دون إعادة رسمه (يبقى التركيز والخريطة كما هما) */
  _refreshVisitFormParts() {
    const set = (id, html) => { const el = document.getElementById(id); if (el) el.innerHTML = html; };
    set('visit-attachment-box', this._visitAttachmentHTML());
    set('visit-location-box', this._visitLocationHTML());
    set('visit-form-missing', App.completenessBadge(this._visitFormMissing()));
  }

  _onVisitTeamChange(team) {
    const f = this._visitForm;
    f.team = team;
  }

  // --- المرفق ---
  _visitAttachmentHTML() {
    const f = this._visitForm;
    const current = f.newAttachment || (f.removeAttachment ? null : f.existingAttachment);
    const picker = `
      <label class="admin-btn outline" style="cursor:pointer">
        📎 ${current ? 'استبدال المرفق' : 'اختيار ملف'}
        <input type="file" accept="image/*,application/pdf" style="display:none" onchange="app._pickVisitAttachment(this.files[0]); this.value=''">
      </label>
      <button class="admin-btn outline" type="button" onclick="app._pasteVisitAttachment()"
              title="أو اضغط Ctrl+V / ⌘V في الصفحة">📋 لصق من الحافظة</button>`;
    if (!current) return picker;
    const icon = current.mimeType === 'application/pdf' ? '📄' : '🖼️';
    const view = f.newAttachment
      ? `<a href="javascript:void(0)" onclick="app._previewNewVisitAttachment()">${icon} ${App.esc(current.name)}</a> <span style="color:var(--pulse-teal);font-size:0.76rem">(جديد)</span>`
      : `<a href="javascript:void(0)" onclick="app._openAttachmentById('${App.esc(current.id)}')">${icon} ${App.esc(current.name)}</a>`;
    return `<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">${view}
      <button class="admin-btn outline" style="padding:6px 12px" type="button" onclick="app._removeVisitAttachment()">🗑️ حذف</button>
      ${picker}</div>`;
  }

  async _pickVisitAttachment(file) {
    if (!file) return;
    try {
      const isPDF = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
      let attachment;
      if (isPDF) {
        if (file.size > App.VISIT_ATTACHMENT_MAX) throw new Error('حجم المرفق يتجاوز 10 ميغابايت');
        attachment = { name: file.name, mimeType: 'application/pdf', data: await this._fileBase64(file) };
      } else if (file.type.startsWith('image/')) {
        attachment = await this._compressImage(file);
      } else {
        throw new Error('المرفق يجب أن يكون صورة أو ملف PDF');
      }
      this._visitForm.newAttachment = attachment;
      this._visitForm.removeAttachment = false;
      this._refreshVisitFormParts();
    } catch (err) {
      this.showToast(`❌ ${err.message}`);
    }
  }

  /** زر "لصق من الحافظة": صورة أو PDF منسوخ (يطلب المتصفح الإذن عند أول استخدام) */
  async _pasteVisitAttachment() {
    try {
      if (!navigator.clipboard?.read) throw new Error('unsupported');
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find(t => t.startsWith('image/') || t === 'application/pdf');
        if (!type) continue;
        const blob = await item.getType(type);
        const ext = type === 'application/pdf' ? 'pdf' : (type.split('/')[1] || 'png');
        return this._pickVisitAttachment(new File([blob], `البطاقة.${ext}`, { type }));
      }
      this.showToast('لا توجد صورة أو ملف PDF منسوخ في الحافظة');
    } catch {
      this.showToast('تعذّر قراءة الحافظة — اضغط Ctrl+V أو ⌘V في الصفحة للصق');
    }
  }

  /** اللصق بلوحة المفاتيح (Ctrl+V / ⌘V) في صفحة الإسناد: الملف المنسوخ يصبح مرفق البطاقة.
   *  النص يُلصق في الحقول كالمعتاد — يُعترض اللصق فقط إن حمل صورة أو PDF */
  _bindVisitPaste() {
    if (this._visitPasteBound) return;
    this._visitPasteBound = true;
    document.addEventListener('paste', e => {
      if (this.currentView !== 'admin' || this._adminTab !== 'visits') return;
      const file = [...(e.clipboardData?.files || [])]
        .find(f => f.type.startsWith('image/') || f.type === 'application/pdf');
      if (!file) return;
      e.preventDefault();
      this._pickVisitAttachment(file);
      this.showToast('📎 أُرفق الملف الملصوق');
    });
  }

  _removeVisitAttachment() {
    const f = this._visitForm;
    if (f.newAttachment) f.newAttachment = null;
    else f.removeAttachment = true;
    this._refreshVisitFormParts();
  }

  _fileBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
      reader.onerror = () => reject(new Error('تعذّر قراءة الملف'));
      reader.readAsDataURL(blob);
    });
  }

  /** الصور تُصغَّر (أطول ضلع 2000) وتُحوَّل إلى JPEG — كما في التطبيق */
  async _compressImage(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('تعذّر قراءة الصورة'));
        el.src = url;
      });
      const scale = Math.min(1, 2000 / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.naturalWidth * scale);
      canvas.height = Math.round(img.naturalHeight * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.75));
      if (!blob) throw new Error('تعذّر تجهيز الصورة');
      if (blob.size > App.VISIT_ATTACHMENT_MAX) throw new Error('حجم المرفق يتجاوز 10 ميغابايت');
      const base = file.name.replace(/\.[^.]+$/, '') || 'صورة البطاقة';
      return { name: `${base}.jpg`, mimeType: 'image/jpeg', data: await this._fileBase64(blob) };
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  _openBase64(data, mimeType) {
    const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: mimeType }));
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  _previewNewVisitAttachment() {
    const file = this._visitForm.newAttachment;
    if (file) this._openBase64(file.data, file.mimeType);
  }

  _openVisitAttachment(visitId) {
    const visit = (this._visitSchedule || []).find(v => v.id === visitId);
    if (visit && visit.attachment) this._openAttachmentById(visit.attachment.id);
  }

  /** المرفق خاص: يُجلب بصلاحية المشرف من Apps Script ثم يُفتح في نافذة جديدة */
  async _openAttachmentById(id) {
    // تُفتح النافذة فوراً (قبل الانتظار) حتى لا يحجبها مانع النوافذ المنبثقة
    const win = window.open('', '_blank');
    if (win) win.document.write('<p style="font-family:sans-serif;text-align:center;margin-top:40px">⏳ جارٍ تحميل المرفق…</p>');
    this.showToast('⏳ جارٍ تحميل المرفق…');
    const result = await this._postEntryAction('getAttachment', { id });
    if (!result.ok) {
      if (win) win.close();
      return this.showToast(`❌ ${result.error}`);
    }
    const bytes = Uint8Array.from(atob(result.data.data), c => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: result.data.mimeType }));
    if (win) win.location.href = url; else window.open(url, '_blank');
    setTimeout(() => URL.revokeObjectURL(url), 120000);
  }

  // --- الموقع (Leaflet + OpenStreetMap، والبحث عبر Nominatim) ---
  _visitLocationHTML() {
    const loc = this._visitForm.location;
    if (!loc) return `<div style="font-size:0.82rem;color:var(--text-light);margin-top:6px">ابحث عن المكان أو انقر على الخريطة لتحديد الموقع</div>`;
    return `
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:8px">
        <input type="text" maxlength="200" style="flex:1;min-width:200px" placeholder="اسم الموقع (مثل: مسجد الحي، مقر الفريق)"
               value="${App.esc(loc.name)}" oninput="app._visitForm.location.name=this.value">
        <span style="font-size:0.76rem;color:var(--text-light);direction:ltr">${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)}</span>
        <a class="admin-btn outline" style="padding:6px 12px" href="${App.esc(App.mapsURL(loc))}" target="_blank" rel="noopener">فتح في الخرائط</a>
        <button class="admin-btn outline" style="padding:6px 12px" type="button" onclick="app._clearVisitLocation()">🗑️ إزالة</button>
      </div>`;
  }

  /** تُستدعى بعد كل رسم للتبويب: الخريطة تُنشأ من جديد لأن innerHTML يستبدل عنصرها */
  _initVisitMap() {
    const el = document.getElementById('visit-map');
    if (!el) return;
    if (!window.L) {
      el.innerHTML = '<div style="padding:20px;text-align:center;color:var(--text-light)">تعذّر تحميل الخريطة — يمكن البحث أو لصق الإحداثيات</div>';
      return;
    }
    if (this._visitMap) { this._visitMap.remove(); this._visitMap = null; }
    const loc = this._visitForm.location;
    const map = L.map(el).setView(loc ? [loc.lat, loc.lng] : App.RIYADH, loc ? 15 : 11);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '&copy; OpenStreetMap',
    }).addTo(map);
    map.on('click', e => this._setVisitLocation(e.latlng.lat, e.latlng.lng, this._visitForm.location?.name || ''));
    this._visitMap = map;
    this._visitMarker = null;
    if (loc) this._placeVisitMarker(loc.lat, loc.lng);
  }

  _placeVisitMarker(lat, lng) {
    if (!this._visitMap) return;
    if (this._visitMarker) this._visitMarker.setLatLng([lat, lng]);
    else this._visitMarker = L.marker([lat, lng]).addTo(this._visitMap);
  }

  _setVisitLocation(lat, lng, name, zoom) {
    this._visitForm.location = { name: name || '', lat: Number(lat), lng: Number(lng) };
    this._placeVisitMarker(lat, lng);
    if (zoom && this._visitMap) this._visitMap.setView([lat, lng], zoom);
    this._refreshVisitFormParts();
  }

  _clearVisitLocation() {
    this._visitForm.location = null;
    if (this._visitMarker) { this._visitMarker.remove(); this._visitMarker = null; }
    this._refreshVisitFormParts();
  }

  /** إحداثيات صريحة أو داخل رابط خرائط ("@24.71,46.67" أو "q=24.71,46.67") */
  static parseCoordinates(text) {
    // الأرقام العربية والفاصلة العشرية "٫" والفاصلة "،" تُوحَّد قبل المطابقة
    const normalized = String(text)
      .replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660))
      .replace(/\u066B/g, '.').replace(/\u060C/g, ',');
    const m = normalized.match(/(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/);
    if (!m) return null;
    const lat = parseFloat(m[1]), lng = parseFloat(m[2]);
    return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
  }

  async _searchVisitPlace() {
    const input = document.getElementById('visit-place-query');
    const box = document.getElementById('visit-place-results');
    const q = (input?.value || '').trim();
    if (!q || !box) return;
    const coords = App.parseCoordinates(q);
    if (coords) {
      box.innerHTML = '';
      return this._setVisitLocation(coords.lat, coords.lng, this._visitForm.location?.name || '', 16);
    }
    box.innerHTML = '<div class="visit-place-hint">⏳ جارٍ البحث…</div>';
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&accept-language=ar&countrycodes=sa&q=${encodeURIComponent(q)}`;
      const results = await (await fetch(url)).json();
      this._visitPlaceResults = results;
      box.innerHTML = results.length
        ? results.map((r, i) => `<button type="button" class="visit-place-result" onclick="app._pickVisitPlace(${i})">
            <strong>${App.esc(r.name || r.display_name.split('،')[0])}</strong>
            <span>${App.esc(r.display_name)}</span></button>`).join('')
        : '<div class="visit-place-hint">لا نتائج — جرّب اسماً آخر أو انقر على الخريطة</div>';
    } catch {
      box.innerHTML = '<div class="visit-place-hint">تعذّر البحث — انقر على الخريطة أو الصق الإحداثيات</div>';
    }
  }

  _pickVisitPlace(index) {
    const r = (this._visitPlaceResults || [])[index];
    if (!r) return;
    const box = document.getElementById('visit-place-results');
    if (box) box.innerHTML = '';
    this._setVisitLocation(parseFloat(r.lat), parseFloat(r.lon), r.name || r.display_name.split('،')[0], 16);
  }

  // --- الاتصال بالخادم ---
  /** كلمة المرور بقاعدة الخادم (_passwordHash في Apps Script): Base64 صالح بطول من مضاعفات ٤ يبقى كما هو،
   *  وغيره يُرمَّز. ضروري لأن fetchUsers يقبل Base64 بلا حشو (مثل "123456") فيختلف عن الخادم */
  static serverPasswordHash(value) {
    const s = String(value || '').trim();
    if (s.length > 2 && s.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(s)) return s;
    return btoa(String.fromCharCode(...new TextEncoder().encode(s)));
  }

  /** POST لإجراءات الإدخالات في Apps Script مع بيانات دخول المشرف (يتحقق منها الخادم مقابل تبويب users) */
  async _postEntryAction(action, body) {
    const scriptURL = CONFIG.sheets.users?.scriptURL;
    const user = this._currentUser;
    const record = user && this._sharedUsers.find(u => u.username === user.username);
    if (!scriptURL || !record) return { ok: false, error: 'سجّل الدخول مجدداً ثم أعد المحاولة' };
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 90000);
      // جسم نصي (text/plain) يتجنّب طلب CORS التمهيدي الذي لا يدعمه Apps Script
      const resp = await fetch(`${scriptURL}?action=${action}`, {
        method: 'POST', redirect: 'follow', signal: ctrl.signal,
        body: JSON.stringify({ ...body, auth: { username: record.username, password: App.serverPasswordHash(record.password) } }),
      });
      clearTimeout(timer);
      const data = await resp.json();
      if (data.status === 'ok') return { ok: true, data };
      if (data.status === 'unknown_action') return { ok: false, error: 'نسخة Apps Script المنشورة قديمة' };
      return { ok: false, error: data.message || 'تعذّر تنفيذ الطلب' };
    } catch (err) {
      return { ok: false, error: err.name === 'AbortError' ? 'انتهت مهلة الاتصال' : 'تعذّر الاتصال بالخادم' };
    }
  }

  async _loadVisitSchedule() {
    this._visitLoading = true;
    this._visitError = '';
    if (this._adminTab === 'visits') this.renderAdmin();
    const result = await this._postEntryAction('getSchedule', {});
    this._visitLoading = false;
    if (result.ok) {
      this._visitSchedule = result.data.visits || [];
    } else {
      this._visitError = result.error;
      if (!this._visitSchedule) this._visitSchedule = [];
    }
    if (this._adminTab === 'visits' && this.currentView === 'admin') this.renderAdmin();
  }

  _editVisitSchedule(id) {
    const v = (this._visitSchedule || []).find(x => x.id === id);
    if (!v) return;
    this._visitForm = {
      editingId: v.id, team: v.team, assignee: v.assignee,
      when: this._localDateTimeValue(new Date(v.scheduledAt)),
      reminder: v.reminderMinutes, notes: v.notes || '', cardName: v.cardName || '',
      location: v.location ? { ...v.location } : null,
      existingAttachment: v.attachment, newAttachment: null, removeAttachment: false,
    };
    this.renderAdmin();
    document.getElementById('visit-form-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  _cancelVisitEdit() {
    this._visitForm = App.emptyVisitForm();
    this.renderAdmin();
  }

  async _submitVisitSchedule() {
    const f = this._visitForm;
    const when = f.when ? new Date(f.when) : null;
    const original = f.editingId ? (this._visitSchedule || []).find(v => v.id === f.editingId) : null;
    if (!f.team) return this.showToast('اختر الفريق');
    if (!f.assignee) return this.showToast('اختر الزائر');
    if (!when || isNaN(when)) return this.showToast('حدّد موعد الزيارة');
    // datetime-local بلا ثوانٍ: موعد لم يُغيَّر يُرسل بقيمته الأصلية تماماً فلا يُعدّ تغييراً
    const originalAt = original ? new Date(original.scheduledAt).getTime() : null;
    const scheduledAt = original && this._localDateTimeValue(new Date(originalAt)) === f.when ? originalAt : when.getTime();
    if (scheduledAt !== originalAt && scheduledAt <= Date.now()) {
      return this.showToast('موعد الزيارة يجب أن يكون في المستقبل');
    }

    const body = {
      team: f.team,
      assignee: f.assignee,
      scheduledAt,
      reminderMinutes: f.reminder,
      notes: f.notes.trim(),
      cardName: f.cardName.trim(),
      whenLabel: App.hijriDateTime(new Date(scheduledAt), true),
      location: f.location ? { name: f.location.name.trim(), lat: f.location.lat, lng: f.location.lng } : null,
    };
    if (f.newAttachment) body.attachment = f.newAttachment;
    if (f.editingId) {
      body.id = f.editingId;
      if (f.removeAttachment && !f.newAttachment) body.removeAttachment = true;
    }

    this._visitSaving = true;
    this.renderAdmin();
    const result = await this._postEntryAction(f.editingId ? 'updateScheduledVisit' : 'scheduleVisit', body);
    this._visitSaving = false;
    if (result.ok) {
      const name = (this._sharedUsers.find(u => u.username === f.assignee) || {}).name || f.assignee;
      const visit = result.data.visit;
      const list = this._visitSchedule = this._visitSchedule || [];
      if (visit) {
        const index = list.findIndex(v => v.id === visit.id);
        if (index >= 0) list[index] = visit; else list.push(visit);
      }
      if (f.editingId) {
        const changes = result.data.changes || [];
        this.showToast(changes.length ? `✅ حُفظ التعديل وأُبلغ ${name}: ${changes.join('، ')}` : 'لا تغييرات لحفظها');
      } else {
        this.showToast(`✅ أُسندت زيارة فريق ${f.team} إلى ${name}`);
      }
      this._visitForm = App.emptyVisitForm();
    } else {
      this.showToast(`❌ ${result.error}`);
    }
    if (this._adminTab === 'visits' && this.currentView === 'admin') this.renderAdmin();
  }

  async _cancelVisitSchedule(id) {
    const visit = (this._visitSchedule || []).find(v => v.id === id);
    if (!visit || !confirm(`إلغاء زيارة فريق ${visit.team} المسندة إلى ${visit.assigneeName}؟ سيصله إشعار بالإلغاء.`)) return;
    const result = await this._postEntryAction('cancelScheduledVisit', { id });
    if (result.ok) {
      visit.status = 'cancelled';
      if (this._visitForm.editingId === id) this._visitForm = App.emptyVisitForm();
      this.showToast('تم إلغاء الموعد');
    } else {
      this.showToast(`❌ ${result.error}`);
    }
    if (this._adminTab === 'visits' && this.currentView === 'admin') this.renderAdmin();
  }

  // ---------- تبويب المستهدفات ----------
  _renderAdminTargets() {
    let html = `
      <div class="admin-section">
        <div class="admin-title">🎯 إدارة المستهدفات</div>
        <div class="admin-notice">⚠️ تعديل المستهدفات يُحفظ محلياً ويُطبَّق فوراً على جميع الإحصائيات.</div>
        <table class="admin-table">
          <thead>
            <tr>
              <th>المرحلة</th>
              ${CONFIG.semesters.map(s => `<th>${s.label}</th>`).join('')}
            </tr>
          </thead>
          <tbody>
    `;
    for (const [stageName, stageConf] of Object.entries(CONFIG.stages)) {
      html += `<tr><td style="font-weight:600">${stageConf.label}</td>`;
      CONFIG.semesters.forEach(sem => {
        const currentVal = this._getAdminTarget(stageName, sem.id);
        html += `<td><input type="number" min="0" value="${currentVal}"
          onchange="app._setAdminTarget('${stageName}', '${sem.id}', this.value)"></td>`;
      });
      html += '</tr>';
    }
    html += `
          </tbody>
        </table>
        <div class="admin-actions">
          <button class="admin-btn primary" onclick="app._saveAdminTargets()">حفظ المستهدفات</button>
          <button class="admin-btn outline" onclick="app._resetAdminTargets()">استعادة الافتراضي</button>
          ${localStorage.getItem('baraa_targets_backup') ? `
            <button class="admin-btn" style="background:#fff3cd;color:#856404;border:1px solid #ffeaa7"
              onclick="app._undoResetTargets()" title="استعادة المستهدفات قبل آخر إعادة افتراضية">
              ↶ تراجع عن الاستعادة
            </button>` : ''}
        </div>
      </div>
    `;
    return html;
  }

  // ---------- تبويب الفرق ----------
  _renderAdminTeams() {
    let html = '<div class="admin-section"><div class="admin-title">👥 إدارة الفرق</div>';
    for (const [stageName, stageConf] of Object.entries(CONFIG.stages)) {
      const teams = CONFIG.teams[stageName] || [];
      html += `
        <div style="margin-bottom:20px">
          <div style="font-weight:700;font-size:1rem;margin-bottom:10px;color:var(--teal-dark)">${stageConf.icon} ${stageConf.label}</div>
          <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:10px">
            ${teams.map(t => `<span class="admin-tag">${t} <span class="remove-tag" onclick="app._removeTeam('${stageName}', '${t}')">×</span></span>`).join('')}
          </div>
          <div style="display:flex;gap:8px;align-items:center">
            <input type="text" id="new-team-${stageName}" placeholder="اسم الفريق الجديد"
              style="padding:8px 14px;border:1px solid var(--border);border-radius:var(--radius-sm);font-family:inherit;font-size:0.85rem;flex:1;max-width:240px"
              onkeydown="if(event.key==='Enter')app._addTeam('${stageName}')">
            <button class="admin-btn success" onclick="app._addTeam('${stageName}')">+ إضافة</button>
          </div>
        </div>
      `;
    }
    html += '</div>';
    return html;
  }

  // ---------- تبويب الفصول الدراسية ----------
  _renderAdminSemesters() {
    const curSem = this.engine.getCurrentSemesterId();
    // اكتشاف التكرار والمعرّفات التالفة
    const seenIds = new Set();
    const duplicates = [];
    const corrupted = [];
    const validIdPattern = /^\d{4}-[1-3]$/;
    CONFIG.semesters.forEach((s, idx) => {
      const idStr = String(s.id);
      if (seenIds.has(idStr)) duplicates.push(idx);
      else seenIds.add(idStr);
      if (!validIdPattern.test(idStr)) corrupted.push(idx);
    });
    const hasIssues = duplicates.length > 0 || corrupted.length > 0;

    let html = `
      <div class="admin-section">
        <div class="admin-title">📅 الفصول الدراسية الحالية</div>
        ${hasIssues ? `
          <div class="admin-notice" style="background:#fff3cd;color:#856404;border:1px solid #ffeaa7">
            ⚠️ تم اكتشاف مشكلات في قائمة الفصول:
            ${duplicates.length > 0 ? `<br>• <strong>${duplicates.length}</strong> فصل مكرَّر` : ''}
            ${corrupted.length > 0 ? `<br>• <strong>${corrupted.length}</strong> فصل بمعرّف تالف (يفترض أن يكون مثل <code>1447-1</code>)` : ''}
            <br><button class="admin-btn primary" style="margin-top:10px" onclick="app._cleanupSemesters()">🧹 تنظيف تلقائي</button>
            <button class="admin-btn outline" style="margin-top:10px;margin-right:8px" onclick="app._resetSemestersToDefault()">↺ إعادة الفصول للافتراضي</button>
          </div>
        ` : ''}
        <table class="admin-table">
          <thead>
            <tr><th>الفصل</th><th>المعرّف</th><th>بداية (ميلادي)</th><th>نهاية (ميلادي)</th><th>الحالة</th><th>إجراء</th></tr>
          </thead>
          <tbody>
    `;
    CONFIG.semesters.forEach((sem, idx) => {
      const isCurrent = sem.id === curSem;
      const isDup = duplicates.includes(idx);
      const isBad = corrupted.includes(idx);
      // ألوان شفافة تعمل في الوضعين (الألوان الفاتحة السابقة كانت تخفي النص الفاتح في الوضع الداكن)
      const rowStyle = isCurrent ? 'background:rgba(0,212,184,0.12)' : (isBad ? 'background:rgba(255,107,157,0.14)' : (isDup ? 'background:rgba(255,181,71,0.14)' : ''));
      html += `
        <tr${rowStyle ? ` style="${rowStyle}"` : ''}>
          <td style="font-weight:600">${sem.label || '-'}</td>
          <td style="font-size:0.8rem;color:var(--text-light);max-width:240px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${sem.id}">${sem.id}</td>
          <td>${sem.startGreg || '-'}</td>
          <td>${sem.endGreg || '-'}</td>
          <td>${isCurrent ? '<span style="color:var(--accent);font-weight:600">● الحالي</span>' : (isBad ? '<span style="color:#d33">معرّف تالف</span>' : (isDup ? '<span style="color:#856404">مكرَّر</span>' : ''))}</td>
          <td><button class="admin-btn danger" style="padding:4px 10px;font-size:0.75rem" onclick="app._removeSemesterByIndex(${idx})">حذف</button></td>
        </tr>
      `;
    });
    html += '</tbody></table></div>';

    // نموذج إضافة فصل جديد
    html += `
      <div class="admin-section">
        <div class="admin-title">➕ إضافة فصل دراسي جديد</div>
        <div class="admin-grid">
          <div class="admin-input-group">
            <label>السنة الهجرية</label>
            <input type="number" id="sem-year" placeholder="1448" min="1440" max="1500" value="1448">
          </div>
          <div class="admin-input-group">
            <label>رقم الفصل</label>
            <select id="sem-number">
              <option value="1">الفصل الأول</option>
              <option value="2">الفصل الثاني</option>
              <option value="3">الفصل الثالث</option>
            </select>
          </div>
          <div class="admin-input-group">
            <label>بداية (ميلادي)</label>
            <input type="date" id="sem-start-greg">
          </div>
          <div class="admin-input-group">
            <label>نهاية (ميلادي)</label>
            <input type="date" id="sem-end-greg">
          </div>
          <div class="admin-input-group">
            <label>بداية هجري (شهر)</label>
            <input type="number" id="sem-start-hijri-month" placeholder="1" min="1" max="12">
          </div>
          <div class="admin-input-group">
            <label>بداية هجري (يوم)</label>
            <input type="number" id="sem-start-hijri-day" placeholder="1" min="1" max="30">
          </div>
          <div class="admin-input-group">
            <label>نهاية هجري (شهر)</label>
            <input type="number" id="sem-end-hijri-month" placeholder="6" min="1" max="12">
          </div>
          <div class="admin-input-group">
            <label>نهاية هجري (يوم)</label>
            <input type="number" id="sem-end-hijri-day" placeholder="29" min="1" max="30">
          </div>
        </div>
        <div class="admin-actions">
          <button class="admin-btn primary" onclick="app._addSemester()">إضافة الفصل</button>
        </div>
      </div>
    `;

    // إعداد المستهدفات للمراحل في الفصول الجديدة
    html += `
      <div class="admin-notice">💡 بعد إضافة فصل جديد، انتقل لتبويب "المستهدفات" لتحديد عدد البطاقات المستهدف.</div>
    `;

    return html;
  }

  // ---------- تبويب الصلاحيات ----------
  _renderAdminRoles() {
    const users = this._sharedUsers.length > 0
      ? this._sharedUsers
      : JSON.parse(localStorage.getItem('baraa_users') || '[]');
    const roleLabels = App.ROLE_LABELS;
    const allTeams = Object.values(CONFIG.teams).flat();
    const allStages = Object.keys(CONFIG.stages);

    const sourceIcon = this._usersSource === 'sheet' ? '🌐' : '💾';
    const sourceLabel = this._usersSource === 'sheet' ? 'Google Sheet (موحّد مع التطبيق)' : 'محلي فقط';

    let html = `
      <div class="admin-section">
        <div class="admin-title">🔐 نظام الصلاحيات الموحّد</div>
        <div class="admin-notice" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <span style="font-size:1.2em">${sourceIcon}</span>
          <strong>مصدر المستخدمين:</strong> ${sourceLabel}
          ${this._usersSource === 'local' ? '<br><span style="color:var(--warning)">⚠️ لتوحيد الدخول مع تطبيق iOS: أنشئ تبويب "users" في Google Sheet ثم حدّث GID في config.js</span>' : ''}
        </div>
        <div class="admin-notice">
          <strong>المشرف:</strong> صلاحيات كاملة لكل الصفحات والبيانات + لوحة التحكم &nbsp;|&nbsp;
          <strong>المستشار:</strong> يرى بيانات المراحل و/أو الفرق المحددة له فقط، دون التحليلات والتنبيهات والسجلات ولوحة التحكم
        </div>
    `;

    // جدول المستخدمين الحاليين
    if (users.length > 0) {
      html += `
        <table class="admin-table">
          <thead>
            <tr><th>الاسم</th><th>اسم المستخدم</th><th>الدور</th><th>النطاق</th><th>إجراء</th></tr>
          </thead>
          <tbody>
      `;
      users.forEach((u, i) => {
        html += `
          <tr>
            <td style="font-weight:600">${u.name}</td>
            <td>${u.username}</td>
            <td>${roleLabels[u.role] || '<span style="color:var(--danger)">⛔️ دور ملغى</span>'}</td>
            <td>${u.role === 'consultant' ? (App.scopeLabel(u.team) || '-') : 'الكل'}</td>
            <td>
              <button class="admin-btn danger" style="padding:4px 10px;font-size:0.75rem" onclick="app._removeUser(${i})">حذف</button>
            </td>
          </tr>
        `;
      });
      html += '</tbody></table>';
    } else {
      html += '<div style="padding:16px;color:var(--text-light);text-align:center">لم يتم إنشاء أي مستخدمين بعد</div>';
    }

    // نموذج إضافة مستخدم
    html += `
      <div style="margin-top:20px;padding-top:16px;border-top:1px solid var(--border)">
        <div style="font-weight:700;margin-bottom:12px">➕ إضافة مستخدم جديد</div>
        <div class="admin-grid">
          <div class="admin-input-group">
            <label>الاسم الكامل</label>
            <input type="text" id="user-name" placeholder="أحمد محمد">
          </div>
          <div class="admin-input-group">
            <label>اسم المستخدم</label>
            <input type="text" id="user-username" placeholder="ahmed" dir="ltr">
          </div>
          <div class="admin-input-group">
            <label>كلمة المرور</label>
            <input type="password" id="user-password" placeholder="••••••" dir="ltr">
          </div>
          <div class="admin-input-group">
            <label>الدور</label>
            <select id="user-role" onchange="app._toggleTeamField()">
              <option value="admin">مشرف</option>
              <option value="consultant">مستشار</option>
            </select>
          </div>
          <div class="admin-input-group" id="user-team-group" style="display:none;grid-column:1/-1">
            <label>نطاق المستشار — اختر مرحلة أو أكثر و/أو فريقاً أو أكثر</label>
            <div style="display:flex;flex-wrap:wrap;gap:8px 16px;padding:6px 0">
              <span style="width:100%;font-size:0.8rem;color:var(--text-light)">المراحل (تشمل كل فرقها)</span>
              ${allStages.map(s => `<label style="display:inline-flex;gap:6px;align-items:center;font-weight:500;cursor:pointer"><input type="checkbox" name="user-scope" value="${s}"> المرحلة ${s}</label>`).join('')}
              <span style="width:100%;font-size:0.8rem;color:var(--text-light);margin-top:4px">الفرق</span>
              ${allTeams.map(t => `<label style="display:inline-flex;gap:6px;align-items:center;font-weight:500;cursor:pointer"><input type="checkbox" name="user-scope" value="${t}"> ${t}</label>`).join('')}
            </div>
          </div>
        </div>
        <div class="admin-actions">
          <button class="admin-btn primary" onclick="app._addUser()">إنشاء المستخدم</button>
        </div>
      </div>
    `;
    html += '</div>';

    return html;
  }

  // ---------- تبويب إدخال البيانات ----------
  _renderDataEntry() {
    const allTeams = Object.entries(CONFIG.teams).flatMap(([stage, teams]) =>
      teams.map(t => ({ name: t, stage }))
    );
    // للمستشار: CONFIG.teams مقيّدة أصلاً بنطاقه عبر _applyDataScope
    const filteredTeams = allTeams;

    let html = `
      <div class="admin-section">
        <div class="admin-title">📝 تسجيل تنفيذ بطاقة جديدة</div>
        <div class="admin-notice">
          سيتم إرسال البيانات مباشرة إلى Google Sheets عبر نموذج Google Forms المرتبط.
          <br>في حال عدم وجود اتصال، تُحفظ البيانات محلياً وتُرسل تلقائياً عند الاتصال.
        </div>

        <div class="admin-grid" style="grid-template-columns: repeat(auto-fill, minmax(280px, 1fr))">
          <div class="admin-input-group">
            <label>هل تمت خدمة البطاقة؟ *</label>
            <select id="entry-executed">
              <option value="نعم">نعم</option>
              <option value="لا">لا</option>
            </select>
          </div>

          <div class="admin-input-group">
            <label>المرحلة *</label>
            <select id="entry-stage" onchange="app._updateEntryTeams()">
              ${Object.entries(CONFIG.stages).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}
            </select>
          </div>

          <div class="admin-input-group">
            <label>الفريق *</label>
            <select id="entry-team">
              ${filteredTeams.map(t => `<option value="${t.name}">${t.name} (${CONFIG.stages[t.stage]?.shortLabel || t.stage})</option>`).join('')}
            </select>
          </div>

          <div class="admin-input-group">
            <label>اسم البطاقة *</label>
            <input type="text" id="entry-card" placeholder="اسم البطاقة">
          </div>

          <div class="admin-input-group">
            <label>وسيلة التنفيذ</label>
            <select id="entry-method">
              <option value="حوار">حوار</option>
              <option value="محاضرة">محاضرة</option>
              <option value="ورشة عمل">ورشة عمل</option>
              <option value="مسابقة">مسابقة</option>
              <option value="عرض مرئي">عرض مرئي</option>
              <option value="نشاط تفاعلي">نشاط تفاعلي</option>
              <option value="أخرى">أخرى</option>
            </select>
          </div>

          <div class="admin-input-group">
            <label>اسم المنفذ *</label>
            <input type="text" id="entry-executor" placeholder="اسم المنفذ" ${user ? `value="${user.name}"` : ''}>
          </div>

          <div class="admin-input-group">
            <label>مدة التنفيذ (دقيقة)</label>
            <input type="number" id="entry-duration" placeholder="45" min="1">
          </div>

          <div class="admin-input-group">
            <label>التاريخ الهجري</label>
            <input type="text" id="entry-hijri-date" placeholder="1447/05/15" dir="ltr">
          </div>

          <div class="admin-input-group">
            <label>المنطقة</label>
            <input type="text" id="entry-region" placeholder="المنطقة">
          </div>

          <div class="admin-input-group">
            <label>طبيعة المكان</label>
            <select id="entry-place-type">
              <option value="مدرسة">مدرسة</option>
              <option value="مسجد">مسجد</option>
              <option value="مركز اجتماعي">مركز اجتماعي</option>
              <option value="أخرى">أخرى</option>
            </select>
          </div>

          <div class="admin-input-group">
            <label>عدد المستفيدين *</label>
            <input type="number" id="entry-beneficiaries" placeholder="30" min="0">
          </div>

          <div class="admin-input-group">
            <label>تقييم المنفذ (1-5)</label>
            <select id="entry-executor-rating">
              <option value="">-</option>
              <option value="5">5 - ممتاز</option>
              <option value="4">4 - جيد جداً</option>
              <option value="3">3 - جيد</option>
              <option value="2">2 - مقبول</option>
              <option value="1">1 - ضعيف</option>
            </select>
          </div>

          <div class="admin-input-group">
            <label>تقييم المحتوى (1-5)</label>
            <select id="entry-content-rating">
              <option value="">-</option>
              <option value="5">5 - ممتاز</option>
              <option value="4">4 - جيد جداً</option>
              <option value="3">3 - جيد</option>
              <option value="2">2 - مقبول</option>
              <option value="1">1 - ضعيف</option>
            </select>
          </div>

          <div class="admin-input-group">
            <label>مدى تفاعل الطلاب (1-5)</label>
            <select id="entry-interaction-rating">
              <option value="">-</option>
              <option value="5">5 - ممتاز</option>
              <option value="4">4 - جيد جداً</option>
              <option value="3">3 - جيد</option>
              <option value="2">2 - مقبول</option>
              <option value="1">1 - ضعيف</option>
            </select>
          </div>
        </div>

        <div class="admin-input-group" style="margin-top:12px">
          <label>ملاحظات</label>
          <textarea id="entry-notes" rows="3" placeholder="ملاحظات إضافية..."
            style="width:100%;padding:10px 14px;border:1px solid var(--border);border-radius:var(--radius-sm);font-family:inherit;font-size:0.9rem;resize:vertical"></textarea>
        </div>

        <div class="admin-actions" style="margin-top:16px">
          <button class="admin-btn primary" onclick="app._submitEntry()" id="btn-submit-entry">
            📤 إرسال إلى Google Sheets
          </button>
          <button class="admin-btn success" onclick="app._saveEntryLocally()">
            💾 حفظ محلياً
          </button>
          <button class="admin-btn outline" onclick="app._clearEntryForm()">
            مسح النموذج
          </button>
        </div>
      </div>
    `;

    // سجل الإدخالات المحلية المعلّقة
    const pendingEntries = JSON.parse(localStorage.getItem('baraa_pending_entries') || '[]');
    if (pendingEntries.length > 0) {
      html += `
        <div class="admin-section">
          <div class="admin-title">📋 إدخالات معلّقة (${pendingEntries.length})</div>
          <div class="admin-notice">هذه الإدخالات محفوظة محلياً ولم تُرسل بعد إلى Google Sheets.</div>
          <table class="admin-table">
            <thead>
              <tr><th>#</th><th>البطاقة</th><th>الفريق</th><th>المنفذ</th><th>التاريخ</th><th>إجراء</th></tr>
            </thead>
            <tbody>
      `;
      pendingEntries.forEach((entry, i) => {
        html += `
          <tr>
            <td>${i + 1}</td>
            <td style="font-weight:600">${entry.card || '-'}</td>
            <td>${entry.team || '-'}</td>
            <td>${entry.executor || '-'}</td>
            <td style="font-size:0.8rem">${entry._savedAt || '-'}</td>
            <td>
              <button class="admin-btn primary" style="padding:4px 10px;font-size:0.75rem" onclick="app._resubmitEntry(${i})">إرسال</button>
              <button class="admin-btn danger" style="padding:4px 10px;font-size:0.75rem" onclick="app._removePendingEntry(${i})">حذف</button>
            </td>
          </tr>
        `;
      });
      html += `
            </tbody>
          </table>
          <div class="admin-actions">
            <button class="admin-btn primary" onclick="app._submitAllPending()">📤 إرسال الكل</button>
          </div>
        </div>
      `;
    }

    return html;
  }

  // ---------- تبويب النسخ الاحتياطي ----------
  _renderAdminBackup() {
    return `
      <div class="admin-section">
        <div class="admin-title">💾 النسخ الاحتياطي والاستعادة</div>
        <div class="admin-notice">⚠️ التعديلات المحلية (المستهدفات، الفرق، المستخدمين، الفصول) تُحفظ في المتصفح فقط.</div>
        <div class="admin-actions" style="flex-direction:column;gap:12px">
          <div style="display:flex;gap:10px;flex-wrap:wrap">
            <button class="admin-btn primary" onclick="app._exportSettings()">📤 تصدير جميع الإعدادات</button>
            <button class="admin-btn outline" onclick="document.getElementById('import-settings').click()">📥 استيراد الإعدادات</button>
            <input type="file" id="import-settings" accept=".json" style="display:none" onchange="app._importSettings(this)">
          </div>
          <div style="display:flex;gap:10px;flex-wrap:wrap;padding-top:12px;border-top:1px solid var(--border)">
            <button class="admin-btn danger" onclick="if(confirm('هل أنت متأكد من مسح جميع الإعدادات المحلية؟'))app._clearAllSettings()">🗑 مسح جميع الإعدادات المحلية</button>
          </div>
        </div>
      </div>
      <div class="admin-section">
        <div class="admin-title">📊 معلومات التخزين المحلي</div>
        <div class="admin-grid">
          <div class="admin-input-group">
            <label>المستهدفات</label>
            <input type="text" readonly value="${localStorage.getItem('baraa_targets') ? '✅ موجود' : '❌ غير موجود'}" style="background:var(--bg)">
          </div>
          <div class="admin-input-group">
            <label>الفرق</label>
            <input type="text" readonly value="${localStorage.getItem('baraa_teams') ? '✅ موجود' : '❌ غير موجود'}" style="background:var(--bg)">
          </div>
          <div class="admin-input-group">
            <label>المستخدمين</label>
            <input type="text" readonly value="${this._sharedUsers.length || JSON.parse(localStorage.getItem('baraa_users') || '[]').length} مستخدم (${this._usersSource === 'sheet' ? 'موحّد' : 'محلي'})" style="background:var(--bg)">
          </div>
          <div class="admin-input-group">
            <label>الفصول المضافة</label>
            <input type="text" readonly value="${localStorage.getItem('baraa_semesters') ? '✅ موجود' : '❌ غير موجود'}" style="background:var(--bg)">
          </div>
          <div class="admin-input-group">
            <label>إدخالات معلّقة</label>
            <input type="text" readonly value="${JSON.parse(localStorage.getItem('baraa_pending_entries') || '[]').length} إدخال" style="background:var(--bg)">
          </div>
        </div>
      </div>
    `;
  }

  // ==================== Admin Helpers ====================

  _getAdminTarget(stage, semId) {
    const overrides = JSON.parse(localStorage.getItem('baraa_targets') || '{}');
    if (overrides[stage] && overrides[stage][semId] !== undefined) return overrides[stage][semId];
    const stageDefaults = CONFIG.targets[stage] || {};
    if (stageDefaults[semId] !== undefined && stageDefaults[semId] > 0) return stageDefaults[semId];
    // احتياطي ذكي: متوسط القيم المعروفة للمرحلة (لتفادي ظهور 0 لفصول مخصّصة)
    const known = Object.values(stageDefaults).filter(v => typeof v === 'number' && v > 0);
    if (known.length > 0) return Math.round(known.reduce((a, b) => a + b, 0) / known.length);
    return 10;
  }

  _setAdminTarget(stage, semId, value) {
    const overrides = JSON.parse(localStorage.getItem('baraa_targets') || '{}');
    if (!overrides[stage]) overrides[stage] = {};
    overrides[stage][semId] = parseInt(value) || 0;
    localStorage.setItem('baraa_targets', JSON.stringify(overrides));
  }

  async _saveAdminTargets() {
    const overrides = JSON.parse(localStorage.getItem('baraa_targets') || '{}');
    for (const [stage, sems] of Object.entries(overrides)) {
      if (!CONFIG.targets[stage]) CONFIG.targets[stage] = {};
      for (const [semId, val] of Object.entries(sems)) {
        CONFIG.targets[stage][semId] = val;
      }
    }
    this.showToast('جارٍ حفظ المستهدفات...');
    const ok = await this._saveConfigToSheet();
    this.renderCurrentView();
    if (ok) {
      this.showToast('تم حفظ المستهدفات ✅ (سيراها التطبيق عند أول تحديث)');
    } else {
      this.showToast('⚠️ تعذّر حفظ المستهدفات في الشيت — التغييرات محفوظة محلياً فقط');
    }
  }

  _resetAdminTargets() {
    const current = localStorage.getItem('baraa_targets');
    const hasData = current && current !== '{}' && current !== '';

    if (hasData) {
      const ok = confirm(
        '⚠️ هل أنت متأكد من استعادة المستهدفات الافتراضية؟\n\n' +
        'سيتم حذف جميع المستهدفات المخصّصة التي أدخلتها.\n' +
        'سنحفظ نسخة احتياطية يمكن التراجع إليها (زر "تراجع عن الاستعادة").'
      );
      if (!ok) return;
      // نسخة احتياطية للتراجع
      localStorage.setItem('baraa_targets_backup', current);
      localStorage.setItem('baraa_targets_backup_date', new Date().toISOString());
    }

    localStorage.removeItem('baraa_targets');
    this.showToast(hasData ? 'تمت الاستعادة (يمكن التراجع من زر "تراجع")' : 'تمت استعادة المستهدفات الافتراضية');
    location.reload();
  }

  /** التراجع عن آخر استعادة افتراضية (يستعيد النسخة الاحتياطية) */
  _undoResetTargets() {
    const backup = localStorage.getItem('baraa_targets_backup');
    if (!backup) {
      this.showToast('لا توجد نسخة احتياطية للتراجع');
      return;
    }
    localStorage.setItem('baraa_targets', backup);
    localStorage.removeItem('baraa_targets_backup');
    localStorage.removeItem('baraa_targets_backup_date');
    this.showToast('✅ تم التراجع — استُعيدت المستهدفات السابقة');
    location.reload();
  }

  async _addTeam(stage) {
    const input = document.getElementById(`new-team-${stage}`);
    const name = input?.value.trim();
    if (!name) return;
    if (!CONFIG.teams[stage]) CONFIG.teams[stage] = [];
    if (CONFIG.teams[stage].includes(name)) { this.showToast('الفريق موجود مسبقاً'); return; }
    CONFIG.teams[stage].push(name);
    this.renderAdmin();
    const ok = await this._saveTeamsToLocal();
    this.showToast(ok ? `تمت إضافة فريق "${name}" ✅` : `⚠️ "${name}" محفوظ محلياً فقط`);
  }

  async _removeTeam(stage, name) {
    if (!confirm(`حذف فريق "${name}"؟`)) return;
    if (!CONFIG.teams[stage]) return;
    CONFIG.teams[stage] = CONFIG.teams[stage].filter(t => t !== name);
    this.renderAdmin();
    const ok = await this._saveTeamsToLocal();
    this.showToast(ok ? `تمت إزالة فريق "${name}" ✅` : `⚠️ تمت الإزالة محلياً فقط`);
  }

  async _saveTeamsToLocal() {
    localStorage.setItem('baraa_teams', JSON.stringify(CONFIG.teams));
    return await this._saveConfigToSheet();
  }

  // --- الفصول الدراسية ---
  async _addSemester() {
    const year = parseInt(document.getElementById('sem-year')?.value);
    const num = document.getElementById('sem-number')?.value;
    const startGreg = document.getElementById('sem-start-greg')?.value;
    const endGreg = document.getElementById('sem-end-greg')?.value;
    const startHM = parseInt(document.getElementById('sem-start-hijri-month')?.value);
    const startHD = parseInt(document.getElementById('sem-start-hijri-day')?.value);
    const endHM = parseInt(document.getElementById('sem-end-hijri-month')?.value);
    const endHD = parseInt(document.getElementById('sem-end-hijri-day')?.value);

    if (!year || !num || !startGreg || !endGreg) {
      this.showToast('يرجى ملء الحقول المطلوبة (السنة، الرقم، البداية والنهاية الميلادية)');
      return;
    }
    if (isNaN(year) || year < 1440 || year > 1500) {
      this.showToast('السنة الهجرية غير صالحة');
      return;
    }
    const numInt = parseInt(num);
    if (isNaN(numInt) || numInt < 1 || numInt > 3) {
      this.showToast('رقم الفصل غير صالح (يجب أن يكون 1، 2، أو 3)');
      return;
    }

    const id = `${year}-${numInt}`;
    // نظِّف أي فصل بنفس المعرّف (يحمي من التكرار حتى لو كان موجوداً مسبقاً بمعرّف غير سليم)
    CONFIG.semesters = CONFIG.semesters.filter(s => String(s.id) !== id);

    const labels = { '1': 'الفصل الأول', '2': 'الفصل الثاني', '3': 'الفصل الثالث' };
    const newSem = {
      id,
      year,
      semester: parseInt(num),
      label: `${labels[num] || 'فصل ' + num} ${year}`,
      startGreg: startGreg.replace(/-/g, '/'),
      endGreg: endGreg.replace(/-/g, '/'),
      startHijri: { year, month: startHM || 1, day: startHD || 1 },
      endHijri: { year: endHM > (startHM || 1) ? year : year + 1, month: endHM || 12, day: endHD || 29 },
    };

    CONFIG.semesters.push(newSem);
    CONFIG.semesters.sort((a, b) => String(a.id).localeCompare(String(b.id)));
    localStorage.setItem('baraa_semesters', JSON.stringify(CONFIG.semesters));

    // تهيئة المستهدفات
    for (const stage of Object.keys(CONFIG.stages)) {
      if (!CONFIG.targets[stage]) CONFIG.targets[stage] = {};
      if (!CONFIG.targets[stage][id]) CONFIG.targets[stage][id] = 0;
    }

    this.buildFilterUI();
    this.renderAdmin();
    const ok = await this._saveConfigToSheet();
    this.showToast(ok ? `تمت إضافة ${newSem.label} ✅` : `⚠️ ${newSem.label} محفوظ محلياً فقط`);
  }

  /** حذف فصل بحسب الفهرس — أكثر أماناً مع المعرّفات التالفة/المكررة */
  async _removeSemesterByIndex(idx) {
    const sem = CONFIG.semesters[idx];
    if (!sem) return;
    if (!confirm(`حذف الفصل "${sem.label || sem.id}"؟\nالمعرّف: ${sem.id}\nهذا لن يحذف البيانات المرتبطة.`)) return;
    CONFIG.semesters.splice(idx, 1);
    localStorage.setItem('baraa_semesters', JSON.stringify(CONFIG.semesters));
    this.buildFilterUI();
    this.renderAdmin();
    const ok = await this._saveConfigToSheet();
    this.showToast(ok ? 'تم حذف الفصل ✅' : '⚠️ تم الحذف محلياً فقط');
  }

  /** محاولة استخراج معرّف صالح من label مثل "الفصل الأول 1447" → "1447-1" */
  _deriveSemesterId(sem) {
    const label = String(sem.label || '');
    const ordinalMap = { 'الأول': 1, 'الثاني': 2, 'الثالث': 3, 'الاول': 1 };
    let num = null;
    for (const [word, n] of Object.entries(ordinalMap)) {
      if (label.includes(word)) { num = n; break; }
    }
    // السنة: من sem.year أو من label
    let year = parseInt(sem.year);
    if (isNaN(year)) {
      const yMatch = label.match(/(14[3-9]\d|15\d\d)/);
      if (yMatch) year = parseInt(yMatch[1]);
    }
    // كاحتياطي: من startHijri.year
    if (isNaN(year) && sem.startHijri && typeof sem.startHijri === 'object') {
      year = parseInt(sem.startHijri.year);
    }
    if (!num && sem.semester) num = parseInt(sem.semester);
    if (year && num) return `${year}-${num}`;
    return null;
  }

  /** تنظيف تلقائي: إصلاح المعرّفات التالفة + إزالة المكرّر */
  async _cleanupSemesters() {
    const validIdPattern = /^\d{4}-[1-3]$/;
    const before = CONFIG.semesters.length;
    localStorage.setItem('baraa_semesters_backup', localStorage.getItem('baraa_semesters') || '[]');
    localStorage.setItem('baraa_semesters_backup_date', new Date().toISOString());

    let recovered = 0, dropped = 0;
    // المرحلة الأولى: حاول إصلاح المعرّفات التالفة من label
    const fixed = [];
    for (const s of CONFIG.semesters) {
      const idStr = String(s.id);
      if (validIdPattern.test(idStr)) {
        fixed.push(s);
      } else {
        const newId = this._deriveSemesterId(s);
        if (newId) {
          fixed.push({ ...s, id: newId });
          recovered++;
        } else {
          dropped++;
        }
      }
    }

    // المرحلة الثانية: إزالة المكرّر مع الإبقاء على الأكمل
    const seen = new Map();
    for (const s of fixed) {
      const idStr = String(s.id);
      const score = (s.label ? 1 : 0) + (s.startGreg ? 1 : 0) + (s.endGreg ? 1 : 0)
                  + (s.startHijri && typeof s.startHijri === 'object' ? 1 : 0);
      const existing = seen.get(idStr);
      if (!existing || score > existing.score) seen.set(idStr, { sem: s, score });
    }
    CONFIG.semesters = Array.from(seen.values()).map(v => v.sem)
      .sort((a, b) => String(a.id).localeCompare(String(b.id)));

    const after = CONFIG.semesters.length;
    const removed = before - after;
    localStorage.setItem('baraa_semesters', JSON.stringify(CONFIG.semesters));
    this.buildFilterUI();
    this.renderAdmin();
    const ok = await this._saveConfigToSheet();
    let msg = `✅ تم التنظيف: استُرجع ${recovered} معرّف، حُذف ${removed} عنصر مكرَّر/تالف`;
    if (dropped > 0) msg += ` (تعذّر استرجاع ${dropped})`;
    msg += ok ? ' وحُفظت في الشيت' : ' (محلياً فقط)';
    this.showToast(msg);
  }

  /** إعادة الفصول للقيم الافتراضية المضمَّنة في config.js (مع نسخة احتياطية) */
  async _resetSemestersToDefault() {
    const ok = confirm(
      '⚠️ إعادة الفصول للافتراضي ستستبدل القائمة الحالية بالقيم الأصلية من config.js.\n\n' +
      'سنحفظ نسخة احتياطية يمكن استعادتها يدوياً من DevTools إن لزم.\n\n' +
      'هل تريد المتابعة؟'
    );
    if (!ok) return;

    localStorage.setItem('baraa_semesters_backup', localStorage.getItem('baraa_semesters') || '[]');
    localStorage.setItem('baraa_semesters_backup_date', new Date().toISOString());
    localStorage.removeItem('baraa_semesters');
    this.showToast('سيُعاد تحميل الصفحة بالقيم الافتراضية...');
    setTimeout(() => location.reload(), 800);
  }

  async _removeSemester(semId) {
    if (!confirm(`حذف الفصل "${semId}"؟ هذا لن يحذف البيانات المرتبطة به.`)) return;
    CONFIG.semesters = CONFIG.semesters.filter(s => String(s.id) !== String(semId));
    localStorage.setItem('baraa_semesters', JSON.stringify(CONFIG.semesters));
    this.buildFilterUI();
    this.renderAdmin();
    const ok = await this._saveConfigToSheet();
    this.showToast(ok ? 'تم حذف الفصل ✅' : '⚠️ تم الحذف محلياً فقط');
  }

  // --- اتصال Apps Script ---
  /**
   * إرسال طلب GET لـ Apps Script والتحقق من نجاح التنفيذ
   * يُرجع: { ok, data?, error? }
   */
  async _callScript(url) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 20000);
      const resp = await fetch(url, { method: 'GET', redirect: 'follow', signal: ctrl.signal });
      clearTimeout(timer);
      if (!resp.ok) {
        console.error(`❌ Apps Script HTTP ${resp.status}`);
        return { ok: false, error: `HTTP ${resp.status}` };
      }
      const text = await resp.text();
      try {
        const data = JSON.parse(text);
        const ok = data && (data.status === 'ok' || data.status === 'empty');
        if (!ok) console.warn('⚠️ Apps Script returned non-ok status:', data);
        return { ok, data };
      } catch {
        // الاستجابة ليست JSON — اعتبر النجاح إن وصلنا هنا (HTTP 2xx)
        return { ok: true, raw: text };
      }
    } catch (err) {
      console.error('❌ Apps Script:', err.name === 'AbortError' ? 'timeout' : err.message);
      return { ok: false, error: err.message };
    }
  }

  // --- نظام الصلاحيات ---
  _toggleTeamField() {
    const role = document.getElementById('user-role')?.value;
    const group = document.getElementById('user-team-group');
    if (group) group.style.display = role === 'consultant' ? '' : 'none';
  }

  async _addUser() {
    const name = document.getElementById('user-name')?.value.trim();
    const username = document.getElementById('user-username')?.value.trim();
    const password = document.getElementById('user-password')?.value;
    const role = document.getElementById('user-role')?.value;
    // النطاق المتعدد يُحفظ في عمود الفريق مفصولاً بـ "|" (مثل "المتوسطة|سمو|عزم")
    const scopeItems = [...document.querySelectorAll('input[name="user-scope"]:checked')].map(c => c.value);
    const team = scopeItems.join('|');

    if (!name || !username || !password) {
      this.showToast('يرجى ملء جميع الحقول المطلوبة');
      return;
    }
    if (role === 'consultant' && scopeItems.length === 0) {
      this.showToast('يرجى اختيار مرحلة أو فريق واحد على الأقل للمستشار');
      return;
    }

    // البحث في القائمة الموحّدة
    const allUsers = this._sharedUsers.length > 0
      ? this._sharedUsers
      : JSON.parse(localStorage.getItem('baraa_users') || '[]');
    if (allUsers.find(u => u.username === username)) {
      this.showToast('اسم المستخدم موجود مسبقاً');
      return;
    }

    const encodedPassword = btoa(password);
    // المشرف بلا نطاق — صلاحياته كاملة
    const scopedTeam = role === 'consultant' ? team : '';
    const newUser = { name, username, password: encodedPassword, role, team: scopedTeam || null };

    // إرسال للشيت عبر Apps Script
    const scriptURL = CONFIG.sheets.users?.scriptURL;
    if (scriptURL) {
      this.showToast('جارٍ حفظ المستخدم...');
      const params = new URLSearchParams({
        action: 'add',
        username,
        name,
        password: encodedPassword,
        role,
        team: scopedTeam || '',
      });
      // استخدام Image لتجنب مشاكل CORS مع Google Apps Script
      await this._callScript(`${scriptURL}?${params}`);
      // تحديث القائمة محلياً وفي الذاكرة
      this._sharedUsers.push(newUser);
      localStorage.setItem('baraa_users', JSON.stringify(this._sharedUsers));
      this._usersSource = 'sheet';
      this.renderAdmin();
      this.showToast(`تم إنشاء المستخدم "${name}" ✅`);
    } else {
      // حفظ محلي فقط
      const localUsers = JSON.parse(localStorage.getItem('baraa_users') || '[]');
      localUsers.push(newUser);
      localStorage.setItem('baraa_users', JSON.stringify(localUsers));
      this._sharedUsers = localUsers;
      this.renderAdmin();
      this.showToast(`تم إنشاء المستخدم "${name}"`);
    }
  }

  async _removeUser(index) {
    const users = this._sharedUsers.length > 0
      ? [...this._sharedUsers]
      : JSON.parse(localStorage.getItem('baraa_users') || '[]');
    if (!confirm(`حذف المستخدم "${users[index]?.name}"؟`)) return;

    const removed = users[index];

    // حذف من الشيت عبر Apps Script
    const scriptURL = CONFIG.sheets.users?.scriptURL;
    if (scriptURL) {
      this.showToast('جارٍ حذف المستخدم...');
      const params = new URLSearchParams({
        action: 'remove',
        username: removed.username,
      });
      await this._callScript(`${scriptURL}?${params}`);
    }

    users.splice(index, 1);
    localStorage.setItem('baraa_users', JSON.stringify(users));
    this._sharedUsers = users;
    this.renderAdmin();
    this.showToast('تم حذف المستخدم ✅');
  }

  /** للتوافق مع روابط "تسجيل الدخول" القديمة — تفتح شاشة الدخول */
  _showLoginDialog() {
    this._requireLogin();
  }

  /** إظهار شاشة تسجيل الدخول وإخفاء محتوى المنصة */
  _requireLogin() {
    document.body.classList.add('auth-required');
    const gate = document.getElementById('login-gate');
    if (!gate) return;
    gate.classList.remove('hidden');
    const userEl = document.getElementById('login-username');
    const passEl = document.getElementById('login-password');
    if (passEl) passEl.value = '';
    // قائمة المستخدمين لم تُحمَّل (لا شبكة ولا نسخة محلية) — لا يمكن التحقق من أي حساب
    if (!this._sharedUsers.length) {
      this._showLoginError('تعذّر تحميل قائمة المستخدمين — تحقق من الاتصال ثم أعد تحميل الصفحة');
    } else {
      this._showLoginError('');
    }
    setTimeout(() => userEl?.focus(), 50);
  }

  /** إخفاء شاشة الدخول وإظهار المنصة */
  _unlockApp() {
    document.getElementById('login-gate')?.classList.add('hidden');
    document.body.classList.remove('auth-required');
  }

  /** فتح الصفحة المطلوبة في الرابط (#teams …) أو الصفحة الحالية */
  _renderInitialView() {
    const fromHash = this._parseHash();
    if (fromHash && this._canAccess(fromHash.view)) this.navigateTo(fromHash.view, fromHash.params, { scroll: false });
    else this.navigateTo(this._canAccess(this.currentView) ? this.currentView : 'overview', this.viewParams || {}, { scroll: false });
  }

  _showLoginError(message) {
    const el = document.getElementById('login-error');
    if (!el) return;
    el.textContent = message;
    el.classList.toggle('hidden', !message);
  }

  _togglePasswordVisibility() {
    const input = document.getElementById('login-password');
    const btn = document.querySelector('.login-toggle');
    if (!input || !btn) return;
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    btn.setAttribute('aria-pressed', String(show));
    btn.setAttribute('aria-label', show ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور');
  }

  /** التحقق من بيانات الدخول من القائمة الموحّدة (الشيت أو النسخة المحلية) */
  _submitLogin(event) {
    event?.preventDefault();
    const username = document.getElementById('login-username')?.value.trim() || '';
    const password = document.getElementById('login-password')?.value || '';
    if (!username || !password) {
      this._showLoginError('أدخل اسم المستخدم وكلمة المرور');
      return;
    }

    const users = this._sharedUsers.length > 0
      ? this._sharedUsers
      : JSON.parse(localStorage.getItem('baraa_users') || '[]');
    if (!users.length) {
      this._showLoginError('تعذّر تحميل قائمة المستخدمين — تحقق من الاتصال ثم أعد تحميل الصفحة');
      return;
    }

    const user = users.find(u => {
      if (u.username !== username) return false;
      try { return atob(u.password) === password; } catch { return false; }
    });

    if (!user) {
      this._showLoginError('اسم المستخدم أو كلمة المرور غير صحيحة');
      document.getElementById('login-password')?.select();
      return;
    }
    if (!user.role) {
      // الأدوار الملغاة (قائد فريق/منفذ) لا تُمنح دخولاً
      this._showLoginError('صلاحية حسابك لم تعد معتمدة — تواصل مع المشرف');
      return;
    }

    this._currentUser = { name: user.name, role: user.role, team: user.team, username: user.username };
    localStorage.setItem('baraa_user', JSON.stringify(this._currentUser));
    this._showLoginError('');
    this._applyRoleRestrictions();
    this._resetTeamFilterForNewUser();
    this._unlockApp();
    this._renderInitialView();
    this.showToast(`مرحباً ${user.name}`);
  }

  _logout() {
    this._currentUser = null;
    localStorage.removeItem('baraa_user');
    // إعادة إظهار جميع التبويبات وإخفاء شارة المستخدم واستعادة كامل البيانات
    this._applyRoleRestrictions();
    this._resetTeamFilterForNewUser();
    this.showToast('تم تسجيل الخروج');
    // تسجيل الدخول مطلوب — العودة لشاشة الدخول
    this._requireLogin();
  }

  /**
   * شارة المستخدم في الشريط العلوي: اسمه ودوره وزر تسجيل الخروج.
   * كان الخروج متاحاً من لوحة التحكم فقط، والمستشار محجوب عنها فيعلق في حسابه.
   */
  _renderHeaderUser() {
    const el = document.getElementById('user-chip');
    if (!el) return;
    const user = this._currentUser;
    if (!user) {
      el.classList.add('hidden');
      el.innerHTML = '';
      return;
    }
    const role = App.ROLE_LABELS[user.role] || user.role || '';
    el.innerHTML = `
      <span class="user-chip-info" title="${App.esc(user.name)} — ${App.esc(role)}">
        <span class="user-chip-name">👤 ${App.esc(user.name)}</span>
        <span class="user-chip-role">${App.esc(role)}</span>
      </span>
      <button type="button" class="btn-logout" onclick="app._logout()" aria-label="تسجيل الخروج من حساب ${App.esc(user.name)}">
        <span aria-hidden="true">⎋</span> تسجيل الخروج
      </button>`;
    el.classList.remove('hidden');
  }

  /** تغيّر المستخدم يغيّر خيارات المراحل والفرق المتاحة — يُمسح فلترها ويُعاد بناؤها مع تطبيق النطاق */
  _resetTeamFilterForNewUser() {
    this.selectedTeams = new Set();
    this._applyDataScope();
    this._buildTeamChecks();
    this.updateFilterBadge();
  }

  _switchUser() {
    this._logout();
  }

  _applyRoleRestrictions() {
    const user = this._currentUser;
    this._renderHeaderUser();
    if (!user) {
      document.querySelectorAll('.nav-tab').forEach(t => t.style.display = '');
      return;
    }

    const blocked = user.role === 'consultant' ? App.CONSULTANT_BLOCKED_VIEWS : [];
    document.querySelectorAll('.nav-tab').forEach(t => {
      t.style.display = blocked.includes(t.dataset.view) ? 'none' : '';
    });
    // إن كانت الصفحة الحالية محجوبة ننتقل للنظرة العامة
    if (blocked.includes(this.currentView)) this.navigateTo('overview');
  }

  /**
   * النطاق الفعّال للبيانات = صلاحية المستخدم ∩ فلتر المراحل والفرق.
   * - المستشار: المراحل و/أو الفرق المسجّلة له في عمود الفريق بالشيت (مفصولة بـ "|").
   * - فلتر الفرق: ما اختاره المستخدم في لوحة الفلتر (لا يتجاوز صلاحيته).
   * يُقيَّد المصدر نفسه (بيانات المحرك + الفرق والمراحل) فينعكس على كل الصفحات والتقرير المصدَّر،
   * ويُعاد تطبيقه بعد كل جلب للبيانات، ويُستعاد الكامل عند إزالة القيود.
   * لوحة التحكم مستثناة من فلتر الفرق: تعمل دائماً على الإعدادات الكاملة كي لا يُحفظ جزء منها.
   */
  _applyDataScope() {
    const ec = CONFIG.executionColumns, qc = CONFIG.qualityColumns;

    // البيانات الكاملة: إن استُبدلت مصفوفة المحرك بجلب جديد فهي الكاملة، وإلا نستعيد المحفوظة
    const s = this._scope || {};
    const fullExec   = s.scopedExec && this.engine.executionData === s.scopedExec ? s.exec : this.engine.executionData;
    const fullQual   = s.scopedQual && this.engine.qualityData === s.scopedQual ? s.qual : this.engine.qualityData;
    const fullTeams  = s.scopedTeams && CONFIG.teams === s.scopedTeams ? s.teams : CONFIG.teams;
    const fullStages = s.scopedStages && CONFIG.stages === s.scopedStages ? s.stages : CONFIG.stages;

    this.engine.executionData = fullExec;
    this.engine.qualityData = fullQual;
    CONFIG.teams = fullTeams;
    CONFIG.stages = fullStages;
    this._scope = null;

    const user = this._currentUser;
    const isConsultant = !!user && user.role === 'consultant';
    const useTeamFilter = this.selectedTeams.size > 0 && this.currentView !== 'admin';
    if (!isConsultant && !useTeamFilter) return;

    // الفرق المسموح بها بالصلاحية (للمستشار نطاقه؛ نطاق غير صالح كلياً → لا بيانات، الأحوط)
    let allowed = new Set(Object.values(this._roleTeamsMap(fullTeams)).flat());
    // ثم تقاطعها مع فلتر الفرق
    if (useTeamFilter) allowed = new Set([...allowed].filter(t => this.selectedTeams.has(t)));

    const scopedExec = fullExec.filter(r => allowed.has(r[ec.team]));
    const scopedQual = fullQual.filter(r => allowed.has(r[qc.team]));
    // المراحل الظاهرة: التي تضم فريقاً واحداً على الأقل من النطاق، بفرقه المسموحة فقط
    const scopedTeams = {}, scopedStages = {};
    Object.keys(fullTeams).forEach(st => {
      const ts = (fullTeams[st] || []).filter(t => allowed.has(t));
      if (ts.length) {
        scopedTeams[st] = ts;
        if (fullStages[st]) scopedStages[st] = fullStages[st];
      }
    });
    // ليبقى وصف النطاق صحيحاً ("المرحلة …") بعد تقييد CONFIG.stages
    App._scopeFullStages = fullStages;

    this.engine.executionData = scopedExec;
    this.engine.qualityData = scopedQual;
    CONFIG.teams = scopedTeams;
    CONFIG.stages = scopedStages;
    this._scope = {
      exec: fullExec, qual: fullQual, teams: fullTeams, stages: fullStages,
      scopedExec, scopedQual, scopedTeams, scopedStages,
    };
  }

  // --- إدخال البيانات ---
  _updateEntryTeams() {
    const stage = document.getElementById('entry-stage')?.value;
    const teamSelect = document.getElementById('entry-team');
    if (!teamSelect || !stage) return;
    // للمستشار: CONFIG.teams مقيّدة أصلاً بنطاقه عبر _applyDataScope
    const filteredTeams = CONFIG.teams[stage] || [];
    teamSelect.innerHTML = filteredTeams.map(t => `<option value="${t}">${t}</option>`).join('');
  }

  _getEntryData() {
    return {
      executed: document.getElementById('entry-executed')?.value || 'نعم',
      stage: document.getElementById('entry-stage')?.value || '',
      team: document.getElementById('entry-team')?.value || '',
      card: document.getElementById('entry-card')?.value.trim() || '',
      method: document.getElementById('entry-method')?.value || '',
      executor: document.getElementById('entry-executor')?.value.trim() || '',
      duration: document.getElementById('entry-duration')?.value || '',
      hijriDate: document.getElementById('entry-hijri-date')?.value.trim() || '',
      region: document.getElementById('entry-region')?.value.trim() || '',
      placeType: document.getElementById('entry-place-type')?.value || '',
      beneficiaries: document.getElementById('entry-beneficiaries')?.value || '0',
      executorRating: document.getElementById('entry-executor-rating')?.value || '',
      contentRating: document.getElementById('entry-content-rating')?.value || '',
      interactionRating: document.getElementById('entry-interaction-rating')?.value || '',
      notes: document.getElementById('entry-notes')?.value.trim() || '',
    };
  }

  _validateEntry(data) {
    if (!data.team) { this.showToast('يرجى اختيار الفريق'); return false; }
    if (!data.card) { this.showToast('يرجى إدخال اسم البطاقة'); return false; }
    if (!data.executor) { this.showToast('يرجى إدخال اسم المنفذ'); return false; }
    return true;
  }

  async _submitEntry() {
    const data = this._getEntryData();
    if (!this._validateEntry(data)) return;

    const btn = document.getElementById('btn-submit-entry');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ جارٍ الإرسال...'; }

    try {
      await this._sendToGoogleSheets(data);
      this.showToast('تم إرسال البيانات بنجاح إلى Google Sheets');
      this._clearEntryForm();
      // تحديث البيانات
      setTimeout(() => this.refresh(), 2000);
    } catch (err) {
      console.error('Submit error:', err);
      this.showToast('تعذّر الإرسال — تم الحفظ محلياً');
      this._saveEntryLocally();
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '📤 إرسال إلى Google Sheets'; }
    }
  }

  async _sendToGoogleSheets(data) {
    // Google Sheets API عبر Apps Script Web App
    // يجب نشر Apps Script كـ Web App وإضافة الرابط هنا
    const APPS_SCRIPT_URL = localStorage.getItem('baraa_apps_script_url') || '';

    if (!APPS_SCRIPT_URL) {
      // إذا لم يتم إعداد الرابط، نستخدم Google Forms كبديل
      // نبني رابط pre-filled form
      const formUrl = `https://docs.google.com/forms/d/e/YOUR_FORM_ID/formResponse`;
      // في الوضع الحالي نحفظ محلياً ونطلب من المستخدم إعداد الرابط
      throw new Error('يرجى إعداد رابط Apps Script في الإعدادات');
    }

    const timestamp = new Date().toISOString();
    const payload = {
      timestamp,
      ...data,
    };

    const response = await fetch(APPS_SCRIPT_URL, {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    return true;
  }

  _saveEntryLocally() {
    const data = this._getEntryData();
    if (!this._validateEntry(data)) return;

    data._savedAt = new Date().toLocaleString('ar-SA');
    const pending = JSON.parse(localStorage.getItem('baraa_pending_entries') || '[]');
    pending.push(data);
    localStorage.setItem('baraa_pending_entries', JSON.stringify(pending));

    // أيضاً نضيفها للبيانات المحلية للعرض الفوري
    const col = CONFIG.executionColumns;
    const row = new Array(17).fill('');
    row[col.timestamp] = new Date().toISOString();
    row[col.executed] = data.executed;
    row[col.stage] = data.stage;
    row[col.team] = data.team;
    row[col.card] = data.card;
    row[col.method] = data.method;
    row[col.executor] = data.executor;
    row[col.duration] = data.duration;
    row[col.hijriDate] = data.hijriDate;
    row[col.region] = data.region;
    row[col.placeType] = data.placeType;
    row[col.beneficiaries] = data.beneficiaries;
    row[col.executorRating] = data.executorRating;
    row[col.contentRating] = data.contentRating;
    row[col.interactionRating] = data.interactionRating;
    row[col.notes] = data.notes;
    this.engine.executionData.push(row);

    this.showToast('تم الحفظ محلياً + إضافته للعرض الفوري');
    this._clearEntryForm();
    this.renderAdmin();
  }

  _clearEntryForm() {
    ['entry-card', 'entry-executor', 'entry-duration', 'entry-hijri-date', 'entry-region', 'entry-beneficiaries', 'entry-notes'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });
  }

  async _resubmitEntry(index) {
    const pending = JSON.parse(localStorage.getItem('baraa_pending_entries') || '[]');
    const entry = pending[index];
    if (!entry) return;
    try {
      await this._sendToGoogleSheets(entry);
      pending.splice(index, 1);
      localStorage.setItem('baraa_pending_entries', JSON.stringify(pending));
      this.showToast('تم الإرسال بنجاح');
      this.renderAdmin();
    } catch (err) {
      this.showToast('تعذّر الإرسال — حاول مرة أخرى');
    }
  }

  _removePendingEntry(index) {
    const pending = JSON.parse(localStorage.getItem('baraa_pending_entries') || '[]');
    pending.splice(index, 1);
    localStorage.setItem('baraa_pending_entries', JSON.stringify(pending));
    this.renderAdmin();
  }

  async _submitAllPending() {
    const pending = JSON.parse(localStorage.getItem('baraa_pending_entries') || '[]');
    let success = 0, fail = 0;
    const remaining = [];
    for (const entry of pending) {
      try {
        await this._sendToGoogleSheets(entry);
        success++;
      } catch (err) {
        remaining.push(entry);
        fail++;
      }
    }
    localStorage.setItem('baraa_pending_entries', JSON.stringify(remaining));
    this.showToast(`تم إرسال ${success} — فشل ${fail}`);
    this.renderAdmin();
  }

  // --- تصدير/استيراد ---
  _exportSettings() {
    const settings = {
      targets: JSON.parse(localStorage.getItem('baraa_targets') || '{}'),
      teams: CONFIG.teams,
      users: JSON.parse(localStorage.getItem('baraa_users') || '[]'),
      semesters: localStorage.getItem('baraa_semesters') ? JSON.parse(localStorage.getItem('baraa_semesters')) : null,
      pendingEntries: JSON.parse(localStorage.getItem('baraa_pending_entries') || '[]'),
      appsScriptUrl: localStorage.getItem('baraa_apps_script_url') || '',
      exportDate: new Date().toISOString(),
    };
    const blob = new Blob([JSON.stringify(settings, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `baraa-settings-${new Date().toISOString().split('T')[0]}.json`;
    a.click();
    URL.revokeObjectURL(url);
    this.showToast('تم تصدير الإعدادات');
  }

  _importSettings(input) {
    const file = input.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const settings = JSON.parse(e.target.result);
        if (settings.targets) localStorage.setItem('baraa_targets', JSON.stringify(settings.targets));
        if (settings.teams) {
          CONFIG.teams = settings.teams;
          localStorage.setItem('baraa_teams', JSON.stringify(settings.teams));
        }
        if (settings.users) localStorage.setItem('baraa_users', JSON.stringify(settings.users));
        if (settings.semesters) {
          CONFIG.semesters = settings.semesters;
          localStorage.setItem('baraa_semesters', JSON.stringify(settings.semesters));
        }
        if (settings.pendingEntries) localStorage.setItem('baraa_pending_entries', JSON.stringify(settings.pendingEntries));
        if (settings.appsScriptUrl) localStorage.setItem('baraa_apps_script_url', settings.appsScriptUrl);
        this.renderAdmin();
        this.showToast('تم استيراد الإعدادات');
      } catch (err) {
        this.showToast('خطأ في قراءة الملف');
      }
    };
    reader.readAsText(file);
    input.value = '';
  }

  _clearAllSettings() {
    ['baraa_targets', 'baraa_teams', 'baraa_users', 'baraa_user', 'baraa_semesters',
     'baraa_recent_searches', 'baraa_pending_entries', 'baraa_apps_script_url'].forEach(k => localStorage.removeItem(k));
    this._currentUser = null;
    this._applyRoleRestrictions();
    this.showToast('تم مسح جميع الإعدادات المحلية');
    this._requireLogin();
  }

  // ==================== تصدير PDF (تقرير التقييم الأسبوعي لأداء الفرق) ====================
  async exportPDF() {
    try {
      const { jsPDF } = window.jspdf || {};
      if (!jsPDF) { this.showToast('مكتبة PDF غير متوفرة'); return; }
      if (typeof html2canvas === 'undefined') { this.showToast('مكتبة html2canvas غير متوفرة'); return; }

      this.showToast('جاري إنشاء التقرير…');

      // 1) تجهيز البيانات
      const filter = this.getCurrentFilter();
      const stats  = this.engine.getOverallStats(filter);
      const semId  = (filter.semesters && filter.semesters[0]) || this.engine.getCurrentSemesterId();
      const semester = CONFIG.semesters.find(s => s.id === semId);
      const { elapsedWeeks, totalWeeks, ratio } = this._semesterElapsed(semester);

      const today = new Date();
      const hijriToday = this.engine.hijriDisplayFromGregorian(
        `${today.getFullYear()}/${today.getMonth()+1}/${today.getDate()}`
      );

      // 2) بناء HTML بتصميم مطابق للتصميم المطلوب
      const reportHTML = this._buildReportHTML({ stats, hijriToday, ratio });

      // 3) حاوية مؤقتة خارج الشاشة
      const host = document.createElement('div');
      host.style.cssText = `
        position: fixed; top: -20000px; left: 0;
        width: 1400px; background: #FAF9F5;
        font-family: 'Tajawal', sans-serif; direction: rtl;
      `;
      host.innerHTML = reportHTML;
      document.body.appendChild(host);

      // انتظار تحميل الخطوط والرسم
      if (document.fonts && document.fonts.ready) {
        try { await document.fonts.ready; } catch (_) {}
      }
      await new Promise(r => setTimeout(r, 150));

      // 4) التقاط كـ canvas
      const canvas = await html2canvas(host.firstElementChild, {
        scale: 2,
        backgroundColor: '#FAF9F5',
        useCORS: true,
        logging: false,
      });

      // 5) إدراج في PDF (A4 landscape)
      const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
      const pageW = 297, pageH = 210;
      const imgData = canvas.toDataURL('image/png');
      // الحفاظ على النسبة داخل الصفحة
      const ratioImg = canvas.width / canvas.height;
      const ratioPage = pageW / pageH;
      let drawW, drawH;
      if (ratioImg > ratioPage) { drawW = pageW; drawH = pageW / ratioImg; }
      else { drawH = pageH; drawW = pageH * ratioImg; }
      const offX = (pageW - drawW) / 2;
      const offY = (pageH - drawH) / 2;
      doc.addImage(imgData, 'PNG', offX, offY, drawW, drawH, undefined, 'FAST');

      // تنظيف
      document.body.removeChild(host);

      const fname = `تقرير-بارع-${today.toISOString().split('T')[0]}.pdf`;
      doc.save(fname);
      this.showToast('تم تصدير التقرير بنجاح');
    } catch (err) {
      console.error('PDF export error:', err);
      this.showToast('خطأ في تصدير التقرير');
    }
  }

  // حساب الأسابيع المنقضية من الفصل الدراسي
  _semesterElapsed(semester) {
    if (!semester) return { elapsedWeeks: 0, totalWeeks: 1, ratio: 0 };
    const [sy, sm, sd] = semester.startGreg.split('/').map(Number);
    const [ey, em, ed] = semester.endGreg.split('/').map(Number);
    const start = new Date(sy, sm - 1, sd);
    const end   = new Date(ey, em - 1, ed);
    const today = new Date();
    const dayMs = 24 * 60 * 60 * 1000;
    const totalDays = Math.max(1, Math.round((end - start) / dayMs));
    const elapsedDays = Math.max(0, Math.min(totalDays, Math.round((today - start) / dayMs)));
    const totalWeeks = Math.max(1, Math.ceil(totalDays / 7));
    const elapsedWeeks = Math.max(0, Math.min(totalWeeks, Math.floor(elapsedDays / 7)));
    const ratio = Math.max(0, Math.min(1, elapsedDays / totalDays));
    return { elapsedWeeks, totalWeeks, ratio };
  }

  // استنتاج حالة الزيارة
  _deriveVisitStatus(team, ratio) {
    const expected = ratio * (team.target || 0);
    const executed = team.executions || 0;
    if (executed >= expected && executed > 0) {
      return { text: 'جرى تنفيذها', color: '#3B915A' };
    }
    if (expected - executed >= 2.5 && ratio >= 0.25) {
      return { text: 'مؤجلة اتفاقًا', color: '#C45A4A' };
    }
    return { text: 'لم يحن موعدها', color: '#D48C2E' };
  }

  _toArabicDigitsNoGroup(n) {
    const s = String(n);
    let out = '';
    for (const ch of s) {
      const c = ch.charCodeAt(0);
      if (c >= 48 && c <= 57) out += String.fromCharCode(0x0660 + (c - 48));
      else out += ch;
    }
    return out;
  }

  _buildReportHTML({ stats, hijriToday, ratio }) {
    const TEAL_DARK = '#1C5C5C';
    const TEAL_MID  = '#3F837A';
    const TEAL_LT   = '#9BC9C1';
    const TRACK     = '#E9ECEA';
    const BORDER    = '#E2E2DC';

    const toArDig = (n) => this._toArabicDigitsNoGroup(n);
    const fmtPct = (v, digits = 1) => {
      if (!isFinite(v)) v = 0;
      const s = digits === 0 ? Math.round(v).toString() : v.toFixed(digits).replace(/\.0$/, '');
      return toArDig(s) + '٪';
    };

    // بناء صفوف لكل مرحلة
    const stagesHTML = Object.entries(CONFIG.stages).map(([stageName, stageConf]) => {
      const s = stats.stageStats[stageName];
      if (!s || !s.teams || s.teams.length === 0) return '';
      // حساب إجمالي المرحلة (نسبة الإنجاز الكلية)
      const stageTotalTarget = s.teams.reduce((acc, t) => acc + (t.target || 0), 0);
      const stageExecuted    = s.teams.reduce((acc, t) => acc + (t.executions || 0), 0);
      const stageRate = stageTotalTarget > 0 ? Math.min(100, (stageExecuted / stageTotalTarget) * 100) : 0;

      const teamsHTML = s.teams.map(team => {
        const target = team.target || 0;
        const execPct  = target > 0 ? Math.min(100, (team.executions / target) * 100) : 0;
        const todayPct = ratio * 100;
        const status = this._deriveVisitStatus(team, ratio);
        return `
        <div class="row">
          <div class="cell total-cell"></div>
          <div class="cell pill visit" style="color:${status.color}">${status.text}</div>
          <div class="cell pill cards">${toArDig(team.uniqueCards || 0)} من ${toArDig(target)}</div>
          <div class="cell progress-wrap">
            <div class="bar-track">
              <div class="bar-today" style="width:${todayPct}%"></div>
              <div class="bar-exec"  style="width:${execPct}%"></div>
            </div>
            <div class="pin pin-exec"  style="right:${100 - execPct}%">
              <span class="pin-label pin-label-filled">${fmtPct(execPct, execPct % 1 === 0 ? 0 : 1)}</span>
              <span class="pin-dot pin-dot-filled"></span>
            </div>
            <div class="pin pin-today" style="right:${100 - todayPct}%">
              <span class="pin-label">${fmtPct(todayPct, todayPct % 1 === 0 ? 0 : 1)}</span>
              <span class="pin-dot"></span>
            </div>
            <div class="pin pin-total" style="right:0%">
              <span class="pin-label">${toArDig(100)}٪</span>
              <span class="pin-dot"></span>
            </div>
          </div>
          <div class="cell pill team">${team.name}</div>
          <div class="cell stage-cell"></div>
        </div>`;
      }).join('');

      return `
        <div class="stage-block">
          <div class="stage-tag"><span>${stageConf.label.replace('المرحلة ', '')}</span></div>
          <div class="stage-rows">${teamsHTML}</div>
          <div class="stage-total">${fmtPct(stageRate, 1)}</div>
        </div>`;
    }).join('');

    return `
    <div id="baraa-pdf-report" style="
      width: 1400px; padding: 30px 34px; background: #FAF9F5;
      font-family: 'Tajawal', sans-serif; color: #333; direction: rtl;
      box-sizing: border-box;
    ">
      <style>
        #baraa-pdf-report * { box-sizing: border-box; }
        #baraa-pdf-report .header { display: flex; align-items: flex-start; justify-content: space-between; margin-bottom: 20px; }
        #baraa-pdf-report .title-wrap { flex: 1; text-align: center; padding-top: 4px; }
        #baraa-pdf-report .title { font-size: 32px; font-weight: 800; color: ${TEAL_MID}; margin: 0; }
        #baraa-pdf-report .subtitle { font-size: 16px; font-weight: 500; color: ${TEAL_MID}; margin-top: 4px; opacity: 0.9; }
        #baraa-pdf-report .logo-box {
          display: flex; align-items: center; gap: 10px;
          background: #fff; border: 1px solid ${BORDER}; border-radius: 10px;
          padding: 10px 16px; min-width: 200px;
        }
        #baraa-pdf-report .logo-name { font-size: 24px; font-weight: 800; color: ${TEAL_MID}; }
        #baraa-pdf-report .logo-sub  { font-size: 8px; color: #666; margin-top: 2px; }
        #baraa-pdf-report .logo-sep  { width: 1px; height: 40px; background: ${BORDER}; }

        #baraa-pdf-report .col-headers { display: flex; align-items: stretch; gap: 8px; margin-bottom: 6px; }
        #baraa-pdf-report .col-headers .hdr {
          background: ${TEAL_MID}; color: white; padding: 10px 4px;
          border-radius: 8px; font-weight: 700; font-size: 14px; text-align: center;
        }
        #baraa-pdf-report .hdr-total   { width: 92px; }
        #baraa-pdf-report .hdr-visit   { width: 130px; }
        #baraa-pdf-report .hdr-cards   { width: 90px; }
        #baraa-pdf-report .hdr-progress{ flex: 1; }
        #baraa-pdf-report .hdr-team    { width: 72px; }
        #baraa-pdf-report .hdr-stage   { width: 34px; }

        #baraa-pdf-report .legend { display: flex; justify-content: space-around; padding: 6px 0 12px; font-size: 10px; color: #555; }
        #baraa-pdf-report .legend .item { display: flex; align-items: center; gap: 6px; }
        #baraa-pdf-report .legend .dot { width: 9px; height: 9px; border-radius: 50%; border: 1px solid #bbb; }

        #baraa-pdf-report .stage-block {
          display: flex; align-items: stretch; gap: 8px; margin-bottom: 14px;
          min-height: 60px;
        }
        #baraa-pdf-report .stage-total {
          width: 92px; background: #fff; border: 1px solid ${BORDER}; border-radius: 8px;
          display: flex; align-items: center; justify-content: center;
          font-size: 26px; font-weight: 800; color: ${TEAL_MID};
          order: 1;
        }
        #baraa-pdf-report .stage-rows { flex: 1; display: flex; flex-direction: column; gap: 6px; order: 2; }
        #baraa-pdf-report .stage-tag {
          width: 34px; background: ${TEAL_MID}; border-radius: 8px;
          display: flex; align-items: center; justify-content: center;
          color: white; order: 3;
        }
        #baraa-pdf-report .stage-tag span {
          writing-mode: vertical-rl; transform: rotate(180deg);
          font-weight: 700; font-size: 17px; letter-spacing: 2px;
        }

        #baraa-pdf-report .row { display: flex; align-items: center; gap: 8px; height: 32px; }
        #baraa-pdf-report .cell { height: 28px; display: flex; align-items: center; justify-content: center; }
        #baraa-pdf-report .pill {
          background: #fff; border: 1px solid ${BORDER}; border-radius: 999px;
          font-weight: 700; font-size: 12px; padding: 0 8px;
        }
        #baraa-pdf-report .total-cell { width: 92px; }
        #baraa-pdf-report .stage-cell { width: 34px; }
        #baraa-pdf-report .visit { width: 130px; }
        #baraa-pdf-report .cards { width: 90px; color: #555; font-weight: 600; }
        #baraa-pdf-report .team  { width: 72px; color: ${TEAL_MID}; }

        #baraa-pdf-report .progress-wrap { flex: 1; position: relative; height: 28px; }
        #baraa-pdf-report .bar-track {
          position: absolute; left: 0; right: 0; top: 50%; transform: translateY(-50%);
          height: 10px; background: ${TRACK}; border-radius: 5px; overflow: hidden;
        }
        #baraa-pdf-report .bar-today {
          position: absolute; left: 0; top: 0; bottom: 0; background: ${TEAL_LT}; border-radius: 5px;
        }
        #baraa-pdf-report .bar-exec {
          position: absolute; left: 0; top: 0; bottom: 0; background: ${TEAL_DARK}; border-radius: 5px;
        }
        #baraa-pdf-report .pin {
          position: absolute; top: 0; transform: translateX(50%);
          display: flex; flex-direction: column; align-items: center; gap: 2px;
        }
        #baraa-pdf-report .pin-dot {
          width: 7px; height: 7px; border-radius: 50%;
          background: #fff; border: 1px solid #999; margin-top: 2px;
        }
        #baraa-pdf-report .pin-dot-filled {
          background: ${TEAL_DARK}; border-color: ${TEAL_DARK};
        }
        #baraa-pdf-report .pin-label {
          font-size: 10px; font-weight: 700; color: #555;
          background: #FAF9F5; padding: 0 4px; white-space: nowrap;
        }
        #baraa-pdf-report .pin-label-filled { color: ${TEAL_DARK}; }

        #baraa-pdf-report .footer {
          margin-top: 16px; text-align: center;
          font-size: 12px; color: #555; font-weight: 500;
        }
        #baraa-pdf-report .footer .q { color: ${TEAL_MID}; font-weight: 700; }
      </style>

      <div class="header">
        <div class="logo-box">
          <div>
            <div class="logo-name">الرياحين</div>
            <div class="logo-sub">برنامج بناء الشخصية المتكاملة</div>
          </div>
          <div class="logo-sep"></div>
          <div class="logo-name">بارع</div>
        </div>
        <div class="title-wrap">
          <div class="title">التقييم الأسبوعي لأداء الفرق</div>
          <div class="subtitle">— حتى تاريخ ${hijriToday} —</div>
          ${this._effectiveScopeLabel() ? `<div class="subtitle">${this._effectiveScopeLabel()}</div>` : ''}
        </div>
        <div style="width: 220px;"></div>
      </div>

      <div class="col-headers">
        <div class="hdr hdr-total">الإجمالي</div>
        <div class="hdr hdr-visit">الزيارة</div>
        <div class="hdr hdr-cards">البطاقات</div>
        <div class="hdr hdr-progress">نسبة التقدم مقارنةً بالمطلوب</div>
        <div class="hdr hdr-team">الفريق</div>
        <div class="hdr hdr-stage">المرحلة</div>
      </div>

      <div class="legend">
        <div class="item"><span class="dot" style="background:${TRACK}"></span>مستهدف الفصل الكلي</div>
        <div class="item"><span class="dot" style="background:${TEAL_LT}"></span>المستهدف حتى تاريخ التقرير</div>
        <div class="item"><span class="dot" style="background:${TEAL_DARK}"></span>المنفذ حتى تاريخ التقرير</div>
      </div>

      ${stagesHTML}

      <div class="footer">
        <span class="q">س/ لماذا المطلوب مني أكثر من غيري؟</span>
        &nbsp;&nbsp;|&nbsp;&nbsp;
        <span>ج/ لأن درجتك محسوبة باعتبار استحقاق الزيارة</span>
      </div>
    </div>`;
  }

  // ==================== احتفالات ====================
  showCelebration(message, icon = '🎉') {
    // كونفيتي
    const overlay = document.createElement('div');
    overlay.className = 'celebration-overlay';
    document.body.appendChild(overlay);

    const colors = ['#4A7EA5', '#6FA96C', '#E8A838', '#D95F5F', '#5E9B8A', '#8FCA8C'];
    for (let i = 0; i < 60; i++) {
      const piece = document.createElement('div');
      piece.className = 'confetti-piece';
      piece.style.left = Math.random() * 100 + '%';
      piece.style.background = colors[Math.floor(Math.random() * colors.length)];
      piece.style.animationDelay = Math.random() * 1 + 's';
      piece.style.animationDuration = (2 + Math.random() * 2) + 's';
      overlay.appendChild(piece);
    }

    // رسالة
    const toast = document.createElement('div');
    toast.className = 'milestone-toast';
    toast.innerHTML = `
      <div class="milestone-icon">${icon}</div>
      <div class="milestone-text">${message}</div>
    `;
    document.body.appendChild(toast);

    setTimeout(() => { overlay.remove(); toast.remove(); }, 4000);
  }

  destroyChart(id) {
    if (this.charts[id]) {
      this.charts[id].destroy();
      delete this.charts[id];
    }
  }
}

// ==================== تشغيل التطبيق ====================
let app;
document.addEventListener('DOMContentLoaded', () => {
  app = new App();
  app.setupNavigation();
  app.init();
});
