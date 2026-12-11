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
    orders: [],
    waNumbers: []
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
    t._timer = setTimeout(() => t.classList.remove('show'), 2400);
  }

  function sbHeaders(extra = {}) {
    return {
      apikey: CFG.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${state.accessToken || CFG.SUPABASE_ANON_KEY}`,
      'Content-Type': 'application/json',
      ...extra
    };
  }

  function handleAuthExpiry(res) {
    if (res && res.status === 401) {
      sessionStorage.removeItem(SESSION_KEY);
      showToast('انتهت جلسة الدخول — برجاء تسجيل الدخول مرة أخرى');
      setTimeout(() => location.reload(), 1200);
      throw new Error('session_expired');
    }
  }

  async function compressImageToWebP(file) {
    try {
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
      if (!blob) throw new Error('webp_encode_failed');
      return blob;
    } catch {
      throw new Error('صيغة الصورة غير مدعومة (استخدم JPG أو PNG أو WebP)');
    }
  }

  async function uploadImage(file, prefix) {
    const webpBlob = await compressImageToWebP(file);
    if (isSupabaseEnabled() && state.accessToken) {
      const path = `${prefix}_${Date.now()}.webp`;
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
      handleAuthExpiry(res);
      if (!res.ok) throw new Error('فشل رفع الصورة');
      return `${CFG.SUPABASE_URL}/storage/v1/object/public/${CFG.STORAGE_BUCKET}/${path}`;
    }
    return await new Promise(resolve => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.readAsDataURL(webpBlob);
    });
  }

  async function loadData() {
    if (isSupabaseEnabled()) {
      const [catRes, itemRes, setRes, ordRes] = await Promise.all([
        fetch(`${CFG.SUPABASE_URL}/rest/v1/categories?select=*&order=sort_order.asc`, { headers: sbHeaders() }),
        fetch(`${CFG.SUPABASE_URL}/rest/v1/items?select=*&order=id.asc`, { headers: sbHeaders() }),
        fetch(`${CFG.SUPABASE_URL}/rest/v1/store_settings?select=*&limit=1`, { headers: sbHeaders() }),
        fetch(`${CFG.SUPABASE_URL}/rest/v1/orders?select=*&order=created_at.desc&limit=50`, { headers: sbHeaders() })
      ]);
      handleAuthExpiry(ordRes);
      handleAuthExpiry(itemRes);
      const [categories, items, settings, orders] = await Promise.all([
        catRes.json(),
        itemRes.json(),
        setRes.ok ? setRes.json() : [],
        ordRes.ok ? ordRes.json() : []
      ]);
      const fallback = await (await fetch(CFG.FALLBACK_JSON_URL || 'data/menu.json')).json();
      state.menu = {
        store: { ...(fallback.store || {}), ...((settings && settings[0]) || {}) },
        categories,
        items
      };
      state.orders = Array.isArray(orders) ? orders : [];
      return;
    }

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
    state.menu.store.price_list_date = state.menu.store.price_list_date || new Date().toISOString().slice(0, 10);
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
      handleAuthExpiry(res);
      if (!res.ok) throw new Error('فشل الحفظ في السيرفر');
      const today = new Date().toISOString().slice(0, 10);
      await fetch(`${CFG.SUPABASE_URL}/rest/v1/store_settings?id=eq.1`, {
        method: 'PATCH',
        headers: sbHeaders(),
        body: JSON.stringify({ price_list_date: today })
      }).catch(() => {});
    } else {
      state.menu.store.price_list_date = new Date().toISOString().slice(0, 10);
      persistLocal();
    }
  }

  function populateSelects() {
    const catFilter = document.getElementById('adminCatFilter');
    const fCategory = document.getElementById('fCategory');
    const bulkBrand = document.getElementById('bulkBrandSelect');

    catFilter.innerHTML = `<option value="all">كل الأقسام (${state.menu.items.filter(i => !i.is_archived).length})</option>` +
      state.menu.categories.map(c => `<option value="${escapeHtml(c.id)}">${c.icon || ''} ${escapeHtml(c.name)}</option>`).join('');
    catFilter.value = state.catFilter;

    fCategory.innerHTML = state.menu.categories
      .map(c => `<option value="${escapeHtml(c.id)}">${c.icon || ''} ${escapeHtml(c.name)}</option>`)
      .join('');

    const brands = [...new Set(state.menu.items.map(i => i.brand).filter(Boolean))];
    bulkBrand.innerHTML = `<option value="all">كل الأصناف</option>` +
      brands.map(b => `<option value="${escapeHtml(b)}">${escapeHtml(b)}</option>`).join('');
  }

  function renderTable() {
    const tbody = document.getElementById('itemsTableBody');
    const q = state.search.trim().toLowerCase();
    const catMap = {};
    state.menu.categories.forEach(c => (catMap[c.id] = c.name));

    const rows = state.menu.items.filter(item => {
      if (item.is_archived) return false;
      if (state.catFilter !== 'all' && item.category_id !== state.catFilter) return false;
      if (q) return `${item.id} ${item.name} ${item.brand}`.toLowerCase().includes(q);
      return true;
    });

    tbody.innerHTML = rows.map(item => `
      <tr>
        <td>
          ${item.image ? `<img class="thumb" src="${escapeHtml(item.image)}" alt="" loading="lazy" />` : `<div class="thumb" style="display:flex;align-items:center;justify-content:center;font-size:1.2rem;">📦</div>`}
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
            <button class="btn btn-outline" style="padding:5px 9px;${item.is_featured ? 'background:#FFF8E1;border-color:#F2B705;' : 'opacity:0.65;'}" data-feat-id="${escapeHtml(item.id)}" title="إظهار في الأكثر مبيعاً">${item.is_featured ? '⭐' : '☆'}</button>
            <button class="btn btn-outline" style="padding:5px 10px;" data-edit-id="${escapeHtml(item.id)}">✏️ تعديل</button>
            <button class="btn btn-outline" style="padding:5px 10px;color:var(--danger);" data-archive-id="${escapeHtml(item.id)}" title="إخفاء الصنف">🗑️</button>
          </div>
        </td>
      </tr>
    `).join('');

    tbody.querySelectorAll('[data-save-price]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.savePrice;
        const input = tbody.querySelector(`[data-price-id="${CSS.escape(id)}"]`);
        const newPrice = Number(input.value);
        if (Number.isNaN(newPrice) || newPrice < 0) return;
        const item = state.menu.items.find(i => i.id === id);
        try {
          await saveItemToBackend({ id, price: newPrice }, false);
          item.price = newPrice;
          showToast(`تم تحديث سعر ${item.name} إلى ${newPrice} ج.م`);
        } catch (err) {
          input.value = item.price;
          showToast(err.message || 'فشل تحديث السعر');
        }
      });
    });

    tbody.querySelectorAll('.price-input').forEach(inp => {
      inp.addEventListener('keydown', e => {
        if (e.key === 'Enter') tbody.querySelector(`[data-save-price="${CSS.escape(inp.dataset.priceId)}"]`)?.click();
      });
    });

    tbody.querySelectorAll('[data-toggle-id]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const item = state.menu.items.find(i => i.id === btn.dataset.toggleId);
        const nextVal = item.available === false ? true : false;
        try {
          await saveItemToBackend({ id: item.id, available: nextVal }, false);
          item.available = nextVal;
          renderTable();
          showToast(item.available ? 'تم تفعيل الصنف (متاح)' : 'تم تحويل الصنف إلى (خلصان)');
        } catch (err) {
          showToast(err.message || 'فشل تغيير الحالة');
        }
      });
    });

    tbody.querySelectorAll('[data-feat-id]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const item = state.menu.items.find(i => i.id === btn.dataset.featId);
        const nextVal = !item.is_featured;
        try {
          await saveItemToBackend({ id: item.id, is_featured: nextVal }, false);
          item.is_featured = nextVal;
          renderTable();
          showToast(item.is_featured ? `⭐ تمت إضافة "${item.name}" للأكثر مبيعاً` : `تمت إزالة "${item.name}" من الأكثر مبيعاً`);
        } catch (err) {
          showToast(err.message || 'فشل التحديث');
        }
      });
    });

    tbody.querySelectorAll('[data-edit-id]').forEach(btn => {
      btn.addEventListener('click', () => openItemModal(state.menu.items.find(i => i.id === btn.dataset.editId)));
    });

    tbody.querySelectorAll('[data-archive-id]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const item = state.menu.items.find(i => i.id === btn.dataset.archiveId);
        if (!confirm(`هل تريد أرشفة وإخفاء "${item.name}" من المنيو؟`)) return;
        try {
          await saveItemToBackend({ id: item.id, is_archived: true }, false);
          item.is_archived = true;
          renderTable();
          renderArchivedTable();
          showToast('تم إخفاء الصنف (يمكنك استعادته من تاب المؤرشفة)');
        } catch (err) {
          showToast(err.message || 'فشل الإخفاء');
        }
      });
    });
  }

  function renderArchivedTable() {
    const tbody = document.getElementById('archivedTableBody');
    if (!tbody) return;
    const archived = state.menu.items.filter(i => i.is_archived);
    if (!archived.length) {
      tbody.innerHTML = '<tr><td colspan="4" style="text-align:center;padding:30px;color:var(--text-muted);">لا توجد أصناف مؤرشفة</td></tr>';
      return;
    }
    tbody.innerHTML = archived.map(item => `
      <tr>
        <td>${item.image ? `<img class="thumb" src="${escapeHtml(item.image)}" alt="" />` : '📦'}</td>
        <td><strong>${escapeHtml(item.name)}</strong><div style="font-size:0.76rem;color:var(--text-muted);">${escapeHtml(item.id)} • ${escapeHtml(item.brand)}</div></td>
        <td>${Number(item.price)} ج.م</td>
        <td><button class="btn btn-success" style="padding:5px 12px;" data-restore-id="${escapeHtml(item.id)}">↺ استعادة</button></td>
      </tr>
    `).join('');

    tbody.querySelectorAll('[data-restore-id]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const item = state.menu.items.find(i => i.id === btn.dataset.restoreId);
        try {
          await saveItemToBackend({ id: item.id, is_archived: false }, false);
          item.is_archived = false;
          populateSelects();
          renderTable();
          renderArchivedTable();
          showToast(`تمت استعادة "${item.name}" للمنيو!`);
        } catch (err) {
          showToast(err.message || 'فشل الاستعادة');
        }
      });
    });
  }

  // Categories Manager
  function renderCategoriesTab() {
    const tbody = document.getElementById('categoriesTableBody');
    tbody.innerHTML = state.menu.categories.map((c, idx) => `
      <tr>
        <td><input type="text" class="price-input" style="width:60px;" value="${escapeHtml(c.icon || '📦')}" data-cat-icon="${escapeHtml(c.id)}" /></td>
        <td><input type="text" class="form-input" value="${escapeHtml(c.name)}" data-cat-name="${escapeHtml(c.id)}" /></td>
        <td style="color:var(--text-muted);font-family:monospace;">${escapeHtml(c.id)}</td>
        <td><input type="number" class="price-input" style="width:64px;" value="${c.sort_order ?? idx + 1}" data-cat-order="${escapeHtml(c.id)}" /></td>
        <td>
          <div style="display:flex;gap:6px;">
            <button class="btn btn-success" style="padding:5px 10px;" data-save-cat="${escapeHtml(c.id)}">حفظ</button>
            <button class="btn btn-outline" style="padding:5px 10px;color:var(--danger);" data-del-cat="${escapeHtml(c.id)}">🗑️</button>
          </div>
        </td>
      </tr>
    `).join('');

    tbody.querySelectorAll('[data-save-cat]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.saveCat;
        const icon = tbody.querySelector(`[data-cat-icon="${id}"]`).value.trim() || '📦';
        const name = tbody.querySelector(`[data-cat-name="${id}"]`).value.trim();
        const sort_order = Number(tbody.querySelector(`[data-cat-order="${id}"]`).value) || 0;
        if (!name) return showToast('اكتب اسم القسم');

        const cat = state.menu.categories.find(c => c.id === id);
        try {
          if (isSupabaseEnabled()) {
            const res = await fetch(`${CFG.SUPABASE_URL}/rest/v1/categories?id=eq.${encodeURIComponent(id)}`, {
              method: 'PATCH',
              headers: sbHeaders(),
              body: JSON.stringify({ icon, name, sort_order })
            });
            handleAuthExpiry(res);
            if (!res.ok) throw new Error('فشل حفظ القسم');
          }
          cat.icon = icon; cat.name = name; cat.sort_order = sort_order;
          if (!isSupabaseEnabled()) persistLocal();
          populateSelects();
          renderTable();
          showToast('تم حفظ القسم بنجاح');
        } catch (err) {
          showToast(err.message || 'فشل حفظ القسم');
        }
      });
    });

    tbody.querySelectorAll('[data-del-cat]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.delCat;
        const used = state.menu.items.some(i => i.category_id === id);
        if (used) return showToast('لا يمكن حذف قسم مرتبط بأصناف (بما فيها المؤرشفة) — انقل الأصناف أولاً');
        if (!confirm('حذف هذا القسم؟')) return;

        try {
          if (isSupabaseEnabled()) {
            const res = await fetch(`${CFG.SUPABASE_URL}/rest/v1/categories?id=eq.${encodeURIComponent(id)}`, {
              method: 'DELETE',
              headers: sbHeaders()
            });
            handleAuthExpiry(res);
            if (!res.ok) throw new Error('فشل حذف القسم');
          }
          state.menu.categories = state.menu.categories.filter(c => c.id !== id);
          if (!isSupabaseEnabled()) persistLocal();
          populateSelects();
          renderCategoriesTab();
          showToast('تم حذف القسم');
        } catch (err) {
          showToast(err.message || 'فشل حذف القسم');
        }
      });
    });
  }

  // Store & WhatsApp Settings Manager
  function renderWaNumbers() {
    const wrap = document.getElementById('waNumbersList');
    wrap.textContent = '';
    if (!state.waNumbers.length) {
      const p = document.createElement('p');
      p.style.cssText = 'color:var(--danger);font-size:0.84rem;font-weight:700;';
      p.textContent = 'مفيش أرقام واتساب مضافة — اضغط "+ إضافة رقم واتساب" لإضافة رقم.';
      wrap.appendChild(p);
      return;
    }
    state.waNumbers.forEach((w, idx) => {
      const row = document.createElement('div');
      row.className = 'wa-row';

      const lblInput = document.createElement('input');
      lblInput.type = 'text';
      lblInput.className = 'form-input';
      lblInput.style.flex = '1';
      lblInput.placeholder = 'الوصف (مثلاً: واتساب الطلبات 1)';
      lblInput.value = w.label || '';
      lblInput.addEventListener('input', () => (state.waNumbers[idx].label = lblInput.value));

      const numInput = document.createElement('input');
      numInput.type = 'text';
      numInput.className = 'form-input';
      numInput.style.flex = '1';
      numInput.placeholder = 'الرقم (مثلاً: 01200478606)';
      numInput.value = w.number || '';
      numInput.addEventListener('input', () => (state.waNumbers[idx].number = numInput.value));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-outline';
      delBtn.style.color = 'var(--danger)';
      delBtn.textContent = '🗑️ حذف';
      delBtn.addEventListener('click', () => {
        state.waNumbers.splice(idx, 1);
        renderWaNumbers();
      });

      row.append(lblInput, numInput, delBtn);
      wrap.appendChild(row);
    });
  }

  function populateSettingsForm() {
    const s = state.menu.store || {};
    document.getElementById('sName').value = s.name || '';
    document.getElementById('sBio').value = s.bio || '';
    document.getElementById('sPhone').value = s.phone || (s.phones && s.phones[0]) || '';
    document.getElementById('sPriceDate').value = s.price_list_date || '';
    document.getElementById('sAddress').value = s.address || (s.branches && s.branches[0] && s.branches[0].address) || '';
    document.getElementById('sMapsUrl').value = s.maps_url || (s.branches && s.branches[0] && s.branches[0].google_maps_url) || '';
    document.getElementById('sFbUrl').value = s.facebook_url || '';
    document.getElementById('sIgUrl').value = s.instagram_url || s.instagram || '';
    document.getElementById('sLogoUrl').value = s.logo || '';
    document.getElementById('sLogoFile').value = '';
    document.getElementById('sShowBestsellers').checked = s.show_bestsellers !== false;
    document.getElementById('sBestsellersTitle').value = s.bestsellers_title || '🔥 الأكثر مبيعاً وعروض الأمير';

    const rawWa = Array.isArray(s.whatsapp_numbers) && s.whatsapp_numbers.length
      ? s.whatsapp_numbers
      : (CFG.DEFAULT_WHATSAPP || []);
    state.waNumbers = rawWa.map(w => ({ label: w.label || '', number: w.number || '' }));
    renderWaNumbers();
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

  function initAdminQR() {
    const overlay = document.getElementById('adminQrOverlay');
    const qrImg = document.getElementById('adminQrImg');
    const dlBtn = document.getElementById('adminDownloadQrBtn');
    const publicMenuUrl = `${window.location.origin}/?src=qr`;

    document.getElementById('adminQrBtn').addEventListener('click', () => {
      const qrApi = `https://api.qrserver.com/v1/create-qr-code/?size=360x360&margin=12&data=${encodeURIComponent(publicMenuUrl)}`;
      qrImg.src = qrApi;
      dlBtn.href = qrApi;
      overlay.classList.add('open');
    });
    document.getElementById('closeAdminQrBtn').addEventListener('click', () => overlay.classList.remove('open'));
    overlay.addEventListener('click', e => { if (e.target === overlay) overlay.classList.remove('open'); });
    document.getElementById('adminCopyLinkBtn').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(`${window.location.origin}/`);
        showToast('تم نسخ رابط المنيو!');
      } catch {
        showToast('انسخ الرابط يدوياً من المتصفح');
      }
    });
  }

  async function initDashboard() {
    document.getElementById('loginSection').style.display = 'none';
    document.getElementById('adminMain').style.display = 'block';

    const banner = document.getElementById('modeBanner');
    if (!isSupabaseEnabled()) {
      banner.style.display = 'block';
      banner.textContent = '🧪 وضع التجربة المحلي: التعديلات بتتحفظ على جهازك وتسمّع فوراً في المنيو.';
      document.getElementById('resetLocalBtn').style.display = 'inline-flex';
    } else {
      document.getElementById('logoutBtn').style.display = 'inline-flex';
    }

    await loadData();
    populateSelects();
    renderTable();
    renderArchivedTable();
    renderCategoriesTab();
    populateSettingsForm();
    renderOrders();
  }

  function initEvents() {
    initAdminQR();

    document.getElementById('adminSearch').addEventListener('input', e => {
      state.search = e.target.value;
      renderTable();
    });
    document.getElementById('adminCatFilter').addEventListener('change', e => {
      state.catFilter = e.target.value;
      renderTable();
    });

    const tabMap = {
      items: 'tabItems',
      archived: 'tabArchived',
      categories: 'tabCategories',
      settings: 'tabSettings',
      orders: 'tabOrders'
    };

    document.querySelectorAll('[data-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('[data-tab]').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        Object.entries(tabMap).forEach(([key, elId]) => {
          document.getElementById(elId).style.display = btn.dataset.tab === key ? 'block' : 'none';
        });
      });
    });

    // Add category
    document.getElementById('addCatBtn').addEventListener('click', async () => {
      const icon = document.getElementById('newCatIcon').value.trim() || '📦';
      const name = document.getElementById('newCatName').value.trim();
      if (!name) return showToast('اكتب اسم القسم أولاً');
      const id = `cat_${Date.now()}`;
      const sort_order = state.menu.categories.length + 1;
      const newCat = { id, name, icon, sort_order };

      try {
        if (isSupabaseEnabled()) {
          const res = await fetch(`${CFG.SUPABASE_URL}/rest/v1/categories`, {
            method: 'POST',
            headers: sbHeaders(),
            body: JSON.stringify(newCat)
          });
          handleAuthExpiry(res);
          if (!res.ok) throw new Error('فشل إضافة القسم');
        }
        state.menu.categories.push(newCat);
        if (!isSupabaseEnabled()) persistLocal();
        document.getElementById('newCatName').value = '';
        document.getElementById('newCatIcon').value = '';
        populateSelects();
        renderCategoriesTab();
        showToast('تمت إضافة القسم بنجاح');
      } catch (err) {
        showToast(err.message || 'فشل إضافة القسم');
      }
    });

    // Add WhatsApp number row
    document.getElementById('addWaBtn').addEventListener('click', () => {
      state.waNumbers.push({ label: `واتساب الطلبات ${state.waNumbers.length + 1}`, number: '' });
      renderWaNumbers();
    });

    // Save Store & WhatsApp settings
    document.getElementById('settingsForm').addEventListener('submit', async e => {
      e.preventDefault();
      try {
        let logoUrl = document.getElementById('sLogoUrl').value.trim();
        const logoFile = document.getElementById('sLogoFile');
        if (logoFile.files && logoFile.files[0]) {
          showToast('جاري ضغط ورفع اللوجو...');
          logoUrl = await uploadImage(logoFile.files[0], 'store_logo');
        }

        const cleanedWa = state.waNumbers
          .map(w => ({ label: (w.label || '').trim(), number: (w.number || '').trim() }))
          .filter(w => w.number);

        if (!cleanedWa.length) return showToast('لازم يكون فيه رقم واتساب واحد على الأقل');

        const payload = {
          name: document.getElementById('sName').value.trim(),
          bio: document.getElementById('sBio').value.trim(),
          phone: document.getElementById('sPhone').value.trim(),
          price_list_date: document.getElementById('sPriceDate').value.trim() || new Date().toISOString().slice(0, 10),
          address: document.getElementById('sAddress').value.trim(),
          maps_url: document.getElementById('sMapsUrl').value.trim(),
          facebook_url: document.getElementById('sFbUrl').value.trim(),
          instagram_url: document.getElementById('sIgUrl').value.trim(),
          logo: logoUrl,
          whatsapp_numbers: cleanedWa,
          show_bestsellers: document.getElementById('sShowBestsellers').checked,
          bestsellers_title: document.getElementById('sBestsellersTitle').value.trim() || '🔥 الأكثر مبيعاً وعروض الأمير'
        };

        if (isSupabaseEnabled()) {
          const res = await fetch(`${CFG.SUPABASE_URL}/rest/v1/store_settings?id=eq.1`, {
            method: 'PATCH',
            headers: sbHeaders(),
            body: JSON.stringify(payload)
          });
          handleAuthExpiry(res);
          if (!res.ok) throw new Error('فشل حفظ الإعدادات — تأكد من تسجيل الدخول كأدمن');
        }
        state.menu.store = { ...state.menu.store, ...payload };
        if (!isSupabaseEnabled()) persistLocal();
        document.getElementById('sLogoUrl').value = logoUrl;
        showToast('✅ تم حفظ إعدادات المحل وأرقام الواتساب بنجاح!');
      } catch (err) {
        showToast(err.message || 'حدث خطأ أثناء حفظ الإعدادات');
      }
    });

    document.getElementById('addItemBtn').addEventListener('click', () => openItemModal(null));
    document.getElementById('closeModalBtn').addEventListener('click', () => document.getElementById('itemModal').classList.remove('open'));

    document.getElementById('itemForm').addEventListener('submit', async e => {
      e.preventDefault();
      const existingId = document.getElementById('editItemId').value;
      const isNew = !existingId;
      let id = existingId;
      if (isNew) {
        const maxNum = state.menu.items.reduce((mx, i) => {
          const m = /^P(\d+)$/.exec(i.id || '');
          return m ? Math.max(mx, Number(m[1])) : mx;
        }, 0);
        id = `P${String(maxNum + 1).padStart(3, '0')}`;
      }
      const existingItem = !isNew ? state.menu.items.find(i => i.id === id) : null;
      const fileInput = document.getElementById('fImageFile');
      let imageUrl = document.getElementById('fImageUrl').value.trim();

      try {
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
          available: existingItem ? existingItem.available !== false : true,
          is_featured: existingItem ? Boolean(existingItem.is_featured) : false,
          is_archived: false
        };

        await saveItemToBackend(payload, isNew);

        if (isNew) {
          state.menu.items.unshift(payload);
        } else {
          const idx = state.menu.items.findIndex(i => i.id === id);
          if (idx !== -1) state.menu.items[idx] = { ...state.menu.items[idx], ...payload };
        }

        document.getElementById('itemModal').classList.remove('open');
        populateSelects();
        renderTable();
        showToast(isNew ? 'تمت إضافة الصنف بنجاح!' : 'تم حفظ التعديلات بنجاح!');
      } catch (err) {
        showToast(err.message || 'حدث خطأ أثناء الحفظ');
      }
    });

    document.getElementById('applyBulkBtn').addEventListener('click', async () => {
      const brand = document.getElementById('bulkBrandSelect').value;
      const pct = Number(document.getElementById('bulkPercentInput').value);
      if (!pct || Number.isNaN(pct)) return showToast('اكتب نسبة صحيحة أولاً');

      const targets = state.menu.items.filter(i => !i.is_archived && (brand === 'all' || i.brand === brand));
      if (!targets.length) return showToast('مفيش أصناف مطابقة');

      const sample = targets.slice(0, 3).map(i => `• ${i.name}: ${i.price} ← ${Math.max(0, Math.round(i.price * (1 + pct / 100)))} ج.م`).join('\n');
      const ok = confirm(`معاينة التعديل (${pct > 0 ? '+' : ''}${pct}%) على ${targets.length} صنف:\n\n${sample}\n\nهل تريد التأكيد؟`);
      if (!ok) return;

      try {
        if (isSupabaseEnabled()) {
          const res = await fetch(`${CFG.SUPABASE_URL}/rest/v1/rpc/bulk_adjust_prices`, {
            method: 'POST',
            headers: sbHeaders(),
            body: JSON.stringify({ target_brand: brand, pct })
          });
          handleAuthExpiry(res);
          if (!res.ok) throw new Error('فشل التعديل الجماعي — تأكد من صلاحية الأدمن');
          await loadData();
        } else {
          for (const item of targets) {
            item.price = Math.max(0, Math.round(item.price * (1 + pct / 100)));
          }
          persistLocal();
        }
        renderTable();
        showToast(`تم تعديل أسعار ${targets.length} صنف بنسبة ${pct}%`);
      } catch (err) {
        showToast(err.message || 'حدث خطأ في التعديل الجماعي');
      }
    });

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
