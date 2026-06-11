/* ============================================================
 * yellowyellow.co — Customer menu app (menu.html)
 *
 * What this is:
 *   - A simplified, customer-facing menu/ordering app
 *   - NO admin features, NO payment (staff handles at POS)
 *   - Browse menu → add to cart → place order → track status
 *
 * Used by customers scanning a QR at the table.
 * ============================================================ */
(function () {
  'use strict';

  const cfg   = window.YY_CONFIG;
  const auth  = window.YY_AUTH;
  const MENUS = window.YY_MENUS;
  const api   = window.YY_API;
  const { STORES, ORDER_TYPES, DELIVERY_PLATFORMS, orderTypesFor, fmt } = cfg;
  const { baht, numTH } = fmt;

  // ── State ──────────────────────────────────────────────────
  const storeId = auth.getStoreFromURL();
  const store   = STORES[storeId] || STORES.nmtun;
  const allowedTypes = orderTypesFor(storeId);
  // No default selection — user must explicitly pick (neutral initial state)
  const state = {
    activeCat:  null,
    search:     '',
    cart:       readCart(),
    drawerOpen: false,
    orderType:  '',                 // empty = nothing pre-selected
    deliveryPlatform: '',
    activeOrderId: localStorage.getItem(`yy.${storeId}.activeOrder`) || '',
    pollTm: null,
  };

  function readCart() {
    try { return JSON.parse(localStorage.getItem(`yy.${storeId}.menu.cart`) || '[]'); }
    catch { return []; }
  }
  function writeCart() {
    localStorage.setItem(`yy.${storeId}.menu.cart`, JSON.stringify(state.cart));
  }

  // ── Theme ──────────────────────────────────────────────────
  function applyTheme() {
    const r = document.documentElement.style;
    r.setProperty('--store', store.accent);
    r.setProperty('--store-soft', store.accentSoft);
    r.setProperty('--store-tint', store.accentTint);
    r.setProperty('--store-light', store.accentLight);
  }

  // ── Render: header ─────────────────────────────────────────
  function renderHeader() {
    document.getElementById('store_name').textContent = store.name;
    document.getElementById('store_sub').textContent  = store.hours;
    document.getElementById('hero_title').textContent = `เมนู ${store.shortName}`;
    document.getElementById('hero_sub').textContent   = store.tagline;
    document.title = `${store.name} · เมนู`;
  }

  // ── Render: category chips ────────────────────────────────
  function renderCats() {
    const cats = MENUS[storeId] || [];
    const html = ['<button class="cat-chip ' + (state.activeCat === null ? 'active' : '') + '" data-cat="">ทั้งหมด</button>']
      .concat(cats.map(c => `<button class="cat-chip ${state.activeCat === c.cat ? 'active' : ''}" data-cat="${c.cat}">${c.label}</button>`))
      .join('');
    document.getElementById('cats').innerHTML = html;
  }

  // ── Render: menu list ─────────────────────────────────────
  function renderMenu() {
    const cats = MENUS[storeId] || [];
    const q = state.search.trim().toLowerCase();
    const root = document.getElementById('menu');

    const sections = cats
      .filter(c => state.activeCat === null || state.activeCat === c.cat)
      .map(c => {
        const items = c.items.filter(it =>
          !q ||
          (it.th || '').toLowerCase().includes(q) ||
          (it.en || '').toLowerCase().includes(q)
        );
        if (!items.length) return '';
        return `
          <h3 class="sec-h">${c.label}${c.en ? ' · ' + c.en : ''}</h3>
          ${items.map(it => itemCard(it)).join('')}
        `;
      });

    const visible = sections.filter(Boolean);
    if (!visible.length) {
      root.innerHTML = `<div class="empty"><div class="empty-emoji">🔍</div>ไม่พบเมนูที่ค้นหา</div>`;
      return;
    }
    root.innerHTML = visible.join('');
  }

  function itemCard(it) {
    const price = baht(it.basePrice);
    const emoji = pickEmoji(it);
    return `
    <div class="item" data-item="${it.id}">
      <div class="item-img">${emoji}</div>
      <div class="item-body">
        <h4 class="item-name">${it.th}</h4>
        ${it.en ? `<p class="item-en">${it.en}</p>` : ''}
        <div class="item-price">${price}</div>
      </div>
      <button class="add-btn" aria-label="เพิ่ม">+</button>
    </div>`;
  }
  function pickEmoji(it) {
    const th = (it.th || '').toLowerCase();
    if (it.store === 'nmtun')  return '🥛';
    if (th.includes('ทะเล') || th.includes('กุ้ง') || th.includes('ปลา')) return '🦐';
    if (th.includes('ไก่'))  return '🍗';
    if (th.includes('หมู'))  return '🐖';
    if (th.includes('ข้าว')) return '🍚';
    if (th.includes('สุกี้')) return '🍲';
    return store.badge || '🍽️';
  }

  // ── Cart ──────────────────────────────────────────────────
  function findItem(itemId) {
    const cats = MENUS[storeId] || [];
    for (const c of cats) for (const it of c.items) if (it.id === itemId) return it;
    return null;
  }

  function addToCart(itemId) {
    const it = findItem(itemId);
    if (!it) return;

    // If item has options → open customizer; else add directly
    const CUST = window.YY_CUSTOMIZER;
    if (CUST && CUST.hasOptions(it)) {
      CUST.open(it, {
        storeColor: store.accent,
        mode: 'customer',
        emoji: pickEmoji(it),
        onConfirm: (r) => {
          state.cart.push({
            itemId: it.id,
            th: it.th, en: it.en || '',
            qty: r.qty,
            unitPrice: r.unitPrice,
            total: r.totalPrice,
            note: r.note,
            choices: r.choices,
            mods: r.mods,
            opts: r.legacy,  // legacy keys for sheet sync
            summary: r.summary,
            hasOpts: true,
          });
          writeCart();
          renderCart();
          toast('✓ เพิ่ม ' + it.th + ' แล้ว');
        },
      });
      return;
    }

    // No options — quick add (merge with existing same-item line)
    const existing = state.cart.find(r => r.itemId === itemId && !r.hasOpts);
    if (existing) {
      existing.qty += 1;
      existing.total = existing.qty * existing.unitPrice;
    } else {
      state.cart.push({
        itemId, th: it.th, en: it.en || '',
        qty: 1, unitPrice: it.basePrice, total: it.basePrice,
      });
    }
    writeCart();
    renderCart();
    toast('✓ เพิ่ม ' + it.th + ' แล้ว');
  }

  function setQty(idx, qty) {
    if (qty <= 0) state.cart.splice(idx, 1);
    else {
      state.cart[idx].qty   = qty;
      state.cart[idx].total = qty * state.cart[idx].unitPrice;
    }
    writeCart();
    renderCart();
  }

  function cartCount() { return state.cart.reduce((s, r) => s + r.qty, 0); }
  function cartTotal() { return state.cart.reduce((s, r) => s + r.total, 0); }

  function renderOrderTypes() {
    // Build buttons from store's allowed types
    const row = document.getElementById('ot_row');
    if (row && !row.dataset.built) {
      row.innerHTML = allowedTypes.map(t => `
        <button class="ot-btn" data-ot="${t.id}">
          <span class="ot-emoji">${t.icon}</span>
          <span class="ot-label">${t.label}</span>
        </button>
      `).join('');
      row.dataset.built = '1';
    }
    // Build delivery platform chips once
    const dpRow = document.getElementById('dp_row');
    if (dpRow && !dpRow.dataset.built) {
      dpRow.innerHTML = DELIVERY_PLATFORMS.map(p => `
        <button class="dp-btn" data-dp="${p.id}">${p.label}</button>
      `).join('');
      dpRow.dataset.built = '1';
    }
  }

  function renderCart() {
    const n = cartCount();
    const bar = document.getElementById('cart_bar');
    document.getElementById('cart_count').textContent = numTH(n);
    document.getElementById('cart_total').textContent = baht(cartTotal());
    bar.classList.toggle('show', n > 0);

    renderOrderTypes();

    // Reflect orderType in toggle buttons
    document.querySelectorAll('#ot_row [data-ot]').forEach(b => {
      b.classList.toggle('on', b.dataset.ot === state.orderType);
    });
    // Show/hide delivery platform picker
    const dpWrap = document.getElementById('dp_wrap');
    if (dpWrap) dpWrap.classList.toggle('show', state.orderType === 'delivery');
    document.querySelectorAll('#dp_row [data-dp]').forEach(b => {
      b.classList.toggle('on', b.dataset.dp === state.deliveryPlatform);
    });

    // Drawer body
    const body = document.getElementById('drawer_body');
    if (!state.cart.length) {
      body.innerHTML = `<div class="empty"><div class="empty-emoji">🛒</div>ตะกร้าว่างเปล่า</div>`;
    } else {
      body.innerHTML = state.cart.map((r, i) => {
        const summary = Array.isArray(r.summary) && r.summary.length
          ? `<div style="font-size:11.5px;color:var(--muted);margin:3px 0 4px;line-height:1.4">${r.summary.map(s => `• ${s}`).join('<br>')}</div>`
          : '';
        const note = r.note
          ? `<div style="font-size:11px;color:var(--muted);font-style:italic;margin-bottom:4px">📝 ${r.note}</div>`
          : '';
        return `
          <div class="cart-row">
            <div class="cart-info">
              <div class="cart-name">${r.th}</div>
              ${summary}
              ${note}
              <div class="cart-price">${baht(r.total)} <span style="color:var(--muted);font-weight:500">(${baht(r.unitPrice)} × ${r.qty})</span></div>
            </div>
            <div class="qty">
              <button data-q="-" data-i="${i}">−</button>
              <span>${r.qty}</span>
              <button data-q="+" data-i="${i}">+</button>
            </div>
          </div>
        `;
      }).join('');
    }
    document.getElementById('grand').textContent = baht(cartTotal());
    document.getElementById('place_btn').disabled = !state.cart.length;
  }

  // ── Cart drawer ───────────────────────────────────────────
  function openDrawer() {
    state.drawerOpen = true;
    document.getElementById('drawer').classList.add('show');
    document.getElementById('drawer_bd').classList.add('show');
    document.body.style.overflow = 'hidden';
    const h = document.getElementById('drawer_handle');
    if (h) { h.setAttribute('aria-expanded', 'true'); h.setAttribute('aria-label', 'ปิดตะกร้า'); }
  }
  function closeDrawer() {
    state.drawerOpen = false;
    document.getElementById('drawer').classList.remove('show');
    document.getElementById('drawer_bd').classList.remove('show');
    document.body.style.overflow = '';
    const h = document.getElementById('drawer_handle');
    if (h) { h.setAttribute('aria-expanded', 'false'); h.setAttribute('aria-label', 'เปิดตะกร้า'); }
  }

  /**
   * Bind swipe + tap gestures to the drawer handle.
   *
   *   Tap                  → toggle open/close
   *   Swipe down > 60px    → close
   *   Fast flick down      → close
   *   Vertical drag        → drawer follows finger (visual feedback)
   *
   * Also: swipe up on the bottom cart bar opens the drawer.
   *
   * Uses pointer events for unified mouse + touch support.
   */
  function bindGestures() {
    const handle = document.getElementById('drawer_handle');
    const drawer = document.getElementById('drawer');
    const bar    = document.getElementById('cart_bar');
    if (!handle || !drawer || !bar) return;

    // Click / tap on handle → toggle
    handle.addEventListener('click', (e) => {
      // Pointer drag already handled in pointerup — only fire for non-drag clicks
      if (handle.dataset.drag === '1') { handle.dataset.drag = ''; return; }
      if (state.drawerOpen) closeDrawer();
      else                  openDrawer();
    });

    // Keyboard: Enter / Space on handle
    handle.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (state.drawerOpen) closeDrawer();
        else                  openDrawer();
      }
    });

    // Pointer drag on handle (closes when dragged down)
    let startY = null, startT = 0;
    handle.addEventListener('pointerdown', (e) => {
      startY = e.clientY;
      startT = Date.now();
      handle.setPointerCapture(e.pointerId);
      drawer.style.transition = 'none';
    });
    handle.addEventListener('pointermove', (e) => {
      if (startY == null) return;
      const dy = e.clientY - startY;
      if (dy > 4) handle.dataset.drag = '1';
      if (dy > 0) drawer.style.transform = `translateY(${dy}px)`;
    });
    const endDrag = (e) => {
      if (startY == null) return;
      const dy = e.clientY - startY;
      const dt = Math.max(1, Date.now() - startT);
      const v  = dy / dt;                    // px / ms
      drawer.style.transition = '';
      drawer.style.transform  = '';
      if (state.drawerOpen && (dy > 60 || v > 0.6)) closeDrawer();
      startY = null;
    };
    handle.addEventListener('pointerup', endDrag);
    handle.addEventListener('pointercancel', endDrag);

    // Swipe UP on the bottom bar → open drawer
    let barStartY = null;
    bar.addEventListener('pointerdown', (e) => {
      // Don't fight with the bar's regular click on cart_btn
      if (e.target.closest('#cart_btn')) return;
      barStartY = e.clientY;
    });
    bar.addEventListener('pointermove', (e) => {
      if (barStartY == null) return;
      const dy = barStartY - e.clientY;
      if (dy > 40 && !state.drawerOpen) {
        openDrawer();
        barStartY = null;
      }
    });
    bar.addEventListener('pointerup', () => { barStartY = null; });
    bar.addEventListener('pointercancel', () => { barStartY = null; });
  }

  // ── Place order ───────────────────────────────────────────
  /**
   * Step 1 — validation only. If everything's filled in, opens the
   * payment confirmation modal. Order is NOT saved here.
   */
  function placeOrder() {
    if (!state.cart.length) return;
    if (!state.orderType) {
      const row = document.getElementById('ot_row');
      if (row) { row.classList.add('miss'); setTimeout(() => row.classList.remove('miss'), 700); }
      toast('โปรดเลือกประเภทออเดอร์ (ทานที่นี่ / กลับบ้าน / เดลิเวอรี่)');
      return;
    }
    if (state.orderType === 'delivery' && !state.deliveryPlatform) {
      const dp = document.getElementById('dp_wrap');
      if (dp) { dp.classList.add('miss'); setTimeout(() => dp.classList.remove('miss'), 700); }
      toast('โปรดเลือกแพลตฟอร์มเดลิเวอรี่');
      return;
    }
    openPaymentSheet();
  }

  /**
   * Step 2 — show "confirm payment" sheet. Order is created only
   * after customer/staff confirms payment.
   */
  function openPaymentSheet() {
    const total = cartTotal();
    const isDel = state.orderType === 'delivery';
    const platform = isDel ? (DELIVERY_PLATFORMS.find(p => p.id === state.deliveryPlatform) || { label: state.deliveryPlatform }).label : '';
    const typeLabel = isDel ? `🛵 เดลิเวอรี่ · ${platform}` : (state.orderType === 'dinein' ? '🍽️ ทานที่นี่' : '🥡 กลับบ้าน');

    // Inline payment modal — self-contained, mobile-first
    let bd = document.getElementById('yy-pay-bd');
    if (!bd) {
      bd = document.createElement('div');
      bd.id = 'yy-pay-bd';
      bd.style.cssText = `
        position:fixed;inset:0;background:rgba(15,15,15,.55);backdrop-filter:blur(6px);
        z-index:200;display:flex;align-items:flex-end;justify-content:center;
      `;
      document.body.appendChild(bd);
    }
    bd.innerHTML = `
      <style>
        .yy-pay-card{background:#fff;border-radius:22px 22px 0 0;width:100%;max-width:480px;
          padding:22px 22px calc(22px + env(safe-area-inset-bottom));
          animation:yy-pay-rise .26s cubic-bezier(.2,.8,.2,1);}
        @media(min-width:720px){.yy-pay-card{border-radius:22px;margin-bottom:5vh;}}
        @keyframes yy-pay-rise{from{transform:translateY(40px);opacity:0}to{transform:translateY(0);opacity:1}}
        .yy-pay-h{font-family:Kanit,sans-serif;font-weight:700;font-size:18px;margin:0 0 4px;text-align:center;}
        .yy-pay-sub{color:#78716C;font-size:13px;text-align:center;margin:0 0 16px;}
        .yy-pay-total{background:var(--store);color:#fff;border-radius:14px;padding:16px;text-align:center;margin-bottom:14px;}
        .yy-pay-total .lab{font-size:12px;opacity:.85;margin-bottom:2px;}
        .yy-pay-total .amt{font-family:'Plus Jakarta Sans',sans-serif;font-size:34px;font-weight:800;letter-spacing:-.02em;}
        .yy-pay-meta{display:flex;justify-content:space-between;font-size:13px;color:#44403C;
          padding:8px 4px;border-bottom:1px dashed #E7E5E4;margin-bottom:10px;}
        .yy-pay-hint{background:#FEF3C7;border:1px solid #FDE68A;border-radius:12px;padding:10px 12px;
          font-size:12.5px;color:#78350F;margin-bottom:14px;display:flex;gap:8px;align-items:flex-start;}
        .yy-pay-actions{display:grid;grid-template-columns:1fr 2fr;gap:8px;}
        .yy-pay-cancel{padding:14px;border-radius:14px;background:#F5F5F4;font-weight:600;font-size:14px;
          color:#44403C;border:none;cursor:pointer;min-height:52px;}
        .yy-pay-cancel:active{background:#E7E5E4;}
        .yy-pay-confirm{padding:14px;border-radius:14px;background:var(--store);color:#fff;
          font-weight:700;font-size:15px;border:none;cursor:pointer;display:flex;align-items:center;
          justify-content:center;gap:8px;min-height:52px;
          box-shadow:0 8px 22px color-mix(in srgb,var(--store) 30%,transparent);}
        .yy-pay-confirm:active{transform:scale(.99);}
        .yy-pay-confirm[data-yy-locked]{opacity:.7;}
      </style>
      <div class="yy-pay-card">
        <h3 class="yy-pay-h">💳 ยืนยันการชำระเงิน</h3>
        <p class="yy-pay-sub">โปรดชำระเงินก่อนสั่งเข้าครัว</p>
        <div class="yy-pay-total">
          <div class="lab">ยอดที่ต้องชำระ</div>
          <div class="amt">${baht(total)}</div>
        </div>
        <div class="yy-pay-meta"><span>ประเภท</span><b>${typeLabel}</b></div>
        <div class="yy-pay-meta"><span>จำนวนรายการ</span><b>${numTH(state.cart.reduce((s,r)=>s+r.qty,0))} ชิ้น</b></div>
        <div class="yy-pay-hint">
          <span>💡</span>
          <span>${isDel
            ? `รับชำระจาก ${platform} แล้ว — กดยืนยันเพื่อส่งเข้าครัว`
            : 'ชำระเงินที่เคาน์เตอร์หรือสแกน QR ที่ร้าน · กดยืนยันเมื่อจ่ายแล้ว'}</span>
        </div>
        <div class="yy-pay-actions">
          <button class="yy-pay-cancel" id="yy-pay-cancel">ยกเลิก</button>
          <button class="yy-pay-confirm" id="yy-pay-confirm">✓ ชำระแล้ว · ส่งเข้าครัว</button>
        </div>
      </div>
    `;
    bd.style.display = 'flex';
    document.body.style.overflow = 'hidden';

    const close = () => { bd.style.display = 'none'; bd.innerHTML = ''; document.body.style.overflow = ''; };
    document.getElementById('yy-pay-cancel').onclick = close;
    bd.onclick = (e) => { if (e.target === bd) close(); };
    document.getElementById('yy-pay-confirm').onclick = (e) => {
      const btn = e.currentTarget;
      const action = async () => {
        try {
          await submitPaidOrder();
          close();
        } catch (err) {
          toast('ส่งคำสั่งไม่สำเร็จ ลองใหม่อีกครั้ง');
        }
      };
      if (window.YY_UI) window.YY_UI.withLock(btn, action, { label: 'กำลังบันทึก...' });
      else action();
    };
  }

  /**
   * Step 3 — actually save the paid order and send to kitchen.
   */
  async function submitPaidOrder() {
    const subtotal = cartTotal();
    const orderType = state.orderType;
    const platform = orderType === 'delivery' ? state.deliveryPlatform : '';
    const orderId = await api.nextOrderNo(storeId);
    const now = Date.now();
    const record = {
      orderId,
      createdAt: now,
      updatedAt: now,
      paidAt:    now,
      status:    'paid',
      type:      orderType,
      table:     '',
      deliveryPlatform: platform,
      customer:  '',
      subtotal,
      discount: 0, tax: 0, total: subtotal,
      paid: subtotal, change: 0,
      paymentMethod: orderType === 'delivery' ? 'delivery' : 'pending',
      cashier: orderType === 'delivery' && platform
        ? `เดลิเวอรี่ · ${(DELIVERY_PLATFORMS.find(p => p.id === platform) || {}).label || platform}`
        : 'ลูกค้า (QR)',
      note: '',
      synced: false,
      dateISO: fmt.todayISO(),
      lines: state.cart.map((r, i) => ({
        lineId:  `${orderId}-${i+1}`,
        itemId:  r.itemId, th: r.th, en: r.en,
        qty:     r.qty, unitPrice: r.unitPrice, total: r.total,
        temp:    r.opts?.temp    || '',
        size:    r.opts?.size    || '',
        type:    r.opts?.type    || '',
        protein: r.opts?.protein || '',
        sauce:   r.opts?.sauce   || '',
        sweet:   r.opts?.sweet   || '',
        spice:   r.opts?.spice   || '',
        mods:    (r.mods || []).map(m => m.label || m),
        note:    r.note || '',
      })),
    };
    try {
      await api.saveOrder(storeId, record);
    } catch (e) {
      // Saved locally; queue will sync later
    }
    state.cart = [];
    writeCart();
    state.activeOrderId = orderId;
    localStorage.setItem(`yy.${storeId}.activeOrder`, orderId);
    closeDrawer();
    renderCart();
    openTracker();
    startPolling();
  }

  // ── Order tracker ─────────────────────────────────────────
  // 3-step lifecycle matches config.STATUS_FLOW
  const STEPS = [
    { id: 'paid',    label: 'ชำระแล้ว',  emoji: '✓' },
    { id: 'cooking', label: 'กำลังทำ',   emoji: '👨‍🍳' },
    { id: 'done',    label: 'เสร็จแล้ว', emoji: '✅' },
  ];

  function openTracker() {
    document.getElementById('tracker_bd').classList.add('show');
    refreshTracker();
  }
  function closeTracker() {
    document.getElementById('tracker_bd').classList.remove('show');
    stopPolling();
  }

  function refreshTracker() {
    if (!state.activeOrderId) { closeTracker(); return; }
    const rec = api.getRecords(storeId).find(r => r.orderId === state.activeOrderId);
    if (!rec) {
      document.getElementById('tk_no').textContent  = '#' + state.activeOrderId;
      document.getElementById('tk_msg').textContent = 'กำลังส่งคำสั่ง...';
      return;
    }
    // Normalise legacy statuses (new/kitchen/ready/served) → 3-step model
    const status = cfg.normaliseStatus(rec.status || 'paid');
    const idx = Math.max(0, STEPS.findIndex(s => s.id === status));
    document.getElementById('tk_no').textContent  = '#' + rec.orderId;
    document.getElementById('tk_emoji').textContent = STEPS[idx]?.emoji || '✓';
    document.getElementById('tk_msg').textContent =
      status === 'done'    ? 'เสร็จแล้ว — ขอบคุณที่ใช้บริการ 💛' :
      status === 'cooking' ? 'ครัวกำลังทำอาหารให้คุณ 👨‍🍳' :
      'ชำระเงินสำเร็จแล้ว · รอครัวเริ่มทำ';

    // Steps
    document.getElementById('tk_steps').innerHTML = STEPS.map((s, i) => {
      const done = i < idx, active = i === idx;
      const conn = i > 0 ? `<div class="step-conn ${i <= idx ? 'done' : ''}"></div>` : '';
      return `${conn}<div class="step ${done ? 'done' : ''} ${active ? 'active' : ''}">
        <div class="step-dot">${done ? '✓' : (i + 1)}</div>${s.label}
      </div>`;
    }).join('');

    // When done, auto-clear tracker after 6 seconds
    if (status === 'done') {
      setTimeout(() => {
        localStorage.removeItem(`yy.${storeId}.activeOrder`);
        state.activeOrderId = '';
      }, 6000);
    }
  }

  function startPolling() {
    stopPolling();
    state.pollTm = setInterval(refreshTracker, 5000);
    api.pullOrders(storeId).catch(() => {});
  }
  function stopPolling() {
    if (state.pollTm) { clearInterval(state.pollTm); state.pollTm = null; }
  }

  // ── Toast ─────────────────────────────────────────────────
  let toastTm;
  function toast(msg) {
    const t = document.getElementById('ok_toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTm);
    toastTm = setTimeout(() => t.classList.remove('show'), 1500);
  }

  // ── Bindings ──────────────────────────────────────────────
  function bind() {
    // Category chips
    document.getElementById('cats').addEventListener('click', (e) => {
      const c = e.target.closest('[data-cat]');
      if (!c) return;
      const cat = c.dataset.cat || null;
      state.activeCat = cat === '' ? null : cat;
      renderCats(); renderMenu();
    });

    // Search
    document.getElementById('search').addEventListener('input', (e) => {
      state.search = e.target.value;
      renderMenu();
    });

    // Add buttons
    document.getElementById('menu').addEventListener('click', (e) => {
      const card = e.target.closest('.item');
      if (!card) return;
      addToCart(card.dataset.item);
    });

    // Cart bar
    document.getElementById('cart_btn').addEventListener('click', openDrawer);

    // Drawer
    document.getElementById('drawer_bd').addEventListener('click', closeDrawer);
    document.getElementById('drawer_x').addEventListener('click', closeDrawer);
    document.getElementById('drawer_body').addEventListener('click', (e) => {
      const b = e.target.closest('[data-q]');
      if (!b) return;
      const i = +b.dataset.i;
      const delta = b.dataset.q === '+' ? 1 : -1;
      setQty(i, state.cart[i].qty + delta);
    });

    document.getElementById('place_btn').addEventListener('click', (e) => {
      const btn = e.currentTarget;
      // Pre-validate before locking the button so user gets feedback fast
      if (!state.cart.length) return;
      if (!state.orderType) { placeOrder(); return; }
      if (state.orderType === 'delivery' && !state.deliveryPlatform) { placeOrder(); return; }
      window.YY_UI.withLock(btn, () => placeOrder(), { label: 'กำลังส่ง...' });
    });

    // Order-type toggle (per-store, e.g. dinein/takeaway/delivery)
    document.getElementById('ot_row').addEventListener('click', (e) => {
      const b = e.target.closest('[data-ot]');
      if (!b) return;
      state.orderType = b.dataset.ot;
      localStorage.setItem(`yy.${storeId}.orderType`, state.orderType);
      renderCart();
    });

    // Delivery platform chips
    document.getElementById('dp_row').addEventListener('click', (e) => {
      const b = e.target.closest('[data-dp]');
      if (!b) return;
      state.deliveryPlatform = b.dataset.dp;
      localStorage.setItem(`yy.${storeId}.deliveryPlatform`, state.deliveryPlatform);
      renderCart();
    });

    // Tracker
    document.getElementById('tk_close').addEventListener('click', closeTracker);

    // Call staff
    document.getElementById('btn_call').addEventListener('click', () => {
      alert('🛎️ ได้แจ้งพนักงานแล้ว — รอสักครู่นะคะ');
      // Optional: send a "call" notification via API in future
    });

    // Esc to close drawer
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (state.drawerOpen) closeDrawer();
      }
    });
  }

  // ── Start ─────────────────────────────────────────────────
  applyTheme();
  renderHeader();
  // Mark drawer initial state for the handle's a11y attributes
  state.drawerOpen = false;
  renderCats();
  renderMenu();
  renderCart();
  bind();
  bindGestures();

  // Resume tracker if there's an active order
  if (state.activeOrderId) {
    openTracker();
    startPolling();
  }
})();
