// إعدادات منيو الأمير للتجارة والتوزيع — مربوط بـ Supabase الحي مع Fallback تلقائي إلى data/menu.json

window.ALAMIR_CONFIG = {
  SUPABASE_URL: "https://ggvzswmufvgbudpdmidy.supabase.co",
  SUPABASE_ANON_KEY: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imdndnpzd211ZnZnYnVkcGRtaWR5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY5MDc4ODksImV4cCI6MjExMjQ4Mzg4OX0.ciLaW8OpSpTLvLOHVEnzL0p5PsD9fhtm0yZHtmxMAis",
  STORAGE_BUCKET: "menu-images",
  FALLBACK_JSON_URL: "data/menu.json",
  DEFAULT_WHATSAPP: [
    { label: "واتساب الطلبات 1 (01200478606)", number: "201200478606" },
    { label: "واتساب الطلبات 2 (01272826200)", number: "201272826200" }
  ]
};
