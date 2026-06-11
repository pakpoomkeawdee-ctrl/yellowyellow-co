/* ============================================================
 * yellowyellow.co — Printer settings panel
 *
 *   YY_PRINTER_UI.openModal()  → opens the settings sheet from anywhere
 *   YY_PRINTER_UI.renderInto(el) → render the panel inline into an element
 *
 * Self-contained: styles injected once, listens to YY_PRINTER events to
 * stay live, and works on touch + desktop. Used by both POS settings and
 * the admin "ตั้งค่า" view.
 * ============================================================ */
(function (root) {
  'use strict';

  const P = () => root.YY_PRINTER;

  function injectStyles() {
    if (document.getElementById('yy-prn-styles')) return;
    const s = document.createElement('style');
    s.id = 'yy-prn-styles';
    s.textContent = `
      .yy-prn-bd {
        position: fixed; inset: 0; z-index: 9000;
        background: rgba(15,15,15,.55); backdrop-filter: blur(6px);
        display: none; align-items: flex-end; justify-content: center;
      }
      @media (min-width: 720px) {
        .yy-prn-bd { align-items: center; padding: 24px; }
      }
      .yy-prn-bd.show { display: flex; animation: yy-prn-fade .2s; }
      .yy-prn-card {
        background: #fff; width: 100%; max-width: 460px;
        border-radius: 22px 22px 0 0;
        padding: 22px 22px calc(22px + env(safe-area-inset-bottom));
        max-height: 92dvh; overflow-y: auto;
        animation: yy-prn-rise .26s cubic-bezier(.2,.8,.2,1);
        font-family: 'Sarabun', system-ui, sans-serif;
      }
      @media (min-width: 720px) { .yy-prn-card { border-radius: 22px; } }
      .yy-prn-h {
        display: flex; align-items: center; justify-content: space-between;
        font-family: 'Kanit', sans-serif; font-weight: 700; font-size: 18px;
        margin: 0 0 4px;
      }
      .yy-prn-x {
        width: 34px; height: 34px; border-radius: 999px;
        background: #F5F5F4; border: none; font-size: 18px; cursor: pointer;
      }
      .yy-prn-status {
        display: flex; align-items: center; gap: 10px;
        padding: 12px 14px; border-radius: 14px;
        background: #F5F5F4;
        margin: 12px 0 14px;
      }
      .yy-prn-dot {
        width: 12px; height: 12px; border-radius: 999px;
        background: #DC2626;
        box-shadow: 0 0 0 4px rgba(220,38,38,.15);
      }
      .yy-prn-dot.on {
        background: #059669;
        box-shadow: 0 0 0 4px rgba(5,150,105,.18);
      }
      .yy-prn-name { font-weight: 600; font-size: 14px; line-height: 1.2; }
      .yy-prn-sub { font-size: 11.5px; color: #78716C; margin-top: 2px; }
      .yy-prn-section {
        font-size: 11px; font-weight: 700; color: #A8A29E;
        text-transform: uppercase; letter-spacing: .06em;
        margin: 16px 0 8px;
      }
      .yy-prn-paper {
        display: grid; grid-template-columns: 1fr 1fr; gap: 8px;
      }
      .yy-prn-paper button {
        padding: 14px; border-radius: 14px; border: 1.5px solid #E7E5E4;
        background: #fff; cursor: pointer; font-family: inherit;
        display: flex; flex-direction: column; align-items: center; gap: 4px;
        min-height: 64px;
      }
      .yy-prn-paper button.on {
        background: #1C1917; color: #fff; border-color: #1C1917;
        box-shadow: 0 8px 20px rgba(0,0,0,.25);
      }
      .yy-prn-paper b { font-family: 'Plus Jakarta Sans', sans-serif; font-size: 18px; }
      .yy-prn-paper small { font-size: 11px; opacity: .8; }

      .yy-prn-actions {
        display: grid; grid-template-columns: 1fr 1fr; gap: 8px;
      }
      .yy-prn-btn {
        padding: 14px 10px; border-radius: 14px; border: 1.5px solid #E7E5E4;
        background: #fff; cursor: pointer; font-family: inherit;
        font-size: 14px; font-weight: 600; min-height: 52px;
        display: flex; align-items: center; justify-content: center; gap: 6px;
      }
      .yy-prn-btn:active { transform: scale(.98); }
      .yy-prn-btn.primary { background: #1C1917; color: #fff; border-color: #1C1917; }
      .yy-prn-btn.danger  { background: #fff; color: #DC2626; border-color: #FCA5A5; }
      .yy-prn-btn[data-yy-locked] { opacity: .7; cursor: progress; pointer-events: none; }

      .yy-prn-msg {
        margin-top: 12px; padding: 10px 12px; border-radius: 10px;
        font-size: 12.5px; line-height: 1.5;
      }
      .yy-prn-msg.ok { background: #D1FAE5; color: #065F46; }
      .yy-prn-msg.er { background: #FEE2E2; color: #991B1B; }
      .yy-prn-msg.info { background: #EFF6FF; color: #1E3A8A; }

      .yy-prn-q {
        font-size: 11.5px; color: #78716C; margin-top: 8px; text-align: center;
      }

      @keyframes yy-prn-fade { from { opacity: 0; } to { opacity: 1; } }
      @keyframes yy-prn-rise { from { transform: translateY(30px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }
    `;
    document.head.appendChild(s);
  }

  let mountedEl = null;
  let unsubs = [];

  function tmpl() {
    const printer = P();
    const s = printer ? printer.status() : { connected: false, name: '', transport: '', paperSize: '80mm', queueLength: 0 };
    const c = printer ? printer.caps()   : { isIOS: false, isAndroid: false, bluetooth: false, usb: false, systemPrint: true };
    const conn = s.connected;
    return `
      <div class="yy-prn-h">
        🖨️ ตั้งค่าเครื่องพิมพ์
        <button class="yy-prn-x" data-x aria-label="ปิด">×</button>
      </div>

      <div class="yy-prn-status">
        <div class="yy-prn-dot ${conn ? 'on' : ''}"></div>
        <div style="flex:1;min-width:0">
          <div class="yy-prn-name">${conn ? esc(s.name || 'เครื่องพิมพ์') : (c.isIOS ? 'พิมพ์ผ่านระบบ iOS (AirPrint)' : 'ยังไม่ได้เชื่อมต่อ')}</div>
          <div class="yy-prn-sub">${conn
            ? `${transportLabel(s.transport)} · กระดาษ ${s.paperSize}`
            : c.isIOS
              ? 'iPhone/iPad ใช้การพิมพ์แบบ AirPrint หรือผ่านระบบ'
              : 'กดปุ่ม "เชื่อมต่อ" เพื่อจับคู่เครื่องพิมพ์'}</div>
        </div>
      </div>

      <div class="yy-prn-section">ขนาดกระดาษ</div>
      <div class="yy-prn-paper">
        <button data-paper="58mm" class="${s.paperSize === '58mm' ? 'on' : ''}">
          <b>58 mm</b><small>กระดาษเล็ก</small>
        </button>
        <button data-paper="80mm" class="${s.paperSize === '80mm' ? 'on' : ''}">
          <b>80 mm</b><small>กระดาษมาตรฐาน</small>
        </button>
      </div>

      ${renderConnSection(c, conn)}

      <div class="yy-prn-q" id="yy-prn-q">${s.queueLength ? `📥 มีงานพิมพ์ค้าง ${s.queueLength} งาน` : ''}</div>
      <div id="yy-prn-msg"></div>
    `;
  }

  /**
   * Connection section — iOS gets honest guidance + AirPrint button,
   * Android/desktop gets BT/USB pairing buttons.
   */
  function renderConnSection(c, conn) {
    // iOS: NO Bluetooth or USB possible at the browser level (all browsers
    // on iOS are forced WebKit and WebKit does not implement Web Bluetooth
    // or Web USB). Telling users to "switch to Chrome" would be wrong —
    // Chrome on iOS is also WebKit.
    if (c.isIOS) {
      return `
        <div class="yy-prn-section">การพิมพ์ (iOS)</div>
        <div class="yy-prn-actions" style="grid-template-columns:1fr">
          <button class="yy-prn-btn primary" data-act="ios-print" style="min-height:56px">
            🖨 พิมพ์ผ่านระบบ iOS / AirPrint
          </button>
        </div>
        <div class="yy-prn-msg info" style="margin-top:10px">
          <b>iPhone / iPad ไม่รองรับการเชื่อมต่อเครื่องพิมพ์ Bluetooth/USB โดยตรงผ่านเบราว์เซอร์</b><br>
          (เป็นข้อจำกัดของ iOS — ทุกเบราว์เซอร์บน iPhone รวมถึง Chrome, Edge, Brave
          จะใช้เอนจิน WebKit ของ Apple จึงไม่สามารถเข้าถึงฮาร์ดแวร์โดยตรงได้)<br><br>
          <b>วิธีพิมพ์ใบเสร็จบน iOS:</b><br>
          • ✅ ใช้เครื่องพิมพ์ <b>AirPrint</b> ที่อยู่ใน Wi-Fi เดียวกัน<br>
          • ✅ กดปุ่มด้านบนเพื่อเปิด <b>iOS Share Sheet</b> แล้วเลือกเครื่องพิมพ์<br>
          • ✅ ใช้แอปคู่หูเครื่องพิมพ์ของผู้ผลิต เช่น <b>RawBT</b>, <b>Print n Share</b><br>
          • หากต้องการพิมพ์ Bluetooth/USB โดยตรง: ใช้บนเครื่อง <b>Android</b> หรือ <b>คอมพิวเตอร์</b>
        </div>
      `;
    }

    // Android / desktop: connected ↔ disconnected
    if (conn) {
      return `
        <div class="yy-prn-section">การเชื่อมต่อ</div>
        <div class="yy-prn-actions">
          <button class="yy-prn-btn danger"  data-act="disconnect">⏏ ตัดการเชื่อมต่อ</button>
          <button class="yy-prn-btn primary" data-act="test">🖨 ทดสอบพิมพ์</button>
        </div>
      `;
    }

    // Not connected → show BT/USB if supported, plus AirPrint-equivalent fallback button
    const okBT = c.bluetooth, okUSB = c.usb;
    if (!okBT && !okUSB) {
      // Desktop Safari / Firefox — these CAN switch browsers and fix it.
      return `
        <div class="yy-prn-section">การเชื่อมต่อ</div>
        <div class="yy-prn-actions" style="grid-template-columns:1fr">
          <button class="yy-prn-btn primary" data-act="ios-print" style="min-height:56px">
            🖨 พิมพ์ผ่านระบบ
          </button>
        </div>
        <div class="yy-prn-msg er" style="margin-top:10px">
          เบราว์เซอร์นี้ไม่รองรับ Web Bluetooth/USB<br>
          เพื่อจับคู่เครื่องพิมพ์โดยตรง โปรดใช้ <b>Google Chrome</b> หรือ <b>Microsoft Edge</b>
          (บนเดสก์ท็อปหรือ Android)<br>
          ใช้ปุ่มด้านบนเพื่อพิมพ์ผ่านระบบของเครื่อง (window.print)
        </div>
      `;
    }
    return `
      <div class="yy-prn-section">การเชื่อมต่อ</div>
      <div class="yy-prn-actions">
        <button class="yy-prn-btn primary" data-act="connect-bt" ${okBT ? '' : 'disabled'}>
          📶 Bluetooth
        </button>
        <button class="yy-prn-btn" data-act="connect-usb" ${okUSB ? '' : 'disabled'}>
          🔌 USB
        </button>
      </div>
      <div class="yy-prn-q" style="margin-top:6px">
        <button class="yy-prn-btn" data-act="ios-print" style="grid-column:1/-1;font-weight:500">
          หรือพิมพ์ผ่านระบบ
        </button>
      </div>
    `;
  }

  function transportLabel(t) {
    return t === 'bluetooth' ? '📶 Bluetooth' :
           t === 'usb'       ? '🔌 USB' :
           '—';
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])); }

  function showMsg(kind, text) {
    const el = document.getElementById('yy-prn-msg');
    if (!el) return;
    el.innerHTML = `<div class="yy-prn-msg ${kind}">${esc(text)}</div>`;
    if (kind === 'ok') setTimeout(() => { if (el) el.innerHTML = ''; }, 3500);
  }

  function bind(rootEl, onClose) {
    rootEl.querySelector('[data-x]')?.addEventListener('click', () => onClose && onClose());

    rootEl.querySelectorAll('[data-paper]').forEach(b => b.onclick = () => {
      try { P().setPaperSize(b.dataset.paper); showMsg('ok', `บันทึกขนาดกระดาษ ${b.dataset.paper}`); }
      catch (e) { showMsg('er', e.message || String(e)); }
    });

    rootEl.querySelectorAll('[data-act]').forEach(b => b.onclick = async (e) => {
      const btn = e.currentTarget;
      const act = btn.dataset.act;
      const exec = async () => {
        try {
          if (act === 'connect-bt')       await P().connect('bluetooth');
          else if (act === 'connect-usb') await P().connect('usb');
          else if (act === 'disconnect')  await P().disconnect();
          else if (act === 'test')        { await P().testPrint(); showMsg('ok', 'ส่งงานทดสอบไปยังเครื่องพิมพ์แล้ว'); }
          else if (act === 'ios-print')   { P().systemPrint(null, {}); showMsg('ok', 'เปิดหน้าต่างพิมพ์ของระบบแล้ว — เลือกเครื่องพิมพ์ AirPrint'); }
        } catch (err) {
          showMsg('er', '✗ ' + (err.message || String(err)));
        }
      };
      if (root.YY_UI && root.YY_UI.withLock) {
        await root.YY_UI.withLock(btn, exec, { label: 'รอสักครู่...' });
      } else { await exec(); }
    });
  }

  function refresh() {
    if (!mountedEl) return;
    const onClose = mountedEl.__onClose;
    mountedEl.innerHTML = tmpl();
    bind(mountedEl, onClose);
  }

  function attachListeners() {
    if (!P()) return;
    const onStatus = () => refresh();
    const onQueue  = () => refresh();
    const onErr    = (e) => showMsg('er', e && e.msg ? e.msg : 'พิมพ์ไม่สำเร็จ');
    P().on('status', onStatus);
    P().on('queue',  onQueue);
    P().on('error',  onErr);
    unsubs.push(() => P().off('status', onStatus));
    unsubs.push(() => P().off('queue',  onQueue));
    unsubs.push(() => P().off('error',  onErr));
  }
  function detachListeners() {
    unsubs.forEach(fn => { try { fn(); } catch {} });
    unsubs = [];
  }

  function openModal() {
    injectStyles();
    let bd = document.getElementById('yy-prn-bd');
    if (!bd) {
      bd = document.createElement('div');
      bd.id = 'yy-prn-bd';
      bd.className = 'yy-prn-bd';
      document.body.appendChild(bd);
    }
    const card = document.createElement('div');
    card.className = 'yy-prn-card';
    bd.innerHTML = '';
    bd.appendChild(card);
    bd.classList.add('show');
    document.body.style.overflow = 'hidden';

    const onClose = () => {
      bd.classList.remove('show');
      document.body.style.overflow = '';
      detachListeners();
      mountedEl = null;
    };
    card.__onClose = onClose;
    bd.onclick = (e) => { if (e.target === bd) onClose(); };
    mountedEl = card;
    card.innerHTML = tmpl();
    bind(card, onClose);
    attachListeners();
  }

  /** Inline render into an arbitrary container (used by admin settings view). */
  function renderInto(el) {
    injectStyles();
    el.classList.add('yy-prn-card');
    el.__onClose = null;
    mountedEl = el;
    el.innerHTML = tmpl();
    bind(el, null);
    attachListeners();
  }

  root.YY_PRINTER_UI = { openModal, renderInto };
})(window);
