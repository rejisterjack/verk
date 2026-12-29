// Device-local display preferences. API payloads and stored timestamps stay canonical.
const key = "verk.display.v1";
export const locales = {
  system: "System format",
  "en-US": "English (US)",
  "en-GB": "English (UK)",
  "en-IN": "English (India)",
  "es-ES": "Español (España)",
  "es-MX": "Español (México)",
  "ar-EG": "العربية (مصر)",
};
export type DisplayPrefs = { locale: keyof typeof locales; direction: "auto" | "ltr" | "rtl" };
function read(): DisplayPrefs {
  const fallback: DisplayPrefs = { locale: "system", direction: "auto" };
  try {
    const p = JSON.parse(localStorage.getItem(key) ?? "null");
    if (
      p &&
      Object.prototype.hasOwnProperty.call(locales, p.locale) &&
      ["auto", "rtl", "ltr"].includes(p.direction)
    )
      return p;
  } catch {
    /* Storage may be unavailable in a private browser. */
  }
  return fallback;
}
export const display = read();
export function storeDisplay(value: DisplayPrefs) {
  localStorage.setItem(key, JSON.stringify(value));
}
export const locale = display.locale === "system" ? undefined : display.locale;
const language = locale?.split("-")[0] ?? "en";
export function applyDisplay() {
  const root = document.documentElement;
  root.dir = display.direction === "auto" ? (language === "ar" ? "rtl" : "ltr") : display.direction;
  root.lang = "en";
}
export const message = (en: string, es: string, ar: string) =>
  language === "es" ? es : language === "ar" ? ar : en;
const relative = new Intl.RelativeTimeFormat(locale, { numeric: "auto", style: "short" });
const date = new Intl.DateTimeFormat(locale, { year: "numeric", month: "short", day: "numeric" });
export function relativeTime(iso: string | null | undefined) {
  if (!iso) return "";
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return iso.slice(0, 10);
  const seconds = (time - Date.now()) / 1000;
  const span = Math.abs(seconds);
  if (span < 45) return relative.format(0, "second");
  if (span < 3600) return relative.format(Math.round(seconds / 60), "minute");
  if (span < 86400) return relative.format(Math.round(seconds / 3600), "hour");
  if (span < 30 * 86400) return relative.format(Math.round(seconds / 86400), "day");
  return date.format(time);
}
const usd = new Intl.NumberFormat(locale, { style: "currency", currency: "USD", maximumFractionDigits: 0 });
export function formatRevenue(value: number) {
  return usd.format(value);
}

export function commonError(status: number, conflict: boolean, english: string) {
  if (language === "en") return english;
  const messages: Record<number, [string, string]> = {
    400: ["Revisa los datos e inténtalo de nuevo.", "راجع البيانات وحاول مرة أخرى."],
    401: ["Vuelve a iniciar sesión para continuar.", "سجّل الدخول مجددًا للمتابعة."],
    403: ["Pide acceso al administrador del equipo.", "اطلب صلاحية الوصول من مسؤول الفريق."],
    404: ["Este elemento ya no está disponible.", "لم يعد هذا العنصر متاحًا."],
    409: conflict
      ? ["Hay cambios recientes. Revisa la última versión antes de guardar.", "راجع أحدث إصدار قبل الحفظ."]
      : [
          "Hay un conflicto. Actualiza los datos e inténtalo de nuevo.",
          "حدث تعارض. حدّث البيانات وحاول مرة أخرى.",
        ],
    413: ["El archivo es demasiado grande. Elige uno más pequeño.", "الملف كبير جدًا. اختر ملفًا أصغر."],
    429: ["Demasiados intentos. Espera un momento.", "محاولات كثيرة. انتظر قليلًا وحاول مرة أخرى."],
  };
  const pair = messages[status === 422 ? 400 : status];
  return pair
    ? message(english, pair[0], pair[1])
    : message(
        english,
        "No se pudo completar la solicitud. Inténtalo de nuevo.",
        "تعذر إكمال الطلب. حاول مرة أخرى.",
      );
}
