// إعدادات منيو الأمير للتجارة والتوزيع
// في حالة ترك SUPABASE_URL و SUPABASE_ANON_KEY فارغين، يعمل المنيو مباشرة من data/menu.json (وضع العرض المحلي/الاستاتيك)
// عند الربط بـ Supabase، ضع بيانات مشروعك هنا وسيعمل المنيو والأدمن أونلاين مع Fallback تلقائي إلى data/menu.json

window.ALAMIR_CONFIG = {
  SUPABASE_URL: "",
  SUPABASE_ANON_KEY: "",
  STORAGE_BUCKET: "menu-images",
  FALLBACK_JSON_URL: "data/menu.json",
  DEFAULT_WHATSAPP: [
    { label: "واتساب الطلبات 1 (01200478606)", number: "201200478606" },
    { label: "واتساب الطلبات 2 (01272826200)", number: "201272826200" }
  ]
};
