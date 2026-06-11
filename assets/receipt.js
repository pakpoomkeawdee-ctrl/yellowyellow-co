/* ============================================================
 * yellowyellow.co — Receipt template engine
 *
 *   YY_RECEIPT.customer(order, opts) → Uint8Array (ESC/POS)
 *   YY_RECEIPT.kitchen(order, opts)  → Uint8Array
 *   YY_RECEIPT.html(order, opts)     → HTML string (window.print fallback)
 *
 * Both customer + kitchen tickets respect YY_PRINTER.getPaperSize()
 * (58mm = 32 cols, 80mm = 48 cols) unless an explicit `width` is passed.
 *
 * `opts.copy = 'duplicate' | 'void' | 'refund' | 'training'` stamps a
 * banner at the top so reprints, voids, refunds, and training-mode bills
 * can never be confused with the live original.
 * ============================================================ */
(function (root) {
  'use strict';

  const COLS_58 = 32;
  const COLS_80 = 48;
  const COLS_KITCHEN_58 = 32;
  const COLS_KITCHEN_80 = 42;

  function cfg() { return root.YY_CONFIG || {}; }
  function fmt() { return (cfg().fmt) || {}; }
  function baht(n) { return (fmt().baht || (x => `฿${Math.round(+x || 0)}`))(n); }
  function colsFor(paperSize) { return paperSize === '58mm' ? COLS_58 : COLS_80; }
  function fmtDateTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    return d.toLocaleString('th-TH', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
  }
  function fmtTime(ts) {
    if (!ts) return '';
    return new Date(ts).toLocaleString('th-TH', { hour: '2-digit', minute: '2-digit' });
  }

  // Build text for the order-type line ("นั่งทาน", "เดลิเวอรี่ · Grab", ...)
  function typeLine(order) {
    const ORDER_TYPES = cfg().ORDER_TYPES || [];
    const DP = cfg().DELIVERY_PLATFORMS || [];
    const t = ORDER_TYPES.find(x => x.id === order.type);
    let s = t ? t.label : (order.type || '');
    if (order.type === 'delivery' && order.deliveryPlatform) {
      const p = DP.find(p => p.id === order.deliveryPlatform);
      if (p) s += ' · ' + p.label;
    }
    return s;
  }

  function copyBanner(opts, width) {
    const map = {
      duplicate: '*** สำเนาใบเสร็จ ***',
      void:      '*** ใบเสร็จยกเลิก / VOID ***',
      refund:    '*** คืนเงิน / REFUND ***',
      training:  '*** TRAINING / ทดสอบ ***',
    };
    const t = map[opts && opts.copy];
    if (!t) return null;
    return t;
  }

  // ── Customer receipt (thermal) ────────────────────────────
  function customer(order, opts) {
    opts = opts || {};
    const P = root.YY_PRINTER;
    if (!P) throw new Error('YY_PRINTER not loaded');
    const e = P.esc;
    const paperSize = opts.paperSize || P.getPaperSize();
    const width = opts.width || colsFor(paperSize);
    const STORES = (cfg().STORES) || {};
    const store = STORES[order.store] || {};
    const banner = copyBanner(opts, width);
    const chunks = [e.INIT, e.CHARSET_TH];

    // Banner (if reprint/void/refund/training)
    if (banner) {
      chunks.push(e.ALIGN_CENTER, e.BOLD_ON, e.text(banner), e.LF, e.BOLD_OFF, e.LF);
    }

    // Header
    chunks.push(
      e.ALIGN_CENTER, e.DOUBLE_ON, e.text(store.shortName || store.name || 'yellowyellow.co'),
      e.LF, e.DOUBLE_OFF,
    );
    if (store.name && store.name !== store.shortName)
      chunks.push(e.text(store.name), e.LF);
    if (store.tagline)  chunks.push(e.text(store.tagline), e.LF);
    if (store.taxId)    chunks.push(e.text('เลขผู้เสียภาษี ' + store.taxId), e.LF);
    chunks.push(e.LF);

    // Order meta
    chunks.push(
      e.ALIGN_LEFT,
      e.divider('=', width),
      e.cols('บิล #' + (order.orderId || '-'), fmtDateTime(order.createdAt || Date.now()), width),
      e.cols('ประเภท', typeLine(order), width),
    );
    if (order.cashier)  chunks.push(e.cols('พนักงาน', order.cashier, width));
    if (order.customer) chunks.push(e.cols('ลูกค้า',   order.customer, width));
    chunks.push(e.divider('-', width));

    // Items
    const items = order.items || order.lines || [];
    items.forEach(it => {
      const qty = it.qty || 1;
      const total = it.total != null ? it.total : (qty * (it.unitPrice || it.unit || 0));
      const name = `${qty}× ${it.th || it.name || ''}`;
      // Title row: name on the left, total on the right
      chunks.push(e.cols(name, baht(total), width));

      // Options (sub-line, dim)
      const optBits = [];
      if (it.tempLabel) optBits.push(it.tempLabel);
      if (it.sizeLabel) optBits.push(it.sizeLabel);
      if (it.protein)   optBits.push(it.protein);
      if (it.type)      optBits.push(it.type);
      if (it.sauce)     optBits.push(it.sauce);
      if (it.sweet)     optBits.push(it.sweet);
      if (it.spice)     optBits.push(it.spice);
      if (Array.isArray(it.summary) && it.summary.length) optBits.push(...it.summary);
      if (optBits.length) {
        chunks.push(e.text('  ' + optBits.join(' · ')), e.LF);
      }
      const mods = it.modLabels && it.modLabels.length ? it.modLabels :
                   (Array.isArray(it.mods) ? it.mods.map(m => typeof m === 'string' ? m : m.label) : []);
      if (mods.length) chunks.push(e.text('  + ' + mods.join(', ')), e.LF);
      if (it.note) chunks.push(e.text('  📝 ' + it.note), e.LF);
    });
    chunks.push(e.divider('-', width));

    // Totals
    const subtotal = order.subtotal != null ? order.subtotal : items.reduce((s, it) => s + (it.total || 0), 0);
    chunks.push(e.cols('ยอดก่อนหัก', baht(subtotal), width));
    if (order.discount && (order.discount.amount || order.discount.value)) {
      const amt = order.discount.amount || order.discount.value || 0;
      const lab = order.discount.label || 'ส่วนลด';
      chunks.push(e.cols('ส่วนลด ' + lab, '-' + baht(amt), width));
    }
    if (order.tax) chunks.push(e.cols('ภาษี', baht(order.tax), width));

    const total = order.total != null ? order.total : subtotal;
    chunks.push(
      e.BOLD_ON, e.DOUBLE_W_ON,
      e.cols('รวมทั้งสิ้น', baht(total), Math.floor(width / 2)),
      e.DOUBLE_OFF, e.BOLD_OFF,
    );
    if (order.paymentMethod) chunks.push(e.cols('ชำระโดย', payLabel(order.paymentMethod), width));
    if (order.paid && order.paid !== total) {
      chunks.push(e.cols('รับเงิน', baht(order.paid), width));
      chunks.push(e.cols('เงินทอน', baht(order.change || 0), width));
    }
    chunks.push(e.divider('=', width), e.LF);

    // QR for order tracking / leave a review (optional)
    if (opts.qr) {
      chunks.push(e.ALIGN_CENTER, e.qr(opts.qr, paperSize === '58mm' ? 5 : 7), e.LF);
    }

    // Footer
    chunks.push(
      e.ALIGN_CENTER,
      e.text(opts.footer || 'ขอบคุณที่ใช้บริการ 💛'), e.LF,
      e.text('www.yellowyellow.co'), e.LF,
      e.feed(3), e.CUT_FEED,
    );

    return e.join(...chunks);
  }

  function payLabel(id) {
    const PAYMENT_METHODS = cfg().PAYMENT_METHODS || [];
    const m = PAYMENT_METHODS.find(p => p.id === id);
    return m ? `${m.icon || ''} ${m.label}`.trim() : id || '-';
  }

  // ── Kitchen ticket (thermal) ──────────────────────────────
  function kitchen(order, opts) {
    opts = opts || {};
    const P = root.YY_PRINTER;
    if (!P) throw new Error('YY_PRINTER not loaded');
    const e = P.esc;
    const paperSize = opts.paperSize || P.getPaperSize();
    const width = opts.width || (paperSize === '58mm' ? COLS_KITCHEN_58 : COLS_KITCHEN_80);
    const STORES = (cfg().STORES) || {};
    const store = STORES[order.store] || {};
    const chunks = [e.INIT, e.CHARSET_TH];

    // BIG order number — easy to read from across the kitchen
    chunks.push(
      e.ALIGN_CENTER,
      e.text('—— ครัว ——'), e.LF,
      e.DOUBLE_ON, e.BOLD_ON,
      e.text('#' + (order.orderId || '-')), e.LF,
      e.DOUBLE_OFF, e.BOLD_OFF,
      e.text(typeLine(order)), e.LF,
      e.text(fmtTime(order.paidAt || order.createdAt)), e.LF,
      e.LF, e.ALIGN_LEFT,
      e.divider('=', width),
    );

    const items = order.items || order.lines || [];
    items.forEach(it => {
      const qty = it.qty || 1;
      chunks.push(
        e.BOLD_ON, e.DOUBLE_H_ON,
        e.text(`${qty}× ${it.th || it.name || ''}`), e.LF,
        e.DOUBLE_OFF, e.BOLD_OFF,
      );
      const optBits = [];
      if (it.tempLabel) optBits.push(it.tempLabel);
      if (it.sizeLabel) optBits.push(it.sizeLabel);
      if (it.protein)   optBits.push(it.protein);
      if (it.type)      optBits.push(it.type);
      if (it.sauce)     optBits.push(it.sauce);
      if (it.sweet)     optBits.push(it.sweet);
      if (it.spice)     optBits.push(it.spice);
      if (optBits.length) chunks.push(e.text('  ' + optBits.join(' · ')), e.LF);

      const mods = it.modLabels && it.modLabels.length ? it.modLabels :
                   (Array.isArray(it.mods) ? it.mods.map(m => typeof m === 'string' ? m : m.label) : []);
      if (mods.length) chunks.push(e.text('  + ' + mods.join(', ')), e.LF);
      if (it.note) {
        chunks.push(e.BOLD_ON, e.text('  📝 ' + it.note), e.LF, e.BOLD_OFF);
      }
      chunks.push(e.divider('-', width));
    });

    chunks.push(e.feed(3), e.CUT_FEED);
    return e.join(...chunks);
  }

  // ── HTML fallback (window.print) ──────────────────────────
  // Used when no Bluetooth/USB printer is available (iOS Safari, or fully
  // un-paired devices). Uses an 80mm-wide column layout.
  function html(order, opts) {
    opts = opts || {};
    const STORES = (cfg().STORES) || {};
    const store = STORES[order.store] || {};
    const items = order.items || order.lines || [];
    const subtotal = order.subtotal != null ? order.subtotal : items.reduce((s, it) => s + (it.total || 0), 0);
    const total = order.total != null ? order.total : subtotal;
    const banner = copyBanner(opts, 0);
    const rows = items.map(it => {
      const qty = it.qty || 1;
      const tot = it.total != null ? it.total : (qty * (it.unitPrice || it.unit || 0));
      const optBits = [];
      if (it.tempLabel) optBits.push(it.tempLabel);
      if (it.sizeLabel) optBits.push(it.sizeLabel);
      if (it.protein)   optBits.push(it.protein);
      if (it.type)      optBits.push(it.type);
      if (it.sauce)     optBits.push(it.sauce);
      if (it.sweet)     optBits.push(it.sweet);
      if (it.spice)     optBits.push(it.spice);
      const mods = it.modLabels && it.modLabels.length ? it.modLabels :
                   (Array.isArray(it.mods) ? it.mods.map(m => typeof m === 'string' ? m : m.label) : []);
      return `<tr>
        <td>${escape(qty + '× ' + (it.th || it.name || ''))}
          ${optBits.length ? `<div class="opts">${escape(optBits.join(' · '))}</div>` : ''}
          ${mods.length ? `<div class="opts">+ ${escape(mods.join(', '))}</div>` : ''}
          ${it.note ? `<div class="opts note">📝 ${escape(it.note)}</div>` : ''}
        </td>
        <td class="r">${baht(tot)}</td>
      </tr>`;
    }).join('');

    return `
      <style>
        @media print { @page { size: 80mm auto; margin: 4mm; } body { width: 72mm; } }
        body { font-family: 'Sarabun', system-ui, sans-serif; font-size: 12px; color: #000;
               margin: 0; padding: 6px; }
        h1 { font-size: 16px; margin: 0 0 2px; text-align: center; }
        .sub { text-align: center; font-size: 11px; margin-bottom: 8px; }
        .meta { display: flex; justify-content: space-between; font-size: 11px; padding: 4px 0;
                border-top: 1px dashed #000; border-bottom: 1px dashed #000; }
        table { width: 100%; border-collapse: collapse; margin: 8px 0; }
        td { vertical-align: top; padding: 3px 0; font-size: 12px; }
        td.r { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
        .opts { font-size: 10px; color: #555; padding-left: 8px; }
        .opts.note { color: #B45309; font-weight: 500; }
        .tot { font-weight: 800; font-size: 16px; border-top: 2px solid #000; padding-top: 4px;
               display: flex; justify-content: space-between; }
        .foot { text-align: center; margin-top: 10px; font-size: 11px; }
        .banner { text-align: center; font-weight: 700; padding: 4px;
                  border: 1.5px dashed #000; margin-bottom: 8px; font-size: 13px; }
      </style>
      ${banner ? `<div class="banner">${escape(banner)}</div>` : ''}
      <h1>${escape(store.shortName || store.name || 'yellowyellow.co')}</h1>
      <div class="sub">${escape(store.name || '')}<br>${escape(store.tagline || '')}</div>
      <div class="meta"><span>บิล #${escape(order.orderId || '-')}</span><span>${escape(fmtDateTime(order.createdAt || Date.now()))}</span></div>
      <div class="meta"><span>ประเภท</span><span>${escape(typeLine(order))}</span></div>
      ${order.cashier  ? `<div class="meta"><span>พนักงาน</span><span>${escape(order.cashier)}</span></div>` : ''}
      ${order.customer ? `<div class="meta"><span>ลูกค้า</span><span>${escape(order.customer)}</span></div>` : ''}
      <table>${rows}</table>
      ${order.discount && (order.discount.amount || order.discount.value) ?
        `<div class="meta"><span>ส่วนลด ${escape(order.discount.label || '')}</span><span>-${baht(order.discount.amount || order.discount.value)}</span></div>` : ''}
      <div class="tot"><span>รวมทั้งสิ้น</span><span>${baht(total)}</span></div>
      ${order.paymentMethod ? `<div class="meta"><span>ชำระโดย</span><span>${escape(payLabel(order.paymentMethod))}</span></div>` : ''}
      <div class="foot">${escape(opts.footer || 'ขอบคุณที่ใช้บริการ 💛')}</div>
    `;
  }

  function escape(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])); }

  root.YY_RECEIPT = { customer, kitchen, html };
})(window);
