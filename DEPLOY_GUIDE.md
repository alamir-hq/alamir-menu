# دليل نشر منيو الأمير للتجارة والتوزيع (مجاني 100%)

## 1) التشغيل والتجربة محلياً (فوراً بدون أي إعدادات)
افتح فولدر المشروع وشغّل أي سيرفر محلي بسيط (مثلاً `npx serve .` أو `python -m http.server 8080`) وافتح:
- **المنيو:** `http://localhost:8080/index.html`
- **لوحة التحكم (الأدمن):** `http://localhost:8080/admin.html`

> في الوضع المحلي، أي تعديل تعمله في صفحة الأدمن (أسعار، صور، متاح/خلصان، تعديل جماعي %) بيتحفظ في المتصفح ويسمّع فوراً في المنيو، وتقدر تصدّر نسخة `menu.json` بضغطة زر.

---

## 2) النشر أونلاين مجاناً للأبد (Cloudflare Pages + Supabase)

### الخطوة أ: تجهيز Supabase (مجاني)
1. اعمل مشروع جديد على [supabase.com](https://supabase.com).
2. من **SQL Editor**، انسخ محتوى `supabase/schema.sql` ثم `supabase/seed.sql` واضغط **Run**.
3. من **Authentication → Users**، أضف حساب الأدمن (إيميل وباسورد صاحب المحل)، وانسخ الـ `User UID` بتاعه، وشغّل في SQL Editor:
   ```sql
   insert into public.admins (user_id) values ('حط-الـ-UID-هنا');
   ```
4. من **Authentication → Settings**، **اقفل**:
   - `Allow new users to sign up`
   - `Allow anonymous sign-ins`
5. من **Project Settings → API**، انسخ `Project URL` و `anon public key` وحطهم في ملف `config.js`.

### الخطوة ب: الرفع على GitHub + Cloudflare Pages (مجاني)
1. ارفع فولدر المشروع على Repository في GitHub.
2. من **GitHub → Settings → Secrets and variables → Actions**، أضف:
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY`
   ده هيشغّل الـ Cron اليومي (`.github/workflows/keep-alive-backup.yml`) عشان Supabase ما ينامش أبداً وياخد Backup يومي في `data/menu.json`.
3. ادخل على [pages.cloudflare.com](https://pages.cloudflare.com) ← اربط الـ Repo ← اختار Framework: **None** (Static) ← اضغط **Deploy**.
4. هتاخد لينك دائم وسريع جداً زي `https://alamir-menu.pages.dev` + اضغط على أيقونة **📱 QR Code** في المنيو وحمّل الكود جاهز للطباعة!
