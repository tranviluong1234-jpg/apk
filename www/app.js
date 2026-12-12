const TABS = [
  { id: 'overview', label: 'Tổng quan', grad: 'linear-gradient(135deg,#38bdf8,#4f46e5)', svg: '<rect x="5" y="5" width="6" height="6" rx="1.5" fill="white"/><rect x="13" y="5" width="6" height="8" rx="1.5" fill="white" fill-opacity=".8"/><rect x="5" y="13" width="6" height="6" rx="1.5" fill="white" fill-opacity=".8"/><rect x="13" y="15" width="6" height="4" rx="1.5" fill="white"/>' },
  { id: 'orders', label: 'Đơn hàng', grad: 'linear-gradient(135deg,#a855f7,#ec4899)', svg: '<path d="M6 5h12v14l-3-2-3 2-3-2-3 2V5z" fill="white"/>' },
  { id: 'inventory', label: 'Kho', grad: 'linear-gradient(135deg,#fbbf24,#ea580c)', svg: '<path d="M12 4l8 4v8l-8 4-8-4V8l8-4z" fill="white"/>' },
  { id: 'customers', label: 'Khách', grad: 'linear-gradient(135deg,#34d399,#0284c7)', svg: '<circle cx="12" cy="8.5" r="3.5" fill="white"/><path d="M5.5 19c0-3.2 2.9-5.5 6.5-5.5s6.5 2.3 6.5 5.5" fill="white"/>' },
  { id: 'assistant', label: 'Trợ lý AI', grad: 'linear-gradient(135deg,#c084fc,#7c3aed)', svg: '<path d="M12 4c1 5 4 8 9 9-5 1-8 4-9 9-1-5-4-8-9-9 5-1 8-4 9-9z" fill="white"/>' },
  { id: 'notifications', label: 'Đọc TB', grad: 'linear-gradient(135deg,#fb7185,#e11d48)', svg: '<path d="M12 5a5 5 0 0 1 5 5v4l2 3H5l2-3v-4a5 5 0 0 1 5-5z" fill="white"/><circle cx="12" cy="19.5" r="1.8" fill="white"/>' },
  { id: 'settings', label: 'Cài đặt', grad: 'linear-gradient(135deg,#94a3b8,#475569)', svg: '<circle cx="12" cy="12" r="5" stroke="white" stroke-width="3"/>' },
];

const BANKS = [
  { id: 'vcb', name: 'Vietcombank', code: 'VCB', color: '#006B3E' },
  { id: 'tcb', name: 'Techcombank', code: 'TCB', color: '#C8102E' },
  { id: 'mb', name: 'MB Bank', code: 'MB', color: '#141ED2' },
  { id: 'bidv', name: 'BIDV', code: 'BIDV', color: '#005A9C' },
  { id: 'vietin', name: 'VietinBank', code: 'CTG', color: '#005993' },
  { id: 'acb', name: 'ACB', code: 'ACB', color: '#0066B3' },
  { id: 'vpbank', name: 'VPBank', code: 'VPB', color: '#009E49' },
  { id: 'tpbank', name: 'TPBank', code: 'TPB', color: '#632A7B' },
  { id: 'sacombank', name: 'Sacombank', code: 'STB', color: '#004B91' },
  { id: 'agribank', name: 'Agribank', code: 'AGR', color: '#9C1C23' },
  { id: 'vib', name: 'VIB', code: 'VIB', color: '#00529B' },
  { id: 'momo', name: 'MoMo', code: 'MOMO', color: '#A50064' },
];

const state = {
  tab: 'overview',
  theme: localStorage.getItem('vl_cap_theme') || 'liquid',
  orders: JSON.parse(localStorage.getItem('vl_cap_orders') || '[]'),
  customers: JSON.parse(localStorage.getItem('vl_cap_customers') || '[]'),
  inventory: JSON.parse(localStorage.getItem('vl_cap_inventory') || '[{"id":"1","name":"Máy may trụ 1 kim cào bơi may ba lô túi xách","price":7500000,"stock":4}]'),
  savedBank: JSON.parse(localStorage.getItem('vl_cap_bank') || '{"bankId":"vcb","stk":"1028889999","owner":"TRAN VI LUONG"}'),
  selectedBankId: 'vcb',
  paymentType: 'transfer',
  assistantOn: true,
  readAloud: true,
  volume: 85,
  chat: [{ role: 'assistant', text: 'Xin chào anh Trần Vĩ Lương! Trợ lý AI sẵn sàng.' }],
  monitoredApps: JSON.parse(localStorage.getItem('vl_cap_apps') || '[{"packageName":"com.zing.zalo","name":"Zalo","selected":true},{"packageName":"com.VCB","name":"Vietcombank","selected":true}]'),
  settings: JSON.parse(localStorage.getItem('vl_cap_settings') || '{"owner":"Trần Vĩ Lương","gmail":"tranviluong8800@gmail.com","firebase":"viluong-ai-business"}'),
};

function capBridge() {
  return window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.ViLuongBridge
    ? window.Capacitor.Plugins.ViLuongBridge
    : null;
}

function formatVND(num) {
  const safe = Number.isFinite(Number(num)) ? Math.round(Number(num)) : 0;
  return safe.toLocaleString('vi-VN') + ' đ';
}

function formatDigits(val) {
  const d = String(val).replace(/[^\d]/g, '');
  return d ? parseInt(d, 10).toLocaleString('vi-VN') : '';
}

function parseDigits(val) {
  const d = String(val).replace(/[^\d]/g, '');
  return d ? parseInt(d, 10) : 0;
}

function speak(text) {
  if (!state.assistantOn || !('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'vi-VN';
  u.volume = state.volume / 100;
  window.speechSynthesis.speak(u);
}

function persist() {
  localStorage.setItem('vl_cap_theme', state.theme);
  localStorage.setItem('vl_cap_orders', JSON.stringify(state.orders));
  localStorage.setItem('vl_cap_customers', JSON.stringify(state.customers));
  localStorage.setItem('vl_cap_inventory', JSON.stringify(state.inventory));
  localStorage.setItem('vl_cap_bank', JSON.stringify(state.savedBank));
  localStorage.setItem('vl_cap_apps', JSON.stringify(state.monitoredApps));
  localStorage.setItem('vl_cap_settings', JSON.stringify(state.settings));
}

function icon3dHtml(tab) {
  return `<span class="icon-3d-wrap" style="background:${tab.grad}"><svg width="18" height="18" viewBox="0 0 24 24" fill="none">${tab.svg}</svg></span>`;
}

window.switchTab = function switchTab(tabId) {
  state.tab = tabId;
  render();
  window.scrollTo({ top: 0, behavior: 'auto' });
};

function renderNav() {
  const desktop = document.getElementById('desktopNav');
  const bottom = document.getElementById('bottomNav');
  desktop.innerHTML = TABS.map(
    (t) => `<button class="nav-btn ${state.tab === t.id ? 'active' : ''}" onclick="switchTab('${t.id}')">${icon3dHtml(t)}<span>${t.label}</span></button>`
  ).join('');
  bottom.innerHTML = TABS.map(
    (t) => `<button class="bottom-tab ${state.tab === t.id ? 'active' : ''}" onclick="switchTab('${t.id}')">${icon3dHtml(t)}<span>${t.label}</span></button>`
  ).join('');
}

function renderOverview() {
  const today = new Date().toISOString().slice(0, 10);
  const rev = state.orders.filter((o) => o.createdAt.slice(0, 10) === today).reduce((s, o) => s + o.totalPrice, 0);
  const debt = state.orders.reduce((s, o) => s + Math.max(0, o.remainingAmount), 0);
  const stock = state.inventory.reduce((s, i) => s + (i.stock || 0), 0);
  return `
    <div class="card">
      <h2 style="margin:0 0 4px">VĨ LƯƠNG BUSINESS — Tổng quan</h2>
      <div class="muted">Bán hàng - Khách - Kho - Trợ lý AI trong 1 app</div>
    </div>
    <div class="grid-4">
      <div class="card"><div class="muted">Bán hôm nay</div><div class="kpi-value">${formatVND(rev)}</div></div>
      <div class="card"><div class="muted">Còn nợ</div><div class="kpi-value">${formatVND(debt)}</div></div>
      <div class="card"><div class="muted">Máy trong kho</div><div class="kpi-value">${stock} máy</div></div>
      <div class="card"><div class="muted">Khách đã lưu</div><div class="kpi-value">${state.customers.length} khách</div></div>
    </div>
  `;
}

function renderOrders() {
  const bankChips = BANKS.map((b) => `
    <button type="button" class="bank-chip ${state.selectedBankId === b.id ? 'active' : ''}" onclick="selectBank('${b.id}')">
      <span class="bank-logo" style="background:${b.color}">${b.code}</span>
      <span>${b.name}</span>
    </button>
  `).join('');

  return `
    <form class="card" onsubmit="saveOrder(event)" style="display:flex;flex-direction:column;gap:12px">
      <h2 style="margin:0">Tạo đơn hàng mới</h2>
      <div class="grid-2">
        <input id="oName" required placeholder="Tên khách hàng" />
        <input id="oPhone" required placeholder="Số điện thoại / Zalo" />
        <input id="oAddr" placeholder="Địa chỉ giao máy" />
        <input id="oProduct" required placeholder="Tên máy bán" />
        <input id="oPrice" required inputmode="numeric" placeholder="Giá máy (5000000 -> 5.000.000)" oninput="this.value=formatDigits(this.value)" />
        <input id="oDeposit" inputmode="numeric" placeholder="Tiền cọc" oninput="this.value=formatDigits(this.value)" />
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap">
        <button type="button" class="liquid-check" onclick="setPayType('cash')">
          <span class="liquid-check-box ${state.paymentType === 'cash' ? 'checked' : ''}">${state.paymentType === 'cash' ? '✓' : ''}</span>
          <span>Tiền mặt</span>
        </button>
        <button type="button" class="liquid-check" onclick="setPayType('transfer')">
          <span class="liquid-check-box ${state.paymentType === 'transfer' ? 'checked' : ''}">${state.paymentType === 'transfer' ? '✓' : ''}</span>
          <span>Chuyển khoản</span>
        </button>
      </div>
      ${state.paymentType === 'transfer' ? `
        <div class="bank-grid">${bankChips}</div>
        <div class="grid-2">
          <input id="oStk" value="${state.savedBank.stk || ''}" placeholder="Số tài khoản" />
          <input id="oOwner" value="${state.savedBank.owner || 'TRAN VI LUONG'}" placeholder="Tên chủ tài khoản" />
        </div>
      ` : ''}
      <button type="submit" class="btn-glass-3d">Lưu đơn & Chuyển sang Tab Khách</button>
    </form>
  `;
}

function renderInventory() {
  const items = state.inventory.map((i) => `
    <div class="card">
      <strong>${i.name}</strong>
      <div class="kpi-value" style="font-size:18px">${formatVND(i.price)}</div>
      <div class="muted">Còn ${i.stock} máy</div>
    </div>
  `).join('');
  return `
    <form class="card" onsubmit="addStock(event)" style="display:flex;flex-direction:column;gap:10px">
      <h2 style="margin:0">Thêm máy vào kho</h2>
      <div class="grid-2">
        <input id="iName" required placeholder="Tên máy" />
        <input id="iPrice" required inputmode="numeric" placeholder="Giá bán" oninput="this.value=formatDigits(this.value)" />
      </div>
      <button type="submit" class="btn-glass-3d">Lưu vào kho</button>
    </form>
    <div class="grid-2">${items}</div>
  `;
}

function renderCustomers() {
  if (!state.customers.length) return `<div class="card">Chưa có khách hàng nào. Lưu đơn ở Tab Đơn hàng để tự động thêm khách.</div>`;
  return `<div class="grid-2">${state.customers.map((c) => `
    <div class="card" style="display:flex;flex-direction:column;gap:10px">
      <strong>${c.name}</strong>
      <div class="muted">${c.phone} · ${c.lastProduct}</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button type="button" class="btn-glass-3d" onclick="openZalo('${c.phone}')">Nhắn Zalo</button>
        <button type="button" class="btn-glass-secondary" onclick="printLatest('${c.phone}')">In phiếu</button>
      </div>
    </div>
  `).join('')}</div>`;
}

function renderAssistant() {
  const msgs = state.chat.map((m) => `<div style="margin-bottom:8px"><strong>${m.role === 'user' ? 'Anh Lương' : 'Trợ lý AI'}:</strong> ${m.text}</div>`).join('');
  return `
    <div class="card" style="display:flex;flex-direction:column;gap:12px">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">
        <h2 style="margin:0">Trợ lý AI tiếng Việt</h2>
        <div style="display:flex;gap:10px;align-items:center">
          <span style="font-size:12px;font-weight:700">Trợ lý</span>
          <button type="button" class="liquid-toggle ${state.assistantOn ? 'on' : ''}" onclick="toggleAssistant()"><span class="liquid-toggle-ball"></span></button>
          <button type="button" class="btn-glass-secondary" onclick="clearChat()">Xóa chat</button>
        </div>
      </div>
      <div style="min-height:180px;max-height:320px;overflow:auto;padding:12px;border-radius:18px;background:var(--surface-muted)">${msgs}</div>
      <form onsubmit="sendAssistant(event)" style="display:flex;gap:8px">
        <input id="aiInput" placeholder='VD: Mở bài Anh Nhớ Em Tuấn Hưng...' />
        <button type="submit" class="btn-glass-3d">Gửi</button>
      </form>
    </div>
  `;
}

function renderNotifications() {
  const apps = state.monitoredApps.map((a, idx) => `
    <button type="button" class="liquid-check" onclick="toggleApp(${idx})">
      <span class="liquid-check-box ${a.selected ? 'checked' : ''}">${a.selected ? '✓' : ''}</span>
      <span>${a.name}</span>
    </button>
  `).join('');

  return `
    <div class="card" style="display:flex;flex-direction:column;gap:12px">
      <h2 style="margin:0">Đọc thông báo Zalo & Ngân hàng</h2>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button type="button" class="btn-glass-3d" onclick="reqNotifPerm()">Cấp quyền Đọc Thông Báo</button>
        <button type="button" class="btn-glass-secondary" onclick="reqBatteryOpt()">Bỏ qua tối ưu pin (ROM TQ)</button>
        <button type="button" class="btn-glass-secondary" onclick="scanApps()">Quét app trên máy</button>
      </div>
      <div style="display:flex;gap:14px;flex-wrap:wrap">${apps}</div>
    </div>
  `;
}

function renderSettings() {
  return `
    <div class="card" style="display:flex;flex-direction:column;gap:14px">
      <h2 style="margin:0">Cài đặt hệ thống & Giao diện Liquid Glass</h2>
      <div class="grid-2">
        <input value="${state.settings.owner}" onchange="updateSetting('owner', this.value)" placeholder="Tên chủ shop" />
        <input value="${state.settings.gmail}" onchange="updateSetting('gmail', this.value)" placeholder="Gmail đồng bộ" />
        <input value="${state.settings.firebase}" onchange="updateSetting('firebase', this.value)" placeholder="Firebase Project ID" />
        <select onchange="setTheme(this.value)">
          <option value="liquid" ${state.theme === 'liquid' ? 'selected' : ''}>Liquid Glass 3D</option>
          <option value="white" ${state.theme === 'white' ? 'selected' : ''}>Kính Trắng Sáng</option>
          <option value="sky" ${state.theme === 'sky' ? 'selected' : ''}>Kính Xanh Da Trời</option>
          <option value="cobalt" ${state.theme === 'cobalt' ? 'selected' : ''}>Kính Xanh Đêm</option>
          <option value="frosted" ${state.theme === 'frosted' ? 'selected' : ''}>Viền Sáng Thủy Tinh</option>
        </select>
      </div>
      <div>
        <div style="display:flex;justify-content:space-between;font-size:12px;font-weight:700;margin-bottom:6px">
          <span>Âm lượng Trợ lý AI</span>
          <span>${state.volume}%</span>
        </div>
        <input type="range" min="0" max="100" value="${state.volume}" class="liquid-slider" oninput="state.volume=Number(this.value);render()" />
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button type="button" class="btn-glass-3d" onclick="speak('Đã đồng bộ dữ liệu Vĩ Lương Business')">Đồng bộ Firebase</button>
      </div>
    </div>
  `;
}

window.selectBank = (id) => { state.selectedBankId = id; render(); };
window.setPayType = (t) => { state.paymentType = t; render(); };
window.toggleApp = (idx) => { state.monitoredApps[idx].selected = !state.monitoredApps[idx].selected; persist(); render(); };
window.saveOrder = (e) => {
  e.preventDefault();
  const total = parseDigits(document.getElementById('oPrice').value);
  const dep = parseDigits(document.getElementById('oDeposit').value);
  const name = document.getElementById('oName').value.trim();
  const phone = document.getElementById('oPhone').value.trim();
  const product = document.getElementById('oProduct').value.trim();
  const addr = document.getElementById('oAddr').value.trim();
  if (state.paymentType === 'transfer') {
    state.savedBank = {
      bankId: state.selectedBankId,
      stk: document.getElementById('oStk').value.trim(),
      owner: document.getElementById('oOwner').value.trim(),
    };
  }
  const order = {
    id: String(Date.now()),
    orderCode: 'DH' + String(Date.now()).slice(-6),
    customerName: name,
    phone,
    address: addr,
    productName: product,
    totalPrice: total,
    depositAmount: dep,
    remainingAmount: Math.max(0, total - dep),
    paymentType: state.paymentType,
    createdAt: new Date().toISOString(),
  };
  state.orders.unshift(order);
  const idx = state.customers.findIndex((c) => c.phone === phone);
  if (idx >= 0) {
    state.customers[idx].lastProduct = product;
  } else {
    state.customers.unshift({ name, phone, address: addr, lastProduct: product });
  }
  persist();
  speak('Đã lưu đơn hàng');
  switchTab('customers');
};
window.addStock = (e) => {
  e.preventDefault();
  state.inventory.unshift({
    id: String(Date.now()),
    name: document.getElementById('iName').value.trim(),
    price: parseDigits(document.getElementById('iPrice').value),
    stock: 1,
  });
  persist();
  speak('Đã lưu vào kho');
  render();
};
window.openZalo = async (phone) => {
  const b = capBridge();
  if (b) await b.openZaloChat({ phone });
  else window.open('https://zalo.me/' + phone.replace(/[^\d]/g, ''), '_blank');
};
window.printLatest = (phone) => {
  const order = state.orders.find((o) => o.phone === phone);
  if (!order) return;
  const modal = document.getElementById('invoiceModal');
  const body = document.getElementById('invoiceModalBody');
  const methodLabel = order.paymentType === 'transfer' ? 'Chuyển khoản' : 'Tiền mặt';
  const code = order.orderCode || 'DH' + String(order.id).slice(-6);
  const date = order.createdAt.slice(0, 10);
  body.innerHTML = `
    <div class="no-print" style="display:flex;flex-direction:column;gap:8px">
      <div>
        <button class="btn-glass-3d" onclick="document.getElementById('invoiceModal').classList.add('hidden')">← Quay lại ứng dụng</button>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn-glass-secondary" onclick="window.print()">Lưu PDF (.pdf)</button>
        <button class="btn-glass-secondary" onclick="window.print()">In phiếu</button>
        <button class="btn-glass-secondary" onclick="document.getElementById('invoiceModal').classList.add('hidden')">Đóng</button>
      </div>
    </div>
    <div id="invoice-print-sheet" class="invoice-sheet">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px">
        <h1 style="margin:0;font-size:22px;line-height:1.2;font-weight:800">PHIẾU BÁN HÀNG — VĨ<br/>LƯƠNG BUSINESS</h1>
        <div style="width:58px;height:58px;border-radius:16px;background:linear-gradient(135deg,#4f46e5,#9333ea,#ec4899);display:flex;flex-direction:column;align-items:center;justify-content:center;color:#fff;flex-shrink:0">
          <svg width="28" height="28" viewBox="0 0 36 36" fill="none"><circle cx="18" cy="18" r="12.5" stroke="white" stroke-width="2.6" stroke-dasharray="3.2 2.8"/><circle cx="18" cy="18" r="6" fill="white"/></svg>
          <span style="font-size:9px;font-weight:800">VL</span>
        </div>
      </div>
      <div style="margin-top:16px;font-size:14px;line-height:1.6">
        <div><strong>Mã đơn:</strong> #${code} • <strong>Ngày giao:</strong> ${date}</div>
        <div><strong>Khách hàng:</strong> ${order.customerName} (${order.phone})</div>
        <div><strong>Địa chỉ:</strong> ${order.address || 'Nhận trực tiếp tại cửa hàng'}</div>
        <div><strong>Máy:</strong> ${order.productName}</div>
      </div>
      <hr style="margin:18px 0;border:0;border-top:1px solid #e2e8f0" />
      <div style="font-size:14px;line-height:1.7">
        <div><strong>Tổng tiền:</strong> ${formatVND(order.totalPrice)}</div>
        <div><strong>Đã cọc/thanh toán:</strong> ${formatVND(order.depositAmount)} (${methodLabel})</div>
        <div><strong>Còn lại:</strong> ${formatVND(order.remainingAmount)} (${methodLabel})</div>
      </div>
      <div style="margin-top:26px;text-align:right">
        <div style="font-size:13px;font-weight:700">Người lập phiếu / Xác nhận</div>
        <div style="margin:8px 0;display:flex;justify-content:flex-end">
          <svg width="150" height="80" viewBox="0 0 220 120" fill="none"><path d="M84 18C62 28 46 56 64 74C82 92 128 60 118 32C112 16 92 22 92 48C92 78 62 112 52 106C44 100 84 64 110 56C124 52 128 64 140 58C152 52 166 26 162 22C156 16 144 48 152 58C158 66 174 58 182 54" stroke="#1e3a8a" stroke-width="2.8" stroke-linecap="round"/><path d="M66 96L158 46" stroke="#1e3a8a" stroke-width="2.6" stroke-linecap="round"/></svg>
        </div>
        <div style="font-size:14px;font-weight:700">${state.settings.owner || 'Trần Vĩ Lương'}</div>
      </div>
    </div>
  `;
  modal.classList.remove('hidden');
};
window.toggleAssistant = () => { state.assistantOn = !state.assistantOn; render(); };
window.clearChat = () => { state.chat = []; render(); };
window.sendAssistant = (e) => {
  e.preventDefault();
  const val = document.getElementById('aiInput').value.trim();
  if (!val) return;
  state.chat.push({ role: 'user', text: val });
  const reply = val.toLowerCase().includes('nhạc') || val.toLowerCase().includes('anh nhớ em')
    ? 'Đang mở bài Anh Nhớ Em - Tuấn Hưng cho anh Lương.'
    : 'Em đã ghi nhận yêu cầu: ' + val;
  state.chat.push({ role: 'assistant', text: reply });
  speak(reply);
  render();
};
window.reqNotifPerm = async () => {
  const b = capBridge();
  if (b) await b.requestNotificationAccess();
  speak('Đang mở cài đặt quyền đọc thông báo');
};
window.reqBatteryOpt = async () => {
  const b = capBridge();
  if (b) await b.requestIgnoreBatteryOptimization();
  speak('Đã mở bỏ qua tối ưu pin');
};
window.scanApps = async () => {
  const b = capBridge();
  if (b) {
    const res = await b.getInstalledApps();
    if (res && res.apps) {
      state.monitoredApps = res.apps;
      persist();
      render();
    }
  }
  speak('Đã quét ứng dụng trên thiết bị');
};
window.updateSetting = (k, v) => { state.settings[k] = v; persist(); };
window.setTheme = (t) => { state.theme = t; persist(); render(); };

document.getElementById('floatingAiBtn').addEventListener('click', () => {
  switchTab('assistant');
  speak('Dạ, anh Trần Vĩ Lương cần em giúp gì ạ?');
});

function render() {
  document.body.className = 'theme-' + state.theme;
  renderNav();
  const root = document.getElementById('appRoot');
  const map = {
    overview: renderOverview,
    orders: renderOrders,
    inventory: renderInventory,
    customers: renderCustomers,
    assistant: renderAssistant,
    notifications: renderNotifications,
    settings: renderSettings,
  };
  root.innerHTML = (map[state.tab] || renderOverview)();
}

render();
