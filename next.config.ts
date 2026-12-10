import type { NextConfig } from "next";

// CSP: свои ресурсы + Яндекс Метрика (скрипт, отправка данных, Вебвизор и карта кликов показывают сайт во фрейме Метрики).
// shortcut: 'unsafe-inline' для скриптов — встроенные скрипты Next без nonce; nonce требует динамической отрисовки всех страниц
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "production" ? "" : " 'unsafe-eval'"} https://mc.yandex.ru https://yastatic.net`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://mc.yandex.ru",
  "font-src 'self' data:",
  "connect-src 'self' https://mc.yandex.ru https://mc.yandex.com wss://mc.yandex.ru",
  "frame-src 'self' blob: https://mc.yandex.ru",
  "worker-src 'self' blob:",
  "frame-ancestors 'self' https://metrika.yandex.ru https://webvisor.com",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "upgrade-insecure-requests",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  serverExternalPackages: ["@prisma/client", "bcryptjs", "nodemailer", "pdf-lib", "@pdf-lib/fontkit"],
  experimental: {
    // 100 МБ — вложения формы заявки (DWG, IFC, архивы); см. LEAD_FORM_FILES
    serverActions: { bodySizeLimit: "110mb" },
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // Service worker должен обновляться сразу после выкладки
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }] },
    ];
  },
  // Разделы «О компании», «Услуги», «Как мы работаем», «Контакты» объединены на главной странице
  async redirects() {
    return [
      { source: "/o-kompanii", destination: "/#o-nas", permanent: true },
      { source: "/uslugi", destination: "/#uslugi", permanent: true },
      { source: "/process", destination: "/#process", permanent: true },
      { source: "/kontakty", destination: "/#kontakty", permanent: true },
    ];
  },
};

export default nextConfig;
