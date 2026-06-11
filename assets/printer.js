/* ============================================================
 * yellowyellow.co — Thermal printer service
 *
 * Single API for the rest of the app:
 *   YY_PRINTER.print(bytes)         — send a raw ESC/POS byte stream
 *   YY_PRINTER.connect()            — user-gesture-initiated pairing
 *   YY_PRINTER.disconnect()
 *   YY_PRINTER.reconnect()          — silent reconnect to remembered device
 *   YY_PRINTER.status()             — { connected, name, transport, paperSize }
 *   YY_PRINTER.on(evt, fn)          — 'status' | 'error' | 'queue'
 *   YY_PRINTER.testPrint()
 *   YY_PRINTER.esc                  — low-level ESC/POS command builder
 *   YY_PRINTER.encodeTIS620(str)    — Thai → CP874/TIS-620 bytes
 *   YY_PRINTER.setPaperSize('58mm'|'80mm')
 *   YY_PRINTER.getPaperSize()
 *
 * Transports (in priority order):
 *   1. Web Bluetooth — BLE ESC/POS printers (XPrinter BT, GP-58BT, Rongta BT,
 *      Zjiang BT, generic BT). Auto-reconnect via Bluetooth.getDevices() on
 *      Chromium browsers that support it.
 *   2. Web USB — USB ESC/POS printers (POS-5890U-L, XPrinter XP-58 USB).
 *      Pairing persists across reloads; navigator.usb.getDevices() returns
 *      already-permitted devices.
 *   3. Fallback — window.print() of a 80mm HTML receipt. Always available.
 *
 * Browser support: Chrome / Edge (desktop + Android).
 * iOS Safari has neither Web Bluetooth nor Web USB → fallback only.
 *
 * Offline queue: print jobs are queued in memory. If transport fails the
 * job stays in the queue; on next reconnect/click "ลองพิมพ์อีกครั้ง" it
 * retries. Successful jobs leave the queue. Failed jobs surface via 'error'.
 * ============================================================ */
(function (root) {
  'use strict';

  // ── localStorage keys ──────────────────────────────────────
  const KEY_PAPER = 'yy.printer.paperSize';   // '58mm' | '80mm'
  const KEY_NAME  = 'yy.printer.deviceName';  // last known device name (display only)
  const KEY_TRANS = 'yy.printer.transport';   // 'bluetooth' | 'usb'

  // Known BLE service UUIDs for ESC/POS thermal printers.
  // Most generic Chinese printers expose one of these.
  const BLE_SERVICES = [
    0x18F0,                                              // Most generic ESC/POS BLE printers
    0xFFE0,                                              // HM-10 / SPP-like (XPrinter, GP)
    0xFF00,
    '49535343-fe7d-4ae5-8fa9-9fafd205e455',              // Microchip / ISSC
    '00001101-0000-1000-8000-00805f9b34fb',              // Classic BT SPP UUID
  ];
  // Write characteristic UUIDs to try, in order.
  const BLE_WRITE_CHARS = [
    0x2AF1,
    0xFFE1,
    0xFF02,
    '49535343-8841-43f4-a8d4-ecbe34729bb3',
  ];

  // USB vendor IDs for popular ESC/POS makers (used as filters for getDevices()).
  // The user can also pick any device when none of these match.
  const USB_VENDOR_FILTERS = [
    { vendorId: 0x0416 },   // Winbond (XPrinter rebadge)
    { vendorId: 0x0483 },   // STMicro (used by POS-5890 series, Zjiang)
    { vendorId: 0x0FE6 },   // ICS Advent (GP-58 / GP-80)
    { vendorId: 0x04B8 },   // Epson
    { vendorId: 0x0519 },   // Star Micronics
    { vendorId: 0x28E9 },   // ZJ / Zjiang
    { vendorId: 0x1FC9 },   // NXP (some Rongta)
  ];

  // ── State (in-memory; not persisted) ───────────────────────
  let device = null;          // BluetoothDevice or USBDevice
  let writer = null;          // BLE characteristic OR async write fn
  let transport = '';         // 'bluetooth' | 'usb' | ''
  const listeners = { status: [], error: [], queue: [] };
  const queue = [];           // [{ id, bytes, label, attempts }]
  let queueTm = null;

  // ── Event API ──────────────────────────────────────────────
  function on(evt, fn)  { (listeners[evt] || (listeners[evt] = [])).push(fn); }
  function off(evt, fn) { listeners[evt] = (listeners[evt] || []).filter(f => f !== fn); }
  function emit(evt, payload) { (listeners[evt] || []).forEach(f => { try { f(payload); } catch (e) { console.error(e); } }); }

  // ── Public status ──────────────────────────────────────────
  function status() {
    return {
      connected: !!writer,
      name: (device && (device.productName || device.name)) || localStorage.getItem(KEY_NAME) || '',
      transport: transport || localStorage.getItem(KEY_TRANS) || '',
      paperSize: getPaperSize(),
      queueLength: queue.length,
    };
  }
  function getPaperSize() { return localStorage.getItem(KEY_PAPER) || '80mm'; }
  function setPaperSize(s) {
    if (s !== '58mm' && s !== '80mm') throw new Error('paperSize must be 58mm or 80mm');
    localStorage.setItem(KEY_PAPER, s);
    emit('status', status());
  }

  // ── ESC/POS command builder ────────────────────────────────
  const esc = {
    INIT:        [0x1B, 0x40],                    // ESC @
    LF:          [0x0A],
    HT:          [0x09],
    BOLD_ON:     [0x1B, 0x45, 0x01],
    BOLD_OFF:    [0x1B, 0x45, 0x00],
    UNDERLINE_ON:  [0x1B, 0x2D, 0x01],
    UNDERLINE_OFF: [0x1B, 0x2D, 0x00],
    ALIGN_LEFT:   [0x1B, 0x61, 0x00],
    ALIGN_CENTER: [0x1B, 0x61, 0x01],
    ALIGN_RIGHT:  [0x1B, 0x61, 0x02],
    DOUBLE_ON:    [0x1B, 0x21, 0x30],             // double w + h
    DOUBLE_OFF:   [0x1B, 0x21, 0x00],
    DOUBLE_W_ON:  [0x1B, 0x21, 0x20],
    DOUBLE_H_ON:  [0x1B, 0x21, 0x10],
    CUT_PARTIAL:  [0x1D, 0x56, 0x01],
    CUT_FULL:     [0x1D, 0x56, 0x00],
    CUT_FEED:     [0x1D, 0x56, 0x42, 0x05],       // partial + feed
    BUZZER:       [0x1B, 0x42, 0x02, 0x02],
    DRAWER_KICK:  [0x1B, 0x70, 0x00, 0x19, 0xFA],
    /** code page TIS-620 (Thai). Generic Chinese printers: n=21 */
    CHARSET_TH:   [0x1B, 0x74, 0x15],

    feed(n) { return [0x1B, 0x64, n & 0xFF]; },
    text(s)  { return Array.from(encodeTIS620(s)); },
    /** QR code (model 2, error correction M) */
    qr(data, sizeMod = 6) {
      const d = encodeTIS620(data);
      const pL = (d.length + 3) & 0xFF;
      const pH = ((d.length + 3) >> 8) & 0xFF;
      return [
        0x1D, 0x28, 0x6B, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00,           // model 2
        0x1D, 0x28, 0x6B, 0x03, 0x00, 0x31, 0x43, sizeMod & 0xFF,        // module size
        0x1D, 0x28, 0x6B, 0x03, 0x00, 0x31, 0x45, 0x30,                  // EC level L
        0x1D, 0x28, 0x6B, pL, pH, 0x31, 0x50, 0x30, ...d,                // store data
        0x1D, 0x28, 0x6B, 0x03, 0x00, 0x31, 0x51, 0x30,                  // print
      ];
    },
    /** Two-column line: left text + right text, padded to width. */
    cols(left, right, width) {
      const l = String(left || '');
      const r = String(right || '');
      const lLen = visualLen(l);
      const rLen = visualLen(r);
      const pad = Math.max(1, width - lLen - rLen);
      return [...this.text(l + ' '.repeat(pad) + r), 0x0A];
    },
    /** Divider line */
    divider(ch = '-', width) {
      return [...this.text(ch.repeat(width)), 0x0A];
    },
    /** Compose multiple byte chunks into one Uint8Array */
    join(...chunks) {
      const flat = [];
      for (const c of chunks) {
        if (c == null) continue;
        if (typeof c === 'number') flat.push(c);
        else if (c instanceof Uint8Array) for (let i = 0; i < c.length; i++) flat.push(c[i]);
        else for (const b of c) flat.push(b);
      }
      return new Uint8Array(flat);
    },
  };

  // ── Platform detection ─────────────────────────────────────
  // iOS forces every browser (Chrome, Edge, Firefox, Brave) to use WebKit,
  // and WebKit does not implement Web Bluetooth or Web USB. So even
  // navigator.bluetooth being undefined is NOT a "wrong browser" problem on
  // iOS — it's an OS-level constraint. The UI must say this honestly.
  const isIOS = (() => {
    const ua = navigator.userAgent || '';
    if (/iPad|iPhone|iPod/.test(ua)) return true;
    // iPadOS 13+ reports as Mac but has touch points
    if (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) return true;
    return false;
  })();
  const isAndroid = /Android/.test(navigator.userAgent || '');

  /** Browser capability summary used by the settings UI. */
  function caps() {
    return {
      isIOS,
      isAndroid,
      bluetooth: !!navigator.bluetooth,
      usb:       !!navigator.usb,
      // On iOS the only way to print is window.print() to AirPrint
      // (or share-sheet → other apps).
      systemPrint: true,
    };
  }

  /**
   * Print a "system print" receipt — works on iOS (AirPrint), Android
   * (system print service), desktop (system printer). Used when no
   * Bluetooth/USB transport is available.
   */
  function systemPrint(order, opts) {
    if (!root.YY_RECEIPT || !root.YY_RECEIPT.html) {
      throw new Error('YY_RECEIPT.html() not loaded');
    }
    const html = root.YY_RECEIPT.html(order || sampleOrder(), opts || {});
    // Use a hidden iframe so the main page isn't replaced.
    let frame = document.getElementById('yy-print-frame');
    if (!frame) {
      frame = document.createElement('iframe');
      frame.id = 'yy-print-frame';
      frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;';
      document.body.appendChild(frame);
    }
    const doc = frame.contentDocument || frame.contentWindow.document;
    doc.open();
    doc.write(`<!doctype html><html lang="th"><head><meta charset="utf-8">
      <title>ใบเสร็จ</title>
      <link href="https://fonts.googleapis.com/css2?family=Sarabun:wght@400;500;600;700&display=swap" rel="stylesheet">
      </head><body>${html}<script>setTimeout(()=>{window.focus();window.print();},250);<\/script></body></html>`);
    doc.close();
  }

  function sampleOrder() {
    return {
      orderId: 'TEST',
      store: (root.YY_CONFIG && root.YY_CONFIG.STORE_IDS && root.YY_CONFIG.STORE_IDS[0]) || 'nmtun',
      createdAt: Date.now(),
      type: 'takeaway',
      cashier: 'ทดสอบ',
      items: [
        { qty: 1, th: 'นมตุ๋นน้ำผึ้ง', tempLabel: 'เย็น', unitPrice: 40, total: 40 },
        { qty: 2, th: 'สุกี้แห้ง',    sizeLabel: 'พิเศษ', protein: 'หมู', unitPrice: 70, total: 140 },
      ],
      subtotal: 180, total: 180, paid: 200, change: 20, paymentMethod: 'cash',
    };
  }

  // Visual length used for column alignment. Thai marks (tone marks,
  // sub/superscript vowels) take zero columns; ASCII = 1; other = 1.
  function visualLen(s) {
    let n = 0;
    for (const ch of s) {
      const code = ch.codePointAt(0);
      // Thai upper/lower vowels & tone marks: 0x0E31, 0x0E34-0x0E3A, 0x0E47-0x0E4E
      if (code === 0x0E31 || (code >= 0x0E34 && code <= 0x0E3A) || (code >= 0x0E47 && code <= 0x0E4E)) continue;
      n++;
    }
    return n;
  }

  /** Encode a Unicode string to TIS-620 / CP874 bytes (Thai). */
  function encodeTIS620(str) {
    const out = [];
    for (const ch of String(str || '')) {
      const code = ch.codePointAt(0);
      if (code < 0x80) {
        out.push(code);
      } else if (code >= 0x0E01 && code <= 0x0E5B) {
        out.push(code - 0x0E00 + 0xA0);    // map Thai block to TIS-620
      } else if (code === 0x2022) { out.push(0x2A); }   // bullet → '*'
      else if (code === 0x2013 || code === 0x2014) out.push(0x2D);   // en/em dash → '-'
      else if (code === 0x00B7) out.push(0x2E);                       // middle dot → '.'
      else out.push(0x3F);                                            // unknown → '?'
    }
    return new Uint8Array(out);
  }

  // ── Web Bluetooth transport ────────────────────────────────
  async function connectBluetooth() {
    if (!navigator.bluetooth) throw new Error('เบราว์เซอร์นี้ไม่รองรับ Web Bluetooth');
    let dev;
    try {
      dev = await navigator.bluetooth.requestDevice({
        acceptAllDevices: true,
        optionalServices: BLE_SERVICES,
      });
    } catch (e) {
      // User cancelled the picker → silent
      if (e && e.name === 'NotFoundError') throw new Error('ไม่ได้เลือกเครื่องพิมพ์');
      throw e;
    }
    return attachBluetooth(dev);
  }

  async function attachBluetooth(dev) {
    const server = await dev.gatt.connect();
    let writeChar = null;
    // Try each known service+characteristic pair until one works.
    for (const svcId of BLE_SERVICES) {
      try {
        const svc = await server.getPrimaryService(svcId);
        for (const cId of BLE_WRITE_CHARS) {
          try {
            const c = await svc.getCharacteristic(cId);
            if (c && (c.properties.write || c.properties.writeWithoutResponse)) {
              writeChar = c;
              break;
            }
          } catch {}
        }
        if (writeChar) break;
      } catch {}
    }
    if (!writeChar) {
      try { await server.disconnect(); } catch {}
      throw new Error('ไม่พบ characteristic สำหรับพิมพ์ (เครื่องพิมพ์อาจไม่รองรับ)');
    }

    device = dev;
    writer = async (bytes) => writeChunked(writeChar, bytes);
    transport = 'bluetooth';
    dev.addEventListener('gattserverdisconnected', onBleDisconnected);
    localStorage.setItem(KEY_NAME, dev.name || 'BT Printer');
    localStorage.setItem(KEY_TRANS, 'bluetooth');
    emit('status', status());
    drainQueue();
    return { ok: true };
  }

  function onBleDisconnected() {
    writer = null;
    emit('status', status());
    emit('error', { msg: 'เครื่องพิมพ์ Bluetooth หลุดการเชื่อมต่อ', code: 'BLE_DISCONNECT' });
  }

  // Write bytes in small chunks (BLE MTU is typically 20-244 bytes).
  async function writeChunked(characteristic, bytes) {
    const CHUNK = 180;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      const slice = bytes.slice(i, i + CHUNK);
      try {
        if (characteristic.writeValueWithoutResponse) await characteristic.writeValueWithoutResponse(slice);
        else                                          await characteristic.writeValue(slice);
      } catch (e) {
        // Some peripherals only support writeValue (with response)
        await characteristic.writeValue(slice);
      }
      // Small breather so the printer's buffer doesn't overflow
      await sleep(8);
    }
  }

  // ── Web USB transport ──────────────────────────────────────
  async function connectUSB() {
    if (!navigator.usb) throw new Error('เบราว์เซอร์นี้ไม่รองรับ Web USB');
    let dev;
    try {
      dev = await navigator.usb.requestDevice({ filters: USB_VENDOR_FILTERS.concat([{}]) });
    } catch (e) {
      if (e && e.name === 'NotFoundError') throw new Error('ไม่ได้เลือกเครื่องพิมพ์');
      throw e;
    }
    return attachUSB(dev);
  }

  async function attachUSB(dev) {
    await dev.open();
    if (dev.configuration === null) await dev.selectConfiguration(1);
    // Find a bulk OUT endpoint
    let iface = null, ep = 0;
    for (const c of dev.configurations) {
      for (const i of c.interfaces) {
        for (const a of i.alternates) {
          const out = a.endpoints.find(e => e.direction === 'out' && e.type === 'bulk');
          if (out) { iface = i.interfaceNumber; ep = out.endpointNumber; break; }
        }
        if (iface != null) break;
      }
      if (iface != null) break;
    }
    if (iface == null) {
      try { await dev.close(); } catch {}
      throw new Error('ไม่พบ endpoint สำหรับพิมพ์ (อาจไม่ใช่เครื่องพิมพ์ ESC/POS)');
    }
    try { await dev.claimInterface(iface); } catch (e) {
      // On Linux the kernel may have claimed it; release fails silently
      throw new Error('ไม่สามารถเข้าใช้เครื่องพิมพ์ได้ — ปิดโปรแกรมอื่นที่ใช้พรินเตอร์อยู่');
    }

    device = dev;
    writer = async (bytes) => {
      const CHUNK = 1024;
      for (let i = 0; i < bytes.length; i += CHUNK) {
        await dev.transferOut(ep, bytes.slice(i, i + CHUNK));
      }
    };
    transport = 'usb';
    localStorage.setItem(KEY_NAME, dev.productName || 'USB Printer');
    localStorage.setItem(KEY_TRANS, 'usb');
    emit('status', status());
    drainQueue();
    return { ok: true };
  }

  // ── Top-level connect / disconnect / reconnect ─────────────
  async function connect(preferred) {
    // Try BT first unless caller forces USB
    if (preferred === 'usb' && navigator.usb)              return connectUSB();
    if (preferred === 'bluetooth' && navigator.bluetooth)  return connectBluetooth();
    if (navigator.bluetooth)                                return connectBluetooth();
    if (navigator.usb)                                      return connectUSB();
    throw new Error('เบราว์เซอร์นี้ไม่รองรับการเชื่อมต่อเครื่องพิมพ์ — ใช้ Chrome หรือ Edge');
  }

  async function disconnect() {
    try {
      if (device && transport === 'bluetooth' && device.gatt && device.gatt.connected) device.gatt.disconnect();
      if (device && transport === 'usb' && device.opened) {
        try { await device.releaseInterface(0); } catch {}
        await device.close();
      }
    } catch {}
    device = null; writer = null; transport = '';
    emit('status', status());
  }

  /**
   * Silent reconnect on app open. Only works if the user previously
   * granted access to a device for this origin.
   */
  async function reconnect() {
    try {
      const lastTransport = localStorage.getItem(KEY_TRANS);
      if (lastTransport === 'bluetooth' && navigator.bluetooth && navigator.bluetooth.getDevices) {
        const devs = await navigator.bluetooth.getDevices();
        const last = localStorage.getItem(KEY_NAME);
        const match = devs.find(d => d.name === last) || devs[0];
        if (match) {
          // Wait for the device to come into range; gatt.connect throws if not.
          try { return await attachBluetooth(match); } catch {}
        }
      }
      if ((lastTransport === 'usb' || !lastTransport) && navigator.usb) {
        const devs = await navigator.usb.getDevices();
        if (devs.length) return await attachUSB(devs[0]);
      }
    } catch (e) {
      // Silent on auto-reconnect — user explicitly clicks Connect if needed
    }
    return { ok: false, silent: true };
  }

  // ── Print pipeline ─────────────────────────────────────────
  /**
   * Send a raw ESC/POS byte stream to the printer. If not connected,
   * the job is queued and the caller can retry via reconnect().
   */
  async function print(bytes, opts) {
    opts = opts || {};
    const job = { id: 'j' + Date.now() + '-' + Math.random().toString(36).slice(2,6),
                  bytes: bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes),
                  label: opts.label || 'พิมพ์', attempts: 0 };
    queue.push(job);
    emit('queue', { length: queue.length });
    return drainQueue();
  }

  async function drainQueue() {
    if (queueTm) return;
    queueTm = setTimeout(async () => {
      queueTm = null;
      while (queue.length) {
        if (!writer) break;                                  // no transport → wait
        const job = queue[0];
        job.attempts++;
        try {
          await writer(job.bytes);
          queue.shift();
          emit('queue', { length: queue.length });
        } catch (e) {
          emit('error', { msg: 'พิมพ์ไม่สำเร็จ — ' + (e.message || e), code: 'WRITE_FAIL', job });
          if (job.attempts >= 3) { queue.shift(); emit('queue', { length: queue.length }); }
          break;
        }
      }
    }, 0);
  }

  function queueLength() { return queue.length; }
  function clearQueue() { queue.length = 0; emit('queue', { length: 0 }); }

  // ── Test print ─────────────────────────────────────────────
  async function testPrint() {
    const width = getPaperSize() === '58mm' ? 32 : 48;
    const e = esc;
    const bytes = e.join(
      e.INIT, e.CHARSET_TH,
      e.ALIGN_CENTER, e.DOUBLE_ON, e.text('yellowyellow.co'), e.LF, e.DOUBLE_OFF,
      e.text('ทดสอบเครื่องพิมพ์'), e.LF, e.LF,
      e.ALIGN_LEFT,
      e.divider('=', width),
      e.text('ภาษาไทย ABC 123 ฿฿฿'), e.LF,
      e.cols('สินค้า', 'ราคา', width),
      e.cols('นมตุ๋นน้ำผึ้ง', '45', width),
      e.cols('สุกี้แห้ง พิเศษ', '70', width),
      e.divider('-', width),
      e.ALIGN_RIGHT, e.BOLD_ON, e.text('รวม  ฿115'), e.BOLD_OFF, e.LF,
      e.ALIGN_CENTER, e.LF,
      e.qr('https://yellowyellow.co', getPaperSize() === '58mm' ? 5 : 7),
      e.LF, e.text('— ทดสอบสำเร็จ —'), e.LF,
      e.feed(3), e.CUT_FEED,
    );
    return print(bytes, { label: 'Test print' });
  }

  // ── Helpers ───────────────────────────────────────────────
  function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

  // ── Auto-reconnect on app load ────────────────────────────
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { reconnect(); });
  } else {
    // Defer so other scripts finish registering listeners first.
    setTimeout(reconnect, 50);
  }

  // ── Public API ────────────────────────────────────────────
  root.YY_PRINTER = {
    esc, encodeTIS620, visualLen,
    connect, disconnect, reconnect,
    print, testPrint, queueLength, clearQueue,
    status, getPaperSize, setPaperSize,
    on, off,
    // Platform detection + iOS / fallback print path
    caps, isIOS, isAndroid, systemPrint,
    // exposed for diagnostics
    _device: () => device,
  };
})(window);
