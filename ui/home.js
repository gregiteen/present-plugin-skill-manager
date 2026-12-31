/**
 * Skill Manager — Conservative Skill Optimization & Routing.
 *
 * Plum proofing desk.
 * Provides live telemetry on authorized skill roots, node placement,
 * conservative optimization audits, and bounded metadata routing.
 *
 * Zero mock metrics, zero simulated counters, zero fake timers.
 */

const DASH = '—';

export function escapeHtml(str) {
  if (typeof str !== 'string') return '';
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function asObject(result) {
  if (!result) return null;
  if (typeof result === 'object' && !Array.isArray(result)) return result;
  if (typeof result === 'string') {
    try {
      const parsed = JSON.parse(result);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch {
      return null;
    }
  }
  return null;
}

export function ownerResult(reply) {
  const result = asObject(reply?.output ?? reply);
  if (!result || result.ok === false && !Array.isArray(result.results) ||
      reply?.success === false && !Array.isArray(result?.results)) {
    throw new Error(result?.error || 'Skill Manager did not return a report');
  }
  return result;
}

export class SkillManagerHome extends HTMLElement {
  constructor() {
    super();
    this.screen = 'status';
    this.busy = false;
    this.statusData = null;
    this.auditData = null;
    this.routeData = null;
    this.ingestionData = null;
    this.pendingIngest = false;
    this.routeQuery = '';
    this.lastAttempt = null;
    this.actionMessage = null;
    this.nativeData = null;
    this.nativeBusy = false;
    this.nativeSeq = 0;
    this._unsubScope = null;
  }

  get screens() {
    return [
      { id: 'status', label: 'Status & Roots' },
      { id: 'audit', label: 'Audit Packages' },
      { id: 'optimize', label: 'Optimization' },
      { id: 'route', label: 'Route Evaluation' },
      { id: 'ingest', label: 'IDE Ingestion' },
    ];
  }

  _applyTheme(theme) {
    const mode = (typeof theme === "object" ? (theme?.darkMode ? "dark" : "light") : theme) === "dark" ? "dark" : "light";
    if (typeof this.setAttribute === "function") this.setAttribute("data-theme", mode);
  }

  get host() { return this.bridge; }
  set host(value) {
    if (typeof this._unsubTheme === "function") { try { this._unsubTheme(); } catch {} this._unsubTheme = null; }
    if (typeof this._unsubScope === 'function') this._unsubScope();
    this._unsubScope=null;this.nativeSeq++;this.nativeData=null;this.nativeBusy=false;
    this.statusData=null;this.auditData=null;this.routeData=null;this.ingestionData=null;this.pendingIngest=false;this.actionMessage=null;
    this.bridge = value;
    this.bindNativeScope();
    const initial = value?.surface?.theme?.();
    if (initial) this._applyTheme(initial);
    if (typeof value?.surface?.onThemeChange === "function") {
      this._unsubTheme = value.surface.onThemeChange(next => this._applyTheme(next));
    }
    if (this.isConnected && value?.run) {this.renderHome();void this.readAll();}
  }

  disconnectedCallback() {
    // Present's stable owner element may be reattached synchronously during
    // a shell paint. Retain the binding and its one in-flight read in that case.
    queueMicrotask(()=>{
      if(this.isConnected)return;
      this._nativeConnected=false;
      if(typeof this._unsubScope==='function') this._unsubScope();
      this._unsubScope=null;this.nativeSeq++;this.nativeData=null;this.nativeBusy=false;
      if (typeof this._unsubTheme === "function") { try { this._unsubTheme(); } catch {} this._unsubTheme = null; }
    });
  }

  connectedCallback() {
    if(this._nativeConnected)return;
    this._nativeConnected=true;
    if (typeof this.hasAttribute === "function" && !this.hasAttribute("data-theme")) {
      const dark = typeof globalThis.matchMedia === "function" && globalThis.matchMedia("(prefers-color-scheme: dark)").matches;
      this._applyTheme(this.bridge?.surface?.theme?.() || (dark ? "dark" : "light"));
    }
    if (!this.shadowRoot) {
      this.attachShadow({ mode: 'open' });
    }
    this.bindNativeScope();
    this.renderHome();
    this.readAll();
  }

  isScoped(){return !!this.host&&('scope' in this.host);}
  bindNativeScope(){
    if(this.isScoped()&&!this._unsubScope&&typeof this.host.onScopeChange==='function')this._unsubScope=this.host.onScopeChange(()=>{this.nativeSeq++;this.nativeData=null;this.nativeBusy=false;this.paint();if(this.isConnected)void this.readNative();});
  }
  async readNative(){
    if(!this.isScoped()||this.host.scope?.status!=='ready'||this.nativeBusy)return;
    const host=this.host,key=host.scope.key,seq=++this.nativeSeq;
    this.nativeBusy=true;this.paint();
    const current=()=>this.nativeSeq===seq&&this.host===host&&host.scope?.status==='ready'&&host.scope.key===key;
    try{
      if(typeof host.skillManagerSummary!=='function')throw Error('Typed owner summary unavailable');
      const d=await host.skillManagerSummary();
      if(d?.coverage!=='selected-node-review-counts-only'||!['observed','not-observed','unconfigured','unavailable'].includes(d.state))throw Error('Invalid summary');
      if(d.state==='observed'&&(!Number.isFinite(Date.parse(d.observedAt))||!d.counts||['review','error','current','applied'].some(k=>d.counts[k]!==null&&(!Number.isSafeInteger(d.counts[k])||d.counts[k]<0))))throw Error('Invalid proof counts');
      if(current())this.nativeData=d;
    }catch{if(current())this.nativeData={state:'unavailable'};}
    finally{if(this.nativeSeq===seq){this.nativeBusy=false;this.paint();}}
  }
  renderNative(){
    if(!this.shadowRoot)return;
    const ready=this.host?.scope?.status==='ready',d=this.nativeData;
    const count=k=>d?.state==='observed'&&Number.isSafeInteger(d.counts?.[k])&&d.counts[k]>=0?String(d.counts[k]):'—';
    const status=!ready?'Device unavailable':this.nativeBusy?'Reading…':d?.state==='observed'?'Proofing report':d?.state==='unconfigured'?'Not configured':d?.state==='unavailable'?'Not on selected node':'No report observed';
    const card=(k,label)=>'<div class="metric"><small>'+label+'</small><strong>'+count(k)+'</strong></div>';
    this.shadowRoot.innerHTML=`<style>
:host{display:block;padding:clamp(12px,3vw,24px);--ink:var(--ph-obj-ink,#523a51);--muted:var(--ph-muted,#735f74);--material:var(--ph-obj-bg,rgba(249,240,248,.83));--stroke:var(--ph-obj-border,rgba(131,92,130,.22));--plum:#87447e;color:var(--ink);font:14px/1.45 system-ui;overscroll-behavior:contain}
:host([data-theme=dark]){--ink:var(--ph-obj-ink,#f4e9f2);--muted:var(--ph-muted,#c7b5c5);--material:var(--ph-obj-bg,rgba(68,59,69,.84));--stroke:var(--ph-obj-border,rgba(214,177,211,.2));--plum:#d198c9}
*{box-sizing:border-box}main{max-width:640px;margin:auto}.top{display:flex;align-items:center;justify-content:space-between;margin-bottom:16px}.brand{display:flex;align-items:center;gap:11px}.symbol{width:42px;height:42px;display:grid;place-items:center;border-radius:12px;background:#87447e;color:#fff;font-size:23px}h1{font:500 clamp(24px,6vw,35px)/1.05 Georgia,serif;letter-spacing:-.035em;margin:0}button{min-width:48px;min-height:48px;border:1px solid var(--stroke);border-radius:var(--ph-radius,14px);background:var(--material);font-size:24px;color:var(--ink);cursor:pointer;touch-action:manipulation;transition:transform .15s ease}button:active{transform:scale(.96)}button:disabled{opacity:.48}button:focus-visible{outline:3px solid var(--plum);outline-offset:3px}.card{background:var(--material);backdrop-filter:blur(16px);border:1px solid var(--stroke);border-radius:var(--ph-radius,20px);padding:20px;box-shadow:0 10px 25px rgba(83,51,81,.08);margin-bottom:12px}h2{font:500 24px Georgia,serif;margin:3px 0 13px}small,p{color:var(--muted);margin:4px 0}.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.metric{border:1px solid var(--stroke);border-radius:12px;padding:13px}.metric strong{display:block;font-size:clamp(22px,6vw,36px);letter-spacing:-.04em;overflow-wrap:anywhere}.meta{font-size:12px} @media(prefers-reduced-motion:reduce){button{transition:none}}
</style><main><header class="top"><div class="brand"><span aria-hidden="true" class="symbol"><svg width="27" height="27" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 3 19 13 29 16 19 19 16 29 13 19 3 16 13 13Z"/><path d="m23 23 3 3 5-6"/></svg></span><h1>Skills</h1></div><button aria-label="Refresh proofing" ${!ready||this.nativeBusy?'disabled':''}>↻</button></header><section class="card" aria-live="polite" aria-busy="${this.nativeBusy}"><small>Selected device</small><h2>${status}</h2><div class="grid">${card('review','Review')}${card('error','Errors')}${card('current','Current')}${card('applied','Applied')}</div><p class="meta">${d?.state==='observed'?'Last report '+escapeHtml(new Date(d.observedAt).toLocaleString()):'No verified counts yet'}</p></section><p class="meta">Read-only · Review and changes in Skill Manager CLI</p></main>`;
    this.shadowRoot.querySelector('button')?.addEventListener('click',()=>this.readNative());
  }
  async readAll() {
    if(this.isScoped())return this.readNative();
    this.lastAttempt = new Date().toISOString();
    if (!this.host?.run) {
      this.paint();
      return;
    }

    this.busy = true;
    this.paint();

    try {
      const res = await this.host.run('status', ['--json']);
      this.statusData = ownerResult(res);
    } catch (err) {
      this.statusData = null;
      this.actionMessage = { tone: 'danger', text: `Status read failed: ${err.message || 'Host error'}` };
    } finally {
      this.busy = false;
      this.paint();
    }
  }

  async runAudit() {
    if (this.isScoped()||!this.host?.run) return;
    this.busy = true;
    this.actionMessage = null;
    this.paint();

    try {
      this.auditData = await this.readReport('audit');
      const counts = this.auditData.counts || {};
      this.actionMessage = { tone: counts.error || counts.review ? 'danger' : 'ok',
        text: `Audit returned ${counts.review || 0} to review and ${counts.error || 0} errors.` };
    } catch (err) {
      this.actionMessage = { tone: 'danger', text: `Audit failed: ${err.message || 'Execution error'}` };
    } finally {
      this.busy = false;
      this.paint();
    }
  }

  async runOptimize() {
    if (this.isScoped()||!this.host?.run) return;
    this.busy = true;
    this.actionMessage = null;
    this.paint();

    try {
      this.auditData = await this.readReport('optimize');
      const counts = this.auditData.counts || {};
      this.actionMessage = { tone: counts.error || counts.review ? 'danger' : 'ok',
        text: `Optimization reported ${counts.applied || 0} applied and ${counts.error || 0} errors.` };
    } catch (err) {
      this.actionMessage = { tone: 'danger', text: `Optimization failed: ${err.message || 'Execution error'}` };
    } finally {
      this.busy = false;
      this.paint();
    }
  }

  async readReport(operation) {
    if(this.isScoped())throw Error('Only selected-device proofing is allowed in native Home');
    try {
      return ownerResult(await this.host.run(operation, ['--json']));
    } catch (error) {
      const lines = String(error?.message || '').split('\n').reverse();
      for (const line of lines) {
        const report = asObject(line.trim());
        if (Array.isArray(report?.results) && asObject(report.counts)) return report;
      }
      throw error;
    }
  }

  async runRoute(query) {
    if (this.isScoped()||!this.host?.run || !query) return;
    this.busy = true;
    this.actionMessage = null;
    this.paint();

    try {
      const res = await this.host.run('route', [query, '--json']);
      this.routeData = ownerResult(res);
      this.actionMessage = { tone: 'ok', text: 'Route metadata evaluation completed.' };
    } catch (err) {
      this.actionMessage = { tone: 'danger', text: `Route failed: ${err.message || 'Routing error'}` };
    } finally {
      this.busy = false;
      this.paint();
    }
  }

  computeVerdict() {
    if (!this.statusData) {
      return { tone: 'muted', label: 'Connecting', detail: 'Reading host status...' };
    }
    if (!this.statusData.configured) {
      return {
        tone: 'warn',
        label: 'Unconfigured',
        detail: 'Authorized node and skill roots required',
      };
    }
    const counts = this.statusData.lastReport?.counts || {};
    if (counts.error) {
      return {
        tone: 'danger',
        label: 'Errors Found',
        detail: `${counts.error} package optimization failures reported`,
      };
    }
    if (counts.review) {
      return {
        tone: 'warn',
        label: 'Review Required',
        detail: `${counts.review} packages require manual review`,
      };
    }
    return {
      tone: 'ok',
      label: 'Active & Verified',
      detail: `Placed on node ${this.statusData.node || 'local'}`,
    };
  }

  renderHome() {
    if(this.isScoped())return this.renderNative();
    const root = this.shadowRoot;
    if (!root) return;

    root.innerHTML = `
      <style>
        :host {
          overscroll-behavior: contain;
          display: block;
          font-family: var(--ph-font-sans, var(--typography-body-font-family, system-ui, sans-serif));
          color: var(--ph-obj-ink, var(--color-text, #fdf4ff));
          background: var(--face-surface, #180b1e);
          border: 1px solid var(--face-border, #3b124d);
          border-radius: var(--ph-radius, 8px);
          padding: 16px;
          box-sizing: border-box;
          line-height: 1.4;

          --face-primary: var(--color-primary, #86198f);
          --face-primary-bg: rgba(134, 25, 143, 0.15);
          --face-accent: var(--color-accent, #e879f9);
          --face-surface: var(--ph-stage-bg, var(--color-background, #180b1e));
          --face-surface-subtle: var(--ph-obj-bg, var(--color-surface, #241030));
          --face-border: var(--ph-obj-border, var(--color-border, #3b124d));
          --face-border-active: #701a75;
          --face-text-default: var(--ph-obj-ink, #fdf4ff);
          --face-muted: var(--ph-obj-muted, #a28da7);
          --face-ok: #059669;
          --face-ok-bg: rgba(5, 150, 105, 0.15);
          --face-warn: #d97706;
          --face-warn-bg: rgba(217, 119, 6, 0.15);
          --face-danger: #dc2626;
          --face-danger-bg: rgba(220, 38, 38, 0.15);
          --face-font-mono: var(--font-mono, 'JetBrains Mono', ui-monospace, monospace);
        }

        @media (prefers-reduced-motion: reduce) {
          * {
            animation-duration: 0.01ms !important;
            transition-duration: 0.01ms !important;
          }
        }

        .header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          flex-wrap: wrap;
          gap: 12px;
          padding-bottom: 14px;
          border-bottom: 1px solid var(--face-border);
        }

        .brand-group {
          display: flex;
          align-items: center;
          gap: 10px;
        }

        .wordmark {
          font-size: 15px;
          font-weight: 700;
          letter-spacing: 0.05em;
          text-transform: uppercase;
          color: var(--text-primary, var(--face-text-default));
        }

        .badge {
          font-family: var(--face-font-mono);
          font-size: 11px;
          font-weight: 600;
          padding: 2px 8px;
          border-radius: 4px;
          background: var(--face-primary-bg);
          color: var(--face-accent);
          border: 1px solid rgba(232, 121, 249, 0.3);
          text-transform: uppercase;
        }

        .verdict-line {
          display: flex;
          align-items: center;
          gap: 8px;
          padding: 4px 10px;
          border-radius: 6px;
          font-size: 13px;
          font-weight: 600;
        }

        .verdict-line[data-tone="ok"] {
          background: var(--face-ok-bg);
          color: var(--face-ok);
          border: 1px solid rgba(5, 150, 105, 0.3);
        }

        .verdict-line[data-tone="warn"] {
          background: var(--face-warn-bg);
          color: var(--face-warn);
          border: 1px solid rgba(217, 119, 6, 0.3);
        }

        .verdict-line[data-tone="danger"] {
          background: var(--face-danger-bg);
          color: var(--face-danger);
          border: 1px solid rgba(220, 38, 38, 0.3);
        }

        .verdict-line[data-tone="muted"] {
          background: var(--face-surface-subtle);
          color: var(--face-muted);
          border: 1px solid var(--face-border);
        }

        .verdict-dot {
          width: 8px;
          height: 8px;
          border-radius: 50%;
          background: currentColor;
        }

        .tabs-nav {
          display: flex;
          align-items: center;
          gap: 6px;
          margin-top: 14px;
          margin-bottom: 16px;
          border-bottom: 1px solid var(--face-border);
          padding-bottom: 10px;
          overflow-x: auto;
        }

        .tab-btn {
          min-height: 44px;
          padding: 8px 14px;
          border-radius: 6px;
          border: 1px solid transparent;
          background: transparent;
          color: var(--face-muted);
          font-family: inherit;
          font-size: 13px;
          font-weight: 600;
          cursor: pointer;
          white-space: nowrap;
          display: inline-flex;
          align-items: center;
          gap: 6px;
        }

        .tab-btn:hover {
          color: var(--text-primary, var(--face-text-default));
          background: var(--face-surface-subtle);
        }

        .tab-btn.active {
          color: var(--face-accent);
          background: var(--face-surface-subtle);
          border-color: var(--face-border-active);
        }

        .refresh-btn {
          min-height: 44px;
          padding: 8px 14px;
          border-radius: 6px;
          border: 1px solid var(--face-border);
          background: var(--face-surface-subtle);
          color: var(--text-primary, var(--face-text-default));
          font-family: inherit;
          font-size: 13px;
          font-weight: 500;
          cursor: pointer;
          display: inline-flex;
          align-items: center;
          gap: 6px;
          margin-left: auto;
        }

        .refresh-btn:hover {
          background: var(--face-border-active);
        }

        .screen-container {
          min-height: 220px;
        }

        .metrics-strip {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
          gap: 10px;
          margin-bottom: 16px;
        }

        .metric-card {
          background: var(--face-surface-subtle);
          border: 1px solid var(--face-border);
          border-radius: 6px;
          padding: 10px 12px;
          display: flex;
          flex-direction: column;
          gap: 4px;
        }

        .metric-label {
          font-size: 11px;
          color: var(--face-muted);
          text-transform: uppercase;
          font-weight: 600;
          letter-spacing: 0.04em;
        }

        .metric-value {
          font-size: 18px;
          font-weight: 700;
          color: var(--text-primary, var(--face-text-default));
          font-family: var(--face-font-mono);
        }

        .metric-sub {
          font-size: 11px;
          color: var(--face-muted);
        }

        .action-banner {
          padding: 10px 12px;
          border-radius: 6px;
          margin-bottom: 14px;
          font-size: 13px;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
        }

        .action-banner.ok {
          background: var(--face-ok-bg);
          color: var(--face-ok);
          border: 1px solid rgba(5, 150, 105, 0.3);
        }

        .action-banner.danger {
          background: var(--face-danger-bg);
          color: var(--face-danger);
          border: 1px solid rgba(220, 38, 38, 0.3);
        }

        .btn-action {
          min-height: 44px;
          padding: 8px 16px;
          border-radius: 6px;
          border: 1px solid var(--face-accent);
          background: var(--face-primary);
          color: #ffffff;
          font-family: inherit;
          font-size: 13px;
          font-weight: 600;
          cursor: pointer;
          display: inline-flex;
          align-items: center;
          gap: 6px;
        }

        .btn-action:hover {
          opacity: 0.9;
        }

        .btn-action:disabled {
          opacity: 0.5;
          cursor: not-allowed;
        }

        .input-text {
          min-height: 44px;
          padding: 8px 12px;
          border-radius: 6px;
          border: 1px solid var(--face-border);
          background: var(--face-surface-subtle);
          color: var(--text-primary, var(--face-text-default));
          font-family: inherit;
          font-size: 13px;
          box-sizing: border-box;
          flex: 1;
        }

        .input-text:focus {
          outline: none;
          border-color: var(--face-accent);
        }

        .roots-list {
          display: flex;
          flex-direction: column;
          gap: 8px;
        }

        .root-item {
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 8px 12px;
          background: var(--face-surface-subtle);
          border: 1px solid var(--face-border);
          border-radius: 6px;
          font-size: 12px;
          font-family: var(--face-font-mono);
          word-break: break-all;
        }

        .root-scope {
          font-size: 10px;
          padding: 2px 6px;
          border-radius: 4px;
          background: var(--face-primary-bg);
          color: var(--face-accent);
          text-transform: uppercase;
          margin-left: 8px;
          white-space: nowrap;
        }

        .empty-state {
          padding: 24px;
          text-align: center;
          color: var(--face-muted);
          font-size: 13px;
          background: var(--face-surface-subtle);
          border: 1px dashed var(--face-border);
          border-radius: 6px;
        }

        .footer-note {
          margin-top: 16px;
          padding-top: 12px;
          border-top: 1px solid var(--face-border);
          display: flex;
          align-items: center;
          justify-content: space-between;
          font-size: 11px;
          color: var(--face-muted);
          flex-wrap: wrap;
          gap: 8px;
        }
      </style>

      <div class="header">
        <div class="brand-group">
          <div class="wordmark">SKILL MANAGER</div>
        </div>
        <div id="verdict" class="verdict-line" data-tone="muted">
          <div class="verdict-dot"></div>
          <span id="verdict-label">Checking...</span>
        </div>
      </div>

      <div class="tabs-nav">
        <button class="tab-btn" data-screen="status">Status & Roots</button>
        <button class="tab-btn" data-screen="audit">Audit Packages</button>
        <button class="tab-btn" data-screen="optimize">Optimization</button>
        <button class="tab-btn" data-screen="route">Route Evaluation</button>
        <button class="refresh-btn" id="refresh-action">Refresh</button>
      </div>

      <div id="message-zone"></div>
      <div id="screen-zone" class="screen-container"></div>

      <div class="footer-note">
        <span id="last-attempt-note">Attempted: ${DASH}</span>
        <span>Lossless Conservative Optimization</span>
      </div>
    `;

    this.bindEvents();
    this.paint();
  }

  bindEvents() {
    const root = this.shadowRoot;
    if (!root) return;

    root.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const target = e.currentTarget;
        const targetScreen = target?.getAttribute('data-screen');
        if (targetScreen) {
          this.screen = targetScreen;
          this.pendingIngest = false;
          this.paint();
        }
      });
    });

    const refreshBtn = root.getElementById('refresh-action');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', () => this.readAll());
    }
  }

  paint() {
    if(this.isScoped())return this.renderNative();
    const root = this.shadowRoot;
    if (!root) return;

    // Update active tab
    root.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-screen') === this.screen);
    });

    // Update verdict
    const verdict = this.computeVerdict();
    const verdictEl = root.getElementById('verdict');
    const verdictLabel = root.getElementById('verdict-label');
    if (verdictEl && verdictLabel) {
      verdictEl.setAttribute('data-tone', verdict.tone);
      verdictLabel.textContent = `${verdict.label} — ${verdict.detail}`;
    }

    // Update attempt time
    const attemptEl = root.getElementById('last-attempt-note');
    if (attemptEl) {
      attemptEl.textContent = this.lastAttempt
        ? `Last checked: ${new Date(this.lastAttempt).toLocaleTimeString()}`
        : `Attempted: ${DASH}`;
    }

    // Message banner
    const msgZone = root.getElementById('message-zone');
    if (msgZone) {
      if (this.actionMessage) {
        msgZone.innerHTML = `
          <div class="action-banner ${this.actionMessage.tone}">
            <span>${escapeHtml(this.actionMessage.text)}</span>
            <button style="background:none;border:none;color:inherit;cursor:pointer;font-weight:700;" id="btn-close-msg">✕</button>
          </div>
        `;
        msgZone.querySelector('#btn-close-msg')?.addEventListener('click', () => {
          this.actionMessage = null;
          this.paint();
        });
      } else {
        msgZone.innerHTML = '';
      }
    }

    // Render active screen
    const screenZone = root.getElementById('screen-zone');
    if (!screenZone) return;

    switch (this.screen) {
      case 'status':
        this.renderStatusScreen(screenZone);
        break;
      case 'audit':
        this.renderAuditScreen(screenZone);
        break;
      case 'optimize':
        this.renderOptimizeScreen(screenZone);
        break;
      case 'route':
        this.renderRouteScreen(screenZone);
        break;
      case 'ingest':
        this.renderIngestionScreen(screenZone);
        break;
      default:
        this.renderStatusScreen(screenZone);
    }
  }

  renderStatusScreen(container) {
    const data = this.statusData || {};
    const config = data.config || {};
    const roots = Array.isArray(config.roots) ? config.roots : [];
    const report = data.lastReport || {};
    const counts = report.counts || {};

    container.innerHTML = `
      <div class="metrics-strip">
        <div class="metric-card">
          <div class="metric-label">Execution Node</div>
          <div class="metric-value">${escapeHtml(data.node || DASH)}</div>
          <div class="metric-sub">${data.configured ? 'Selected Host' : 'Unassigned'}</div>
        </div>
        <div class="metric-card">
          <div class="metric-label">Auto-Apply</div>
          <div class="metric-value">${config.autoApply !== undefined ? (config.autoApply ? 'ENABLED' : 'MANUAL') : DASH}</div>
          <div class="metric-sub">Application Policy</div>
        </div>
        <div class="metric-card">
          <div class="metric-label">Token Ceiling</div>
          <div class="metric-value">${config.maxTokens ? `${config.maxTokens} tok` : DASH}</div>
          <div class="metric-sub">Lossless Budget</div>
        </div>
        <div class="metric-card">
          <div class="metric-label">Authorized Roots</div>
          <div class="metric-value">${roots.length}</div>
          <div class="metric-sub">Bound Skill Paths</div>
        </div>
      </div>

      <div style="margin-bottom: 12px; font-weight: 600; font-size: 13px;">Authorized Skill Roots</div>
      ${
        roots.length > 0
          ? `
        <div class="roots-list">
          ${roots
            .map(
              (r) => `
            <div class="root-item">
              <span>${escapeHtml(r.path || DASH)}</span>
              <span class="root-scope">${escapeHtml(r.scope || 'global')}</span>
            </div>
          `
            )
            .join('')}
        </div>
      `
          : `
        <div class="empty-state">
          No authorized skill roots configured. Run <code>skill-manager configure &lt;config.json&gt;</code> on the designated host.
        </div>
      `
      }

      ${
        report.at
          ? `
        <div style="margin-top: 16px; padding: 12px; background: var(--face-surface-subtle); border-radius: 6px; font-size: 12px;">
          <strong>Last Report:</strong> ${new Date(report.at).toLocaleString()} — ${counts.applied || 0} applied, ${counts.unchanged || 0} unchanged, ${counts.review || 0} review, ${counts.error || 0} errors.
        </div>
      `
          : ''
      }
    `;
  }

  renderAuditScreen(container) {
    const data = this.auditData || this.statusData?.lastReport || {};
    const counts = data.counts || {};
    const results = Array.isArray(data.results) ? data.results : [];

    container.innerHTML = `
      <div class="metrics-strip">
        <div class="metric-card">
          <div class="metric-label">Unchanged</div>
          <div class="metric-value">${counts.unchanged ?? DASH}</div>
          <div class="metric-sub">Optimal Packages</div>
        </div>
        <div class="metric-card">
          <div class="metric-label">Review Flags</div>
          <div class="metric-value" style="color: ${counts.review ? 'var(--face-warn)' : 'inherit'};">${counts.review ?? DASH}</div>
          <div class="metric-sub">Manual Review Items</div>
        </div>
        <div class="metric-card">
          <div class="metric-label">Optimizable</div>
          <div class="metric-value" style="color: ${counts.applied ? 'var(--face-accent)' : 'inherit'};">${counts.applied ?? DASH}</div>
          <div class="metric-sub">Compressible Skills</div>
        </div>
        <div class="metric-card">
          <div class="metric-label">Errors</div>
          <div class="metric-value" style="color: ${counts.error ? 'var(--face-danger)' : 'inherit'};">${counts.error ?? DASH}</div>
          <div class="metric-sub">Parse Failures</div>
        </div>
      </div>

      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px;">
        <span style="font-weight: 600; font-size: 13px;">Package Inspection Results</span>
        <button class="btn-action" id="btn-run-audit" ${this.busy ? 'disabled' : ''}>
          ${this.busy ? 'Auditing...' : 'Run Audit Inspection'}
        </button>
      </div>

      ${
        results.length > 0
          ? `
        <div class="roots-list">
          ${results
            .map(
              (res) => `
            <div class="root-item">
              <span>${escapeHtml(res.skill || res.dir || DASH)}</span>
              <span class="root-scope" style="background: ${res.status === 'unchanged' ? 'var(--face-surface)' : 'var(--face-primary-bg)'};">
                ${escapeHtml(res.status || 'unknown')}
              </span>
            </div>
          `
            )
            .join('')}
        </div>
      `
          : `
        <div class="empty-state">
          No audit reports recorded yet. Click "Run Audit Inspection" to scan authorized roots.
        </div>
      `
      }
    `;

    container.querySelector('#btn-run-audit')?.addEventListener('click', () => this.runAudit());
  }

  renderOptimizeScreen(container) {
    const config = this.statusData?.config || {};
    const report = this.statusData?.lastReport || {};

    container.innerHTML = `
      <div style="background: var(--face-surface-subtle); border: 1px solid var(--face-border); border-radius: 6px; padding: 14px; margin-bottom: 16px;">
        <div style="font-weight: 600; font-size: 14px; margin-bottom: 6px; color: var(--face-accent);">Lossless Optimization Controls</div>
        <div style="font-size: 12px; color: var(--face-muted); margin-bottom: 12px;">
          Optimization removes redundant whitespace, deduplicates instruction headers, and standardizes frontmatter.
          Target Node: <code>${escapeHtml(this.statusData?.node || 'Not configured')}</code>.
        </div>
        <div style="display: flex; gap: 10px; align-items: center;">
          <button class="btn-action" id="btn-run-optimize" ${this.busy || !this.statusData?.configured ? 'disabled' : ''}>
            ${this.busy ? 'Optimizing...' : 'Run Lossless Optimization'}
          </button>
          <span style="font-size: 12px; color: var(--face-muted);">
            Policy: ${config.autoApply ? 'Auto-apply active' : 'Manual verification required'}
          </span>
        </div>
      </div>

      <div class="metrics-strip">
        <div class="metric-card">
          <div class="metric-label">Execution Mode</div>
          <div class="metric-value">${config.autoApply ? 'AUTO' : 'DRY RUN'}</div>
          <div class="metric-sub">Write Permission</div>
        </div>
        <div class="metric-card">
          <div class="metric-label">Max Token Limit</div>
          <div class="metric-value">${config.maxTokens ? `${config.maxTokens}` : DASH}</div>
          <div class="metric-sub">Lossless Boundary</div>
        </div>
        <div class="metric-card">
          <div class="metric-label">Last Applied</div>
          <div class="metric-value" style="font-size: 13px;">${report.applied ? 'YES' : 'NONE'}</div>
          <div class="metric-sub">${report.at ? new Date(report.at).toLocaleDateString() : DASH}</div>
        </div>
        <div class="metric-card">
          <div class="metric-label">Status</div>
          <div class="metric-value" style="font-size: 14px;">${this.statusData?.configured ? 'READY' : 'STANDBY'}</div>
          <div class="metric-sub">Host State</div>
        </div>
      </div>
    `;

    container.querySelector('#btn-run-optimize')?.addEventListener('click', () => this.runOptimize());
  }

  renderRouteScreen(container) {
    const route = this.routeData;

    container.innerHTML = `
      <div style="margin-bottom: 16px;">
        <div style="font-weight: 600; font-size: 13px; margin-bottom: 8px;">Evaluate Semantic Task Routing</div>
        <div style="display: flex; gap: 10px;">
          <input
            type="text"
            class="input-text"
            id="route-input"
            placeholder="Describe an agent task (e.g. audit security credentials)..."
            value="${escapeHtml(this.routeQuery)}"
          />
          <button class="btn-action" id="btn-run-route" ${this.busy ? 'disabled' : ''}>
            ${this.busy ? 'Evaluating...' : 'Route Task'}
          </button>
        </div>
      </div>

      ${
        route
          ? `
        <div style="background: var(--face-surface-subtle); border: 1px solid var(--face-border); border-radius: 6px; padding: 14px;">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px;">
            <span style="font-weight: 600; font-size: 13px;">Routing Suggestion</span>
            <span class="root-scope" style="background: var(--face-ok-bg); color: var(--face-ok);">
              ${route.cached ? 'CACHED' : 'RESOLVED'}
            </span>
          </div>
          <div style="font-size: 14px; font-weight: 700; color: var(--face-accent); margin-bottom: 6px;">
            ${escapeHtml(route.selected || 'No matching skill')}
          </div>
          <div style="font-size: 12px; color: var(--face-muted);">
            ${escapeHtml([route.method, route.reason].filter(Boolean).join(' · ') || 'Evaluated against bounded skill metadata.')}
          </div>
        </div>
      `
          : `
        <div class="empty-state">
          Enter an operational intent above to evaluate metadata routing against installed skills.
        </div>
      `
      }
    `;

    const input = container.querySelector('#route-input');
    input?.addEventListener('input', (e) => {
      this.routeQuery = e.target.value;
    });

    container.querySelector('#btn-run-route')?.addEventListener('click', () => {
      if (this.routeQuery.trim()) {
        this.runRoute(this.routeQuery.trim());
      }
    });
  }

  async runIngestion(command) {
    if (this.isScoped()||!this.host?.run || this.busy) return;
    const args = command === 'ingest-ide-apply' ? ['--revision', this.ingestionData?.revision, '--json'] : ['--json'];
    this.pendingIngest = false;
    this.busy = true;
    this.actionMessage = null;
    this.paint();
    try { this.ingestionData = ownerResult(await this.host.run(command, args)); }
    catch (error) { this.ingestionData = null; this.actionMessage = { tone: 'danger', text: error.message }; }
    finally { this.busy = false; this.paint(); }
  }

  renderIngestionScreen(container) {
    const data = this.ingestionData;
    const rows = data?.results || data?.skills || [];
    const ready = this.statusData?.config?.ingestion && !this.busy;
    container.innerHTML = `
      <h3>IDE ingestion proof</h3>
      <p>Compare authorized sources with the existing registry before applying an import.</p>
      <div class="actions">
        <button class="btn-action" id="discover-ide" ${ready ? '' : 'disabled'}>Discover source skills</button>
        <button class="btn-action" id="preview-ingest" ${ready ? '' : 'disabled'}>Preview import</button>
        ${data?.ok && data.dryRun && data.revision && data.proposed > 0 && ready ? `<button class="btn-action" id="apply-ingest">${this.pendingIngest ? 'Confirm import' : 'Review import'}</button>` : ''}
      </div>
      <p role="status">${data ? `Observed ${Number(data.totalDiscovered ?? data.count) || 0} · Proposed ${Number(data.proposed) || 0} · Imported ${Number(data.imported) || 0} · Collisions ${Number(data.collisions) || 0} · Errors ${Number(data.errors) || 0}` : 'Waiting for a source read.'}</p>
      ${this.pendingIngest ? '<p>Confirm copying and registering the proposed skill packages on the selected node.</p>' : ''}
      <ul>${rows.slice(0, 30).map(row => `<li><strong>${escapeHtml(row.name || row.id)}</strong> · ${escapeHtml(row.ide || 'Source unreported')} · ${escapeHtml(row.status || row.kind || 'Discovered')}</li>`).join('')}</ul>`;
    container.querySelector('#discover-ide')?.addEventListener('click', () => this.runIngestion('discover-ide'));
    container.querySelector('#preview-ingest')?.addEventListener('click', () => this.runIngestion('ingest-ide'));
    container.querySelector('#apply-ingest')?.addEventListener('click', () => {
      if (this.pendingIngest) void this.runIngestion('ingest-ide-apply');
      else { this.pendingIngest = true; this.paint(); }
    });
  }
}

if (!customElements.get('tr-skill-manager-proofing')) {
  customElements.define('tr-skill-manager-proofing', SkillManagerHome);
}

