(() => {
  const CFG = window.ALAMIR_CONFIG || {};
  const LOCAL_MENU_KEY = 'alamir_local_menu_v1';
  const LOCAL_ORDERS_KEY = 'alamir_local_orders_v1';
  const SESSION_KEY = 'alamir_sb_session';

  let state = {
    menu: null,
    accessToken: null,
    search: '',
    catFilter: 'all',
    orders: []
  };

  function isSupabaseEnabled() {
    return Boolean(CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY);
  }

  function escapeHtml(str) {
    return (str || '').toString().replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  }

  function showToast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(t._timer);
    t._timer = setTimeout(() => t.classList.remove('show'), 2200);
  }

  function sbHeaders(extra = {}) {
    return {
      apikey: CFG.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${state.accessToken || CFG.SUPABASE_ANON_KEY}`,
      'Content-Type': 'application/json',
      ...extra
    };
  }

  // Client-side WebP compression (max width 400px, quality 0.78 -> ~30-50 KB)
  async function compressImageToWebP(file) {
    const img = await createImageBitmap(file);
    const maxW = 400;
    const scale = Math.min(1, maxW / img.width);
    const w = Math.round(img.width * scale);
    const h = Math.round(img.height * scale);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, w, h);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.78));
    return blob;
  }

  async function uploadImage(file, itemId) {
    const webpBlob = await compressImageToWebP(file);
    if (isSupabaseEnabled() && state.accessToken) {
      const path = `${itemId}_${Date.now()}.webp`;
      const res = await fetch(`${CFG.SUPABASE_URL}/storage/v1/object/${CFG.STORAGE_BUCKET}/${path}`, {
        method: 'POST',
        headers: {
          apikey: CFG.SUPABASE_ANON_KEY,
          Authorization: `Bearer ${state.accessToken}`,
          'Content-Type': 'image/webp',
          'x-upsert': 'true'
        },
        body: webpBlob
      });
      if (!res.ok) throw new Error('Image upload failed');
      return `${CFG.SUPABASE_URL}/storage/v1/object/public/${CFG.STORAGE_BUCKET}/${path}`;
    }
    // Local preview mode: convert compressed WebP to data URL
    return await new Promise(resolve => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.readAsDataURL(webpBlob);
    });
  }

  async function loadData() {
    if (isSupabaseEnabled()) {
      const [catRes, itemRes, ordRes] = await Promise.all([
        fetch(`${CFG.SUPABASE_URL}/rest/v1/categories?select=*&order=sort_order.asc`, { headers: sbHeaders() }),
        fetch(`${CFG.SUPABASE_URL}/rest/v1/items?select=*&is_archived=eq.false&order=id.asc`, { headers: sbHeaders() }),
        fetch(`${CFG.SUPABASE_URL}/rest/v1/orders?select=*&order=created_at.desc&limit=50`, { headers: sbHeaders() })
      ]);
      const [categories, items, orders] = await Promise.all([catRes.json(), itemRes.json(), ordRes.ok ? ordRes.json() : []]);
      const fallback = await (await fetch(CFG.FALLBACK_JSON_URL || 'data/menu.json')).json();
      state.menu = { store: fallback.store, categories, items };
      state.orders = orders;
      return;
    }

    // Local preview mode
    const local = localStorage.getItem(LOCAL_MENU_KEY);
    if (local) {
      state.menu = JSON.parse(local);
    } else {
      const res = await fetch(CFG.FALLBACK_JSON_URL || 'data/menu.json');
      state.menu = await res.json();
    }
    try {
      state.orders = JSON.parse(localStorage.getItem(LOCAL_ORDERS_KEY)) || [];
    } catch {
      state.orders = [];
    }
  }

  function persistLocal() {
    state.menu.store.price_list_date = new Date().toISOString().slice(0, 10);
    localStorage.setItem(LOCAL_MENU_KEY, JSON.stringify(state.menu));
  }

  async function saveItemToBackend(item, isNew) {
    if (isSupabaseEnabled()) {
      const url = isNew
        ? `${CFG.SUPABASE_URL}/rest/v1/items`
        : `${CFG.SUPABASE_URL}/rest/v1/items?id=eq.${encodeURIComponent(item.id)}`;
      const res = await fetch(url, {
        method: isNew ? 'POST' : 'PATCH',
        headers: sbHeaders({ Prefer: 'return=representation' }),
        body: JSON.stringify(item)
      });
      if (!res.ok) throw new Error('Save failed');
      // Update last updated date
      await fetch(`${CFG.SUPABASE_URL}/rest/v1/store_settings?id=eq.1`, {
        method: 'PATCH',
        headers: sbHeaders(),
        body: JSON.stringify({ price_list_date: new Date().toISOString().slice(0, 10) })
      }).catch(() => {});
    } else {
      persistLocal();
    }
  }

  function populateSelects() {
    const catFilter = document.getElementById('adminCatFilter');
    const fCategory = document.getElementById('fCategory');
    const bulkBrand = document.getElementById('bulkBrandSelect');

    catFilter.innerHTML = `<option value="all">كل الأقسام (${state.menu.items.length})</option>` +
      state.menu.categories.map(c => `<option value="${c.id}">${c.icon || ''} ${c.name}</option>`).join('');

    fCategory.innerHTML = state.menu.categories
      .map(c => `<option value="${c.id}">${c.icon || ''} ${c.name}</option>`)
      .join('');

    const brands = [...new Set(state.menu.items.map(i => i.brand).filter(Boolean))];
    bulkBrand.innerHTML = `<option value="all">كل الأصناف</option>` +
      brands.map(b => `<option value="${b}">${b}</option>`).join('');
  }

  function renderTable() {
    const tbody = document.getElementById('itemsTableBody');
    const q = state.search.trim().toLowerCase();
    const catMap = {};
    state.menu.categories.forEach(c => (catMap[c.id] = c.name));

    const rows = state.menu.items.filter(item => {
      if (item.is_archived) return false;
      if (state.catFilter !== 'all' && item.category_id !== state.catFilter) return false;
      if (q) {
        return `${item.id} ${item.name} ${item.brand}`.toLowerCase().includes(q);
      }
      return true;
    });

    tbody.innerHTML = rows.map(item => `
      <tr>
        <td>
          ${item.image ? `<img class="thumb" src="${escapeHtml(item.image)}" alt="" />` : `<div class="thumb" style="display:flex;align-items:center;justify-content:center;font-size:1.2rem;">📦</div>`}
        </td>
        <td>
          <div style="font-weight:800;">${escapeHtml(item.name)}</div>
          <div style="font-size:0.76rem;color:var(--text-muted);">${escapeHtml(item.id)} • ${escapeHtml(item.brand)}</div>
        </td>
        <td>${escapeHtml(catMap[item.category_id] || item.category_id)}</td>
        <td>
          <div style="display:flex;gap:6px;align-items:center;">
            <input type="number" class="price-input" value="${Number(item.price)}" data-price-id="${escapeHtml(item.id)}" step="0.5" />
            <button class="btn btn-success" style="padding:5px 9px;" data-save-price="${escapeHtml(item.id)}">حفظ</button>
          </div>
        </td>
        <td>
          <button class="switch-btn ${item.available !== false ? 'on' : 'off'}" data-toggle-id="${escapeHtml(item.id)}">
            ${item.available !== false ? 'متاح' : 'خلصان'}
          </button>
        </td>
        <td>
          <div style="display:flex;gap:6px;">
            <button class="btn btn-outline" style="padding:5px 10px;" data-edit-id="${escapeHtml(item.id)}">✏️ تعديل</button>
            <button class="btn btn-outline" style="padding:5px 10px;color:var(--danger);" data-archive-id="${escapeHtml(item.id)}" title="إخفاء الصنف">🗑️</button>
          </div>
        </td>
      </tr>
    `).join('');

    // Inline price save
    tbody.querySelectorAll('[data-save-price]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.savePrice;
        const input = tbody.querySelector(`[data-price-id="${id}"]`);
        const newPrice = Number(input.value);
        if (Number.isNaN(newPrice) || newPrice < 0) return;
        const item = state.menu.items.find(i => i.id === id);
        item.price = newPrice;
        await saveItemToBackend({ id, price: newPrice }, false);
        showToast(`تم تحديث سعر ${item.name} إلى ${newPrice} ج.م`);
      });
    });

    // Save price on Enter key
    tbody.querySelectorAll('.price-input').forEach(inp => {
      inp.addEventListener('keydown', e => {
        if (e.key === 'Enter') {
          tbody.querySelector(`[data-save-price="${inp.dataset.priceId}"]`)?.click();
        }
      });
    });

    // Toggle availability
    tbody.querySelectorAll('[data-toggle-id]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const item = state.menu.items.find(i => i.id === btn.dataset.toggleId);
        item.available = item.available === false ? true : false;
        await saveItemToBackend({ id: item.id, available: item.available }, false);
        renderTable();
        showToast(item.available ? 'تم تفعيل الصنف (متاح)' : 'تم تحويل الصنف إلى (خلصان)');
      });
    });

    // Edit modal
    tbody.querySelectorAll('[data-edit-id]').forEach(btn => {
      btn.addEventListener('click', () => openItemModal(state.menu.items.find(i => i.id === btn.dataset.editId)));
    });

    // Soft delete (archive)
    tbody.querySelectorAll('[data-archive-id]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const item = state.menu.items.find(i => i.id === btn.dataset.archiveId);
        if (!confirm(`هل تريد إخفاء "${item.name}" من المنيو؟`)) return;
        item.is_archived = true;
        await saveItemToBackend({ id: item.id, is_archived: true }, false);
        renderTable();
        showToast('تم إخفاء الصنف');
      });
    });
  }

  function renderOrders() {
    const tbody = document.getElementById('ordersTableBody');
    tbody.textContent = '';
    if (!state.orders.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 5;
      td.style.cssText = 'text-align:center;padding:30px;color:var(--text-muted);';
      td.textContent = 'مفيش طلبات مسجلة لسه';
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }
    // Safe DOM construction (textContent only) to prevent Stored XSS from customer order fields
    state.orders.forEach(o => {
      const tr = document.createElement('tr');

      const tdDate = document.createElement('td');
      tdDate.textContent = o.created_at ? new Date(o.created_at).toLocaleString('ar-EG') : '—';

      const tdCust = document.createElement('td');
      tdCust.textContent = o.customer_name || 'عميل';

      const tdItems = document.createElement('td');
      (o.items || []).forEach((i, idx) => {
        if (idx > 0) tdItems.appendChild(document.createElement('br'));
        const span = document.createElement('span');
        span.textContent = `${i.name}${i.variant ? ` (${i.variant})` : ''} × ${i.qty}`;
        tdItems.appendChild(span);
      });

      const tdTotal = document.createElement('td');
      const strong = document.createElement('strong');
      strong.textContent = `${Number(o.total_price || 0)} ج.م`;
      tdTotal.appendChild(strong);

      const tdNotes = document.createElement('td');
      tdNotes.textContent = o.notes || '—';

      tr.append(tdDate, tdCust, tdItems, tdTotal, tdNotes);
      tbody.appendChild(tr);
    });
  }

  function openItemModal(item = null) {
    document.getElementById('modalTitle').textContent = item ? `تعديل: ${item.name}` : 'إضافة صنف جديد';
    document.getElementById('editItemId').value = item ? item.id : '';
    document.getElementById('fName').value = item ? item.name : '';
    document.getElementById('fCategory').value = item ? item.category_id : (state.menu.categories[0]?.id || '');
    document.getElementById('fBrand').value = item ? item.brand : '';
    document.getElementById('fPrice').value = item ? item.price : '';
    document.getElementById('fVariants').value = item && item.variants ? item.variants.join('، ') : '';
    document.getElementById('fImageUrl').value = item ? (item.image || '') : '';
    document.getElementById('fImageFile').value = '';
    const prev = document.getElementById('fImagePreview');
    if (item && item.image) {
      prev.src = item.image;
      prev.style.display = 'block';
    } else {
      prev.style.display = 'none';
    }
    document.getElementById('itemModal').classList.add('open');
  }

  async function initDashboard() {
    document.getElementById('loginSection').style.display = 'none';
    document.getElementById('adminMain').style.display = 'block';

    const banner = document.getElementById('modeBanner');
    if (!isSupabaseEnabled()) {
      banner.style.display = 'block';
      banner.textContent = '🧪 وضع التجربة المحلي: التعديلات بتتحفظ على جهازك وتسمّع فوراً في المنيو — وللنشر أونلاين اربط Supabase من config.js (راجع DEPLOY_GUIDE.md).';
      document.getElementById('resetLocalBtn').style.display = 'inline-flex';
    } else {
      document.getElementById('logoutBtn').style.display = 'inline-flex';
    }

    await loadData();
    populateSelects();
    renderTable();
    renderOrders();
  }

  function initEvents() {
    document.getElementById('adminSearch').addEventListener('input', e => {
      state.search = e.target.value;
      renderTable();
    });
    document.getElementById('adminCatFilter').addEventListener('change', e => {
      state.catFilter = e.target.value;
      renderTable();
    });

    document.querySelectorAll('[data-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('[data-tab]').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        document.getElementById('tabItems').style.display = btn.dataset.tab === 'items' ? 'block' : 'none';
        document.getElementById('tabOrders').style.display = btn.dataset.tab === 'orders' ? 'block' : 'none';
      });
    });

    document.getElementById('addItemBtn').addEventListener('click', () => openItemModal(null));
    document.getElementById('closeModalBtn').addEventListener('click', () => document.getElementById('itemModal').classList.remove('open'));

    document.getElementById('itemForm').addEventListener('submit', async e => {
      e.preventDefault();
      const existingId = document.getElementById('editItemId').value;
      const isNew = !existingId;
      const id = existingId || `P${String(state.menu.items.length + 1).padStart(3, '0')}`;
      const fileInput = document.getElementById('fImageFile');
      let imageUrl = document.getElementById('fImageUrl').value.trim();

      if (fileInput.files && fileInput.files[0]) {
        showToast('جاري ضغط ورفع الصورة WebP...');
        imageUrl = await uploadImage(fileInput.files[0], id);
      }

      const variantsRaw = document.getElementById('fVariants').value.trim();
      const variants = variantsRaw ? variantsRaw.split(/[,،]/).map(s => s.trim()).filter(Boolean) : [];

      const payload = {
        id,
        name: document.getElementById('fName').value.trim(),
        category_id: document.getElementById('fCategory').value,
        brand: document.getElementById('fBrand').value.trim(),
        price: Number(document.getElementById('fPrice').value),
        variants,
        image: imageUrl,
        available: true,
        is_archived: false
      };

      if (isNew) {
        state.menu.items.unshift(payload);
      } else {
        const idx = state.menu.items.findIndex(i => i.id === id);
        if (idx !== -1) state.menu.items[idx] = { ...state.menu.items[idx], ...payload };
      }

      await saveItemToBackend(payload, isNew);
      document.getElementById('itemModal').classList.remove('open');
      populateSelects();
      renderTable();
      showToast(isNew ? 'تمت إضافة الصنف بنجاح!' : 'تم حفظ التعديلات بنجاح!');
    });

    // Bulk % adjust with preview + atomic RPC when Supabase is connected
    document.getElementById('applyBulkBtn').addEventListener('click', async () => {
      const brand = document.getElementById('bulkBrandSelect').value;
      const pct = Number(document.getElementById('bulkPercentInput').value);
      if (!pct || Number.isNaN(pct)) return showToast('اكتب نسبة صحيحة أولاً');

      const targets = state.menu.items.filter(i => !i.is_archived && (brand === 'all' || i.brand === brand));
      if (!targets.length) return showToast('مفيش أصناف مطابقة');

      const sample = targets.slice(0, 3).map(i => `• ${i.name}: ${i.price} ← ${Math.max(0, Math.round(i.price * (1 + pct / 100)))} ج.م`).join('\n');
      const ok = confirm(`معاينة التعديل (${pct > 0 ? '+' : ''}${pct}%) على ${targets.length} صنف:\n\n${sample}\n\nهل تريد التأكيد؟`);
      if (!ok) return;

      if (isSupabaseEnabled()) {
        const res = await fetch(`${CFG.SUPABASE_URL}/rest/v1/rpc/bulk_adjust_prices`, {
          method: 'POST',
          headers: sbHeaders(),
          body: JSON.stringify({ target_brand: brand, pct })
        });
        if (!res.ok) return showToast('فشل التعديل الجماعي — تأكد من صلاحية الأدمن');
        await loadData();
      } else {
        for (const item of targets) {
          item.price = Math.max(0, Math.round(item.price * (1 + pct / 100)));
        }
        persistLocal();
      }
      renderTable();
      showToast(`تم تعديل أسعار ${targets.length} صنف بنسبة ${pct}%`);
    });

    // Export JSON Backup
    document.getElementById('exportJsonBtn').addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(state.menu, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `alamir-menu-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
    });

    document.getElementById('resetLocalBtn').addEventListener('click', () => {
      if (!confirm('استعادة البيانات الأصلية من menu.json؟')) return;
      localStorage.removeItem(LOCAL_MENU_KEY);
      location.reload();
    });

    // Supabase Auth login
    document.getElementById('loginForm').addEventListener('submit', async e => {
      e.preventDefault();
      const email = document.getElementById('loginEmail').value;
      const password = document.getElementById('loginPassword').value;
      const res = await fetch(`${CFG.SUPABASE_URL}/auth/v1/token?grant_type=password`, {
        method: 'POST',
        headers: { apikey: CFG.SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      });
      if (!res.ok) return showToast('بيانات الدخول غير صحيحة');
      const data = await res.json();
      state.accessToken = data.access_token;
      sessionStorage.setItem(SESSION_KEY, data.access_token);
      initDashboard();
    });

    document.getElementById('logoutBtn').addEventListener('click', () => {
      sessionStorage.removeItem(SESSION_KEY);
      location.reload();
    });
  }

  function boot() {
    initEvents();
    if (isSupabaseEnabled()) {
      const savedToken = sessionStorage.getItem(SESSION_KEY);
      if (savedToken) {
        state.accessToken = savedToken;
        initDashboard();
      } else {
        document.getElementById('loginSection').style.display = 'block';
      }
    } else {
      initDashboard();
    }
  }

  boot();
})();
